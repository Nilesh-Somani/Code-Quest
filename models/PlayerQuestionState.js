const mongoose = require('mongoose');

const PlayerQuestionStateSchema = new mongoose.Schema(
    {
        userId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            required: true,
        },
        questionId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Question',
            required: true,
        },
        language: {
            type: String,
            required: true,
            trim: true,
        },
        status: {
            type: String,
            enum: ['seen', 'failed', 'learning', 'mastered'],
            default: 'seen',
        },
        consecutiveCorrect: {
            type: Number,
            default: 0,
            min: 0,
        },
        failCount: {
            type: Number,
            default: 0,
            min: 0,
        },
        nextReviewAt: {
            type: Date,
            default: null,
        },
        lastAnsweredAt: {
            type: Date,
            default: null,
        },
        requeueInSession: {
            type: Boolean,
            default: false,
        },
    },
    { timestamps: true }
);

PlayerQuestionStateSchema.index({ userId: 1, questionId: 1 }, { unique: true });
PlayerQuestionStateSchema.index({ userId: 1, status: 1, nextReviewAt: 1 });
PlayerQuestionStateSchema.index({ userId: 1, language: 1, status: 1, nextReviewAt: 1 });
PlayerQuestionStateSchema.index({ questionId: 1 });

module.exports = mongoose.model('PlayerQuestionState', PlayerQuestionStateSchema);
