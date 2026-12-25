const crypto = require('crypto');
const express = require('express');
const mongoose = require('mongoose');
const { rateLimit, ipKeyGenerator } = require('express-rate-limit');
const authenticate = require('../middleware/authenticate');
const Player = require('../models/Player');
const Question = require('../models/Question');
const PlayerQuestionState = require('../models/PlayerQuestionState');
const {
    SUPPORTED_LANGUAGES,
    TIERS,
    DIFFS,
    TOPICS_BY_LANGUAGE,
} = require('../utils/ranks');
const { isAIConfigured, generateStructuredJSON } = require('../services/ai/aiClient');
const {
    buildRoundForUser,
    buildRoundWithMeta,
    recordAnswer,
    syncAndSaveHearts,
    buildHudSnapshot,
    sanitizeQuestionForClient,
    normalizeTier,
    normalizeDiff,
} = require('../services/questions/questionPoolService');
const { runCodeChallenge } = require('../services/sandbox/codeRunner');

const router = express.Router();

router.use(authenticate);

const runCodeLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 20,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) =>
        req.user && req.user.id ? `user:${req.user.id}` : ipKeyGenerator(req.ip),
    message: {
        message: 'Code execution rate limit exceeded (max 20 runs/minute). Please wait a moment.',
    },
});

const TRACKS_CACHE_MAX = 500;
const TRACKS_CACHE_TTL_MS = 15 * 60 * 1000;
const TRACKS_CACHE = new Map();

function setTracksCache(key, payload) {
    if (!key) return;
    if (TRACKS_CACHE.has(key)) {
        TRACKS_CACHE.delete(key);
    } else if (TRACKS_CACHE.size >= TRACKS_CACHE_MAX) {
        const oldestKey = TRACKS_CACHE.keys().next().value;
        if (oldestKey !== undefined) {
            TRACKS_CACHE.delete(oldestKey);
        }
    }
    TRACKS_CACHE.set(key, {
        value: payload,
        expiresAt: Date.now() + TRACKS_CACHE_TTL_MS,
    });
}

function getTracksCache(key) {
    if (!key) return null;
    const entry = TRACKS_CACHE.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
        TRACKS_CACHE.delete(key);
        return null;
    }
    return entry.value;
}

function getTracksCacheKey(user, tier = 'Basic', diff = 'Easy') {
    const base =
        user && user.id
            ? `id:${String(user.id)}`
            : user && user.email
              ? `email:${String(user.email).toLowerCase()}`
              : null;
    return base ? `${base}::${tier}::${diff}` : null;
}

function createEmptyCellCounts() {
    const cellCounts = {};
    for (const lang of SUPPORTED_LANGUAGES) {
        cellCounts[lang] = {};
        for (const t of TIERS) {
            cellCounts[lang][t] = {};
            for (const d of DIFFS) {
                cellCounts[lang][t][d] = 0;
            }
        }
    }
    return cellCounts;
}

function createEmptyTopicStats() {
    const topicStatsByLanguage = {};
    for (const lang of SUPPORTED_LANGUAGES) {
        topicStatsByLanguage[lang] = {};
        const topics = TOPICS_BY_LANGUAGE[lang] || ['Fundamentals'];
        for (const tp of topics) {
            topicStatsByLanguage[lang][tp] = { available: 0, solved: 0, due: 0 };
        }
    }
    return topicStatsByLanguage;
}

function buildDefaultTracksPayload(selectedTier = 'Basic', selectedDiff = 'Easy') {
    return {
        SUPPORTED_LANGUAGES,
        TOPICS_BY_LANGUAGE,
        TIERS,
        DIFFS,
        selectedTier,
        selectedDiff,
        cellCounts: createEmptyCellCounts(),
        topicStatsByLanguage: createEmptyTopicStats(),
        languageStats: {},
        dueReviewCount: 0,
        dueByLanguage: {},
        hud: buildHudSnapshot({}, 0),
        degraded: true,
    };
}

function isResumableRound(round) {
    return Boolean(
        round &&
        !round.completed &&
        Array.isArray(round.questionIds) &&
        round.questionIds.length > 0 &&
        (round.currentIndex || 0) < round.questionIds.length
    );
}

async function loadActiveRoundQuestions(round) {
    const rawIds = Array.isArray(round.questionIds) ? round.questionIds.map(String) : [];
    if (rawIds.length === 0) {
        return { questions: [], modified: false };
    }

    const docs = await Question.find({ _id: { $in: rawIds } }).lean();
    const docMap = new Map(docs.map((doc) => [String(doc._id), doc]));
    const requeuedSet = new Set(
        Array.isArray(round.requeuedIds) ? round.requeuedIds.map((id) => String(id)) : []
    );

    const origIndex = Number.isInteger(round.currentIndex) ? round.currentIndex : 0;
    let adjustedIndex = 0;
    const keptIds = [];
    const totalOccurrences = new Map();
    for (const id of rawIds) {
        if (docMap.has(id)) {
            totalOccurrences.set(id, (totalOccurrences.get(id) || 0) + 1);
        }
    }

    const seenIdCount = new Map();
    const questions = [];
    rawIds.forEach((id, idx) => {
        const doc = docMap.get(id);
        if (!doc) return;
        if (idx < origIndex) {
            adjustedIndex += 1;
        }
        const occIdx = (seenIdCount.get(id) || 0) + 1;
        seenIdCount.set(id, occIdx);
        const totalOcc = totalOccurrences.get(id) || 1;
        const isRequeuedOccurrence =
            requeuedSet.has(id) && (totalOcc === 1 || occIdx > 1);

        keptIds.push(id);
        questions.push(sanitizeQuestionForClient(doc, { isReview: isRequeuedOccurrence }));
    });

    const modified = keptIds.length !== rawIds.length;
    if (modified) {
        round.questionIds = keptIds;
        round.currentIndex = Math.min(adjustedIndex, keptIds.length);
        if (round.currentIndex >= keptIds.length) {
            round.completed = true;
        }
    }

    return { questions, modified };
}

function normalizeFolder(rawFolder) {
    if (typeof rawFolder === 'string' && rawFolder.trim()) {
        return rawFolder.trim().slice(0, 40);
    }
    return 'General';
}

function normalizeTags(rawTags) {
    if (!Array.isArray(rawTags)) return [];
    const seen = new Set();
    const out = [];
    for (const raw of rawTags) {
        if (typeof raw !== 'string') continue;
        const cleaned = raw.trim().slice(0, 24);
        if (!cleaned || seen.has(cleaned)) continue;
        seen.add(cleaned);
        out.push(cleaned);
        if (out.length >= 8) break;
    }
    return out;
}

function ensureBookmarkMetaObject(player) {
    if (
        !player.bookmarkMeta ||
        typeof player.bookmarkMeta !== 'object' ||
        Array.isArray(player.bookmarkMeta)
    ) {
        player.bookmarkMeta = {};
    }
    return player.bookmarkMeta;
}

function getBookmarkMetaEntry(bookmarkMeta, qIdStr) {
    const raw =
        bookmarkMeta && typeof bookmarkMeta === 'object' ? bookmarkMeta[qIdStr] : null;
    if (!raw || typeof raw !== 'object') {
        return { folder: 'General', tags: [] };
    }
    return {
        folder: normalizeFolder(raw.folder),
        tags: normalizeTags(raw.tags),
    };
}

async function findOrCreatePlayer(user) {
    const query = user.id
        ? { $or: [{ userId: user.id }, { email: user.email }] }
        : { email: user.email };

    let player = await Player.findOne(query);
    if (!player) {
        player = await Player.create({
            userId: user.id || undefined,
            email: user.email,
        });
    } else if (user.id && !player.userId) {
        player.userId = user.id;
    }
    return player;
}

function buildFallbackHint(question) {
    switch (question.type) {
        case 'FindTheBug':
            return `Inspect each line carefully for off-by-one bounds, wrong operators, or uninitialized values related to ${question.topic || 'this logic'}.`;
        case 'FillInBlank':
            return `Check the surrounding syntax and keywords in ${question.language} to identify what token completes the statement.`;
        case 'Puzzle':
            return 'Start by placing the entry point or declaration line first, then match opening blocks with their closing lines.';
        default:
            return `Trace the code execution line by line and eliminate options that contradict ${question.language} rules.`;
    }
}

// GET /api/game/tracks
router.get('/tracks', async (req, res) => {
    const hasQueryTier = req.query.tier !== undefined && String(req.query.tier).trim() !== '';
    const rawQueryDiff = req.query.diff !== undefined ? req.query.diff : req.query.difficulty;
    const hasQueryDiff = rawQueryDiff !== undefined && String(rawQueryDiff).trim() !== '';
    const fallbackTier = hasQueryTier ? normalizeTier(req.query.tier) : 'Basic';
    const fallbackDiff = hasQueryDiff ? normalizeDiff(rawQueryDiff) : 'Easy';
    const fallbackCacheKey =
        !hasQueryTier && !hasQueryDiff
            ? getTracksCacheKey(req.user, 'default', 'default')
            : getTracksCacheKey(req.user, fallbackTier, fallbackDiff);

    if (mongoose.connection.readyState === 1) {
        try {
            const now = new Date();
            const player = await findOrCreatePlayer(req.user);
            await syncAndSaveHearts(player, now);

            const selectedTier = normalizeTier(
                hasQueryTier ? req.query.tier : player.progress?.tier
            );
            const selectedDiff = normalizeDiff(
                hasQueryDiff ? rawQueryDiff : player.progress?.diff
            );
            const cacheKey = getTracksCacheKey(req.user, selectedTier, selectedDiff);

            const dueStates = await PlayerQuestionState.find({
                userId: req.user.id,
                status: { $in: ['failed', 'learning'] },
                nextReviewAt: { $lte: now },
            })
                .select('language questionId')
                .lean();

            const dueQuestionIds = dueStates.map((s) => s.questionId).filter(Boolean);
            let activeDueStates = dueStates;
            if (dueQuestionIds.length > 0) {
                const publishedDocs = await Question.find({
                    _id: { $in: dueQuestionIds },
                    status: 'published',
                })
                    .select('_id')
                    .lean();
                const publishedSet = new Set(publishedDocs.map((d) => String(d._id)));
                activeDueStates = dueStates.filter(
                    (s) => !s.questionId || publishedSet.has(String(s.questionId))
                );
            }

            const dueByLanguage = {};
            for (const state of activeDueStates) {
                dueByLanguage[state.language] = (dueByLanguage[state.language] || 0) + 1;
            }

            const cellCounts = createEmptyCellCounts();
            const topicStatsByLanguage = createEmptyTopicStats();
            const canQueryQuestions =
                Boolean(mongoose.connection.db) || Question.find !== mongoose.Model.find;

            if (canQueryQuestions) {
                try {
                    const qQuery = Question.find({ status: 'published' });
                    const qSelected =
                        typeof qQuery?.select === 'function'
                            ? qQuery.select('_id language tier difficulty topic')
                            : qQuery;
                    const allPublished =
                        typeof qSelected?.lean === 'function'
                            ? await qSelected.lean()
                            : (await qSelected) || [];

                    const sQuery = PlayerQuestionState.find({
                        userId: req.user.id,
                        status: { $in: ['learning', 'mastered'] },
                    });
                    const sSelected =
                        typeof sQuery?.select === 'function'
                            ? sQuery.select('questionId language status')
                            : sQuery;
                    const solvedStates =
                        typeof sSelected?.lean === 'function'
                            ? await sSelected.lean()
                            : (await sSelected) || [];

                    const selectedCellQuestionById = new Map();
                    for (const q of Array.isArray(allPublished) ? allPublished : []) {
                        if (!q || !q.language || !q.tier || !q.difficulty) continue;
                        if (
                            cellCounts[q.language] &&
                            cellCounts[q.language][q.tier] &&
                            cellCounts[q.language][q.tier][q.difficulty] !== undefined
                        ) {
                            cellCounts[q.language][q.tier][q.difficulty] += 1;
                        }
                        if (q.tier === selectedTier && q.difficulty === selectedDiff) {
                            const tp = q.topic || 'Fundamentals';
                            if (!topicStatsByLanguage[q.language]) {
                                topicStatsByLanguage[q.language] = {};
                            }
                            if (!topicStatsByLanguage[q.language][tp]) {
                                topicStatsByLanguage[q.language][tp] = {
                                    available: 0,
                                    solved: 0,
                                    due: 0,
                                };
                            }
                            topicStatsByLanguage[q.language][tp].available += 1;
                            if (q._id) {
                                selectedCellQuestionById.set(String(q._id), {
                                    language: q.language,
                                    topic: tp,
                                });
                            }
                        }
                    }

                    const seenSolvedIds = new Set();
                    for (const state of Array.isArray(solvedStates) ? solvedStates : []) {
                        if (
                            !state ||
                            !state.questionId ||
                            (state.status !== 'learning' && state.status !== 'mastered')
                        ) {
                            continue;
                        }
                        const qIdStr = String(state.questionId);
                        if (seenSolvedIds.has(qIdStr)) continue;
                        seenSolvedIds.add(qIdStr);
                        const info = selectedCellQuestionById.get(qIdStr);
                        if (info && topicStatsByLanguage[info.language]?.[info.topic]) {
                            topicStatsByLanguage[info.language][info.topic].solved += 1;
                        }
                    }

                    const seenDueIds = new Set();
                    for (const state of activeDueStates) {
                        if (!state || !state.questionId) continue;
                        const qIdStr = String(state.questionId);
                        if (seenDueIds.has(qIdStr)) continue;
                        seenDueIds.add(qIdStr);
                        const info = selectedCellQuestionById.get(qIdStr);
                        if (info && topicStatsByLanguage[info.language]?.[info.topic]) {
                            topicStatsByLanguage[info.language][info.topic].due += 1;
                        }
                    }
                } catch (_cellErr) {
                    // Preserve degraded-safe cell/topic stats
                }
            }

            const payload = {
                SUPPORTED_LANGUAGES,
                TOPICS_BY_LANGUAGE,
                TIERS,
                DIFFS,
                selectedTier,
                selectedDiff,
                cellCounts,
                topicStatsByLanguage,
                languageStats: player.languageStats || {},
                dueReviewCount: activeDueStates.length,
                dueByLanguage,
                hud: buildHudSnapshot(player, player.activeRound?.combo || 0, now),
            };
            setTracksCache(cacheKey, payload);
            if (!hasQueryTier && !hasQueryDiff) {
                setTracksCache(getTracksCacheKey(req.user, 'default', 'default'), payload);
            }
            return res.json(payload);
        } catch (_err) {
            const cached = getTracksCache(fallbackCacheKey);
            if (cached) {
                return res.json({ ...cached, degraded: true });
            }
            return res.json(buildDefaultTracksPayload(fallbackTier, fallbackDiff));
        }
    }

    const cached = getTracksCache(fallbackCacheKey);
    if (cached) {
        return res.json({ ...cached, degraded: true });
    }
    return res.json(buildDefaultTracksPayload(fallbackTier, fallbackDiff));
});

// POST /api/game/round/start
router.post('/round/start', async (req, res) => {
    try {
        const now = new Date();
        const player = await findOrCreatePlayer(req.user);
        await syncAndSaveHearts(player, now);

        const body = req.body || {};

        if (body.resume === true) {
            if (!isResumableRound(player.activeRound)) {
                return res.status(404).json({ message: 'No unfinished quest found to resume.' });
            }
            if (player.activeRound.mode !== 'practice' && player.hearts <= 0) {
                const hud = buildHudSnapshot(player, player.activeRound.combo || 0, now);
                return res.status(403).json({
                    error: 'NO_HEARTS',
                    message:
                        'You are out of hearts! Wait for regeneration or switch to Practice Mode.',
                    code: 'NO_HEARTS',
                    nextHeartAt: hud.nextHeartAt,
                    hud,
                });
            }
            const { questions: resumedQuestions, modified } = await loadActiveRoundQuestions(
                player.activeRound
            );
            if (resumedQuestions.length === 0 || !isResumableRound(player.activeRound)) {
                player.activeRound = null;
                player.markModified('activeRound');
                await player.save();
                return res.status(404).json({ message: 'No unfinished quest found to resume.' });
            }
            if (modified) {
                player.markModified('activeRound');
                await player.save();
            }
            return res.json({
                ...player.activeRound,
                resumed: true,
                questions: resumedQuestions,
                hud: buildHudSnapshot(player, player.activeRound.combo || 0, now),
            });
        }

        const language = body.language || player.progress?.language || 'Python';
        if (!SUPPORTED_LANGUAGES.includes(language)) {
            return res.status(400).json({
                message: `Unsupported language "${language}". Supported: ${SUPPORTED_LANGUAGES.join(', ')}`,
            });
        }

        const tier = normalizeTier(
            body.tier !== undefined ? body.tier : player.progress?.tier
        );
        const diff = normalizeDiff(
            body.diff !== undefined
                ? body.diff
                : body.difficulty !== undefined
                    ? body.difficulty
                    : player.progress?.diff
        );
        const topic =
            typeof body.topic === 'string' && body.topic.trim()
                ? body.topic.trim()
                : undefined;
        const mode = body.mode === 'practice' ? 'practice' : 'standard';

        if (mode !== 'practice' && player.hearts <= 0) {
            const hud = buildHudSnapshot(player, player.activeRound?.combo || 0, now);
            return res.status(403).json({
                error: 'NO_HEARTS',
                message: 'You are out of hearts! Wait for regeneration or switch to Practice Mode.',
                code: 'NO_HEARTS',
                nextHeartAt: hud.nextHeartAt,
                hud,
            });
        }

        const { questions, filterMeta } = await buildRoundWithMeta({
            userId: req.user.id,
            language,
            tier,
            diff,
            topic,
        });

        if (!Array.isArray(questions) || questions.length === 0) {
            return res.json({
                roundId: null,
                language,
                tier,
                diff,
                topic: topic || 'Fundamentals',
                mode,
                questions: [],
                filterMeta,
                hud: buildHudSnapshot(player, player.activeRound?.combo || 0, now),
            });
        }

        const roundId =
            typeof crypto.randomUUID === 'function'
                ? crypto.randomUUID()
                : crypto.randomBytes(12).toString('hex');

        player.activeRound = {
            roundId,
            language,
            tier,
            diff,
            topic: topic || 'Fundamentals',
            mode,
            combo: 0,
            currentIndex: 0,
            questionIds: questions.map((q) => String(q._id)),
            requeuedIds: [],
            answeredIds: [],
            answersProgress: [],
            completed: false,
            startedAt: new Date(),
        };
        player.markModified('activeRound');
        await player.save();

        return res.json({
            roundId,
            language,
            tier,
            diff,
            topic: topic || 'Fundamentals',
            mode,
            questions,
            filterMeta,
            hud: buildHudSnapshot(player, 0, now),
        });
    } catch (err) {
        return res.status(500).json({ message: err.message });
    }
});

// GET /api/game/round/active
router.get('/round/active', async (req, res) => {
    try {
        const now = new Date();
        const player = await findOrCreatePlayer(req.user);
        await syncAndSaveHearts(player, now);

        if (!isResumableRound(player.activeRound)) {
            return res.json({ activeRound: null });
        }

        const { questions, modified } = await loadActiveRoundQuestions(player.activeRound);
        if (questions.length === 0 || !isResumableRound(player.activeRound)) {
            if (modified) {
                player.activeRound = null;
                player.markModified('activeRound');
                await player.save();
            }
            return res.json({ activeRound: null });
        }

        if (modified) {
            player.markModified('activeRound');
            await player.save();
        }

        return res.json({
            activeRound: player.activeRound,
            questions,
            hud: buildHudSnapshot(player, player.activeRound.combo || 0, now),
        });
    } catch (err) {
        return res.status(500).json({ message: err.message });
    }
});

// DELETE /api/game/round/active
router.delete('/round/active', async (req, res) => {
    try {
        const player = await findOrCreatePlayer(req.user);
        player.activeRound = null;
        player.markModified('activeRound');
        await player.save();
        return res.json({ cleared: true });
    } catch (err) {
        return res.status(500).json({ message: err.message });
    }
});

// POST /api/game/answer
router.post('/answer', async (req, res) => {
    try {
        const { questionId, answerPayload, usedHint = false, mode, source } = req.body || {};

        if (!questionId || !mongoose.Types.ObjectId.isValid(questionId)) {
            return res.status(400).json({ message: 'Valid questionId is required.' });
        }

        const question = await Question.findById(questionId).lean();
        if (!question || (question.status && question.status !== 'published')) {
            return res.status(404).json({ message: 'Question not found.' });
        }

        const now = new Date();
        const player = await findOrCreatePlayer(req.user);
        await syncAndSaveHearts(player, now);

        const isReviewSource = source === 'review';
        const isPractice =
            mode === 'practice' ||
            isReviewSource ||
            (!mode && player.activeRound && player.activeRound.mode === 'practice');

        if (!isPractice && player.hearts <= 0) {
            const hud = buildHudSnapshot(player, player.activeRound?.combo || 0, now);
            return res.status(403).json({
                error: 'NO_HEARTS',
                message: 'You are out of hearts! Wait for regeneration or switch to Practice Mode.',
                code: 'NO_HEARTS',
                nextHeartAt: hud.nextHeartAt,
                hud,
            });
        }

        const qIdStr = String(question._id);
        const round = player.activeRound;
        const roundQuestionIds =
            round && Array.isArray(round.questionIds) ? round.questionIds.map(String) : [];

        if (isReviewSource) {
            const isBookmarked =
                Array.isArray(player.bookmarks) &&
                player.bookmarks.some((id) => String(id) === qIdStr);
            if (!isBookmarked) {
                const trackedState = await PlayerQuestionState.findOne({
                    userId: req.user.id,
                    questionId: question._id,
                });
                if (!trackedState) {
                    return res.status(403).json({
                        message: 'Question is not in your review or bookmark deck.',
                    });
                }
            }
        } else {
            const inActiveRound = Boolean(
                round && !round.completed && roundQuestionIds.includes(qIdStr)
            );
            if (!inActiveRound) {
                return res.status(403).json({
                    message: 'Question does not belong to your active round.',
                });
            }
        }

        const updateQuestionState = isReviewSource ? true : !isPractice;

        const result = await recordAnswer({
            userId: req.user.id,
            player,
            question,
            answerPayload,
            usedHint: Boolean(usedHint),
            isPractice: Boolean(isPractice),
            updateQuestionState,
            now,
            deferSave: true,
        });

        let requeuedInRound = false;
        const reqRoundId = req.body && req.body.roundId;
        const curIdx =
            round && Number.isInteger(round.currentIndex) ? round.currentIndex : 0;
        const foundIdx =
            round && Array.isArray(round.questionIds)
                ? round.questionIds.indexOf(qIdStr, curIdx)
                : -1;

        const shouldAdvanceStandard =
            !isPractice &&
            round &&
            !round.completed &&
            Array.isArray(round.questionIds) &&
            (!reqRoundId || reqRoundId === round.roundId) &&
            foundIdx !== -1;

        const shouldAdvancePractice =
            isPractice &&
            !isReviewSource &&
            round &&
            !round.completed &&
            round.mode === 'practice' &&
            reqRoundId &&
            reqRoundId === round.roundId &&
            Array.isArray(round.questionIds) &&
            foundIdx !== -1;

        if (shouldAdvanceStandard || shouldAdvancePractice) {
            if (shouldAdvanceStandard) {
                round.combo = result.combo;
            }

            if (!Array.isArray(round.answeredIds)) round.answeredIds = [];
            round.answeredIds.push(qIdStr);

            if (!Array.isArray(round.answersProgress)) round.answersProgress = [];
            round.answersProgress.push({
                questionId: qIdStr,
                correct: result.correct,
                xpEarned: result.xpEarned,
                answeredAt: now,
            });

            if (!Array.isArray(round.requeuedIds)) round.requeuedIds = [];

            if (shouldAdvanceStandard && result.requeued === true && !round.requeuedIds.includes(qIdStr)) {
                const insertAt = Math.min(foundIdx + 3, round.questionIds.length);
                round.questionIds.splice(insertAt, 0, qIdStr);
                round.requeuedIds.push(qIdStr);
                requeuedInRound = true;
            }

            round.currentIndex = Math.min(foundIdx + 1, round.questionIds.length);
            if (round.currentIndex >= round.questionIds.length) {
                round.completed = true;
            }
            player.markModified('activeRound');
        }

        if (typeof player.save === 'function') {
            await player.save();
        }

        return res.json({
            ...result,
            questionId: String(question._id),
            requeuedInRound,
            ...(requeuedInRound
                ? { requeuedQuestion: sanitizeQuestionForClient(question, { isReview: true }) }
                : {}),
            activeRound: player.activeRound,
        });
    } catch (err) {
        return res.status(500).json({ message: err.message });
    }
});

// POST /api/game/run-code - run CodeChallenge against public sample tests without affecting hearts/XP
router.post('/run-code', runCodeLimiter, async (req, res) => {
    try {
        const { questionId, code } = req.body || {};
        if (!questionId || !mongoose.Types.ObjectId.isValid(questionId)) {
            return res.status(400).json({ message: 'Valid questionId is required.' });
        }

        const question = await Question.findById(questionId).lean();
        if (!question) {
            return res.status(404).json({ message: 'Question not found.' });
        }
        if (question.type !== 'CodeChallenge') {
            return res.status(400).json({ message: 'run-code only supports CodeChallenge questions.' });
        }

        const publicTests = (Array.isArray(question.testCases) ? question.testCases : []).filter(
            (tc) => tc && !tc.isHidden
        );

        const result = await runCodeChallenge({
            code: typeof code === 'string' ? code : '',
            language: question.language,
            functionName: question.functionName,
            testCases: publicTests,
            timeLimitMs: question.timeLimitMs || 2000,
            maskHidden: true,
        });

        return res.json(result);
    } catch (err) {
        return res.status(500).json({ message: err.message });
    }
});

// POST /api/game/hint
router.post('/hint', async (req, res) => {
    try {
        const { questionId } = req.body || {};
        if (!questionId || !mongoose.Types.ObjectId.isValid(questionId)) {
            return res.status(400).json({ message: 'Valid questionId is required.' });
        }

        const question = await Question.findById(questionId);
        if (!question) {
            return res.status(404).json({ message: 'Question not found.' });
        }

        if (question.hint && question.hint.trim()) {
            return res.json({ hint: question.hint.trim(), cached: true });
        }

        if (isAIConfigured()) {
            const aiResult = await generateStructuredJSON({
                systemPrompt:
                    'Provide a concise 1-2 sentence coding hint without revealing the final answer. Return JSON only: {"hint": "..."}.',
                userPrompt: JSON.stringify({
                    language: question.language,
                    type: question.type,
                    topic: question.topic,
                    question: question.question,
                    codeBlock: question.codeBlock,
                }),
                temperature: 0.3,
                timeoutMs: 10000,
            });

            if (aiResult && typeof aiResult.hint === 'string' && aiResult.hint.trim()) {
                question.hint = aiResult.hint.trim();
                await question.save();
                return res.json({ hint: question.hint, cached: false });
            }
        }

        return res.json({ hint: buildFallbackHint(question), cached: false });
    } catch (err) {
        return res.status(500).json({ message: err.message });
    }
});

// POST /api/game/bookmark
router.post('/bookmark', async (req, res) => {
    try {
        const { questionId, folder, tags } = req.body || {};
        if (!questionId || !mongoose.Types.ObjectId.isValid(questionId)) {
            return res.status(400).json({ message: 'Valid questionId is required.' });
        }

        const exists = await Question.exists({ _id: questionId });
        if (!exists) {
            return res.status(404).json({ message: 'Question not found.' });
        }

        const qIdStr = String(questionId);
        const useAtomicBookmark =
            mongoose.connection.readyState === 1 &&
            Player.findOneAndUpdate === mongoose.Model.findOneAndUpdate &&
            Player.findOne === mongoose.Model.findOne;

        if (useAtomicBookmark) {
            const player = await findOrCreatePlayer(req.user);
            if (typeof player.isNew === 'boolean' && player.isNew) {
                await player.save();
            }

            const pulled = await Player.findOneAndUpdate(
                { _id: player._id, bookmarks: questionId },
                {
                    $pull: { bookmarks: questionId },
                    $unset: { [`bookmarkMeta.${qIdStr}`]: 1 },
                },
                { new: true }
            );
            if (pulled) {
                return res.json({
                    bookmarked: false,
                    bookmarks: pulled.bookmarks || [],
                    bookmarkMeta: pulled.bookmarkMeta || {},
                });
            }

            const metaEntry = {
                folder: normalizeFolder(folder),
                tags: normalizeTags(tags),
                updatedAt: new Date(),
            };
            const added = await Player.findOneAndUpdate(
                { _id: player._id, bookmarks: { $ne: questionId } },
                {
                    $addToSet: { bookmarks: questionId },
                    $set: { [`bookmarkMeta.${qIdStr}`]: metaEntry },
                },
                { new: true }
            );
            if (added) {
                return res.json({
                    bookmarked: true,
                    bookmarks: added.bookmarks || [],
                    bookmarkMeta: added.bookmarkMeta || {},
                });
            }
        }

        const player = await findOrCreatePlayer(req.user);
        if (!Array.isArray(player.bookmarks)) {
            player.bookmarks = [];
        }
        const bookmarkMeta = ensureBookmarkMetaObject(player);

        const idx = player.bookmarks.findIndex((id) => String(id) === qIdStr);
        let bookmarked;
        if (idx >= 0) {
            player.bookmarks.splice(idx, 1);
            delete bookmarkMeta[qIdStr];
            bookmarked = false;
        } else {
            player.bookmarks.push(questionId);
            bookmarkMeta[qIdStr] = {
                folder: normalizeFolder(folder),
                tags: normalizeTags(tags),
                updatedAt: new Date(),
            };
            bookmarked = true;
        }

        player.markModified('bookmarkMeta');
        await player.save();
        return res.json({
            bookmarked,
            bookmarks: player.bookmarks,
            bookmarkMeta: player.bookmarkMeta,
        });
    } catch (err) {
        return res.status(500).json({ message: err.message });
    }
});

// PATCH /api/game/bookmark/folder
router.patch('/bookmark/folder', async (req, res) => {
    try {
        const { questionId, folder, tags } = req.body || {};
        if (!questionId || !mongoose.Types.ObjectId.isValid(questionId)) {
            return res.status(400).json({ message: 'Valid questionId is required.' });
        }

        const exists = await Question.exists({ _id: questionId });
        if (!exists) {
            return res.status(404).json({ message: 'Question not found.' });
        }

        const player = await findOrCreatePlayer(req.user);
        if (!Array.isArray(player.bookmarks)) {
            player.bookmarks = [];
        }
        const qIdStr = String(questionId);
        if (!player.bookmarks.some((id) => String(id) === qIdStr)) {
            player.bookmarks.push(questionId);
        }

        const bookmarkMeta = ensureBookmarkMetaObject(player);
        const existing = getBookmarkMetaEntry(bookmarkMeta, qIdStr);
        const updatedMeta = {
            folder: folder !== undefined ? normalizeFolder(folder) : existing.folder,
            tags: tags !== undefined ? normalizeTags(tags) : existing.tags,
            updatedAt: new Date(),
        };
        bookmarkMeta[qIdStr] = updatedMeta;

        player.markModified('bookmarkMeta');
        await player.save();

        return res.json({
            questionId: qIdStr,
            meta: updatedMeta,
            bookmarkMeta: player.bookmarkMeta,
        });
    } catch (err) {
        return res.status(500).json({ message: err.message });
    }
});

// GET /api/game/review-deck
router.get('/review-deck', async (req, res) => {
    try {
        const now = new Date();
        const player = await findOrCreatePlayer(req.user);
        await syncAndSaveHearts(player, now);

        const filterLanguage =
            typeof req.query.language === 'string' ? req.query.language.trim() : '';
        const filterFolder =
            typeof req.query.folder === 'string' ? req.query.folder.trim() : '';

        const states = await PlayerQuestionState.find({
            userId: req.user.id,
            status: { $in: ['failed', 'learning'] },
        })
            .populate('questionId')
            .sort({ nextReviewAt: 1 })
            .lean();

        const masteredFilter = {
            userId: req.user.id,
            status: 'mastered',
            ...(filterLanguage ? { language: filterLanguage } : {}),
        };
        const masteredCount = await PlayerQuestionState.countDocuments(masteredFilter);

        const bookmarkIds = Array.isArray(player.bookmarks) ? player.bookmarks : [];
        const bookmarkSet = new Set(bookmarkIds.map((id) => String(id)));
        const bookmarkMeta =
            player.bookmarkMeta && typeof player.bookmarkMeta === 'object'
                ? player.bookmarkMeta
                : {};

        const reviewItems = [];
        const seenQuestionIds = new Set();
        const folderSet = new Set();
        let learningUpcomingCount = 0;

        for (const state of states) {
            const q = state.questionId;
            if (!q || q.status !== 'published') continue;
            const qIdStr = String(q._id);
            const isDueLearning =
                state.status === 'learning' &&
                Boolean(state.nextReviewAt) &&
                new Date(state.nextReviewAt) <= now;
            const includeInReview = state.status === 'failed' || isDueLearning;

            if (!includeInReview) {
                if (!filterLanguage || q.language === filterLanguage) {
                    learningUpcomingCount += 1;
                }
                continue;
            }

            seenQuestionIds.add(qIdStr);

            const isDue = !state.nextReviewAt || new Date(state.nextReviewAt) <= now;
            const isBookmarked = bookmarkSet.has(qIdStr);
            const meta = getBookmarkMetaEntry(bookmarkMeta, qIdStr);
            if (isBookmarked) {
                folderSet.add(meta.folder);
            }

            reviewItems.push({
                ...sanitizeQuestionForClient(q, { includeExplanation: true, isReview: true }),
                stateStatus: state.status,
                failCount: state.failCount || 0,
                consecutiveCorrect: state.consecutiveCorrect || 0,
                nextReviewAt: state.nextReviewAt,
                lastAnsweredAt: state.lastAnsweredAt,
                isDue,
                isBookmarked,
                folder: meta.folder,
                tags: meta.tags,
            });
        }

        const bookmarkedOnlyIds = bookmarkIds.filter((id) => !seenQuestionIds.has(String(id)));
        const bookmarkedItems = [];

        if (bookmarkedOnlyIds.length > 0) {
            const bookmarkedDocs = await Question.find({
                _id: { $in: bookmarkedOnlyIds },
                status: 'published',
            }).lean();

            for (const q of bookmarkedDocs) {
                const qIdStr = String(q._id);
                const meta = getBookmarkMetaEntry(bookmarkMeta, qIdStr);
                folderSet.add(meta.folder);
                bookmarkedItems.push({
                    ...sanitizeQuestionForClient(q, { includeExplanation: true, isReview: false }),
                    stateStatus: 'bookmarked',
                    failCount: 0,
                    consecutiveCorrect: 0,
                    nextReviewAt: null,
                    isDue: false,
                    isBookmarked: true,
                    folder: meta.folder,
                    tags: meta.tags,
                });
            }
        }

        const matchesFilters = (item) => {
            if (filterLanguage && item.language !== filterLanguage) return false;
            if (filterFolder && item.folder !== filterFolder) return false;
            return true;
        };

        const filteredReviewItems = reviewItems.filter(matchesFilters);
        const filteredBookmarkedItems = bookmarkedItems.filter(matchesFilters);

        const dueCount = filteredReviewItems.filter((item) => item.isDue).length;
        const failedCount = filteredReviewItems.filter(
            (item) => item.stateStatus === 'failed'
        ).length;
        const learningCount = filteredReviewItems.filter(
            (item) => item.stateStatus === 'learning'
        ).length;
        const bookmarkCount =
            filteredReviewItems.filter((item) => item.isBookmarked).length +
            filteredBookmarkedItems.length;

        return res.json({
            reviewItems: filteredReviewItems,
            bookmarkedItems: filteredBookmarkedItems,
            folders: Array.from(folderSet).sort(),
            stats: {
                dueCount,
                failedCount,
                learningCount,
                learningUpcomingCount,
                masteredCount,
                bookmarkCount,
            },
            hud: buildHudSnapshot(player, player.activeRound?.combo || 0, now),
        });
    } catch (err) {
        return res.status(500).json({ message: err.message });
    }
});

router.clearTracksCache = () => TRACKS_CACHE.clear();

module.exports = router;
