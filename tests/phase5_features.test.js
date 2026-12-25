const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const axios = require('axios');
const express = require('express');
const jwt = require('jsonwebtoken');
const request = require('supertest');

const Question = require('../models/Question');
const QuestionDraft = require('../models/QuestionDraft');
const Player = require('../models/Player');
const PlayerQuestionState = require('../models/PlayerQuestionState');
const DuelMatch = require('../models/DuelMatch');

const { scanCode, MAX_CODE_LENGTH } = require('../services/sandbox/threatScanner');
const { runCodeChallenge, stripSimpleTypeScript } = require('../services/sandbox/codeRunner');
const {
    validateQuestionStructure,
    computeContentHash,
} = require('../services/questions/dedupAndLevelCheck');
const {
    sanitizeQuestionForClient,
    evaluateAnswerAsync,
} = require('../services/questions/questionPoolService');
const {
    computeDuelPoints,
    resolveDuelWinner,
    parseCookieToken,
    generateRoomCode,
    selectBotAnswer,
    getDuelStats,
} = require('../services/duels/duelServer');

const adminRouter = require('../routes/admin');
const gameRouter = require('../routes/game');
const duelsRouter = require('../routes/duels');
const { createServer } = require('../server');

function restoreEnv(key, val) {
    if (val === undefined) delete process.env[key];
    else process.env[key] = val;
}

describe('Phase 5 - threatScanner', () => {
    it('rejects empty code and oversized payloads (> 8192 chars)', () => {
        assert.equal(scanCode('', 'Python').safe, false);
        assert.equal(scanCode('   \n  ', 'JavaScript/TypeScript').safe, false);
        const huge = 'x = 1\n'.repeat(Math.ceil((MAX_CODE_LENGTH + 50) / 6));
        const res = scanCode(huge, 'Python');
        assert.equal(res.safe, false);
        assert.match(res.blockedReason, /8192/);
    });

    it('blocks dangerous JS/TS server-escape patterns while allowing clean code', () => {
        const threats = [
            "const fs = require('fs'); fs.readFileSync('/etc/passwd');",
            'process.exit(1);',
            'eval("2+2");',
            '({}).constructor.constructor("return process")();',
            'import("child_process");',
            'fetch("https://evil.example");',
            'const x = {}; x.__proto__.polluted = true;',
            'globalThis.process.env;',
        ];
        for (const snippet of threats) {
            const res = scanCode(snippet, 'JavaScript/TypeScript');
            assert.equal(res.safe, false, `Expected threat to be blocked: ${snippet}`);
            assert.ok(res.blockedReason);
        }

        const clean =
            'function reverseWords(str) {\n  return str.trim().split(/\\s+/).reverse().join(" ");\n}';
        assert.deepEqual(scanCode(clean, 'JavaScript/TypeScript'), {
            safe: true,
            blockedReason: null,
        });
    });

    it('blocks dangerous Python, C/C++, and Java patterns while allowing clean code', () => {
        const pyThreats = [
            'import os\nos.system("ls")',
            'from subprocess import Popen',
            'open("/etc/passwd").read()',
            'eval("1+1")',
            '().__class__.__bases__[0].__subclasses__()',
            '__import__("os")',
        ];
        for (const snippet of pyThreats) {
            assert.equal(scanCode(snippet, 'Python').safe, false, `Python threat: ${snippet}`);
        }
        assert.equal(
            scanCode('def sum_even(nums):\n    return sum(n for n in nums if n % 2 == 0)', 'Python').safe,
            true
        );

        assert.equal(scanCode('int main(){ system("rm -rf /"); }', 'C/C++').safe, false);
        assert.equal(scanCode('#include <unistd.h>\nint main(){ return 0; }', 'C/C++').safe, false);
        assert.equal(scanCode('int add(int a, int b) { return a + b; }', 'C/C++').safe, true);

        assert.equal(scanCode('Runtime.getRuntime().exec("whoami");', 'Java').safe, false);
        assert.equal(scanCode('System.exit(0);', 'Java').safe, false);
        assert.equal(scanCode('class Sol { int add(int a, int b) { return a + b; } }', 'Java').safe, true);
    });
});

describe('Phase 5 - codeRunner sandbox execution', () => {
    const origPiston = process.env.PISTON_API_URL;
    const sampleJsTests = [
        { input: ['hello world'], expected: 'world hello', description: 'two words', isHidden: false },
        { input: ['alpha beta gamma'], expected: 'gamma beta alpha', description: 'three words', isHidden: true },
    ];
    const samplePyTests = [
        { input: [[1, 2, 3, 4]], expected: 6, description: 'mixed', isHidden: false },
        { input: [[-2, 0, 5]], expected: -2, description: 'negatives', isHidden: true },
    ];

    afterEach(() => {
        restoreEnv('PISTON_API_URL', origPiston);
    });

    it('runs valid JS and simple TypeScript solutions and masks hidden tests', async () => {
        delete process.env.PISTON_API_URL;

        const tsSolution = `
function reverseWords(str: string): string {
    console.log("debug:", str);
    return str.trim().split(/\\s+/).reverse().join(" ");
}`;
        const stripped = stripSimpleTypeScript(tsSolution);
        assert.equal(stripped.includes(': string'), false);

        const res = await runCodeChallenge({
            code: tsSolution,
            language: 'JavaScript/TypeScript',
            functionName: 'reverseWords',
            testCases: sampleJsTests,
            maskHidden: true,
        });

        assert.equal(res.ok, true);
        assert.equal(res.blocked, false);
        assert.equal(res.passedCount, 2);
        assert.equal(res.totalCount, 2);
        assert.equal(res.allPassed, true);
        assert.match(res.stdout, /debug: hello world/);

        assert.deepEqual(res.results[0].input, ['hello world']);
        assert.equal(res.results[0].expected, 'world hello');
        assert.equal(res.results[0].actual, 'world hello');

        assert.equal(res.results[1].isHidden, true);
        assert.equal(res.results[1].passed, true);
        assert.equal(res.results[1].input, undefined);
        assert.equal(res.results[1].expected, undefined);
        assert.equal(res.results[1].actual, undefined);
    });

    it('fails wrong JS solution, catches syntax error, rejects threat code, and terminates infinite loops', async () => {
        delete process.env.PISTON_API_URL;

        const wrongRes = await runCodeChallenge({
            code: 'function reverseWords(str) { return str; }',
            language: 'JavaScript/TypeScript',
            functionName: 'reverseWords',
            testCases: sampleJsTests,
        });
        assert.equal(wrongRes.ok, true);
        assert.equal(wrongRes.allPassed, false);
        assert.equal(wrongRes.passedCount, 0);

        const syntaxRes = await runCodeChallenge({
            code: 'function reverseWords(str) { return ( ; }',
            language: 'JavaScript/TypeScript',
            functionName: 'reverseWords',
            testCases: sampleJsTests,
        });
        assert.equal(syntaxRes.ok, false);
        assert.ok(syntaxRes.error);

        const threatRes = await runCodeChallenge({
            code: "const fs = require('fs'); function reverseWords(s){ return s; }",
            language: 'JavaScript/TypeScript',
            functionName: 'reverseWords',
            testCases: sampleJsTests,
        });
        assert.equal(threatRes.ok, false);
        assert.equal(threatRes.blocked, true);
        assert.ok(threatRes.blockedReason);

        const loopRes = await runCodeChallenge({
            code: 'function reverseWords(s) { while (true) {} }',
            language: 'JavaScript/TypeScript',
            functionName: 'reverseWords',
            testCases: sampleJsTests,
            timeLimitMs: 350,
        });
        assert.equal(loopRes.ok, false);
        assert.equal(loopRes.allPassed, false);
        assert.ok(loopRes.error);
    });

    it('runs Python solutions via isolated python -I sandbox and blocks AST/timeout abuse', async () => {
        delete process.env.PISTON_API_URL;

        const pyGood = await runCodeChallenge({
            code: 'def sum_even(nums):\n    print("checking", len(nums))\n    return sum(n for n in nums if n % 2 == 0)\n',
            language: 'Python',
            functionName: 'sum_even',
            testCases: samplePyTests,
            maskHidden: true,
        });
        assert.equal(pyGood.ok, true);
        assert.equal(pyGood.passedCount, 2);
        assert.equal(pyGood.allPassed, true);
        assert.match(pyGood.stdout, /checking 4/);
        assert.equal(pyGood.results[1].input, undefined);

        const pyWrong = await runCodeChallenge({
            code: 'def sum_even(nums):\n    return sum(nums)\n',
            language: 'Python',
            functionName: 'sum_even',
            testCases: samplePyTests,
        });
        assert.equal(pyWrong.ok, true);
        assert.equal(pyWrong.allPassed, false);
        assert.equal(pyWrong.passedCount, 0);

        const pyAstBlocked = await runCodeChallenge({
            code: 'import math\ndef sum_even(nums):\n    return math.floor(1.5)\n',
            language: 'Python',
            functionName: 'sum_even',
            testCases: samplePyTests,
        });
        assert.equal(pyAstBlocked.ok, false);
        assert.match(pyAstBlocked.error, /Imports are not allowed/i);

        const pyTimeout = await runCodeChallenge({
            code: 'def sum_even(nums):\n    while True:\n        pass\n',
            language: 'Python',
            functionName: 'sum_even',
            testCases: samplePyTests,
            timeLimitMs: 400,
        });
        assert.equal(pyTimeout.ok, false);
        assert.match(pyTimeout.error, /timed out/i);
    });

    it('returns clear error for compiled languages when PISTON_API_URL is unset', async () => {
        delete process.env.PISTON_API_URL;
        const res = await runCodeChallenge({
            code: 'class Main { static int add(int a, int b) { return a + b; } }',
            language: 'Java',
            functionName: 'add',
            testCases: [{ input: [1, 2], expected: 3 }],
        });
        assert.equal(res.ok, false);
        assert.match(res.error, /PISTON_API_URL/);
    });

    it('sanitizes CodeChallenge without leaking hidden tests and evaluates via POST /api/game/run-code', async () => {
        const challenge = {
            _id: '507f1f77bcf86cd799439021',
            type: 'CodeChallenge',
            language: 'Python',
            tier: 'Basic',
            difficulty: 'Easy',
            topic: 'Data Structures',
            story: 'Sum even integers.',
            question: 'Write sum_even(nums).',
            starterCode: 'def sum_even(nums):\n    pass\n',
            functionName: 'sum_even',
            testCases: samplePyTests,
            timeLimitMs: 2000,
            explanation: 'Use n % 2 == 0.',
        };

        assert.equal(validateQuestionStructure(challenge).valid, true);

        const sanitized = sanitizeQuestionForClient(challenge);
        assert.equal(sanitized.testCases, undefined);
        assert.equal(sanitized.sampleTests.length, 1);
        assert.equal(sanitized.sampleTests[0].description, 'mixed');
        assert.equal(sanitized.functionName, 'sum_even');

        const evalPass = await evaluateAnswerAsync(challenge, {
            code: 'def sum_even(nums):\n    return sum(n for n in nums if n % 2 == 0)',
        });
        assert.equal(evalPass.correct, true);
        assert.equal(evalPass.codeRunResult.passedCount, 2);
        assert.equal(evalPass.codeRunResult.results[1].expected, undefined);

        // Route test for POST /api/game/run-code
        const prevSecret = process.env.JWT_SECRET;
        process.env.JWT_SECRET = 'phase5-game-secret';
        const origFindById = Question.findById;

        try {
            Question.findById = () => ({
                lean: async () => challenge,
            });

            const app = express();
            app.use(express.json());
            app.use('/api/game', gameRouter);

            const token = jwt.sign(
                { id: '507f1f77bcf86cd799439011', email: 'player@test.local', role: 'user' },
                process.env.JWT_SECRET
            );

            const res = await request(app)
                .post('/api/game/run-code')
                .set('Authorization', `Bearer ${token}`)
                .send({
                    questionId: '507f1f77bcf86cd799439021',
                    code: 'def sum_even(nums):\n    return sum(n for n in nums if n % 2 == 0)',
                });

            assert.equal(res.status, 200);
            assert.equal(res.body.ok, true);
            assert.equal(res.body.totalCount, 1); // ONLY non-hidden sample tests
            assert.equal(res.body.passedCount, 1);
            assert.equal(res.body.allPassed, true);
        } finally {
            Question.findById = origFindById;
            restoreEnv('JWT_SECRET', prevSecret);
        }
    });
});

describe('Phase 5 - QuestionDraft Staging & Admin Questions CRUD', () => {
    const origEnv = { ...process.env };
    const origAxiosPost = axios.post;
    const origQFindOne = Question.findOne;
    const origQFind = Question.find;
    const origQFindById = Question.findById;
    const origQFindByIdAndDelete = Question.findByIdAndDelete;
    const origQCount = Question.countDocuments;
    const origQSave = Question.prototype.save;
    const origDFindOne = QuestionDraft.findOne;
    const origDFind = QuestionDraft.find;
    const origDFindById = QuestionDraft.findById;
    const origDFindByIdAndDelete = QuestionDraft.findByIdAndDelete;
    const origDCount = QuestionDraft.countDocuments;
    const origDUpdateMany = QuestionDraft.updateMany;
    const origDSave = QuestionDraft.prototype.save;
    const origPQSDeleteMany = PlayerQuestionState.deleteMany;

    afterEach(() => {
        axios.post = origAxiosPost;
        Question.findOne = origQFindOne;
        Question.find = origQFind;
        Question.findById = origQFindById;
        Question.findByIdAndDelete = origQFindByIdAndDelete;
        Question.countDocuments = origQCount;
        Question.prototype.save = origQSave;
        QuestionDraft.findOne = origDFindOne;
        QuestionDraft.find = origDFind;
        QuestionDraft.findById = origDFindById;
        QuestionDraft.findByIdAndDelete = origDFindByIdAndDelete;
        QuestionDraft.countDocuments = origDCount;
        QuestionDraft.updateMany = origDUpdateMany;
        QuestionDraft.prototype.save = origDSave;
        PlayerQuestionState.deleteMany = origPQSDeleteMany;
        restoreEnv('JWT_SECRET', origEnv.JWT_SECRET);
        restoreEnv('AI_API_KEY', origEnv.AI_API_KEY);
        restoreEnv('AI_PROVIDER', origEnv.AI_PROVIDER);
    });

    it('stages AI-generated questions into QuestionDraft without inserting into Question, then approves & CRUDs', async () => {
        process.env.JWT_SECRET = 'phase5-admin-secret';
        process.env.AI_API_KEY = 'mock-key';
        process.env.AI_PROVIDER = 'gemini';

        const adminToken = jwt.sign(
            { id: '507f1f77bcf86cd799439099', email: 'admin@test.local', role: 'admin' },
            process.env.JWT_SECRET
        );
        const userToken = jwt.sign(
            { id: '507f1f77bcf86cd799439088', email: 'user@test.local', role: 'user' },
            process.env.JWT_SECRET
        );

        const app = express();
        app.use(express.json());
        app.use('/api/admin', adminRouter);

        const draftStore = [];
        const questionStore = [];
        let idSeq = 1;
        const makeId = () => `507f1f77bcf86cd7994390${String(idSeq++).padStart(2, '0')}`;

        axios.post = async () => ({
            data: {
                candidates: [
                    {
                        content: {
                            parts: [
                                {
                                    text: JSON.stringify([
                                        {
                                            story: 'A Python list quest.',
                                            question: 'What does [1, 2, 3].pop() return?',
                                            options: ['1', '2', '3', 'None'],
                                            correctIndex: 2,
                                            explanation: 'pop() removes and returns the last element (3).',
                                        },
                                    ]),
                                },
                            ],
                        },
                    },
                ],
            },
        });

        Question.findOne = (query) => ({
            select: () => ({
                lean: async () =>
                    questionStore.find(
                        (q) =>
                            q.contentHash === query.contentHash &&
                            (!query._id || String(q._id) !== String(query._id.$ne))
                    ) || null,
            }),
        });
        Question.find = () => ({
            select: () => ({
                limit: () => ({
                    lean: async () => [],
                }),
            }),
            sort: () => ({
                skip: () => ({
                    limit: () => ({
                        lean: async () => [...questionStore],
                    }),
                }),
            }),
        });
        Question.countDocuments = async () => questionStore.length;
        Question.prototype.save = async function mockQSave() {
            if (!this._id) this._id = makeId();
            const obj = this.toObject ? this.toObject() : { ...this };
            const idx = questionStore.findIndex((q) => String(q._id) === String(obj._id));
            if (idx >= 0) questionStore[idx] = obj;
            else questionStore.push(obj);
            return this;
        };
        Question.findById = async (id) => {
            const found = questionStore.find((q) => String(q._id) === String(id));
            if (!found) return null;
            return {
                ...found,
                toObject() {
                    return { ...this };
                },
                async save() {
                    const idx = questionStore.findIndex((q) => String(q._id) === String(this._id));
                    const copy = { ...this };
                    delete copy.save;
                    delete copy.toObject;
                    questionStore[idx] = copy;
                    return this;
                },
            };
        };
        let deletedStatesQuery = null;
        PlayerQuestionState.deleteMany = async (q) => {
            deletedStatesQuery = q;
            return { deletedCount: 1 };
        };
        Question.findByIdAndDelete = async (id) => {
            const idx = questionStore.findIndex((q) => String(q._id) === String(id));
            if (idx === -1) return null;
            const [removed] = questionStore.splice(idx, 1);
            return removed;
        };

        QuestionDraft.findOne = (query) => ({
            select: () => ({
                lean: async () =>
                    draftStore.find((d) => d.contentHash === query.contentHash) || null,
            }),
        });
        QuestionDraft.prototype.save = async function mockDSave() {
            if (!this._id) this._id = makeId();
            const obj = this.toObject ? this.toObject() : { ...this };
            const idx = draftStore.findIndex((d) => String(d._id) === String(obj._id));
            if (idx >= 0) draftStore[idx] = obj;
            else draftStore.push(obj);
            return this;
        };
        QuestionDraft.find = (filter) => ({
            sort: () => ({
                skip: () => ({
                    limit: () => ({
                        lean: async () =>
                            draftStore.filter((d) => !filter.status || d.status === filter.status),
                    }),
                }),
            }),
        });
        QuestionDraft.countDocuments = async (filter) =>
            draftStore.filter((d) => !filter.status || d.status === filter.status).length;
        QuestionDraft.findById = async (id) => {
            const found = draftStore.find((d) => String(d._id) === String(id));
            if (!found) return null;
            return {
                ...found,
                toObject() {
                    return { ...this };
                },
                async save() {
                    const idx = draftStore.findIndex((d) => String(d._id) === String(this._id));
                    const copy = { ...this };
                    delete copy.save;
                    delete copy.toObject;
                    draftStore[idx] = copy;
                    return this;
                },
            };
        };

        // Non-admin blocked
        const forbiddenRes = await request(app)
            .get('/api/admin/questions')
            .set('Authorization', `Bearer ${userToken}`);
        assert.equal(forbiddenRes.status, 403);

        // 1. Generate stages into QuestionDraft without touching Question
        const genRes = await request(app)
            .post('/api/admin/questions/generate')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ language: 'Python', tier: 'Basic', difficulty: 'Easy', type: 'MCQ', count: 1 });

        assert.equal(genRes.status, 201);
        assert.equal(genRes.body.result.staged, 1);
        assert.equal(draftStore.length, 1);
        assert.equal(questionStore.length, 0);

        const draftId = String(draftStore[0]._id);

        // 2. List drafts
        const draftsList = await request(app)
            .get('/api/admin/questions/drafts')
            .set('Authorization', `Bearer ${adminToken}`);
        assert.equal(draftsList.status, 200);
        assert.equal(draftsList.body.total, 1);

        // 3. Edit draft
        const editDraft = await request(app)
            .put(`/api/admin/questions/drafts/${draftId}`)
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ hint: 'Pop removes from the tail.' });
        assert.equal(editDraft.status, 200);
        assert.equal(draftStore[0].hint, 'Pop removes from the tail.');

        // 4. Approve draft -> inserts into Question
        const approveRes = await request(app)
            .post(`/api/admin/questions/drafts/${draftId}/approve`)
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ note: 'Looks great' });
        assert.equal(approveRes.status, 200);
        assert.equal(approveRes.body.success, true);
        assert.equal(questionStore.length, 1);
        assert.equal(draftStore[0].status, 'approved');

        // 5. GET /api/admin/questions
        const listQ = await request(app)
            .get('/api/admin/questions')
            .set('Authorization', `Bearer ${adminToken}`);
        assert.equal(listQ.status, 200);
        assert.equal(listQ.body.total, 1);

        // 6. POST /api/admin/questions
        const createQ = await request(app)
            .post('/api/admin/questions')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({
                type: 'FillInBlank',
                language: 'SQL',
                tier: 'Basic',
                difficulty: 'Easy',
                story: 'Filter rows.',
                question: 'Use ___ to filter rows.',
                blankAnswer: 'WHERE',
                explanation: 'WHERE filters rows.',
            });
        assert.equal(createQ.status, 201);
        assert.equal(questionStore.length, 2);
        const createdId = String(questionStore[1]._id);

        // 7. PUT /api/admin/questions/:id
        const updateQ = await request(app)
            .put(`/api/admin/questions/${createdId}`)
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ hint: '5-letter SQL clause.' });
        assert.equal(updateQ.status, 200);
        assert.equal(questionStore[1].hint, '5-letter SQL clause.');
        assert.equal(questionStore[1].contentHash, computeContentHash(questionStore[1]));

        // 8. DELETE /api/admin/questions/:id
        const deleteQ = await request(app)
            .delete(`/api/admin/questions/${createdId}`)
            .set('Authorization', `Bearer ${adminToken}`);
        assert.equal(deleteQ.status, 200);
        assert.equal(questionStore.length, 1);
        assert.deepEqual(deletedStatesQuery, { questionId: createdId });
    });
});

describe('Phase 5 - Duel Server Logic & Routes', () => {
    const origEnv = { ...process.env };
    const origDuelFind = DuelMatch.find;

    afterEach(() => {
        DuelMatch.find = origDuelFind;
        restoreEnv('JWT_SECRET', origEnv.JWT_SECRET);
    });

    it('computes duel points with 100 base + speed bonus up to 50 and 0 on wrong', () => {
        assert.equal(
            computeDuelPoints({ correct: false, remainingMs: 120000, totalDurationMs: 120000 }),
            0
        );
        assert.equal(
            computeDuelPoints({ correct: true, remainingMs: 120000, totalDurationMs: 120000 }),
            150
        );
        assert.equal(
            computeDuelPoints({ correct: true, remainingMs: 60000, totalDurationMs: 120000 }),
            125
        );
        assert.equal(
            computeDuelPoints({ correct: true, remainingMs: 0, totalDurationMs: 120000 }),
            100
        );
    });

    it('resolves duel winner with score, correctCount, finishedAt tiebreakers & draw/bot handling', () => {
        const resScore = resolveDuelWinner([
            { userId: 'u1', score: 250, correctCount: 2, finishedAt: new Date(2000) },
            { userId: 'u2', score: 300, correctCount: 2, finishedAt: new Date(3000) },
        ]);
        assert.equal(resScore.winnerUserId, 'u2');
        assert.equal(resScore.isDraw, false);

        const resFinishTiebreak = resolveDuelWinner([
            { userId: 'u1', score: 250, correctCount: 2, finishedAt: new Date(5000) },
            { userId: 'u2', score: 250, correctCount: 2, finishedAt: new Date(3000) },
        ]);
        assert.equal(resFinishTiebreak.winnerUserId, 'u2');

        const resDraw = resolveDuelWinner([
            { userId: 'u1', score: 250, correctCount: 2, finishedAt: new Date(3000) },
            { userId: 'u2', score: 250, correctCount: 2, finishedAt: new Date(3000) },
        ]);
        assert.equal(resDraw.winnerUserId, null);
        assert.equal(resDraw.isDraw, true);

        const resBot = resolveDuelWinner([
            { userId: 'u1', score: 100, correctCount: 1, finishedAt: new Date(4000) },
            { userId: null, score: 300, correctCount: 3, finishedAt: new Date(3000), isBot: true },
        ]);
        assert.equal(resBot.winnerUserId, null);
        assert.equal(resBot.winnerKey, 'bot');
        assert.equal(resBot.isDraw, false);
    });

    it('parses cookie tokens, generates 6-char room codes, and builds bot answers', () => {
        assert.equal(parseCookieToken('foo=bar; token=abc.def.ghi; x=1'), 'abc.def.ghi');
        assert.equal(parseCookieToken('foo=bar'), null);

        const code = generateRoomCode(new Set());
        assert.equal(code.length, 6);
        assert.match(code, /^[A-Z0-9]{6}$/);

        assert.deepEqual(selectBotAnswer({ type: 'MCQ', correctIndex: 2 }, true), {
            selectedIndex: 2,
        });
        assert.deepEqual(selectBotAnswer({ type: 'FindTheBug', buggyLineIndex: 1 }, true), {
            selectedLineIndex: 1,
        });
        assert.deepEqual(selectBotAnswer({ type: 'FillInBlank', blankAnswer: 'get' }, true), {
            text: 'get',
        });
    });

    it('serves /api/duels/status and authenticated /api/duels/history with summary', async () => {
        process.env.JWT_SECRET = 'phase5-duel-secret';
        const userToken = jwt.sign(
            { id: '507f1f77bcf86cd799439011', email: 'duelist@test.local', role: 'user' },
            process.env.JWT_SECRET
        );

        DuelMatch.find = () => ({
            sort: () => ({
                limit: () => ({
                    lean: async () => [
                        {
                            roomId: 'r1',
                            mode: 'pvp',
                            winnerUserId: '507f1f77bcf86cd799439011',
                            players: [
                                { userId: '507f1f77bcf86cd799439011', score: 300 },
                                { userId: '507f1f77bcf86cd799439012', score: 200 },
                            ],
                        },
                        {
                            roomId: 'r2',
                            mode: 'bot',
                            winnerUserId: null,
                            players: [
                                { userId: '507f1f77bcf86cd799439011', score: 100, correctCount: 1 },
                                { userId: null, score: 250, correctCount: 2, isBot: true },
                            ],
                        },
                        {
                            roomId: 'r3',
                            mode: 'pvp',
                            winnerUserId: null,
                            players: [
                                { userId: '507f1f77bcf86cd799439011', score: 200, correctCount: 2, finishedAt: new Date(1000) },
                                { userId: '507f1f77bcf86cd799439013', score: 200, correctCount: 2, finishedAt: new Date(1000) },
                            ],
                        },
                    ],
                }),
            }),
        });

        const app = express();
        app.use(express.json());
        app.use('/api/duels', duelsRouter);

        const statusRes = await request(app).get('/api/duels/status');
        assert.equal(statusRes.status, 200);
        assert.deepEqual(statusRes.body, getDuelStats());

        const unauthHistory = await request(app).get('/api/duels/history');
        assert.equal(unauthHistory.status, 401);

        const historyRes = await request(app)
            .get('/api/duels/history')
            .set('Authorization', `Bearer ${userToken}`);
        assert.equal(historyRes.status, 200);
        assert.deepEqual(historyRes.body.summary, {
            totalMatches: 3,
            wins: 1,
            losses: 1,
            draws: 1,
            eloRating: 1200,
        });
    });

    it('mounts Socket.IO duel server on createServer() and enforces JWT auth on handshake', async () => {
        process.env.JWT_SECRET = 'phase5-socket-secret';
        const { httpServer, io } = createServer();

        await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
        const port = httpServer.address().port;

        function httpReq(method, pathStr, { headers = {}, body = null } = {}) {
            return new Promise((resolve, reject) => {
                const req = http.request(
                    `http://127.0.0.1:${port}${pathStr}`,
                    { method, headers },
                    (res) => {
                        let data = '';
                        res.on('data', (c) => (data += c));
                        res.on('end', () => resolve({ status: res.statusCode, body: data }));
                    }
                );
                req.on('error', reject);
                if (body) req.write(body);
                req.end();
            });
        }

        async function connectSocketNamespace(headers = {}) {
            const open = await httpReq('GET', '/socket.io/?EIO=4&transport=polling', { headers });
            const json = JSON.parse(open.body.slice(1));
            await httpReq('POST', `/socket.io/?EIO=4&transport=polling&sid=${json.sid}`, {
                headers: { ...headers, 'Content-Type': 'text/plain;charset=UTF-8' },
                body: '40',
            });
            const poll = await httpReq(
                'GET',
                `/socket.io/?EIO=4&transport=polling&sid=${json.sid}`,
                { headers }
            );
            return poll.body;
        }

        try {
            const unauthPoll = await connectSocketNamespace();
            assert.match(unauthPoll, /^44/);
            assert.match(unauthPoll, /Authentication required/i);

            const token = jwt.sign(
                { id: '507f1f77bcf86cd799439011', username: 'duelist', role: 'user' },
                process.env.JWT_SECRET
            );
            const authPoll = await connectSocketNamespace({
                Cookie: `token=${token}`,
            });
            assert.match(authPoll, /^40/);
            assert.match(authPoll, /"sid":/);
        } finally {
            await new Promise((resolve) => io.close(resolve));
        }
    });
});
