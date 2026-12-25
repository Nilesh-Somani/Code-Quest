const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const axios = require('axios');
const bcrypt = require('bcrypt');
const express = require('express');
const jwt = require('jsonwebtoken');
const request = require('supertest');

const Question = require('../models/Question');
const User = require('../models/User');
const Player = require('../models/Player');
const {
    getAIConfig,
    parseJSONSafely,
    generateStructuredJSONDetailed,
} = require('../services/ai/aiClient');
const {
    generateQuestionBatch,
    normalizeAICandidate,
} = require('../services/questions/aiQuestionGenerator');
const {
    ensureDefaultAdmin,
    getDefaultAdminConfig,
} = require('../services/auth/ensureDefaultAdmin');
const authRouter = require('../routes/auth');
const adminRouter = require('../routes/admin');

function restoreEnvVar(key, origValue) {
    if (origValue === undefined) {
        delete process.env[key];
    } else {
        process.env[key] = origValue;
    }
}

describe('Phase 4 - aiClient fixes', () => {
    const origEnv = { ...process.env };
    const origPost = axios.post;

    afterEach(() => {
        axios.post = origPost;
        restoreEnvVar('AI_API_KEY', origEnv.AI_API_KEY);
        restoreEnvVar('AI_PROVIDER', origEnv.AI_PROVIDER);
        restoreEnvVar('AI_MODEL', origEnv.AI_MODEL);
    });

    it('filters Gemini thought: true parts and sends maxOutputTokens: 8192', async () => {
        process.env.AI_API_KEY = 'gemini-test-key';
        process.env.AI_PROVIDER = 'gemini';
        delete process.env.AI_MODEL;

        let capturedUrl = '';
        let capturedPayload = null;
        axios.post = async (url, payload) => {
            capturedUrl = url;
            capturedPayload = payload;
            return {
                data: {
                    candidates: [
                        {
                            content: {
                                parts: [
                                    { thought: true, text: 'Let me think step by step... {bad json' },
                                    { text: '[{"question": "What is 1+1?"}]' },
                                ],
                            },
                        },
                    ],
                },
            };
        };

        const res = await generateStructuredJSONDetailed({
            systemPrompt: 'sys',
            userPrompt: 'usr',
            temperature: 0.3,
        });

        assert.match(capturedUrl, /gemini-3\.5-flash-lite:generateContent/);
        assert.equal(capturedPayload.generationConfig.maxOutputTokens, 8192);
        assert.equal(capturedPayload.generationConfig.thinkingConfig, undefined);
        assert.equal(res.error, null);
        assert.equal(res.status, 200);
        assert.deepEqual(res.data, [{ question: 'What is 1+1?' }]);
    });

    it('parseJSONSafely extracts fenced JSON surrounded by prose', () => {
        const raw = [
            'Sure! Here are the generated challenges you requested:',
            '',
            '```json',
            '[{"question": "Print hello", "correctIndex": 0}]',
            '```',
            '',
            'Let me know if you need [more] details!',
        ].join('\n');

        assert.deepEqual(parseJSONSafely(raw), [{ question: 'Print hello', correctIndex: 0 }]);
    });

    it('supports anthropic provider via /v1/messages', async () => {
        process.env.AI_API_KEY = 'anthropic-test-key';
        process.env.AI_PROVIDER = 'anthropic';
        delete process.env.AI_MODEL;

        assert.deepEqual(getAIConfig(), {
            provider: 'anthropic',
            model: 'claude-3-5-haiku-latest',
        });

        let capturedUrl = '';
        let capturedBody = null;
        let capturedHeaders = null;

        axios.post = async (url, body, config) => {
            capturedUrl = url;
            capturedBody = body;
            capturedHeaders = config.headers;
            return {
                data: {
                    content: [
                        { type: 'text', text: 'Here is the JSON:\n```json\n{"ok": true}\n```' },
                    ],
                },
            };
        };

        const res = await generateStructuredJSONDetailed({
            systemPrompt: 'Return JSON',
            userPrompt: 'Give ok',
        });

        assert.equal(capturedUrl, 'https://api.anthropic.com/v1/messages');
        assert.equal(capturedHeaders['x-api-key'], 'anthropic-test-key');
        assert.equal(capturedHeaders['anthropic-version'], '2023-06-01');
        assert.equal(capturedBody.max_tokens, 4096);
        assert.equal(capturedBody.system, 'Return JSON');
        assert.deepEqual(res.data, { ok: true });
        assert.equal(res.error, null);
    });

    it('generateStructuredJSONDetailed surfaces HTTP 404/401 errors instead of silent null', async () => {
        process.env.AI_API_KEY = 'bad-key';
        process.env.AI_PROVIDER = 'gemini';
        process.env.AI_MODEL = 'gemini-2.5-flash';

        axios.post = async () => {
            const err = new Error('Request failed with status code 404');
            err.response = {
                status: 404,
                data: {
                    error: {
                        message: 'models/gemini-2.5-flash is not found',
                    },
                },
            };
            throw err;
        };

        const res404 = await generateStructuredJSONDetailed({ userPrompt: 'test' });
        assert.equal(res404.data, null);
        assert.equal(res404.status, 404);
        assert.match(res404.error, /models\/gemini-2\.5-flash is not found/);

        axios.post = async () => {
            const err = new Error('Request failed with status code 401');
            err.response = {
                status: 401,
                data: { error: { message: 'Invalid API key provided' } },
            };
            throw err;
        };

        const res401 = await generateStructuredJSONDetailed({ userPrompt: 'test' });
        assert.equal(res401.data, null);
        assert.equal(res401.status, 401);
        assert.match(res401.error, /Invalid API key provided/);
    });
});

describe('Phase 4 - aiQuestionGenerator normalization, single-call batch & errors', () => {
    const origEnv = { ...process.env };
    const origPost = axios.post;
    const origFindOne = Question.findOne;
    const origFind = Question.find;
    const origSave = Question.prototype.save;

    afterEach(() => {
        axios.post = origPost;
        Question.findOne = origFindOne;
        Question.find = origFind;
        Question.prototype.save = origSave;
        restoreEnvVar('AI_API_KEY', origEnv.AI_API_KEY);
        restoreEnvVar('AI_PROVIDER', origEnv.AI_PROVIDER);
        restoreEnvVar('AI_MODEL', origEnv.AI_MODEL);
    });

    it('normalizeAICandidate normalizes Puzzle, FillInBlank, FindTheBug, and MCQ shapes', () => {
        const puzzle = normalizeAICandidate(
            {
                story: 'Order lines.',
                puzzleText: 'def add(a, b):\r\n\r\n    c = a + b\r\n    return c\r\n',
                explanation: 'Adds a and b.',
            },
            { language: 'Python', tier: 'Basic', difficulty: 'Easy', type: 'Puzzle' }
        );
        assert.deepEqual(puzzle.puzzleText, ['def add(a, b):', '    c = a + b', '    return c']);
        assert.equal(puzzle.question, 'Arrange the code lines in the correct order.');

        const blank = normalizeAICandidate(
            {
                story: 'Fill in.',
                question: 'Use [blank] to iterate in Python.',
                codeBlock: ['for i in ____(5):', '    print(i)', ''],
                blankAnswer: ' range ',
                acceptableAnswers: [' range ', ''],
                explanation: 'range generates numbers.',
            },
            { language: 'Python', tier: 'Basic', difficulty: 'Easy', type: 'FillInBlank' }
        );
        assert.equal(blank.question, 'Use _____ to iterate in Python.');
        assert.equal(blank.codeBlock, 'for i in _____(5):\n    print(i)');
        assert.equal(blank.blankAnswer, 'range');
        assert.deepEqual(blank.acceptableAnswers, ['range']);

        const blankOneChar = normalizeAICandidate(
            {
                story: 'Fill in.',
                question: 'Use [blank] for bitwise AND.',
                codeBlock: 'const mask = a ___ b;',
                blankAnswer: ' & ',
                explanation: 'Bitwise AND uses &.',
            },
            { language: 'JavaScript/TypeScript', tier: 'Basic', difficulty: 'Easy', type: 'FillInBlank' }
        );
        assert.equal(blankOneChar.question, 'Use _ for bitwise AND.');
        assert.equal(blankOneChar.codeBlock, 'const mask = a _ b;');
        assert.equal(blankOneChar.blankAnswer, '&');

        const blankSixteenChar = normalizeAICandidate(
            {
                story: 'Fill in.',
                question: 'Attach a listener using [blank].',
                codeBlock: 'btn.___("click", handler);',
                blankAnswer: 'addEventListener',
                explanation: 'addEventListener attaches an event handler.',
            },
            { language: 'Web', tier: 'Basic', difficulty: 'Medium', type: 'FillInBlank' }
        );
        assert.equal(blankSixteenChar.question, 'Attach a listener using ________________.');
        assert.equal(blankSixteenChar.codeBlock, 'btn.________________("click", handler);');
        assert.equal(blankSixteenChar.blankAnswer, 'addEventListener');

        const mcq = normalizeAICandidate(
            {
                story: 'Pick right.',
                question: 'Which keyword defines a function?',
                options: [' func ', ' def ', ' fn ', ' fun '],
                correctAnswer: 'DEF',
                explanation: 'def defines a function.',
            },
            { language: 'Python', tier: 'Basic', difficulty: 'Easy', type: 'MCQ' }
        );
        assert.deepEqual(mcq.options, ['func', 'def', 'fn', 'fun']);
        assert.equal(mcq.correctIndex, 1);

        const bug = normalizeAICandidate(
            {
                story: 'Spot bug.',
                question: 'Which line fails?',
                codeBlock: 'x = 1\ny = 0\nprint(x / y)\n\n',
                buggyLineIndex: '2',
                explanation: 'Division by zero.',
            },
            { language: 'Python', tier: 'Basic', difficulty: 'Easy', type: 'FindTheBug' }
        );
        assert.equal(bug.buggyLineIndex, 2);
        assert.equal(bug.codeBlock, 'x = 1\ny = 0\nprint(x / y)');
    });

    it('generateQuestionBatch calls axios.post ONLY ONCE for a batch of 3 questions and reports rejectionReasons', async () => {
        process.env.AI_API_KEY = 'mock-key';
        process.env.AI_PROVIDER = 'gemini';
        process.env.AI_MODEL = 'gemini-3.5-flash-lite';

        let postCalls = 0;
        axios.post = async () => {
            postCalls += 1;
            return {
                data: {
                    candidates: [
                        {
                            content: {
                                parts: [
                                    {
                                        text: JSON.stringify({
                                            questions: [
                                                {
                                                    story: 'First RPG challenge.',
                                                    question: 'What does len([1,2]) return?',
                                                    options: ['1', '2', '3', 'Error'],
                                                    correctIndex: '1',
                                                    explanation: 'Two elements.',
                                                },
                                                {
                                                    story: 'Second RPG challenge.',
                                                    question: 'What is type(3.14)?',
                                                    options: ['int', 'float', 'str', 'bool'],
                                                    correctAnswer: 'float',
                                                    explanation: '3.14 is a float.',
                                                },
                                                {
                                                    story: 'Invalid third challenge.',
                                                    question: 'Duplicate options test?',
                                                    options: ['a', 'a', 'b', 'c'],
                                                    correctIndex: 0,
                                                    explanation: 'Should fail validation.',
                                                },
                                            ],
                                        }),
                                    },
                                ],
                            },
                        },
                    ],
                },
            };
        };

        Question.findOne = () => ({
            select: () => ({
                lean: async () => null,
            }),
        });
        Question.find = () => ({
            select: () => ({
                limit: () => ({
                    lean: async () => [],
                }),
            }),
        });
        Question.prototype.save = async function mockSave() {
            return this;
        };

        const result = await generateQuestionBatch({
            language: 'Python',
            tier: 'Basic',
            difficulty: 'Easy',
            topic: 'Fundamentals',
            type: 'MCQ',
            count: 3,
        });

        assert.equal(postCalls, 1);
        assert.equal(result.requested, 3);
        assert.equal(result.inserted, 2);
        assert.equal(result.rejected, 1);
        assert.equal(result.error, null);
        assert.equal(result.rejectionReasons.length, 1);
        assert.equal(result.rejectionReasons[0].index, 2);
        assert.match(result.rejectionReasons[0].reason, /distinct/i);
    });

    it('generateQuestionBatch reports provider error when AI call fails', async () => {
        process.env.AI_API_KEY = 'mock-key';
        process.env.AI_PROVIDER = 'gemini';

        axios.post = async () => {
            const err = new Error('Forbidden');
            err.response = {
                status: 403,
                data: { error: { message: 'API key forbidden' } },
            };
            throw err;
        };

        const result = await generateQuestionBatch({
            language: 'Python',
            tier: 'Basic',
            difficulty: 'Easy',
            type: 'MCQ',
            count: 3,
        });

        assert.equal(result.inserted, 0);
        assert.equal(result.error, 'API key forbidden');
    });
});

describe('Phase 4 - ensureDefaultAdmin', () => {
    const origEnv = { ...process.env };

    afterEach(() => {
        restoreEnvVar('ADMIN_EMAIL', origEnv.ADMIN_EMAIL);
        restoreEnvVar('ADMIN_PASSWORD', origEnv.ADMIN_PASSWORD);
        restoreEnvVar('ADMIN_USERNAME', origEnv.ADMIN_USERNAME);
        restoreEnvVar('ADMIN_DISPLAY_NAME', origEnv.ADMIN_DISPLAY_NAME);
        restoreEnvVar('ADMIN_RESET_PASSWORD', origEnv.ADMIN_RESET_PASSWORD);
    });

    function createInMemoryModels(initialUsers = [], initialPlayers = []) {
        const users = initialUsers.map((u) => ({ ...u }));
        const players = initialPlayers.map((p) => ({ ...p }));
        let idCounter = 1;

        const UserModel = {
            async findOne({ email }) {
                const found = users.find((u) => u.email === email);
                if (!found) return null;
                return {
                    ...found,
                    async save() {
                        const idx = users.findIndex((u) => u._id === this._id);
                        if (idx !== -1) users[idx] = { ...this };
                        return this;
                    },
                };
            },
            async exists({ username }) {
                return users.some((u) => u.username === username);
            },
            async create(doc) {
                const created = { _id: `u_${idCounter++}`, ...doc };
                users.push(created);
                return created;
            },
        };

        const PlayerModel = {
            async findOne(query) {
                const conds = query.$or || [query];
                const found = players.find((p) =>
                    conds.some(
                        (c) =>
                            (c.userId && p.userId === c.userId) ||
                            (c.email && p.email === c.email)
                    )
                );
                if (!found) return null;
                return {
                    ...found,
                    async save() {
                        const idx = players.findIndex((p) => p._id === this._id);
                        if (idx !== -1) players[idx] = { ...this };
                        return this;
                    },
                };
            },
            async create(doc) {
                const created = { _id: `p_${idCounter++}`, ...doc };
                players.push(created);
                return created;
            },
        };

        return { UserModel, PlayerModel, users, players };
    }

    it('creates default admin and linked player when missing', async () => {
        delete process.env.ADMIN_EMAIL;
        delete process.env.ADMIN_PASSWORD;
        delete process.env.ADMIN_USERNAME;

        const { UserModel, PlayerModel, users, players } = createInMemoryModels();
        const cfg = getDefaultAdminConfig();
        assert.equal(cfg.email, 'admin@codequest.local');
        assert.equal(cfg.username, 'admin');

        const res = await ensureDefaultAdmin({ UserModel, PlayerModel });
        assert.deepEqual(res, {
            action: 'created',
            email: 'admin@codequest.local',
            username: 'admin',
            role: 'admin',
        });
        assert.equal(users.length, 1);
        assert.equal(users[0].role, 'admin');
        assert.equal(await bcrypt.compare('Admin@12345', users[0].password), true);
        assert.equal(players.length, 1);
        assert.equal(players[0].userId, users[0]._id);
    });

    it('promotes existing user to admin without overwriting password', async () => {
        process.env.ADMIN_EMAIL = 'admin@codequest.local';
        process.env.ADMIN_PASSWORD = 'NewAdminPassword';
        delete process.env.ADMIN_RESET_PASSWORD;

        const originalHash = await bcrypt.hash('ExistingUserPass123', 10);
        const { UserModel, PlayerModel, users, players } = createInMemoryModels([
            {
                _id: 'u_existing',
                email: 'admin@codequest.local',
                username: 'admin',
                displayName: 'Existing User',
                password: originalHash,
                role: 'user',
            },
        ]);

        const res = await ensureDefaultAdmin({ UserModel, PlayerModel });
        assert.equal(res.action, 'promoted');
        assert.equal(users[0].role, 'admin');
        assert.equal(users[0].password, originalHash);
        assert.equal(players.length, 1);
        assert.equal(players[0].userId, 'u_existing');
    });

    it('returns unchanged when user is already admin', async () => {
        delete process.env.ADMIN_EMAIL;
        const hash = await bcrypt.hash('Admin@12345', 10);
        const { UserModel, PlayerModel } = createInMemoryModels(
            [
                {
                    _id: 'u_admin',
                    email: 'admin@codequest.local',
                    username: 'admin',
                    password: hash,
                    role: 'admin',
                },
            ],
            [
                {
                    _id: 'p_admin',
                    email: 'admin@codequest.local',
                    userId: 'u_admin',
                },
            ]
        );

        const res = await ensureDefaultAdmin({ UserModel, PlayerModel });
        assert.deepEqual(res, {
            action: 'unchanged',
            email: 'admin@codequest.local',
            username: 'admin',
            role: 'admin',
        });
    });
});

describe('Phase 4 - Auth HUD payload & Admin AI generate status codes', () => {
    const origEnv = { ...process.env };
    const origUserFindOne = User.findOne;
    const origUserCreate = User.create;
    const origUserExists = User.exists;
    const origPlayerFindOne = Player.findOne;
    const origPlayerCreate = Player.create;
    const origAxiosPost = axios.post;

    afterEach(() => {
        User.findOne = origUserFindOne;
        User.create = origUserCreate;
        User.exists = origUserExists;
        Player.findOne = origPlayerFindOne;
        Player.create = origPlayerCreate;
        axios.post = origAxiosPost;
        restoreEnvVar('JWT_SECRET', origEnv.JWT_SECRET);
        restoreEnvVar('AI_API_KEY', origEnv.AI_API_KEY);
        restoreEnvVar('AI_PROVIDER', origEnv.AI_PROVIDER);
        restoreEnvVar('AI_MODEL', origEnv.AI_MODEL);
    });

    it('returns full HUD fields on /api/auth/register and /api/auth/login', async () => {
        process.env.JWT_SECRET = 'test-jwt-secret';
        const hashedPassword = await bcrypt.hash('SecretPass1', 10);

        const app = express();
        app.use(express.json());
        app.use('/api/auth', authRouter);

        User.findOne = async () => null;
        User.exists = async () => false;
        User.create = async (doc) => ({ _id: 'u_reg', ...doc });
        Player.findOne = async () => null;
        Player.create = async (doc) => ({
            _id: 'p_reg',
            ...doc,
            xp: 0,
            weeklyXp: 0,
            rankTitle: 'Apprentice Coder',
            hearts: 5,
            maxHearts: 5,
            streakCount: 0,
            longestStreak: 0,
        });

        const regRes = await request(app).post('/api/auth/register').send({
            email: 'player@example.com',
            password: 'SecretPass1',
            username: 'player_one',
        });
        assert.equal(regRes.status, 201);
        assert.equal(regRes.body.user.xp, 0);
        assert.equal(regRes.body.user.hearts, 5);
        assert.equal(regRes.body.user.maxHearts, 5);
        assert.equal(regRes.body.user.rankTitle, 'Apprentice Coder');
        assert.equal(regRes.body.user.streakCount, 0);
        assert.equal(regRes.body.user.longestStreak, 0);

        User.findOne = async () => ({
            _id: 'u_reg',
            email: 'player@example.com',
            username: 'player_one',
            displayName: 'Player One',
            password: hashedPassword,
            role: 'user',
            theme: 'dark',
            avatar: 'wizard',
            bio: 'Hello world',
        });
        Player.findOne = async () => ({
            _id: 'p_reg',
            userId: 'u_reg',
            email: 'player@example.com',
            xp: 350,
            weeklyXp: 120,
            rankTitle: 'Syntax Ranger',
            hearts: 4,
            maxHearts: 5,
            streakCount: 6,
            longestStreak: 9,
        });

        const loginRes = await request(app).post('/api/auth/login').send({
            identifier: 'player_one',
            password: 'SecretPass1',
        });
        assert.equal(loginRes.status, 200);
        assert.equal(loginRes.body.user.xp, 350);
        assert.equal(loginRes.body.user.weeklyXp, 120);
        assert.equal(loginRes.body.user.rankTitle, 'Syntax Ranger');
        assert.equal(loginRes.body.user.hearts, 4);
        assert.equal(loginRes.body.user.streakCount, 6);
        assert.equal(loginRes.body.user.longestStreak, 9);
        assert.equal(loginRes.body.user.bio, 'Hello world');
    });

    it('returns 400 when AI_API_KEY is missing and 502 when AI provider errors with 0 inserted', async () => {
        process.env.JWT_SECRET = 'test-jwt-secret';
        const adminToken = jwt.sign(
            { id: 'admin_1', email: 'admin@codequest.local', username: 'admin', role: 'admin' },
            process.env.JWT_SECRET
        );

        const app = express();
        app.use(express.json());
        app.use('/api/admin', adminRouter);

        delete process.env.AI_API_KEY;
        const skippedRes = await request(app)
            .post('/api/admin/questions/generate')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ language: 'Python', tier: 'Basic', difficulty: 'Easy', type: 'MCQ', count: 3 });

        assert.equal(skippedRes.status, 400);
        assert.match(skippedRes.body.message, /AI_API_KEY/);

        process.env.AI_API_KEY = 'bad-key';
        process.env.AI_PROVIDER = 'gemini';
        axios.post = async () => {
            const err = new Error('Not found');
            err.response = {
                status: 404,
                data: { error: { message: 'Model not available' } },
            };
            throw err;
        };

        const errRes = await request(app)
            .post('/api/admin/questions/generate')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ language: 'Python', tier: 'Basic', difficulty: 'Easy', type: 'MCQ', count: 3 });

        assert.equal(errRes.status, 502);
        assert.match(errRes.body.message, /Model not available/);
    });
});
