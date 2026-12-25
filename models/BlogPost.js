const mongoose = require('mongoose');
const { SUPPORTED_LANGUAGES } = require('../utils/ranks');

const BlogPostSchema = new mongoose.Schema(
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
        authorId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            required: true,
            index: true,
        },
        linkedQuestionId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Question',
            default: null,
        },
        language: {
            type: String,
            enum: [...SUPPORTED_LANGUAGES, 'General'],
            default: 'General',
        },
        topic: {
            type: String,
            default: 'General',
            trim: true,
        },
        tags: {
            type: [String],
            default: [],
        },
        summary: {
            type: String,
            default: '',
            trim: true,
            maxlength: 400,
        },
        markdownBody: {
            type: String,
            required: true,
        },
        sanitizedHtml: {
            type: String,
            default: '',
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
        upvotes: {
            type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
            default: [],
        },
        upvoteCount: {
            type: Number,
            default: 0,
        },
        views: {
            type: Number,
            default: 0,
        },
    },
    { timestamps: true }
);

BlogPostSchema.index({ status: 1, createdAt: -1 });
BlogPostSchema.index({ status: 1, upvoteCount: -1, createdAt: -1 });
BlogPostSchema.index({ authorId: 1, status: 1, createdAt: -1 });
BlogPostSchema.index({ language: 1, topic: 1, status: 1 });
BlogPostSchema.index({ contentHash: 1 }, { sparse: true });

module.exports = mongoose.model('BlogPost', BlogPostSchema);
