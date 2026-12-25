const express = require('express');
const Question = require('../models/Question');
const { SUPPORTED_LANGUAGES } = require('../utils/ranks');
const { sanitizeQuestionForClient } = require('../services/questions/questionPoolService');

const router = express.Router();

// GET /api/questions/public/samples
router.get('/public/samples', async (req, res) => {
    try {
        const rawLang = req.query && req.query.language ? String(req.query.language).trim() : '';
        if (rawLang && !SUPPORTED_LANGUAGES.includes(rawLang)) {
            return res.status(400).json({ error: `Unsupported language "${rawLang}".` });
        }

        const rawLimit = Number.parseInt(req.query && req.query.limit, 10);
        const limit = Number.isInteger(rawLimit) ? Math.max(1, Math.min(12, rawLimit)) : 6;

        const match = { status: 'published' };
        if (rawLang) {
            match.language = rawLang;
        }

        const sampled = await Question.aggregate([
            { $match: match },
            { $sample: { size: limit } },
        ]);

        const samples = sampled.map((q) => sanitizeQuestionForClient(q));
        return res.json({ samples });
    } catch (err) {
        console.error('❌ DB error fetching public samples:', err);
        return res.status(500).json({ error: 'Server error fetching public samples.' });
    }
});

module.exports = router;
