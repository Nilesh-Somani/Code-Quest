const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const mongoose = require('mongoose');
const request = require('supertest');

const User = require('../models/User');
const Player = require('../models/Player');
const NPC = require('../models/NPC');
const Question = require('../models/Question');
const QuestionDraft = require('../models/QuestionDraft');
const BlogPost = require('../models/BlogPost');
const BlogComment = require('../models/BlogComment');
const UserQuiz = require('../models/UserQuiz');
const DailyChallenge = require('../models/DailyChallenge');
const PlayerQuestionState = require('../models/PlayerQuestionState');
const DuelMatch = require('../models/DuelMatch');

const { DEMO_PASSWORD, DEMO_USERS, seedDemoData } = require('../scripts/seedDemoData');
const { ensureQuestionTextIndex } = require('../scripts/backfillQuestions');
const { verifyQuizSubmission } = require('../services/moderation/contentVerifier');
const { validateAvatarValue } = require('../utils/avatar');
const { initDuelServer } = require('../services/duels/duelServer');

const ROOT_DIR = path.resolve(__dirname, '..');
const SERVER_PATH = require.resolve('../server');
const USERNAME_PATTERN = /^[a-z0-9_]{3,24}$/;

function restoreEnv(key, value) {
    if (value === undefined) {
        delete process.env[key];
    } else {
        process.env[key] = value;
    }
}

function makeChainableQuery(valueOrPromise) {
    const query = {
        select() {
            return query;
        },
        sort() {
            return query;
        },
        limit() {
            return query;
        },
        lean() {
            return Promise.resolve(valueOrPromise);
        },
        then(onFulfilled, onRejected) {
            return Promise.resolve(valueOrPromise).then(onFulfilled, onRejected);
        },
        catch(onRejected) {
            return Promise.resolve(valueOrPromise).catch(onRejected);
        },
    };
    return query;
}

function matchesSimpleFilter(doc, filter = {}) {
    if (!filter || Object.keys(filter).length === 0) return true;
    for (const [key, cond] of Object.entries(filter)) {
        if (key === '$or' && Array.isArray(cond)) {
            if (!cond.some((sub) => matchesSimpleFilter(doc, sub))) return false;
            continue;
        }
        const val = doc[key];
        if (cond && typeof cond === 'object' && !Array.isArray(cond) && !(cond instanceof mongoose.Types.ObjectId)) {
            if ('$nin' in cond && Array.isArray(cond.$nin)) {
                if (cond.$nin.includes(val)) return false;
            }
            if ('$ne' in cond) {
                if (val === cond.$ne) return false;
            }
            continue;
        }
        if (String(val) !== String(cond)) return false;
    }
    return true;
}

describe('Phase 10 - Demo Seeder Integrity (scripts/seedDemoData.js)', () => {
    const restorers = [];
    const origEnv = { ...process.env };

    function patchMethod(target, key, replacement) {
        const original = target[key];
        restorers.push(() => {
            target[key] = original;
        });
        target[key] = replacement;
    }

    afterEach(() => {
        while (restorers.length > 0) {
            const restore = restorers.pop();
            restore();
        }
        restoreEnv('ADMIN_EMAIL', origEnv.ADMIN_EMAIL);
        restoreEnv('ADMIN_PASSWORD', origEnv.ADMIN_PASSWORD);
        restoreEnv('MENTOR_PASSWORD', origEnv.MENTOR_PASSWORD);
        restoreEnv('AI_API_KEY', origEnv.AI_API_KEY);
    });

    it('exports 10 valid DEMO_USERS with unique lowercase emails, valid usernames, valid avatars, and non-empty DEMO_PASSWORD', () => {
        assert.equal(typeof DEMO_PASSWORD, 'string');
        assert.ok(DEMO_PASSWORD.trim().length >= 8, 'DEMO_PASSWORD should be non-empty');
        assert.ok(Array.isArray(DEMO_USERS));
        assert.equal(DEMO_USERS.length, 10);

        const seenEmails = new Set();
        const seenUsernames = new Set();

        for (const spec of DEMO_USERS) {
            assert.equal(typeof spec.email, 'string');
            assert.equal(spec.email, spec.email.toLowerCase(), `Email must be lowercase: ${spec.email}`);
            assert.ok(spec.email.includes('@'), `Email must contain @: ${spec.email}`);
            assert.equal(seenEmails.has(spec.email), false, `Duplicate email: ${spec.email}`);
            seenEmails.add(spec.email);

            assert.equal(typeof spec.username, 'string');
            assert.match(spec.username, USERNAME_PATTERN, `Invalid username: ${spec.username}`);
            assert.equal(seenUsernames.has(spec.username), false, `Duplicate username: ${spec.username}`);
            seenUsernames.add(spec.username);

            const avatarCheck = validateAvatarValue(spec.avatar);
            assert.equal(avatarCheck.valid, true, `Invalid avatar for ${spec.username}: ${avatarCheck.error}`);
        }
    });

    it('seedDemoData({ skipAI: true }) populates demo users, NPCs, questions, blogs, quizzes, comments, daily challenge, reviews, duels, and drafts against mocked models', async () => {
        process.env.ADMIN_EMAIL = 'admin@codequest.local';
        process.env.ADMIN_PASSWORD = 'AdminPassword@123';
        delete process.env.AI_API_KEY;

        const store = {
            users: [],
            players: [],
            npcs: [],
            questions: [],
            blogs: [],
            comments: [],
            quizzes: [],
            dailyChallenges: [],
            questionStates: [],
            duels: [],
            drafts: [],
        };

        function attachSave(doc, collection) {
            doc.save = async function saveMock() {
                if (!this._id) this._id = new mongoose.Types.ObjectId();
                const idx = collection.findIndex((item) => String(item._id) === String(this._id));
                if (idx >= 0) collection[idx] = this;
                else collection.push(this);
                return this;
            };
            if (typeof doc.markModified !== 'function') {
                doc.markModified = () => {};
            }
            return doc;
        }

        patchMethod(User, 'findOne', (filter) =>
            makeChainableQuery(store.users.find((u) => matchesSimpleFilter(u, filter)) || null)
        );
        patchMethod(User, 'exists', async (filter) => {
            const found = store.users.find((u) => matchesSimpleFilter(u, filter));
            return found ? { _id: found._id } : null;
        });
        patchMethod(User, 'create', async (payload) => {
            const doc = attachSave(
                { _id: new mongoose.Types.ObjectId(), ...payload },
                store.users
            );
            store.users.push(doc);
            return doc;
        });
        patchMethod(User.prototype, 'save', async function userProtoSave() {
            return this;
        });

        patchMethod(Player, 'findOne', (filter) =>
            makeChainableQuery(store.players.find((p) => matchesSimpleFilter(p, filter)) || null)
        );
        patchMethod(Player, 'create', async (payload) => {
            const doc = attachSave(
                { _id: new mongoose.Types.ObjectId(), badges: [], bookmarks: [], ...payload },
                store.players
            );
            store.players.push(doc);
            return doc;
        });
        patchMethod(Player.prototype, 'save', async function playerProtoSave() {
            if (!this._id) this._id = new mongoose.Types.ObjectId();
            const idx = store.players.findIndex((p) => String(p._id) === String(this._id));
            if (idx >= 0) store.players[idx] = this;
            else store.players.push(this);
            return this;
        });

        patchMethod(NPC, 'deleteMany', async () => ({ deletedCount: 0 }));
        patchMethod(NPC, 'findOneAndUpdate', async (filter, update) => {
            const doc = { _id: new mongoose.Types.ObjectId(), ...filter, ...(update.$set || {}) };
            store.npcs.push(doc);
            return doc;
        });

        patchMethod(Question, 'findOne', (filter) =>
            makeChainableQuery(store.questions.find((q) => matchesSimpleFilter(q, filter)) || null)
        );
        patchMethod(Question, 'find', (filter) =>
            makeChainableQuery(store.questions.filter((q) => matchesSimpleFilter(q, filter)))
        );
        patchMethod(Question.prototype, 'save', async function questionProtoSave() {
            if (!this._id) this._id = new mongoose.Types.ObjectId();
            const plain = typeof this.toObject === 'function' ? this.toObject() : { ...this };
            store.questions.push(plain);
            return plain;
        });

        patchMethod(BlogPost, 'findOne', (filter) =>
            makeChainableQuery(store.blogs.find((b) => matchesSimpleFilter(b, filter)) || null)
        );
        patchMethod(BlogPost, 'find', (filter) =>
            makeChainableQuery(store.blogs.filter((b) => matchesSimpleFilter(b, filter)))
        );
        patchMethod(BlogPost, 'findOneAndUpdate', async (filter, update) => {
            const existingIdx = store.blogs.findIndex((b) => matchesSimpleFilter(b, filter));
            const fields = { ...(update.$set || {}) };
            if (existingIdx >= 0) {
                Object.assign(store.blogs[existingIdx], fields);
                return store.blogs[existingIdx];
            }
            const doc = attachSave(
                { _id: new mongoose.Types.ObjectId(), ...filter, ...fields },
                store.blogs
            );
            store.blogs.push(doc);
            return doc;
        });

        patchMethod(BlogComment, 'findOneAndUpdate', async (filter, update) => {
            const doc = {
                _id: new mongoose.Types.ObjectId(),
                ...filter,
                ...(update.$set || {}),
            };
            store.comments.push(doc);
            return doc;
        });

        patchMethod(UserQuiz, 'findOne', (filter) =>
            makeChainableQuery(store.quizzes.find((q) => matchesSimpleFilter(q, filter)) || null)
        );
        patchMethod(UserQuiz, 'findOneAndUpdate', async (filter, update) => {
            const doc = {
                _id: new mongoose.Types.ObjectId(),
                ...filter,
                ...(update.$set || {}),
            };
            store.quizzes.push(doc);
            return doc;
        });

        patchMethod(DailyChallenge, 'findOneAndUpdate', async (filter, update) => {
            const doc = {
                _id: new mongoose.Types.ObjectId(),
                ...filter,
                ...(update.$set || {}),
            };
            store.dailyChallenges.push(doc);
            return doc;
        });

        patchMethod(PlayerQuestionState, 'findOneAndUpdate', async (filter, update) => {
            const doc = {
                _id: new mongoose.Types.ObjectId(),
                ...filter,
                ...(update.$set || {}),
            };
            store.questionStates.push(doc);
            return doc;
        });

        patchMethod(DuelMatch, 'findOneAndUpdate', async (filter, update) => {
            const doc = {
                _id: new mongoose.Types.ObjectId(),
                ...filter,
                ...(update.$set || {}),
            };
            store.duels.push(doc);
            return doc;
        });

        patchMethod(QuestionDraft, 'findOneAndUpdate', async (filter, update) => {
            const doc = {
                _id: new mongoose.Types.ObjectId(),
                ...filter,
                ...(update.$set || {}),
            };
            store.drafts.push(doc);
            return doc;
        });

        const summary = await seedDemoData({ skipAI: true });

        assert.equal(summary.demoUsersUpserted, 10);
        assert.equal(summary.npcs.upserted, 6);
        assert.ok(summary.questions.total >= 200);
        assert.deepEqual(summary.questions.errors, []);
        assert.deepEqual(summary.starterCommunity.errors, []);
        assert.ok(summary.starterCommunity.blogsUpserted >= 1);
        assert.ok(summary.starterCommunity.quizzesUpserted >= 4);
        assert.deepEqual(summary.demoCommunity.errors, []);
        assert.ok(summary.demoCommunity.blogsUpserted >= 4);
        assert.ok(summary.demoCommunity.quizzesUpserted >= 3);
        assert.ok(summary.demoComments.commentsUpserted >= 9);
        assert.equal(summary.dailyChallenge.upserted, true);
        assert.equal(summary.reviewAndBookmarks.alexBookmarks, 3);
        assert.ok(summary.reviewAndBookmarks.statesUpserted >= 16);
        assert.equal(summary.duels.matchesUpserted, 5);
        assert.equal(summary.drafts.draftsUpserted, 3);
        assert.equal(summary.drafts.errors.length, 0);
    });

    it('Question schema configures textSearchLanguage as language_override on the text index', () => {
        const textIndex = Question.schema
            .indexes()
            .find(
                ([fields]) =>
                    fields &&
                    fields.question === 'text' &&
                    fields.topic === 'text' &&
                    fields.explanation === 'text'
            );

        assert.ok(textIndex, 'Expected Question text index on question, topic, and explanation');
        const [, options] = textIndex;
        assert.equal(options.default_language, 'english');
        assert.equal(options.language_override, 'textSearchLanguage');
    });

    it('ensureQuestionTextIndex drops stale text index with default language_override and skips when already configured', async () => {
        const droppedIndexes = [];
        let syncCalls = 0;

        let currentOverride = 'language';
        patchMethod(Question, 'collection', {
            getIndexes: async () => [
                { name: '_id_', key: { _id: 1 } },
                {
                    name: 'question_text_topic_text_explanation_text',
                    key: { _fts: 'text', _ftsx: 1 },
                    language_override: currentOverride,
                },
            ],
            dropIndex: async (name) => {
                droppedIndexes.push(name);
            },
        });
        patchMethod(Question, 'syncIndexes', async () => {
            syncCalls += 1;
        });

        const firstResult = await ensureQuestionTextIndex();
        assert.deepEqual(firstResult, { checked: true, dropped: true, synced: true });
        assert.deepEqual(droppedIndexes, ['question_text_topic_text_explanation_text']);
        assert.equal(syncCalls, 1);

        currentOverride = 'textSearchLanguage';
        const secondResult = await ensureQuestionTextIndex();
        assert.deepEqual(secondResult, { checked: true, dropped: false, synced: false });
        assert.equal(droppedIndexes.length, 1);
        assert.equal(syncCalls, 1);
    });

    it('verifyQuizSubmission accepts a FillInBlank quiz with a 14-char underscore blank marker and still rejects repeated non-underscore character flooding', async () => {
        delete process.env.AI_API_KEY;

        const blankPrompt = `Call event.${'_'.repeat(14)}() inside a submit handler to stop the browser from reloading the page.`;
        const accepted = await verifyQuizSubmission(
            {
                title: 'DOM Event Handling Fill-In Quiz',
                description: 'Practice cancelling default browser actions in JavaScript event listeners.',
                language: 'JavaScript/TypeScript',
                tier: 'Basic',
                difficulty: 'Easy',
                questions: [
                    {
                        type: 'FillInBlank',
                        prompt: blankPrompt,
                        blankAnswer: 'preventDefault',
                        acceptableAnswers: ['preventDefault'],
                        explanation: 'Calling event.preventDefault() cancels the default form submission action.',
                    },
                ],
            },
            { existingDocs: [] }
        );

        assert.equal(accepted.passed, true);
        assert.equal(accepted.status, 'pending_admin');
        assert.deepEqual(accepted.autoCheckReport.checks.safety.reasons, []);

        const flooded = await verifyQuizSubmission(
            {
                title: 'Flooded Prompt Test Quiz',
                description: 'Testing repeated character flooding guard in quiz verification.',
                language: 'JavaScript/TypeScript',
                tier: 'Basic',
                difficulty: 'Easy',
                questions: [
                    {
                        type: 'FillInBlank',
                        prompt: 'Complete the statement with aaaaaaaaaaaa in this test prompt: let value = ___;',
                        blankAnswer: 'foo',
                        acceptableAnswers: ['foo'],
                        explanation: 'This explanation is long enough to satisfy the schema length check.',
                    },
                ],
            },
            { existingDocs: [] }
        );

        assert.equal(flooded.passed, false);
        assert.equal(flooded.status, 'rejected_auto');
        assert.equal(flooded.autoCheckReport.checks.safety.passed, false);
        assert.ok(
            flooded.autoCheckReport.checks.safety.reasons.includes('Repeated character flooding detected')
        );
    });
});

describe('Phase 10 - Render Production CORS & Health Check (server.js & duelServer.js)', () => {
    const origEnv = { ...process.env };

    afterEach(() => {
        restoreEnv('NODE_ENV', origEnv.NODE_ENV);
        restoreEnv('RENDER_EXTERNAL_URL', origEnv.RENDER_EXTERNAL_URL);
        restoreEnv('BASE_URL', origEnv.BASE_URL);
        restoreEnv('CORS_ORIGINS', origEnv.CORS_ORIGINS);
        delete require.cache[SERVER_PATH];
    });

    it('server.js in production allows RENDER_EXTERNAL_URL origin, rejects evil origin, and returns 503 degraded on /health when DB is disconnected', async () => {
        process.env.NODE_ENV = 'production';
        process.env.RENDER_EXTERNAL_URL = 'https://code-quest-demo.onrender.com';
        process.env.BASE_URL = '';
        delete process.env.CORS_ORIGINS;

        delete require.cache[SERVER_PATH];
        const { app } = require('../server');

        assert.notEqual(mongoose.connection.readyState, 1);

        const trustedRes = await request(app)
            .get('/health')
            .set('Origin', 'https://code-quest-demo.onrender.com');

        assert.equal(trustedRes.status, 503);
        assert.equal(trustedRes.body.status, 'degraded');
        assert.equal(trustedRes.body.db, 'disconnected');
        assert.equal(
            trustedRes.headers['access-control-allow-origin'],
            'https://code-quest-demo.onrender.com'
        );

        const evilRes = await request(app)
            .get('/health')
            .set('Origin', 'https://evil.example.com');

        assert.equal(evilRes.status, 503);
        assert.equal(evilRes.headers['access-control-allow-origin'], undefined);
        assert.equal(evilRes.headers['cross-origin-resource-policy'], 'cross-origin');
    });

    it('GET /health sets Cross-Origin-Resource-Policy: cross-origin so external no-cors warmup checks succeed', async () => {
        delete require.cache[SERVER_PATH];
        const { app } = require('../server');

        const res = await request(app).get('/health');
        assert.equal(res.headers['cross-origin-resource-policy'], 'cross-origin');
    });

    it('initDuelServer in production includes RENDER_EXTERNAL_URL in io.engine.opts.cors.origin and rejects untrusted origins', async () => {
        process.env.NODE_ENV = 'production';
        process.env.RENDER_EXTERNAL_URL = 'https://code-quest-demo.onrender.com';
        process.env.BASE_URL = '';
        delete process.env.CORS_ORIGINS;

        const httpServer = http.createServer();
        const io = initDuelServer(httpServer);
        await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));

        try {
            const configuredOrigin = io.engine.opts.cors && io.engine.opts.cors.origin;
            assert.ok(Array.isArray(configuredOrigin), 'Expected cors.origin to be an array');
            assert.ok(
                configuredOrigin.includes('https://code-quest-demo.onrender.com'),
                'Expected cors.origin to include RENDER_EXTERNAL_URL'
            );
            assert.equal(configuredOrigin.includes('https://evil.example.com'), false);

            const trustedEio = await request(httpServer)
                .get('/socket.io/?EIO=4&transport=polling')
                .set('Origin', 'https://code-quest-demo.onrender.com');
            assert.equal(
                trustedEio.headers['access-control-allow-origin'],
                'https://code-quest-demo.onrender.com'
            );

            const evilEio = await request(httpServer)
                .get('/socket.io/?EIO=4&transport=polling')
                .set('Origin', 'https://evil.example.com');
            assert.equal(evilEio.headers['access-control-allow-origin'], undefined);
        } finally {
            await new Promise((resolve) => io.close(resolve));
        }
    });
});

describe('Phase 10 - Package Scripts & Render Config Sanity', () => {
    it('package.json defines engines.node and required scripts (start, migrate:questions, seed:questions, seed:demo)', () => {
        const pkgRaw = fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8');
        const pkg = JSON.parse(pkgRaw);

        assert.ok(pkg.engines && typeof pkg.engines.node === 'string' && pkg.engines.node.length > 0);
        assert.ok(pkg.scripts);
        assert.equal(pkg.scripts.start, 'node server.js');
        assert.equal(pkg.scripts['migrate:questions'], 'node scripts/backfillQuestions.js');
        assert.equal(pkg.scripts['seed:questions'], 'node scripts/seedInitialQuestions.js --questions-only');
        assert.equal(pkg.scripts['seed:demo'], 'node scripts/seedDemoData.js');
    });

    it('render.yaml defines web service with node server.js startCommand and /health healthCheckPath', () => {
        const renderYaml = fs.readFileSync(path.join(ROOT_DIR, 'render.yaml'), 'utf8');
        assert.match(renderYaml, /startCommand:\s*node server\.js/);
        assert.match(renderYaml, /healthCheckPath:\s*\/health/);
        assert.match(renderYaml, /key:\s*NODE_ENV[\s\S]*?value:\s*production/);
    });
});
