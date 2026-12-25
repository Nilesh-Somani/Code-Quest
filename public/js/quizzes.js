(function () {
    'use strict';

    const state = {
        search: '',
        language: 'All',
        tier: 'All',
        difficulty: 'All',
        sort: 'recent',
        page: 1,
        limit: 12,
        totalPages: 1,
        currentUser: null,
        quizzes: [],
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
    };

    const LANGUAGE_TO_SLUG = {
        Java: 'java',
        Python: 'python',
        'C/C++': 'c-cpp',
        Web: 'web',
        'JavaScript/TypeScript': 'javascript-typescript',
        SQL: 'sql',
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

    function readStateFromUrl(searchInput, langSelect, tierSelect, diffSelect, sortSelect) {
        const parts = window.location.pathname.split('/').filter(Boolean);
        let pathLang = '';
        let pathSearch = '';

        if (parts[0] === 'quizzes') {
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
        state.tier = getSelectValueOrDefault(tierSelect, params.get('tier'), 'All');
        state.difficulty = getSelectValueOrDefault(diffSelect, params.get('difficulty'), 'All');
        state.sort = getSelectValueOrDefault(sortSelect, params.get('sort'), 'recent');
        const parsedPage = Number.parseInt(params.get('page') || '1', 10);
        state.page = Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : 1;

        if (searchInput) searchInput.value = state.search;
        if (langSelect) langSelect.value = state.language;
        if (tierSelect) tierSelect.value = state.tier;
        if (diffSelect) diffSelect.value = state.difficulty;
        if (sortSelect) sortSelect.value = state.sort;
    }

    function syncStateToUrl() {
        const trimmedSearch = state.search.trim();
        const langSlug = toLanguageSlug(state.language);
        let nextUrl = '/quizzes';
        if (langSlug && trimmedSearch) {
            nextUrl = `/quizzes/language/${encodeURIComponent(langSlug)}/search/${encodeURIComponent(trimmedSearch)}`;
        } else if (langSlug) {
            nextUrl = `/quizzes/language/${encodeURIComponent(langSlug)}`;
        } else if (trimmedSearch) {
            nextUrl = `/quizzes/search/${encodeURIComponent(trimmedSearch)}`;
        }
        const currentUrl = `${window.location.pathname}${window.location.search}`;
        if (nextUrl !== currentUrl) {
            window.history.replaceState(null, '', nextUrl);
        }
    }

    function difficultyBadgeClass(diff) {
        if (diff === 'Hard') return 'cq-badge-danger';
        if (diff === 'Medium') return 'cq-badge-warn';
        return 'cq-badge-success';
    }

    function renderQuizzes() {
        const grid = document.getElementById('quizzes-grid');
        const pagination = document.getElementById('quizzes-pagination');
        const pageIndicator = document.getElementById('page-indicator');
        const prevBtn = document.getElementById('prev-page-btn');
        const nextBtn = document.getElementById('next-page-btn');

        const published = state.quizzes.filter((q) => q && q.status === 'published');
        if (!published.length) {
            grid.innerHTML = '<div class="cq-empty" style="grid-column: 1 / -1;">No published community quizzes match your filters yet.</div>';
            pagination.hidden = true;
            return;
        }

        grid.innerHTML = published
            .map((quiz) => {
                const author = quiz.authorId && typeof quiz.authorId === 'object' ? quiz.authorId : {};
                const username = author.username || 'coder';
                const playHref = `/quizzes/${encodeURIComponent(quiz.slug)}`;
                const authorHref = `/u/${encodeURIComponent(username)}`;
                const tags = Array.isArray(quiz.tags) ? quiz.tags.slice(0, 4) : [];

                return `
                    <article class="cq-card quiz-card" data-quiz-id="${CQ.escapeHTML(quiz._id)}">
                        <div>
                            <div class="cq-row" style="gap: 0.4rem; flex-wrap: wrap; margin-bottom: 0.6rem;">
                                <span class="cq-badge cq-badge-accent">${CQ.escapeHTML(quiz.language)}</span>
                                <span class="cq-badge">${CQ.escapeHTML(quiz.tier)}</span>
                                <span class="cq-badge ${difficultyBadgeClass(quiz.difficulty)}">${CQ.escapeHTML(quiz.difficulty)}</span>
                            </div>
                            <h2 style="margin: 0 0 0.45rem; font-size: 1.15rem; line-height: 1.35;">
                                <a href="${playHref}" style="color: inherit; text-decoration: none;">${CQ.escapeHTML(quiz.title)}</a>
                            </h2>
                            <p class="cq-muted" style="margin: 0 0 0.75rem; font-size: 0.92rem; line-height: 1.45;">
                                ${CQ.escapeHTML(quiz.description || 'Test your understanding with this community-crafted coding quiz.')}
                            </p>
                            <div class="quiz-stats-row">
                                <span>${CQ.icon('help', { size: 'sm' })} ${Number(quiz.questionCount || 0)} questions</span>
                                <span>${CQ.icon('award', { size: 'sm' })} Avg ${Number(quiz.avgScore || 0)}%</span>
                                <span>${CQ.icon('play', { size: 'sm' })} ${Number(quiz.playCount || 0)} plays</span>
                            </div>
                        </div>

                        <div>
                            ${tags.length ? `<div class="cq-row" style="gap: 0.35rem; flex-wrap: wrap; margin-bottom: 0.65rem;">${tags.map((t) => `<span class="cq-pill">#${CQ.escapeHTML(t)}</span>`).join('')}</div>` : ''}
                            <div class="quiz-meta-row">
                                <div>
                                    By <a class="quiz-author-link" href="${authorHref}">@${CQ.escapeHTML(username)}</a>
                                    <span class="cq-muted">· ${CQ.escapeHTML(CQ.formatDate(quiz.createdAt))}</span>
                                </div>
                                <div class="cq-row" style="gap: 0.5rem; align-items: center;">
                                    <button
                                        type="button"
                                        class="cq-btn cq-btn-secondary cq-btn-sm quiz-upvote-btn ${quiz.hasUpvoted ? 'is-upvoted' : ''}"
                                        data-upvote-id="${CQ.escapeHTML(quiz._id)}"
                                        aria-pressed="${quiz.hasUpvoted ? 'true' : 'false'}"
                                    >
                                        ${CQ.icon('arrow-up', { size: 'sm' })} <span data-upvote-count="${CQ.escapeHTML(quiz._id)}">${Number(quiz.upvoteCount || 0)}</span>
                                    </button>
                                    <a href="${playHref}" class="cq-btn cq-btn-primary cq-btn-sm">Play Quiz</a>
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
        if (pageIndicator) pageIndicator.textContent = `Page ${state.page} of ${state.totalPages}`;
        if (prevBtn) prevBtn.disabled = state.page <= 1;
        if (nextBtn) nextBtn.disabled = state.page >= state.totalPages;
    }

    async function handleUpvote(quizId, btn) {
        if (!state.currentUser) {
            CQ.toast('Please sign in to upvote quizzes.', 'info');
            return;
        }
        btn.disabled = true;
        try {
            const res = await CQ.api(`/api/quizzes/${encodeURIComponent(quizId)}/upvote`, {
                method: 'POST',
            });
            const quiz = state.quizzes.find((q) => q._id === quizId);
            if (quiz) {
                quiz.hasUpvoted = Boolean(res.upvoted);
                quiz.upvoteCount = Number(res.upvoteCount || 0);
            }
            btn.classList.toggle('is-upvoted', Boolean(res.upvoted));
            btn.setAttribute('aria-pressed', res.upvoted ? 'true' : 'false');
            const span = btn.querySelector(`[data-upvote-count="${quizId}"]`);
            if (span) span.textContent = String(res.upvoteCount ?? 0);
        } catch (err) {
            CQ.toast(err.message || 'Could not update upvote', 'error');
        } finally {
            btn.disabled = false;
        }
    }

    async function fetchQuizzes() {
        const grid = document.getElementById('quizzes-grid');
        const totalPill = document.getElementById('quizzes-total-pill');
        const pagination = document.getElementById('quizzes-pagination');

        if (activeController) {
            activeController.abort();
        }
        activeController = new AbortController();
        const currentSeq = ++requestSeq;

        if (totalPill) {
            totalPill.textContent = 'Loading...';
        }
        grid.innerHTML = '<div class="cq-empty" style="grid-column: 1 / -1;">Loading quizzes...</div>';

        const params = new URLSearchParams({
            page: String(state.page),
            limit: String(state.limit),
            sort: state.sort,
        });
        if (state.search.trim()) params.set('search', state.search.trim());
        if (state.language !== 'All') params.set('language', state.language);
        if (state.tier !== 'All') params.set('tier', state.tier);
        if (state.difficulty !== 'All') params.set('difficulty', state.difficulty);

        try {
            const data = await CQ.api(`/api/quizzes?${params.toString()}`, {
                signal: activeController.signal,
            });
            if (currentSeq !== requestSeq) return;

            state.quizzes = Array.isArray(data.quizzes) ? data.quizzes : [];
            state.totalPages = Math.max(1, Number(data.totalPages || 1));
            if (totalPill) {
                const total = Number(data.total || 0);
                totalPill.textContent = `${total} published ${total === 1 ? 'quiz' : 'quizzes'}`;
            }
            renderQuizzes();
        } catch (err) {
            if ((err && err.name === 'AbortError') || currentSeq !== requestSeq) return;

            if (totalPill) {
                totalPill.textContent = 'Error loading';
            }
            if (pagination) pagination.hidden = true;
            grid.innerHTML = `
                <div class="cq-empty" style="grid-column: 1 / -1;">
                    <p style="margin: 0 0 0.75rem;">${CQ.escapeHTML(err.message || 'Failed to load quizzes.')}</p>
                    <button type="button" id="quizzes-retry-btn" class="cq-btn cq-btn-secondary cq-btn-sm">Retry</button>
                </div>
            `;
            const retryBtn = document.getElementById('quizzes-retry-btn');
            if (retryBtn) {
                retryBtn.addEventListener('click', () => fetchQuizzes());
            }
            CQ.toast(err.message || 'Failed to load quizzes', 'error');
        }
    }

    document.addEventListener('DOMContentLoaded', async () => {
        try {
            const { user } = await CQ.initShell({
                activeNav: 'quizzes',
                requireAuth: false,
            });
            state.currentUser = user || null;
        } catch (_err) {
            state.currentUser = null;
        }

        const form = document.getElementById('quizzes-filter-form');
        const searchInput = document.getElementById('quiz-search');
        const langSelect = document.getElementById('quiz-language');
        const tierSelect = document.getElementById('quiz-tier');
        const diffSelect = document.getElementById('quiz-difficulty');
        const sortSelect = document.getElementById('quiz-sort');
        const prevBtn = document.getElementById('prev-page-btn');
        const nextBtn = document.getElementById('next-page-btn');

        readStateFromUrl(searchInput, langSelect, tierSelect, diffSelect, sortSelect);

        const syncAndFetch = ({ resetPage = true } = {}) => {
            if (searchDebounceTimer) {
                clearTimeout(searchDebounceTimer);
                searchDebounceTimer = null;
            }
            state.search = searchInput.value;
            state.language = langSelect.value;
            state.tier = tierSelect.value;
            state.difficulty = diffSelect.value;
            state.sort = sortSelect.value;
            if (resetPage) state.page = 1;
            syncStateToUrl();
            fetchQuizzes();
        };

        form.addEventListener('submit', (e) => {
            e.preventDefault();
            syncAndFetch({ resetPage: true });
        });

        searchInput.addEventListener('input', () => {
            if (searchDebounceTimer) {
                clearTimeout(searchDebounceTimer);
                searchDebounceTimer = null;
            }
            if (searchInput.value === '') {
                if (state.search !== '') {
                    syncAndFetch({ resetPage: true });
                } else {
                    syncStateToUrl();
                }
                return;
            }
            searchDebounceTimer = setTimeout(() => {
                searchDebounceTimer = null;
                syncAndFetch({ resetPage: true });
            }, 250);
        });

        searchInput.addEventListener('search', () => {
            if (searchDebounceTimer) {
                clearTimeout(searchDebounceTimer);
                searchDebounceTimer = null;
            }
            if (searchInput.value !== state.search) {
                syncAndFetch({ resetPage: true });
            }
        });

        [langSelect, tierSelect, diffSelect, sortSelect].forEach((sel) => {
            sel.addEventListener('change', () => syncAndFetch({ resetPage: true }));
        });

        prevBtn.addEventListener('click', () => {
            if (state.page > 1) {
                state.page -= 1;
                syncStateToUrl();
                fetchQuizzes();
            }
        });

        nextBtn.addEventListener('click', () => {
            if (state.page < state.totalPages) {
                state.page += 1;
                syncStateToUrl();
                fetchQuizzes();
            }
        });

        window.addEventListener('popstate', () => {
            if (searchDebounceTimer) {
                clearTimeout(searchDebounceTimer);
                searchDebounceTimer = null;
            }
            readStateFromUrl(searchInput, langSelect, tierSelect, diffSelect, sortSelect);
            fetchQuizzes();
        });

        await fetchQuizzes();
    });
})();
