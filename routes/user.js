const express = require('express');
const router = express.Router();
const User = require('../models/User');
const authenticate = require('../middleware/authenticate');

// GET user theme
router.get('/theme/:email', authenticate, async (req, res) => {
    try {
        const user = await User.findOne({ email: req.params.email });
        if (!user) return res.status(404).json({ message: 'User not found' });
        res.json({ theme: user.theme || 'light' });
    } catch (err) {
        res.status(500).json({ message: err.message });
    }
});

// POST update theme
router.post('/theme', authenticate, async (req, res) => {
    const { email, theme } = req.body;
    try {
        const user = await User.findOne({ email });
        if (!user) return res.status(404).json({ message: 'User not found' });

        user.theme = theme;
        await user.save();
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ message: err.message });
    }
});


module.exports = router;