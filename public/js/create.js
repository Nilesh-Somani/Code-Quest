(function () {
    'use strict';

    const CODE_FENCE_BY_LANG = {
        Python: 'python',
        Java: 'java',
        'C/C++': 'cpp',
        Web: 'html',
        'JavaScript/TypeScript': 'javascript',
        SQL: 'sql',
        General: 'javascript',
    };

    const state = {
        activeTab: 'blog',
        editingBlogId: null,
        editingQuizId: null,
        quizQuestions: [],
        myBlogs: [],
        myQuizzes: [],
        previewVisible: false,
        inPageNav: null,
        savedBlogSnapshot: null,
        savedQuizSnapshot: null,
    };

    function getBlogFormSnapshot() {
        return JSON.stringify({
            title: document.getElementById('blog-title')?.value || '',
            language: document.getElementById('blog-language')?.value || 'General',
            topic: document.getElementById('blog-topic')?.value || '',
            tags: document.getElementById('blog-tags')?.value || '',
            summary: document.getElementById('blog-summary')?.value || '',
            linkedQid: document.getElementById('blog-linked-qid')?.value || '',
            markdown: document.getElementById('blog-markdown')?.value || '',
        });
    }

    function getQuizFormSnapshot() {
        return JSON.stringify({
            title: document.getElementById('quiz-title')?.value || '',
            language: document.getElementById('quiz-language')?.value || 'Python',
            tier: document.getElementById('quiz-tier')?.value || 'Basic',
            difficulty: document.getElementById('quiz-difficulty')?.value || 'Easy',
            tags: document.getElementById('quiz-tags')?.value || '',
            description: document.getElementById('quiz-description')?.value || '',
            promote: Boolean(document.getElementById('quiz-promote')?.checked),
            questions: state.quizQuestions,
        });
    }

    function markBlogClean() {
        state.savedBlogSnapshot = getBlogFormSnapshot();
    }

    function markQuizClean() {
        state.savedQuizSnapshot = getQuizFormSnapshot();
    }

    function isBlogDirty() {
        return state.savedBlogSnapshot !== null && getBlogFormSnapshot() !== state.savedBlogSnapshot;
    }

    function isQuizDirty() {
        return state.savedQuizSnapshot !== null && getQuizFormSnapshot() !== state.savedQuizSnapshot;
    }

    function createDefaultQuestion(type) {
        if (type === 'FindTheBug') {
            return {
                type: 'FindTheBug',
                prompt: '',
                codeBlock: 'def add(a, b):\n    return a - b',
                buggyLineIndex: 1,
                explanation: '',
            };
        }
        if (type === 'FillInBlank') {
            return {
                type: 'FillInBlank',
                prompt: 'Complete the expression: ___',
                codeBlock: '',
                blankAnswer: '',
                acceptableAnswers: [],
                explanation: '',
            };
        }
        return {
            type: 'MCQ',
            prompt: '',
            codeBlock: '',
            options: ['', '', '', ''],
            correctIndex: 0,
            explanation: '',
        };
    }

    function statusBadge(status) {
        if (status === 'published') return '<span class="cq-badge cq-badge-success">published</span>';
        if (status === 'pending_admin' || status === 'pending_script') {
            return `<span class="cq-badge cq-badge-warn">${CQ.escapeHTML(status)}</span>`;
        }
        return `<span class="cq-badge cq-badge-danger">${CQ.escapeHTML(status || 'rejected')}</span>`;
    }

    function renderAutoCheckReport(report, labelPrefix) {
        if (!report || typeof report !== 'object') {
            return '<div class="report-box">No Stage 1 auto-check report recorded yet.</div>';
        }
        const checks = report.checks || {};
        const checkKeys = Object.keys(checks);
        const passedBadge = report.passed
            ? '<span class="cq-badge cq-badge-success">Stage 1 Passed</span>'
            : '<span class="cq-badge cq-badge-danger">Stage 1 Rejected</span>';

        const listHtml = checkKeys
            .map((key) => {
                const item = checks[key] || {};
                const ok = item.passed !== false;
                const skipped = key === 'ai' && item.checked === false;
                const statusIcon = skipped ? CQ.icon('minus', { size: 'sm' }) : ok ? CQ.icon('check', { size: 'sm' }) : CQ.icon('x', { size: 'sm' });
                const reasons = Array.isArray(item.reasons) ? item.reasons : [];
                const extraNote = item.note ? `<div>${CQ.escapeHTML(item.note)}</div>` : '';
                const extraSim =
                    key === 'duplicate' && typeof item.maxSimilarity === 'number'
                        ? `<span class="cq-muted"> (max similarity: ${item.maxSimilarity})</span>`
                        : '';
                return `
                    <li class="report-check-item">
                        <div><strong>${statusIcon} ${CQ.escapeHTML(key.toUpperCase())}</strong>${extraSim}</div>
                        ${reasons.length ? `<ul style="margin: 0.3rem 0 0 1.2rem;">${reasons.map((r) => `<li>${CQ.escapeHTML(r)}</li>`).join('')}</ul>` : ''}
                        ${extraNote}
                    </li>
                `;
            })
            .join('');

        return `
            <div class="report-box">
                <div class="cq-flex-between" style="flex-wrap: wrap; gap: 0.5rem;">
                    <div class="cq-row" style="gap: 0.5rem; align-items: center;">
                        ${labelPrefix ? `<strong>${CQ.escapeHTML(labelPrefix)}</strong>` : ''}
                        ${passedBadge}
                    </div>
                    <span class="cq-pill">Auto-Check Score: ${Number(report.score ?? 0)} / 100</span>
                </div>
                <ul class="report-check-list">${listHtml}</ul>
            </div>
        `;
    }

    function sanitizePreviewHtml(rawHtml) {
        const template = document.createElement('template');
        template.innerHTML = rawHtml;
        const blocked = template.content.querySelectorAll(
            'script, iframe, object, embed, style, form, svg, math, applet, base, meta, link, template'
        );
        blocked.forEach((el) => el.remove());
        template.content.querySelectorAll('*').forEach((el) => {
            Array.from(el.attributes).forEach((attr) => {
                const name = attr.name.toLowerCase();
                const val = String(attr.value || '')
                    .replace(/[\u0000-\u001f\u007f]+/g, '')
                    .trim()
                    .toLowerCase();
                if (
                    name.startsWith('on') ||
                    ((name === 'href' || name === 'src' || name === 'action' || name === 'formaction') &&
                        (val.startsWith('javascript:') || val.startsWith('vbscript:') || val.startsWith('data:text/html')))
                ) {
                    el.removeAttribute(attr.name);
                }
            });
        });
        return template.innerHTML;
    }

    function updateMarkdownPreview() {
        const box = document.getElementById('blog-preview-box');
        const content = document.getElementById('blog-preview-content');
        const split = document.getElementById('blog-editor-split');
        const toggleBtn = document.getElementById('toggle-preview-btn');
        const mdEl = document.getElementById('blog-markdown');
        const md = mdEl ? mdEl.value || '' : '';

        if (split) {
            split.classList.toggle('is-preview-open', Boolean(state.previewVisible));
        }
        if (toggleBtn) {
            toggleBtn.classList.toggle('is-active', Boolean(state.previewVisible));
        }
        if (!box || !content) return;

        if (!state.previewVisible) {
            box.hidden = true;
            return;
        }
        box.hidden = false;
        const parseMd = window.marked && (window.marked.parse || (window.marked.marked && window.marked.marked.parse));
        if (typeof parseMd === 'function') {
            content.innerHTML = sanitizePreviewHtml(parseMd(md));
        } else {
            content.innerHTML = `<pre style="white-space: pre-wrap;">${CQ.escapeHTML(md)}</pre>`;
        }
        CQ.highlightCode(content);
    }

    function applyMarkdownAction(textarea, action, langSelect, charHint) {
        if (!textarea || !action) return;
        const value = textarea.value || '';
        const start = typeof textarea.selectionStart === 'number' ? textarea.selectionStart : value.length;
        const end = typeof textarea.selectionEnd === 'number' ? textarea.selectionEnd : value.length;
        const selected = value.slice(start, end);

        let nextValue = value;
        let selStart = start;
        let selEnd = end;

        if (action === 'bold') {
            const inner = selected || 'bold text';
            const inserted = `**${inner}**`;
            nextValue = value.slice(0, start) + inserted + value.slice(end);
            selStart = start + 2;
            selEnd = selStart + inner.length;
        } else if (action === 'italic') {
            const inner = selected || 'italic text';
            const inserted = `*${inner}*`;
            nextValue = value.slice(0, start) + inserted + value.slice(end);
            selStart = start + 1;
            selEnd = selStart + inner.length;
        } else if (action === 'code') {
            const inner = selected || 'inlineCode';
            const inserted = `\`${inner}\``;
            nextValue = value.slice(0, start) + inserted + value.slice(end);
            selStart = start + 1;
            selEnd = selStart + inner.length;
        } else if (action === 'link') {
            const inner = selected || 'text';
            const inserted = `[${inner}](https://example.com)`;
            nextValue = value.slice(0, start) + inserted + value.slice(end);
            if (selected) {
                selStart = start + 1 + inner.length + 2;
                selEnd = selStart + 'https://example.com'.length;
            } else {
                selStart = start + 1;
                selEnd = selStart + inner.length;
            }
        } else if (action === 'heading') {
            const lineStart = value.lastIndexOf('\n', start - 1) + 1;
            if (selected && selected.includes('\n')) {
                const effectiveEnd = end > start && value[end - 1] === '\n' ? end - 1 : end;
                const rawLineEnd = value.indexOf('\n', effectiveEnd);
                const blockEnd = rawLineEnd === -1 ? value.length : rawLineEnd;
                const block = value.slice(lineStart, blockEnd);
                const prefixed = block
                    .split('\n')
                    .map((line) => (line.startsWith('## ') ? line : `## ${line}`))
                    .join('\n');
                nextValue = value.slice(0, lineStart) + prefixed + value.slice(blockEnd);
                selStart = lineStart;
                selEnd = lineStart + prefixed.length;
            } else {
                nextValue = value.slice(0, lineStart) + '## ' + value.slice(lineStart);
                selStart = start + 3;
                selEnd = end + 3;
            }
        } else if (action === 'list') {
            const lineStart = value.lastIndexOf('\n', start - 1) + 1;
            const effectiveEnd = end > start && value[end - 1] === '\n' ? end - 1 : end;
            const rawLineEnd = value.indexOf('\n', effectiveEnd);
            const blockEnd = rawLineEnd === -1 ? value.length : rawLineEnd;
            const block = value.slice(lineStart, blockEnd);
            const prefixed = block
                .split('\n')
                .map((line) => (line.startsWith('- ') ? line : `- ${line}`))
                .join('\n');
            nextValue = value.slice(0, lineStart) + prefixed + value.slice(blockEnd);
            selStart = lineStart;
            selEnd = lineStart + prefixed.length;
        } else if (action === 'codeblock') {
            const fenceLang = CODE_FENCE_BY_LANG[langSelect ? langSelect.value : 'General'] || 'javascript';
            const bodyText = selected || '// Example code';
            const prefixNewline = start > 0 && value[start - 1] !== '\n' ? '\n' : '';
            const suffixNewline = end < value.length && value[end] !== '\n' ? '\n' : '';
            const inserted = `${prefixNewline}\`\`\`${fenceLang}\n${bodyText}\n\`\`\`${suffixNewline}`;
            nextValue = value.slice(0, start) + inserted + value.slice(end);
            selStart = start + prefixNewline.length + 3 + fenceLang.length + 1;
            selEnd = selStart + bodyText.length;
        } else {
            return;
        }

        textarea.value = nextValue;
        textarea.focus();
        if (typeof textarea.setSelectionRange === 'function') {
            textarea.setSelectionRange(selStart, selEnd);
        }
        if (charHint) {
            charHint.textContent = `${textarea.value.length} chars`;
        }
        if (state.previewVisible) {
            updateMarkdownPreview();
        }
    }

    function updateTopicSuggestions() {
        const lang = document.getElementById('blog-language').value;
        const datalist = document.getElementById('blog-topic-suggestions');
        const topics = (CQ.TOPICS_BY_LANGUAGE && CQ.TOPICS_BY_LANGUAGE[lang]) || ['General', 'Fundamentals', 'Algorithms', 'Debugging'];
        datalist.innerHTML = topics.map((t) => `<option value="${CQ.escapeHTML(t)}"></option>`).join('');
    }

    function safeDecode(value) {
        try {
            return decodeURIComponent(value);
        } catch (_err) {
            return value;
        }
    }

    function syncCreateUrl(tabName = state.activeTab) {
        let nextUrl = `/create/${encodeURIComponent(tabName)}`;
        if (tabName === 'blog' && state.editingBlogId) {
            nextUrl = `/create/edit-blog/${encodeURIComponent(state.editingBlogId)}`;
        } else if (tabName === 'quiz' && state.editingQuizId) {
            nextUrl = `/create/edit-quiz/${encodeURIComponent(state.editingQuizId)}`;
        }
        const currentUrl = `${window.location.pathname}${window.location.search}`;
        if (nextUrl !== currentUrl) {
            window.history.replaceState(null, '', nextUrl);
        }
    }

    async function switchTab(tabName, { skipDirtyCheck = false, syncUrl = true } = {}) {
        if (!skipDirtyCheck && tabName !== state.activeTab) {
            if (state.activeTab === 'blog' && isBlogDirty()) {
                const ok = await CQ.confirm({
                    title: 'Discard Unsaved Blog Changes?',
                    message: 'You have unsaved changes in the blog editor. Switching tabs will discard them.',
                    confirmText: 'Discard & Switch',
                    variant: 'danger',
                });
                if (!ok) return false;
                setBlogEditMode(null, { skipTabSwitch: true, syncUrl: false });
            } else if (state.activeTab === 'quiz' && isQuizDirty()) {
                const ok = await CQ.confirm({
                    title: 'Discard Unsaved Quiz Changes?',
                    message: 'You have unsaved changes in the quiz builder. Switching tabs will discard them.',
                    confirmText: 'Discard & Switch',
                    variant: 'danger',
                });
                if (!ok) return false;
                setQuizEditMode(null, { skipTabSwitch: true, syncUrl: false });
            }
        }

        state.activeTab = tabName;
        document.querySelectorAll('#studio-tabs .cq-tab').forEach((btn) => {
            const active = btn.dataset.tab === tabName;
            btn.classList.toggle('active', active);
            btn.setAttribute('aria-selected', active ? 'true' : 'false');
        });
        document.getElementById('tab-blog').hidden = tabName !== 'blog';
        document.getElementById('tab-quiz').hidden = tabName !== 'quiz';
        document.getElementById('tab-submissions').hidden = tabName !== 'submissions';

        if (syncUrl) {
            syncCreateUrl(tabName);
        }
        if (tabName === 'submissions') {
            loadSubmissions();
        }
        state.inPageNav?.refresh();
        return true;
    }

    function setBlogEditMode(blog, { skipTabSwitch = false, syncUrl = true } = {}) {
        state.editingBlogId = blog ? blog._id : null;
        const banner = document.getElementById('blog-edit-banner');
        const submitBtn = document.getElementById('blog-submit-btn');
        const resultBox = document.getElementById('blog-submit-result');

        if (!blog) {
            banner.hidden = true;
            submitBtn.textContent = 'Submit Blog for Verification';
            document.getElementById('blog-form').reset();
            document.getElementById('blog-char-hint').textContent = '0 chars';
            if (resultBox) {
                resultBox.hidden = true;
                resultBox.innerHTML = '';
            }
            updateTopicSuggestions();
            updateMarkdownPreview();
            markBlogClean();
            if (syncUrl && state.activeTab === 'blog') {
                syncCreateUrl('blog');
            }
            return;
        }

        banner.hidden = false;
        document.getElementById('blog-edit-title').textContent = blog.title || '';
        submitBtn.textContent = 'Save Changes & Re-run Verification';

        document.getElementById('blog-title').value = blog.title || '';
        document.getElementById('blog-language').value = blog.language || 'General';
        updateTopicSuggestions();
        document.getElementById('blog-topic').value = blog.topic || '';
        document.getElementById('blog-tags').value = Array.isArray(blog.tags) ? blog.tags.join(', ') : '';
        document.getElementById('blog-summary').value = blog.summary || '';
        document.getElementById('blog-linked-qid').value = blog.linkedQuestionId || '';
        document.getElementById('blog-markdown').value = blog.markdownBody || '';
        document.getElementById('blog-char-hint').textContent = `${(blog.markdownBody || '').length} chars`;
        if (resultBox) resultBox.hidden = true;
        updateMarkdownPreview();
        markBlogClean();
        if (!skipTabSwitch) {
            switchTab('blog', { skipDirtyCheck: true, syncUrl });
            window.scrollTo({ top: 0, behavior: 'smooth' });
        } else if (syncUrl) {
            syncCreateUrl('blog');
        }
    }

    function setQuizEditMode(quiz, { skipTabSwitch = false, syncUrl = true } = {}) {
        state.editingQuizId = quiz ? quiz._id : null;
        const banner = document.getElementById('quiz-edit-banner');
        const submitBtn = document.getElementById('quiz-submit-btn');
        const resultBox = document.getElementById('quiz-submit-result');

        if (!quiz) {
            banner.hidden = true;
            submitBtn.textContent = 'Submit Quiz for Verification';
            document.getElementById('quiz-form').reset();
            state.quizQuestions = [createDefaultQuestion('MCQ')];
            if (resultBox) {
                resultBox.hidden = true;
                resultBox.innerHTML = '';
            }
            renderQuizBuilder();
            markQuizClean();
            if (syncUrl && state.activeTab === 'quiz') {
                syncCreateUrl('quiz');
            }
            return;
        }

        banner.hidden = false;
        document.getElementById('quiz-edit-title').textContent = quiz.title || '';
        submitBtn.textContent = 'Save Quiz & Re-run Verification';

        document.getElementById('quiz-title').value = quiz.title || '';
        document.getElementById('quiz-language').value = quiz.language || 'Python';
        document.getElementById('quiz-tier').value = quiz.tier || 'Basic';
        document.getElementById('quiz-difficulty').value = quiz.difficulty || 'Easy';
        document.getElementById('quiz-tags').value = Array.isArray(quiz.tags) ? quiz.tags.join(', ') : '';
        document.getElementById('quiz-description').value = quiz.description || '';
        document.getElementById('quiz-promote').checked = Boolean(quiz.promoteToGlobalPool);

        state.quizQuestions = (Array.isArray(quiz.questions) && quiz.questions.length ? quiz.questions : [createDefaultQuestion('MCQ')]).map((q) => ({
            type: q.type || 'MCQ',
            prompt: q.prompt || '',
            codeBlock: q.codeBlock || '',
            options: Array.isArray(q.options) && q.options.length === 4 ? [...q.options] : ['', '', '', ''],
            correctIndex: Number.isInteger(q.correctIndex) ? q.correctIndex : 0,
            buggyLineIndex: Number.isInteger(q.buggyLineIndex) ? q.buggyLineIndex : 0,
            blankAnswer: q.blankAnswer || '',
            acceptableAnswers: Array.isArray(q.acceptableAnswers) ? [...q.acceptableAnswers] : [],
            explanation: q.explanation || '',
        }));

        if (resultBox) resultBox.hidden = true;
        renderQuizBuilder();
        markQuizClean();
        if (!skipTabSwitch) {
            switchTab('quiz', { skipDirtyCheck: true, syncUrl });
            window.scrollTo({ top: 0, behavior: 'smooth' });
        } else if (syncUrl) {
            syncCreateUrl('quiz');
        }
    }

    function syncFindTheBugLineUI(cardEl, idx, { rebuildLines = false } = {}) {
        const q = state.quizQuestions[idx];
        if (!cardEl || !q || q.type !== 'FindTheBug') return;

        const lines = String(q.codeBlock || '').replace(/\r\n/g, '\n').split('\n');
        const buggyIdx = Math.min(Math.max(0, Number(q.buggyLineIndex) || 0), Math.max(0, lines.length - 1));
        q.buggyLineIndex = buggyIdx;

        const sel = cardEl.querySelector(`[data-q-bug-select="${idx}"]`);
        const previewWrap = cardEl.querySelector(`[data-q-bug-preview="${idx}"]`);

        if (rebuildLines) {
            if (sel) {
                sel.innerHTML = lines
                    .map(
                        (line, lIdx) =>
                            `<option value="${lIdx}" ${lIdx === buggyIdx ? 'selected' : ''}>Line ${lIdx + 1}: ${CQ.escapeHTML(line.trim().slice(0, 60) || '(blank)')}</option>`
                    )
                    .join('');
                sel.value = String(buggyIdx);
            }
            if (previewWrap) {
                previewWrap.innerHTML = lines
                    .map(
                        (line, lIdx) => `
                            <div class="bug-preview-line ${lIdx === buggyIdx ? 'is-buggy' : ''}" data-q-bug-line="${idx}:${lIdx}" role="button" tabindex="0">
                                <span class="cq-muted" style="min-width:1.5rem;">${lIdx + 1}</span>
                                <span>${CQ.escapeHTML(line || ' ')}</span>
                            </div>
                        `
                    )
                    .join('');
            }
            return;
        }

        if (sel && sel.value !== String(buggyIdx)) {
            sel.value = String(buggyIdx);
        }
        if (previewWrap) {
            previewWrap.querySelectorAll('[data-q-bug-line]').forEach((row) => {
                const lineIdx = Number(row.dataset.qBugLine.split(':')[1]);
                row.classList.toggle('is-buggy', lineIdx === buggyIdx);
            });
        }
    }

    function renderQuizBuilder() {
        const container = document.getElementById('quiz-questions-builder');
        const countEl = document.getElementById('quiz-question-count');
        countEl.textContent = String(state.quizQuestions.length);

        if (!state.quizQuestions.length) {
            container.innerHTML = '<div class="cq-empty">Add at least one question to build your quiz.</div>';
            return;
        }

        container.innerHTML = state.quizQuestions
            .map((q, idx) => {
                const promptId = `qb-prompt-${idx}`;
                const codeId = `qb-code-${idx}`;
                const explanationId = `qb-explanation-${idx}`;
                let typeSpecificHtml = '';
                if (q.type === 'MCQ') {
                    const opts = Array.isArray(q.options) ? q.options : ['', '', '', ''];
                    typeSpecificHtml = `
                        <div class="cq-field">
                            <label class="cq-label" for="${codeId}">Optional Code Snippet</label>
                            <textarea id="${codeId}" class="cq-textarea" rows="3" data-q-field="codeBlock" data-q-idx="${idx}" placeholder="Optional code snippet...">${CQ.escapeHTML(q.codeBlock || '')}</textarea>
                        </div>
                        <div class="cq-field">
                            <span class="cq-label" style="display:block;">4 Distinct Options (select the correct radio button)</span>
                            ${[0, 1, 2, 3]
                                .map((optIdx) => {
                                    const optInputId = `qb-opt-${idx}-${optIdx}`;
                                    return `
                                <div class="mcq-opt-row">
                                    <input
                                        id="qb-correct-${idx}-${optIdx}"
                                        type="radio"
                                        name="correct-opt-${idx}"
                                        value="${optIdx}"
                                        data-q-correct="${idx}"
                                        ${Number(q.correctIndex) === optIdx ? 'checked' : ''}
                                        aria-label="Mark option ${optIdx + 1} as correct"
                                    />
                                    <input
                                        id="${optInputId}"
                                        type="text"
                                        class="cq-input"
                                        data-q-opt="${idx}:${optIdx}"
                                        value="${CQ.escapeHTML(opts[optIdx] || '')}"
                                        placeholder="Option ${optIdx + 1}"
                                        aria-label="Option ${optIdx + 1}"
                                        required
                                    />
                                </div>
                            `;
                                })
                                .join('')}
                        </div>
                    `;
                } else if (q.type === 'FindTheBug') {
                    const bugSelectId = `qb-bug-select-${idx}`;
                    const lines = String(q.codeBlock || '').replace(/\r\n/g, '\n').split('\n');
                    const buggyIdx = Math.min(Math.max(0, Number(q.buggyLineIndex) || 0), Math.max(0, lines.length - 1));
                    q.buggyLineIndex = buggyIdx;
                    typeSpecificHtml = `
                        <div class="cq-field">
                            <label class="cq-label" for="${codeId}">Code Block (at least 2 non-empty lines)</label>
                            <textarea id="${codeId}" class="cq-textarea" rows="5" data-q-field="codeBlock" data-q-idx="${idx}" required placeholder="Write multi-line code containing a bug...">${CQ.escapeHTML(q.codeBlock || '')}</textarea>
                        </div>
                        <div class="cq-field">
                            <label class="cq-label" for="${bugSelectId}">Select Buggy Line (click a line below or use dropdown)</label>
                            <select id="${bugSelectId}" class="cq-select" data-q-bug-select="${idx}" style="margin-bottom: 0.5rem;">
                                ${lines
                                    .map(
                                        (line, lIdx) =>
                                            `<option value="${lIdx}" ${lIdx === buggyIdx ? 'selected' : ''}>Line ${lIdx + 1}: ${CQ.escapeHTML(line.trim().slice(0, 60) || '(blank)')}</option>`
                                    )
                                    .join('')}
                            </select>
                            <div data-q-bug-preview="${idx}" style="border: 1px solid var(--cq-border); border-radius: 8px; padding: 0.35rem; background: var(--cq-surface-2);">
                                ${lines
                                    .map(
                                        (line, lIdx) => `
                                    <div class="bug-preview-line ${lIdx === buggyIdx ? 'is-buggy' : ''}" data-q-bug-line="${idx}:${lIdx}" role="button" tabindex="0">
                                        <span class="cq-muted" style="min-width: 1.5rem;">${lIdx + 1}</span>
                                        <span>${CQ.escapeHTML(line || ' ')}</span>
                                    </div>
                                `
                                    )
                                    .join('')}
                            </div>
                        </div>
                    `;
                } else if (q.type === 'FillInBlank') {
                    const blankAnsId = `qb-blank-answer-${idx}`;
                    const blankAccId = `qb-blank-acceptable-${idx}`;
                    const accStr = Array.isArray(q.acceptableAnswers) ? q.acceptableAnswers.join(', ') : '';
                    typeSpecificHtml = `
                        <div class="cq-field">
                            <label class="cq-label" for="${codeId}">Optional Code Block (use _ markers matching answer length here or in Prompt, e.g., _____ for 5 chars)</label>
                            <textarea id="${codeId}" class="cq-textarea" rows="3" data-q-field="codeBlock" data-q-idx="${idx}" placeholder="e.g., for i in _____(5):">${CQ.escapeHTML(q.codeBlock || '')}</textarea>
                        </div>
                        <div class="create-grid-2">
                            <div class="cq-field">
                                <label class="cq-label" for="${blankAnsId}">Exact Blank Answer</label>
                                <input id="${blankAnsId}" type="text" class="cq-input" data-q-field="blankAnswer" data-q-idx="${idx}" value="${CQ.escapeHTML(q.blankAnswer || '')}" required placeholder="e.g., range" />
                                <p class="cq-muted" style="margin: 0.3rem 0 0; font-size: 0.8rem;">Tip: Blank underscores (e.g., <code>_</code>, <code>___</code>, <code>_____</code>) should match your answer length.</p>
                            </div>
                            <div class="cq-field">
                                <label class="cq-label" for="${blankAccId}">Other Acceptable Answers (comma-separated)</label>
                                <input id="${blankAccId}" type="text" class="cq-input" data-q-acceptable="${idx}" value="${CQ.escapeHTML(accStr)}" placeholder="optional alternatives" />
                            </div>
                        </div>
                    `;
                }

                return `
                    <div class="quiz-builder-item" data-builder-idx="${idx}">
                        <div class="cq-flex-between" style="flex-wrap: wrap; gap: 0.5rem; margin-bottom: 0.75rem;">
                            <div class="cq-row" style="gap: 0.5rem; align-items: center;">
                                <strong>Question ${idx + 1}</strong>
                                <span class="cq-badge cq-badge-accent">${CQ.escapeHTML(q.type)}</span>
                            </div>
                            <div class="cq-row" style="gap: 0.35rem;">
                                <button type="button" class="cq-btn cq-btn-ghost cq-btn-sm" data-move-up="${idx}" aria-label="Move question up" ${idx === 0 ? 'disabled' : ''}>${CQ.icon('chevron-up', { size: 'sm' })}</button>
                                <button type="button" class="cq-btn cq-btn-ghost cq-btn-sm" data-move-down="${idx}" aria-label="Move question down" ${idx === state.quizQuestions.length - 1 ? 'disabled' : ''}>${CQ.icon('chevron-down', { size: 'sm' })}</button>
                                <button type="button" class="cq-btn cq-btn-danger cq-btn-sm" data-remove-q="${idx}">Remove</button>
                            </div>
                        </div>

                        <div class="cq-field">
                            <label class="cq-label" for="${promptId}">Prompt${q.type === 'FillInBlank' ? ' (include _ blank marker matching answer length if Code Block does not)' : ''}</label>
                            <input id="${promptId}" type="text" class="cq-input" data-q-field="prompt" data-q-idx="${idx}" value="${CQ.escapeHTML(q.prompt || '')}" required placeholder="Enter the question prompt..." />
                        </div>

                        ${typeSpecificHtml}

                        <div class="cq-field" style="margin-bottom: 0;">
                            <label class="cq-label" for="${explanationId}">Explanation (min 10 characters)</label>
                            <textarea id="${explanationId}" class="cq-textarea" rows="2" data-q-field="explanation" data-q-idx="${idx}" minlength="10" required placeholder="Explain why the answer is correct...">${CQ.escapeHTML(q.explanation || '')}</textarea>
                        </div>
                    </div>
                `;
            })
            .join('');

        // Wire inputs
        container.querySelectorAll('[data-q-field]').forEach((el) => {
            el.addEventListener('input', () => {
                const idx = Number(el.dataset.qIdx);
                const field = el.dataset.qField;
                state.quizQuestions[idx][field] = el.value;
                if (field === 'codeBlock' && state.quizQuestions[idx].type === 'FindTheBug') {
                    const card = el.closest('[data-builder-idx]');
                    syncFindTheBugLineUI(card, idx, { rebuildLines: true });
                }
            });
            if (el.dataset.qField === 'blankAnswer') {
                el.addEventListener('blur', () => {
                    const idx = Number(el.dataset.qIdx);
                    const q = state.quizQuestions[idx];
                    const ans = String(el.value || '').trim();
                    if (!q || q.type !== 'FillInBlank' || !ans) return;
                    const defaultPromptMatch = /^Complete the expression:\s*_+\s*$/.test(String(q.prompt || ''));
                    if (defaultPromptMatch && !String(q.codeBlock || '').trim()) {
                        const synced = `Complete the expression: ${'_'.repeat(ans.length)}`;
                        q.prompt = synced;
                        const promptInput = document.getElementById(`qb-prompt-${idx}`);
                        if (promptInput) promptInput.value = synced;
                    }
                });
            }
        });

        container.querySelectorAll('[data-q-opt]').forEach((el) => {
            el.addEventListener('input', () => {
                const [idx, optIdx] = el.dataset.qOpt.split(':').map(Number);
                state.quizQuestions[idx].options[optIdx] = el.value;
            });
        });

        container.querySelectorAll('[data-q-correct]').forEach((el) => {
            el.addEventListener('change', () => {
                const idx = Number(el.dataset.qCorrect);
                state.quizQuestions[idx].correctIndex = Number(el.value);
            });
        });

        container.querySelectorAll('[data-q-bug-select]').forEach((el) => {
            el.addEventListener('change', () => {
                const idx = Number(el.dataset.qBugSelect);
                state.quizQuestions[idx].buggyLineIndex = Number(el.value);
                syncFindTheBugLineUI(el.closest('[data-builder-idx]'), idx, { rebuildLines: false });
            });
        });

        container.querySelectorAll('[data-q-bug-preview]').forEach((previewWrap) => {
            const activateLine = (row) => {
                if (!row) return;
                const [idx, lineIdx] = row.dataset.qBugLine.split(':').map(Number);
                state.quizQuestions[idx].buggyLineIndex = lineIdx;
                syncFindTheBugLineUI(previewWrap.closest('[data-builder-idx]'), idx, { rebuildLines: false });
            };
            previewWrap.addEventListener('click', (e) => {
                activateLine(e.target.closest('[data-q-bug-line]'));
            });
            previewWrap.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                    const row = e.target.closest('[data-q-bug-line]');
                    if (row) {
                        e.preventDefault();
                        activateLine(row);
                    }
                }
            });
        });

        container.querySelectorAll('[data-q-acceptable]').forEach((el) => {
            el.addEventListener('input', () => {
                const idx = Number(el.dataset.qAcceptable);
                state.quizQuestions[idx].acceptableAnswers = el.value
                    .split(',')
                    .map((s) => s.trim())
                    .filter(Boolean);
            });
        });

        container.querySelectorAll('[data-remove-q]').forEach((btn) => {
            btn.addEventListener('click', () => {
                if (state.quizQuestions.length <= 1) {
                    CQ.toast('A quiz needs at least 1 question.', 'warn');
                    return;
                }
                const idx = Number(btn.dataset.removeQ);
                state.quizQuestions.splice(idx, 1);
                renderQuizBuilder();
            });
        });

        container.querySelectorAll('[data-move-up]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const idx = Number(btn.dataset.moveUp);
                if (idx > 0) {
                    const tmp = state.quizQuestions[idx - 1];
                    state.quizQuestions[idx - 1] = state.quizQuestions[idx];
                    state.quizQuestions[idx] = tmp;
                    renderQuizBuilder();
                }
            });
        });

        container.querySelectorAll('[data-move-down]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const idx = Number(btn.dataset.moveDown);
                if (idx < state.quizQuestions.length - 1) {
                    const tmp = state.quizQuestions[idx + 1];
                    state.quizQuestions[idx + 1] = state.quizQuestions[idx];
                    state.quizQuestions[idx] = tmp;
                    renderQuizBuilder();
                }
            });
        });

        state.inPageNav?.refresh();
    }

    async function handleBlogSubmit(e) {
        e.preventDefault();
        const btn = document.getElementById('blog-submit-btn');
        const resultBox = document.getElementById('blog-submit-result');

        const payload = {
            title: document.getElementById('blog-title').value.trim(),
            language: document.getElementById('blog-language').value,
            topic: document.getElementById('blog-topic').value.trim() || 'General',
            tags: document
                .getElementById('blog-tags')
                .value.split(',')
                .map((s) => s.trim())
                .filter(Boolean),
            summary: document.getElementById('blog-summary').value.trim(),
            linkedQuestionId: document.getElementById('blog-linked-qid').value.trim() || null,
            markdownBody: document.getElementById('blog-markdown').value,
        };

        btn.disabled = true;
        try {
            const url = state.editingBlogId ? `/api/blogs/${encodeURIComponent(state.editingBlogId)}` : '/api/blogs';
            const method = state.editingBlogId ? 'PUT' : 'POST';
            const data = await CQ.api(url, {
                method,
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
            });

            const passed = data.status === 'pending_admin';
            CQ.toast(
                passed
                    ? 'Blog passed Stage 1 verification and is queued for admin review!'
                    : 'Blog was flagged by Stage 1 automated checks. Review the report below.',
                passed ? 'success' : 'warn'
            );

            resultBox.hidden = false;
            resultBox.innerHTML = `
                <div style="margin-top: 1rem;">
                    <div class="cq-row" style="gap: 0.5rem; align-items: center;">
                        <strong>Submission Status:</strong> ${statusBadge(data.status)}
                        ${data.blog && data.blog.slug ? `<a href="/blogs/${encodeURIComponent(data.blog.slug)}" class="cq-btn cq-btn-ghost cq-btn-sm">Preview Post</a>` : ''}
                    </div>
                    ${renderAutoCheckReport(data.autoCheckReport, 'Stage 1 Verification')}
                </div>
            `;

            if (state.editingBlogId && data.blog) {
                state.editingBlogId = data.blog._id;
            }
            markBlogClean();
        } catch (err) {
            CQ.toast(err.message || 'Failed to submit blog', 'error');
        } finally {
            btn.disabled = false;
        }
    }

    function hasFillBlankMarker(text) {
        const s = String(text || '');
        return (
            /(?<!_)_{2,}(?!_)/.test(s) ||
            /(?<![a-zA-Z0-9_])_(?![a-zA-Z0-9_])|(?<![a-zA-Z0-9_])_(?=[a-zA-Z0-9])|(?<=[a-zA-Z0-9])_(?![a-zA-Z0-9_])/.test(s) ||
            /\[blank\]/i.test(s)
        );
    }

    function validateQuizPayload(payload) {
        if (!payload.title || payload.title.length < 5) {
            return 'Quiz title must be at least 5 characters.';
        }
        if (!Array.isArray(payload.questions) || payload.questions.length === 0) {
            return 'Add at least 1 question to your quiz.';
        }
        for (let i = 0; i < payload.questions.length; i += 1) {
            const q = payload.questions[i];
            const label = `Question ${i + 1}`;
            if (!q.prompt) {
                return `${label}: Prompt is required.`;
            }
            if (!q.explanation || q.explanation.length < 10) {
                return `${label}: Explanation must be at least 10 characters.`;
            }
            if (q.type === 'MCQ') {
                const opts = Array.isArray(q.options) ? q.options.map((o) => String(o || '').trim()) : [];
                if (opts.length !== 4 || opts.some((o) => !o)) {
                    return `${label}: MCQ must have 4 non-empty options.`;
                }
                const distinct = new Set(opts.map((o) => o.toLowerCase()));
                if (distinct.size !== 4) {
                    return `${label}: All 4 MCQ options must be distinct.`;
                }
            } else if (q.type === 'FindTheBug') {
                const lines = String(q.codeBlock || '').replace(/\r\n/g, '\n').split('\n');
                const nonEmptyLines = lines.filter((line) => line.trim().length > 0);
                if (lines.length < 2 || nonEmptyLines.length < 2) {
                    return `${label}: FindTheBug code block must have at least 2 non-empty lines.`;
                }
            } else if (q.type === 'FillInBlank') {
                if (!hasFillBlankMarker(q.prompt) && !hasFillBlankMarker(q.codeBlock)) {
                    return `${label}: FillInBlank prompt (or code block) must include a blank marker (e.g., _ or ___ matching answer length).`;
                }
                if (!q.blankAnswer) {
                    return `${label}: Exact Blank Answer is required.`;
                }
            }
        }
        return null;
    }

    async function handleQuizSubmit(e) {
        e.preventDefault();
        const btn = document.getElementById('quiz-submit-btn');
        const resultBox = document.getElementById('quiz-submit-result');

        const payload = {
            title: document.getElementById('quiz-title').value.trim(),
            language: document.getElementById('quiz-language').value,
            tier: document.getElementById('quiz-tier').value,
            difficulty: document.getElementById('quiz-difficulty').value,
            tags: document
                .getElementById('quiz-tags')
                .value.split(',')
                .map((s) => s.trim())
                .filter(Boolean),
            description: document.getElementById('quiz-description').value.trim(),
            promoteToGlobalPool: document.getElementById('quiz-promote').checked,
            questions: state.quizQuestions.map((q) => {
                const item = {
                    type: q.type,
                    prompt: String(q.prompt || '').trim(),
                    codeBlock: String(q.codeBlock || ''),
                    explanation: String(q.explanation || '').trim(),
                };
                if (q.type === 'MCQ') {
                    item.options = (q.options || []).map((o) => String(o || '').trim());
                    item.correctIndex = Number(q.correctIndex);
                } else if (q.type === 'FindTheBug') {
                    item.buggyLineIndex = Number(q.buggyLineIndex);
                } else if (q.type === 'FillInBlank') {
                    item.blankAnswer = String(q.blankAnswer || '').trim();
                    item.acceptableAnswers = Array.isArray(q.acceptableAnswers) ? q.acceptableAnswers : [];
                }
                return item;
            }),
        };

        const validationError = validateQuizPayload(payload);
        if (validationError) {
            CQ.toast(validationError, 'warn');
            return;
        }

        btn.disabled = true;
        try {
            const url = state.editingQuizId ? `/api/quizzes/${encodeURIComponent(state.editingQuizId)}` : '/api/quizzes';
            const method = state.editingQuizId ? 'PUT' : 'POST';
            const data = await CQ.api(url, {
                method,
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
            });

            const passed = data.status === 'pending_admin';
            CQ.toast(
                passed
                    ? 'Quiz passed Stage 1 verification and is queued for admin review!'
                    : 'Quiz failed Stage 1 automated checks. Review the checklist below.',
                passed ? 'success' : 'warn'
            );

            state.editingQuizId = null;
            const banner = document.getElementById('quiz-edit-banner');
            if (banner) banner.hidden = true;
            btn.textContent = 'Submit Quiz for Verification';

            try {
                const quizzesRes = await CQ.api('/api/quizzes/mine');
                state.myQuizzes = Array.isArray(quizzesRes.quizzes) ? quizzesRes.quizzes : [];
                renderSubmissionsList();
            } catch (_refreshErr) {
                // ignore background refresh error
            }

            document.getElementById('quiz-form').reset();
            state.quizQuestions = [createDefaultQuestion('MCQ')];
            renderQuizBuilder();
            markQuizClean();

            resultBox.hidden = false;
            resultBox.innerHTML = `
                <div style="margin-top: 1rem;">
                    <div class="cq-row" style="gap: 0.5rem; align-items: center;">
                        <strong>Submission Status:</strong> ${statusBadge(data.status)}
                        ${data.quiz && data.quiz.slug ? `<a href="/quizzes/${encodeURIComponent(data.quiz.slug)}" class="cq-btn cq-btn-ghost cq-btn-sm">Preview Quiz</a>` : ''}
                    </div>
                    ${renderAutoCheckReport(data.autoCheckReport, 'Stage 1 Verification')}
                </div>
            `;
        } catch (err) {
            CQ.toast(err.message || 'Failed to submit quiz', 'error');
        } finally {
            btn.disabled = false;
        }
    }

    function renderSubmissionsList() {
        const listEl = document.getElementById('submissions-list');
        const combined = [
            ...state.myBlogs.map((b) => ({ kind: 'blog', item: b, createdAt: new Date(b.createdAt).getTime() })),
            ...state.myQuizzes.map((q) => ({ kind: 'quiz', item: q, createdAt: new Date(q.createdAt).getTime() })),
        ].sort((a, b) => b.createdAt - a.createdAt);

        if (!combined.length) {
            listEl.innerHTML = '<div class="cq-empty">You have not submitted any blogs or quizzes yet.</div>';
            return;
        }

        listEl.innerHTML = combined
            .map(({ kind, item }) => {
                const isBlog = kind === 'blog';
                const previewHref = isBlog
                    ? `/blogs/${encodeURIComponent(item.slug)}`
                    : `/quizzes/${encodeURIComponent(item.slug)}`;
                const adminNote = item.adminReview && item.adminReview.note ? item.adminReview.note : '';

                return `
                    <article class="cq-card submission-card">
                        <div class="cq-flex-between" style="flex-wrap: wrap; gap: 0.75rem;">
                            <div>
                                <div class="cq-row" style="gap: 0.45rem; flex-wrap: wrap; margin-bottom: 0.4rem;">
                                    <span class="cq-badge cq-badge-accent">${isBlog ? 'Question Blog' : 'Community Quiz'}</span>
                                    ${statusBadge(item.status)}
                                    <span class="cq-badge">${CQ.escapeHTML(item.language || 'General')}</span>
                                    ${!isBlog ? `<span class="cq-badge">${CQ.escapeHTML(item.tier)} · ${CQ.escapeHTML(item.difficulty)}</span>` : ''}
                                </div>
                                <h3 style="margin: 0 0 0.25rem; font-size: 1.15rem;">${CQ.escapeHTML(item.title)}</h3>
                                <div class="cq-muted" style="font-size: 0.85rem;">
                                    Submitted ${CQ.escapeHTML(CQ.formatDate(item.createdAt))}
                                    ${!isBlog ? ` · ${(item.questions || []).length} questions` : ''}
                                </div>
                            </div>
                            <div class="cq-row" style="gap: 0.5rem;">
                                <a href="${previewHref}" class="cq-btn cq-btn-ghost cq-btn-sm">Preview</a>
                                <button
                                    type="button"
                                    class="cq-btn cq-btn-secondary cq-btn-sm"
                                    data-edit-kind="${kind}"
                                    data-edit-id="${CQ.escapeHTML(item._id)}"
                                >
                                    Edit &amp; Resubmit
                                </button>
                            </div>
                        </div>

                        ${adminNote ? `
                            <div style="margin-top: 0.75rem; padding: 0.65rem 0.85rem; border-radius: 8px; border-left: 4px solid #f59e0b; background: var(--cq-surface-2); font-size: 0.9rem;">
                                <strong>Admin Feedback:</strong> ${CQ.escapeHTML(adminNote)}
                            </div>
                        ` : ''}

                        ${renderAutoCheckReport(item.autoCheckReport, 'Stage 1 Auto-Check Report')}
                    </article>
                `;
            })
            .join('');

        listEl.querySelectorAll('[data-edit-id]').forEach((btn) => {
            btn.addEventListener('click', async () => {
                const kind = btn.dataset.editKind;
                const id = btn.dataset.editId;
                if (kind === 'blog') {
                    if (isBlogDirty()) {
                        const ok = await CQ.confirm({
                            title: 'Discard Unsaved Blog Changes?',
                            message: 'Loading another blog into the editor will discard your unsaved changes.',
                            confirmText: 'Discard & Edit',
                            variant: 'danger',
                        });
                        if (!ok) return;
                    }
                    const blog = state.myBlogs.find((b) => b._id === id);
                    if (blog) setBlogEditMode(blog);
                } else {
                    if (isQuizDirty()) {
                        const ok = await CQ.confirm({
                            title: 'Discard Unsaved Quiz Changes?',
                            message: 'Loading another quiz into the builder will discard your unsaved changes.',
                            confirmText: 'Discard & Edit',
                            variant: 'danger',
                        });
                        if (!ok) return;
                    }
                    const quiz = state.myQuizzes.find((q) => q._id === id);
                    if (quiz) setQuizEditMode(quiz);
                }
            });
        });
        state.inPageNav?.refresh();
    }

    async function loadSubmissions() {
        const listEl = document.getElementById('submissions-list');
        listEl.innerHTML = '<div class="cq-empty">Loading your submissions...</div>';
        try {
            const [blogsRes, quizzesRes] = await Promise.all([
                CQ.api('/api/blogs/mine'),
                CQ.api('/api/quizzes/mine'),
            ]);
            state.myBlogs = Array.isArray(blogsRes.blogs) ? blogsRes.blogs : [];
            state.myQuizzes = Array.isArray(quizzesRes.quizzes) ? quizzesRes.quizzes : [];
            renderSubmissionsList();
        } catch (err) {
            listEl.innerHTML = `<div class="cq-empty">${CQ.escapeHTML(err.message || 'Failed to load submissions.')}</div>`;
            CQ.toast(err.message || 'Failed to load submissions', 'error');
        }
    }

    document.addEventListener('DOMContentLoaded', async () => {
        const { user } = await CQ.initShell({
            activeNav: 'create',
            requireAuth: true,
        });
        if (!user) return;

        // Tab buttons
        document.querySelectorAll('#studio-tabs .cq-tab').forEach((btn) => {
            btn.addEventListener('click', () => switchTab(btn.dataset.tab));
        });

        // Blog editor listeners
        const blogLangSelect = document.getElementById('blog-language');
        const blogMd = document.getElementById('blog-markdown');
        const charHint = document.getElementById('blog-char-hint');
        const togglePreviewBtn = document.getElementById('toggle-preview-btn');

        if (blogLangSelect) {
            blogLangSelect.addEventListener('change', updateTopicSuggestions);
            updateTopicSuggestions();
        }

        if (blogMd) {
            blogMd.addEventListener('input', () => {
                if (charHint) charHint.textContent = `${blogMd.value.length} chars`;
                if (state.previewVisible) updateMarkdownPreview();
            });
        }

        document.querySelectorAll('[data-md-action]').forEach((btn) => {
            btn.addEventListener('click', () => {
                applyMarkdownAction(blogMd, btn.dataset.mdAction, blogLangSelect, charHint);
            });
        });

        if (window.innerWidth >= 960) {
            state.previewVisible = true;
            if (togglePreviewBtn) togglePreviewBtn.textContent = 'Hide Preview';
        }
        updateMarkdownPreview();

        if (togglePreviewBtn) {
            togglePreviewBtn.addEventListener('click', () => {
                state.previewVisible = !state.previewVisible;
                togglePreviewBtn.textContent = state.previewVisible ? 'Hide Preview' : 'Live Preview';
                updateMarkdownPreview();
            });
        }

        document.getElementById('cancel-blog-edit-btn')?.addEventListener('click', async () => {
            if (isBlogDirty()) {
                const ok = await CQ.confirm({
                    title: 'Discard Blog Changes?',
                    message: 'You have unsaved changes in the blog editor. Discard them?',
                    confirmText: 'Discard Changes',
                    variant: 'danger',
                });
                if (!ok) return;
            }
            setBlogEditMode(null);
        });
        document.getElementById('blog-form')?.addEventListener('submit', handleBlogSubmit);

        // Quiz builder listeners
        state.quizQuestions = [createDefaultQuestion('MCQ')];
        renderQuizBuilder();
        markBlogClean();
        markQuizClean();

        window.addEventListener('beforeunload', (e) => {
            if (isBlogDirty() || isQuizDirty()) {
                e.preventDefault();
                e.returnValue = '';
            }
        });

        document.querySelectorAll('[data-add-q]').forEach((btn) => {
            btn.addEventListener('click', () => {
                if (state.quizQuestions.length >= 20) {
                    CQ.toast('Maximum 20 questions per quiz.', 'warn');
                    return;
                }
                state.quizQuestions.push(createDefaultQuestion(btn.dataset.addQ));
                renderQuizBuilder();
            });
        });

        document.getElementById('cancel-quiz-edit-btn').addEventListener('click', async () => {
            if (isQuizDirty()) {
                const ok = await CQ.confirm({
                    title: 'Discard Quiz Changes?',
                    message: 'You have unsaved changes in the quiz builder. Discard them?',
                    confirmText: 'Discard Changes',
                    variant: 'danger',
                });
                if (!ok) return;
            }
            setQuizEditMode(null);
        });
        document.getElementById('quiz-form').addEventListener('submit', handleQuizSubmit);
        document.getElementById('refresh-submissions-btn').addEventListener('click', loadSubmissions);

        state.inPageNav = CQ.initInPageNav([
            { id: 'studio-tabs', label: 'Studio', icon: 'sparkles' },
            { id: 'create-blog-details', label: 'Details', icon: 'book' },
            { id: 'create-blog-editor', label: 'Markdown', icon: 'code' },
            { id: 'create-blog-submit', label: 'Submit', icon: 'check' },
            { id: 'create-quiz-details', label: 'Details', icon: 'layers' },
            { id: 'create-quiz-questions', label: 'Questions', icon: 'help' },
            { id: 'create-quiz-submit', label: 'Submit', icon: 'check' },
            { id: 'create-submissions-header', label: 'Top', icon: 'list' },
            { id: 'submissions-list', label: 'Submissions', icon: 'database' },
        ]);

        // Handle deep links (/create/:tab, /create/edit-blog/:id, /create/edit-quiz/:id, or legacy query params)
        const parts = window.location.pathname.split('/').filter(Boolean);
        let pathTab = '';
        let pathEditBlogId = '';
        let pathEditQuizId = '';

        if (parts[0] === 'create') {
            if (parts[1] === 'edit-blog' && parts[2]) {
                pathEditBlogId = safeDecode(parts[2]);
            } else if (parts[1] === 'edit-quiz' && parts[2]) {
                pathEditQuizId = safeDecode(parts[2]);
            } else if (parts[1] && ['blog', 'quiz', 'submissions'].includes(parts[1].toLowerCase())) {
                pathTab = parts[1].toLowerCase();
            }
        }

        const params = new URLSearchParams(window.location.search);
        const tabParam = pathTab || (params.get('tab') || '').toLowerCase();
        const editBlogId = pathEditBlogId || params.get('editBlog');
        const editQuizId = pathEditQuizId || params.get('editQuiz');

        if (editBlogId || editQuizId) {
            await loadSubmissions();
            if (editBlogId) {
                const foundBlog = state.myBlogs.find((b) => b._id === editBlogId);
                if (foundBlog) setBlogEditMode(foundBlog);
            } else if (editQuizId) {
                const foundQuiz = state.myQuizzes.find((q) => q._id === editQuizId);
                if (foundQuiz) setQuizEditMode(foundQuiz);
            }
        } else if (tabParam && ['blog', 'quiz', 'submissions'].includes(tabParam)) {
            switchTab(tabParam, { skipDirtyCheck: true });
        } else {
            syncCreateUrl('blog');
        }
    });
})();
