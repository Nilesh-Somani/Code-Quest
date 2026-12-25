const mongoose = require('mongoose');
const { SUPPORTED_LANGUAGES, TIERS, DIFFS } = require('../utils/ranks');

const QuizQuestionItemSchema = new mongoose.Schema(
    {
        type: {
            type: String,
            enum: ['MCQ', 'FindTheBug', 'FillInBlank'],
            required: true,
        },
        prompt: { type: String, required: true },
        codeBlock: { type: String, default: '' },
        options: { type: [String], default: [] },
        correctIndex: { type: Number, min: 0, max: 3 },
        buggyLineIndex: { type: Number, min: 0 },
        blankAnswer: { type: String, default: '' },
        acceptableAnswers: { type: [String], default: [] },
        explanation: { type: String, default: '' },
    },
    { _id: true }
);

const UserQuizSchema = new mongoose.Schema(
    {
        title: {
            type: String,
            required: true,
            trim: true,
            maxlength: 160,
        },
        slug: {
            type: String,
            required: true,
            unique: true,
            lowercase: true,
            trim: true,
        },
        description: {
            type: String,
            default: '',
            trim: true,
            maxlength: 600,
        },
        authorId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            required: true,
            index: true,
        },
        language: {
            type: String,
            enum: SUPPORTED_LANGUAGES,
            required: true,
        },
        tier: {
            type: String,
            enum: TIERS,
            default: 'Basic',
        },
        difficulty: {
            type: String,
            enum: DIFFS,
            default: 'Easy',
        },
        tags: {
            type: [String],
            default: [],
        },
        questions: {
            type: [QuizQuestionItemSchema],
            default: [],
        },
        promoteToGlobalPool: {
            type: Boolean,
            default: false,
        },
        status: {
            type: String,
            enum: ['pending_script', 'rejected_auto', 'pending_admin', 'published', 'rejected_admin'],
            default: 'pending_script',
            index: true,
        },
        contentHash: {
            type: String,
            sparse: true,
        },
        autoCheckReport: {
            passed: { type: Boolean, default: false },
            score: { type: Number, default: 0 },
            checks: { type: mongoose.Schema.Types.Mixed, default: () => ({}) },
            checkedAt: { type: Date, default: null },
        },
        adminReview: {
            reviewerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
            decision: { type: String, default: '' },
            note: { type: String, default: '' },
            reviewedAt: { type: Date, default: null },
        },
        playCount: {
            type: Number,
            default: 0,
        },
        totalScoreSum: {
            type: Number,
            default: 0,
        },
        upvotes: {
            type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
            default: [],
        },
        upvoteCount: {
            type: Number,
            default: 0,
        },
        completedBy: {
            type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
            default: [],
        },
    },
    { timestamps: true }
);

UserQuizSchema.index({ status: 1, createdAt: -1 });
UserQuizSchema.index({ status: 1, upvoteCount: -1, createdAt: -1 });
UserQuizSchema.index({ authorId: 1, status: 1, createdAt: -1 });
UserQuizSchema.index({ language: 1, tier: 1, status: 1 });
UserQuizSchema.index({ contentHash: 1 }, { sparse: true });

module.exports = mongoose.model('UserQuiz', UserQuizSchema);
