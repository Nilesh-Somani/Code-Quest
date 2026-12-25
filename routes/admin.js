const crypto = require('crypto');
const express = require('express');
const mongoose = require('mongoose');
const BlogPost = require('../models/BlogPost');
const UserQuiz = require('../models/UserQuiz');
const Question = require('../models/Question');
const QuestionDraft = require('../models/QuestionDraft');
const Player = require('../models/Player');
const PlayerQuestionState = require('../models/PlayerQuestionState');
const User = require('../models/User');
const authenticate = require('../middleware/authenticate');
const requireAdmin = require('../middleware/requireAdmin');
const {
    verifyBlogSubmission,
    verifyQuizSubmission,
} = require('../services/moderation/contentVerifier');
const {
    SUPPORTED_LANGUAGES,
    TIERS,
    DIFFS,
    TOPICS_BY_LANGUAGE,
    computeRankTitle,
    awardBadgeIfNew,
} = require('../utils/ranks');
const { syncWeeklyXpWindow } = require('../services/questions/questionPoolService');
const { normalizeBlankMarker } = require('../utils/fillBlank');

const router = express.Router();

const QUESTION_STATUSES = [
    'published',
    'pending_script',
    'rejected_auto',
    'pending_admin',
    'rejected_admin',
];
const DRAFT_STATUSES = ['pending_review', 'approved', 'rejected'];
const MAX_BULK_APPROVE_LIMIT = 100;
const QUEUE_AUTHOR_FIELDS = 'username displayName';
const COMMUNITY_APPROVAL_BONUS_XP = 50;
const SORTABLE_QUESTION_FIELDS = new Set([
    'createdAt',
    'language',
    'tier',
    'difficulty',
    'type',
    'qualityScore',
]);
const EDITABLE_QUESTION_FIELDS = [
    'type',
    'language',
    'tier',
    'difficulty',
    'topic',
    'story',
    'question',
    'codeBlock',
    'options',
    'correctIndex',
    'puzzleText',
    'buggyLineIndex',
    'blankAnswer',
    'acceptableAnswers',
    'starterCode',
    'functionName',
    'testCases',
    'timeLimitMs',
    'explanation',
    'hint',
    'source',
    'status',
];

function loadDedupService() {
    try {
        return require('../services/questions/dedupAndLevelCheck');
    } catch (_err) {
        return null;
    }
}

function loadAIQuestionGenerator() {
    try {
        return require('../services/questions/aiQuestionGenerator');
    } catch (_err) {
        return null;
    }
}

function escapeRegex(str) {
    return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildQuestionListQuery(
    queryParams = {},
    { defaultStatus = null, allowedStatuses = [], extraFilterKeys = [] } = {}
) {
    const filter = {};

    const rawQ = typeof queryParams.q === 'string' ? queryParams.q.trim() : '';
    if (rawQ) {
        const rx = new RegExp(escapeRegex(rawQ), 'i');
        filter.$or = [
            { question: rx },
            { story: rx },
            { topic: rx },
            { codeBlock: rx },
            { starterCode: rx },
        ];
    }

    if (queryParams.language && SUPPORTED_LANGUAGES.includes(queryParams.language)) {
        filter.language = queryParams.language;
    }
    if (queryParams.tier && TIERS.includes(queryParams.tier)) {
        filter.tier = queryParams.tier;
    }
    if (queryParams.difficulty && DIFFS.includes(queryParams.difficulty)) {
        filter.difficulty = queryParams.difficulty;
    }

    const dedup = loadDedupService();
    const validTypes = (dedup && dedup.VALID_TYPES) || [
        'MCQ',
        'Puzzle',
        'Promotional',
        'FindTheBug',
        'FillInBlank',
        'CodeChallenge',
    ];
    if (queryParams.type && validTypes.includes(queryParams.type)) {
        filter.type = queryParams.type;
    }

    const rawStatus =
        typeof queryParams.status === 'string' ? queryParams.status.trim() : '';
    if (rawStatus && rawStatus.toLowerCase() !== 'all') {
        if (allowedStatuses.length === 0 || allowedStatuses.includes(rawStatus)) {
            filter.status = rawStatus;
        }
    } else if (!rawStatus && defaultStatus) {
        filter.status = defaultStatus;
    }

    for (const key of extraFilterKeys) {
        if (typeof queryParams[key] === 'string' && queryParams[key].trim()) {
            filter[key] = queryParams[key].trim();
        }
    }

    const sortBy = SORTABLE_QUESTION_FIELDS.has(queryParams.sortBy)
        ? queryParams.sortBy
        : 'createdAt';
    const sortDir = queryParams.sortDir === 'asc' ? 1 : -1;
    const sort = { [sortBy]: sortDir, _id: sortDir };

    const page = Math.max(1, Number.parseInt(queryParams.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(queryParams.limit, 10) || 20));
    const skip = (page - 1) * limit;

    return { filter, sort, page, limit, skip };
}

function applyQuestionUpdate(doc, body, dedup, allowedStatuses = QUESTION_STATUSES) {
    const base = typeof doc.toObject === 'function' ? doc.toObject() : { ...doc };
    const updates = {};

    for (const field of EDITABLE_QUESTION_FIELDS) {
        if (Object.prototype.hasOwnProperty.call(body || {}, field)) {
            updates[field] = body[field];
        }
    }

    if (Object.prototype.hasOwnProperty.call(updates, 'status')) {
        if (typeof updates.status !== 'string' || !allowedStatuses.includes(updates.status)) {
            return {
                valid: false,
                errors: [
                    `Invalid status "${updates.status}". Allowed: ${allowedStatuses.join(', ')}`,
                ],
            };
        }
    }

    const merged = { ...base, ...updates };
    if (merged.type === 'FillInBlank') {
        if (typeof merged.blankAnswer === 'string') {
            merged.blankAnswer = merged.blankAnswer.trim();
        }
        if (typeof merged.question === 'string') {
            merged.question = normalizeBlankMarker(merged.question, merged.blankAnswer);
        }
        if (typeof merged.codeBlock === 'string' && merged.codeBlock) {
            merged.codeBlock = normalizeBlankMarker(merged.codeBlock, merged.blankAnswer);
        }
    }
    const structure = dedup.validateQuestionStructure(merged);
    if (!structure.valid) {
        return {
            valid: false,
            errors: structure.errors,
        };
    }

    const alignment = dedup.checkLevelAlignment(merged);
    const contentHash = dedup.computeContentHash(merged);
    const normalized = dedup.normalizeQuestionText(merged);
    const tokens = dedup.extractTokens(`${merged.topic || ''} ${normalized}`);

    const fields = dedup.buildQuestionDocumentFields(merged, {
        contentHash,
        tokens,
        qualityScore: alignment.score,
    });

    Object.assign(doc, fields);
    if (Object.prototype.hasOwnProperty.call(updates, 'status')) {
        doc.status = updates.status;
    }

    return {
        valid: true,
        contentHash,
    };
}

function extractDraftCandidate(draft) {
    const obj = typeof draft.toObject === 'function' ? draft.toObject() : { ...draft };
    return {
        type: obj.type,
        language: obj.language,
        tier: obj.tier,
        difficulty: obj.difficulty,
        topic: obj.topic || 'Fundamentals',
        story: obj.story,
        question: obj.question,
        codeBlock: obj.codeBlock || '',
        options: obj.options,
        correctIndex: obj.correctIndex,
        puzzleText: obj.puzzleText,
        buggyLineIndex: obj.buggyLineIndex,
        blankAnswer: obj.blankAnswer,
        acceptableAnswers: obj.acceptableAnswers || [],
        starterCode: obj.starterCode || '',
        functionName: obj.functionName || '',
        testCases: obj.testCases || [],
        timeLimitMs: obj.timeLimitMs || 2000,
        explanation: obj.explanation,
        hint: obj.hint || '',
        source: obj.source || 'ai',
        authorId: obj.authorId || null,
        status: 'published',
        aiMeta: obj.aiMeta,
    };
}

async function promoteDraftToQuestion(draft, reviewerId, note = '', dedup) {
    const candidate = extractDraftCandidate(draft);
    const outcome = await dedup.checkAndInsertQuestion(candidate, { skipAISecondary: true });
    if (!outcome.inserted || !outcome.question) {
        return {
            ok: false,
            reason: outcome.reason || 'Failed to promote draft to Question.',
        };
    }

    draft.status = 'approved';
    draft.reviewedBy = reviewerId;
    draft.reviewedAt = new Date();
    draft.reviewNote = typeof note === 'string' ? note.trim().slice(0, 500) : '';
    draft.approvedQuestionId = outcome.question._id;
    await draft.save();

    return {
        ok: true,
        question: outcome.question,
        draft,
    };
}

async function rewardAuthorOnApproval(authorId, badgeId) {
    if (!authorId) return null;
    let player = await Player.findOne({ userId: authorId });
    if (!player) {
        const useUserLookup =
            mongoose.connection.readyState === 1 ||
            User.findById !== mongoose.Model.findById;
        if (!useUserLookup) return null;
        const user = await User.findById(authorId);
        if (!user || !user.email) return null;
        if (
            mongoose.connection.readyState === 1 &&
            Player.findOneAndUpdate === mongoose.Model.findOneAndUpdate
        ) {
            player = await Player.findOneAndUpdate(
                { $or: [{ userId: authorId }, { email: user.email }] },
                { $setOnInsert: { userId: authorId, email: user.email } },
                { upsert: true, new: true }
            );
        } else {
            player = await Player.create({ userId: authorId, email: user.email });
        }
    }

    syncWeeklyXpWindow(player, new Date());
    player.xp = (player.xp || 0) + COMMUNITY_APPROVAL_BONUS_XP;
    player.weeklyXp = (player.weeklyXp || 0) + COMMUNITY_APPROVAL_BONUS_XP;
    player.rankTitle = computeRankTitle(player.xp);
    const newlyAwarded = awardBadgeIfNew(player, badgeId);
    if (player.xp >= 500) awardBadgeIfNew(player, 'xp_500');
    if (player.xp >= 2000) awardBadgeIfNew(player, 'xp_2000');

    await player.save();
    return {
        xpAwarded: COMMUNITY_APPROVAL_BONUS_XP,
        newXp: player.xp,
        rankTitle: player.rankTitle,
        badgeAwarded: newlyAwarded,
    };
}

function mapQuizQuestionToGlobalQuestion(quiz, q) {
    const validTopics = TOPICS_BY_LANGUAGE[quiz.language] || ['Fundamentals'];
    const tags = Array.isArray(quiz.tags) ? quiz.tags : [];
    const matchedTopic = tags
        .map((tag) =>
            validTopics.find(
                (vt) => vt.toLowerCase() === String(tag || '').trim().toLowerCase()
            )
        )
        .find(Boolean);
    const topic = matchedTopic || 'Fundamentals';

    const base = {
        type: q.type,
        language: quiz.language,
        tier: quiz.tier || 'Basic',
        difficulty: quiz.difficulty || 'Easy',
        topic,
        story: quiz.description || quiz.title,
        question: q.prompt,
        codeBlock: q.codeBlock || '',
        explanation: q.explanation || '',
        source: 'community',
        authorId: quiz.authorId,
        status: 'published',
    };

    if (q.type === 'MCQ') {
        base.options = Array.isArray(q.options) ? q.options : [];
        base.correctIndex = q.correctIndex;
    } else if (q.type === 'FindTheBug') {
        base.buggyLineIndex = q.buggyLineIndex;
    } else if (q.type === 'FillInBlank') {
        base.blankAnswer = q.blankAnswer;
        base.acceptableAnswers = Array.isArray(q.acceptableAnswers) ? q.acceptableAnswers : [];
    }

    return base;
}

// Protect all admin routes
router.use(authenticate, requireAdmin);

// GET /api/admin/moderation/queue - pending_admin blogs & quizzes sorted oldest first
router.get('/moderation/queue', async (_req, res) => {
    try {
        const [blogs, quizzes] = await Promise.all([
            BlogPost.find({ status: 'pending_admin' })
                .sort({ createdAt: 1 })
                .populate('authorId', QUEUE_AUTHOR_FIELDS)
                .lean(),
            UserQuiz.find({ status: 'pending_admin' })
                .sort({ createdAt: 1 })
                .populate('authorId', QUEUE_AUTHOR_FIELDS)
                .lean(),
        ]);

        return res.json({
            blogs,
            quizzes,
            counts: {
                blogs: blogs.length,
                quizzes: quizzes.length,
                total: blogs.length + quizzes.length,
            },
        });
    } catch (err) {
        return res.status(500).json({ message: err.message });
    }
});

// POST /api/admin/moderation/:kind/:id/decision - approve or reject community submission
router.post('/moderation/:kind/:id/decision', async (req, res) => {
    try {
        const { kind, id } = req.params;
        if (kind !== 'blog' && kind !== 'quiz') {
            return res.status(400).json({ message: "kind must be 'blog' or 'quiz'" });
        }
        if (!mongoose.Types.ObjectId.isValid(id)) {
            return res.status(400).json({ message: `Invalid ${kind} id` });
        }

        const { decision, note = '' } = req.body || {};
        if (decision !== 'approve' && decision !== 'reject') {
            return res.status(400).json({ message: "decision must be 'approve' or 'reject'" });
        }

        const Model = kind === 'blog' ? BlogPost : UserQuiz;
        const reviewPayload = {
            reviewerId: req.user.id,
            decision,
            note: typeof note === 'string' ? note.trim().slice(0, 500) : '',
            reviewedAt: new Date(),
        };

        let doc = null;
        let shouldRewardAndPromote = false;
        const useAtomicApproval =
            decision === 'approve' &&
            mongoose.connection.readyState === 1 &&
            Model.findOneAndUpdate === mongoose.Model.findOneAndUpdate &&
            Model.findById === mongoose.Model.findById;

        if (useAtomicApproval) {
            doc = await Model.findOneAndUpdate(
                { _id: id, status: { $ne: 'published' } },
                { $set: { status: 'published', adminReview: reviewPayload } },
                { new: true }
            );
            if (doc) {
                shouldRewardAndPromote = true;
            } else {
                doc = await Model.findById(id);
                if (!doc) {
                    return res.status(404).json({ message: `${kind} submission not found` });
                }
            }
        } else {
            doc = await Model.findById(id);
            if (!doc) {
                return res.status(404).json({ message: `${kind} submission not found` });
            }
            const wasPublished = doc.status === 'published';
            doc.status = decision === 'approve' ? 'published' : 'rejected_admin';
            doc.adminReview = reviewPayload;
            await doc.save();
            shouldRewardAndPromote = decision === 'approve' && !wasPublished;
        }

        let reward = null;
        let promotedQuestions = null;

        if (shouldRewardAndPromote) {
            const badgeId = kind === 'blog' ? 'community_author' : 'quiz_creator';
            reward = await rewardAuthorOnApproval(doc.authorId, badgeId);
        }

        if (
            kind === 'quiz' &&
            shouldRewardAndPromote &&
            doc.promoteToGlobalPool === true
        ) {
            const dedup = loadDedupService();
            promotedQuestions = {
                attempted: Array.isArray(doc.questions) ? doc.questions.length : 0,
                inserted: 0,
                skipped: 0,
                errors: [],
            };

            if (dedup && typeof dedup.checkAndInsertQuestion === 'function') {
                for (const q of doc.questions || []) {
                    try {
                        const mapped = mapQuizQuestionToGlobalQuestion(doc, q);
                        const result = await dedup.checkAndInsertQuestion(mapped, {
                            skipAISecondary: true,
                        });
                        if (result && (result.inserted === true || result.created === true || result._id)) {
                            promotedQuestions.inserted += 1;
                        } else {
                            promotedQuestions.skipped += 1;
                            if (result && result.reason) {
                                promotedQuestions.errors.push(result.reason);
                            }
                        }
                    } catch (promoteErr) {
                        promotedQuestions.skipped += 1;
                        promotedQuestions.errors.push(promoteErr.message);
                    }
                }
            } else {
                promotedQuestions.skipped = promotedQuestions.attempted;
                promotedQuestions.errors.push('Question deduplication service unavailable');
            }
        }

        return res.json({
            success: true,
            kind,
            item: doc,
            reward,
            promotedQuestions,
        });
    } catch (err) {
        return res.status(500).json({ message: err.message });
    }
});

// POST /api/admin/moderation/:kind/:id/recheck - re-run Stage 1 contentVerifier on demand
router.post('/moderation/:kind/:id/recheck', async (req, res) => {
    try {
        const { kind, id } = req.params;
        if (kind !== 'blog' && kind !== 'quiz') {
            return res.status(400).json({ message: "kind must be 'blog' or 'quiz'" });
        }
        if (!mongoose.Types.ObjectId.isValid(id)) {
            return res.status(400).json({ message: `Invalid ${kind} id` });
        }

        if (kind === 'blog') {
            const blog = await BlogPost.findById(id);
            if (!blog) {
                return res.status(404).json({ message: 'Blog post not found' });
            }

            const verification = await verifyBlogSubmission({
                title: blog.title,
                summary: blog.summary,
                markdownBody: blog.markdownBody,
                language: blog.language,
                topic: blog.topic,
                tags: blog.tags,
                authorId: blog.authorId,
                existingId: blog._id,
            });

            blog.sanitizedHtml = verification.sanitizedHtml;
            blog.contentHash = verification.contentHash;
            blog.autoCheckReport = verification.autoCheckReport;
            if (blog.status !== 'published') {
                blog.status = verification.status;
            }
            await blog.save();

            return res.json({
                success: true,
                kind: 'blog',
                item: blog,
                autoCheckReport: verification.autoCheckReport,
            });
        }

        const quiz = await UserQuiz.findById(id);
        if (!quiz) {
            return res.status(404).json({ message: 'Quiz not found' });
        }

        const verification = await verifyQuizSubmission({
            title: quiz.title,
            description: quiz.description,
            language: quiz.language,
            tier: quiz.tier,
            difficulty: quiz.difficulty,
            questions: quiz.questions,
            authorId: quiz.authorId,
            existingId: quiz._id,
        });

        quiz.contentHash = verification.contentHash;
        quiz.autoCheckReport = verification.autoCheckReport;
        if (quiz.status !== 'published') {
            quiz.status = verification.status;
        }
        await quiz.save();

        return res.json({
            success: true,
            kind: 'quiz',
            item: quiz,
            autoCheckReport: verification.autoCheckReport,
        });
    } catch (err) {
        return res.status(500).json({ message: err.message });
    }
});

// GET /api/admin/questions/stats - aggregate Question counts by language, tier, difficulty, type, source, status
router.get('/questions/stats', async (_req, res) => {
    try {
        const breakdown = await Question.aggregate([
            {
                $group: {
                    _id: {
                        language: '$language',
                        tier: '$tier',
                        difficulty: '$difficulty',
                        type: '$type',
                        source: '$source',
                        status: '$status',
                    },
                    count: { $sum: 1 },
                },
            },
            {
                $sort: {
                    '_id.language': 1,
                    '_id.tier': 1,
                    '_id.difficulty': 1,
                    '_id.type': 1,
                },
            },
        ]);

        let total = 0;
        const byLanguage = {};
        const byStatus = {};
        const bySource = {};

        const rows = breakdown.map((entry) => {
            const k = entry._id || {};
            const count = entry.count || 0;
            total += count;
            if (k.language) byLanguage[k.language] = (byLanguage[k.language] || 0) + count;
            if (k.status) byStatus[k.status] = (byStatus[k.status] || 0) + count;
            if (k.source) bySource[k.source] = (bySource[k.source] || 0) + count;

            return {
                language: k.language,
                tier: k.tier,
                difficulty: k.difficulty,
                type: k.type,
                source: k.source,
                status: k.status,
                count,
            };
        });

        const pendingDrafts = await QuestionDraft.countDocuments({ status: 'pending_review' });

        return res.json({
            total,
            byLanguage,
            byStatus,
            bySource,
            pendingDrafts,
            breakdown: rows,
        });
    } catch (err) {
        return res.status(500).json({ message: err.message });
    }
});

// POST /api/admin/questions/generate - trigger AI question batch generation into QuestionDraft staging
router.post('/questions/generate', async (req, res) => {
    try {
        const {
            language,
            tier = 'Basic',
            difficulty = 'Easy',
            topic = 'Fundamentals',
            type = 'MCQ',
            count = 5,
        } = req.body || {};

        if (!SUPPORTED_LANGUAGES.includes(language)) {
            return res.status(400).json({
                message: `Invalid language. Supported: ${SUPPORTED_LANGUAGES.join(', ')}`,
            });
        }
        if (!TIERS.includes(tier)) {
            return res.status(400).json({ message: `Invalid tier. Supported: ${TIERS.join(', ')}` });
        }
        if (!DIFFS.includes(difficulty)) {
            return res
                .status(400)
                .json({ message: `Invalid difficulty. Supported: ${DIFFS.join(', ')}` });
        }

        const dedup = loadDedupService();
        const validTypes = (dedup && dedup.VALID_TYPES) || [
            'MCQ',
            'Puzzle',
            'Promotional',
            'FindTheBug',
            'FillInBlank',
            'CodeChallenge',
        ];
        if (!validTypes.includes(type)) {
            return res.status(400).json({ message: `Invalid type. Supported: ${validTypes.join(', ')}` });
        }

        const parsedCount = Math.min(20, Math.max(1, parseInt(count, 10) || 5));
        const generator = loadAIQuestionGenerator();
        if (!generator || typeof generator.generateQuestionBatch !== 'function') {
            return res.status(503).json({ message: 'AI question generator service is not available' });
        }

        const result = await generator.generateQuestionBatch({
            language,
            tier,
            difficulty,
            topic: typeof topic === 'string' && topic.trim() ? topic.trim() : 'Fundamentals',
            type,
            count: parsedCount,
            persist: false,
        });

        if (result && result.skipped) {
            return res.status(400).json({
                message: result.skipped,
                result,
            });
        }

        const candidates = Array.isArray(result && result.candidates) ? result.candidates : [];
        const stagedCount = result && typeof result.staged === 'number' ? result.staged : candidates.length;

        if (result && result.error && stagedCount === 0) {
            return res.status(502).json({
                message: result.error,
                result,
            });
        }

        const batchId =
            typeof crypto.randomUUID === 'function'
                ? crypto.randomUUID()
                : crypto.randomBytes(12).toString('hex');

        const draftPayloads = candidates.map((candidate) => ({
            ...candidate,
            status: 'pending_review',
            batchId,
        }));

        let drafts = [];
        const useInsertMany =
            mongoose.connection.readyState === 1 &&
            QuestionDraft.insertMany === mongoose.Model.insertMany &&
            QuestionDraft.prototype.save === mongoose.Model.prototype.save;

        if (draftPayloads.length > 0) {
            if (useInsertMany) {
                drafts = await QuestionDraft.insertMany(draftPayloads);
            } else {
                for (const payload of draftPayloads) {
                    const draft = new QuestionDraft(payload);
                    const saved = await draft.save();
                    drafts.push(saved);
                }
            }
        }

        return res.status(201).json({
            success: true,
            result: {
                requested: result.requested,
                staged: drafts.length,
                rejected: result.rejected || 0,
                rejectionReasons: result.rejectionReasons || [],
                error: result.error || null,
                batchId,
                drafts,
            },
        });
    } catch (err) {
        return res.status(500).json({ message: err.message });
    }
});

// ==================== AI DRAFT STAGING ROUTES ====================

// GET /api/admin/questions/drafts
router.get('/questions/drafts', async (req, res) => {
    try {
        const { filter, sort, page, limit, skip } = buildQuestionListQuery(req.query, {
            defaultStatus: 'pending_review',
            allowedStatuses: ['pending_review', 'approved', 'rejected'],
        });

        const [drafts, total, pendingCount] = await Promise.all([
            QuestionDraft.find(filter).sort(sort).skip(skip).limit(limit).lean(),
            QuestionDraft.countDocuments(filter),
            QuestionDraft.countDocuments({ status: 'pending_review' }),
        ]);

        return res.json({
            drafts,
            total,
            pendingCount,
            page,
            totalPages: Math.max(1, Math.ceil(total / limit)),
        });
    } catch (err) {
        return res.status(500).json({ message: err.message });
    }
});

// POST /api/admin/questions/drafts/bulk-approve
router.post('/questions/drafts/bulk-approve', async (req, res) => {
    try {
        const dedup = loadDedupService();
        if (!dedup || typeof dedup.checkAndInsertQuestion !== 'function') {
            return res.status(503).json({ message: 'Question deduplication service unavailable' });
        }

        const { ids, all = false, note = '' } = req.body || {};
        let query = { status: 'pending_review' };

        if (!all) {
            if (!Array.isArray(ids) || ids.length === 0) {
                return res.status(400).json({ message: 'ids array or all: true is required.' });
            }
            const validIds = ids
                .filter((id) => mongoose.Types.ObjectId.isValid(id))
                .slice(0, MAX_BULK_APPROVE_LIMIT);
            if (validIds.length === 0) {
                return res.status(400).json({ message: 'No valid draft ids provided.' });
            }
            query = { _id: { $in: validIds }, status: 'pending_review' };
        }

        const findQuery = QuestionDraft.find(query);
        const drafts =
            typeof findQuery.limit === 'function'
                ? await findQuery.limit(MAX_BULK_APPROVE_LIMIT)
                : (await findQuery).slice(0, MAX_BULK_APPROVE_LIMIT);
        let approved = 0;
        let skipped = 0;
        const errors = [];

        for (const draft of drafts) {
            const outcome = await promoteDraftToQuestion(draft, req.user.id, note, dedup);
            if (outcome.ok) {
                approved += 1;
            } else {
                skipped += 1;
                errors.push({ id: String(draft._id), reason: outcome.reason });
            }
        }

        return res.json({
            success: true,
            approved,
            skipped,
            errors,
        });
    } catch (err) {
        return res.status(500).json({ message: err.message });
    }
});

// POST /api/admin/questions/drafts/bulk-reject
router.post('/questions/drafts/bulk-reject', async (req, res) => {
    try {
        const { ids, all = false, note = '' } = req.body || {};
        let query = { status: 'pending_review' };

        if (!all) {
            if (!Array.isArray(ids) || ids.length === 0) {
                return res.status(400).json({ message: 'ids array or all: true is required.' });
            }
            const validIds = ids.filter((id) => mongoose.Types.ObjectId.isValid(id));
            if (validIds.length === 0) {
                return res.status(400).json({ message: 'No valid draft ids provided.' });
            }
            query = { _id: { $in: validIds }, status: 'pending_review' };
        }

        const updateRes = await QuestionDraft.updateMany(query, {
            $set: {
                status: 'rejected',
                reviewedBy: req.user.id,
                reviewedAt: new Date(),
                reviewNote: typeof note === 'string' ? note.trim().slice(0, 500) : '',
            },
        });

        const rejectedCount =
            typeof updateRes?.modifiedCount === 'number'
                ? updateRes.modifiedCount
                : updateRes?.nModified || 0;

        return res.json({
            success: true,
            rejected: rejectedCount,
        });
    } catch (err) {
        return res.status(500).json({ message: err.message });
    }
});

// PUT /api/admin/questions/drafts/:id
router.put('/questions/drafts/:id', async (req, res) => {
    try {
        const { id } = req.params;
        if (!mongoose.Types.ObjectId.isValid(id)) {
            return res.status(400).json({ message: 'Invalid draft id' });
        }

        const draft = await QuestionDraft.findById(id);
        if (!draft) {
            return res.status(404).json({ message: 'Draft not found' });
        }

        const dedup = loadDedupService();
        const applied = applyQuestionUpdate(draft, req.body || {}, dedup, DRAFT_STATUSES);
        if (!applied.valid) {
            return res.status(400).json({
                message: applied.errors.join('; '),
                errors: applied.errors,
            });
        }

        await draft.save();
        return res.json({
            success: true,
            draft,
        });
    } catch (err) {
        return res.status(500).json({ message: err.message });
    }
});

// POST /api/admin/questions/drafts/:id/approve
router.post('/questions/drafts/:id/approve', async (req, res) => {
    try {
        const { id } = req.params;
        if (!mongoose.Types.ObjectId.isValid(id)) {
            return res.status(400).json({ message: 'Invalid draft id' });
        }

        const draft = await QuestionDraft.findById(id);
        if (!draft) {
            return res.status(404).json({ message: 'Draft not found' });
        }
        if (draft.status === 'approved') {
            return res.status(409).json({ message: 'Draft is already approved.' });
        }

        const dedup = loadDedupService();
        const note = req.body && typeof req.body.note === 'string' ? req.body.note : '';
        const outcome = await promoteDraftToQuestion(draft, req.user.id, note, dedup);
        if (!outcome.ok) {
            return res.status(409).json({ message: outcome.reason });
        }

        return res.json({
            success: true,
            question: outcome.question,
            draft: outcome.draft,
        });
    } catch (err) {
        return res.status(500).json({ message: err.message });
    }
});

// POST /api/admin/questions/drafts/:id/reject
router.post('/questions/drafts/:id/reject', async (req, res) => {
    try {
        const { id } = req.params;
        if (!mongoose.Types.ObjectId.isValid(id)) {
            return res.status(400).json({ message: 'Invalid draft id' });
        }

        const draft = await QuestionDraft.findById(id);
        if (!draft) {
            return res.status(404).json({ message: 'Draft not found' });
        }

        const note = req.body && typeof req.body.note === 'string' ? req.body.note : '';
        draft.status = 'rejected';
        draft.reviewedBy = req.user.id;
        draft.reviewedAt = new Date();
        draft.reviewNote = note.trim().slice(0, 500);
        await draft.save();

        return res.json({
            success: true,
            draft,
        });
    } catch (err) {
        return res.status(500).json({ message: err.message });
    }
});

// DELETE /api/admin/questions/drafts/:id
router.delete('/questions/drafts/:id', async (req, res) => {
    try {
        const { id } = req.params;
        if (!mongoose.Types.ObjectId.isValid(id)) {
            return res.status(400).json({ message: 'Invalid draft id' });
        }

        const deleted = await QuestionDraft.findByIdAndDelete(id);
        if (!deleted) {
            return res.status(404).json({ message: 'Draft not found' });
        }

        return res.json({
            success: true,
            deletedId: String(deleted._id || id),
        });
    } catch (err) {
        return res.status(500).json({ message: err.message });
    }
});

// ==================== FULL QUESTIONS CRUD ====================

// GET /api/admin/questions
router.get('/questions', async (req, res) => {
    try {
        const { filter, sort, page, limit, skip } = buildQuestionListQuery(req.query, {
            defaultStatus: null,
            allowedStatuses: [
                'published',
                'pending_script',
                'rejected_auto',
                'pending_admin',
                'rejected_admin',
            ],
            extraFilterKeys: ['source'],
        });

        const [questions, total] = await Promise.all([
            Question.find(filter).sort(sort).skip(skip).limit(limit).lean(),
            Question.countDocuments(filter),
        ]);

        return res.json({
            questions,
            total,
            page,
            totalPages: Math.max(1, Math.ceil(total / limit)),
        });
    } catch (err) {
        return res.status(500).json({ message: err.message });
    }
});

// POST /api/admin/questions
router.post('/questions', async (req, res) => {
    try {
        const dedup = loadDedupService();
        const body = req.body || {};
        const outcome = await dedup.checkAndInsertQuestion(
            {
                ...body,
                source: body.source || 'seed',
                status: body.status || 'published',
            },
            { skipAISecondary: true }
        );

        if (!outcome.inserted || !outcome.question) {
            const isDup = /duplicate/i.test(String(outcome.reason || ''));
            return res.status(isDup ? 409 : 400).json({
                message: outcome.reason || 'Failed to create question.',
            });
        }

        return res.status(201).json({
            success: true,
            question: outcome.question,
        });
    } catch (err) {
        return res.status(500).json({ message: err.message });
    }
});

// PUT /api/admin/questions/:id
router.put('/questions/:id', async (req, res) => {
    try {
        const { id } = req.params;
        if (!mongoose.Types.ObjectId.isValid(id)) {
            return res.status(400).json({ message: 'Invalid question id' });
        }

        const question = await Question.findById(id);
        if (!question) {
            return res.status(404).json({ message: 'Question not found' });
        }

        const dedup = loadDedupService();
        const applied = applyQuestionUpdate(question, req.body || {}, dedup, QUESTION_STATUSES);
        if (!applied.valid) {
            return res.status(400).json({
                message: applied.errors.join('; '),
                errors: applied.errors,
            });
        }

        const dup = await Question.findOne({
            contentHash: applied.contentHash,
            _id: { $ne: id },
        })
            .select('_id')
            .lean();
        if (dup) {
            return res.status(409).json({
                message: 'Exact duplicate detected (another question has the same contentHash).',
            });
        }

        await question.save();
        return res.json({
            success: true,
            question,
        });
    } catch (err) {
        if (err && err.code === 11000) {
            return res.status(409).json({
                message: 'Exact duplicate detected (unique contentHash constraint).',
            });
        }
        return res.status(500).json({ message: err.message });
    }
});

// DELETE /api/admin/questions/:id
router.delete('/questions/:id', async (req, res) => {
    try {
        const { id } = req.params;
        if (!mongoose.Types.ObjectId.isValid(id)) {
            return res.status(400).json({ message: 'Invalid question id' });
        }

        const deleted = await Question.findByIdAndDelete(id);
        if (!deleted) {
            return res.status(404).json({ message: 'Question not found' });
        }

        await PlayerQuestionState.deleteMany({ questionId: id });

        return res.json({
            success: true,
            deletedId: String(deleted._id || id),
        });
    } catch (err) {
        return res.status(500).json({ message: err.message });
    }
});

module.exports = router;
