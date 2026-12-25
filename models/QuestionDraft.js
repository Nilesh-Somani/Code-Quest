const mongoose = require('mongoose');
const { buildQuestionFields } = require('./questionFields');

const questionDraftSchema = new mongoose.Schema(
    {
        ...buildQuestionFields({ uniqueHash: false }),
        status: {
            type: String,
            enum: ['pending_review', 'approved', 'rejected'],
            default: 'pending_review',
        },
        batchId: {
            type: String,
            default: '',
            index: true,
        },
        reviewedBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            default: null,
        },
        reviewedAt: {
            type: Date,
            default: null,
        },
        reviewNote: {
            type: String,
            default: '',
        },
        approvedQuestionId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Question',
            default: null,
        },
    },
    { timestamps: true }
);

questionDraftSchema.index({ status: 1, createdAt: -1 });
questionDraftSchema.index({ language: 1, tier: 1, difficulty: 1, status: 1, type: 1 });

module.exports = mongoose.model('QuestionDraft', questionDraftSchema);
