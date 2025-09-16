// server/routes/questions.js
const express = require('express');
const router = express.Router();
const Question = require('../models/Question');

const languageMap = ["Java", "C/C++", "Python", "Web"]
// GET /api/questions/fetch/:type/:language/:tier/:difficulty
// Returns *all* matching questions, randomized, up to the requested count.
router.get('/fetch/:type/:language/:tier/:difficulty', async (req, res) => {
    let { type, language, tier, difficulty } = req.params;
    language = languageMap[language] || language;

    const counts = { MCQ: 9, Puzzle: 3, Promotional: 1 };
    const limit = counts[type] || 0;

    try {
        // 1. Fetch all matching
        const all = await Question.find({ type, language, tier, difficulty }).lean();

        if (!all.length) {
            return res.status(404).json({ error: `No questions found for ${type}` });
        }

        // 2. Shuffle in-memory
        for (let i = all.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [all[i], all[j]] = [all[j], all[i]];
        }

        // 3. Take the first `limit`
        const selected = all.slice(0, limit);

        // 4. Return
        return res.json(selected);
    } catch (err) {
        console.error('❌ DB error:', err);
        return res.status(500).json({ error: 'Server error fetching questions.' });
    }
});

module.exports = router;