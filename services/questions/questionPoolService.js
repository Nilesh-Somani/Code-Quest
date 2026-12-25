const Question = require('../../models/Question');
const PlayerQuestionState = require('../../models/PlayerQuestionState');
const { TIERS, DIFFS, computeRankTitle, awardBadgeIfNew } = require('../../utils/ranks');
const { getBlankLength } = require('../../utils/fillBlank');
const { isAIConfigured } = require('../ai/aiClient');
const { generateQuestionBatch } = require('./aiQuestionGenerator');
const { runCodeChallenge } = require('../sandbox/codeRunner');

const HEART_REGEN_MS = 30 * 60 * 1000;
const REVIEW_DELAY_FAIL_MS = 10 * 60 * 1000;
const REVIEW_DELAY_RECOVERY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const QUESTION_QUERY_LIMIT = 250;
const AI_SYNC_REPLENISH_TIMEOUT_MS = 8500;

const inFlightReplenishments = new Map();

async function findQuestionsBounded(query, limit = QUESTION_QUERY_LIMIT) {
    const q = Question.find(query);
    if (q && typeof q.limit === 'function') {
        return q.limit(limit).lean();
    }
    if (q && typeof q.lean === 'function') {
        return q.lean();
    }
    return Array.isArray(q) ? q : [];
}

function getOrStartReplenishment({
    language,
    tier,
    difficulty,
    topic,
    type,
    count,
    timeoutMs,
}) {
    const key = `${language}::${tier}::${difficulty}`;
    if (inFlightReplenishments.has(key)) {
        return inFlightReplenishments.get(key);
    }

    const promise = Promise.resolve()
        .then(() =>
            generateQuestionBatch({
                language,
                tier,
                difficulty,
                topic,
                type,
                count,
                ...(timeoutMs ? { timeoutMs } : {}),
            })
        )
        .finally(() => {
            if (inFlightReplenishments.get(key) === promise) {
                inFlightReplenishments.delete(key);
            }
        });

    inFlightReplenishments.set(key, promise);
    return promise;
}

function shuffleArray(arr) {
    const copy = [...arr];
    for (let i = copy.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
}

function shufflePuzzleLines(lines) {
    if (!Array.isArray(lines) || lines.length < 2) {
        return Array.isArray(lines) ? [...lines] : [];
    }
    const distinctCount = new Set(lines.map((l) => String(l))).size;
    let shuffled = shuffleArray(lines);
    if (distinctCount >= 2) {
        let attempts = 0;
        while (
            attempts < 5 &&
            shuffled.every((line, idx) => String(line) === String(lines[idx]))
        ) {
            shuffled = shuffleArray(lines);
            attempts += 1;
        }
    }
    return shuffled;
}

function normalizeTier(tier) {
    if (typeof tier === 'number' && Number.isInteger(tier) && TIERS[tier]) {
        return TIERS[tier];
    }
    if (TIERS.includes(tier)) return tier;
    return 'Basic';
}

function normalizeDiff(diff) {
    if (typeof diff === 'number' && Number.isInteger(diff) && DIFFS[diff]) {
        return DIFFS[diff];
    }
    if (DIFFS.includes(diff)) return diff;
    return 'Easy';
}

function sanitizeQuestionForClient(q, { includeExplanation = false, isReview = false } = {}) {
    if (!q) return null;
    const obj = typeof q.toObject === 'function' ? q.toObject() : { ...q };

    const sanitized = {
        _id: obj._id,
        id: obj._id ? String(obj._id) : undefined,
        type: obj.type,
        language: obj.language,
        tier: obj.tier,
        difficulty: obj.difficulty,
        topic: obj.topic || 'Fundamentals',
        story: obj.story,
        question: obj.question || '',
        codeBlock: obj.codeBlock || '',
        hasHint: Boolean(obj.hint && String(obj.hint).trim()),
        isReview: Boolean(isReview || obj.isReview),
    };

    if (Array.isArray(obj.options)) {
        sanitized.options = [...obj.options];
    }
    if (obj.type === 'Puzzle' && Array.isArray(obj.puzzleText)) {
        sanitized.puzzleText = shufflePuzzleLines(obj.puzzleText);
    }
    if (obj.type === 'FillInBlank') {
        sanitized.blankLength = getBlankLength(obj.blankAnswer);
    }
    if (obj.type === 'CodeChallenge') {
        sanitized.starterCode = obj.starterCode || '';
        sanitized.functionName = obj.functionName || '';
        sanitized.timeLimitMs = obj.timeLimitMs || 2000;
        sanitized.sampleTests = (Array.isArray(obj.testCases) ? obj.testCases : [])
            .filter((tc) => tc && !tc.isHidden)
            .map((tc) => ({
                input: tc.input,
                expected: tc.expected,
                description: tc.description || '',
            }));
    }
    if (includeExplanation) {
        sanitized.explanation = obj.explanation || '';
        sanitized.hint = obj.hint || '';
    }

    return sanitized;
}

function getDateKey(date = new Date()) {
    return new Date(date).toISOString().slice(0, 10);
}

function regenerateHearts(player, now = new Date()) {
    const maxHearts = Number.isInteger(player.maxHearts) && player.maxHearts > 0 ? player.maxHearts : 5;
    player.maxHearts = maxHearts;

    if (typeof player.hearts !== 'number' || Number.isNaN(player.hearts)) {
        player.hearts = maxHearts;
        player.heartsUpdatedAt = now;
        return player.hearts;
    }

    if (player.hearts < 0) {
        player.hearts = 0;
    }

    if (player.hearts >= maxHearts) {
        player.hearts = maxHearts;
        player.heartsUpdatedAt = now;
        return player.hearts;
    }

    const parsedUpdatedAt = player.heartsUpdatedAt ? new Date(player.heartsUpdatedAt) : now;
    const isInvalidDate = !player.heartsUpdatedAt || Number.isNaN(parsedUpdatedAt.getTime());
    const lastUpdated = isInvalidDate ? now : parsedUpdatedAt;
    if (isInvalidDate) {
        player.heartsUpdatedAt = now;
    }

    const elapsedMs = Math.max(0, now.getTime() - lastUpdated.getTime());
    const gained = Math.floor(elapsedMs / HEART_REGEN_MS);

    if (gained > 0) {
        player.hearts = Math.min(maxHearts, player.hearts + gained);
        if (player.hearts >= maxHearts) {
            player.heartsUpdatedAt = now;
        } else {
            player.heartsUpdatedAt = new Date(lastUpdated.getTime() + gained * HEART_REGEN_MS);
        }
    }

    return player.hearts;
}

async function syncAndSaveHearts(player, now = new Date()) {
    if (!player || typeof player !== 'object') return 5;
    const maxHearts = Number.isInteger(player.maxHearts) && player.maxHearts > 0 ? player.maxHearts : 5;
    const prevHearts = player.hearts;
    const prevUpdatedAt = player.heartsUpdatedAt ? new Date(player.heartsUpdatedAt).getTime() : null;

    regenerateHearts(player, now);

    const nextUpdatedAt = player.heartsUpdatedAt ? new Date(player.heartsUpdatedAt).getTime() : null;
    const missingInitialHearts = typeof prevHearts !== 'number' || Number.isNaN(prevHearts);
    const heartsChanged = player.hearts !== prevHearts;
    const timerChangedWhileDepleted =
        player.hearts < maxHearts && prevUpdatedAt !== nextUpdatedAt;

    if (
        (missingInitialHearts || heartsChanged || timerChangedWhileDepleted) &&
        typeof player.save === 'function'
    ) {
        await player.save();
    }

    return player.hearts;
}

function syncWeeklyXpWindow(player, now = new Date()) {
    if (!player || typeof player !== 'object') return false;
    const resetAt = player.weeklyResetAt ? new Date(player.weeklyResetAt) : null;
    const isInvalid = !resetAt || Number.isNaN(resetAt.getTime());
    if (isInvalid || now.getTime() - resetAt.getTime() > WEEK_MS) {
        player.weeklyXp = 0;
        player.weeklyResetAt = now;
        return true;
    }
    return false;
}

function getEffectiveWeeklyXp(player, now = new Date()) {
    if (!player || typeof player !== 'object') return 0;
    const rawXp = typeof player.weeklyXp === 'number' && Number.isFinite(player.weeklyXp) ? player.weeklyXp : 0;
    if (player.weeklyResetAt === undefined || player.weeklyResetAt === null) {
        return rawXp;
    }
    const resetAt = new Date(player.weeklyResetAt);
    if (Number.isNaN(resetAt.getTime()) || now.getTime() - resetAt.getTime() > WEEK_MS) {
        return 0;
    }
    return rawXp;
}

function getEffectiveStreakCount(player, now = new Date()) {
    if (!player || typeof player !== 'object') return 0;
    const count =
        typeof player.streakCount === 'number' && Number.isFinite(player.streakCount)
            ? Math.max(0, player.streakCount)
            : 0;
    if (count === 0) return 0;
    if (!player.lastActiveDate) return count;

    const todayKey = getDateKey(now);
    const yesterdayKey = getDateKey(new Date(now.getTime() - 24 * 60 * 60 * 1000));
    if (player.lastActiveDate === todayKey || player.lastActiveDate === yesterdayKey) {
        return count;
    }
    return 0;
}

function computeHeartWindow(player, now = new Date()) {
    const p = player || {};
    const maxHearts = Number.isInteger(p.maxHearts) && p.maxHearts > 0 ? p.maxHearts : 5;
    let hearts = typeof p.hearts === 'number' && !Number.isNaN(p.hearts) ? p.hearts : maxHearts;
    if (hearts < 0) hearts = 0;

    if (hearts >= maxHearts) {
        return {
            hearts: maxHearts,
            maxHearts,
            heartsUpdatedAt: p.heartsUpdatedAt ? new Date(p.heartsUpdatedAt) : now,
            nextHeartAt: null,
        };
    }

    const parsed = p.heartsUpdatedAt ? new Date(p.heartsUpdatedAt) : now;
    const lastUpdated = Number.isNaN(parsed.getTime()) ? now : parsed;
    const elapsedMs = Math.max(0, now.getTime() - lastUpdated.getTime());
    const gained = Math.floor(elapsedMs / HEART_REGEN_MS);
    hearts = Math.min(maxHearts, hearts + gained);

    if (hearts >= maxHearts) {
        return {
            hearts: maxHearts,
            maxHearts,
            heartsUpdatedAt: now,
            nextHeartAt: null,
        };
    }

    const effectiveUpdatedAt = new Date(lastUpdated.getTime() + gained * HEART_REGEN_MS);
    const nextHeartAt = new Date(effectiveUpdatedAt.getTime() + HEART_REGEN_MS);
    return {
        hearts,
        maxHearts,
        heartsUpdatedAt: effectiveUpdatedAt,
        nextHeartAt,
    };
}

function buildHud(player, now = new Date()) {
    const p = player || {};
    const heartInfo = computeHeartWindow(p, now);
    const duelStats =
        p.duelStats && typeof p.duelStats === 'object'
            ? {
                  wins: p.duelStats.wins || 0,
                  losses: p.duelStats.losses || 0,
                  draws: p.duelStats.draws || 0,
              }
            : { wins: 0, losses: 0, draws: 0 };

    return {
        xp: p.xp || 0,
        weeklyXp: getEffectiveWeeklyXp(p, now),
        rankTitle: p.rankTitle || computeRankTitle(p.xp || 0),
        hearts: heartInfo.hearts,
        maxHearts: heartInfo.maxHearts,
        heartsUpdatedAt: heartInfo.heartsUpdatedAt
            ? heartInfo.heartsUpdatedAt.toISOString()
            : null,
        nextHeartAt: heartInfo.nextHeartAt ? heartInfo.nextHeartAt.toISOString() : null,
        heartRegenMs: HEART_REGEN_MS,
        streakCount: getEffectiveStreakCount(p, now),
        longestStreak: p.longestStreak || 0,
        badges: Array.isArray(p.badges) ? p.badges : [],
        eloRating: typeof p.eloRating === 'number' ? p.eloRating : 1200,
        duelStats,
    };
}

function normalizeBlankText(val) {
    return String(val ?? '')
        .trim()
        .toLowerCase()
        .replace(/\s+/g, ' ');
}

function parseStrictIndex(raw) {
    if (typeof raw === 'number') {
        return Number.isInteger(raw) ? raw : null;
    }
    if (typeof raw === 'string') {
        const trimmed = raw.trim();
        if (/^\d+$/.test(trimmed)) {
            return Number(trimmed);
        }
    }
    return null;
}

function evaluateAnswer(question, answerPayload) {
    const payload = answerPayload && typeof answerPayload === 'object' ? answerPayload : {};

    switch (question.type) {
        case 'MCQ':
        case 'Promotional': {
            const rawIdx =
                typeof answerPayload === 'number'
                    ? answerPayload
                    : payload.selectedIndex ?? payload.index ?? payload.answer;
            const selectedIndex = parseStrictIndex(rawIdx);
            const correct =
                Number.isInteger(selectedIndex) && selectedIndex === question.correctIndex;
            return {
                correct,
                correctAnswer: {
                    correctIndex: question.correctIndex,
                    correctOption: Array.isArray(question.options)
                        ? question.options[question.correctIndex]
                        : undefined,
                },
            };
        }

        case 'Puzzle': {
            const orderedLines = Array.isArray(answerPayload)
                ? answerPayload
                : payload.orderedLines || payload.lines || payload.answer;
            const targetLines = Array.isArray(question.puzzleText) ? question.puzzleText : [];
            const correct =
                Array.isArray(orderedLines) &&
                orderedLines.length === targetLines.length &&
                targetLines.length > 0 &&
                orderedLines.every(
                    (line, idx) => String(line).trim() === String(targetLines[idx]).trim()
                );
            return {
                correct,
                correctAnswer: {
                    puzzleText: targetLines,
                },
            };
        }

        case 'FindTheBug': {
            const rawLineIdx =
                typeof answerPayload === 'number'
                    ? answerPayload
                    : payload.selectedLineIndex ?? payload.lineIndex ?? payload.index ?? payload.answer;
            const selectedLineIndex = parseStrictIndex(rawLineIdx);
            const correct =
                Number.isInteger(selectedLineIndex) &&
                selectedLineIndex === question.buggyLineIndex;
            const codeLines = String(question.codeBlock || '').split('\n');
            return {
                correct,
                correctAnswer: {
                    buggyLineIndex: question.buggyLineIndex,
                    buggyLine: codeLines[question.buggyLineIndex] || '',
                },
            };
        }

        case 'FillInBlank': {
            const rawText =
                typeof answerPayload === 'string'
                    ? answerPayload
                    : payload.text ?? payload.answer ?? payload.blankAnswer ?? '';
            const submitted = normalizeBlankText(rawText);
            const accepted = [
                question.blankAnswer,
                ...(Array.isArray(question.acceptableAnswers) ? question.acceptableAnswers : []),
            ]
                .map(normalizeBlankText)
                .filter(Boolean);
            const correct = Boolean(submitted) && accepted.includes(submitted);
            return {
                correct,
                correctAnswer: {
                    blankAnswer: question.blankAnswer,
                    acceptableAnswers: Array.isArray(question.acceptableAnswers)
                        ? question.acceptableAnswers
                        : [],
                },
            };
        }

        default:
            return {
                correct: false,
                correctAnswer: {},
            };
    }
}

async function evaluateAnswerAsync(question, answerPayload) {
    if (question && question.type === 'CodeChallenge') {
        const payload = answerPayload && typeof answerPayload === 'object' ? answerPayload : {};
        const code =
            typeof answerPayload === 'string'
                ? answerPayload
                : payload.code ?? payload.answer ?? '';
        const runResult = await runCodeChallenge({
            code: typeof code === 'string' ? code : '',
            language: question.language,
            functionName: question.functionName,
            testCases: Array.isArray(question.testCases) ? question.testCases : [],
            timeLimitMs: question.timeLimitMs || 2000,
            maskHidden: true,
        });

        return {
            correct: Boolean(runResult && runResult.ok && runResult.allPassed),
            correctAnswer: {
                functionName: question.functionName || '',
            },
            codeRunResult: runResult,
        };
    }

    return evaluateAnswer(question, answerPayload);
}

function calculateXpEarned(question, { correct, combo, usedHint, isPractice }) {
    if (!correct) return 0;

    const diffPoints = { Easy: 10, Medium: 15, Hard: 20 };
    const tierBonus = { Basic: 0, Intermediate: 5, Advanced: 10 };
    const typeBonus = {
        MCQ: 0,
        FillInBlank: 5,
        FindTheBug: 5,
        Puzzle: 10,
        Promotional: 10,
        CodeChallenge: 20,
    };

    let base =
        (diffPoints[question.difficulty] || 10) +
        (tierBonus[question.tier] || 0) +
        (typeBonus[question.type] || 0);

    const comboBonus = Math.min(Math.max(0, combo - 1), 5) * 2;
    let total = base + comboBonus;

    if (isPractice) {
        total = Math.max(5, Math.floor(total * 0.5));
    }
    if (usedHint) {
        total = Math.max(5, Math.floor(total * 0.5));
    }

    return total;
}

function buildHudSnapshot(player, combo = 0, now = new Date()) {
    return {
        ...buildHud(player, now),
        combo,
    };
}

function selectBalancedQuestions(unseenDocs, maxSlots) {
    if (maxSlots <= 0 || !unseenDocs.length) return [];

    const buckets = {
        MCQ: [],
        Puzzle: [],
        FindTheBug: [],
        FillInBlank: [],
        CodeChallenge: [],
        Promotional: [],
    };

    for (const q of unseenDocs) {
        if (buckets[q.type]) {
            buckets[q.type].push(q);
        }
    }

    for (const key of Object.keys(buckets)) {
        buckets[key] = shuffleArray(buckets[key]);
    }

    const promo = buckets.Promotional.length > 0 ? buckets.Promotional.shift() : null;
    const targetMainSlots = promo && maxSlots >= 2 ? maxSlots - 1 : maxSlots;

    const rotationOrder = ['MCQ', 'FindTheBug', 'FillInBlank', 'Puzzle', 'CodeChallenge', 'MCQ'];
    const selected = [];

    while (selected.length < targetMainSlots) {
        let addedInPass = false;
        for (const type of rotationOrder) {
            if (selected.length >= targetMainSlots) break;
            if (buckets[type].length > 0) {
                selected.push(buckets[type].shift());
                addedInPass = true;
            }
        }
        if (!addedInPass) break;
    }

    if (promo && selected.length < maxSlots) {
        selected.push(promo);
    }

    return selected;
}

async function buildRoundWithMeta({ userId, language, tier, diff, difficulty, topic } = {}) {
    const resolvedTier = normalizeTier(tier);
    const resolvedDiff = normalizeDiff(diff !== undefined ? diff : difficulty);
    const resolvedTopic = typeof topic === 'string' && topic.trim() ? topic.trim() : null;
    const now = new Date();

    // 1. Fetch up to 3 due spaced-repetition questions for this user & language
    const dueStates = await PlayerQuestionState.find({
        userId,
        language,
        status: { $in: ['failed', 'learning'] },
        nextReviewAt: { $lte: now },
    })
        .sort({ nextReviewAt: 1 })
        .limit(3)
        .lean();

    const dueIds = dueStates.map((s) => s.questionId);
    let reviewQuestions = [];
    if (dueIds.length > 0) {
        const dueDocs = await findQuestionsBounded({
            _id: { $in: dueIds },
            status: 'published',
        });
        const dueMap = new Map(dueDocs.map((doc) => [String(doc._id), doc]));
        reviewQuestions = dueIds
            .map((id) => dueMap.get(String(id)))
            .filter((doc) => {
                if (!doc) return false;
                if (doc.tier !== resolvedTier || doc.difficulty !== resolvedDiff) return false;
                if (resolvedTopic && doc.topic !== resolvedTopic) return false;
                return true;
            })
            .map((doc) => ({ ...doc, isReview: true }));
    }

    // 2. Query published unseen questions excluding any tracked state & already-selected recurrence IDs
    const knownStates = await PlayerQuestionState.find({
        userId,
        language,
    })
        .select('questionId')
        .lean();

    const excludeIds = [
        ...knownStates.map((s) => s.questionId),
        ...reviewQuestions.map((q) => q._id),
    ];

    const baseQuery = {
        language,
        tier: resolvedTier,
        difficulty: resolvedDiff,
        status: 'published',
        ...(excludeIds.length > 0 ? { _id: { $nin: excludeIds } } : {}),
    };

    const remainingNeeded = Math.max(0, 8 - reviewQuestions.length);

    let topicDocs = [];
    if (resolvedTopic) {
        topicDocs = await findQuestionsBounded({ ...baseQuery, topic: resolvedTopic });
    }

    const topicIds = new Set(topicDocs.map((q) => String(q._id)));
    let cellFallbackDocs = [];
    if (!resolvedTopic || topicDocs.length < Math.max(remainingNeeded, 6)) {
        const allCellDocs = await findQuestionsBounded(baseQuery);
        cellFallbackDocs = allCellDocs.filter((doc) => !topicIds.has(String(doc._id)));
    }
    let cellCount = topicDocs.length + cellFallbackDocs.length;

    // 3. Replenish pool via AI if unseen pool is low (< 6)
    if (cellCount < 6 && isAIConfigured()) {
        const presentDocs = [...topicDocs, ...cellFallbackDocs];
        const preferredTypes = ['MCQ', 'FindTheBug', 'FillInBlank', 'Puzzle'];
        const presentTypes = new Set(presentDocs.map((d) => d.type));
        const targetType = preferredTypes.find((t) => !presentTypes.has(t)) || 'MCQ';

        if (cellCount === 0) {
            let timerId = null;
            let result = null;
            try {
                const replenishPromise = getOrStartReplenishment({
                    language,
                    tier: resolvedTier,
                    difficulty: resolvedDiff,
                    topic: resolvedTopic || 'Fundamentals',
                    type: targetType,
                    count: 6,
                    timeoutMs: 8000,
                });
                const timeoutPromise = new Promise((resolve) => {
                    timerId = setTimeout(
                        () => resolve({ timedOut: true, inserted: 0, error: 'AI replenishment timed out' }),
                        AI_SYNC_REPLENISH_TIMEOUT_MS
                    );
                    if (typeof timerId.unref === 'function') timerId.unref();
                });
                result = await Promise.race([replenishPromise, timeoutPromise]);
            } catch (err) {
                result = { inserted: 0, error: err && err.message ? err.message : 'AI generation error' };
            } finally {
                if (timerId) clearTimeout(timerId);
            }

            if (result?.timedOut || result?.error || result?.inserted === 0) {
                console.warn(
                    '[questionPoolService] AI replenishment yielded 0 questions:',
                    result?.error || 'All candidates rejected'
                );
            }

            if (result && !result.timedOut && (result.inserted || 0) > 0) {
                if (resolvedTopic) {
                    topicDocs = await findQuestionsBounded({ ...baseQuery, topic: resolvedTopic });
                }
                const refreshedTopicIds = new Set(topicDocs.map((q) => String(q._id)));
                const refreshedCellDocs = await findQuestionsBounded(baseQuery);
                cellFallbackDocs = refreshedCellDocs.filter(
                    (doc) => !refreshedTopicIds.has(String(doc._id))
                );
                cellCount = topicDocs.length + cellFallbackDocs.length;
            }
        } else {
            getOrStartReplenishment({
                language,
                tier: resolvedTier,
                difficulty: resolvedDiff,
                topic: resolvedTopic || 'Fundamentals',
                type: targetType,
                count: 5,
            })
                .then((result) => {
                    if (result?.error || result?.inserted === 0) {
                        console.warn(
                            '[questionPoolService] background AI replenishment yielded 0 questions:',
                            result?.error || 'All candidates rejected'
                        );
                    }
                })
                .catch((err) => {
                    console.warn('[questionPoolService] background AI generation error:', err.message);
                });
        }
    }

    // 4. Fall back to other difficulties within same (language, tier), then same language if still < remainingNeeded
    const seenPoolIds = new Set([
        ...topicDocs.map((q) => String(q._id)),
        ...cellFallbackDocs.map((q) => String(q._id)),
    ]);
    const sameTierOtherDiffDocs = [];
    const sameLangOtherTierDocs = [];

    if (cellCount < remainingNeeded) {
        const tierExcludeIds = [...excludeIds, ...Array.from(seenPoolIds)];
        const tierDocs = await findQuestionsBounded({
            language,
            tier: resolvedTier,
            status: 'published',
            ...(tierExcludeIds.length > 0 ? { _id: { $nin: tierExcludeIds } } : {}),
        });
        for (const doc of tierDocs) {
            const idStr = String(doc._id);
            if (!seenPoolIds.has(idStr)) {
                seenPoolIds.add(idStr);
                sameTierOtherDiffDocs.push(doc);
            }
        }

        if (cellCount + sameTierOtherDiffDocs.length < remainingNeeded) {
            const langExcludeIds = [...excludeIds, ...Array.from(seenPoolIds)];
            const langDocs = await findQuestionsBounded({
                language,
                status: 'published',
                ...(langExcludeIds.length > 0 ? { _id: { $nin: langExcludeIds } } : {}),
            });
            for (const doc of langDocs) {
                const idStr = String(doc._id);
                if (!seenPoolIds.has(idStr)) {
                    seenPoolIds.add(idStr);
                    sameLangOtherTierDocs.push(doc);
                }
            }
        }
    }

    // 5. Build balanced round of up to 8 challenges, prioritizing topic matches before fallbacks
    const pickedUnseen = [];
    const layers = resolvedTopic
        ? [
              { kind: 'topic', docs: topicDocs },
              { kind: 'cell', docs: cellFallbackDocs },
              { kind: 'otherDiff', docs: sameTierOtherDiffDocs },
              { kind: 'otherTier', docs: sameLangOtherTierDocs },
          ]
        : [
              { kind: 'cell', docs: cellFallbackDocs },
              { kind: 'otherDiff', docs: sameTierOtherDiffDocs },
              { kind: 'otherTier', docs: sameLangOtherTierDocs },
          ];

    let pickedFromCellFallback = 0;
    let pickedFromOtherDiff = 0;
    let pickedFromOtherTier = 0;

    for (const layer of layers) {
        if (pickedUnseen.length >= remainingNeeded) break;
        if (!layer.docs.length) continue;
        const slotsLeft = remainingNeeded - pickedUnseen.length;
        const batch = selectBalancedQuestions(layer.docs, slotsLeft);
        if (batch.length > 0) {
            pickedUnseen.push(...batch);
            if (layer.kind === 'cell' && resolvedTopic) pickedFromCellFallback += batch.length;
            else if (layer.kind === 'otherDiff') pickedFromOtherDiff += batch.length;
            else if (layer.kind === 'otherTier') pickedFromOtherTier += batch.length;
        }
    }

    const usedTopicFallback = Boolean(resolvedTopic && pickedFromCellFallback > 0);
    const usedFallback = pickedFromOtherDiff > 0 || pickedFromOtherTier > 0 || usedTopicFallback;
    let fallbackReason = null;
    if (pickedFromOtherTier > 0) {
        fallbackReason =
            'Insufficient unseen questions in exact tier/difficulty cell; included questions from other tiers in this language.';
    } else if (pickedFromOtherDiff > 0) {
        fallbackReason =
            'Insufficient unseen questions in exact difficulty; included questions from other difficulties in this tier.';
    } else if (usedTopicFallback) {
        fallbackReason =
            'Insufficient unseen questions in selected topic; included other topics in this tier and difficulty.';
    }

    const combined = [...reviewQuestions, ...pickedUnseen].slice(0, 8);
    const questions = combined.map((q) =>
        sanitizeQuestionForClient(q, { isReview: Boolean(q.isReview) })
    );

    return {
        questions,
        filterMeta: {
            requestedTier: resolvedTier,
            requestedDiff: resolvedDiff,
            requestedTopic: resolvedTopic,
            exactCellCount: cellCount,
            usedFallback,
            fallbackReason,
        },
    };
}

async function buildRoundForUser(options = {}) {
    const { questions } = await buildRoundWithMeta(options);
    return questions;
}

function updateStreak(player, now = new Date()) {
    const todayKey = getDateKey(now);
    const yesterdayKey = getDateKey(new Date(now.getTime() - 24 * 60 * 60 * 1000));
    const currentStreak = Number.isFinite(player.streakCount) ? player.streakCount : 0;

    if (player.lastActiveDate === todayKey) {
        player.streakCount = currentStreak < 1 ? 1 : currentStreak;
    } else if (player.lastActiveDate === yesterdayKey) {
        player.streakCount = currentStreak + 1;
    } else {
        player.streakCount = 1;
    }

    player.lastActiveDate = todayKey;
    const prevLongest = Number.isFinite(player.longestStreak) ? player.longestStreak : 0;
    player.longestStreak = Math.max(prevLongest, player.streakCount);
}

function updateLanguageStatsAndBadges(player, question, { correct, xpEarned }) {
    if (!player.languageStats || typeof player.languageStats !== 'object') {
        player.languageStats = {};
    }

    const lang = question.language;
    const topic = question.topic || 'Fundamentals';
    const current = player.languageStats[lang] || {
        xp: 0,
        solved: 0,
        attempted: 0,
        correct: 0,
        bugsFound: 0,
        topicsCompleted: [],
        topicSolved: {},
    };

    current.attempted = (current.attempted || 0) + 1;
    if (correct) {
        current.correct = (current.correct || 0) + 1;
        current.solved = (current.solved || 0) + 1;
        current.xp = (current.xp || 0) + xpEarned;

        if (question.type === 'FindTheBug') {
            current.bugsFound = (current.bugsFound || 0) + 1;
        }

        if (!current.topicSolved || typeof current.topicSolved !== 'object') {
            current.topicSolved = {};
        }
        current.topicSolved[topic] = (current.topicSolved[topic] || 0) + 1;

        if (!Array.isArray(current.topicsCompleted)) {
            current.topicsCompleted = [];
        }
        if (current.topicSolved[topic] >= 5 && !current.topicsCompleted.includes(topic)) {
            current.topicsCompleted.push(topic);
        }
    }

    player.languageStats[lang] = current;
    if (typeof player.markModified === 'function') {
        player.markModified('languageStats');
    }

    // Evaluate badges
    const newBadges = [];
    const tryAward = (badgeId) => {
        const awarded = awardBadgeIfNew(player, badgeId);
        if (awarded) newBadges.push(awarded);
    };

    const allLangStats = Object.values(player.languageStats);
    const totalSolved = allLangStats.reduce((sum, s) => sum + ((s && s.solved) || 0), 0);
    const totalBugsFound = allLangStats.reduce((sum, s) => sum + ((s && s.bugsFound) || 0), 0);
    const activeLanguages = allLangStats.filter((s) => s && (s.solved || 0) > 0).length;
    const hasCompletedTopic = allLangStats.some(
        (s) => s && Array.isArray(s.topicsCompleted) && s.topicsCompleted.length > 0
    );

    if (totalSolved >= 1) tryAward('first_solve');
    if ((player.streakCount || 0) >= 3) tryAward('streak_3');
    if ((player.streakCount || 0) >= 7) tryAward('streak_7');
    if ((player.streakCount || 0) >= 30) tryAward('streak_30');
    if (totalBugsFound >= 10) tryAward('bug_hunter');
    if (activeLanguages >= 3) tryAward('polyglot');
    if ((player.xp || 0) >= 500) tryAward('xp_500');
    if ((player.xp || 0) >= 2000) tryAward('xp_2000');
    if (hasCompletedTopic) tryAward('topic_master');

    return newBadges;
}

async function recordAnswer({
    userId,
    player,
    question,
    answerPayload,
    usedHint = false,
    isPractice = false,
    updateQuestionState = !isPractice,
    stateModel = PlayerQuestionState,
    now = new Date(),
    deferSave = false,
} = {}) {
    const { correct, correctAnswer, codeRunResult } = await evaluateAnswerAsync(
        question,
        answerPayload
    );

    // 1. Update spaced-repetition PlayerQuestionState (skipped in Play Arena Practice Mode)
    let stateStatus = 'practice';
    let requeued = false;

    if (updateQuestionState) {
        let state = await stateModel.findOne({ userId, questionId: question._id });
        if (!state) {
            state = new stateModel({
                userId,
                questionId: question._id,
                language: question.language,
                status: 'seen',
                consecutiveCorrect: 0,
                failCount: 0,
                requeueInSession: false,
            });
        }

        state.lastAnsweredAt = now;

        if (correct) {
            state.consecutiveCorrect = (state.consecutiveCorrect || 0) + 1;
            state.requeueInSession = false;

            if (state.consecutiveCorrect >= 2) {
                state.status = 'mastered';
                state.nextReviewAt = null;
            } else {
                state.status = 'learning';
                state.nextReviewAt = new Date(now.getTime() + REVIEW_DELAY_RECOVERY_MS);
            }
        } else {
            state.consecutiveCorrect = 0;
            state.failCount = (state.failCount || 0) + 1;
            state.status = 'failed';
            state.requeueInSession = true;
            state.nextReviewAt = new Date(now.getTime() + REVIEW_DELAY_FAIL_MS);
            requeued = true;
        }

        stateStatus = state.status;
        if (typeof state.save === 'function') {
            await state.save();
        }
    }

    // 2. Regenerate & update hearts
    regenerateHearts(player, now);
    if (!correct && !isPractice && player.hearts > 0) {
        if (player.hearts >= (player.maxHearts || 5)) {
            player.heartsUpdatedAt = now;
        }
        player.hearts = Math.max(0, player.hearts - 1);
    }

    // 3. Weekly XP reset check
    syncWeeklyXpWindow(player, now);

    // 4. Combo & XP
    const prevCombo =
        !isPractice &&
        player.activeRound &&
        typeof player.activeRound.combo === 'number'
            ? player.activeRound.combo
            : 0;
    const combo = correct ? prevCombo + 1 : 0;
    if (!isPractice && player.activeRound && typeof player.activeRound === 'object') {
        player.activeRound.combo = combo;
        if (typeof player.markModified === 'function') {
            player.markModified('activeRound');
        }
    }

    const xpEarned = calculateXpEarned(question, { correct, combo, usedHint, isPractice });
    player.xp = (player.xp || 0) + xpEarned;
    player.weeklyXp = (player.weeklyXp || 0) + xpEarned;
    player.rankTitle = computeRankTitle(player.xp);

    // 5. Streak
    if (correct) {
        updateStreak(player, now);
    }

    // 6. Language stats & badges
    const newBadges = updateLanguageStatsAndBadges(player, question, { correct, xpEarned });

    if (!deferSave && typeof player.save === 'function') {
        await player.save();
    }

    const hud = buildHudSnapshot(player, combo, now);

    return {
        correct,
        xpEarned,
        combo,
        hearts: player.hearts,
        streakCount: getEffectiveStreakCount(player, now),
        rankTitle: player.rankTitle,
        newBadges,
        correctAnswer,
        ...(codeRunResult ? { codeRunResult } : {}),
        explanation: question.explanation || '',
        stateStatus,
        requeued,
        hud,
    };
}

module.exports = {
    HEART_REGEN_MS,
    WEEK_MS,
    sanitizeQuestionForClient,
    normalizeTier,
    normalizeDiff,
    getDateKey,
    regenerateHearts,
    syncAndSaveHearts,
    syncWeeklyXpWindow,
    getEffectiveWeeklyXp,
    getEffectiveStreakCount,
    parseStrictIndex,
    normalizeBlankText,
    evaluateAnswer,
    evaluateAnswerAsync,
    calculateXpEarned,
    buildHud,
    buildHudSnapshot,
    selectBalancedQuestions,
    buildRoundForUser,
    buildRoundWithMeta,
    updateStreak,
    recordAnswer,
};
