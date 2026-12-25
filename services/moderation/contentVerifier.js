const crypto = require('crypto');
const mongoose = require('mongoose');
const { marked } = require('marked');
const sanitizeHtml = require('sanitize-html');
const BlogPost = require('../../models/BlogPost');
const UserQuiz = require('../../models/UserQuiz');
const { SUPPORTED_LANGUAGES, TIERS, DIFFS } = require('../../utils/ranks');
const { hasBlankMarker } = require('../../utils/fillBlank');

const BLOG_LANGUAGES = [...SUPPORTED_LANGUAGES, 'General'];

const SANITIZE_OPTIONS = {
    allowedTags: [
        'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
        'p', 'br', 'hr', 'blockquote',
        'pre', 'code',
        'ul', 'ol', 'li',
        'strong', 'b', 'em', 'i',
        'a',
        'table', 'thead', 'tbody', 'tr', 'th', 'td',
    ],
    allowedAttributes: {
        a: ['href', 'title', 'target', 'rel'],
        code: ['class'],
    },
    allowedSchemes: ['http', 'https'],
    allowedSchemesAppliedToAttributes: ['href'],
    allowProtocolRelative: false,
    disallowedTagsMode: 'discard',
    transformTags: {
        a: sanitizeHtml.simpleTransform('a', { rel: 'noopener noreferrer nofollow' }, true),
    },
};

const DANGEROUS_HTML_PATTERNS = [
    /<script\b/i,
    /<\/script>/i,
    /<iframe\b/i,
    /<object\b/i,
    /<embed\b/i,
    /<applet\b/i,
    /<form\b/i,
    /<style\b/i,
    /<svg\b/i,
    /<math\b/i,
    /<[a-z][a-z0-9:-]*\b[^>]*\bon[a-z]+\s*=/i,
    /(?:href|src|action|formaction)\s*=\s*["']?\s*(?:javascript|vbscript|data\s*:\s*text\/html)\s*:/i,
    /(?:href|src|action|formaction)\s*=\s*["']?\s*(?:&#x?0*(?:106|6a|74|4a|118|76|100|64);?\s*)+(?:[a-z]|&#x?[0-9a-f]+;|\s)*:/i,
];

const DANGEROUS_MARKDOWN_PATTERNS = [
    /\]\(\s*(?:javascript|vbscript|data\s*:\s*text\/html)\s*:/i,
];

function decodeHtmlEntitiesForXssCheck(text) {
    return String(text || '')
        .replace(/&#(\d+);?/g, (_m, dec) => {
            const code = Number(dec);
            return Number.isFinite(code) && code > 0 && code <= 0x10ffff
                ? String.fromCodePoint(code)
                : '';
        })
        .replace(/&#x([0-9a-f]+);?/gi, (_m, hex) => {
            const code = parseInt(hex, 16);
            return Number.isFinite(code) && code > 0 && code <= 0x10ffff
                ? String.fromCodePoint(code)
                : '';
        })
        .replace(/&colon;/gi, ':')
        .replace(/&tab;/gi, '')
        .replace(/&newline;/gi, '')
        .replace(/[\u0000-\u001f\u007f]/g, '');
}

const PROFANITY_REGEX = /\b(?:fuck|shit|bitch|asshole|bastard|cunt|dickhead|motherfucker|slut|whore|faggot|nigger|retard)\b/i;

const SPAM_PHRASES = [
    /\bbuy\s+now\b/i,
    /\bclick\s+here\s+to\s+(?:claim|win|earn)\b/i,
    /\bfree\s+(?:crypto|bitcoin|money|robux|vbucks)\b/i,
    /\bwork\s+from\s+home\s+\$/i,
    /\bcasino\s+bonus\b/i,
    /\bviagra\b/i,
];

const STOP_WORDS = new Set([
    'a', 'an', 'the', 'and', 'or', 'but', 'if', 'in', 'on', 'at', 'to', 'for',
    'of', 'with', 'by', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
    'this', 'that', 'these', 'those', 'it', 'its', 'as', 'from', 'into',
]);

function loadAIClient() {
    try {
        return require('../ai/aiClient');
    } catch (_err) {
        return {
            isAIConfigured: () => false,
            generateStructuredJSON: async () => null,
        };
    }
}

function loadDedupHelper() {
    try {
        return require('../questions/dedupAndLevelCheck');
    } catch (_err) {
        return null;
    }
}

function computeContentHash(text) {
    const normalized = String(text || '')
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim();
    return crypto.createHash('sha256').update(normalized, 'utf8').digest('hex');
}

function extractTokens(text) {
    const dedup = loadDedupHelper();
    if (dedup && typeof dedup.extractTokens === 'function') {
        try {
            const res = dedup.extractTokens(String(text || ''));
            if (Array.isArray(res)) return res;
            if (res instanceof Set) return Array.from(res);
        } catch (_err) {
            // Fall back to local tokenizer
        }
    }

    const rawTokens = String(text || '')
        .toLowerCase()
        .replace(/[^a-z0-9_+#]+/g, ' ')
        .trim()
        .split(/\s+/)
        .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));

    return Array.from(new Set(rawTokens));
}

function jaccardSimilarity(tokensA, tokensB) {
    const dedup = loadDedupHelper();
    if (dedup && typeof dedup.jaccardSimilarity === 'function') {
        try {
            const sim = dedup.jaccardSimilarity(tokensA, tokensB);
            if (typeof sim === 'number' && Number.isFinite(sim)) return sim;
        } catch (_err) {
            // Fall back to local calculation
        }
    }

    const setA = new Set(Array.isArray(tokensA) ? tokensA : []);
    const setB = new Set(Array.isArray(tokensB) ? tokensB : []);
    if (setA.size === 0 && setB.size === 0) return 0;

    let intersection = 0;
    for (const item of setA) {
        if (setB.has(item)) intersection += 1;
    }
    const union = setA.size + setB.size - intersection;
    return union === 0 ? 0 : intersection / union;
}

function stripCodeFromMarkdown(markdown) {
    return String(markdown || '')
        .replace(/```[\s\S]*?```/g, ' ')
        .replace(/~~~[\s\S]*?~~~/g, ' ')
        .replace(/`[^`\n]+`/g, ' ');
}

function stripHtmlTags(html) {
    return String(html || '')
        .replace(/<[^>]*>/g, ' ')
        .replace(/&nbsp;/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function stripHtmlCodeElements(html) {
    return String(html || '')
        .replace(/<pre\b[^>]*>[\s\S]*?<\/pre>/gi, ' ')
        .replace(/<code\b[^>]*>[\s\S]*?<\/code>/gi, ' ');
}

function detectXssPayload(rawText, renderedHtml = '') {
    const reasons = [];
    const htmlStr = String(renderedHtml || '');
    const textStr = String(rawText || '');
    const decodedHtml = decodeHtmlEntitiesForXssCheck(htmlStr);
    const decodedText = decodeHtmlEntitiesForXssCheck(textStr);

    for (const pattern of DANGEROUS_HTML_PATTERNS) {
        if (
            pattern.test(htmlStr) ||
            pattern.test(textStr) ||
            pattern.test(decodedHtml) ||
            pattern.test(decodedText)
        ) {
            reasons.push('Dangerous HTML/XSS payload detected');
            break;
        }
    }

    for (const pattern of DANGEROUS_MARKDOWN_PATTERNS) {
        if (pattern.test(textStr) || pattern.test(decodedText)) {
            reasons.push('Unsafe script URL scheme detected');
            break;
        }
    }

    return reasons;
}

function sanitizePlainOrMarkdown(text) {
    const raw = String(text || '');
    const stripped = sanitizeHtml(raw, {
        allowedTags: [],
        allowedAttributes: {},
        disallowedTagsMode: 'discard',
    });
    return stripped
        .replace(
            /\]\(\s*(?:javascript|vbscript|data\s*:\s*text\/html)\s*:[^)]*\)/gi,
            '](#blocked)'
        )
        .trim();
}

function sanitizeMarkdown(markdownBody) {
    const source = String(markdownBody || '');
    const rawHtml = marked.parse(source);
    const proseWithoutCode = stripCodeFromMarkdown(source);
    const htmlWithoutCode = stripHtmlCodeElements(rawHtml);
    const xssReasons = detectXssPayload(proseWithoutCode, htmlWithoutCode);
    const sanitizedHtml = sanitizeHtml(rawHtml, SANITIZE_OPTIONS).trim();
    const visibleText = stripHtmlTags(sanitizedHtml);
    const emptyAfterSanitize = visibleText.length === 0;

    const reasons = [...xssReasons];
    if (emptyAfterSanitize) {
        reasons.push('Content is empty after sanitization');
    }

    return {
        passed: reasons.length === 0,
        dangerousDetected: xssReasons.length > 0,
        emptyAfterSanitize,
        sanitizedHtml,
        visibleText,
        reasons,
    };
}

function checkSafetyHeuristics(text, { requireCode = false, minWords = 12 } = {}) {
    const fullText = String(text || '');
    const prose = stripCodeFromMarkdown(fullText);
    const reasons = [];

    if (PROFANITY_REGEX.test(fullText)) {
        reasons.push('Profanity or abusive language detected');
    }

    for (const spamPattern of SPAM_PHRASES) {
        if (spamPattern.test(fullText)) {
            reasons.push('Spam-like promotional phrasing detected');
            break;
        }
    }

    const urlMatches = prose.match(/https?:\/\/[^\s)]+/gi) || [];
    if (urlMatches.length > 5) {
        reasons.push('Excessive external URLs detected');
    }

    if (/(?!_)(.)\1{9,}/.test(prose)) {
        reasons.push('Repeated character flooding detected');
    }

    const alphaChars = prose.replace(/[^a-zA-Z]/g, '');
    if (alphaChars.length >= 25) {
        const upperChars = alphaChars.replace(/[^A-Z]/g, '').length;
        if (upperChars / alphaChars.length > 0.55) {
            reasons.push('Excessive uppercase shouting detected');
        }
    }

    const proseWords = prose.trim().split(/\s+/).filter(Boolean);
    const allWords = fullText.trim().split(/\s+/).filter(Boolean);
    if (allWords.length < minWords) {
        reasons.push(`Content too brief (minimum ${minWords} words required)`);
    }

    if (proseWords.length >= 6) {
        const alphaWords = proseWords.filter((w) => /[a-zA-Z]{2,}/.test(w));
        if (alphaWords.length >= 6) {
            const wordsWithVowels = alphaWords.filter((w) => /[aeiouyAEIOUY]/.test(w));
            if (wordsWithVowels.length / alphaWords.length < 0.45) {
                reasons.push('Text appears to be gibberish or non-meaningful');
            }
        }
    }

    const hasFencedCode = /```[\s\S]*?\S[\s\S]*?```/.test(fullText);
    const hasInlineCode = /`[^`\n]+`/.test(fullText);
    const hasCode = hasFencedCode || hasInlineCode;

    if (requireCode && !hasCode) {
        reasons.push('Technical depth check failed: include at least one code block or inline code snippet');
    }

    return {
        passed: reasons.length === 0,
        hasCode,
        wordCount: allWords.length,
        urlCount: urlMatches.length,
        reasons,
    };
}

async function checkBlogDuplicate({ title, summary, markdownBody, language, existingId, existingDocs }) {
    const canonical = `${language || 'General'}|${title || ''}|${markdownBody || ''}`;
    const contentHash = computeContentHash(canonical);
    const candidateTokens = extractTokens(`${title || ''} ${summary || ''} ${markdownBody || ''}`);

    let docs = Array.isArray(existingDocs) ? existingDocs : null;
    let skippedDb = false;

    if (!docs) {
        if (mongoose.connection.readyState === 1) {
            const exactQuery = existingId
                ? { contentHash, _id: { $ne: existingId } }
                : { contentHash };
            const exactDoc = await BlogPost.findOne(exactQuery).select('_id').lean();
            if (exactDoc) {
                return {
                    passed: false,
                    contentHash,
                    exactMatch: true,
                    maxSimilarity: 1,
                    matchedId: exactDoc._id ? String(exactDoc._id) : 'existing',
                    skippedDb: false,
                    reasons: ['Exact duplicate blog submission detected'],
                };
            }

            const query = existingId ? { _id: { $ne: existingId } } : {};
            docs = await BlogPost.find(query)
                .sort({ createdAt: -1 })
                .limit(200)
                .select('_id title summary markdownBody contentHash')
                .lean();
        } else {
            docs = [];
            skippedDb = true;
        }
    }

    let exactMatch = false;
    let maxSimilarity = 0;
    let matchedId = null;

    for (const doc of docs) {
        if (existingId && doc._id && String(doc._id) === String(existingId)) {
            continue;
        }
        if (doc.contentHash && doc.contentHash === contentHash) {
            exactMatch = true;
            maxSimilarity = 1;
            matchedId = doc._id ? String(doc._id) : 'existing';
            break;
        }
        const docTokens = extractTokens(`${doc.title || ''} ${doc.summary || ''} ${doc.markdownBody || ''}`);
        const sim = jaccardSimilarity(candidateTokens, docTokens);
        if (sim > maxSimilarity) {
            maxSimilarity = sim;
            if (sim >= 0.78) {
                matchedId = doc._id ? String(doc._id) : 'existing';
            }
        }
    }

    const isDuplicate = exactMatch || maxSimilarity >= 0.78;
    const reasons = [];
    if (exactMatch) {
        reasons.push('Exact duplicate blog submission detected');
    } else if (maxSimilarity >= 0.78) {
        reasons.push(`Near-duplicate blog submission detected (similarity ${maxSimilarity.toFixed(2)})`);
    }

    return {
        passed: !isDuplicate,
        contentHash,
        exactMatch,
        maxSimilarity: Number(maxSimilarity.toFixed(4)),
        matchedId,
        skippedDb,
        reasons,
    };
}

function validateQuizQuestions(questions) {
    const reasons = [];
    const itemErrors = [];

    if (!Array.isArray(questions) || questions.length < 1 || questions.length > 20) {
        reasons.push('Quiz must contain between 1 and 20 questions');
        return { passed: false, reasons, itemErrors };
    }

    const validTypes = new Set(['MCQ', 'FindTheBug', 'FillInBlank']);

    questions.forEach((item, index) => {
        const prefix = `Question ${index + 1}`;
        if (!item || typeof item !== 'object') {
            itemErrors.push(`${prefix}: invalid question object`);
            return;
        }

        if (!validTypes.has(item.type)) {
            itemErrors.push(`${prefix}: type must be MCQ, FindTheBug, or FillInBlank`);
            return;
        }

        const prompt = typeof item.prompt === 'string' ? item.prompt.trim() : '';
        if (!prompt) {
            itemErrors.push(`${prefix}: prompt is required`);
        }

        const explanation = typeof item.explanation === 'string' ? item.explanation.trim() : '';
        if (explanation.length < 10) {
            itemErrors.push(`${prefix}: explanation must be at least 10 characters`);
        }

        if (item.type === 'MCQ') {
            if (!Array.isArray(item.options) || item.options.length !== 4) {
                itemErrors.push(`${prefix}: MCQ must have exactly 4 options`);
            } else {
                const normalized = item.options.map((opt) =>
                    typeof opt === 'string' ? opt.trim() : ''
                );
                if (normalized.some((opt) => opt.length === 0)) {
                    itemErrors.push(`${prefix}: all 4 MCQ options must be non-empty`);
                } else {
                    const distinct = new Set(normalized.map((opt) => opt.toLowerCase()));
                    if (distinct.size !== 4) {
                        itemErrors.push(`${prefix}: all 4 MCQ options must be distinct`);
                    }
                }
            }

            if (
                !Number.isInteger(item.correctIndex) ||
                item.correctIndex < 0 ||
                item.correctIndex > 3
            ) {
                itemErrors.push(`${prefix}: correctIndex must be an integer between 0 and 3`);
            }
        } else if (item.type === 'FindTheBug') {
            const codeBlock = typeof item.codeBlock === 'string' ? item.codeBlock : '';
            const lines = codeBlock.replace(/\r\n/g, '\n').split('\n');
            const nonEmptyLines = lines.filter((line) => line.trim().length > 0);
            if (lines.length < 2 || nonEmptyLines.length < 2) {
                itemErrors.push(`${prefix}: FindTheBug codeBlock must have at least 2 lines`);
            } else if (
                !Number.isInteger(item.buggyLineIndex) ||
                item.buggyLineIndex < 0 ||
                item.buggyLineIndex >= lines.length
            ) {
                itemErrors.push(`${prefix}: buggyLineIndex must reference a valid line in codeBlock`);
            }
        } else if (item.type === 'FillInBlank') {
            const blankAnswer = typeof item.blankAnswer === 'string' ? item.blankAnswer.trim() : '';
            const codeBlock = typeof item.codeBlock === 'string' ? item.codeBlock : '';
            if (!blankAnswer) {
                itemErrors.push(`${prefix}: blankAnswer is required for FillInBlank`);
            }
            if (!hasBlankMarker(prompt, blankAnswer) && !hasBlankMarker(codeBlock, blankAnswer)) {
                itemErrors.push(`${prefix}: FillInBlank must contain a ___ blank marker`);
            }
        }
    });

    reasons.push(...itemErrors);
    return {
        passed: reasons.length === 0,
        reasons,
        itemErrors,
    };
}

async function checkQuizDuplicate({ title, description, language, tier, difficulty, questions, existingId, existingDocs }) {
    const questionsText = (Array.isArray(questions) ? questions : [])
        .map((q) => [q.type, q.prompt, q.codeBlock, ...(q.options || []), q.blankAnswer, q.explanation].join(' '))
        .join(' | ');

    const canonical = `${language || ''}|${tier || ''}|${difficulty || ''}|${title || ''}|${questionsText}`;
    const contentHash = computeContentHash(canonical);
    const candidateTokens = extractTokens(`${title || ''} ${description || ''} ${questionsText}`);

    let docs = Array.isArray(existingDocs) ? existingDocs : null;
    let skippedDb = false;

    if (!docs) {
        if (mongoose.connection.readyState === 1) {
            const exactQuery = existingId
                ? { contentHash, _id: { $ne: existingId } }
                : { contentHash };
            const exactDoc = await UserQuiz.findOne(exactQuery).select('_id').lean();
            if (exactDoc) {
                return {
                    passed: false,
                    contentHash,
                    exactMatch: true,
                    maxSimilarity: 1,
                    matchedId: exactDoc._id ? String(exactDoc._id) : 'existing',
                    skippedDb: false,
                    reasons: ['Exact duplicate quiz submission detected'],
                };
            }

            const query = existingId ? { _id: { $ne: existingId } } : {};
            docs = await UserQuiz.find(query)
                .sort({ createdAt: -1 })
                .limit(200)
                .select('_id title description questions contentHash')
                .lean();
        } else {
            docs = [];
            skippedDb = true;
        }
    }

    let exactMatch = false;
    let maxSimilarity = 0;
    let matchedId = null;

    for (const doc of docs) {
        if (existingId && doc._id && String(doc._id) === String(existingId)) {
            continue;
        }
        if (doc.contentHash && doc.contentHash === contentHash) {
            exactMatch = true;
            maxSimilarity = 1;
            matchedId = doc._id ? String(doc._id) : 'existing';
            break;
        }
        const docQText = (Array.isArray(doc.questions) ? doc.questions : [])
            .map((q) => [q.type, q.prompt, q.codeBlock, ...(q.options || []), q.blankAnswer, q.explanation].join(' '))
            .join(' ');
        const docTokens = extractTokens(`${doc.title || ''} ${doc.description || ''} ${docQText}`);
        const sim = jaccardSimilarity(candidateTokens, docTokens);
        if (sim > maxSimilarity) {
            maxSimilarity = sim;
            if (sim >= 0.78) {
                matchedId = doc._id ? String(doc._id) : 'existing';
            }
        }
    }

    const isDuplicate = exactMatch || maxSimilarity >= 0.78;
    const reasons = [];
    if (exactMatch) {
        reasons.push('Exact duplicate quiz submission detected');
    } else if (maxSimilarity >= 0.78) {
        reasons.push(`Near-duplicate quiz submission detected (similarity ${maxSimilarity.toFixed(2)})`);
    }

    return {
        passed: !isDuplicate,
        contentHash,
        exactMatch,
        maxSimilarity: Number(maxSimilarity.toFixed(4)),
        matchedId,
        skippedDb,
        reasons,
    };
}

async function runOptionalAIBlogCheck({ title, summary, markdownBody, language, topic }) {
    const aiClient = loadAIClient();
    if (!aiClient || typeof aiClient.isAIConfigured !== 'function' || !aiClient.isAIConfigured()) {
        return { checked: false, passed: true, score: null, note: 'AI quality check skipped (unconfigured)' };
    }

    try {
        const systemPrompt =
            'You are a community technical blog moderator. Evaluate relevance, technical accuracy, and spam/harmfulness. Return strict JSON: { "relevant": boolean, "accurate": boolean, "isSpamOrHarmful": boolean, "score": number (0-100), "note": string }.';
        const userPrompt = [
            `Language: ${language || 'General'} | Topic: ${topic || 'General'}`,
            `Title: ${title}`,
            `Summary: ${summary || ''}`,
            `Body:\n${String(markdownBody || '').slice(0, 3000)}`,
        ].join('\n');

        const result = await aiClient.generateStructuredJSON({
            systemPrompt,
            userPrompt,
            temperature: 0.2,
            timeoutMs: 10000,
        });
        if (!result || typeof result !== 'object') {
            return { checked: false, passed: true, score: null, note: 'AI quality check unavailable' };
        }

        const aiScore = typeof result.score === 'number' && Number.isFinite(result.score)
            ? Math.max(0, Math.min(100, Math.round(result.score)))
            : 75;
        const flagged = Boolean(result.isSpamOrHarmful) || aiScore < 35;

        return {
            checked: true,
            passed: !flagged,
            score: aiScore,
            relevant: result.relevant !== false,
            accurate: result.accurate !== false,
            note: typeof result.note === 'string' ? result.note.slice(0, 300) : '',
        };
    } catch (_err) {
        return { checked: false, passed: true, score: null, note: 'AI quality check errored safely' };
    }
}

async function runOptionalAIQuizCheck({ title, language, tier, difficulty, questions }) {
    const aiClient = loadAIClient();
    if (!aiClient || typeof aiClient.isAIConfigured !== 'function' || !aiClient.isAIConfigured()) {
        return { checked: false, passed: true, score: null, note: 'AI accuracy audit skipped (unconfigured)' };
    }

    try {
        const sample = (Array.isArray(questions) ? questions : []).slice(0, 5);
        const systemPrompt =
            'You are a computer science quiz auditor. Spot-check correctness, level alignment, and spam/harmfulness. Return strict JSON: { "accurate": boolean, "levelAligned": boolean, "isSpamOrHarmful": boolean, "score": number (0-100), "note": string }.';
        const userPrompt = [
            `Title: ${title} | Language: ${language} | Tier: ${tier} | Difficulty: ${difficulty}`,
            `Sample Questions:\n${JSON.stringify(sample).slice(0, 3000)}`,
        ].join('\n');

        const result = await aiClient.generateStructuredJSON({
            systemPrompt,
            userPrompt,
            temperature: 0.2,
            timeoutMs: 10000,
        });
        if (!result || typeof result !== 'object') {
            return { checked: false, passed: true, score: null, note: 'AI accuracy audit unavailable' };
        }

        const aiScore = typeof result.score === 'number' && Number.isFinite(result.score)
            ? Math.max(0, Math.min(100, Math.round(result.score)))
            : 75;
        const flagged = Boolean(result.isSpamOrHarmful) || aiScore < 35;

        return {
            checked: true,
            passed: !flagged,
            score: aiScore,
            accurate: result.accurate !== false,
            levelAligned: result.levelAligned !== false,
            note: typeof result.note === 'string' ? result.note.slice(0, 300) : '',
        };
    } catch (_err) {
        return { checked: false, passed: true, score: null, note: 'AI accuracy audit errored safely' };
    }
}

async function verifyBlogSubmission(input = {}, options = {}) {
    const title = typeof input.title === 'string' ? input.title.trim() : '';
    const rawSummary = typeof input.summary === 'string' ? input.summary.trim() : '';
    const summary = sanitizePlainOrMarkdown(rawSummary);
    const markdownBody = typeof input.markdownBody === 'string' ? input.markdownBody.trim() : '';
    const language = typeof input.language === 'string' ? input.language.trim() : '';
    const topic = typeof input.topic === 'string' ? input.topic.trim() : 'General';
    const existingId = input.existingId || null;

    // 1. Schema & Length
    const schemaReasons = [];
    if (title.length < 6) {
        schemaReasons.push('Title must be at least 6 characters');
    }
    if (title.length > 160) {
        schemaReasons.push('Title must be at most 160 characters');
    }
    if (markdownBody.length < 120) {
        schemaReasons.push('Markdown body must be at least 120 characters');
    }
    if (!BLOG_LANGUAGES.includes(language)) {
        schemaReasons.push(`Language must be one of: ${BLOG_LANGUAGES.join(', ')}`);
    }
    if (rawSummary.length > 400) {
        schemaReasons.push('Summary must be at most 400 characters');
    }
    const schemaCheck = {
        passed: schemaReasons.length === 0,
        reasons: schemaReasons,
    };

    // 2. Sanitization & XSS Guard
    const sanitizationCheck = sanitizeMarkdown(markdownBody);
    const summaryXss = detectXssPayload(rawSummary, rawSummary);
    if (summaryXss.length > 0) {
        sanitizationCheck.passed = false;
        sanitizationCheck.dangerousDetected = true;
        for (const r of summaryXss) {
            if (!sanitizationCheck.reasons.includes(r)) {
                sanitizationCheck.reasons.push(r);
            }
        }
    }

    // 3. Quality & Safety Heuristics
    const qualityCheck = checkSafetyHeuristics(`${title}\n${summary}\n${markdownBody}`, {
        requireCode: true,
        minWords: 15,
    });

    // 4. Duplicate Check
    const duplicateCheck = await checkBlogDuplicate({
        title,
        summary,
        markdownBody,
        language,
        existingId,
        existingDocs: options.existingDocs,
    });

    // 5. Optional AI Quality Check
    const aiCheck = await runOptionalAIBlogCheck({
        title,
        summary,
        markdownBody,
        language,
        topic,
    });

    // Score calculation
    let score = 100;
    if (!schemaCheck.passed) score -= 35;
    if (!sanitizationCheck.passed) score -= 45;
    if (!qualityCheck.passed) score -= Math.min(35, qualityCheck.reasons.length * 15);
    if (!duplicateCheck.passed) score -= 40;
    if (aiCheck.checked && typeof aiCheck.score === 'number') {
        score = Math.round(score * 0.7 + aiCheck.score * 0.3);
    }
    score = Math.max(0, Math.min(100, score));

    const passed =
        schemaCheck.passed &&
        sanitizationCheck.passed &&
        qualityCheck.passed &&
        duplicateCheck.passed &&
        aiCheck.passed;

    const status = passed ? 'pending_admin' : 'rejected_auto';
    const checkedAt = new Date();

    const checks = {
        schema: schemaCheck,
        sanitization: {
            passed: sanitizationCheck.passed,
            dangerousDetected: sanitizationCheck.dangerousDetected,
            emptyAfterSanitize: sanitizationCheck.emptyAfterSanitize,
            reasons: sanitizationCheck.reasons,
        },
        quality: qualityCheck,
        duplicate: {
            passed: duplicateCheck.passed,
            exactMatch: duplicateCheck.exactMatch,
            maxSimilarity: duplicateCheck.maxSimilarity,
            matchedId: duplicateCheck.matchedId,
            reasons: duplicateCheck.reasons,
        },
        ai: aiCheck,
    };

    return {
        passed,
        score,
        status,
        sanitizedHtml: sanitizationCheck.sanitizedHtml,
        sanitizedSummary: summary,
        contentHash: duplicateCheck.contentHash,
        autoCheckReport: {
            passed,
            score,
            checks,
            checkedAt,
        },
    };
}

async function verifyQuizSubmission(input = {}, options = {}) {
    const title = typeof input.title === 'string' ? input.title.trim() : '';
    const description = typeof input.description === 'string' ? input.description.trim() : '';
    const language = typeof input.language === 'string' ? input.language.trim() : '';
    const tier = typeof input.tier === 'string' && input.tier.trim() ? input.tier.trim() : 'Basic';
    const difficulty = typeof input.difficulty === 'string' && input.difficulty.trim() ? input.difficulty.trim() : 'Easy';
    const questions = Array.isArray(input.questions) ? input.questions : [];
    const existingId = input.existingId || null;

    // 1. Schema & Structure
    const schemaReasons = [];
    if (title.length < 5) {
        schemaReasons.push('Quiz title must be at least 5 characters');
    }
    if (title.length > 160) {
        schemaReasons.push('Quiz title must be at most 160 characters');
    }
    if (description.length > 600) {
        schemaReasons.push('Quiz description must be at most 600 characters');
    }
    if (!SUPPORTED_LANGUAGES.includes(language)) {
        schemaReasons.push(`Language must be one of: ${SUPPORTED_LANGUAGES.join(', ')}`);
    }
    if (!TIERS.includes(tier)) {
        schemaReasons.push(`Tier must be one of: ${TIERS.join(', ')}`);
    }
    if (!DIFFS.includes(difficulty)) {
        schemaReasons.push(`Difficulty must be one of: ${DIFFS.join(', ')}`);
    }

    const questionStructure = validateQuizQuestions(questions);
    schemaReasons.push(...questionStructure.reasons);

    const schemaCheck = {
        passed: schemaReasons.length === 0,
        questionCount: questions.length,
        reasons: schemaReasons,
    };

    // 2. Sanitization & Safety across all prompts, options, explanations, title, description
    const safetyReasons = [];
    const nonCodeTexts = [title, description];
    const codeTexts = [];

    for (const q of questions) {
        if (!q || typeof q !== 'object') continue;
        if (typeof q.prompt === 'string') nonCodeTexts.push(q.prompt);
        if (typeof q.explanation === 'string') nonCodeTexts.push(q.explanation);
        if (typeof q.blankAnswer === 'string') nonCodeTexts.push(q.blankAnswer);
        if (Array.isArray(q.options)) {
            q.options.forEach((opt) => {
                if (typeof opt === 'string') nonCodeTexts.push(opt);
            });
        }
        if (Array.isArray(q.acceptableAnswers)) {
            q.acceptableAnswers.forEach((ans) => {
                if (typeof ans === 'string') nonCodeTexts.push(ans);
            });
        }
        if (typeof q.codeBlock === 'string' && q.codeBlock.trim()) {
            codeTexts.push(q.codeBlock);
        }
    }

    for (const textField of nonCodeTexts) {
        const xss = detectXssPayload(textField, textField);
        if (xss.length > 0) {
            safetyReasons.push(...xss);
            break;
        }
    }

    const combinedProseText = nonCodeTexts.join('\n');
    const heuristics = checkSafetyHeuristics(combinedProseText, {
        requireCode: false,
        minWords: 5,
    });
    for (const reason of heuristics.reasons) {
        if (!safetyReasons.includes(reason)) {
            safetyReasons.push(reason);
        }
    }

    // Check raw codeBlocks only for profanity/spam (not prose shouting/gibberish/repetition)
    if (codeTexts.length > 0) {
        const combinedCode = codeTexts.join('\n');
        if (PROFANITY_REGEX.test(combinedCode)) {
            const msg = 'Profanity or abusive language detected';
            if (!safetyReasons.includes(msg)) safetyReasons.push(msg);
        }
        for (const spamPattern of SPAM_PHRASES) {
            if (spamPattern.test(combinedCode)) {
                const msg = 'Spam-like promotional phrasing detected';
                if (!safetyReasons.includes(msg)) safetyReasons.push(msg);
                break;
            }
        }
    }

    const safetyCheck = {
        passed: safetyReasons.length === 0,
        reasons: safetyReasons,
    };

    // 3. Duplicate Check
    const duplicateCheck = await checkQuizDuplicate({
        title,
        description,
        language,
        tier,
        difficulty,
        questions,
        existingId,
        existingDocs: options.existingDocs,
    });

    // 4. Optional AI Accuracy Audit
    const aiCheck = await runOptionalAIQuizCheck({
        title,
        language,
        tier,
        difficulty,
        questions,
    });

    // Score calculation
    let score = 100;
    if (!schemaCheck.passed) score -= Math.min(45, schemaCheck.reasons.length * 15);
    if (!safetyCheck.passed) score -= Math.min(45, safetyCheck.reasons.length * 20);
    if (!duplicateCheck.passed) score -= 40;
    if (aiCheck.checked && typeof aiCheck.score === 'number') {
        score = Math.round(score * 0.7 + aiCheck.score * 0.3);
    }
    score = Math.max(0, Math.min(100, score));

    const passed =
        schemaCheck.passed &&
        safetyCheck.passed &&
        duplicateCheck.passed &&
        aiCheck.passed;

    const status = passed ? 'pending_admin' : 'rejected_auto';
    const checkedAt = new Date();

    const checks = {
        schema: schemaCheck,
        safety: safetyCheck,
        duplicate: {
            passed: duplicateCheck.passed,
            exactMatch: duplicateCheck.exactMatch,
            maxSimilarity: duplicateCheck.maxSimilarity,
            matchedId: duplicateCheck.matchedId,
            reasons: duplicateCheck.reasons,
        },
        ai: aiCheck,
    };

    return {
        passed,
        score,
        status,
        contentHash: duplicateCheck.contentHash,
        autoCheckReport: {
            passed,
            score,
            checks,
            checkedAt,
        },
    };
}

module.exports = {
    verifyBlogSubmission,
    verifyQuizSubmission,
    sanitizeMarkdown,
    sanitizePlainOrMarkdown,
    checkSafetyHeuristics,
    validateQuizQuestions,
    checkBlogDuplicate,
    checkQuizDuplicate,
    computeContentHash,
    extractTokens,
    jaccardSimilarity,
};
