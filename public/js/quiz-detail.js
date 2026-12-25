(function () {
    'use strict';

    const state = {
        currentUser: null,
        quiz: null,
        answers: [],
        results: null,
        submitted: false,
        inPageNav: null,
    };

    function getDraftKey(slug) {
        return `cq_quiz_draft:${String(slug || '').toLowerCase()}`;
    }

    function saveDraftAnswers() {
        if (!state.quiz || state.quiz.status !== 'published' || state.submitted) return;
        const slug = state.quiz.slug || getSlugFromUrl();
        if (!slug) return;
        try {
            sessionStorage.setItem(getDraftKey(slug), JSON.stringify(state.answers));
        } catch (_err) {
            // ignore storage errors
        }
    }

    function clearDraftAnswers() {
        const slug = (state.quiz && state.quiz.slug) || getSlugFromUrl();
        if (!slug) return;
        try {
            sessionStorage.removeItem(getDraftKey(slug));
        } catch (_err) {
            // ignore storage errors
        }
    }

    function buildInitialAnswers(quiz) {
        const questions = Array.isArray(quiz && quiz.questions) ? quiz.questions : [];
        const defaults = questions.map((q) => (q.type === 'FillInBlank' ? '' : null));
        if (!quiz || quiz.status !== 'published') return defaults;

        const slug = quiz.slug || getSlugFromUrl();
        if (!slug) return defaults;

        try {
            const raw = sessionStorage.getItem(getDraftKey(slug));
            if (!raw) return defaults;
            const parsed = JSON.parse(raw);
            if (!Array.isArray(parsed) || parsed.length !== questions.length) return defaults;

            return questions.map((q, idx) => {
                const val = parsed[idx];
                if (q.type === 'FillInBlank') {
                    return typeof val === 'string' ? val : '';
                }
                if (q.type === 'MCQ') {
                    const maxOpts = Array.isArray(q.options) ? q.options.length : 0;
                    return Number.isInteger(val) && val >= 0 && val < maxOpts ? val : null;
                }
                if (q.type === 'FindTheBug') {
                    const lineCount = String(q.codeBlock || '').replace(/\r\n/g, '\n').split('\n').length;
                    return Number.isInteger(val) && val >= 0 && val < lineCount ? val : null;
                }
                return null;
            });
        } catch (_err) {
            return defaults;
        }
    }

    function getOptionLabel(idx) {
        return idx < 26 ? String.fromCharCode(65 + idx) : String(idx + 1);
    }

    function getSlugFromUrl() {
        const parts = window.location.pathname.split('/').filter(Boolean);
        if (parts[0] === 'quizzes' && parts[1]) {
            return decodeURIComponent(parts[1]);
        }
        const qs = new URLSearchParams(window.location.search);
        return qs.get('slug') || '';
    }

    function updateProgressText() {
        const el = document.getElementById('quiz-progress-text');
        if (!el || !state.quiz) return;
        const questions = state.quiz.questions || [];
        const answeredCount = questions.filter((q, idx) => {
            const ans = state.answers[idx];
            if (q.type === 'FillInBlank') {
                return typeof ans === 'string' && ans.trim().length > 0;
            }
            return ans !== null && ans !== undefined && Number.isInteger(ans);
        }).length;
        el.textContent = `${answeredCount} / ${questions.length} answered`;
    }

    function renderStatusBanner(quiz) {
        const banner = document.getElementById('quiz-status-banner');
        if (!banner) return;
        if (!quiz || quiz.status === 'published') {
            banner.hidden = true;
            return;
        }
        const isAuthor = Boolean(
            state.currentUser &&
            quiz.authorId &&
            String(quiz.authorId.id || quiz.authorId._id || quiz.authorId) === String(state.currentUser.id)
        );
        const note = quiz.adminReview && quiz.adminReview.note ? quiz.adminReview.note : '';
        banner.hidden = false;
        banner.innerHTML = `
            <div class="cq-flex-between" style="flex-wrap: wrap; gap: 0.75rem;">
                <div>
                    <strong>Status:</strong> <span class="cq-badge cq-badge-warn">${CQ.escapeHTML(quiz.status)}</span>
                    <div class="cq-muted" style="font-size: 0.9rem; margin-top: 0.25rem;">
                        This quiz is not published yet. Submissions are disabled until approved.
                        ${note ? `<br /><strong>Reviewer note:</strong> ${CQ.escapeHTML(note)}` : ''}
                    </div>
                </div>
                ${isAuthor ? `<a href="/create/edit-quiz/${encodeURIComponent(quiz._id)}" class="cq-btn cq-btn-secondary cq-btn-sm">Edit &amp; Resubmit</a>` : ''}
            </div>
        `;
    }

    function renderHeader(quiz) {
        const card = document.getElementById('quiz-header-card');
        document.title = `${quiz.title || 'Quiz Player'} — Code Quest`;

        const author = quiz.authorId && typeof quiz.authorId === 'object' ? quiz.authorId : {};
        const username = author.username || 'coder';
        const displayName = author.displayName || username;
        const isPublished = quiz.status === 'published';

        card.innerHTML = `
            <div class="cq-row" style="gap: 0.45rem; flex-wrap: wrap; margin-bottom: 0.65rem;">
                <span class="cq-badge cq-badge-accent">${CQ.escapeHTML(quiz.language)}</span>
                <span class="cq-badge">${CQ.escapeHTML(quiz.tier)}</span>
                <span class="cq-badge">${CQ.escapeHTML(quiz.difficulty)}</span>
                ${quiz.alreadyCompleted ? '<span class="cq-badge cq-badge-success" id="quiz-completed-badge">Completed before — replays award 0 XP</span>' : ''}
                ${(quiz.tags || []).map((t) => `<span class="cq-pill">#${CQ.escapeHTML(t)}</span>`).join('')}
            </div>
            <h1 style="margin: 0 0 0.45rem; font-size: 1.65rem;">${CQ.escapeHTML(quiz.title)}</h1>
            ${quiz.description ? `<p class="cq-muted" style="margin: 0 0 0.85rem;">${CQ.escapeHTML(quiz.description)}</p>` : ''}
            <div class="cq-flex-between" style="flex-wrap: wrap; gap: 0.75rem; font-size: 0.9rem;">
                <div>
                    Created by <a href="/u/${encodeURIComponent(username)}" style="color: var(--cq-accent); font-weight: 600; text-decoration: none;">${CQ.escapeHTML(displayName)} (@${CQ.escapeHTML(username)})</a>
                    <span class="cq-muted"> · ${(quiz.questions || []).length} questions · ${CQ.icon('play', { size: 'sm' })} ${Number(quiz.playCount || 0)} plays · ${CQ.icon('award', { size: 'sm' })} Avg ${Number(quiz.avgScore || 0)}%</span>
                </div>
                <button
                    type="button"
                    id="quiz-upvote-btn"
                    class="cq-btn cq-btn-secondary cq-btn-sm quiz-upvote-btn ${quiz.hasUpvoted ? 'is-upvoted' : ''}"
                    ${!isPublished ? 'disabled' : ''}
                    aria-pressed="${quiz.hasUpvoted ? 'true' : 'false'}"
                >
                    ${CQ.icon('arrow-up', { size: 'sm' })} Upvote (<span id="quiz-upvote-count">${Number(quiz.upvoteCount || 0)}</span>)
                </button>
            </div>
        `;

        const upvoteBtn = document.getElementById('quiz-upvote-btn');
        if (upvoteBtn && isPublished) {
            upvoteBtn.addEventListener('click', handleUpvote);
        }
    }

    function renderQuestions() {
        const listEl = document.getElementById('quiz-questions-list');
        const submitBar = document.getElementById('quiz-submit-bar');
        const submitBtn = document.getElementById('quiz-submit-btn');
        const retryBtn = document.getElementById('quiz-retry-btn');
        const authNotice = document.getElementById('quiz-auth-notice');

        if (!state.quiz) return;
        const questions = Array.isArray(state.quiz.questions) ? state.quiz.questions : [];
        const isPublished = state.quiz.status === 'published';
        const controlsDisabled = state.submitted || !isPublished;
        const prismLang = CQ.prismLang(state.quiz.language || 'Python');

        if (authNotice) {
            authNotice.hidden = Boolean(state.currentUser) || !isPublished;
            const loginHref = CQ.buildAuthUrl('/login', window.location.pathname);
            const signInLink = authNotice.querySelector('a[href^="/login"]');
            if (signInLink) {
                signInLink.setAttribute('href', loginHref);
            }
            const msgSpan = authNotice.querySelector('span');
            if (msgSpan) {
                msgSpan.textContent = 'Sign in to submit your answers, earn XP, and record your score. Your draft selections are saved on this tab.';
            }
        }

        if (!questions.length) {
            listEl.innerHTML = '<div class="cq-empty">This quiz has no questions.</div>';
            submitBar.hidden = true;
            return;
        }

        listEl.innerHTML = questions
            .map((q, idx) => {
                const res = state.results ? state.results.results[idx] : null;
                const userAns = state.answers[idx];

                let interactiveHtml = '';
                if (q.type === 'MCQ') {
                    interactiveHtml = `
                        ${q.codeBlock ? `<div class="cq-code-block"><pre><code class="language-${prismLang}">${CQ.escapeHTML(q.codeBlock)}</code></pre></div>` : ''}
                        <div class="quiz-mcq-options">
                            ${(q.options || [])
                                .map((opt, optIdx) => {
                                    const isSelected = userAns === optIdx;
                                    let cls = 'quiz-option-btn';
                                    if (!state.submitted && isSelected) cls += ' is-selected';
                                    if (state.submitted && res) {
                                        if (optIdx === Number(res.correctAnswer)) cls += ' is-correct';
                                        else if (isSelected && !res.correct) cls += ' is-wrong';
                                    }
                                    return `
                                        <button
                                            type="button"
                                            class="${cls}"
                                            data-q-index="${idx}"
                                            data-opt-index="${optIdx}"
                                            aria-pressed="${isSelected ? 'true' : 'false'}"
                                            ${controlsDisabled ? 'disabled' : ''}
                                        >
                                            <span class="cq-badge">${getOptionLabel(optIdx)}</span>
                                            <span>${CQ.escapeHTML(opt)}</span>
                                        </button>
                                    `;
                                })
                                .join('')}
                        </div>
                    `;
                } else if (q.type === 'FindTheBug') {
                    const lines = String(q.codeBlock || '').replace(/\r\n/g, '\n').split('\n');
                    interactiveHtml = `
                        <p class="cq-muted" style="margin: 0.35rem 0 0; font-size: 0.85rem;">Click the line that contains the bug:</p>
                        <div class="bug-lines-box">
                            ${lines
                                .map((line, lineIdx) => {
                                    const isSelected = userAns === lineIdx;
                                    let cls = 'bug-line-btn';
                                    if (!state.submitted && isSelected) cls += ' is-selected';
                                    if (state.submitted && res) {
                                        if (lineIdx === Number(res.correctAnswer)) cls += ' is-correct';
                                        else if (isSelected && !res.correct) cls += ' is-wrong';
                                    }
                                    return `
                                        <button
                                            type="button"
                                            class="${cls}"
                                            data-q-index="${idx}"
                                            data-line-index="${lineIdx}"
                                            aria-pressed="${isSelected ? 'true' : 'false'}"
                                            ${controlsDisabled ? 'disabled' : ''}
                                        >
                                            <span class="bug-line-num">${lineIdx + 1}</span>
                                            <span>${CQ.escapeHTML(line || ' ')}</span>
                                        </button>
                                    `;
                                })
                                .join('')}
                        </div>
                    `;
                } else if (q.type === 'FillInBlank') {
                    const blankLenHint =
                        Number.isInteger(q.blankLength) && q.blankLength >= 1
                            ? ` (${q.blankLength} char${q.blankLength === 1 ? '' : 's'})`
                            : '';
                    interactiveHtml = `
                        ${q.codeBlock ? `<div class="cq-code-block"><pre><code class="language-${prismLang}">${CQ.escapeHTML(q.codeBlock)}</code></pre></div>` : ''}
                        <div class="cq-field" style="margin-top: 0.75rem; margin-bottom: 0;">
                            <label class="cq-label" for="blank-input-${idx}">Your answer for the blank${blankLenHint}</label>
                            <input
                                id="blank-input-${idx}"
                                type="text"
                                class="cq-input"
                                data-blank-index="${idx}"
                                value="${CQ.escapeHTML(typeof userAns === 'string' ? userAns : '')}"
                                placeholder="Type the missing token or answer..."
                                ${controlsDisabled ? 'disabled' : ''}
                            />
                        </div>
                    `;
                }

                let explanationHtml = '';
                if (state.submitted && res) {
                    const correctBadge = res.correct
                        ? '<span class="cq-badge cq-badge-success">Correct</span>'
                        : '<span class="cq-badge cq-badge-danger">Incorrect</span>';
                    let expectedText = '';
                    if (!res.correct && res.correctAnswer !== null && res.correctAnswer !== undefined) {
                        if (q.type === 'MCQ') {
                            const ansText = (q.options || [])[Number(res.correctAnswer)] || '';
                            expectedText = `<div style="margin-top: 0.35rem;"><strong>Correct Answer:</strong> ${CQ.escapeHTML(ansText)}</div>`;
                        } else if (q.type === 'FindTheBug') {
                            expectedText = `<div style="margin-top: 0.35rem;"><strong>Buggy Line:</strong> Line ${Number(res.correctAnswer) + 1}</div>`;
                        } else if (q.type === 'FillInBlank') {
                            expectedText = `<div style="margin-top: 0.35rem;"><strong>Expected Answer:</strong> <code>${CQ.escapeHTML(String(res.correctAnswer))}</code></div>`;
                        }
                    }
                    explanationHtml = `
                        <div class="quiz-explanation ${res.correct ? 'is-correct' : 'is-wrong'}">
                            <div class="cq-row" style="gap: 0.5rem; align-items: center; margin-bottom: 0.35rem;">
                                ${correctBadge}
                                <strong>Explanation</strong>
                            </div>
                            <div>${CQ.escapeHTML(res.explanation || 'No explanation provided.')}</div>
                            ${expectedText}
                        </div>
                    `;
                }

                return `
                    <article class="cq-card quiz-question-card" data-question-card="${idx}">
                        <div class="cq-flex-between" style="margin-bottom: 0.5rem;">
                            <span class="cq-pill">Question ${idx + 1} of ${questions.length}</span>
                            <span class="cq-badge">${CQ.escapeHTML(q.type)}</span>
                        </div>
                        <p style="margin: 0; font-weight: 600; font-size: 1.02rem; line-height: 1.45;">${CQ.escapeHTML(q.prompt)}</p>
                        ${interactiveHtml}
                        ${explanationHtml}
                    </article>
                `;
            })
            .join('');

        CQ.highlightCode(listEl);
        if (typeof CQ.enhanceFillBlankBlocks === 'function') {
            questions.forEach((q, idx) => {
                if (q.type !== 'FillInBlank') return;
                const card = listEl.querySelector(`[data-question-card="${idx}"]`);
                if (!card) return;
                const promptEl = card.querySelector('p');
                if (promptEl) CQ.enhanceFillBlankBlocks(promptEl, q.blankLength);
                card.querySelectorAll('.cq-code-block').forEach((el) => {
                    CQ.enhanceFillBlankBlocks(el, q.blankLength);
                });
            });
        }

        if (!controlsDisabled) {
            listEl.querySelectorAll('[data-opt-index]').forEach((btn) => {
                btn.addEventListener('click', () => {
                    const qIdx = Number(btn.dataset.qIndex);
                    const optIdx = Number(btn.dataset.optIndex);
                    state.answers[qIdx] = optIdx;
                    const card = btn.closest('[data-question-card]');
                    card.querySelectorAll('[data-opt-index]').forEach((b) => {
                        const isSelected = Number(b.dataset.optIndex) === optIdx;
                        b.classList.toggle('is-selected', isSelected);
                        b.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
                    });
                    saveDraftAnswers();
                    updateProgressText();
                });
            });

            listEl.querySelectorAll('[data-line-index]').forEach((btn) => {
                btn.addEventListener('click', () => {
                    const qIdx = Number(btn.dataset.qIndex);
                    const lineIdx = Number(btn.dataset.lineIndex);
                    state.answers[qIdx] = lineIdx;
                    const card = btn.closest('[data-question-card]');
                    card.querySelectorAll('[data-line-index]').forEach((b) => {
                        const isSelected = Number(b.dataset.lineIndex) === lineIdx;
                        b.classList.toggle('is-selected', isSelected);
                        b.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
                    });
                    saveDraftAnswers();
                    updateProgressText();
                });
            });

            listEl.querySelectorAll('[data-blank-index]').forEach((input) => {
                input.addEventListener('input', () => {
                    const qIdx = Number(input.dataset.blankIndex);
                    state.answers[qIdx] = input.value;
                    saveDraftAnswers();
                    updateProgressText();
                });
            });
        }

        submitBar.hidden = !isPublished;
        submitBtn.hidden = state.submitted;
        submitBtn.disabled = controlsDisabled;
        retryBtn.hidden = !state.submitted;
        updateProgressText();
        state.inPageNav?.refresh();
    }

    function renderResultsBanner(result) {
        const banner = document.getElementById('quiz-results-banner');
        if (!banner) return;
        if (!result) {
            banner.hidden = true;
            return;
        }
        const xpAwarded = Number(result.xpAwarded || 0);
        const xpBadgeText = result.alreadyCompleted
            ? `+0 XP (already completed)`
            : `+${xpAwarded} XP`;

        banner.hidden = false;
        banner.innerHTML = `
            <div class="cq-flex-between" style="flex-wrap: wrap; gap: 1rem;">
                <div>
                    <div class="cq-muted" style="font-size: 0.85rem; text-transform: uppercase;">Quiz Completed</div>
                    <h2 style="margin: 0.2rem 0; font-size: 1.5rem;">
                        Score: ${Number(result.score)} / ${Number(result.total)} (${Number(result.percentage)}%)
                    </h2>
                    ${result.rankTitle ? `<div class="cq-muted">Current Rank: <strong>${CQ.escapeHTML(result.rankTitle)}</strong>${result.newXp !== null ? ` · Total XP: ${Number(result.newXp).toLocaleString()}` : ''}</div>` : ''}
                </div>
                <div class="cq-row" style="gap: 0.75rem; align-items: center;">
                    <span class="cq-badge ${result.alreadyCompleted ? '' : 'cq-badge-success'}" style="font-size: 1.05rem; padding: 0.45rem 0.85rem;">${CQ.escapeHTML(xpBadgeText)}</span>
                </div>
            </div>
        `;
    }

    async function handleSubmit() {
        if (!state.quiz || state.quiz.status !== 'published') return;
        if (!state.currentUser) {
            saveDraftAnswers();
            CQ.toast('Please sign in first to submit your quiz.', 'warn');
            const authNotice = document.getElementById('quiz-auth-notice');
            if (authNotice && !authNotice.hidden) {
                authNotice.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }
            return;
        }

        const questions = state.quiz.questions || [];
        const unanswered = questions.findIndex((q, idx) => {
            const ans = state.answers[idx];
            if (q.type === 'FillInBlank') {
                return typeof ans !== 'string' || ans.trim().length === 0;
            }
            return ans === null || ans === undefined || !Number.isInteger(ans);
        });

        if (unanswered >= 0) {
            CQ.toast(`Please answer Question ${unanswered + 1} before submitting.`, 'warn');
            const target = document.querySelector(`[data-question-card="${unanswered}"]`);
            if (target) target.scrollIntoView({ behavior: 'smooth', block: 'center' });
            return;
        }

        const submitBtn = document.getElementById('quiz-submit-btn');
        submitBtn.disabled = true;
        try {
            const res = await CQ.api(`/api/quizzes/${encodeURIComponent(state.quiz.slug)}/submit`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ answers: state.answers }),
            });
            state.results = res;
            state.submitted = true;
            if (res.alreadyCompleted) {
                state.quiz.alreadyCompleted = true;
            } else if (Number(res.xpAwarded || 0) > 0) {
                state.quiz.alreadyCompleted = true;
            }
            clearDraftAnswers();
            if (res.newXp !== null && res.newXp !== undefined) {
                CQ.updateHud({ xp: res.newXp, rankTitle: res.rankTitle });
            }
            renderHeader(state.quiz);
            renderResultsBanner(res);
            renderQuestions();
            const xpToastPart = res.alreadyCompleted
                ? '(+0 XP — already completed)'
                : `(+${Number(res.xpAwarded || 0)} XP)`;
            CQ.toast(`Scored ${res.percentage}% ${xpToastPart}!`, 'success');
            window.scrollTo({ top: 0, behavior: 'smooth' });
        } catch (err) {
            CQ.toast(err.message || 'Failed to submit quiz', 'error');
        } finally {
            submitBtn.disabled = state.submitted || state.quiz.status !== 'published';
        }
    }

    async function handleUpvote() {
        if (!state.quiz) return;
        if (!state.currentUser) {
            CQ.toast('Please sign in to upvote this quiz.', 'info');
            return;
        }
        const btn = document.getElementById('quiz-upvote-btn');
        btn.disabled = true;
        try {
            const res = await CQ.api(`/api/quizzes/${encodeURIComponent(state.quiz._id)}/upvote`, {
                method: 'POST',
            });
            state.quiz.hasUpvoted = Boolean(res.upvoted);
            state.quiz.upvoteCount = Number(res.upvoteCount || 0);
            btn.classList.toggle('is-upvoted', state.quiz.hasUpvoted);
            btn.setAttribute('aria-pressed', state.quiz.hasUpvoted ? 'true' : 'false');
            document.getElementById('quiz-upvote-count').textContent = String(state.quiz.upvoteCount);
        } catch (err) {
            CQ.toast(err.message || 'Could not update upvote', 'error');
        } finally {
            btn.disabled = false;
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

        const slug = getSlugFromUrl();
        const headerCard = document.getElementById('quiz-header-card');
        if (!slug) {
            headerCard.innerHTML = '<div class="cq-empty">Quiz slug is missing.</div>';
            return;
        }

        document.getElementById('quiz-submit-btn').addEventListener('click', handleSubmit);
        document.getElementById('quiz-retry-btn').addEventListener('click', () => {
            state.submitted = false;
            state.results = null;
            clearDraftAnswers();
            state.answers = (state.quiz.questions || []).map((q) => (q.type === 'FillInBlank' ? '' : null));
            renderResultsBanner(null);
            renderQuestions();
            window.scrollTo({ top: 0, behavior: 'smooth' });
        });

        state.inPageNav = CQ.initInPageNav([
            { id: 'quiz-header-card', label: 'Overview', icon: 'layers' },
            { id: 'quiz-questions-list', label: 'Questions', icon: 'help' },
            { id: 'quiz-submit-bar', label: 'Submit', icon: 'check' },
        ]);

        async function loadQuiz() {
            headerCard.innerHTML = '<div class="cq-empty">Loading quiz...</div>';
            try {
                const data = await CQ.api(`/api/quizzes/${encodeURIComponent(slug)}`);
                state.quiz = data.quiz;
                state.answers = buildInitialAnswers(data.quiz);
                renderStatusBanner(data.quiz);
                renderHeader(data.quiz);
                renderQuestions();
            } catch (err) {
                headerCard.innerHTML = `
                    <div class="cq-empty">
                        <p style="margin: 0 0 0.75rem;">${CQ.escapeHTML(err.message || 'Quiz not found.')}</p>
                        <button type="button" id="quiz-load-retry-btn" class="cq-btn cq-btn-secondary cq-btn-sm">Retry</button>
                    </div>
                `;
                const loadRetryBtn = document.getElementById('quiz-load-retry-btn');
                if (loadRetryBtn) {
                    loadRetryBtn.addEventListener('click', () => loadQuiz());
                }
                state.inPageNav?.refresh();
            }
        }

        await loadQuiz();
    });
})();
