(function () {
    const TOKEN_KEY = 'cq_token';
    const SESSION_USER_KEY = 'cq_session_user';
    const OFFLINE_SNAPSHOT_KEY = 'cq_offline_snapshot';
    const OFFLINE_SNAPSHOT_TTL_MS = 24 * 60 * 60 * 1000;
    const AUTH_CHECKED_KEY = 'cq_auth_checked';
    const AUTH_CHECKED_AT_KEY = 'cq_auth_checked_at';
    const GUEST_CHECK_TTL_MS = 5000;
    const THEME_KEY = 'theme';
    const COOKIE_SESSION_TTL_MS = 15 * 60 * 1000;
    const OFFLINE_BANNER_MESSAGE = 'Connection degraded or database temporarily unavailable — using cached session data.';
    let offlineBannerDismissed = false;
    let offlineBannerPending = false;
    let systemThemeListenerBound = false;
    let dropdownIdCounter = 0;
    let modalIdCounter = 0;
    let dtIdCounter = 0;
    let mobileDrawerGlobalHandlersBound = false;

    const ICONS = {
        brand: '<path d="M12 2.5L20 5.8V11.8C20 16.8 16.5 20.2 12 21.8C7.5 20.2 4 16.8 4 11.8V5.8L12 2.5Z"/><polyline points="8.5 9.5 6 12 8.5 14.5"/><polyline points="15.5 9.5 18 12 15.5 14.5"/><path d="M12 9L12.9 11.1L15 12L12.9 12.9L12 15L11.1 12.9L9 12L11.1 11.1Z" fill="currentColor" stroke="none"/>',
        play: '<polygon points="6 3 20 12 6 21 6 3"/>',
        swords: '<polyline points="14.5 17.5 3 6 3 3 6 3 17.5 14.5"/><line x1="13" y1="19" x2="19" y2="13"/><line x1="16" y1="16" x2="20" y2="20"/><line x1="19" y1="21" x2="21" y2="19"/><polyline points="14.5 6.5 18 3 21 3 21 6 17.5 9.5"/><line x1="5" y1="14" x2="9" y2="18"/><line x1="7" y1="17" x2="4" y2="20"/><line x1="3" y1="19" x2="5" y2="21"/>',
        calendar: '<rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>',
        layers: '<polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/>',
        trophy: '<path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/>',
        book: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>',
        help: '<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><line x1="12" y1="17" x2="12.01" y2="17"/>',
        sparkles: '<path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3L12 3Z"/><path d="M5 3v4"/><path d="M19 17v4"/><path d="M3 5h4"/><path d="M17 19h4"/>',
        'plus-square': '<rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><line x1="12" y1="8" x2="12" y2="16"/><line x1="8" y1="12" x2="16" y2="12"/>',
        shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
        user: '<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
        settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
        logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/>',
        sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>',
        moon: '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>',
        monitor: '<rect x="2" y="3" width="20" height="14" rx="2" ry="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/>',
        heart: '<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/>',
        flame: '<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/>',
        zap: '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>',
        medal: '<path d="M7.21 15 2.66 7.14a2 2 0 0 1 .13-2.2L4.4 2.8A2 2 0 0 1 6 2h12a2 2 0 0 1 1.6.8l1.6 2.14a2 2 0 0 1 .14 2.2L16.79 15"/><path d="M11 12 5.12 2.2"/><path d="m13 12 5.88-9.8"/><path d="M8 7h8"/><circle cx="12" cy="17" r="5"/><path d="M12 18v-2h-.5"/>',
        check: '<polyline points="20 6 9 17 4 12"/>',
        x: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
        alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>',
        info: '<circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/>',
        search: '<circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>',
        eye: '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>',
        'arrow-up': '<line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/>',
        'arrow-left': '<line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/>',
        'arrow-right': '<line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/>',
        'chevron-down': '<polyline points="6 9 12 15 18 9"/>',
        'chevron-up': '<polyline points="18 15 12 9 6 15"/>',
        'chevrons-up-down': '<path d="m7 15 5 5 5-5"/><path d="m7 9 5-5 5 5"/>',
        edit: '<path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>',
        trash: '<polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
        lock: '<rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
        refresh: '<polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/>',
        external: '<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/>',
        filter: '<polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/>',
        flag: '<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/>',
        message: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
        bold: '<path d="M6 4h8a4 4 0 0 1 4 4 4 4 0 0 1-4 4H6z"/><path d="M6 12h9a4 4 0 0 1 4 4 4 4 0 0 1-4 4H6z"/>',
        italic: '<line x1="19" y1="4" x2="10" y2="4"/><line x1="14" y1="20" x2="5" y2="20"/><line x1="15" y1="4" x2="9" y2="20"/>',
        code: '<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>',
        list: '<line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/>',
        link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
        quote: '<path d="M3 21c3 0 7-1 7-8V5c0-1.25-.756-2.017-2-2H4c-1.25 0-2 .75-2 1.972V11c0 1.25.75 2 2 2 1 0 1 0 1 1v1c0 1-1 2-2 2s-1 .008-1 1.031V20c0 1 0 1 1 1z"/><path d="M15 21c3 0 7-1 7-8V5c0-1.25-.757-2.017-2-2h-4c-1.25 0-2 .75-2 1.972V11c0 1.25.75 2 2 2h.75c0 2.25.25 4-2.75 4v3c0 1 0 1 1 1z"/>',
        database: '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3"/><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/>',
        users: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
        sliders: '<line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/>',
        'bar-chart': '<line x1="12" y1="20" x2="12" y2="10"/><line x1="18" y1="20" x2="18" y2="4"/><line x1="6" y1="20" x2="6" y2="16"/>',
        clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
        award: '<circle cx="12" cy="8" r="7"/><polyline points="8.21 13.89 7 23 12 20 17 23 15.79 13.88"/>',
        star: '<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>',
        menu: '<line x1="4" y1="6" x2="20" y2="6"/><line x1="4" y1="12" x2="20" y2="12"/><line x1="4" y1="18" x2="20" y2="18"/>',
        minus: '<line x1="5" y1="12" x2="19" y2="12"/>',
        plus: '<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>',
    };

    function icon(name, { className = '', size = '', label = '' } = {}) {
        const key = String(name || '').trim();
        const body = ICONS[key];
        if (!body) return '';
        const classes = ['cq-icon'];
        if (size === 'sm') classes.push('cq-icon-sm');
        else if (size === 'lg') classes.push('cq-icon-lg');
        if (className && typeof className === 'string') {
            className
                .trim()
                .split(/\s+/)
                .filter(Boolean)
                .forEach((cls) => classes.push(cls));
        }
        let styleAttr = '';
        if (size && size !== 'sm' && size !== 'lg') {
            const dim = typeof size === 'number' ? `${size}px` : String(size).trim();
            if (/^[0-9.]+(px|rem|em|%)$/i.test(dim)) {
                styleAttr = ` style="width:${escapeHTML(dim)};height:${escapeHTML(dim)};"`;
            }
        }
        const a11yAttr = label
            ? ` role="img" aria-label="${escapeHTML(String(label))}"`
            : ' aria-hidden="true"';
        return `<span class="${escapeHTML(classes.join(' '))}"${styleAttr}${a11yAttr}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg></span>`;
    }

    function buildAuthUrl(base = '/login', nextPath = '') {
        const cleanBase = String(base || '/login').split(/[?#]/)[0].trim().replace(/\/+$/, '') || '/login';
        if (!nextPath || typeof nextPath !== 'string') return cleanBase;
        const trimmed = nextPath.trim();
        if (!trimmed || trimmed.startsWith('//') || trimmed.includes('\\') || /^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
            return cleanBase;
        }
        const pathOnly = trimmed.split(/[?#]/)[0];
        const normalized = pathOnly.startsWith('/') ? pathOnly : `/${pathOnly}`;
        if (
            normalized === '/' ||
            normalized === '/login' ||
            normalized === '/register' ||
            normalized.startsWith('/login/') ||
            normalized.startsWith('/register/')
        ) {
            return cleanBase;
        }
        const cleanSuffix = normalized
            .split('/')
            .filter(Boolean)
            .map((seg) => encodeURIComponent(seg))
            .join('/');
        return cleanSuffix ? `${cleanBase}/next/${cleanSuffix}` : cleanBase;
    }

    const SUPPORTED_LANGUAGES = ['Java', 'Python', 'C/C++', 'Web', 'JavaScript/TypeScript', 'SQL'];
    const TOPICS_BY_LANGUAGE = {
        Java: ['Fundamentals', 'Control Flow & Methods', 'OOP & Classes', 'Collections & Generics', 'Concurrency & Streams'],
        Python: ['Fundamentals', 'Data Structures', 'Functions & Modules', 'OOP & Decorators', 'Async & Generators'],
        'C/C++': ['Fundamentals', 'Pointers & Memory', 'Arrays & Strings', 'Structs & Classes', 'STL & Templates'],
        Web: ['Fundamentals', 'Semantic HTML', 'CSS Layout & Grid', 'DOM & Events', 'Accessibility & Performance'],
        'JavaScript/TypeScript': ['Fundamentals', 'Closures & Scope', 'Async & Promises', 'TypeScript Types', 'Modules & Patterns'],
        SQL: ['Fundamentals', 'Filtering & Sorting', 'Joins & Relations', 'Aggregations & Grouping', 'Subqueries & Indexing'],
    };

    const AVATAR_PRESETS = [
        { key: 'default_coder', glyph: '💻', label: 'Coder' },
        { key: 'wizard', glyph: '🧙', label: 'Wizard' },
        { key: 'astronaut', glyph: '👨‍🚀', label: 'Astronaut' },
        { key: 'ninja', glyph: '🥷', label: 'Ninja' },
        { key: 'robot', glyph: '🤖', label: 'Robot' },
        { key: 'scholar', glyph: '🎓', label: 'Scholar' },
        { key: 'architect', glyph: '🏛️', label: 'Architect' },
        { key: 'bug_hunter', glyph: '🐞', label: 'Bug Hunter' },
    ];

    const LANGUAGE_NPCS = [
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

    function pickLanguageNpc(npcs, language) {
        let list = Array.isArray(npcs) && npcs.length ? npcs : LANGUAGE_NPCS;
        let lang = language;
        if (typeof npcs === 'string' && !language) {
            lang = npcs;
            list = LANGUAGE_NPCS;
        }
        if (typeof lang === 'string' && lang.trim()) {
            const normalized = lang.trim().toLowerCase();
            const match = list.find((n) => String(n.language || '').toLowerCase() === normalized);
            if (match) return match;
            const fallbackMatch = LANGUAGE_NPCS.find((n) => n.language.toLowerCase() === normalized);
            if (fallbackMatch) return fallbackMatch;
        }
        return list[0] || LANGUAGE_NPCS[0];
    }

    const DEFAULT_HEART_REGEN_MS = 30 * 60 * 1000;
    const avatarGraphemeSegmenter =
        typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
            ? new Intl.Segmenter('en', { granularity: 'grapheme' })
            : null;
    let avatarErrorListenerBound = false;

    function ensureAvatarErrorFallback() {
        if (avatarErrorListenerBound) return;
        avatarErrorListenerBound = true;
        document.addEventListener(
            'error',
            (e) => {
                const img = e.target;
                if (!img || img.tagName !== 'IMG' || !img.classList.contains('cq-avatar-img')) return;
                const fallback = img.getAttribute('data-avatar-fallback') || '💻';
                const span = document.createElement('span');
                span.textContent = fallback;
                img.replaceWith(span);
            },
            true
        );
    }
    ensureAvatarErrorFallback();

    function isSingleEmoji(v) {
        if (typeof v !== 'string') return false;
        const trimmed = v.trim();
        if (!trimmed || trimmed.length > 64) return false;
        if (/[\s\u0000-\u001F\u007F]/.test(trimmed)) return false;
        const segments = avatarGraphemeSegmenter
            ? [...avatarGraphemeSegmenter.segment(trimmed)].map((s) => s.segment)
            : Array.from(trimmed);
        if (segments.length !== 1) return false;
        return /\p{Extended_Pictographic}/u.test(segments[0]);
    }

    function isAvatarImageUrl(v) {
        if (typeof v !== 'string') return false;
        const trimmed = v.trim();
        if (!trimmed || trimmed.length > 500) return false;
        if (/[\s\u0000-\u001F\u007F]/.test(trimmed)) return false;
        if (trimmed.startsWith('/npcs/')) {
            return trimmed.length > 6 && !trimmed.includes('..') && !trimmed.includes('\\');
        }
        try {
            const parsed = new URL(trimmed);
            return parsed.protocol === 'https:' && Boolean(parsed.hostname);
        } catch (_err) {
            return false;
        }
    }

    function validateAvatarInput(v) {
        if (typeof v !== 'string') {
            return { valid: false, value: null, kind: null, error: 'Avatar must be a string.' };
        }
        const trimmed = v.trim();
        if (!trimmed) {
            return { valid: false, value: null, kind: null, error: 'Avatar cannot be empty.' };
        }
        if (trimmed.length > 500) {
            return { valid: false, value: null, kind: null, error: 'Avatar must be at most 500 characters.' };
        }
        if (AVATAR_PRESETS.some((p) => p.key === trimmed)) {
            return { valid: true, value: trimmed, kind: 'preset', error: null };
        }
        if (isSingleEmoji(trimmed)) {
            return { valid: true, value: trimmed, kind: 'emoji', error: null };
        }
        if (isAvatarImageUrl(trimmed)) {
            return { valid: true, value: trimmed, kind: 'image', error: null };
        }
        return {
            valid: false,
            value: null,
            kind: null,
            error: 'Avatar must be a preset ID, a single emoji, or a valid https:// or /npcs/ image URL.',
        };
    }

    function getAvatarGlyph(avatar, displayName) {
        const preset = AVATAR_PRESETS.find((p) => p.key === avatar);
        if (preset) return preset.glyph;
        if (isSingleEmoji(avatar)) return avatar.trim();
        if (avatar && !isAvatarImageUrl(avatar) && !/^[a-z0-9_.-]+$/i.test(avatar)) return avatar;
        const ch = String(displayName || 'C').trim().charAt(0).toUpperCase();
        return ch || '💻';
    }

    function renderAvatarHtml(avatar, displayName, className = '') {
        if (isAvatarImageUrl(avatar)) {
            const fallback = getAvatarGlyph('', displayName);
            const extra = className ? ` ${String(className).trim()}` : '';
            const alt = displayName ? `${displayName} avatar` : 'User avatar';
            return `<img class="cq-avatar-img${escapeHTML(extra)}" src="${escapeHTML(String(avatar).trim())}" alt="${escapeHTML(alt)}" data-avatar-fallback="${escapeHTML(fallback)}" />`;
        }
        return escapeHTML(getAvatarGlyph(avatar, displayName));
    }

    function mountAvatar(el, avatar, displayName) {
        if (!el) return;
        el.innerHTML = renderAvatarHtml(avatar, displayName);
    }

    function getSystemTheme() {
        try {
            if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
                return 'dark';
            }
        } catch (_err) {
            // ignore matchMedia errors
        }
        return 'light';
    }

    function getThemePreference() {
        try {
            const stored = localStorage.getItem(THEME_KEY);
            if (stored === 'dark' || stored === 'light' || stored === 'system') {
                return stored;
            }
        } catch (_err) {
            // ignore storage errors
        }
        return 'system';
    }

    function resolveEffectiveTheme(pref) {
        if (pref === 'dark') return 'dark';
        if (pref === 'light') return 'light';
        return getSystemTheme();
    }

    function getSavedTheme() {
        return resolveEffectiveTheme(getThemePreference());
    }

    function syncThemeToggleButtons(effective) {
        document.querySelectorAll('[data-cq-theme-toggle]').forEach((btn) => {
            btn.innerHTML = icon(effective === 'dark' ? 'sun' : 'moon');
            btn.setAttribute('aria-label', effective === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');
            btn.setAttribute('data-cq-tooltip', effective === 'dark' ? 'Switch to light mode' : 'Switch to dark mode');
            btn.removeAttribute('title');
        });
    }

    function ensureSystemThemeListener() {
        if (systemThemeListenerBound || typeof window.matchMedia !== 'function') return;
        systemThemeListenerBound = true;
        try {
            const mq = window.matchMedia('(prefers-color-scheme: dark)');
            const handleChange = () => {
                if (getThemePreference() === 'system') {
                    const effective = getSystemTheme();
                    document.documentElement.setAttribute('data-theme', effective);
                    syncThemeToggleButtons(effective);
                    window.dispatchEvent(
                        new CustomEvent('cq:theme-changed', {
                            detail: { preference: 'system', effective },
                        })
                    );
                }
            };
            if (typeof mq.addEventListener === 'function') {
                mq.addEventListener('change', handleChange);
            } else if (typeof mq.addListener === 'function') {
                mq.addListener(handleChange);
            }
        } catch (_err) {
            // ignore matchMedia errors
        }
    }

    function applyTheme(pref) {
        const normalized = pref === 'dark' || pref === 'light' || pref === 'system' ? pref : 'system';
        const effective = resolveEffectiveTheme(normalized);
        document.documentElement.setAttribute('data-theme', effective);
        try {
            localStorage.setItem(THEME_KEY, normalized);
        } catch (_err) {
            // ignore storage errors
        }
        syncThemeToggleButtons(effective);
        ensureSystemThemeListener();
        return effective;
    }

    // Apply immediately on script execution to prevent FOUC
    applyTheme(getThemePreference());

    function cleanupLegacyLocalToken() {
        try {
            localStorage.removeItem(TOKEN_KEY);
        } catch (_err) {
            // ignore storage errors
        }
    }

    function decodeJwtPayload(token) {
        if (!token || typeof token !== 'string') return null;
        const parts = token.split('.');
        if (parts.length !== 3) return null;
        try {
            const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
            const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
            const binary = atob(padded);
            const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
            const json = new TextDecoder().decode(bytes);
            const payload = JSON.parse(json);
            return payload && typeof payload === 'object' ? payload : null;
        } catch (_err) {
            return null;
        }
    }

    function isJwtExpired(token) {
        const payload = decodeJwtPayload(token);
        if (!payload || typeof payload.exp !== 'number') return true;
        return payload.exp * 1000 <= Date.now() + 5000;
    }

    function saveOfflineSnapshot(user, hud) {
        if (!user || !user.username) return;
        try {
            const safeTheme =
                user.theme === 'dark' || user.theme === 'light' || user.theme === 'system' ? user.theme : 'system';
            const safeUser = {
                id: user.id || '',
                username: user.username,
                displayName: user.displayName || user.username,
                role: user.role || 'user',
                theme: safeTheme,
                avatar: user.avatar || 'default_coder',
                bio: user.bio || '',
                ...(user.emailVerified !== undefined ? { emailVerified: Boolean(user.emailVerified) } : {}),
                ...(user.eloRating !== undefined ? { eloRating: Number(user.eloRating) } : {}),
            };
            localStorage.setItem(
                OFFLINE_SNAPSHOT_KEY,
                JSON.stringify({
                    user: safeUser,
                    hud: hud || extractHud(safeUser),
                    cachedAt: Date.now(),
                })
            );
        } catch (_err) {
            // ignore storage errors
        }
    }

    function getOfflineSnapshot() {
        try {
            const raw = localStorage.getItem(OFFLINE_SNAPSHOT_KEY);
            if (!raw) return null;
            const parsed = JSON.parse(raw);
            if (!parsed || !parsed.user || !parsed.user.username) {
                localStorage.removeItem(OFFLINE_SNAPSHOT_KEY);
                return null;
            }
            const cachedAt = typeof parsed.cachedAt === 'number' ? parsed.cachedAt : 0;
            if (!cachedAt || Date.now() - cachedAt > OFFLINE_SNAPSHOT_TTL_MS) {
                localStorage.removeItem(OFFLINE_SNAPSHOT_KEY);
                return null;
            }
            return {
                user: parsed.user,
                hud: parsed.hud || extractHud(parsed.user),
                cachedAt,
            };
        } catch (_err) {
            return null;
        }
    }

    function clearOfflineSnapshot() {
        try {
            localStorage.removeItem(OFFLINE_SNAPSHOT_KEY);
        } catch (_err) {
            // ignore storage errors
        }
    }

    function showOfflineBanner(customMessage = '') {
        if (offlineBannerDismissed) return;
        offlineBannerPending = true;
        if (!document.body) return;

        const msg = customMessage || OFFLINE_BANNER_MESSAGE;
        let banner = document.getElementById('cq-offline-banner');
        if (!banner) {
            banner = document.createElement('div');
            banner.id = 'cq-offline-banner';
            banner.className = 'cq-offline-banner cq-alert cq-alert-warn';
            banner.setAttribute('role', 'status');

            const textSpan = document.createElement('span');
            textSpan.className = 'cq-offline-banner-text';
            textSpan.textContent = msg;

            const closeBtn = document.createElement('button');
            closeBtn.type = 'button';
            closeBtn.className = 'cq-btn cq-btn-ghost cq-btn-sm';
            closeBtn.setAttribute('aria-label', 'Dismiss connection notice');
            closeBtn.innerHTML = icon('x', { size: 'sm' });
            closeBtn.addEventListener('click', () => {
                offlineBannerDismissed = true;
                offlineBannerPending = false;
                banner.remove();
            });

            banner.appendChild(textSpan);
            banner.appendChild(closeBtn);

            const navbar = document.getElementById('cq-navbar');
            if (navbar && navbar.parentNode) {
                navbar.parentNode.insertBefore(banner, navbar.nextSibling);
            } else {
                document.body.prepend(banner);
            }
        } else {
            const textSpan = banner.querySelector('.cq-offline-banner-text');
            if (textSpan) textSpan.textContent = msg;
            banner.classList.remove('hidden');
            banner.hidden = false;
        }
    }

    function clearAuth() {
        try {
            sessionStorage.removeItem(TOKEN_KEY);
            sessionStorage.removeItem(SESSION_USER_KEY);
            sessionStorage.removeItem(AUTH_CHECKED_KEY);
            sessionStorage.removeItem(AUTH_CHECKED_AT_KEY);
        } catch (_err) {
            // ignore storage errors
        }
        clearOfflineSnapshot();
        cleanupLegacyLocalToken();
    }

    function getToken() {
        try {
            const token = sessionStorage.getItem(TOKEN_KEY) || '';
            if (!token) return '';
            if (isJwtExpired(token)) {
                clearAuth();
                return '';
            }
            return token;
        } catch (_err) {
            return '';
        }
    }

    function setToken(token) {
        cleanupLegacyLocalToken();
        try {
            if (token && !isJwtExpired(String(token))) {
                sessionStorage.setItem(TOKEN_KEY, String(token));
            } else {
                sessionStorage.removeItem(TOKEN_KEY);
            }
        } catch (_err) {
            // ignore storage errors
        }
    }

    function clearToken() {
        clearAuth();
    }

    function extractHud(payload) {
        const src = payload || {};
        return {
            xp: Number(src.xp || 0),
            weeklyXp: Number(src.weeklyXp || 0),
            rankTitle: src.rankTitle || 'Apprentice Coder',
            hearts: src.hearts ?? 5,
            maxHearts: src.maxHearts ?? 5,
            heartsUpdatedAt: src.heartsUpdatedAt || null,
            nextHeartAt: src.nextHeartAt || null,
            heartRegenMs: Number(src.heartRegenMs || DEFAULT_HEART_REGEN_MS),
            streakCount: Number(src.streakCount || 0),
            longestStreak: Number(src.longestStreak || 0),
        };
    }

    function setAuthSession(token, userPayload) {
        cleanupLegacyLocalToken();
        if (!userPayload || !userPayload.username) {
            clearAuth();
            return null;
        }

        let tokenExp = null;
        let expiresAt = Date.now() + COOKIE_SESSION_TTL_MS;
        let resolvedId = String(userPayload.id || userPayload._id || '');

        if (token) {
            const jwt = decodeJwtPayload(String(token));
            if (!jwt || isJwtExpired(String(token))) {
                clearAuth();
                return null;
            }
            if (resolvedId && jwt.id && resolvedId !== String(jwt.id)) {
                clearAuth();
                return null;
            }
            if (!resolvedId && jwt.id) {
                resolvedId = String(jwt.id);
            }
            tokenExp = jwt.exp;
            expiresAt = jwt.exp * 1000;
        }

        const user = {
            id: resolvedId,
            username: userPayload.username,
            displayName: userPayload.displayName || userPayload.username,
            role: userPayload.role || 'user',
            theme:
                userPayload.theme === 'dark' || userPayload.theme === 'light' || userPayload.theme === 'system'
                    ? userPayload.theme
                    : 'system',
            avatar: userPayload.avatar || 'default_coder',
            bio: userPayload.bio || '',
            ...(userPayload.emailVerified !== undefined
                ? { emailVerified: Boolean(userPayload.emailVerified) }
                : {}),
            ...(userPayload.eloRating !== undefined
                ? { eloRating: Number(userPayload.eloRating) }
                : {}),
        };
        const hud = extractHud(userPayload.hud && typeof userPayload.hud === 'object' ? { ...userPayload, ...userPayload.hud } : userPayload);
        const cachedAt = Date.now();

        try {
            if (token) {
                sessionStorage.setItem(TOKEN_KEY, String(token));
            } else {
                sessionStorage.removeItem(TOKEN_KEY);
            }
            sessionStorage.removeItem(AUTH_CHECKED_KEY);
            sessionStorage.removeItem(AUTH_CHECKED_AT_KEY);
            sessionStorage.setItem(
                SESSION_USER_KEY,
                JSON.stringify({ user, hud, tokenExp, expiresAt, cachedAt })
            );
        } catch (_err) {
            // ignore storage errors
        }
        saveOfflineSnapshot(user, hud);

        return { user, hud };
    }

    function getCachedSession() {
        let token = '';
        let jwt = null;
        try {
            token = sessionStorage.getItem(TOKEN_KEY) || '';
        } catch (_err) {
            token = '';
        }

        if (token) {
            jwt = decodeJwtPayload(token);
            if (!jwt || isJwtExpired(token)) {
                clearAuth();
                return null;
            }
        }

        let raw = null;
        try {
            raw = sessionStorage.getItem(SESSION_USER_KEY);
        } catch (_err) {
            raw = null;
        }
        if (!raw) return null;

        try {
            const parsed = JSON.parse(raw);
            if (!parsed || !parsed.user || !parsed.user.username) {
                sessionStorage.removeItem(SESSION_USER_KEY);
                return null;
            }
            if (typeof parsed.expiresAt !== 'number' || parsed.expiresAt <= Date.now()) {
                sessionStorage.removeItem(SESSION_USER_KEY);
                return null;
            }
            if (token && jwt) {
                if (!parsed.user.id || String(parsed.user.id) !== String(jwt.id)) {
                    clearAuth();
                    return null;
                }
                if (typeof parsed.tokenExp === 'number' && parsed.tokenExp * 1000 <= Date.now() + 5000) {
                    clearAuth();
                    return null;
                }
            }
            return {
                user: parsed.user,
                hud: parsed.hud || extractHud(parsed.user),
                tokenExp: parsed.tokenExp || null,
                expiresAt: parsed.expiresAt,
                cachedAt: typeof parsed.cachedAt === 'number' ? parsed.cachedAt : 0,
            };
        } catch (_err) {
            try {
                sessionStorage.removeItem(SESSION_USER_KEY);
            } catch (_ignore) {
                // ignore
            }
            return null;
        }
    }

    function getCachedUser() {
        return getCachedSession()?.user || null;
    }

    function updateCachedUser(patch) {
        if (!patch || typeof patch !== 'object') return null;
        const cached = getCachedSession();
        if (!cached) return null;

        const userKeys = ['username', 'displayName', 'role', 'theme', 'avatar', 'bio', 'emailVerified', 'eloRating'];
        const hudKeys = [
            'xp',
            'weeklyXp',
            'rankTitle',
            'hearts',
            'maxHearts',
            'heartsUpdatedAt',
            'nextHeartAt',
            'heartRegenMs',
            'streakCount',
            'longestStreak',
        ];

        const nextUser = { ...cached.user };
        const nextHud = { ...cached.hud };

        userKeys.forEach((key) => {
            if (patch[key] !== undefined) nextUser[key] = patch[key];
        });
        hudKeys.forEach((key) => {
            if (patch[key] !== undefined) nextHud[key] = patch[key];
        });

        try {
            sessionStorage.setItem(
                SESSION_USER_KEY,
                JSON.stringify({
                    user: nextUser,
                    hud: nextHud,
                    tokenExp: cached.tokenExp,
                    expiresAt: cached.expiresAt,
                    cachedAt: cached.cachedAt,
                })
            );
        } catch (_err) {
            // ignore storage errors
        }
        saveOfflineSnapshot(nextUser, nextHud);

        if (patch.avatar !== undefined || patch.displayName !== undefined || patch.username !== undefined) {
            const navAvatarEl = document.getElementById('cq-nav-user-avatar');
            if (navAvatarEl) {
                mountAvatar(navAvatarEl, nextUser.avatar, nextUser.displayName || nextUser.username);
            }
            const navHandleEl = document.getElementById('cq-nav-user-handle');
            if (navHandleEl && patch.username !== undefined) {
                navHandleEl.textContent = `@${nextUser.username}`;
            }
            const navNameEl =
                document.getElementById('cq-nav-user-name') ||
                document.querySelector('.cq-nav-dropdown-meta strong');
            if (navNameEl && (patch.displayName !== undefined || patch.username !== undefined)) {
                navNameEl.textContent = nextUser.displayName || nextUser.username;
            }
        }

        return { user: nextUser, hud: nextHud };
    }

    function escapeHTML(str) {
        if (str === null || str === undefined) return '';
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function formatDate(iso) {
        if (!iso) return '';
        const date = new Date(iso);
        if (Number.isNaN(date.getTime())) return '';
        try {
            return new Intl.DateTimeFormat('en-US', {
                month: 'short',
                day: 'numeric',
                year: 'numeric',
            }).format(date);
        } catch (_err) {
            return date.toISOString().slice(0, 10);
        }
    }

    function getToastContainer() {
        let container = document.getElementById('cq-toast-container');
        if (!container) {
            container = document.createElement('div');
            container.id = 'cq-toast-container';
            container.className = 'cq-toast-container';
            container.setAttribute('aria-live', 'polite');
            document.body.appendChild(container);
        }
        return container;
    }

    function toast(message, type = 'info', duration = 3200) {
        const container = getToastContainer();
        const msgText = String(message ?? '').trim();
        if (!msgText) return;
        const normalizedType = ['success', 'warn', 'error', 'danger', 'info'].includes(type) ? type : 'info';
        const timeout = typeof duration === 'number' && duration > 0 ? duration : 3200;

        const existing = Array.from(container.children).find(
            (el) => !el.dataset.dismissing && el.dataset.toastMsg === msgText
        );
        if (existing) {
            existing.className = `cq-toast cq-toast-${normalizedType}`;
            if (typeof existing._resetTimer === 'function') {
                existing._resetTimer(timeout);
            }
            return;
        }

        while (container.children.length >= 3) {
            const oldest = container.firstElementChild;
            if (!oldest) break;
            if (oldest._timerId) clearTimeout(oldest._timerId);
            oldest.remove();
        }

        const item = document.createElement('div');
        item.className = `cq-toast cq-toast-${normalizedType}`;
        item.dataset.toastMsg = msgText;

        const textSpan = document.createElement('span');
        textSpan.textContent = msgText;

        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'cq-toast-close';
        closeBtn.setAttribute('aria-label', 'Dismiss notification');
        closeBtn.innerHTML = icon('x', { size: 'sm' });

        item.appendChild(textSpan);
        item.appendChild(closeBtn);
        container.appendChild(item);

        function dismiss() {
            if (item.dataset.dismissing === '1') return;
            item.dataset.dismissing = '1';
            if (item._timerId) {
                clearTimeout(item._timerId);
                item._timerId = null;
            }
            item.style.opacity = '0';
            item.style.transform = 'translateY(8px)';
            item.style.transition = 'opacity 0.18s ease, transform 0.18s ease';
            setTimeout(() => item.remove(), 200);
        }

        item._resetTimer = (dur) => {
            if (item._timerId) clearTimeout(item._timerId);
            item._timerId = setTimeout(dismiss, dur);
        };

        closeBtn.addEventListener('click', dismiss);
        item._resetTimer(timeout);
    }

    function highlightCode(rootEl) {
        try {
            if (window.Prism && typeof window.Prism.highlightAllUnder === 'function') {
                window.Prism.highlightAllUnder(rootEl || document);
            }
        } catch (_err) {
            // ignore Prism highlighting failures
        }
    }

    function enhanceFillBlankBlocks(rootEl, blankLength) {
        if (!rootEl || typeof document === 'undefined') return;
        const hasKnownLen = Number.isInteger(blankLength) && blankLength >= 1;

        const walker = document.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT);
        const textNodes = [];
        let cur = walker.nextNode();
        while (cur) {
            const parent = cur.parentElement;
            if (parent && !parent.closest('script, style, .cq-blank-block')) {
                if (cur.nodeValue && (cur.nodeValue.includes('_') || /\[blank\]/i.test(cur.nodeValue))) {
                    textNodes.push(cur);
                }
            }
            cur = walker.nextNode();
        }
        if (!textNodes.length) return;

        let activePattern = null;
        if (hasKnownLen) {
            const exactPattern =
                blankLength === 1
                    ? /(?<![a-zA-Z0-9_])_(?![a-zA-Z0-9_])|(?<![a-zA-Z0-9_])_(?=[a-zA-Z0-9])|(?<=[a-zA-Z0-9])_(?![a-zA-Z0-9_])/g
                    : new RegExp(`(?<!_)_{${blankLength}}(?!_)`, 'g');
            const hasExact = textNodes.some((node) => {
                exactPattern.lastIndex = 0;
                return exactPattern.test(node.nodeValue);
            });
            activePattern = hasExact ? exactPattern : /(?<!_)_{3,}(?!_)|\[blank\]/gi;
        } else {
            activePattern = /(?<!_)_{2,}(?!_)|\[blank\]/gi;
        }

        textNodes.forEach((node) => {
            const text = node.nodeValue;
            activePattern.lastIndex = 0;
            let match = activePattern.exec(text);
            if (!match) return;

            const frag = document.createDocumentFragment();
            let lastIdx = 0;
            while (match) {
                if (match.index > lastIdx) {
                    frag.appendChild(document.createTextNode(text.slice(lastIdx, match.index)));
                }
                const len = hasKnownLen ? blankLength : match[0].length;
                const span = document.createElement('span');
                span.className = 'cq-blank-block';
                span.style.setProperty('--cq-blank-len', String(len));
                span.setAttribute('aria-label', `blank of ${len} character${len === 1 ? '' : 's'}`);
                span.textContent = '_'.repeat(len);
                frag.appendChild(span);

                lastIdx = match.index + match[0].length;
                match = activePattern.exec(text);
            }
            if (lastIdx < text.length) {
                frag.appendChild(document.createTextNode(text.slice(lastIdx)));
            }
            if (node.parentNode) {
                node.parentNode.replaceChild(frag, node);
            }
        });
    }

    function prismLang(language) {
        const map = {
            Java: 'java',
            Python: 'python',
            'C/C++': 'cpp',
            Web: 'markup',
            'JavaScript/TypeScript': 'typescript',
            JavaScript: 'javascript',
            TypeScript: 'typescript',
            SQL: 'sql',
            General: 'javascript',
        };
        return map[language] || 'javascript';
    }

    async function api(url, options = {}) {
        const opts = { ...options };
        const headers = new Headers(opts.headers || {});
        const token = getToken();

        if (token && !headers.has('Authorization')) {
            headers.set('Authorization', `Bearer ${token}`);
        }

        const isPlainObjectBody =
            opts.body !== undefined &&
            opts.body !== null &&
            typeof opts.body === 'object' &&
            !(opts.body instanceof FormData) &&
            !(opts.body instanceof URLSearchParams) &&
            !(opts.body instanceof Blob);

        if (isPlainObjectBody) {
            if (!headers.has('Content-Type')) {
                headers.set('Content-Type', 'application/json');
            }
            opts.body = JSON.stringify(opts.body);
        }

        opts.headers = headers;
        opts.credentials = opts.credentials || 'include';

        let res;
        try {
            res = await fetch(url, opts);
        } catch (networkErr) {
            if (typeof url === 'string' && url.includes('/api/auth/me')) {
                showOfflineBanner();
            }
            throw networkErr;
        }

        const contentType = res.headers.get('content-type') || '';
        let data = null;

        if (contentType.includes('application/json')) {
            try {
                data = await res.json();
            } catch (_err) {
                data = null;
            }
        } else {
            const text = await res.text();
            try {
                data = text ? JSON.parse(text) : {};
            } catch (_err) {
                data = { message: text };
            }
        }

        if (!res.ok) {
            if (res.status === 401) {
                clearAuth();
            } else if (res.status >= 500 && typeof url === 'string' && url.includes('/api/auth/me')) {
                showOfflineBanner();
            }
            const message = (data && (data.message || data.error)) || `Request failed (${res.status})`;
            const err = new Error(message);
            err.status = res.status;
            err.data = data;
            throw err;
        }

        if (data && typeof data === 'object' && (data.degraded === true || data._cachedOffline === true)) {
            showOfflineBanner();
        }

        return data;
    }

    async function logout() {
        try {
            await api('/api/auth/logout', { method: 'POST' });
        } catch (_err) {
            // proceed with client logout even if network fails
        }
        clearAuth();
        window.location.href = '/';
    }

    let currentHudState = null;
    let heartTickerInterval = null;

    function parseTimeMs(val) {
        if (typeof val === 'number' && Number.isFinite(val)) return val;
        if (val instanceof Date) {
            const t = val.getTime();
            return Number.isFinite(t) ? t : null;
        }
        if (typeof val === 'string' && val.trim()) {
            const t = Date.parse(val);
            return Number.isFinite(t) ? t : null;
        }
        return null;
    }

    function getEffectiveHeartsSnapshot(hud, nowMs = Date.now()) {
        const src = hud || {};
        const maxHearts = Number.isFinite(Number(src.maxHearts)) && Number(src.maxHearts) > 0
            ? Number(src.maxHearts)
            : 5;
        const regenMs = Number.isFinite(Number(src.heartRegenMs)) && Number(src.heartRegenMs) > 0
            ? Number(src.heartRegenMs)
            : DEFAULT_HEART_REGEN_MS;
        let hearts = Number.isFinite(Number(src.hearts)) ? Math.max(0, Number(src.hearts)) : maxHearts;

        if (hearts >= maxHearts) {
            return {
                hearts: maxHearts,
                maxHearts,
                heartRegenMs: regenMs,
                heartsUpdatedAt: src.heartsUpdatedAt || null,
                nextHeartAt: null,
                nextHeartAtMs: null,
                remainingMs: 0,
            };
        }

        let updatedAtMs = parseTimeMs(src.heartsUpdatedAt);
        if (updatedAtMs === null) {
            const directNextMs = parseTimeMs(src.nextHeartAt);
            updatedAtMs = directNextMs !== null ? directNextMs - regenMs : nowMs;
        }

        const elapsedMs = Math.max(0, nowMs - updatedAtMs);
        const gained = Math.floor(elapsedMs / regenMs);
        hearts = Math.min(maxHearts, hearts + gained);

        if (hearts >= maxHearts) {
            return {
                hearts: maxHearts,
                maxHearts,
                heartRegenMs: regenMs,
                heartsUpdatedAt: new Date(nowMs).toISOString(),
                nextHeartAt: null,
                nextHeartAtMs: null,
                remainingMs: 0,
            };
        }

        const effectiveUpdatedAtMs = updatedAtMs + gained * regenMs;
        const nextHeartAtMs = effectiveUpdatedAtMs + regenMs;
        return {
            hearts,
            maxHearts,
            heartRegenMs: regenMs,
            heartsUpdatedAt: new Date(effectiveUpdatedAtMs).toISOString(),
            nextHeartAt: new Date(nextHeartAtMs).toISOString(),
            nextHeartAtMs,
            remainingMs: Math.max(0, nextHeartAtMs - nowMs),
        };
    }

    function formatHeartCountdown(ms) {
        const totalSec = Math.max(0, Math.ceil(Number(ms || 0) / 1000));
        const mins = Math.floor(totalSec / 60);
        const secs = totalSec % 60;
        return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    }

    function renderHudElements(hud, snap) {
        const heartsEl = document.getElementById('cq-hud-hearts');
        const timerEl = document.getElementById('cq-hud-heart-timer');
        const streakEl = document.getElementById('cq-hud-streak');
        const xpEl = document.getElementById('cq-hud-xp');

        if (heartsEl && snap) {
            heartsEl.textContent = `${snap.hearts}/${snap.maxHearts}`;
        }
        if (timerEl && snap) {
            if (snap.hearts < snap.maxHearts && snap.nextHeartAtMs) {
                timerEl.hidden = false;
                timerEl.textContent = formatHeartCountdown(snap.remainingMs);
            } else {
                timerEl.hidden = true;
                timerEl.textContent = '';
            }
        }
        if (streakEl && hud && hud.streakCount !== undefined) {
            streakEl.textContent = String(hud.streakCount || 0);
        }
        if (xpEl && hud && hud.xp !== undefined) {
            xpEl.textContent = `${hud.xp || 0} XP`;
        }
    }

    function tickHeartTimer() {
        if (!currentHudState) {
            const cached = getCachedSession();
            if (cached && cached.hud) currentHudState = cached.hud;
        }
        if (!currentHudState) return;
        const prevHearts = Number(currentHudState.hearts ?? 5);
        const snap = getEffectiveHeartsSnapshot(currentHudState);
        renderHudElements(currentHudState, snap);

        if (snap.hearts !== prevHearts) {
            const nextHud = {
                ...currentHudState,
                hearts: snap.hearts,
                maxHearts: snap.maxHearts,
                heartsUpdatedAt: snap.heartsUpdatedAt,
                nextHeartAt: snap.nextHeartAt,
                heartRegenMs: snap.heartRegenMs,
            };
            currentHudState = nextHud;
            updateCachedUser(nextHud);
            window.dispatchEvent(new CustomEvent('cq:hud-updated', { detail: nextHud }));
        }

        if (snap.hearts >= snap.maxHearts && heartTickerInterval) {
            clearInterval(heartTickerInterval);
            heartTickerInterval = null;
        }
    }

    function startHeartTicker() {
        if (heartTickerInterval) {
            clearInterval(heartTickerInterval);
            heartTickerInterval = null;
        }
        if (!currentHudState) {
            const cached = getCachedSession();
            if (cached && cached.hud) currentHudState = cached.hud;
        }
        if (!currentHudState) return;
        const snap = getEffectiveHeartsSnapshot(currentHudState);
        renderHudElements(currentHudState, snap);
        if (snap.hearts < snap.maxHearts) {
            heartTickerInterval = setInterval(tickHeartTimer, 1000);
        }
    }

    function updateHud(hud) {
        if (!hud) return;
        const cached = getCachedSession();
        const baseHud = currentHudState || (cached && cached.hud) || {};
        const merged = { ...baseHud, ...hud };
        const snap = getEffectiveHeartsSnapshot(merged);
        const nextHud = {
            ...merged,
            hearts: snap.hearts,
            maxHearts: snap.maxHearts,
            heartsUpdatedAt: snap.heartsUpdatedAt,
            nextHeartAt: snap.nextHeartAt,
            heartRegenMs: snap.heartRegenMs,
        };
        currentHudState = nextHud;
        renderHudElements(nextHud, snap);
        updateCachedUser(nextHud);
        window.dispatchEvent(new CustomEvent('cq:hud-updated', { detail: nextHud }));
        startHeartTicker();
    }

    // =========================================================
    // Custom Form Components (Single Source of Truth)
    // =========================================================

    const CHEVRON_SVG =
        '<svg width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 7.5l5 5 5-5"/></svg>';
    const SEARCH_SVG =
        '<svg width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9" cy="9" r="6"/><path d="M13.5 13.5L17.5 17.5"/></svg>';

    let globalDropdownHandlersBound = false;
    let fieldObserverStarted = false;

    function clampMenuToViewport(menu) {
        if (!menu || menu.hidden) return;
        menu.style.left = '';
        menu.style.right = '';
        const margin = 12;
        const vw = window.innerWidth || document.documentElement.clientWidth;
        if (!vw) return;
        const rect = menu.getBoundingClientRect();
        let delta = 0;
        if (rect.right > vw - margin) {
            delta = (vw - margin) - rect.right;
        }
        if (rect.left + delta < margin) {
            delta += margin - (rect.left + delta);
        }
        if (Math.abs(delta) >= 0.5) {
            const computed = window.getComputedStyle(menu);
            if (computed.right !== 'auto' && computed.left === 'auto') {
                const curRight = parseFloat(computed.right) || 0;
                menu.style.right = `${Math.round(curRight - delta)}px`;
                menu.style.left = 'auto';
            } else {
                const curLeft = parseFloat(computed.left) || 0;
                menu.style.left = `${Math.round(curLeft + delta)}px`;
            }
        }
    }

    function closeAllDropdowns(exceptWrapper = null) {
        document.querySelectorAll('.cq-cselect.is-open').forEach((wrap) => {
            if (wrap === exceptWrapper) return;
            wrap.classList.remove('is-open', 'is-up');
            const trigger = wrap.querySelector('.cq-cselect-trigger');
            const menu = wrap.querySelector('.cq-cselect-menu');
            if (trigger) trigger.setAttribute('aria-expanded', 'false');
            if (menu) {
                menu.hidden = true;
                menu.style.left = '';
                menu.style.right = '';
            }
        });
        document.querySelectorAll('.cq-combobox.is-open').forEach((wrap) => {
            if (wrap === exceptWrapper) return;
            wrap.classList.remove('is-open', 'is-up');
            const input = wrap.querySelector('input');
            const menu = wrap.querySelector('.cq-combobox-menu');
            if (input) input.setAttribute('aria-expanded', 'false');
            if (menu) {
                menu.hidden = true;
                menu.style.left = '';
                menu.style.right = '';
            }
        });
        document.querySelectorAll('.cq-nav-dropdown.is-open').forEach((wrap) => {
            if (wrap === exceptWrapper) return;
            wrap.classList.remove('is-open');
            const trigger = wrap.querySelector('.cq-nav-dropdown-trigger');
            const menu = wrap.querySelector('.cq-nav-dropdown-menu');
            if (trigger) trigger.setAttribute('aria-expanded', 'false');
            if (menu) {
                menu.hidden = true;
                menu.style.left = '';
                menu.style.right = '';
            }
        });
    }

    function ensureGlobalDropdownHandlers() {
        if (globalDropdownHandlersBound) return;
        globalDropdownHandlersBound = true;

        document.addEventListener('pointerdown', (e) => {
            const target = e.target;
            if (!target || typeof target.closest !== 'function') {
                closeAllDropdowns(null);
                return;
            }
            const activeWrap = target.closest('.cq-cselect, .cq-combobox, .cq-nav-dropdown');
            closeAllDropdowns(activeWrap || null);
        });

        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                const activeEl = document.activeElement;
                const openNavDropdown = document.querySelector('.cq-nav-dropdown.is-open');
                const navTriggerToFocus =
                    openNavDropdown &&
                    activeEl &&
                    openNavDropdown.contains(activeEl)
                        ? openNavDropdown.querySelector('.cq-nav-dropdown-trigger')
                        : null;
                closeAllDropdowns(null);
                if (navTriggerToFocus && typeof navTriggerToFocus.focus === 'function') {
                    navTriggerToFocus.focus();
                }
            }
        });

        window.addEventListener('resize', () => {
            document
                .querySelectorAll('.cq-cselect.is-open .cq-cselect-menu, .cq-combobox.is-open .cq-combobox-menu, .cq-nav-dropdown.is-open .cq-nav-dropdown-menu')
                .forEach((menu) => clampMenuToViewport(menu));
        });
    }

    function applyDropdownDirection(wrapper, menu) {
        wrapper.classList.remove('is-up');
        const rect = wrapper.getBoundingClientRect();
        const menuHeight = Math.min(260, menu.scrollHeight || 220);
        const spaceBelow = window.innerHeight - rect.bottom;
        const spaceAbove = rect.top;
        if (spaceBelow < menuHeight + 12 && spaceAbove > spaceBelow) {
            wrapper.classList.add('is-up');
        }
        clampMenuToViewport(menu);
    }

    function enhanceSelect(select) {
        if (!select || select.dataset.cqEnhanced === '1') return;
        if (select.closest('.cq-cselect')) return;

        select.dataset.cqEnhanced = '1';
        ensureGlobalDropdownHandlers();

        const wrapper = document.createElement('div');
        wrapper.className = 'cq-cselect';

        // Preserve key layout sizing hints from original <select>
        if (select.style.maxWidth) wrapper.style.maxWidth = select.style.maxWidth;
        if (select.style.marginBottom) {
            wrapper.style.marginBottom = select.style.marginBottom;
            select.style.marginBottom = '';
        }
        if (select.style.width === 'auto') {
            wrapper.style.width = 'auto';
            wrapper.style.minWidth = '170px';
        }

        const trigger = document.createElement('button');
        trigger.type = 'button';
        trigger.className = 'cq-cselect-trigger';
        trigger.setAttribute('aria-haspopup', 'listbox');
        trigger.setAttribute('aria-expanded', 'false');
        if (select.id) {
            const escId =
                typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
                    ? CSS.escape(select.id)
                    : select.id.replace(/([^\w-])/g, '\\$1');
            const label = document.querySelector(`label[for="${escId}"]`);
            if (label) {
                if (!label.id) {
                    label.id = `${select.id}-label`;
                }
                trigger.setAttribute('aria-labelledby', label.id);
                label.addEventListener('click', (e) => {
                    e.preventDefault();
                    trigger.focus();
                });
            }
        }
        if (!trigger.hasAttribute('aria-labelledby')) {
            if (select.getAttribute('aria-labelledby')) {
                trigger.setAttribute('aria-labelledby', select.getAttribute('aria-labelledby'));
            } else if (select.getAttribute('aria-label')) {
                trigger.setAttribute('aria-label', select.getAttribute('aria-label'));
            }
        }

        const valueSpan = document.createElement('span');
        valueSpan.className = 'cq-cselect-value';

        const chevronSpan = document.createElement('span');
        chevronSpan.className = 'cq-cselect-chevron';
        chevronSpan.innerHTML = CHEVRON_SVG;

        trigger.appendChild(valueSpan);
        trigger.appendChild(chevronSpan);

        const menu = document.createElement('div');
        menu.className = 'cq-cselect-menu';
        menu.setAttribute('role', 'listbox');
        dropdownIdCounter += 1;
        menu.id = `cq-cselect-menu-${dropdownIdCounter}`;
        menu.hidden = true;
        trigger.setAttribute('aria-controls', menu.id);

        select.parentNode.insertBefore(wrapper, select);
        wrapper.appendChild(select);
        wrapper.appendChild(trigger);
        wrapper.appendChild(menu);

        select.classList.add('cq-sr-select');
        select.tabIndex = -1;
        select.setAttribute('aria-hidden', 'true');

        let activeIndex = -1;
        let typeaheadBuffer = '';
        let typeaheadTimer = null;

        function getOptionButtons() {
            return Array.from(menu.querySelectorAll('.cq-cselect-option'));
        }

        function setActiveIndex(idx) {
            const btns = getOptionButtons();
            btns.forEach((b) => b.classList.remove('is-active'));
            if (idx >= 0 && idx < btns.length && !btns[idx].disabled) {
                activeIndex = idx;
                btns[idx].classList.add('is-active');
                if (btns[idx].id) {
                    trigger.setAttribute('aria-activedescendant', btns[idx].id);
                }
                btns[idx].scrollIntoView({ block: 'nearest' });
            } else {
                activeIndex = -1;
                trigger.removeAttribute('aria-activedescendant');
            }
        }

        function syncDisplay() {
            const opts = Array.from(select.options);
            const selectedOpt = opts[select.selectedIndex] || opts.find((o) => o.value === select.value) || opts[0];
            valueSpan.textContent = selectedOpt ? selectedOpt.textContent : '';
            trigger.disabled = Boolean(select.disabled);

            const btns = getOptionButtons();
            btns.forEach((btn, idx) => {
                const isSel = selectedOpt ? btn.dataset.value === selectedOpt.value && idx === select.selectedIndex : false;
                btn.classList.toggle('is-selected', isSel);
                btn.setAttribute('aria-selected', isSel ? 'true' : 'false');
                const check = btn.querySelector('.cq-cselect-check');
                if (check) check.innerHTML = isSel ? icon('check', { size: 'sm' }) : '';
            });
        }

        function closeMenu(focusTrigger = false) {
            wrapper.classList.remove('is-open', 'is-up');
            trigger.setAttribute('aria-expanded', 'false');
            trigger.removeAttribute('aria-activedescendant');
            menu.hidden = true;
            activeIndex = -1;
            if (focusTrigger) trigger.focus();
        }

        function openMenu() {
            if (select.disabled) return;
            closeAllDropdowns(wrapper);
            wrapper.classList.add('is-open');
            trigger.setAttribute('aria-expanded', 'true');
            menu.hidden = false;
            applyDropdownDirection(wrapper, menu);

            const btns = getOptionButtons();
            const selIdx = Math.max(0, select.selectedIndex);
            const targetIdx = btns[selIdx] && !btns[selIdx].disabled ? selIdx : btns.findIndex((b) => !b.disabled);
            setActiveIndex(targetIdx);
        }

        function selectOptionByIndex(idx) {
            const btns = getOptionButtons();
            const btn = btns[idx];
            if (!btn || btn.disabled) return;
            const changed = select.selectedIndex !== idx || select.value !== btn.dataset.value;
            select.selectedIndex = idx;
            syncDisplay();
            closeMenu(true);
            if (changed) {
                select.dispatchEvent(new Event('change', { bubbles: true }));
            }
        }

        function buildOptions() {
            menu.innerHTML = '';
            Array.from(select.options).forEach((opt, idx) => {
                const optBtn = document.createElement('button');
                optBtn.type = 'button';
                optBtn.className = 'cq-cselect-option';
                optBtn.setAttribute('role', 'option');
                optBtn.id = `${menu.id}-opt-${idx}`;
                optBtn.dataset.value = opt.value;
                optBtn.disabled = Boolean(opt.disabled);

                const labelSpan = document.createElement('span');
                labelSpan.textContent = opt.textContent || opt.label || '';

                const checkSpan = document.createElement('span');
                checkSpan.className = 'cq-cselect-check';
                checkSpan.setAttribute('aria-hidden', 'true');

                optBtn.appendChild(labelSpan);
                optBtn.appendChild(checkSpan);

                optBtn.addEventListener('mouseenter', () => setActiveIndex(idx));
                optBtn.addEventListener('click', (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    selectOptionByIndex(idx);
                });

                menu.appendChild(optBtn);
            });
            syncDisplay();
        }

        function moveActive(step) {
            const btns = getOptionButtons();
            if (!btns.length) return;
            let next = activeIndex;
            for (let i = 0; i < btns.length; i += 1) {
                next = (next + step + btns.length) % btns.length;
                if (!btns[next].disabled) {
                    setActiveIndex(next);
                    return;
                }
            }
        }

        trigger.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (wrapper.classList.contains('is-open')) {
                closeMenu(false);
            } else {
                openMenu();
            }
        });

        trigger.addEventListener('keydown', (e) => {
            const isOpen = wrapper.classList.contains('is-open');
            const btns = getOptionButtons();

            if (e.key === 'ArrowDown') {
                e.preventDefault();
                if (!isOpen) openMenu();
                else moveActive(1);
            } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                if (!isOpen) openMenu();
                else moveActive(-1);
            } else if (e.key === 'Home' && isOpen) {
                e.preventDefault();
                const first = btns.findIndex((b) => !b.disabled);
                setActiveIndex(first);
            } else if (e.key === 'End' && isOpen) {
                e.preventDefault();
                for (let i = btns.length - 1; i >= 0; i -= 1) {
                    if (!btns[i].disabled) {
                        setActiveIndex(i);
                        break;
                    }
                }
            } else if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                if (!isOpen) {
                    openMenu();
                } else if (activeIndex >= 0) {
                    selectOptionByIndex(activeIndex);
                } else {
                    closeMenu(false);
                }
            } else if (e.key === 'Escape' && isOpen) {
                e.preventDefault();
                e.stopPropagation();
                closeMenu(true);
            } else if (e.key === 'Tab' && isOpen) {
                closeMenu(false);
            } else if (
                e.key.length === 1 &&
                !e.ctrlKey &&
                !e.metaKey &&
                !e.altKey &&
                (e.key !== ' ' || typeaheadBuffer.length > 0)
            ) {
                e.preventDefault();
                typeaheadBuffer += e.key.toLowerCase();
                if (typeaheadTimer) clearTimeout(typeaheadTimer);
                typeaheadTimer = setTimeout(() => {
                    typeaheadBuffer = '';
                }, 600);

                if (btns.length) {
                    const baseIdx = isOpen ? activeIndex : select.selectedIndex;
                    const start = baseIdx >= 0 ? baseIdx : -1;
                    const isRepeatedSingleChar =
                        typeaheadBuffer.length > 1 &&
                        typeaheadBuffer.split('').every((ch) => ch === typeaheadBuffer[0]);
                    const query = isRepeatedSingleChar ? typeaheadBuffer[0] : typeaheadBuffer;
                    const offset = query.length === 1 ? 1 : 0;

                    let matchIdx = -1;
                    for (let i = 0; i < btns.length; i += 1) {
                        const idx = (start + offset + i + btns.length) % btns.length;
                        if (btns[idx].disabled) continue;
                        const label = (btns[idx].querySelector('span')?.textContent || '').trim().toLowerCase();
                        if (label.startsWith(query)) {
                            matchIdx = idx;
                            break;
                        }
                    }

                    if (matchIdx >= 0) {
                        if (isOpen) {
                            setActiveIndex(matchIdx);
                        } else {
                            const changed =
                                select.selectedIndex !== matchIdx || select.value !== btns[matchIdx].dataset.value;
                            select.selectedIndex = matchIdx;
                            syncDisplay();
                            if (changed) {
                                select.dispatchEvent(new Event('change', { bubbles: true }));
                            }
                        }
                    }
                }
            }
        });

        select.addEventListener('change', syncDisplay);
        select.addEventListener('focus', () => trigger.focus());

        if (select.form) {
            select.form.addEventListener('reset', () => {
                setTimeout(syncDisplay, 0);
            });
        }

        // Intercept programmatic select.value / select.selectedIndex updates
        try {
            const valDesc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
            if (valDesc && valDesc.get && valDesc.set) {
                Object.defineProperty(select, 'value', {
                    configurable: true,
                    get() {
                        return valDesc.get.call(this);
                    },
                    set(v) {
                        valDesc.set.call(this, v);
                        syncDisplay();
                    },
                });
            }
            const idxDesc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'selectedIndex');
            if (idxDesc && idxDesc.get && idxDesc.set) {
                Object.defineProperty(select, 'selectedIndex', {
                    configurable: true,
                    get() {
                        return idxDesc.get.call(this);
                    },
                    set(v) {
                        idxDesc.set.call(this, v);
                        syncDisplay();
                    },
                });
            }
        } catch (_err) {
            // fallback to change events + observer
        }

        const observer = new MutationObserver(() => {
            buildOptions();
        });
        observer.observe(select, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['disabled', 'selected'],
        });

        buildOptions();
    }

    function enhanceCombobox(input) {
        if (!input || input.dataset.cqEnhanced === '1') return;
        const listId = input.getAttribute('list');
        if (!listId) return;

        input.dataset.cqEnhanced = '1';
        input.dataset.cqDatalist = listId;
        input.removeAttribute('list');
        input.setAttribute('role', 'combobox');
        input.setAttribute('aria-autocomplete', 'list');
        input.setAttribute('aria-expanded', 'false');
        input.setAttribute('autocomplete', 'off');
        ensureGlobalDropdownHandlers();

        const wrapper = document.createElement('div');
        wrapper.className = 'cq-combobox';

        const control = document.createElement('div');
        control.className = 'cq-combobox-control';

        const toggleBtn = document.createElement('button');
        toggleBtn.type = 'button';
        toggleBtn.className = 'cq-combobox-toggle';
        toggleBtn.tabIndex = -1;
        toggleBtn.setAttribute('aria-label', 'Show topic suggestions');
        toggleBtn.innerHTML = CHEVRON_SVG;

        const menu = document.createElement('div');
        menu.className = 'cq-combobox-menu';
        menu.setAttribute('role', 'listbox');
        dropdownIdCounter += 1;
        menu.id = `cq-combobox-menu-${dropdownIdCounter}`;
        menu.hidden = true;
        input.setAttribute('aria-controls', menu.id);
        toggleBtn.setAttribute('aria-controls', menu.id);

        input.parentNode.insertBefore(wrapper, input);
        control.appendChild(input);
        control.appendChild(toggleBtn);
        wrapper.appendChild(control);
        wrapper.appendChild(menu);

        let activeIndex = -1;

        function getAllSuggestions() {
            const datalist = document.getElementById(input.dataset.cqDatalist);
            if (!datalist) return [];
            return Array.from(datalist.querySelectorAll('option'))
                .map((opt) => (opt.value || opt.textContent || '').trim())
                .filter(Boolean);
        }

        function getOptionButtons() {
            return Array.from(menu.querySelectorAll('.cq-combobox-option'));
        }

        function setActiveIndex(idx) {
            const btns = getOptionButtons();
            btns.forEach((b) => b.classList.remove('is-active'));
            if (idx >= 0 && idx < btns.length) {
                activeIndex = idx;
                btns[idx].classList.add('is-active');
                if (btns[idx].id) {
                    input.setAttribute('aria-activedescendant', btns[idx].id);
                }
                btns[idx].scrollIntoView({ block: 'nearest' });
            } else {
                activeIndex = -1;
                input.removeAttribute('aria-activedescendant');
            }
        }

        function closeMenu() {
            wrapper.classList.remove('is-open', 'is-up');
            input.setAttribute('aria-expanded', 'false');
            input.removeAttribute('aria-activedescendant');
            menu.hidden = true;
            activeIndex = -1;
        }

        function selectSuggestion(val) {
            input.value = val;
            closeMenu();
            input.dispatchEvent(new Event('input', { bubbles: true }));
            input.dispatchEvent(new Event('change', { bubbles: true }));
            input.focus();
        }

        function renderMenu(showAll = false) {
            const all = getAllSuggestions();
            const query = showAll ? '' : input.value.trim().toLowerCase();
            const matches = query ? all.filter((item) => item.toLowerCase().includes(query)) : all;

            menu.innerHTML = '';
            activeIndex = -1;

            if (!matches.length) {
                if (showAll) {
                    const empty = document.createElement('div');
                    empty.className = 'cq-combobox-empty';
                    empty.textContent = 'No suggestions available';
                    menu.appendChild(empty);
                } else {
                    closeMenu();
                    return;
                }
            } else {
                const currentVal = input.value.trim();
                matches.forEach((val, idx) => {
                    const btn = document.createElement('button');
                    btn.type = 'button';
                    btn.className = 'cq-combobox-option';
                    btn.setAttribute('role', 'option');
                    btn.id = `${menu.id}-opt-${idx}`;
                    const isExact = currentVal && currentVal.toLowerCase() === val.toLowerCase();
                    if (isExact) btn.classList.add('is-selected');
                    btn.setAttribute('aria-selected', isExact ? 'true' : 'false');

                    const labelSpan = document.createElement('span');
                    labelSpan.textContent = val;

                    const checkSpan = document.createElement('span');
                    checkSpan.className = 'cq-cselect-check';
                    checkSpan.setAttribute('aria-hidden', 'true');
                    checkSpan.innerHTML = isExact ? icon('check', { size: 'sm' }) : '';

                    btn.appendChild(labelSpan);
                    btn.appendChild(checkSpan);

                    btn.addEventListener('mouseenter', () => setActiveIndex(idx));
                    btn.addEventListener('mousedown', (e) => {
                        e.preventDefault();
                        selectSuggestion(val);
                    });
                    menu.appendChild(btn);
                });
            }

            closeAllDropdowns(wrapper);
            wrapper.classList.add('is-open');
            input.setAttribute('aria-expanded', 'true');
            menu.hidden = false;
            applyDropdownDirection(wrapper, menu);
        }

        toggleBtn.addEventListener('mousedown', (e) => {
            e.preventDefault();
        });

        toggleBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (wrapper.classList.contains('is-open')) {
                closeMenu();
            } else {
                renderMenu(true);
                input.focus();
            }
        });

        input.addEventListener('focus', () => {
            renderMenu(true);
        });

        input.addEventListener('input', () => {
            renderMenu(false);
        });

        input.addEventListener('keydown', (e) => {
            const isOpen = wrapper.classList.contains('is-open');
            const btns = getOptionButtons();

            if (e.key === 'ArrowDown') {
                e.preventDefault();
                if (!isOpen) {
                    renderMenu(true);
                } else if (btns.length) {
                    setActiveIndex((activeIndex + 1) % btns.length);
                }
            } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                if (!isOpen) {
                    renderMenu(true);
                } else if (btns.length) {
                    setActiveIndex((activeIndex - 1 + btns.length) % btns.length);
                }
            } else if (e.key === 'Enter' && isOpen && activeIndex >= 0 && btns[activeIndex]) {
                e.preventDefault();
                const val = btns[activeIndex].querySelector('span')?.textContent || '';
                if (val) selectSuggestion(val);
            } else if (e.key === 'Escape' && isOpen) {
                e.preventDefault();
                e.stopPropagation();
                closeMenu();
            } else if (e.key === 'Tab' && isOpen) {
                closeMenu();
            }
        });

        const datalistEl = document.getElementById(listId);
        if (datalistEl) {
            const dlObserver = new MutationObserver(() => {
                if (wrapper.classList.contains('is-open')) {
                    renderMenu(true);
                }
            });
            dlObserver.observe(datalistEl, {
                childList: true,
                subtree: true,
                attributes: true,
            });
        }
    }

    const CHECK_SVG =
        '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.2 8.4l3.1 3.1 6.5-7"/></svg>';
    const MINUS_SVG =
        '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M3.5 8h9"/></svg>';

    function enhanceCheckbox(input) {
        if (!input || input.dataset.cqEnhanced === '1') return;
        if (input.closest('.cq-switch') || input.closest('.cq-checkbox')) return;

        input.dataset.cqEnhanced = '1';

        const useSquareCheckbox =
            input.dataset.cqCheckbox === 'check' ||
            input.classList.contains('cq-check-input') ||
            Boolean(input.closest('.cq-dt, .cq-checkbox-chip'));

        const wrapper = document.createElement('span');
        wrapper.className = useSquareCheckbox ? 'cq-checkbox' : 'cq-switch';

        let box = null;
        if (useSquareCheckbox) {
            box = document.createElement('span');
            box.className = 'cq-checkbox-box';
            box.setAttribute('aria-hidden', 'true');
            input.parentNode.insertBefore(wrapper, input);
            wrapper.appendChild(input);
            wrapper.appendChild(box);
        } else {
            const track = document.createElement('span');
            track.className = 'cq-switch-track';
            track.setAttribute('aria-hidden', 'true');

            const thumb = document.createElement('span');
            thumb.className = 'cq-switch-thumb';
            track.appendChild(thumb);

            input.parentNode.insertBefore(wrapper, input);
            wrapper.appendChild(input);
            wrapper.appendChild(track);
        }
        input.classList.add('cq-sr-only');

        function sync() {
            const checked = Boolean(input.checked);
            const indet = Boolean(input.indeterminate);
            wrapper.classList.toggle('is-checked', checked);
            wrapper.classList.toggle('is-indeterminate', indet && !checked);
            wrapper.classList.toggle('is-disabled', Boolean(input.disabled));
            if (box) {
                box.innerHTML = checked ? CHECK_SVG : indet ? MINUS_SVG : '';
            }
        }

        wrapper.addEventListener('click', (e) => {
            if (input.closest('label')) return;
            if (e.target === input) return;
            if (!input.disabled) {
                input.click();
            }
        });

        input.addEventListener('change', sync);
        if (input.form) {
            input.form.addEventListener('reset', () => {
                setTimeout(sync, 0);
            });
        }

        try {
            const checkedDesc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'checked');
            if (checkedDesc && checkedDesc.get && checkedDesc.set) {
                Object.defineProperty(input, 'checked', {
                    configurable: true,
                    get() {
                        return checkedDesc.get.call(this);
                    },
                    set(v) {
                        checkedDesc.set.call(this, Boolean(v));
                        sync();
                    },
                });
            }
            const indetDesc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'indeterminate');
            if (indetDesc && indetDesc.get && indetDesc.set) {
                Object.defineProperty(input, 'indeterminate', {
                    configurable: true,
                    get() {
                        return indetDesc.get.call(this);
                    },
                    set(v) {
                        indetDesc.set.call(this, Boolean(v));
                        sync();
                    },
                });
            }
        } catch (_err) {
            // fallback to change listener
        }

        sync();
    }

    function syncRadioGroup(input) {
        const scope = input.form || document;
        const radios = input.name
            ? Array.from(scope.querySelectorAll('input[type="radio"]')).filter((r) => r.name === input.name)
            : [input];

        radios.forEach((r) => {
            const wrap = r.closest('.cq-radio');
            if (wrap) {
                wrap.classList.toggle('is-checked', Boolean(r.checked));
                wrap.classList.toggle('is-disabled', Boolean(r.disabled));
            }
        });
    }

    function enhanceRadio(input) {
        if (!input || input.dataset.cqEnhanced === '1') return;
        if (input.closest('.cq-radio')) return;

        input.dataset.cqEnhanced = '1';

        const wrapper = document.createElement('span');
        wrapper.className = 'cq-radio';

        const circle = document.createElement('span');
        circle.className = 'cq-radio-circle';
        circle.setAttribute('aria-hidden', 'true');

        const dot = document.createElement('span');
        dot.className = 'cq-radio-dot';
        circle.appendChild(dot);

        input.parentNode.insertBefore(wrapper, input);
        wrapper.appendChild(input);
        wrapper.appendChild(circle);
        input.classList.add('cq-sr-only');

        wrapper.addEventListener('click', (e) => {
            if (input.closest('label')) return;
            if (e.target === input) return;
            if (!input.disabled) {
                input.click();
            }
        });

        input.addEventListener('change', () => syncRadioGroup(input));
        if (input.form) {
            input.form.addEventListener('reset', () => {
                setTimeout(() => syncRadioGroup(input), 0);
            });
        }

        try {
            const checkedDesc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'checked');
            if (checkedDesc && checkedDesc.get && checkedDesc.set) {
                Object.defineProperty(input, 'checked', {
                    configurable: true,
                    get() {
                        return checkedDesc.get.call(this);
                    },
                    set(v) {
                        checkedDesc.set.call(this, Boolean(v));
                        syncRadioGroup(this);
                    },
                });
            }
        } catch (_err) {
            // fallback to change listener
        }

        syncRadioGroup(input);
    }

    function enhanceNumber(input) {
        if (!input || input.dataset.cqEnhanced === '1') return;
        if (input.closest('.cq-stepper')) return;

        input.dataset.cqEnhanced = '1';

        const wrapper = document.createElement('div');
        wrapper.className = 'cq-stepper';

        const decBtn = document.createElement('button');
        decBtn.type = 'button';
        decBtn.className = 'cq-stepper-btn';
        decBtn.dataset.cqStep = '-1';
        decBtn.setAttribute('aria-label', 'Decrease value');
        decBtn.innerHTML = icon('minus', { size: 'sm' });

        const incBtn = document.createElement('button');
        incBtn.type = 'button';
        incBtn.className = 'cq-stepper-btn';
        incBtn.dataset.cqStep = '1';
        incBtn.setAttribute('aria-label', 'Increase value');
        incBtn.innerHTML = icon('plus', { size: 'sm' });

        input.parentNode.insertBefore(wrapper, input);
        wrapper.appendChild(decBtn);
        wrapper.appendChild(input);
        wrapper.appendChild(incBtn);

        function parseBound(attr) {
            const raw = input.getAttribute(attr);
            if (raw === null || raw === '') return null;
            const num = Number(raw);
            return Number.isFinite(num) ? num : null;
        }

        function syncButtons() {
            const min = parseBound('min');
            const max = parseBound('max');
            const val = Number(input.value);
            const disabled = Boolean(input.disabled);

            decBtn.disabled = disabled || (min !== null && Number.isFinite(val) && val <= min);
            incBtn.disabled = disabled || (max !== null && Number.isFinite(val) && val >= max);
        }

        function stepBy(dir) {
            if (input.disabled) return;
            const min = parseBound('min');
            const max = parseBound('max');
            const rawStep = Number(input.getAttribute('step'));
            const step = Number.isFinite(rawStep) && rawStep > 0 ? rawStep : 1;
            const current = input.value === '' ? (min !== null ? min : 0) : Number(input.value);
            const base = Number.isFinite(current) ? current : 0;

            let next = base + dir * step;
            // Avoid float rounding artifacts for decimal steps
            const decimals = String(step).includes('.') ? String(step).split('.')[1].length : 0;
            if (decimals > 0) {
                next = Number(next.toFixed(decimals));
            }
            if (min !== null) next = Math.max(min, next);
            if (max !== null) next = Math.min(max, next);

            input.value = String(next);
            syncButtons();
            input.dispatchEvent(new Event('input', { bubbles: true }));
            input.dispatchEvent(new Event('change', { bubbles: true }));
        }

        decBtn.addEventListener('click', () => stepBy(-1));
        incBtn.addEventListener('click', () => stepBy(1));
        input.addEventListener('input', syncButtons);
        input.addEventListener('change', syncButtons);
        if (input.form) {
            input.form.addEventListener('reset', () => {
                setTimeout(syncButtons, 0);
            });
        }

        syncButtons();
    }

    function enhanceSearch(input) {
        if (!input || input.dataset.cqEnhanced === '1') return;
        if (input.closest('.cq-search-wrap')) return;

        input.dataset.cqEnhanced = '1';

        const wrapper = document.createElement('div');
        wrapper.className = 'cq-search-wrap';

        const iconSpan = document.createElement('span');
        iconSpan.className = 'cq-search-icon';
        iconSpan.setAttribute('aria-hidden', 'true');
        iconSpan.innerHTML = SEARCH_SVG;

        const clearBtn = document.createElement('button');
        clearBtn.type = 'button';
        clearBtn.className = 'cq-search-clear';
        clearBtn.setAttribute('aria-label', 'Clear search');
        clearBtn.innerHTML = icon('x', { size: 'sm' });

        input.parentNode.insertBefore(wrapper, input);
        wrapper.appendChild(iconSpan);
        wrapper.appendChild(input);
        wrapper.appendChild(clearBtn);

        function syncClear() {
            clearBtn.hidden = !input.value || Boolean(input.disabled);
        }

        clearBtn.addEventListener('click', () => {
            if (input.disabled) return;
            input.value = '';
            syncClear();
            input.dispatchEvent(new Event('input', { bubbles: true }));
            input.dispatchEvent(new Event('change', { bubbles: true }));
            input.focus();
        });

        input.addEventListener('input', syncClear);
        input.addEventListener('change', syncClear);
        if (input.form) {
            input.form.addEventListener('reset', () => {
                setTimeout(syncClear, 0);
            });
        }

        syncClear();
    }

    function enhanceFields(root = document) {
        const scope = root && typeof root.querySelectorAll === 'function' ? root : document;

        const collect = (selector) => {
            const list = [];
            if (scope !== document && typeof scope.matches === 'function' && scope.matches(selector)) {
                list.push(scope);
            }
            scope.querySelectorAll(selector).forEach((el) => list.push(el));
            return list;
        };

        collect('select.cq-select:not([data-cq-enhanced])').forEach(enhanceSelect);
        collect('input[list]:not([data-cq-enhanced])').forEach(enhanceCombobox);
        collect('input[type="checkbox"]:not([data-cq-enhanced])').forEach(enhanceCheckbox);
        collect('input[type="radio"]:not([data-cq-enhanced])').forEach(enhanceRadio);
        collect('input[type="number"]:not([data-cq-enhanced])').forEach(enhanceNumber);
        collect('input[type="search"]:not([data-cq-enhanced])').forEach(enhanceSearch);
    }

    function startFieldObserver() {
        if (fieldObserverStarted || !document.body) return;
        fieldObserverStarted = true;

        const observer = new MutationObserver((mutations) => {
            for (const mutation of mutations) {
                for (const node of mutation.addedNodes) {
                    if (!node || node.nodeType !== 1) continue;
                    if (node.closest && node.closest('.cq-cselect-menu, .cq-combobox-menu')) continue;
                    enhanceFields(node);
                }
            }
        });

        observer.observe(document.body, {
            childList: true,
            subtree: true,
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => {
            enhanceFields(document);
            startFieldObserver();
            initTooltips(document);
        });
    } else {
        enhanceFields(document);
        startFieldObserver();
        initTooltips(document);
    }

    // =========================================================
    // Custom Tooltips (CQ.initTooltips)
    // =========================================================

    let tooltipEl = null;
    let tooltipTarget = null;
    let tooltipHandlersBound = false;
    let tooltipObserverStarted = false;

    function getTooltipEl() {
        if (!tooltipEl) {
            tooltipEl = document.createElement('div');
            tooltipEl.id = 'cq-tooltip-el';
            tooltipEl.className = 'cq-tooltip';
            tooltipEl.setAttribute('role', 'tooltip');
            tooltipEl.hidden = true;
            document.body.appendChild(tooltipEl);
        }
        return tooltipEl;
    }

    function stripNativeTitles(root = document) {
        const scope = root && typeof root.querySelectorAll === 'function' ? root : document;
        const nodes = [];
        if (scope !== document && typeof scope.matches === 'function' && scope.matches('[title]')) {
            nodes.push(scope);
        }
        scope.querySelectorAll('[title]').forEach((el) => nodes.push(el));
        nodes.forEach((el) => {
            const val = el.getAttribute('title');
            if (val && val.trim()) {
                el.setAttribute('data-cq-tooltip', val.trim());
                if (!el.getAttribute('aria-label') && !String(el.textContent || '').trim()) {
                    el.setAttribute('aria-label', val.trim());
                }
            }
            el.removeAttribute('title');
        });
    }

    function hideTooltip() {
        tooltipTarget = null;
        if (tooltipEl) {
            tooltipEl.classList.remove('is-visible');
            tooltipEl.hidden = true;
        }
    }

    function showTooltip(target) {
        if (!target || !document.body.contains(target)) {
            hideTooltip();
            return;
        }
        const text = target.getAttribute('data-cq-tooltip');
        if (!text) {
            hideTooltip();
            return;
        }
        tooltipTarget = target;
        const tip = getTooltipEl();
        tip.textContent = text;
        tip.hidden = false;
        tip.classList.remove('is-visible');

        const rect = target.getBoundingClientRect();
        const tipRect = tip.getBoundingClientRect();
        const margin = 8;

        let top = rect.top - tipRect.height - margin;
        if (top < margin) {
            top = rect.bottom + margin;
        }
        if (top + tipRect.height > window.innerHeight - margin) {
            top = Math.max(margin, window.innerHeight - tipRect.height - margin);
        }

        let left = rect.left + rect.width / 2 - tipRect.width / 2;
        left = Math.max(margin, Math.min(left, window.innerWidth - tipRect.width - margin));

        tip.style.top = `${Math.round(top)}px`;
        tip.style.left = `${Math.round(left)}px`;
        requestAnimationFrame(() => {
            if (tooltipTarget === target && tip) {
                tip.classList.add('is-visible');
            }
        });
    }

    function initTooltips(root = document) {
        stripNativeTitles(root);

        if (!tooltipHandlersBound) {
            tooltipHandlersBound = true;
            document.addEventListener('mouseover', (e) => {
                const target = e.target && typeof e.target.closest === 'function'
                    ? e.target.closest('[data-cq-tooltip], [title]')
                    : null;
                if (!target) return;
                if (target.hasAttribute('title')) stripNativeTitles(target);
                showTooltip(target);
            });

            document.addEventListener('mouseout', (e) => {
                if (!tooltipTarget) return;
                const related = e.relatedTarget;
                if (related && (related === tooltipTarget || tooltipTarget.contains(related))) return;
                hideTooltip();
            });

            document.addEventListener('focusin', (e) => {
                const target = e.target && typeof e.target.closest === 'function'
                    ? e.target.closest('[data-cq-tooltip], [title]')
                    : null;
                if (!target) return;
                if (target.hasAttribute('title')) stripNativeTitles(target);
                showTooltip(target);
            });

            document.addEventListener('focusout', () => {
                hideTooltip();
            });

            document.addEventListener('scroll', hideTooltip, true);
            document.addEventListener('keydown', (e) => {
                if (e.key === 'Escape') hideTooltip();
            });
        }

        if (!tooltipObserverStarted && document.body) {
            tooltipObserverStarted = true;
            const obs = new MutationObserver((mutations) => {
                for (const m of mutations) {
                    if (m.type === 'attributes' && m.attributeName === 'title' && m.target) {
                        stripNativeTitles(m.target);
                    } else if (m.type === 'childList') {
                        for (const node of m.addedNodes) {
                            if (node && node.nodeType === 1) {
                                stripNativeTitles(node);
                            }
                        }
                    }
                }
            });
            obs.observe(document.body, {
                childList: true,
                subtree: true,
                attributes: true,
                attributeFilter: ['title'],
            });
        }
    }

    // =========================================================
    // Custom Modal & Confirm Dialogs (CQ.modal, CQ.confirm)
    // =========================================================

    const activeModalStack = [];
    let modalEscapeBound = false;

    function syncModalBodyLock() {
        const locked = activeModalStack.length > 0;
        document.documentElement.classList.toggle('cq-modal-open', locked);
        document.body.classList.toggle('cq-modal-open', locked);
    }

    function getModalFocusableElements(root) {
        if (!root) return [];
        const selector =
            'button:not([disabled]), [href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
        return Array.from(root.querySelectorAll(selector)).filter((el) => {
            if (el.disabled || el.tabIndex === -1) return false;
            if (el.getAttribute('aria-hidden') === 'true') return false;
            if (el.closest('[hidden]')) return false;
            const style = window.getComputedStyle(el);
            return style.display !== 'none' && style.visibility !== 'hidden';
        });
    }

    function modal(options = {}) {
        const {
            title = '',
            subtitle = '',
            content = '',
            size = 'md',
            footerButtons = [],
            closeOnBackdrop = true,
            onOpen = null,
            onClose = null,
        } = options;

        modalIdCounter += 1;
        const modalSeq = modalIdCounter;

        const backdrop = document.createElement('div');
        backdrop.className = 'cq-modal-backdrop';

        const dialog = document.createElement('div');
        const sizeClass = ['sm', 'md', 'lg', 'xl'].includes(size) ? `cq-modal-${size}` : 'cq-modal-md';
        dialog.className = `cq-modal ${sizeClass}`;
        dialog.setAttribute('role', 'dialog');
        dialog.setAttribute('aria-modal', 'true');

        const header = document.createElement('div');
        header.className = 'cq-modal-header';

        const titleWrap = document.createElement('div');
        const titleEl = document.createElement('h3');
        titleEl.className = 'cq-modal-title';
        titleEl.id = `cq-modal-title-${modalSeq}`;
        titleEl.textContent = title;
        dialog.setAttribute('aria-labelledby', titleEl.id);
        titleWrap.appendChild(titleEl);
        if (subtitle) {
            const subEl = document.createElement('p');
            subEl.className = 'cq-modal-subtitle';
            subEl.id = `cq-modal-desc-${modalSeq}`;
            subEl.textContent = subtitle;
            dialog.setAttribute('aria-describedby', subEl.id);
            titleWrap.appendChild(subEl);
        }

        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'cq-modal-close';
        closeBtn.setAttribute('aria-label', 'Close dialog');
        closeBtn.innerHTML = icon('x', { size: 'sm' });

        header.appendChild(titleWrap);
        header.appendChild(closeBtn);

        const body = document.createElement('div');
        body.className = 'cq-modal-body';

        const footer = document.createElement('div');
        footer.className = 'cq-modal-footer';

        dialog.appendChild(header);
        dialog.appendChild(body);
        if (Array.isArray(footerButtons) && footerButtons.length > 0) {
            dialog.appendChild(footer);
        }
        backdrop.appendChild(dialog);

        let closed = false;
        const previousFocus = document.activeElement;

        function close(reason = 'dismiss') {
            if (closed) return;
            closed = true;
            const idx = activeModalStack.indexOf(apiObj);
            if (idx >= 0) activeModalStack.splice(idx, 1);
            backdrop.remove();
            syncModalBodyLock();
            if (typeof onClose === 'function') {
                onClose(reason);
            }
            if (previousFocus && typeof previousFocus.focus === 'function' && document.body.contains(previousFocus)) {
                previousFocus.focus();
            }
        }

        function setLoading(isLoading) {
            footer.querySelectorAll('button').forEach((btn) => {
                btn.disabled = Boolean(isLoading);
            });
            closeBtn.disabled = Boolean(isLoading);
        }

        const apiObj = { el: dialog, backdrop, body, footer, close, setLoading };

        if (typeof content === 'function') {
            const rendered = content(body, apiObj);
            if (typeof rendered === 'string') {
                body.innerHTML = rendered;
            } else if (rendered instanceof Node) {
                body.appendChild(rendered);
            }
        } else if (content instanceof Node) {
            body.appendChild(content);
        } else if (typeof content === 'string') {
            body.innerHTML = content;
        }

        if (Array.isArray(footerButtons) && footerButtons.length > 0) {
            footerButtons.forEach((btnCfg) => {
                const btn = document.createElement('button');
                btn.type = 'button';
                const variantClass = btnCfg.variant ? `cq-btn-${btnCfg.variant}` : 'cq-btn-secondary';
                btn.className = `cq-btn ${variantClass}`;
                btn.textContent = btnCfg.label || 'OK';
                if (btnCfg.id) btn.id = btnCfg.id;
                if (btnCfg.disabled) btn.disabled = true;
                btn.addEventListener('click', async () => {
                    if (typeof btnCfg.onClick === 'function') {
                        await btnCfg.onClick(apiObj, btn);
                    } else {
                        close('action');
                    }
                });
                footer.appendChild(btn);
            });
        }

        closeBtn.addEventListener('click', () => close('close-btn'));
        backdrop.addEventListener('pointerdown', (e) => {
            if (closeOnBackdrop && e.target === backdrop) {
                close('backdrop');
            }
        });

        if (!modalEscapeBound) {
            modalEscapeBound = true;
            document.addEventListener('keydown', (e) => {
                if (e.key === 'Escape' && activeModalStack.length > 0) {
                    const top = activeModalStack[activeModalStack.length - 1];
                    if (top && typeof top.close === 'function') {
                        e.stopPropagation();
                        top.close('escape');
                    }
                }
            });
        }

        activeModalStack.push(apiObj);
        document.body.appendChild(backdrop);
        syncModalBodyLock();
        enhanceFields(dialog);
        initTooltips(dialog);
        highlightCode(dialog);

        dialog.addEventListener('keydown', (e) => {
            if (e.key !== 'Tab') return;
            const focusables = getModalFocusableElements(dialog);
            if (!focusables.length) {
                e.preventDefault();
                return;
            }
            const first = focusables[0];
            const last = focusables[focusables.length - 1];
            if (e.shiftKey) {
                if (document.activeElement === first || !dialog.contains(document.activeElement)) {
                    e.preventDefault();
                    last.focus();
                }
            } else if (document.activeElement === last || !dialog.contains(document.activeElement)) {
                e.preventDefault();
                first.focus();
            }
        });

        const initialFocus =
            getModalFocusableElements(body)[0] ||
            getModalFocusableElements(footer)[0] ||
            closeBtn ||
            getModalFocusableElements(dialog)[0];
        if (initialFocus && typeof initialFocus.focus === 'function') {
            initialFocus.focus();
        }

        if (typeof onOpen === 'function') {
            onOpen(apiObj);
        }

        return apiObj;
    }

    function confirm(options = {}) {
        const cfg = typeof options === 'string' ? { message: options } : (options || {});
        const {
            title = 'Confirm Action',
            message = 'Are you sure you want to continue?',
            confirmText = 'Confirm',
            cancelText = 'Cancel',
            variant = 'danger',
        } = cfg;

        return new Promise((resolve) => {
            let resolved = false;
            const settle = (val) => {
                if (resolved) return;
                resolved = true;
                resolve(val);
            };

            modal({
                title,
                size: 'sm',
                content: `<p style="margin:0; line-height:1.55;">${escapeHTML(message)}</p>`,
                onClose: () => settle(false),
                footerButtons: [
                    {
                        label: cancelText,
                        variant: 'secondary',
                        onClick: (m) => {
                            settle(false);
                            m.close('cancel');
                        },
                    },
                    {
                        label: confirmText,
                        variant,
                        onClick: (m) => {
                            settle(true);
                            m.close('confirm');
                        },
                    },
                ],
            });
        });
    }

    // =========================================================
    // Custom Code Editor (CQ.createCodeEditor)
    // =========================================================

    function getDefaultTabSize(language) {
        const lang = String(language || '').toLowerCase();
        if (lang.includes('javascript') || lang.includes('typescript') || lang === 'web' || lang === 'sql') {
            return 2;
        }
        return 4;
    }

    function createCodeEditor(container, options = {}) {
        const mount = typeof container === 'string' ? document.querySelector(container) : container;
        if (!mount) return null;

        let currentLang = options.language || 'Python';
        let starterCode = options.starterCode !== undefined ? String(options.starterCode) : String(options.value || '');
        let tabSize = Number(options.tabSize) || getDefaultTabSize(currentLang);
        const minHeight = Number(options.minHeight) || 220;
        const maxHeight = Number(options.maxHeight) || 440;
        const showReset = options.showReset !== false;

        mount.innerHTML = '';
        const root = document.createElement('div');
        root.className = 'cq-editor';

        const header = document.createElement('div');
        header.className = 'cq-editor-header';

        const leftMeta = document.createElement('div');
        leftMeta.className = 'cq-row';
        leftMeta.style.gap = '0.45rem';

        const langBadge = document.createElement('span');
        langBadge.className = 'cq-badge cq-badge-accent';
        langBadge.textContent = currentLang;

        const linesBadge = document.createElement('span');
        linesBadge.className = 'cq-muted';
        linesBadge.style.fontSize = '0.78rem';
        linesBadge.style.color = '#94a3b8';

        leftMeta.appendChild(langBadge);
        leftMeta.appendChild(linesBadge);

        const rightActions = document.createElement('div');
        rightActions.className = 'cq-row';
        rightActions.style.gap = '0.4rem';

        let resetBtn = null;
        if (showReset) {
            resetBtn = document.createElement('button');
            resetBtn.type = 'button';
            resetBtn.className = 'cq-btn cq-btn-ghost cq-btn-sm';
            resetBtn.style.color = '#cbd5e1';
            resetBtn.innerHTML = `${icon('refresh', { size: 'sm' })} <span>Reset Starter</span>`;
            resetBtn.setAttribute('data-cq-tooltip', 'Restore initial starter code');
            rightActions.appendChild(resetBtn);
        }

        header.appendChild(leftMeta);
        header.appendChild(rightActions);

        const body = document.createElement('div');
        body.className = 'cq-editor-body';
        body.style.minHeight = `${minHeight}px`;
        body.style.maxHeight = `${maxHeight}px`;

        const gutter = document.createElement('div');
        gutter.className = 'cq-editor-gutter';
        gutter.setAttribute('aria-hidden', 'true');

        const textarea = document.createElement('textarea');
        textarea.className = 'cq-editor-textarea';
        textarea.spellcheck = false;
        textarea.setAttribute('autocapitalize', 'off');
        textarea.setAttribute('autocomplete', 'off');
        textarea.setAttribute('autocorrect', 'off');
        if (options.textareaId) {
            textarea.id = String(options.textareaId);
        }
        textarea.setAttribute(
            'aria-label',
            options.ariaLabel ? String(options.ariaLabel) : `${currentLang} code editor`
        );
        textarea.style.minHeight = `${minHeight}px`;
        textarea.style.tabSize = String(tabSize);
        if (options.placeholder) textarea.placeholder = options.placeholder;
        if (options.readOnly) textarea.readOnly = true;
        textarea.value = options.value !== undefined ? String(options.value) : starterCode;

        body.appendChild(gutter);
        body.appendChild(textarea);
        root.appendChild(header);
        root.appendChild(body);
        mount.appendChild(root);

        function updateGutter() {
            const lineCount = Math.max(1, textarea.value.split('\n').length);
            const nums = [];
            for (let i = 1; i <= lineCount; i += 1) {
                nums.push(String(i));
            }
            gutter.textContent = nums.join('\n');
            linesBadge.textContent = `${lineCount} line${lineCount === 1 ? '' : 's'} • Tab=${tabSize}sp`;
        }

        function syncScroll() {
            gutter.scrollTop = textarea.scrollTop;
        }

        textarea.addEventListener('input', () => {
            updateGutter();
            if (typeof options.onChange === 'function') {
                options.onChange(textarea.value);
            }
        });

        textarea.addEventListener('scroll', syncScroll);

        textarea.addEventListener('keydown', (e) => {
            if (textarea.readOnly) return;
            const indent = ' '.repeat(tabSize);

            if (e.key === 'Tab') {
                e.preventDefault();
                const start = textarea.selectionStart;
                const end = textarea.selectionEnd;
                const val = textarea.value;

                if (start === end && !e.shiftKey) {
                    textarea.value = val.slice(0, start) + indent + val.slice(end);
                    textarea.selectionStart = textarea.selectionEnd = start + indent.length;
                } else {
                    const lineStart = val.lastIndexOf('\n', start - 1) + 1;
                    const lineEndIdx = val.indexOf('\n', end);
                    const blockEnd = lineEndIdx === -1 ? val.length : lineEndIdx;
                    const block = val.slice(lineStart, blockEnd);
                    const lines = block.split('\n');

                    let deltaStart = 0;
                    let deltaTotal = 0;
                    const nextLines = lines.map((line, i) => {
                        if (e.shiftKey) {
                            const match = line.match(new RegExp(`^ {1,${tabSize}}|^\\t`));
                            const removed = match ? match[0].length : 0;
                            if (i === 0) deltaStart -= removed;
                            deltaTotal -= removed;
                            return line.slice(removed);
                        }
                        if (i === 0) deltaStart += indent.length;
                        deltaTotal += indent.length;
                        return indent + line;
                    });

                    textarea.value = val.slice(0, lineStart) + nextLines.join('\n') + val.slice(blockEnd);
                    textarea.selectionStart = Math.max(lineStart, start + deltaStart);
                    textarea.selectionEnd = Math.max(textarea.selectionStart, end + deltaTotal);
                }

                updateGutter();
                textarea.dispatchEvent(new Event('input', { bubbles: true }));
            } else if (e.key === 'Enter') {
                const start = textarea.selectionStart;
                const end = textarea.selectionEnd;
                if (start === end) {
                    const val = textarea.value;
                    const lineStart = val.lastIndexOf('\n', start - 1) + 1;
                    const currentLine = val.slice(lineStart, start);
                    const leadingMatch = currentLine.match(/^\s*/);
                    const leading = leadingMatch ? leadingMatch[0] : '';
                    if (leading) {
                        e.preventDefault();
                        textarea.value = val.slice(0, start) + '\n' + leading + val.slice(end);
                        textarea.selectionStart = textarea.selectionEnd = start + 1 + leading.length;
                        updateGutter();
                        textarea.dispatchEvent(new Event('input', { bubbles: true }));
                    }
                }
            }
        });

        if (resetBtn) {
            resetBtn.addEventListener('click', async () => {
                if (textarea.readOnly) return;
                const currentVal = textarea.value;
                if (currentVal.trim() !== '' && currentVal !== starterCode) {
                    const ok = await confirm({
                        title: 'Reset Starter Code?',
                        message: 'This will replace your current code with the starter template.',
                        confirmText: 'Reset Starter',
                        cancelText: 'Keep Editing',
                        variant: 'danger',
                    });
                    if (!ok) return;
                }
                textarea.value = starterCode;
                updateGutter();
                textarea.focus();
                textarea.dispatchEvent(new Event('input', { bubbles: true }));
                toast('Starter code restored.', 'info', 2000);
            });
        }

        updateGutter();

        return {
            el: root,
            textarea,
            getValue() {
                return textarea.value;
            },
            setValue(code) {
                textarea.value = String(code ?? '');
                updateGutter();
                syncScroll();
            },
            setStarterCode(code) {
                starterCode = String(code ?? '');
            },
            setLanguage(lang) {
                currentLang = lang || 'Python';
                tabSize = Number(options.tabSize) || getDefaultTabSize(currentLang);
                textarea.style.tabSize = String(tabSize);
                langBadge.textContent = currentLang;
                if (!options.ariaLabel) {
                    textarea.setAttribute('aria-label', `${currentLang} code editor`);
                }
                updateGutter();
            },
            setReadOnly(flag) {
                textarea.readOnly = Boolean(flag);
                if (resetBtn) resetBtn.disabled = Boolean(flag);
            },
            focus() {
                textarea.focus();
            },
        };
    }

    // =========================================================
    // Shared CodeChallenge Renderer (Play / Daily / Review)
    // =========================================================

    function formatTestValue(val) {
        if (val === undefined) return 'undefined';
        if (typeof val === 'string') return val;
        try {
            return JSON.stringify(val);
        } catch (_err) {
            return String(val);
        }
    }

    function renderCodeChallengeResults(mountEl, res, { isSubmission = false } = {}) {
        if (!mountEl || !res) return;
        const results = Array.isArray(res.results)
            ? res.results
            : Array.isArray(res.testResults)
                ? res.testResults
                : [];
        const total = Number(res.totalCount ?? res.totalTests ?? results.length);
        const passed = Number(
            res.passedCount ??
                res.passedTests ??
                results.filter((r) => r.passed || r.ok).length
        );
        const hiddenTotal = Number(res.hiddenTotal ?? 0);
        const hiddenPassed = Number(res.hiddenPassed ?? 0);
        const allPassed = Boolean(res.allPassed || res.correct || (total > 0 && passed === total));

        const summaryBadge =
            total > 0
                ? `<span class="cq-badge ${allPassed ? 'cq-badge-success' : 'cq-badge-danger'}">${passed} / ${total} Tests Passed</span>`
                : '';
        const hiddenBadge =
            isSubmission && hiddenTotal > 0
                ? `<span class="cq-badge ${hiddenPassed === hiddenTotal ? 'cq-badge-success' : 'cq-badge-warn'}">Hidden: ${hiddenPassed}/${hiddenTotal}</span>`
                : '';

        const blockedMsg =
            res.blockedReason ||
            (typeof res.blocked === 'string' ? res.blocked : res.error) ||
            'Disallowed API or syntax detected.';
        const blockedHtml = res.blocked
            ? `<div class="cq-alert cq-alert-danger" style="margin-bottom:0.75rem;"><strong>${icon('alert', { size: 'sm' })} Blocked by Sandbox:</strong> ${escapeHTML(blockedMsg)}</div>`
            : '';

        const errorHtml =
            !res.blocked && res.error
                ? `<div class="cq-alert cq-alert-danger" style="margin-bottom:0.75rem;"><strong>Runtime / Compile Error:</strong> ${escapeHTML(res.error)}</div>`
                : '';

        const cardsHtml = results.length
            ? `<div class="cq-sample-tests">${results
                  .map((r, idx) => {
                      const ok = Boolean(r.passed || r.ok);
                      return `
                          <div class="cq-test-card ${ok ? 'is-pass' : 'is-fail'}">
                              <div class="cq-flex-between" style="gap:0.4rem;">
                                  <strong>${icon(ok ? 'check' : 'x', { size: 'sm' })} Test #${idx + 1}${r.isHidden ? ' (Hidden)' : ''}</strong>
                                  <span class="cq-badge ${ok ? 'cq-badge-success' : 'cq-badge-danger'}">${ok ? 'PASS' : 'FAIL'}</span>
                              </div>
                              ${
                                  r.isHidden
                                      ? `<div class="cq-muted" style="margin-top:0.35rem;">Hidden validation case</div>`
                                      : `
                                  ${r.input !== undefined ? `<div class="cq-test-kv"><strong>Input:</strong> ${escapeHTML(formatTestValue(r.input))}</div>` : ''}
                                  ${r.expected !== undefined ? `<div class="cq-test-kv"><strong>Expected:</strong> ${escapeHTML(formatTestValue(r.expected))}</div>` : ''}
                                  ${r.actual !== undefined ? `<div class="cq-test-kv"><strong>Actual:</strong> ${escapeHTML(formatTestValue(r.actual))}</div>` : ''}
                              `
                              }
                              ${r.error ? `<div class="cq-test-kv" style="color:var(--cq-danger);"><strong>Error:</strong> ${escapeHTML(r.error)}</div>` : ''}
                          </div>
                      `;
                  })
                  .join('')}</div>`
            : '';

        const stdoutText = typeof res.stdout === 'string' ? res.stdout.trim() : '';
        const stdoutHtml = stdoutText
            ? `<div class="cq-stdout-box"><strong>stdout:</strong>\n${escapeHTML(stdoutText)}</div>`
            : '';

        mountEl.innerHTML = `
            <div class="cq-stack" style="gap:0.65rem; margin-top:0.85rem;">
                <div class="cq-row" style="gap:0.45rem;">
                    ${summaryBadge}
                    ${hiddenBadge}
                </div>
                ${blockedHtml}
                ${errorHtml}
                ${cardsHtml}
                ${stdoutHtml}
            </div>
        `;
    }

    function extractSqlSetupPreview(tc) {
        if (!tc) return '';
        const first = Array.isArray(tc.input) && tc.input.length > 0 ? tc.input[0] : null;
        if (typeof first === 'string' && first.trim()) return first.trim();
        if (first && typeof first === 'object') {
            if (typeof first.setupSql === 'string' && first.setupSql.trim()) return first.setupSql.trim();
            const parts = [];
            if (typeof first.schemaSql === 'string' && first.schemaSql.trim()) parts.push(first.schemaSql.trim());
            if (typeof first.seedSql === 'string' && first.seedSql.trim()) parts.push(first.seedSql.trim());
            if (parts.length > 0) return parts.join('\n\n');
        }
        if (typeof tc.setupSql === 'string' && tc.setupSql.trim()) return tc.setupSql.trim();
        const topParts = [];
        if (typeof tc.schemaSql === 'string' && tc.schemaSql.trim()) topParts.push(tc.schemaSql.trim());
        if (typeof tc.seedSql === 'string' && tc.seedSql.trim()) topParts.push(tc.seedSql.trim());
        return topParts.join('\n\n');
    }

    function mountCodeChallenge(container, q, options = {}) {
        const {
            onSubmit,
            onRun,
            submitLabel = 'Submit Solution',
            showHeading = true,
        } = options || {};
        if (!container || !q) return null;
        const cleanSubmitLabel =
            String(submitLabel || 'Submit Solution')
                .replace(/^[\u2600-\u27BF\u{1F300}-\u{1FAFF}\uFE0F\s]+/u, '')
                .trim() || 'Submit Solution';
        const submitBtnHtml = `${icon('swords', { size: 'sm' })} <span>${escapeHTML(cleanSubmitLabel)}</span>`;
        const runBtnIdleHtml = `${icon('play', { size: 'sm' })} <span>Run Sample Tests</span>`;
        const isSql = q.language === 'SQL';
        const sampleTests = Array.isArray(q.sampleTests)
            ? q.sampleTests
            : Array.isArray(q.testCases)
                ? q.testCases.filter((t) => !t.isHidden && !t.hidden)
                : [];

        const headingHtml = showHeading !== false && q.question
            ? `<h2 style="margin:0 0 0.75rem; font-size:1.15rem; font-weight:700;">${escapeHTML(q.question)}</h2>`
            : '';

        let fnBadgeHtml = '';
        if (isSql) {
            fnBadgeHtml = `<div class="cq-row" style="margin-bottom:0.75rem; gap:0.45rem;"><span class="cq-pill">${icon('database', { size: 'sm' })} SQLite Sandbox</span><span class="cq-muted" style="font-size:0.82rem;">Single read-only SELECT / WITH query</span></div>`;
        } else if (q.functionName) {
            fnBadgeHtml = `<div class="cq-row" style="margin-bottom:0.75rem;"><span class="cq-pill" style="font-family:var(--cq-mono);">fn: <strong>${escapeHTML(q.functionName)}</strong></span></div>`;
        }

        const primarySqlPreview = isSql && sampleTests.length ? extractSqlSetupPreview(sampleTests[0]) : '';
        const sqlSchemaHtml = primarySqlPreview
            ? `
                <details class="cq-details" open style="margin-bottom:0.85rem;">
                    <summary>${icon('database', { size: 'sm' })} Seeded Table Schema &amp; Sample Data</summary>
                    <div class="cq-code-block" style="margin-top:0.55rem;"><pre><code class="language-sql">${escapeHTML(primarySqlPreview)}</code></pre></div>
                </details>
            `
            : '';

        const sampleHtml = sampleTests.length
            ? `
                <div style="margin-bottom:0.85rem;">
                    <div class="cq-label" style="margin-bottom:0.45rem;">Sample Test Cases</div>
                    <div class="cq-sample-tests">
                        ${sampleTests
                            .map((tc, idx) => {
                                const tcSqlPreview = isSql ? extractSqlSetupPreview(tc) : '';
                                const inputDisplay =
                                    isSql && tcSqlPreview && primarySqlPreview && tcSqlPreview === primarySqlPreview
                                        ? 'Uses seeded SQLite schema above'
                                        : formatTestValue(tc.input);
                                return `
                            <div class="cq-test-card">
                                <strong>Sample #${idx + 1}</strong>
                                <div class="cq-test-kv"><strong>Input:</strong> ${escapeHTML(inputDisplay)}</div>
                                <div class="cq-test-kv"><strong>Expected:</strong> ${escapeHTML(formatTestValue(tc.expected))}</div>
                            </div>
                        `;
                            })
                            .join('')}
                    </div>
                </div>
            `
            : '';

        container.innerHTML = `
            ${headingHtml}
            ${fnBadgeHtml}
            ${sqlSchemaHtml}
            ${sampleHtml}
            <div data-cc-editor></div>
            <div class="cq-flex-between" style="margin-top:0.9rem; flex-wrap:wrap; gap:0.6rem;">
                <button type="button" class="cq-btn cq-btn-secondary" data-cc-run>${runBtnIdleHtml}</button>
                <button type="button" class="cq-btn cq-btn-primary" data-cc-submit>${submitBtnHtml}</button>
            </div>
            <div data-cc-results></div>
        `;
        highlightCode(container);

        const editorMount = container.querySelector('[data-cc-editor]');
        const runBtn = container.querySelector('[data-cc-run]');
        const submitBtn = container.querySelector('[data-cc-submit]');
        const resultsEl = container.querySelector('[data-cc-results]');

        const editor = createCodeEditor(editorMount, {
            language: q.language || 'Python',
            value: q.starterCode || '',
            starterCode: q.starterCode || '',
            textareaId: options.textareaId,
            ariaLabel: options.ariaLabel || `${q.language || 'Code'} solution editor`,
            minHeight: 240,
            maxHeight: 420,
            showReset: true,
        });

        let locked = false;
        let inFlight = false;
        let opSeq = 0;
        let lastRunSeq = 0;
        let lastSubmitSeq = 0;

        function setBusy(busy, action = '') {
            inFlight = Boolean(busy);
            if (busy) {
                runBtn.disabled = true;
                submitBtn.disabled = true;
                if (action === 'run') {
                    runBtn.textContent = 'Running...';
                } else if (action === 'submit') {
                    submitBtn.textContent = 'Submitting...';
                }
            } else {
                runBtn.innerHTML = runBtnIdleHtml;
                submitBtn.innerHTML = submitBtnHtml;
                if (!locked) {
                    runBtn.disabled = false;
                    submitBtn.disabled = false;
                }
            }
        }

        const helpers = {
            editor,
            resultsEl,
            runBtn,
            submitBtn,
            lock() {
                locked = true;
                inFlight = false;
                runBtn.disabled = true;
                submitBtn.disabled = true;
                editor.setReadOnly(true);
            },
            unlock() {
                locked = false;
                inFlight = false;
                runBtn.disabled = false;
                runBtn.innerHTML = runBtnIdleHtml;
                submitBtn.disabled = false;
                submitBtn.innerHTML = submitBtnHtml;
                editor.setReadOnly(false);
            },
            setRunning(isRunning) {
                setBusy(isRunning, isRunning ? 'run' : '');
            },
            showResults(res, { isSubmission = true } = {}) {
                renderCodeChallengeResults(resultsEl, res, { isSubmission });
            },
            showRunResults(res) {
                if (lastSubmitSeq > lastRunSeq) return;
                renderCodeChallengeResults(resultsEl, res, { isSubmission: false });
            },
            showRunError(msg) {
                if (lastSubmitSeq > lastRunSeq) return;
                resultsEl.innerHTML = `<div class="cq-alert cq-alert-danger" style="margin-top:0.75rem;">${escapeHTML(msg || 'Could not execute code.')}</div>`;
            },
        };

        runBtn.addEventListener('click', async () => {
            if (locked || inFlight) return;
            const mySeq = ++opSeq;
            lastRunSeq = mySeq;
            helpers.setRunning(true);
            if (typeof onRun === 'function') {
                try {
                    const res = await onRun({ code: editor.getValue() }, helpers);
                    if (res && typeof res === 'object') {
                        if (mySeq === opSeq) {
                            helpers.showRunResults(res);
                        }
                        if (mySeq === opSeq) {
                            helpers.setRunning(false);
                        }
                    }
                } catch (err) {
                    if (mySeq === opSeq) {
                        helpers.showRunError(err.message || 'Could not execute code.');
                        helpers.setRunning(false);
                    }
                }
                return;
            }
            try {
                const res = await api('/api/game/run-code', {
                    method: 'POST',
                    body: {
                        questionId: q._id || q.id,
                        code: editor.getValue(),
                        language: q.language,
                    },
                });
                if (mySeq === opSeq) {
                    helpers.showRunResults(res);
                }
            } catch (err) {
                if (mySeq === opSeq) {
                    helpers.showRunError(err.message || 'Could not execute code.');
                }
            } finally {
                if (mySeq === opSeq) {
                    helpers.setRunning(false);
                }
            }
        });

        submitBtn.addEventListener('click', async () => {
            if (locked || inFlight) return;
            const code = editor.getValue();
            if (!code.trim()) {
                toast('Write your solution before submitting.', 'warn');
                editor.focus();
                return;
            }
            const mySeq = ++opSeq;
            lastSubmitSeq = mySeq;
            setBusy(true, 'submit');
            try {
                if (typeof onSubmit === 'function') {
                    await onSubmit({ code }, helpers);
                }
            } finally {
                if (mySeq === opSeq) {
                    setBusy(false);
                }
            }
        });

        return helpers;
    }

    // =========================================================
    // Reusable Custom Data Table (CQ.createDataTable)
    // =========================================================

    function createDataTable(container, options = {}) {
        const mount = typeof container === 'string' ? document.querySelector(container) : container;
        if (!mount) return null;

        const columns = Array.isArray(options.columns) ? options.columns : [];
        const filtersCfg = Array.isArray(options.filters) ? options.filters : [];
        const searchable = options.searchable !== false;
        const searchPlaceholder = options.searchPlaceholder || 'Search...';
        const selectable = Boolean(options.selectable);
        const getRowId = typeof options.rowId === 'function' ? options.rowId : (r, i) => String(r?._id || r?.id || i);
        const bulkActions = Array.isArray(options.bulkActions) ? options.bulkActions : [];
        const toolbarActions = Array.isArray(options.toolbarActions) ? options.toolbarActions : [];
        const rowActions = typeof options.actions === 'function' ? options.actions : null;
        const pageSize = Number(options.pageSize) || 15;
        const emptyText = options.emptyText || 'No records found.';
        const fetcher = typeof options.fetcher === 'function' ? options.fetcher : null;

        const tableState = {
            page: 1,
            totalPages: 1,
            total: 0,
            q: '',
            sortBy: options.defaultSort?.key || '',
            sortDir: options.defaultSort?.dir || 'desc',
            filters: {},
            items: Array.isArray(options.rows) ? options.rows : [],
            staticRows: Array.isArray(options.rows) ? options.rows : null,
            selectedIds: new Set(),
            loading: false,
            error: '',
        };

        filtersCfg.forEach((f) => {
            tableState.filters[f.key] = f.defaultValue !== undefined ? f.defaultValue : 'All';
        });

        mount.innerHTML = '';
        const root = document.createElement('div');
        root.className = 'cq-dt';

        const toolbar = document.createElement('div');
        toolbar.className = 'cq-dt-toolbar';

        const controls = document.createElement('div');
        controls.className = 'cq-dt-controls';

        dtIdCounter += 1;
        const dtInstanceId = dtIdCounter;

        let searchInput = null;
        if (searchable) {
            const searchWrap = document.createElement('div');
            searchWrap.className = 'cq-dt-search';
            const searchId = `cq-dt-${dtInstanceId}-search`;
            const lbl = document.createElement('label');
            lbl.className = 'cq-dt-filter-label';
            lbl.htmlFor = searchId;
            lbl.textContent = 'Search';
            searchInput = document.createElement('input');
            searchInput.type = 'search';
            searchInput.id = searchId;
            searchInput.className = 'cq-input';
            searchInput.placeholder = searchPlaceholder;
            searchWrap.appendChild(lbl);
            searchWrap.appendChild(searchInput);
            controls.appendChild(searchWrap);
        }

        filtersCfg.forEach((f, fIdx) => {
            const wrap = document.createElement('div');
            wrap.className = 'cq-dt-filter';
            const safeKey = String(f.key || fIdx).replace(/[^a-z0-9_-]/gi, '_');
            const filterId = `cq-dt-${dtInstanceId}-filter-${safeKey}`;
            const lbl = document.createElement('label');
            lbl.className = 'cq-dt-filter-label';
            lbl.htmlFor = filterId;
            lbl.textContent = f.label || f.key;
            wrap.appendChild(lbl);

            if (f.type === 'text') {
                const inp = document.createElement('input');
                inp.type = 'text';
                inp.id = filterId;
                inp.className = 'cq-input';
                inp.placeholder = f.placeholder || '';
                inp.value = tableState.filters[f.key] === 'All' ? '' : tableState.filters[f.key];
                inp.addEventListener('input', () => {
                    tableState.filters[f.key] = inp.value.trim();
                    tableState.page = 1;
                    scheduleReload();
                });
                wrap.appendChild(inp);
            } else {
                const sel = document.createElement('select');
                sel.id = filterId;
                sel.className = 'cq-select';
                (f.options || []).forEach((opt) => {
                    const o = document.createElement('option');
                    if (typeof opt === 'object' && opt !== null) {
                        o.value = opt.value;
                        o.textContent = opt.label;
                    } else {
                        o.value = String(opt);
                        o.textContent = String(opt);
                    }
                    sel.appendChild(o);
                });
                sel.value = tableState.filters[f.key];
                sel.addEventListener('change', () => {
                    tableState.filters[f.key] = sel.value;
                    tableState.page = 1;
                    load();
                });
                wrap.appendChild(sel);
            }

            controls.appendChild(wrap);
        });

        const toolbarRight = document.createElement('div');
        toolbarRight.className = 'cq-dt-actions';
        toolbarActions.forEach((act) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = `cq-btn ${act.variant ? `cq-btn-${act.variant}` : 'cq-btn-secondary'} cq-btn-sm`;
            btn.textContent = act.label;
            btn.addEventListener('click', () => act.onClick && act.onClick(apiObj));
            toolbarRight.appendChild(btn);
        });

        toolbar.appendChild(controls);
        if (toolbarActions.length > 0) toolbar.appendChild(toolbarRight);

        const bulkBar = document.createElement('div');
        bulkBar.className = 'cq-dt-bulkbar';
        bulkBar.hidden = true;

        const tableWrap = document.createElement('div');
        tableWrap.className = 'cq-dt-table-wrap';

        const footer = document.createElement('div');
        footer.className = 'cq-dt-footer';

        root.appendChild(toolbar);
        if (selectable && bulkActions.length > 0) root.appendChild(bulkBar);
        root.appendChild(tableWrap);
        root.appendChild(footer);
        mount.appendChild(root);

        enhanceFields(toolbar);

        let searchTimer = null;
        function scheduleReload() {
            if (searchTimer) clearTimeout(searchTimer);
            searchTimer = setTimeout(() => {
                load();
            }, 260);
        }

        if (searchInput) {
            searchInput.addEventListener('input', () => {
                tableState.q = searchInput.value.trim();
                tableState.page = 1;
                scheduleReload();
            });
        }

        function getSelectedRows() {
            return tableState.items.filter((row, idx) => tableState.selectedIds.has(getRowId(row, idx)));
        }

        function renderBulkBar() {
            if (!selectable || !bulkActions.length) return;
            const count = tableState.selectedIds.size;
            if (count === 0) {
                bulkBar.hidden = true;
                bulkBar.innerHTML = '';
                return;
            }
            bulkBar.hidden = false;
            bulkBar.innerHTML = `
                <div class="cq-row" style="gap:0.5rem;">
                    <strong>${count} selected</strong>
                    <button type="button" class="cq-btn cq-btn-ghost cq-btn-sm" data-dt-clear-sel>Clear</button>
                </div>
                <div class="cq-row" style="gap:0.45rem;" data-dt-bulk-btns></div>
            `;
            bulkBar.querySelector('[data-dt-clear-sel]').addEventListener('click', () => {
                tableState.selectedIds.clear();
                renderTable();
            });
            const btnHost = bulkBar.querySelector('[data-dt-bulk-btns]');
            bulkActions.forEach((act) => {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = `cq-btn ${act.variant ? `cq-btn-${act.variant}` : 'cq-btn-secondary'} cq-btn-sm`;
                btn.textContent = act.label;
                btn.addEventListener('click', () => {
                    const ids = Array.from(tableState.selectedIds);
                    const rows = getSelectedRows();
                    if (typeof act.onClick === 'function') {
                        act.onClick(ids, rows, apiObj);
                    }
                });
                btnHost.appendChild(btn);
            });
        }

        function renderPagination() {
            const total = tableState.total;
            const totalPages = Math.max(1, tableState.totalPages || 1);
            const page = Math.min(Math.max(1, tableState.page), totalPages);
            const start = total === 0 ? 0 : (page - 1) * pageSize + 1;
            const end = Math.min(total, page * pageSize);

            footer.innerHTML = '';
            const info = document.createElement('span');
            info.textContent = total === 0 ? '0 results' : `Showing ${start}–${end} of ${total}`;

            const pagesWrap = document.createElement('div');
            pagesWrap.className = 'cq-dt-pages';

            const makeBtn = (label, targetPage, { disabled = false, active = false, html = '' } = {}) => {
                const b = document.createElement('button');
                b.type = 'button';
                b.className = `cq-dt-page-btn${active ? ' is-active' : ''}`;
                if (html) b.innerHTML = html;
                else b.textContent = label;
                b.disabled = disabled;
                if (!disabled && !active) {
                    b.addEventListener('click', () => {
                        tableState.page = targetPage;
                        load();
                    });
                }
                return b;
            };

            pagesWrap.appendChild(
                makeBtn('Prev', page - 1, {
                    disabled: page <= 1 || tableState.loading,
                    html: `${icon('arrow-left', { size: 'sm' })} <span>Prev</span>`,
                })
            );

            const pageNums = [];
            for (let p = 1; p <= totalPages; p += 1) {
                if (p === 1 || p === totalPages || Math.abs(p - page) <= 1) {
                    pageNums.push(p);
                } else if (pageNums[pageNums.length - 1] !== '...') {
                    pageNums.push('...');
                }
            }
            pageNums.forEach((p) => {
                if (p === '...') {
                    const dots = document.createElement('span');
                    dots.textContent = '…';
                    dots.style.padding = '0 0.25rem';
                    pagesWrap.appendChild(dots);
                } else {
                    pagesWrap.appendChild(makeBtn(String(p), p, { active: p === page, disabled: tableState.loading }));
                }
            });

            pagesWrap.appendChild(
                makeBtn('Next', page + 1, {
                    disabled: page >= totalPages || tableState.loading,
                    html: `<span>Next</span> ${icon('arrow-right', { size: 'sm' })}`,
                })
            );

            footer.appendChild(info);
            footer.appendChild(pagesWrap);
        }

        function renderTable() {
            const totalCols = columns.length + (selectable ? 1 : 0) + (rowActions ? 1 : 0);

            if (tableState.loading) {
                const skRows = Array.from({ length: 5 }, () => {
                    const cells = Array.from({ length: totalCols }, () => `<td><div class="cq-dt-skeleton-bar"></div></td>`).join('');
                    return `<tr>${cells}</tr>`;
                }).join('');
                tableWrap.innerHTML = `<table class="cq-dt-table"><tbody>${skRows}</tbody></table>`;
                renderPagination();
                renderBulkBar();
                return;
            }

            if (tableState.error) {
                tableWrap.innerHTML = `<div class="cq-empty" style="border:none;">${escapeHTML(tableState.error)}</div>`;
                renderPagination();
                renderBulkBar();
                return;
            }

            if (!tableState.items.length) {
                tableWrap.innerHTML = `<div class="cq-empty" style="border:none;">${escapeHTML(emptyText)}</div>`;
                renderPagination();
                renderBulkBar();
                return;
            }

            const table = document.createElement('table');
            table.className = 'cq-dt-table';

            const thead = document.createElement('thead');
            const headRow = document.createElement('tr');

            let masterCheck = null;
            if (selectable) {
                const thSel = document.createElement('th');
                thSel.style.width = '40px';
                masterCheck = document.createElement('input');
                masterCheck.type = 'checkbox';
                masterCheck.dataset.cqCheckbox = 'check';
                masterCheck.setAttribute('aria-label', 'Select all rows on page');
                const pageIds = tableState.items.map((r, i) => getRowId(r, i));
                const checkedCount = pageIds.filter((id) => tableState.selectedIds.has(id)).length;
                masterCheck.checked = pageIds.length > 0 && checkedCount === pageIds.length;
                masterCheck.indeterminate = checkedCount > 0 && checkedCount < pageIds.length;
                masterCheck.addEventListener('change', () => {
                    if (masterCheck.checked) {
                        pageIds.forEach((id) => tableState.selectedIds.add(id));
                    } else {
                        pageIds.forEach((id) => tableState.selectedIds.delete(id));
                    }
                    renderTable();
                });
                thSel.appendChild(masterCheck);
                headRow.appendChild(thSel);
            }

            columns.forEach((col) => {
                const th = document.createElement('th');
                if (col.width) th.style.width = col.width;
                if (col.align) th.style.textAlign = col.align;

                if (col.sortable) {
                    const isSorted = tableState.sortBy === col.key;
                    th.setAttribute('aria-sort', isSorted ? (tableState.sortDir === 'asc' ? 'ascending' : 'descending') : 'none');
                    const sortBtn = document.createElement('button');
                    sortBtn.type = 'button';
                    sortBtn.className = `cq-dt-sort-btn${isSorted ? ' is-active' : ''}`;
                    const arrowHtml = isSorted
                        ? icon(tableState.sortDir === 'asc' ? 'chevron-up' : 'chevron-down', { size: 'sm' })
                        : icon('chevrons-up-down', { size: 'sm' });
                    sortBtn.innerHTML = `<span>${escapeHTML(col.label || col.key)}</span>${arrowHtml}`;
                    sortBtn.addEventListener('click', () => {
                        if (tableState.sortBy === col.key) {
                            tableState.sortDir = tableState.sortDir === 'asc' ? 'desc' : 'asc';
                        } else {
                            tableState.sortBy = col.key;
                            tableState.sortDir = 'asc';
                        }
                        tableState.page = 1;
                        load();
                    });
                    th.appendChild(sortBtn);
                } else {
                    th.textContent = col.label || col.key;
                }
                headRow.appendChild(th);
            });

            if (rowActions) {
                const thAct = document.createElement('th');
                thAct.textContent = 'Actions';
                thAct.style.textAlign = 'right';
                headRow.appendChild(thAct);
            }

            thead.appendChild(headRow);
            table.appendChild(thead);

            const tbody = document.createElement('tbody');
            tableState.items.forEach((row, idx) => {
                const id = getRowId(row, idx);
                const tr = document.createElement('tr');
                if (tableState.selectedIds.has(id)) tr.classList.add('is-selected');

                if (selectable) {
                    const tdSel = document.createElement('td');
                    const cb = document.createElement('input');
                    cb.type = 'checkbox';
                    cb.dataset.cqCheckbox = 'check';
                    cb.checked = tableState.selectedIds.has(id);
                    cb.setAttribute('aria-label', 'Select row');
                    cb.addEventListener('change', () => {
                        if (cb.checked) tableState.selectedIds.add(id);
                        else tableState.selectedIds.delete(id);
                        renderTable();
                    });
                    tdSel.appendChild(cb);
                    tr.appendChild(tdSel);
                }

                columns.forEach((col) => {
                    const td = document.createElement('td');
                    if (col.align) td.style.textAlign = col.align;
                    if (typeof col.render === 'function') {
                        const out = col.render(row, idx);
                        if (out instanceof Node) td.appendChild(out);
                        else td.innerHTML = out !== undefined && out !== null ? String(out) : '';
                    } else {
                        const val = row[col.key];
                        td.textContent = val !== undefined && val !== null ? String(val) : '—';
                    }
                    tr.appendChild(td);
                });

                if (rowActions) {
                    const tdAct = document.createElement('td');
                    tdAct.style.textAlign = 'right';
                    const wrap = document.createElement('div');
                    wrap.className = 'cq-dt-row-actions';
                    const list = rowActions(row, apiObj) || [];
                    list.forEach((act) => {
                        const btn = document.createElement('button');
                        btn.type = 'button';
                        btn.className = `cq-btn ${act.variant ? `cq-btn-${act.variant}` : 'cq-btn-secondary'} cq-btn-sm`;
                        btn.textContent = act.label;
                        if (act.tooltip) btn.setAttribute('data-cq-tooltip', act.tooltip);
                        if (act.disabled) btn.disabled = true;
                        btn.addEventListener('click', () => {
                            if (typeof act.onClick === 'function') act.onClick(row, apiObj, btn);
                        });
                        wrap.appendChild(btn);
                    });
                    tdAct.appendChild(wrap);
                    tr.appendChild(tdAct);
                }

                tbody.appendChild(tr);
            });

            table.appendChild(tbody);
            tableWrap.innerHTML = '';
            tableWrap.appendChild(table);
            enhanceFields(tableWrap);
            initTooltips(tableWrap);
            renderPagination();
            renderBulkBar();
        }

        function applyClientFilterSortPaginate(sourceRows) {
            let list = [...sourceRows];
            const q = tableState.q.toLowerCase();
            if (q) {
                list = list.filter((row) => JSON.stringify(row).toLowerCase().includes(q));
            }
            Object.entries(tableState.filters).forEach(([k, v]) => {
                if (v && v !== 'All') {
                    list = list.filter((row) => String(row[k] ?? '') === String(v));
                }
            });
            if (tableState.sortBy) {
                const key = tableState.sortBy;
                const dir = tableState.sortDir === 'asc' ? 1 : -1;
                list.sort((a, b) => {
                    const av = a[key] ?? '';
                    const bv = b[key] ?? '';
                    if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * dir;
                    return String(av).localeCompare(String(bv)) * dir;
                });
            }
            const total = list.length;
            const totalPages = Math.max(1, Math.ceil(total / pageSize));
            const page = Math.min(Math.max(1, tableState.page), totalPages);
            const slice = list.slice((page - 1) * pageSize, page * pageSize);
            return { items: slice, total, page, totalPages };
        }

        async function load(resetPage = false) {
            if (resetPage) tableState.page = 1;
            tableState.error = '';

            if (!fetcher && Array.isArray(tableState.staticRows)) {
                const paged = applyClientFilterSortPaginate(tableState.staticRows);
                tableState.items = paged.items;
                tableState.total = paged.total;
                tableState.page = paged.page;
                tableState.totalPages = paged.totalPages;
                renderTable();
                return;
            }

            if (!fetcher) return;

            tableState.loading = true;
            renderTable();
            try {
                const res = await fetcher({
                    page: tableState.page,
                    limit: pageSize,
                    q: tableState.q,
                    filters: { ...tableState.filters },
                    sortBy: tableState.sortBy,
                    sortDir: tableState.sortDir,
                });

                if (Array.isArray(res)) {
                    const paged = applyClientFilterSortPaginate(res);
                    tableState.items = paged.items;
                    tableState.total = paged.total;
                    tableState.page = paged.page;
                    tableState.totalPages = paged.totalPages;
                } else {
                    const items = Array.isArray(res?.items)
                        ? res.items
                        : Array.isArray(res?.questions)
                            ? res.questions
                            : Array.isArray(res?.drafts)
                                ? res.drafts
                                : Array.isArray(res?.duels)
                                    ? res.duels
                                    : [];
                    tableState.items = items;
                    tableState.total = Number(res?.total ?? res?.pagination?.total ?? items.length);
                    tableState.page = Number(res?.page ?? res?.pagination?.page ?? tableState.page);
                    tableState.totalPages = Number(
                        res?.totalPages ??
                            res?.pagination?.totalPages ??
                            Math.max(1, Math.ceil(tableState.total / pageSize))
                    );
                }
            } catch (err) {
                tableState.items = [];
                tableState.total = 0;
                tableState.totalPages = 1;
                tableState.error = err.message || 'Failed to load table data.';
            } finally {
                tableState.loading = false;
                renderTable();
            }
        }

        const apiObj = {
            reload(resetPage = false) {
                return load(resetPage);
            },
            setRows(rows) {
                tableState.staticRows = Array.isArray(rows) ? rows : [];
                return load(true);
            },
            getSelectedIds() {
                return Array.from(tableState.selectedIds);
            },
            getSelectedRows,
            clearSelection() {
                tableState.selectedIds.clear();
                renderTable();
            },
            getState() {
                return { ...tableState, filters: { ...tableState.filters } };
            },
        };

        if (options.autoLoad !== false) {
            load(false);
        }

        return apiObj;
    }

    // =========================================================
    // Responsive Grouped Navbar
    // =========================================================

    const COMMUNITY_ROUTES = [
        { key: 'blogs', label: 'Question Blogs', href: '/blogs', icon: 'book' },
        { key: 'quizzes', label: 'Community Quizzes', href: '/quizzes', icon: 'help' },
        { key: 'leaderboard', label: 'Leaderboard', href: '/leaderboard', icon: 'trophy' },
        { key: 'create', label: 'Creator Studio', href: '/create', icon: 'sparkles' },
    ];

    const ARENA_ROUTES = [
        { key: 'play', label: 'Play', href: '/play', icon: 'play' },
        { key: 'duels', label: 'Duels', href: '/duels', icon: 'swords' },
        { key: 'daily', label: 'Daily', href: '/daily', icon: 'calendar' },
        { key: 'review', label: 'Review', href: '/review', icon: 'layers' },
    ];

    function renderNavbar({ activeNav = '', user = null, hud = null }) {
        ensureGlobalDropdownHandlers();

        let mount = document.getElementById('cq-navbar');
        if (!mount) {
            mount = document.createElement('header');
            mount.id = 'cq-navbar';
            document.body.insertBefore(mount, document.body.firstChild);
        }

        const isCommunityActive = COMMUNITY_ROUTES.some((r) => r.key === activeNav);
        const isAccountActive = activeNav === 'settings' || activeNav === 'profile';

        const arenaLinksHtml = ARENA_ROUTES.map(
            (item) =>
                `<a href="${item.href}" class="cq-nav-link${activeNav === item.key ? ' active' : ''}">${escapeHTML(item.label)}</a>`
        ).join('');

        const communityMenuHtml = COMMUNITY_ROUTES.map(
            (item) => `
                <a href="${item.href}" class="cq-nav-dropdown-item${activeNav === item.key ? ' active' : ''}" role="menuitem">
                    <span>${icon(item.icon, { size: 'sm' })} ${escapeHTML(item.label)}</span>
                </a>
            `
        ).join('');

        const adminLinkHtml =
            user && user.role === 'admin'
                ? `<a href="/admin" class="cq-nav-link${activeNav === 'admin' ? ' active' : ''}">Admin</a>`
                : '';

        const currentTheme = getSavedTheme();
        const themeIcon = icon(currentTheme === 'dark' ? 'sun' : 'moon');
        const themeTooltip = currentTheme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';

        const heartSnap = user ? getEffectiveHeartsSnapshot(hud) : null;
        if (user && hud) {
            currentHudState = {
                ...hud,
                hearts: heartSnap.hearts,
                maxHearts: heartSnap.maxHearts,
                heartsUpdatedAt: heartSnap.heartsUpdatedAt,
                nextHeartAt: heartSnap.nextHeartAt,
                heartRegenMs: heartSnap.heartRegenMs,
            };
        } else if (!user) {
            currentHudState = null;
        }

        const hudHtml = user
            ? `
            <div class="cq-hud" aria-label="Player HUD">
                <span class="cq-hud-pill cq-hud-hearts-wrap" data-cq-tooltip="Hearts">
                    <span>${icon('heart', { size: 'sm' })} <span id="cq-hud-hearts">${escapeHTML(String(heartSnap.hearts))}/${escapeHTML(String(heartSnap.maxHearts))}</span></span>
                    <span id="cq-hud-heart-timer" class="cq-heart-timer-badge"${heartSnap.hearts < heartSnap.maxHearts && heartSnap.nextHeartAtMs ? '' : ' hidden'}>${heartSnap.hearts < heartSnap.maxHearts && heartSnap.nextHeartAtMs ? escapeHTML(formatHeartCountdown(heartSnap.remainingMs)) : ''}</span>
                </span>
                <span class="cq-hud-pill" data-cq-tooltip="Daily Streak">${icon('flame', { size: 'sm' })} <span id="cq-hud-streak">${escapeHTML(String(hud?.streakCount ?? 0))}</span></span>
                <span class="cq-hud-pill" data-cq-tooltip="${escapeHTML(hud?.rankTitle || 'Rank')}">${icon('zap', { size: 'sm' })} <span id="cq-hud-xp">${escapeHTML(String(hud?.xp ?? 0))} XP</span></span>
            </div>`
            : '';

        const desktopAuthHtml = user
            ? `
            <div class="cq-nav-dropdown cq-nav-profile-dropdown">
                <button
                    type="button"
                    class="cq-btn cq-btn-secondary cq-btn-sm cq-nav-dropdown-trigger${isAccountActive ? ' active' : ''}"
                    aria-haspopup="menu"
                    aria-expanded="false"
                >
                    <span class="cq-row" style="gap:0.35rem; align-items:center;">
                        <span id="cq-nav-user-avatar" class="cq-avatar-badge" style="width:22px; height:22px; font-size:0.78rem;" aria-hidden="true">${renderAvatarHtml(user.avatar, user.displayName || user.username)}</span>
                        <span id="cq-nav-user-handle">@${escapeHTML(user.username)}</span>
                    </span>
                    <span class="cq-nav-dropdown-chevron">${CHEVRON_SVG}</span>
                </button>
                <div class="cq-nav-dropdown-menu is-right" role="menu" hidden>
                    <div class="cq-nav-dropdown-meta">
                        <strong id="cq-nav-user-name">${escapeHTML(user.displayName || user.username)}</strong><br />
                        <span>${escapeHTML(hud?.rankTitle || 'Apprentice Coder')}</span>
                    </div>
                    <a href="/u/${encodeURIComponent(user.username)}" class="cq-nav-dropdown-item${activeNav === 'profile' ? ' active' : ''}" role="menuitem">
                        <span>${icon('user', { size: 'sm' })} Public Profile</span>
                    </a>
                    <a href="/profile" class="cq-nav-dropdown-item${activeNav === 'settings' ? ' active' : ''}" role="menuitem">
                        <span>${icon('settings', { size: 'sm' })} Account Settings</span>
                    </a>
                    ${
                        user.role === 'admin'
                            ? `<a href="/admin" class="cq-nav-dropdown-item${activeNav === 'admin' ? ' active' : ''}" role="menuitem"><span>${icon('shield', { size: 'sm' })} Admin Dashboard</span></a>`
                            : ''
                    }
                    <div class="cq-nav-dropdown-divider"></div>
                    <button type="button" class="cq-nav-dropdown-item is-danger" data-cq-logout role="menuitem">
                        <span>${icon('logout', { size: 'sm' })} Logout</span>
                    </button>
                </div>
            </div>`
            : `
            <a href="/login" class="cq-btn cq-btn-ghost cq-btn-sm">Login</a>
            <a href="/register" class="cq-btn cq-btn-primary cq-btn-sm">Start Free</a>`;

        const drawerArenaHtml = ARENA_ROUTES.map(
            (item) =>
                `<a href="${item.href}" class="cq-nav-link${activeNav === item.key ? ' active' : ''}">${icon(item.icon, { size: 'sm' })} <span>${escapeHTML(item.label)}</span></a>`
        ).join('');

        const drawerCommunityHtml = COMMUNITY_ROUTES.map(
            (item) =>
                `<a href="${item.href}" class="cq-nav-link${activeNav === item.key ? ' active' : ''}">${icon(item.icon, { size: 'sm' })} <span>${escapeHTML(item.label)}</span></a>`
        ).join('');

        const drawerAccountHtml = user
            ? `
            <div class="cq-drawer-section">
                <div class="cq-drawer-heading">Account (@${escapeHTML(user.username)})</div>
                <div class="cq-row" style="gap:0.4rem; margin-bottom:0.25rem;">
                    <span class="cq-hud-pill">${icon('heart', { size: 'sm' })} ${escapeHTML(String(hud?.hearts ?? 5))}/${escapeHTML(String(hud?.maxHearts ?? 5))}</span>
                    <span class="cq-hud-pill">${icon('flame', { size: 'sm' })} ${escapeHTML(String(hud?.streakCount ?? 0))}</span>
                    <span class="cq-hud-pill">${icon('zap', { size: 'sm' })} ${escapeHTML(String(hud?.xp ?? 0))} XP</span>
                </div>
                <div class="cq-drawer-grid">
                    <a href="/u/${encodeURIComponent(user.username)}" class="cq-nav-link${activeNav === 'profile' ? ' active' : ''}">${icon('user', { size: 'sm' })} <span>Public Profile</span></a>
                    <a href="/profile" class="cq-nav-link${activeNav === 'settings' ? ' active' : ''}">${icon('settings', { size: 'sm' })} <span>Account Settings</span></a>
                    ${user.role === 'admin' ? `<a href="/admin" class="cq-nav-link${activeNav === 'admin' ? ' active' : ''}">${icon('shield', { size: 'sm' })} <span>Admin Dashboard</span></a>` : ''}
                    <button type="button" class="cq-btn cq-btn-danger cq-btn-sm" data-cq-logout>Logout</button>
                </div>
            </div>`
            : `
            <div class="cq-drawer-section">
                <div class="cq-drawer-heading">Account</div>
                <div class="cq-row">
                    <a href="/login" class="cq-btn cq-btn-secondary cq-btn-sm">Login</a>
                    <a href="/register" class="cq-btn cq-btn-primary cq-btn-sm">Start Free</a>
                </div>
            </div>`;

        mount.className = 'cq-navbar';
        mount.innerHTML = `
            <div class="cq-nav-inner">
                <a href="/" class="cq-brand">
                    <span class="cq-brand-mark" aria-hidden="true">${icon('brand')}</span>
                    <span>Code Quest</span>
                </a>
                <nav class="cq-nav-links" aria-label="Main navigation">
                    ${arenaLinksHtml}
                    <div class="cq-nav-dropdown">
                        <button
                            type="button"
                            class="cq-nav-link cq-nav-dropdown-trigger${isCommunityActive ? ' active' : ''}"
                            aria-haspopup="menu"
                            aria-expanded="false"
                        >
                            <span>Community</span>
                            <span class="cq-nav-dropdown-chevron">${CHEVRON_SVG}</span>
                        </button>
                        <div class="cq-nav-dropdown-menu" role="menu" hidden>
                            ${communityMenuHtml}
                        </div>
                    </div>
                    ${adminLinkHtml}
                </nav>
                <div class="cq-nav-actions">
                    ${hudHtml}
                    <button
                        type="button"
                        class="cq-btn cq-btn-ghost cq-btn-sm"
                        data-cq-theme-toggle
                        data-cq-tooltip="${escapeHTML(themeTooltip)}"
                        aria-label="${escapeHTML(themeTooltip)}"
                    >${themeIcon}</button>
                    <div class="cq-nav-desktop-auth cq-row" style="gap:0.4rem;">
                        ${desktopAuthHtml}
                    </div>
                    <button type="button" class="cq-mobile-toggle" id="cq-mobile-toggle" aria-expanded="false" aria-controls="cq-mobile-drawer" aria-label="Open menu">${icon('menu')}</button>
                </div>
            </div>
            <div class="cq-drawer" id="cq-mobile-drawer">
                <div class="cq-drawer-section">
                    <div class="cq-drawer-heading">Arena</div>
                    <div class="cq-drawer-grid">${drawerArenaHtml}</div>
                </div>
                <div class="cq-drawer-section">
                    <div class="cq-drawer-heading">Community</div>
                    <div class="cq-drawer-grid">${drawerCommunityHtml}</div>
                </div>
                ${drawerAccountHtml}
            </div>
        `;

        mount.querySelectorAll('.cq-nav-dropdown').forEach((dropdown) => {
            const trigger = dropdown.querySelector('.cq-nav-dropdown-trigger');
            const menu = dropdown.querySelector('.cq-nav-dropdown-menu');
            if (!trigger || !menu) return;

            const getMenuItems = () =>
                Array.from(menu.querySelectorAll('[role="menuitem"]:not([disabled])'));

            function setDropdownOpen(willOpen, focusTarget = '') {
                closeAllDropdowns(willOpen ? dropdown : null);
                dropdown.classList.toggle('is-open', willOpen);
                trigger.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
                menu.hidden = !willOpen;
                if (willOpen) {
                    clampMenuToViewport(menu);
                    const items = getMenuItems();
                    if (focusTarget === 'first' && items[0]) items[0].focus();
                    else if (focusTarget === 'last' && items.length) items[items.length - 1].focus();
                } else {
                    menu.style.left = '';
                    menu.style.right = '';
                    if (focusTarget === 'trigger') trigger.focus();
                }
            }

            trigger.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                setDropdownOpen(!dropdown.classList.contains('is-open'));
            });

            trigger.addEventListener('keydown', (e) => {
                const isOpen = dropdown.classList.contains('is-open');
                if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setDropdownOpen(true, 'first');
                } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setDropdownOpen(true, 'last');
                } else if (e.key === 'Escape' && isOpen) {
                    e.preventDefault();
                    e.stopPropagation();
                    setDropdownOpen(false, 'trigger');
                }
            });

            menu.addEventListener('keydown', (e) => {
                const items = getMenuItems();
                if (!items.length) return;
                const currentIdx = items.indexOf(document.activeElement);

                if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    const next = currentIdx >= 0 ? (currentIdx + 1) % items.length : 0;
                    items[next].focus();
                } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    const prev = currentIdx >= 0 ? (currentIdx - 1 + items.length) % items.length : items.length - 1;
                    items[prev].focus();
                } else if (e.key === 'Home') {
                    e.preventDefault();
                    items[0].focus();
                } else if (e.key === 'End') {
                    e.preventDefault();
                    items[items.length - 1].focus();
                } else if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    setDropdownOpen(false, 'trigger');
                }
            });

            dropdown.addEventListener('focusout', (e) => {
                if (!dropdown.classList.contains('is-open')) return;
                const next = e.relatedTarget;
                if (next && dropdown.contains(next)) return;
                setTimeout(() => {
                    if (dropdown.classList.contains('is-open') && !dropdown.contains(document.activeElement)) {
                        setDropdownOpen(false);
                    }
                }, 0);
            });
        });

        const mobileToggle = mount.querySelector('#cq-mobile-toggle, #cq-mobile-menu-btn');
        const drawer = mount.querySelector('#cq-mobile-drawer');
        if (mobileToggle && drawer) {
            mobileToggle.addEventListener('click', (e) => {
                e.stopPropagation();
                const isOpen = drawer.classList.toggle('open');
                mobileToggle.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
            });
        }

        if (!mobileDrawerGlobalHandlersBound) {
            mobileDrawerGlobalHandlersBound = true;
            document.addEventListener('pointerdown', (e) => {
                const activeDrawer = document.getElementById('cq-mobile-drawer');
                const activeToggle = document.querySelector('#cq-mobile-toggle, #cq-mobile-menu-btn');
                if (!activeDrawer || !activeDrawer.classList.contains('open')) return;
                if (activeDrawer.contains(e.target)) return;
                if (activeToggle && activeToggle.contains(e.target)) return;
                activeDrawer.classList.remove('open');
                if (activeToggle) activeToggle.setAttribute('aria-expanded', 'false');
            });
            document.addEventListener('keydown', (e) => {
                if (e.key !== 'Escape') return;
                const activeDrawer = document.getElementById('cq-mobile-drawer');
                const activeToggle = document.querySelector('#cq-mobile-toggle, #cq-mobile-menu-btn');
                if (!activeDrawer || !activeDrawer.classList.contains('open')) return;
                activeDrawer.classList.remove('open');
                if (activeToggle) {
                    activeToggle.setAttribute('aria-expanded', 'false');
                    activeToggle.focus();
                }
            });
        }

        mount.querySelectorAll('[data-cq-logout]').forEach((btn) => {
            btn.addEventListener('click', () => logout());
        });

        mount.querySelectorAll('[data-cq-theme-toggle]').forEach((btn) => {
            btn.addEventListener('click', async () => {
                const nextTheme = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
                applyTheme(nextTheme);
                if (user) {
                    updateCachedUser({ theme: nextTheme });
                    try {
                        await api('/api/user/theme', {
                            method: 'POST',
                            body: { theme: nextTheme },
                        });
                    } catch (_err) {
                        // keep local theme even if server save fails
                    }
                }
            });
        });

        initTooltips(mount);
        startHeartTicker();
    }

    // =========================================================
    // In-Page Bottom Navigation Bar (CQ.initInPageNav)
    // =========================================================

    let activeInPageNav = null;

    function resolveSectionTarget(sec) {
        if (!sec) return null;
        if (typeof sec === 'string') {
            try {
                return document.querySelector(sec) || document.getElementById(sec.replace(/^#/, ''));
            } catch (_err) {
                return document.getElementById(sec.replace(/^#/, ''));
            }
        }
        if (sec instanceof Element) return sec;
        if (sec.el instanceof Element) return sec.el;
        if (typeof sec.target === 'string') {
            return document.querySelector(sec.target) || document.getElementById(sec.target.replace(/^#/, ''));
        }
        if (sec.target instanceof Element) return sec.target;
        if (typeof sec.id === 'string') {
            return document.getElementById(sec.id.replace(/^#/, '')) || document.querySelector(sec.id);
        }
        return null;
    }

    function resolveSectionLabel(sec, targetEl, fallbackKey) {
        if (sec && typeof sec === 'object' && sec.label) return sec.label;
        if (targetEl) {
            if (targetEl.dataset && targetEl.dataset.navLabel) {
                return targetEl.dataset.navLabel;
            }
            const heading = targetEl.querySelector('h1, h2, h3, .cq-section-title');
            if (heading && heading.textContent && heading.textContent.trim()) {
                return heading.textContent.trim();
            }
        }
        return fallbackKey;
    }

    function isSectionVisible(el) {
        if (!el || !document.body.contains(el)) return false;
        if (el.hidden || el.hasAttribute('hidden')) return false;
        if (el.classList && el.classList.contains('hidden')) return false;
        const style = window.getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden') return false;
        return el.offsetParent !== null || style.position === 'fixed';
    }

    function initInPageNav(arg = []) {
        if (activeInPageNav && typeof activeInPageNav.destroy === 'function') {
            activeInPageNav.destroy();
        }

        const isOptsObj = arg && !Array.isArray(arg) && typeof arg === 'object';
        let sectionList = Array.isArray(isOptsObj ? arg.sections : arg) ? (isOptsObj ? arg.sections : arg) : [];
        const navAriaLabel =
            isOptsObj && typeof arg.ariaLabel === 'string' && arg.ariaLabel.trim()
                ? arg.ariaLabel.trim()
                : 'In-page navigation';

        let navEl = document.getElementById('cq-bottom-nav');
        if (!navEl) {
            navEl = document.createElement('nav');
            navEl.id = 'cq-bottom-nav';
            navEl.className = 'cq-bottom-nav';
            document.body.appendChild(navEl);
        }
        navEl.setAttribute('aria-label', navAriaLabel);
        navEl.innerHTML = '<div class="cq-bottom-nav-inner"></div>';
        const innerEl = navEl.querySelector('.cq-bottom-nav-inner');

        let observer = null;
        let visibleEntries = [];
        let activeKey = '';
        let scrollRaf = null;
        let destroyed = false;

        function setActiveButton(key) {
            if (!innerEl || !key) return;
            activeKey = key;
            innerEl.querySelectorAll('.cq-bottom-nav-btn').forEach((btn) => {
                const isAct = btn.dataset.navKey === key;
                btn.classList.toggle('is-active', isAct);
                if (isAct) btn.setAttribute('aria-current', 'true');
                else btn.removeAttribute('aria-current');
            });
        }

        function computeActiveByScroll() {
            if (!visibleEntries.length) return;
            if (window.scrollY < 40) {
                setActiveButton(visibleEntries[0].key);
                return;
            }
            const docEl = document.documentElement;
            if (window.innerHeight + window.scrollY >= docEl.scrollHeight - 24) {
                setActiveButton(visibleEntries[visibleEntries.length - 1].key);
                return;
            }
            let current = visibleEntries[0].key;
            for (const entry of visibleEntries) {
                const top = entry.el.getBoundingClientRect().top;
                if (top <= 140) {
                    current = entry.key;
                }
            }
            setActiveButton(current);
        }

        function onScrollOrResize() {
            if (destroyed || scrollRaf) return;
            scrollRaf = requestAnimationFrame(() => {
                scrollRaf = null;
                computeActiveByScroll();
            });
        }

        function disconnectObserver() {
            if (observer) {
                observer.disconnect();
                observer = null;
            }
        }

        function refresh(nextSections) {
            if (destroyed) return;
            if (Array.isArray(nextSections)) {
                sectionList = nextSections;
            } else if (nextSections && !Array.isArray(nextSections) && Array.isArray(nextSections.sections)) {
                sectionList = nextSections.sections;
            }

            disconnectObserver();
            innerEl.innerHTML = '';
            visibleEntries = [];

            sectionList.forEach((sec, idx) => {
                const targetEl = resolveSectionTarget(sec);
                if (!isSectionVisible(targetEl)) return;
                const rawKey =
                    typeof sec === 'string'
                        ? sec.replace(/^#/, '')
                        : sec.id || sec.target || sec.label || idx;
                const key = String(rawKey);
                const label = resolveSectionLabel(sec, targetEl, key);
                const icon = sec && typeof sec === 'object' && sec.icon ? sec.icon : '';
                visibleEntries.push({ key, sec, el: targetEl, label, icon });
            });

            if (visibleEntries.length < 2) {
                navEl.hidden = true;
                document.body.classList.remove('has-cq-bottom-nav');
                return;
            }

            visibleEntries.forEach(({ key, el, label, icon: iconName }) => {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'cq-bottom-nav-btn';
                btn.dataset.navKey = key;
                const iconHtml =
                    iconName && typeof iconName === 'string' && Object.prototype.hasOwnProperty.call(ICONS, iconName)
                        ? icon(iconName, { size: 'sm' })
                        : '';
                btn.innerHTML = `${iconHtml}<span>${escapeHTML(label || key)}</span>`;
                btn.addEventListener('click', () => {
                    const top = Math.max(0, el.getBoundingClientRect().top + window.scrollY - 76);
                    window.scrollTo({ top, behavior: 'smooth' });
                    setActiveButton(key);
                });
                innerEl.appendChild(btn);
            });

            navEl.hidden = false;
            document.body.classList.add('has-cq-bottom-nav');

            if (typeof IntersectionObserver === 'function') {
                observer = new IntersectionObserver(
                    (entries) => {
                        const visible = entries.filter((e) => e.isIntersecting);
                        if (!visible.length) return;
                        visible.sort((a, b) => Math.abs(a.boundingClientRect.top - 96) - Math.abs(b.boundingClientRect.top - 96));
                        const match = visibleEntries.find((item) => item.el === visible[0].target);
                        if (match) setActiveButton(match.key);
                    },
                    { rootMargin: '-18% 0px -65% 0px', threshold: [0, 0.25] }
                );
                visibleEntries.forEach(({ el }) => observer.observe(el));
            }

            if (!activeKey || !visibleEntries.some((v) => v.key === activeKey)) {
                setActiveButton(visibleEntries[0].key);
            }
            computeActiveByScroll();
        }

        function destroy() {
            if (destroyed) return;
            destroyed = true;
            disconnectObserver();
            window.removeEventListener('scroll', onScrollOrResize);
            window.removeEventListener('resize', onScrollOrResize);
            if (scrollRaf) {
                cancelAnimationFrame(scrollRaf);
                scrollRaf = null;
            }
            document.body.classList.remove('has-cq-bottom-nav');
            if (navEl && navEl.parentNode) {
                navEl.remove();
            }
            if (activeInPageNav === controller) {
                activeInPageNav = null;
            }
        }

        window.addEventListener('scroll', onScrollOrResize, { passive: true });
        window.addEventListener('resize', onScrollOrResize, { passive: true });

        const controller = { refresh, destroy };
        activeInPageNav = controller;
        refresh();
        return controller;
    }

    function showAccessDeniedBanner() {
        const container = document.querySelector('.cq-container') || document.body;
        const banner = document.createElement('div');
        banner.className = 'cq-alert cq-alert-danger';
        banner.style.margin = '1.5rem auto';
        banner.style.maxWidth = '640px';
        banner.innerHTML = '<strong>Access Denied:</strong> Administrator privileges are required for this page. Redirecting home...';
        container.prepend(banner);
    }

    function renderFooter() {
        if (!document.body || document.querySelector('.cq-footer')) return;

        const footer = document.createElement('footer');
        footer.className = 'cq-footer';
        footer.innerHTML = `
            <div class="cq-footer-inner">
                <div>
                    <span class="cq-footer-brand">${icon('brand', { size: 'sm' })} Code Quest</span>
                    <p class="cq-footer-meta">Gamified coding quests, duels, and community wisdom.</p>
                </div>
                <nav class="cq-footer-links" aria-label="Footer links">
                    <a href="/play" class="cq-footer-link">Play</a>
                    <a href="/duels" class="cq-footer-link">Duels</a>
                    <a href="/daily" class="cq-footer-link">Daily</a>
                    <a href="/blogs" class="cq-footer-link">Blogs</a>
                    <a href="/quizzes" class="cq-footer-link">Quizzes</a>
                    <a href="/leaderboard" class="cq-footer-link">Leaderboard</a>
                    <a href="/npcs/ATTRIBUTION.md" class="cq-footer-link" target="_blank" rel="noopener">NPC Attribution</a>
                </nav>
            </div>
        `;

        const main = document.querySelector('main');
        if (main && main.parentNode === document.body) {
            main.parentNode.insertBefore(footer, main.nextSibling);
            return;
        }
        const firstScript = Array.from(document.body.children).find((el) => el.tagName === 'SCRIPT');
        if (firstScript) {
            document.body.insertBefore(footer, firstScript);
        } else {
            document.body.appendChild(footer);
        }
    }

    function showOfflineAuthPrompt(nextUrl) {
        const container = document.querySelector('.cq-container') || document.querySelector('main') || document.body;
        if (!container) return;
        const existing = document.getElementById('cq-offline-auth-prompt');
        if (existing) existing.remove();

        const card = document.createElement('div');
        card.id = 'cq-offline-auth-prompt';
        card.className = 'cq-alert cq-alert-danger';
        card.setAttribute('role', 'alert');
        card.style.margin = '1.25rem auto';
        card.style.maxWidth = '640px';
        card.innerHTML = `
            <div class="cq-flex-between" style="flex-wrap:wrap; gap:0.75rem;">
                <div>
                    <strong>Connection Unavailable</strong>
                    <div style="margin-top:0.2rem;">Could not verify your session while offline or during a server outage.</div>
                </div>
                <div class="cq-row" style="gap:0.5rem;">
                    <button type="button" class="cq-btn cq-btn-secondary cq-btn-sm" data-cq-retry-auth>${icon('refresh', { size: 'sm' })} <span>Retry</span></button>
                    <a href="${escapeHTML(buildAuthUrl('/login', nextUrl))}" class="cq-btn cq-btn-primary cq-btn-sm">Sign In</a>
                </div>
            </div>
        `;
        card.querySelector('[data-cq-retry-auth]')?.addEventListener('click', () => {
            window.location.reload();
        });
        container.prepend(card);
    }

    async function initShell({ activeNav = '', requireAuth = false, requireAdmin = false, forceRefresh = false } = {}) {
        applyTheme(getThemePreference());
        cleanupLegacyLocalToken();

        let user = null;
        let hud = null;
        let guestChecked = false;
        let needsBgRefresh = false;
        let offlineAuthBlocked = false;

        try {
            const checkedVal = sessionStorage.getItem(AUTH_CHECKED_KEY);
            const checkedAt = Number(sessionStorage.getItem(AUTH_CHECKED_AT_KEY) || 0);
            if (checkedVal === 'guest' && checkedAt > 0 && Date.now() - checkedAt < GUEST_CHECK_TTL_MS) {
                guestChecked = true;
            } else if (checkedVal === 'guest') {
                sessionStorage.removeItem(AUTH_CHECKED_KEY);
                sessionStorage.removeItem(AUTH_CHECKED_AT_KEY);
            }
        } catch (_err) {
            guestChecked = false;
        }

        if (!forceRefresh) {
            const cached = getCachedSession();
            if (cached) {
                user = cached.user;
                hud = cached.hud;
                const cacheAgeMs = typeof cached.cachedAt === 'number' && cached.cachedAt > 0
                    ? Date.now() - cached.cachedAt
                    : Infinity;
                const snap = getEffectiveHeartsSnapshot(hud);
                needsBgRefresh = cacheAgeMs > 30000 || snap.hearts < snap.maxHearts;
                if (user.theme === 'dark' || user.theme === 'light' || user.theme === 'system') {
                    applyTheme(user.theme);
                }
            }
        }

        const shouldFetchMe =
            forceRefresh ||
            (!user && (!guestChecked || requireAuth || requireAdmin));

        if (shouldFetchMe) {
            try {
                const me = await api('/api/auth/me');
                if (me && me.username) {
                    const session = setAuthSession(getToken(), me);
                    if (session) {
                        user = session.user;
                        hud = session.hud;
                    }
                    if (me.theme === 'dark' || me.theme === 'light' || me.theme === 'system') {
                        applyTheme(me.theme);
                    }
                }
            } catch (err) {
                if (err && (err.status === 401 || err.status === 404)) {
                    clearAuth();
                    if (err.status === 401) {
                        try {
                            sessionStorage.setItem(AUTH_CHECKED_KEY, 'guest');
                            sessionStorage.setItem(AUTH_CHECKED_AT_KEY, String(Date.now()));
                        } catch (_ignore) {
                            // ignore
                        }
                    }
                } else if (!err || err.status === undefined || err.status >= 500 || err.name === 'TypeError') {
                    // DB / network error: never restore offline snapshot as a logged-in session on auth-required pages
                    const cachedFallback = getCachedSession();
                    const fallback = requireAuth || requireAdmin ? cachedFallback : (cachedFallback || getOfflineSnapshot());
                    if (fallback && fallback.user) {
                        user = fallback.user;
                        hud = fallback.hud;
                        let safeToken = '';
                        try {
                            const rawToken = sessionStorage.getItem(TOKEN_KEY) || '';
                            if (rawToken && !isJwtExpired(rawToken)) {
                                safeToken = rawToken;
                            }
                        } catch (_ignore) {
                            safeToken = '';
                        }
                        setAuthSession(safeToken, { ...fallback.user, ...fallback.hud });
                        if (user.theme === 'dark' || user.theme === 'light' || user.theme === 'system') {
                            applyTheme(user.theme);
                        }
                        offlineBannerPending = true;
                    } else if (requireAuth || requireAdmin) {
                        offlineAuthBlocked = true;
                        offlineBannerPending = true;
                    }
                }
            }
        }

        renderNavbar({ activeNav, user, hud });
        renderFooter();
        if (offlineBannerPending) {
            showOfflineBanner();
        }
        enhanceFields(document);
        startFieldObserver();
        initTooltips(document);

        if (user && !shouldFetchMe && needsBgRefresh) {
            api('/api/auth/me')
                .then((me) => {
                    if (me && me.username) {
                        const session = setAuthSession(getToken(), me);
                        if (session) {
                            if (me.theme === 'dark' || me.theme === 'light' || me.theme === 'system') {
                                applyTheme(me.theme);
                            }
                            updateHud(session.hud);
                            const navAvatarEl = document.getElementById('cq-nav-user-avatar');
                            if (navAvatarEl) {
                                mountAvatar(navAvatarEl, session.user.avatar, session.user.displayName || session.user.username);
                            }
                        }
                    }
                })
                .catch(() => {
                    // ignore background sync failures silently
                });
        }

        if ((requireAuth || requireAdmin) && !user) {
            const nextRaw = window.location.pathname;
            if (offlineAuthBlocked) {
                showOfflineAuthPrompt(nextRaw);
                return { user: null, hud: null };
            }
            window.location.replace(buildAuthUrl('/login', nextRaw));
            return { user: null, hud: null };
        }

        if (requireAdmin && user && user.role !== 'admin') {
            showAccessDeniedBanner();
            toast('Admin access required', 'error');
            setTimeout(() => {
                window.location.replace('/');
            }, 900);
            return { user: null, hud: null };
        }

        return { user, hud };
    }

    window.CQ = {
        ICONS,
        icon,
        buildAuthUrl,
        SUPPORTED_LANGUAGES,
        TOPICS_BY_LANGUAGE,
        AVATAR_PRESETS,
        LANGUAGE_NPCS,
        pickLanguageNpc,
        isSingleEmoji,
        isAvatarImageUrl,
        validateAvatarInput,
        getAvatarGlyph,
        renderAvatarHtml,
        mountAvatar,
        getToken,
        setToken,
        clearToken,
        clearAuth,
        setAuthSession,
        getCachedUser,
        updateCachedUser,
        decodeJwtPayload,
        isJwtExpired,
        escapeHTML,
        formatDate,
        toast,
        highlightCode,
        enhanceFillBlankBlocks,
        prismLang,
        api,
        logout,
        getEffectiveHeartsSnapshot,
        formatHeartCountdown,
        startHeartTicker,
        updateHud,
        getSystemTheme,
        getThemePreference,
        resolveEffectiveTheme,
        getTheme: getSavedTheme,
        applyTheme,
        enhanceFields,
        initTooltips,
        initInPageNav,
        modal,
        confirm,
        createDataTable,
        createCodeEditor,
        mountCodeChallenge,
        renderCodeChallengeResults,
        showOfflineBanner,
        getOfflineSnapshot,
        initShell,
    };
})();
