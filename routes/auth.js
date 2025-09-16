const express = require('express');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcrypt');
const User = require('../models/User');
const Player = require('../models/Player');

const router = express.Router();

router.post('/register', async (req, res) => {
    const { email, password } = req.body;
    const hashed = await bcrypt.hash(password, 10);
    try {
        const exists = await User.findOne({ email });
        if (exists) return res.status(409).json({ message: 'User already exists' });

        const user = new User({ email, password: hashed });
        await user.save();

        const player = new Player({ email });
        await player.save();

        const token = jwt.sign({ email }, process.env.JWT_SECRET, { expiresIn: '7d' });
        res.json({ token });
    } catch (err) {
        res.status(500).json({ message: err.message });
    }
});

router.post('/login', async (req, res) => {
    const { email, password } = req.body;
    const user = await User.findOne({ email });
    if (!user) return res.status(401).json({ message: 'Invalid credentials' });

    const match = await bcrypt.compare(password, user.password);
    if (!match) return res.status(401).json({ message: 'Invalid credentials' });

    const playerExists = await Player.findOne({ email });
    if (!playerExists) await new Player({ email }).save();

    const token = jwt.sign({ email }, process.env.JWT_SECRET, { expiresIn: '7d' });
    res.json({ token });
});

router.post('/logout', (req, res) => {
    res.clearCookie('token'); // assuming your token is in a cookie
    res.json({ message: 'Logged out successfully' });
});

module.exports = router;