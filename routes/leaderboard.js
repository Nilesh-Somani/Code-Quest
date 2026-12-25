const express = require('express');
const Player = require('../models/Player');
const { optionalAuth } = require('../middleware/authenticate');
const { SUPPORTED_LANGUAGES } = require('../utils/ranks');
const {
    WEEK_MS,
    getEffectiveWeeklyXp,
    getEffectiveStreakCount,
} = require('../services/questions/questionPoolService');

const router = express.Router();

const USER_PUBLIC_FIELDS = 'username displayName avatar';

function getLanguageXp(player, language) {
    if (!player || !player.languageStats || typeof player.languageStats !== 'object') {
        return 0;
    }
    const langEntry = player.languageStats[language];
    if (langEntry && typeof langEntry.xp === 'number' && Number.isFinite(langEntry.xp)) {
        return langEntry.xp;
    }
    return 0;
}

// GET /api/leaderboard - global, weekly, per-language, or elo leaderboard
router.get('/', optionalAuth, async (req, res) => {
    try {
        const scope = String(req.query.scope || 'global').trim().toLowerCase();
        if (!['global', 'weekly', 'language', 'elo'].includes(scope)) {
            return res.status(400).json({ message: "scope must be 'global', 'weekly', 'language', or 'elo'" });
        }

        const language = req.query.language ? String(req.query.language).trim() : '';
        if (scope === 'language' && !SUPPORTED_LANGUAGES.includes(language)) {
            return res.status(400).json({
                message: `Valid language is required for language scope. Supported: ${SUPPORTED_LANGUAGES.join(', ')}`,
            });
        }

        const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 50));
        const now = new Date();
        const weekCutoff = new Date(now.getTime() - WEEK_MS);
        const weeklyWindowFilter = {
            $or: [
                { weeklyResetAt: { $gte: weekCutoff } },
                { weeklyResetAt: { $exists: false } },
                { weeklyResetAt: null },
            ],
        };

        let sortField = 'xp';
        let sortQuery = { xp: -1, streakCount: -1, updatedAt: 1 };
        let findQuery = { userId: { $ne: null } };

        if (scope === 'weekly') {
            sortField = 'weeklyXp';
            sortQuery = { weeklyXp: -1, xp: -1, updatedAt: 1 };
            findQuery = { userId: { $ne: null }, ...weeklyWindowFilter };
        } else if (scope === 'language') {
            sortField = `languageStats.${language}.xp`;
            sortQuery = { [sortField]: -1, xp: -1, updatedAt: 1 };
        } else if (scope === 'elo') {
            sortField = 'eloRating';
            sortQuery = { eloRating: -1, 'duelStats.wins': -1, xp: -1, updatedAt: 1 };
        }

        const players = await Player.find(findQuery)
            .sort(sortQuery)
            .limit(limit)
            .populate('userId', USER_PUBLIC_FIELDS)
            .select(
                'userId xp weeklyXp weeklyResetAt rankTitle streakCount lastActiveDate badges languageStats eloRating duelStats'
            )
            .lean();

        const leaderboard = [];
        for (const p of players) {
            if (!p.userId || typeof p.userId !== 'object') continue;
            const eloRating = p.eloRating ?? 1200;
            const effectiveWeeklyXp = getEffectiveWeeklyXp(p, now);
            const effectiveStreak = getEffectiveStreakCount(p, now);
            const duelStats = p.duelStats && typeof p.duelStats === 'object'
                ? {
                    wins: p.duelStats.wins || 0,
                    losses: p.duelStats.losses || 0,
                    draws: p.duelStats.draws || 0,
                }
                : { wins: 0, losses: 0, draws: 0 };

            const score =
                scope === 'weekly'
                    ? effectiveWeeklyXp
                    : scope === 'language'
                        ? getLanguageXp(p, language)
                        : scope === 'elo'
                            ? eloRating
                            : (p.xp || 0);

            leaderboard.push({
                rank: leaderboard.length + 1,
                userId: p.userId._id,
                username: p.userId.username,
                displayName: p.userId.displayName || p.userId.username || 'Coder',
                avatar: p.userId.avatar || 'default_coder',
                rankTitle: p.rankTitle || 'Apprentice Coder',
                xp: p.xp || 0,
                weeklyXp: effectiveWeeklyXp,
                streakCount: effectiveStreak,
                eloRating,
                duelStats,
                score,
                badgeCount: Array.isArray(p.badges) ? p.badges.length : 0,
            });
        }

        if (scope === 'weekly') {
            leaderboard.sort((a, b) => b.score - a.score || b.xp - a.xp);
            leaderboard.forEach((entry, idx) => {
                entry.rank = idx + 1;
            });
        }

        let currentUserRank = null;
        if (req.user) {
            const currentPlayer = await Player.findOne({
                $or: [{ userId: req.user.id }, { email: req.user.email }],
            })
                .select(
                    'userId xp weeklyXp weeklyResetAt rankTitle streakCount lastActiveDate languageStats eloRating duelStats'
                )
                .lean();

            if (currentPlayer) {
                const currentElo = currentPlayer.eloRating ?? 1200;
                const currentWeeklyXp = getEffectiveWeeklyXp(currentPlayer, now);
                const currentDuelStats = currentPlayer.duelStats && typeof currentPlayer.duelStats === 'object'
                    ? {
                        wins: currentPlayer.duelStats.wins || 0,
                        losses: currentPlayer.duelStats.losses || 0,
                        draws: currentPlayer.duelStats.draws || 0,
                    }
                    : { wins: 0, losses: 0, draws: 0 };

                const userScore =
                    scope === 'weekly'
                        ? currentWeeklyXp
                        : scope === 'language'
                            ? getLanguageXp(currentPlayer, language)
                            : scope === 'elo'
                                ? currentElo
                                : (currentPlayer.xp || 0);

                const countFilter =
                    scope === 'weekly'
                        ? {
                              userId: { $ne: null },
                              ...weeklyWindowFilter,
                              [sortField]: { $gt: userScore },
                          }
                        : {
                              userId: { $ne: null },
                              [sortField]: { $gt: userScore },
                          };

                const higherCount = await Player.countDocuments(countFilter);

                currentUserRank = {
                    rank: higherCount + 1,
                    score: userScore,
                    xp: currentPlayer.xp || 0,
                    weeklyXp: currentWeeklyXp,
                    rankTitle: currentPlayer.rankTitle || 'Apprentice Coder',
                    eloRating: currentElo,
                    duelStats: currentDuelStats,
                };
            }
        }

        return res.json({
            scope,
            language: scope === 'language' ? language : null,
            leaderboard,
            currentUserRank,
        });
    } catch (err) {
        return res.status(500).json({ message: err.message });
    }
});

module.exports = router;
