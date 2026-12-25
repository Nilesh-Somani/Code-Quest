(function () {
    const TRACKS = [
        {
            name: 'Java',
            slug: 'java',
            icon: 'code',
            color: '#f59e0b',
            tag: 'OOP & Concurrency',
            desc: 'Master classes, collections, generics, streams, and multithreaded execution.',
        },
        {
            name: 'Python',
            slug: 'python',
            icon: 'sparkles',
            color: '#3b82f6',
            tag: 'Data & Decorators',
            desc: 'Practice Pythonic data structures, comprehensions, decorators, and async generators.',
        },
        {
            name: 'C/C++',
            slug: 'c-cpp',
            icon: 'sliders',
            color: '#6366f1',
            tag: 'Memory & STL',
            desc: 'Sharpen pointers, memory safety, structs, templates, and STL algorithms.',
        },
        {
            name: 'Web',
            slug: 'web',
            icon: 'layers',
            color: '#10b981',
            tag: 'HTML, CSS & DOM',
            desc: 'Build semantic markup, responsive grid/flex layouts, events, and accessibility.',
        },
        {
            name: 'JavaScript/TypeScript',
            slug: 'javascript-typescript',
            icon: 'zap',
            color: '#eab308',
            tag: 'Async & Types',
            desc: 'Conquer closures, promises, event loops, TypeScript types, and module patterns.',
        },
        {
            name: 'SQL',
            slug: 'sql',
            icon: 'database',
            color: '#0ea5e9',
            tag: 'Joins & Indexing',
            desc: 'Write accurate filters, relational joins, aggregations, subqueries, and indexes.',
        },
    ];

    function toLanguageSlug(lang) {
        const key = String(lang || '').trim();
        const found = TRACKS.find((t) => t.name.toLowerCase() === key.toLowerCase());
        if (found) return found.slug;
        return key.toLowerCase().replace(/\+\+/g, 'pp').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'python';
    }

    let samples = [];
    let sampleIndex = 0;

    const ONBOARDING_DISMISSED_KEY = 'cq_onboarding_dismissed';

    function deriveOnboardingState(user, hud, stats = null) {
        const xp = Number(stats?.player?.xp ?? hud?.xp ?? 0);
        const streak = Number(stats?.player?.streakCount ?? hud?.streakCount ?? 0);
        const badges = Array.isArray(stats?.player?.badges) ? stats.player.badges : [];
        const langStats = stats?.player?.languageStats || {};
        const totalSolved = Object.values(langStats).reduce(
            (sum, entry) => sum + Number(entry?.solved || 0),
            0
        );
        const duelStats = stats?.player?.duelStats || {};
        const totalDuels =
            Number(duelStats.wins || 0) +
            Number(duelStats.losses || 0) +
            Number(duelStats.draws || 0);

        const step1Done = Boolean(user && (totalSolved > 0 || xp > 0));
        const step2Done = Boolean(
            user && (stats?.daily?.alreadyCompleted || badges.some((b) => b.id === 'daily_hero'))
        );
        const step3Done = Boolean(
            user &&
                (Number(stats?.profile?.publishedBlogsCount || 0) > 0 ||
                    Number(stats?.profile?.publishedQuizzesCount || 0) > 0 ||
                    badges.some((b) => b.id === 'community_author'))
        );
        const step4Done = Boolean(user && totalDuels > 0);

        const steps = [
            { num: 1, label: 'Play your first Quest', href: '/play', done: step1Done },
            { num: 2, label: 'Try Daily Quest', href: '/daily', done: step2Done },
            { num: 3, label: 'Explore / Write Question Blogs', href: '/blogs', done: step3Done },
            { num: 4, label: 'Enter a 1v1 Duel', href: '/duels', done: step4Done },
        ];

        const nextPending = steps.find((s) => !s.done);
        const activeStep = nextPending ? nextPending.num : 4;
        const allDone = Boolean(user && !nextPending);

        let badgeText = 'Getting Started';
        let titleText = 'Recommended Next Step: Play Your First Quest';
        let descText =
            'Pick any of the 6 tracks, solve an interactive 8-challenge quest, and earn your first XP and streak.';
        let primaryHref = '/play';
        let primaryLabel = '1. Play Your First Quest →';

        if (user) {
            const name = user.displayName || user.username;
            const summaryMeta = `${xp} XP${streak > 0 ? ` · ${streak}d streak` : ''}`;
            if (allDone) {
                badgeText = 'All Milestones Complete';
                titleText = `Keep Climbing, ${name}! (${summaryMeta})`;
                descText =
                    'You have tried Quests, Daily Challenges, Community Blogs, and 1v1 Duels. Push your ELO and mastery higher!';
                primaryHref = '/play';
                primaryLabel = 'Continue Skill Tree →';
            } else if (activeStep === 1) {
                badgeText = 'Starter Guide';
                titleText = `Welcome, ${name}! Start Your First Coding Quest`;
                descText =
                    'Finish your first Skill Tree round to build momentum, then claim the +50 XP Daily Quest bonus.';
                primaryHref = '/play';
                primaryLabel = 'Play First Quest →';
            } else if (activeStep === 2) {
                badgeText = 'Next Step (2/4)';
                titleText = `Nice Start, ${name}! (${summaryMeta})`;
                descText =
                    'Tackle today’s community-wide Daily Quest for +50 Bonus XP and start your daily streak.';
                primaryHref = '/daily';
                primaryLabel = 'Try Daily Quest →';
            } else if (activeStep === 3) {
                badgeText = 'Next Step (3/4)';
                titleText = `Keep Going, ${name}! (${summaryMeta})`;
                descText =
                    'Explore verified Question Blogs or publish your own walkthrough in Creator Studio.';
                primaryHref = '/blogs';
                primaryLabel = 'Explore Question Blogs →';
            } else {
                badgeText = 'Next Step (4/4)';
                titleText = `Almost There, ${name}! (${summaryMeta})`;
                descText =
                    'Challenge a live opponent or the Code Quest Bot in a fast-paced 1v1 coding duel!';
                primaryHref = '/duels';
                primaryLabel = 'Enter a 1v1 Duel →';
            }
        }

        return { badgeText, titleText, descText, primaryHref, primaryLabel, activeStep, steps };
    }

    function renderOnboardingGuide(user, hud, stats = null) {
        const container = document.getElementById('onboarding-next-step');
        if (!container) return;

        let dismissed = false;
        try {
            dismissed = localStorage.getItem(ONBOARDING_DISMISSED_KEY) === '1';
        } catch (_err) {
            dismissed = false;
        }
        if (dismissed) {
            container.classList.add('hidden');
            container.hidden = true;
            return;
        }

        const { badgeText, titleText, descText, primaryHref, primaryLabel, activeStep, steps } =
            deriveOnboardingState(user, hud, stats);

        container.innerHTML = `
            <div class="cq-flex-between" style="gap: 0.75rem; flex-wrap: wrap; margin-bottom: 0.65rem;">
                <div class="cq-row" style="gap: 0.5rem; align-items: center;">
                    <span class="cq-badge cq-badge-accent">${CQ.icon('sparkles', { size: 'sm' })} ${CQ.escapeHTML(badgeText)}</span>
                    <strong style="font-size: 1.05rem;">${CQ.escapeHTML(titleText)}</strong>
                </div>
                <button type="button" class="cq-btn cq-btn-ghost cq-btn-sm" id="dismiss-onboarding-btn">Dismiss Guide</button>
            </div>
            <p class="cq-muted" style="margin: 0 0 0.85rem; font-size: 0.92rem;">${CQ.escapeHTML(descText)}</p>
            <div class="cq-row" style="gap: 0.5rem; flex-wrap: wrap; margin-bottom: 0.85rem;">
                ${steps
                    .map(
                        (s) => `
                        <a href="${s.href}" class="cq-pill" style="${s.num === activeStep ? 'border-color: var(--cq-accent); background: var(--cq-accent-soft); color: var(--cq-accent); font-weight: 700;' : s.done ? 'border-color: var(--cq-success); background: var(--cq-success-soft); color: var(--cq-success-text);' : ''}">
                            ${s.done ? CQ.icon('check', { size: 'sm' }) : ''}<span>${s.done ? '' : `${s.num}. `}${CQ.escapeHTML(s.label)}</span>
                        </a>
                    `
                    )
                    .join('')}
            </div>
            <div class="cq-row" style="gap: 0.55rem; flex-wrap: wrap;">
                <a href="${primaryHref}" class="cq-btn cq-btn-primary cq-btn-sm">${CQ.escapeHTML(primaryLabel)}</a>
                <a href="/daily" class="cq-btn cq-btn-secondary cq-btn-sm">Try Daily Quest</a>
                <a href="/create" class="cq-btn cq-btn-ghost cq-btn-sm">Write Question Blog</a>
                ${!user ? '<a href="/register" class="cq-btn cq-btn-ghost cq-btn-sm">Create Free Account</a>' : ''}
            </div>
        `;

        container.classList.remove('hidden');
        container.hidden = false;

        const dismissBtn = document.getElementById('dismiss-onboarding-btn');
        if (dismissBtn) {
            dismissBtn.addEventListener('click', () => {
                try {
                    localStorage.setItem(ONBOARDING_DISMISSED_KEY, '1');
                } catch (_err) {
                    // ignore storage errors
                }
                container.classList.add('hidden');
                container.hidden = true;
            });
        }
    }

    async function loadOnboardingStats(user) {
        if (!user) return null;
        const [player, daily, profile] = await Promise.all([
            CQ.api('/api/player').catch(() => null),
            CQ.api('/api/daily').catch(() => null),
            user.username
                ? CQ.api(`/api/user/profile/${encodeURIComponent(user.username)}`).catch(() => null)
                : Promise.resolve(null),
        ]);
        return { player, daily, profile };
    }

    function renderTracks() {
        const grid = document.getElementById('tracks-grid');
        if (!grid) return;

        grid.innerHTML = TRACKS.map((t) => {
            const href = `/play/${encodeURIComponent(t.slug)}`;
            return `
                <a href="${href}" class="cq-card cq-card-interactive" style="display:flex; flex-direction:column; justify-content:space-between; gap:0.75rem;">
                    <div>
                        <div class="cq-flex-between" style="margin-bottom:0.55rem;">
                            <span style="display:inline-flex; align-items:center; justify-content:center; width:2.15rem; height:2.15rem; border-radius:var(--cq-radius-sm); background:color-mix(in srgb, ${t.color} 14%, transparent); color:${t.color};">${CQ.icon(t.icon, { size: 'lg' })}</span>
                            <span class="cq-badge cq-badge-accent">${CQ.escapeHTML(t.tag)}</span>
                        </div>
                        <h3 style="margin:0 0 0.35rem; font-size:1.12rem; font-weight:700;">${CQ.escapeHTML(t.name)}</h3>
                        <p class="cq-muted" style="margin:0; font-size:0.9rem;">${CQ.escapeHTML(t.desc)}</p>
                    </div>
                    <span style="font-size:0.86rem; font-weight:700; color:var(--cq-accent);">Enter Track →</span>
                </a>
            `;
        }).join('');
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

    function updateNextSampleButton() {
        const nextBtn = document.getElementById('next-sample-btn');
        if (nextBtn) {
            nextBtn.disabled = samples.length <= 1;
        }
    }

    function renderSample(sample) {
        const body = document.getElementById('sample-preview-body');
        const langBadge = document.getElementById('sample-lang-badge');
        const typeBadge = document.getElementById('sample-type-badge');
        if (!body) return;

        updateNextSampleButton();

        if (!sample) {
            if (langBadge) langBadge.textContent = 'Sample Arena';
            if (typeBadge) typeBadge.textContent = 'Preview';
            body.innerHTML = `
                <div class="cq-empty">
                    <p style="margin:0 0 0.75rem;">Ready to begin your first quest?</p>
                    <a href="/play" class="cq-btn cq-btn-primary cq-btn-sm">Launch Arena</a>
                </div>
            `;
            return;
        }

        const sampleLang = sample.language || 'Python';
        const playHref = `/play/${encodeURIComponent(toLanguageSlug(sampleLang))}`;
        const prismLang = CQ.prismLang(sampleLang);

        if (langBadge) langBadge.textContent = sampleLang;
        if (typeBadge) typeBadge.textContent = sample.type === 'Promotional' ? 'Bonus Trial' : (sample.type || 'Challenge');

        const promptText = sample.question || sample.story || 'Solve this challenge in the arena!';
        const codeHtml = sample.codeBlock
            ? `<div class="cq-code-block"><pre><code class="language-${prismLang}">${CQ.escapeHTML(sample.codeBlock)}</code></pre></div>`
            : '';

        let extraHtml = '';
        let renderCodeAbove = true;

        if (sample.type === 'FindTheBug' && sample.codeBlock) {
            renderCodeAbove = false;
            const lines = String(sample.codeBlock).split('\n');
            extraHtml = `
                <div class="cq-bug-lines" style="margin-top:0.75rem;">
                    ${lines
                        .map(
                            (line, idx) => `
                            <button type="button" class="cq-bug-line" data-sample-line="${idx}" aria-pressed="false">
                                <span class="cq-bug-linenum">${idx + 1}</span>
                                <span class="cq-bug-code">${highlightLine(line, prismLang)}</span>
                            </button>
                        `
                        )
                        .join('')}
                </div>
                <div class="cq-flex-between" style="margin-top:0.75rem;">
                    <span class="cq-muted" id="sample-bug-label" style="font-size:0.82rem;">Click the buggy line above.</span>
                    <button type="button" class="cq-btn cq-btn-primary cq-btn-sm" id="sample-bug-check" disabled>Check Bug Line</button>
                </div>
            `;
        } else if (sample.type === 'FillInBlank') {
            extraHtml = `
                <form id="sample-fill-form" class="cq-row" style="margin-top:0.75rem;" novalidate>
                    <input type="text" class="cq-input" id="sample-fill-input" placeholder="Type the missing code..." style="flex:1; min-width:180px; font-family:var(--cq-mono);" />
                    <button type="submit" class="cq-btn cq-btn-primary cq-btn-sm">Check Answer</button>
                </form>
            `;
        } else if (Array.isArray(sample.options) && sample.options.length > 0) {
            const keys = ['A', 'B', 'C', 'D', 'E'];
            extraHtml = `
                <div class="cq-stack" style="gap:0.45rem; margin-top:0.75rem;">
                    ${sample.options
                        .slice(0, 5)
                        .map(
                            (opt, i) => `
                            <button type="button" class="cq-option-btn" data-sample-opt="${i}" aria-pressed="false" style="padding:0.62rem 0.85rem;">
                                <span class="cq-option-key">${keys[i] || i + 1}</span>
                                <span>${CQ.escapeHTML(opt)}</span>
                            </button>
                        `
                        )
                        .join('')}
                </div>
            `;
        } else if (Array.isArray(sample.puzzleText) && sample.puzzleText.length > 0) {
            extraHtml = `
                <div class="cq-stack" style="gap:0.4rem; margin-top:0.75rem;">
                    ${sample.puzzleText
                        .slice(0, 4)
                        .map(
                            (line) => `
                            <div class="cq-puzzle-item" style="cursor:default; padding:0.5rem 0.75rem;">
                                <code class="cq-puzzle-code">${CQ.escapeHTML(line)}</code>
                            </div>
                        `
                        )
                        .join('')}
                </div>
            `;
        }

        body.innerHTML = `
            <p style="margin:0 0 0.5rem; font-weight:600;">${CQ.escapeHTML(promptText)}</p>
            ${renderCodeAbove ? codeHtml : ''}
            ${extraHtml}
            <div id="sample-preview-feedback" class="cq-explanation-drawer hidden" style="margin-top:0.75rem;"></div>
            <div class="cq-flex-between" style="margin-top:0.9rem; gap:0.5rem; flex-wrap:wrap;">
                <span class="cq-muted" style="font-size:0.82rem;">Topic: ${CQ.escapeHTML(sample.topic || 'Fundamentals')} • ${CQ.escapeHTML(sample.difficulty || 'Easy')}</span>
                <a href="${playHref}" class="cq-btn cq-btn-primary cq-btn-sm">Practice more in Play →</a>
            </div>
        `;

        CQ.highlightCode(body);
        if (sample.type === 'FillInBlank' && typeof CQ.enhanceFillBlankBlocks === 'function') {
            const promptEl = body.querySelector('p');
            if (promptEl) CQ.enhanceFillBlankBlocks(promptEl, sample.blankLength);
            body.querySelectorAll('.cq-code-block').forEach((el) => {
                CQ.enhanceFillBlankBlocks(el, sample.blankLength);
            });
        }

        const feedbackEl = document.getElementById('sample-preview-feedback');
        function showSampleFeedback({ tone = 'correct', iconName = '', title, detail = '' }) {
            if (!feedbackEl) return;
            feedbackEl.className = `cq-explanation-drawer ${tone === 'wrong' ? 'wrong' : 'correct'}`;
            const iconHtml = iconName ? `${CQ.icon(iconName, { size: 'sm' })} ` : '';
            feedbackEl.innerHTML = `
                <div class="cq-flex-between" style="gap:0.5rem; flex-wrap:wrap;">
                    <strong style="display:inline-flex; align-items:center; gap:0.35rem;">${iconHtml}${CQ.escapeHTML(title)}</strong>
                    <a href="${playHref}" class="cq-btn cq-btn-primary cq-btn-sm">Practice more in Play →</a>
                </div>
                ${detail ? `<p style="margin:0.45rem 0 0; font-size:0.88rem;">${CQ.escapeHTML(detail)}</p>` : ''}
            `;
        }

        if (Array.isArray(sample.options) && sample.options.length > 0 && sample.type !== 'FindTheBug' && sample.type !== 'FillInBlank') {
            body.querySelectorAll('[data-sample-opt]').forEach((btn) => {
                btn.addEventListener('click', () => {
                    const pickedIdx = Number(btn.getAttribute('data-sample-opt'));
                    const hasKey = typeof sample.correctIndex === 'number';
                    body.querySelectorAll('[data-sample-opt]').forEach((b) => {
                        const active = b === btn;
                        b.classList.toggle('selected', active);
                        b.setAttribute('aria-pressed', active ? 'true' : 'false');
                        if (hasKey) b.disabled = true;
                    });
                    if (hasKey) {
                        const isCorrect = pickedIdx === sample.correctIndex;
                        body.querySelectorAll('[data-sample-opt]').forEach((b) => {
                            const idx = Number(b.getAttribute('data-sample-opt'));
                            if (idx === sample.correctIndex) b.classList.add('correct');
                            else if (idx === pickedIdx && !isCorrect) b.classList.add('wrong');
                        });
                        showSampleFeedback({
                            tone: isCorrect ? 'correct' : 'wrong',
                            iconName: isCorrect ? 'check' : 'x',
                            title: isCorrect ? 'Spot on!' : 'Not quite right!',
                            detail: sample.explanation || (isCorrect ? 'Great reasoning — ready for a full quest?' : 'Try another sample or jump into Play Arena for full hints and explanations.'),
                        });
                    } else {
                        showSampleFeedback({
                            tone: 'correct',
                            iconName: 'check',
                            title: 'Selection locked in!',
                            detail: sample.explanation || 'Jump into the Play Arena to verify your answer, earn XP, and unlock full explanations.',
                        });
                    }
                });
            });
        } else if (sample.type === 'FindTheBug') {
            let selectedLine = null;
            const checkBtn = document.getElementById('sample-bug-check');
            const lbl = document.getElementById('sample-bug-label');
            body.querySelectorAll('[data-sample-line]').forEach((btn) => {
                btn.addEventListener('click', () => {
                    const idx = Number(btn.getAttribute('data-sample-line'));
                    selectedLine = idx;
                    body.querySelectorAll('[data-sample-line]').forEach((b) => {
                        const active = b === btn;
                        b.classList.toggle('selected', active);
                        b.setAttribute('aria-pressed', active ? 'true' : 'false');
                    });
                    if (lbl) lbl.textContent = `Line ${idx + 1} selected`;
                    if (checkBtn) checkBtn.disabled = false;
                });
            });
            checkBtn?.addEventListener('click', () => {
                if (selectedLine === null) return;
                const hasKey = typeof sample.buggyLineIndex === 'number';
                if (hasKey) {
                    const isCorrect = selectedLine === sample.buggyLineIndex;
                    body.querySelectorAll('[data-sample-line]').forEach((b) => {
                        const idx = Number(b.getAttribute('data-sample-line'));
                        b.disabled = true;
                        b.classList.remove('selected');
                        if (idx === sample.buggyLineIndex) b.classList.add('correct');
                        else if (idx === selectedLine && !isCorrect) b.classList.add('wrong');
                    });
                    checkBtn.disabled = true;
                    showSampleFeedback({
                        tone: isCorrect ? 'correct' : 'wrong',
                        iconName: isCorrect ? 'check' : 'x',
                        title: isCorrect ? 'Bug spotted!' : `Bug is on Line ${sample.buggyLineIndex + 1}`,
                        detail: sample.explanation || 'Practice more bug hunts in the Play Arena!',
                    });
                } else {
                    showSampleFeedback({
                        tone: 'correct',
                        iconName: 'flag',
                        title: `Line ${selectedLine + 1} flagged!`,
                        detail: sample.explanation || 'Enter the Play Arena to verify your bug report and earn XP.',
                    });
                }
            });
        } else if (sample.type === 'FillInBlank') {
            const form = document.getElementById('sample-fill-form');
            const input = document.getElementById('sample-fill-input');
            form?.addEventListener('submit', (e) => {
                e.preventDefault();
                const val = input ? input.value.trim() : '';
                if (!val) {
                    CQ.toast('Please enter an answer to preview.', 'warn');
                    input?.focus();
                    return;
                }
                const hasKey = typeof sample.blankAnswer === 'string' && sample.blankAnswer.trim() !== '';
                if (hasKey) {
                    const normalizeBlankText = (v) =>
                        String(v ?? '')
                            .trim()
                            .toLowerCase()
                            .replace(/\s+/g, ' ');
                    const expected = sample.blankAnswer.trim();
                    const accepted = [
                        expected,
                        ...(Array.isArray(sample.acceptableAnswers) ? sample.acceptableAnswers : []),
                    ]
                        .map(normalizeBlankText)
                        .filter(Boolean);
                    const isCorrect = accepted.includes(normalizeBlankText(val));
                    if (input) input.disabled = true;
                    const submitBtn = form.querySelector('button[type="submit"]');
                    if (submitBtn) submitBtn.disabled = true;
                    showSampleFeedback({
                        tone: isCorrect ? 'correct' : 'wrong',
                        iconName: isCorrect ? 'check' : 'x',
                        title: isCorrect ? 'Exact match!' : `Expected: ${expected}`,
                        detail: sample.explanation || 'Continue practicing in the Play Arena!',
                    });
                } else {
                    showSampleFeedback({
                        tone: 'correct',
                        iconName: 'edit',
                        title: 'Answer ready!',
                        detail: sample.explanation || 'Jump into the Play Arena to run full checks and earn XP.',
                    });
                }
            });
        }
    }

    function renderSampleError(err) {
        const body = document.getElementById('sample-preview-body');
        const langBadge = document.getElementById('sample-lang-badge');
        const typeBadge = document.getElementById('sample-type-badge');
        samples = [];
        updateNextSampleButton();
        if (langBadge) langBadge.textContent = 'Sample Arena';
        if (typeBadge) typeBadge.textContent = 'Unavailable';
        if (!body) return;
        body.innerHTML = `
            <div class="cq-empty">
                <p style="margin:0 0 0.75rem;">${CQ.escapeHTML(err?.message || 'Unable to load sample challenge right now.')}</p>
                <div class="cq-row" style="justify-content:center; gap:0.5rem;">
                    <button type="button" class="cq-btn cq-btn-primary cq-btn-sm" id="retry-samples-btn">${CQ.icon('refresh', { size: 'sm' })} <span>Retry</span></button>
                    <a href="/play" class="cq-btn cq-btn-secondary cq-btn-sm">Open Play Arena →</a>
                </div>
            </div>
        `;
        document.getElementById('retry-samples-btn')?.addEventListener('click', () => {
            body.innerHTML = `
                <div class="cq-row" style="justify-content: center; padding: 2rem 0;">
                    <span class="cq-spinner"></span>
                    <span class="cq-muted">Loading live sample challenge...</span>
                </div>
            `;
            loadSamples();
        });
    }

    async function loadSamples() {
        updateNextSampleButton();
        try {
            const data = await CQ.api('/api/questions/public/samples?limit=6');
            samples = Array.isArray(data.samples) ? data.samples : [];
            sampleIndex = 0;
            updateNextSampleButton();
            renderSample(samples[0] || null);
        } catch (err) {
            renderSampleError(err);
        }
    }

    async function loadLeaderboard() {
        const container = document.getElementById('landing-leaderboard');
        if (!container) return;
        try {
            const data = await CQ.api('/api/leaderboard?limit=5');
            const rows = Array.isArray(data.leaderboard) ? data.leaderboard : [];
            if (!rows.length) {
                container.innerHTML = `
                    <div class="cq-empty">
                        <p style="margin:0 0 0.75rem;">No ranked adventurers yet. Complete your first coding quest to claim the #1 spot on the leaderboard!</p>
                        <a href="/play" class="cq-btn cq-btn-primary cq-btn-sm">Start Your First Quest →</a>
                    </div>
                `;
                return;
            }

            const medalColors = ['var(--cq-warn)', 'var(--cq-muted)', 'var(--cq-bronze, #b45309)'];
            container.innerHTML = `
                <div class="cq-stack" style="gap:0.6rem;">
                    ${rows
                        .map((entry, idx) => {
                            const rankNum = Number(entry.rank || idx + 1);
                            const medalHtml =
                                idx < 3
                                    ? `<span style="display:inline-flex; align-items:center; gap:0.2rem; color:${medalColors[idx]}; font-weight:800;">${CQ.icon('medal', { size: 'sm' })} #${rankNum}</span>`
                                    : `<span style="font-weight:800;">#${rankNum}</span>`;
                            return `
                                <a href="/u/${encodeURIComponent(entry.username)}" class="cq-flex-between" style="padding:0.65rem 0.85rem; border-radius:var(--cq-radius-sm); background:var(--cq-surface-2); border:1px solid var(--cq-border);">
                                    <div class="cq-row" style="gap:0.65rem;">
                                        <span style="min-width:2.35rem;">${medalHtml}</span>
                                        <div>
                                            <div style="font-weight:700;">${CQ.escapeHTML(entry.displayName || entry.username)}</div>
                                            <div class="cq-muted" style="font-size:0.78rem;">@${CQ.escapeHTML(entry.username)} • ${CQ.escapeHTML(entry.rankTitle || 'Apprentice Coder')}</div>
                                        </div>
                                    </div>
                                    <div class="cq-row" style="gap:0.45rem;">
                                        <span class="cq-badge">${CQ.icon('flame', { size: 'sm' })} ${CQ.escapeHTML(String(entry.streakCount || 0))}</span>
                                        <span class="cq-badge cq-badge-accent">${CQ.escapeHTML(String(entry.xp || 0))} XP</span>
                                    </div>
                                </a>
                            `;
                        })
                        .join('')}
                </div>
            `;
        } catch (_err) {
            container.innerHTML = '<div class="cq-empty">Unable to load leaderboard preview right now.</div>';
        }
    }

    async function loadBlogs() {
        const container = document.getElementById('landing-blogs');
        if (!container) return;
        try {
            const data = await CQ.api('/api/blogs?limit=3');
            const blogs = Array.isArray(data.blogs) ? data.blogs : [];
            if (!blogs.length) {
                container.innerHTML = `
                    <div class="cq-empty">
                        <p style="margin:0 0 0.75rem;">No community blogs published yet. Share a debugging story, language tip, or quest walkthrough with fellow coders!</p>
                        <div class="cq-row" style="justify-content:center; gap:0.5rem;">
                            <a href="/create" class="cq-btn cq-btn-primary cq-btn-sm">Write the First Post →</a>
                            <a href="/play" class="cq-btn cq-btn-secondary cq-btn-sm">Play a Quest</a>
                        </div>
                    </div>
                `;
                return;
            }

            container.innerHTML = blogs
                .map((blog) => {
                    const authorName =
                        blog.authorId && typeof blog.authorId === 'object'
                            ? blog.authorId.displayName || blog.authorId.username
                            : 'Community Author';
                    return `
                        <a href="/blogs/${encodeURIComponent(blog.slug)}" class="cq-card cq-card-subtle" style="padding:0.95rem 1.05rem;">
                            <div class="cq-flex-between" style="margin-bottom:0.35rem;">
                                <span class="cq-badge cq-badge-accent">${CQ.escapeHTML(blog.language || 'General')}</span>
                                <span class="cq-muted" style="font-size:0.78rem; display:inline-flex; align-items:center; gap:0.25rem;">${CQ.icon('arrow-up', { size: 'sm' })} ${CQ.escapeHTML(String(blog.upvoteCount || 0))} • ${CQ.formatDate(blog.createdAt)}</span>
                            </div>
                            <h3 style="margin:0 0 0.3rem; font-size:1rem; font-weight:700;">${CQ.escapeHTML(blog.title)}</h3>
                            <p class="cq-muted" style="margin:0 0 0.4rem; font-size:0.86rem;">${CQ.escapeHTML(blog.summary || '')}</p>
                            <span class="cq-muted" style="font-size:0.78rem;">By ${CQ.escapeHTML(authorName)}</span>
                        </a>
                    `;
                })
                .join('');
        } catch (_err) {
            container.innerHTML = '<div class="cq-empty">Unable to load community blogs right now.</div>';
        }
    }

    document.addEventListener('DOMContentLoaded', async () => {
        renderTracks();

        const nextBtn = document.getElementById('next-sample-btn');
        if (nextBtn) {
            nextBtn.addEventListener('click', () => {
                if (!samples.length) return;
                sampleIndex = (sampleIndex + 1) % samples.length;
                renderSample(samples[sampleIndex]);
            });
        }

        const { user, hud } = await CQ.initShell({ activeNav: '' });
        renderOnboardingGuide(user, hud);
        const [, , , onboardingStats] = await Promise.all([
            loadSamples(),
            loadLeaderboard(),
            loadBlogs(),
            loadOnboardingStats(user),
        ]);
        if (onboardingStats) {
            renderOnboardingGuide(user, hud, onboardingStats);
        }
    });
})();
