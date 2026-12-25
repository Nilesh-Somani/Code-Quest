const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { Server } = require('socket.io');
const User = require('../../models/User');
const Player = require('../../models/Player');
const Question = require('../../models/Question');
const DuelMatch = require('../../models/DuelMatch');
const {
    SUPPORTED_LANGUAGES,
    TIERS,
    computeRankTitle,
    awardBadgeIfNew,
} = require('../../utils/ranks');
const {
    sanitizeQuestionForClient,
    evaluateAnswer,
    evaluateAnswerAsync,
    syncAndSaveHearts,
    syncWeeklyXpWindow,
    buildHud,
} = require('../questions/questionPoolService');
const { runCodeChallenge } = require('../sandbox/codeRunner');

const DUEL_QUESTION_COUNT = 5;
const DUEL_DURATION_MS = 120000;
const ALGORITHM_DUEL_COUNT = 2;
const ALGORITHM_DUEL_DURATION_MS = 300000;
const ALGORITHM_DUEL_TYPES = ['CodeChallenge'];
const DISCONNECT_GRACE_MS = 10000;
const PRIVATE_ROOM_TTL_MS = 5 * 60 * 1000;
const DUEL_RUN_CODE_WINDOW_MS = 60 * 1000;
const DUEL_RUN_CODE_MAX = 20;
const DUEL_SUBMIT_ANSWER_WINDOW_MS = 60 * 1000;
const DUEL_SUBMIT_ANSWER_MAX = 20;
const DUEL_QUESTION_LIMIT = 100;
const XP_WIN = 60;
const XP_PARTICIPATION = 25;
const FAST_DUEL_TYPES = ['MCQ', 'FindTheBug', 'FillInBlank', 'Puzzle'];
const ROOM_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function isRedisAdapterEnabled() {
    return (
        process.env.USE_REDIS_ADAPTER === 'true' &&
        Boolean(process.env.REDIS_URL && process.env.REDIS_URL.trim())
    );
}

function normalizeDuelMode(duelMode) {
    return duelMode === 'algorithm' ? 'algorithm' : 'standard';
}

const matchmakingQueue = new Map();
const privateRooms = new Map();
const activeRooms = new Map();
const socketToRoom = new Map();
const userToRoom = new Map();
const pendingMatchUsers = new Set();
const runCodeRateMap = new Map();
const submitAnswerRateMap = new Map();

function checkSocketRateLimit(rateMap, uid, windowMs, maxCount) {
    const now = Date.now();
    const timestamps = (rateMap.get(uid) || []).filter((ts) => now - ts < windowMs);
    if (timestamps.length >= maxCount) {
        rateMap.set(uid, timestamps);
        return false;
    }
    timestamps.push(now);
    rateMap.set(uid, timestamps);
    if (rateMap.size > 1000) {
        for (const [k, list] of rateMap.entries()) {
            const fresh = list.filter((ts) => now - ts < windowMs);
            if (fresh.length === 0) rateMap.delete(k);
            else rateMap.set(k, fresh);
        }
    }
    return true;
}

function parseCookieToken(cookieHeader) {
    if (typeof cookieHeader !== 'string' || !cookieHeader) return null;
    const parts = cookieHeader.split(';');
    for (const part of parts) {
        const idx = part.indexOf('=');
        if (idx === -1) continue;
        const key = part.slice(0, idx).trim();
        if (key === 'token') {
            const rawVal = part.slice(idx + 1).trim();
            try {
                return decodeURIComponent(rawVal);
            } catch (_e) {
                return rawVal;
            }
        }
    }
    return null;
}

function generateRoomCode(existingCodes = privateRooms) {
    for (let attempt = 0; attempt < 25; attempt += 1) {
        let code = '';
        for (let i = 0; i < 6; i += 1) {
            code += ROOM_CODE_CHARS[crypto.randomInt(0, ROOM_CODE_CHARS.length)];
        }
        if (!existingCodes.has(code)) return code;
    }
    return crypto.randomBytes(3).toString('hex').toUpperCase();
}

function computeDuelPoints({ correct, remainingMs, totalDurationMs = DUEL_DURATION_MS }) {
    if (!correct) return 0;
    const safeTotal = Math.max(1, Number(totalDurationMs) || DUEL_DURATION_MS);
    const ratio = Math.max(0, Math.min(1, (Number(remainingMs) || 0) / safeTotal));
    return 100 + Math.round(50 * ratio);
}

function computeEloDelta(ratingA, ratingB, actualScoreA, kFactor = 32) {
    const rA = Number.isFinite(Number(ratingA)) ? Number(ratingA) : 1200;
    const rB = Number.isFinite(Number(ratingB)) ? Number(ratingB) : 1200;
    const scoreA = Math.max(0, Math.min(1, Number(actualScoreA)));
    const expectedA = 1 / (1 + 10 ** ((rB - rA) / 400));
    const rawDeltaA = Math.round(kFactor * (scoreA - expectedA));
    const rawDeltaB = -rawDeltaA;
    const newRatingA = Math.max(100, Math.round(rA + rawDeltaA));
    const newRatingB = Math.max(100, Math.round(rB + rawDeltaB));
    return {
        newRatingA,
        newRatingB,
        deltaA: newRatingA - Math.round(rA),
        deltaB: newRatingB - Math.round(rB),
    };
}

function resolveDuelWinner(players = []) {
    if (!Array.isArray(players) || players.length === 0) {
        return { winnerUserId: null, winnerKey: null, isDraw: true };
    }
    if (players.length === 1) {
        const solo = players[0];
        return {
            winnerUserId: solo.isBot ? null : solo.userId,
            winnerKey: solo.isBot ? 'bot' : String(solo.userId),
            isDraw: false,
        };
    }

    const sorted = [...players].sort((a, b) => {
        if ((b.score || 0) !== (a.score || 0)) {
            return (b.score || 0) - (a.score || 0);
        }
        if ((b.correctCount || 0) !== (a.correctCount || 0)) {
            return (b.correctCount || 0) - (a.correctCount || 0);
        }
        const aTime = a.finishedAt ? new Date(a.finishedAt).getTime() : Number.POSITIVE_INFINITY;
        const bTime = b.finishedAt ? new Date(b.finishedAt).getTime() : Number.POSITIVE_INFINITY;
        return aTime - bTime;
    });

    const first = sorted[0];
    const second = sorted[1];

    const firstTime = first.finishedAt ? new Date(first.finishedAt).getTime() : Number.POSITIVE_INFINITY;
    const secondTime = second.finishedAt ? new Date(second.finishedAt).getTime() : Number.POSITIVE_INFINITY;

    const tied =
        (first.score || 0) === (second.score || 0) &&
        (first.correctCount || 0) === (second.correctCount || 0) &&
        firstTime === secondTime;

    if (tied) {
        return { winnerUserId: null, winnerKey: null, isDraw: true };
    }

    return {
        winnerUserId: first.isBot ? null : first.userId,
        winnerKey: first.isBot ? 'bot' : String(first.userId),
        isDraw: false,
    };
}

function pruneExpiredPrivateRooms(now = Date.now()) {
    for (const [code, room] of privateRooms.entries()) {
        if (!room || !room.createdAt || now - room.createdAt > PRIVATE_ROOM_TTL_MS) {
            privateRooms.delete(code);
        }
    }
}

function getDuelStats() {
    pruneExpiredPrivateRooms();
    let queuedCount = 0;
    for (const entries of matchmakingQueue.values()) {
        queuedCount += entries.length;
    }
    return {
        queuedCount,
        privateRoomCount: privateRooms.size,
        activeMatchCount: activeRooms.size,
        redisAdapterEnabled: isRedisAdapterEnabled(),
    };
}

function shuffleSlice(arr, count) {
    const copy = [...arr];
    for (let i = copy.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy.slice(0, count);
}

async function findDuelQuestionsBounded(query, limit = DUEL_QUESTION_LIMIT) {
    const q = Question.find(query);
    if (q && typeof q.limit === 'function') {
        return q.limit(limit).lean();
    }
    if (q && typeof q.lean === 'function') {
        return q.lean();
    }
    return Array.isArray(q) ? q : [];
}

async function fetchDuelQuestions(language, tier, duelMode = 'standard') {
    const normalizedMode = normalizeDuelMode(duelMode);
    const types = normalizedMode === 'algorithm' ? ALGORITHM_DUEL_TYPES : FAST_DUEL_TYPES;
    const targetCount = normalizedMode === 'algorithm' ? ALGORITHM_DUEL_COUNT : DUEL_QUESTION_COUNT;

    const primary = await findDuelQuestionsBounded({
        status: 'published',
        language,
        tier,
        type: { $in: types },
    });

    let picked = shuffleSlice(primary, targetCount);
    if (picked.length >= targetCount) return picked;

    const excludeIds = picked.map((q) => q._id);
    const sameLang = await findDuelQuestionsBounded({
        status: 'published',
        language,
        type: { $in: types },
        _id: { $nin: excludeIds },
    });

    const seen = new Set(picked.map((q) => String(q._id)));
    const uniqueSameLang = sameLang.filter((q) => !seen.has(String(q._id)));
    return [...picked, ...shuffleSlice(uniqueSameLang, targetCount - picked.length)];
}

function selectBotAnswer(question, willAnswerCorrect) {
    switch (question.type) {
        case 'MCQ':
        case 'Promotional': {
            if (willAnswerCorrect) return { selectedIndex: question.correctIndex };
            const wrong = [0, 1, 2, 3].find((i) => i !== question.correctIndex) ?? 0;
            return { selectedIndex: wrong };
        }
        case 'FindTheBug': {
            if (willAnswerCorrect) return { selectedLineIndex: question.buggyLineIndex };
            return { selectedLineIndex: question.buggyLineIndex === 0 ? 1 : 0 };
        }
        case 'FillInBlank': {
            if (willAnswerCorrect) return { text: question.blankAnswer };
            return { text: '__wrong__' };
        }
        case 'Puzzle': {
            const lines = Array.isArray(question.puzzleText) ? [...question.puzzleText] : [];
            if (willAnswerCorrect) return { orderedLines: lines };
            return { orderedLines: lines.reverse() };
        }
        case 'CodeChallenge': {
            return { code: '' };
        }
        default:
            return {};
    }
}

function removeSocketWaitingEntries(socketId) {
    for (const [key, list] of matchmakingQueue.entries()) {
        const filtered = list.filter((entry) => entry.socket.id !== socketId);
        if (filtered.length === 0) {
            matchmakingQueue.delete(key);
        } else {
            matchmakingQueue.set(key, filtered);
        }
    }

    for (const [code, room] of privateRooms.entries()) {
        if (room.host && room.host.socket && room.host.socket.id === socketId) {
            privateRooms.delete(code);
        }
    }
}

function removeUserWaitingEntries(userId) {
    if (!userId) return;
    const uid = String(userId);
    for (const [key, list] of matchmakingQueue.entries()) {
        const filtered = list.filter((entry) => String(entry.user.id) !== uid);
        if (filtered.length === 0) {
            matchmakingQueue.delete(key);
        } else {
            matchmakingQueue.set(key, filtered);
        }
    }

    for (const [code, room] of privateRooms.entries()) {
        if (room.host && room.host.user && String(room.host.user.id) === uid) {
            privateRooms.delete(code);
        }
    }
}

function sanitizePlayerSummary(p) {
    const eloRating = p.isBot ? 1200 : (p.eloAfter ?? p.eloRating ?? 1200);
    return {
        userId: p.isBot ? null : String(p.userId),
        username: p.username,
        displayName: p.displayName,
        avatar: p.avatar,
        score: p.score,
        correctCount: p.correctCount,
        finishedAt: p.finishedAt,
        isBot: Boolean(p.isBot),
        eloRating,
        eloBefore: p.isBot ? 1200 : (p.eloBefore ?? eloRating),
        eloAfter: p.isBot ? 1200 : (p.eloAfter ?? eloRating),
        eloDelta: p.isBot ? 0 : (p.eloDelta ?? 0),
    };
}

async function resolveSocketUser(token) {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    if (!decoded || (!decoded.id && !decoded.email)) return null;
    if (decoded.id !== undefined && (typeof decoded.id !== 'string' || !decoded.id.trim())) {
        return null;
    }

    if (mongoose.connection.readyState === 1 && (decoded.id || decoded.email)) {
        const query = decoded.id
            ? { _id: decoded.id }
            : { email: String(decoded.email || '').toLowerCase() };
        const user = await User.findOne(query)
            .select('_id email username displayName avatar role tokenVersion')
            .lean();
        if (!user) return null;
        if (decoded.tv !== undefined && (user.tokenVersion || 0) !== decoded.tv) {
            return null;
        }
        return {
            id: String(user._id),
            email: user.email,
            username: user.username || 'coder',
            displayName: user.displayName || user.username || 'Coder',
            avatar: user.avatar || 'default_coder',
            role: user.role || 'user',
        };
    }

    return {
        id: decoded.id ? String(decoded.id) : String(decoded.email),
        email: decoded.email ? String(decoded.email).toLowerCase() : '',
        username: decoded.username || 'coder',
        displayName: decoded.displayName || decoded.username || 'Coder',
        avatar: decoded.avatar || 'default_coder',
        role: decoded.role || 'user',
    };
}

function buildPlayerLookupFilter(userId, email) {
    const clauses = [];
    if (userId) clauses.push({ userId });
    const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    if (normalizedEmail) clauses.push({ email: normalizedEmail });
    if (clauses.length === 0) return null;
    return { $or: clauses };
}

async function loadPlayerElo(userId, email = '') {
    const lookupFilter = buildPlayerLookupFilter(userId, email);
    if (!lookupFilter) return 1200;
    const isPlayerMocked = Player.findOne !== mongoose.Model.findOne;
    if (mongoose.connection.readyState !== 1 && !isPlayerMocked) {
        return 1200;
    }
    try {
        const query = Player.findOne(lookupFilter);
        let doc =
            query && typeof query.select === 'function'
                ? await query.select('eloRating').lean()
                : await query;
        if (!doc && isPlayerMocked && userId) {
            const fallbackQuery = Player.findOne({ userId });
            doc =
                fallbackQuery && typeof fallbackQuery.select === 'function'
                    ? await fallbackQuery.select('eloRating').lean()
                    : await fallbackQuery;
        }
        return doc && typeof doc.eloRating === 'number' ? doc.eloRating : 1200;
    } catch (_err) {
        return 1200;
    }
}

async function awardDuelOutcome(playerState, { xpGain, newElo = null, outcome = null }) {
    if (!playerState || playerState.isBot || (!playerState.userId && !playerState.email)) {
        return { xpAwarded: 0, hud: null };
    }
    const now = new Date();
    const isPlayerMocked = Player.findOne !== mongoose.Model.findOne;
    if (mongoose.connection.readyState !== 1 && !isPlayerMocked) {
        return { xpAwarded: xpGain > 0 ? xpGain : 0, hud: null };
    }
    try {
        const lookupFilter = buildPlayerLookupFilter(playerState.userId, playerState.email);
        let player = lookupFilter ? await Player.findOne(lookupFilter) : null;
        if (!player && isPlayerMocked && playerState.userId) {
            player = await Player.findOne({ userId: playerState.userId });
        }
        if (!player) {
            return { xpAwarded: xpGain > 0 ? xpGain : 0, hud: null };
        }

        await syncAndSaveHearts(player, now);
        let modified = false;

        if (xpGain > 0) {
            syncWeeklyXpWindow(player, now);
            player.xp = (player.xp || 0) + xpGain;
            player.weeklyXp = (player.weeklyXp || 0) + xpGain;
            player.rankTitle = computeRankTitle(player.xp);
            if (player.xp >= 500) awardBadgeIfNew(player, 'xp_500');
            if (player.xp >= 2000) awardBadgeIfNew(player, 'xp_2000');
            modified = true;
        }

        if (typeof newElo === 'number') {
            player.eloRating = newElo;
            modified = true;
        }
        if (outcome === 'win' || outcome === 'loss' || outcome === 'draw') {
            if (!player.duelStats || typeof player.duelStats !== 'object') {
                player.duelStats = { wins: 0, losses: 0, draws: 0 };
            }
            if (outcome === 'win') player.duelStats.wins = (player.duelStats.wins || 0) + 1;
            else if (outcome === 'loss') player.duelStats.losses = (player.duelStats.losses || 0) + 1;
            else if (outcome === 'draw') player.duelStats.draws = (player.duelStats.draws || 0) + 1;
            modified = true;
        }

        if (modified && typeof player.save === 'function') {
            await player.save();
        }

        return {
            xpAwarded: xpGain > 0 ? xpGain : 0,
            hud: buildHud(player, now),
        };
    } catch (err) {
        console.warn('[duelServer] Failed to award duel outcome:', err.message);
        return { xpAwarded: 0, hud: null };
    }
}

function initDuelServer(httpServer) {
    // Mark any leftover 'active' matches from a prior crash/restart as 'abandoned'
    const isDuelMatchUpdateMocked = DuelMatch.updateMany !== mongoose.Model.updateMany;
    if (mongoose.connection.readyState === 1 || isDuelMatchUpdateMocked) {
        DuelMatch.updateMany(
            { status: 'active' },
            { $set: { status: 'abandoned', endedAt: new Date() } }
        ).catch((err) => {
            console.warn('[duelServer] Failed to abandon leftover active duels:', err.message);
        });
    }

    const privateRoomPruneTimer = setInterval(() => {
        pruneExpiredPrivateRooms();
    }, 60 * 1000);
    if (typeof privateRoomPruneTimer.unref === 'function') {
        privateRoomPruneTimer.unref();
    }
    const normalizedBaseUrl = process.env.BASE_URL
        ? process.env.BASE_URL.trim().replace(/\/+$/, '')
        : '';
    const normalizedRenderExternalUrl = process.env.RENDER_EXTERNAL_URL
        ? process.env.RENDER_EXTERNAL_URL.trim().replace(/\/+$/, '')
        : '';
    const allowedOrigins = Array.from(
        new Set(
            [
                normalizedBaseUrl,
                normalizedRenderExternalUrl,
                ...String(process.env.CORS_ORIGINS || '')
                    .split(',')
                    .map((origin) => origin.trim().replace(/\/+$/, ''))
                    .filter(Boolean),
            ].filter(Boolean)
        )
    );
    const corsOrigin =
        process.env.NODE_ENV === 'production'
            ? allowedOrigins.length > 0
                ? allowedOrigins
                : false
            : true;

    const io = new Server(httpServer, {
        cors: { origin: corsOrigin, credentials: true },
    });

    let redisPubClient = null;
    let redisSubClient = null;
    if (isRedisAdapterEnabled()) {
        try {
            const { createClient } = require('redis');
            const { createAdapter } = require('@socket.io/redis-adapter');
            redisPubClient = createClient({ url: process.env.REDIS_URL.trim() });
            redisSubClient = redisPubClient.duplicate();

            redisPubClient.on('error', (err) => {
                console.warn('[duelServer] Redis pubClient error:', err.message);
            });
            redisSubClient.on('error', (err) => {
                console.warn('[duelServer] Redis subClient error:', err.message);
            });

            Promise.all([redisPubClient.connect(), redisSubClient.connect()])
                .then(() => {
                    io.adapter(createAdapter(redisPubClient, redisSubClient));
                })
                .catch((err) => {
                    console.warn('[duelServer] Redis adapter connection failed:', err.message);
                });
        } catch (err) {
            console.warn('[duelServer] Failed to initialize Redis adapter:', err.message);
        }
    }

    if (httpServer && typeof httpServer.on === 'function') {
        httpServer.on('close', () => {
            clearInterval(privateRoomPruneTimer);
            for (const client of [redisPubClient, redisSubClient]) {
                if (!client) continue;
                const closeFn = client.quit || client.disconnect;
                if (typeof closeFn === 'function') {
                    Promise.resolve(closeFn.call(client)).catch(() => {});
                }
            }
        });
    }

    io.use(async (socket, next) => {
        try {
            const authToken =
                socket.handshake && socket.handshake.auth && socket.handshake.auth.token;
            const cookieToken = parseCookieToken(
                socket.handshake && socket.handshake.headers && socket.handshake.headers.cookie
            );
            const token = authToken || cookieToken;
            if (!token) {
                return next(new Error('Authentication required'));
            }
            const user = await resolveSocketUser(token);
            if (!user) {
                return next(new Error('Invalid authentication token'));
            }
            socket.user = user;
            return next();
        } catch (_err) {
            return next(new Error('Invalid or expired authentication token'));
        }
    });

    async function finalizeMatch(room, { forfeitWinnerId = null, abandoned = false } = {}) {
        if (!room || room.finalized) return;
        room.finalized = true;

        if (room.expiryTimer) clearTimeout(room.expiryTimer);
        for (const timer of room.botTimers) clearTimeout(timer);
        for (const timer of room.graceTimers.values()) clearTimeout(timer);
        room.botTimers = [];
        room.graceTimers.clear();

        activeRooms.delete(room.roomId);
        for (const p of room.players) {
            if (!p.isBot) {
                if (p.socketId) socketToRoom.delete(p.socketId);
                if (p.userId) userToRoom.delete(String(p.userId));
            }
        }

        const endedAt = new Date();
        const durationMs = Math.max(0, endedAt.getTime() - room.startedAt.getTime());

        let winnerUserId = null;
        let winnerKey = null;
        let isDraw = false;

        if (forfeitWinnerId) {
            const forfeitWinner = room.players.find(
                (p) => !p.isBot && String(p.userId) === String(forfeitWinnerId)
            );
            if (forfeitWinner) {
                winnerUserId = forfeitWinner.userId;
                winnerKey = String(forfeitWinner.userId);
            } else {
                isDraw = true;
            }
        } else {
            const resolved = resolveDuelWinner(room.players);
            winnerUserId = resolved.winnerUserId;
            winnerKey = resolved.winnerKey;
            isDraw = resolved.isDraw;
        }

        const eloAwards = {};
        const playerOutcomes = new Map();
        const humanPlayers = room.players.filter((p) => !p.isBot);
        const totalAnsweredByHumans = humanPlayers.reduce(
            (sum, p) => sum + (p.answeredIds ? p.answeredIds.size : 0),
            0
        );
        const forfeitWinnerState = forfeitWinnerId
            ? humanPlayers.find((p) => String(p.userId) === String(forfeitWinnerId))
            : null;
        const isZeroAnswerMatch = totalAnsweredByHumans === 0;
        const isZeroAnswerForfeit =
            Boolean(forfeitWinnerId) &&
            (!forfeitWinnerState || forfeitWinnerState.answeredIds.size === 0);
        const suppressRewards = abandoned || isZeroAnswerMatch || isZeroAnswerForfeit;

        if (room.mode === 'pvp' && !suppressRewards && humanPlayers.length === 2) {
            const [pA, pB] = humanPlayers;
            const ratingA = pA.eloBefore ?? pA.eloRating ?? 1200;
            const ratingB = pB.eloBefore ?? pB.eloRating ?? 1200;
            let actualScoreA = 0.5;
            if (!isDraw) {
                actualScoreA = winnerKey === String(pA.userId) ? 1 : 0;
            }
            const { newRatingA, newRatingB, deltaA, deltaB } = computeEloDelta(
                ratingA,
                ratingB,
                actualScoreA
            );
            pA.eloBefore = ratingA;
            pA.eloAfter = newRatingA;
            pA.eloDelta = deltaA;
            pA.eloRating = newRatingA;

            pB.eloBefore = ratingB;
            pB.eloAfter = newRatingB;
            pB.eloDelta = deltaB;
            pB.eloRating = newRatingB;

            eloAwards[String(pA.userId)] = {
                eloBefore: ratingA,
                eloAfter: newRatingA,
                eloDelta: deltaA,
            };
            eloAwards[String(pB.userId)] = {
                eloBefore: ratingB,
                eloAfter: newRatingB,
                eloDelta: deltaB,
            };

            playerOutcomes.set(String(pA.userId), {
                newElo: newRatingA,
                outcome: isDraw ? 'draw' : actualScoreA === 1 ? 'win' : 'loss',
            });
            playerOutcomes.set(String(pB.userId), {
                newElo: newRatingB,
                outcome: isDraw ? 'draw' : actualScoreA === 0 ? 'win' : 'loss',
            });
        } else {
            for (const p of humanPlayers) {
                const baseElo = p.eloBefore ?? p.eloRating ?? 1200;
                p.eloBefore = baseElo;
                p.eloAfter = baseElo;
                p.eloDelta = 0;
                eloAwards[String(p.userId)] = {
                    eloBefore: baseElo,
                    eloAfter: baseElo,
                    eloDelta: 0,
                };
            }
        }

        const xpAwards = {};
        const huds = {};
        for (const p of room.players) {
            if (p.isBot) continue;
            const isWinner = !suppressRewards && !isDraw && winnerKey === String(p.userId);
            const xpAmount = suppressRewards
                ? 0
                : isWinner
                    ? XP_WIN
                    : p.answeredIds.size === 0
                        ? 0
                        : XP_PARTICIPATION;
            const eloMeta = playerOutcomes.get(String(p.userId)) || {};
            const outcomeRes = await awardDuelOutcome(p, {
                xpGain: xpAmount,
                newElo: eloMeta.newElo ?? null,
                outcome: eloMeta.outcome ?? null,
            });
            xpAwards[String(p.userId)] = outcomeRes.xpAwarded;
            if (outcomeRes.hud) {
                huds[String(p.userId)] = outcomeRes.hud;
            }
        }

        const publicPlayers = room.players.map(sanitizePlayerSummary);
        const matchUpdateDoc = {
            roomId: room.roomId,
            mode: room.mode,
            duelMode: room.duelMode,
            language: room.language,
            tier: room.tier,
            status: abandoned ? 'abandoned' : 'completed',
            players: publicPlayers.map((p) => ({
                userId: p.isBot ? null : p.userId,
                username: p.username,
                displayName: p.displayName,
                avatar: p.avatar,
                score: p.score,
                correctCount: p.correctCount,
                finishedAt: p.finishedAt,
                isBot: p.isBot,
                eloBefore: p.eloBefore,
                eloAfter: p.eloAfter,
                eloDelta: p.eloDelta,
            })),
            questionIds: room.questions.map((q) => q._id),
            winnerUserId: winnerUserId || null,
            durationMs,
            startedAt: room.startedAt,
            endedAt,
        };

        try {
            const isFindUpdateMocked = DuelMatch.findOneAndUpdate !== mongoose.Model.findOneAndUpdate;
            const isCreateMocked = DuelMatch.create !== mongoose.Model.create;
            if (mongoose.connection.readyState === 1 || isFindUpdateMocked) {
                await DuelMatch.findOneAndUpdate(
                    { roomId: room.roomId },
                    { $set: matchUpdateDoc },
                    { upsert: true, new: true }
                );
            } else if (isCreateMocked) {
                await DuelMatch.create(matchUpdateDoc);
            }
        } catch (err) {
            console.warn('[duelServer] Failed to persist DuelMatch:', err.message);
        }

        const baseFinishedPayload = {
            roomId: room.roomId,
            mode: room.mode,
            duelMode: room.duelMode,
            language: room.language,
            tier: room.tier,
            winnerUserId: winnerUserId ? String(winnerUserId) : null,
            winnerKey,
            isDraw,
            forfeit: Boolean(forfeitWinnerId),
            durationMs,
            players: publicPlayers,
            xpAwards,
            eloAwards,
            huds,
        };

        const sentSocketIds = [];
        for (const p of humanPlayers) {
            const uid = String(p.userId);
            if (p.socketId) {
                sentSocketIds.push(p.socketId);
                io.to(p.socketId).emit('duel:finished', {
                    ...baseFinishedPayload,
                    hud: huds[uid] || null,
                });
            }
        }
        const fallbackHud =
            humanPlayers.length === 1
                ? huds[String(humanPlayers[0].userId)] || null
                : null;
        const roomEmitter =
            sentSocketIds.length > 0
                ? io.to(room.roomId).except(sentSocketIds)
                : io.to(room.roomId);
        roomEmitter.emit('duel:finished', {
            ...baseFinishedPayload,
            hud: fallbackHud,
        });
    }

    function scheduleBotTurns(room, botPlayer) {
        const isAlgorithm = room.duelMode === 'algorithm';
        let cumulativeDelay = 0;
        room.questions.forEach((question, idx) => {
            const stepDelay = isAlgorithm
                ? 18000 + Math.floor(Math.random() * 12000)
                : 8000 + Math.floor(Math.random() * 6000);
            cumulativeDelay += stepDelay;

            const timer = setTimeout(async () => {
                if (room.finalized || Date.now() > room.endsAtMs) return;
                const willAnswerCorrect = Math.random() < (isAlgorithm ? 0.7 : 0.75);
                let correct = false;
                if (question.type === 'CodeChallenge') {
                    correct = willAnswerCorrect;
                } else {
                    const payload = selectBotAnswer(question, willAnswerCorrect);
                    ({ correct } = evaluateAnswer(question, payload));
                }
                const points = computeDuelPoints({
                    correct,
                    remainingMs: Math.max(0, room.endsAtMs - Date.now()),
                    totalDurationMs: room.durationMs,
                });

                botPlayer.answeredIds.add(String(question._id));
                botPlayer.score += points;
                if (correct) botPlayer.correctCount += 1;
                if (idx === room.questions.length - 1 || botPlayer.answeredIds.size >= room.questions.length) {
                    botPlayer.finishedAt = new Date();
                }

                io.to(room.roomId).emit('duel:opponent_progress', {
                    roomId: room.roomId,
                    userId: 'bot',
                    username: botPlayer.username,
                    displayName: botPlayer.displayName,
                    score: botPlayer.score,
                    correctCount: botPlayer.correctCount,
                    answeredCount: botPlayer.answeredIds.size,
                    totalQuestions: room.questions.length,
                    finished: Boolean(botPlayer.finishedAt),
                    isBot: true,
                });

                if (room.players.every((p) => p.finishedAt !== null)) {
                    await finalizeMatch(room);
                }
            }, cumulativeDelay);

            room.botTimers.push(timer);
        });
    }

    async function startMatch({
        mode,
        language,
        tier,
        duelMode = 'standard',
        playerASocket,
        playerBSocket = null,
    }) {
        const userAId = playerASocket && playerASocket.user ? String(playerASocket.user.id) : null;
        const userBId = playerBSocket && playerBSocket.user ? String(playerBSocket.user.id) : null;

        if (!userAId || userToRoom.has(userAId) || pendingMatchUsers.has(userAId)) {
            if (playerASocket && playerASocket.connected) {
                playerASocket.emit('duel:error', { message: 'You are already in an active duel.' });
            }
            return null;
        }
        if (userBId && (userToRoom.has(userBId) || pendingMatchUsers.has(userBId))) {
            if (playerBSocket && playerBSocket.connected) {
                playerBSocket.emit('duel:error', { message: 'You are already in an active duel.' });
            }
            return null;
        }

        pendingMatchUsers.add(userAId);
        if (userBId) pendingMatchUsers.add(userBId);

        try {
            removeUserWaitingEntries(userAId);
            if (userBId) removeUserWaitingEntries(userBId);

            const normalizedDuelMode = normalizeDuelMode(duelMode);
            const questions = await fetchDuelQuestions(language, tier, normalizedDuelMode);
            if (!questions || questions.length === 0) {
                if (playerASocket.connected) {
                    playerASocket.emit('duel:error', {
                        message: 'No published questions available for duels yet.',
                    });
                }
                if (playerBSocket && playerBSocket.connected) {
                    playerBSocket.emit('duel:error', {
                        message: 'No published questions available for duels yet.',
                    });
                }
                return null;
            }

            const makeHumanState = async (sock) => {
                const eloRating = await loadPlayerElo(sock.user.id, sock.user.email);
                return {
                    userId: sock.user.id,
                    email: sock.user.email || '',
                    socketId: sock.id,
                    username: sock.user.username,
                    displayName: sock.user.displayName,
                    avatar: sock.user.avatar,
                    score: 0,
                    correctCount: 0,
                    answeredIds: new Set(),
                    pendingIds: new Set(),
                    finishedAt: null,
                    isBot: false,
                    eloRating,
                    eloBefore: eloRating,
                    eloAfter: eloRating,
                    eloDelta: 0,
                };
            };

            const players = [await makeHumanState(playerASocket)];
            if (mode === 'bot') {
                players.push({
                    userId: null,
                    socketId: null,
                    username: 'cipher_bot',
                    displayName: 'Cipher Bot',
                    avatar: 'robot',
                    score: 0,
                    correctCount: 0,
                    answeredIds: new Set(),
                    pendingIds: new Set(),
                    finishedAt: null,
                    isBot: true,
                    eloRating: 1200,
                    eloBefore: 1200,
                    eloAfter: 1200,
                    eloDelta: 0,
                });
            } else if (playerBSocket) {
                players.push(await makeHumanState(playerBSocket));
            }

            if (
                !playerASocket.connected ||
                (playerBSocket && !playerBSocket.connected) ||
                userToRoom.has(userAId) ||
                (userBId && userToRoom.has(userBId))
            ) {
                if (playerASocket.connected && playerBSocket && !playerBSocket.connected) {
                    playerASocket.emit('duel:error', {
                        message: 'Opponent disconnected before the match started.',
                    });
                } else if (playerBSocket && playerBSocket.connected && !playerASocket.connected) {
                    playerBSocket.emit('duel:error', {
                        message: 'Opponent disconnected before the match started.',
                    });
                }
                return null;
            }

            const roomId =
                typeof crypto.randomUUID === 'function'
                    ? crypto.randomUUID()
                    : crypto.randomBytes(12).toString('hex');
            const durationMs =
                normalizedDuelMode === 'algorithm' ? ALGORITHM_DUEL_DURATION_MS : DUEL_DURATION_MS;
            const startedAt = new Date();
            const endsAtMs = startedAt.getTime() + durationMs;

            const questionMap = new Map(questions.map((q) => [String(q._id), q]));
            const sanitizedQuestions = questions.map((q) => sanitizeQuestionForClient(q));

            const room = {
                roomId,
                mode,
                duelMode: normalizedDuelMode,
                language,
                tier,
                startedAt,
                endsAtMs,
                durationMs,
                questions,
                questionMap,
                sanitizedQuestions,
                players,
                finalized: false,
                botTimers: [],
                graceTimers: new Map(),
                expiryTimer: null,
            };

            activeRooms.set(roomId, room);
            playerASocket.join(roomId);
            socketToRoom.set(playerASocket.id, roomId);
            userToRoom.set(userAId, roomId);

            if (playerBSocket && userBId) {
                playerBSocket.join(roomId);
                socketToRoom.set(playerBSocket.id, roomId);
                userToRoom.set(userBId, roomId);
            }

            room.expiryTimer = setTimeout(() => {
                finalizeMatch(room).catch((err) => {
                    console.warn('[duelServer] expiry finalize error:', err.message);
                });
            }, durationMs);

            // Persist active DuelMatch best-effort so crash recovery can mark stale active rooms abandoned
            const isDuelMatchCreateMocked = DuelMatch.create !== mongoose.Model.create;
            if (mongoose.connection.readyState === 1 || isDuelMatchCreateMocked) {
                DuelMatch.create({
                    roomId: room.roomId,
                    mode: room.mode,
                    duelMode: room.duelMode,
                    language: room.language,
                    tier: room.tier,
                    status: 'active',
                    players: players.map((p) => ({
                        userId: p.isBot ? null : p.userId,
                        username: p.username,
                        displayName: p.displayName,
                        avatar: p.avatar,
                        score: 0,
                        correctCount: 0,
                        finishedAt: null,
                        isBot: p.isBot,
                        eloBefore: p.eloBefore,
                        eloAfter: p.eloAfter,
                        eloDelta: 0,
                    })),
                    questionIds: questions.map((q) => q._id),
                    winnerUserId: null,
                    durationMs: 0,
                    startedAt,
                    endedAt: null,
                }).catch((err) => {
                    console.warn('[duelServer] Failed to persist active DuelMatch:', err.message);
                });
            }

            io.to(roomId).emit('duel:matched', {
                roomId,
                language,
                tier,
                mode,
                duelMode: normalizedDuelMode,
                endsAt: new Date(endsAtMs).toISOString(),
                durationMs,
                players: players.map(sanitizePlayerSummary),
                questions: sanitizedQuestions,
            });

            if (mode === 'bot') {
                scheduleBotTurns(room, players[1]);
            }

            return room;
        } finally {
            pendingMatchUsers.delete(userAId);
            if (userBId) pendingMatchUsers.delete(userBId);
        }
    }

    io.on('connection', (socket) => {
        // Rejoin active match if reconnecting within grace window
        const existingRoomId = userToRoom.get(String(socket.user.id));
        if (existingRoomId && activeRooms.has(existingRoomId)) {
            const room = activeRooms.get(existingRoomId);
            const graceTimer = room.graceTimers.get(String(socket.user.id));
            if (graceTimer) {
                clearTimeout(graceTimer);
                room.graceTimers.delete(String(socket.user.id));
            }
            const pState = room.players.find(
                (p) => !p.isBot && String(p.userId) === String(socket.user.id)
            );
            if (pState) {
                if (pState.socketId && pState.socketId !== socket.id) {
                    socketToRoom.delete(pState.socketId);
                }
                pState.socketId = socket.id;
                socketToRoom.set(socket.id, existingRoomId);
                socket.join(existingRoomId);
                const opponent = room.players.find((p) => p !== pState);
                const opponentAnsweredCount = opponent ? opponent.answeredIds.size : 0;
                socket.emit('duel:matched', {
                    roomId: room.roomId,
                    language: room.language,
                    tier: room.tier,
                    mode: room.mode,
                    duelMode: room.duelMode,
                    endsAt: new Date(room.endsAtMs).toISOString(),
                    durationMs: room.durationMs,
                    players: room.players.map(sanitizePlayerSummary),
                    questions: room.sanitizedQuestions,
                    reconnected: true,
                    answeredIds: Array.from(pState.answeredIds),
                    opponentAnsweredCount,
                });
            }
        }

        socket.on('duel:join_queue', async (payload = {}) => {
            try {
                const language = SUPPORTED_LANGUAGES.includes(payload.language)
                    ? payload.language
                    : 'Python';
                const tier = TIERS.includes(payload.tier) ? payload.tier : 'Basic';
                const duelMode = normalizeDuelMode(payload.duelMode);
                const userIdStr = String(socket.user.id);

                removeUserWaitingEntries(userIdStr);

                if (userToRoom.has(userIdStr) || pendingMatchUsers.has(userIdStr)) {
                    socket.emit('duel:error', { message: 'You are already in an active duel.' });
                    return;
                }

                const key = `${language}::${tier}::${duelMode}`;
                const queue = matchmakingQueue.get(key) || [];
                const opponentIdx = queue.findIndex(
                    (entry) =>
                        entry.socket.connected &&
                        String(entry.user.id) !== userIdStr &&
                        !userToRoom.has(String(entry.user.id)) &&
                        !pendingMatchUsers.has(String(entry.user.id))
                );

                if (opponentIdx !== -1) {
                    const [opponent] = queue.splice(opponentIdx, 1);
                    if (queue.length === 0) matchmakingQueue.delete(key);
                    else matchmakingQueue.set(key, queue);

                    await startMatch({
                        mode: 'pvp',
                        language,
                        tier,
                        duelMode,
                        playerASocket: opponent.socket,
                        playerBSocket: socket,
                    });
                    return;
                }

                queue.push({ socket, user: socket.user, joinedAt: Date.now() });
                matchmakingQueue.set(key, queue);
                socket.emit('duel:queued', { language, tier, duelMode, position: queue.length });
            } catch (err) {
                socket.emit('duel:error', { message: err.message });
            }
        });

        socket.on('duel:leave_queue', () => {
            removeSocketWaitingEntries(socket.id);
            socket.emit('duel:left_queue', { ok: true });
        });

        socket.on('duel:leave_room', () => {
            removeSocketWaitingEntries(socket.id);
            socket.emit('duel:left_queue', { ok: true });
        });

        socket.on('duel:create_room', (payload = {}) => {
            pruneExpiredPrivateRooms();
            const language = SUPPORTED_LANGUAGES.includes(payload.language)
                ? payload.language
                : 'Python';
            const tier = TIERS.includes(payload.tier) ? payload.tier : 'Basic';
            const duelMode = normalizeDuelMode(payload.duelMode);
            const userIdStr = String(socket.user.id);

            removeUserWaitingEntries(userIdStr);
            if (userToRoom.has(userIdStr) || pendingMatchUsers.has(userIdStr)) {
                socket.emit('duel:error', { message: 'You are already in an active duel.' });
                return;
            }

            const roomCode = generateRoomCode(privateRooms);
            privateRooms.set(roomCode, {
                roomCode,
                language,
                tier,
                duelMode,
                host: { socket, user: socket.user },
                createdAt: Date.now(),
            });

            socket.emit('duel:room_created', { roomCode, language, tier, duelMode });
        });

        socket.on('duel:join_room', async (payload = {}) => {
            try {
                pruneExpiredPrivateRooms();
                const roomCode =
                    typeof payload.roomCode === 'string'
                        ? payload.roomCode.trim().toUpperCase()
                        : '';
                const waiting = privateRooms.get(roomCode);
                if (!waiting || !waiting.host || !waiting.host.socket.connected) {
                    privateRooms.delete(roomCode);
                    socket.emit('duel:error', { message: 'Room not found or host disconnected.' });
                    return;
                }

                const userIdStr = String(socket.user.id);
                const hostIdStr = String(waiting.host.user.id);
                if (hostIdStr === userIdStr) {
                    socket.emit('duel:error', { message: 'Cannot join your own duel room.' });
                    return;
                }

                if (userToRoom.has(userIdStr) || pendingMatchUsers.has(userIdStr)) {
                    socket.emit('duel:error', { message: 'You are already in an active duel.' });
                    return;
                }
                if (userToRoom.has(hostIdStr) || pendingMatchUsers.has(hostIdStr)) {
                    privateRooms.delete(roomCode);
                    socket.emit('duel:error', { message: 'Host is already in another duel.' });
                    return;
                }

                privateRooms.delete(roomCode);
                removeUserWaitingEntries(userIdStr);

                await startMatch({
                    mode: 'pvp',
                    language: waiting.language,
                    tier: waiting.tier,
                    duelMode: waiting.duelMode,
                    playerASocket: waiting.host.socket,
                    playerBSocket: socket,
                });
            } catch (err) {
                socket.emit('duel:error', { message: err.message });
            }
        });

        socket.on('duel:start_bot', async (payload = {}) => {
            try {
                const language = SUPPORTED_LANGUAGES.includes(payload.language)
                    ? payload.language
                    : 'Python';
                const tier = TIERS.includes(payload.tier) ? payload.tier : 'Basic';
                const duelMode = normalizeDuelMode(payload.duelMode);
                const userIdStr = String(socket.user.id);

                removeUserWaitingEntries(userIdStr);
                if (userToRoom.has(userIdStr) || pendingMatchUsers.has(userIdStr)) {
                    socket.emit('duel:error', { message: 'You are already in an active duel.' });
                    return;
                }

                await startMatch({
                    mode: 'bot',
                    language,
                    tier,
                    duelMode,
                    playerASocket: socket,
                });
            } catch (err) {
                socket.emit('duel:error', { message: err.message });
            }
        });

        socket.on('duel:run_code', async (payload = {}) => {
            try {
                const uid = String(socket.user.id);
                if (!checkSocketRateLimit(runCodeRateMap, uid, DUEL_RUN_CODE_WINDOW_MS, DUEL_RUN_CODE_MAX)) {
                    socket.emit('duel:error', {
                        message:
                            'Code execution rate limit exceeded (max 20 runs/minute). Please wait a moment.',
                    });
                    return;
                }

                const { roomId, questionId, code } = payload || {};
                const room = activeRooms.get(roomId);
                if (!room || room.finalized) {
                    socket.emit('duel:error', { message: 'Duel room is not active.' });
                    return;
                }

                const pState = room.players.find(
                    (p) => !p.isBot && String(p.userId) === String(socket.user.id)
                );
                if (!pState) {
                    socket.emit('duel:error', { message: 'You are not a participant in this duel.' });
                    return;
                }

                const qIdStr = String(questionId || '');
                const question = room.questionMap.get(qIdStr);
                if (!question) {
                    socket.emit('duel:error', { message: 'Question does not belong to this duel.' });
                    return;
                }

                if (question.type !== 'CodeChallenge') {
                    socket.emit('duel:error', {
                        message: 'run_code only supports CodeChallenge questions.',
                    });
                    return;
                }

                const publicTests = (Array.isArray(question.testCases) ? question.testCases : []).filter(
                    (tc) => tc && !tc.isHidden
                );

                const result = await runCodeChallenge({
                    code: typeof code === 'string' ? code : '',
                    language: question.language,
                    functionName: question.functionName,
                    testCases: publicTests,
                    timeLimitMs: question.timeLimitMs || 2000,
                    maskHidden: true,
                });

                socket.emit('duel:run_code_result', {
                    roomId: room.roomId,
                    questionId: qIdStr,
                    ...result,
                });
            } catch (err) {
                socket.emit('duel:error', { message: err.message });
            }
        });

        socket.on('duel:submit_answer', async (payload = {}) => {
            try {
                const uid = String(socket.user.id);
                if (
                    !checkSocketRateLimit(
                        submitAnswerRateMap,
                        uid,
                        DUEL_SUBMIT_ANSWER_WINDOW_MS,
                        DUEL_SUBMIT_ANSWER_MAX
                    )
                ) {
                    socket.emit('duel:error', {
                        message:
                            'Answer submission rate limit exceeded (max 20 submissions/minute). Please wait a moment.',
                    });
                    return;
                }

                const { roomId, questionId, answerPayload } = payload || {};
                const room = activeRooms.get(roomId);
                if (!room || room.finalized) {
                    socket.emit('duel:error', { message: 'Duel room is not active.' });
                    return;
                }

                if (Date.now() > room.endsAtMs) {
                    await finalizeMatch(room);
                    return;
                }

                const pState = room.players.find(
                    (p) => !p.isBot && String(p.userId) === String(socket.user.id)
                );
                if (!pState) {
                    socket.emit('duel:error', { message: 'You are not a participant in this duel.' });
                    return;
                }

                const qIdStr = String(questionId || '');
                const question = room.questionMap.get(qIdStr);
                if (!question) {
                    socket.emit('duel:error', { message: 'Question does not belong to this duel.' });
                    return;
                }

                if (pState.answeredIds.has(qIdStr) || (pState.pendingIds && pState.pendingIds.has(qIdStr))) {
                    socket.emit('duel:error', { message: 'Question already answered.' });
                    return;
                }

                let evalResult;
                if (pState.pendingIds) pState.pendingIds.add(qIdStr);
                try {
                    evalResult =
                        question.type === 'CodeChallenge'
                            ? await evaluateAnswerAsync(question, answerPayload)
                            : evaluateAnswer(question, answerPayload);
                } finally {
                    if (pState.pendingIds) pState.pendingIds.delete(qIdStr);
                }

                if (room.finalized) return;

                const { correct, correctAnswer, codeRunResult } = evalResult;
                const pointsEarned = computeDuelPoints({
                    correct,
                    remainingMs: Math.max(0, room.endsAtMs - Date.now()),
                    totalDurationMs: room.durationMs,
                });

                pState.answeredIds.add(qIdStr);
                pState.score += pointsEarned;
                if (correct) pState.correctCount += 1;
                if (pState.answeredIds.size >= room.questions.length) {
                    pState.finishedAt = new Date();
                }

                socket.emit('duel:answer_result', {
                    roomId: room.roomId,
                    questionId: qIdStr,
                    correct,
                    pointsEarned,
                    score: pState.score,
                    correctCount: pState.correctCount,
                    explanation: question.explanation || '',
                    correctAnswer,
                    ...(codeRunResult ? { codeRunResult } : {}),
                });

                io.to(room.roomId).emit('duel:opponent_progress', {
                    roomId: room.roomId,
                    userId: String(pState.userId),
                    username: pState.username,
                    displayName: pState.displayName,
                    score: pState.score,
                    correctCount: pState.correctCount,
                    answeredCount: pState.answeredIds.size,
                    totalQuestions: room.questions.length,
                    finished: Boolean(pState.finishedAt),
                    isBot: false,
                });

                if (room.players.every((p) => p.finishedAt !== null)) {
                    await finalizeMatch(room);
                }
            } catch (err) {
                socket.emit('duel:error', { message: err.message });
            }
        });

        socket.on('duel:forfeit', async (payload = {}) => {
            try {
                const roomId = (payload && payload.roomId) || socketToRoom.get(socket.id);
                const room = activeRooms.get(roomId);
                if (!room || room.finalized || !socket.user) return;

                const userIdStr = String(socket.user.id);
                const isParticipant = room.players.some(
                    (p) => !p.isBot && String(p.userId) === userIdStr
                );
                if (!isParticipant) {
                    socket.emit('duel:error', { message: 'You are not a participant in this duel.' });
                    return;
                }

                const opponent = room.players.find(
                    (p) => !p.isBot && String(p.userId) !== userIdStr
                );
                await finalizeMatch(room, {
                    forfeitWinnerId: opponent ? opponent.userId : null,
                    abandoned: !opponent,
                });
            } catch (err) {
                socket.emit('duel:error', { message: err.message });
            }
        });

        socket.on('disconnect', () => {
            removeSocketWaitingEntries(socket.id);
            const roomId = socketToRoom.get(socket.id);
            socketToRoom.delete(socket.id);
            if (!roomId) return;

            const room = activeRooms.get(roomId);
            if (!room || room.finalized) return;

            const userIdStr = String(socket.user.id);
            const pState = room.players.find(
                (p) => !p.isBot && String(p.userId) === userIdStr
            );
            if (!pState || pState.socketId !== socket.id) return;

            const existingGrace = room.graceTimers.get(userIdStr);
            if (existingGrace) {
                clearTimeout(existingGrace);
            }

            const graceTimer = setTimeout(() => {
                room.graceTimers.delete(userIdStr);
                if (room.finalized) return;
                if (room.mode === 'pvp') {
                    const opponent = room.players.find(
                        (p) => !p.isBot && String(p.userId) !== userIdStr
                    );
                    finalizeMatch(room, {
                        forfeitWinnerId: opponent ? opponent.userId : null,
                        abandoned: !opponent,
                    }).catch(() => {});
                } else {
                    finalizeMatch(room, { abandoned: true }).catch(() => {});
                }
            }, DISCONNECT_GRACE_MS);

            room.graceTimers.set(userIdStr, graceTimer);
        });
    });

    return io;
}

module.exports = {
    initDuelServer,
    getDuelStats,
    pruneExpiredPrivateRooms,
    computeDuelPoints,
    computeEloDelta,
    resolveDuelWinner,
    parseCookieToken,
    generateRoomCode,
    selectBotAnswer,
    isRedisAdapterEnabled,
    fetchDuelQuestions,
    DUEL_DURATION_MS,
    PRIVATE_ROOM_TTL_MS,
    ALGORITHM_DUEL_COUNT,
    ALGORITHM_DUEL_DURATION_MS,
    ALGORITHM_DUEL_TYPES,
    XP_WIN,
    XP_PARTICIPATION,
};
