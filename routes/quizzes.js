const crypto = require('crypto');
const express = require('express');
const mongoose = require('mongoose');
const slugify = require('slugify');
const UserQuiz = require('../models/UserQuiz');
const Player = require('../models/Player');
const User = require('../models/User');
const authenticate = require('../middleware/authenticate');
const { optionalAuth } = require('../middleware/authenticate');
const { verifyQuizSubmission } = require('../services/moderation/contentVerifier');
const { computeRankTitle, awardBadgeIfNew } = require('../utils/ranks');
const { getBlankLength } = require('../utils/fillBlank');
const {
    syncWeeklyXpWindow,
    normalizeBlankText,
} = require('../services/questions/questionPoolService');

const router = express.Router();

const AUTHOR_PUBLIC_FIELDS = 'username displayName avatar';
const MAX_QUIZ_XP_PER_SUBMIT = 150;

function parseStrictIndex(val) {
    if (typeof val === 'number') {
        return Number.isInteger(val) && val >= 0 ? val : null;
    }
    if (typeof val === 'string') {
        const trimmed = val.trim();
        if (!/^\d+$/.test(trimmed)) return null;
        const parsed = Number.parseInt(trimmed, 10);
        return Number.isSafeInteger(parsed) ? parsed : null;
    }
    return null;
}

function escapeRegex(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeTags(tags) {
    if (!Array.isArray(tags)) {
        if (typeof tags === 'string') {
            return tags
                .split(',')
                .map((t) => t.trim())
                .filter(Boolean)
                .slice(0, 10);
        }
        return [];
    }
    return Array.from(
        new Set(
            tags
                .map((t) => (typeof t === 'string' ? t.trim().slice(0, 32) : ''))
                .filter(Boolean)
        )
    ).slice(0, 10);
}

async function generateUniqueQuizSlug(title, existingId = null) {
    const base = slugify(String(title || 'quiz'), { lower: true, strict: true }) || 'quiz';
    let candidate = base.slice(0, 80);
    let suffix = 0;

    while (suffix < 5) {
        const query = existingId ? { slug: candidate, _id: { $ne: existingId } } : { slug: candidate };
        const exists = await UserQuiz.exists(query);
        if (!exists) return candidate;
        suffix += 1;
        const rand = crypto.randomBytes(2).toString('hex');
        candidate = `${base.slice(0, 72)}-${rand}`;
    }

    return `${base.slice(0, 68)}-${crypto.randomBytes(4).toString('hex')}`;
}

function sanitizeQuizMutationOutput(doc) {
    const obj = typeof doc.toObject === 'function' ? doc.toObject() : { ...doc };
    delete obj.upvotes;
    delete obj.completedBy;
    delete obj.contentHash;
    return obj;
}

function sanitizeQuestionsForPlay(questions, includeAnswers = false) {
    if (!Array.isArray(questions)) return [];
    return questions.map((q) => {
        const item = {
            _id: q._id,
            type: q.type,
            prompt: q.prompt,
            codeBlock: q.codeBlock || '',
            options: Array.isArray(q.options) ? q.options : [],
        };
        if (q.type === 'FillInBlank') {
            item.blankLength = getBlankLength(q.blankAnswer);
        }
        if (includeAnswers) {
            item.correctIndex = q.correctIndex;
            item.buggyLineIndex = q.buggyLineIndex;
            item.blankAnswer = q.blankAnswer;
            item.acceptableAnswers = q.acceptableAnswers || [];
            item.explanation = q.explanation || '';
        }
        return item;
    });
}

function formatPublicQuiz(doc, currentUserId, { includeQuestions = false, includeAnswers = false } = {}) {
    const upvotes = Array.isArray(doc.upvotes) ? doc.upvotes : [];
    const hasUpvoted = currentUserId
        ? upvotes.some((uid) => String(uid) === String(currentUserId))
        : false;

    const author = doc.authorId && typeof doc.authorId === 'object' && doc.authorId.username !== undefined
        ? {
            id: doc.authorId._id,
            username: doc.authorId.username,
            displayName: doc.authorId.displayName || doc.authorId.username || 'Coder',
            avatar: doc.authorId.avatar || 'default_coder',
        }
        : doc.authorId;

    const questionCount = Array.isArray(doc.questions) ? doc.questions.length : 0;
    const playCount = doc.playCount || 0;

    const formatted = {
        _id: doc._id,
        title: doc.title,
        slug: doc.slug,
        description: doc.description || '',
        authorId: author,
        language: doc.language,
        tier: doc.tier,
        difficulty: doc.difficulty,
        tags: doc.tags || [],
        questionCount,
        promoteToGlobalPool: Boolean(doc.promoteToGlobalPool),
        status: doc.status,
        playCount,
        totalScoreSum: doc.totalScoreSum || 0,
        avgScore: playCount > 0 ? Math.round((doc.totalScoreSum || 0) / playCount) : 0,
        upvoteCount: typeof doc.upvoteCount === 'number' ? doc.upvoteCount : upvotes.length,
        hasUpvoted,
        createdAt: doc.createdAt,
        updatedAt: doc.updatedAt,
    };

    if (includeQuestions) {
        formatted.questions = sanitizeQuestionsForPlay(doc.questions, includeAnswers);
    }

    return formatted;
}

// GET /api/quizzes - published quizzes with filters & safe author fields
router.get('/', optionalAuth, async (req, res) => {
    try {
        const filter = { status: 'published' };

        if (req.query.language && String(req.query.language).trim() && req.query.language !== 'All') {
            filter.language = String(req.query.language).trim();
        }
        if (req.query.tier && String(req.query.tier).trim() && req.query.tier !== 'All') {
            filter.tier = String(req.query.tier).trim();
        }
        if (req.query.difficulty && String(req.query.difficulty).trim() && req.query.difficulty !== 'All') {
            filter.difficulty = String(req.query.difficulty).trim();
        }
        if (req.query.search && String(req.query.search).trim()) {
            const regex = new RegExp(escapeRegex(String(req.query.search).trim()), 'i');
            filter.$or = [
                { title: regex },
                { description: regex },
                { tags: regex },
            ];
        }

        if (req.query.author && String(req.query.author).trim()) {
            const authorUsername = String(req.query.author).trim().toLowerCase();
            const authorUser = await User.findOne({ username: authorUsername })
                .select('_id')
                .lean();
            if (!authorUser) {
                const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 12));
                return res.json({
                    quizzes: [],
                    total: 0,
                    page: 1,
                    limit,
                    totalPages: 1,
                });
            }
            filter.authorId = authorUser._id;
        }

        const requestedPage = Math.max(1, parseInt(req.query.page, 10) || 1);
        const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 12));

        const sortMode = String(req.query.sort || 'recent').toLowerCase();
        const sort =
            sortMode === 'top'
                ? { upvoteCount: -1, playCount: -1, createdAt: -1 }
                : { createdAt: -1 };

        const total = await UserQuiz.countDocuments(filter);
        const totalPages = Math.max(1, Math.ceil(total / limit));
        const page = Math.min(requestedPage, totalPages);
        const skip = (page - 1) * limit;

        const items = await UserQuiz.find(filter)
            .sort(sort)
            .skip(skip)
            .limit(limit)
            .populate('authorId', AUTHOR_PUBLIC_FIELDS)
            .select('-autoCheckReport -adminReview -contentHash -completedBy')
            .lean();

        const currentUserId = req.user ? req.user.id : null;
        const quizzes = items.map((doc) => formatPublicQuiz(doc, currentUserId, { includeQuestions: false }));

        return res.json({
            quizzes,
            total,
            page,
            limit,
            totalPages,
        });
    } catch (err) {
        return res.status(500).json({ message: err.message });
    }
});

// GET /api/quizzes/mine - authenticated user's own quizzes across all statuses
router.get('/mine', authenticate, async (req, res) => {
    try {
        const quizzes = await UserQuiz.find({ authorId: req.user.id })
            .sort({ createdAt: -1 })
            .select('-upvotes')
            .lean();

        return res.json({ quizzes });
    } catch (err) {
        return res.status(500).json({ message: err.message });
    }
});

// GET /api/quizzes/:slug - quiz for play (answer keys stripped unless preview=1 by author/admin)
router.get('/:slug', optionalAuth, async (req, res) => {
    try {
        const slug = String(req.params.slug || '').trim().toLowerCase();
        if (!slug) {
            return res.status(400).json({ message: 'Quiz slug is required' });
        }

        const doc = await UserQuiz.findOne({ slug })
            .populate('authorId', AUTHOR_PUBLIC_FIELDS)
            .lean();

        if (!doc) {
            return res.status(404).json({ message: 'Quiz not found' });
        }

        const authorObjectId = doc.authorId && doc.authorId._id ? doc.authorId._id : doc.authorId;
        const isAuthor = Boolean(req.user && authorObjectId && String(authorObjectId) === String(req.user.id));
        const isAdmin = Boolean(req.user && req.user.role === 'admin');

        if (doc.status !== 'published' && !isAuthor && !isAdmin) {
            return res.status(404).json({ message: 'Quiz not found' });
        }

        const allowPreviewAnswers = req.query.preview === '1' && (isAuthor || isAdmin);
        const currentUserId = req.user ? req.user.id : null;
        const quiz = formatPublicQuiz(doc, currentUserId, {
            includeQuestions: true,
            includeAnswers: allowPreviewAnswers,
        });

        if (currentUserId) {
            quiz.alreadyCompleted =
                Array.isArray(doc.completedBy) &&
                doc.completedBy.some((uid) => String(uid) === String(currentUserId));
        }

        if (isAuthor || isAdmin) {
            quiz.autoCheckReport = doc.autoCheckReport;
            quiz.adminReview = doc.adminReview;
        }

        return res.json({ quiz });
    } catch (err) {
        return res.status(500).json({ message: err.message });
    }
});

// POST /api/quizzes - create quiz & run Stage 1 verification
router.post('/', authenticate, async (req, res) => {
    try {
        const {
            title = '',
            description = '',
            language = '',
            tier = 'Basic',
            difficulty = 'Easy',
            tags = [],
            questions = [],
            promoteToGlobalPool = false,
        } = req.body || {};

        const normalizedTags = normalizeTags(tags);
        const verification = await verifyQuizSubmission({
            title,
            description,
            language,
            tier,
            difficulty,
            questions,
            authorId: req.user.id,
        });

        let slug = await generateUniqueQuizSlug(title);
        const basePayload = {
            title: String(title || '').trim(),
            description: String(description || '').trim(),
            authorId: req.user.id,
            language: String(language || '').trim(),
            tier: String(tier || 'Basic').trim() || 'Basic',
            difficulty: String(difficulty || 'Easy').trim() || 'Easy',
            tags: normalizedTags,
            questions: Array.isArray(questions) ? questions : [],
            promoteToGlobalPool: Boolean(promoteToGlobalPool),
            status: verification.status,
            contentHash: verification.contentHash,
            autoCheckReport: verification.autoCheckReport,
        };

        let quiz = null;
        for (let attempt = 0; attempt < 4; attempt += 1) {
            try {
                quiz = await UserQuiz.create({ ...basePayload, slug });
                break;
            } catch (createErr) {
                const isSlugDup =
                    createErr &&
                    createErr.code === 11000 &&
                    (!createErr.keyPattern || createErr.keyPattern.slug || /slug/i.test(createErr.message));
                if (isSlugDup && attempt < 3) {
                    slug = `${slug.slice(0, 72)}-${crypto.randomBytes(3).toString('hex')}`;
                    continue;
                }
                if (createErr && createErr.code === 11000) {
                    return res.status(409).json({ message: 'Duplicate quiz submission detected' });
                }
                throw createErr;
            }
        }

        return res.status(201).json({
            quiz: sanitizeQuizMutationOutput(quiz),
            status: quiz.status,
            autoCheckReport: verification.autoCheckReport,
        });
    } catch (err) {
        if (err && err.name === 'ValidationError') {
            return res.status(400).json({ message: err.message });
        }
        return res.status(500).json({ message: err.message });
    }
});

// PUT /api/quizzes/:id - owner-only edit & re-run Stage 1 verification
router.put('/:id', authenticate, async (req, res) => {
    try {
        const { id } = req.params;
        if (!mongoose.Types.ObjectId.isValid(id)) {
            return res.status(400).json({ message: 'Invalid quiz id' });
        }

        const quiz = await UserQuiz.findById(id);
        if (!quiz) {
            return res.status(404).json({ message: 'Quiz not found' });
        }

        if (String(quiz.authorId) !== String(req.user.id)) {
            return res.status(403).json({ message: 'Forbidden: only the author can edit this quiz' });
        }

        const title = req.body.title !== undefined ? String(req.body.title).trim() : quiz.title;
        const description = req.body.description !== undefined ? String(req.body.description).trim() : quiz.description;
        const language = req.body.language !== undefined ? String(req.body.language).trim() : quiz.language;
        const tier = req.body.tier !== undefined ? String(req.body.tier).trim() : quiz.tier;
        const difficulty = req.body.difficulty !== undefined ? String(req.body.difficulty).trim() : quiz.difficulty;
        const tags = req.body.tags !== undefined ? normalizeTags(req.body.tags) : quiz.tags;
        const questions = req.body.questions !== undefined ? req.body.questions : quiz.questions;
        const promoteToGlobalPool =
            req.body.promoteToGlobalPool !== undefined
                ? Boolean(req.body.promoteToGlobalPool)
                : quiz.promoteToGlobalPool;

        const verification = await verifyQuizSubmission({
            title,
            description,
            language,
            tier,
            difficulty,
            questions,
            authorId: req.user.id,
            existingId: quiz._id,
        });

        quiz.title = title;
        quiz.description = description;
        quiz.language = language;
        quiz.tier = tier;
        quiz.difficulty = difficulty;
        quiz.tags = tags;
        quiz.questions = Array.isArray(questions) ? questions : [];
        quiz.promoteToGlobalPool = promoteToGlobalPool;
        quiz.contentHash = verification.contentHash;
        quiz.status = verification.status;
        quiz.autoCheckReport = verification.autoCheckReport;
        quiz.adminReview = {
            reviewerId: null,
            decision: '',
            note: '',
            reviewedAt: null,
        };

        await quiz.save();

        return res.json({
            quiz: sanitizeQuizMutationOutput(quiz),
            status: quiz.status,
            autoCheckReport: verification.autoCheckReport,
        });
    } catch (err) {
        if (err && err.name === 'ValidationError') {
            return res.status(400).json({ message: err.message });
        }
        return res.status(500).json({ message: err.message });
    }
});

// POST /api/quizzes/:slug/submit - grade answers server-side & award capped XP
router.post('/:slug/submit', authenticate, async (req, res) => {
    try {
        const slug = String(req.params.slug || '').trim().toLowerCase();
        const answers = req.body && req.body.answers;

        if (!Array.isArray(answers)) {
            return res.status(400).json({ message: 'answers array is required' });
        }

        const quiz = await UserQuiz.findOne({ slug, status: 'published' });
        if (!quiz) {
            return res.status(404).json({ message: 'Published quiz not found' });
        }

        const total = quiz.questions.length;
        let correctCount = 0;

        const results = quiz.questions.map((q, index) => {
            const submitted = answers[index];
            let isCorrect = false;
            let correctAnswer = null;

            if (q.type === 'MCQ') {
                correctAnswer = q.correctIndex;
                const parsedIdx = parseStrictIndex(submitted);
                isCorrect = parsedIdx !== null && parsedIdx === q.correctIndex;
            } else if (q.type === 'FindTheBug') {
                correctAnswer = q.buggyLineIndex;
                const parsedIdx = parseStrictIndex(submitted);
                isCorrect = parsedIdx !== null && parsedIdx === q.buggyLineIndex;
            } else if (q.type === 'FillInBlank') {
                correctAnswer = q.blankAnswer;
                const submittedNormalized =
                    typeof submitted === 'string' ? normalizeBlankText(submitted) : '';
                const acceptable = [
                    q.blankAnswer,
                    ...(Array.isArray(q.acceptableAnswers) ? q.acceptableAnswers : []),
                ]
                    .map((ans) => (typeof ans === 'string' ? normalizeBlankText(ans) : ''))
                    .filter(Boolean);
                isCorrect = submittedNormalized.length > 0 && acceptable.includes(submittedNormalized);
            }

            if (isCorrect) {
                correctCount += 1;
            }

            return {
                questionId: q._id,
                index,
                correct: isCorrect,
                correctAnswer,
                explanation: q.explanation || '',
            };
        });

        const percentage = total > 0 ? Math.round((correctCount / total) * 100) : 0;
        const userIdStr = String(req.user.id);
        const isAuthor = String(quiz.authorId) === userIdStr;
        const alreadyCompletedBefore =
            Array.isArray(quiz.completedBy) &&
            quiz.completedBy.some((uid) => String(uid) === userIdStr);

        let firstCompletion = false;
        if (!isAuthor && !alreadyCompletedBefore) {
            const claimed = await UserQuiz.findOneAndUpdate(
                { _id: quiz._id, status: 'published', completedBy: { $ne: req.user.id } },
                {
                    $inc: { playCount: 1, totalScoreSum: percentage },
                    $addToSet: { completedBy: req.user.id },
                },
                { new: true }
            );
            if (claimed) {
                firstCompletion = true;
            }
        }

        const alreadyCompleted = alreadyCompletedBefore || (!isAuthor && !firstCompletion);
        const xpAwarded = firstCompletion
            ? Math.min(correctCount * 15, MAX_QUIZ_XP_PER_SUBMIT)
            : 0;

        let player = await Player.findOne({
            $or: [{ userId: req.user.id }, { email: req.user.email }],
        });
        if (!player) {
            player = await Player.create({
                userId: req.user.id,
                email: req.user.email,
            });
        } else if (!player.userId) {
            player.userId = req.user.id;
        }

        if (xpAwarded > 0) {
            const now = new Date();
            const useAtomicPlayerInc =
                mongoose.connection.readyState === 1 &&
                Player.findOneAndUpdate === mongoose.Model.findOneAndUpdate &&
                Player.findOne === mongoose.Model.findOne;

            if (useAtomicPlayerInc) {
                const prevWeeklyReset = player.weeklyResetAt ? new Date(player.weeklyResetAt) : null;
                const weekExpired =
                    !prevWeeklyReset ||
                    Number.isNaN(prevWeeklyReset.getTime()) ||
                    now.getTime() - prevWeeklyReset.getTime() >= 7 * 24 * 60 * 60 * 1000;

                const updateOps = weekExpired
                    ? {
                          $inc: { xp: xpAwarded },
                          $set: { weeklyXp: xpAwarded, weeklyResetAt: now, userId: req.user.id },
                      }
                    : {
                          $inc: { xp: xpAwarded, weeklyXp: xpAwarded },
                          $set: { userId: req.user.id },
                      };

                const updatedPlayer = await Player.findOneAndUpdate(
                    { _id: player._id },
                    updateOps,
                    { new: true }
                );
                if (updatedPlayer) {
                    player = updatedPlayer;
                    player.rankTitle = computeRankTitle(player.xp);
                    if (player.xp >= 500) awardBadgeIfNew(player, 'xp_500');
                    if (player.xp >= 2000) awardBadgeIfNew(player, 'xp_2000');
                    await player.save();
                }
            } else {
                syncWeeklyXpWindow(player, now);
                player.xp = (player.xp || 0) + xpAwarded;
                player.weeklyXp = (player.weeklyXp || 0) + xpAwarded;
                player.rankTitle = computeRankTitle(player.xp);
                if (player.xp >= 500) awardBadgeIfNew(player, 'xp_500');
                if (player.xp >= 2000) awardBadgeIfNew(player, 'xp_2000');
                await player.save();
            }
        } else if (typeof player.isModified === 'function' && player.isModified('userId')) {
            await player.save();
        }

        const newXp = player.xp || 0;
        const rankTitle = player.rankTitle || computeRankTitle(newXp);

        return res.json({
            score: correctCount,
            total,
            percentage,
            xpAwarded,
            alreadyCompleted,
            newXp,
            rankTitle,
            results,
        });
    } catch (err) {
        return res.status(500).json({ message: err.message });
    }
});

// POST /api/quizzes/:id/upvote - toggle user upvote on published quiz
router.post('/:id/upvote', authenticate, async (req, res) => {
    try {
        const { id } = req.params;
        if (!mongoose.Types.ObjectId.isValid(id)) {
            return res.status(400).json({ message: 'Invalid quiz id' });
        }

        let updated = await UserQuiz.findOneAndUpdate(
            { _id: id, status: 'published', upvotes: req.user.id },
            { $pull: { upvotes: req.user.id }, $inc: { upvoteCount: -1 } },
            { new: true }
        );
        if (updated) {
            const syncedCount = Array.isArray(updated.upvotes) ? updated.upvotes.length : 0;
            if (updated.upvoteCount !== syncedCount) {
                updated = await UserQuiz.findOneAndUpdate(
                    { _id: id },
                    { $set: { upvoteCount: syncedCount } },
                    { new: true }
                );
            }
            return res.json({
                upvoted: false,
                upvoteCount: updated ? updated.upvoteCount : syncedCount,
            });
        }

        updated = await UserQuiz.findOneAndUpdate(
            { _id: id, status: 'published', upvotes: { $ne: req.user.id } },
            { $addToSet: { upvotes: req.user.id }, $inc: { upvoteCount: 1 } },
            { new: true }
        );
        if (updated) {
            const syncedCount = Array.isArray(updated.upvotes) ? updated.upvotes.length : 0;
            if (updated.upvoteCount !== syncedCount) {
                updated = await UserQuiz.findOneAndUpdate(
                    { _id: id },
                    { $set: { upvoteCount: syncedCount } },
                    { new: true }
                );
            }
            return res.json({
                upvoted: true,
                upvoteCount: updated ? updated.upvoteCount : syncedCount,
            });
        }

        const existing = await UserQuiz.findOne({ _id: id, status: 'published' })
            .select('upvotes upvoteCount')
            .lean();
        if (!existing) {
            return res.status(404).json({ message: 'Published quiz not found' });
        }
        const upvoted =
            Array.isArray(existing.upvotes) &&
            existing.upvotes.some((uid) => String(uid) === String(req.user.id));
        const upvoteCount = Array.isArray(existing.upvotes)
            ? existing.upvotes.length
            : existing.upvoteCount || 0;

        return res.json({ upvoted, upvoteCount });
    } catch (err) {
        return res.status(500).json({ message: err.message });
    }
});

module.exports = router;
