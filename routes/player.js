const express = require('express');
const mongoose = require('mongoose');
const Player = require('../models/Player');
const authenticate = require('../middleware/authenticate');
const { SUPPORTED_LANGUAGES } = require('../utils/ranks');
const { getOrGenerateWeeklyDiagnostic } = require('../services/questions/diagnosticService');
const { syncAndSaveHearts, buildHud } = require('../services/questions/questionPoolService');

const router = express.Router();

const PLAYER_CACHE_MAX = 500;
const PLAYER_CACHE_TTL_MS = 15 * 60 * 1000;
const PLAYER_CACHE = new Map();

function setPlayerCacheEntry(key, value) {
    if (!key) return;
    if (PLAYER_CACHE.has(key)) {
        PLAYER_CACHE.delete(key);
    } else if (PLAYER_CACHE.size >= PLAYER_CACHE_MAX) {
        const oldestKey = PLAYER_CACHE.keys().next().value;
        if (oldestKey !== undefined) {
            PLAYER_CACHE.delete(oldestKey);
        }
    }
    PLAYER_CACHE.set(key, {
        value,
        expiresAt: Date.now() + PLAYER_CACHE_TTL_MS,
    });
}

function cachePlayerProfile(player, user) {
    if (!player) return;
    const plain = typeof player.toObject === 'function' ? player.toObject() : { ...player };
    if (user && user.id) {
        setPlayerCacheEntry(`id:${String(user.id)}`, plain);
    }
    if (plain.userId) {
        setPlayerCacheEntry(`id:${String(plain.userId)}`, plain);
    }
    if (user && user.email) {
        setPlayerCacheEntry(`email:${String(user.email).toLowerCase()}`, plain);
    }
    if (plain.email) {
        setPlayerCacheEntry(`email:${String(plain.email).toLowerCase()}`, plain);
    }
}

function getCachedPlayerProfile(user, explicitEmail) {
    const keys = [];
    if (user && user.id) keys.push(`id:${String(user.id)}`);
    if (explicitEmail) keys.push(`email:${String(explicitEmail).toLowerCase()}`);
    if (user && user.email) keys.push(`email:${String(user.email).toLowerCase()}`);

    for (const key of keys) {
        const entry = PLAYER_CACHE.get(key);
        if (!entry) continue;
        if (Date.now() > entry.expiresAt) {
            PLAYER_CACHE.delete(key);
            continue;
        }
        return entry.value;
    }
    return null;
}

function clearPlayerCache() {
    PLAYER_CACHE.clear();
}

async function findOrCreatePlayer(user) {
    const query = user.id
        ? { $or: [{ userId: user.id }, { email: user.email }] }
        : { email: user.email };

    let player = await Player.findOne(query);
    if (!player) {
        player = await Player.create({
            userId: user.id || undefined,
            email: user.email,
        });
    } else if (user.id && !player.userId) {
        player.userId = user.id;
        await player.save();
    }
    return player;
}

function formatPlayerResponse(player, extra = {}) {
    const plain = typeof player.toObject === 'function' ? player.toObject() : { ...player };
    const hud = buildHud(player);
    return {
        ...plain,
        weeklyXp: hud.weeklyXp,
        streakCount: hud.streakCount,
        hearts: hud.hearts,
        maxHearts: hud.maxHearts,
        heartsUpdatedAt: hud.heartsUpdatedAt,
        nextHeartAt: hud.nextHeartAt,
        hud,
        ...extra,
    };
}

// GET /api/player - authenticated player's full profile
router.get('/', authenticate, async (req, res) => {
    if (mongoose.connection.readyState === 1) {
        try {
            const player = await findOrCreatePlayer(req.user);
            await syncAndSaveHearts(player);
            cachePlayerProfile(player, req.user);
            return res.json(formatPlayerResponse(player));
        } catch (err) {
            const cached = getCachedPlayerProfile(req.user);
            if (cached) {
                return res.json(formatPlayerResponse(cached, { _cachedOffline: true }));
            }
            return res.status(500).json({ message: err.message });
        }
    }

    const cached = getCachedPlayerProfile(req.user);
    if (cached) {
        return res.json(formatPlayerResponse(cached, { _cachedOffline: true }));
    }
    return res.status(503).json({ message: 'Database unavailable and no cached player profile found' });
});

// GET /api/player/diagnostic - weekly weak-topic diagnostic & recommendations
router.get('/diagnostic', authenticate, async (req, res) => {
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';

    if (mongoose.connection.readyState !== 1) {
        const cached = getCachedPlayerProfile(req.user);
        if (cached && cached.weeklyDiagnostic) {
            return res.json({
                diagnostic: cached.weeklyDiagnostic,
                cached: true,
                hud: buildHud(cached),
            });
        }
        return res.status(503).json({ message: 'Database unavailable and no cached diagnostic found' });
    }

    try {
        const player = await Player.findOne({
            $or: [{ userId: req.user.id }, { email: req.user.email }],
        });
        if (!player) {
            return res.status(404).json({ message: 'Player not found' });
        }

        await syncAndSaveHearts(player);
        const diagnostic = await getOrGenerateWeeklyDiagnostic(
            req.user.id || player.userId,
            player,
            { forceRefresh }
        );
        cachePlayerProfile(player, req.user);
        return res.json({ diagnostic, hud: buildHud(player) });
    } catch (err) {
        const cached = getCachedPlayerProfile(req.user);
        if (cached && cached.weeklyDiagnostic) {
            return res.json({
                diagnostic: cached.weeklyDiagnostic,
                cached: true,
                hud: buildHud(cached),
            });
        }
        return res.status(500).json({ message: err.message });
    }
});

// GET /api/player/:email - backward-compatible lookup with strict ownership check
router.get('/:email', authenticate, async (req, res) => {
    const requestedEmail = String(req.params.email || '').trim().toLowerCase();
    if (!req.user.email || req.user.email.toLowerCase() !== requestedEmail) {
        return res.status(403).json({ message: 'Forbidden' });
    }

    if (mongoose.connection.readyState === 1) {
        try {
            const player = await findOrCreatePlayer(req.user);
            await syncAndSaveHearts(player);
            cachePlayerProfile(player, req.user);
            return res.json(formatPlayerResponse(player));
        } catch (err) {
            const cached = getCachedPlayerProfile(req.user, requestedEmail);
            if (cached) {
                return res.json(formatPlayerResponse(cached, { _cachedOffline: true }));
            }
            return res.status(500).json({ message: err.message });
        }
    }

    const cached = getCachedPlayerProfile(req.user, requestedEmail);
    if (cached) {
        return res.json(formatPlayerResponse(cached, { _cachedOffline: true }));
    }
    return res.status(503).json({ message: 'Database unavailable and no cached player profile found' });
});

// POST /api/player/save - ownership-verified, non-score progress settings only
router.post('/save', authenticate, async (req, res) => {
    if (req.body && req.body.email) {
        const bodyEmail = String(req.body.email).trim().toLowerCase();
        if (!req.user.email || bodyEmail !== req.user.email.toLowerCase()) {
            return res.status(403).json({ message: 'Forbidden' });
        }
    }

    if (mongoose.connection.readyState !== 1) {
        return res.status(503).json({ message: 'Database unavailable' });
    }

    const incoming = req.body && typeof req.body.progress === 'object' && req.body.progress !== null
        ? req.body.progress
        : {};

    const safeUpdate = {};
    if (incoming.language !== undefined) {
        if (typeof incoming.language !== 'string') {
            return res.status(400).json({ message: 'Invalid language value' });
        }
        const lang = incoming.language.trim();
        if (lang) {
            if (!SUPPORTED_LANGUAGES.includes(lang)) {
                return res.status(400).json({
                    message: `Unsupported language "${lang}". Supported: ${SUPPORTED_LANGUAGES.join(', ')}`,
                });
            }
            safeUpdate['progress.language'] = lang;
        }
    }
    if (Number.isInteger(incoming.tier) && incoming.tier >= 0 && incoming.tier <= 2) {
        safeUpdate['progress.tier'] = incoming.tier;
    }
    if (Number.isInteger(incoming.diff) && incoming.diff >= 0 && incoming.diff <= 2) {
        safeUpdate['progress.diff'] = incoming.diff;
    }

    try {
        const query = { $or: [{ userId: req.user.id }, { email: req.user.email }] };
        const hasUpdates = Object.keys(safeUpdate).length > 0;

        const player = hasUpdates
            ? await Player.findOneAndUpdate(query, { $set: safeUpdate }, { new: true })
            : await Player.findOne(query);

        if (!player) {
            return res.status(404).json({ message: 'Player not found' });
        }

        cachePlayerProfile(player, req.user);
        return res.json({ success: true, progress: player.progress });
    } catch (err) {
        return res.status(500).json({ message: err.message });
    }
});

router.clearPlayerCache = clearPlayerCache;

module.exports = router;
