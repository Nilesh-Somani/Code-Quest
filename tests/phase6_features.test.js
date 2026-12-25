const { describe, it, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcrypt');
const express = require('express');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const request = require('supertest');

const BlogPost = require('../models/BlogPost');
const BlogComment = require('../models/BlogComment');
const DailyChallenge = require('../models/DailyChallenge');
const Player = require('../models/Player');
const PlayerQuestionState = require('../models/PlayerQuestionState');
const Question = require('../models/Question');
const User = require('../models/User');
const UserQuiz = require('../models/UserQuiz');
const authenticate = require('../middleware/authenticate');
const authRouter = require('../routes/auth');
const blogsRouter = require('../routes/blogs');
const dailyRouter = require('../routes/daily');
const gameRouter = require('../routes/game');
const leaderboardRouter = require('../routes/leaderboard');
const playerRouter = require('../routes/player');
const quizzesRouter = require('../routes/quizzes');
const {
    getIsoWeekKey,
    getOrGenerateWeeklyDiagnostic,
} = require('../services/questions/diagnosticService');
const {
    parseStrictIndex,
    evaluateAnswer,
    getDateKey,
} = require('../services/questions/questionPoolService');
const { app: serverApp } = require('../server');

function restoreEnv(key, val) {
    if (val === undefined) delete process.env[key];
    else process.env[key] = val;
}

function parseCspDirectives(cspHeader) {
    const map = {};
    for (const part of String(cspHeader || '').split(';')) {
        const trimmed = part.trim();
        if (!trimmed) continue;
        const [name, ...values] = trimmed.split(/\s+/);
        map[name.toLowerCase()] = values;
    }
    return map;
}

describe('Phase 6 - Threaded Blog Comments (/api/blogs/:slug/comments)', () => {
    const origEnv = { ...process.env };
    const origBlogFindOne = BlogPost.findOne;
    const origCommentFind = BlogComment.find;
    const origCommentFindById = BlogComment.findById;
    const origCommentFindOne = BlogComment.findOne;
    const origCommentCreate = BlogComment.create;
    const origCommentExists = BlogComment.exists;
    const origCommentDeleteOne = BlogComment.deleteOne;

    const blogAuthorId = '507f1f77bcf86cd799439011';
    const commenterId = '507f1f77bcf86cd799439012';
    const otherUserId = '507f1f77bcf86cd799439013';
    const adminId = '507f1f77bcf86cd799439014';

    const publishedBlogId = '507f1f77bcf86cd799439101';
    const otherBlogId = '507f1f77bcf86cd799439102';
    const draftBlogId = '507f1f77bcf86cd799439103';

    function buildApp() {
        const app = express();
        app.use(express.json());
        app.use('/api/blogs', blogsRouter);
        return app;
    }

    function signToken(id, role = 'user') {
        return jwt.sign(
            { id, email: `${id}@test.local`, username: `u_${id.slice(-4)}`, role },
            process.env.JWT_SECRET
        );
    }

    beforeEach(() => {
        process.env.JWT_SECRET = 'phase6-comments-secret';
    });

    afterEach(() => {
        restoreEnv('JWT_SECRET', origEnv.JWT_SECRET);
        BlogPost.findOne = origBlogFindOne;
        BlogComment.find = origCommentFind;
        BlogComment.findById = origCommentFindById;
        BlogComment.findOne = origCommentFindOne;
        BlogComment.create = origCommentCreate;
        BlogComment.exists = origCommentExists;
        BlogComment.deleteOne = origCommentDeleteOne;
    });

    it('GET /api/blogs/:slug/comments enforces visibility, masks deleted comments, and computes hasUpvoted', async () => {
        const app = buildApp();
        const publishedBlog = {
            _id: publishedBlogId,
            slug: 'closures-guide',
            status: 'published',
            authorId: blogAuthorId,
        };
        const draftBlog = {
            _id: draftBlogId,
            slug: 'secret-draft',
            status: 'pending_admin',
            authorId: blogAuthorId,
        };

        BlogPost.findOne = ({ slug }) => ({
            lean: async () => {
                if (slug === 'closures-guide') return publishedBlog;
                if (slug === 'secret-draft') return draftBlog;
                return null;
            },
        });

        const storedComments = [
            {
                _id: '507f1f77bcf86cd799439201',
                blogId: publishedBlogId,
                parentCommentId: null,
                body: 'Original body that should be hidden',
                isDeleted: true,
                authorId: {
                    _id: commenterId,
                    username: 'alice',
                    displayName: 'Alice',
                    avatar: 'coder_1',
                },
                upvotes: [otherUserId],
                upvoteCount: 1,
                createdAt: new Date('2026-01-01T10:00:00Z'),
                updatedAt: new Date('2026-01-01T10:05:00Z'),
            },
            {
                _id: '507f1f77bcf86cd799439202',
                blogId: publishedBlogId,
                parentCommentId: '507f1f77bcf86cd799439201',
                body: 'Reply stays visible!',
                isDeleted: false,
                authorId: {
                    _id: otherUserId,
                    username: 'bob',
                    displayName: 'Bob',
                    avatar: 'default_coder',
                },
                upvotes: [commenterId],
                upvoteCount: 1,
                createdAt: new Date('2026-01-01T10:10:00Z'),
                updatedAt: new Date('2026-01-01T10:10:00Z'),
            },
        ];

        BlogComment.find = () => ({
            sort: () => ({
                populate: () => ({
                    lean: async () => storedComments,
                }),
            }),
        });

        // Public read of published blog
        const pubRes = await request(app).get('/api/blogs/closures-guide/comments');
        assert.equal(pubRes.status, 200);
        assert.equal(pubRes.body.total, 2);
        assert.equal(pubRes.body.comments[0].body, '[deleted]');
        assert.equal(pubRes.body.comments[0].isDeleted, true);
        assert.equal(pubRes.body.comments[0].hasUpvoted, false);
        assert.equal(pubRes.body.comments[1].parentCommentId, '507f1f77bcf86cd799439201');
        assert.equal(pubRes.body.comments[1].author.username, 'bob');

        // Authenticated read computes hasUpvoted
        const authRes = await request(app)
            .get('/api/blogs/closures-guide/comments')
            .set('Authorization', `Bearer ${signToken(commenterId)}`);
        assert.equal(authRes.status, 200);
        assert.equal(authRes.body.comments[0].hasUpvoted, false);
        assert.equal(authRes.body.comments[1].hasUpvoted, true);

        // Unpublished blog hidden from stranger, visible to author/admin
        const anonDraft = await request(app).get('/api/blogs/secret-draft/comments');
        assert.equal(anonDraft.status, 404);

        const authorDraft = await request(app)
            .get('/api/blogs/secret-draft/comments')
            .set('Authorization', `Bearer ${signToken(blogAuthorId)}`);
        assert.equal(authorDraft.status, 200);

        const adminDraft = await request(app)
            .get('/api/blogs/secret-draft/comments')
            .set('Authorization', `Bearer ${signToken(adminId, 'admin')}`);
        assert.equal(adminDraft.status, 200);
    });

    it('POST /api/blogs/:slug/comments creates top-level & nested replies and rejects cross-blog parents', async () => {
        const app = buildApp();
        const publishedBlog = {
            _id: publishedBlogId,
            slug: 'closures-guide',
            status: 'published',
            authorId: blogAuthorId,
        };
        const parentSameBlogId = '507f1f77bcf86cd799439211';
        const parentOtherBlogId = '507f1f77bcf86cd799439212';

        BlogPost.findOne = ({ slug }) => ({
            lean: async () => (slug === 'closures-guide' ? publishedBlog : null),
        });

        BlogComment.findById = (id) => ({
            select: () => ({
                lean: async () => {
                    if (String(id) === parentSameBlogId) {
                        return { _id: parentSameBlogId, blogId: publishedBlogId };
                    }
                    if (String(id) === parentOtherBlogId) {
                        return { _id: parentOtherBlogId, blogId: otherBlogId };
                    }
                    return null;
                },
            }),
        });

        let seq = 0;
        BlogComment.create = async (payload) => {
            seq += 1;
            const doc = {
                _id: `507f1f77bcf86cd79943922${seq}`,
                ...payload,
                upvotes: [],
                upvoteCount: 0,
                isDeleted: false,
                createdAt: new Date(),
                updatedAt: new Date(),
                async populate() {
                    this.authorId = {
                        _id: payload.authorId,
                        username: 'commenter',
                        displayName: 'Commenter',
                        avatar: 'default_coder',
                    };
                    return this;
                },
                toObject() {
                    return { ...this };
                },
            };
            return doc;
        };

        const token = signToken(commenterId);

        // Unauthenticated rejected
        const unauth = await request(app)
            .post('/api/blogs/closures-guide/comments')
            .send({ body: 'Hello world' });
        assert.equal(unauth.status, 401);

        // Body validation (< 2 chars)
        const tooShort = await request(app)
            .post('/api/blogs/closures-guide/comments')
            .set('Authorization', `Bearer ${token}`)
            .send({ body: 'a' });
        assert.equal(tooShort.status, 400);

        // Top-level comment
        const topRes = await request(app)
            .post('/api/blogs/closures-guide/comments')
            .set('Authorization', `Bearer ${token}`)
            .send({ body: '  Great post on closures!  ' });
        assert.equal(topRes.status, 201);
        assert.equal(topRes.body.comment.body, 'Great post on closures!');
        assert.equal(topRes.body.comment.parentCommentId, null);
        assert.equal(topRes.body.comment.author.username, 'commenter');

        // Reply on same blog
        const replyRes = await request(app)
            .post('/api/blogs/closures-guide/comments')
            .set('Authorization', `Bearer ${token}`)
            .send({ body: 'Nested reply here', parentCommentId: parentSameBlogId });
        assert.equal(replyRes.status, 201);
        assert.equal(String(replyRes.body.comment.parentCommentId), parentSameBlogId);

        // Cross-blog parent rejected
        const crossRes = await request(app)
            .post('/api/blogs/closures-guide/comments')
            .set('Authorization', `Bearer ${token}`)
            .send({ body: 'Cross blog attempt', parentCommentId: parentOtherBlogId });
        assert.equal(crossRes.status, 400);

        // Invalid parent ObjectId rejected
        const badParent = await request(app)
            .post('/api/blogs/closures-guide/comments')
            .set('Authorization', `Bearer ${token}`)
            .send({ body: 'Bad parent id', parentCommentId: 'not-an-id' });
        assert.equal(badParent.status, 400);
    });

    it('POST /upvote toggles upvoteCount and DELETE handles permissions, soft-delete, and hard-delete', async () => {
        const app = buildApp();
        const publishedBlog = {
            _id: publishedBlogId,
            slug: 'closures-guide',
            status: 'published',
            authorId: blogAuthorId,
        };
        const parentCommentId = '507f1f77bcf86cd799439301';
        const leafCommentId = '507f1f77bcf86cd799439302';

        BlogPost.findOne = ({ slug }) => ({
            lean: async () => (slug === 'closures-guide' ? publishedBlog : null),
        });

        const commentsById = {
            [parentCommentId]: {
                _id: parentCommentId,
                blogId: publishedBlogId,
                authorId: commenterId,
                body: 'Parent comment',
                isDeleted: false,
                upvotes: [],
                upvoteCount: 0,
                async save() {
                    return this;
                },
            },
            [leafCommentId]: {
                _id: leafCommentId,
                blogId: publishedBlogId,
                authorId: commenterId,
                body: 'Leaf comment',
                isDeleted: false,
                upvotes: [],
                upvoteCount: 0,
                async save() {
                    return this;
                },
            },
        };

        BlogComment.findOne = async ({ _id, blogId }) => {
            const doc = commentsById[String(_id)];
            if (!doc || String(doc.blogId) !== String(blogId)) return null;
            return doc;
        };

        BlogComment.exists = async ({ parentCommentId: pid }) =>
            String(pid) === parentCommentId ? { _id: leafCommentId } : null;

        let deletedIds = [];
        BlogComment.deleteOne = async ({ _id }) => {
            deletedIds.push(String(_id));
            delete commentsById[String(_id)];
            return { deletedCount: 1 };
        };

        // Upvote toggle on and off
        const up1 = await request(app)
            .post(`/api/blogs/closures-guide/comments/${parentCommentId}/upvote`)
            .set('Authorization', `Bearer ${signToken(otherUserId)}`);
        assert.equal(up1.status, 200);
        assert.deepEqual(up1.body, { upvoted: true, upvoteCount: 1 });

        const up2 = await request(app)
            .post(`/api/blogs/closures-guide/comments/${parentCommentId}/upvote`)
            .set('Authorization', `Bearer ${signToken(otherUserId)}`);
        assert.equal(up2.status, 200);
        assert.deepEqual(up2.body, { upvoted: false, upvoteCount: 0 });

        // Stranger cannot delete
        const forbiddenDel = await request(app)
            .delete(`/api/blogs/closures-guide/comments/${parentCommentId}`)
            .set('Authorization', `Bearer ${signToken(otherUserId)}`);
        assert.equal(forbiddenDel.status, 403);

        // Soft-delete comment with children (allowed for comment author)
        const softDel = await request(app)
            .delete(`/api/blogs/closures-guide/comments/${parentCommentId}`)
            .set('Authorization', `Bearer ${signToken(commenterId)}`);
        assert.equal(softDel.status, 200);
        assert.deepEqual(softDel.body, { deleted: true, softDeleted: true });
        assert.equal(commentsById[parentCommentId].isDeleted, true);
        assert.equal(commentsById[parentCommentId].body, '[deleted]');

        // Hard-delete leaf comment (allowed for blog author)
        const hardDel = await request(app)
            .delete(`/api/blogs/closures-guide/comments/${leafCommentId}`)
            .set('Authorization', `Bearer ${signToken(blogAuthorId)}`);
        assert.equal(hardDel.status, 200);
        assert.deepEqual(hardDel.body, { deleted: true, softDeleted: false });
        assert.deepEqual(deletedIds, [leafCommentId]);
    });
});

describe('Phase 6 - Leaderboard ELO Scope (/api/leaderboard?scope=elo)', () => {
    const origEnv = { ...process.env };
    const origPlayerFind = Player.find;
    const origPlayerFindOne = Player.findOne;
    const origPlayerCount = Player.countDocuments;

    afterEach(() => {
        restoreEnv('JWT_SECRET', origEnv.JWT_SECRET);
        Player.find = origPlayerFind;
        Player.findOne = origPlayerFindOne;
        Player.countDocuments = origPlayerCount;
    });

    it('sorts by eloRating, sets score/eloRating/duelStats, and includes currentUserRank fields', async () => {
        process.env.JWT_SECRET = 'phase6-leaderboard-secret';

        let capturedSort = null;
        const mockPlayers = [
            {
                userId: { _id: 'u1', username: 'grandmaster', displayName: 'GM', avatar: 'a1' },
                xp: 500,
                weeklyXp: 100,
                rankTitle: 'Architect',
                streakCount: 5,
                badges: [{ id: 'b1' }],
                eloRating: 1520,
                duelStats: { wins: 12, losses: 2, draws: 1 },
            },
            {
                userId: { _id: 'u2', username: 'rookie', displayName: 'Rookie', avatar: 'a2' },
                xp: 900,
                weeklyXp: 250,
                rankTitle: 'Senior Coder',
                streakCount: 9,
                badges: [],
                // omits eloRating/duelStats to test default fallback
            },
        ];

        Player.find = () => ({
            sort: (s) => {
                capturedSort = s;
                return {
                    limit: () => ({
                        populate: () => ({
                            select: () => ({
                                lean: async () => mockPlayers,
                            }),
                        }),
                    }),
                };
            },
        });

        Player.findOne = () => ({
            select: () => ({
                lean: async () => ({
                    userId: 'u2',
                    xp: 900,
                    weeklyXp: 250,
                    rankTitle: 'Senior Coder',
                    eloRating: 1280,
                    duelStats: { wins: 4, losses: 3, draws: 0 },
                }),
            }),
        });

        Player.countDocuments = async () => 1;

        const app = express();
        app.use('/api/leaderboard', leaderboardRouter);

        const token = jwt.sign(
            { id: 'u2', email: 'u2@test.local', role: 'user' },
            process.env.JWT_SECRET
        );

        const res = await request(app)
            .get('/api/leaderboard?scope=elo')
            .set('Authorization', `Bearer ${token}`);

        assert.equal(res.status, 200);
        assert.equal(res.body.scope, 'elo');
        assert.deepEqual(capturedSort, {
            eloRating: -1,
            'duelStats.wins': -1,
            xp: -1,
            updatedAt: 1,
        });

        assert.equal(res.body.leaderboard.length, 2);
        assert.equal(res.body.leaderboard[0].score, 1520);
        assert.equal(res.body.leaderboard[0].eloRating, 1520);
        assert.deepEqual(res.body.leaderboard[0].duelStats, { wins: 12, losses: 2, draws: 1 });

        assert.equal(res.body.leaderboard[1].score, 1200);
        assert.equal(res.body.leaderboard[1].eloRating, 1200);
        assert.deepEqual(res.body.leaderboard[1].duelStats, { wins: 0, losses: 0, draws: 0 });

        assert.deepEqual(res.body.currentUserRank, {
            rank: 2,
            score: 1280,
            xp: 900,
            weeklyXp: 250,
            rankTitle: 'Senior Coder',
            eloRating: 1280,
            duelStats: { wins: 4, losses: 3, draws: 0 },
        });
    });
});

describe('Phase 6 - Tightened CSP, Self-Hosted Vendor Assets & Route Aliases (server.js)', () => {
    it('sets CSP with zero unsafe-inline scripts and no external script CDNs on /health and /', async () => {
        for (const pathStr of ['/health', '/']) {
            const res = await request(serverApp).get(pathStr);
            const csp = res.headers['content-security-policy'];
            assert.ok(csp, `Expected Content-Security-Policy header on ${pathStr}`);

            const directives = parseCspDirectives(csp);
            assert.deepEqual(directives['script-src'], ["'self'"]);
            assert.deepEqual(directives['script-src-attr'], ["'none'"]);
            assert.equal(directives['script-src'].includes("'unsafe-inline'"), false);
            assert.equal(directives['script-src-attr'].includes("'unsafe-inline'"), false);
            assert.equal(csp.includes('cdn.jsdelivr.net'), false);
            assert.equal(csp.includes('fontawesome.com'), false);
        }
    });

    it('serves self-hosted vendor assets for PrismJS, Marked, and SortableJS with HTTP 200', async () => {
        const assetPaths = [
            '/vendor/prismjs/themes/prism-tomorrow.min.css',
            '/vendor/marked/marked.umd.js',
            '/vendor/sortablejs/Sortable.min.js',
        ];

        for (const assetPath of assetPaths) {
            const res = await request(serverApp).get(assetPath);
            assert.equal(res.status, 200, `Expected 200 for ${assetPath}`);
            assert.ok(res.text.length > 0, `Expected non-empty response for ${assetPath}`);
        }
    });

    it('serves /reset-password route alias with HTTP 200', async () => {
        const res = await request(serverApp).get('/reset-password');
        assert.equal(res.status, 200);
        assert.match(res.headers['content-type'] || '', /text\/html/i);
    });
});

describe('Phase 6 (Wave 2A) - Weekly Diagnostic Service (diagnosticService.getOrGenerateWeeklyDiagnostic)', () => {
    const origEnv = { ...process.env };
    const origStateFind = PlayerQuestionState.find;
    const origBlogFind = BlogPost.find;

    beforeEach(() => {
        delete process.env.AI_API_KEY;
    });

    afterEach(() => {
        restoreEnv('AI_API_KEY', origEnv.AI_API_KEY);
        PlayerQuestionState.find = origStateFind;
        BlogPost.find = origBlogFind;
    });

    it('returns "All caught up!" with starter recommendedNodes when there are no failures', async () => {
        PlayerQuestionState.find = () => ({
            populate: () => ({
                lean: async () => [],
            }),
        });

        BlogPost.find = () => ({
            sort: () => ({
                limit: () => ({
                    select: () => ({
                        lean: async () => [
                            {
                                _id: '507f1f77bcf86cd799439501',
                                title: 'Python Mutable Default Arguments',
                                slug: 'python-mutable-default-arguments-guide',
                                language: 'Python',
                                topic: 'Functions & Modules',
                                summary: 'Sentinel pattern guide',
                            },
                        ],
                    }),
                }),
            }),
        });

        const player = {
            userId: '507f1f77bcf86cd799439401',
            progress: { language: 'Python' },
            weeklyDiagnostic: null,
            markModified() {},
        };

        const diag = await getOrGenerateWeeklyDiagnostic(player.userId, player);

        assert.equal(diag.weekKey, getIsoWeekKey());
        assert.match(diag.summary, /All caught up!/);
        assert.deepEqual(diag.weakTopics, []);
        assert.equal(diag.totalTrackedFailures, 0);
        assert.equal(diag.aiCoachingTip, null);
        assert.ok(Array.isArray(diag.recommendedNodes) && diag.recommendedNodes.length > 0);
        assert.equal(diag.recommendedNodes[0].language, 'Python');
        assert.match(diag.recommendedNodes[0].url, /^\/play\/Python\?topic=/);
        assert.ok(Array.isArray(diag.recommendedBlogs) && diag.recommendedBlogs.length > 0);
        assert.equal(player.weeklyDiagnostic, diag);
    });

    it('ranks top weak (language, topic) pairs, matches BlogPost articles, and caches for the same weekKey', async () => {
        let stateFindCalls = 0;
        PlayerQuestionState.find = () => {
            stateFindCalls += 1;
            return {
                populate: () => ({
                    lean: async () => [
                        {
                            userId: '507f1f77bcf86cd799439402',
                            language: 'Python',
                            status: 'failed',
                            failCount: 3,
                            questionId: {
                                language: 'Python',
                                topic: 'Functions & Modules',
                                type: 'FindTheBug',
                                tier: 'Basic',
                            },
                        },
                        {
                            userId: '507f1f77bcf86cd799439402',
                            language: 'Python',
                            status: 'learning',
                            failCount: 2,
                            questionId: {
                                language: 'Python',
                                topic: 'Functions & Modules',
                                type: 'MCQ',
                                tier: 'Intermediate',
                            },
                        },
                        {
                            userId: '507f1f77bcf86cd799439402',
                            language: 'SQL',
                            status: 'failed',
                            failCount: 1,
                            questionId: {
                                language: 'SQL',
                                topic: 'Joins & Relations',
                                type: 'CodeChallenge',
                                tier: 'Basic',
                            },
                        },
                    ],
                }),
            };
        };

        BlogPost.find = (query) => ({
            sort: () => ({
                limit: () => ({
                    select: () => ({
                        lean: async () => {
                            if (query.language === 'Python' && query.topic) {
                                return [
                                    {
                                        _id: '507f1f77bcf86cd799439511',
                                        title: 'Python Mutable Default Arguments',
                                        slug: 'python-mutable-default-arguments-guide',
                                        language: 'Python',
                                        topic: 'Functions & Modules',
                                        summary: 'Avoid mutable defaults',
                                    },
                                ];
                            }
                            if (query.language === 'SQL' && query.topic) {
                                return [
                                    {
                                        _id: '507f1f77bcf86cd799439512',
                                        title: 'SQL Joins Deep Dive',
                                        slug: 'sql-joins-deep-dive',
                                        language: 'SQL',
                                        topic: 'Joins & Relations',
                                        summary: 'LEFT vs INNER joins',
                                    },
                                ];
                            }
                            return [];
                        },
                    }),
                }),
            }),
        });

        const player = {
            userId: '507f1f77bcf86cd799439402',
            progress: { language: 'Python' },
            weeklyDiagnostic: null,
            markModified() {},
        };

        const diag = await getOrGenerateWeeklyDiagnostic(player.userId, player);

        assert.equal(stateFindCalls, 1);
        assert.equal(diag.weekKey, getIsoWeekKey());
        assert.equal(diag.totalTrackedFailures, 6);
        assert.equal(diag.weakTopics.length, 2);
        assert.equal(diag.weakTopics[0].language, 'Python');
        assert.equal(diag.weakTopics[0].topic, 'Functions & Modules');
        assert.equal(diag.weakTopics[0].score, 13);
        assert.equal(diag.weakTopics[0].failCount, 5);
        assert.equal(diag.weakTopics[0].questionCount, 2);
        assert.equal(diag.weakTopics[1].language, 'SQL');
        assert.equal(diag.weakTopics[1].topic, 'Joins & Relations');
        assert.equal(diag.weakTopics[1].score, 4);

        const slugs = diag.recommendedBlogs.map((b) => b.slug);
        assert.equal(slugs.includes('python-mutable-default-arguments-guide'), true);
        assert.equal(slugs.includes('sql-joins-deep-dive'), true);
        assert.equal(diag.recommendedNodes.length, 2);
        assert.equal(player.weeklyDiagnostic, diag);

        // Subsequent call in the same week returns cached weeklyDiagnostic without querying DB
        PlayerQuestionState.find = () => {
            throw new Error('Should not query PlayerQuestionState when weeklyDiagnostic is cached');
        };
        const cached = await getOrGenerateWeeklyDiagnostic(player.userId, player);
        assert.equal(cached, diag);
    });
});

describe('Phase 6 (Wave 2A) - Game Routes (Round Persistence, Bookmarks, Rate Limit, Offline Cache)', () => {
    const origEnv = { ...process.env };
    const origPlayerFindOne = Player.findOne;
    const origQuestionFind = Question.find;
    const origQuestionFindById = Question.findById;
    const origQuestionExists = Question.exists;
    const origStateFind = PlayerQuestionState.find;
    const origStateCount = PlayerQuestionState.countDocuments;
    const origUserFindOne = User.findOne;
    const origBlogFind = BlogPost.find;
    const readyStateDesc = Object.getOwnPropertyDescriptor(mongoose.connection, 'readyState');

    function setMongooseReadyState(val) {
        Object.defineProperty(mongoose.connection, 'readyState', {
            configurable: true,
            get: () => val,
        });
    }

    function buildGameApp() {
        const app = express();
        app.use(express.json());
        app.use('/api/game', gameRouter);
        return app;
    }

    function buildPlayerApp() {
        const app = express();
        app.use(express.json());
        app.use('/api/player', playerRouter);
        return app;
    }

    function signToken(id, email = `${id}@test.local`) {
        return jwt.sign(
            { id, email, username: `u_${id.slice(-4)}`, role: 'user' },
            process.env.JWT_SECRET
        );
    }

    beforeEach(() => {
        process.env.JWT_SECRET = 'phase6-wave2a-secret';
        delete process.env.AI_API_KEY;
        gameRouter.clearTracksCache();
        playerRouter.clearPlayerCache();
        authenticate.clearUserCache();
    });

    afterEach(() => {
        restoreEnv('JWT_SECRET', origEnv.JWT_SECRET);
        restoreEnv('AI_API_KEY', origEnv.AI_API_KEY);
        Player.findOne = origPlayerFindOne;
        Question.find = origQuestionFind;
        Question.findById = origQuestionFindById;
        Question.exists = origQuestionExists;
        PlayerQuestionState.find = origStateFind;
        PlayerQuestionState.countDocuments = origStateCount;
        User.findOne = origUserFindOne;
        BlogPost.find = origBlogFind;
        if (readyStateDesc) {
            Object.defineProperty(mongoose.connection, 'readyState', readyStateDesc);
        } else {
            delete mongoose.connection.readyState;
        }
        gameRouter.clearTracksCache();
        playerRouter.clearPlayerCache();
        authenticate.clearUserCache();
    });

    it('persists, resumes, inspects, and clears activeRound via round endpoints', async () => {
        const app = buildGameApp();
        const userId = '507f1f77bcf86cd799439601';
        const q1Id = '507f1f77bcf86cd799439701';
        const q2Id = '507f1f77bcf86cd799439702';

        const player = {
            userId,
            email: `${userId}@test.local`,
            xp: 120,
            hearts: 5,
            maxHearts: 5,
            heartsUpdatedAt: new Date(),
            activeRound: {
                roundId: 'round-abc-123',
                language: 'Python',
                tier: 'Basic',
                diff: 'Easy',
                topic: 'Fundamentals',
                mode: 'standard',
                combo: 2,
                currentIndex: 1,
                questionIds: [q1Id, q2Id],
                requeuedIds: [q2Id],
                answeredIds: [q1Id],
                completed: false,
            },
            markModified() {},
            async save() {
                return this;
            },
        };

        Player.findOne = async () => player;
        Question.find = () => ({
            lean: async () => [
                {
                    _id: q1Id,
                    type: 'MCQ',
                    language: 'Python',
                    tier: 'Basic',
                    difficulty: 'Easy',
                    topic: 'Fundamentals',
                    question: 'Q1 prompt',
                    options: ['A', 'B', 'C', 'D'],
                    correctIndex: 1,
                    explanation: 'Secret explanation 1',
                },
                {
                    _id: q2Id,
                    type: 'FillInBlank',
                    language: 'Python',
                    tier: 'Basic',
                    difficulty: 'Easy',
                    topic: 'Fundamentals',
                    question: 'Q2 ___ prompt',
                    blankAnswer: 'len',
                    explanation: 'Secret explanation 2',
                },
            ],
        });

        const token = signToken(userId);

        const activeRes = await request(app)
            .get('/api/game/round/active')
            .set('Authorization', `Bearer ${token}`);
        assert.equal(activeRes.status, 200);
        assert.equal(activeRes.body.activeRound.roundId, 'round-abc-123');
        assert.equal(activeRes.body.questions.length, 2);
        assert.equal(activeRes.body.questions[0].correctIndex, undefined);
        assert.equal(activeRes.body.questions[0].explanation, undefined);
        assert.equal(activeRes.body.questions[1].isReview, true);
        assert.equal(activeRes.body.questions[1].blankAnswer, undefined);

        const resumeRes = await request(app)
            .post('/api/game/round/start')
            .set('Authorization', `Bearer ${token}`)
            .send({ resume: true });
        assert.equal(resumeRes.status, 200);
        assert.equal(resumeRes.body.resumed, true);
        assert.equal(resumeRes.body.roundId, 'round-abc-123');
        assert.equal(resumeRes.body.questions.length, 2);

        const clearRes = await request(app)
            .delete('/api/game/round/active')
            .set('Authorization', `Bearer ${token}`);
        assert.equal(clearRes.status, 200);
        assert.deepEqual(clearRes.body, { cleared: true });
        assert.equal(player.activeRound, null);

        const afterClear = await request(app)
            .get('/api/game/round/active')
            .set('Authorization', `Bearer ${token}`);
        assert.equal(afterClear.status, 200);
        assert.deepEqual(afterClear.body, { activeRound: null });
    });

    it('manages bookmark folders & tags and filters review-deck by folder and language', async () => {
        const app = buildGameApp();
        const userId = '507f1f77bcf86cd799439602';
        const pyQId = '507f1f77bcf86cd799439711';
        const sqlQId = '507f1f77bcf86cd799439712';

        const player = {
            userId,
            email: `${userId}@test.local`,
            hearts: 5,
            maxHearts: 5,
            heartsUpdatedAt: new Date(),
            bookmarks: [],
            bookmarkMeta: {},
            markModified() {},
            async save() {
                return this;
            },
        };

        const questionDocs = {
            [pyQId]: {
                _id: pyQId,
                type: 'MCQ',
                language: 'Python',
                tier: 'Basic',
                difficulty: 'Easy',
                topic: 'Data Structures',
                question: 'Python list question',
                options: ['a', 'b', 'c', 'd'],
                correctIndex: 0,
                explanation: 'List explanation',
                status: 'published',
            },
            [sqlQId]: {
                _id: sqlQId,
                type: 'MCQ',
                language: 'SQL',
                tier: 'Intermediate',
                difficulty: 'Medium',
                topic: 'Joins & Relations',
                question: 'SQL join question',
                options: ['a', 'b', 'c', 'd'],
                correctIndex: 1,
                explanation: 'Join explanation',
                status: 'published',
            },
        };

        Player.findOne = async () => player;
        Question.exists = async ({ _id }) => (questionDocs[String(_id)] ? { _id } : null);
        Question.find = (query) => ({
            lean: async () => {
                const ids = (query._id && query._id.$in ? query._id.$in : []).map(String);
                return ids.map((id) => questionDocs[id]).filter(Boolean);
            },
        });
        PlayerQuestionState.find = () => ({
            populate: () => ({
                sort: () => ({
                    lean: async () => [],
                }),
            }),
        });
        PlayerQuestionState.countDocuments = async () => 0;

        const token = signToken(userId);

        const bmPy = await request(app)
            .post('/api/game/bookmark')
            .set('Authorization', `Bearer ${token}`)
            .send({
                questionId: pyQId,
                folder: 'Interview Prep',
                tags: ['lists', 'python', 'lists'],
            });
        assert.equal(bmPy.status, 200);
        assert.equal(bmPy.body.bookmarked, true);
        assert.equal(bmPy.body.bookmarkMeta[pyQId].folder, 'Interview Prep');
        assert.deepEqual(bmPy.body.bookmarkMeta[pyQId].tags, ['lists', 'python']);

        const bmSql = await request(app)
            .post('/api/game/bookmark')
            .set('Authorization', `Bearer ${token}`)
            .send({
                questionId: sqlQId,
                folder: 'SQL Joins',
                tags: ['joins'],
            });
        assert.equal(bmSql.status, 200);
        assert.equal(bmSql.body.bookmarked, true);

        const patchRes = await request(app)
            .patch('/api/game/bookmark/folder')
            .set('Authorization', `Bearer ${token}`)
            .send({
                questionId: pyQId,
                folder: 'Favorites',
                tags: ['arrays', 'interview'],
            });
        assert.equal(patchRes.status, 200);
        assert.equal(patchRes.body.meta.folder, 'Favorites');
        assert.deepEqual(patchRes.body.meta.tags, ['arrays', 'interview']);

        const deckFilteredFolder = await request(app)
            .get('/api/game/review-deck?folder=Favorites')
            .set('Authorization', `Bearer ${token}`);
        assert.equal(deckFilteredFolder.status, 200);
        assert.deepEqual(deckFilteredFolder.body.folders, ['Favorites', 'SQL Joins']);
        assert.equal(deckFilteredFolder.body.bookmarkedItems.length, 1);
        assert.equal(deckFilteredFolder.body.bookmarkedItems[0].id, pyQId);
        assert.equal(deckFilteredFolder.body.bookmarkedItems[0].folder, 'Favorites');
        assert.deepEqual(deckFilteredFolder.body.bookmarkedItems[0].tags, ['arrays', 'interview']);

        const deckFilteredLang = await request(app)
            .get('/api/game/review-deck?language=SQL&folder=SQL%20Joins')
            .set('Authorization', `Bearer ${token}`);
        assert.equal(deckFilteredLang.status, 200);
        assert.equal(deckFilteredLang.body.bookmarkedItems.length, 1);
        assert.equal(deckFilteredLang.body.bookmarkedItems[0].id, sqlQId);
    });

    it('enforces per-user rate limit on POST /api/game/run-code (HTTP 429 on 21st call)', async () => {
        const app = buildGameApp();
        const user1Id = '507f1f77bcf86cd799439691';
        const user2Id = '507f1f77bcf86cd799439692';
        const qId = '507f1f77bcf86cd799439791';

        Question.findById = () => ({
            lean: async () => ({ _id: qId, type: 'MCQ' }),
        });

        const token1 = signToken(user1Id);
        const token2 = signToken(user2Id);

        for (let i = 1; i <= 20; i += 1) {
            const res = await request(app)
                .post('/api/game/run-code')
                .set('Authorization', `Bearer ${token1}`)
                .send({ questionId: qId, code: 'x = 1' });
            assert.notEqual(res.status, 429, `Call #${i} unexpectedly rate-limited`);
        }

        const limitedRes = await request(app)
            .post('/api/game/run-code')
            .set('Authorization', `Bearer ${token1}`)
            .send({ questionId: qId, code: 'x = 1' });
        assert.equal(limitedRes.status, 429);
        assert.match(limitedRes.body.message, /rate limit/i);

        // Separate user has an independent bucket
        const otherUserRes = await request(app)
            .post('/api/game/run-code')
            .set('Authorization', `Bearer ${token2}`)
            .send({ questionId: qId, code: 'x = 1' });
        assert.notEqual(otherUserRes.status, 429);
    });

    it('serves offline/DB-unavailable caches on GET /api/game/tracks, GET /api/player, and GET /api/player/diagnostic', async () => {
        const gameApp = buildGameApp();
        const playerApp = buildPlayerApp();
        const userId = '507f1f77bcf86cd799439699';
        const email = 'offline-cache@test.local';
        const token = signToken(userId, email);

        User.findOne = () => ({
            select: () => ({
                lean: async () => ({
                    _id: userId,
                    email,
                    username: 'offline_hero',
                    role: 'user',
                }),
            }),
        });

        const storedPlayer = {
            _id: '507f1f77bcf86cd799439899',
            userId,
            email,
            xp: 480,
            weeklyXp: 90,
            rankTitle: 'Senior Coder',
            hearts: 5,
            maxHearts: 5,
            heartsUpdatedAt: new Date(),
            languageStats: { Python: { xp: 240, solved: 12, attempted: 14 } },
            progress: { language: 'Python', tier: 0, diff: 0 },
            activeRound: null,
            weeklyDiagnostic: null,
            markModified() {},
            toObject() {
                return {
                    _id: this._id,
                    userId: this.userId,
                    email: this.email,
                    xp: this.xp,
                    weeklyXp: this.weeklyXp,
                    rankTitle: this.rankTitle,
                    languageStats: this.languageStats,
                    progress: this.progress,
                    weeklyDiagnostic: this.weeklyDiagnostic,
                };
            },
            async save() {
                return this;
            },
        };

        Player.findOne = async () => storedPlayer;
        PlayerQuestionState.find = (query) => {
            if (query && query.$or) {
                return {
                    populate: () => ({
                        lean: async () => [],
                    }),
                };
            }
            return {
                select: () => ({
                    lean: async () => [{ language: 'Python' }, { language: 'SQL' }],
                }),
            };
        };
        BlogPost.find = () => ({
            sort: () => ({
                limit: () => ({
                    select: () => ({
                        lean: async () => [],
                    }),
                }),
            }),
        });

        // 1. Prime caches while DB is connected
        setMongooseReadyState(1);

        const tracksLive = await request(gameApp)
            .get('/api/game/tracks')
            .set('Authorization', `Bearer ${token}`);
        assert.equal(tracksLive.status, 200);
        assert.equal(tracksLive.body.degraded, undefined);
        assert.equal(tracksLive.body.dueReviewCount, 2);
        assert.deepEqual(tracksLive.body.dueByLanguage, { Python: 1, SQL: 1 });
        assert.equal(tracksLive.body.languageStats.Python.xp, 240);

        const playerLive = await request(playerApp)
            .get('/api/player')
            .set('Authorization', `Bearer ${token}`);
        assert.equal(playerLive.status, 200);
        assert.equal(playerLive.body.xp, 480);

        const diagLive = await request(playerApp)
            .get('/api/player/diagnostic')
            .set('Authorization', `Bearer ${token}`);
        assert.equal(diagLive.status, 200);
        assert.equal(diagLive.body.diagnostic.weekKey, getIsoWeekKey());
        assert.match(diagLive.body.diagnostic.summary, /All caught up!/);

        // 2. Disconnect DB and confirm offline cached responses are served
        setMongooseReadyState(0);
        Player.findOne = async () => {
            throw new Error('DB offline');
        };

        const tracksOffline = await request(gameApp)
            .get('/api/game/tracks')
            .set('Authorization', `Bearer ${token}`);
        assert.equal(tracksOffline.status, 200);
        assert.equal(tracksOffline.body.degraded, true);
        assert.equal(tracksOffline.body.dueReviewCount, 2);
        assert.deepEqual(tracksOffline.body.dueByLanguage, { Python: 1, SQL: 1 });
        assert.equal(tracksOffline.body.languageStats.Python.xp, 240);

        const playerOffline = await request(playerApp)
            .get('/api/player')
            .set('Authorization', `Bearer ${token}`);
        assert.equal(playerOffline.status, 200);
        assert.equal(playerOffline.body._cachedOffline, true);
        assert.equal(playerOffline.body.xp, 480);

        const diagOffline = await request(playerApp)
            .get('/api/player/diagnostic')
            .set('Authorization', `Bearer ${token}`);
        assert.equal(diagOffline.status, 200);
        assert.equal(diagOffline.body.cached, true);
        assert.equal(diagOffline.body.diagnostic.weekKey, getIsoWeekKey());
        assert.match(diagOffline.body.diagnostic.summary, /All caught up!/);
    });
});

describe('Phase 6 - Security & Logic Regression Tests', () => {
    const origEnv = { ...process.env };
    const origDailyFindOne = DailyChallenge.findOne;
    const origDailyFindOneAndUpdate = DailyChallenge.findOneAndUpdate;
    const origPlayerFindOne = Player.findOne;
    const origQuestionFindById = Question.findById;
    const origStateFindOne = PlayerQuestionState.findOne;
    const origUserFindOne = User.findOne;
    const origUserFindById = User.findById;
    const origUserQuizFindOne = UserQuiz.findOne;
    const origUserQuizFindOneAndUpdate = UserQuiz.findOneAndUpdate;
    const origUserQuizUpdateOne = UserQuiz.updateOne;
    const readyStateDesc = Object.getOwnPropertyDescriptor(mongoose.connection, 'readyState');

    function setMongooseReadyState(val) {
        Object.defineProperty(mongoose.connection, 'readyState', {
            configurable: true,
            get: () => val,
        });
    }

    function signToken(id, email = `${id}@test.local`, extra = {}) {
        return jwt.sign(
            { id, email, username: `u_${id.slice(-4)}`, role: 'user', ...extra },
            process.env.JWT_SECRET
        );
    }

    beforeEach(() => {
        process.env.JWT_SECRET = 'phase6-regression-secret';
        authenticate.clearUserCache();
    });

    afterEach(() => {
        restoreEnv('JWT_SECRET', origEnv.JWT_SECRET);
        DailyChallenge.findOne = origDailyFindOne;
        DailyChallenge.findOneAndUpdate = origDailyFindOneAndUpdate;
        Player.findOne = origPlayerFindOne;
        Question.findById = origQuestionFindById;
        PlayerQuestionState.findOne = origStateFindOne;
        User.findOne = origUserFindOne;
        User.findById = origUserFindById;
        UserQuiz.findOne = origUserQuizFindOne;
        UserQuiz.findOneAndUpdate = origUserQuizFindOneAndUpdate;
        UserQuiz.updateOne = origUserQuizUpdateOne;
        if (readyStateDesc) {
            Object.defineProperty(mongoose.connection, 'readyState', readyStateDesc);
        } else {
            delete mongoose.connection.readyState;
        }
        authenticate.clearUserCache();
    });

    it('parseStrictIndex and evaluateAnswer reject null, empty string, and false on index-0 questions', () => {
        assert.equal(parseStrictIndex(null), null);
        assert.equal(parseStrictIndex(''), null);
        assert.equal(parseStrictIndex(false), null);
        assert.equal(parseStrictIndex('   '), null);
        assert.equal(parseStrictIndex(0), 0);
        assert.equal(parseStrictIndex('0'), 0);

        const mcqZero = {
            type: 'MCQ',
            options: ['Zero', 'One', 'Two', 'Three'],
            correctIndex: 0,
        };
        assert.equal(evaluateAnswer(mcqZero, { selectedIndex: null }).correct, false);
        assert.equal(evaluateAnswer(mcqZero, { selectedIndex: '' }).correct, false);
        assert.equal(evaluateAnswer(mcqZero, { selectedIndex: false }).correct, false);
        assert.equal(evaluateAnswer(mcqZero, { selectedIndex: 0 }).correct, true);

        const bugZero = {
            type: 'FindTheBug',
            codeBlock: 'const a = 0;\nreturn a;',
            buggyLineIndex: 0,
        };
        assert.equal(evaluateAnswer(bugZero, { selectedLineIndex: '' }).correct, false);
        assert.equal(evaluateAnswer(bugZero, { selectedLineIndex: null }).correct, false);
        assert.equal(evaluateAnswer(bugZero, { selectedLineIndex: false }).correct, false);
        assert.equal(evaluateAnswer(bugZero, { selectedLineIndex: 0 }).correct, true);
    });

    it('POST /api/daily/answer rejects stale dateKey with 400 and evaluates CodeChallenge with codeRunResult', async () => {
        const app = express();
        app.use(express.json());
        app.use('/api/daily', dailyRouter);

        const userId = '507f1f77bcf86cd799439801';
        const token = signToken(userId);
        const todayKey = getDateKey();

        const staleRes = await request(app)
            .post('/api/daily/answer')
            .set('Authorization', `Bearer ${token}`)
            .send({ dateKey: '1999-01-01', answerPayload: { selectedIndex: 0 } });
        assert.equal(staleRes.status, 400);
        assert.match(staleRes.body.message, /Invalid or expired dateKey/i);

        const dailyDoc = {
            _id: '507f1f77bcf86cd799439802',
            dateKey: todayKey,
            completedBy: [],
            questionId: {
                _id: '507f1f77bcf86cd799439803',
                status: 'published',
                type: 'CodeChallenge',
                language: 'JavaScript/TypeScript',
                functionName: 'add',
                testCases: [
                    { input: [2, 3], expected: 5, description: 'adds 2 + 3', isHidden: false },
                ],
                hint: 'Return a + b',
                explanation: 'Sums both arguments.',
            },
        };

        DailyChallenge.findOne = () => ({
            populate: async () => dailyDoc,
        });
        DailyChallenge.findOneAndUpdate = async () => ({
            ...dailyDoc,
            completedBy: [userId],
        });

        const player = {
            userId,
            email: `${userId}@test.local`,
            xp: 0,
            weeklyXp: 0,
            hearts: 5,
            maxHearts: 5,
            heartsUpdatedAt: new Date(),
            badges: [],
            async save() {
                return this;
            },
        };
        Player.findOne = async () => player;

        const wrongRes = await request(app)
            .post('/api/daily/answer')
            .set('Authorization', `Bearer ${token}`)
            .send({
                dateKey: todayKey,
                answerPayload: { code: 'function add(a, b) { return a - b; }' },
            });
        assert.equal(wrongRes.status, 200);
        assert.equal(wrongRes.body.correct, false);
        assert.equal(wrongRes.body.xpEarned, 0);
        assert.ok(wrongRes.body.codeRunResult);
        assert.equal(wrongRes.body.codeRunResult.ok, true);
        assert.equal(wrongRes.body.codeRunResult.allPassed, false);

        const rightRes = await request(app)
            .post('/api/daily/answer')
            .set('Authorization', `Bearer ${token}`)
            .send({
                dateKey: todayKey,
                answerPayload: { code: 'function add(a, b) { return a + b; }' },
            });
        assert.equal(rightRes.status, 200);
        assert.equal(rightRes.body.correct, true);
        assert.equal(rightRes.body.xpEarned, 50);
        assert.equal(rightRes.body.alreadyCompleted, true);
        assert.ok(rightRes.body.codeRunResult);
        assert.equal(rightRes.body.codeRunResult.ok, true);
        assert.equal(rightRes.body.codeRunResult.allPassed, true);
        assert.equal(rightRes.body.codeRunResult.passedCount, 1);
        assert.equal(player.xp, 50);
    });

    it('POST /api/game/answer with mode=practice does not mutate paused activeRound, and resume=true returns 404 when empty', async () => {
        const app = express();
        app.use(express.json());
        app.use('/api/game', gameRouter);

        const userId = '507f1f77bcf86cd799439811';
        const q1Id = '507f1f77bcf86cd799439812';
        const q2Id = '507f1f77bcf86cd799439813';
        const token = signToken(userId);

        const pausedRound = {
            roundId: 'paused-round-1',
            language: 'Python',
            tier: 'Basic',
            diff: 'Easy',
            topic: 'Fundamentals',
            mode: 'standard',
            combo: 3,
            currentIndex: 1,
            questionIds: [q1Id, q2Id],
            requeuedIds: [],
            answeredIds: [q1Id],
            answersProgress: [{ questionId: q1Id, correct: true, xpEarned: 10 }],
            completed: false,
        };

        const player = {
            userId,
            email: `${userId}@test.local`,
            xp: 100,
            weeklyXp: 20,
            hearts: 5,
            maxHearts: 5,
            heartsUpdatedAt: new Date(),
            languageStats: {},
            badges: [],
            activeRound: pausedRound,
            markModified() {},
            async save() {
                return this;
            },
        };

        Player.findOne = async () => player;
        Question.findById = () => ({
            lean: async () => ({
                _id: q2Id,
                type: 'MCQ',
                language: 'Python',
                tier: 'Basic',
                difficulty: 'Easy',
                topic: 'Fundamentals',
                question: 'Pick zero',
                options: ['zero', 'one'],
                correctIndex: 0,
                explanation: 'zero is index 0',
            }),
        });
        PlayerQuestionState.findOne = async () => ({
            userId,
            questionId: q2Id,
            language: 'Python',
            status: 'seen',
            consecutiveCorrect: 0,
            failCount: 0,
            requeueInSession: false,
            async save() {
                return this;
            },
        });

        const wrongPractice = await request(app)
            .post('/api/game/answer')
            .set('Authorization', `Bearer ${token}`)
            .send({
                questionId: q2Id,
                answerPayload: { selectedIndex: 1 },
                mode: 'practice',
                roundId: 'paused-round-1',
            });
        assert.equal(wrongPractice.status, 200);
        assert.equal(wrongPractice.body.correct, false);
        assert.equal(wrongPractice.body.hearts, 5);
        assert.equal(player.activeRound.combo, 3);
        assert.equal(player.activeRound.currentIndex, 1);
        assert.deepEqual(player.activeRound.answeredIds, [q1Id]);
        assert.deepEqual(player.activeRound.requeuedIds, []);
        assert.equal(player.activeRound.answersProgress.length, 1);
        assert.equal(player.activeRound.completed, false);

        const rightPractice = await request(app)
            .post('/api/game/answer')
            .set('Authorization', `Bearer ${token}`)
            .send({
                questionId: q2Id,
                answerPayload: { selectedIndex: 0 },
                mode: 'practice',
                roundId: 'paused-round-1',
            });
        assert.equal(rightPractice.status, 200);
        assert.equal(rightPractice.body.correct, true);
        assert.equal(player.activeRound.combo, 3);
        assert.equal(player.activeRound.currentIndex, 1);
        assert.deepEqual(player.activeRound.answeredIds, [q1Id]);
        assert.equal(player.activeRound.answersProgress.length, 1);
        assert.equal(player.activeRound.completed, false);

        // No resumable round -> 404
        player.activeRound = null;
        const noRoundRes = await request(app)
            .post('/api/game/round/start')
            .set('Authorization', `Bearer ${token}`)
            .send({ resume: true });
        assert.equal(noRoundRes.status, 404);
        assert.match(noRoundRes.body.message, /No unfinished quest/i);
    });

    it('change-password increments tokenVersion and invalidates prior JWTs with 401', async () => {
        const app = express();
        app.use(express.json());
        app.use('/api/auth', authRouter);

        const userId = '507f1f77bcf86cd799439821';
        const email = 'pwchange@test.local';
        const initialHash = await bcrypt.hash('OldPass123!', 4);

        const userDoc = {
            _id: userId,
            email,
            username: 'pw_tester',
            displayName: 'PW Tester',
            role: 'user',
            password: initialHash,
            tokenVersion: 0,
            emailVerified: true,
            async save() {
                return this;
            },
        };

        setMongooseReadyState(1);

        User.findOne = () => {
            const result = userDoc;
            const leanSnapshot = () => ({
                _id: userDoc._id,
                email: userDoc.email,
                username: userDoc.username,
                role: userDoc.role,
                tokenVersion: userDoc.tokenVersion,
            });
            const promise = Promise.resolve(result);
            promise.select = () => ({
                lean: async () => leanSnapshot(),
            });
            return promise;
        };

        User.findById = (id) => {
            const result = String(id) === userId ? userDoc : null;
            const promise = Promise.resolve(result);
            promise.select = async () => result;
            return promise;
        };

        Player.findOne = async () => ({
            _id: '507f1f77bcf86cd799439822',
            userId,
            email,
            xp: 0,
            weeklyXp: 0,
            rankTitle: 'Apprentice Coder',
            hearts: 5,
            maxHearts: 5,
            streakCount: 0,
            longestStreak: 0,
            async save() {
                return this;
            },
        });

        const loginRes = await request(app)
            .post('/api/auth/login')
            .send({ identifier: email, password: 'OldPass123!' });
        assert.equal(loginRes.status, 200);
        const oldToken = loginRes.body.token;
        assert.equal(jwt.verify(oldToken, process.env.JWT_SECRET).tv, 0);

        const meBefore = await request(app)
            .get('/api/auth/me')
            .set('Authorization', `Bearer ${oldToken}`);
        assert.equal(meBefore.status, 200);

        const changeRes = await request(app)
            .post('/api/auth/change-password')
            .set('Authorization', `Bearer ${oldToken}`)
            .send({ currentPassword: 'OldPass123!', newPassword: 'NewPass456!' });
        assert.equal(changeRes.status, 200);
        assert.equal(userDoc.tokenVersion, 1);

        const meWithOldToken = await request(app)
            .get('/api/auth/me')
            .set('Authorization', `Bearer ${oldToken}`);
        assert.equal(meWithOldToken.status, 401);

        const reloginRes = await request(app)
            .post('/api/auth/login')
            .send({ identifier: email, password: 'NewPass456!' });
        assert.equal(reloginRes.status, 200);
        const newToken = reloginRes.body.token;
        assert.equal(jwt.verify(newToken, process.env.JWT_SECRET).tv, 1);

        const meWithNewToken = await request(app)
            .get('/api/auth/me')
            .set('Authorization', `Bearer ${newToken}`);
        assert.equal(meWithNewToken.status, 200);
    });

    it('POST /api/quizzes/:slug/submit returns xpAwarded: 0 and alreadyCompleted: true on second submission', async () => {
        const app = express();
        app.use(express.json());
        app.use('/api/quizzes', quizzesRouter);

        const userId = '507f1f77bcf86cd799439831';
        const authorId = '507f1f77bcf86cd799439832';
        const quizId = '507f1f77bcf86cd799439833';
        const token = signToken(userId);

        const quizDoc = {
            _id: quizId,
            slug: 'js-basics-quiz',
            status: 'published',
            authorId,
            completedBy: [],
            playCount: 0,
            totalScoreSum: 0,
            questions: [
                {
                    _id: '507f1f77bcf86cd799439834',
                    type: 'MCQ',
                    correctIndex: 1,
                    explanation: 'Option 1 is correct',
                },
            ],
        };

        const player = {
            userId,
            email: `${userId}@test.local`,
            xp: 100,
            weeklyXp: 20,
            rankTitle: 'Apprentice Coder',
            badges: [],
            async save() {
                return this;
            },
        };

        UserQuiz.findOne = async ({ slug, status }) =>
            slug === 'js-basics-quiz' && status === 'published' ? quizDoc : null;

        UserQuiz.findOneAndUpdate = async (filter) => {
            const excludedId = filter && filter.completedBy && filter.completedBy.$ne;
            if (
                excludedId &&
                quizDoc.completedBy.some((id) => String(id) === String(excludedId))
            ) {
                return null;
            }
            quizDoc.completedBy.push(String(excludedId));
            quizDoc.playCount += 1;
            return quizDoc;
        };

        UserQuiz.updateOne = async () => {
            quizDoc.playCount += 1;
            return { modifiedCount: 1 };
        };

        Player.findOne = async () => player;

        const firstSubmit = await request(app)
            .post('/api/quizzes/js-basics-quiz/submit')
            .set('Authorization', `Bearer ${token}`)
            .send({ answers: [1] });
        assert.equal(firstSubmit.status, 200);
        assert.equal(firstSubmit.body.score, 1);
        assert.equal(firstSubmit.body.xpAwarded, 15);
        assert.equal(firstSubmit.body.alreadyCompleted, false);
        assert.equal(firstSubmit.body.newXp, 115);

        const secondSubmit = await request(app)
            .post('/api/quizzes/js-basics-quiz/submit')
            .set('Authorization', `Bearer ${token}`)
            .send({ answers: [1] });
        assert.equal(secondSubmit.status, 200);
        assert.equal(secondSubmit.body.score, 1);
        assert.equal(secondSubmit.body.xpAwarded, 0);
        assert.equal(secondSubmit.body.alreadyCompleted, true);
        assert.equal(secondSubmit.body.newXp, 115);
    });
});
