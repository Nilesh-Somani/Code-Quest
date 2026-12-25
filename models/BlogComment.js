const mongoose = require('mongoose');

const BlogCommentSchema = new mongoose.Schema(
    {
        blogId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'BlogPost',
            required: true,
            index: true,
        },
        authorId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            required: true,
            index: true,
        },
        parentCommentId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'BlogComment',
            default: null,
            index: true,
        },
        body: {
            type: String,
            required: true,
            trim: true,
            maxlength: 2000,
        },
        upvotes: {
            type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
            default: [],
        },
        upvoteCount: {
            type: Number,
            default: 0,
        },
        isDeleted: {
            type: Boolean,
            default: false,
        },
    },
    { timestamps: true }
);

BlogCommentSchema.index({ blogId: 1, createdAt: 1 });
BlogCommentSchema.index({ parentCommentId: 1, createdAt: 1 });

module.exports = mongoose.model('BlogComment', BlogCommentSchema);
