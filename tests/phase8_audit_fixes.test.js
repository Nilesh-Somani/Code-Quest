const http = require('http');
const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcrypt');
const express = require('express');
const cookieParser = require('cookie-parser');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const request = require('supertest');

const User = require('../models/User');
const Player = require('../models/Player');
const Question = require('../models/Question');
const QuestionDraft = require('../models/QuestionDraft');
const BlogPost = require('../models/BlogPost');
const UserQuiz = require('../models/UserQuiz');
const DuelMatch = require('../models/DuelMatch');

const authenticate = require('../middleware/authenticate');
const authRouter = require('../routes/auth');
const userRouter = require('../routes/user');
const blogsRouter = require('../routes/blogs');
const quizzesRouter = require('../routes/quizzes');
const gameRouter = require('../routes/game');
const adminRouter = require('../routes/admin');
const { app: serverApp } = require('../server');

const { scanCode } = require('../services/sandbox/threatScanner');
const { runCodeChallenge, stripSimpleTypeScript } = require('../services/sandbox/codeRunner');
const {
    verifyQuizSubmission,
    verifyBlogSubmission,
    sanitizeMarkdown,
} = require('../services/moderation/contentVerifier');
const { initDuelServer } = require('../services/duels/duelServer');

function restoreEnv(key, val) {
    if (val === undefined) delete process.env[key];
    else process.env[key] = val;
}

function createEioPollingClient(port, token) {
    let sid = null;
    const eventQueue = [];
    const waiters = [];
    let closed = false;

    function dispatchEvent(name, data) {
        for (let i = 0; i < waiters.length; i += 1) {
            if (waiters[i].name === name) {
                const w = waiters.splice(i, 1)[0];
                w.resolve(data);
                return;
            }
        }
        eventQueue.push({ name, data });
    }

    function httpReq(method, pathStr, body = null) {
        return new Promise((resolve, reject) => {
            const req = http.request(
                `http://127.0.0.1:${port}${pathStr}`,
                {
                    method,
                    headers: {
                        Cookie: `token=${token}`,
                        ...(body ? { 'Content-Type': 'text/plain;charset=UTF-8' } : {}),
                    },
                },
                (res) => {
                    let data = '';
                    res.on('data', (chunk) => {
                        data += chunk;
                    });
                    res.on('end', () => resolve({ status: res.statusCode, body: data }));
                }
            );
            req.on('error', reject);
            if (body) req.write(body);
            req.end();
        });
    }

    function processPayload(raw) {
        if (!raw) return;
        const packets = raw.split('\x1e');
        for (const pkt of packets) {
            if (!pkt) continue;
            if (pkt === '2') {
                httpReq('POST', `/socket.io/?EIO=4&transport=polling&sid=${sid}`, '3').catch(
                    () => {}
                );
                continue;
            }
            if (pkt.startsWith('42')) {
                try {
                    const [eventName, eventData] = JSON.parse(pkt.slice(2));
                    dispatchEvent(eventName, eventData);
                } catch (_err) {
                    // ignore malformed packet
                }
            }
        }
    }

    async function pollLoop() {
        while (!closed && sid) {
            try {
                const res = await httpReq(
                    'GET',
                    `/socket.io/?EIO=4&transport=polling&sid=${sid}`
                );
                if (closed || res.status !== 200) break;
                processPayload(res.body);
            } catch (_err) {
                break;
            }
        }
    }

    return {
        async connect() {
            const open = await httpReq('GET', '/socket.io/?EIO=4&transport=polling');
            const handshake = JSON.parse(open.body.slice(1));
            sid = handshake.sid;
            await httpReq('POST', `/socket.io/?EIO=4&transport=polling&sid=${sid}`, '40');
            const connRes = await httpReq(
                'GET',
                `/socket.io/?EIO=4&transport=polling&sid=${sid}`
            );
            assert.match(connRes.body, /^40/);
            pollLoop();
        },
        async emit(eventName, payload) {
            const body = `42${JSON.stringify([eventName, payload])}`;
            await httpReq('POST', `/socket.io/?EIO=4&transport=polling&sid=${sid}`, body);
        },
        waitFor(eventName, timeoutMs = 6000) {
            const idx = eventQueue.findIndex((e) => e.name === eventName);
            if (idx !== -1) {
                return Promise.resolve(eventQueue.splice(idx, 1)[0].data);
            }
            return new Promise((resolve, reject) => {
                const timer = setTimeout(() => {
                    const wIdx = waiters.findIndex((w) => w.resolve === wrappedResolve);
                    if (wIdx !== -1) waiters.splice(wIdx, 1);
                    reject(new Error(`Timed out waiting for event "${eventName}"`));
                }, timeoutMs);
                const wrappedResolve = (val) => {
                    clearTimeout(timer);
                    resolve(val);
                };
                waiters.push({ name: eventName, resolve: wrappedResolve });
            });
        },
        close() {
            closed = true;
        },
    };
}

describe('Phase 8 - Auth, Theme, Middleware & Server Audit Fixes', () => {
    const origEnv = { ...process.env };
    const origUserFindOne = User.findOne;
    const origUserFindById = User.findById;
    const origUserFindByIdAndUpdate = User.findByIdAndUpdate;
    const origPlayerFindOne = Player.findOne;
    const readyStateDesc = Object.getOwnPropertyDescriptor(mongoose.connection, 'readyState');

    beforeEach(() => {
        process.env.JWT_SECRET = 'phase8-auth-secret';
        authenticate.clearUserCache();
    });

    afterEach(() => {
        restoreEnv('JWT_SECRET', origEnv.JWT_SECRET);
        restoreEnv('NODE_ENV', origEnv.NODE_ENV);
        User.findOne = origUserFindOne;
        User.findById = origUserFindById;
        User.findByIdAndUpdate = origUserFindByIdAndUpdate;
        Player.findOne = origPlayerFindOne;
        if (readyStateDesc) {
            Object.defineProperty(mongoose.connection, 'readyState', readyStateDesc);
        } else {
            delete mongoose.connection.readyState;
        }
        authenticate.clearUserCache();
    });

    it('POST /api/auth/change-password rejects same password (400), increments tokenVersion, and returns valid token + cq_token cookie for GET /api/auth/me', async () => {
        Object.defineProperty(mongoose.connection, 'readyState', {
            configurable: true,
            get: () => 1,
        });

        const userId = '507f1f77bcf86cd799430101';
        const initialHash = await bcrypt.hash('oldpass123', 4);
        const userDoc = {
            _id: userId,
            email: 'pw@test.local',
            username: 'pw_user',
            displayName: 'PW User',
            password: initialHash,
            role: 'user',
            theme: 'system',
            avatar: 'default_coder',
            bio: '',
            emailVerified: true,
            tokenVersion: 0,
            passwordChangedAt: null,
            async save() {
                return this;
            },
        };

        User.findOne = () => ({
            select: () => ({
                lean: async () => ({
                    _id: userDoc._id,
                    email: userDoc.email,
                    username: userDoc.username,
                    role: userDoc.role,
                    tokenVersion: userDoc.tokenVersion,
                }),
            }),
        });
        User.findById = () => {
            const p = Promise.resolve(userDoc);
            p.select = async () => userDoc;
            return p;
        };
        Player.findOne = async () => ({
            userId,
            email: userDoc.email,
            xp: 50,
            weeklyXp: 10,
            weeklyResetAt: new Date(),
            hearts: 5,
            maxHearts: 5,
            heartsUpdatedAt: new Date(),
            badges: [],
            async save() {
                return this;
            },
        });

        const app = express();
        app.use(cookieParser());
        app.use(express.json());
        app.use('/api/auth', authRouter);

        const oldToken = jwt.sign(
            {
                id: userId,
                email: userDoc.email,
                username: userDoc.username,
                role: 'user',
                tv: 0,
            },
            process.env.JWT_SECRET
        );

        const samePassRes = await request(app)
            .post('/api/auth/change-password')
            .set('Authorization', `Bearer ${oldToken}`)
            .send({ currentPassword: 'oldpass123', newPassword: 'oldpass123' });
        assert.equal(samePassRes.status, 400);
        assert.match(samePassRes.body.message, /different/i);
        assert.equal(userDoc.tokenVersion, 0);

        const changeRes = await request(app)
            .post('/api/auth/change-password')
            .set('Authorization', `Bearer ${oldToken}`)
            .send({ currentPassword: 'oldpass123', newPassword: 'newpass456' });
        assert.equal(changeRes.status, 200);
        assert.equal(userDoc.tokenVersion, 1);
        assert.ok(userDoc.passwordChangedAt instanceof Date);
        assert.equal(await bcrypt.compare('newpass456', userDoc.password), true);
        assert.ok(changeRes.body.token);

        const setCookies = changeRes.headers['set-cookie'] || [];
        const cqCookie = setCookies.find((c) => c.startsWith('cq_token='));
        assert.ok(cqCookie, 'Expected cq_token Set-Cookie header');
        const cqCookiePair = cqCookie.split(';')[0];

        // Old token (tv=0) is now rejected
        const oldMeRes = await request(app)
            .get('/api/auth/me')
            .set('Authorization', `Bearer ${oldToken}`);
        assert.equal(oldMeRes.status, 401);

        // Fresh token from response body passes GET /api/auth/me
        const meBearerRes = await request(app)
            .get('/api/auth/me')
            .set('Authorization', `Bearer ${changeRes.body.token}`);
        assert.equal(meBearerRes.status, 200);
        assert.equal(meBearerRes.body.username, 'pw_user');

        // Fresh cq_token cookie passes GET /api/auth/me
        const meCookieRes = await request(app)
            .get('/api/auth/me')
            .set('Cookie', cqCookiePair);
        assert.equal(meCookieRes.status, 200);
        assert.equal(meCookieRes.body.username, 'pw_user');
    });

    it("POST /api/user/theme accepts 'system', 'light', 'dark' and rejects invalid values with 400", async () => {
        const app = express();
        app.use(express.json());
        app.use('/api/user', userRouter);

        const userId = '507f1f77bcf86cd799430102';
        const token = jwt.sign(
            { id: userId, email: 'theme@test.local', username: 'theme_user', role: 'user' },
            process.env.JWT_SECRET
        );

        User.findByIdAndUpdate = (_id, update) => ({
            select: async () => ({
                _id: userId,
                theme: update.theme,
            }),
        });

        for (const validTheme of ['system', 'light', 'dark']) {
            const res = await request(app)
                .post('/api/user/theme')
                .set('Authorization', `Bearer ${token}`)
                .send({ theme: validTheme });
            assert.equal(res.status, 200);
            assert.equal(res.body.success, true);
            assert.equal(res.body.theme, validTheme);
        }

        for (const badTheme of ['solarized', '', null, 123]) {
            const res = await request(app)
                .post('/api/user/theme')
                .set('Authorization', `Bearer ${token}`)
                .send({ theme: badTheme });
            assert.equal(res.status, 400);
        }
    });

    it('authenticate returns 503 on transient DB error when USER_CACHE is empty and serves USER_CACHE when populated', async () => {
        Object.defineProperty(mongoose.connection, 'readyState', {
            configurable: true,
            get: () => 1,
        });

        const app = express();
        app.get('/protected', authenticate, (req, res) => {
            res.json({ ok: true, user: req.user });
        });

        const userId = '507f1f77bcf86cd799430103';
        const token = jwt.sign(
            { id: userId, email: 'cache@test.local', username: 'cache_user', role: 'user', tv: 0 },
            process.env.JWT_SECRET
        );

        // 1. Transient DB error with empty USER_CACHE -> 503
        User.findOne = () => ({
            select: () => ({
                lean: async () => {
                    const err = new Error('connection timed out');
                    err.name = 'MongoNetworkError';
                    throw err;
                },
            }),
        });

        const res503 = await request(app)
            .get('/protected')
            .set('Authorization', `Bearer ${token}`);
        assert.equal(res503.status, 503);
        assert.match(res503.body.message, /unavailable/i);

        // 2. Successful DB lookup populates USER_CACHE
        User.findOne = () => ({
            select: () => ({
                lean: async () => ({
                    _id: userId,
                    email: 'cache@test.local',
                    username: 'cache_user',
                    role: 'user',
                    tokenVersion: 0,
                }),
            }),
        });

        const resWarm = await request(app)
            .get('/protected')
            .set('Authorization', `Bearer ${token}`);
        assert.equal(resWarm.status, 200);
        assert.equal(resWarm.body.user.username, 'cache_user');

        // 3. Subsequent transient DB error serves cached user -> 200
        User.findOne = () => ({
            select: () => ({
                lean: async () => {
                    const err = new Error('MongoServerSelectionError: topology closed');
                    err.name = 'MongoServerSelectionError';
                    throw err;
                },
            }),
        });

        const resCached = await request(app)
            .get('/protected')
            .set('Authorization', `Bearer ${token}`);
        assert.equal(resCached.status, 200);
        assert.equal(resCached.body.user.id, userId);
        assert.equal(resCached.body.user.username, 'cache_user');
    });

    it('server.js handles /game 301 redirect with query, /api/* 404 JSON, malformed JSON 400, and untrusted CORS origin', async () => {
        const redirectRes = await request(serverApp).get('/game?language=Python&tier=Basic');
        assert.equal(redirectRes.status, 301);
        assert.equal(redirectRes.headers.location, '/play?language=Python&tier=Basic');

        const notFoundRes = await request(serverApp).get('/api/unknown-route');
        assert.equal(notFoundRes.status, 404);
        assert.equal(notFoundRes.body.message, 'API endpoint not found');

        const malformedRes = await request(serverApp)
            .post('/api/auth/login')
            .set('Content-Type', 'application/json')
            .send('{"broken":');
        assert.equal(malformedRes.status, 400);
        assert.equal(malformedRes.body.message, 'Invalid JSON in request body');

        const corsRes = await request(serverApp)
            .get('/health')
            .set('Origin', 'https://untrusted.example');
        assert.equal(corsRes.headers['access-control-allow-origin'], undefined);
    });
});

describe('Phase 8 - Sandbox & Moderation Audit Fixes', () => {
    const origEnv = { ...process.env };

    beforeEach(() => {
        delete process.env.PISTON_API_URL;
        delete process.env.AI_API_KEY;
    });

    afterEach(() => {
        restoreEnv('PISTON_API_URL', origEnv.PISTON_API_URL);
        restoreEnv('AI_API_KEY', origEnv.AI_API_KEY);
    });

    it('Python sandbox blocks "{0.__globals__}".format(print) and concatenated ("{0." + "__glo" + "bals__}").format(print)', async () => {
        const directFormatRes = await runCodeChallenge({
            code: 'def solve():\n    return "{0.__globals__}".format(print)',
            language: 'Python',
            functionName: 'solve',
            testCases: [{ input: [], expected: 'ok' }],
        });
        assert.equal(directFormatRes.ok, false);
        assert.equal(directFormatRes.blocked, true);
        assert.equal(directFormatRes.allPassed, false);
        assert.ok(directFormatRes.blockedReason);

        const concatFormatRes = await runCodeChallenge({
            code: 'def solve():\n    return ("{0." + "__glo" + "bals__}").format(print)',
            language: 'Python',
            functionName: 'solve',
            testCases: [{ input: [], expected: 'ok' }],
        });
        assert.equal(concatFormatRes.ok, false);
        assert.equal(concatFormatRes.blocked, true);
        assert.equal(concatFormatRes.allPassed, false);
        assert.ok(concatFormatRes.blockedReason);
    });

    it('JS threatScanner allows benign local identifiers while blocking require("fs") and process.exit(1)', () => {
        const benign = scanCode(
            'const vm = 1; const os = 2; // process import\nfunction solve() { return vm + os; }',
            'JavaScript/TypeScript'
        );
        assert.deepEqual(benign, { safe: true, blockedReason: null });

        const reqBlock = scanCode("const fs = require('fs');", 'JavaScript/TypeScript');
        assert.equal(reqBlock.safe, false);
        assert.match(reqBlock.blockedReason, /require/i);

        const procBlock = scanCode('process.exit(1);', 'JavaScript/TypeScript');
        assert.equal(procBlock.safe, false);
        assert.match(procBlock.blockedReason, /process/i);
    });

    it('stripSimpleTypeScript and TS execution handle generics, interface extends, and as assertions', async () => {
        const tsCode = `
interface Base { id: number; }
interface Box<T> extends Base { val: T; }
function pick<T>(x: T): T {
    const num = (x as number);
    return num as unknown as T;
}
`;
        const stripped = stripSimpleTypeScript(tsCode);
        assert.equal(/\binterface\b/.test(stripped), false);
        assert.equal(/\bas\s+number\b/.test(stripped), false);
        assert.equal(/<T>/.test(stripped), false);

        const execRes = await runCodeChallenge({
            code: tsCode,
            language: 'JavaScript/TypeScript',
            functionName: 'pick',
            testCases: [
                { input: [42], expected: 42 },
                { input: [0], expected: 0 },
            ],
        });
        assert.equal(execRes.ok, true);
        assert.equal(execRes.allPassed, true);
        assert.equal(execRes.passedCount, 2);
        assert.equal(execRes.results[0].actual, 42);
    });

    it('JS sandbox rejects NaN / Infinity instead of passing null tests', async () => {
        const nanRes = await runCodeChallenge({
            code: 'function solve() { return NaN; }',
            language: 'JavaScript/TypeScript',
            functionName: 'solve',
            testCases: [{ input: [], expected: null }],
        });
        assert.equal(nanRes.ok, true);
        assert.equal(nanRes.allPassed, false);
        assert.equal(nanRes.passedCount, 0);
        assert.equal(nanRes.results[0].passed, false);
        assert.match(nanRes.results[0].error || '', /NaN\/Infinity not allowed/i);

        const infRes = await runCodeChallenge({
            code: 'function solve() { return [1, Infinity]; }',
            language: 'JavaScript/TypeScript',
            functionName: 'solve',
            testCases: [{ input: [], expected: [1, null] }],
        });
        assert.equal(infRes.ok, true);
        assert.equal(infRes.allPassed, false);
        assert.equal(infRes.passedCount, 0);
        assert.equal(infRes.results[0].passed, false);
        assert.match(infRes.results[0].error || '', /NaN\/Infinity not allowed/i);
    });

    it('SQLite sandbox blocks WITH RECURSIVE and zeroblob(1000000) and catches runtime errors per test case cleanly', async () => {
        const recursiveRes = await runCodeChallenge({
            code: 'WITH RECURSIVE cnt(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM cnt WHERE x < 5) SELECT x FROM cnt;',
            language: 'SQL',
            testCases: [{ setupSql: '', expected: [{ x: 1 }] }],
        });
        assert.equal(recursiveRes.ok, false);
        assert.equal(recursiveRes.allPassed, false);
        assert.match(recursiveRes.error, /WITH RECURSIVE/i);

        const zeroblobRes = await runCodeChallenge({
            code: 'SELECT zeroblob(1000000) AS blob;',
            language: 'SQL',
            testCases: [{ setupSql: '', expected: [] }],
        });
        assert.equal(zeroblobRes.ok, false);
        assert.equal(zeroblobRes.allPassed, false);
        assert.match(zeroblobRes.error, /ZEROBLOB/i);

        // Runtime error in test case 1 while test case 0 passes
        const perCaseErrRes = await runCodeChallenge({
            code: 'SELECT id, name FROM users ORDER BY id;',
            language: 'SQL',
            testCases: [
                {
                    description: 'users table exists',
                    setupSql: 'CREATE TABLE users (id INT, name TEXT); INSERT INTO users VALUES (1, "Ada");',
                    expected: [{ id: 1, name: 'Ada' }],
                },
                {
                    description: 'missing table triggers runtime error',
                    setupSql: 'CREATE TABLE other (id INT);',
                    expected: [],
                },
            ],
        });
        assert.equal(perCaseErrRes.ok, true);
        assert.equal(perCaseErrRes.allPassed, false);
        assert.equal(perCaseErrRes.passedCount, 1);
        assert.equal(perCaseErrRes.totalCount, 2);
        assert.equal(perCaseErrRes.results[0].passed, true);
        assert.equal(perCaseErrRes.results[1].passed, false);
        assert.match(perCaseErrRes.results[1].error || '', /no such table/i);
    });

    it('verifyQuizSubmission allows valid SQL uppercase and ---- comments inside q.codeBlock; XSS check catches &#106;avascript:alert(1)', async () => {
        const sqlQuizResult = await verifyQuizSubmission(
            {
                title: 'PostgreSQL Joins and Filtering Review',
                description: 'Practice spotting subtle SQL bugs across multi-table queries.',
                language: 'SQL',
                tier: 'Basic',
                difficulty: 'Easy',
                questions: [
                    {
                        type: 'FindTheBug',
                        prompt: 'Which line in this SQL query breaks the department filter?',
                        codeBlock: [
                            '---- QUERY START ----',
                            'SELECT DISTINCT EMPLOYEE_ID, FIRST_NAME, LAST_NAME, DEPARTMENT_NAME',
                            'FROM EMPLOYEES INNER JOIN DEPARTMENTS ON EMPLOYEES.DEPT_ID = DEPARTMENTS.ID',
                            'WHERE SALARY > 50000 OR DEPARTMENT_NAME = NULL',
                            'ORDER BY LAST_NAME ASC;',
                            '---- QUERY END ----',
                        ].join('\n'),
                        buggyLineIndex: 3,
                        explanation: 'In SQL, comparisons against NULL must use IS NULL instead of equals.',
                    },
                ],
            },
            { existingDocs: [] }
        );

        assert.equal(sqlQuizResult.passed, true);
        assert.equal(sqlQuizResult.status, 'pending_admin');
        assert.equal(sqlQuizResult.autoCheckReport.checks.safety.passed, true);

        // Entity-encoded javascript: XSS caught in Markdown / HTML & quiz submissions
        const mdXss = sanitizeMarkdown('Click [here](&#106;avascript:alert(1)) for a prize.');
        assert.equal(mdXss.passed, false);
        assert.equal(mdXss.dangerousDetected, true);

        const htmlXss = sanitizeMarkdown('<a href="&#106;avascript:alert(1)">Click</a>');
        assert.equal(htmlXss.passed, false);
        assert.equal(htmlXss.dangerousDetected, true);

        const blogXss = await verifyBlogSubmission(
            {
                title: 'Helpful JavaScript Links Guide',
                summary: 'Read <a href="&#106;avascript:alert(1)">this</a> carefully.',
                language: 'JavaScript/TypeScript',
                markdownBody:
                    'Here is a full explanation with code:\n```js\nconst x = 1;\nconsole.log(x);\n```\nMore details follow here for clarity.',
            },
            { existingDocs: [] }
        );
        assert.equal(blogXss.passed, false);
        assert.equal(blogXss.status, 'rejected_auto');
        assert.equal(blogXss.autoCheckReport.checks.sanitization.dangerousDetected, true);

        const quizXss = await verifyQuizSubmission(
            {
                title: 'Web Security Quiz',
                description: 'Spot unsafe link encodings in prompts.',
                language: 'Web',
                tier: 'Basic',
                difficulty: 'Easy',
                questions: [
                    {
                        type: 'MCQ',
                        prompt: 'Is [this link](&#106;avascript:alert(1)) safe?',
                        options: ['Yes', 'No', 'Maybe', 'Unknown'],
                        correctIndex: 1,
                        explanation: 'HTML entity-encoded javascript: URIs can still execute script.',
                    },
                ],
            },
            { existingDocs: [] }
        );
        assert.equal(quizXss.passed, false);
        assert.equal(quizXss.status, 'rejected_auto');
        assert.equal(quizXss.autoCheckReport.checks.safety.passed, false);
    });
});

describe('Phase 8 - Routes & Duels Audit Fixes', () => {
    const origEnv = { ...process.env };
    const origUserFindOne = User.findOne;
    const origBlogFind = BlogPost.find;
    const origBlogCount = BlogPost.countDocuments;
    const origQuizFind = UserQuiz.find;
    const origQuizCount = UserQuiz.countDocuments;
    const origQuizFindOne = UserQuiz.findOne;
    const origQuizFindOneAndUpdate = UserQuiz.findOneAndUpdate;
    const origPlayerFindOne = Player.findOne;
    const origQuestionFindById = Question.findById;
    const origQuestionFind = Question.find;
    const origDraftFindById = QuestionDraft.findById;
    const origDuelUpdateMany = DuelMatch.updateMany;
    const origDuelCreate = DuelMatch.create;
    const origDuelFindOneAndUpdate = DuelMatch.findOneAndUpdate;

    beforeEach(() => {
        process.env.JWT_SECRET = 'phase8-routes-secret';
        authenticate.clearUserCache();
    });

    afterEach(() => {
        restoreEnv('JWT_SECRET', origEnv.JWT_SECRET);
        User.findOne = origUserFindOne;
        BlogPost.find = origBlogFind;
        BlogPost.countDocuments = origBlogCount;
        UserQuiz.find = origQuizFind;
        UserQuiz.countDocuments = origQuizCount;
        UserQuiz.findOne = origQuizFindOne;
        UserQuiz.findOneAndUpdate = origQuizFindOneAndUpdate;
        Player.findOne = origPlayerFindOne;
        Question.findById = origQuestionFindById;
        Question.find = origQuestionFind;
        QuestionDraft.findById = origDraftFindById;
        DuelMatch.updateMany = origDuelUpdateMany;
        DuelMatch.create = origDuelCreate;
        DuelMatch.findOneAndUpdate = origDuelFindOneAndUpdate;
        authenticate.clearUserCache();
    });

    it('GET /api/blogs?author=alice and GET /api/quizzes?author=alice filter by author username', async () => {
        const app = express();
        app.use('/api/blogs', blogsRouter);
        app.use('/api/quizzes', quizzesRouter);

        const aliceId = '507f1f77bcf86cd799430201';
        let capturedBlogFilter = null;
        let capturedQuizFilter = null;

        User.findOne = (query) => ({
            select: () => ({
                lean: async () =>
                    query && query.username === 'alice' ? { _id: aliceId, username: 'alice' } : null,
            }),
        });

        BlogPost.countDocuments = async (filter) => {
            capturedBlogFilter = filter;
            return 1;
        };
        BlogPost.find = (filter) => {
            capturedBlogFilter = filter;
            return {
                sort: () => ({
                    skip: () => ({
                        limit: () => ({
                            populate: () => ({
                                select: () => ({
                                    lean: async () => [
                                        {
                                            _id: '507f1f77bcf86cd799430202',
                                            title: 'Alice Post',
                                            slug: 'alice-post',
                                            authorId: { _id: aliceId, username: 'alice' },
                                            language: 'Python',
                                            topic: 'Fundamentals',
                                            status: 'published',
                                            upvotes: [],
                                        },
                                    ],
                                }),
                            }),
                        }),
                    }),
                }),
            };
        };

        UserQuiz.countDocuments = async (filter) => {
            capturedQuizFilter = filter;
            return 1;
        };
        UserQuiz.find = (filter) => {
            capturedQuizFilter = filter;
            return {
                sort: () => ({
                    skip: () => ({
                        limit: () => ({
                            populate: () => ({
                                select: () => ({
                                    lean: async () => [
                                        {
                                            _id: '507f1f77bcf86cd799430203',
                                            title: 'Alice Quiz',
                                            slug: 'alice-quiz',
                                            authorId: { _id: aliceId, username: 'alice' },
                                            language: 'Python',
                                            tier: 'Basic',
                                            difficulty: 'Easy',
                                            status: 'published',
                                            questions: [{ _id: 'q1' }],
                                            upvotes: [],
                                        },
                                    ],
                                }),
                            }),
                        }),
                    }),
                }),
            };
        };

        const blogsRes = await request(app).get('/api/blogs?author=alice');
        assert.equal(blogsRes.status, 200);
        assert.equal(capturedBlogFilter.authorId, aliceId);
        assert.equal(blogsRes.body.blogs.length, 1);
        assert.equal(blogsRes.body.blogs[0].authorId.username, 'alice');

        const quizzesRes = await request(app).get('/api/quizzes?author=alice');
        assert.equal(quizzesRes.status, 200);
        assert.equal(capturedQuizFilter.authorId, aliceId);
        assert.equal(quizzesRes.body.quizzes.length, 1);
        assert.equal(quizzesRes.body.quizzes[0].authorId.username, 'alice');

        const missingBlogAuthor = await request(app).get('/api/blogs?author=nobody');
        assert.equal(missingBlogAuthor.status, 200);
        assert.deepEqual(missingBlogAuthor.body.blogs, []);
        assert.equal(missingBlogAuthor.body.total, 0);

        const missingQuizAuthor = await request(app).get('/api/quizzes?author=nobody');
        assert.equal(missingQuizAuthor.status, 200);
        assert.deepEqual(missingQuizAuthor.body.quizzes, []);
        assert.equal(missingQuizAuthor.body.total, 0);
    });

    it('POST /api/quizzes/:slug/submit increments playCount only on first non-author completion and GET /api/quizzes/:slug exposes alreadyCompleted', async () => {
        const app = express();
        app.use(express.json());
        app.use('/api/quizzes', quizzesRouter);

        const authorId = '507f1f77bcf86cd799430210';
        const playerId = '507f1f77bcf86cd799430211';

        const authorToken = jwt.sign(
            { id: authorId, email: 'author@test.local', username: 'alice', role: 'user' },
            process.env.JWT_SECRET
        );
        const playerToken = jwt.sign(
            { id: playerId, email: 'player@test.local', username: 'bob', role: 'user' },
            process.env.JWT_SECRET
        );

        const quizState = {
            _id: '507f1f77bcf86cd799430212',
            title: 'Test Quiz',
            slug: 'playcount-quiz',
            authorId,
            language: 'Python',
            tier: 'Basic',
            difficulty: 'Easy',
            status: 'published',
            playCount: 0,
            totalScoreSum: 0,
            completedBy: [],
            upvotes: [],
            questions: [
                { _id: 'qq1', type: 'MCQ', prompt: '1+1?', options: ['2', '3', '4', '5'], correctIndex: 0, explanation: '1+1=2' },
            ],
        };

        UserQuiz.findOne = () => {
            const p = Promise.resolve(quizState);
            p.populate = () => ({
                lean: async () => ({
                    ...quizState,
                    authorId: { _id: authorId, username: 'alice' },
                    completedBy: [...quizState.completedBy],
                }),
            });
            return p;
        };

        let findOneAndUpdateCalls = 0;
        UserQuiz.findOneAndUpdate = async (filter, update) => {
            findOneAndUpdateCalls += 1;
            const uid = update && update.$addToSet && update.$addToSet.completedBy;
            if (
                String(filter._id) === String(quizState._id) &&
                !quizState.completedBy.some((id) => String(id) === String(uid))
            ) {
                quizState.playCount += update.$inc.playCount || 0;
                quizState.totalScoreSum += update.$inc.totalScoreSum || 0;
                quizState.completedBy.push(uid);
                return quizState;
            }
            return null;
        };

        const playerDoc = {
            userId: playerId,
            email: 'player@test.local',
            xp: 0,
            weeklyXp: 0,
            weeklyResetAt: new Date(),
            badges: [],
            async save() {
                return this;
            },
        };
        Player.findOne = async () => playerDoc;

        // Before completion -> alreadyCompleted is false
        const getBefore = await request(app)
            .get('/api/quizzes/playcount-quiz')
            .set('Authorization', `Bearer ${playerToken}`);
        assert.equal(getBefore.status, 200);
        assert.equal(getBefore.body.quiz.alreadyCompleted, false);

        // Author completes own quiz -> playCount unchanged, 0 XP
        const authorSubmit = await request(app)
            .post('/api/quizzes/playcount-quiz/submit')
            .set('Authorization', `Bearer ${authorToken}`)
            .send({ answers: [0] });
        assert.equal(authorSubmit.status, 200);
        assert.equal(authorSubmit.body.xpAwarded, 0);
        assert.equal(quizState.playCount, 0);
        assert.equal(findOneAndUpdateCalls, 0);

        // First non-author completion -> increments playCount once and awards XP
        const firstSubmit = await request(app)
            .post('/api/quizzes/playcount-quiz/submit')
            .set('Authorization', `Bearer ${playerToken}`)
            .send({ answers: [0] });
        assert.equal(firstSubmit.status, 200);
        assert.equal(firstSubmit.body.alreadyCompleted, false);
        assert.equal(firstSubmit.body.xpAwarded, 15);
        assert.equal(quizState.playCount, 1);
        assert.equal(findOneAndUpdateCalls, 1);

        // After completion -> alreadyCompleted is true
        const getAfter = await request(app)
            .get('/api/quizzes/playcount-quiz')
            .set('Authorization', `Bearer ${playerToken}`);
        assert.equal(getAfter.status, 200);
        assert.equal(getAfter.body.quiz.alreadyCompleted, true);

        // Repeat non-author completion -> does NOT increment playCount or award XP
        const repeatSubmit = await request(app)
            .post('/api/quizzes/playcount-quiz/submit')
            .set('Authorization', `Bearer ${playerToken}`)
            .send({ answers: [0] });
        assert.equal(repeatSubmit.status, 200);
        assert.equal(repeatSubmit.body.alreadyCompleted, true);
        assert.equal(repeatSubmit.body.xpAwarded, 0);
        assert.equal(quizState.playCount, 1);
        assert.equal(findOneAndUpdateCalls, 1);
    });

    it('POST /api/game/answer rejects out-of-round questionId with 403 when activeRound is active', async () => {
        const app = express();
        app.use(express.json());
        app.use('/api/game', gameRouter);

        const userId = '507f1f77bcf86cd799430220';
        const inRoundQId = '507f1f77bcf86cd799430221';
        const outOfRoundQId = '507f1f77bcf86cd799430222';
        const token = jwt.sign(
            { id: userId, email: 'round@test.local', username: 'round_user', role: 'user' },
            process.env.JWT_SECRET
        );

        Player.findOne = async () => ({
            userId,
            email: 'round@test.local',
            hearts: 5,
            maxHearts: 5,
            heartsUpdatedAt: new Date(),
            xp: 0,
            weeklyXp: 0,
            weeklyResetAt: new Date(),
            bookmarks: [],
            activeRound: {
                roundId: 'round-active-1',
                mode: 'standard',
                combo: 0,
                currentIndex: 0,
                questionIds: [inRoundQId],
                completed: false,
            },
            async save() {
                return this;
            },
        });

        Question.findById = () => ({
            lean: async () => ({
                _id: outOfRoundQId,
                status: 'published',
                type: 'MCQ',
                language: 'Python',
                tier: 'Basic',
                difficulty: 'Easy',
                question: 'Out of round Q',
                options: ['a', 'b', 'c', 'd'],
                correctIndex: 0,
            }),
        });

        const res = await request(app)
            .post('/api/game/answer')
            .set('Authorization', `Bearer ${token}`)
            .send({
                questionId: outOfRoundQId,
                answerPayload: { selectedIndex: 0 },
                roundId: 'round-active-1',
            });

        assert.equal(res.status, 403);
        assert.match(res.body.message, /active round/i);
    });

    it('PUT /api/admin/questions/drafts/:id returns 400 on invalid status', async () => {
        const app = express();
        app.use(express.json());
        app.use('/api/admin', adminRouter);

        const adminToken = jwt.sign(
            { id: '507f1f77bcf86cd799430230', email: 'admin@test.local', role: 'admin' },
            process.env.JWT_SECRET
        );

        const draftId = '507f1f77bcf86cd799430231';
        let saveCount = 0;
        const draftDoc = {
            _id: draftId,
            type: 'MCQ',
            language: 'Python',
            tier: 'Basic',
            difficulty: 'Easy',
            topic: 'Fundamentals',
            story: 'Story text',
            question: 'What is 1 + 1?',
            options: ['1', '2', '3', '4'],
            correctIndex: 1,
            explanation: 'Basic arithmetic gives two.',
            status: 'pending_review',
            toObject() {
                return { ...this };
            },
            async save() {
                saveCount += 1;
                return this;
            },
        };
        QuestionDraft.findById = async () => draftDoc;

        const invalidRes = await request(app)
            .put(`/api/admin/questions/drafts/${draftId}`)
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ status: 'published' });
        assert.equal(invalidRes.status, 400);
        assert.match(invalidRes.body.message, /Invalid status/i);
        assert.equal(saveCount, 0);

        const invalidBogusRes = await request(app)
            .put(`/api/admin/questions/drafts/${draftId}`)
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ status: 'bogus_status' });
        assert.equal(invalidBogusRes.status, 400);
        assert.equal(saveCount, 0);

        const validRes = await request(app)
            .put(`/api/admin/questions/drafts/${draftId}`)
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ status: 'rejected' });
        assert.equal(validRes.status, 200);
        assert.equal(validRes.body.draft.status, 'rejected');
        assert.equal(saveCount, 1);
    });

    it('duelServer 0-answer forfeit awards 0 XP and 0 Elo delta', async () => {
        DuelMatch.updateMany = async () => ({ modifiedCount: 0 });
        DuelMatch.create = async (doc) => doc;
        DuelMatch.findOneAndUpdate = async (_filter, update) => update.$set;

        const userAId = '507f1f77bcf86cd799430241';
        const userBId = '507f1f77bcf86cd799430242';

        const playersById = {
            [userAId]: {
                userId: userAId,
                xp: 200,
                weeklyXp: 50,
                weeklyResetAt: new Date(),
                hearts: 5,
                maxHearts: 5,
                heartsUpdatedAt: new Date(),
                eloRating: 1200,
                duelStats: { wins: 0, losses: 0, draws: 0 },
                badges: [],
                async save() {
                    return this;
                },
            },
            [userBId]: {
                userId: userBId,
                xp: 300,
                weeklyXp: 80,
                weeklyResetAt: new Date(),
                hearts: 5,
                maxHearts: 5,
                heartsUpdatedAt: new Date(),
                eloRating: 1250,
                duelStats: { wins: 0, losses: 0, draws: 0 },
                badges: [],
                async save() {
                    return this;
                },
            },
        };

        Player.findOne = (filter) => {
            const clauses = (filter && filter.$or) || [filter];
            let found = null;
            for (const c of clauses) {
                if (c && c.userId && playersById[String(c.userId)]) {
                    found = playersById[String(c.userId)];
                    break;
                }
            }
            const p = Promise.resolve(found);
            p.select = () => ({
                lean: async () => (found ? { eloRating: found.eloRating } : null),
            });
            return p;
        };

        Question.find = () => ({
            lean: async () => [
                {
                    _id: '507f1f77bcf86cd799430243',
                    type: 'MCQ',
                    language: 'Python',
                    tier: 'Basic',
                    difficulty: 'Easy',
                    status: 'published',
                    story: 'Story',
                    question: 'Pick 0',
                    options: ['0', '1', '2', '3'],
                    correctIndex: 0,
                    explanation: '0',
                },
            ],
        });

        const httpServer = http.createServer();
        const io = initDuelServer(httpServer);
        await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
        const port = httpServer.address().port;

        const tokenA = jwt.sign(
            { id: userAId, username: 'forfeit_a', role: 'user' },
            process.env.JWT_SECRET
        );
        const tokenB = jwt.sign(
            { id: userBId, username: 'forfeit_b', role: 'user' },
            process.env.JWT_SECRET
        );

        const clientA = createEioPollingClient(port, tokenA);
        const clientB = createEioPollingClient(port, tokenB);

        try {
            await clientA.connect();
            await clientB.connect();

            await clientA.emit('duel:join_queue', { language: 'Python', tier: 'Basic' });
            await clientA.waitFor('duel:queued');
            await clientB.emit('duel:join_queue', { language: 'Python', tier: 'Basic' });

            const [matchedA] = await Promise.all([
                clientA.waitFor('duel:matched'),
                clientB.waitFor('duel:matched'),
            ]);

            // Forfeit immediately with 0 answers submitted by either player
            await clientA.emit('duel:forfeit', { roomId: matchedA.roomId });

            const [finishedA, finishedB] = await Promise.all([
                clientA.waitFor('duel:finished'),
                clientB.waitFor('duel:finished'),
            ]);

            assert.equal(finishedA.forfeit, true);
            assert.equal(finishedA.xpAwards[userAId], 0);
            assert.equal(finishedA.xpAwards[userBId], 0);
            assert.equal(finishedA.eloAwards[userAId].eloDelta, 0);
            assert.equal(finishedA.eloAwards[userBId].eloDelta, 0);
            assert.equal(finishedB.eloAwards[userBId].eloDelta, 0);

            assert.equal(playersById[userAId].xp, 200);
            assert.equal(playersById[userBId].xp, 300);
            assert.equal(playersById[userAId].eloRating, 1200);
            assert.equal(playersById[userBId].eloRating, 1250);
        } finally {
            clientA.close();
            clientB.close();
            await new Promise((resolve) => io.close(resolve));
        }
    });
});
