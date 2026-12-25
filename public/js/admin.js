(function () {
    'use strict';

    const LANGUAGES = CQ.SUPPORTED_LANGUAGES;
    const TIERS = ['Basic', 'Intermediate', 'Advanced'];
    const DIFFICULTIES = ['Easy', 'Medium', 'Hard'];
    const QUESTION_TYPES = ['MCQ', 'Puzzle', 'FindTheBug', 'FillInBlank', 'Promotional', 'CodeChallenge'];

    const state = {
        activePanel: 'queue',
        queueFilter: 'all',
        blogs: [],
        quizzes: [],
        stats: null,
        draftsTable: null,
        questionsTable: null,
        inPageNav: null,
    };

    function buildQueryString(params) {
        const sp = new URLSearchParams();
        Object.entries(params || {}).forEach(([k, v]) => {
            if (v !== undefined && v !== null && v !== '' && v !== 'All') {
                sp.set(k, String(v));
            }
        });
        return sp.toString();
    }

    function typeBadge(type) {
        const cls = type === 'CodeChallenge' ? 'cq-badge-accent' : '';
        return `<span class="cq-badge ${cls}">${CQ.escapeHTML(type || 'MCQ')}</span>`;
    }

    function statusBadge(status) {
        const s = String(status || 'published');
        if (s === 'published' || s === 'approved') {
            return `<span class="cq-badge cq-badge-success">${CQ.escapeHTML(s)}</span>`;
        }
        if (s.includes('reject')) {
            return `<span class="cq-badge cq-badge-danger">${CQ.escapeHTML(s)}</span>`;
        }
        const label = s === 'pending_review' ? 'Pending Review' : s;
        return `<span class="cq-badge cq-badge-warn">${CQ.escapeHTML(label)}</span>`;
    }

    // =========================================================
    // TAB 1: MODERATION QUEUE
    // =========================================================

    function renderCheckTiles(report, kind) {
        if (!report || typeof report !== 'object') {
            return '<div class="cq-muted" style="font-size: 0.85rem;">No Stage 1 report available.</div>';
        }
        const checks = report.checks || {};
        const orderedKeys =
            kind === 'blog'
                ? ['schema', 'sanitization', 'quality', 'duplicate', 'ai']
                : ['schema', 'safety', 'duplicate', 'ai'];

        const allKeys = Array.from(new Set([...orderedKeys, ...Object.keys(checks)])).filter((k) => checks[k]);

        return `
            <div style="margin-top: 0.65rem;">
                <div class="cq-row" style="gap: 0.5rem; align-items: center; flex-wrap: wrap;">
                    <strong>Stage 1 Score:</strong>
                    <span class="cq-badge ${report.passed ? 'cq-badge-success' : 'cq-badge-danger'}">${Number(report.score ?? 0)} / 100</span>
                    ${report.checkedAt ? `<span class="cq-muted" style="font-size: 0.8rem;">Checked ${CQ.escapeHTML(CQ.formatDate(report.checkedAt))}</span>` : ''}
                </div>
                <div class="admin-check-grid">
                    ${allKeys
                        .map((key) => {
                            const c = checks[key] || {};
                            const skipped = key === 'ai' && c.checked === false;
                            const statusIcon = skipped ? CQ.icon('minus', { size: 'sm' }) : c.passed !== false ? CQ.icon('check', { size: 'sm' }) : CQ.icon('x', { size: 'sm' });
                            const reasons = Array.isArray(c.reasons) ? c.reasons : [];
                            const extra =
                                key === 'duplicate' && typeof c.maxSimilarity === 'number'
                                    ? `sim=${c.maxSimilarity}`
                                    : key === 'ai' && typeof c.score === 'number'
                                        ? `AI=${c.score}`
                                        : '';
                            return `
                                <div class="admin-check-tile">
                                    <div><strong>${statusIcon} ${CQ.escapeHTML(key)}</strong> ${extra ? `<span class="cq-muted">(${CQ.escapeHTML(extra)})</span>` : ''}</div>
                                    ${reasons.length ? `<div style="margin-top:0.25rem; color:var(--cq-danger);">${reasons.map((r) => CQ.escapeHTML(r)).join('; ')}</div>` : ''}
                                    ${c.note ? `<div class="cq-muted" style="margin-top:0.25rem;">${CQ.escapeHTML(c.note)}</div>` : ''}
                                </div>
                            `;
                        })
                        .join('')}
                </div>
            </div>
        `;
    }

    function renderBlogPreview(blog) {
        return `
            <div class="admin-preview-box">
                ${blog.summary ? `<p style="margin: 0 0 0.75rem;"><strong>Summary:</strong> ${CQ.escapeHTML(blog.summary)}</p>` : ''}
                <div class="cq-markdown-body">${blog.sanitizedHtml || ''}</div>
                <details class="cq-details" style="margin-top: 0.75rem;">
                    <summary>View Raw Markdown</summary>
                    <pre class="cq-code-block" style="margin-top: 0.65rem; padding: 0.85rem;"><code>${CQ.escapeHTML(blog.markdownBody || '')}</code></pre>
                </details>
            </div>
        `;
    }

    function renderQuizPreview(quiz) {
        const questions = Array.isArray(quiz.questions) ? quiz.questions : [];
        return `
            <div class="admin-preview-box">
                ${quiz.description ? `<p style="margin: 0 0 0.75rem;"><strong>Description:</strong> ${CQ.escapeHTML(quiz.description)}</p>` : ''}
                ${questions
                    .map((q, idx) => {
                        let detailsHtml = '';
                        if (q.type === 'MCQ') {
                            detailsHtml = `
                                <ul style="margin: 0.4rem 0; padding-left: 1.25rem;">
                                    ${(q.options || [])
                                        .map(
                                            (opt, oIdx) => `
                                        <li style="${oIdx === q.correctIndex ? 'font-weight:700; color:var(--cq-success);' : ''}">
                                            ${CQ.escapeHTML(opt)} ${oIdx === q.correctIndex ? `${CQ.icon('check', { size: 'sm' })} (Correct)` : ''}
                                        </li>
                                    `
                                        )
                                        .join('')}
                                </ul>
                            `;
                        } else if (q.type === 'FindTheBug') {
                            detailsHtml = `<div style="font-size:0.85rem; margin-top:0.35rem;"><strong>Buggy Line:</strong> Line ${Number(q.buggyLineIndex) + 1}</div>`;
                        } else if (q.type === 'FillInBlank') {
                            detailsHtml = `<div style="font-size:0.85rem; margin-top:0.35rem;"><strong>Answer:</strong> <code>${CQ.escapeHTML(q.blankAnswer || '')}</code>${Array.isArray(q.acceptableAnswers) && q.acceptableAnswers.length ? ` (alt: ${q.acceptableAnswers.map((a) => CQ.escapeHTML(a)).join(', ')})` : ''}</div>`;
                        }

                        return `
                            <div class="admin-quiz-q">
                                <div class="cq-row" style="gap:0.4rem; margin-bottom:0.35rem;">
                                    <strong>Q${idx + 1}</strong>
                                    <span class="cq-badge">${CQ.escapeHTML(q.type)}</span>
                                </div>
                                <div style="font-weight: 600;">${CQ.escapeHTML(q.prompt)}</div>
                                ${q.codeBlock ? `<div class="cq-code-block" style="margin:0.45rem 0;"><pre><code>${CQ.escapeHTML(q.codeBlock)}</code></pre></div>` : ''}
                                ${detailsHtml}
                                <div class="cq-muted" style="font-size: 0.85rem; margin-top: 0.35rem;">
                                    <strong>Explanation:</strong> ${CQ.escapeHTML(q.explanation || '')}
                                </div>
                            </div>
                        `;
                    })
                    .join('')}
            </div>
        `;
    }

    function renderQueue() {
        const listEl = document.getElementById('moderation-queue-list');
        const total = state.blogs.length + state.quizzes.length;
        document.getElementById('queue-tab-count').textContent = String(total);
        document.getElementById('queue-blogs-count').textContent = String(state.blogs.length);
        document.getElementById('queue-quizzes-count').textContent = String(state.quizzes.length);

        const items = [];
        if (state.queueFilter === 'all' || state.queueFilter === 'blog') {
            state.blogs.forEach((b) => items.push({ kind: 'blog', doc: b, ts: new Date(b.createdAt).getTime() }));
        }
        if (state.queueFilter === 'all' || state.queueFilter === 'quiz') {
            state.quizzes.forEach((q) => items.push({ kind: 'quiz', doc: q, ts: new Date(q.createdAt).getTime() }));
        }
        items.sort((a, b) => a.ts - b.ts);

        if (!items.length) {
            listEl.innerHTML = '<div class="cq-empty">Moderation queue is clear! No pending submissions in this view.</div>';
            return;
        }

        listEl.innerHTML = items
            .map(({ kind, doc }) => {
                const author = doc.authorId && typeof doc.authorId === 'object' ? doc.authorId : {};
                const username = author.username || 'unknown';
                const displayName = author.displayName || username;
                const isBlog = kind === 'blog';

                return `
                    <article class="cq-card" style="margin-bottom: 1.15rem;" data-mod-item="${kind}:${CQ.escapeHTML(doc._id)}">
                        <div class="cq-flex-between" style="flex-wrap: wrap; gap: 0.75rem;">
                            <div>
                                <div class="cq-row" style="gap: 0.45rem; flex-wrap: wrap; margin-bottom: 0.45rem;">
                                    <span class="cq-badge cq-badge-accent">${isBlog ? 'Blog' : 'Quiz'}</span>
                                    <span class="cq-badge">${CQ.escapeHTML(doc.language || 'General')}</span>
                                    ${isBlog ? `<span class="cq-badge">${CQ.escapeHTML(doc.topic || 'General')}</span>` : `<span class="cq-badge">${CQ.escapeHTML(doc.tier)} · ${CQ.escapeHTML(doc.difficulty)}</span>`}
                                    ${!isBlog && doc.promoteToGlobalPool ? '<span class="cq-badge cq-badge-warn">Promote to Global Pool</span>' : ''}
                                </div>
                                <h2 style="margin: 0 0 0.25rem; font-size: 1.2rem;">${CQ.escapeHTML(doc.title)}</h2>
                                <div class="cq-muted" style="font-size: 0.86rem;">
                                    Author: <a href="/u/${encodeURIComponent(username)}" style="color: var(--cq-accent); font-weight: 600;">${CQ.escapeHTML(displayName)} (@${CQ.escapeHTML(username)})</a>
                                    · Submitted ${CQ.escapeHTML(CQ.formatDate(doc.createdAt))}
                                </div>
                            </div>
                            <button
                                type="button"
                                class="cq-btn cq-btn-secondary cq-btn-sm"
                                data-recheck="${kind}:${CQ.escapeHTML(doc._id)}"
                            >
                                ${CQ.icon('refresh', { size: 'sm' })} Re-run Script
                            </button>
                        </div>

                        ${renderCheckTiles(doc.autoCheckReport, kind)}
                        ${isBlog ? renderBlogPreview(doc) : renderQuizPreview(doc)}

                        <div style="margin-top: 0.9rem; display: flex; flex-wrap: wrap; gap: 0.65rem; align-items: center;">
                            <input
                                type="text"
                                class="cq-input"
                                style="flex: 1 1 260px;"
                                data-note-input="${kind}:${CQ.escapeHTML(doc._id)}"
                                maxlength="500"
                                placeholder="Optional reviewer note (shown to author on feedback/rejection)..."
                            />
                            <button
                                type="button"
                                class="cq-btn cq-btn-primary cq-btn-sm"
                                data-decision="approve"
                                data-target="${kind}:${CQ.escapeHTML(doc._id)}"
                            >
                                ${CQ.icon('check', { size: 'sm' })} Approve &amp; Publish
                            </button>
                            <button
                                type="button"
                                class="cq-btn cq-btn-danger cq-btn-sm"
                                data-decision="reject"
                                data-target="${kind}:${CQ.escapeHTML(doc._id)}"
                            >
                                ${CQ.icon('x', { size: 'sm' })} Reject
                            </button>
                        </div>
                    </article>
                `;
            })
            .join('');

        CQ.highlightCode(listEl);

        listEl.querySelectorAll('[data-decision]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const [kind, id] = btn.dataset.target.split(':');
                const decision = btn.dataset.decision;
                handleDecision(kind, id, decision, btn);
            });
        });

        listEl.querySelectorAll('[data-recheck]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const [kind, id] = btn.dataset.recheck.split(':');
                handleRecheck(kind, id, btn);
            });
        });
    }

    async function handleDecision(kind, id, decision, triggerBtn) {
        if (decision === 'approve') {
            const ok = await CQ.confirm({
                title: `Approve & Publish ${kind === 'blog' ? 'Blog' : 'Quiz'}`,
                message: 'Approve this community submission and publish it live?',
                confirmText: 'Approve & Publish',
                variant: 'primary',
            });
            if (!ok) return;
        } else if (decision === 'reject') {
            const ok = await CQ.confirm({
                title: `Reject ${kind === 'blog' ? 'Blog' : 'Quiz'} Submission`,
                message: 'Are you sure you want to reject this community submission? The author will see your reviewer note.',
                confirmText: 'Reject Submission',
                variant: 'danger',
            });
            if (!ok) return;
        }

        const noteInput = document.querySelector(`[data-note-input="${kind}:${id}"]`);
        const note = noteInput ? noteInput.value.trim() : '';
        triggerBtn.disabled = true;

        try {
            const res = await CQ.api(`/api/admin/moderation/${encodeURIComponent(kind)}/${encodeURIComponent(id)}/decision`, {
                method: 'POST',
                body: { decision, note },
            });

            let msg = decision === 'approve' ? `${kind} approved & published!` : `${kind} rejected.`;
            if (res.reward && res.reward.xpAwarded) {
                msg += ` Author awarded +${res.reward.xpAwarded} XP.`;
            }
            if (res.promotedQuestions) {
                msg += ` Global Pool: ${res.promotedQuestions.inserted} inserted, ${res.promotedQuestions.skipped} skipped.`;
            }
            CQ.toast(msg, decision === 'approve' ? 'success' : 'info', 4500);
            await Promise.all([loadQueue(), loadStats(), refreshDataTables()]);
        } catch (err) {
            CQ.toast(err.message || 'Moderation action failed', 'error');
            triggerBtn.disabled = false;
        }
    }

    async function handleRecheck(kind, id, btn) {
        btn.disabled = true;
        try {
            const res = await CQ.api(`/api/admin/moderation/${encodeURIComponent(kind)}/${encodeURIComponent(id)}/recheck`, {
                method: 'POST',
            });
            const score = res.autoCheckReport ? res.autoCheckReport.score : '?';
            const passed = res.autoCheckReport ? res.autoCheckReport.passed : false;
            CQ.toast(
                passed ? `Re-check passed (score ${score}/100).` : `Re-check failed (score ${score}/100); moved to rejected_auto.`,
                passed ? 'success' : 'warn'
            );
            await loadQueue();
        } catch (err) {
            CQ.toast(err.message || 'Re-check failed', 'error');
            btn.disabled = false;
        }
    }

    async function loadQueue() {
        const listEl = document.getElementById('moderation-queue-list');
        listEl.innerHTML = '<div class="cq-empty">Loading moderation queue...</div>';
        try {
            const data = await CQ.api('/api/admin/moderation/queue');
            state.blogs = Array.isArray(data.blogs) ? data.blogs : [];
            state.quizzes = Array.isArray(data.quizzes) ? data.quizzes : [];
            renderQueue();
        } catch (err) {
            listEl.innerHTML = `<div class="cq-empty">${CQ.escapeHTML(err.message || 'Failed to load queue.')}</div>`;
            CQ.toast(err.message || 'Failed to load moderation queue', 'error');
        }
    }

    // =========================================================
    // POOL HEALTH STATS
    // =========================================================

    function renderPoolStats() {
        const summaryEl = document.getElementById('pool-summary-cards');
        const tableWrap = document.getElementById('pool-breakdown-table');
        const stats = state.stats;
        if (!stats || !summaryEl || !tableWrap) return;

        const byLangHtml = Object.entries(stats.byLanguage || {})
            .map(([k, v]) => `<span class="cq-pill">${CQ.escapeHTML(k)}: <strong>${Number(v)}</strong></span>`)
            .join(' ');
        const bySourceHtml = Object.entries(stats.bySource || {})
            .map(([k, v]) => `<span class="cq-pill">${CQ.escapeHTML(k)}: <strong>${Number(v)}</strong></span>`)
            .join(' ');
        const byStatusHtml = Object.entries(stats.byStatus || {})
            .map(([k, v]) => `<span class="cq-pill">${CQ.escapeHTML(k)}: <strong>${Number(v)}</strong></span>`)
            .join(' ');

        const pendingDrafts = Number(stats.pendingDrafts ?? stats.drafts?.pending ?? 0);

        summaryEl.innerHTML = `
            <div class="admin-stat-card">
                <div class="cq-muted" style="font-size: 0.78rem; font-weight: 700;">LIVE QUESTIONS</div>
                <div class="admin-stat-num">${Number(stats.total || 0)}</div>
                <div class="cq-muted" style="font-size: 0.8rem; margin-top: 0.25rem;">Pending AI Drafts: <strong>${pendingDrafts}</strong></div>
            </div>
            <div class="admin-stat-card">
                <div class="cq-muted" style="font-size: 0.78rem; font-weight: 700; margin-bottom: 0.45rem;">BY LANGUAGE</div>
                <div class="cq-row" style="gap: 0.35rem; flex-wrap: wrap;">${byLangHtml || '<span class="cq-muted">None</span>'}</div>
            </div>
            <div class="admin-stat-card">
                <div class="cq-muted" style="font-size: 0.78rem; font-weight: 700; margin-bottom: 0.45rem;">BY SOURCE</div>
                <div class="cq-row" style="gap: 0.35rem; flex-wrap: wrap;">${bySourceHtml || '<span class="cq-muted">None</span>'}</div>
            </div>
            <div class="admin-stat-card">
                <div class="cq-muted" style="font-size: 0.78rem; font-weight: 700; margin-bottom: 0.45rem;">BY STATUS</div>
                <div class="cq-row" style="gap: 0.35rem; flex-wrap: wrap;">${byStatusHtml || '<span class="cq-muted">None</span>'}</div>
            </div>
        `;

        const langFilter = document.getElementById('stats-lang-filter').value;
        const rows = (stats.breakdown || []).filter((r) => langFilter === 'All' || r.language === langFilter);

        if (!rows.length) {
            tableWrap.innerHTML = '<div class="cq-empty">No question stats match this filter.</div>';
            return;
        }

        tableWrap.innerHTML = `
            <table class="cq-table">
                <thead>
                    <tr>
                        <th>Language</th>
                        <th>Tier</th>
                        <th>Difficulty</th>
                        <th>Type</th>
                        <th>Source</th>
                        <th>Status</th>
                        <th>Count</th>
                    </tr>
                </thead>
                <tbody>
                    ${rows
                        .map(
                            (r) => `
                        <tr>
                            <td>${CQ.escapeHTML(r.language || '-')}</td>
                            <td>${CQ.escapeHTML(r.tier || '-')}</td>
                            <td>${CQ.escapeHTML(r.difficulty || '-')}</td>
                            <td>${typeBadge(r.type)}</td>
                            <td><span class="cq-badge">${CQ.escapeHTML(r.source || '-')}</span></td>
                            <td>${statusBadge(r.status)}</td>
                            <td><strong>${Number(r.count || 0)}</strong></td>
                        </tr>
                    `
                        )
                        .join('')}
                </tbody>
            </table>
        `;
    }

    async function loadStats() {
        const tableWrap = document.getElementById('pool-breakdown-table');
        if (tableWrap) tableWrap.innerHTML = '<div class="cq-empty">Loading question stats...</div>';
        try {
            state.stats = await CQ.api('/api/admin/questions/stats');
            const draftsCountEl = document.getElementById('drafts-tab-count');
            if (draftsCountEl) {
                const pendingDrafts = Number(state.stats?.pendingDrafts ?? state.stats?.drafts?.pending ?? 0);
                draftsCountEl.textContent = String(pendingDrafts);
            }
            renderPoolStats();
        } catch (err) {
            if (tableWrap) {
                tableWrap.innerHTML = `<div class="cq-empty">${CQ.escapeHTML(err.message || 'Failed to load stats.')}</div>`;
            }
        }
    }

    // =========================================================
    // SHARED QUESTION / DRAFT EDITOR MODAL (ALL 6 TYPES)
    // =========================================================

    function parseLineList(text) {
        return String(text || '')
            .split('\n')
            .map((l) => l.replace(/\r$/, ''))
            .filter((l) => l.trim().length > 0);
    }

    function openQuestionEditorModal({ mode = 'question', item = null, onSaved = null } = {}) {
        const isDraft = mode === 'draft';
        const isEdit = Boolean(item && (item._id || item.id));
        const record = item ? { ...item } : {
            type: 'MCQ',
            language: 'Python',
            tier: 'Basic',
            difficulty: 'Easy',
            topic: 'Fundamentals',
            story: '',
            question: '',
            codeBlock: '',
            options: ['', '', '', ''],
            correctIndex: 0,
            puzzleText: [],
            buggyLineIndex: 0,
            blankAnswer: '',
            acceptableAnswers: [],
            functionName: 'solve',
            starterCode: 'def solve(x):\n    return x\n',
            testCases: [{ input: [1], expected: 1, isHidden: false }],
            explanation: '',
            hint: '',
            status: isDraft ? 'pending_review' : 'published',
        };

        let codeEditor = null;
        let starterEditor = null;
        let testCasesState = Array.isArray(record.testCases) && record.testCases.length
            ? record.testCases.map((tc) => ({
                  input: tc.input,
                  expected: tc.expected,
                  isHidden: Boolean(tc.isHidden ?? tc.hidden),
              }))
            : [{ input: [1], expected: 1, isHidden: false }];

        const modalTitle = isDraft
            ? 'Preview & Edit Staged Draft'
            : isEdit
                ? 'Edit Question'
                : 'Create New Question';

        const footerButtons = [
            {
                label: 'Cancel',
                variant: 'secondary',
                onClick: (m) => m.close('cancel'),
            },
            {
                label: isDraft ? 'Save Draft Changes' : isEdit ? 'Save Changes' : 'Create Question',
                variant: isDraft ? 'secondary' : 'primary',
                onClick: async (m) => {
                    await submitModalForm(m, { approveAfterSave: false });
                },
            },
        ];

        if (isDraft && record.status !== 'approved') {
            footerButtons.push({
                label: 'Save & Approve to Pool',
                variant: 'primary',
                onClick: async (m) => {
                    await submitModalForm(m, { approveAfterSave: true });
                },
            });
        }

        const m = CQ.modal({
            title: modalTitle,
            subtitle: isEdit ? `ID: ${record._id || record.id}` : 'Configure metadata, prompt, and type-specific answer fields.',
            size: 'lg',
            content: `
                <form id="cq-q-editor-form" class="cq-stack" style="gap: 0.9rem;">
                    <div class="admin-form-grid">
                        <div class="cq-field" style="margin-bottom:0;">
                            <label class="cq-label" for="qe-type">Type</label>
                            <select id="qe-type" class="cq-select">
                                ${QUESTION_TYPES.map((t) => `<option value="${t}">${t}</option>`).join('')}
                            </select>
                        </div>
                        <div class="cq-field" style="margin-bottom:0;">
                            <label class="cq-label" for="qe-language">Language</label>
                            <select id="qe-language" class="cq-select">
                                ${LANGUAGES.map((l) => `<option value="${CQ.escapeHTML(l)}">${CQ.escapeHTML(l)}</option>`).join('')}
                            </select>
                        </div>
                        <div class="cq-field" style="margin-bottom:0;">
                            <label class="cq-label" for="qe-tier">Tier</label>
                            <select id="qe-tier" class="cq-select">
                                ${TIERS.map((t) => `<option value="${t}">${t}</option>`).join('')}
                            </select>
                        </div>
                        <div class="cq-field" style="margin-bottom:0;">
                            <label class="cq-label" for="qe-difficulty">Difficulty</label>
                            <select id="qe-difficulty" class="cq-select">
                                ${DIFFICULTIES.map((d) => `<option value="${d}">${d}</option>`).join('')}
                            </select>
                        </div>
                    </div>

                    <div class="cq-grid-2">
                        <div class="cq-field" style="margin-bottom:0;">
                            <label class="cq-label" for="qe-topic">Topic</label>
                            <input id="qe-topic" type="text" class="cq-input" value="${CQ.escapeHTML(record.topic || 'Fundamentals')}" required />
                        </div>
                        ${
                            !isDraft
                                ? `
                            <div class="cq-field" style="margin-bottom:0;">
                                <label class="cq-label" for="qe-status">Status</label>
                                <select id="qe-status" class="cq-select">
                                    <option value="published">published</option>
                                    <option value="pending_admin">pending_admin</option>
                                    <option value="rejected_admin">rejected_admin</option>
                                </select>
                            </div>`
                                : `
                            <div class="cq-field" style="margin-bottom:0;">
                                <label class="cq-label">Draft Status</label>
                                <div style="padding-top:0.45rem;">${statusBadge(record.status || 'pending_review')}</div>
                            </div>`
                        }
                    </div>

                    <div class="cq-field" style="margin-bottom:0;">
                        <label class="cq-label" for="qe-story">Story / Narrative Context</label>
                        <textarea id="qe-story" class="cq-textarea" style="min-height: 70px;" required>${CQ.escapeHTML(record.story || '')}</textarea>
                    </div>

                    <div class="cq-field" style="margin-bottom:0;">
                        <label class="cq-label" for="qe-question">Question / Challenge Prompt</label>
                        <textarea id="qe-question" class="cq-textarea" style="min-height: 76px;">${CQ.escapeHTML(record.question || '')}</textarea>
                    </div>

                    <!-- Shared Code Block Editor (MCQ, Promotional, FindTheBug, FillInBlank) -->
                    <div id="qe-codeblock-section">
                        <label class="cq-label" style="display:block; margin-bottom:0.35rem;">Code Snippet (optional for MCQ, required for FindTheBug)</label>
                        <div id="qe-codeblock-editor"></div>
                    </div>

                    <!-- Type-specific Sections -->
                    <div id="qe-section-mcq" class="cq-stack" style="gap: 0.65rem;" hidden>
                        <div class="cq-label">Options (4 choices) &amp; Correct Answer</div>
                        ${[0, 1, 2, 3]
                            .map((idx) => {
                                const opts = Array.isArray(record.options) ? record.options : [];
                                return `
                                    <div class="cq-row" style="gap:0.6rem; flex-wrap:nowrap;">
                                        <input type="radio" name="qe-correct-idx" value="${idx}" ${(record.correctIndex ?? 0) === idx ? 'checked' : ''} aria-label="Mark option ${idx + 1} correct" />
                                        <input type="text" class="cq-input" data-qe-opt="${idx}" placeholder="Option ${idx + 1}" value="${CQ.escapeHTML(opts[idx] || '')}" />
                                    </div>
                                `;
                            })
                            .join('')}
                    </div>

                    <div id="qe-section-puzzle" class="cq-field" style="margin-bottom:0;" hidden>
                        <label class="cq-label" for="qe-puzzle-lines">Puzzle Lines in Correct Order (one line per row, minimum 6 lines)</label>
                        <textarea id="qe-puzzle-lines" class="cq-textarea" style="min-height: 150px; font-family: var(--cq-mono);">${CQ.escapeHTML(Array.isArray(record.puzzleText) ? record.puzzleText.join('\n') : '')}</textarea>
                    </div>

                    <div id="qe-section-bug" class="cq-field" style="margin-bottom:0;" hidden>
                        <label class="cq-label" for="qe-bug-line">Buggy Line Number (1-based line index in Code Snippet)</label>
                        <input id="qe-bug-line" type="number" class="cq-input" min="1" value="${Number(record.buggyLineIndex ?? 0) + 1}" />
                    </div>

                    <div id="qe-section-blank" class="cq-grid-2" hidden>
                        <div class="cq-field" style="margin-bottom:0;">
                            <label class="cq-label" for="qe-blank-answer">Primary Blank Answer</label>
                            <input id="qe-blank-answer" type="text" class="cq-input" style="font-family:var(--cq-mono);" value="${CQ.escapeHTML(record.blankAnswer || '')}" />
                        </div>
                        <div class="cq-field" style="margin-bottom:0;">
                            <label class="cq-label" for="qe-blank-alt">Acceptable Alternatives (comma-separated)</label>
                            <input id="qe-blank-alt" type="text" class="cq-input" style="font-family:var(--cq-mono);" value="${CQ.escapeHTML(Array.isArray(record.acceptableAnswers) ? record.acceptableAnswers.join(', ') : '')}" />
                        </div>
                    </div>

                    <div id="qe-section-codechallenge" class="cq-stack" style="gap: 0.85rem;" hidden>
                        <div class="cq-field" style="margin-bottom:0;">
                            <label class="cq-label" for="qe-fn-name">Entry Function Name</label>
                            <input id="qe-fn-name" type="text" class="cq-input" style="font-family:var(--cq-mono);" value="${CQ.escapeHTML(record.functionName || 'solve')}" placeholder="e.g. twoSum" />
                        </div>
                        <div>
                            <label class="cq-label" style="display:block; margin-bottom:0.35rem;">Starter Code</label>
                            <div id="qe-starter-editor"></div>
                        </div>
                        <div>
                            <div class="cq-flex-between" style="margin-bottom:0.45rem;">
                                <label class="cq-label" style="margin:0;">Test Cases (Input JSON, Expected JSON, Hidden)</label>
                                <div class="cq-row" style="gap:0.4rem;">
                                    <button type="button" id="qe-tc-toggle-json" class="cq-btn cq-btn-ghost cq-btn-sm">Edit as JSON</button>
                                    <button type="button" id="qe-tc-add" class="cq-btn cq-btn-secondary cq-btn-sm">+ Add Test Case</button>
                                </div>
                            </div>
                            <div id="qe-tc-rows" class="cq-stack" style="gap:0.45rem;"></div>
                            <textarea id="qe-tc-json" class="cq-textarea hidden" style="min-height:130px; font-family:var(--cq-mono);"></textarea>
                        </div>
                    </div>

                    <div class="cq-grid-2">
                        <div class="cq-field" style="margin-bottom:0;">
                            <label class="cq-label" for="qe-explanation">Explanation</label>
                            <textarea id="qe-explanation" class="cq-textarea" style="min-height: 75px;">${CQ.escapeHTML(record.explanation || '')}</textarea>
                        </div>
                        <div class="cq-field" style="margin-bottom:0;">
                            <label class="cq-label" for="qe-hint">Hint</label>
                            <textarea id="qe-hint" class="cq-textarea" style="min-height: 75px;">${CQ.escapeHTML(record.hint || '')}</textarea>
                        </div>
                    </div>
                </form>
            `,
            footerButtons,
        });

        const typeSel = m.body.querySelector('#qe-type');
        const langSel = m.body.querySelector('#qe-language');
        const tierSel = m.body.querySelector('#qe-tier');
        const diffSel = m.body.querySelector('#qe-difficulty');
        const statusSel = m.body.querySelector('#qe-status');

        typeSel.value = record.type || 'MCQ';
        langSel.value = record.language || 'Python';
        tierSel.value = record.tier || 'Basic';
        diffSel.value = record.difficulty || 'Easy';
        if (statusSel) statusSel.value = record.status || 'published';

        codeEditor = CQ.createCodeEditor(m.body.querySelector('#qe-codeblock-editor'), {
            language: langSel.value,
            value: record.codeBlock || '',
            starterCode: record.codeBlock || '',
            minHeight: 150,
            maxHeight: 280,
            showReset: false,
            placeholder: '// Optional code snippet...',
        });

        starterEditor = CQ.createCodeEditor(m.body.querySelector('#qe-starter-editor'), {
            language: langSel.value,
            value: record.starterCode || '',
            starterCode: record.starterCode || '',
            minHeight: 160,
            maxHeight: 300,
            showReset: false,
            placeholder: 'def solve(...):',
        });

        langSel.addEventListener('change', () => {
            if (codeEditor) codeEditor.setLanguage(langSel.value);
            if (starterEditor) starterEditor.setLanguage(langSel.value);
        });

        let tcJsonMode = false;
        const tcRowsEl = m.body.querySelector('#qe-tc-rows');
        const tcJsonEl = m.body.querySelector('#qe-tc-json');
        const tcToggleBtn = m.body.querySelector('#qe-tc-toggle-json');
        const tcAddBtn = m.body.querySelector('#qe-tc-add');

        function serializeJsonField(val) {
            if (typeof val === 'string') return JSON.stringify(val);
            try {
                return JSON.stringify(val);
            } catch (_err) {
                return String(val ?? '');
            }
        }

        function parseJsonOrString(str) {
            const trimmed = String(str ?? '').trim();
            if (!trimmed) return '';
            if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
                try {
                    return JSON.parse(trimmed);
                } catch (_err) {
                    throw new Error(`Invalid JSON in test case field: ${trimmed.slice(0, 48)}`);
                }
            }
            try {
                return JSON.parse(trimmed);
            } catch (_err) {
                return trimmed;
            }
        }

        function syncTestCasesFromRows() {
            const rows = Array.from(tcRowsEl.querySelectorAll('.admin-testcase-row'));
            testCasesState = rows.map((row) => ({
                input: parseJsonOrString(row.querySelector('[data-tc-input]').value),
                expected: parseJsonOrString(row.querySelector('[data-tc-expected]').value),
                isHidden: Boolean(row.querySelector('[data-tc-hidden]').checked),
            }));
        }

        function renderTestCaseRows() {
            tcRowsEl.innerHTML = testCasesState
                .map(
                    (tc, idx) => `
                    <div class="admin-testcase-row" data-tc-idx="${idx}">
                        <input type="text" class="cq-input" data-tc-input placeholder='Input JSON e.g. [2, 3]' value="${CQ.escapeHTML(serializeJsonField(tc.input))}" style="font-family:var(--cq-mono); font-size:0.82rem;" />
                        <input type="text" class="cq-input" data-tc-expected placeholder='Expected JSON e.g. 5' value="${CQ.escapeHTML(serializeJsonField(tc.expected))}" style="font-family:var(--cq-mono); font-size:0.82rem;" />
                        <label class="cq-checkbox-chip">
                            <input type="checkbox" class="cq-check-input" data-tc-hidden ${tc.isHidden ? 'checked' : ''} />
                            <span>Hidden</span>
                        </label>
                        <button type="button" class="cq-btn cq-btn-ghost cq-btn-sm" data-tc-remove="${idx}" aria-label="Remove test case">${CQ.icon('x', { size: 'sm' })}</button>
                    </div>
                `
                )
                .join('');
            CQ.enhanceFields(tcRowsEl);

            tcRowsEl.querySelectorAll('[data-tc-remove]').forEach((btn) => {
                btn.addEventListener('click', () => {
                    syncTestCasesFromRows();
                    const idx = Number(btn.getAttribute('data-tc-remove'));
                    testCasesState.splice(idx, 1);
                    if (!testCasesState.length) {
                        testCasesState.push({ input: [], expected: null, isHidden: false });
                    }
                    renderTestCaseRows();
                });
            });
        }

        renderTestCaseRows();

        tcAddBtn.addEventListener('click', () => {
            if (tcJsonMode) {
                try {
                    const parsed = JSON.parse(tcJsonEl.value || '[]');
                    if (Array.isArray(parsed)) testCasesState = parsed;
                } catch (_err) {
                    CQ.toast('Fix JSON syntax before adding a row.', 'warn');
                    return;
                }
                tcJsonMode = false;
                tcJsonEl.classList.add('hidden');
                tcRowsEl.classList.remove('hidden');
                tcToggleBtn.textContent = 'Edit as JSON';
            } else {
                try {
                    syncTestCasesFromRows();
                } catch (err) {
                    CQ.toast(err.message || 'Fix invalid JSON in test case rows first.', 'warn');
                    return;
                }
            }
            testCasesState.push({ input: [], expected: null, isHidden: false });
            renderTestCaseRows();
        });

        tcToggleBtn.addEventListener('click', () => {
            if (!tcJsonMode) {
                try {
                    syncTestCasesFromRows();
                } catch (err) {
                    CQ.toast(err.message || 'Fix invalid JSON in test case rows first.', 'warn');
                    return;
                }
                tcJsonEl.value = JSON.stringify(testCasesState, null, 2);
                tcRowsEl.classList.add('hidden');
                tcJsonEl.classList.remove('hidden');
                tcToggleBtn.textContent = 'Edit as Rows';
                tcJsonMode = true;
            } else {
                try {
                    const parsed = JSON.parse(tcJsonEl.value || '[]');
                    if (!Array.isArray(parsed)) throw new Error('Test cases must be a JSON array.');
                    testCasesState = parsed.map((tc) => ({
                        input: tc.input,
                        expected: tc.expected,
                        isHidden: Boolean(tc.isHidden ?? tc.hidden),
                    }));
                    tcJsonEl.classList.add('hidden');
                    tcRowsEl.classList.remove('hidden');
                    tcToggleBtn.textContent = 'Edit as JSON';
                    tcJsonMode = false;
                    renderTestCaseRows();
                } catch (err) {
                    CQ.toast(err.message || 'Invalid test cases JSON', 'error');
                }
            }
        });

        function syncTypeSections() {
            const type = typeSel.value;
            m.body.querySelector('#qe-section-mcq').hidden = type !== 'MCQ' && type !== 'Promotional';
            m.body.querySelector('#qe-section-puzzle').hidden = type !== 'Puzzle';
            m.body.querySelector('#qe-section-bug').hidden = type !== 'FindTheBug';
            m.body.querySelector('#qe-section-blank').hidden = type !== 'FillInBlank';
            m.body.querySelector('#qe-section-codechallenge').hidden = type !== 'CodeChallenge';
            m.body.querySelector('#qe-codeblock-section').hidden = type === 'Puzzle' || type === 'CodeChallenge';
        }

        typeSel.addEventListener('change', syncTypeSections);
        syncTypeSections();

        function collectPayload() {
            const type = typeSel.value;
            const payload = {
                type,
                language: langSel.value,
                tier: tierSel.value,
                difficulty: diffSel.value,
                topic: m.body.querySelector('#qe-topic').value.trim() || 'Fundamentals',
                story: m.body.querySelector('#qe-story').value.trim(),
                question: m.body.querySelector('#qe-question').value.trim(),
                explanation: m.body.querySelector('#qe-explanation').value.trim(),
                hint: m.body.querySelector('#qe-hint').value.trim(),
            };

            if (!payload.story) {
                throw new Error('Story / context is required.');
            }
            if (['MCQ', 'Promotional', 'FindTheBug', 'FillInBlank', 'CodeChallenge'].includes(type) && !payload.question) {
                throw new Error('Question / Challenge Prompt is required.');
            }
            if (!isDraft && statusSel) {
                payload.status = statusSel.value;
            }

            if (type === 'MCQ' || type === 'Promotional') {
                const opts = [0, 1, 2, 3].map((idx) =>
                    m.body.querySelector(`[data-qe-opt="${idx}"]`).value.trim()
                );
                if (opts.some((o) => !o)) {
                    throw new Error('All 4 options are required for MCQ/Promotional questions.');
                }
                const checkedRadio = m.body.querySelector('input[name="qe-correct-idx"]:checked');
                payload.options = opts;
                payload.correctIndex = checkedRadio ? Number(checkedRadio.value) : 0;
                payload.codeBlock = codeEditor.getValue();
            } else if (type === 'Puzzle') {
                const lines = parseLineList(m.body.querySelector('#qe-puzzle-lines').value);
                if (lines.length < 6) {
                    throw new Error('Puzzle requires at least 6 code lines.');
                }
                payload.puzzleText = lines;
            } else if (type === 'FindTheBug') {
                const code = codeEditor.getValue();
                if (!code.trim()) throw new Error('Code Snippet is required for FindTheBug.');
                const lineNum = Number(m.body.querySelector('#qe-bug-line').value) || 1;
                const lineCount = code.split('\n').length;
                if (lineNum < 1 || lineNum > lineCount) {
                    throw new Error(`Buggy line number must be between 1 and ${lineCount}.`);
                }
                payload.codeBlock = code;
                payload.buggyLineIndex = lineNum - 1;
            } else if (type === 'FillInBlank') {
                const blankAnswer = m.body.querySelector('#qe-blank-answer').value.trim();
                if (!blankAnswer) throw new Error('Primary Blank Answer is required.');
                const altRaw = m.body.querySelector('#qe-blank-alt').value;
                payload.codeBlock = codeEditor.getValue();
                payload.blankAnswer = blankAnswer;
                payload.acceptableAnswers = altRaw
                    .split(',')
                    .map((s) => s.trim())
                    .filter(Boolean);
            } else if (type === 'CodeChallenge') {
                const fnName = m.body.querySelector('#qe-fn-name').value.trim();
                if (!fnName) throw new Error('Entry Function Name is required for CodeChallenge.');
                if (tcJsonMode) {
                    const parsed = JSON.parse(tcJsonEl.value || '[]');
                    if (!Array.isArray(parsed) || !parsed.length) {
                        throw new Error('At least one test case is required.');
                    }
                    testCasesState = parsed;
                } else {
                    syncTestCasesFromRows();
                }
                if (!testCasesState.length) {
                    throw new Error('At least one test case is required for CodeChallenge.');
                }
                payload.functionName = fnName;
                payload.starterCode = starterEditor.getValue();
                payload.testCases = testCasesState;
            }

            return payload;
        }

        async function submitModalForm(modalApi, { approveAfterSave = false } = {}) {
            let payload;
            try {
                payload = collectPayload();
            } catch (err) {
                CQ.toast(err.message || 'Please check form fields.', 'warn');
                return;
            }

            modalApi.setLoading(true);
            try {
                const id = record._id || record.id;
                if (isDraft) {
                    await CQ.api(`/api/admin/questions/drafts/${encodeURIComponent(id)}`, {
                        method: 'PUT',
                        body: payload,
                    });

                    if (approveAfterSave) {
                        await CQ.api(`/api/admin/questions/drafts/${encodeURIComponent(id)}/approve`, {
                            method: 'POST',
                            body: payload,
                        });
                        CQ.toast('Draft saved & approved into live Question pool!', 'success');
                    } else {
                        CQ.toast('Draft updated!', 'success');
                    }
                } else if (isEdit) {
                    await CQ.api(`/api/admin/questions/${encodeURIComponent(id)}`, {
                        method: 'PUT',
                        body: payload,
                    });
                    CQ.toast('Question updated!', 'success');
                } else {
                    await CQ.api('/api/admin/questions', {
                        method: 'POST',
                        body: payload,
                    });
                    CQ.toast('Question created!', 'success');
                }

                modalApi.close('saved');
                if (typeof onSaved === 'function') await onSaved();
            } catch (err) {
                CQ.toast(err.message || 'Failed to save.', 'error');
                modalApi.setLoading(false);
            }
        }
    }

    // =========================================================
    // TAB 2: AI GENERATOR & DRAFTS APPROVAL QUEUE
    // =========================================================

    function updateGenTopicSuggestions() {
        const lang = document.getElementById('gen-language').value;
        const topics = (CQ.TOPICS_BY_LANGUAGE && CQ.TOPICS_BY_LANGUAGE[lang]) || ['Fundamentals'];
        document.getElementById('gen-topic-suggestions').innerHTML = topics
            .map((t) => `<option value="${CQ.escapeHTML(t)}"></option>`)
            .join('');
    }

    async function handleGenerateBatch(e) {
        e.preventDefault();
        const btn = document.getElementById('gen-submit-btn');
        const box = document.getElementById('gen-result-box');

        const payload = {
            language: document.getElementById('gen-language').value,
            tier: document.getElementById('gen-tier').value,
            difficulty: document.getElementById('gen-difficulty').value,
            topic: document.getElementById('gen-topic').value.trim() || 'Fundamentals',
            type: document.getElementById('gen-type').value,
            count: Number(document.getElementById('gen-count').value) || 5,
        };

        btn.disabled = true;
        btn.textContent = 'Generating Drafts...';
        try {
            const res = await CQ.api('/api/admin/questions/generate', {
                method: 'POST',
                body: payload,
            });
            const result = res && res.result ? res.result : res || {};
            const staged = Number(result.staged ?? result.inserted ?? result.created ?? 0);
            const rejected = Number(result.rejected ?? 0);
            const duplicates = Number(result.duplicates ?? result.skippedDuplicates ?? 0);
            const rejectionReasons = Array.isArray(result.rejectionReasons) ? result.rejectionReasons : [];

            box.hidden = false;
            box.innerHTML = `
                <div class="cq-alert cq-alert-success">
                    <div class="cq-flex-between" style="flex-wrap:wrap; gap:0.5rem;">
                        <strong>${CQ.icon('sparkles', { size: 'sm' })} Draft Batch Staged</strong>
                        <div class="cq-row" style="gap:0.4rem;">
                            <span class="cq-badge cq-badge-success">${staged} staged</span>
                            ${duplicates ? `<span class="cq-badge cq-badge-warn">${duplicates} duplicates skipped</span>` : ''}
                            ${rejected ? `<span class="cq-badge cq-badge-danger">${rejected} rejected</span>` : ''}
                        </div>
                    </div>
                    ${typeof result.message === 'string' ? `<div style="margin-top:0.4rem; font-size:0.86rem;">${CQ.escapeHTML(result.message)}</div>` : ''}
                    ${rejectionReasons.length ? `<ul style="margin:0.45rem 0 0 1.2rem; font-size:0.84rem;">${rejectionReasons.map((r) => `<li>${CQ.escapeHTML(r)}</li>`).join('')}</ul>` : ''}
                </div>
            `;

            if (result.skipped) {
                CQ.toast(typeof result.skipped === 'string' ? result.skipped : 'AI generation skipped.', 'warn');
            } else if (result.error) {
                CQ.toast(typeof result.error === 'string' ? result.error : 'AI generation error.', 'error');
            } else {
                CQ.toast(`Staged ${staged} AI draft(s) for review!`, staged > 0 ? 'success' : 'warn');
            }

            await Promise.all([loadStats(), state.draftsTable?.reload(true)]);
        } catch (err) {
            const errData = err && err.data && typeof err.data === 'object' ? err.data : {};
            const nestedResult = errData.result && typeof errData.result === 'object' ? errData.result : {};
            const reasons = Array.isArray(errData.rejectionReasons)
                ? errData.rejectionReasons
                : Array.isArray(nestedResult.rejectionReasons)
                    ? nestedResult.rejectionReasons
                    : [];
            const primaryMsg = err?.message || nestedResult.error || nestedResult.skipped || 'Generation failed';
            const reasonsHtml = reasons.length
                ? `<ul style="margin:0.45rem 0 0 1.2rem; font-size:0.84rem;">${reasons.map((r) => `<li>${CQ.escapeHTML(r)}</li>`).join('')}</ul>`
                : '';

            box.hidden = false;
            box.innerHTML = `<div class="cq-alert cq-alert-danger"><strong>${CQ.escapeHTML(primaryMsg)}</strong>${reasonsHtml}</div>`;
            CQ.toast(reasons.length ? `${primaryMsg} (${reasons[0]})` : primaryMsg, 'error');
        } finally {
            btn.disabled = false;
            btn.innerHTML = `${CQ.icon('sparkles', { size: 'sm' })} Generate Drafts`;
        }
    }

    async function approveDraft(id) {
        await CQ.api(`/api/admin/questions/drafts/${encodeURIComponent(id)}/approve`, {
            method: 'POST',
        });
    }

    async function rejectDraft(id) {
        await CQ.api(`/api/admin/questions/drafts/${encodeURIComponent(id)}/reject`, {
            method: 'POST',
        });
    }

    function initDraftsTable() {
        const mount = document.getElementById('drafts-datatable');
        if (!mount) return;

        state.draftsTable = CQ.createDataTable(mount, {
            searchPlaceholder: 'Search staged drafts by prompt, topic...',
            selectable: true,
            pageSize: 12,
            defaultSort: { key: 'createdAt', dir: 'desc' },
            emptyText: 'No AI staged drafts match the current filters.',
            filters: [
                { key: 'language', label: 'Language', options: ['All', ...LANGUAGES] },
                { key: 'type', label: 'Type', options: ['All', ...QUESTION_TYPES] },
                { key: 'tier', label: 'Tier', options: ['All', ...TIERS] },
                {
                    key: 'status',
                    label: 'Status',
                    defaultValue: 'pending_review',
                    options: [
                        { value: 'All', label: 'All Statuses' },
                        { value: 'pending_review', label: 'Pending Review' },
                        { value: 'approved', label: 'Approved' },
                        { value: 'rejected', label: 'Rejected' },
                    ],
                },
            ],
            toolbarActions: [
                {
                    label: 'Refresh',
                    variant: 'secondary',
                    onClick: (tbl) => tbl.reload(false),
                },
            ],
            bulkActions: [
                {
                    label: 'Approve Selected',
                    variant: 'primary',
                    onClick: async (ids, _rows, tbl) => {
                        if (!ids.length) return;
                        const confirmed = await CQ.confirm({
                            title: 'Approve Selected Drafts',
                            message: `Publish ${ids.length} selected AI draft(s) into the live Question pool?`,
                            confirmText: `Approve ${ids.length} Draft(s)`,
                            variant: 'primary',
                        });
                        if (!confirmed) return;
                        try {
                            const res = await CQ.api('/api/admin/questions/drafts/bulk-approve', {
                                method: 'POST',
                                body: { ids },
                            });
                            const approved = Number(res?.approved ?? 0);
                            const skipped = Number(res?.skipped ?? 0);
                            const msg = skipped
                                ? `Approved ${approved} draft(s) into Question pool (${skipped} skipped).`
                                : `Approved ${approved}/${ids.length} draft(s) into Question pool.`;
                            CQ.toast(msg, approved ? 'success' : 'warn');
                            tbl.clearSelection();
                            await Promise.all([tbl.reload(false), state.questionsTable?.reload(false), loadStats()]);
                        } catch (err) {
                            CQ.toast(err.message || 'Bulk approval failed', 'error');
                        }
                    },
                },
                {
                    label: 'Reject Selected',
                    variant: 'danger',
                    onClick: async (ids, _rows, tbl) => {
                        if (!ids.length) return;
                        const confirmed = await CQ.confirm({
                            title: 'Reject Selected Drafts',
                            message: `Reject ${ids.length} selected AI draft(s)? They will not be added to the Question pool.`,
                            confirmText: `Reject ${ids.length} Draft(s)`,
                            variant: 'danger',
                        });
                        if (!confirmed) return;
                        try {
                            const res = await CQ.api('/api/admin/questions/drafts/bulk-reject', {
                                method: 'POST',
                                body: { ids },
                            });
                            const rejected = Number(res?.rejected ?? 0);
                            CQ.toast(`Rejected ${rejected}/${ids.length} draft(s).`, 'info');
                            tbl.clearSelection();
                            await Promise.all([tbl.reload(false), loadStats()]);
                        } catch (err) {
                            CQ.toast(err.message || 'Bulk reject failed', 'error');
                        }
                    },
                },
            ],
            fetcher: async ({ page, limit, q, filters, sortBy, sortDir }) => {
                const qs = buildQueryString({
                    page,
                    limit,
                    q,
                    language: filters.language,
                    type: filters.type,
                    tier: filters.tier,
                    status: filters.status === 'All' ? 'all' : filters.status,
                    sortBy,
                    sortDir,
                });
                const res = await CQ.api(`/api/admin/questions/drafts${qs ? `?${qs}` : ''}`);
                const countBadge = document.getElementById('drafts-tab-count');
                if (countBadge) {
                    const total = res?.pendingCount ?? res?.total ?? (Array.isArray(res) ? res.length : 0);
                    countBadge.textContent = String(total);
                }
                return res;
            },
            columns: [
                {
                    key: 'question',
                    label: 'Challenge',
                    render: (row) => `
                        <div class="admin-q-title">${CQ.escapeHTML(row.question || row.story || '(Untitled Draft)')}</div>
                        <div class="cq-muted" style="font-size:0.78rem;">${CQ.escapeHTML(row.topic || 'Fundamentals')}</div>
                    `,
                },
                { key: 'language', label: 'Language', sortable: true },
                {
                    key: 'type',
                    label: 'Type',
                    sortable: true,
                    render: (row) => typeBadge(row.type),
                },
                {
                    key: 'tier',
                    label: 'Tier / Diff',
                    sortable: true,
                    render: (row) => `${CQ.escapeHTML(row.tier || '-')} · ${CQ.escapeHTML(row.difficulty || '-')}`,
                },
                {
                    key: 'status',
                    label: 'Status',
                    render: (row) => statusBadge(row.status || 'pending_review'),
                },
                {
                    key: 'createdAt',
                    label: 'Staged',
                    sortable: true,
                    render: (row) => CQ.escapeHTML(CQ.formatDate(row.createdAt) || '—'),
                },
            ],
            actions: (row, tbl) => {
                const isPending = !row.status || row.status === 'pending_review';
                const list = [
                    {
                        label: 'Preview / Edit',
                        variant: 'secondary',
                        onClick: () => {
                            openQuestionEditorModal({
                                mode: 'draft',
                                item: row,
                                onSaved: async () => {
                                    await Promise.all([tbl.reload(false), state.questionsTable?.reload(false), loadStats()]);
                                },
                            });
                        },
                    },
                ];
                if (isPending) {
                    list.push({
                        label: 'Approve',
                        variant: 'primary',
                        onClick: async (r, _t, btn) => {
                            btn.disabled = true;
                            try {
                                await approveDraft(r._id || r.id);
                                CQ.toast('Draft approved & added to Question pool!', 'success');
                                await Promise.all([tbl.reload(false), state.questionsTable?.reload(false), loadStats()]);
                            } catch (err) {
                                CQ.toast(err.message || 'Approval failed', 'error');
                                btn.disabled = false;
                            }
                        },
                    });
                    list.push({
                        label: 'Reject',
                        variant: 'danger',
                        onClick: async (r, _t, btn) => {
                            const ok = await CQ.confirm({
                                title: 'Reject Draft',
                                message: 'Reject this staged AI question draft?',
                                confirmText: 'Reject Draft',
                                variant: 'danger',
                            });
                            if (!ok) return;
                            btn.disabled = true;
                            try {
                                await rejectDraft(r._id || r.id);
                                CQ.toast('Draft rejected.', 'info');
                                await Promise.all([tbl.reload(false), loadStats()]);
                            } catch (err) {
                                CQ.toast(err.message || 'Reject failed', 'error');
                                btn.disabled = false;
                            }
                        },
                    });
                }
                return list;
            },
        });
    }

    // =========================================================
    // TAB 3: QUESTIONS DATABASE (FULL CRUD)
    // =========================================================

    function initQuestionsTable() {
        const mount = document.getElementById('questions-datatable');
        if (!mount) return;

        state.questionsTable = CQ.createDataTable(mount, {
            searchPlaceholder: 'Search questions by prompt, topic, or story...',
            pageSize: 15,
            defaultSort: { key: 'createdAt', dir: 'desc' },
            emptyText: 'No questions found matching your filters.',
            filters: [
                { key: 'language', label: 'Language', options: ['All', ...LANGUAGES] },
                { key: 'tier', label: 'Tier', options: ['All', ...TIERS] },
                { key: 'difficulty', label: 'Difficulty', options: ['All', ...DIFFICULTIES] },
                { key: 'type', label: 'Type', options: ['All', ...QUESTION_TYPES] },
                { key: 'source', label: 'Source', options: ['All', 'seed', 'ai', 'community'] },
                {
                    key: 'status',
                    label: 'Status',
                    options: ['All', 'published', 'pending_admin', 'rejected_admin'],
                },
            ],
            toolbarActions: [
                {
                    label: 'Refresh',
                    variant: 'secondary',
                    onClick: (tbl) => tbl.reload(false),
                },
                {
                    label: '+ New Question',
                    variant: 'primary',
                    onClick: (tbl) => {
                        openQuestionEditorModal({
                            mode: 'question',
                            item: null,
                            onSaved: async () => {
                                await Promise.all([tbl.reload(true), loadStats()]);
                            },
                        });
                    },
                },
            ],
            fetcher: async ({ page, limit, q, filters, sortBy, sortDir }) => {
                const qs = buildQueryString({
                    page,
                    limit,
                    q,
                    language: filters.language,
                    tier: filters.tier,
                    difficulty: filters.difficulty,
                    type: filters.type,
                    source: filters.source,
                    status: filters.status === 'All' ? 'all' : filters.status,
                    sortBy,
                    sortDir,
                });
                return CQ.api(`/api/admin/questions${qs ? `?${qs}` : ''}`);
            },
            columns: [
                {
                    key: 'question',
                    label: 'Question',
                    render: (row) => `
                        <div class="admin-q-title">${CQ.escapeHTML(row.question || row.story || '(Untitled)')}</div>
                        <div class="cq-muted" style="font-size:0.78rem;">${CQ.escapeHTML(row.topic || 'Fundamentals')}</div>
                    `,
                },
                { key: 'language', label: 'Language', sortable: true },
                {
                    key: 'type',
                    label: 'Type',
                    sortable: true,
                    render: (row) => typeBadge(row.type),
                },
                {
                    key: 'tier',
                    label: 'Tier / Diff',
                    sortable: true,
                    render: (row) => `${CQ.escapeHTML(row.tier || '-')} · ${CQ.escapeHTML(row.difficulty || '-')}`,
                },
                {
                    key: 'source',
                    label: 'Source',
                    render: (row) => `<span class="cq-badge">${CQ.escapeHTML(row.source || 'seed')}</span>`,
                },
                {
                    key: 'status',
                    label: 'Status',
                    render: (row) => statusBadge(row.status || 'published'),
                },
            ],
            actions: (row, tbl) => [
                {
                    label: 'Edit',
                    variant: 'secondary',
                    onClick: () => {
                        openQuestionEditorModal({
                            mode: 'question',
                            item: row,
                            onSaved: async () => {
                                await Promise.all([tbl.reload(false), loadStats()]);
                            },
                        });
                    },
                },
                {
                    label: 'Delete',
                    variant: 'danger',
                    onClick: async (r, _t, btn) => {
                        const ok = await CQ.confirm({
                            title: 'Delete Question',
                            message: `Permanently delete this ${r.type || ''} question (${r.language || ''})? This cannot be undone.`,
                            confirmText: 'Delete Question',
                            variant: 'danger',
                        });
                        if (!ok) return;
                        btn.disabled = true;
                        try {
                            await CQ.api(`/api/admin/questions/${encodeURIComponent(r._id || r.id)}`, {
                                method: 'DELETE',
                            });
                            CQ.toast('Question deleted.', 'info');
                            await Promise.all([tbl.reload(false), loadStats()]);
                        } catch (err) {
                            CQ.toast(err.message || 'Delete failed', 'error');
                            btn.disabled = false;
                        }
                    },
                },
            ],
        });
    }

    async function refreshDataTables() {
        await Promise.all([
            state.draftsTable ? state.draftsTable.reload(false) : Promise.resolve(),
            state.questionsTable ? state.questionsTable.reload(false) : Promise.resolve(),
        ]);
    }

    function switchPanel(panel) {
        state.activePanel = panel;
        document.querySelectorAll('#admin-tabs .cq-tab').forEach((t) => {
            const active = t.dataset.panel === panel;
            t.classList.toggle('active', active);
            t.setAttribute('aria-selected', active ? 'true' : 'false');
        });

        document.getElementById('panel-queue').hidden = panel !== 'queue';
        document.getElementById('panel-ai').hidden = panel !== 'ai';
        document.getElementById('panel-questions').hidden = panel !== 'questions';
        document.getElementById('pool-health-section').hidden = panel === 'queue';

        if (panel !== 'queue' && !state.stats) {
            loadStats();
        }
        if (panel === 'ai' && !state.draftsTable) {
            initDraftsTable();
        }
        if (panel === 'questions' && !state.questionsTable) {
            initQuestionsTable();
        }
        state.inPageNav?.refresh();
    }

    document.addEventListener('DOMContentLoaded', async () => {
        const { user } = await CQ.initShell({
            activeNav: 'admin',
            requireAuth: true,
            requireAdmin: true,
        });
        if (!user || user.role !== 'admin') return;

        document.querySelectorAll('#admin-tabs .cq-tab').forEach((btn) => {
            btn.addEventListener('click', () => {
                switchPanel(btn.dataset.panel || 'queue');
            });
        });

        document.querySelectorAll('[data-queue-filter]').forEach((btn) => {
            btn.addEventListener('click', () => {
                state.queueFilter = btn.dataset.queueFilter;
                document.querySelectorAll('[data-queue-filter]').forEach((b) => {
                    const active = b === btn;
                    b.classList.toggle('is-active', active);
                    b.classList.toggle('cq-btn-secondary', active);
                    b.classList.toggle('cq-btn-ghost', !active);
                });
                renderQueue();
            });
        });

        document.getElementById('refresh-queue-btn').addEventListener('click', loadQueue);
        document.getElementById('refresh-stats-btn').addEventListener('click', loadStats);
        document.getElementById('stats-lang-filter').addEventListener('change', renderPoolStats);
        document.getElementById('gen-language').addEventListener('change', updateGenTopicSuggestions);
        document.getElementById('ai-generate-form').addEventListener('submit', handleGenerateBatch);

        updateGenTopicSuggestions();
        state.inPageNav = CQ.initInPageNav([
            { id: 'admin-workspace-tabs', label: 'Workspace', icon: 'shield' },
            { id: 'panel-queue', label: 'Moderation', icon: 'list' },
            { id: 'pool-health-section', label: 'Pool Health', icon: 'bar-chart' },
            { id: 'ai-generate-card', label: 'AI Generator', icon: 'sparkles' },
            { id: 'ai-drafts-card', label: 'AI Drafts', icon: 'edit' },
            { id: 'panel-questions', label: 'Questions DB', icon: 'database' },
        ]);
        await Promise.all([loadQueue(), loadStats()]);
        state.inPageNav?.refresh();
    });
})();
