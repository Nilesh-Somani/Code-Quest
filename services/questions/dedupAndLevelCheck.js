const crypto = require('crypto');
const Question = require('../../models/Question');
const QuestionDraft = require('../../models/QuestionDraft');
const { SUPPORTED_LANGUAGES, TIERS, DIFFS } = require('../../utils/ranks');
const { isAIConfigured, generateStructuredJSON } = require('../ai/aiClient');
const { hasBlankMarker } = require('../../utils/fillBlank');

const VALID_TYPES = [
    'MCQ',
    'Puzzle',
    'Promotional',
    'FindTheBug',
    'FillInBlank',
    'CodeChallenge',
];

const ADVANCED_KEYWORDS_RE =
    /\b(semaphore|mutex|metaclass|window\s+function|event\s+loop\s+microtask|red-black\s+tree|lock-free|coroutine|memory\s+barrier|vtable|virtual\s+table|cte\s+recursive)\b|template\s*</i;

const PUZZLE_LINE_BOUNDS = {
    Basic: { min: 6, max: 7 },
    Intermediate: { min: 6, max: 10 },
    Advanced: { min: 7, max: 14 },
};

function stripComments(str) {
    return String(str || '')
        .replace(/\/\*[\s\S]*?\*\//g, ' ')
        .replace(/\/\/.*$/gm, ' ')
        .replace(/--\s.*$/gm, ' ')
        .replace(/(^|\s)#(?!include\b|define\b|ifdef\b|ifndef\b|endif\b|pragma\b).*$/gm, '$1 ');
}

function normalizeTextFragment(str) {
    return stripComments(str)
        .toLowerCase()
        .replace(/[^\w\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function normalizeCodeForHash(str) {
    return stripComments(str)
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim();
}

function normalizeQuestionText(q = {}) {
    const puzzleJoined = Array.isArray(q.puzzleText)
        ? q.puzzleText.join('\n')
        : String(q.puzzleText || '');

    const combined = [
        q.question || '',
        q.codeBlock || '',
        q.starterCode || '',
        q.functionName || '',
        puzzleJoined,
        q.story || '',
    ].join('\n');

    return normalizeTextFragment(combined);
}

function computeContentHash(q = {}) {
    const puzzleJoined = Array.isArray(q.puzzleText)
        ? q.puzzleText.join('\n')
        : String(q.puzzleText || '');

    const payload = [
        String(q.language || '').trim().toLowerCase(),
        String(q.type || '').trim().toLowerCase(),
        normalizeTextFragment(q.question || ''),
        normalizeCodeForHash(q.codeBlock || ''),
        normalizeCodeForHash(puzzleJoined),
        normalizeCodeForHash(q.starterCode || ''),
        String(q.functionName || '').trim().toLowerCase(),
    ].join('\n|\n');

    return crypto.createHash('sha256').update(payload).digest('hex');
}

function extractTokens(text) {
    const cleaned = String(text || '').toLowerCase();
    const matches = cleaned.match(/[a-z0-9_+#]+/g) || [];
    const seen = new Set();
    const tokens = [];

    for (const token of matches) {
        if (token.length < 2 || seen.has(token)) continue;
        seen.add(token);
        tokens.push(token);
        if (tokens.length >= 120) break;
    }

    return tokens;
}

function jaccardSimilarity(tokensA, tokensB) {
    const setA = new Set(Array.isArray(tokensA) ? tokensA : []);
    const setB = new Set(Array.isArray(tokensB) ? tokensB : []);
    if (setA.size === 0 || setB.size === 0) return 0;

    let intersection = 0;
    for (const item of setA) {
        if (setB.has(item)) intersection += 1;
    }

    const union = setA.size + setB.size - intersection;
    return union === 0 ? 0 : intersection / union;
}

function validateQuestionStructure(q) {
    const errors = [];
    if (!q || typeof q !== 'object') {
        return { valid: false, errors: ['Question payload must be an object.'] };
    }

    if (!VALID_TYPES.includes(q.type)) {
        errors.push(`Invalid type "${q.type}". Must be one of: ${VALID_TYPES.join(', ')}.`);
    }
    if (!SUPPORTED_LANGUAGES.includes(q.language)) {
        errors.push(`Invalid language "${q.language}".`);
    }
    if (!TIERS.includes(q.tier)) {
        errors.push(`Invalid tier "${q.tier}".`);
    }
    if (!DIFFS.includes(q.difficulty)) {
        errors.push(`Invalid difficulty "${q.difficulty}".`);
    }
    if (typeof q.story !== 'string' || !q.story.trim()) {
        errors.push('story must be a non-empty string.');
    }
    if (typeof q.explanation !== 'string' || !q.explanation.trim()) {
        errors.push('explanation must be a non-empty string.');
    }

    if (q.type === 'MCQ' || q.type === 'Promotional') {
        if (typeof q.question !== 'string' || !q.question.trim()) {
            errors.push(`${q.type} requires a non-empty question.`);
        }
        if (!Array.isArray(q.options) || q.options.length !== 4) {
            errors.push(`${q.type} requires exactly 4 options.`);
        } else {
            const trimmed = q.options.map((opt) => (typeof opt === 'string' ? opt.trim() : ''));
            if (trimmed.some((opt) => !opt)) {
                errors.push('All 4 options must be non-empty strings.');
            }
            if (new Set(trimmed.map((opt) => opt.toLowerCase())).size !== 4) {
                errors.push('All 4 options must be distinct.');
            }
        }
        if (!Number.isInteger(q.correctIndex) || q.correctIndex < 0 || q.correctIndex > 3) {
            errors.push('correctIndex must be an integer between 0 and 3.');
        }
    } else if (q.type === 'Puzzle') {
        if (!Array.isArray(q.puzzleText) || q.puzzleText.length < 6) {
            errors.push('Puzzle requires puzzleText with at least 6 lines.');
        } else if (q.puzzleText.some((line) => typeof line !== 'string' || !line.trim())) {
            errors.push('Puzzle lines must all be non-empty strings.');
        }
    } else if (q.type === 'FindTheBug') {
        if (typeof q.question !== 'string' || !q.question.trim()) {
            errors.push('FindTheBug requires a non-empty question.');
        }
        if (typeof q.codeBlock !== 'string' || !q.codeBlock.trim()) {
            errors.push('FindTheBug requires a non-empty codeBlock.');
        } else {
            const lines = q.codeBlock.split('\n');
            if (
                !Number.isInteger(q.buggyLineIndex) ||
                q.buggyLineIndex < 0 ||
                q.buggyLineIndex >= lines.length
            ) {
                errors.push(
                    `buggyLineIndex must be an integer within 0..${Math.max(0, lines.length - 1)}.`
                );
            }
        }
    } else if (q.type === 'FillInBlank') {
        if (typeof q.question !== 'string' || !q.question.trim()) {
            errors.push('FillInBlank requires a non-empty question.');
        }
        if (typeof q.blankAnswer !== 'string' || !q.blankAnswer.trim()) {
            errors.push('FillInBlank requires a non-empty blankAnswer.');
        }
        const hasMarker =
            hasBlankMarker(q.question, q.blankAnswer) ||
            hasBlankMarker(q.codeBlock, q.blankAnswer);
        if (!hasMarker) {
            errors.push(
                'FillInBlank requires a blank marker (e.g. "_" matching blankAnswer length or "___") in question or codeBlock.'
            );
        }
    } else if (q.type === 'CodeChallenge') {
        if (typeof q.question !== 'string' || !q.question.trim()) {
            errors.push('CodeChallenge requires a non-empty question.');
        }
        if (typeof q.starterCode !== 'string' || !q.starterCode.trim()) {
            errors.push('CodeChallenge requires a non-empty starterCode.');
        }
        if (typeof q.functionName !== 'string' || !q.functionName.trim()) {
            errors.push('CodeChallenge requires a non-empty functionName.');
        } else if (!/^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(q.functionName.trim())) {
            errors.push(
                'CodeChallenge functionName must be a valid identifier matching /^[a-zA-Z_$][a-zA-Z0-9_$]*$/.'
            );
        }
        if (!Array.isArray(q.testCases) || q.testCases.length === 0) {
            errors.push('CodeChallenge requires a non-empty testCases array.');
        } else {
            q.testCases.forEach((tc, idx) => {
                if (!tc || typeof tc !== 'object' || !Array.isArray(tc.input)) {
                    errors.push(`testCases[${idx}].input must be an array.`);
                }
                if (!tc || tc.expected === undefined) {
                    errors.push(`testCases[${idx}].expected is required.`);
                }
            });
        }
    }

    return {
        valid: errors.length === 0,
        errors,
    };
}

function checkLevelAlignment(q = {}) {
    let score = 100;
    const reasons = [];

    const combinedRaw = [
        q.question || '',
        q.codeBlock || '',
        q.starterCode || '',
        Array.isArray(q.puzzleText) ? q.puzzleText.join('\n') : '',
        q.story || '',
        q.explanation || '',
    ].join('\n');

    const isBasicTier = q.tier === 'Basic';
    if (isBasicTier && ADVANCED_KEYWORDS_RE.test(combinedRaw)) {
        score -= 50;
        reasons.push(`Advanced concept detected in ${q.tier}/${q.difficulty || 'Easy'} question.`);
    }

    if (q.type === 'Puzzle' && Array.isArray(q.puzzleText)) {
        const bounds = PUZZLE_LINE_BOUNDS[q.tier] || PUZZLE_LINE_BOUNDS.Basic;
        const lineCount = q.puzzleText.length;
        if (lineCount < bounds.min || lineCount > bounds.max) {
            score -= 45;
            reasons.push(
                `Puzzle line count (${lineCount}) outside ${q.tier} range (${bounds.min}-${bounds.max}).`
            );
        }
    }

    const codeBlock = typeof q.codeBlock === 'string' ? q.codeBlock : '';
    if (codeBlock) {
        const codeLines = codeBlock.split('\n');
        if (q.tier === 'Basic' && (codeLines.length > 25 || codeBlock.length > 1500)) {
            score -= 35;
            reasons.push('Code block is too long for Basic tier.');
        } else if (codeLines.length > 60 || codeBlock.length > 4000) {
            score -= 30;
            reasons.push('Code block exceeds maximum recommended length.');
        }
        if (q.type === 'FindTheBug' && codeLines.length < 2) {
            score -= 45;
            reasons.push('FindTheBug codeBlock must contain at least 2 lines.');
        }
    }

    if (q.tier === 'Advanced' && q.difficulty === 'Hard') {
        const contentLen =
            (q.question || '').trim().length +
            codeBlock.trim().length +
            (q.starterCode || '').trim().length;
        const puzzleLen = Array.isArray(q.puzzleText) ? q.puzzleText.join('').length : 0;
        if (contentLen + puzzleLen < 25) {
            score -= 45;
            reasons.push('Challenge appears too brief for Advanced/Hard.');
        }
    }

    const clampedScore = Math.max(0, Math.min(100, score));
    const aligned = clampedScore >= 60;

    return {
        aligned,
        score: clampedScore,
        reason: reasons.length > 0 ? reasons.join(' ') : 'OK',
    };
}

async function verifyWithAI(candidate) {
    const systemPrompt =
        'You are a strict computer science curriculum reviewer. Return JSON only: {"valid": boolean, "aligned": boolean, "reason": string}.';
    const userPrompt = JSON.stringify({
        language: candidate.language,
        tier: candidate.tier,
        difficulty: candidate.difficulty,
        type: candidate.type,
        topic: candidate.topic,
        question: candidate.question,
        codeBlock: candidate.codeBlock,
        options: candidate.options,
        correctIndex: candidate.correctIndex,
        puzzleText: candidate.puzzleText,
        buggyLineIndex: candidate.buggyLineIndex,
        blankAnswer: candidate.blankAnswer,
        starterCode: candidate.starterCode,
        functionName: candidate.functionName,
    });

    const result = await generateStructuredJSON({
        systemPrompt,
        userPrompt,
        temperature: 0.1,
        timeoutMs: 10000,
    });

    if (!result || typeof result !== 'object') {
        return { passed: true, reason: 'AI verification skipped/unavailable' };
    }
    if (result.valid === false || result.aligned === false) {
        return {
            passed: false,
            reason: result.reason || 'Rejected by AI secondary level/accuracy check',
        };
    }
    return { passed: true, reason: 'OK' };
}

function normalizeTestCases(rawTestCases) {
    if (!Array.isArray(rawTestCases)) return [];
    return rawTestCases.map((tc) => ({
        input: Array.isArray(tc && tc.input) ? tc.input : [],
        expected: tc ? tc.expected : undefined,
        description: typeof (tc && tc.description) === 'string' ? tc.description.trim() : '',
        isHidden: Boolean(tc && tc.isHidden),
    }));
}

function buildQuestionDocumentFields(candidate, { contentHash, tokens, qualityScore } = {}) {
    return {
        type: candidate.type,
        language: candidate.language,
        tier: candidate.tier,
        difficulty: candidate.difficulty,
        topic:
            typeof candidate.topic === 'string' && candidate.topic.trim()
                ? candidate.topic.trim()
                : 'Fundamentals',
        story: candidate.story.trim(),
        question: typeof candidate.question === 'string' ? candidate.question.trim() : undefined,
        codeBlock: typeof candidate.codeBlock === 'string' ? candidate.codeBlock : '',
        options: Array.isArray(candidate.options)
            ? candidate.options.map((o) => String(o).trim())
            : undefined,
        correctIndex: candidate.correctIndex,
        puzzleText: Array.isArray(candidate.puzzleText)
            ? candidate.puzzleText.map((l) => String(l))
            : undefined,
        buggyLineIndex: candidate.buggyLineIndex,
        blankAnswer:
            typeof candidate.blankAnswer === 'string' ? candidate.blankAnswer.trim() : undefined,
        acceptableAnswers: Array.isArray(candidate.acceptableAnswers)
            ? candidate.acceptableAnswers.map((a) => String(a).trim()).filter(Boolean)
            : [],
        starterCode: typeof candidate.starterCode === 'string' ? candidate.starterCode : '',
        functionName:
            typeof candidate.functionName === 'string' ? candidate.functionName.trim() : '',
        testCases: normalizeTestCases(candidate.testCases),
        timeLimitMs: Number.isFinite(Number(candidate.timeLimitMs))
            ? Math.max(200, Math.min(5000, Math.round(Number(candidate.timeLimitMs))))
            : 2000,
        explanation: candidate.explanation.trim(),
        hint: typeof candidate.hint === 'string' ? candidate.hint.trim() : '',
        source: candidate.source || 'ai',
        authorId: candidate.authorId || null,
        contentHash,
        tokens,
        qualityScore,
        aiMeta: candidate.aiMeta || undefined,
    };
}

async function validateAndDeduplicateCandidate(
    candidate,
    {
        skipAISecondary = false,
        checkDrafts = false,
        extraHashes = null,
        extraTokens = null,
    } = {}
) {
    const structure = validateQuestionStructure(candidate);
    if (!structure.valid) {
        return {
            valid: false,
            reason: structure.errors.join('; '),
        };
    }

    const contentHash = computeContentHash(candidate);
    if (extraHashes && extraHashes.has(contentHash)) {
        return {
            valid: false,
            reason: 'Exact duplicate detected within batch (contentHash match).',
        };
    }

    const existingExact = await Question.findOne({ contentHash }).select('_id').lean();
    if (existingExact) {
        return {
            valid: false,
            reason: 'Exact duplicate detected (contentHash match).',
        };
    }

    if (checkDrafts) {
        const existingDraft = await QuestionDraft.findOne({
            contentHash,
            status: { $ne: 'rejected' },
        })
            .select('_id')
            .lean();
        if (existingDraft) {
            return {
                valid: false,
                reason: 'Exact duplicate detected in pending/approved drafts (contentHash match).',
            };
        }
    }

    const normalized = normalizeQuestionText(candidate);
    const tokens = extractTokens(`${candidate.topic || ''} ${normalized}`);

    let nearDupQuery = Question.find({
        language: candidate.language,
        tier: candidate.tier,
        status: 'published',
    }).select('tokens');
    if (typeof nearDupQuery.sort === 'function') {
        nearDupQuery = nearDupQuery.sort({ createdAt: -1 });
    }
    const existingDocs = await nearDupQuery.limit(200).lean();

    const tokenPool = [...existingDocs.map((doc) => doc.tokens || [])];
    if (Array.isArray(extraTokens)) {
        tokenPool.push(...extraTokens);
    }

    for (const docTokens of tokenPool) {
        const sim = jaccardSimilarity(tokens, docTokens);
        if (sim >= 0.72) {
            return {
                valid: false,
                reason: `Near-duplicate detected (Jaccard similarity ${sim.toFixed(2)} >= 0.72).`,
            };
        }
    }

    const alignment = checkLevelAlignment(candidate);
    if (!alignment.aligned) {
        return {
            valid: false,
            reason: alignment.reason,
        };
    }

    if (!skipAISecondary && isAIConfigured()) {
        const aiCheck = await verifyWithAI(candidate);
        if (!aiCheck.passed) {
            return {
                valid: false,
                reason: aiCheck.reason,
            };
        }
    }

    return {
        valid: true,
        contentHash,
        tokens,
        qualityScore: alignment.score,
    };
}

async function checkAndInsertQuestion(candidate, { skipAISecondary = false } = {}) {
    const check = await validateAndDeduplicateCandidate(candidate, {
        skipAISecondary,
        checkDrafts: false,
    });
    if (!check.valid) {
        return {
            inserted: false,
            reason: check.reason,
        };
    }

    try {
        const fields = buildQuestionDocumentFields(candidate, {
            contentHash: check.contentHash,
            tokens: check.tokens,
            qualityScore: check.qualityScore,
        });
        const doc = new Question({
            ...fields,
            status: candidate.status || 'published',
        });

        const saved = await doc.save();
        return {
            inserted: true,
            question: saved,
        };
    } catch (err) {
        if (err && err.code === 11000) {
            return {
                inserted: false,
                reason: 'Exact duplicate detected (unique contentHash constraint).',
            };
        }
        return {
            inserted: false,
            reason: err ? err.message : 'Failed to save question.',
        };
    }
}

module.exports = {
    VALID_TYPES,
    PUZZLE_LINE_BOUNDS,
    normalizeQuestionText,
    computeContentHash,
    extractTokens,
    jaccardSimilarity,
    validateQuestionStructure,
    checkLevelAlignment,
    buildQuestionDocumentFields,
    validateAndDeduplicateCandidate,
    checkAndInsertQuestion,
};
