const express = require('express');
const mongoose = require('mongoose');
const authenticate = require('../middleware/authenticate');
const DuelMatch = require('../models/DuelMatch');
const Player = require('../models/Player');
const {
    getDuelStats,
    resolveDuelWinner,
    isRedisAdapterEnabled,
} = require('../services/duels/duelServer');

const router = express.Router();

// GET /api/duels/status - public queue/match counts
router.get('/status', (_req, res) => {
    return res.json({
        ...getDuelStats(),
        redisAdapterEnabled: isRedisAdapterEnabled(),
    });
});

// GET /api/duels/history - authenticated user's recent DuelMatch records + win/loss/draw summary
router.get('/history', authenticate, async (req, res) => {
    try {
        const userIdStr = String(req.user.id);
        const matches = await DuelMatch.find({ 'players.userId': req.user.id })
            .sort({ startedAt: -1 })
            .limit(20)
            .lean();

        let wins = 0;
        let losses = 0;
        let draws = 0;

        for (const match of matches) {
            if (match.winnerUserId) {
                if (String(match.winnerUserId) === userIdStr) {
                    wins += 1;
                } else {
                    losses += 1;
                }
            } else {
                const resolved = resolveDuelWinner(match.players || []);
                if (resolved.isDraw) {
                    draws += 1;
                } else if (resolved.winnerKey === userIdStr) {
                    wins += 1;
                } else {
                    losses += 1;
                }
            }
        }

        let eloRating = 1200;
        let duelStats = { wins, losses, draws };
        const isPlayerMocked = Player.findOne !== mongoose.Model.findOne;
        if (mongoose.connection.readyState === 1 || isPlayerMocked) {
            const query = Player.findOne({ userId: req.user.id });
            const playerDoc =
                query && typeof query.select === 'function'
                    ? await query.select('eloRating duelStats').lean()
                    : await query;
            if (playerDoc) {
                if (typeof playerDoc.eloRating === 'number') {
                    eloRating = playerDoc.eloRating;
                }
                if (playerDoc.duelStats && typeof playerDoc.duelStats === 'object') {
                    duelStats = {
                        wins: playerDoc.duelStats.wins || 0,
                        losses: playerDoc.duelStats.losses || 0,
                        draws: playerDoc.duelStats.draws || 0,
                    };
                }
            }
        }

        return res.json({
            matches,
            duelStats,
            summary: {
                totalMatches: matches.length,
                wins,
                losses,
                draws,
                eloRating,
            },
        });
    } catch (err) {
        return res.status(500).json({ message: err.message });
    }
});

module.exports = router;
