const crypto = require('crypto');
const express = require('express');
const mongoose = require('mongoose');
const slugify = require('slugify');
const sanitizeHtml = require('sanitize-html');
const BlogPost = require('../models/BlogPost');
const BlogComment = require('../models/BlogComment');
const Question = require('../models/Question');
const User = require('../models/User');
const authenticate = require('../middleware/authenticate');
const { optionalAuth } = require('../middleware/authenticate');
const { verifyBlogSubmission } = require('../services/moderation/contentVerifier');

const router = express.Router();

const AUTHOR_PUBLIC_FIELDS = 'username displayName avatar';
const MAX_COMMENT_DEPTH = 5;

function escapeRegex(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeTags(tags) {
    if (!Array.isArray(tags)) {
        if (typeof tags === 'string') {
            return tags
                .split(',')
                .map((t) => t.trim())
                .filter(Boolean)
                .slice(0, 10);
        }
        return [];
    }
    return Array.from(
        new Set(
            tags
                .map((t) => (typeof t === 'string' ? t.trim().slice(0, 32) : ''))
                .filter(Boolean)
        )
    ).slice(0, 10);
}

async function generateUniqueBlogSlug(title, existingId = null) {
    const base = slugify(String(title || 'post'), { lower: true, strict: true }) || 'post';
    let candidate = base.slice(0, 80);
    let suffix = 0;

    while (suffix < 5) {
        const query = existingId ? { slug: candidate, _id: { $ne: existingId } } : { slug: candidate };
        const exists = await BlogPost.exists(query);
        if (!exists) return candidate;
        suffix += 1;
        const rand = crypto.randomBytes(2).toString('hex');
        candidate = `${base.slice(0, 72)}-${rand}`;
    }

    return `${base.slice(0, 68)}-${crypto.randomBytes(4).toString('hex')}`;
}

function sanitizeBlogMutationOutput(doc) {
    const obj = typeof doc.toObject === 'function' ? doc.toObject() : { ...doc };
    delete obj.upvotes;
    delete obj.contentHash;
    return obj;
}

function formatPublicBlog(
    doc,
    currentUserId,
    { includeBody = false, includeRawMarkdown = false } = {}
) {
    const upvotes = Array.isArray(doc.upvotes) ? doc.upvotes : [];
    const hasUpvoted = currentUserId
        ? upvotes.some((uid) => String(uid) === String(currentUserId))
        : false;

    const author = doc.authorId && typeof doc.authorId === 'object' && doc.authorId.username !== undefined
        ? {
            id: doc.authorId._id,
            username: doc.authorId.username,
            displayName: doc.authorId.displayName || doc.authorId.username || 'Coder',
            avatar: doc.authorId.avatar || 'default_coder',
        }
        : doc.authorId;

    const formatted = {
        _id: doc._id,
        title: doc.title,
        slug: doc.slug,
        authorId: author,
        language: doc.language,
        topic: doc.topic,
        tags: doc.tags || [],
        summary: doc.summary || '',
        status: doc.status,
        upvoteCount: typeof doc.upvoteCount === 'number' ? doc.upvoteCount : upvotes.length,
        hasUpvoted,
        views: doc.views || 0,
        createdAt: doc.createdAt,
        updatedAt: doc.updatedAt,
    };

    if (includeBody) {
        formatted.sanitizedHtml = doc.sanitizedHtml || '';
        if (includeRawMarkdown) {
            formatted.markdownBody = doc.markdownBody || '';
        }
        formatted.linkedQuestionId = doc.linkedQuestionId || null;
        if (doc.linkedQuestionPreview) {
            formatted.linkedQuestion = doc.linkedQuestionPreview;
        }
    }

    return formatted;
}

function formatBlogComment(doc, currentUserId) {
    const upvotes = Array.isArray(doc.upvotes) ? doc.upvotes : [];
    const hasUpvoted = currentUserId
        ? upvotes.some((uid) => String(uid) === String(currentUserId))
        : false;

    const rawAuthor = doc.authorId;
    const author =
        rawAuthor && typeof rawAuthor === 'object' && rawAuthor.username !== undefined
            ? {
                id: rawAuthor._id,
                username: rawAuthor.username,
                displayName: rawAuthor.displayName || rawAuthor.username || 'Coder',
                avatar: rawAuthor.avatar || 'default_coder',
            }
            : rawAuthor
                ? {
                    id: rawAuthor,
                    username: 'coder',
                    displayName: 'Coder',
                    avatar: 'default_coder',
                }
                : null;

    const isDeleted = Boolean(doc.isDeleted);
    return {
        _id: doc._id,
        blogId: doc.blogId,
        parentCommentId: doc.parentCommentId || null,
        body: isDeleted ? '[deleted]' : doc.body,
        isDeleted,
        author,
        upvoteCount: typeof doc.upvoteCount === 'number' ? doc.upvoteCount : upvotes.length,
        hasUpvoted,
        createdAt: doc.createdAt,
        updatedAt: doc.updatedAt,
    };
}

// GET /api/blogs - published blogs with filters, pagination, and safe author fields
router.get('/', optionalAuth, async (req, res) => {
    try {
        const filter = { status: 'published' };

        if (req.query.language && String(req.query.language).trim() && req.query.language !== 'All') {
            filter.language = String(req.query.language).trim();
        }
        if (req.query.topic && String(req.query.topic).trim() && req.query.topic !== 'All') {
            filter.topic = String(req.query.topic).trim();
        }
        if (req.query.tag && String(req.query.tag).trim()) {
            filter.tags = String(req.query.tag).trim();
        }
        if (req.query.search && String(req.query.search).trim()) {
            const regex = new RegExp(escapeRegex(String(req.query.search).trim()), 'i');
            filter.$or = [
                { title: regex },
                { summary: regex },
                { topic: regex },
                { tags: regex },
            ];
        }

        if (req.query.author && String(req.query.author).trim()) {
            const authorUsername = String(req.query.author).trim().toLowerCase();
            const authorUser = await User.findOne({ username: authorUsername })
                .select('_id')
                .lean();
            if (!authorUser) {
                const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 12));
                return res.json({
                    blogs: [],
                    total: 0,
                    page: 1,
                    limit,
                    totalPages: 1,
                });
            }
            filter.authorId = authorUser._id;
        }

        const requestedPage = Math.max(1, parseInt(req.query.page, 10) || 1);
        const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 12));

        const sortMode = String(req.query.sort || 'recent').toLowerCase();
        const sort =
            sortMode === 'top'
                ? { upvoteCount: -1, views: -1, createdAt: -1 }
                : { createdAt: -1 };

        const total = await BlogPost.countDocuments(filter);
        const totalPages = Math.max(1, Math.ceil(total / limit));
        const page = Math.min(requestedPage, totalPages);
        const skip = (page - 1) * limit;

        const items = await BlogPost.find(filter)
            .sort(sort)
            .skip(skip)
            .limit(limit)
            .populate('authorId', AUTHOR_PUBLIC_FIELDS)
            .select('-markdownBody -sanitizedHtml -autoCheckReport -adminReview -contentHash')
            .lean();

        const currentUserId = req.user ? req.user.id : null;
        const blogs = items.map((doc) => formatPublicBlog(doc, currentUserId));

        return res.json({
            blogs,
            total,
            page,
            limit,
            totalPages,
        });
    } catch (err) {
        return res.status(500).json({ message: err.message });
    }
});

// GET /api/blogs/mine - authenticated user's own blogs across all statuses
router.get('/mine', authenticate, async (req, res) => {
    try {
        const blogs = await BlogPost.find({ authorId: req.user.id })
            .sort({ createdAt: -1 })
            .select('-upvotes')
            .lean();

        return res.json({ blogs });
    } catch (err) {
        return res.status(500).json({ message: err.message });
    }
});

// GET /api/blogs/:slug - published post, or author/admin view
router.get('/:slug', optionalAuth, async (req, res) => {
    try {
        const slug = String(req.params.slug || '').trim().toLowerCase();
        if (!slug) {
            return res.status(400).json({ message: 'Blog slug is required' });
        }

        const doc = await BlogPost.findOne({ slug })
            .populate('authorId', AUTHOR_PUBLIC_FIELDS)
            .lean();

        if (!doc) {
            return res.status(404).json({ message: 'Blog post not found' });
        }

        const authorObjectId = doc.authorId && doc.authorId._id ? doc.authorId._id : doc.authorId;
        const isAuthor = Boolean(req.user && authorObjectId && String(authorObjectId) === String(req.user.id));
        const isAdmin = Boolean(req.user && req.user.role === 'admin');

        if (doc.status !== 'published' && !isAuthor && !isAdmin) {
            return res.status(404).json({ message: 'Blog post not found' });
        }

        if (doc.status === 'published') {
            await BlogPost.updateOne({ _id: doc._id }, { $inc: { views: 1 } });
            doc.views = (doc.views || 0) + 1;
        }

        if (doc.linkedQuestionId) {
            const linked = await Question.findById(doc.linkedQuestionId)
                .select('_id type language tier difficulty topic story question codeBlock')
                .lean();
            if (linked) {
                doc.linkedQuestionPreview = linked;
            }
        }

        const currentUserId = req.user ? req.user.id : null;
        const blog = formatPublicBlog(doc, currentUserId, {
            includeBody: true,
            includeRawMarkdown: isAuthor || isAdmin,
        });

        if (isAuthor || isAdmin) {
            blog.autoCheckReport = doc.autoCheckReport;
            blog.adminReview = doc.adminReview;
        }

        return res.json({ blog });
    } catch (err) {
        return res.status(500).json({ message: err.message });
    }
});

// POST /api/blogs - create blog & run Stage 1 verification
router.post('/', authenticate, async (req, res) => {
    try {
        const {
            title = '',
            summary = '',
            markdownBody = '',
            language = 'General',
            topic = 'General',
            tags = [],
            linkedQuestionId = null,
        } = req.body || {};

        let validLinkedQuestionId = null;
        if (linkedQuestionId) {
            if (!mongoose.Types.ObjectId.isValid(linkedQuestionId)) {
                return res.status(400).json({ message: 'Invalid linkedQuestionId' });
            }
            validLinkedQuestionId = linkedQuestionId;
        }

        const normalizedTags = normalizeTags(tags);
        const verification = await verifyBlogSubmission({
            title,
            summary,
            markdownBody,
            language,
            topic,
            tags: normalizedTags,
            authorId: req.user.id,
        });

        let slug = await generateUniqueBlogSlug(title);
        const basePayload = {
            title: String(title || '').trim(),
            authorId: req.user.id,
            linkedQuestionId: validLinkedQuestionId,
            language: String(language || 'General').trim(),
            topic: String(topic || 'General').trim() || 'General',
            tags: normalizedTags,
            summary: String(summary || '').trim(),
            markdownBody: String(markdownBody || ''),
            sanitizedHtml: verification.sanitizedHtml,
            status: verification.status,
            contentHash: verification.contentHash,
            autoCheckReport: verification.autoCheckReport,
        };

        let blog = null;
        for (let attempt = 0; attempt < 4; attempt += 1) {
            try {
                blog = await BlogPost.create({ ...basePayload, slug });
                break;
            } catch (createErr) {
                const isSlugDup =
                    createErr &&
                    createErr.code === 11000 &&
                    (!createErr.keyPattern || createErr.keyPattern.slug || /slug/i.test(createErr.message));
                if (isSlugDup && attempt < 3) {
                    slug = `${slug.slice(0, 72)}-${crypto.randomBytes(3).toString('hex')}`;
                    continue;
                }
                if (createErr && createErr.code === 11000) {
                    return res.status(409).json({ message: 'Duplicate blog submission detected' });
                }
                throw createErr;
            }
        }

        return res.status(201).json({
            blog: sanitizeBlogMutationOutput(blog),
            status: blog.status,
            autoCheckReport: verification.autoCheckReport,
        });
    } catch (err) {
        if (err && err.name === 'ValidationError') {
            return res.status(400).json({ message: err.message });
        }
        return res.status(500).json({ message: err.message });
    }
});

// PUT /api/blogs/:id - owner-only edit & re-run Stage 1 verification
router.put('/:id', authenticate, async (req, res) => {
    try {
        const { id } = req.params;
        if (!mongoose.Types.ObjectId.isValid(id)) {
            return res.status(400).json({ message: 'Invalid blog id' });
        }

        const blog = await BlogPost.findById(id);
        if (!blog) {
            return res.status(404).json({ message: 'Blog post not found' });
        }

        if (String(blog.authorId) !== String(req.user.id)) {
            return res.status(403).json({ message: 'Forbidden: only the author can edit this blog' });
        }

        const title = req.body.title !== undefined ? String(req.body.title).trim() : blog.title;
        const summary = req.body.summary !== undefined ? String(req.body.summary).trim() : blog.summary;
        const markdownBody = req.body.markdownBody !== undefined ? String(req.body.markdownBody) : blog.markdownBody;
        const language = req.body.language !== undefined ? String(req.body.language).trim() : blog.language;
        const topic = req.body.topic !== undefined ? String(req.body.topic).trim() : blog.topic;
        const tags = req.body.tags !== undefined ? normalizeTags(req.body.tags) : blog.tags;

        let linkedQuestionId = blog.linkedQuestionId;
        if (req.body.linkedQuestionId !== undefined) {
            if (req.body.linkedQuestionId === null || req.body.linkedQuestionId === '') {
                linkedQuestionId = null;
            } else if (!mongoose.Types.ObjectId.isValid(req.body.linkedQuestionId)) {
                return res.status(400).json({ message: 'Invalid linkedQuestionId' });
            } else {
                linkedQuestionId = req.body.linkedQuestionId;
            }
        }

        const verification = await verifyBlogSubmission({
            title,
            summary,
            markdownBody,
            language,
            topic,
            tags,
            authorId: req.user.id,
            existingId: blog._id,
        });

        blog.title = title;
        blog.summary = summary;
        blog.markdownBody = markdownBody;
        blog.language = language;
        blog.topic = topic || 'General';
        blog.tags = tags;
        blog.linkedQuestionId = linkedQuestionId;
        blog.sanitizedHtml = verification.sanitizedHtml;
        blog.contentHash = verification.contentHash;
        blog.status = verification.status;
        blog.autoCheckReport = verification.autoCheckReport;
        blog.adminReview = {
            reviewerId: null,
            decision: '',
            note: '',
            reviewedAt: null,
        };

        await blog.save();

        return res.json({
            blog: sanitizeBlogMutationOutput(blog),
            status: blog.status,
            autoCheckReport: verification.autoCheckReport,
        });
    } catch (err) {
        if (err && err.name === 'ValidationError') {
            return res.status(400).json({ message: err.message });
        }
        return res.status(500).json({ message: err.message });
    }
});

// POST /api/blogs/:id/upvote - toggle user upvote on published blog
router.post('/:id/upvote', authenticate, async (req, res) => {
    try {
        const { id } = req.params;
        if (!mongoose.Types.ObjectId.isValid(id)) {
            return res.status(400).json({ message: 'Invalid blog id' });
        }

        let updated = await BlogPost.findOneAndUpdate(
            { _id: id, status: 'published', upvotes: req.user.id },
            { $pull: { upvotes: req.user.id }, $inc: { upvoteCount: -1 } },
            { new: true }
        );
        if (updated) {
            const syncedCount = Array.isArray(updated.upvotes) ? updated.upvotes.length : 0;
            if (updated.upvoteCount !== syncedCount) {
                updated = await BlogPost.findOneAndUpdate(
                    { _id: id },
                    { $set: { upvoteCount: syncedCount } },
                    { new: true }
                );
            }
            return res.json({
                upvoted: false,
                upvoteCount: updated ? updated.upvoteCount : syncedCount,
            });
        }

        updated = await BlogPost.findOneAndUpdate(
            { _id: id, status: 'published', upvotes: { $ne: req.user.id } },
            { $addToSet: { upvotes: req.user.id }, $inc: { upvoteCount: 1 } },
            { new: true }
        );
        if (updated) {
            const syncedCount = Array.isArray(updated.upvotes) ? updated.upvotes.length : 0;
            if (updated.upvoteCount !== syncedCount) {
                updated = await BlogPost.findOneAndUpdate(
                    { _id: id },
                    { $set: { upvoteCount: syncedCount } },
                    { new: true }
                );
            }
            return res.json({
                upvoted: true,
                upvoteCount: updated ? updated.upvoteCount : syncedCount,
            });
        }

        const existing = await BlogPost.findOne({ _id: id, status: 'published' })
            .select('upvotes upvoteCount')
            .lean();
        if (!existing) {
            return res.status(404).json({ message: 'Published blog post not found' });
        }
        const upvoted =
            Array.isArray(existing.upvotes) &&
            existing.upvotes.some((uid) => String(uid) === String(req.user.id));
        const upvoteCount = Array.isArray(existing.upvotes)
            ? existing.upvotes.length
            : existing.upvoteCount || 0;

        return res.json({ upvoted, upvoteCount });
    } catch (err) {
        return res.status(500).json({ message: err.message });
    }
});

// GET /api/blogs/:slug/comments - threaded comments for a blog post
router.get('/:slug/comments', optionalAuth, async (req, res) => {
    try {
        const slug = String(req.params.slug || '').trim().toLowerCase();
        if (!slug) {
            return res.status(400).json({ message: 'Blog slug is required' });
        }

        const blog = await BlogPost.findOne({ slug }).lean();
        if (!blog) {
            return res.status(404).json({ message: 'Blog post not found' });
        }

        const authorObjectId = blog.authorId && blog.authorId._id ? blog.authorId._id : blog.authorId;
        const isAuthor = Boolean(req.user && authorObjectId && String(authorObjectId) === String(req.user.id));
        const isAdmin = Boolean(req.user && req.user.role === 'admin');

        if (blog.status !== 'published' && !isAuthor && !isAdmin) {
            return res.status(404).json({ message: 'Blog post not found' });
        }

        const rawComments = await BlogComment.find({ blogId: blog._id })
            .sort({ createdAt: 1 })
            .populate('authorId', AUTHOR_PUBLIC_FIELDS)
            .lean();

        const currentUserId = req.user ? req.user.id : null;
        const comments = rawComments.map((c) => formatBlogComment(c, currentUserId));

        return res.json({ comments, total: comments.length });
    } catch (err) {
        return res.status(500).json({ message: err.message });
    }
});

// POST /api/blogs/:slug/comments - create top-level comment or threaded reply
router.post('/:slug/comments', authenticate, async (req, res) => {
    try {
        const slug = String(req.params.slug || '').trim().toLowerCase();
        if (!slug) {
            return res.status(400).json({ message: 'Blog slug is required' });
        }

        const blog = await BlogPost.findOne({ slug }).lean();
        if (!blog || blog.status !== 'published') {
            return res.status(404).json({ message: 'Published blog post not found' });
        }

        const rawBody = req.body && typeof req.body.body === 'string' ? req.body.body.trim() : '';
        const sanitizedBody = sanitizeHtml(rawBody, {
            allowedTags: [],
            allowedAttributes: {},
        }).trim();
        if (sanitizedBody.length < 2 || sanitizedBody.length > 2000) {
            return res.status(400).json({ message: 'Comment body must be between 2 and 2000 characters' });
        }

        let validParentId = null;
        const rawParentId = req.body ? req.body.parentCommentId : null;
        if (rawParentId !== undefined && rawParentId !== null && rawParentId !== '') {
            if (!mongoose.Types.ObjectId.isValid(rawParentId)) {
                return res.status(400).json({ message: 'Invalid parentCommentId' });
            }
            const parent = await BlogComment.findById(rawParentId)
                .select('_id blogId parentCommentId isDeleted')
                .lean();
            if (!parent) {
                return res.status(404).json({ message: 'Parent comment not found' });
            }
            if (String(parent.blogId) !== String(blog._id)) {
                return res.status(400).json({ message: 'Parent comment does not belong to this blog post' });
            }
            if (parent.isDeleted) {
                return res.status(400).json({ message: 'Cannot reply to a deleted comment' });
            }

            let depth = 1;
            let ancestorId = parent.parentCommentId;
            while (ancestorId) {
                depth += 1;
                if (depth >= MAX_COMMENT_DEPTH) {
                    return res.status(400).json({
                        message: `Maximum comment reply depth (${MAX_COMMENT_DEPTH}) reached`,
                    });
                }
                const ancestor = await BlogComment.findById(ancestorId)
                    .select('_id parentCommentId')
                    .lean();
                if (!ancestor) break;
                ancestorId = ancestor.parentCommentId;
            }
            validParentId = parent._id;
        }

        const created = await BlogComment.create({
            blogId: blog._id,
            authorId: req.user.id,
            parentCommentId: validParentId,
            body: sanitizedBody,
        });

        if (typeof created.populate === 'function') {
            await created.populate('authorId', AUTHOR_PUBLIC_FIELDS);
        }

        const commentObj = typeof created.toObject === 'function' ? created.toObject() : created;
        return res.status(201).json({ comment: formatBlogComment(commentObj, req.user.id) });
    } catch (err) {
        if (err && err.name === 'ValidationError') {
            return res.status(400).json({ message: err.message });
        }
        return res.status(500).json({ message: err.message });
    }
});

// POST /api/blogs/:slug/comments/:commentId/upvote - toggle comment upvote
router.post('/:slug/comments/:commentId/upvote', authenticate, async (req, res) => {
    try {
        const slug = String(req.params.slug || '').trim().toLowerCase();
        const { commentId } = req.params;
        if (!slug) {
            return res.status(400).json({ message: 'Blog slug is required' });
        }
        if (!mongoose.Types.ObjectId.isValid(commentId)) {
            return res.status(400).json({ message: 'Invalid commentId' });
        }

        const blog = await BlogPost.findOne({ slug }).lean();
        if (!blog || blog.status !== 'published') {
            return res.status(404).json({ message: 'Published blog post not found' });
        }

        const useAtomicUpdate =
            mongoose.connection.readyState === 1 &&
            BlogComment.findOneAndUpdate === mongoose.Model.findOneAndUpdate &&
            BlogComment.findOne === mongoose.Model.findOne;

        if (useAtomicUpdate) {
            let updated = await BlogComment.findOneAndUpdate(
                { _id: commentId, blogId: blog._id, isDeleted: { $ne: true }, upvotes: req.user.id },
                { $pull: { upvotes: req.user.id }, $inc: { upvoteCount: -1 } },
                { new: true }
            );
            if (updated) {
                const syncedCount = Array.isArray(updated.upvotes) ? updated.upvotes.length : 0;
                if (updated.upvoteCount !== syncedCount) {
                    updated = await BlogComment.findOneAndUpdate(
                        { _id: commentId },
                        { $set: { upvoteCount: syncedCount } },
                        { new: true }
                    );
                }
                return res.json({
                    upvoted: false,
                    upvoteCount: updated ? updated.upvoteCount : syncedCount,
                });
            }

            updated = await BlogComment.findOneAndUpdate(
                { _id: commentId, blogId: blog._id, isDeleted: { $ne: true }, upvotes: { $ne: req.user.id } },
                { $addToSet: { upvotes: req.user.id }, $inc: { upvoteCount: 1 } },
                { new: true }
            );
            if (updated) {
                const syncedCount = Array.isArray(updated.upvotes) ? updated.upvotes.length : 0;
                if (updated.upvoteCount !== syncedCount) {
                    updated = await BlogComment.findOneAndUpdate(
                        { _id: commentId },
                        { $set: { upvoteCount: syncedCount } },
                        { new: true }
                    );
                }
                return res.json({
                    upvoted: true,
                    upvoteCount: updated ? updated.upvoteCount : syncedCount,
                });
            }

            const existing = await BlogComment.findOne({ _id: commentId, blogId: blog._id })
                .select('isDeleted')
                .lean();
            if (!existing) {
                return res.status(404).json({ message: 'Comment not found' });
            }
            if (existing.isDeleted) {
                return res.status(400).json({ message: 'Cannot upvote a deleted comment' });
            }
        }

        const comment = await BlogComment.findOne({ _id: commentId, blogId: blog._id });
        if (!comment) {
            return res.status(404).json({ message: 'Comment not found' });
        }
        if (comment.isDeleted) {
            return res.status(400).json({ message: 'Cannot upvote a deleted comment' });
        }

        if (!Array.isArray(comment.upvotes)) {
            comment.upvotes = [];
        }

        const userIdStr = String(req.user.id);
        const existingIndex = comment.upvotes.findIndex((uid) => String(uid) === userIdStr);
        let upvoted;

        if (existingIndex >= 0) {
            comment.upvotes.splice(existingIndex, 1);
            upvoted = false;
        } else {
            comment.upvotes.push(req.user.id);
            upvoted = true;
        }

        comment.upvoteCount = comment.upvotes.length;
        await comment.save();

        return res.json({
            upvoted,
            upvoteCount: comment.upvoteCount,
        });
    } catch (err) {
        return res.status(500).json({ message: err.message });
    }
});

// DELETE /api/blogs/:slug/comments/:commentId - soft-delete if has replies, hard-delete leaf
router.delete('/:slug/comments/:commentId', authenticate, async (req, res) => {
    try {
        const slug = String(req.params.slug || '').trim().toLowerCase();
        const { commentId } = req.params;
        if (!slug) {
            return res.status(400).json({ message: 'Blog slug is required' });
        }
        if (!mongoose.Types.ObjectId.isValid(commentId)) {
            return res.status(400).json({ message: 'Invalid commentId' });
        }

        const blog = await BlogPost.findOne({ slug }).lean();
        if (!blog) {
            return res.status(404).json({ message: 'Blog post not found' });
        }

        const comment = await BlogComment.findOne({ _id: commentId, blogId: blog._id });
        if (!comment) {
            return res.status(404).json({ message: 'Comment not found' });
        }

        const isCommentAuthor = String(comment.authorId) === String(req.user.id);
        const blogAuthorId = blog.authorId && blog.authorId._id ? blog.authorId._id : blog.authorId;
        const isBlogAuthor = Boolean(blogAuthorId && String(blogAuthorId) === String(req.user.id));
        const isAdmin = req.user.role === 'admin';

        if (!isCommentAuthor && !isBlogAuthor && !isAdmin) {
            return res.status(403).json({ message: 'Forbidden: you cannot delete this comment' });
        }

        const hasChildren = Boolean(await BlogComment.exists({ parentCommentId: comment._id }));
        if (hasChildren) {
            comment.isDeleted = true;
            comment.body = '[deleted]';
            await comment.save();
            return res.json({ deleted: true, softDeleted: true });
        }

        await BlogComment.deleteOne({ _id: comment._id });
        return res.json({ deleted: true, softDeleted: false });
    } catch (err) {
        return res.status(500).json({ message: err.message });
    }
});

module.exports = router;
