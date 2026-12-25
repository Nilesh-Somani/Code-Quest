(function () {
    const PLAY_TOUR_DISMISSED_KEY = 'cq_play_tour_dismissed';
    const ACTIVE_ROUND_CACHE_KEY = 'cq_active_round_cache';
    const PLAY_HINTS_STORAGE_KEY = 'cq_play_round_hints';
    const NPC_STAGE_STATES = ['is-asking', 'is-thinking', 'is-happy', 'is-streak', 'is-encouraging'];

    const LANG_META = {
        Java: { icon: 'code', color: '#f59e0b' },
        Python: { icon: 'sparkles', color: '#3b82f6' },
        'C/C++': { icon: 'sliders', color: '#6366f1' },
        Web: { icon: 'layers', color: '#10b981' },
        'JavaScript/TypeScript': { icon: 'zap', color: '#eab308' },
        SQL: { icon: 'database', color: '#0ea5e9' },
    };

    const LANGUAGE_TO_SLUG = {
        Java: 'java',
        Python: 'python',
        'C/C++': 'c-cpp',
        Web: 'web',
        'JavaScript/TypeScript': 'javascript-typescript',
        SQL: 'sql',
    };

    const SLUG_TO_LANGUAGE = {
        java: 'Java',
        python: 'Python',
        'c-cpp': 'C/C++',
        'c/c++': 'C/C++',
        cpp: 'C/C++',
        web: 'Web',
        'javascript-typescript': 'JavaScript/TypeScript',
        'javascript/typescript': 'JavaScript/TypeScript',
        jsts: 'JavaScript/TypeScript',
        sql: 'SQL',
    };

    const VALID_TIERS = ['Basic', 'Intermediate', 'Advanced'];
    const VALID_DIFFS = ['Easy', 'Medium', 'Hard'];

    function toLanguageSlug(lang) {
        const key = String(lang || '').trim();
        if (!key) return 'python';
        if (LANGUAGE_TO_SLUG[key]) return LANGUAGE_TO_SLUG[key];
        const lower = key.toLowerCase();
        if (SLUG_TO_LANGUAGE[lower] && LANGUAGE_TO_SLUG[SLUG_TO_LANGUAGE[lower]]) {
            return LANGUAGE_TO_SLUG[SLUG_TO_LANGUAGE[lower]];
        }
        return lower.replace(/\+\+/g, 'pp').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'python';
    }

    function fromLanguageSlug(raw) {
        const trimmed = String(raw || '').trim();
        if (!trimmed) return null;
        return SLUG_TO_LANGUAGE[trimmed.toLowerCase()] || null;
    }

    function normalizeTier(raw) {
        if (typeof raw === 'number' && Number.isInteger(raw) && VALID_TIERS[raw]) {
            return VALID_TIERS[raw];
        }
        const trimmed = String(raw || '').trim();
        if (/^[0-2]$/.test(trimmed)) {
            return VALID_TIERS[Number(trimmed)] || null;
        }
        const lower = trimmed.toLowerCase();
        return VALID_TIERS.find((t) => t.toLowerCase() === lower) || null;
    }

    function normalizeDiff(raw) {
        if (typeof raw === 'number' && Number.isInteger(raw) && VALID_DIFFS[raw]) {
            return VALID_DIFFS[raw];
        }
        const trimmed = String(raw || '').trim();
        if (/^[0-2]$/.test(trimmed)) {
            return VALID_DIFFS[Number(trimmed)] || null;
        }
        const lower = trimmed.toLowerCase();
        return VALID_DIFFS.find((d) => d.toLowerCase() === lower) || null;
    }

    const DEFAULT_LANGUAGE_NPCS = [
        {
            id: 'duke',
            name: 'Duke',
            title: 'Java Mascot & JVM Mentor',
            language: 'Java',
            image: '/npcs/java_duke.png',
            tagline: 'Strongly typed, object-oriented, and built for the JVM.',
            tier: 'Basic',
            diff: 'Easy',
            greetings: [
                'Ready to compile your skills? Let us sharpen your Java fundamentals!',
                'Every great JVM architect starts with clean types and clear contracts.',
                'Step up to the compiler gate—show me how you reason about Java.',
            ],
            correctLines: [
                'Clean bytecode! That answer compiles without a single warning.',
                'Spot on—strong typing and sharp logic pay off.',
                'Excellent! Even the JIT optimizer would applaud that.',
            ],
            wrongLines: [
                'NullPointerException in your reasoning—trace the types once more!',
                'Not quite—check the method signature and edge cases.',
                'A small compile hiccup! Read the snippet carefully and try again.',
            ],
            hintLines: [
                'Pay attention to reference equality vs. value equality and object types.',
                'Check loop bounds, return types, and how Java handles references.',
                'Trace each class and method call one line at a time.',
            ],
            victoryLines: [
                'Quest compiled and passed! You are ready for heavier JVM trials.',
                'Flawless execution—zero exceptions thrown!',
                'You mastered this Java trial with rock-solid precision.',
            ],
        },
        {
            id: 'blinka',
            name: 'Blinka',
            title: 'Python & CircuitPython Mentor',
            language: 'Python',
            image: '/npcs/python_blinka.svg',
            tagline: 'Readable, expressive, and batteries-included.',
            tier: 'Basic',
            diff: 'Medium',
            greetings: [
                'Welcome to the Pythonic path! Keep it clean, readable, and concise.',
                'Let us slither through data structures and elegant idioms together.',
                'Indentation aligned? Let us test your Python instincts!',
            ],
            correctLines: [
                'Pure Pythonic elegance! Nicely solved.',
                'Beautiful is better than ugly—and that answer is spotless!',
                'Right on target! Your Python fluency is glowing.',
            ],
            wrongLines: [
                'Oops, tripped over an edge case! Check mutability and indexing.',
                'Close, but watch out for off-by-one slices or variable names.',
                'Not quite Pythonic yet—trace the execution step by step.',
            ],
            hintLines: [
                'Remember Python slices, negative indices, and dictionary helpers.',
                'Watch out for mutable default arguments and indentation scope.',
                'Think about which built-in function or comprehension expresses this cleanly.',
            ],
            victoryLines: [
                'Trial complete! Zen of Python approved.',
                'You glided through every Python challenge with style!',
                'Batteries charged and quest cleared—well done!',
            ],
        },
        {
            id: 'konqi',
            name: 'Konqi',
            title: 'C/C++ Systems Dragon',
            language: 'C/C++',
            image: '/npcs/cpp_konqi.png',
            tagline: 'Zero-overhead abstractions, pointers, and bare-metal speed.',
            tier: 'Intermediate',
            diff: 'Medium',
            greetings: [
                'Enter the systems forge! Mind your pointers, lifetimes, and memory.',
                'Speed and control demand discipline—let us test your C/C++ mastery.',
                'No garbage collector here—every byte counts!',
            ],
            correctLines: [
                'Zero leaks, zero undefined behavior—rock-solid systems thinking!',
                'Blazing fast and memory-safe! Well reasoned.',
                'Direct hit! Your pointer arithmetic is razor sharp.',
            ],
            wrongLines: [
                'Segmentation fault in that guess—check your bounds and lifetimes!',
                'Careful! Undefined behavior lurks when pointers or sizes are unchecked.',
                'Memory mismatch—inspect declarations, constness, and allocations.',
            ],
            hintLines: [
                'Check pointer indirection, array bounds, and RAII ownership rules.',
                'Verify whether memory is stack-allocated or heap-allocated.',
                'Trace sizeof, null terminators, and smart pointer ownership.',
            ],
            victoryLines: [
                'Clean build with -Wall -Wextra! You conquered the systems gauntlet.',
                'Not a single byte leaked—Konqi salutes your craftsmanship!',
                'Masterful control over memory and performance!',
            ],
        },
        {
            id: 'sara',
            name: 'Sara',
            title: 'Web Standards & UI Mentor',
            language: 'Web',
            image: '/npcs/web_sara.png',
            tagline: 'Semantic HTML, modern CSS layouts, and accessible interfaces.',
            tier: 'Intermediate',
            diff: 'Easy',
            greetings: [
                'Welcome to the open web! Let us craft semantic, accessible interfaces.',
                'From Flexbox and Grid to DOM events—ready to build for every screen?',
                'Clean markup and resilient CSS make the web shine. Let us begin!',
            ],
            correctLines: [
                'Pixel-perfect and accessible! The browser renders that cleanly.',
                'Semantic, responsive, and spot-on!',
                'Great web craft—fast layout and clean standards.',
            ],
            wrongLines: [
                'Layout shift detected! Re-check CSS specificity or semantic tags.',
                'Careful with event bubbling or box-model sizing—take another look.',
                'Not quite—consider accessibility attributes and responsive units.',
            ],
            hintLines: [
                'Think about semantic HTML elements, ARIA roles, and keyboard focus.',
                'Check how Flexbox/Grid axes or event propagation behave.',
                'Compare relative units, specificity rules, and DOM lifecycle.',
            ],
            victoryLines: [
                '100 Lighthouse energy! You aced the Web standards quest.',
                'Responsive, accessible, and rock solid—well played!',
                'Your frontend architecture passed every browser check!',
            ],
        },
        {
            id: 'dino',
            name: 'Dino',
            title: 'JS/TS Runtime Mentor',
            language: 'JavaScript/TypeScript',
            image: '/npcs/jsts_dino.svg',
            tagline: 'Event loops, closures, promises, and rock-solid TypeScript types.',
            tier: 'Advanced',
            diff: 'Hard',
            greetings: [
                'Step into the event loop! Let us tame closures, async flows, and types.',
                'Strict types and clean async code keep runtime surprises away.',
                'Ready to trace microtasks and TypeScript narrowing? Let us go!',
            ],
            correctLines: [
                'Type-checked and promise-resolved! Clean execution.',
                'Zero runtime surprises—you nailed the JS/TS semantics.',
                'Microtask queue cleared! Sharp work.',
            ],
            wrongLines: [
                'Type coercion or async timing got you—re-trace the call stack!',
                'Watch out for === vs ==, closures, or narrowed union types.',
                'Uncaught logic snag—check what the event loop runs next.',
            ],
            hintLines: [
                'Trace synchronous code first, then microtasks (Promises), then macrotasks.',
                'Watch lexical scope, `this` binding, and strict equality.',
                'Check how TypeScript narrows union types and generics.',
            ],
            victoryLines: [
                'All promises fulfilled and zero type errors!',
                'You mastered the JS/TS runtime like a true modern engineer.',
                'Strict mode approved—quest complete!',
            ],
        },
        {
            id: 'slonik',
            name: 'Slonik',
            title: 'SQL & Relational Data Mentor',
            language: 'SQL',
            image: '/npcs/sql_slonik.svg',
            tagline: 'Relational algebra, joins, indexes, and crystal-clear queries.',
            tier: 'Advanced',
            diff: 'Medium',
            greetings: [
                'Greetings from the relational vault! Let us query data with precision.',
                'Indexes ready? Time to master JOINs, GROUP BY, and subqueries.',
                'Every table has a story—write clean SQL to reveal it.',
            ],
            correctLines: [
                'Query plan optimized! Zero full-table scans wasted.',
                'Exact result set! Your relational logic is rock solid.',
                'Clean SQL—accurate joins, filters, and aggregations.',
            ],
            wrongLines: [
                'Wrong row count! Check WHERE vs HAVING or JOIN conditions.',
                'Careful with NULL comparisons and GROUP BY columns.',
                'Query returned unexpected rows—trace the execution order!',
            ],
            hintLines: [
                'Remember SQL evaluation order: FROM/JOIN -> WHERE -> GROUP BY -> HAVING -> SELECT -> ORDER BY.',
                'Use LEFT JOIN to keep unmatched rows and IS NULL to check for NULLs.',
                'Check aggregate functions and non-grouped columns carefully.',
            ],
            victoryLines: [
                'Transaction committed! You conquered the SQL citadel.',
                'Crystal-clear queries and optimal plans—well done!',
                'Slonik trumpets your relational mastery!',
            ],
        },
    ];

    const PLAY_NAV_SECTIONS = [
        { id: 'section-play-start', label: 'Start', icon: 'play' },
        { id: 'section-play-diagnostic', label: 'Diagnostic', icon: 'bar-chart' },
        { id: 'section-play-tracks', label: 'Tracks', icon: 'layers' },
        { id: 'section-play-tree', label: 'Skill Tree', icon: 'sparkles' },
    ];

    const state = {
        currentUser: null,
        tracksData: null,
        tracks: null,
        npcs: [],
        bookmarkedIds: new Set(),
        selectedLanguage: 'Python',
        selectedTopic: 'Fundamentals',
        selectedTier: 'Basic',
        selectedDiff: 'Easy',
        tierInUrl: false,
        diffInUrl: false,
        tracksRequestSeq: 0,
        hasActiveResumeBanner: false,
        hasDiagnosticCard: false,
        practiceMode: false,

        roundQuestions: [],
        activeRoundId: null,
        currentIndex: 0,
        answered: false,
        usedHintForCurrent: false,
        sortableInstance: null,
        currentNpc: null,
        inPageNav: null,
        heartTimerId: null,
        lastObservedHearts: null,

        roundStats: {
            answered: 0,
            correct: 0,
            xpEarned: 0,
            badgesEarned: [],
        },
        hud: null,
    };

    function parsePlayUrl() {
        const match = window.location.pathname.match(/^\/play(?:\/([^/]+)(?:\/([^/]+)(?:\/([^/]+))?)?)?\/?$/i);
        const pathLangRaw = match && match[1] ? decodeURIComponent(match[1]) : '';
        const pathTierRaw = match && match[2] ? decodeURIComponent(match[2]) : '';
        const pathDiffRaw = match && match[3] ? decodeURIComponent(match[3]) : '';
        const params = new URLSearchParams(window.location.search);
        const queryLangRaw = params.get('language') || '';
        const queryTierRaw = params.get('tier') || '';
        const queryDiffRaw = params.get('diff') || params.get('difficulty') || '';
        const queryTopic = params.get('topic') || '';
        const tier = normalizeTier(pathTierRaw) || normalizeTier(queryTierRaw) || null;
        const diff = normalizeDiff(pathDiffRaw) || normalizeDiff(queryDiffRaw) || null;
        return {
            language: fromLanguageSlug(pathLangRaw) || fromLanguageSlug(queryLangRaw) || null,
            tier,
            diff,
            hasTierInPath: Boolean(normalizeTier(pathTierRaw)),
            hasDiffInPath: Boolean(normalizeDiff(pathDiffRaw)),
            topic: queryTopic || null,
            hadQuery: Boolean(window.location.search),
        };
    }

    function syncPlayUrl({ includeTier = state.tierInUrl, includeDiff = state.diffInUrl } = {}) {
        const slug = toLanguageSlug(state.selectedLanguage);
        const shouldIncludeTier = Boolean((includeTier || includeDiff) && state.selectedTier);
        const tierSeg = shouldIncludeTier
            ? `/${encodeURIComponent(state.selectedTier.toLowerCase())}`
            : '';
        const diffSeg =
            shouldIncludeTier && includeDiff && state.selectedDiff
                ? `/${encodeURIComponent(state.selectedDiff.toLowerCase())}`
                : '';
        const nextPath = `/play/${encodeURIComponent(slug)}${tierSeg}${diffSeg}`;
        const hash = window.location.hash || '';
        window.history.replaceState(null, '', `${nextPath}${hash}`);
    }

    function fetchScopedTracks(tier = state.selectedTier, diff = state.selectedDiff) {
        const qs = new URLSearchParams();
        if (tier) qs.set('tier', tier);
        if (diff) qs.set('diff', diff);
        return CQ.api(`/api/game/tracks?${qs.toString()}`);
    }

    function persistPlayFilterPreference() {
        if (!state.currentUser) return;
        const tierIdx = VALID_TIERS.indexOf(state.selectedTier);
        const diffIdx = VALID_DIFFS.indexOf(state.selectedDiff);
        CQ.api('/api/player/save', {
            method: 'POST',
            body: {
                language: state.selectedLanguage,
                tier: state.selectedTier,
                diff: state.selectedDiff,
                progress: {
                    language: state.selectedLanguage,
                    ...(tierIdx >= 0 ? { tier: tierIdx } : {}),
                    ...(diffIdx >= 0 ? { diff: diffIdx } : {}),
                },
            },
        }).catch(() => {});
    }

    function getScopedCellCount(tracksData, lang, tier, diff) {
        const raw = tracksData?.cellCounts?.[lang];
        if (typeof raw === 'number') return raw;
        if (raw && typeof raw === 'object') {
            if (typeof raw.total === 'number') return raw.total;
            const byTier = raw[tier];
            if (typeof byTier === 'number') return byTier;
            if (byTier && typeof byTier === 'object') {
                const byDiff = byTier[diff];
                if (typeof byDiff === 'number') return byDiff;
                if (byDiff && typeof byDiff === 'object' && typeof byDiff.total === 'number') {
                    return byDiff.total;
                }
            }
        }
        const topicMap = tracksData?.topicStatsByLanguage?.[lang];
        if (topicMap && typeof topicMap === 'object') {
            return Object.values(topicMap).reduce(
                (sum, entry) => sum + Number(entry?.available ?? entry?.total ?? entry?.count ?? 0),
                0
            );
        }
        return null;
    }

    function highlightLine(line, prismLang) {
        try {
            if (window.Prism && window.Prism.languages && window.Prism.languages[prismLang]) {
                return window.Prism.highlight(line || ' ', window.Prism.languages[prismLang], prismLang);
            }
        } catch (_err) {
            // fallback below
        }
        return CQ.escapeHTML(line || ' ');
    }

    function refreshInPageNav() {
        if (state.inPageNav && typeof state.inPageNav.refresh === 'function') {
            state.inPageNav.refresh();
        }
    }

    function getHintMap() {
        try {
            const raw = sessionStorage.getItem(PLAY_HINTS_STORAGE_KEY);
            if (!raw) return {};
            const parsed = JSON.parse(raw);
            return parsed && typeof parsed === 'object' ? parsed : {};
        } catch (_err) {
            return {};
        }
    }

    function saveHintMap(map) {
        try {
            sessionStorage.setItem(PLAY_HINTS_STORAGE_KEY, JSON.stringify(map || {}));
        } catch (_err) {
            // ignore storage errors
        }
    }

    function getRoundHintKey(roundId) {
        return roundId ? String(roundId) : 'default';
    }

    function getPersistedHint(roundId, questionId) {
        if (!questionId) return null;
        const map = getHintMap();
        const roundBucket = map[getRoundHintKey(roundId)];
        if (!roundBucket || typeof roundBucket !== 'object') return null;
        return roundBucket[String(questionId)] || null;
    }

    function persistHintForQuestion(roundId, questionId, hintText) {
        if (!questionId) return;
        const map = getHintMap();
        const rKey = getRoundHintKey(roundId);
        if (!map[rKey] || typeof map[rKey] !== 'object') {
            map[rKey] = {};
        }
        map[rKey][String(questionId)] = {
            used: true,
            hint: String(hintText || ''),
        };
        saveHintMap(map);
    }

    function clearPersistedHints(roundId) {
        const map = getHintMap();
        const rKey = getRoundHintKey(roundId);
        if (map[rKey]) {
            delete map[rKey];
            saveHintMap(map);
        }
    }

    function syncPuzzleMoveButtons(listEl) {
        if (!listEl) return;
        const items = Array.from(listEl.querySelectorAll('.cq-puzzle-item'));
        const total = items.length;
        items.forEach((item, idx) => {
            const upBtn = item.querySelector('[data-move="up"]');
            const downBtn = item.querySelector('[data-move="down"]');
            if (upBtn) {
                upBtn.disabled = state.answered || idx === 0;
                upBtn.setAttribute('aria-label', `Move line ${idx + 1} of ${total} up`);
            }
            if (downBtn) {
                downBtn.disabled = state.answered || idx === total - 1;
                downBtn.setAttribute('aria-label', `Move line ${idx + 1} of ${total} down`);
            }
        });
    }

    function showView(viewId) {
        ['view-skill-tree', 'view-arena', 'view-summary'].forEach((id) => {
            const el = document.getElementById(id);
            if (!el) return;
            el.classList.toggle('hidden', id !== viewId);
        });
        refreshInPageNav();
    }

    function getHeartsSnapshot(hud) {
        if (!hud) {
            return { hearts: 5, maxHearts: 5, nextHeartAt: null, remainingMs: 0 };
        }
        if (typeof CQ.getEffectiveHeartsSnapshot === 'function') {
            const snap = CQ.getEffectiveHeartsSnapshot(hud);
            const nextAt = snap?.nextHeartAt || hud.nextHeartAt || null;
            const remainingMs =
                typeof snap?.remainingMs === 'number'
                    ? snap.remainingMs
                    : typeof snap?.msRemaining === 'number'
                      ? snap.msRemaining
                      : typeof snap?.msUntilNext === 'number'
                        ? snap.msUntilNext
                        : typeof snap?.nextHeartMs === 'number'
                          ? snap.nextHeartMs
                          : nextAt
                            ? Math.max(0, new Date(nextAt).getTime() - Date.now())
                            : 0;
            return {
                hearts: snap?.hearts ?? hud.hearts ?? 5,
                maxHearts: snap?.maxHearts ?? hud.maxHearts ?? 5,
                nextHeartAt: nextAt,
                remainingMs: Math.max(0, remainingMs),
            };
        }
        const maxHearts = Number.isInteger(hud.maxHearts) && hud.maxHearts > 0 ? hud.maxHearts : 5;
        const regenMs = Number(hud.heartRegenMs) > 0 ? Number(hud.heartRegenMs) : 30 * 60 * 1000;
        let hearts = typeof hud.hearts === 'number' && !Number.isNaN(hud.hearts) ? Math.max(0, hud.hearts) : maxHearts;
        if (hearts >= maxHearts) {
            return { hearts: maxHearts, maxHearts, nextHeartAt: null, remainingMs: 0 };
        }
        const nowMs = Date.now();
        const anchorMs = hud.heartsUpdatedAt
            ? new Date(hud.heartsUpdatedAt).getTime()
            : hud.nextHeartAt
              ? new Date(hud.nextHeartAt).getTime() - regenMs
              : nowMs;
        const safeAnchor = Number.isFinite(anchorMs) ? anchorMs : nowMs;
        const elapsed = Math.max(0, nowMs - safeAnchor);
        const gained = Math.floor(elapsed / regenMs);
        hearts = Math.min(maxHearts, hearts + gained);
        if (hearts >= maxHearts) {
            return { hearts: maxHearts, maxHearts, nextHeartAt: null, remainingMs: 0 };
        }
        const nextMs = safeAnchor + (gained + 1) * regenMs;
        return {
            hearts,
            maxHearts,
            nextHeartAt: new Date(nextMs).toISOString(),
            remainingMs: Math.max(0, nextMs - nowMs),
        };
    }

    function formatCountdown(remainingMs, nextHeartAt) {
        if (typeof CQ.formatHeartCountdown === 'function') {
            const fromMs = CQ.formatHeartCountdown(remainingMs);
            if (
                typeof fromMs === 'string' &&
                /^\d{1,3}:\d{2}$/.test(fromMs) &&
                !(remainingMs > 2000 && fromMs === '00:00')
            ) {
                return fromMs;
            }
            if (nextHeartAt) {
                const fromDate = CQ.formatHeartCountdown(nextHeartAt);
                if (typeof fromDate === 'string' && /^\d{1,3}:\d{2}$/.test(fromDate)) {
                    return fromDate;
                }
            }
        }
        const totalSec = Math.max(0, Math.ceil(remainingMs / 1000));
        const mins = Math.floor(totalSec / 60);
        const secs = totalSec % 60;
        return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    }

    function stopHeartTimer() {
        if (state.heartTimerId) {
            clearInterval(state.heartTimerId);
            state.heartTimerId = null;
        }
    }

    function ensureHeartTimer(snap) {
        if (snap.hearts < snap.maxHearts && snap.remainingMs > 0) {
            if (!state.heartTimerId) {
                state.heartTimerId = setInterval(() => {
                    renderHeartUi();
                }, 1000);
            }
        } else {
            stopHeartTimer();
        }
    }

    function switchToPracticeMode({ notify = true } = {}) {
        state.practiceMode = true;
        const practiceToggle = document.getElementById('practice-mode-toggle');
        if (practiceToggle) practiceToggle.checked = true;
        renderHeartUi();
        if (notify) {
            CQ.toast('Switched to Practice Mode — 0 hearts lost and your Review Deck stays clean.', 'info', 3500);
        }
    }

    function renderHeartUi() {
        const hud = state.hud || {};
        const snap = getHeartsSnapshot(hud);
        const prevHearts = state.lastObservedHearts;
        state.lastObservedHearts = snap.hearts;

        if (prevHearts !== null && snap.hearts > prevHearts && state.hud) {
            state.hud = {
                ...state.hud,
                hearts: snap.hearts,
                maxHearts: snap.maxHearts,
                nextHeartAt: snap.nextHeartAt,
            };
            CQ.updateHud(state.hud);
        }

        const heartsEl = document.getElementById('arena-hearts-pill');
        const skillHeartsEl = document.getElementById('skill-hearts-pill');
        const arenaTimerEl = document.getElementById('arena-heart-timer');
        const skillTimerEl = document.getElementById('skill-heart-timer');
        const comboEl = document.getElementById('arena-combo-pill');
        const xpEl = document.getElementById('arena-xp-pill');
        const zeroAlert = document.getElementById('arena-zero-hearts-alert');
        const zeroMsg = document.getElementById('arena-zero-hearts-msg');
        const skillZeroAlert = document.getElementById('skill-zero-hearts-alert');
        const skillZeroMsg = document.getElementById('skill-zero-hearts-msg');
        const startBtn = document.getElementById('start-quest-btn');

        const countdownText =
            snap.hearts < snap.maxHearts && snap.remainingMs > 0
                ? `Next heart in ${formatCountdown(snap.remainingMs, snap.nextHeartAt)}`
                : '';

        if (heartsEl) {
            heartsEl.innerHTML = `${CQ.icon('heart', { size: 'sm' })} <span>${snap.hearts}/${snap.maxHearts}</span>`;
        }
        if (skillHeartsEl) {
            skillHeartsEl.innerHTML = `${CQ.icon('heart', { size: 'sm' })} <span>${snap.hearts}/${snap.maxHearts}</span>`;
        }
        [arenaTimerEl, skillTimerEl].forEach((el) => {
            if (!el) return;
            if (countdownText) {
                el.textContent = countdownText;
                el.hidden = false;
            } else {
                el.textContent = '';
                el.hidden = true;
            }
        });
        if (comboEl) {
            comboEl.innerHTML = `${CQ.icon('flame', { size: 'sm' })} <span>${hud.combo ?? 0}x Combo</span>`;
        }
        if (xpEl) {
            xpEl.innerHTML = `${CQ.icon('zap', { size: 'sm' })} <span>${hud.xp ?? 0} XP • ${CQ.escapeHTML(hud.rankTitle || 'Apprentice Coder')}</span>`;
        }

        const isOutStandard = !state.practiceMode && snap.hearts <= 0;
        if (zeroAlert) {
            zeroAlert.classList.toggle('hidden', !isOutStandard);
            if (zeroMsg && isOutStandard) {
                zeroMsg.innerHTML = `${countdownText ? `${CQ.escapeHTML(countdownText)}. ` : 'Hearts regenerate every 30 minutes. '}Practice freely in <a href="/review" style="text-decoration: underline; font-weight: 700;">Review Deck</a> or switch to Practice Mode.`;
            }
        }
        if (skillZeroAlert) {
            skillZeroAlert.classList.toggle('hidden', !isOutStandard);
            if (skillZeroMsg && isOutStandard) {
                skillZeroMsg.textContent = countdownText
                    ? `${countdownText} — wait for refill or switch to Practice Mode (0 hearts lost).`
                    : 'Wait for your next heart refill or switch to Practice Mode (0 hearts lost).';
            }
        }
        if (startBtn && !startBtn.dataset.loading) {
            if (isOutStandard) {
                startBtn.disabled = true;
                startBtn.textContent = '0 Hearts — Wait for Refill or Use Practice Mode';
            } else {
                startBtn.disabled = false;
                startBtn.innerHTML = `${CQ.icon(state.practiceMode ? 'shield' : 'swords', { size: 'sm' })} <span>${state.practiceMode ? 'Start Practice Quest' : 'Start Quest'}</span>`;
            }
        }

        ensureHeartTimer(snap);
        return snap;
    }

    function updateArenaHud({ broadcast = true } = {}) {
        renderHeartUi();
        if (broadcast && state.hud) {
            CQ.updateHud(state.hud);
        }
    }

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
                hintLines:
                    Array.isArray(match.hintLines) && match.hintLines.length > 0
                        ? match.hintLines
                        : template.hintLines,
                victoryLines:
                    Array.isArray(match.victoryLines) && match.victoryLines.length > 0
                        ? match.victoryLines
                        : template.victoryLines,
            };
        });
    }

    function pickNpc(language, tier, diff) {
        const catalog = state.npcs.length ? state.npcs : getBaseNpcCatalog();
        if (typeof language === 'string' && language.trim()) {
            const norm = language.trim().toLowerCase();
            const byLang = catalog.find((n) => n.language && n.language.toLowerCase() === norm);
            if (byLang) return byLang;
        }
        if (tier && diff) {
            const exact = catalog.find((n) => n.tier === tier && n.diff === diff);
            if (exact) return exact;
        }
        if (tier) {
            const byTier = catalog.find((n) => n.tier === tier);
            if (byTier) return byTier;
        }
        return catalog[0];
    }

    function shortLangLabel(language) {
        if (language === 'JavaScript/TypeScript') return 'JS/TS';
        return language || 'Quest';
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

    function renderLanguageCards() {
        const grid = document.getElementById('language-cards-grid');
        const tracks = state.tracks || state.tracksData;
        if (!grid || !tracks) return;

        const { SUPPORTED_LANGUAGES = [], languageStats = {}, dueByLanguage = {} } = tracks;

        grid.innerHTML = SUPPORTED_LANGUAGES.map((lang) => {
            const meta = LANG_META[lang] || { icon: 'code', color: '#4f46e5' };
            const stats = languageStats[lang] || {};
            const due = dueByLanguage[lang] || 0;
            const isSelected = lang === state.selectedLanguage;
            const npc = pickNpc(lang);
            const cellCount = getScopedCellCount(tracks, lang, state.selectedTier, state.selectedDiff);

            return `
                <button type="button" class="cq-lang-card${isSelected ? ' selected' : ''}" data-lang="${CQ.escapeHTML(lang)}" aria-pressed="${isSelected ? 'true' : 'false'}">
                    <div class="cq-flex-between" style="width:100%;">
                        <span style="display:inline-flex; align-items:center; justify-content:center; width:2.1rem; height:2.1rem; border-radius:var(--cq-radius-sm); background:color-mix(in srgb, ${meta.color} 14%, transparent); color:${meta.color};">${CQ.icon(meta.icon, { size: 'lg' })}</span>
                        ${
                            due > 0
                                ? `<span class="cq-badge cq-badge-warn">${CQ.icon('refresh', { size: 'sm' })} ${due} due</span>`
                                : `<span class="cq-badge">${CQ.escapeHTML(String(stats.solved || 0))} solved</span>`
                        }
                    </div>
                    <div style="font-weight:800; font-size:1.05rem;">${CQ.escapeHTML(lang)}</div>
                    <div class="cq-muted" style="font-size:0.84rem;">${CQ.escapeHTML(String(stats.xp || 0))} XP earned${cellCount !== null ? ` · ${cellCount} in ${CQ.escapeHTML(state.selectedTier)}/${CQ.escapeHTML(state.selectedDiff)}` : ''}</div>
                    <span class="cq-track-npc-chip">
                        <img src="${CQ.escapeHTML(npc.image)}" alt="${CQ.escapeHTML(npc.name)}" />
                        <span>Mentor: ${CQ.escapeHTML(npc.name)}</span>
                    </span>
                </button>
            `;
        }).join('');

        grid.querySelectorAll('[data-lang]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const lang = btn.getAttribute('data-lang');
                if (!lang) return;
                state.selectedLanguage = lang;
                const topics = (tracks.TOPICS_BY_LANGUAGE || {})[lang] || ['Fundamentals'];
                state.selectedTopic = topics[0] || 'Fundamentals';
                syncPlayUrl({ includeTier: state.tierInUrl, includeDiff: state.diffInUrl });
                persistPlayFilterPreference();
                renderLanguageCards();
                renderTopicTree();
            });
        });
    }

    function renderTopicTree() {
        const tracks = state.tracks || state.tracksData;
        if (!tracks) return;
        const lang = state.selectedLanguage;
        const topics = (tracks.TOPICS_BY_LANGUAGE || {})[lang] || ['Fundamentals'];
        const langStat = (tracks.languageStats || {})[lang] || {};
        const topicSolved = langStat.topicSolved || {};
        const topicsCompleted = Array.isArray(langStat.topicsCompleted) ? langStat.topicsCompleted : [];
        const scopedLangTopics = tracks.topicStatsByLanguage?.[lang] || null;
        const totalCellCount = getScopedCellCount(tracks, lang, state.selectedTier, state.selectedDiff);

        if (!topics.includes(state.selectedTopic)) {
            state.selectedTopic = topics[0] || 'Fundamentals';
        }

        const titleEl = document.getElementById('selected-lang-title');
        const subtitleEl = document.getElementById('skill-tree-subtitle');
        const cellCountEl = document.getElementById('selected-cell-count');
        const statsEl = document.getElementById('selected-lang-stats');
        const grid = document.getElementById('topic-nodes-grid');

        if (titleEl) titleEl.textContent = lang;
        if (subtitleEl) {
            subtitleEl.textContent = `Showing ${state.selectedTier} · ${state.selectedDiff} challenges for ${lang} — active node: ${state.selectedTopic}.`;
        }
        if (cellCountEl) {
            if (totalCellCount !== null) {
                cellCountEl.textContent = `${totalCellCount} quest${totalCellCount === 1 ? '' : 's'} in filter`;
                cellCountEl.hidden = false;
            } else {
                cellCountEl.hidden = true;
            }
        }
        if (statsEl) {
            statsEl.textContent = `${langStat.xp || 0} XP • ${langStat.solved || 0} Solved`;
        }
        if (!grid) return;

        grid.innerHTML = topics
            .map((topic, idx) => {
                const fallbackSolved = topicSolved[topic] || 0;
                const scopedStat = scopedLangTopics ? scopedLangTopics[topic] || null : null;
                const hasScoped = Boolean(scopedLangTopics);
                const solved = hasScoped ? Number(scopedStat?.solved ?? 0) : fallbackSolved;
                const available = hasScoped
                    ? Number(scopedStat?.available ?? scopedStat?.total ?? scopedStat?.count ?? 0)
                    : null;
                const isEmpty = hasScoped && available === 0;
                const completed = topicsCompleted.includes(topic) || (hasScoped && available > 0 && solved >= available);
                const active = topic === state.selectedTopic;

                let statusBadgeHtml = '';
                if (hasScoped) {
                    if (isEmpty) {
                        statusBadgeHtml = `<span class="cq-node-pill is-empty">0 quests in this filter</span>`;
                    } else if (completed) {
                        statusBadgeHtml = `<span class="cq-node-pill" style="color:var(--cq-success-text); border-color:var(--cq-success); background:var(--cq-success-soft);">${CQ.icon('check', { size: 'sm' })} ${solved}/${available} solved</span>`;
                    } else {
                        statusBadgeHtml = `<span class="cq-node-pill">${solved}/${available} solved</span>`;
                    }
                } else {
                    statusBadgeHtml = `<span style="display:inline-flex; align-items:center; gap:0.25rem;">${completed ? `${CQ.icon('check', { size: 'sm' })} Mastered` : `${Math.min(solved, 5)}/5`}</span>`;
                }

                return `
                    <button type="button" class="cq-topic-node${active ? ' active' : ''}${completed ? ' completed' : ''}${isEmpty ? ' is-empty' : ''}" data-topic="${CQ.escapeHTML(topic)}" aria-pressed="${active ? 'true' : 'false'}">
                        <div class="cq-flex-between" style="width:100%; gap:0.4rem;">
                            <span class="cq-badge ${active ? 'cq-badge-accent' : ''}">Node ${idx + 1}</span>
                            ${statusBadgeHtml}
                        </div>
                        <div style="font-weight:700; font-size:0.96rem;">${CQ.escapeHTML(topic)}</div>
                        ${
                            hasScoped
                                ? `<div class="cq-node-meta"><span>${active ? 'Selected for quest' : 'Click to target'}</span><span>${CQ.escapeHTML(state.selectedTier)} · ${CQ.escapeHTML(state.selectedDiff)}</span></div>`
                                : ''
                        }
                    </button>
                `;
            })
            .join('');

        grid.querySelectorAll('[data-topic]').forEach((btn) => {
            btn.addEventListener('click', () => {
                state.selectedTopic = btn.getAttribute('data-topic') || 'Fundamentals';
                renderTopicTree();
            });
        });
    }

    async function refreshScopedTracks() {
        const seq = ++state.tracksRequestSeq;
        const tracksData = await fetchScopedTracks(state.selectedTier, state.selectedDiff);
        if (seq !== state.tracksRequestSeq) return;
        state.tracksData = tracksData;
        state.tracks = tracksData;
        state.hud = tracksData.hud || state.hud;
        const dueEl = document.getElementById('skill-due-count');
        if (dueEl) dueEl.textContent = String(tracksData.dueReviewCount || 0);
        renderLanguageCards();
        renderTopicTree();
        updateArenaHud();
    }

    async function loadTracksAndBookmarks({ preserveSelection = false } = {}) {
        const seq = ++state.tracksRequestSeq;
        const urlState = preserveSelection ? null : parsePlayUrl();

        const [playerData, npcData] = await Promise.all([
            CQ.api('/api/player').catch(() => null),
            CQ.api('/api/npcs').catch(() => []),
        ]);

        if (!preserveSelection) {
            state.selectedTier =
                urlState.tier ||
                normalizeTier(playerData?.progress?.tier) ||
                'Basic';
            state.selectedDiff =
                urlState.diff ||
                normalizeDiff(playerData?.progress?.diff) ||
                'Easy';
            state.tierInUrl = Boolean(urlState.hasTierInPath || urlState.tier);
            state.diffInUrl = Boolean(urlState.hasDiffInPath || urlState.diff);

            const tierSelect = document.getElementById('tier-select');
            const diffSelect = document.getElementById('diff-select');
            if (tierSelect) tierSelect.value = state.selectedTier;
            if (diffSelect) diffSelect.value = state.selectedDiff;
        }

        const tracksData = await fetchScopedTracks(state.selectedTier, state.selectedDiff);
        if (seq !== state.tracksRequestSeq) return;

        state.tracksData = tracksData;
        state.tracks = tracksData;
        state.hud = tracksData.hud || state.hud;
        state.npcs = mergeNpcCatalog(npcData);

        if (playerData && Array.isArray(playerData.bookmarks)) {
            state.bookmarkedIds = new Set(playerData.bookmarks.map((id) => String(id)));
        }

        const dueEl = document.getElementById('skill-due-count');
        if (dueEl) dueEl.textContent = String(tracksData.dueReviewCount || 0);

        const supported = tracksData.SUPPORTED_LANGUAGES || ['Python'];
        if (!preserveSelection) {
            if (urlState.language && supported.includes(urlState.language)) {
                state.selectedLanguage = urlState.language;
            } else if (playerData?.progress?.language && supported.includes(playerData.progress.language)) {
                state.selectedLanguage = playerData.progress.language;
            } else if (!supported.includes(state.selectedLanguage)) {
                state.selectedLanguage = supported[0] || 'Python';
            }

            const topics = (tracksData.TOPICS_BY_LANGUAGE || {})[state.selectedLanguage] || ['Fundamentals'];
            if (urlState.topic) {
                const matchedTopic =
                    topics.find((t) => t === urlState.topic) ||
                    topics.find((t) => t.toLowerCase() === urlState.topic.trim().toLowerCase());
                state.selectedTopic = matchedTopic || topics[0] || 'Fundamentals';
            } else {
                state.selectedTopic = topics[0] || 'Fundamentals';
            }

            if (
                urlState.hadQuery ||
                (urlState.language &&
                    window.location.pathname !== `/play/${toLanguageSlug(state.selectedLanguage)}` &&
                    !urlState.hasTierInPath &&
                    !urlState.hasDiffInPath)
            ) {
                syncPlayUrl({ includeTier: state.tierInUrl, includeDiff: state.diffInUrl });
            }
        } else if (!supported.includes(state.selectedLanguage)) {
            state.selectedLanguage = supported[0] || 'Python';
        }

        renderLanguageCards();
        renderTopicTree();
        updateArenaHud();
    }

    function renderTracksLoadError(err) {
        const grid = document.getElementById('language-cards-grid');
        if (!grid) return;
        grid.innerHTML = `
            <div class="cq-card cq-empty" style="grid-column: 1 / -1; text-align: center;">
                <p style="margin: 0 0 0.75rem;">${CQ.escapeHTML(err?.message || 'Unable to load coding tracks right now.')}</p>
                <button type="button" class="cq-btn cq-btn-primary cq-btn-sm" id="retry-tracks-btn">${CQ.icon('refresh', { size: 'sm' })} <span>Retry</span></button>
            </div>
        `;
        const retryBtn = document.getElementById('retry-tracks-btn');
        if (retryBtn) {
            retryBtn.addEventListener('click', async () => {
                grid.innerHTML = `
                    <div class="cq-card" style="grid-column: 1 / -1; text-align: center;">
                        <span class="cq-spinner"></span>
                        <span class="cq-muted" style="margin-left: 0.5rem;">Loading tracks...</span>
                    </div>
                `;
                try {
                    await Promise.all([loadTracksAndBookmarks(), loadActiveRound()]);
                } catch (retryErr) {
                    renderTracksLoadError(retryErr);
                    CQ.toast(retryErr?.message || 'Failed to load skill tree.', 'error');
                }
            });
        }
    }

    function safeInternalHref(rawUrl, fallback = '/blogs') {
        if (typeof rawUrl !== 'string') return fallback;
        const trimmed = rawUrl.trim();
        if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return fallback;
        return trimmed;
    }

    function setElVisible(el, visible) {
        if (!el) return;
        el.classList.toggle('hidden', !visible);
        el.hidden = !visible;
    }

    function saveActiveRoundCache(activeRound, questions = null) {
        if (!activeRound || !Array.isArray(activeRound.questionIds)) return;
        try {
            localStorage.setItem(
                ACTIVE_ROUND_CACHE_KEY,
                JSON.stringify({
                    activeRound,
                    questions: Array.isArray(questions) ? questions : null,
                    cachedAt: Date.now(),
                })
            );
        } catch (_err) {
            // ignore storage errors
        }
    }

    function getActiveRoundCache() {
        try {
            const raw = localStorage.getItem(ACTIVE_ROUND_CACHE_KEY);
            if (!raw) return null;
            const parsed = JSON.parse(raw);
            if (!parsed || !parsed.activeRound) return null;
            return parsed;
        } catch (_err) {
            return null;
        }
    }

    function clearActiveRoundCache() {
        try {
            localStorage.removeItem(ACTIVE_ROUND_CACHE_KEY);
        } catch (_err) {
            // ignore storage errors
        }
    }

    function isUnfinishedRound(round) {
        return Boolean(
            round &&
            !round.completed &&
            Array.isArray(round.questionIds) &&
            round.questionIds.length > 0 &&
            (round.currentIndex || 0) < round.questionIds.length
        );
    }

    function hideResumeBanner() {
        state.hasActiveResumeBanner = false;
        const banner = document.getElementById('play-resume-banner');
        setElVisible(banner, false);
        renderOnboardingCard(state.hud);
    }

    function buildRoundStatsFromProgress(answersProgress) {
        const list = Array.isArray(answersProgress) ? answersProgress : [];
        return {
            answered: list.length,
            correct: list.filter((p) => p && p.correct).length,
            xpEarned: list.reduce((sum, p) => sum + Number(p?.xpEarned || 0), 0),
            badgesEarned: [],
        };
    }

    function renderResumeBanner(activeRound) {
        const banner = document.getElementById('play-resume-banner');
        if (!banner) return;

        if (!isUnfinishedRound(activeRound)) {
            hideResumeBanner();
            return;
        }

        state.hasActiveResumeBanner = true;
        const onboardingCard = document.getElementById('play-onboarding-card');
        setElVisible(onboardingCard, false);

        const qNum = Number(activeRound.currentIndex || 0) + 1;
        const total = activeRound.questionIds.length;
        const combo = Number(activeRound.combo || 0);
        const lang = activeRound.language || 'Python';
        const topic = activeRound.topic || 'Fundamentals';

        banner.innerHTML = `
            <div class="cq-flex-between" style="gap: 0.85rem; flex-wrap: wrap;">
                <div>
                    <div class="cq-row" style="gap: 0.45rem; align-items: center; margin-bottom: 0.2rem;">
                        <span class="cq-badge cq-badge-accent">${CQ.icon('clock', { size: 'sm' })} Quest in Progress</span>
                        <strong>${CQ.escapeHTML(lang)} · ${CQ.escapeHTML(topic)} — Question ${qNum} of ${total} (Combo: ${combo}x)</strong>
                    </div>
                    <div class="cq-muted" style="font-size: 0.84rem;">
                        Pick up right where you left off or discard this run to start a fresh quest.
                    </div>
                </div>
                <div class="cq-row" style="gap: 0.5rem;">
                    <button type="button" class="cq-btn cq-btn-primary cq-btn-sm" id="resume-quest-btn">${CQ.icon('play', { size: 'sm' })} <span>Resume Quest</span></button>
                    <button type="button" class="cq-btn cq-btn-secondary cq-btn-sm" id="discard-round-btn">Start Fresh</button>
                </div>
            </div>
        `;
        setElVisible(banner, true);

        const resumeBtn = document.getElementById('resume-quest-btn');
        const discardBtn = document.getElementById('discard-round-btn');

        if (resumeBtn) {
            resumeBtn.addEventListener('click', async () => {
                resumeBtn.disabled = true;
                resumeBtn.textContent = 'Resuming...';
                try {
                    let data = null;
                    try {
                        data = await CQ.api('/api/game/round/start', {
                            method: 'POST',
                            body: { resume: true },
                        });
                    } catch (err) {
                        const cached = getActiveRoundCache();
                        if (
                            (!err || err.status === undefined || err.status >= 500 || err.name === 'TypeError') &&
                            cached &&
                            Array.isArray(cached.questions) &&
                            cached.questions.length > 0
                        ) {
                            data = { ...cached.activeRound, questions: cached.questions };
                        } else {
                            throw err;
                        }
                    }

                    const questions = Array.isArray(data.questions) ? data.questions : [];
                    if (!questions.length) {
                        clearActiveRoundCache();
                        hideResumeBanner();
                        CQ.toast('Saved quest is no longer available. Starting fresh!', 'warn');
                        return;
                    }

                    state.roundQuestions = questions;
                    state.activeRoundId = data.roundId || activeRound.roundId || null;
                    state.currentIndex = Math.min(Number(data.currentIndex || 0), Math.max(0, questions.length - 1));
                    state.selectedLanguage = data.language || state.selectedLanguage;
                    state.selectedTopic = data.topic || state.selectedTopic;
                    state.selectedTier = data.tier || state.selectedTier;
                    state.selectedDiff = data.diff || state.selectedDiff;
                    state.practiceMode = data.mode === 'practice';
                    const practiceToggle = document.getElementById('practice-mode-toggle');
                    if (practiceToggle) practiceToggle.checked = state.practiceMode;
                    state.hud = data.hud || state.hud;
                    state.roundStats = buildRoundStatsFromProgress(data.answersProgress);

                    hideResumeBanner();
                    showView('view-arena');
                    renderCurrentQuestion();
                } catch (err) {
                    if (err && err.status === 403 && (err.data?.code === 'NO_HEARTS' || err.data?.error === 'NO_HEARTS')) {
                        state.hud = err.data?.hud || {
                            ...(state.hud || {}),
                            hearts: 0,
                            ...(err.data?.nextHeartAt ? { nextHeartAt: err.data.nextHeartAt } : {}),
                        };
                        updateArenaHud();
                        CQ.toast(err.message || 'Out of hearts! Wait for refill or switch to Practice Mode.', 'warn', 4500);
                        resumeBtn.disabled = false;
                        resumeBtn.innerHTML = `${CQ.icon('play', { size: 'sm' })} <span>Resume Quest</span>`;
                        return;
                    }
                    if (err && err.status === 404) {
                        clearActiveRoundCache();
                        state.activeRoundId = null;
                        hideResumeBanner();
                        CQ.toast('Saved quest expired or is no longer available.', 'warn');
                        return;
                    }
                    CQ.toast(err.message || 'Could not resume quest.', 'error');
                    resumeBtn.disabled = false;
                    resumeBtn.innerHTML = `${CQ.icon('play', { size: 'sm' })} <span>Resume Quest</span>`;
                }
            });
        }

        if (discardBtn) {
            discardBtn.addEventListener('click', async () => {
                discardBtn.disabled = true;
                try {
                    await CQ.api('/api/game/round/active', { method: 'DELETE' }).catch(() => null);
                    clearActiveRoundCache();
                    clearPersistedHints(state.activeRoundId);
                    state.activeRoundId = null;
                    hideResumeBanner();
                    CQ.toast('Cleared previous quest. Ready for a fresh start!', 'info');
                } finally {
                    discardBtn.disabled = false;
                }
            });
        }
    }

    async function loadActiveRound() {
        try {
            const data = await CQ.api('/api/game/round/active');
            if (data && isUnfinishedRound(data.activeRound)) {
                state.activeRoundId = data.activeRound.roundId || null;
                saveActiveRoundCache(data.activeRound, data.questions || null);
                renderResumeBanner(data.activeRound);
                if (data.hud) {
                    state.hud = data.hud;
                    updateArenaHud();
                }
            } else {
                state.activeRoundId = null;
                clearActiveRoundCache();
                hideResumeBanner();
            }
        } catch (_err) {
            const cached = getActiveRoundCache();
            if (cached && isUnfinishedRound(cached.activeRound)) {
                state.activeRoundId = cached.activeRound.roundId || null;
                renderResumeBanner(cached.activeRound);
            } else {
                state.activeRoundId = null;
                hideResumeBanner();
            }
        }
    }

    function renderOnboardingCard(hud) {
        const card = document.getElementById('play-onboarding-card');
        if (!card) return;

        let dismissed = false;
        try {
            dismissed = localStorage.getItem(PLAY_TOUR_DISMISSED_KEY) === '1';
        } catch (_err) {
            dismissed = false;
        }

        if (dismissed || Number(hud?.xp || 0) >= 50 || state.hasActiveResumeBanner || state.hasDiagnosticCard) {
            setElVisible(card, false);
            return;
        }

        const hearts = Number(hud?.hearts ?? 5);
        const step3Tip =
            hearts <= 0
                ? 'Enable Practice Mode (0 hearts lost) or visit Review Deck until your hearts regenerate.'
                : 'Click "Start Quest" to launch an 8-question RPG round (or toggle Practice Mode when at 0 hearts).';

        card.innerHTML = `
            <div class="cq-flex-between" style="gap: 0.75rem; flex-wrap: wrap; margin-bottom: 0.65rem;">
                <div class="cq-row" style="gap: 0.5rem; align-items: center;">
                    <span class="cq-badge cq-badge-accent">${CQ.icon('sparkles', { size: 'sm' })} Quick Tour</span>
                    <strong style="font-size: 1.02rem;">Recommended Next Step: Start Your First Quest</strong>
                </div>
                <button type="button" class="cq-btn cq-btn-ghost cq-btn-sm" id="play-tour-dismiss-btn">Got it</button>
            </div>
            <div class="cq-grid-3" style="gap: 0.75rem;">
                <div class="cq-card cq-card-subtle" style="padding: 0.8rem;">
                    <strong style="display:block; margin-bottom:0.2rem;">1. Pick a Track</strong>
                    <span class="cq-muted" style="font-size:0.84rem;">Choose from Java, Python, C/C++, Web, JS/TS, or SQL below.</span>
                </div>
                <div class="cq-card cq-card-subtle" style="padding: 0.8rem;">
                    <strong style="display:block; margin-bottom:0.2rem;">2. Choose a Topic Node</strong>
                    <span class="cq-muted" style="font-size:0.84rem;">Select any skill tree node to target specific concepts and earn mastery.</span>
                </div>
                <div class="cq-card cq-card-subtle" style="padding: 0.8rem;">
                    <strong style="display:block; margin-bottom:0.2rem;">3. Start 8-Question Quest</strong>
                    <span class="cq-muted" style="font-size:0.84rem;">${CQ.escapeHTML(step3Tip)}</span>
                </div>
            </div>
        `;
        setElVisible(card, true);

        const gotItBtn = document.getElementById('play-tour-dismiss-btn');
        if (gotItBtn) {
            gotItBtn.addEventListener('click', () => {
                try {
                    localStorage.setItem(PLAY_TOUR_DISMISSED_KEY, '1');
                } catch (_err) {
                    // ignore storage errors
                }
                setElVisible(card, false);
                refreshInPageNav();
            });
        }
        refreshInPageNav();
    }

    function jumpToDiagnosticTopic(language, topic) {
        const supported = state.tracksData?.SUPPORTED_LANGUAGES || [];
        if (language && (!supported.length || supported.includes(language))) {
            state.selectedLanguage = language;
        }
        const topics = (state.tracksData?.TOPICS_BY_LANGUAGE || {})[state.selectedLanguage] || [];
        const matched =
            topics.find((t) => t === topic) ||
            topics.find((t) => t.toLowerCase() === String(topic || '').trim().toLowerCase());
        state.selectedTopic = matched || topic || topics[0] || 'Fundamentals';

        syncPlayUrl({ includeTier: state.tierInUrl, includeDiff: state.diffInUrl });
        renderLanguageCards();
        renderTopicTree();

        const configCard = document.getElementById('topic-config-card');
        if (configCard && typeof configCard.scrollIntoView === 'function') {
            configCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
        CQ.toast(`Selected ${state.selectedLanguage} · ${state.selectedTopic}`, 'info');
    }

    async function loadPlayDiagnostic() {
        const section = document.getElementById('section-play-diagnostic');
        const card = document.getElementById('play-diagnostic-card');
        if (!card) return;

        const res = await CQ.api('/api/player/diagnostic').catch(() => null);
        const d = res && res.diagnostic ? res.diagnostic : res;
        if (!d) {
            state.hasDiagnosticCard = false;
            setElVisible(card, false);
            setElVisible(section, false);
            refreshInPageNav();
            return;
        }

        const weakTopics = Array.isArray(d.weakTopics) ? d.weakTopics : [];
        const recNodes = Array.isArray(d.recommendedNodes) ? d.recommendedNodes : [];
        const recBlogs = Array.isArray(d.recommendedBlogs) ? d.recommendedBlogs : [];

        if (!weakTopics.length && !recNodes.length && !recBlogs.length) {
            state.hasDiagnosticCard = false;
            setElVisible(card, false);
            setElVisible(section, false);
            refreshInPageNav();
            return;
        }

        state.hasDiagnosticCard = true;
        setElVisible(document.getElementById('play-onboarding-card'), false);

        const cachedUser =
            (typeof CQ.getCachedUser === 'function' ? CQ.getCachedUser() : null) || state.currentUser;
        const reportHref = cachedUser?.username
            ? `/u/${encodeURIComponent(cachedUser.username)}#section-diagnostic`
            : '/profile';

        const jumpTargets = weakTopics.length
            ? weakTopics.map((w) => ({
                  language: w.language,
                  topic: w.topic,
                  meta: `${w.failCount || 0} fails`,
              }))
            : recNodes.map((n) => ({
                  language: n.language,
                  topic: n.topic,
                  meta: 'Suggested',
              }));

        const jumpHtml = jumpTargets.length
            ? `
                <div class="cq-row" style="gap: 0.5rem; flex-wrap: wrap; margin-top: 0.65rem;">
                    ${jumpTargets
                        .slice(0, 3)
                        .map(
                            (t) => `
                            <button
                                type="button"
                                class="cq-btn cq-btn-secondary cq-btn-sm"
                                data-jump-lang="${CQ.escapeHTML(t.language || 'Python')}"
                                data-jump-topic="${CQ.escapeHTML(t.topic || 'Fundamentals')}"
                            >
                                ${CQ.icon('play', { size: 'sm' })} Jump to ${CQ.escapeHTML(t.language || 'Python')}: ${CQ.escapeHTML(t.topic || 'Fundamentals')}
                            </button>
                        `
                        )
                        .join('')}
                </div>
            `
            : '';

        const blogsHtml = recBlogs.length
            ? `
                <div class="cq-row" style="gap: 0.6rem; flex-wrap: wrap; margin-top: 0.65rem;">
                    <span class="cq-muted" style="font-size: 0.82rem;">Recommended reading:</span>
                    ${recBlogs
                        .slice(0, 3)
                        .map((b) => {
                            const href = safeInternalHref(
                                b.url || (b.slug ? `/blogs/${encodeURIComponent(b.slug)}` : '/blogs'),
                                '/blogs'
                            );
                            return `<a href="${CQ.escapeHTML(href)}" class="cq-pill" style="font-size: 0.82rem;">${CQ.icon('book', { size: 'sm' })} ${CQ.escapeHTML(b.title || 'Article')}</a>`;
                        })
                        .join('')}
                </div>
            `
            : '';

        card.innerHTML = `
            <div class="cq-flex-between" style="gap: 0.5rem; flex-wrap: wrap; margin-bottom: 0.35rem;">
                <div class="cq-row" style="gap: 0.45rem; align-items: center;">
                    <span class="cq-badge cq-badge-warn">${CQ.icon('bar-chart', { size: 'sm' })} Recommended Review</span>
                    <strong style="font-size: 0.98rem;">Weekly Weak-Topic Diagnostic</strong>
                </div>
                <a href="${CQ.escapeHTML(reportHref)}" class="cq-btn cq-btn-ghost cq-btn-sm">Full Report →</a>
            </div>
            <p class="cq-muted" style="margin: 0; font-size: 0.88rem;">${CQ.escapeHTML(d.summary || 'Practice your weakest topics to boost mastery.')}</p>
            ${d.aiCoachingTip ? `<div class="cq-muted" style="margin-top: 0.4rem; font-size: 0.84rem;"><strong>${CQ.icon('sparkles', { size: 'sm' })} Coach Tip:</strong> ${CQ.escapeHTML(d.aiCoachingTip)}</div>` : ''}
            ${jumpHtml}
            ${blogsHtml}
        `;
        setElVisible(section, true);
        setElVisible(card, true);
        refreshInPageNav();

        card.querySelectorAll('[data-jump-topic]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const lang = btn.getAttribute('data-jump-lang') || state.selectedLanguage;
                const topic = btn.getAttribute('data-jump-topic') || 'Fundamentals';
                jumpToDiagnosticTopic(lang, topic);
            });
        });
    }

    function updateBookmarkButton(questionId) {
        const btn = document.getElementById('arena-bookmark-btn');
        if (!btn) return;
        const isBookmarked = state.bookmarkedIds.has(String(questionId));
        btn.innerHTML = `${CQ.icon('star', { size: 'sm' })} <span>${isBookmarked ? 'Bookmarked' : 'Bookmark'}</span>`;
        btn.classList.toggle('cq-btn-primary', isBookmarked);
        btn.classList.toggle('cq-btn-secondary', !isBookmarked);
    }

    async function startRound() {
        const startBtn = document.getElementById('start-quest-btn');
        const tierSelect = document.getElementById('tier-select');
        const diffSelect = document.getElementById('diff-select');
        const practiceToggle = document.getElementById('practice-mode-toggle');

        state.selectedTier = tierSelect ? tierSelect.value : 'Basic';
        state.selectedDiff = diffSelect ? diffSelect.value : 'Easy';
        state.practiceMode = Boolean(practiceToggle && practiceToggle.checked);

        const heartSnap = getHeartsSnapshot(state.hud);
        if (!state.practiceMode && heartSnap.hearts <= 0) {
            renderHeartUi();
            CQ.toast('0 Hearts remaining! Wait for your next heart refill or switch to Practice Mode.', 'warn', 4200);
            return;
        }

        if (startBtn) {
            startBtn.dataset.loading = '1';
            startBtn.disabled = true;
            startBtn.textContent = 'Preparing Quest...';
        }

        try {
            const data = await CQ.api('/api/game/round/start', {
                method: 'POST',
                body: {
                    language: state.selectedLanguage,
                    tier: state.selectedTier,
                    diff: state.selectedDiff,
                    topic: state.selectedTopic,
                    mode: state.practiceMode ? 'practice' : 'standard',
                },
            });

            clearPersistedHints(state.activeRoundId);
            state.roundQuestions = Array.isArray(data.questions) ? data.questions : [];
            state.activeRoundId = data.roundId || data.activeRound?.roundId || null;
            state.currentIndex = 0;
            state.hud = data.hud || state.hud;
            state.roundStats = { answered: 0, correct: 0, xpEarned: 0, badgesEarned: [] };

            if (!state.roundQuestions.length) {
                CQ.toast('No challenges found for this track yet. Try another tier or difficulty.', 'warn');
                return;
            }

            if (data.filterMeta?.usedFallback) {
                CQ.toast(
                    `Serving ${data.filterMeta.fallbackReason || 'additional'} questions because you completed unseen questions in this exact filter`,
                    'info',
                    4200
                );
            }

            hideResumeBanner();
            saveActiveRoundCache(
                {
                    roundId: data.roundId,
                    language: data.language || state.selectedLanguage,
                    tier: data.tier || state.selectedTier,
                    diff: data.diff || state.selectedDiff,
                    topic: data.topic || state.selectedTopic,
                    mode: data.mode || (state.practiceMode ? 'practice' : 'standard'),
                    combo: 0,
                    currentIndex: 0,
                    questionIds: state.roundQuestions.map((item) => String(item._id || item.id)),
                    answersProgress: [],
                    completed: false,
                },
                state.roundQuestions
            );

            showView('view-arena');
            renderCurrentQuestion();
        } catch (err) {
            if (err && err.status === 403 && (err.data?.code === 'NO_HEARTS' || err.data?.error === 'NO_HEARTS')) {
                state.hud = err.data?.hud || {
                    ...(state.hud || {}),
                    hearts: 0,
                    ...(err.data?.nextHeartAt ? { nextHeartAt: err.data.nextHeartAt } : {}),
                };
                updateArenaHud();
                CQ.toast(err.message || 'You are out of hearts! Wait for regeneration or switch to Practice Mode.', 'warn', 4500);
                return;
            }
            CQ.toast(err.message || 'Could not start round.', 'error');
        } finally {
            if (startBtn) {
                delete startBtn.dataset.loading;
            }
            renderHeartUi();
        }
    }

    function destroySortable() {
        if (state.sortableInstance && typeof state.sortableInstance.destroy === 'function') {
            state.sortableInstance.destroy();
        }
        state.sortableInstance = null;
    }

    function renderCurrentQuestion() {
        destroySortable();

        const q = state.roundQuestions[state.currentIndex];
        if (!q) {
            renderSummary();
            return;
        }

        const qId = String(q._id || q.id || '');
        const persistedHint = getPersistedHint(state.activeRoundId, qId);
        state.answered = false;
        state.usedHintForCurrent = Boolean(persistedHint && persistedHint.used);

        const total = state.roundQuestions.length;
        const progressEl = document.getElementById('arena-progress-text');
        const fillEl = document.getElementById('arena-progress-fill');
        const reviewPill = document.getElementById('arena-review-pill');
        const hintBtn = document.getElementById('arena-hint-btn');
        const hintBox = document.getElementById('arena-hint-box');
        const drawer = document.getElementById('explanation-drawer');

        if (progressEl) progressEl.textContent = `${state.currentIndex + 1} / ${total}`;
        if (fillEl) fillEl.style.width = `${Math.round(((state.currentIndex + 1) / total) * 100)}%`;
        if (reviewPill) reviewPill.classList.toggle('hidden', !q.isReview);
        if (hintBtn) hintBtn.disabled = state.usedHintForCurrent;
        if (hintBox) {
            if (state.usedHintForCurrent) {
                const hintNpc = pickNpc(q.language || state.selectedLanguage, q.tier || state.selectedTier, q.difficulty || state.selectedDiff);
                const hintPrefix = pickNpcLine(hintNpc.hintLines, state.currentIndex);
                const savedText = persistedHint.hint || 'Read every line carefully.';
                hintBox.innerHTML = `<strong>${CQ.icon('sparkles', { size: 'sm' })} ${CQ.escapeHTML(hintNpc.name)}'s Hint:</strong> ${hintPrefix ? `${CQ.escapeHTML(hintPrefix)} ` : ''}${CQ.escapeHTML(savedText)}`;
                hintBox.classList.remove('hidden');
            } else {
                hintBox.classList.add('hidden');
                hintBox.innerHTML = '';
            }
        }
        if (drawer) {
            drawer.className = 'cq-explanation-drawer hidden';
            drawer.innerHTML = '';
        }

        updateArenaHud();
        updateBookmarkButton(q._id || q.id);

        const qLang = q.language || state.selectedLanguage;
        const npc = pickNpc(qLang, q.tier || state.selectedTier, q.difficulty || state.selectedDiff);
        state.currentNpc = npc;

        const npcStage = document.getElementById('arena-npc-banner');
        const npcPortraitWrap = document.getElementById('npc-portrait-wrap');
        const npcAvatar = document.getElementById('npc-avatar');
        const npcLangPill = document.getElementById('npc-lang-pill');
        const npcName = document.getElementById('npc-name');
        const npcTitle = document.getElementById('npc-title');
        const npcReactionPill = document.getElementById('npc-reaction-pill');
        const metaBadge = document.getElementById('arena-meta-badge');
        const storyEl = document.getElementById('arena-story');

        if (npcStage) {
            const accent = (LANG_META[npc.language] || LANG_META[qLang] || {}).color || '#4f46e5';
            npcStage.style.setProperty('--cq-npc-accent', accent);
        }
        setNpcStageState(npcStage, npcPortraitWrap, 'asking');

        if (npcAvatar) {
            npcAvatar.src = npc.image;
            npcAvatar.alt = `${npc.name} — ${npc.title || qLang}`;
        }
        if (npcLangPill) npcLangPill.textContent = shortLangLabel(npc.language || qLang);
        if (npcName) npcName.textContent = npc.name;
        if (npcTitle) npcTitle.textContent = npc.title || npc.tagline || '';
        if (metaBadge) metaBadge.textContent = `${qLang} • ${q.topic || state.selectedTopic}`;
        if (npcReactionPill) {
            npcReactionPill.innerHTML =
                q.type === 'Promotional'
                    ? `${CQ.icon('star', { size: 'sm' })} Bonus Tier Trial`
                    : q.isReview
                      ? `${CQ.icon('refresh', { size: 'sm' })} Review Trial`
                      : state.practiceMode
                        ? `${CQ.icon('shield', { size: 'sm' })} Practice Quest`
                        : `${CQ.icon('message', { size: 'sm' })} New Trial`;
        }
        if (storyEl) {
            const greeting = pickNpcLine(npc.greetings, state.currentIndex);
            storyEl.textContent = q.story ? `${greeting} — ${q.story}` : greeting;
        }

        const typeBadge = document.getElementById('challenge-type-badge');
        const diffBadge = document.getElementById('challenge-diff-badge');
        const topicLabel = document.getElementById('challenge-topic-label');
        if (typeBadge) {
            if (q.type === 'Promotional') {
                typeBadge.className = 'cq-badge cq-badge-warn';
                typeBadge.innerHTML = `${CQ.icon('star', { size: 'sm' })} Bonus Tier Trial`;
            } else {
                typeBadge.className = 'cq-badge cq-badge-accent';
                typeBadge.textContent = q.type || 'MCQ';
            }
        }
        if (diffBadge) diffBadge.textContent = `${q.tier || state.selectedTier} • ${q.difficulty || state.selectedDiff}`;
        if (topicLabel) topicLabel.textContent = q.topic || 'Fundamentals';

        const body = document.getElementById('challenge-body');
        if (!body) return;

        const prismLang = CQ.prismLang(q.language || state.selectedLanguage);
        const promoBanner =
            q.type === 'Promotional'
                ? `<div class="cq-alert cq-alert-warn" style="margin-bottom:0.85rem;"><strong>${CQ.icon('star', { size: 'sm' })} Bonus Tier Trial:</strong> Mastery checkpoint challenge — prove your skills on this special trial!</div>`
                : '';
        const questionHeading = q.question
            ? `<h2 style="margin:0 0 0.85rem; font-size:1.15rem; font-weight:700;">${CQ.escapeHTML(q.question)}</h2>`
            : '';

        if (q.type === 'MCQ' || q.type === 'Promotional') {
            const codeHtml = q.codeBlock
                ? `<div class="cq-code-block"><pre><code class="language-${prismLang}">${CQ.escapeHTML(q.codeBlock)}</code></pre></div>`
                : '';
            const keys = ['A', 'B', 'C', 'D', 'E'];
            const options = Array.isArray(q.options) ? q.options : [];
            body.innerHTML = `
                ${promoBanner}
                ${questionHeading}
                ${codeHtml}
                <div class="cq-stack" style="gap:0.6rem; margin-top:1rem;" id="mcq-options-list">
                    ${options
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
            CQ.highlightCode(body);
            body.querySelectorAll('[data-option-idx]').forEach((btn) => {
                btn.addEventListener('click', () => {
                    if (state.answered) return;
                    const idx = Number(btn.getAttribute('data-option-idx'));
                    submitAnswer({ selectedIndex: idx }, { selectedButton: btn });
                });
            });
            return;
        }

        if (q.type === 'Puzzle') {
            const lines = Array.isArray(q.puzzleText) ? q.puzzleText : [];
            body.innerHTML = `
                ${questionHeading || '<h2 style="margin:0 0 0.85rem; font-size:1.15rem; font-weight:700;">Arrange the code lines in the correct execution order</h2>'}
                <div id="puzzle-move-status" class="cq-sr-only" aria-live="polite"></div>
                <ul class="cq-puzzle-list" id="puzzle-sortable-list">
                    ${lines
                        .map(
                            (line, idx) => `
                            <li class="cq-puzzle-item" data-line="${CQ.escapeHTML(line)}">
                                <span aria-hidden="true" class="cq-muted">⋮⋮</span>
                                <code class="cq-puzzle-code">${CQ.escapeHTML(line)}</code>
                                <div class="cq-row" style="gap:0.25rem;">
                                    <button type="button" class="cq-btn cq-btn-ghost cq-btn-sm" data-move="up" aria-label="Move line ${idx + 1} of ${lines.length} up"${idx === 0 ? ' disabled' : ''}>↑</button>
                                    <button type="button" class="cq-btn cq-btn-ghost cq-btn-sm" data-move="down" aria-label="Move line ${idx + 1} of ${lines.length} down"${idx === lines.length - 1 ? ' disabled' : ''}>↓</button>
                                </div>
                            </li>
                        `
                        )
                        .join('')}
                </ul>
                <div style="margin-top:1rem;">
                    <button type="button" class="cq-btn cq-btn-primary" id="puzzle-submit-btn">${CQ.icon('check', { size: 'sm' })} <span>Check Order</span></button>
                </div>
            `;

            const listEl = document.getElementById('puzzle-sortable-list');
            const statusEl = document.getElementById('puzzle-move-status');
            if (listEl && window.Sortable) {
                state.sortableInstance = window.Sortable.create(listEl, {
                    animation: 150,
                    onEnd: () => syncPuzzleMoveButtons(listEl),
                });
            }

            if (listEl) {
                syncPuzzleMoveButtons(listEl);
                listEl.addEventListener('click', (e) => {
                    const moveBtn = e.target.closest('[data-move]');
                    if (!moveBtn || state.answered) return;
                    const item = moveBtn.closest('.cq-puzzle-item');
                    if (!item) return;
                    const dir = moveBtn.getAttribute('data-move');
                    let moved = false;
                    if (dir === 'up' && item.previousElementSibling) {
                        listEl.insertBefore(item, item.previousElementSibling);
                        moved = true;
                    } else if (dir === 'down' && item.nextElementSibling) {
                        listEl.insertBefore(item.nextElementSibling, item);
                        moved = true;
                    }
                    if (moved) {
                        syncPuzzleMoveButtons(listEl);
                        const items = Array.from(listEl.querySelectorAll('.cq-puzzle-item'));
                        const newIdx = items.indexOf(item);
                        if (statusEl && newIdx >= 0) {
                            statusEl.textContent = `Moved line to position ${newIdx + 1} of ${items.length}.`;
                        }
                        if (!moveBtn.disabled) {
                            moveBtn.focus();
                        } else {
                            const siblingBtn = item.querySelector(`[data-move="${dir === 'up' ? 'down' : 'up'}"]`);
                            siblingBtn?.focus();
                        }
                    }
                });
            }

            const submitBtn = document.getElementById('puzzle-submit-btn');
            if (submitBtn) {
                submitBtn.addEventListener('click', () => {
                    if (state.answered || !listEl) return;
                    const orderedLines = Array.from(listEl.querySelectorAll('.cq-puzzle-item')).map((li) =>
                        li.getAttribute('data-line')
                    );
                    submitAnswer({ orderedLines });
                });
            }
            return;
        }

        if (q.type === 'FindTheBug') {
            const lines = String(q.codeBlock || '').split('\n');
            let selectedLineIndex = null;

            body.innerHTML = `
                ${questionHeading || '<h2 style="margin:0 0 0.85rem; font-size:1.15rem; font-weight:700;">Click the buggy line of code</h2>'}
                <div class="cq-bug-lines" id="bug-lines-list">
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
                    <span class="cq-muted" id="bug-selected-label" style="font-size:0.88rem;">Select a line above to inspect and report.</span>
                    <button type="button" class="cq-btn cq-btn-primary" id="bug-submit-btn" disabled>${CQ.icon('flag', { size: 'sm' })} <span>Report Bug Line</span></button>
                </div>
            `;

            const submitBtn = document.getElementById('bug-submit-btn');
            const labelEl = document.getElementById('bug-selected-label');

            body.querySelectorAll('[data-line-idx]').forEach((btn) => {
                btn.addEventListener('click', () => {
                    if (state.answered) return;
                    body.querySelectorAll('[data-line-idx]').forEach((b) => {
                        const active = b === btn;
                        b.classList.toggle('selected', active);
                        b.setAttribute('aria-pressed', active ? 'true' : 'false');
                    });
                    selectedLineIndex = Number(btn.getAttribute('data-line-idx'));
                    if (labelEl) labelEl.textContent = `Selected Line ${selectedLineIndex + 1}`;
                    if (submitBtn) submitBtn.disabled = false;
                });
            });

            if (submitBtn) {
                submitBtn.addEventListener('click', () => {
                    if (state.answered || selectedLineIndex === null) return;
                    submitAnswer({ selectedLineIndex });
                });
            }
            return;
        }

        if (q.type === 'FillInBlank') {
            const codeHtml = q.codeBlock
                ? `<div class="cq-code-block"><pre><code class="language-${prismLang}">${CQ.escapeHTML(q.codeBlock)}</code></pre></div>`
                : '';

            body.innerHTML = `
                ${questionHeading || '<h2 style="margin:0 0 0.85rem; font-size:1.15rem; font-weight:700;">Fill in the missing token or expression</h2>'}
                ${codeHtml}
                <form id="fill-blank-form" class="cq-row" style="margin-top:1rem; align-items:stretch;" novalidate>
                    <input
                        type="text"
                        class="cq-input"
                        id="fill-blank-input"
                        placeholder="Type the missing code..."
                        autocomplete="off"
                        style="flex:1; min-width:220px; font-family:var(--cq-mono);"
                    />
                    <button type="submit" class="cq-btn cq-btn-primary" id="fill-blank-submit">Submit Answer</button>
                </form>
            `;
            CQ.highlightCode(body);
            if (typeof CQ.enhanceFillBlankBlocks === 'function') {
                const headingEl = body.querySelector('h2');
                if (headingEl) CQ.enhanceFillBlankBlocks(headingEl, q.blankLength);
                body.querySelectorAll('.cq-code-block').forEach((el) => {
                    CQ.enhanceFillBlankBlocks(el, q.blankLength);
                });
            }

            const form = document.getElementById('fill-blank-form');
            const input = document.getElementById('fill-blank-input');
            if (input) input.focus();
            if (form) {
                form.addEventListener('submit', (e) => {
                    e.preventDefault();
                    if (state.answered) return;
                    const text = input ? input.value.trim() : '';
                    if (!text) {
                        CQ.toast('Please enter your answer before submitting.', 'warn');
                        input?.focus();
                        return;
                    }
                    submitAnswer({ text });
                });
            }
            return;
        }

        if (q.type === 'CodeChallenge') {
            CQ.mountCodeChallenge(body, q, {
                submitLabel: 'Submit Solution',
                onSubmit: async ({ code }, ccUi) => {
                    if (state.answered) return;
                    await submitAnswer({ code }, { ccUi });
                },
            });
        }
    }

    async function submitAnswer(answerPayload, uiMeta = {}) {
        const q = state.roundQuestions[state.currentIndex];
        if (!q || state.answered) return null;
        state.answered = true;

        const qId = q._id || q.id;
        const body = document.getElementById('challenge-body');
        if (uiMeta.ccUi) {
            uiMeta.ccUi.lock();
        } else if (body) {
            body.querySelectorAll('button, input, textarea').forEach((el) => {
                el.disabled = true;
            });
        }
        if (state.sortableInstance && typeof state.sortableInstance.option === 'function') {
            state.sortableInstance.option('disabled', true);
        }

        try {
            const res = await CQ.api('/api/game/answer', {
                method: 'POST',
                body: {
                    questionId: qId,
                    answerPayload,
                    usedHint: state.usedHintForCurrent,
                    mode: state.practiceMode ? 'practice' : 'standard',
                    source: 'play',
                    ...(state.activeRoundId ? { roundId: state.activeRoundId } : {}),
                },
            });

            state.hud = res.hud || state.hud;
            state.roundStats.answered += 1;
            if (res.correct) state.roundStats.correct += 1;
            state.roundStats.xpEarned += res.xpEarned || 0;

            if (Array.isArray(res.newBadges) && res.newBadges.length > 0) {
                res.newBadges.forEach((b) => {
                    state.roundStats.badgesEarned.push(b);
                    CQ.toast(`Badge Unlocked: ${b.name}!`, 'success', 4200);
                });
            }

            if (res.requeuedInRound && res.requeuedQuestion) {
                const insertAt = Math.min(state.currentIndex + 3, state.roundQuestions.length);
                state.roundQuestions.splice(insertAt, 0, res.requeuedQuestion);
            }

            if (res.activeRound) {
                if (isUnfinishedRound(res.activeRound)) {
                    state.activeRoundId = res.activeRound.roundId || state.activeRoundId;
                    saveActiveRoundCache(res.activeRound, state.roundQuestions);
                } else {
                    state.activeRoundId = null;
                    clearActiveRoundCache();
                }
            }

            const npc = state.currentNpc || pickNpc(q.language || state.selectedLanguage, q.tier, q.difficulty);
            const npcStage = document.getElementById('arena-npc-banner');
            const npcPortraitWrap = document.getElementById('npc-portrait-wrap');
            const npcReactionPill = document.getElementById('npc-reaction-pill');
            const storyEl = document.getElementById('arena-story');
            const combo = Number(res.combo ?? res.hud?.combo ?? state.hud?.combo ?? 0);

            if (res.correct) {
                const isStreak = combo >= 3;
                setNpcStageState(npcStage, npcPortraitWrap, isStreak ? 'streak' : 'happy');
                if (npcReactionPill) {
                    npcReactionPill.innerHTML = isStreak
                        ? `${CQ.icon('flame', { size: 'sm' })} ${combo}x Streak!`
                        : res.xpEarned > 0
                          ? `${CQ.icon('sparkles', { size: 'sm' })} +${res.xpEarned} XP!`
                          : `${CQ.icon('check', { size: 'sm' })} Clean Check!`;
                }
                if (storyEl) {
                    storyEl.textContent = pickNpcLine(npc.correctLines, state.currentIndex) || 'Great work!';
                }
            } else {
                setNpcStageState(npcStage, npcPortraitWrap, 'encouraging');
                if (npcReactionPill) {
                    npcReactionPill.innerHTML = `${CQ.icon('zap', { size: 'sm' })} Keep Going!`;
                }
                if (storyEl) {
                    storyEl.textContent = pickNpcLine(npc.wrongLines, state.currentIndex) || 'Check the explanation below and keep pushing!';
                }
            }

            applyVisualAnswerFeedback(q, answerPayload, res, uiMeta);
            updateArenaHud();
            renderExplanationDrawer(q, res);
            return res;
        } catch (err) {
            state.answered = false;
            if (uiMeta.ccUi) {
                uiMeta.ccUi.unlock();
            } else if (body) {
                body.querySelectorAll('button, input, textarea').forEach((el) => {
                    el.disabled = false;
                });
                const bugSubmit = document.getElementById('bug-submit-btn');
                if (bugSubmit && !body.querySelector('[data-line-idx].selected')) {
                    bugSubmit.disabled = true;
                }
                syncPuzzleMoveButtons(document.getElementById('puzzle-sortable-list'));
            }
            if (state.sortableInstance && typeof state.sortableInstance.option === 'function') {
                state.sortableInstance.option('disabled', false);
            }

            if (err && err.status === 403 && (err.data?.code === 'NO_HEARTS' || err.data?.error === 'NO_HEARTS')) {
                state.hud = err.data?.hud || {
                    ...(state.hud || {}),
                    hearts: 0,
                    ...(err.data?.nextHeartAt ? { nextHeartAt: err.data.nextHeartAt } : {}),
                };
                updateArenaHud();
                CQ.toast(err.message || '0 Hearts! Wait for a refill or click Switch to Practice Mode.', 'warn', 4500);
                return null;
            }

            CQ.toast(err.message || 'Failed to submit answer.', 'error');
            return null;
        }
    }

    function applyVisualAnswerFeedback(q, answerPayload, res, uiMeta) {
        if (q.type === 'CodeChallenge' && uiMeta.ccUi) {
            uiMeta.ccUi.lock();
            const merged = res.codeRunResult && typeof res.codeRunResult === 'object' ? { ...res, ...res.codeRunResult } : res;
            uiMeta.ccUi.showResults(merged);
            return;
        }
        if (q.type === 'MCQ' || q.type === 'Promotional') {
            const correctIdx = res.correctAnswer?.correctIndex;
            document.querySelectorAll('[data-option-idx]').forEach((btn) => {
                const idx = Number(btn.getAttribute('data-option-idx'));
                if (idx === correctIdx) {
                    btn.classList.add('correct');
                } else if (uiMeta.selectedButton === btn && !res.correct) {
                    btn.classList.add('wrong');
                }
            });
        } else if (q.type === 'FindTheBug') {
            const buggyIdx = res.correctAnswer?.buggyLineIndex;
            const chosenIdx = answerPayload?.selectedLineIndex;
            document.querySelectorAll('[data-line-idx]').forEach((btn) => {
                const idx = Number(btn.getAttribute('data-line-idx'));
                btn.classList.remove('selected');
                if (idx === buggyIdx) {
                    btn.classList.add('correct');
                } else if (idx === chosenIdx && !res.correct) {
                    btn.classList.add('wrong');
                }
            });
        }
    }

    function renderCorrectAnswerHint(q, res) {
        if (res.correct || !res.correctAnswer) return '';
        if (q.type === 'MCQ' || q.type === 'Promotional') {
            const opt = res.correctAnswer.correctOption;
            return opt ? `<p style="margin:0.5rem 0 0;"><strong>Correct Answer:</strong> ${CQ.escapeHTML(opt)}</p>` : '';
        }
        if (q.type === 'FindTheBug') {
            const lineNum = Number(res.correctAnswer.buggyLineIndex) + 1;
            const code = res.correctAnswer.buggyLine || '';
            return `<p style="margin:0.5rem 0 0;"><strong>Buggy Line #${lineNum}:</strong> <code>${CQ.escapeHTML(code)}</code></p>`;
        }
        if (q.type === 'FillInBlank') {
            return `<p style="margin:0.5rem 0 0;"><strong>Expected Answer:</strong> <code>${CQ.escapeHTML(res.correctAnswer.blankAnswer || '')}</code></p>`;
        }
        if (q.type === 'Puzzle' && Array.isArray(res.correctAnswer.puzzleText)) {
            const prismLang = CQ.prismLang(q.language || state.selectedLanguage);
            return `
                <div style="margin-top:0.65rem;">
                    <strong>Correct Order:</strong>
                    <div class="cq-code-block" style="margin:0.35rem 0 0; background: var(--cq-code-bg); color: var(--cq-code-text); border: 1px solid var(--cq-code-border);"><pre><code class="language-${prismLang}">${CQ.escapeHTML(res.correctAnswer.puzzleText.join('\n'))}</code></pre></div>
                </div>
            `;
        }
        return '';
    }

    function renderExplanationDrawer(q, res) {
        const drawer = document.getElementById('explanation-drawer');
        if (!drawer) return;

        const isLast = state.currentIndex + 1 >= state.roundQuestions.length;
        const badgesHtml =
            Array.isArray(res.newBadges) && res.newBadges.length
                ? `<div class="cq-row" style="margin-top:0.6rem;">${res.newBadges
                      .map((b) => `<span class="cq-badge cq-badge-success">${CQ.icon('award', { size: 'sm' })} ${CQ.escapeHTML(b.name)}</span>`)
                      .join('')}</div>`
                : '';

        const isPracticeReply = state.practiceMode || res.stateStatus === 'practice';
        let requeueHtml = '';
        if (isPracticeReply && !res.requeued) {
            requeueHtml = `<span class="cq-badge">${CQ.icon('shield', { size: 'sm' })} Practice check — no hearts lost and won't clutter Review Deck</span>`;
        } else if (res.requeued || res.requeuedInRound) {
            requeueHtml = `<span class="cq-badge cq-badge-warn">${CQ.icon('refresh', { size: 'sm' })} Re-queued for spaced repetition</span>`;
        }

        drawer.className = `cq-explanation-drawer ${res.correct ? 'correct' : 'wrong'}`;
        drawer.innerHTML = `
            <div class="cq-flex-between">
                <div class="cq-row" style="gap:0.5rem;">
                    <strong style="font-size:1.05rem;">${res.correct ? `${CQ.icon('check', { size: 'sm' })} Correct!` : `${CQ.icon('x', { size: 'sm' })} Not quite!`}</strong>
                    ${res.xpEarned > 0 ? `<span class="cq-badge cq-badge-success">+${res.xpEarned} XP</span>` : ''}
                    ${requeueHtml}
                </div>
                <button type="button" class="cq-btn cq-btn-primary" id="next-challenge-btn">
                    ${isLast ? 'Finish Round →' : 'Next Challenge →'}
                </button>
            </div>
            ${renderCorrectAnswerHint(q, res)}
            ${res.explanation ? `<p style="margin:0.65rem 0 0;">${CQ.escapeHTML(res.explanation)}</p>` : ''}
            ${badgesHtml}
        `;
        CQ.highlightCode(drawer);

        const nextBtn = document.getElementById('next-challenge-btn');
        if (nextBtn) {
            nextBtn.addEventListener('click', () => {
                state.currentIndex += 1;
                if (state.currentIndex >= state.roundQuestions.length) {
                    renderSummary();
                } else {
                    renderCurrentQuestion();
                }
            });
            nextBtn.focus();
        }
    }

    function renderSummary() {
        destroySortable();
        clearPersistedHints(state.activeRoundId);
        state.activeRoundId = null;
        clearActiveRoundCache();
        hideResumeBanner();
        showView('view-summary');

        const { answered, correct, xpEarned, badgesEarned } = state.roundStats;
        const accuracy = answered > 0 ? Math.round((correct / answered) * 100) : 0;

        const subtitle = document.getElementById('summary-subtitle');
        const summaryNpcStage = document.getElementById('summary-npc-stage');
        const statsEl = document.getElementById('summary-stats');

        if (subtitle) {
            subtitle.textContent = `Completed ${state.selectedLanguage} (${state.selectedTopic}) — ${state.selectedTier} / ${state.selectedDiff}${state.practiceMode ? ' • Practice Mode' : ''}`;
        }

        if (summaryNpcStage) {
            const npc = pickNpc(state.selectedLanguage, state.selectedTier, state.selectedDiff);
            const accent = (LANG_META[npc.language] || LANG_META[state.selectedLanguage] || {}).color || '#4f46e5';
            const victoryState = accuracy >= 80 ? 'streak' : 'happy';
            const victoryLine = pickNpcLine(npc.victoryLines, answered) || 'Quest complete! Well played!';
            summaryNpcStage.className = `cq-npc-stage is-${victoryState}`;
            summaryNpcStage.style.setProperty('--cq-npc-accent', accent);
            summaryNpcStage.innerHTML = `
                <div class="cq-npc-portrait-wrap is-${victoryState}">
                    <img class="cq-npc-portrait-img" src="${CQ.escapeHTML(npc.image)}" alt="${CQ.escapeHTML(npc.name)}" />
                    <span class="cq-npc-lang-pill">${CQ.escapeHTML(shortLangLabel(npc.language || state.selectedLanguage))}</span>
                </div>
                <div class="cq-npc-speech-bubble">
                    <div class="cq-npc-speaker-row">
                        <strong>${CQ.escapeHTML(npc.name)}</strong>
                        <span class="cq-muted" style="font-size: 0.82rem;">${CQ.escapeHTML(npc.title || '')}</span>
                        <span class="cq-npc-reaction-pill">${state.practiceMode ? `${CQ.icon('shield', { size: 'sm' })} Practice Complete` : `${CQ.icon('trophy', { size: 'sm' })} Quest Victory`}</span>
                    </div>
                    <p class="cq-npc-dialogue-text">${CQ.escapeHTML(victoryLine)}</p>
                </div>
            `;
        }

        if (statsEl) {
            statsEl.innerHTML = `
                <div class="cq-card cq-card-subtle">
                    <div class="cq-muted" style="font-size:0.82rem;">Accuracy</div>
                    <div style="font-size:1.55rem; font-weight:800;">${accuracy}%</div>
                    <div class="cq-muted" style="font-size:0.8rem;">${correct}/${answered} correct</div>
                </div>
                <div class="cq-card cq-card-subtle">
                    <div class="cq-muted" style="font-size:0.82rem;">XP Gained</div>
                    <div style="font-size:1.55rem; font-weight:800; color:var(--cq-accent);">+${xpEarned}</div>
                    <div class="cq-muted" style="font-size:0.8rem;">${CQ.escapeHTML(state.hud?.rankTitle || '')}</div>
                </div>
                <div class="cq-card cq-card-subtle">
                    <div class="cq-muted" style="font-size:0.82rem;">Badges Earned</div>
                    <div style="font-size:1.55rem; font-weight:800;">${badgesEarned.length}</div>
                    <div class="cq-muted" style="font-size:0.8rem;">Streak: ${CQ.icon('flame', { size: 'sm' })} ${state.hud?.streakCount ?? 0}</div>
                </div>
            `;
        }

        loadTracksAndBookmarks({ preserveSelection: true }).catch(() => null);
    }

    async function handleHint() {
        const q = state.roundQuestions[state.currentIndex];
        if (!q || state.answered) return;
        const hintBtn = document.getElementById('arena-hint-btn');
        const hintBox = document.getElementById('arena-hint-box');
        if (hintBtn) hintBtn.disabled = true;

        const npc = state.currentNpc || pickNpc(q.language || state.selectedLanguage, q.tier, q.difficulty);
        const npcStage = document.getElementById('arena-npc-banner');
        const npcPortraitWrap = document.getElementById('npc-portrait-wrap');
        const npcReactionPill = document.getElementById('npc-reaction-pill');
        const storyEl = document.getElementById('arena-story');

        setNpcStageState(npcStage, npcPortraitWrap, 'thinking');
        if (npcReactionPill) npcReactionPill.innerHTML = `${CQ.icon('sparkles', { size: 'sm' })} Thinking of a Hint...`;

        try {
            const data = await CQ.api('/api/game/hint', {
                method: 'POST',
                body: { questionId: q._id || q.id },
            });
            state.usedHintForCurrent = true;
            persistHintForQuestion(state.activeRoundId, q._id || q.id, data.hint || '');
            const hintPrefix = pickNpcLine(npc.hintLines, state.currentIndex);
            if (npcReactionPill) npcReactionPill.innerHTML = `${CQ.icon('sparkles', { size: 'sm' })} Hint Shared`;
            if (storyEl && hintPrefix) {
                storyEl.textContent = hintPrefix;
            }
            if (hintBox) {
                hintBox.innerHTML = `<strong>${CQ.icon('sparkles', { size: 'sm' })} ${CQ.escapeHTML(npc.name)}'s Hint:</strong> ${hintPrefix ? `${CQ.escapeHTML(hintPrefix)} ` : ''}${CQ.escapeHTML(data.hint || 'Read every line carefully.')}`;
                hintBox.classList.remove('hidden');
            }
        } catch (err) {
            setNpcStageState(npcStage, npcPortraitWrap, 'asking');
            if (npcReactionPill) npcReactionPill.innerHTML = `${CQ.icon('message', { size: 'sm' })} New Trial`;
            if (hintBtn) hintBtn.disabled = false;
            CQ.toast(err.message || 'Could not load hint.', 'error');
        }
    }

    async function handleBookmark() {
        const q = state.roundQuestions[state.currentIndex];
        if (!q) return;
        const btn = document.getElementById('arena-bookmark-btn');
        if (btn && btn.disabled) return;
        if (btn) btn.disabled = true;
        const qId = String(q._id || q.id);
        try {
            const data = await CQ.api('/api/game/bookmark', {
                method: 'POST',
                body: { questionId: qId },
            });
            if (data.bookmarked) {
                state.bookmarkedIds.add(qId);
                CQ.toast('Saved to Review Deck bookmarks.', 'success');
            } else {
                state.bookmarkedIds.delete(qId);
                CQ.toast('Removed from bookmarks.', 'info');
            }
            updateBookmarkButton(qId);
        } catch (err) {
            CQ.toast(err.message || 'Failed to update bookmark.', 'error');
        } finally {
            if (btn) btn.disabled = false;
        }
    }

    document.addEventListener('DOMContentLoaded', async () => {
        const { user, hud } = await CQ.initShell({ activeNav: 'play', requireAuth: true });
        if (!user) return;
        state.currentUser = user;
        state.hud = hud;
        state.npcs = mergeNpcCatalog([]);

        state.inPageNav =
            typeof CQ.initInPageNav === 'function'
                ? CQ.initInPageNav(PLAY_NAV_SECTIONS)
                : null;

        window.addEventListener('cq:hud-updated', (event) => {
            const incoming = event?.detail?.hud || event?.detail;
            if (!incoming || typeof incoming !== 'object') return;
            state.hud = { ...(state.hud || {}), ...incoming };
            renderHeartUi();
        });

        renderOnboardingCard(hud);
        renderHeartUi();

        try {
            await Promise.all([loadTracksAndBookmarks(), loadActiveRound()]);
        } catch (err) {
            renderTracksLoadError(err);
            CQ.toast(err.message || 'Failed to load skill tree.', 'error');
        }

        // Load weekly diagnostic in the background so it never blocks play
        loadPlayDiagnostic().catch(() => null);

        const tierSelect = document.getElementById('tier-select');
        const diffSelect = document.getElementById('diff-select');
        const practiceToggle = document.getElementById('practice-mode-toggle');
        const skillSwitchPracticeBtn = document.getElementById('skill-switch-practice-btn');
        const arenaSwitchPracticeBtn = document.getElementById('arena-switch-practice-btn');
        const startBtn = document.getElementById('start-quest-btn');
        const backBtn = document.getElementById('back-to-tree-btn');
        const hintBtn = document.getElementById('arena-hint-btn');
        const bookmarkBtn = document.getElementById('arena-bookmark-btn');
        const replayBtn = document.getElementById('summary-replay-btn');
        const summaryTreeBtn = document.getElementById('summary-tree-btn');

        async function handleFilterChange() {
            state.selectedTier = normalizeTier(tierSelect ? tierSelect.value : state.selectedTier) || 'Basic';
            state.selectedDiff = normalizeDiff(diffSelect ? diffSelect.value : state.selectedDiff) || 'Easy';
            state.tierInUrl = true;
            state.diffInUrl = true;
            syncPlayUrl({ includeTier: true, includeDiff: true });
            persistPlayFilterPreference();
            try {
                await refreshScopedTracks();
            } catch (_err) {
                renderLanguageCards();
                renderTopicTree();
            }
        }

        if (tierSelect) {
            tierSelect.addEventListener('change', handleFilterChange);
        }
        if (diffSelect) {
            diffSelect.addEventListener('change', handleFilterChange);
        }

        if (practiceToggle) {
            practiceToggle.addEventListener('change', () => {
                state.practiceMode = Boolean(practiceToggle.checked);
                renderHeartUi();
            });
        }
        if (skillSwitchPracticeBtn) {
            skillSwitchPracticeBtn.addEventListener('click', () => switchToPracticeMode());
        }
        if (arenaSwitchPracticeBtn) {
            arenaSwitchPracticeBtn.addEventListener('click', () => switchToPracticeMode());
        }
        if (startBtn) startBtn.addEventListener('click', startRound);
        if (backBtn) {
            backBtn.addEventListener('click', async () => {
                destroySortable();
                showView('view-skill-tree');
                await Promise.all([
                    loadTracksAndBookmarks({ preserveSelection: true }).catch(() => null),
                    loadActiveRound(),
                ]);
            });
        }
        if (hintBtn) hintBtn.addEventListener('click', handleHint);
        if (bookmarkBtn) bookmarkBtn.addEventListener('click', handleBookmark);
        if (replayBtn) replayBtn.addEventListener('click', startRound);
        if (summaryTreeBtn) {
            summaryTreeBtn.addEventListener('click', async () => {
                hideResumeBanner();
                showView('view-skill-tree');
                await Promise.all([
                    loadTracksAndBookmarks({ preserveSelection: true }).catch(() => null),
                    loadActiveRound(),
                ]);
            });
        }
    });
})();
