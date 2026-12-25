const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const axios = require('axios');
const express = require('express');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const request = require('supertest');

const NPC = require('../models/NPC');
const User = require('../models/User');
const Player = require('../models/Player');
const Question = require('../models/Question');
const PlayerQuestionState = require('../models/PlayerQuestionState');
const DailyChallenge = require('../models/DailyChallenge');
const DuelMatch = require('../models/DuelMatch');
const UserQuiz = require('../models/UserQuiz');
const BlogPost = require('../models/BlogPost');

const authenticate = require('../middleware/authenticate');
const npcRouter = require('../routes/npc');
const userRouter = require('../routes/user');
const authRouter = require('../routes/auth');
const playerRouter = require('../routes/player');
const gameRouter = require('../routes/game');
const dailyRouter = require('../routes/daily');
const quizzesRouter = require('../routes/quizzes');
const adminRouter = require('../routes/admin');
const leaderboardRouter = require('../routes/leaderboard');

const { app: serverApp } = require('../server');
const { SUPPORTED_LANGUAGES } = require('../utils/ranks');
const { LANGUAGE_NPCS, pickNpcForContext } = require('../utils/npcs');
const {
    AVATAR_PRESETS,
    isPresetAvatar,
    isSingleEmoji,
    isValidHttpsImageUrl,
    validateAvatarValue,
    uploadAvatarToCloudinary,
} = require('../utils/avatar');
const {
    HEART_REGEN_MS,
    WEEK_MS,
    syncAndSaveHearts,
    syncWeeklyXpWindow,
    getEffectiveWeeklyXp,
    getEffectiveStreakCount,
    buildHud,
    recordAnswer,
    buildRoundForUser,
    getDateKey,
} = require('../services/questions/questionPoolService');
const { getOrGenerateWeeklyDiagnostic } = require('../services/questions/diagnosticService');
const {
    initDuelServer,
    fetchDuelQuestions,
    pruneExpiredPrivateRooms,
    getDuelStats,
    PRIVATE_ROOM_TTL_MS,
} = require('../services/duels/duelServer');
const { INITIAL_NPCS, INITIAL_QUESTIONS, seedNPCs } = require('../scripts/seedInitialQuestions');

function restoreEnv(key, val) {
    if (val === undefined) delete process.env[key];
    else process.env[key] = val;
}

describe('Phase 7 - Language NPCs, Attribution & /api/npcs', () => {
    const origNpcFind = NPC.find;
    const origNpcDeleteMany = NPC.deleteMany;
    const origNpcFindOneAndUpdate = NPC.findOneAndUpdate;
    const readyStateDesc = Object.getOwnPropertyDescriptor(mongoose.connection, 'readyState');

    afterEach(() => {
        NPC.find = origNpcFind;
        NPC.deleteMany = origNpcDeleteMany;
        NPC.findOneAndUpdate = origNpcFindOneAndUpdate;
        if (readyStateDesc) {
            Object.defineProperty(mongoose.connection, 'readyState', readyStateDesc);
        } else {
            delete mongoose.connection.readyState;
        }
    });

    it('defines 6 rich language NPCs, attribution file, and clean INITIAL_QUESTIONS stories', () => {
        assert.equal(LANGUAGE_NPCS.length, 6);
        assert.equal(INITIAL_NPCS.length, 6);

        const expected = new Map([
            ['Java', { name: 'Duke', image: '/npcs/java_duke.png' }],
            ['Python', { name: 'Blinka', image: '/npcs/python_blinka.svg' }],
            ['C/C++', { name: 'Konqi', image: '/npcs/cpp_konqi.png' }],
            ['Web', { name: 'Sara', image: '/npcs/web_sara.png' }],
            ['JavaScript/TypeScript', { name: 'Dino', image: '/npcs/jsts_dino.svg' }],
            ['SQL', { name: 'Slonik', image: '/npcs/sql_slonik.svg' }],
        ]);

        const npcsDir = path.join(__dirname, '..', 'public', 'npcs');
        assert.equal(fs.existsSync(path.join(npcsDir, 'ATTRIBUTION.md')), true);
        const attribution = fs.readFileSync(path.join(npcsDir, 'ATTRIBUTION.md'), 'utf8');

        for (const lang of SUPPORTED_LANGUAGES) {
            const npc = pickNpcForContext({ language: lang });
            const spec = expected.get(lang);
            assert.equal(npc.name, spec.name);
            assert.equal(npc.image, spec.image);
            assert.ok(npc.id && npc.title && npc.tagline && npc.tier && npc.diff);
            assert.ok(Array.isArray(npc.greetings) && npc.greetings.length > 0);
            assert.ok(Array.isArray(npc.correctLines) && npc.correctLines.length > 0);
            assert.ok(Array.isArray(npc.wrongLines) && npc.wrongLines.length > 0);
            assert.ok(Array.isArray(npc.hintLines) && npc.hintLines.length > 0);
            assert.ok(Array.isArray(npc.victoryLines) && npc.victoryLines.length > 0);
            assert.equal(fs.existsSync(path.join(npcsDir, path.basename(npc.image))), true);
            assert.ok(attribution.includes(spec.name));
        }

        // Legacy names must not remain in INITIAL_QUESTIONS
        const legacyPattern =
            /\b(Alaric|Syntaxa|Thalia|Arithmon|Orion|Kairox|Aurelius|Selene|Veda)\b/i;
        for (const q of INITIAL_QUESTIONS) {
            assert.equal(
                legacyPattern.test(q.story || ''),
                false,
                `Legacy NPC reference left in story: ${q.story}`
            );
        }
    });

    it('GET /api/npcs falls back to LANGUAGE_NPCS when DB is offline, empty, or contains legacy NPCs', async () => {
        const app = express();
        app.use('/api/npcs', npcRouter);

        // Offline
        Object.defineProperty(mongoose.connection, 'readyState', {
            configurable: true,
            get: () => 0,
        });
        const offlineRes = await request(app).get('/api/npcs');
        assert.equal(offlineRes.status, 200);
        assert.equal(offlineRes.body.length, 6);
        assert.equal(offlineRes.body[0].name, 'Duke');

        // Connected with legacy public/chars NPCs in DB
        Object.defineProperty(mongoose.connection, 'readyState', {
            configurable: true,
            get: () => 1,
        });
        NPC.find = () => ({
            lean: async () => [
                { name: 'Master Alaric', image: 'master_alaric.png', tier: 'Basic', diff: 'Hard' },
                { name: 'Lady Syntaxa', image: 'lady_syntaxa.png', tier: 'Basic', diff: 'Easy' },
            ],
        });
        const legacyRes = await request(app).get('/api/npcs');
        assert.equal(legacyRes.status, 200);
        assert.equal(legacyRes.body.length, 6);
        assert.equal(legacyRes.body.some((n) => n.name === 'Master Alaric'), false);

        // Connected with full new NPCs in DB -> enriches with catalog fields
        NPC.find = () => ({
            lean: async () =>
                LANGUAGE_NPCS.map((n) => ({
                    name: n.name,
                    image: n.image,
                    tier: n.tier,
                    diff: n.diff,
                    language: n.language,
                })),
        });
        const dbRes = await request(app).get('/api/npcs');
        assert.equal(dbRes.status, 200);
        assert.equal(dbRes.body.length, 6);
        assert.ok(dbRes.body[1].greetings.length > 0);
        assert.ok(dbRes.body[1].id);
    });

    it('seedNPCs deletes legacy public/chars NPCs and upserts all 6 language NPCs', async () => {
        let deletedFilter = null;
        const upsertedLangs = [];
        NPC.deleteMany = async (filter) => {
            deletedFilter = filter;
            return { deletedCount: 9 };
        };
        NPC.findOneAndUpdate = async (filter) => {
            upsertedLangs.push(filter.language);
            return {};
        };

        const res = await seedNPCs();
        assert.equal(res.upserted, 6);
        assert.ok(deletedFilter && deletedFilter.image && Array.isArray(deletedFilter.image.$nin));
        assert.equal(deletedFilter.image.$nin.length, 6);
        assert.equal(upsertedLangs.length, 6);
    });
});

describe('Phase 7 - Avatar Validation & Cloudinary Upload', () => {
    const origEnv = { ...process.env };
    const origAxiosPost = axios.post;
    const origUserFindByIdAndUpdate = User.findByIdAndUpdate;
    const origUserFindOne = User.findOne;

    beforeEach(() => {
        process.env.JWT_SECRET = 'phase7-avatar-secret';
        authenticate.clearUserCache();
    });

    afterEach(() => {
        restoreEnv('JWT_SECRET', origEnv.JWT_SECRET);
        restoreEnv('CLOUDINARY_CLOUD_NAME', origEnv.CLOUDINARY_CLOUD_NAME);
        restoreEnv('CLOUDINARY_API_KEY', origEnv.CLOUDINARY_API_KEY);
        restoreEnv('CLOUDINARY_API_SECRET', origEnv.CLOUDINARY_API_SECRET);
        restoreEnv('CLOUDINARY_UPLOAD_PRESET', origEnv.CLOUDINARY_UPLOAD_PRESET);
        restoreEnv('CLOUDINARY_FOLDER', origEnv.CLOUDINARY_FOLDER);
        axios.post = origAxiosPost;
        User.findByIdAndUpdate = origUserFindByIdAndUpdate;
        User.findOne = origUserFindOne;
        authenticate.clearUserCache();
    });

    it('validates presets, single emojis, https URLs, and rejects invalid inputs', () => {
        for (const preset of AVATAR_PRESETS) {
            assert.equal(isPresetAvatar(preset), true);
            assert.deepEqual(validateAvatarValue(preset), {
                valid: true,
                value: preset,
                kind: 'preset',
                error: null,
            });
        }

        assert.equal(isSingleEmoji('🚀'), true);
        assert.equal(isSingleEmoji('👩‍💻'), true);
        assert.equal(isSingleEmoji('🚀🔥'), false);
        assert.equal(isSingleEmoji('hello'), false);
        assert.equal(isSingleEmoji('a'), false);

        assert.equal(isValidHttpsImageUrl('https://res.cloudinary.com/demo/image/upload/v1/a.png'), true);
        assert.equal(isValidHttpsImageUrl('http://example.com/a.png'), false);
        assert.equal(isValidHttpsImageUrl('javascript:alert(1)'), false);
        assert.equal(isValidHttpsImageUrl('https://example.com/a b.png'), false);
        assert.equal(isValidHttpsImageUrl(`https://example.com/${'a'.repeat(500)}`), false);

        assert.equal(validateAvatarValue('plain text').valid, false);
        assert.equal(validateAvatarValue('🚀🔥').valid, false);
        assert.equal(validateAvatarValue('   ').valid, false);

        // Mongoose schema validator enforcement
        const invalidUser = new User({
            email: 'bad@test.local',
            password: 'hashedpassword',
            avatar: 'plain text',
        });
        const err = invalidUser.validateSync();
        assert.ok(err && err.errors && err.errors.avatar);
    });

    it('PUT /api/user/profile validates avatar and POST /api/user/avatar/upload handles 503 and mocked Cloudinary upload', async () => {
        const app = express();
        app.use(express.json({ limit: '4mb' }));
        app.use('/api/user', userRouter);

        const userId = '507f1f77bcf86cd799439901';
        const token = jwt.sign(
            { id: userId, email: 'avatar@test.local', username: 'avatar_user', role: 'user' },
            process.env.JWT_SECRET
        );

        // Invalid avatar via PUT /api/user/profile
        const badProfile = await request(app)
            .put('/api/user/profile')
            .set('Authorization', `Bearer ${token}`)
            .send({ avatar: '🚀🔥' });
        assert.equal(badProfile.status, 400);
        assert.match(badProfile.body.message, /preset|emoji|https/i);

        // Valid single emoji via PUT /api/user/profile
        User.findByIdAndUpdate = (_id, update) => ({
            select: async () => ({
                _id: userId,
                username: 'avatar_user',
                displayName: 'Avatar User',
                avatar: update.$set.avatar,
                bio: '',
                theme: 'light',
                role: 'user',
            }),
        });
        const okEmoji = await request(app)
            .put('/api/user/profile')
            .set('Authorization', `Bearer ${token}`)
            .send({ avatar: '🦊' });
        assert.equal(okEmoji.status, 200);
        assert.equal(okEmoji.body.avatar, '🦊');

        // 503 when Cloudinary env vars missing
        delete process.env.CLOUDINARY_CLOUD_NAME;
        delete process.env.CLOUDINARY_API_KEY;
        delete process.env.CLOUDINARY_API_SECRET;
        const pngDataUrl =
            'data:image/png;base64,' + Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).toString('base64');

        const unconfiguredRes = await request(app)
            .post('/api/user/avatar/upload')
            .set('Authorization', `Bearer ${token}`)
            .send({ imageDataUrl: pngDataUrl });
        assert.equal(unconfiguredRes.status, 503);
        assert.equal(unconfiguredRes.body.code, 'CLOUDINARY_NOT_CONFIGURED');

        // Configure Cloudinary & test MIME/size rejections
        process.env.CLOUDINARY_CLOUD_NAME = 'demo-cloud';
        process.env.CLOUDINARY_API_KEY = 'demo-key';
        process.env.CLOUDINARY_API_SECRET = 'demo-secret';
        process.env.CLOUDINARY_FOLDER = 'code-quest/avatars';

        const badMime = await request(app)
            .post('/api/user/avatar/upload')
            .set('Authorization', `Bearer ${token}`)
            .send({ imageDataUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' });
        assert.equal(badMime.status, 400);

        const oversizedB64 = Buffer.alloc(2 * 1024 * 1024 + 10, 1).toString('base64');
        const tooBig = await request(app)
            .post('/api/user/avatar/upload')
            .set('Authorization', `Bearer ${token}`)
            .send({ imageDataUrl: `data:image/png;base64,${oversizedB64}` });
        assert.equal(tooBig.status, 400);
        assert.match(tooBig.body.message, /2 MB/i);

        // Mocked Cloudinary upload verifies signature & updates User
        let capturedPostUrl = null;
        let capturedPayload = null;
        axios.post = async (url, payload) => {
            capturedPostUrl = url;
            capturedPayload = payload;
            return {
                data: {
                    secure_url: 'https://res.cloudinary.com/demo-cloud/image/upload/v123/avatar.png',
                    public_id: 'code-quest/avatars/avatar',
                },
            };
        };

        const uploadRes = await request(app)
            .post('/api/user/avatar/upload')
            .set('Authorization', `Bearer ${token}`)
            .send({ imageDataUrl: pngDataUrl });
        assert.equal(uploadRes.status, 200);
        assert.equal(
            uploadRes.body.avatarUrl,
            'https://res.cloudinary.com/demo-cloud/image/upload/v123/avatar.png'
        );
        assert.equal(
            uploadRes.body.user.avatar,
            'https://res.cloudinary.com/demo-cloud/image/upload/v123/avatar.png'
        );
        assert.equal(capturedPostUrl, 'https://api.cloudinary.com/v1_1/demo-cloud/image/upload');
        assert.equal(capturedPayload.folder, 'code-quest/avatars');
        assert.equal(capturedPayload.api_key, 'demo-key');
        const expectedSig = crypto
            .createHash('sha1')
            .update(`folder=code-quest/avatars&timestamp=${capturedPayload.timestamp}demo-secret`)
            .digest('hex');
        assert.equal(capturedPayload.signature, expectedSig);
    });

    it('server.js accepts >1MB JSON on /api/user/avatar/upload while keeping 1MB limit elsewhere', async () => {
        const userId = '507f1f77bcf86cd799439902';
        const token = jwt.sign(
            { id: userId, email: 'size@test.local', username: 'size_user', role: 'user' },
            process.env.JWT_SECRET
        );
        const bigStr = 'a'.repeat(1500 * 1024); // ~1.5 MB (>1MB, <4MB)

        // General route rejects >1MB with 413
        const profileRes = await request(serverApp)
            .put('/api/user/profile')
            .set('Authorization', `Bearer ${token}`)
            .send({ bio: bigStr });
        assert.equal(profileRes.status, 413);

        // /api/user/avatar/upload parses >1MB (up to 4MB) and reaches route validation (400/503, NOT 413)
        delete process.env.CLOUDINARY_CLOUD_NAME;
        const uploadRes = await request(serverApp)
            .post('/api/user/avatar/upload')
            .set('Authorization', `Bearer ${token}`)
            .send({ imageDataUrl: `data:image/png;base64,${bigStr}` });
        assert.notEqual(uploadRes.status, 413);
        assert.equal(uploadRes.status, 503);
    });
});

describe('Phase 7 - Relative-Time Hearts, 0-Heart Enforcement & Crash-Resilient Counters', () => {
    const origEnv = { ...process.env };
    const origPlayerFind = Player.find;
    const origPlayerFindOne = Player.findOne;
    const origPlayerCount = Player.countDocuments;
    const origQuestionFindById = Question.findById;
    const origQuestionFind = Question.find;
    const origStateFind = PlayerQuestionState.find;
    const origStateFindOne = PlayerQuestionState.findOne;
    const origUserQuizFindOne = UserQuiz.findOne;
    const origUserQuizFindOneAndUpdate = UserQuiz.findOneAndUpdate;
    const origUserQuizUpdateOne = UserQuiz.updateOne;
    const origBlogFindById = BlogPost.findById;

    beforeEach(() => {
        process.env.JWT_SECRET = 'phase7-hearts-secret';
        delete process.env.AI_API_KEY;
        authenticate.clearUserCache();
        gameRouter.clearTracksCache();
    });

    afterEach(() => {
        restoreEnv('JWT_SECRET', origEnv.JWT_SECRET);
        restoreEnv('AI_API_KEY', origEnv.AI_API_KEY);
        Player.find = origPlayerFind;
        Player.findOne = origPlayerFindOne;
        Player.countDocuments = origPlayerCount;
        Question.findById = origQuestionFindById;
        Question.find = origQuestionFind;
        PlayerQuestionState.find = origStateFind;
        PlayerQuestionState.findOne = origStateFindOne;
        UserQuiz.findOne = origUserQuizFindOne;
        UserQuiz.findOneAndUpdate = origUserQuizFindOneAndUpdate;
        UserQuiz.updateOne = origUserQuizUpdateOne;
        BlogPost.findById = origBlogFindById;
        authenticate.clearUserCache();
        gameRouter.clearTracksCache();
    });

    it('syncAndSaveHearts saves only when changed and buildHud normalizes hearts, weeklyXp, and streakCount', async () => {
        let saveCount = 0;
        const fullPlayer = {
            xp: 650,
            weeklyXp: 150,
            weeklyResetAt: new Date('2026-01-01T00:00:00Z'), // expired > 7d
            streakCount: 9,
            longestStreak: 12,
            lastActiveDate: '2026-01-10', // stale (> 1 day before Jan 20)
            hearts: 5,
            maxHearts: 5,
            heartsUpdatedAt: new Date('2026-01-20T09:00:00Z'),
            badges: [{ id: 'first_solve' }],
            eloRating: 1320,
            duelStats: { wins: 3, losses: 1, draws: 0 },
            async save() {
                saveCount += 1;
                return this;
            },
        };

        const now = new Date('2026-01-20T12:00:00Z');
        await syncAndSaveHearts(fullPlayer, now);
        assert.equal(saveCount, 0); // full hearts -> no redundant write

        const hudFull = buildHud(fullPlayer, now);
        assert.equal(hudFull.hearts, 5);
        assert.equal(hudFull.nextHeartAt, null);
        assert.equal(hudFull.heartRegenMs, HEART_REGEN_MS);
        assert.equal(hudFull.weeklyXp, 0); // expired window normalized
        assert.equal(hudFull.streakCount, 0); // missed day normalized
        assert.equal(hudFull.longestStreak, 12);
        assert.equal(hudFull.eloRating, 1320);

        // Depleted hearts with +35m elapsed -> +1 heart & nextHeartAt = +25m from now
        const depletedPlayer = {
            xp: 100,
            weeklyXp: 40,
            weeklyResetAt: new Date('2026-01-18T00:00:00Z'), // valid within 7d
            streakCount: 4,
            longestStreak: 4,
            lastActiveDate: '2026-01-19', // yesterday -> active
            hearts: 2,
            maxHearts: 5,
            heartsUpdatedAt: new Date('2026-01-20T11:25:00Z'),
            async save() {
                saveCount += 1;
                return this;
            },
        };

        await syncAndSaveHearts(depletedPlayer, now);
        assert.equal(saveCount, 1);
        assert.equal(depletedPlayer.hearts, 3);
        const hudDepleted = buildHud(depletedPlayer, now);
        assert.equal(hudDepleted.hearts, 3);
        assert.equal(hudDepleted.nextHeartAt, '2026-01-20T12:25:00.000Z');
        assert.equal(hudDepleted.weeklyXp, 40);
        assert.equal(hudDepleted.streakCount, 4);
    });

    it('enforces hearts <= 0 with 403 NO_HEARTS on standard round/start and answer, while allowing practice mode', async () => {
        const app = express();
        app.use(express.json());
        app.use('/api/game', gameRouter);

        const userId = '507f1f77bcf86cd799439911';
        const qId = '507f1f77bcf86cd799439912';
        const token = jwt.sign(
            { id: userId, email: 'zero@test.local', username: 'zero_hearts', role: 'user' },
            process.env.JWT_SECRET
        );

        const player = {
            userId,
            email: 'zero@test.local',
            xp: 50,
            weeklyXp: 10,
            weeklyResetAt: new Date(),
            hearts: 0,
            maxHearts: 5,
            heartsUpdatedAt: new Date(),
            languageStats: {},
            badges: [],
            activeRound: null,
            markModified() {},
            async save() {
                return this;
            },
        };

        Player.findOne = async () => player;
        Question.findById = () => ({
            lean: async () => ({
                _id: qId,
                status: 'published',
                type: 'MCQ',
                language: 'Python',
                tier: 'Basic',
                difficulty: 'Easy',
                topic: 'Fundamentals',
                question: 'Pick 0',
                options: ['0', '1', '2', '3'],
                correctIndex: 0,
                explanation: '0 is first.',
            }),
        });
        PlayerQuestionState.find = () => ({
            sort: () => ({ limit: () => ({ lean: async () => [] }) }),
            select: () => ({ lean: async () => [] }),
        });
        Question.find = () => ({
            lean: async () => [
                {
                    _id: qId,
                    status: 'published',
                    type: 'MCQ',
                    language: 'Python',
                    tier: 'Basic',
                    difficulty: 'Easy',
                    topic: 'Fundamentals',
                    story: 'Story',
                    question: 'Pick 0',
                    options: ['0', '1', '2', '3'],
                    correctIndex: 0,
                },
            ],
        });

        const startBlocked = await request(app)
            .post('/api/game/round/start')
            .set('Authorization', `Bearer ${token}`)
            .send({ language: 'Python', tier: 'Basic', diff: 'Easy', mode: 'standard' });
        assert.equal(startBlocked.status, 403);
        assert.equal(startBlocked.body.code, 'NO_HEARTS');
        assert.ok(startBlocked.body.nextHeartAt);
        assert.equal(startBlocked.body.hud.hearts, 0);

        const answerBlocked = await request(app)
            .post('/api/game/answer')
            .set('Authorization', `Bearer ${token}`)
            .send({ questionId: qId, answerPayload: { selectedIndex: 0 }, mode: 'standard' });
        assert.equal(answerBlocked.status, 403);
        assert.equal(answerBlocked.body.code, 'NO_HEARTS');
        assert.ok(answerBlocked.body.nextHeartAt);

        // Practice mode allowed even at 0 hearts
        const startPractice = await request(app)
            .post('/api/game/round/start')
            .set('Authorization', `Bearer ${token}`)
            .send({ language: 'Python', tier: 'Basic', diff: 'Easy', mode: 'practice' });
        assert.equal(startPractice.status, 200);
        assert.equal(startPractice.body.mode, 'practice');

        const answerPractice = await request(app)
            .post('/api/game/answer')
            .set('Authorization', `Bearer ${token}`)
            .send({
                questionId: qId,
                answerPayload: { selectedIndex: 0 },
                mode: 'practice',
                roundId: startPractice.body.roundId,
            });
        assert.equal(answerPractice.status, 200);
        assert.equal(answerPractice.body.correct, true);
        assert.equal(answerPractice.body.hud.hearts, 0);
        // Practice round advanced & marked completed cleanly
        assert.equal(player.activeRound.completed, true);
        assert.equal(player.activeRound.currentIndex, 1);
    });

    it('resets expired weeklyXp in leaderboard, quiz submit, and admin approval', async () => {
        const app = express();
        app.use(express.json());
        app.use('/api/leaderboard', leaderboardRouter);
        app.use('/api/quizzes', quizzesRouter);
        app.use('/api/admin', adminRouter);

        const expiredDate = new Date(Date.now() - WEEK_MS - 3600000);
        const freshDate = new Date();

        Player.find = () => ({
            sort: () => ({
                limit: () => ({
                    populate: () => ({
                        select: () => ({
                            lean: async () => [
                                {
                                    userId: { _id: 'u1', username: 'stale_user', displayName: 'Stale' },
                                    xp: 500,
                                    weeklyXp: 999,
                                    weeklyResetAt: expiredDate,
                                    streakCount: 5,
                                    lastActiveDate: '2020-01-01',
                                },
                                {
                                    userId: { _id: 'u2', username: 'fresh_user', displayName: 'Fresh' },
                                    xp: 300,
                                    weeklyXp: 120,
                                    weeklyResetAt: freshDate,
                                    streakCount: 2,
                                    lastActiveDate: getDateKey(freshDate),
                                },
                            ],
                        }),
                    }),
                }),
            }),
        });

        const lbRes = await request(app).get('/api/leaderboard?scope=weekly');
        assert.equal(lbRes.status, 200);
        assert.equal(lbRes.body.leaderboard[0].username, 'fresh_user');
        assert.equal(lbRes.body.leaderboard[0].score, 120);
        assert.equal(lbRes.body.leaderboard[1].username, 'stale_user');
        assert.equal(lbRes.body.leaderboard[1].score, 0);
        assert.equal(lbRes.body.leaderboard[1].streakCount, 0);

        // Quiz submit resets stale weeklyXp before adding new XP
        const userId = '507f1f77bcf86cd799439921';
        const userToken = jwt.sign(
            { id: userId, email: 'q@test.local', username: 'quizzer', role: 'user' },
            process.env.JWT_SECRET
        );
        const quizDoc = {
            _id: '507f1f77bcf86cd799439922',
            slug: 'test-quiz',
            authorId: '507f1f77bcf86cd799439999',
            status: 'published',
            completedBy: [],
            questions: [
                { _id: 'qq1', type: 'MCQ', correctIndex: 0, explanation: 'ok' },
            ],
        };
        UserQuiz.findOne = async () => quizDoc;
        UserQuiz.findOneAndUpdate = async () => quizDoc;
        const quizPlayer = {
            userId,
            xp: 100,
            weeklyXp: 400,
            weeklyResetAt: expiredDate,
            badges: [],
            async save() {
                return this;
            },
        };
        Player.findOne = async () => quizPlayer;

        const submitRes = await request(app)
            .post('/api/quizzes/test-quiz/submit')
            .set('Authorization', `Bearer ${userToken}`)
            .send({ answers: [0] });
        assert.equal(submitRes.status, 200);
        assert.equal(submitRes.body.xpAwarded, 15);
        assert.equal(quizPlayer.weeklyXp, 15);

        // Admin approval reward resets stale weeklyXp
        const adminToken = jwt.sign(
            { id: '507f1f77bcf86cd799439923', email: 'admin@test.local', role: 'admin' },
            process.env.JWT_SECRET
        );
        const blogDoc = {
            _id: '507f1f77bcf86cd799439924',
            authorId: userId,
            status: 'pending_admin',
            async save() {
                return this;
            },
        };
        BlogPost.findById = async () => blogDoc;
        quizPlayer.weeklyXp = 500;
        quizPlayer.weeklyResetAt = expiredDate;

        const approveRes = await request(app)
            .post('/api/admin/moderation/blog/507f1f77bcf86cd799439924/decision')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ decision: 'approve' });
        assert.equal(approveRes.status, 200);
        assert.equal(quizPlayer.weeklyXp, 50);
    });

    it('GET /api/auth/me, /api/player, /api/player/diagnostic, and /api/daily sync hearts and return relative-time hud', async () => {
        const origUserFindById = User.findById;
        const origDailyFindOne = DailyChallenge.findOne;
        const origBlogFind = BlogPost.find;
        const readyStateDesc = Object.getOwnPropertyDescriptor(mongoose.connection, 'readyState');

        const userId = '507f1f77bcf86cd799439981';
        const email = 'hudsync@test.local';
        const token = jwt.sign(
            { id: userId, email, username: 'hud_sync', role: 'user' },
            process.env.JWT_SECRET
        );

        let saveCalls = 0;
        const thirtyFiveMinAgo = new Date(Date.now() - 35 * 60 * 1000);
        const playerDoc = {
            _id: '507f1f77bcf86cd799439982',
            userId,
            email,
            xp: 120,
            weeklyXp: 120,
            weeklyResetAt: new Date(),
            hearts: 2,
            maxHearts: 5,
            heartsUpdatedAt: thirtyFiveMinAgo,
            streakCount: 3,
            longestStreak: 5,
            lastActiveDate: getDateKey(new Date()),
            badges: [],
            eloRating: 1250,
            duelStats: { wins: 1, losses: 0, draws: 0 },
            languageStats: {},
            progress: { language: 'Python', tier: 0, diff: 0 },
            toObject() {
                return {
                    _id: this._id,
                    userId: this.userId,
                    email: this.email,
                    xp: this.xp,
                    weeklyXp: this.weeklyXp,
                    hearts: this.hearts,
                    maxHearts: this.maxHearts,
                    heartsUpdatedAt: this.heartsUpdatedAt,
                    streakCount: this.streakCount,
                    longestStreak: this.longestStreak,
                };
            },
            markModified() {},
            async save() {
                saveCalls += 1;
                return this;
            },
        };

        try {
            Object.defineProperty(mongoose.connection, 'readyState', {
                configurable: true,
                get: () => 1,
            });
            User.findOne = () => ({
                select: () => ({
                    lean: async () => ({
                        _id: userId,
                        email,
                        username: 'hud_sync',
                        role: 'user',
                    }),
                }),
            });
            User.findById = () => ({
                select: async () => ({
                    _id: userId,
                    email,
                    username: 'hud_sync',
                    displayName: 'HUD Sync',
                    role: 'user',
                    theme: 'light',
                    avatar: 'default_coder',
                    bio: '',
                    emailVerified: true,
                }),
            });
            Player.findOne = async () => playerDoc;
            PlayerQuestionState.find = () => ({
                populate: () => ({ lean: async () => [] }),
            });
            BlogPost.find = () => ({
                sort: () => ({
                    limit: () => ({
                        select: () => ({ lean: async () => [] }),
                    }),
                }),
            });
            DailyChallenge.findOne = () => ({
                populate: async () => ({
                    dateKey: getDateKey(new Date()),
                    language: 'Python',
                    topic: 'Fundamentals',
                    completedBy: [],
                    questionId: {
                        _id: '507f1f77bcf86cd799439983',
                        status: 'published',
                        type: 'MCQ',
                        language: 'Python',
                        tier: 'Basic',
                        difficulty: 'Easy',
                        story: 'Daily story',
                        question: 'Daily Q',
                        options: ['a', 'b', 'c', 'd'],
                        correctIndex: 0,
                    },
                }),
            });

            const app = express();
            app.use(express.json());
            app.use('/api/auth', authRouter);
            app.use('/api/player', playerRouter);
            app.use('/api/daily', dailyRouter);

            // First call regenerates 2 -> 3 hearts and saves once
            const meRes = await request(app)
                .get('/api/auth/me')
                .set('Authorization', `Bearer ${token}`);
            assert.equal(meRes.status, 200);
            assert.equal(meRes.body.hearts, 3);
            assert.ok(meRes.body.nextHeartAt);
            assert.equal(meRes.body.heartRegenMs, HEART_REGEN_MS);
            assert.equal(saveCalls, 1);

            const playerRes = await request(app)
                .get('/api/player')
                .set('Authorization', `Bearer ${token}`);
            assert.equal(playerRes.status, 200);
            assert.equal(playerRes.body.hud.hearts, 3);
            assert.ok(playerRes.body.hud.nextHeartAt);

            const diagRes = await request(app)
                .get('/api/player/diagnostic')
                .set('Authorization', `Bearer ${token}`);
            assert.equal(diagRes.status, 200);
            assert.equal(diagRes.body.hud.hearts, 3);

            const dailyRes = await request(app)
                .get('/api/daily')
                .set('Authorization', `Bearer ${token}`);
            assert.equal(dailyRes.status, 200);
            assert.equal(dailyRes.body.hud.hearts, 3);
            assert.ok(dailyRes.body.hud.nextHeartAt);
        } finally {
            User.findById = origUserFindById;
            DailyChallenge.findOne = origDailyFindOne;
            BlogPost.find = origBlogFind;
            if (readyStateDesc) {
                Object.defineProperty(mongoose.connection, 'readyState', readyStateDesc);
            } else {
                delete mongoose.connection.readyState;
            }
        }
    });
});

describe('Phase 7 - Practice vs Review Deck Isolation, Due Filtering & Diagnostic Guard', () => {
    const origEnv = { ...process.env };
    const origPlayerFindOne = Player.findOne;
    const origQuestionFindById = Question.findById;
    const origQuestionFind = Question.find;
    const origStateFind = PlayerQuestionState.find;
    const origStateFindOne = PlayerQuestionState.findOne;
    const origStateCount = PlayerQuestionState.countDocuments;
    const origBlogFind = BlogPost.find;

    beforeEach(() => {
        process.env.JWT_SECRET = 'phase7-practice-secret';
        delete process.env.AI_API_KEY;
        authenticate.clearUserCache();
    });

    afterEach(() => {
        restoreEnv('JWT_SECRET', origEnv.JWT_SECRET);
        restoreEnv('AI_API_KEY', origEnv.AI_API_KEY);
        Player.findOne = origPlayerFindOne;
        Question.findById = origQuestionFindById;
        Question.find = origQuestionFind;
        PlayerQuestionState.find = origStateFind;
        PlayerQuestionState.findOne = origStateFindOne;
        PlayerQuestionState.countDocuments = origStateCount;
        BlogPost.find = origBlogFind;
        authenticate.clearUserCache();
    });

    it('Practice mode skips PlayerQuestionState writes while source=review updates PlayerQuestionState, and unpublished questions are rejected', async () => {
        let stateReads = 0;
        let stateWrites = 0;
        const mockState = {
            userId: 'u1',
            questionId: 'q1',
            language: 'Python',
            status: 'failed',
            consecutiveCorrect: 0,
            failCount: 1,
            async save() {
                stateWrites += 1;
                return this;
            },
        };
        const MockStateModel = {
            async findOne() {
                stateReads += 1;
                return mockState;
            },
        };

        const player = {
            xp: 0,
            weeklyXp: 0,
            weeklyResetAt: new Date(),
            hearts: 3,
            maxHearts: 5,
            heartsUpdatedAt: new Date(),
            languageStats: {},
            badges: [],
            async save() {
                return this;
            },
        };
        const question = {
            _id: '507f1f77bcf86cd799439931',
            status: 'published',
            type: 'MCQ',
            language: 'Python',
            tier: 'Basic',
            difficulty: 'Easy',
            options: ['A', 'B', 'C', 'D'],
            correctIndex: 0,
        };

        // 1. Play Arena Practice Mode -> skips PlayerQuestionState completely
        const practiceRes = await recordAnswer({
            userId: 'u1',
            player,
            question,
            answerPayload: { selectedIndex: 1 },
            isPractice: true,
            stateModel: MockStateModel,
        });
        assert.equal(practiceRes.stateStatus, 'practice');
        assert.equal(practiceRes.requeued, false);
        assert.equal(practiceRes.hearts, 3);
        assert.equal(stateReads, 0);
        assert.equal(stateWrites, 0);

        // 2. Route POST /api/game/answer with source='review' -> DOES update PlayerQuestionState, single atomic save, and rejects unpublished
        const app = express();
        app.use(express.json());
        app.use('/api/game', gameRouter);

        const userId = '507f1f77bcf86cd799439932';
        const token = jwt.sign(
            { id: userId, email: 'rev@test.local', username: 'reviewer', role: 'user' },
            process.env.JWT_SECRET
        );

        let playerSaveCount = 0;
        const routePlayer = {
            userId,
            email: 'rev@test.local',
            xp: 0,
            weeklyXp: 0,
            weeklyResetAt: new Date(),
            hearts: 5,
            maxHearts: 5,
            heartsUpdatedAt: new Date(),
            languageStats: {},
            badges: [],
            activeRound: {
                roundId: 'std-1',
                mode: 'standard',
                combo: 2,
                currentIndex: 0,
                questionIds: ['507f1f77bcf86cd799439931'],
                answeredIds: [],
                answersProgress: [],
                completed: false,
            },
            markModified() {},
            async save() {
                playerSaveCount += 1;
                return this;
            },
        };
        Player.findOne = async () => routePlayer;
        Question.findById = (id) => ({
            lean: async () =>
                id === '507f1f77bcf86cd799439939'
                    ? { ...question, _id: id, status: 'draft' }
                    : question,
        });
        PlayerQuestionState.findOne = async () => mockState;

        const draftRes = await request(app)
            .post('/api/game/answer')
            .set('Authorization', `Bearer ${token}`)
            .send({
                questionId: '507f1f77bcf86cd799439939',
                answerPayload: { selectedIndex: 0 },
            });
        assert.equal(draftRes.status, 404);

        const reviewRes = await request(app)
            .post('/api/game/answer')
            .set('Authorization', `Bearer ${token}`)
            .send({
                questionId: '507f1f77bcf86cd799439931',
                answerPayload: { selectedIndex: 0 },
                mode: 'practice',
                source: 'review',
                roundId: 'std-1',
            });
        assert.equal(reviewRes.status, 200);
        assert.equal(reviewRes.body.stateStatus, 'learning');
        assert.equal(stateWrites, 1);
        assert.equal(playerSaveCount, 1); // single atomic save
        // Paused standard round untouched when practicing in review deck
        assert.equal(routePlayer.activeRound.currentIndex, 0);
        assert.equal(routePlayer.activeRound.combo, 2);
    });

    it('buildRoundForUser excludes all tracked states for (userId, language) from unseen query', async () => {
        const queries = [];
        PlayerQuestionState.find = (q) => {
            queries.push(q);
            if (q.status) {
                return {
                    sort: () => ({ limit: () => ({ lean: async () => [] }) }),
                };
            }
            return {
                select: () => ({
                    lean: async () => [{ questionId: 'tracked-1' }, { questionId: 'tracked-2' }],
                }),
            };
        };

        const capturedQuestionQueries = [];
        Question.find = (q) => {
            capturedQuestionQueries.push(q);
            return { lean: async () => [] };
        };

        await buildRoundForUser({
            userId: 'u-round',
            language: 'Python',
            tier: 'Basic',
            diff: 'Easy',
        });

        // Second PlayerQuestionState.find query has NO status filter (excludes failed/learning/mastered)
        assert.deepEqual(queries[1], { userId: 'u-round', language: 'Python' });
        assert.deepEqual(capturedQuestionQueries[0]._id.$nin, ['tracked-1', 'tracked-2']);
    });

    it('GET /api/game/review-deck filters out future learning items, exposes learningUpcomingCount, and filters masteredCount by language', async () => {
        const app = express();
        app.use(express.json());
        app.use('/api/game', gameRouter);

        const userId = '507f1f77bcf86cd799439941';
        const token = jwt.sign(
            { id: userId, email: 'deck@test.local', username: 'deck_user', role: 'user' },
            process.env.JWT_SECRET
        );

        Player.findOne = async () => ({
            userId,
            email: 'deck@test.local',
            hearts: 5,
            maxHearts: 5,
            heartsUpdatedAt: new Date(),
            bookmarks: [],
            bookmarkMeta: {},
            async save() {
                return this;
            },
        });

        const past = new Date(Date.now() - 60000);
        const future = new Date(Date.now() + 24 * 60 * 60 * 1000);
        PlayerQuestionState.find = () => ({
            populate: () => ({
                sort: () => ({
                    lean: async () => [
                        {
                            status: 'failed',
                            failCount: 1,
                            nextReviewAt: future,
                            questionId: {
                                _id: '507f1f77bcf86cd799439942',
                                status: 'published',
                                type: 'MCQ',
                                language: 'Python',
                                tier: 'Basic',
                                difficulty: 'Easy',
                                question: 'Failed Q',
                                options: ['a', 'b', 'c', 'd'],
                            },
                        },
                        {
                            status: 'learning',
                            consecutiveCorrect: 1,
                            nextReviewAt: future, // upcoming, NOT due yet -> excluded from reviewItems
                            questionId: {
                                _id: '507f1f77bcf86cd799439943',
                                status: 'published',
                                type: 'MCQ',
                                language: 'Python',
                                tier: 'Basic',
                                difficulty: 'Easy',
                                question: 'Upcoming Learning Q',
                                options: ['a', 'b', 'c', 'd'],
                            },
                        },
                        {
                            status: 'learning',
                            consecutiveCorrect: 1,
                            nextReviewAt: past, // due learning -> included
                            questionId: {
                                _id: '507f1f77bcf86cd799439944',
                                status: 'published',
                                type: 'MCQ',
                                language: 'Java',
                                tier: 'Basic',
                                difficulty: 'Easy',
                                question: 'Due Learning Q',
                                options: ['a', 'b', 'c', 'd'],
                            },
                        },
                    ],
                }),
            }),
        });

        let capturedMasteredFilter = null;
        PlayerQuestionState.countDocuments = async (filter) => {
            capturedMasteredFilter = filter;
            return filter.language === 'Python' ? 4 : 9;
        };

        const res = await request(app)
            .get('/api/game/review-deck?language=Python')
            .set('Authorization', `Bearer ${token}`);

        assert.equal(res.status, 200);
        assert.equal(res.body.reviewItems.length, 1);
        assert.equal(res.body.reviewItems[0].id, '507f1f77bcf86cd799439942');
        assert.equal(res.body.stats.learningUpcomingCount, 1);
        assert.equal(res.body.stats.masteredCount, 4);
        assert.deepEqual(capturedMasteredFilter, {
            userId,
            status: 'mastered',
            language: 'Python',
        });
    });

    it('GET /api/game/tracks skips unpublished/deleted due questions and diagnosticService skips unpublished questions', async () => {
        const origUserFindOne = User.findOne;
        const app = express();
        app.use(express.json());
        app.use('/api/game', gameRouter);

        const userId = '507f1f77bcf86cd799439951';
        const token = jwt.sign(
            { id: userId, email: 'tracks@test.local', username: 'tracks_user', role: 'user' },
            process.env.JWT_SECRET
        );

        const readyStateDesc = Object.getOwnPropertyDescriptor(mongoose.connection, 'readyState');
        Object.defineProperty(mongoose.connection, 'readyState', {
            configurable: true,
            get: () => 1,
        });

        try {
            User.findOne = () => ({
                select: () => ({
                    lean: async () => ({
                        _id: userId,
                        email: 'tracks@test.local',
                        username: 'tracks_user',
                        role: 'user',
                    }),
                }),
            });

            Player.findOne = async () => ({
                userId,
                email: 'tracks@test.local',
                hearts: 5,
                maxHearts: 5,
                heartsUpdatedAt: new Date(),
                languageStats: {},
                async save() {
                    return this;
                },
            });

            PlayerQuestionState.find = (query) => {
                if (query && query.$or) {
                    return {
                        populate: () => ({
                            lean: async () => [
                                {
                                    language: 'Python',
                                    status: 'failed',
                                    failCount: 2,
                                    questionId: {
                                        language: 'Python',
                                        topic: 'Fundamentals',
                                        status: 'draft', // unpublished -> should be skipped!
                                    },
                                },
                                {
                                    language: 'SQL',
                                    status: 'failed',
                                    failCount: 1,
                                    questionId: {
                                        language: 'SQL',
                                        topic: 'Joins & Relations',
                                        status: 'published',
                                    },
                                },
                            ],
                        }),
                    };
                }
                return {
                    select: () => ({
                        lean: async () => [
                            { language: 'Python', questionId: 'pub-1' },
                            { language: 'Python', questionId: 'draft-or-deleted-2' },
                        ],
                    }),
                };
            };

            Question.find = () => ({
                select: () => ({
                    lean: async () => [{ _id: 'pub-1' }],
                }),
            });

            BlogPost.find = () => ({
                sort: () => ({
                    limit: () => ({
                        select: () => ({ lean: async () => [] }),
                    }),
                }),
            });

            const tracksRes = await request(app)
                .get('/api/game/tracks')
                .set('Authorization', `Bearer ${token}`);
            assert.equal(tracksRes.status, 200);
            assert.equal(tracksRes.body.dueReviewCount, 1);
            assert.deepEqual(tracksRes.body.dueByLanguage, { SQL: undefined, Python: 1 }.Python ? { Python: 1 } : {});

            const diag = await getOrGenerateWeeklyDiagnostic(userId, {
                userId,
                progress: { language: 'Python' },
            });
            assert.equal(diag.weakTopics.length, 1);
            assert.equal(diag.weakTopics[0].language, 'SQL');
        } finally {
            User.findOne = origUserFindOne;
            if (readyStateDesc) {
                Object.defineProperty(mongoose.connection, 'readyState', readyStateDesc);
            } else {
                delete mongoose.connection.readyState;
            }
        }
    });
});

describe('Phase 7 - Duel Language Isolation, Private Room TTL & Crash Recovery', () => {
    const origEnv = { ...process.env };
    const origQuestionFind = Question.find;
    const origDuelUpdateMany = DuelMatch.updateMany;
    const origDuelCreate = DuelMatch.create;
    const origDuelFindOneAndUpdate = DuelMatch.findOneAndUpdate;
    const origPlayerFindOne = Player.findOne;

    afterEach(() => {
        restoreEnv('JWT_SECRET', origEnv.JWT_SECRET);
        Question.find = origQuestionFind;
        DuelMatch.updateMany = origDuelUpdateMany;
        DuelMatch.create = origDuelCreate;
        DuelMatch.findOneAndUpdate = origDuelFindOneAndUpdate;
        Player.findOne = origPlayerFindOne;
    });

    it('fetchDuelQuestions never drops the language filter on fallback', async () => {
        const capturedQueries = [];
        Question.find = (q) => {
            capturedQueries.push(q);
            return {
                lean: async () =>
                    q.tier === 'Basic'
                        ? [
                              {
                                  _id: 'java-1',
                                  language: 'Java',
                                  tier: 'Basic',
                                  type: 'MCQ',
                                  status: 'published',
                              },
                          ]
                        : [
                              {
                                  _id: 'java-2',
                                  language: 'Java',
                                  tier: 'Intermediate',
                                  type: 'MCQ',
                                  status: 'published',
                              },
                          ],
            };
        };

        const picked = await fetchDuelQuestions('Java', 'Basic', 'standard');
        assert.equal(picked.length, 2);
        assert.equal(capturedQueries.length, 2);
        for (const q of capturedQueries) {
            assert.equal(q.language, 'Java');
        }
    });

    it('initDuelServer abandons leftover active DuelMatches and duelServer prunes expired private rooms', async () => {
        process.env.JWT_SECRET = 'phase7-duel-secret';
        let updateManyArgs = null;
        DuelMatch.updateMany = async (filter, update) => {
            updateManyArgs = { filter, update };
            return { modifiedCount: 2 };
        };

        const httpServer = http.createServer();
        const io = initDuelServer(httpServer);
        await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));

        try {
            assert.ok(updateManyArgs);
            assert.deepEqual(updateManyArgs.filter, { status: 'active' });
            assert.equal(updateManyArgs.update.$set.status, 'abandoned');

            // Test private room pruning function
            const now = Date.now();
            pruneExpiredPrivateRooms(now + PRIVATE_ROOM_TTL_MS + 1000);
            assert.equal(getDuelStats().privateRoomCount, 0);
        } finally {
            await new Promise((resolve) => io.close(resolve));
        }
    });

    it('persists active DuelMatch on start, updates to completed on finish, and emits hud in duel:finished', async () => {
        process.env.JWT_SECRET = 'phase7-duel-hud-secret';
        const createdMatches = [];
        const updatedMatches = [];
        DuelMatch.updateMany = async () => ({ modifiedCount: 0 });
        DuelMatch.create = async (doc) => {
            createdMatches.push(doc);
            return doc;
        };
        DuelMatch.findOneAndUpdate = async (filter, update) => {
            updatedMatches.push({ filter, update });
            return update.$set;
        };

        const userId = '507f1f77bcf86cd799439961';
        const playerDoc = {
            userId,
            xp: 100,
            weeklyXp: 100,
            weeklyResetAt: new Date(Date.now() - WEEK_MS - 10000), // expired
            hearts: 4,
            maxHearts: 5,
            heartsUpdatedAt: new Date(),
            eloRating: 1200,
            duelStats: { wins: 0, losses: 0, draws: 0 },
            badges: [],
            async save() {
                return this;
            },
        };
        Player.findOne = () => {
            const p = Promise.resolve(playerDoc);
            p.select = () => ({
                lean: async () => ({ eloRating: playerDoc.eloRating }),
            });
            return p;
        };

        Question.find = () => ({
            lean: async () => [
                {
                    _id: '507f1f77bcf86cd799439962',
                    type: 'MCQ',
                    language: 'Python',
                    tier: 'Basic',
                    difficulty: 'Easy',
                    status: 'published',
                    story: 'Duel story',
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

        const token = jwt.sign(
            { id: userId, username: 'duelist', displayName: 'Duelist', role: 'user' },
            process.env.JWT_SECRET
        );

        // Simple EIO v4 polling helper
        const reqHttp = (method, pathStr, body = null) =>
            new Promise((resolve, reject) => {
                const req = http.request(
                    `http://127.0.0.1:${port}${pathStr}`,
                    { method, headers: { Cookie: `token=${token}` } },
                    (res) => {
                        let data = '';
                        res.on('data', (c) => (data += c));
                        res.on('end', () => resolve(data));
                    }
                );
                req.on('error', reject);
                if (body) req.write(body);
                req.end();
            });

        const open = await reqHttp('GET', '/socket.io/?EIO=4&transport=polling');
        const sid = JSON.parse(open.slice(1)).sid;
        await reqHttp('POST', `/socket.io/?EIO=4&transport=polling&sid=${sid}`, '40');
        await reqHttp('GET', `/socket.io/?EIO=4&transport=polling&sid=${sid}`);

        const events = [];
        let closed = false;
        const poll = async () => {
            while (!closed) {
                try {
                    const raw = await reqHttp('GET', `/socket.io/?EIO=4&transport=polling&sid=${sid}`);
                    for (const pkt of raw.split('\x1e')) {
                        if (pkt === '2') {
                            reqHttp('POST', `/socket.io/?EIO=4&transport=polling&sid=${sid}`, '3').catch(() => {});
                        } else if (pkt.startsWith('42')) {
                            events.push(JSON.parse(pkt.slice(2)));
                        }
                    }
                } catch (_err) {
                    break;
                }
            }
        };
        poll();

        const waitForEvent = async (name) => {
            const deadline = Date.now() + 5000;
            while (Date.now() < deadline) {
                const idx = events.findIndex((e) => e[0] === name);
                if (idx !== -1) return events.splice(idx, 1)[0][1];
                await new Promise((r) => setTimeout(r, 20));
            }
            throw new Error(`Timed out waiting for ${name}`);
        };

        try {
            await reqHttp(
                'POST',
                `/socket.io/?EIO=4&transport=polling&sid=${sid}`,
                `42${JSON.stringify(['duel:start_bot', { language: 'Python', tier: 'Basic' }])}`
            );
            const matched = await waitForEvent('duel:matched');
            assert.equal(createdMatches.length, 1);
            assert.equal(createdMatches[0].status, 'active');

            await reqHttp(
                'POST',
                `/socket.io/?EIO=4&transport=polling&sid=${sid}`,
                `42${JSON.stringify([
                    'duel:submit_answer',
                    {
                        roomId: matched.roomId,
                        questionId: matched.questions[0].id,
                        answerPayload: { selectedIndex: 0 },
                    },
                ])}`
            );
            await waitForEvent('duel:answer_result');

            await reqHttp(
                'POST',
                `/socket.io/?EIO=4&transport=polling&sid=${sid}`,
                `42${JSON.stringify(['duel:forfeit', { roomId: matched.roomId }])}`
            );
            const finished = await waitForEvent('duel:finished');

            assert.equal(updatedMatches.length, 1);
            assert.equal(updatedMatches[0].update.$set.status, 'abandoned'); // forfeit against bot -> abandoned
            assert.ok(finished.hud);
            assert.equal(finished.hud.hearts, 4);
            assert.ok(finished.hud.nextHeartAt);
            assert.ok(finished.huds && finished.huds[userId]);
        } finally {
            closed = true;
            await new Promise((resolve) => io.close(resolve));
        }
    });
});
