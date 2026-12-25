const {
    isAIConfigured,
    getAIConfig,
    generateStructuredJSONDetailed,
} = require('../ai/aiClient');
const {
    checkAndInsertQuestion,
    validateAndDeduplicateCandidate,
    buildQuestionDocumentFields,
    PUZZLE_LINE_BOUNDS,
} = require('./dedupAndLevelCheck');
const { normalizeBlankMarker } = require('../../utils/fillBlank');

function buildTypeSchemaInstructions(type, tier, language = 'Python') {
    switch (type) {
        case 'CodeChallenge': {
            if (language === 'SQL') {
                return `Each item MUST have:
- "story": short engaging RPG scenario (1-2 sentences)
- "question": clear SQL problem prompt specifying the table schema, filtering/grouping rules, and exact output columns and sort order
- "starterCode": valid read-only SQL SELECT or WITH query stub (no INSERT/UPDATE/DELETE/DROP)
- "functionName": MUST be "sql_query"
- "testCases": array of 4 to 6 test case objects { "input": [{ "schemaSql": "CREATE TABLE ...", "seedSql": "INSERT INTO ..." }], "expected": [{ "col": "val" }], "description": "short label", "isHidden": boolean } with at least 2 public (isHidden: false) and 2 hidden (isHidden: true) tests
- "timeLimitMs": integer timeout in milliseconds (default 2000)
- "explanation": clear explanation of the optimal SQL query
- "hint": short helpful nudge without giving away the query`;
            }
            if (language === 'Java') {
                return `Each item MUST have:
- "story": short engaging RPG scenario (1-2 sentences)
- "question": clear problem prompt describing method behavior, inputs, and return value
- "starterCode": valid Java class Solution { public static ... } stub matching "functionName", using ONLY supported parameter/return types: int, long, double, boolean, String, 1D/2D arrays (int[], long[], double[], boolean[], String[], int[][]), or List<...>
- "functionName": exact static method name inside class Solution matching /^[a-zA-Z_$][a-zA-Z0-9_$]*$/ (e.g. "sumEven" or "reverseWords")
- "testCases": array of 4 to 6 test case objects { "input": [arg1, ...], "expected": expectedValue, "description": "short label", "isHidden": boolean } with at least 2 public (isHidden: false) and 2 hidden (isHidden: true) tests
- "timeLimitMs": integer timeout in milliseconds (default 2000)
- "explanation": clear explanation of the optimal solution
- "hint": short helpful nudge without giving away the solution`;
            }
            if (language === 'C/C++') {
                return `Each item MUST have:
- "story": short engaging RPG scenario (1-2 sentences)
- "question": clear problem prompt describing function behavior, inputs, and return value
- "starterCode": valid free C++ function stub (not inside a class) matching "functionName", using ONLY supported parameter/return types: int, long long, double, bool, string, or vector<...>
- "functionName": exact free C++ function name matching /^[a-zA-Z_$][a-zA-Z0-9_$]*$/ (e.g. "sumEven" or "reverseWords")
- "testCases": array of 4 to 6 test case objects { "input": [arg1, ...], "expected": expectedValue, "description": "short label", "isHidden": boolean } with at least 2 public (isHidden: false) and 2 hidden (isHidden: true) tests
- "timeLimitMs": integer timeout in milliseconds (default 2000)
- "explanation": clear explanation of the optimal solution
- "hint": short helpful nudge without giving away the solution`;
            }
            return `Each item MUST have:
- "story": short engaging RPG scenario (1-2 sentences)
- "question": clear problem prompt describing function behavior, inputs, and return value
- "starterCode": valid ${language} starter function stub matching "functionName"
- "functionName": exact function name identifier matching /^[a-zA-Z_$][a-zA-Z0-9_$]*$/ (e.g. "sum_even" or "reverseWords")
- "testCases": array of 4 to 6 test case objects { "input": [arg1, ...], "expected": expectedValue, "description": "short label", "isHidden": boolean } with at least 2 public (isHidden: false) and 2 hidden (isHidden: true) tests
- "timeLimitMs": integer timeout in milliseconds (default 2000)
- "explanation": clear explanation of the optimal solution
- "hint": short helpful nudge without giving away the solution`;
        }
        case 'Puzzle': {
            const bounds = PUZZLE_LINE_BOUNDS[tier] || PUZZLE_LINE_BOUNDS.Basic;
            return `Each item MUST have:
- "story": short engaging RPG scenario (1-2 sentences)
- "question": short instruction (optional or 1 sentence)
- "puzzleText": array of ${bounds.min} to ${bounds.max} non-empty ordered code lines forming a valid ${tier} snippet
- "explanation": clear explanation of why the ordered code works
- "hint": short helpful nudge without giving away the full order`;
        }
        case 'FindTheBug':
            return `Each item MUST have:
- "story": short engaging RPG scenario (1-2 sentences)
- "question": prompt asking which line has the bug
- "codeBlock": multi-line code snippet (3 to 12 lines separated by "\\n") containing exactly ONE clear bug
- "buggyLineIndex": 0-based integer index of the buggy line in codeBlock.split("\\n")
- "explanation": clear explanation of the bug and how to fix it
- "hint": short clue pointing toward the buggy concept without naming the line number`;
        case 'FillInBlank':
            return `Each item MUST have:
- "story": short engaging RPG scenario (1-2 sentences)
- "question": prompt containing the underscore blank marker (or codeBlock containing it)
- "codeBlock": optional code snippet with the underscore blank marker where the missing token/expression belongs
- "blankAnswer": exact string that fills the blank
- "blankLength RULE": the underscore block in "question" / "codeBlock" MUST have a length that EXACTLY equals blankAnswer.trim().length ("_".repeat(blankAnswer.trim().length), e.g. "_" for 1-char "&" or "?", "___" for 3-char "len", "_____" for 5-char "final", "________________" for 16-char "addEventListener"), NOT always "___"
- "acceptableAnswers": array of alternative valid string answers (may be empty)
- "explanation": clear explanation of why blankAnswer is correct
- "hint": short clue without giving away blankAnswer`;
        case 'Promotional':
        case 'MCQ':
        default:
            return `Each item MUST have:
- "story": short engaging RPG scenario (1-2 sentences)
- "question": clear technical question
- "codeBlock": optional short code snippet (string, "" if none)
- "options": array of exactly 4 distinct non-empty answer strings
- "correctIndex": integer 0, 1, 2, or 3 indicating the correct option
- "explanation": clear explanation of why correctIndex is right and others are wrong
- "hint": short clue without revealing the option index`;
    }
}

function normalizeCodeBlock(rawCodeBlock) {
    let text = '';
    if (Array.isArray(rawCodeBlock)) {
        text = rawCodeBlock.map((line) => String(line ?? '')).join('\n');
    } else if (typeof rawCodeBlock === 'string') {
        text = rawCodeBlock;
    } else {
        return '';
    }

    const lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
    while (lines.length > 0 && !lines[lines.length - 1].trim()) {
        lines.pop();
    }
    return lines.join('\n');
}

function coerceInteger(val) {
    if (Number.isInteger(val)) return val;
    if (typeof val === 'string' && /^-?\d+$/.test(val.trim())) {
        return Number(val.trim());
    }
    return val;
}

function normalizeAICandidate(rawItem, { language, tier, difficulty, topic, type } = {}) {
    if (!rawItem || typeof rawItem !== 'object') return rawItem;

    const resolvedType = rawItem.type || type || 'MCQ';
    const candidate = {
        ...rawItem,
        type: resolvedType,
        language: rawItem.language || language,
        tier: rawItem.tier || tier,
        difficulty: rawItem.difficulty || difficulty,
        topic:
            typeof rawItem.topic === 'string' && rawItem.topic.trim()
                ? rawItem.topic.trim()
                : topic || 'Fundamentals',
        codeBlock: normalizeCodeBlock(rawItem.codeBlock),
    };

    if (resolvedType === 'Puzzle') {
        const rawLines =
            typeof rawItem.puzzleText === 'string'
                ? rawItem.puzzleText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n')
                : Array.isArray(rawItem.puzzleText)
                  ? rawItem.puzzleText
                  : [];

        candidate.puzzleText = rawLines
            .map((line) => String(line ?? '').replace(/\r/g, ''))
            .filter((line) => line.trim().length > 0);

        if (typeof candidate.question !== 'string' || !candidate.question.trim()) {
            candidate.question = 'Arrange the code lines in the correct order.';
        }
    } else if (resolvedType === 'FindTheBug') {
        candidate.buggyLineIndex = coerceInteger(rawItem.buggyLineIndex);
    } else if (resolvedType === 'FillInBlank') {
        if (typeof rawItem.blankAnswer === 'string') {
            candidate.blankAnswer = rawItem.blankAnswer.trim();
        } else if (candidate.blankAnswer !== undefined && candidate.blankAnswer !== null) {
            candidate.blankAnswer = String(candidate.blankAnswer).trim();
        }
        if (typeof candidate.question === 'string') {
            candidate.question = normalizeBlankMarker(candidate.question, candidate.blankAnswer);
        }
        if (typeof candidate.codeBlock === 'string' && candidate.codeBlock) {
            candidate.codeBlock = normalizeBlankMarker(candidate.codeBlock, candidate.blankAnswer);
        }
        if (Array.isArray(rawItem.acceptableAnswers)) {
            candidate.acceptableAnswers = rawItem.acceptableAnswers
                .map((ans) => String(ans ?? '').trim())
                .filter(Boolean);
        } else if (typeof rawItem.acceptableAnswers === 'string' && rawItem.acceptableAnswers.trim()) {
            candidate.acceptableAnswers = [rawItem.acceptableAnswers.trim()];
        } else {
            candidate.acceptableAnswers = [];
        }
    } else if (resolvedType === 'CodeChallenge') {
        candidate.starterCode = normalizeCodeBlock(rawItem.starterCode);
        candidate.functionName =
            typeof rawItem.functionName === 'string' ? rawItem.functionName.trim() : '';
        const parsedLimit = Number(rawItem.timeLimitMs);
        candidate.timeLimitMs = Number.isFinite(parsedLimit)
            ? Math.max(200, Math.min(5000, Math.round(parsedLimit)))
            : 2000;
        if (Array.isArray(rawItem.testCases)) {
            candidate.testCases = rawItem.testCases
                .filter((tc) => tc && typeof tc === 'object')
                .map((tc) => ({
                    input: Array.isArray(tc.input)
                        ? tc.input
                        : tc.input !== undefined
                          ? [tc.input]
                          : [],
                    expected: tc.expected,
                    description:
                        typeof tc.description === 'string' ? tc.description.trim() : '',
                    isHidden: Boolean(tc.isHidden),
                }));
        } else {
            candidate.testCases = [];
        }
    } else if (resolvedType === 'MCQ' || resolvedType === 'Promotional') {
        if (Array.isArray(rawItem.options)) {
            candidate.options = rawItem.options.map((opt) => String(opt ?? '').trim());
        }
        let idx = coerceInteger(rawItem.correctIndex);
        const validIdx = Number.isInteger(idx) && idx >= 0 && idx <= 3;

        if (!validIdx && typeof rawItem.correctAnswer === 'string' && Array.isArray(candidate.options)) {
            const target = rawItem.correctAnswer.trim().toLowerCase();
            const matchedIdx = candidate.options.findIndex((opt) => opt.toLowerCase() === target);
            if (matchedIdx !== -1) {
                idx = matchedIdx;
            }
        }
        candidate.correctIndex = idx;
    }

    return candidate;
}

function extractCandidates(rawResult, requested) {
    if (Array.isArray(rawResult)) {
        return rawResult;
    }
    if (!rawResult || typeof rawResult !== 'object') {
        return [];
    }
    if (Array.isArray(rawResult.questions)) return rawResult.questions;
    if (Array.isArray(rawResult.items)) return rawResult.items;
    if (Array.isArray(rawResult.challenges)) return rawResult.challenges;
    if (Array.isArray(rawResult.data)) return rawResult.data;

    if (
        requested === 1 &&
        (rawResult.question ||
            rawResult.puzzleText ||
            rawResult.options ||
            rawResult.story ||
            rawResult.starterCode)
    ) {
        return [rawResult];
    }

    return [];
}

async function generateQuestionBatch({
    language,
    tier,
    difficulty,
    topic = 'Fundamentals',
    type = 'MCQ',
    count = 5,
    persist = true,
    timeoutMs: customTimeoutMs,
} = {}) {
    const requested = Math.max(1, Math.min(20, Number(count) || 5));

    if (!isAIConfigured()) {
        if (!persist) {
            return {
                requested,
                staged: 0,
                rejected: 0,
                rejectionReasons: [],
                error: null,
                candidates: [],
                skipped: 'AI_API_KEY not configured',
            };
        }
        return {
            requested,
            inserted: 0,
            rejected: 0,
            rejectionReasons: [],
            error: null,
            questions: [],
            skipped: 'AI_API_KEY not configured',
        };
    }

    const { provider, model } = getAIConfig();
    const systemPrompt = [
        'You are an expert computer science curriculum designer for Code Quest, a gamified coding RPG.',
        'Return ONLY a strict JSON array of coding challenge objects (no markdown fences, no commentary).',
        'Every challenge must be technically accurate, unambiguous, and strictly calibrated to the requested tier and difficulty.',
        'Do NOT include advanced concurrency, metaclasses, C++ templates, SQL window functions, or microtask internals in Basic/Easy questions.',
    ].join(' ');

    const userPrompt = [
        `Generate ${requested} unique "${type}" coding challenges.`,
        `Language: ${language}`,
        `Tier: ${tier}`,
        `Difficulty: ${difficulty}`,
        `Topic: ${topic}`,
        buildTypeSchemaInstructions(type, tier, language),
        'Return a JSON array of objects only.',
    ].join('\n');

    const parsedTimeout = Number(customTimeoutMs);
    const timeoutMs =
        Number.isFinite(parsedTimeout) && parsedTimeout > 0
            ? Math.max(1000, Math.min(60000, Math.round(parsedTimeout)))
            : Math.min(60000, Math.max(30000, requested * 4000));
    const aiResponse = await generateStructuredJSONDetailed({
        systemPrompt,
        userPrompt,
        temperature: 0.5,
        timeoutMs,
    });

    const rawResult = aiResponse.data;
    const candidates = extractCandidates(rawResult, requested);
    let error = aiResponse.error || null;
    if (!error && rawResult !== null && candidates.length === 0) {
        error = 'AI response contained no question candidates';
    }

    const insertedQuestions = [];
    const validCandidates = [];
    const rejectionReasons = [];
    const batchHashes = new Set();
    const batchTokens = [];
    let rejected = 0;

    for (let i = 0; i < candidates.length; i += 1) {
        const rawItem = candidates[i];
        if (!rawItem || typeof rawItem !== 'object') {
            rejected += 1;
            if (rejectionReasons.length < 20) {
                rejectionReasons.push({ index: i, reason: 'Candidate item is not an object' });
            }
            continue;
        }

        const normalized = normalizeAICandidate(rawItem, {
            language,
            tier,
            difficulty,
            topic,
            type,
        });

        const candidate = {
            ...normalized,
            language,
            tier,
            difficulty,
            topic,
            source: 'ai',
            aiMeta: {
                provider,
                model,
                promptVersion: 'v2',
                verifiedLevel: `${tier}/${difficulty}`,
            },
        };

        if (!persist) {
            const check = await validateAndDeduplicateCandidate(candidate, {
                skipAISecondary: true,
                checkDrafts: true,
                extraHashes: batchHashes,
                extraTokens: batchTokens,
            });
            if (check.valid) {
                batchHashes.add(check.contentHash);
                batchTokens.push(check.tokens);
                validCandidates.push(
                    buildQuestionDocumentFields(candidate, {
                        contentHash: check.contentHash,
                        tokens: check.tokens,
                        qualityScore: check.qualityScore,
                    })
                );
            } else {
                rejected += 1;
                if (rejectionReasons.length < 20) {
                    rejectionReasons.push({
                        index: i,
                        reason: check.reason || 'Rejected by validation/deduplication',
                    });
                }
            }
        } else {
            const outcome = await checkAndInsertQuestion(
                { ...candidate, status: 'published' },
                { skipAISecondary: true }
            );
            if (outcome.inserted && outcome.question) {
                insertedQuestions.push(outcome.question);
            } else {
                rejected += 1;
                if (rejectionReasons.length < 20) {
                    rejectionReasons.push({
                        index: i,
                        reason: outcome.reason || 'Rejected by validation/deduplication',
                    });
                }
            }
        }
    }

    if (!persist) {
        return {
            requested,
            staged: validCandidates.length,
            rejected,
            rejectionReasons,
            error,
            candidates: validCandidates,
        };
    }

    return {
        requested,
        inserted: insertedQuestions.length,
        rejected,
        rejectionReasons,
        error,
        questions: insertedQuestions,
    };
}

module.exports = {
    generateQuestionBatch,
    normalizeAICandidate,
};
