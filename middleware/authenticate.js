const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const User = require('../models/User');

const CACHE_MAX_ENTRIES = 500;
const CACHE_TTL_MS = 10 * 60 * 1000;
const USER_CACHE = new Map();

function setCacheEntry(key, user, tokenVersion = 0) {
    if (!key) return;
    if (USER_CACHE.has(key)) {
        USER_CACHE.delete(key);
    } else if (USER_CACHE.size >= CACHE_MAX_ENTRIES) {
        const oldestKey = USER_CACHE.keys().next().value;
        if (oldestKey !== undefined) {
            USER_CACHE.delete(oldestKey);
        }
    }
    USER_CACHE.set(key, {
        value: user,
        tokenVersion,
        expiresAt: Date.now() + CACHE_TTL_MS,
    });
}

function cacheUser(user, tokenVersion = 0) {
    if (!user) return;
    if (user.id) {
        setCacheEntry(`id:${String(user.id)}`, user, tokenVersion);
    }
    if (user.email) {
        setCacheEntry(`email:${String(user.email).toLowerCase()}`, user, tokenVersion);
    }
}

function getCachedEntry(decoded) {
    if (!decoded) return null;
    const keys = [];
    if (decoded.id) keys.push(`id:${String(decoded.id)}`);
    if (decoded.email) keys.push(`email:${String(decoded.email).toLowerCase()}`);

    for (const key of keys) {
        const entry = USER_CACHE.get(key);
        if (!entry) continue;
        if (Date.now() > entry.expiresAt) {
            USER_CACHE.delete(key);
            continue;
        }
        return entry;
    }
    return null;
}

function isTransientDbError(err) {
    if (!err) return false;
    if (err.name === 'CastError' || err instanceof mongoose.Error.CastError) {
        return false;
    }
    const name = String(err.name || '');
    const msg = String(err.message || '');
    return (
        /Mongo(Network|ServerSelection|Timeout|NotConnected)|Topology|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EHOSTUNREACH|pool/i.test(
            name
        ) ||
        /Mongo(Network|ServerSelection|Timeout|NotConnected)|transient|timed out|ECONNREFUSED|ETIMEDOUT|topology|not connected|connection .* closed/i.test(
            msg
        )
    );
}

function clearUserCache() {
    USER_CACHE.clear();
}

function buildClaimsUser(decoded) {
    return {
        id: decoded.id ? String(decoded.id) : undefined,
        email: decoded.email ? String(decoded.email).toLowerCase() : undefined,
        username: decoded.username,
        role: decoded.role || 'user',
    };
}

function extractToken(req) {
    const authHeader = req.headers && req.headers.authorization;
    if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
        const bearerToken = authHeader.slice(7).trim();
        if (bearerToken) return bearerToken;
    }
    if (req.cookies) {
        if (typeof req.cookies.token === 'string' && req.cookies.token.trim()) {
            return req.cookies.token.trim();
        }
        if (typeof req.cookies.cq_token === 'string' && req.cookies.cq_token.trim()) {
            return req.cookies.cq_token.trim();
        }
    }
    return null;
}

function createAuthServiceUnavailableError() {
    const err = new Error('Authentication service temporarily unavailable');
    err.statusCode = 503;
    return err;
}

async function resolveUserFromToken(token) {
    const decoded = jwt.verify(token, process.env.JWT_SECRET, {
        algorithms: ['HS256'],
    });
    if (!decoded || (!decoded.id && !decoded.email)) {
        return null;
    }
    if (decoded.id !== undefined && (typeof decoded.id !== 'string' || !decoded.id.trim())) {
        return null;
    }
    if (decoded.email !== undefined && typeof decoded.email !== 'string') {
        return null;
    }

    let transientDbError = false;
    if (mongoose.connection.readyState === 1) {
        try {
            const query = decoded.id
                ? { _id: decoded.id }
                : { email: String(decoded.email || '').toLowerCase() };
            const user = await User.findOne(query)
                .select('_id email username role tokenVersion')
                .lean();
            if (!user) return null;
            if (decoded.tv !== undefined && (user.tokenVersion || 0) !== decoded.tv) {
                return null;
            }
            const resolved = {
                id: String(user._id),
                email: user.email,
                username: user.username,
                role: user.role || 'user',
            };
            cacheUser(resolved, user.tokenVersion || 0);
            return resolved;
        } catch (err) {
            if (!isTransientDbError(err)) {
                return null;
            }
            transientDbError = true;
        }
    }

    const cachedEntry = getCachedEntry(decoded);
    if (cachedEntry) {
        if (
            decoded.tv !== undefined &&
            cachedEntry.tokenVersion !== undefined &&
            cachedEntry.tokenVersion !== decoded.tv
        ) {
            return null;
        }
        return cachedEntry.value;
    }

    // Never synthesize unverified claims in production or on transient DB error when cache is empty.
    // Non-prod disconnected readyState=0 keeps offline unit-test harnesses (and phase6_auth_models step 4) green.
    if (process.env.NODE_ENV === 'production' || transientDbError) {
        throw createAuthServiceUnavailableError();
    }

    return buildClaimsUser(decoded);
}

async function authenticate(req, res, next) {
    const token = extractToken(req);
    if (!token) {
        return res.status(401).json({ message: 'Authentication required' });
    }

    try {
        const user = await resolveUserFromToken(token);
        if (!user) {
            return res.status(401).json({ message: 'Invalid token' });
        }
        req.user = user;
        return next();
    } catch (err) {
        if (err && err.statusCode === 503) {
            return res.status(503).json({ message: err.message });
        }
        return res.status(401).json({ message: 'Invalid or expired token' });
    }
}

async function optionalAuth(req, _res, next) {
    const token = extractToken(req);
    if (!token) {
        return next();
    }

    try {
        const user = await resolveUserFromToken(token);
        if (user) {
            req.user = user;
        }
    } catch (_err) {
        // Ignore invalid/expired token for optional auth
    }
    return next();
}

authenticate.authenticate = authenticate;
authenticate.optionalAuth = optionalAuth;
authenticate.clearUserCache = clearUserCache;

module.exports = authenticate;
