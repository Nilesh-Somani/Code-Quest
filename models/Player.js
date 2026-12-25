const mongoose = require('mongoose');

const BadgeSchema = new mongoose.Schema(
    {
        id: { type: String, required: true },
        name: { type: String, required: true },
        icon: { type: String, default: '🏅' },
        description: { type: String, default: '' },
        earnedAt: { type: Date, default: Date.now },
    },
    { _id: false }
);

const PlayerSchema = new mongoose.Schema(
    {
        email: {
            type: String,
            required: true,
            unique: true,
            lowercase: true,
            trim: true,
        },
        userId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            index: true,
        },
        xp: { type: Number, default: 0 },
        weeklyXp: { type: Number, default: 0 },
        weeklyResetAt: { type: Date, default: Date.now },
        rankTitle: { type: String, default: 'Apprentice Coder' },
        streakCount: { type: Number, default: 0 },
        longestStreak: { type: Number, default: 0 },
        lastActiveDate: { type: String, default: '' },
        hearts: { type: Number, default: 5 },
        maxHearts: { type: Number, default: 5 },
        heartsUpdatedAt: { type: Date, default: Date.now },
        languageStats: {
            type: mongoose.Schema.Types.Mixed,
            default: () => ({}),
        },
        badges: {
            type: [BadgeSchema],
            default: [],
        },
        bookmarks: {
            type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Question' }],
            default: [],
        },
        activeRound: {
            type: mongoose.Schema.Types.Mixed,
            default: null,
        },
        eloRating: {
            type: Number,
            default: 1200,
            index: true,
        },
        duelStats: {
            wins: { type: Number, default: 0 },
            losses: { type: Number, default: 0 },
            draws: { type: Number, default: 0 },
        },
        bookmarkMeta: {
            type: mongoose.Schema.Types.Mixed,
            default: () => ({}),
        },
        weeklyDiagnostic: {
            type: mongoose.Schema.Types.Mixed,
            default: null,
        },
        createdAt: { type: Date, default: Date.now },
        progress: {
            qIndex: { type: Number, default: 0 },
            roundCorrect: { type: Number, default: 0 },
            nextPuzzleAt: { type: Number, default: 3 },
            puzzleIndex: { type: Number, default: 0 },
            showingPromo: { type: Boolean, default: false },
            tier: { type: Number, default: 0 },
            diff: { type: Number, default: 0 },
            language: { type: String, default: '' },
        },
    },
    { timestamps: true }
);

PlayerSchema.index({ userId: 1, xp: -1 });
PlayerSchema.index({ weeklyResetAt: 1, weeklyXp: -1 });
PlayerSchema.index({ eloRating: -1, 'duelStats.wins': -1, xp: -1 });

module.exports = mongoose.model('Player', PlayerSchema);
