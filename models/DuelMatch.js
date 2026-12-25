const mongoose = require('mongoose');
const { SUPPORTED_LANGUAGES, TIERS } = require('../utils/ranks');

const duelPlayerSchema = new mongoose.Schema(
    {
        userId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            default: null,
        },
        username: { type: String, default: '' },
        displayName: { type: String, default: '' },
        avatar: { type: String, default: 'default_coder' },
        score: { type: Number, default: 0 },
        correctCount: { type: Number, default: 0 },
        finishedAt: { type: Date, default: null },
        isBot: { type: Boolean, default: false },
        eloBefore: { type: Number, default: 1200 },
        eloAfter: { type: Number, default: 1200 },
        eloDelta: { type: Number, default: 0 },
    },
    { _id: false }
);

const duelMatchSchema = new mongoose.Schema(
    {
        roomId: {
            type: String,
            required: true,
            unique: true,
        },
        mode: {
            type: String,
            enum: ['pvp', 'bot'],
            required: true,
        },
        duelMode: {
            type: String,
            enum: ['standard', 'algorithm'],
            default: 'standard',
        },
        language: {
            type: String,
            enum: SUPPORTED_LANGUAGES,
            required: true,
        },
        tier: {
            type: String,
            enum: TIERS,
            required: true,
        },
        status: {
            type: String,
            enum: ['active', 'completed', 'abandoned'],
            default: 'completed',
        },
        players: {
            type: [duelPlayerSchema],
            default: [],
        },
        questionIds: [
            {
                type: mongoose.Schema.Types.ObjectId,
                ref: 'Question',
            },
        ],
        winnerUserId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            default: null,
        },
        durationMs: {
            type: Number,
            default: 0,
        },
        startedAt: {
            type: Date,
            default: Date.now,
        },
        endedAt: {
            type: Date,
            default: null,
        },
    },
    { timestamps: true }
);

duelMatchSchema.index({ 'players.userId': 1, startedAt: -1 });
duelMatchSchema.index({ status: 1 });

module.exports = mongoose.model('DuelMatch', duelMatchSchema);
