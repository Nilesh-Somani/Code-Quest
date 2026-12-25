(function () {
    const state = {
        reviewItems: [],
        bookmarkedItems: [],
        allBookmarkedItems: [],
        folders: [],
        stats: {},
        totalBookmarkCount: null,
        activeTab: 'practice',
        filter: 'all',
        practiceLangFilter: '',
        bookmarkLangFilter: '',
        bookmarkFolderFilter: '',
        practiceIndex: 0,
        sortableInstance: null,
        deckAbortController: null,
        deckRequestSeq: 0,
        lastLoadWasPracticeFiltered: false,
    };

    function highlightLine(line, prismLang) {
        try {
            if (window.Prism && window.Prism.languages && window.Prism.languages[prismLang]) {
                return window.Prism.highlight(line || ' ', window.Prism.languages[prismLang], prismLang);
            }
        } catch (_err) {
            // fallback
        }
        return CQ.escapeHTML(line || ' ');
    }

    function destroySortable() {
        if (state.sortableInstance && typeof state.sortableInstance.destroy === 'function') {
            state.sortableInstance.destroy();
        }
        state.sortableInstance = null;
    }

    function updateStatsUI() {
        const s = state.stats || {};
        const set = (id, val) => {
            const el = document.getElementById(id);
            if (el) el.textContent = String(val ?? 0);
        };
        set('stat-due', s.dueCount);
        set('stat-failed', s.failedCount);
        set('stat-learning', s.learningCount);
        set('stat-mastered', s.masteredCount);

        const bookmarkTotal =
            state.activeTab === 'practice' &&
            state.practiceLangFilter &&
            state.totalBookmarkCount !== null
                ? state.totalBookmarkCount
                : (s.bookmarkCount ?? state.allBookmarkedItems.length);
        set('stat-bookmarked', bookmarkTotal);

        const summaryEl = document.getElementById('review-deck-summary');
        if (summaryEl) {
            const dueOrFailedNow = state.reviewItems.length;
            const upcoming = Number(s.learningUpcomingCount || 0);
            if (state.activeTab === 'bookmarks') {
                const allCount = getAllBookmarkedItems().length;
                const filterParts = [state.bookmarkLangFilter, state.bookmarkFolderFilter].filter(Boolean);
                const filterSuffix = filterParts.length ? ` (filtered by ${filterParts.join(' / ')})` : '';
                summaryEl.textContent = `${allCount} bookmarked flashcard${allCount === 1 ? '' : 's'}${filterSuffix}`;
            } else if (state.practiceLangFilter) {
                summaryEl.textContent = `Practice stats filtered by ${state.practiceLangFilter}: ${dueOrFailedNow} due/failed now · ${upcoming} upcoming in spaced repetition`;
            } else {
                summaryEl.textContent = `${dueOrFailedNow} due/failed now · ${upcoming} upcoming in spaced repetition`;
            }
        }
    }

    function renderPracticeLoading(message = 'Loading review deck...') {
        destroySortable();
        const panel = document.getElementById('panel-practice');
        if (!panel) return;
        panel.innerHTML = `
            <div class="cq-empty" role="status" aria-live="polite">
                <p class="cq-muted" style="margin:0;">${CQ.escapeHTML(message)}</p>
            </div>
        `;
    }

    function renderPracticeError(message) {
        destroySortable();
        const panel = document.getElementById('panel-practice');
        if (!panel) return;
        panel.innerHTML = `
            <div class="cq-empty" role="alert">
                <h3 style="margin:0 0 0.4rem;">Unable to Load Review Deck</h3>
                <p class="cq-muted" style="margin:0 0 1rem;">${CQ.escapeHTML(message || 'Something went wrong while loading your review challenges.')}</p>
                <button type="button" class="cq-btn cq-btn-primary cq-btn-sm" id="review-retry-load-btn">Retry</button>
            </div>
        `;
        document.getElementById('review-retry-load-btn')?.addEventListener('click', () => {
            loadDeck({ showLoading: true });
        });
    }

    function populatePracticeLanguageFilter() {
        const langSelect = document.getElementById('practice-lang-filter');
        if (!langSelect) return;
        const langs =
            Array.isArray(CQ.SUPPORTED_LANGUAGES) && CQ.SUPPORTED_LANGUAGES.length
                ? CQ.SUPPORTED_LANGUAGES
                : ['Java', 'Python', 'C/C++', 'Web', 'JavaScript/TypeScript', 'SQL'];
        langSelect.innerHTML = [
            '<option value="">All Languages</option>',
            ...langs.map((lang) => `<option value="${CQ.escapeHTML(lang)}">${CQ.escapeHTML(lang)}</option>`),
        ].join('');
        langSelect.value = langs.includes(state.practiceLangFilter) ? state.practiceLangFilter : '';
    }

    function getFilteredPracticeItems() {
        let list = state.reviewItems;
        if (state.practiceLangFilter) {
            list = list.filter((item) => item.language === state.practiceLangFilter);
        }
        if (state.filter === 'due') {
            return list.filter((item) => item.isDue);
        }
        if (state.filter === 'failed') {
            return list.filter((item) => item.stateStatus === 'failed');
        }
        return list;
    }

    function renderPracticePanel() {
        destroySortable();
        const panel = document.getElementById('panel-practice');
        if (!panel) return;

        const items = getFilteredPracticeItems();
        if (!items.length) {
            panel.innerHTML = `
                <div class="cq-empty">
                    <h3 style="margin:0 0 0.4rem;">Your Review Queue is Clear!</h3>
                    <p class="cq-muted" style="margin:0 0 1rem;">No failed or due challenges match this filter. Keep conquering quests to grow your mastery.</p>
                    <a href="/play" class="cq-btn cq-btn-primary cq-btn-sm">Enter Play Arena →</a>
                </div>
            `;
            return;
        }

        if (state.practiceIndex >= items.length) {
            state.practiceIndex = 0;
        }

        const q = items[state.practiceIndex];
        const prismLang = CQ.prismLang(q.language);
        const statusBadgeClass = q.stateStatus === 'failed' ? 'cq-badge-danger' : 'cq-badge-warn';

        let interactiveHtml = '';
        if (q.type === 'MCQ' || q.type === 'Promotional') {
            const keys = ['A', 'B', 'C', 'D', 'E'];
            const codeHtml = q.codeBlock
                ? `<div class="cq-code-block"><pre><code class="language-${prismLang}">${CQ.escapeHTML(q.codeBlock)}</code></pre></div>`
                : '';
            interactiveHtml = `
                ${codeHtml}
                <div class="cq-stack" style="gap:0.55rem; margin-top:0.85rem;">
                    ${(q.options || [])
                        .map(
                            (opt, idx) => `
                            <button type="button" class="cq-option-btn" data-option-idx="${idx}">
                                <span class="cq-option-key">${keys[idx] || idx + 1}</span>
                                <span>${CQ.escapeHTML(opt)}</span>
                            </button>
                        `
                        )
                        .join('')}
                </div>
            `;
        } else if (q.type === 'Puzzle') {
            interactiveHtml = `
                <ul class="cq-puzzle-list" id="review-puzzle-list">
                    ${(q.puzzleText || [])
                        .map(
                            (line) => `
                            <li class="cq-puzzle-item" data-line="${CQ.escapeHTML(line)}">
                                <span aria-hidden="true" class="cq-muted">⋮⋮</span>
                                <code class="cq-puzzle-code">${CQ.escapeHTML(line)}</code>
                                <div class="cq-row" style="gap:0.25rem;">
                                    <button type="button" class="cq-btn cq-btn-ghost cq-btn-sm" data-move="up" aria-label="Move up">↑</button>
                                    <button type="button" class="cq-btn cq-btn-ghost cq-btn-sm" data-move="down" aria-label="Move down">↓</button>
                                </div>
                            </li>
                        `
                        )
                        .join('')}
                </ul>
                <div style="margin-top:1rem;">
                    <button type="button" class="cq-btn cq-btn-primary" id="review-puzzle-submit">${CQ.icon('check', { size: 'sm' })} <span>Check Order</span></button>
                </div>
            `;
        } else if (q.type === 'FindTheBug') {
            const lines = String(q.codeBlock || '').split('\n');
            interactiveHtml = `
                <div class="cq-bug-lines">
                    ${lines
                        .map(
                            (line, idx) => `
                            <button type="button" class="cq-bug-line" data-line-idx="${idx}">
                                <span class="cq-bug-linenum">${idx + 1}</span>
                                <span class="cq-bug-code">${highlightLine(line, prismLang)}</span>
                            </button>
                        `
                        )
                        .join('')}
                </div>
                <div class="cq-flex-between" style="margin-top:1rem;">
                    <span class="cq-muted" id="review-bug-label">Click the buggy line above.</span>
                    <button type="button" class="cq-btn cq-btn-primary" id="review-bug-submit" disabled>${CQ.icon('flag', { size: 'sm' })} <span>Report Bug</span></button>
                </div>
            `;
        } else if (q.type === 'FillInBlank') {
            const codeHtml = q.codeBlock
                ? `<div class="cq-code-block"><pre><code class="language-${prismLang}">${CQ.escapeHTML(q.codeBlock)}</code></pre></div>`
                : '';
            interactiveHtml = `
                ${codeHtml}
                <form id="review-fill-form" class="cq-stack" style="margin-top:1rem; gap:0.45rem;" novalidate>
                    <div class="cq-row" style="gap:0.5rem;">
                        <input type="text" class="cq-input" id="review-fill-input" placeholder="Type missing answer..." aria-label="Missing answer" style="flex:1; min-width:200px; font-family:var(--cq-mono);" required />
                        <button type="submit" class="cq-btn cq-btn-primary">Submit</button>
                    </div>
                    <div id="review-fill-error" style="color:var(--cq-danger); font-size:0.84rem;" aria-live="polite" hidden></div>
                </form>
            `;
        }

        panel.innerHTML = `
            <div class="cq-card">
                <div class="cq-card-header">
                    <div class="cq-row" style="gap:0.45rem;">
                        <span class="cq-badge cq-badge-accent">${CQ.escapeHTML(q.language)}</span>
                        <span class="cq-badge">${CQ.escapeHTML(q.type)}</span>
                        <span class="cq-badge ${statusBadgeClass}">${CQ.escapeHTML(q.stateStatus)}${q.isDue ? ' • Due' : ''}</span>
                    </div>
                    <div class="cq-row" style="gap:0.4rem;">
                        <button type="button" class="cq-btn cq-btn-ghost cq-btn-sm" id="review-prev-btn" ${items.length <= 1 ? 'disabled' : ''}>← Prev</button>
                        <span class="cq-muted" style="font-size:0.86rem;">${state.practiceIndex + 1} / ${items.length}</span>
                        <button type="button" class="cq-btn cq-btn-ghost cq-btn-sm" id="review-next-btn" ${items.length <= 1 ? 'disabled' : ''}>Next →</button>
                    </div>
                </div>
                ${q.story ? `<p class="cq-muted" style="margin:0 0 0.5rem;">${CQ.escapeHTML(q.story)}</p>` : ''}
                <h2 style="margin:0 0 0.9rem; font-size:1.15rem; font-weight:700;">${CQ.escapeHTML(q.question || 'Practice this review challenge')}</h2>
                <div id="review-question-interactive">${interactiveHtml}</div>
                <div id="review-feedback-drawer" class="cq-explanation-drawer hidden"></div>
            </div>
        `;

        CQ.highlightCode(panel);
        if (q.type === 'FillInBlank' && typeof CQ.enhanceFillBlankBlocks === 'function') {
            const headingEl = panel.querySelector('h2');
            if (headingEl) CQ.enhanceFillBlankBlocks(headingEl, q.blankLength);
            panel.querySelectorAll('#review-question-interactive .cq-code-block').forEach((el) => {
                CQ.enhanceFillBlankBlocks(el, q.blankLength);
            });
        }

        document.getElementById('review-prev-btn')?.addEventListener('click', () => {
            state.practiceIndex = (state.practiceIndex - 1 + items.length) % items.length;
            renderPracticePanel();
        });
        document.getElementById('review-next-btn')?.addEventListener('click', () => {
            state.practiceIndex = (state.practiceIndex + 1) % items.length;
            renderPracticePanel();
        });

        let answered = false;

        async function submitPractice(answerPayload, uiMeta = {}) {
            if (answered) return;
            answered = true;
            const container = document.getElementById('review-question-interactive');
            container?.querySelectorAll('button, input, textarea').forEach((el) => {
                el.disabled = true;
            });

            try {
                const res = await CQ.api('/api/game/answer', {
                    method: 'POST',
                    body: {
                        questionId: q._id || q.id,
                        answerPayload,
                        mode: 'practice',
                        source: 'review',
                    },
                });

                if (res.hud) CQ.updateHud(res.hud);
                if (Array.isArray(res.newBadges)) {
                    res.newBadges.forEach((b) => CQ.toast(`Badge Unlocked: ${b.name}!`, 'success', 4000));
                }

                if (q.type === 'CodeChallenge' && uiMeta.ccUi) {
                    uiMeta.ccUi.lock();
                    const merged = res.codeRunResult && typeof res.codeRunResult === 'object' ? { ...res, ...res.codeRunResult } : res;
                    uiMeta.ccUi.showResults(merged);
                } else if (q.type === 'MCQ' || q.type === 'Promotional') {
                    const correctIdx = res.correctAnswer?.correctIndex;
                    container?.querySelectorAll('[data-option-idx]').forEach((btn) => {
                        const idx = Number(btn.getAttribute('data-option-idx'));
                        if (idx === correctIdx) btn.classList.add('correct');
                        else if (uiMeta.btn === btn && !res.correct) btn.classList.add('wrong');
                    });
                } else if (q.type === 'FindTheBug') {
                    const buggyIdx = res.correctAnswer?.buggyLineIndex;
                    container?.querySelectorAll('[data-line-idx]').forEach((btn) => {
                        const idx = Number(btn.getAttribute('data-line-idx'));
                        btn.classList.remove('selected');
                        if (idx === buggyIdx) btn.classList.add('correct');
                        else if (idx === answerPayload.selectedLineIndex && !res.correct) btn.classList.add('wrong');
                    });
                }

                const drawer = document.getElementById('review-feedback-drawer');
                if (drawer) {
                    const currentId = String(q._id || q.id || '');
                    const hasNextCard = items.length > 1;
                    const primaryBtnLabel = res.correct
                        ? 'Reload Deck &amp; Continue →'
                        : hasNextCard
                            ? 'Next Due Card →'
                            : 'Retry Card';
                    const secondaryBtnHtml =
                        !res.correct && hasNextCard
                            ? '<button type="button" class="cq-btn cq-btn-secondary cq-btn-sm" id="review-retry-card-btn">Try Again</button>'
                            : '';

                    drawer.className = `cq-explanation-drawer ${res.correct ? 'correct' : 'wrong'}`;
                    drawer.innerHTML = `
                        <div class="cq-flex-between" style="flex-wrap:wrap; gap:0.5rem;">
                            <div class="cq-row">
                                <strong>${res.correct ? `${CQ.icon('check', { size: 'sm' })} Mastered step!` : `${CQ.icon('x', { size: 'sm' })} Keep practicing`}</strong>
                                ${res.xpEarned > 0 ? `<span class="cq-badge cq-badge-success">+${res.xpEarned} XP</span>` : ''}
                                <span class="cq-badge">Status: ${CQ.escapeHTML(res.stateStatus || 'learning')}</span>
                            </div>
                            <div class="cq-row" style="gap:0.45rem;">
                                ${secondaryBtnHtml}
                                <button type="button" class="cq-btn cq-btn-primary cq-btn-sm" id="review-continue-btn">${primaryBtnLabel}</button>
                            </div>
                        </div>
                        ${res.explanation ? `<p style="margin:0.65rem 0 0;">${CQ.escapeHTML(res.explanation)}</p>` : ''}
                    `;
                    document.getElementById('review-retry-card-btn')?.addEventListener('click', () => {
                        renderPracticePanel();
                    });
                    document.getElementById('review-continue-btn')?.addEventListener('click', async () => {
                        if (!res.correct && !hasNextCard) {
                            renderPracticePanel();
                            return;
                        }
                        await loadDeck({
                            showLoading: true,
                            advancePastId: currentId,
                        });
                    });
                }
            } catch (err) {
                answered = false;
                container?.querySelectorAll('button, input, textarea').forEach((el) => {
                    el.disabled = false;
                });
                if (uiMeta.ccUi) uiMeta.ccUi.unlock();
                CQ.toast(err.message || 'Could not submit practice answer.', 'error');
            }
        }

        if (q.type === 'CodeChallenge') {
            const interactiveEl = document.getElementById('review-question-interactive');
            CQ.mountCodeChallenge(interactiveEl, q, {
                submitLabel: 'Submit Solution',
                showHeading: false,
                onSubmit: async ({ code }, ccUi) => {
                    await submitPractice({ code }, { ccUi });
                },
            });
        } else if (q.type === 'MCQ' || q.type === 'Promotional') {
            panel.querySelectorAll('[data-option-idx]').forEach((btn) => {
                btn.addEventListener('click', () => {
                    submitPractice({ selectedIndex: Number(btn.getAttribute('data-option-idx')) }, { btn });
                });
            });
        } else if (q.type === 'Puzzle') {
            const listEl = document.getElementById('review-puzzle-list');
            if (listEl && window.Sortable) {
                state.sortableInstance = window.Sortable.create(listEl, { animation: 150 });
            }
            listEl?.addEventListener('click', (e) => {
                const moveBtn = e.target.closest('[data-move]');
                if (!moveBtn || answered) return;
                const item = moveBtn.closest('.cq-puzzle-item');
                if (!item) return;
                const dir = moveBtn.getAttribute('data-move');
                if (dir === 'up' && item.previousElementSibling) listEl.insertBefore(item, item.previousElementSibling);
                if (dir === 'down' && item.nextElementSibling) listEl.insertBefore(item.nextElementSibling, item);
            });
            document.getElementById('review-puzzle-submit')?.addEventListener('click', () => {
                if (!listEl) return;
                const orderedLines = Array.from(listEl.querySelectorAll('.cq-puzzle-item')).map((li) =>
                    li.getAttribute('data-line')
                );
                submitPractice({ orderedLines });
            });
        } else if (q.type === 'FindTheBug') {
            let selectedLineIndex = null;
            const submitBtn = document.getElementById('review-bug-submit');
            const label = document.getElementById('review-bug-label');
            panel.querySelectorAll('[data-line-idx]').forEach((btn) => {
                btn.addEventListener('click', () => {
                    if (answered) return;
                    panel.querySelectorAll('[data-line-idx]').forEach((b) => b.classList.remove('selected'));
                    btn.classList.add('selected');
                    selectedLineIndex = Number(btn.getAttribute('data-line-idx'));
                    if (label) label.textContent = `Line ${selectedLineIndex + 1} selected`;
                    if (submitBtn) submitBtn.disabled = false;
                });
            });
            submitBtn?.addEventListener('click', () => {
                if (selectedLineIndex !== null) submitPractice({ selectedLineIndex });
            });
        } else if (q.type === 'FillInBlank') {
            const fillForm = document.getElementById('review-fill-form');
            const fillInput = document.getElementById('review-fill-input');
            const fillError = document.getElementById('review-fill-error');

            fillInput?.addEventListener('input', () => {
                if (fillInput.value.trim()) {
                    fillInput.removeAttribute('aria-invalid');
                    fillInput.removeAttribute('aria-describedby');
                    if (fillError) {
                        fillError.textContent = '';
                        fillError.hidden = true;
                    }
                }
            });

            fillForm?.addEventListener('submit', (e) => {
                e.preventDefault();
                const text = fillInput?.value.trim() || '';
                if (!text) {
                    if (fillInput) {
                        fillInput.setAttribute('aria-invalid', 'true');
                        fillInput.setAttribute('aria-describedby', 'review-fill-error');
                        fillInput.focus();
                    }
                    if (fillError) {
                        fillError.textContent = 'Please enter an answer before submitting.';
                        fillError.hidden = false;
                    }
                    CQ.toast('Please enter an answer before submitting.', 'warn');
                    return;
                }
                submitPractice({ text });
            });
        }
    }

    function mergeBookmarkedItems(reviewItems, bookmarkedItems) {
        const seen = new Set();
        const combined = [];
        [...reviewItems.filter((item) => item.isBookmarked), ...bookmarkedItems].forEach((item) => {
            const id = String(item._id || item.id || '');
            if (!id || seen.has(id)) return;
            seen.add(id);
            combined.push(item);
        });
        return combined;
    }

    function getAllBookmarkedItems() {
        if (state.allBookmarkedItems.length > 0 || state.totalBookmarkCount !== null) {
            return state.allBookmarkedItems;
        }
        return mergeBookmarkedItems(state.reviewItems, state.bookmarkedItems);
    }

    function populateBookmarkFilters(apiFolders) {
        const langSelect = document.getElementById('bookmark-lang-filter');
        if (langSelect) {
            const langs = Array.isArray(CQ.SUPPORTED_LANGUAGES) && CQ.SUPPORTED_LANGUAGES.length
                ? CQ.SUPPORTED_LANGUAGES
                : ['Java', 'Python', 'C/C++', 'Web', 'JavaScript/TypeScript', 'SQL'];
            langSelect.innerHTML = [
                '<option value="">All Languages</option>',
                ...langs.map((lang) => `<option value="${CQ.escapeHTML(lang)}">${CQ.escapeHTML(lang)}</option>`),
            ].join('');
            if (state.bookmarkLangFilter && langs.includes(state.bookmarkLangFilter)) {
                langSelect.value = state.bookmarkLangFilter;
            } else {
                state.bookmarkLangFilter = '';
                langSelect.value = '';
            }
        }

        const folderSelect = document.getElementById('bookmark-folder-filter');
        if (folderSelect) {
            const folderSet = new Set(Array.isArray(apiFolders) ? apiFolders : []);
            getAllBookmarkedItems().forEach((item) => {
                folderSet.add((item.folder || 'General').trim() || 'General');
            });
            const sortedFolders = Array.from(folderSet)
                .filter(Boolean)
                .sort((a, b) => a.localeCompare(b));
            state.folders = sortedFolders;

            folderSelect.innerHTML = [
                '<option value="">All Folders</option>',
                ...sortedFolders.map((folder) => `<option value="${CQ.escapeHTML(folder)}">${CQ.escapeHTML(folder)}</option>`),
            ].join('');
            if (state.bookmarkFolderFilter && sortedFolders.includes(state.bookmarkFolderFilter)) {
                folderSelect.value = state.bookmarkFolderFilter;
            } else {
                state.bookmarkFolderFilter = '';
                folderSelect.value = '';
            }
        }
    }

    function renderBookmarksPanel() {
        const panel = document.getElementById('panel-bookmarks');
        if (!panel) return;

        const allBookmarked = getAllBookmarkedItems();

        if (!allBookmarked.length) {
            panel.innerHTML = `
                <div class="cq-empty" style="grid-column:1 / -1;">
                    <h3 style="margin:0 0 0.4rem;">No Bookmarked Flashcards Yet</h3>
                    <p class="cq-muted" style="margin:0;">Tap "Bookmark" on any challenge in the arena to save it here for quick study.</p>
                </div>
            `;
            return;
        }

        const filtered = allBookmarked.filter((item) => {
            if (state.bookmarkLangFilter && item.language !== state.bookmarkLangFilter) return false;
            const folder = (item.folder || 'General').trim() || 'General';
            if (state.bookmarkFolderFilter && folder !== state.bookmarkFolderFilter) return false;
            return true;
        });

        if (!filtered.length) {
            panel.innerHTML = `
                <div class="cq-empty" style="grid-column:1 / -1;">
                    <h3 style="margin:0 0 0.4rem;">No Matching Bookmarks</h3>
                    <p class="cq-muted" style="margin:0 0 0.85rem;">No bookmarked flashcards match the selected language or folder filter.</p>
                    <button type="button" class="cq-btn cq-btn-secondary cq-btn-sm" id="bookmark-reset-filters-btn">Reset Filters</button>
                </div>
            `;
            document.getElementById('bookmark-reset-filters-btn')?.addEventListener('click', () => {
                state.bookmarkLangFilter = '';
                state.bookmarkFolderFilter = '';
                const langEl = document.getElementById('bookmark-lang-filter');
                const folderEl = document.getElementById('bookmark-folder-filter');
                if (langEl) langEl.value = '';
                if (folderEl) folderEl.value = '';
                renderBookmarksPanel();
            });
            return;
        }

        panel.innerHTML = filtered
            .map((item, idx) => {
                const qId = String(item._id || item.id);
                const safeId = qId.replace(/[^a-zA-Z0-9_-]/g, '') || String(idx);
                const folderInputId = `bm-folder-${safeId}`;
                const tagsInputId = `bm-tags-${safeId}`;
                const folder = (item.folder || 'General').trim() || 'General';
                const tags = Array.isArray(item.tags) ? item.tags : [];
                const prismLang = CQ.prismLang(item.language);
                const codeHtml = item.codeBlock
                    ? `<div class="cq-code-block"><pre><code class="language-${prismLang}">${CQ.escapeHTML(item.codeBlock)}</code></pre></div>`
                    : '';
                const tagsHtml = tags.length
                    ? `<div class="cq-row" style="gap:0.35rem; flex-wrap:wrap;">${tags
                          .map((t) => `<span class="cq-pill">#${CQ.escapeHTML(t)}</span>`)
                          .join('')}</div>`
                    : '';

                return `
                    <article class="cq-card cq-stack" data-bookmark-card="${CQ.escapeHTML(qId)}" style="gap:0.75rem;">
                        <div class="cq-flex-between" style="flex-wrap:wrap; gap:0.45rem;">
                            <div class="cq-row" style="gap:0.4rem; flex-wrap:wrap;">
                                <span class="cq-badge cq-badge-accent">${CQ.escapeHTML(item.language)}</span>
                                <span class="cq-badge">${CQ.escapeHTML(item.type)}</span>
                                <span class="cq-badge cq-badge-warn">${CQ.icon('layers', { size: 'sm' })} ${CQ.escapeHTML(folder)}</span>
                            </div>
                            <div class="cq-row" style="gap:0.35rem;">
                                <button type="button" class="cq-btn cq-btn-ghost cq-btn-sm" data-edit-meta="${CQ.escapeHTML(qId)}">Folder / Tags</button>
                                <button type="button" class="cq-btn cq-btn-ghost cq-btn-sm" data-unbookmark="${CQ.escapeHTML(qId)}">Remove</button>
                            </div>
                        </div>
                        ${tagsHtml}
                        <form class="cq-stack hidden" data-meta-form="${CQ.escapeHTML(qId)}" style="gap:0.5rem; padding:0.75rem; border-radius:8px; background:var(--cq-surface-2); border:1px solid var(--cq-border);">
                            <div class="cq-grid-2" style="gap:0.5rem;">
                                <div class="cq-field" style="margin-bottom:0;">
                                    <label class="cq-label" for="${folderInputId}" style="font-size:0.78rem;">Folder</label>
                                    <input id="${folderInputId}" type="text" class="cq-input" data-meta-folder value="${CQ.escapeHTML(folder)}" placeholder="e.g., Interview Prep, SQL Joins, General" maxlength="40" />
                                </div>
                                <div class="cq-field" style="margin-bottom:0;">
                                    <label class="cq-label" for="${tagsInputId}" style="font-size:0.78rem;">Tags (comma-separated)</label>
                                    <input id="${tagsInputId}" type="text" class="cq-input" data-meta-tags value="${CQ.escapeHTML(tags.join(', '))}" placeholder="arrays, joins, recursion" />
                                </div>
                            </div>
                            <div class="cq-row" style="gap:0.45rem; justify-content:flex-end;">
                                <button type="button" class="cq-btn cq-btn-ghost cq-btn-sm" data-meta-cancel="${CQ.escapeHTML(qId)}">Cancel</button>
                                <button type="submit" class="cq-btn cq-btn-primary cq-btn-sm">Save</button>
                            </div>
                        </form>
                        <h3 style="margin:0; font-size:1.05rem;">${CQ.escapeHTML(item.question || item.story || 'Bookmarked Challenge')}</h3>
                        ${codeHtml}
                        <div class="cq-explanation-drawer hidden" data-flash-answer="${CQ.escapeHTML(qId)}" style="margin-top:0;">
                            <strong>Explanation:</strong>
                            <p style="margin:0.35rem 0 0;">${CQ.escapeHTML(item.explanation || 'No explanation recorded.')}</p>
                        </div>
                        <button type="button" class="cq-btn cq-btn-secondary cq-btn-sm" data-flip="${CQ.escapeHTML(qId)}">
                            Flip to Reveal Explanation
                        </button>
                    </article>
                `;
            })
            .join('');

        CQ.highlightCode(panel);
        if (typeof CQ.enhanceFillBlankBlocks === 'function') {
            filtered.forEach((item) => {
                if (item.type !== 'FillInBlank') return;
                const qId = String(item._id || item.id);
                const card = Array.from(panel.querySelectorAll('[data-bookmark-card]')).find(
                    (el) => el.getAttribute('data-bookmark-card') === qId
                );
                if (!card) return;
                const headingEl = card.querySelector('h3');
                if (headingEl) CQ.enhanceFillBlankBlocks(headingEl, item.blankLength);
                card.querySelectorAll('.cq-code-block').forEach((el) => {
                    CQ.enhanceFillBlankBlocks(el, item.blankLength);
                });
            });
        }

        panel.querySelectorAll('[data-edit-meta]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const id = btn.getAttribute('data-edit-meta');
                const form = panel.querySelector(`[data-meta-form="${id}"]`);
                if (!form) return;
                const isHidden = form.classList.toggle('hidden');
                if (!isHidden) {
                    form.querySelector('[data-meta-folder]')?.focus();
                }
            });
        });

        panel.querySelectorAll('[data-meta-cancel]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const id = btn.getAttribute('data-meta-cancel');
                panel.querySelector(`[data-meta-form="${id}"]`)?.classList.add('hidden');
            });
        });

        panel.querySelectorAll('[data-meta-form]').forEach((form) => {
            form.addEventListener('submit', async (e) => {
                e.preventDefault();
                const questionId = form.getAttribute('data-meta-form');
                const folderInput = form.querySelector('[data-meta-folder]');
                const tagsInput = form.querySelector('[data-meta-tags]');
                const submitBtn = form.querySelector('button[type="submit"]');

                const folder = (folderInput?.value || '').trim() || 'General';
                const tags = (tagsInput?.value || '')
                    .split(',')
                    .map((s) => s.trim())
                    .filter(Boolean);

                if (submitBtn) submitBtn.disabled = true;
                try {
                    await CQ.api('/api/game/bookmark/folder', {
                        method: 'PATCH',
                        body: { questionId, folder, tags },
                    });
                    CQ.toast('Bookmark folder & tags updated!', 'success');
                    await loadDeck();
                } catch (err) {
                    CQ.toast(err.message || 'Could not update bookmark folder.', 'error');
                    if (submitBtn) submitBtn.disabled = false;
                }
            });
        });

        panel.querySelectorAll('[data-flip]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const id = btn.getAttribute('data-flip');
                const answerEl = panel.querySelector(`[data-flash-answer="${id}"]`);
                if (!answerEl) return;
                const hidden = answerEl.classList.toggle('hidden');
                btn.textContent = hidden ? 'Flip to Reveal Explanation' : 'Hide Explanation';
            });
        });

        panel.querySelectorAll('[data-unbookmark]').forEach((btn) => {
            btn.addEventListener('click', async () => {
                if (btn.disabled) return;
                const questionId = btn.getAttribute('data-unbookmark');
                btn.disabled = true;
                try {
                    await CQ.api('/api/game/bookmark', {
                        method: 'POST',
                        body: { questionId },
                    });
                    CQ.toast('Bookmark removed.', 'info');
                    await loadDeck({ showLoading: false });
                } catch (err) {
                    btn.disabled = false;
                    CQ.toast(err.message || 'Could not remove bookmark.', 'error');
                }
            });
        });
    }

    async function switchTab(tab) {
        const previousTab = state.activeTab;
        state.activeTab = tab;

        document.querySelectorAll('.cq-tab[data-tab]').forEach((btn) => {
            const isActive = btn.getAttribute('data-tab') === tab;
            btn.classList.toggle('active', isActive);
            btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
        });

        const practicePanel = document.getElementById('panel-practice');
        const bookmarksPanel = document.getElementById('panel-bookmarks');
        const practiceControls = document.getElementById('practice-controls');
        const bookmarkControls = document.getElementById('bookmark-controls');

        if (practicePanel) {
            practicePanel.classList.toggle('hidden', tab !== 'practice');
            practicePanel.hidden = tab !== 'practice';
        }
        if (bookmarksPanel) {
            bookmarksPanel.classList.toggle('hidden', tab !== 'bookmarks');
            bookmarksPanel.hidden = tab !== 'bookmarks';
        }
        if (practiceControls) {
            practiceControls.classList.toggle('hidden', tab !== 'practice');
            practiceControls.hidden = tab !== 'practice';
        }
        if (bookmarkControls) {
            bookmarkControls.classList.toggle('hidden', tab !== 'bookmarks');
            bookmarkControls.hidden = tab !== 'bookmarks';
        }

        if (previousTab !== tab && (state.practiceLangFilter || state.lastLoadWasPracticeFiltered)) {
            await loadDeck({ showLoading: tab === 'practice' });
        } else {
            updateStatsUI();
        }
    }

    async function loadDeck({ showLoading = true, advancePastId = '' } = {}) {
        if (state.deckAbortController) {
            state.deckAbortController.abort();
        }
        const controller = typeof AbortController === 'function' ? new AbortController() : null;
        state.deckAbortController = controller;
        state.deckRequestSeq += 1;
        const seq = state.deckRequestSeq;

        const isPracticeFiltered = state.activeTab === 'practice' && Boolean(state.practiceLangFilter);
        if (showLoading && state.activeTab === 'practice') {
            renderPracticeLoading(
                state.practiceLangFilter
                    ? `Loading ${state.practiceLangFilter} review challenges...`
                    : 'Loading review deck...'
            );
        }

        try {
            const query = isPracticeFiltered
                ? `?language=${encodeURIComponent(state.practiceLangFilter)}`
                : '';
            const fetchOpts = controller ? { signal: controller.signal } : {};
            const data = await CQ.api(`/api/game/review-deck${query}`, fetchOpts);

            if (seq !== state.deckRequestSeq) return;

            state.reviewItems = Array.isArray(data.reviewItems) ? data.reviewItems : [];
            state.bookmarkedItems = Array.isArray(data.bookmarkedItems) ? data.bookmarkedItems : [];
            state.stats = data.stats || {};
            state.lastLoadWasPracticeFiltered = isPracticeFiltered;
            if (data.hud) CQ.updateHud(data.hud);

            if (!isPracticeFiltered) {
                state.allBookmarkedItems = mergeBookmarkedItems(state.reviewItems, state.bookmarkedItems);
                state.totalBookmarkCount = Number(state.stats.bookmarkCount ?? state.allBookmarkedItems.length);
                populateBookmarkFilters(data.folders);
            } else if (state.totalBookmarkCount === null) {
                state.allBookmarkedItems = mergeBookmarkedItems(state.reviewItems, state.bookmarkedItems);
            }

            if (advancePastId) {
                const filteredItems = getFilteredPracticeItems();
                const currentIdx = filteredItems.findIndex(
                    (item) => String(item._id || item.id) === String(advancePastId)
                );
                if (currentIdx !== -1 && filteredItems.length > 1) {
                    state.practiceIndex = (currentIdx + 1) % filteredItems.length;
                }
            }

            updateStatsUI();
            populatePracticeLanguageFilter();
            renderPracticePanel();
            renderBookmarksPanel();
        } catch (err) {
            if (err && err.name === 'AbortError') return;
            if (seq !== state.deckRequestSeq) return;
            const msg = err?.message || 'Failed to load review deck.';
            renderPracticeError(msg);
            CQ.toast(msg, 'error');
        } finally {
            if (seq === state.deckRequestSeq) {
                state.deckAbortController = null;
            }
        }
    }

    document.addEventListener('DOMContentLoaded', async () => {
        const { user } = await CQ.initShell({ activeNav: 'review', requireAuth: true });
        if (!user) return;

        populatePracticeLanguageFilter();

        document.querySelectorAll('.cq-tab[data-tab]').forEach((btn) => {
            btn.addEventListener('click', () => {
                switchTab(btn.getAttribute('data-tab') || 'practice');
            });
        });

        document.getElementById('practice-lang-filter')?.addEventListener('change', async (e) => {
            state.practiceLangFilter = e.target.value;
            state.practiceIndex = 0;
            await loadDeck({ showLoading: true });
        });

        document.getElementById('review-filter-select')?.addEventListener('change', (e) => {
            state.filter = e.target.value;
            state.practiceIndex = 0;
            renderPracticePanel();
        });

        document.getElementById('bookmark-lang-filter')?.addEventListener('change', (e) => {
            state.bookmarkLangFilter = e.target.value;
            updateStatsUI();
            renderBookmarksPanel();
        });

        document.getElementById('bookmark-folder-filter')?.addEventListener('change', (e) => {
            state.bookmarkFolderFilter = e.target.value;
            updateStatsUI();
            renderBookmarksPanel();
        });

        await loadDeck({ showLoading: true });
    });
})();
