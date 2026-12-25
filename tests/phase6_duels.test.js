const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const jwt = require('jsonwebtoken');
const request = require('supertest');

const DuelMatch = require('../models/DuelMatch');
const Player = require('../models/Player');
const Question = require('../models/Question');
const duelsRouter = require('../routes/duels');
const {
    initDuelServer,
    computeEloDelta,
    isRedisAdapterEnabled,
    ALGORITHM_DUEL_DURATION_MS,
} = require('../services/duels/duelServer');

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
                // Engine.IO ping -> respond pong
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

describe('Phase 6 - ELO Rating, Redis Adapter Flag, Duel Schema & Algorithm Duels', () => {
    const origEnv = { ...process.env };
    const origQuestionFind = Question.find;
    const origDuelFind = DuelMatch.find;
    const origPlayerFindOne = Player.findOne;

    afterEach(() => {
        restoreEnv('USE_REDIS_ADAPTER', origEnv.USE_REDIS_ADAPTER);
        restoreEnv('REDIS_URL', origEnv.REDIS_URL);
        restoreEnv('JWT_SECRET', origEnv.JWT_SECRET);
        Question.find = origQuestionFind;
        DuelMatch.find = origDuelFind;
        Player.findOne = origPlayerFindOne;
    });

    it('computeEloDelta handles win, loss, draw, upset win, and rating floor at 100', () => {
        // Equal rating win / loss
        const eqWin = computeEloDelta(1200, 1200, 1);
        assert.deepEqual(eqWin, {
            newRatingA: 1216,
            newRatingB: 1184,
            deltaA: 16,
            deltaB: -16,
        });

        const eqLoss = computeEloDelta(1200, 1200, 0);
        assert.deepEqual(eqLoss, {
            newRatingA: 1184,
            newRatingB: 1216,
            deltaA: -16,
            deltaB: 16,
        });

        // Draw between equal players
        const eqDraw = computeEloDelta(1200, 1200, 0.5);
        assert.deepEqual(eqDraw, {
            newRatingA: 1200,
            newRatingB: 1200,
            deltaA: 0,
            deltaB: 0,
        });

        // Upset win: lower-rated player beats higher-rated player
        const upset = computeEloDelta(1000, 1400, 1);
        assert.ok(upset.deltaA > 20);
        assert.equal(upset.deltaA, -upset.deltaB);
        assert.equal(upset.newRatingA, 1000 + upset.deltaA);
        assert.equal(upset.newRatingB, 1400 + upset.deltaB);

        // Floor clamp at 100
        const floor = computeEloDelta(105, 105, 0);
        assert.equal(floor.newRatingA, 100);
        assert.equal(floor.deltaA, -5);
    });

    it('isRedisAdapterEnabled is false by default and true only when both USE_REDIS_ADAPTER=true and REDIS_URL are set', () => {
        delete process.env.USE_REDIS_ADAPTER;
        delete process.env.REDIS_URL;
        assert.equal(isRedisAdapterEnabled(), false);

        process.env.USE_REDIS_ADAPTER = 'true';
        process.env.REDIS_URL = '   ';
        assert.equal(isRedisAdapterEnabled(), false);

        process.env.USE_REDIS_ADAPTER = 'false';
        process.env.REDIS_URL = 'redis://127.0.0.1:6379';
        assert.equal(isRedisAdapterEnabled(), false);

        process.env.USE_REDIS_ADAPTER = 'true';
        process.env.REDIS_URL = 'redis://127.0.0.1:6379';
        assert.equal(isRedisAdapterEnabled(), true);
    });

    it('DuelMatch schema includes duelMode and player ELO fields with expected defaults and indexes', () => {
        const doc = new DuelMatch({
            roomId: 'room-schema-test',
            mode: 'pvp',
            language: 'JavaScript/TypeScript',
            tier: 'Basic',
            players: [{ username: 'alice' }],
        });

        assert.equal(doc.duelMode, 'standard');
        assert.equal(doc.players[0].eloBefore, 1200);
        assert.equal(doc.players[0].eloAfter, 1200);
        assert.equal(doc.players[0].eloDelta, 0);

        const indexes = DuelMatch.schema.indexes();
        const hasPlayerStartedIdx = indexes.some(
            ([fields]) => fields['players.userId'] === 1 && fields.startedAt === -1
        );
        assert.equal(hasPlayerStartedIdx, true);
    });

    it('duels routes expose redisAdapterEnabled in /status and eloRating in /history summary', async () => {
        process.env.JWT_SECRET = 'phase6-routes-secret';
        delete process.env.USE_REDIS_ADAPTER;
        delete process.env.REDIS_URL;

        const token = jwt.sign(
            { id: '507f1f77bcf86cd799439051', email: 'elo@test.local', role: 'user' },
            process.env.JWT_SECRET
        );

        DuelMatch.find = () => ({
            sort: () => ({
                limit: () => ({
                    lean: async () => [
                        {
                            roomId: 'r-hist-1',
                            mode: 'pvp',
                            duelMode: 'algorithm',
                            winnerUserId: '507f1f77bcf86cd799439051',
                            players: [
                                { userId: '507f1f77bcf86cd799439051', score: 145 },
                                { userId: '507f1f77bcf86cd799439052', score: 0 },
                            ],
                        },
                    ],
                }),
            }),
        });

        Player.findOne = () => ({
            select: () => ({
                lean: async () => ({
                    eloRating: 1342,
                    duelStats: { wins: 5, losses: 2, draws: 1 },
                }),
            }),
        });

        const app = express();
        app.use(express.json());
        app.use('/api/duels', duelsRouter);

        const statusRes = await request(app).get('/api/duels/status');
        assert.equal(statusRes.status, 200);
        assert.equal(statusRes.body.redisAdapterEnabled, false);

        const historyRes = await request(app)
            .get('/api/duels/history')
            .set('Authorization', `Bearer ${token}`);
        assert.equal(historyRes.status, 200);
        assert.deepEqual(historyRes.body.summary, {
            totalMatches: 1,
            wins: 1,
            losses: 0,
            draws: 0,
            eloRating: 1342,
        });
    });

    it('runs Algorithm Duel end-to-end over Socket.IO with CodeChallenge evaluation, duel:run_code, and unranked bot ELO', async () => {
        process.env.JWT_SECRET = 'phase6-algo-secret';
        delete process.env.USE_REDIS_ADAPTER;
        delete process.env.REDIS_URL;

        const challenge = {
            _id: '507f1f77bcf86cd799439077',
            type: 'CodeChallenge',
            language: 'JavaScript/TypeScript',
            tier: 'Basic',
            difficulty: 'Easy',
            topic: 'Algorithms',
            status: 'published',
            story: 'Add two numbers.',
            question: 'Write addNums(a, b) returning a + b.',
            starterCode: 'function addNums(a, b) {\n  return 0;\n}',
            functionName: 'addNums',
            timeLimitMs: 2000,
            explanation: 'Return a + b.',
            testCases: [
                { input: [2, 3], expected: 5, description: 'positive', isHidden: false },
                { input: [-4, 10], expected: 6, description: 'negative', isHidden: true },
            ],
        };

        Question.find = () => ({
            lean: async () => [challenge],
        });
        const botPlayerDoc = {
            userId: '507f1f77bcf86cd799439061',
            xp: 0,
            weeklyXp: 0,
            eloRating: 1280,
            duelStats: { wins: 0, losses: 0, draws: 0 },
            badges: [],
            async save() {
                return this;
            },
        };
        Player.findOne = () => {
            const p = Promise.resolve(botPlayerDoc);
            p.select = () => ({
                lean: async () => ({ eloRating: botPlayerDoc.eloRating }),
            });
            return p;
        };

        const httpServer = http.createServer();
        const io = initDuelServer(httpServer);
        await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
        const port = httpServer.address().port;

        const token = jwt.sign(
            {
                id: '507f1f77bcf86cd799439061',
                username: 'algo_player',
                displayName: 'Algo Player',
                role: 'user',
            },
            process.env.JWT_SECRET
        );
        const client = createEioPollingClient(port, token);

        try {
            await client.connect();
            await client.emit('duel:start_bot', {
                language: 'JavaScript/TypeScript',
                tier: 'Basic',
                duelMode: 'algorithm',
            });

            const matched = await client.waitFor('duel:matched');
            assert.equal(matched.duelMode, 'algorithm');
            assert.equal(matched.durationMs, ALGORITHM_DUEL_DURATION_MS);
            assert.equal(matched.questions.length, 1);
            assert.equal(matched.questions[0].type, 'CodeChallenge');
            assert.equal(matched.questions[0].testCases, undefined);
            assert.equal(matched.questions[0].sampleTests.length, 1);
            assert.equal(matched.players[0].eloRating, 1280);

            // Live sample run via duel:run_code
            await client.emit('duel:run_code', {
                roomId: matched.roomId,
                questionId: matched.questions[0].id,
                code: 'function addNums(a, b) { return a + b; }',
            });
            const runResult = await client.waitFor('duel:run_code_result');
            assert.equal(runResult.ok, true);
            assert.equal(runResult.totalCount, 1);
            assert.equal(runResult.passedCount, 1);
            assert.equal(runResult.allPassed, true);

            // Submit full solution via duel:submit_answer
            await client.emit('duel:submit_answer', {
                roomId: matched.roomId,
                questionId: matched.questions[0].id,
                answerPayload: { code: 'function addNums(a, b) { return a + b; }' },
            });
            const answerResult = await client.waitFor('duel:answer_result');
            assert.equal(answerResult.correct, true);
            assert.ok(answerResult.pointsEarned >= 100);
            assert.ok(answerResult.codeRunResult);
            assert.equal(answerResult.codeRunResult.passedCount, 2);
            assert.equal(answerResult.codeRunResult.allPassed, true);

            // Forfeit to conclude bot match immediately without waiting for bot timer
            await client.emit('duel:forfeit', { roomId: matched.roomId });
            const finished = await client.waitFor('duel:finished');
            assert.equal(finished.duelMode, 'algorithm');
            assert.equal(finished.eloAwards['507f1f77bcf86cd799439061'].eloDelta, 0);
            assert.equal(finished.players[0].eloDelta, 0);
        } finally {
            client.close();
            await new Promise((resolve) => io.close(resolve));
        }
    });

    it('updates ELO in PvP Algorithm Duel on duel:finished', async () => {
        process.env.JWT_SECRET = 'phase6-pvp-secret';
        delete process.env.USE_REDIS_ADAPTER;
        delete process.env.REDIS_URL;

        const challenges = [
            {
                _id: '507f1f77bcf86cd799439078',
                type: 'CodeChallenge',
                language: 'JavaScript/TypeScript',
                tier: 'Basic',
                difficulty: 'Easy',
                topic: 'Algorithms',
                status: 'published',
                story: 'Multiply two numbers.',
                question: 'Write mul(a, b).',
                starterCode: 'function mul(a, b) { return 0; }',
                functionName: 'mul',
                timeLimitMs: 2000,
                explanation: 'Return a * b.',
                testCases: [{ input: [3, 4], expected: 12, description: 'basic', isHidden: false }],
            },
            {
                _id: '507f1f77bcf86cd799439079',
                type: 'CodeChallenge',
                language: 'JavaScript/TypeScript',
                tier: 'Basic',
                difficulty: 'Easy',
                topic: 'Algorithms',
                status: 'published',
                story: 'Subtract two numbers.',
                question: 'Write sub(a, b).',
                starterCode: 'function sub(a, b) { return 0; }',
                functionName: 'sub',
                timeLimitMs: 2000,
                explanation: 'Return a - b.',
                testCases: [{ input: [7, 2], expected: 5, description: 'basic', isHidden: false }],
            },
        ];

        Question.find = () => ({
            lean: async () => challenges,
        });
        const pvpPlayers = {
            '507f1f77bcf86cd799439081': {
                userId: '507f1f77bcf86cd799439081',
                xp: 0,
                weeklyXp: 0,
                eloRating: 1200,
                duelStats: { wins: 0, losses: 0, draws: 0 },
                badges: [],
                async save() {
                    return this;
                },
            },
            '507f1f77bcf86cd799439082': {
                userId: '507f1f77bcf86cd799439082',
                xp: 0,
                weeklyXp: 0,
                eloRating: 1200,
                duelStats: { wins: 0, losses: 0, draws: 0 },
                badges: [],
                async save() {
                    return this;
                },
            },
        };
        Player.findOne = ({ userId }) => {
            const doc = pvpPlayers[String(userId)] || null;
            const p = Promise.resolve(doc);
            p.select = () => ({
                lean: async () => (doc ? { eloRating: doc.eloRating } : null),
            });
            return p;
        };

        const httpServer = http.createServer();
        const io = initDuelServer(httpServer);
        await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
        const port = httpServer.address().port;

        const tokenA = jwt.sign(
            { id: '507f1f77bcf86cd799439081', username: 'pvp_a', role: 'user' },
            process.env.JWT_SECRET
        );
        const tokenB = jwt.sign(
            { id: '507f1f77bcf86cd799439082', username: 'pvp_b', role: 'user' },
            process.env.JWT_SECRET
        );

        const clientA = createEioPollingClient(port, tokenA);
        const clientB = createEioPollingClient(port, tokenB);

        try {
            await clientA.connect();
            await clientB.connect();

            await clientA.emit('duel:join_queue', {
                language: 'JavaScript/TypeScript',
                tier: 'Basic',
                duelMode: 'algorithm',
            });
            await clientA.waitFor('duel:queued');

            await clientB.emit('duel:join_queue', {
                language: 'JavaScript/TypeScript',
                tier: 'Basic',
                duelMode: 'algorithm',
            });

            const [matchedA, matchedB] = await Promise.all([
                clientA.waitFor('duel:matched'),
                clientB.waitFor('duel:matched'),
            ]);
            assert.equal(matchedA.roomId, matchedB.roomId);
            assert.equal(matchedA.duelMode, 'algorithm');
            assert.equal(matchedA.questions.length, 2);

            const codeForQ = (q, correct) => {
                if (q.functionName === 'mul') {
                    return correct
                        ? 'function mul(a, b) { return a * b; }'
                        : 'function mul(a, b) { return a + b; }';
                }
                return correct
                    ? 'function sub(a, b) { return a - b; }'
                    : 'function sub(a, b) { return a + b; }';
            };

            // Player A answers both correctly, Player B answers both incorrectly -> Player A wins +16, Player B -16
            for (const q of matchedA.questions) {
                await clientA.emit('duel:submit_answer', {
                    roomId: matchedA.roomId,
                    questionId: q.id,
                    answerPayload: { code: codeForQ(q, true) },
                });
                await clientA.waitFor('duel:answer_result');
            }

            for (const q of matchedB.questions) {
                await clientB.emit('duel:submit_answer', {
                    roomId: matchedB.roomId,
                    questionId: q.id,
                    answerPayload: { code: codeForQ(q, false) },
                });
                await clientB.waitFor('duel:answer_result');
            }

            const finished = await clientA.waitFor('duel:finished');
            assert.equal(finished.winnerUserId, '507f1f77bcf86cd799439081');
            assert.equal(finished.eloAwards['507f1f77bcf86cd799439081'].eloDelta, 16);
            assert.equal(finished.eloAwards['507f1f77bcf86cd799439081'].eloAfter, 1216);
            assert.equal(finished.eloAwards['507f1f77bcf86cd799439082'].eloDelta, -16);
            assert.equal(finished.eloAwards['507f1f77bcf86cd799439082'].eloAfter, 1184);
            assert.equal(pvpPlayers['507f1f77bcf86cd799439081'].eloRating, 1216);
            assert.equal(pvpPlayers['507f1f77bcf86cd799439081'].duelStats.wins, 1);
            assert.equal(pvpPlayers['507f1f77bcf86cd799439082'].eloRating, 1184);
            assert.equal(pvpPlayers['507f1f77bcf86cd799439082'].duelStats.losses, 1);
        } finally {
            clientA.close();
            clientB.close();
            await new Promise((resolve) => io.close(resolve));
        }
    });
});
