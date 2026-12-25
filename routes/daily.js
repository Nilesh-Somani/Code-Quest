const crypto = require('crypto');
const express = require('express');
const mongoose = require('mongoose');
const authenticate = require('../middleware/authenticate');
const { optionalAuth } = require('../middleware/authenticate');
const DailyChallenge = require('../models/DailyChallenge');
const Question = require('../models/Question');
const Player = require('../models/Player');
const { SUPPORTED_LANGUAGES, computeRankTitle, awardBadgeIfNew } = require('../utils/ranks');
const { isAIConfigured } = require('../services/ai/aiClient');
const { generateQuestionBatch } = require('../services/questions/aiQuestionGenerator');
const {
    getDateKey,
    sanitizeQuestionForClient,
    evaluateAnswerAsync,
    regenerateHearts,
    syncAndSaveHearts,
    syncWeeklyXpWindow,
    updateStreak,
    buildHud,
    buildHudSnapshot,
} = require('../services/questions/questionPoolService');

const router = express.Router();

const DAILY_BONUS_XP = 50;

function deterministicIndex(dateKey, length) {
    if (!length || length <= 0) return 0;
    const digest = crypto.createHash('sha256').update(String(dateKey)).digest();
    const num = digest.readUInt32BE(0);
    return num % length;
}

async function getOrCreateDailyChallenge(dateKey) {
    let daily = await DailyChallenge.findOne({ dateKey }).populate('questionId');
    if (daily && daily.questionId && daily.questionId.status === 'published') {
        return daily;
    }

    let pool = await Question.find({
        status: 'published',
        type: { $in: ['MCQ', 'FindTheBug', 'FillInBlank', 'Puzzle'] },
    })
        .select('_id language topic')
        .sort({ _id: 1 })
        .lean();

    if (pool.length === 0 && isAIConfigured()) {
        const langIdx = deterministicIndex(dateKey, SUPPORTED_LANGUAGES.length);
        const language = SUPPORTED_LANGUAGES[langIdx];
        const generated = await generateQuestionBatch({
            language,
            tier: 'Intermediate',
            difficulty: 'Medium',
            topic: 'Fundamentals',
            type: 'MCQ',
            count: 1,
        });
        if (generated.questions && generated.questions.length > 0) {
            pool = generated.questions.map((q) => ({
                _id: q._id,
                language: q.language,
                topic: q.topic,
            }));
        }
    }

    if (pool.length === 0) {
        return null;
    }

    const picked = pool[deterministicIndex(dateKey, pool.length)];

    try {
        const created = await DailyChallenge.findOneAndUpdate(
            { dateKey },
            {
                $set: {
                    language: picked.language,
                    topic: picked.topic || 'Fundamentals',
                    questionId: picked._id,
                },
                $setOnInsert: {
                    dateKey,
                    completedBy: [],
                },
            },
            { upsert: true, new: true }
        ).populate('questionId');
        return created;
    } catch (err) {
        if (err && err.code === 11000) {
            return DailyChallenge.findOne({ dateKey }).populate('questionId');
        }
        throw err;
    }
}

// GET /api/daily
router.get('/', optionalAuth, async (req, res) => {
    try {
        const dateKey = getDateKey();
        const daily = await getOrCreateDailyChallenge(dateKey);

        if (!daily || !daily.questionId) {
            return res.status(404).json({ message: 'No daily challenge available yet.' });
        }

        const alreadyCompleted = Boolean(
            req.user &&
                Array.isArray(daily.completedBy) &&
                daily.completedBy.some((id) => String(id) === String(req.user.id))
        );

        let hud = null;
        if (req.user) {
            const isPlayerMocked = Player.findOne !== mongoose.Model.findOne;
            if (mongoose.connection.readyState === 1 || isPlayerMocked) {
                const player = await Player.findOne({
                    $or: [{ userId: req.user.id }, { email: req.user.email }],
                });
                if (player) {
                    await syncAndSaveHearts(player);
                    hud = buildHud(player);
                }
            }
        }

        return res.json({
            dateKey: daily.dateKey,
            language: daily.language,
            topic: daily.topic,
            bonusXp: DAILY_BONUS_XP,
            alreadyCompleted,
            completedCount: Array.isArray(daily.completedBy) ? daily.completedBy.length : 0,
            question: sanitizeQuestionForClient(daily.questionId),
            ...(hud ? { hud } : {}),
        });
    } catch (err) {
        return res.status(500).json({ message: err.message });
    }
});

// POST /api/daily/answer
router.post('/answer', authenticate, async (req, res) => {
    try {
        const body = req.body || {};
        const todayKey = getDateKey();
        if (body.dateKey !== undefined && body.dateKey !== null && body.dateKey !== '') {
            if (typeof body.dateKey !== 'string' || body.dateKey.trim() !== todayKey) {
                return res.status(400).json({
                    message: `Invalid or expired dateKey. Today's challenge is ${todayKey}.`,
                });
            }
        }
        const dateKey = todayKey;

        const daily = await DailyChallenge.findOne({ dateKey }).populate('questionId');
        if (!daily || !daily.questionId || daily.questionId.status !== 'published') {
            return res.status(404).json({ message: 'Daily challenge not found for today.' });
        }

        const useExistsQuery =
            mongoose.connection.readyState === 1 &&
            DailyChallenge.exists === mongoose.Model.exists &&
            DailyChallenge.findOne === mongoose.Model.findOne;

        const alreadyCompleted = useExistsQuery
            ? Boolean(await DailyChallenge.exists({ _id: daily._id, completedBy: req.user.id }))
            : Array.isArray(daily.completedBy) &&
              daily.completedBy.some((id) => String(id) === String(req.user.id));

        if (alreadyCompleted) {
            return res.status(409).json({
                message: 'Daily challenge already completed today.',
                alreadyCompleted: true,
            });
        }

        const question = daily.questionId;
        const { correct, correctAnswer, codeRunResult } = await evaluateAnswerAsync(
            question,
            body.answerPayload
        );

        if (!correct) {
            return res.json({
                correct: false,
                xpEarned: 0,
                alreadyCompleted: false,
                newBadges: [],
                hint: question.hint || '',
                ...(codeRunResult ? { codeRunResult } : {}),
            });
        }

        const now = new Date();
        let player = await Player.findOne({
            $or: [{ userId: req.user.id }, { email: req.user.email }],
        });
        if (!player) {
            player = new Player({ userId: req.user.id, email: req.user.email });
        } else if (!player.userId) {
            player.userId = req.user.id;
        }

        regenerateHearts(player, now);
        syncWeeklyXpWindow(player, now);

        player.xp = (player.xp || 0) + DAILY_BONUS_XP;
        player.weeklyXp = (player.weeklyXp || 0) + DAILY_BONUS_XP;
        player.rankTitle = computeRankTitle(player.xp);
        updateStreak(player, now);

        const newBadges = [];
        const tryAward = (id) => {
            const b = awardBadgeIfNew(player, id);
            if (b) newBadges.push(b);
        };

        tryAward('daily_hero');
        if (player.streakCount >= 3) tryAward('streak_3');
        if (player.streakCount >= 7) tryAward('streak_7');
        if (player.streakCount >= 30) tryAward('streak_30');
        if (player.xp >= 500) tryAward('xp_500');
        if (player.xp >= 2000) tryAward('xp_2000');

        const updatedDaily = await DailyChallenge.findOneAndUpdate(
            { _id: daily._id, completedBy: { $ne: req.user.id } },
            { $addToSet: { completedBy: req.user.id } },
            { new: true }
        );

        if (!updatedDaily) {
            return res.status(409).json({
                message: 'Daily challenge already completed today.',
                alreadyCompleted: true,
            });
        }

        try {
            await player.save();
        } catch (saveErr) {
            if (
                mongoose.connection.readyState === 1 &&
                DailyChallenge.updateOne === mongoose.Model.updateOne
            ) {
                await DailyChallenge.updateOne(
                    { _id: daily._id },
                    { $pull: { completedBy: req.user.id } }
                ).catch(() => {});
            }
            throw saveErr;
        }

        return res.json({
            correct: true,
            xpEarned: DAILY_BONUS_XP,
            alreadyCompleted: true,
            newBadges,
            correctAnswer,
            explanation: question.explanation || '',
            ...(codeRunResult ? { codeRunResult } : {}),
            hud: buildHudSnapshot(player, player.activeRound?.combo || 0, now),
        });
    } catch (err) {
        return res.status(500).json({ message: err.message });
    }
});

module.exports = router;
