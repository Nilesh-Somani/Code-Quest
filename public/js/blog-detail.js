(function () {
    'use strict';

    const state = {
        currentUser: null,
        blog: null,
        comments: [],
        openReplyId: null,
        replyDrafts: new Map(),
    };

    function getSlugFromUrl() {
        const parts = window.location.pathname.split('/').filter(Boolean);
        if (parts[0] === 'blogs' && parts[1]) {
            return decodeURIComponent(parts[1]);
        }
        const qs = new URLSearchParams(window.location.search);
        return qs.get('slug') || '';
    }

    function statusBadgeClass(status) {
        if (status === 'published') return 'cq-badge-success';
        if (status === 'pending_admin' || status === 'pending_script') return 'cq-badge-warn';
        return 'cq-badge-danger';
    }

    function renderStatusBanner(blog) {
        const banner = document.getElementById('status-banner');
        if (!banner) return;

        if (!blog || blog.status === 'published') {
            banner.hidden = true;
            return;
        }

        const isAuthor = Boolean(
            state.currentUser &&
            blog.authorId &&
            String(blog.authorId.id || blog.authorId._id || blog.authorId) === String(state.currentUser.id)
        );
        const reviewNote = blog.adminReview && blog.adminReview.note ? blog.adminReview.note : '';

        banner.hidden = false;
        banner.innerHTML = `
            <div class="cq-flex-between" style="flex-wrap: wrap; gap: 0.75rem;">
                <div>
                    <div class="cq-row" style="gap: 0.5rem; align-items: center; margin-bottom: 0.25rem;">
                        <strong>Preview Mode</strong>
                        <span class="cq-badge ${statusBadgeClass(blog.status)}">${CQ.escapeHTML(blog.status)}</span>
                    </div>
                    <p class="cq-muted" style="margin: 0; font-size: 0.9rem;">
                        This post is not publicly listed yet. Only the author and administrators can view it.
                        ${reviewNote ? `<br /><strong>Reviewer note:</strong> ${CQ.escapeHTML(reviewNote)}` : ''}
                    </p>
                </div>
                ${isAuthor ? `<a href="/create/edit-blog/${encodeURIComponent(blog._id)}" class="cq-btn cq-btn-secondary cq-btn-sm">Edit &amp; Resubmit</a>` : ''}
            </div>
        `;
    }

    function renderLinkedQuestion(linked) {
        const container = document.getElementById('linked-question-container');
        if (!container) return;

        if (!linked) {
            container.hidden = true;
            return;
        }

        const arenaHref = `/play/${encodeURIComponent(linked.language || 'Python')}`;
        const prismLang = CQ.prismLang(linked.language || 'Python');
        container.hidden = false;
        container.innerHTML = `
            <div class="cq-card-header cq-flex-between" style="flex-wrap: wrap; gap: 0.5rem;">
                <div>
                    <div class="cq-muted" style="font-size: 0.8rem; text-transform: uppercase; letter-spacing: 0.04em;">Linked Practice Challenge</div>
                    <h2 class="cq-section-title" style="margin: 0.15rem 0 0; font-size: 1.1rem;">Try this in the Arena</h2>
                </div>
                <a href="${arenaHref}" class="cq-btn cq-btn-primary cq-btn-sm">Practice in Arena ${CQ.icon('arrow-right', { size: 'sm' })}</a>
            </div>
            <div class="cq-row" style="gap: 0.45rem; flex-wrap: wrap; margin-bottom: 0.75rem;">
                <span class="cq-badge cq-badge-accent">${CQ.escapeHTML(linked.language || '')}</span>
                <span class="cq-badge">${CQ.escapeHTML(linked.tier || '')}</span>
                <span class="cq-badge">${CQ.escapeHTML(linked.difficulty || '')}</span>
                <span class="cq-badge">${CQ.escapeHTML(linked.type || '')}</span>
                ${linked.topic ? `<span class="cq-pill">${CQ.escapeHTML(linked.topic)}</span>` : ''}
            </div>
            ${linked.story ? `<p class="cq-muted" style="margin: 0 0 0.5rem; font-style: italic;">${CQ.escapeHTML(linked.story)}</p>` : ''}
            <p style="margin: 0 0 0.75rem; font-weight: 600;">${CQ.escapeHTML(linked.question || '')}</p>
            ${linked.codeBlock ? `<div class="cq-code-block"><pre><code class="language-${prismLang}">${CQ.escapeHTML(linked.codeBlock)}</code></pre></div>` : ''}
        `;
        CQ.highlightCode(container);
    }

    function renderBlog(blog) {
        const container = document.getElementById('blog-article-container');
        if (!container) return;

        document.title = `${blog.title || 'Blog Article'} — Code Quest`;

        const author = blog.authorId && typeof blog.authorId === 'object' ? blog.authorId : {};
        const username = author.username || 'coder';
        const displayName = author.displayName || username;
        const authorHref = `/u/${encodeURIComponent(username)}`;
        const tags = Array.isArray(blog.tags) ? blog.tags : [];
        const isPublished = blog.status === 'published';

        container.innerHTML = `
            <header class="blog-article-header">
                <div class="cq-row" style="gap: 0.45rem; flex-wrap: wrap; margin-bottom: 0.75rem;">
                    <span class="cq-badge cq-badge-accent">${CQ.escapeHTML(blog.language || 'General')}</span>
                    <span class="cq-badge">${CQ.escapeHTML(blog.topic || 'General')}</span>
                    ${tags.map((t) => `<span class="cq-pill">#${CQ.escapeHTML(t)}</span>`).join('')}
                </div>
                <h1 style="margin: 0 0 0.65rem; font-size: 1.75rem; line-height: 1.25;">${CQ.escapeHTML(blog.title)}</h1>
                ${blog.summary ? `<p class="cq-muted" style="margin: 0 0 0.85rem; font-size: 1.02rem;">${CQ.escapeHTML(blog.summary)}</p>` : ''}
                <div class="cq-flex-between" style="flex-wrap: wrap; gap: 0.75rem; font-size: 0.9rem;">
                    <div>
                        By <a class="blog-author-link" href="${authorHref}">${CQ.escapeHTML(displayName)} (@${CQ.escapeHTML(username)})</a>
                        <span class="cq-muted"> · ${CQ.escapeHTML(CQ.formatDate(blog.createdAt))} · ${CQ.icon('eye', { size: 'sm' })} ${Number(blog.views || 0)} views</span>
                    </div>
                    <button
                        type="button"
                        id="blog-upvote-btn"
                        class="cq-btn cq-btn-secondary cq-btn-sm blog-upvote-btn ${blog.hasUpvoted ? 'is-upvoted' : ''}"
                        ${!isPublished ? 'disabled data-cq-tooltip="Only published articles can be upvoted"' : ''}
                        aria-pressed="${blog.hasUpvoted ? 'true' : 'false'}"
                    >
                        ${CQ.icon('arrow-up', { size: 'sm' })} Upvote (<span id="blog-upvote-count">${Number(blog.upvoteCount || 0)}</span>)
                    </button>
                </div>
            </header>
            <div id="blog-markdown-body" class="cq-markdown-body">${blog.sanitizedHtml || ''}</div>
        `;

        const bodyEl = document.getElementById('blog-markdown-body');
        if (bodyEl) {
            const fallbackLang = CQ.prismLang(blog.language || 'General');
            bodyEl.querySelectorAll('pre > code').forEach((codeEl) => {
                const cls = codeEl.className || '';
                if (!/\blanguage-/.test(cls)) {
                    codeEl.classList.add(`language-${fallbackLang}`);
                } else if (/\blanguage-c\+\+\b/i.test(cls)) {
                    codeEl.classList.add('language-cpp');
                } else if (/\blanguage-html\b/i.test(cls)) {
                    codeEl.classList.add('language-markup');
                }
            });
            CQ.highlightCode(bodyEl);
        }

        const upvoteBtn = document.getElementById('blog-upvote-btn');
        if (upvoteBtn && isPublished) {
            upvoteBtn.addEventListener('click', handleUpvote);
        }

        renderStatusBanner(blog);
        renderLinkedQuestion(blog.linkedQuestion || null);

        const commentsSection = document.getElementById('blog-comments-section');
        if (commentsSection) {
            if (isPublished) {
                commentsSection.hidden = false;
                loadComments();
            } else {
                commentsSection.hidden = true;
            }
        }
    }

    function formatCommentBodyHtml(body) {
        return CQ.escapeHTML(body || '').replace(/\r?\n/g, '<br />');
    }

    function canDeleteComment(comment) {
        if (!state.currentUser || !comment || comment.isDeleted) return false;
        const myId = String(state.currentUser.id || '');
        if (!myId) return false;
        if (state.currentUser.role === 'admin') return true;
        const commentAuthorId = comment.author && (comment.author.id || comment.author._id || comment.author);
        if (commentAuthorId && String(commentAuthorId) === myId) return true;
        const blogAuthor = state.blog && state.blog.authorId;
        const blogAuthorId = blogAuthor && typeof blogAuthor === 'object' ? (blogAuthor.id || blogAuthor._id) : blogAuthor;
        return Boolean(blogAuthorId && String(blogAuthorId) === myId);
    }

    function buildCommentTreeMap(comments) {
        const byParent = new Map();
        const ids = new Set(comments.map((c) => String(c._id)));
        comments.forEach((c) => {
            const rawParent = c.parentCommentId ? String(c.parentCommentId) : '';
            const key = rawParent && ids.has(rawParent) ? rawParent : 'root';
            if (!byParent.has(key)) byParent.set(key, []);
            byParent.get(key).push(c);
        });
        return byParent;
    }

    function getReplyFormHtml(commentId, username, draftValue) {
        return `
            <form data-reply-form="${CQ.escapeHTML(commentId)}" class="cq-stack" style="gap: 0.5rem; margin-top: 0.75rem;">
                <textarea
                    class="cq-textarea"
                    rows="2"
                    minlength="2"
                    maxlength="2000"
                    required
                    data-reply-input="${CQ.escapeHTML(commentId)}"
                    placeholder="Write a reply to @${CQ.escapeHTML(username)}..."
                >${CQ.escapeHTML(draftValue || '')}</textarea>
                <div class="cq-row" style="gap: 0.45rem; justify-content: flex-end;">
                    <button type="button" class="cq-btn cq-btn-ghost cq-btn-sm" data-reply-cancel="${CQ.escapeHTML(commentId)}">Cancel</button>
                    <button type="submit" class="cq-btn cq-btn-primary cq-btn-sm">Post Reply</button>
                </div>
            </form>
        `;
    }

    function renderCommentNode(comment, byParent, depth = 0) {
        const id = String(comment._id);
        const children = byParent.get(id) || [];
        const isDeleted = Boolean(comment.isDeleted);
        if (isDeleted && children.length === 0) return '';

        const indentPx = Math.min(depth, 4) * 20;
        const childrenHtml = children.map((child) => renderCommentNode(child, byParent, depth + 1)).join('');

        if (isDeleted) {
            return `
                <div class="cq-comment-node" style="margin-left: ${indentPx}px; margin-top: 0.75rem;">
                    <div class="cq-card cq-card-subtle cq-muted" style="padding: 0.75rem 0.9rem;">
                        <em>[deleted]</em>
                    </div>
                    ${childrenHtml ? `<div class="cq-comment-children" style="border-left: 2px solid var(--cq-border); padding-left: 0.5rem;">${childrenHtml}</div>` : ''}
                </div>
            `;
        }

        const author = comment.author && typeof comment.author === 'object' ? comment.author : {};
        const username = author.username || 'coder';
        const displayName = author.displayName || username;
        const authorHref = `/u/${encodeURIComponent(username)}`;
        const showDelete = canDeleteComment(comment);
        const isReplyOpen = state.openReplyId === id;
        const replyDraft = isReplyOpen ? (state.replyDrafts.get(id) || '') : '';

        return `
            <div class="cq-comment-node" data-comment-id="${CQ.escapeHTML(id)}" data-comment-username="${CQ.escapeHTML(username)}" style="margin-left: ${indentPx}px; margin-top: 0.75rem;">
                <div class="cq-card" style="padding: 0.85rem 1rem;">
                    <div class="cq-flex-between" style="flex-wrap: wrap; gap: 0.5rem; margin-bottom: 0.45rem; font-size: 0.86rem;">
                        <div>
                            <a class="blog-author-link" href="${authorHref}">${CQ.escapeHTML(displayName)} (@${CQ.escapeHTML(username)})</a>
                            <span class="cq-muted"> · ${CQ.escapeHTML(CQ.formatDate(comment.createdAt))}</span>
                        </div>
                        <div class="cq-row" style="gap: 0.4rem;">
                            <button
                                type="button"
                                class="cq-btn cq-btn-ghost cq-btn-sm blog-upvote-btn ${comment.hasUpvoted ? 'is-upvoted' : ''}"
                                data-comment-upvote="${CQ.escapeHTML(id)}"
                                aria-pressed="${comment.hasUpvoted ? 'true' : 'false'}"
                            >
                                ${CQ.icon('arrow-up', { size: 'sm' })} <span data-comment-upvote-count="${CQ.escapeHTML(id)}">${Number(comment.upvoteCount || 0)}</span>
                            </button>
                            <button type="button" class="cq-btn cq-btn-ghost cq-btn-sm" data-reply-toggle="${CQ.escapeHTML(id)}">
                                ${isReplyOpen ? 'Cancel Reply' : 'Reply'}
                            </button>
                            ${showDelete ? `<button type="button" class="cq-btn cq-btn-danger cq-btn-sm" data-comment-delete="${CQ.escapeHTML(id)}">Delete</button>` : ''}
                        </div>
                    </div>
                    <div style="font-size: 0.95rem; line-height: 1.5; overflow-wrap: anywhere;">${formatCommentBodyHtml(comment.body)}</div>
                    ${isReplyOpen ? getReplyFormHtml(id, username, replyDraft) : ''}
                </div>
                ${childrenHtml ? `<div class="cq-comment-children" style="border-left: 2px solid var(--cq-border); padding-left: 0.5rem;">${childrenHtml}</div>` : ''}
            </div>
        `;
    }

    function bindReplyForm(form, parentId) {
        if (!form) return;
        const input = form.querySelector(`[data-reply-input="${parentId}"]`);
        const cancelBtn = form.querySelector(`[data-reply-cancel="${parentId}"]`);

        if (input) {
            input.addEventListener('input', () => {
                state.replyDrafts.set(parentId, input.value);
            });
        }

        if (cancelBtn) {
            cancelBtn.addEventListener('click', () => {
                closeReplyBoxInPlace(parentId, { clearDraft: true });
                state.openReplyId = null;
            });
        }

        form.addEventListener('submit', async (e) => {
            e.preventDefault();
            const submitBtn = form.querySelector('button[type="submit"]');
            const body = input ? input.value.trim() : '';
            if (body.length < 2) {
                CQ.toast('Reply must be at least 2 characters.', 'warn');
                return;
            }
            if (submitBtn) submitBtn.disabled = true;
            try {
                await CQ.api(`/api/blogs/${encodeURIComponent(state.blog.slug)}/comments`, {
                    method: 'POST',
                    body: { body, parentCommentId: parentId },
                });
                state.replyDrafts.delete(parentId);
                state.openReplyId = null;
                CQ.toast('Reply posted!', 'success');
                await loadComments();
            } catch (err) {
                CQ.toast(err.message || 'Could not post reply', 'error');
            } finally {
                if (submitBtn) submitBtn.disabled = false;
            }
        });
    }

    function closeReplyBoxInPlace(commentId, { clearDraft = false } = {}) {
        const treeEl = document.getElementById('blog-comments-tree');
        if (!treeEl || !commentId) return;
        const nodeEl = treeEl.querySelector(`[data-comment-id="${commentId}"]`);
        if (!nodeEl) return;

        const existingForm = nodeEl.querySelector(`:scope > .cq-card [data-reply-form="${commentId}"]`);
        if (existingForm) {
            const input = existingForm.querySelector(`[data-reply-input="${commentId}"]`);
            if (clearDraft) {
                state.replyDrafts.delete(commentId);
            } else if (input) {
                state.replyDrafts.set(commentId, input.value);
            }
            existingForm.remove();
        } else if (clearDraft) {
            state.replyDrafts.delete(commentId);
        }

        const toggleBtn = nodeEl.querySelector(`:scope > .cq-card [data-reply-toggle="${commentId}"]`);
        if (toggleBtn) {
            toggleBtn.textContent = 'Reply';
        }
    }

    function openReplyBoxInPlace(commentId) {
        const treeEl = document.getElementById('blog-comments-tree');
        if (!treeEl || !commentId) return;
        const nodeEl = treeEl.querySelector(`[data-comment-id="${commentId}"]`);
        if (!nodeEl) return;
        const cardEl = nodeEl.querySelector(':scope > .cq-card');
        if (!cardEl) return;

        if (!cardEl.querySelector(`[data-reply-form="${commentId}"]`)) {
            const username = nodeEl.dataset.commentUsername || 'coder';
            const draft = state.replyDrafts.get(commentId) || '';
            const wrapper = document.createElement('div');
            wrapper.innerHTML = getReplyFormHtml(commentId, username, draft);
            const form = wrapper.firstElementChild;
            if (form) {
                cardEl.appendChild(form);
                bindReplyForm(form, commentId);
            }
        }

        const toggleBtn = cardEl.querySelector(`[data-reply-toggle="${commentId}"]`);
        if (toggleBtn) {
            toggleBtn.textContent = 'Cancel Reply';
        }

        const input = cardEl.querySelector(`[data-reply-input="${commentId}"]`);
        if (input) {
            input.focus();
            input.setSelectionRange(input.value.length, input.value.length);
        }
    }

    function ensureCommentsScaffold(section, visibleCount) {
        if (document.getElementById('blog-comments-tree')) {
            const heading = document.getElementById('blog-comments-heading');
            if (heading) {
                heading.textContent = `Discussion & Q&A (${visibleCount})`;
            }
            return;
        }

        const loginHref = CQ.buildAuthUrl('/login', window.location.pathname);
        const composerHtml = state.currentUser
            ? `
                <form id="comment-create-form" class="cq-stack" style="gap: 0.6rem; margin-bottom: 1.1rem;">
                    <textarea
                        id="comment-body-input"
                        class="cq-textarea"
                        rows="3"
                        minlength="2"
                        maxlength="2000"
                        required
                        placeholder="Ask a question or share your thoughts on this article..."
                    ></textarea>
                    <div class="cq-flex-between" style="flex-wrap: wrap; gap: 0.5rem;">
                        <span class="cq-muted" style="font-size: 0.82rem;">2–2000 characters</span>
                        <button type="submit" id="comment-submit-btn" class="cq-btn cq-btn-primary cq-btn-sm">Post Comment</button>
                    </div>
                </form>
            `
            : `
                <div class="cq-card cq-card-subtle" style="margin-bottom: 1.1rem; padding: 0.85rem 1rem;">
                    <p style="margin: 0; font-size: 0.92rem;">
                        <a class="blog-author-link" href="${CQ.escapeHTML(loginHref)}">Sign in</a> to ask questions, reply, or upvote comments.
                    </p>
                </div>
            `;

        section.innerHTML = `
            <div class="cq-card-header cq-flex-between" style="flex-wrap: wrap; gap: 0.5rem; margin-bottom: 0.9rem;">
                <h2 id="blog-comments-heading" class="cq-section-title" style="margin: 0; font-size: 1.15rem;">Discussion &amp; Q&amp;A (${visibleCount})</h2>
            </div>
            ${composerHtml}
            <div id="blog-comments-tree"></div>
        `;

        const createForm = document.getElementById('comment-create-form');
        if (createForm) {
            createForm.addEventListener('submit', async (e) => {
                e.preventDefault();
                const input = document.getElementById('comment-body-input');
                const btn = document.getElementById('comment-submit-btn');
                const body = input ? input.value.trim() : '';
                if (body.length < 2) {
                    CQ.toast('Comment must be at least 2 characters.', 'warn');
                    return;
                }
                if (btn) btn.disabled = true;
                try {
                    await CQ.api(`/api/blogs/${encodeURIComponent(state.blog.slug)}/comments`, {
                        method: 'POST',
                        body: { body },
                    });
                    if (input) input.value = '';
                    state.openReplyId = null;
                    CQ.toast('Comment posted!', 'success');
                    await loadComments();
                } catch (err) {
                    CQ.toast(err.message || 'Could not post comment', 'error');
                } finally {
                    if (btn) btn.disabled = false;
                }
            });
        }
    }

    function renderCommentsSection() {
        const section = document.getElementById('blog-comments-section');
        if (!section || !state.blog || state.blog.status !== 'published') return;

        const existingTree = document.getElementById('blog-comments-tree');
        if (existingTree && state.openReplyId) {
            const activeInput = existingTree.querySelector(`[data-reply-input="${state.openReplyId}"]`);
            if (activeInput) {
                state.replyDrafts.set(state.openReplyId, activeInput.value);
            }
        }

        const comments = Array.isArray(state.comments) ? state.comments : [];
        if (state.openReplyId) {
            const openTarget = comments.find((c) => String(c._id) === String(state.openReplyId));
            if (!openTarget || openTarget.isDeleted) {
                state.replyDrafts.delete(state.openReplyId);
                state.openReplyId = null;
            }
        }

        const visibleCount = comments.filter((c) => !c.isDeleted).length;
        ensureCommentsScaffold(section, visibleCount);

        const treeEl = document.getElementById('blog-comments-tree');
        if (!treeEl) return;

        const byParent = buildCommentTreeMap(comments);
        const topLevel = byParent.get('root') || [];
        const treeHtml = topLevel.map((c) => renderCommentNode(c, byParent, 0)).join('');
        treeEl.innerHTML = treeHtml || '<div class="cq-empty">No comments yet. Start the discussion above!</div>';

        treeEl.querySelectorAll('[data-comment-upvote]').forEach((btn) => {
            btn.addEventListener('click', async () => {
                const commentId = btn.getAttribute('data-comment-upvote');
                if (!state.currentUser) {
                    CQ.toast('Please sign in to upvote comments.', 'info');
                    return;
                }
                btn.disabled = true;
                try {
                    const res = await CQ.api(
                        `/api/blogs/${encodeURIComponent(state.blog.slug)}/comments/${encodeURIComponent(commentId)}/upvote`,
                        { method: 'POST' }
                    );
                    const target = state.comments.find((c) => String(c._id) === String(commentId));
                    if (target) {
                        target.hasUpvoted = Boolean(res.upvoted);
                        target.upvoteCount = Number(res.upvoteCount || 0);
                    }
                    btn.classList.toggle('is-upvoted', Boolean(res.upvoted));
                    btn.setAttribute('aria-pressed', res.upvoted ? 'true' : 'false');
                    const countSpan = treeEl.querySelector(`[data-comment-upvote-count="${commentId}"]`);
                    if (countSpan) countSpan.textContent = String(Number(res.upvoteCount || 0));
                } catch (err) {
                    CQ.toast(err.message || 'Could not upvote comment', 'error');
                } finally {
                    btn.disabled = false;
                }
            });
        });

        treeEl.querySelectorAll('[data-reply-toggle]').forEach((btn) => {
            btn.addEventListener('click', () => {
                if (!state.currentUser) {
                    CQ.toast('Please sign in to reply.', 'info');
                    return;
                }
                const id = btn.getAttribute('data-reply-toggle');
                if (state.openReplyId === id) {
                    closeReplyBoxInPlace(id, { clearDraft: true });
                    state.openReplyId = null;
                    return;
                }
                if (state.openReplyId) {
                    closeReplyBoxInPlace(state.openReplyId, { clearDraft: false });
                }
                state.openReplyId = id;
                openReplyBoxInPlace(id);
            });
        });

        treeEl.querySelectorAll('[data-reply-form]').forEach((form) => {
            const parentId = form.getAttribute('data-reply-form');
            bindReplyForm(form, parentId);
        });

        treeEl.querySelectorAll('[data-comment-delete]').forEach((btn) => {
            btn.addEventListener('click', async () => {
                const commentId = btn.getAttribute('data-comment-delete');
                const confirmed = typeof CQ.confirm === 'function'
                    ? await CQ.confirm({
                        title: 'Delete Comment?',
                        message: 'Are you sure you want to delete this comment?',
                        confirmText: 'Delete',
                        variant: 'danger',
                    })
                    : true;
                if (!confirmed) return;
                btn.disabled = true;
                try {
                    await CQ.api(
                        `/api/blogs/${encodeURIComponent(state.blog.slug)}/comments/${encodeURIComponent(commentId)}`,
                        { method: 'DELETE' }
                    );
                    if (state.openReplyId === commentId) {
                        state.openReplyId = null;
                    }
                    state.replyDrafts.delete(commentId);
                    CQ.toast('Comment deleted.', 'info');
                    await loadComments();
                } catch (err) {
                    CQ.toast(err.message || 'Could not delete comment', 'error');
                    btn.disabled = false;
                }
            });
        });
    }

    async function loadComments() {
        const section = document.getElementById('blog-comments-section');
        if (!section || !state.blog || state.blog.status !== 'published') return;
        try {
            const res = await CQ.api(`/api/blogs/${encodeURIComponent(state.blog.slug)}/comments`);
            state.comments = Array.isArray(res.comments) ? res.comments : [];
            renderCommentsSection();
        } catch (err) {
            section.innerHTML = `<div class="cq-empty">${CQ.escapeHTML(err.message || 'Failed to load comments.')}</div>`;
        }
    }

    async function handleUpvote() {
        if (!state.blog) return;
        if (!state.currentUser) {
            CQ.toast('Please sign in to upvote this article.', 'info');
            return;
        }
        const btn = document.getElementById('blog-upvote-btn');
        btn.disabled = true;
        try {
            const res = await CQ.api(`/api/blogs/${encodeURIComponent(state.blog._id)}/upvote`, {
                method: 'POST',
            });
            state.blog.hasUpvoted = Boolean(res.upvoted);
            state.blog.upvoteCount = Number(res.upvoteCount || 0);
            btn.classList.toggle('is-upvoted', state.blog.hasUpvoted);
            btn.setAttribute('aria-pressed', state.blog.hasUpvoted ? 'true' : 'false');
            document.getElementById('blog-upvote-count').textContent = String(state.blog.upvoteCount);
        } catch (err) {
            CQ.toast(err.message || 'Could not update upvote', 'error');
        } finally {
            btn.disabled = false;
        }
    }

    async function loadBlog(slug) {
        const container = document.getElementById('blog-article-container');
        if (!container) return;
        container.innerHTML = '<div class="cq-empty">Loading article...</div>';
        try {
            const data = await CQ.api(`/api/blogs/${encodeURIComponent(slug)}`);
            state.blog = data.blog;
            renderBlog(data.blog);
        } catch (err) {
            container.innerHTML = `
                <div class="cq-empty">
                    <p style="margin: 0 0 0.75rem;">${CQ.escapeHTML(err.message || 'Blog article not found.')}</p>
                    <button type="button" id="blog-retry-btn" class="cq-btn cq-btn-secondary cq-btn-sm">Retry</button>
                </div>
            `;
            const retryBtn = document.getElementById('blog-retry-btn');
            if (retryBtn) {
                retryBtn.addEventListener('click', () => loadBlog(slug));
            }
        }
    }

    document.addEventListener('DOMContentLoaded', async () => {
        try {
            const { user } = await CQ.initShell({
                activeNav: 'blogs',
                requireAuth: false,
            });
            state.currentUser = user || null;
        } catch (_err) {
            state.currentUser = null;
        }

        const slug = getSlugFromUrl();
        const container = document.getElementById('blog-article-container');
        if (!slug) {
            container.innerHTML = '<div class="cq-empty">Article slug is missing.</div>';
            return;
        }

        await loadBlog(slug);
    });
})();
