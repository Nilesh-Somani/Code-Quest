const mongoose = require('mongoose');
const { SUPPORTED_LANGUAGES } = require('../utils/ranks');

const DailyChallengeSchema = new mongoose.Schema(
    {
        dateKey: {
            type: String,
            required: true,
            unique: true,
            match: [/^\d{4}-\d{2}-\d{2}$/, 'dateKey must be formatted as YYYY-MM-DD'],
        },
        language: {
            type: String,
            enum: SUPPORTED_LANGUAGES,
            required: true,
        },
        topic: {
            type: String,
            default: 'Fundamentals',
            trim: true,
        },
        questionId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Question',
            required: true,
        },
        completedBy: {
            type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
            default: [],
        },
    },
    { timestamps: true }
);

module.exports = mongoose.model('DailyChallenge', DailyChallengeSchema);
