const crypto = require('crypto');
const express = require('express');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcrypt');
const { body, validationResult } = require('express-validator');
const { rateLimit } = require('express-rate-limit');
const User = require('../models/User');
const Player = require('../models/Player');
const authenticate = require('../middleware/authenticate');
const { USERNAME_REGEX, generateUniqueUsername } = require('../utils/username');
const {
    sendVerificationEmail,
    sendPasswordResetEmail,
} = require('../services/email/mailer');
const { syncAndSaveHearts, buildHud } = require('../services/questions/questionPoolService');

const router = express.Router();

const EMAIL_VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000;
const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000;
const EMAIL_NORMALIZE_OPTIONS = {
    gmail_remove_dots: false,
    gmail_remove_subaddress: false,
    outlookdotcom_remove_subaddress: false,
    yahoo_remove_subaddress: false,
    icloud_remove_subaddress: false,
};

const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message: 'Too many authentication attempts, please try again later.' },
});

function validatePasswordField(fieldName, label = 'Password') {
    return body(fieldName)
        .isString()
        .withMessage(`${label} must be a string`)
        .isLength({ min: 6, max: 72 })
        .withMessage(`${label} must be between 6 and 72 characters`)
        .custom((val) => {
            if (!val || val.trim().length === 0) {
                throw new Error(`${label} cannot be whitespace only`);
            }
            return true;
        });
}

function hashToken(rawToken) {
    return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
}

function generateTokenPair() {
    const rawToken = crypto.randomBytes(32).toString('hex');
    return {
        rawToken,
        tokenHash: hashToken(rawToken),
    };
}

function resolveBaseUrl(req) {
    if (process.env.BASE_URL && process.env.BASE_URL.trim()) {
        return process.env.BASE_URL.trim().replace(/\/+$/, '');
    }
    const rawHost = req && req.get ? req.get('host') : '';
    const host = typeof rawHost === 'string' ? rawHost.trim() : '';
    if (host) {
        const xfProto = req.headers && req.headers['x-forwarded-proto'];
        const firstProto =
            typeof xfProto === 'string' ? xfProto.split(',')[0].trim().toLowerCase() : '';
        const proto =
            firstProto === 'https' || req.secure ? 'https' : req.protocol || 'http';
        return `${proto}://${host}`;
    }
    return 'http://localhost:3000';
}

function isAdminEmail(email) {
    const adminEmail = process.env.ADMIN_EMAIL;
    return Boolean(adminEmail && email && email.toLowerCase() === adminEmail.trim().toLowerCase());
}

function isHttpsRequest(req) {
    const xfProto = req && req.headers && req.headers['x-forwarded-proto'];
    const firstProto =
        typeof xfProto === 'string' ? xfProto.split(',')[0].trim().toLowerCase() : '';
    return Boolean(
        (req && req.secure) ||
            firstProto === 'https' ||
            String(process.env.BASE_URL || '').trim().toLowerCase().startsWith('https://')
    );
}

function getCookieOptions(req) {
    return {
        httpOnly: true,
        sameSite: 'lax',
        secure: isHttpsRequest(req),
        maxAge: 7 * 24 * 60 * 60 * 1000,
    };
}

function issueToken(user) {
    return jwt.sign(
        {
            id: String(user._id),
            email: user.email,
            username: user.username,
            role: user.role || 'user',
            tv: user.tokenVersion || 0,
        },
        process.env.JWT_SECRET,
        { expiresIn: '7d' }
    );
}

function formatAuthUser(user, player = null) {
    const hud = buildHud(player || {});
    return {
        id: user._id,
        email: user.email,
        username: user.username,
        displayName: user.displayName || user.username,
        role: user.role || 'user',
        theme: user.theme || 'system',
        avatar: user.avatar || 'default_coder',
        bio: user.bio || '',
        emailVerified: Boolean(user.emailVerified),
        xp: hud.xp,
        weeklyXp: hud.weeklyXp,
        rankTitle: hud.rankTitle,
        eloRating: hud.eloRating,
        hearts: hud.hearts,
        maxHearts: hud.maxHearts,
        heartsUpdatedAt: hud.heartsUpdatedAt,
        nextHeartAt: hud.nextHeartAt,
        heartRegenMs: hud.heartRegenMs,
        streakCount: hud.streakCount,
        longestStreak: hud.longestStreak,
        badges: hud.badges,
        duelStats: hud.duelStats,
        hud,
    };
}

async function ensurePlayerForUser(user) {
    let player = await Player.findOne({ $or: [{ userId: user._id }, { email: user.email }] });
    if (!player) {
        player = await Player.create({
            email: user.email,
            userId: user._id,
        });
    } else if (!player.userId) {
        player.userId = user._id;
        if (typeof player.save === 'function') {
            await player.save();
        }
    }
    await syncAndSaveHearts(player);
    return player;
}

router.post(
    '/register',
    authLimiter,
    [
        body('email')
            .isEmail()
            .withMessage('Valid email is required')
            .normalizeEmail(EMAIL_NORMALIZE_OPTIONS),
        validatePasswordField('password', 'Password'),
        body('username')
            .optional({ values: 'falsy' })
            .trim()
            .toLowerCase()
            .matches(USERNAME_REGEX)
            .withMessage('Username must be 3-24 lowercase letters, numbers, or underscores'),
        body('displayName')
            .optional({ values: 'falsy' })
            .trim()
            .isLength({ max: 40 })
            .withMessage('Display name must be at most 40 characters'),
    ],
    async (req, res) => {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ message: errors.array()[0].msg, errors: errors.array() });
        }

        const email = req.body.email.toLowerCase().trim();
        const password = req.body.password;
        const requestedUsername = req.body.username ? req.body.username.toLowerCase().trim() : null;
        const displayName = req.body.displayName ? req.body.displayName.trim() : '';

        try {
            const existingEmail = await User.findOne({ email });
            if (existingEmail) {
                return res.status(409).json({ message: 'Email is already registered' });
            }

            if (requestedUsername) {
                const existingUsername = await User.findOne({ username: requestedUsername });
                if (existingUsername) {
                    return res.status(409).json({ message: 'Username is already taken' });
                }
            }

            const username = requestedUsername || (await generateUniqueUsername(email, User));
            const hashedPassword = await bcrypt.hash(password, 10);
            const role = isAdminEmail(email) ? 'admin' : 'user';
            const { rawToken, tokenHash } = generateTokenPair();

            const user = await User.create({
                email,
                username,
                displayName: displayName || username,
                password: hashedPassword,
                role,
                emailVerified: false,
                emailVerificationTokenHash: tokenHash,
                emailVerificationExpiresAt: new Date(Date.now() + EMAIL_VERIFICATION_TTL_MS),
            });

            const player = await ensurePlayerForUser(user);

            sendVerificationEmail({
                to: user.email,
                username: user.username,
                token: rawToken,
                baseUrl: resolveBaseUrl(req),
            }).catch(() => {});

            const token = issueToken(user);
            const cookieOpts = getCookieOptions(req);
            res.cookie('token', token, cookieOpts);
            res.cookie('cq_token', token, cookieOpts);

            return res.status(201).json({
                token,
                user: formatAuthUser(user, player),
            });
        } catch (err) {
            if (err && err.code === 11000) {
                return res.status(409).json({ message: 'User already exists' });
            }
            return res.status(500).json({ message: err.message });
        }
    }
);

router.post(
    '/login',
    authLimiter,
    [
        body('password').isString().notEmpty().withMessage('Password is required'),
        body('identifier')
            .optional()
            .if((val) => typeof val === 'string' && val.includes('@'))
            .normalizeEmail(EMAIL_NORMALIZE_OPTIONS),
        body('email')
            .optional()
            .if((val) => typeof val === 'string' && val.includes('@'))
            .normalizeEmail(EMAIL_NORMALIZE_OPTIONS),
        body().custom((value) => {
            const raw = value.identifier || value.email;
            if (!raw || typeof raw !== 'string' || !raw.trim()) {
                throw new Error('Email or username is required');
            }
            return true;
        }),
    ],
    async (req, res) => {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ message: errors.array()[0].msg, errors: errors.array() });
        }

        const identifier = String(req.body.identifier || req.body.email).trim().toLowerCase();
        const password = req.body.password;

        try {
            const user = await User.findOne({
                $or: [{ email: identifier }, { username: identifier }],
            });

            if (!user) {
                return res.status(401).json({ message: 'Invalid credentials' });
            }

            const match = await bcrypt.compare(password, user.password);
            if (!match) {
                return res.status(401).json({ message: 'Invalid credentials' });
            }

            let changed = false;
            if (!user.username) {
                user.username = await generateUniqueUsername(user.email, User);
                if (!user.displayName) user.displayName = user.username;
                changed = true;
            }
            if (isAdminEmail(user.email) && user.role !== 'admin') {
                user.role = 'admin';
                changed = true;
            }
            if (changed) {
                await user.save();
            }

            const player = await ensurePlayerForUser(user);

            const token = issueToken(user);
            const cookieOpts = getCookieOptions(req);
            res.cookie('token', token, cookieOpts);
            res.cookie('cq_token', token, cookieOpts);

            return res.json({
                token,
                user: formatAuthUser(user, player),
            });
        } catch (err) {
            return res.status(500).json({ message: err.message });
        }
    }
);

router.post('/logout', (req, res) => {
    const clearOpts = {
        httpOnly: true,
        sameSite: 'lax',
        secure: isHttpsRequest(req),
    };
    res.clearCookie('token', clearOpts);
    res.clearCookie('cq_token', clearOpts);
    return res.json({ message: 'Logged out successfully' });
});

router.get('/me', authenticate, async (req, res) => {
    try {
        const user = await User.findById(req.user.id).select('-password');
        if (!user) {
            return res.status(404).json({ message: 'User not found' });
        }

        const player = await ensurePlayerForUser(user);

        return res.json(formatAuthUser(user, player));
    } catch (err) {
        return res.status(500).json({ message: err.message });
    }
});

router.post(
    '/change-password',
    authenticate,
    [
        body('currentPassword')
            .isString()
            .notEmpty()
            .withMessage('Current password is required'),
        validatePasswordField('newPassword', 'New password'),
    ],
    async (req, res) => {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ message: errors.array()[0].msg, errors: errors.array() });
        }

        if (req.body.newPassword === req.body.currentPassword) {
            return res.status(400).json({
                message: 'New password must be different from your current password',
            });
        }

        try {
            const user = await User.findById(req.user.id);
            if (!user) {
                return res.status(404).json({ message: 'User not found' });
            }

            const matches = await bcrypt.compare(req.body.currentPassword, user.password);
            if (!matches) {
                return res.status(401).json({ message: 'Current password is incorrect' });
            }

            user.password = await bcrypt.hash(req.body.newPassword, 10);
            user.tokenVersion = (user.tokenVersion || 0) + 1;
            user.passwordChangedAt = new Date();
            await user.save();
            authenticate.clearUserCache();

            const token = issueToken(user);
            const cookieOpts = getCookieOptions(req);
            res.cookie('cq_token', token, cookieOpts);
            res.cookie('token', token, cookieOpts);

            return res.json({ message: 'Password updated successfully.', token });
        } catch (err) {
            return res.status(500).json({ message: err.message });
        }
    }
);

router.post(
    '/forgot-password',
    authLimiter,
    [
        body('email')
            .isEmail()
            .withMessage('Valid email is required')
            .normalizeEmail(EMAIL_NORMALIZE_OPTIONS),
    ],
    async (req, res) => {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ message: errors.array()[0].msg, errors: errors.array() });
        }

        const genericMessage =
            'If an account with that email exists, a password reset link has been sent.';
        const email = req.body.email.toLowerCase().trim();

        try {
            const user = await User.findOne({ email });
            if (user) {
                const { rawToken, tokenHash } = generateTokenPair();
                user.passwordResetTokenHash = tokenHash;
                user.passwordResetExpiresAt = new Date(Date.now() + PASSWORD_RESET_TTL_MS);
                await user.save();

                sendPasswordResetEmail({
                    to: user.email,
                    username: user.username || user.email,
                    token: rawToken,
                    baseUrl: resolveBaseUrl(req),
                }).catch(() => {});
            }

            return res.json({ message: genericMessage });
        } catch (err) {
            return res.status(500).json({ message: err.message });
        }
    }
);

router.post(
    '/reset-password',
    authLimiter,
    [
        body('token').isString().trim().notEmpty().withMessage('Reset token is required'),
        validatePasswordField('newPassword', 'New password'),
    ],
    async (req, res) => {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ message: errors.array()[0].msg, errors: errors.array() });
        }

        try {
            const tokenHash = hashToken(req.body.token.trim());
            const user = await User.findOne({
                passwordResetTokenHash: tokenHash,
                passwordResetExpiresAt: { $gt: new Date() },
            });

            if (!user) {
                return res.status(400).json({ message: 'Invalid or expired password reset token' });
            }

            user.password = await bcrypt.hash(req.body.newPassword, 10);
            user.passwordResetTokenHash = '';
            user.passwordResetExpiresAt = null;
            user.tokenVersion = (user.tokenVersion || 0) + 1;
            user.passwordChangedAt = new Date();
            await user.save();
            authenticate.clearUserCache();

            return res.json({
                message: 'Password has been reset successfully. You can now log in.',
            });
        } catch (err) {
            return res.status(500).json({ message: err.message });
        }
    }
);

async function verifyEmailByToken(rawToken) {
    if (!rawToken || typeof rawToken !== 'string' || !rawToken.trim()) {
        return null;
    }

    const tokenHash = hashToken(rawToken.trim());
    const user = await User.findOne({
        emailVerificationTokenHash: tokenHash,
        emailVerificationExpiresAt: { $gt: new Date() },
    });

    if (!user) {
        return null;
    }

    user.emailVerified = true;
    user.emailVerificationTokenHash = '';
    user.emailVerificationExpiresAt = null;
    await user.save();
    return user;
}

router.post(
    '/verify-email',
    authLimiter,
    [body('token').isString().trim().notEmpty().withMessage('Verification token is required')],
    async (req, res) => {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ message: errors.array()[0].msg, errors: errors.array() });
        }

        try {
            const user = await verifyEmailByToken(req.body.token);
            if (!user) {
                return res.status(400).json({
                    verified: false,
                    message: 'Invalid or expired verification token',
                });
            }

            return res.json({
                verified: true,
                message: 'Email verified successfully.',
            });
        } catch (err) {
            return res.status(500).json({ message: err.message });
        }
    }
);

router.get('/verify-email', authLimiter, async (req, res) => {
    try {
        const rawToken = typeof req.query.token === 'string' ? req.query.token : '';
        const user = await verifyEmailByToken(rawToken);
        if (!user) {
            return res.redirect('/login?verified=0');
        }
        return res.redirect('/profile?verified=1');
    } catch (_err) {
        return res.redirect('/login?verified=0');
    }
});

router.post('/resend-verification', authLimiter, authenticate, async (req, res) => {
    try {
        const user = await User.findById(req.user.id);
        if (!user) {
            return res.status(404).json({ message: 'User not found' });
        }

        if (user.emailVerified) {
            return res.json({
                alreadyVerified: true,
                message: 'Email is already verified.',
            });
        }

        const { rawToken, tokenHash } = generateTokenPair();
        user.emailVerificationTokenHash = tokenHash;
        user.emailVerificationExpiresAt = new Date(Date.now() + EMAIL_VERIFICATION_TTL_MS);
        await user.save();

        try {
            await sendVerificationEmail({
                to: user.email,
                username: user.username || user.email,
                token: rawToken,
                baseUrl: resolveBaseUrl(req),
            });
        } catch (mailErr) {
            return res.status(502).json({
                message:
                    mailErr && mailErr.message
                        ? mailErr.message
                        : 'Failed to send verification email.',
            });
        }

        return res.json({
            alreadyVerified: false,
            message: 'Verification email sent.',
        });
    } catch (err) {
        return res.status(500).json({ message: err.message });
    }
});

module.exports = router;
