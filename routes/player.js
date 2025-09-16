const express = require('express');
const jwt = require('jsonwebtoken');
const Player = require('../models/Player');
const authenticate = require('../middleware/authenticate');
const router = express.Router();

// GET /api/player
router.get('/', async (req, res) => {
    const token = req.headers.authorization?.split(" ")[1];
    if (!token) return res.status(401).json({ message: "Unauthorized" });

    try {
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        const player = await Player.findOne({ email: decoded.email });
        if (!player) return res.status(404).json({ message: "Player not found" });

        res.json(player);
    } catch (err) {
        res.status(401).json({ message: "Invalid token" });
    }
});

router.get('/:email', authenticate, async (req, res) => {
    const player = await Player.findOne({ email: req.params.email });
    res.json(player);
});

router.post('/save', authenticate, async (req, res) => {
    const { email, progress } = req.body;
    await Player.findOneAndUpdate(
        { email },
        { progress },
        { upsert: true, new: true }
    );
    res.json({ success: true });
});

module.exports = router;