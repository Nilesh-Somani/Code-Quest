const express = require('express');
const { body, validationResult } = require('express-validator');
const User = require('../models/User');
const Player = require('../models/Player');
const BlogPost = require('../models/BlogPost');
const UserQuiz = require('../models/UserQuiz');
const authenticate = require('../middleware/authenticate');
const { validateAvatarValue, uploadAvatarToCloudinary } = require('../utils/avatar');

const router = express.Router();

// GET authenticated user's theme
router.get('/theme', authenticate, async (req, res) => {
    try {
        const user = await User.findById(req.user.id).select('theme').lean();
        if (!user) return res.status(404).json({ message: 'User not found' });
        return res.json({ theme: user.theme || 'system' });
    } catch (err) {
        return res.status(500).json({ message: err.message });
    }
});

// Legacy GET user theme by email (with ownership check)
router.get('/theme/:email', authenticate, async (req, res) => {
    const requestedEmail = String(req.params.email || '').trim().toLowerCase();
    if (!req.user.email || req.user.email.toLowerCase() !== requestedEmail) {
        return res.status(403).json({ message: 'Forbidden' });
    }

    try {
        const user = await User.findById(req.user.id).select('theme').lean();
        if (!user) return res.status(404).json({ message: 'User not found' });
        return res.json({ theme: user.theme || 'system' });
    } catch (err) {
        return res.status(500).json({ message: err.message });
    }
});

// POST update theme for authenticated user
router.post(
    '/theme',
    authenticate,
    [
        body('theme')
            .isIn(['system', 'light', 'dark'])
            .withMessage('Theme must be system, light, or dark'),
    ],
    async (req, res) => {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ message: errors.array()[0].msg });
        }

        try {
            const user = await User.findByIdAndUpdate(
                req.user.id,
                { theme: req.body.theme },
                { new: true }
            ).select('theme');

            if (!user) return res.status(404).json({ message: 'User not found' });
            return res.json({ success: true, theme: user.theme });
        } catch (err) {
            return res.status(500).json({ message: err.message });
        }
    }
);

// GET public safe profile by username (never returns email or password)
router.get('/profile/:username', async (req, res) => {
    const username = String(req.params.username || '').trim().toLowerCase();
    if (!username) {
        return res.status(400).json({ message: 'Username is required' });
    }

    try {
        const user = await User.findOne({ username })
            .select(`${User.PUBLIC_PROJECTION} email`)
            .lean();
        if (!user) {
            return res.status(404).json({ message: 'User not found' });
        }

        const playerQuery = user.email
            ? { $or: [{ userId: user._id }, { email: user.email }] }
            : { userId: user._id };

        const [player, publishedBlogsCount, publishedQuizzesCount] = await Promise.all([
            Player.findOne(playerQuery)
                .select('xp rankTitle streakCount longestStreak badges languageStats')
                .lean(),
            BlogPost.countDocuments({ authorId: user._id, status: 'published' }),
            UserQuiz.countDocuments({ authorId: user._id, status: 'published' }),
        ]);

        return res.json({
            username: user.username,
            displayName: user.displayName || user.username,
            avatar: user.avatar || 'default_coder',
            bio: user.bio || '',
            xp: player?.xp || 0,
            rankTitle: player?.rankTitle || 'Apprentice Coder',
            streakCount: player?.streakCount || 0,
            longestStreak: player?.longestStreak || 0,
            badges: player?.badges || [],
            languageStats: player?.languageStats || {},
            publishedBlogsCount,
            publishedQuizzesCount,
            joinedAt: user.createdAt,
        });
    } catch (err) {
        return res.status(500).json({ message: err.message });
    }
});

// PUT update authenticated user's profile
router.put(
    '/profile',
    authenticate,
    [
        body('displayName')
            .optional()
            .isString()
            .trim()
            .isLength({ max: 40 })
            .withMessage('Display name must be at most 40 characters'),
        body('bio')
            .optional()
            .isString()
            .trim()
            .isLength({ max: 240 })
            .withMessage('Bio must be at most 240 characters'),
        body('avatar')
            .optional()
            .isString()
            .trim()
            .isLength({ min: 1, max: 500 })
            .withMessage('Avatar must be 1-500 characters')
            .custom((val) => {
                const check = validateAvatarValue(val);
                if (!check.valid) {
                    throw new Error(check.error);
                }
                return true;
            }),
    ],
    async (req, res) => {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ message: errors.array()[0].msg, errors: errors.array() });
        }

        const updates = {};
        if (req.body.displayName !== undefined) updates.displayName = req.body.displayName;
        if (req.body.bio !== undefined) updates.bio = req.body.bio;
        if (req.body.avatar !== undefined) {
            updates.avatar = validateAvatarValue(req.body.avatar).value;
        }

        try {
            const user = await User.findByIdAndUpdate(
                req.user.id,
                { $set: updates },
                { new: true, runValidators: true }
            ).select('username displayName avatar bio theme role');

            if (!user) return res.status(404).json({ message: 'User not found' });

            return res.json({
                id: user._id,
                username: user.username,
                displayName: user.displayName || user.username,
                avatar: user.avatar || 'default_coder',
                bio: user.bio || '',
                theme: user.theme || 'system',
                role: user.role || 'user',
            });
        } catch (err) {
            if (err && err.name === 'ValidationError') {
                return res.status(400).json({ message: err.message });
            }
            return res.status(500).json({ message: err.message });
        }
    }
);

// POST upload custom avatar image to Cloudinary and save secure URL
router.post('/avatar/upload', authenticate, async (req, res) => {
    try {
        const { imageDataUrl } = req.body || {};
        if (typeof imageDataUrl !== 'string' || !imageDataUrl.trim()) {
            return res.status(400).json({ message: 'imageDataUrl is required.' });
        }

        const uploadResult = await uploadAvatarToCloudinary(imageDataUrl);
        const user = await User.findByIdAndUpdate(
            req.user.id,
            { $set: { avatar: uploadResult.secureUrl } },
            { new: true, runValidators: true }
        ).select('username displayName avatar bio theme role');

        if (!user) {
            return res.status(404).json({ message: 'User not found' });
        }

        return res.json({
            avatarUrl: user.avatar,
            user: {
                id: user._id,
                username: user.username,
                displayName: user.displayName || user.username,
                avatar: user.avatar || 'default_coder',
                bio: user.bio || '',
                theme: user.theme || 'system',
                role: user.role || 'user',
            },
        });
    } catch (err) {
        if (err && err.statusCode) {
            return res.status(err.statusCode).json({
                message: err.message,
                ...(err.code ? { code: err.code } : {}),
            });
        }
        return res.status(500).json({ message: err.message });
    }
});

module.exports = router;
