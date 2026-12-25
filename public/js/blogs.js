(function () {
    'use strict';

    const state = {
        search: '',
        language: 'All',
        sort: 'recent',
        page: 1,
        limit: 12,
        totalPages: 1,
        currentUser: null,
        blogs: [],
    };

    let activeController = null;
    let requestSeq = 0;
    let searchDebounceTimer = null;

    const SLUG_TO_LANGUAGE = {
        java: 'Java',
        python: 'Python',
        'c-cpp': 'C/C++',
        cpp: 'C/C++',
        web: 'Web',
        'javascript-typescript': 'JavaScript/TypeScript',
        jsts: 'JavaScript/TypeScript',
        sql: 'SQL',
        general: 'General',
    };

    const LANGUAGE_TO_SLUG = {
        Java: 'java',
        Python: 'python',
        'C/C++': 'c-cpp',
        Web: 'web',
        'JavaScript/TypeScript': 'javascript-typescript',
        SQL: 'sql',
        General: 'general',
    };

    function safeDecode(value) {
        try {
            return decodeURIComponent(value);
        } catch (_err) {
            return value;
        }
    }

    function toLanguageSlug(lang) {
        if (!lang || lang === 'All') return '';
        if (LANGUAGE_TO_SLUG[lang]) return LANGUAGE_TO_SLUG[lang];
        return String(lang)
            .trim()
            .toLowerCase()
            .replace(/\+\+/g, 'pp')
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '');
    }

    function resolveLanguageFromSegment(segment) {
        const decoded = safeDecode(segment || '').trim();
        if (!decoded) return '';
        return SLUG_TO_LANGUAGE[decoded.toLowerCase()] || decoded;
    }

    function getSelectValueOrDefault(selectEl, value, fallback) {
        if (!selectEl || !value) return fallback;
        const options = Array.from(selectEl.options || []).map((o) => o.value);
        return options.includes(value) ? value : fallback;
    }

    function readStateFromUrl(searchInput, langSelect, sortSelect) {
        const parts = window.location.pathname.split('/').filter(Boolean);
        let pathLang = '';
        let pathSearch = '';

        if (parts[0] === 'blogs') {
            if (parts[1] === 'language' && parts[2]) {
                pathLang = resolveLanguageFromSegment(parts[2]);
                if (parts[3] === 'search' && parts[4]) {
                    pathSearch = safeDecode(parts[4]);
                }
            } else if (parts[1] === 'search' && parts[2]) {
                pathSearch = safeDecode(parts[2]);
            }
        }

        const params = new URLSearchParams(window.location.search);
        state.search = pathSearch || params.get('search') || '';
        state.language = getSelectValueOrDefault(langSelect, pathLang || params.get('language'), 'All');
        state.sort = getSelectValueOrDefault(sortSelect, params.get('sort'), 'recent');
        const parsedPage = Number.parseInt(params.get('page') || '1', 10);
        state.page = Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : 1;

        if (searchInput) searchInput.value = state.search;
        if (langSelect) langSelect.value = state.language;
        if (sortSelect) sortSelect.value = state.sort;
    }

    function syncStateToUrl() {
        const trimmedSearch = state.search.trim();
        const langSlug = toLanguageSlug(state.language);
        let nextUrl = '/blogs';
        if (langSlug && trimmedSearch) {
            nextUrl = `/blogs/language/${encodeURIComponent(langSlug)}/search/${encodeURIComponent(trimmedSearch)}`;
        } else if (langSlug) {
            nextUrl = `/blogs/language/${encodeURIComponent(langSlug)}`;
        } else if (trimmedSearch) {
            nextUrl = `/blogs/search/${encodeURIComponent(trimmedSearch)}`;
        }
        const currentUrl = `${window.location.pathname}${window.location.search}`;
        if (nextUrl !== currentUrl) {
            window.history.replaceState(null, '', nextUrl);
        }
    }

    function showGuestUpvoteNotice() {
        const grid = document.getElementById('blogs-grid');
        if (!grid || !grid.parentNode) return;

        let notice = document.getElementById('blogs-guest-upvote-notice');
        if (!notice) {
            notice = document.createElement('div');
            notice.id = 'blogs-guest-upvote-notice';
            notice.className = 'cq-alert cq-alert-info cq-flex-between';
            notice.setAttribute('role', 'status');
            notice.style.marginBottom = '0.85rem';
            notice.style.flexWrap = 'wrap';
            notice.style.gap = '0.75rem';
            notice.innerHTML = `
                <span>Sign in to upvote helpful articles and save your feedback.</span>
                <div class="cq-row" style="gap: 0.5rem; align-items: center;">
                    <a href="${CQ.escapeHTML(CQ.buildAuthUrl('/login', '/blogs'))}" class="cq-btn cq-btn-primary cq-btn-sm">Sign In</a>
                    <button type="button" class="cq-btn cq-btn-ghost cq-btn-sm" data-dismiss-guest-notice aria-label="Dismiss sign-in notice">${CQ.icon('x', { size: 'sm' })}</button>
                </div>
            `;
            const dismissBtn = notice.querySelector('[data-dismiss-guest-notice]');
            if (dismissBtn) {
                dismissBtn.addEventListener('click', () => notice.remove());
            }
            grid.parentNode.insertBefore(notice, grid);
        }
        notice.hidden = false;
    }

    function renderBlogs() {
        const grid = document.getElementById('blogs-grid');
        const totalPill = document.getElementById('blogs-total-pill');
        const pagination = document.getElementById('blogs-pagination');
        const pageIndicator = document.getElementById('page-indicator');
        const prevBtn = document.getElementById('prev-page-btn');
        const nextBtn = document.getElementById('next-page-btn');

        const published = state.blogs.filter((b) => b && b.status === 'published');

        if (!published.length) {
            grid.innerHTML = '<div class="cq-empty" style="grid-column: 1 / -1;">No published question blogs match your filters yet.</div>';
            pagination.hidden = true;
            return;
        }

        grid.innerHTML = published
            .map((blog) => {
                const author = blog.authorId && typeof blog.authorId === 'object' ? blog.authorId : {};
                const username = author.username || 'coder';
                const displayName = author.displayName || username;
                const tags = Array.isArray(blog.tags) ? blog.tags.slice(0, 4) : [];
                const detailUrl = `/blogs/${encodeURIComponent(blog.slug)}`;
                const authorUrl = `/u/${encodeURIComponent(username)}`;

                return `
                    <article class="cq-card blog-card" data-blog-id="${CQ.escapeHTML(blog._id)}">
                        <div>
                            <div class="cq-row" style="gap: 0.4rem; flex-wrap: wrap; margin-bottom: 0.6rem;">
                                <span class="cq-badge cq-badge-accent">${CQ.escapeHTML(blog.language || 'General')}</span>
                                <span class="cq-badge">${CQ.escapeHTML(blog.topic || 'General')}</span>
                            </div>
                            <h2 style="margin: 0 0 0.5rem; font-size: 1.15rem; line-height: 1.35;">
                                <a href="${detailUrl}" style="color: inherit; text-decoration: none;">${CQ.escapeHTML(blog.title)}</a>
                            </h2>
                            <p class="blog-summary">${CQ.escapeHTML(blog.summary || 'Read this community walkthrough for code examples and explanations.')}</p>
                        </div>

                        <div>
                            ${tags.length ? `<div class="blog-tags" style="margin-bottom: 0.65rem;">${tags.map((t) => `<span class="cq-pill">#${CQ.escapeHTML(t)}</span>`).join('')}</div>` : ''}
                            <div class="blog-meta-row">
                                <div>
                                    By <a class="blog-author-link" href="${authorUrl}">@${CQ.escapeHTML(username)}</a>
                                    <span class="cq-muted">· ${CQ.escapeHTML(CQ.formatDate(blog.createdAt))}</span>
                                </div>
                                <div class="cq-row" style="gap: 0.5rem; align-items: center;">
                                    <span class="cq-muted" data-cq-tooltip="Views">${CQ.icon('eye', { size: 'sm' })} ${Number(blog.views || 0)}</span>
                                    <button
                                        type="button"
                                        class="cq-btn cq-btn-secondary cq-btn-sm blog-upvote-btn ${blog.hasUpvoted ? 'is-upvoted' : ''}"
                                        data-upvote-id="${CQ.escapeHTML(blog._id)}"
                                        aria-pressed="${blog.hasUpvoted ? 'true' : 'false'}"
                                    >
                                        ${CQ.icon('arrow-up', { size: 'sm' })} <span data-upvote-count="${CQ.escapeHTML(blog._id)}">${Number(blog.upvoteCount || 0)}</span>
                                    </button>
                                    <a href="${detailUrl}" class="cq-btn cq-btn-primary cq-btn-sm">Read Article</a>
                                </div>
                            </div>
                        </div>
                    </article>
                `;
            })
            .join('');

        grid.querySelectorAll('[data-upvote-id]').forEach((btn) => {
            btn.addEventListener('click', () => handleUpvote(btn.dataset.upvoteId, btn));
        });

        pagination.hidden = state.totalPages <= 1;
        if (pageIndicator) {
            pageIndicator.textContent = `Page ${state.page} of ${state.totalPages}`;
        }
        if (prevBtn) prevBtn.disabled = state.page <= 1;
        if (nextBtn) nextBtn.disabled = state.page >= state.totalPages;
        if (totalPill && totalPill.dataset.total !== undefined) {
            const total = Number(totalPill.dataset.total || 0);
            totalPill.textContent = `${total} published ${total === 1 ? 'article' : 'articles'}`;
        }
    }

    async function handleUpvote(blogId, btn) {
        if (!state.currentUser) {
            CQ.toast('Please sign in to upvote articles.', 'info');
            showGuestUpvoteNotice();
            return;
        }
        btn.disabled = true;
        try {
            const res = await CQ.api(`/api/blogs/${encodeURIComponent(blogId)}/upvote`, {
                method: 'POST',
            });
            const blog = state.blogs.find((b) => b._id === blogId);
            if (blog) {
                blog.hasUpvoted = Boolean(res.upvoted);
                blog.upvoteCount = Number(res.upvoteCount || 0);
            }
            btn.classList.toggle('is-upvoted', Boolean(res.upvoted));
            btn.setAttribute('aria-pressed', res.upvoted ? 'true' : 'false');
            const countSpan = btn.querySelector(`[data-upvote-count="${blogId}"]`);
            if (countSpan) countSpan.textContent = String(res.upvoteCount ?? 0);
        } catch (err) {
            CQ.toast(err.message || 'Could not update upvote', 'error');
        } finally {
            btn.disabled = false;
        }
    }

    async function fetchBlogs() {
        const grid = document.getElementById('blogs-grid');
        const totalPill = document.getElementById('blogs-total-pill');
        const pagination = document.getElementById('blogs-pagination');

        if (activeController) {
            activeController.abort();
        }
        activeController = new AbortController();
        const currentSeq = ++requestSeq;

        if (totalPill) {
            delete totalPill.dataset.total;
            totalPill.textContent = 'Loading...';
        }
        grid.innerHTML = '<div class="cq-empty" style="grid-column: 1 / -1;">Loading blogs...</div>';

        const params = new URLSearchParams({
            page: String(state.page),
            limit: String(state.limit),
            sort: state.sort,
        });
        if (state.search.trim()) params.set('search', state.search.trim());
        if (state.language && state.language !== 'All') params.set('language', state.language);

        try {
            const data = await CQ.api(`/api/blogs?${params.toString()}`, {
                signal: activeController.signal,
            });
            if (currentSeq !== requestSeq) return;

            state.blogs = Array.isArray(data.blogs) ? data.blogs : [];
            state.totalPages = Math.max(1, Number(data.totalPages || 1));
            if (totalPill) {
                const total = Number(data.total || 0);
                totalPill.dataset.total = String(total);
                totalPill.textContent = `${total} published ${total === 1 ? 'article' : 'articles'}`;
            }
            renderBlogs();
        } catch (err) {
            if ((err && err.name === 'AbortError') || currentSeq !== requestSeq) return;

            if (totalPill) {
                delete totalPill.dataset.total;
                totalPill.textContent = 'Error loading';
            }
            if (pagination) pagination.hidden = true;
            grid.innerHTML = `
                <div class="cq-empty" style="grid-column: 1 / -1;">
                    <p style="margin: 0 0 0.75rem;">${CQ.escapeHTML(err.message || 'Failed to load blogs.')}</p>
                    <button type="button" id="blogs-retry-btn" class="cq-btn cq-btn-secondary cq-btn-sm">Retry</button>
                </div>
            `;
            const retryBtn = document.getElementById('blogs-retry-btn');
            if (retryBtn) {
                retryBtn.addEventListener('click', () => fetchBlogs());
            }
            CQ.toast(err.message || 'Failed to load blogs', 'error');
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

        const form = document.getElementById('blogs-filter-form');
        const searchInput = document.getElementById('blog-search');
        const langSelect = document.getElementById('blog-language');
        const sortSelect = document.getElementById('blog-sort');
        const prevBtn = document.getElementById('prev-page-btn');
        const nextBtn = document.getElementById('next-page-btn');

        readStateFromUrl(searchInput, langSelect, sortSelect);

        const applyFiltersAndFetch = ({ resetPage = true } = {}) => {
            if (searchDebounceTimer) {
                clearTimeout(searchDebounceTimer);
                searchDebounceTimer = null;
            }
            state.search = searchInput.value;
            state.language = langSelect.value;
            state.sort = sortSelect.value;
            if (resetPage) state.page = 1;
            syncStateToUrl();
            fetchBlogs();
        };

        form.addEventListener('submit', (e) => {
            e.preventDefault();
            applyFiltersAndFetch({ resetPage: true });
        });

        searchInput.addEventListener('input', () => {
            if (searchDebounceTimer) {
                clearTimeout(searchDebounceTimer);
                searchDebounceTimer = null;
            }
            if (searchInput.value === '') {
                if (state.search !== '') {
                    applyFiltersAndFetch({ resetPage: true });
                } else {
                    syncStateToUrl();
                }
                return;
            }
            searchDebounceTimer = setTimeout(() => {
                searchDebounceTimer = null;
                applyFiltersAndFetch({ resetPage: true });
            }, 250);
        });

        searchInput.addEventListener('search', () => {
            if (searchDebounceTimer) {
                clearTimeout(searchDebounceTimer);
                searchDebounceTimer = null;
            }
            if (searchInput.value !== state.search) {
                applyFiltersAndFetch({ resetPage: true });
            }
        });

        form.addEventListener('change', (e) => {
            if (e.target === searchInput) return;
            applyFiltersAndFetch({ resetPage: true });
        });

        prevBtn.addEventListener('click', () => {
            if (state.page > 1) {
                state.page -= 1;
                syncStateToUrl();
                fetchBlogs();
            }
        });

        nextBtn.addEventListener('click', () => {
            if (state.page < state.totalPages) {
                state.page += 1;
                syncStateToUrl();
                fetchBlogs();
            }
        });

        window.addEventListener('popstate', () => {
            if (searchDebounceTimer) {
                clearTimeout(searchDebounceTimer);
                searchDebounceTimer = null;
            }
            readStateFromUrl(searchInput, langSelect, sortSelect);
            fetchBlogs();
        });

        await fetchBlogs();
    });
})();
