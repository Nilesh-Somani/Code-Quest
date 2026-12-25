(function () {
    let currentUser = null;
    let dailyData = null;
    let npcs = [];
    let sortableInstance = null;

    const NPC_STAGE_STATES = ['is-asking', 'is-thinking', 'is-happy', 'is-streak', 'is-encouraging'];
    const DAILY_DRAFT_PREFIX = 'cq_daily_draft_';
    const DAILY_SOLVED_PREFIX = 'cq_daily_solved_';

    function getDailyDraft(dateKey, questionId) {
        if (!dateKey) return null;
        try {
            const raw = sessionStorage.getItem(`${DAILY_DRAFT_PREFIX}${dateKey}`);
            if (!raw) return null;
            const parsed = JSON.parse(raw);
            if (!parsed || (questionId && parsed.questionId && String(parsed.questionId) !== String(questionId))) {
                return null;
            }
            return parsed;
        } catch (_err) {
            return null;
        }
    }

    function saveDailyDraft(dateKey, questionId, type, value) {
        if (!dateKey || !questionId) return;
        try {
            sessionStorage.setItem(
                `${DAILY_DRAFT_PREFIX}${dateKey}`,
                JSON.stringify({ questionId: String(questionId), type, value })
            );
        } catch (_err) {
            // ignore storage errors
        }
    }

    function clearDailyDraft(dateKey) {
        if (!dateKey) return;
        try {
            sessionStorage.removeItem(`${DAILY_DRAFT_PREFIX}${dateKey}`);
        } catch (_err) {
            // ignore storage errors
        }
    }

    function getDailySolvedMeta(dateKey) {
        if (!dateKey) return null;
        try {
            const raw = sessionStorage.getItem(`${DAILY_SOLVED_PREFIX}${dateKey}`);
            return raw ? JSON.parse(raw) : null;
        } catch (_err) {
            return null;
        }
    }

    function saveDailySolvedMeta(dateKey, meta) {
        if (!dateKey || !meta) return;
        try {
            sessionStorage.setItem(`${DAILY_SOLVED_PREFIX}${dateKey}`, JSON.stringify(meta));
        } catch (_err) {
            // ignore storage errors
        }
    }

    function syncDailyPuzzleButtons(listEl, locked = false) {
        if (!listEl) return;
        const items = Array.from(listEl.querySelectorAll('.cq-puzzle-item'));
        const total = items.length;
        items.forEach((item, idx) => {
            const upBtn = item.querySelector('[data-move="up"]');
            const downBtn = item.querySelector('[data-move="down"]');
            if (upBtn) {
                upBtn.disabled = locked || idx === 0;
                upBtn.setAttribute('aria-label', `Move line ${idx + 1} of ${total} up`);
            }
            if (downBtn) {
                downBtn.disabled = locked || idx === total - 1;
                downBtn.setAttribute('aria-label', `Move line ${idx + 1} of ${total} down`);
            }
        });
    }

    const LANG_ACCENTS = {
        Java: '#f59e0b',
        Python: '#3b82f6',
        'C/C++': '#6366f1',
        Web: '#10b981',
        'JavaScript/TypeScript': '#eab308',
        SQL: '#0ea5e9',
    };

    const DEFAULT_LANGUAGE_NPCS = [
        {
            id: 'duke',
            name: 'Duke',
            title: 'Java Mascot & JVM Mentor',
            language: 'Java',
            image: '/npcs/java_duke.png',
            greetings: [
                'Ready to compile your skills? Let us tackle today’s Java quest!',
                'Every great JVM architect starts with clean types and sharp logic.',
            ],
            correctLines: ['Clean bytecode! That answer compiles without a single warning.'],
            wrongLines: [
                'NullPointerException in your reasoning—trace the types once more!',
                'Not quite—check the method signature and edge cases.',
            ],
            victoryLines: ['Daily Java quest compiled and passed!'],
        },
        {
            id: 'blinka',
            name: 'Blinka',
            title: 'Python & CircuitPython Mentor',
            language: 'Python',
            image: '/npcs/python_blinka.svg',
            greetings: [
                'Welcome to today’s Pythonic quest! Keep it clean, readable, and concise.',
                'Indentation aligned? Let us test your Python instincts today!',
            ],
            correctLines: ['Pure Pythonic elegance! Nicely solved.'],
            wrongLines: [
                'Oops, tripped over an edge case! Check mutability and indexing.',
                'Not quite Pythonic yet—trace the execution step by step.',
            ],
            victoryLines: ['Daily Python trial complete! Zen of Python approved.'],
        },
        {
            id: 'konqi',
            name: 'Konqi',
            title: 'C/C++ Systems Dragon',
            language: 'C/C++',
            image: '/npcs/cpp_konqi.png',
            greetings: [
                'Enter today’s systems forge! Mind your pointers, lifetimes, and memory.',
                'No garbage collector here—every byte counts!',
            ],
            correctLines: ['Zero leaks, zero undefined behavior—rock-solid systems thinking!'],
            wrongLines: [
                'Segmentation fault in that guess—check your bounds and lifetimes!',
                'Memory mismatch—inspect declarations and allocations carefully.',
            ],
            victoryLines: ['Clean build with -Wall -Wextra! You conquered today’s gauntlet.'],
        },
        {
            id: 'sara',
            name: 'Sara',
            title: 'Web Standards & UI Mentor',
            language: 'Web',
            image: '/npcs/web_sara.png',
            greetings: [
                'Welcome to today’s open web quest! Let us craft semantic, accessible solutions.',
                'Clean markup and resilient CSS make the web shine. Ready?',
            ],
            correctLines: ['Pixel-perfect and accessible! The browser renders that cleanly.'],
            wrongLines: [
                'Layout shift detected! Re-check CSS specificity or semantic tags.',
                'Not quite—consider DOM lifecycle and responsive units.',
            ],
            victoryLines: ['100 Lighthouse energy! You aced today’s Web standards quest.'],
        },
        {
            id: 'dino',
            name: 'Dino',
            title: 'JS/TS Runtime Mentor',
            language: 'JavaScript/TypeScript',
            image: '/npcs/jsts_dino.svg',
            greetings: [
                'Step into today’s event loop! Let us tame closures, async flows, and types.',
                'Ready to trace microtasks and TypeScript narrowing? Let us go!',
            ],
            correctLines: ['Type-checked and promise-resolved! Clean execution.'],
            wrongLines: [
                'Type coercion or async timing got you—re-trace the call stack!',
                'Watch out for === vs ==, closures, or narrowed union types.',
            ],
            victoryLines: ['All promises fulfilled and zero type errors today!'],
        },
        {
            id: 'slonik',
            name: 'Slonik',
            title: 'SQL & Relational Data Mentor',
            language: 'SQL',
            image: '/npcs/sql_slonik.svg',
            greetings: [
                'Greetings from the relational vault! Let us query today’s puzzle with precision.',
                'Every table has a story—write clean SQL to reveal it.',
            ],
            correctLines: ['Query plan optimized! Exact result set.'],
            wrongLines: [
                'Wrong row count! Check WHERE vs HAVING or JOIN conditions.',
                'Careful with NULL comparisons and GROUP BY columns.',
            ],
            victoryLines: ['Transaction committed! You conquered today’s SQL citadel.'],
        },
    ];

    function getBaseNpcCatalog() {
        if (Array.isArray(CQ.LANGUAGE_NPCS) && CQ.LANGUAGE_NPCS.length > 0) {
            return CQ.LANGUAGE_NPCS;
        }
        return DEFAULT_LANGUAGE_NPCS;
    }

    function mergeNpcCatalog(apiNpcs) {
        const base = getBaseNpcCatalog();
        const incoming = Array.isArray(apiNpcs) ? apiNpcs : [];
        const validIncoming = incoming.filter(
            (n) => n && typeof n.image === 'string' && n.image.startsWith('/npcs/')
        );

        return base.map((template) => {
            const match = validIncoming.find(
                (item) =>
                    (item.language && item.language.toLowerCase() === template.language.toLowerCase()) ||
                    (item.id && item.id === template.id) ||
                    item.image === template.image
            );
            if (!match) return template;
            return {
                ...template,
                ...match,
                greetings:
                    Array.isArray(match.greetings) && match.greetings.length > 0
                        ? match.greetings
                        : template.greetings,
                correctLines:
                    Array.isArray(match.correctLines) && match.correctLines.length > 0
                        ? match.correctLines
                        : template.correctLines,
                wrongLines:
                    Array.isArray(match.wrongLines) && match.wrongLines.length > 0
                        ? match.wrongLines
                        : template.wrongLines,
                victoryLines:
                    Array.isArray(match.victoryLines) && match.victoryLines.length > 0
                        ? match.victoryLines
                        : template.victoryLines,
            };
        });
    }

    function pickNpcForLanguage(language) {
        const catalog = npcs.length ? npcs : getBaseNpcCatalog();
        if (typeof language === 'string' && language.trim()) {
            const norm = language.trim().toLowerCase();
            const match = catalog.find((n) => n.language && n.language.toLowerCase() === norm);
            if (match) return match;
        }
        return catalog[0];
    }

    function shortLangLabel(language) {
        if (language === 'JavaScript/TypeScript') return 'JS/TS';
        return language || 'Daily';
    }

    function pickNpcLine(lines, seed = 0) {
        if (!Array.isArray(lines) || lines.length === 0) return '';
        const idx = Math.abs(Number(seed) || 0) % lines.length;
        return lines[idx] || lines[0];
    }

    function setNpcStageState(stageEl, portraitEl, mode) {
        const nextClass = mode ? `is-${mode}` : '';
        [stageEl, portraitEl].forEach((el) => {
            if (!el) return;
            NPC_STAGE_STATES.forEach((cls) => el.classList.remove(cls));
            if (nextClass) el.classList.add(nextClass);
        });
    }

    function buildNpcStageHtml(npc, language, { state = 'asking', reaction = 'Daily Quest', reactionIcon = 'calendar', dialogue = '' } = {}) {
        const accent = LANG_ACCENTS[npc.language] || LANG_ACCENTS[language] || '#4f46e5';
        const iconHtml = reactionIcon ? `${CQ.icon(reactionIcon, { size: 'sm' })} ` : '';
        return `
            <div class="cq-npc-stage is-${CQ.escapeHTML(state)}" id="daily-npc-stage" style="margin-bottom: 1.1rem; --cq-npc-accent: ${CQ.escapeHTML(accent)};">
                <div class="cq-npc-portrait-wrap is-${CQ.escapeHTML(state)}" id="daily-npc-portrait-wrap">
                    <img class="cq-npc-portrait-img" src="${CQ.escapeHTML(npc.image)}" alt="${CQ.escapeHTML(npc.name)} — ${CQ.escapeHTML(npc.title || language)}" />
                    <span class="cq-npc-lang-pill">${CQ.escapeHTML(shortLangLabel(npc.language || language))}</span>
                </div>
                <div class="cq-npc-speech-bubble">
                    <div class="cq-npc-speaker-row">
                        <strong id="daily-npc-name">${CQ.escapeHTML(npc.name)}</strong>
                        <span class="cq-muted" id="daily-npc-title" style="font-size: 0.82rem;">${CQ.escapeHTML(npc.title || '')}</span>
                        <span class="cq-npc-reaction-pill" id="daily-npc-reaction-pill">${iconHtml}${CQ.escapeHTML(reaction)}</span>
                    </div>
                    <p class="cq-npc-dialogue-text" id="daily-npc-dialogue">${CQ.escapeHTML(dialogue)}</p>
                </div>
            </div>
        `;
    }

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
        if (sortableInstance && typeof sortableInstance.destroy === 'function') {
            sortableInstance.destroy();
        }
        sortableInstance = null;
    }

    function renderDailyChallenge(data) {
        destroySortable();
        const container = document.getElementById('daily-container');
        if (!container) return;

        const datePill = document.getElementById('daily-date-pill');
        const solversPill = document.getElementById('daily-solvers-pill');
        if (datePill) datePill.textContent = data.dateKey || 'Today';
        if (solversPill) solversPill.textContent = `${data.completedCount || 0} solved today`;

        const q = data.question;
        if (!q) {
            container.innerHTML = '<div class="cq-empty">No daily challenge available yet. Check back soon!</div>';
            return;
        }

        const challengeLang = q.language || data.language || 'Python';
        const npc = pickNpcForLanguage(challengeLang);
        const prismLang = CQ.prismLang(challengeLang);
        const qId = String(q._id || q.id || '');

        if (data.alreadyCompleted) {
            clearDailyDraft(data.dateKey);
            const savedSolved = getDailySolvedMeta(data.dateKey) || {};
            const explanationText = q.explanation || data.explanation || savedSolved.explanation || '';
            const correctAnswer = data.correctAnswer || savedSolved.correctAnswer || null;
            const victoryLine = pickNpcLine(npc.victoryLines, 0) || 'You conquered today’s coding quest!';

            let reviewInteractiveHtml = '';
            if (q.type === 'MCQ' || q.type === 'Promotional') {
                const keys = ['A', 'B', 'C', 'D', 'E'];
                const correctIdx = typeof correctAnswer?.correctIndex === 'number' ? correctAnswer.correctIndex : -1;
                const codeHtml = q.codeBlock
                    ? `<div class="cq-code-block"><pre><code class="language-${prismLang}">${CQ.escapeHTML(q.codeBlock)}</code></pre></div>`
                    : '';
                reviewInteractiveHtml = `
                    ${codeHtml}
                    <div class="cq-stack" style="gap:0.6rem; margin-top:0.85rem;">
                        ${(q.options || [])
                            .map(
                                (opt, idx) => `
                                <button type="button" class="cq-option-btn${idx === correctIdx ? ' correct' : ''}" disabled>
                                    <span class="cq-option-key">${keys[idx] || idx + 1}</span>
                                    <span>${CQ.escapeHTML(opt)}</span>
                                </button>
                            `
                            )
                            .join('')}
                    </div>
                `;
            } else if (q.type === 'FindTheBug') {
                const lines = String(q.codeBlock || '').split('\n');
                const buggyIdx = typeof correctAnswer?.buggyLineIndex === 'number' ? correctAnswer.buggyLineIndex : -1;
                reviewInteractiveHtml = `
                    <div class="cq-bug-lines">
                        ${lines
                            .map(
                                (line, idx) => `
                                <button type="button" class="cq-bug-line${idx === buggyIdx ? ' correct' : ''}" disabled>
                                    <span class="cq-bug-linenum">${idx + 1}</span>
                                    <span class="cq-bug-code">${highlightLine(line, prismLang)}</span>
                                </button>
                            `
                            )
                            .join('')}
                    </div>
                `;
            } else if (q.type === 'Puzzle') {
                const lines = Array.isArray(correctAnswer?.puzzleText)
                    ? correctAnswer.puzzleText
                    : Array.isArray(q.puzzleText)
                      ? q.puzzleText
                      : [];
                reviewInteractiveHtml = `
                    <div class="cq-code-block"><pre><code class="language-${prismLang}">${CQ.escapeHTML(lines.join('\n'))}</code></pre></div>
                `;
            } else if (q.type === 'FillInBlank') {
                const codeHtml = q.codeBlock
                    ? `<div class="cq-code-block"><pre><code class="language-${prismLang}">${CQ.escapeHTML(q.codeBlock)}</code></pre></div>`
                    : '';
                const expectedHtml = correctAnswer?.blankAnswer
                    ? `<p style="margin:0.5rem 0 0;"><strong>Expected Answer:</strong> <code>${CQ.escapeHTML(correctAnswer.blankAnswer)}</code></p>`
                    : '';
                reviewInteractiveHtml = `${codeHtml}${expectedHtml}`;
            } else if (q.type === 'CodeChallenge') {
                const codeToShow = savedSolved.submittedCode || q.starterCode || '';
                reviewInteractiveHtml = codeToShow
                    ? `<div class="cq-code-block"><pre><code class="language-${prismLang}">${CQ.escapeHTML(codeToShow)}</code></pre></div>`
                    : '';
            }

            container.innerHTML = `
                ${buildNpcStageHtml(npc, challengeLang, {
                    state: 'happy',
                    reaction: 'Daily Complete',
                    reactionIcon: 'trophy',
                    dialogue: victoryLine,
                })}
                <div style="text-align:center; padding: 0.75rem 0.5rem 1rem; border-bottom: 1px solid var(--cq-border); margin-bottom: 1.15rem;">
                    <span class="cq-badge cq-badge-success">${CQ.icon('check', { size: 'sm' })} Daily Quest Completed</span>
                    <h2 style="margin:0.75rem 0 0.4rem; font-size:1.5rem;">You conquered today's quest!</h2>
                    <p class="cq-muted" style="margin:0 0 1.1rem;">
                        Language: <strong>${CQ.escapeHTML(data.language)}</strong> • Topic: <strong>${CQ.escapeHTML(data.topic)}</strong> • Bonus Earned: <strong>+${data.bonusXp || 50} XP</strong>
                    </p>
                    <div class="cq-row" style="justify-content:center;">
                        <a href="/play" class="cq-btn cq-btn-primary">${CQ.icon('swords', { size: 'sm' })} <span>Enter Play Arena</span></a>
                        <a href="/leaderboard" class="cq-btn cq-btn-secondary">${CQ.icon('trophy', { size: 'sm' })} <span>View Leaderboard</span></a>
                    </div>
                </div>
                <div class="cq-stack" style="gap: 0.75rem;">
                    <div class="cq-card-header" style="margin-bottom:0;">
                        <div class="cq-row" style="gap:0.45rem;">
                            <span class="cq-badge cq-badge-accent">${CQ.escapeHTML(challengeLang)}</span>
                            <span class="cq-badge">${CQ.escapeHTML(q.type)}</span>
                            <span class="cq-badge">Review Mode</span>
                        </div>
                        <span class="cq-muted" style="font-size:0.86rem;">${CQ.escapeHTML(q.topic || data.topic)}</span>
                    </div>
                    <h3 style="margin:0; font-size:1.12rem; font-weight:700;">${CQ.escapeHTML(q.question || 'Today’s Challenge')}</h3>
                    ${reviewInteractiveHtml}
                    <div class="cq-explanation-drawer correct">
                        <strong>${CQ.icon('book', { size: 'sm' })} Solution &amp; Explanation</strong>
                        ${
                            explanationText
                                ? `<p style="margin:0.45rem 0 0;">${CQ.escapeHTML(explanationText)}</p>`
                                : `<p class="cq-muted" style="margin:0.45rem 0 0;">Completed! You earned +${data.bonusXp || 50} XP for solving today's challenge.</p>`
                        }
                    </div>
                </div>
            `;
            CQ.highlightCode(container);
            if (q.type === 'FillInBlank' && typeof CQ.enhanceFillBlankBlocks === 'function') {
                const headingEl = container.querySelector('h3');
                if (headingEl) CQ.enhanceFillBlankBlocks(headingEl, q.blankLength);
                container.querySelectorAll('.cq-code-block').forEach((el) => {
                    CQ.enhanceFillBlankBlocks(el, q.blankLength);
                });
            }
            return;
        }

        let interactiveHtml = '';

        if (q.type === 'MCQ' || q.type === 'Promotional') {
            const keys = ['A', 'B', 'C', 'D', 'E'];
            const codeHtml = q.codeBlock
                ? `<div class="cq-code-block"><pre><code class="language-${prismLang}">${CQ.escapeHTML(q.codeBlock)}</code></pre></div>`
                : '';
            interactiveHtml = `
                ${codeHtml}
                <div class="cq-stack" style="gap:0.6rem; margin-top:1rem;">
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
            const draft = getDailyDraft(data.dateKey, qId);
            let initialLines = Array.isArray(q.puzzleText) ? [...q.puzzleText] : [];
            if (draft && draft.type === 'Puzzle' && Array.isArray(draft.value) && draft.value.length === initialLines.length) {
                const sortedBase = [...initialLines].sort().join('\0');
                const sortedDraft = [...draft.value].sort().join('\0');
                if (sortedBase === sortedDraft) {
                    initialLines = [...draft.value];
                }
            }
            interactiveHtml = `
                <ul class="cq-puzzle-list" id="daily-puzzle-list">
                    ${initialLines
                        .map(
                            (line, idx) => `
                            <li class="cq-puzzle-item" data-line="${CQ.escapeHTML(line)}">
                                <span aria-hidden="true" class="cq-muted">⋮⋮</span>
                                <code class="cq-puzzle-code">${CQ.escapeHTML(line)}</code>
                                <div class="cq-row" style="gap:0.25rem;">
                                    <button type="button" class="cq-btn cq-btn-ghost cq-btn-sm" data-move="up" aria-label="Move line ${idx + 1} of ${initialLines.length} up"${idx === 0 ? ' disabled' : ''}>↑</button>
                                    <button type="button" class="cq-btn cq-btn-ghost cq-btn-sm" data-move="down" aria-label="Move line ${idx + 1} of ${initialLines.length} down"${idx === initialLines.length - 1 ? ' disabled' : ''}>↓</button>
                                </div>
                            </li>
                        `
                        )
                        .join('')}
                </ul>
                <div style="margin-top:1rem;">
                    <button type="button" class="cq-btn cq-btn-primary" id="daily-puzzle-submit">${CQ.icon('check', { size: 'sm' })} <span>Submit Daily Order</span></button>
                </div>
            `;
        } else if (q.type === 'FindTheBug') {
            const lines = String(q.codeBlock || '').split('\n');
            interactiveHtml = `
                <div class="cq-bug-lines">
                    ${lines
                        .map(
                            (line, idx) => `
                            <button type="button" class="cq-bug-line" data-line-idx="${idx}" aria-pressed="false">
                                <span class="cq-bug-linenum">${idx + 1}</span>
                                <span class="cq-bug-code">${highlightLine(line, prismLang)}</span>
                            </button>
                        `
                        )
                        .join('')}
                </div>
                <div class="cq-flex-between" style="margin-top:1rem;">
                    <span class="cq-muted" id="daily-bug-label">Select the buggy line above.</span>
                    <button type="button" class="cq-btn cq-btn-primary" id="daily-bug-submit" disabled>${CQ.icon('flag', { size: 'sm' })} <span>Submit Bug Line</span></button>
                </div>
            `;
        } else if (q.type === 'FillInBlank') {
            const codeHtml = q.codeBlock
                ? `<div class="cq-code-block"><pre><code class="language-${prismLang}">${CQ.escapeHTML(q.codeBlock)}</code></pre></div>`
                : '';
            interactiveHtml = `
                ${codeHtml}
                <form id="daily-fill-form" class="cq-row" style="margin-top:1rem;" novalidate>
                    <input type="text" class="cq-input" id="daily-fill-input" placeholder="Type the missing code..." style="flex:1; min-width:220px; font-family:var(--cq-mono);" />
                    <button type="submit" class="cq-btn cq-btn-primary">Submit Answer</button>
                </form>
            `;
        }

        const introGreeting = pickNpcLine(npc.greetings, 0);
        const introDialogue = q.story ? `${introGreeting} — ${q.story}` : introGreeting;

        container.innerHTML = `
            ${buildNpcStageHtml(npc, challengeLang, {
                state: 'asking',
                reaction: 'Daily Quest',
                reactionIcon: 'calendar',
                dialogue: introDialogue,
            })}
            <div class="cq-card-header">
                <div class="cq-row" style="gap:0.45rem;">
                    <span class="cq-badge cq-badge-accent">${CQ.escapeHTML(challengeLang)}</span>
                    <span class="cq-badge">${CQ.escapeHTML(q.type)}</span>
                    <span class="cq-badge cq-badge-success">+${data.bonusXp || 50} XP Bonus</span>
                </div>
                <span class="cq-muted" style="font-size:0.86rem;">${CQ.escapeHTML(q.topic || data.topic)}</span>
            </div>
            <h2 style="margin:0 0 0.9rem; font-size:1.2rem; font-weight:700;">${CQ.escapeHTML(q.question || 'Solve today’s challenge')}</h2>
            <div id="daily-interactive">${interactiveHtml}</div>
            <div id="daily-feedback" class="cq-explanation-drawer hidden"></div>
        `;

        CQ.highlightCode(container);
        if (q.type === 'FillInBlank' && typeof CQ.enhanceFillBlankBlocks === 'function') {
            const headingEl = container.querySelector('h2');
            if (headingEl) CQ.enhanceFillBlankBlocks(headingEl, q.blankLength);
            container.querySelectorAll('#daily-interactive .cq-code-block').forEach((el) => {
                CQ.enhanceFillBlankBlocks(el, q.blankLength);
            });
        }

        let attempts = 0;
        let isSubmitting = false;
        let isSolved = false;
        let activeCcUi = null;
        let selectedLineIndex = null;

        function persistCurrentDraft() {
            if (isSolved) return;
            if (q.type === 'CodeChallenge' && activeCcUi?.editor) {
                saveDailyDraft(data.dateKey, qId, 'CodeChallenge', activeCcUi.editor.getValue());
            } else if (q.type === 'FillInBlank') {
                const val = document.getElementById('daily-fill-input')?.value || '';
                if (val) saveDailyDraft(data.dateKey, qId, 'FillInBlank', val);
            } else if (q.type === 'Puzzle') {
                const listEl = document.getElementById('daily-puzzle-list');
                if (listEl) {
                    const lines = Array.from(listEl.querySelectorAll('.cq-puzzle-item')).map((li) =>
                        li.getAttribute('data-line')
                    );
                    saveDailyDraft(data.dateKey, qId, 'Puzzle', lines);
                }
            } else if (q.type === 'FindTheBug' && selectedLineIndex !== null) {
                saveDailyDraft(data.dateKey, qId, 'FindTheBug', selectedLineIndex);
            }
        }

        document.querySelector('#daily-guest-banner a')?.addEventListener('click', persistCurrentDraft);

        function setInteractiveLocked(locked, uiMeta = {}) {
            const cc = uiMeta.ccUi || activeCcUi;
            if (cc) {
                if (locked) cc.lock();
                else cc.unlock();
            } else {
                const interactiveEl = document.getElementById('daily-interactive');
                interactiveEl?.querySelectorAll('button, input, textarea').forEach((el) => {
                    el.disabled = Boolean(locked);
                });
                if (!locked) {
                    if (q.type === 'Puzzle') {
                        syncDailyPuzzleButtons(document.getElementById('daily-puzzle-list'), false);
                    }
                    if (q.type === 'FindTheBug') {
                        const bugSubmit = document.getElementById('daily-bug-submit');
                        if (bugSubmit) bugSubmit.disabled = selectedLineIndex === null;
                    }
                }
            }
            if (sortableInstance && typeof sortableInstance.option === 'function') {
                sortableInstance.option('disabled', Boolean(locked));
            }
        }

        async function submitDaily(answerPayload, uiMeta = {}) {
            if (!currentUser) {
                persistCurrentDraft();
                window.location.href = CQ.buildAuthUrl('/login', '/daily');
                return null;
            }
            if (isSubmitting || isSolved) return null;
            isSubmitting = true;
            setInteractiveLocked(true, uiMeta);

            const feedbackEl = document.getElementById('daily-feedback');
            const npcStage = document.getElementById('daily-npc-stage');
            const npcPortrait = document.getElementById('daily-npc-portrait-wrap');
            const npcReaction = document.getElementById('daily-npc-reaction-pill');
            const npcDialogue = document.getElementById('daily-npc-dialogue');

            setNpcStageState(npcStage, npcPortrait, 'thinking');
            if (npcReaction) npcReaction.innerHTML = `${CQ.icon('clock', { size: 'sm' })} Evaluating...`;

            try {
                const res = await CQ.api('/api/daily/answer', {
                    method: 'POST',
                    body: {
                        dateKey: data.dateKey,
                        answerPayload,
                    },
                });

                if (uiMeta.ccUi) {
                    const merged = res.codeRunResult && typeof res.codeRunResult === 'object' ? { ...res, ...res.codeRunResult } : res;
                    uiMeta.ccUi.showResults(merged);
                }

                if (res.correct) {
                    isSolved = true;
                    clearDailyDraft(data.dateKey);
                    saveDailySolvedMeta(data.dateKey, {
                        explanation: res.explanation || '',
                        correctAnswer: res.correctAnswer || null,
                        submittedCode: typeof answerPayload?.code === 'string' ? answerPayload.code : undefined,
                    });

                    if (q.type === 'MCQ' || q.type === 'Promotional') {
                        const correctIdx = res.correctAnswer?.correctIndex;
                        container.querySelectorAll('[data-option-idx]').forEach((btn) => {
                            const idx = Number(btn.getAttribute('data-option-idx'));
                            btn.classList.remove('selected', 'wrong');
                            if (idx === correctIdx || uiMeta.selectedButton === btn) {
                                btn.classList.add('correct');
                            }
                        });
                    } else if (q.type === 'FindTheBug') {
                        const buggyIdx = res.correctAnswer?.buggyLineIndex;
                        container.querySelectorAll('[data-line-idx]').forEach((btn) => {
                            const idx = Number(btn.getAttribute('data-line-idx'));
                            btn.classList.remove('selected', 'wrong');
                            if (idx === buggyIdx || idx === answerPayload?.selectedLineIndex) {
                                btn.classList.add('correct');
                            }
                        });
                    }

                    if (!data.alreadyCompleted) {
                        data.alreadyCompleted = true;
                        data.completedCount = Number(data.completedCount || 0) + 1;
                        const pillEl = document.getElementById('daily-solvers-pill');
                        if (pillEl) {
                            pillEl.textContent = `${data.completedCount} solved today`;
                        }
                    }

                    if (res.hud) CQ.updateHud(res.hud);
                    if (Array.isArray(res.newBadges)) {
                        res.newBadges.forEach((b) =>
                            CQ.toast(`Badge Unlocked: ${b.name}!`, 'success', 4500)
                        );
                    }
                    CQ.toast(`Daily Quest Complete! +${res.xpEarned || 50} XP`, 'success', 4000);

                    const streak = Number(res.hud?.streakCount || 0);
                    setNpcStageState(npcStage, npcPortrait, streak >= 3 ? 'streak' : 'happy');
                    if (npcReaction) {
                        npcReaction.innerHTML = streak >= 3
                            ? `${CQ.icon('flame', { size: 'sm' })} ${streak}-Day Streak!`
                            : `${CQ.icon('sparkles', { size: 'sm' })} +${res.xpEarned || 50} XP!`;
                    }
                    if (npcDialogue) {
                        npcDialogue.textContent =
                            pickNpcLine(npc.victoryLines, 0) ||
                            pickNpcLine(npc.correctLines, 0) ||
                            'Daily quest conquered!';
                    }

                    setInteractiveLocked(true, uiMeta);

                    const badgesHtml = Array.isArray(res.newBadges) && res.newBadges.length
                        ? `<div class="cq-row" style="margin-top:0.65rem;">${res.newBadges
                              .map((b) => `<span class="cq-badge cq-badge-success">${CQ.icon('award', { size: 'sm' })} ${CQ.escapeHTML(b.name)}</span>`)
                              .join('')}</div>`
                        : '';

                    if (feedbackEl) {
                        feedbackEl.className = 'cq-explanation-drawer correct';
                        feedbackEl.innerHTML = `
                            <div class="cq-flex-between">
                                <div class="cq-row">
                                    <strong style="font-size:1.1rem;">${CQ.icon('trophy', { size: 'sm' })} Daily Quest Conquered!</strong>
                                    <span class="cq-badge cq-badge-success">+${res.xpEarned || 50} XP</span>
                                </div>
                                <a href="/play" class="cq-btn cq-btn-primary cq-btn-sm">Keep Playing →</a>
                            </div>
                            ${res.explanation ? `<p style="margin:0.65rem 0 0;">${CQ.escapeHTML(res.explanation)}</p>` : ''}
                            ${badgesHtml}
                        `;
                    }
                } else {
                    attempts += 1;

                    if (q.type === 'MCQ' || q.type === 'Promotional') {
                        if (uiMeta.selectedButton) {
                            uiMeta.selectedButton.classList.remove('selected');
                            uiMeta.selectedButton.classList.add('wrong');
                        }
                    } else if (q.type === 'FindTheBug') {
                        const chosenIdx = answerPayload?.selectedLineIndex;
                        container.querySelectorAll('[data-line-idx]').forEach((btn) => {
                            const idx = Number(btn.getAttribute('data-line-idx'));
                            btn.classList.remove('selected');
                            btn.setAttribute('aria-pressed', 'false');
                            if (idx === chosenIdx) {
                                btn.classList.add('wrong');
                            }
                        });
                        selectedLineIndex = null;
                        const labelEl = document.getElementById('daily-bug-label');
                        if (labelEl) labelEl.textContent = 'Select a different line above.';
                    }

                    setInteractiveLocked(false, uiMeta);

                    setNpcStageState(npcStage, npcPortrait, 'encouraging');
                    if (npcReaction) npcReaction.innerHTML = `${CQ.icon('refresh', { size: 'sm' })} Try Again!`;
                    if (npcDialogue) {
                        npcDialogue.textContent =
                            pickNpcLine(npc.wrongLines, attempts - 1) ||
                            'Almost there—check every line carefully and try again!';
                    }

                    if (feedbackEl) {
                        feedbackEl.className = 'cq-explanation-drawer wrong';
                        feedbackEl.innerHTML = `
                            <strong>${CQ.icon('x', { size: 'sm' })} Not quite right — try again!</strong>
                            ${res.hint ? `<p style="margin:0.45rem 0 0;"><strong>${CQ.icon('sparkles', { size: 'sm' })} Hint:</strong> ${CQ.escapeHTML(res.hint)}</p>` : '<p class="cq-muted" style="margin:0.45rem 0 0;">Review the logic carefully and submit another answer.</p>'}
                        `;
                    }
                }
                return res;
            } catch (err) {
                if (err && err.status === 409) {
                    isSolved = true;
                    clearDailyDraft(data.dateKey);
                    setInteractiveLocked(true, uiMeta);
                    setNpcStageState(npcStage, npcPortrait, 'happy');
                    if (npcReaction) npcReaction.innerHTML = `${CQ.icon('trophy', { size: 'sm' })} Daily Complete`;
                    CQ.toast(err.message || 'Daily challenge already completed today.', 'info');
                    return null;
                }
                setInteractiveLocked(false, uiMeta);
                setNpcStageState(npcStage, npcPortrait, 'asking');
                if (npcReaction) npcReaction.innerHTML = `${CQ.icon('calendar', { size: 'sm' })} Daily Quest`;
                CQ.toast(err.message || 'Could not submit daily answer.', 'error');
                return null;
            } finally {
                isSubmitting = false;
            }
        }

        if (q.type === 'CodeChallenge') {
            const interactiveEl = document.getElementById('daily-interactive');
            const draft = getDailyDraft(data.dateKey, qId);
            activeCcUi = CQ.mountCodeChallenge(interactiveEl, q, {
                submitLabel: 'Submit Solution',
                showHeading: false,
                onSubmit: async ({ code }, ccUi) => {
                    await submitDaily({ code }, { ccUi });
                },
            });
            if (activeCcUi?.editor) {
                if (draft && draft.type === 'CodeChallenge' && typeof draft.value === 'string') {
                    activeCcUi.editor.setValue(draft.value);
                }
                activeCcUi.editor.textarea.addEventListener('input', () => {
                    if (!isSolved) {
                        saveDailyDraft(data.dateKey, qId, 'CodeChallenge', activeCcUi.editor.getValue());
                    }
                });
            }
        } else if (q.type === 'MCQ' || q.type === 'Promotional') {
            container.querySelectorAll('[data-option-idx]').forEach((btn) => {
                btn.addEventListener('click', () => {
                    if (isSubmitting || isSolved) return;
                    submitDaily(
                        { selectedIndex: Number(btn.getAttribute('data-option-idx')) },
                        { selectedButton: btn }
                    );
                });
            });
        } else if (q.type === 'Puzzle') {
            const listEl = document.getElementById('daily-puzzle-list');
            if (listEl && window.Sortable) {
                sortableInstance = window.Sortable.create(listEl, {
                    animation: 150,
                    onEnd: () => {
                        syncDailyPuzzleButtons(listEl, isSubmitting || isSolved);
                        persistCurrentDraft();
                    },
                });
            }
            syncDailyPuzzleButtons(listEl, false);
            listEl?.addEventListener('click', (e) => {
                const moveBtn = e.target.closest('[data-move]');
                if (!moveBtn || isSubmitting || isSolved) return;
                const item = moveBtn.closest('.cq-puzzle-item');
                if (!item) return;
                const dir = moveBtn.getAttribute('data-move');
                let moved = false;
                if (dir === 'up' && item.previousElementSibling) {
                    listEl.insertBefore(item, item.previousElementSibling);
                    moved = true;
                }
                if (dir === 'down' && item.nextElementSibling) {
                    listEl.insertBefore(item.nextElementSibling, item);
                    moved = true;
                }
                if (moved) {
                    syncDailyPuzzleButtons(listEl, false);
                    persistCurrentDraft();
                }
            });
            document.getElementById('daily-puzzle-submit')?.addEventListener('click', () => {
                if (!listEl || isSubmitting || isSolved) return;
                const orderedLines = Array.from(listEl.querySelectorAll('.cq-puzzle-item')).map((li) =>
                    li.getAttribute('data-line')
                );
                submitDaily({ orderedLines });
            });
        } else if (q.type === 'FindTheBug') {
            const submitBtn = document.getElementById('daily-bug-submit');
            const labelEl = document.getElementById('daily-bug-label');
            const draft = getDailyDraft(data.dateKey, qId);
            const selectLine = (idx) => {
                container.querySelectorAll('[data-line-idx]').forEach((b) => {
                    const active = Number(b.getAttribute('data-line-idx')) === idx;
                    b.classList.toggle('selected', active);
                    b.setAttribute('aria-pressed', active ? 'true' : 'false');
                });
                selectedLineIndex = idx;
                if (labelEl) labelEl.textContent = `Line ${selectedLineIndex + 1} selected`;
                if (submitBtn) submitBtn.disabled = false;
            };
            if (draft && draft.type === 'FindTheBug' && Number.isInteger(draft.value)) {
                selectLine(draft.value);
            }
            container.querySelectorAll('[data-line-idx]').forEach((btn) => {
                btn.addEventListener('click', () => {
                    if (isSubmitting || isSolved) return;
                    const idx = Number(btn.getAttribute('data-line-idx'));
                    btn.classList.remove('wrong');
                    selectLine(idx);
                    saveDailyDraft(data.dateKey, qId, 'FindTheBug', idx);
                });
            });
            submitBtn?.addEventListener('click', () => {
                if (selectedLineIndex !== null && !isSubmitting && !isSolved) {
                    submitDaily({ selectedLineIndex });
                }
            });
        } else if (q.type === 'FillInBlank') {
            const fillInput = document.getElementById('daily-fill-input');
            const draft = getDailyDraft(data.dateKey, qId);
            if (fillInput && draft && draft.type === 'FillInBlank' && typeof draft.value === 'string') {
                fillInput.value = draft.value;
            }
            fillInput?.addEventListener('input', () => {
                if (!isSolved) {
                    saveDailyDraft(data.dateKey, qId, 'FillInBlank', fillInput.value);
                }
            });
            document.getElementById('daily-fill-form')?.addEventListener('submit', (e) => {
                e.preventDefault();
                if (isSubmitting || isSolved) return;
                const text = fillInput?.value.trim() || '';
                if (!text) {
                    CQ.toast('Please enter your answer before submitting.', 'warn');
                    fillInput?.focus();
                    return;
                }
                submitDaily({ text });
            });
        }
    }

    document.addEventListener('DOMContentLoaded', async () => {
        const { user } = await CQ.initShell({ activeNav: 'daily', requireAuth: false });
        currentUser = user;

        const guestBanner = document.getElementById('daily-guest-banner');
        const guestLoginLink = document.getElementById('daily-guest-login-link');
        if (guestLoginLink) {
            guestLoginLink.href = CQ.buildAuthUrl('/login', '/daily');
        }
        if (guestBanner && !user) {
            guestBanner.classList.remove('hidden');
        }

        try {
            const [dailyRes, npcRes] = await Promise.all([
                CQ.api('/api/daily'),
                CQ.api('/api/npcs').catch(() => []),
            ]);
            npcs = mergeNpcCatalog(npcRes);
            dailyData = dailyRes;
            renderDailyChallenge(dailyData);
        } catch (err) {
            const container = document.getElementById('daily-container');
            if (container) {
                container.innerHTML = `<div class="cq-empty">${CQ.escapeHTML(err.message || 'Could not load daily challenge.')}</div>`;
            }
        }
    });
})();
