(function () {
    'use strict';

    const CONTRIBUTIONS_PAGE_SIZE = 8;

    const BADGE_ICON_MAP = {
        first_solve: 'swords',
        streak_3: 'flame',
        streak_7: 'star',
        streak_30: 'award',
        topic_master: 'award',
        polyglot: 'layers',
        bug_hunter: 'alert',
        daily_hero: 'calendar',
        community_author: 'edit',
        quiz_creator: 'help',
        xp_500: 'zap',
        xp_2000: 'trophy',
    };

    const PROFILE_SECTION_TARGETS = {
        overview: '#section-overview',
        diagnostic: '#section-diagnostic',
        mastery: '#section-mastery',
        badges: '#section-badges',
        contributions: '#section-contributions',
    };

    const state = {
        currentUser: null,
        profile: null,
        isOwnProfile: false,
        allContributionHtml: [],
        showAllContributions: false,
    };

    function isValidHttpsImageUrl(value) {
        if (typeof CQ.isImageAvatar === 'function') {
            return CQ.isImageAvatar(value);
        }
        if (typeof value !== 'string') return false;
        const trimmed = value.trim();
        if (!trimmed || trimmed.length > 500) return false;
        if (/[\s\u0000-\u001F\u007F]/.test(trimmed)) return false;
        try {
            const parsed = new URL(trimmed);
            return parsed.protocol === 'https:' && Boolean(parsed.hostname);
        } catch (_err) {
            return false;
        }
    }

    function mountAvatar(el, avatar, displayName) {
        if (!el) return;
        if (typeof CQ.mountAvatar === 'function') {
            CQ.mountAvatar(el, avatar, displayName);
            return;
        }
        el.innerHTML = '';
        const trimmed = typeof avatar === 'string' ? avatar.trim() : '';
        if (isValidHttpsImageUrl(trimmed)) {
            const img = document.createElement('img');
            img.className = 'cq-avatar-img';
            img.alt = `${displayName || 'User'} avatar`;
            img.loading = 'lazy';
            img.decoding = 'async';
            img.src = trimmed;
            img.addEventListener('error', () => {
                el.textContent = CQ.getAvatarGlyph('default_coder', displayName);
            });
            el.appendChild(img);
            return;
        }
        el.textContent = CQ.getAvatarGlyph(trimmed || 'default_coder', displayName);
    }

    function getUsernameFromUrl() {
        const parts = window.location.pathname.split('/').filter(Boolean);
        if (parts[0] === 'u' && parts[1]) {
            return decodeURIComponent(parts[1]);
        }
        const qs = new URLSearchParams(window.location.search);
        return qs.get('username') || '';
    }

    function getProfileTabFromUrl() {
        const parts = window.location.pathname.split('/').filter(Boolean);
        if (parts[0] === 'u' && parts[1] && parts[2]) {
            try {
                return decodeURIComponent(parts[2]).trim().toLowerCase();
            } catch (_err) {
                return String(parts[2]).trim().toLowerCase();
            }
        }
        return '';
    }

    function safeInternalHref(rawUrl, fallback = '/play') {
        if (typeof rawUrl !== 'string') return fallback;
        const trimmed = rawUrl.trim();
        if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return fallback;
        return trimmed;
    }

    function renderHero(profile) {
        const hero = document.getElementById('profile-hero-card');
        if (!hero) return;
        document.title = `@${profile.username} — Code Quest`;

        const ownerActionsHtml = state.isOwnProfile
            ? '<a href="/profile/account" class="cq-btn cq-btn-secondary cq-btn-sm">Edit Profile &amp; Settings</a>'
            : '';

        hero.innerHTML = `
            <div class="profile-hero">
                <div class="cq-row" style="gap: 1rem; align-items: center;">
                    <div id="public-profile-avatar" class="profile-avatar-lg" aria-hidden="true"></div>
                    <div>
                        <div class="cq-row" style="gap: 0.5rem; align-items: center; flex-wrap: wrap;">
                            <h1 style="margin: 0; font-size: 1.6rem;">${CQ.escapeHTML(profile.displayName || profile.username)}</h1>
                            <span class="cq-badge cq-badge-accent">${CQ.escapeHTML(profile.rankTitle || 'Apprentice Coder')}</span>
                        </div>
                        <div class="cq-muted" style="margin-top: 0.2rem;">
                            @${CQ.escapeHTML(profile.username)}
                            ${profile.joinedAt ? ` · Joined ${CQ.escapeHTML(CQ.formatDate(profile.joinedAt))}` : ''}
                        </div>
                        <p style="margin: 0.55rem 0 0; max-width: 620px; line-height: 1.45;">
                            ${profile.bio ? CQ.escapeHTML(profile.bio) : '<span class="cq-muted">No bio added yet.</span>'}
                        </p>
                    </div>
                </div>
                ${ownerActionsHtml}
            </div>

            <div class="profile-stat-grid">
                <div class="profile-stat-box">
                    <div class="profile-stat-val">${Number(profile.xp || 0).toLocaleString()}</div>
                    <div class="profile-stat-lbl">Total XP</div>
                </div>
                <div class="profile-stat-box">
                    <div class="profile-stat-val">${CQ.icon('flame', { size: 'sm' })} ${Number(profile.streakCount || 0)}</div>
                    <div class="profile-stat-lbl">Current Streak</div>
                </div>
                <div class="profile-stat-box">
                    <div class="profile-stat-val">${CQ.icon('star', { size: 'sm' })} ${Number(profile.longestStreak || 0)}</div>
                    <div class="profile-stat-lbl">Longest Streak</div>
                </div>
                <div class="profile-stat-box">
                    <div class="profile-stat-val">${CQ.icon('edit', { size: 'sm' })} ${Number(profile.publishedBlogsCount || 0)}</div>
                    <div class="profile-stat-lbl">Approved Blogs</div>
                </div>
                <div class="profile-stat-box">
                    <div class="profile-stat-val">${CQ.icon('layers', { size: 'sm' })} ${Number(profile.publishedQuizzesCount || 0)}</div>
                    <div class="profile-stat-lbl">Approved Quizzes</div>
                </div>
            </div>
        `;

        mountAvatar(
            document.getElementById('public-profile-avatar'),
            profile.avatar,
            profile.displayName || profile.username
        );
    }

    function renderDiagnostic(diagnostic) {
        const section = document.getElementById('section-diagnostic');
        const body = document.getElementById('profile-diagnostic-body');
        if (!body) return;

        if (!diagnostic) {
            body.innerHTML =
                '<div class="cq-muted">Diagnostic data is not available right now. Complete a few challenges to generate personalized insights.</div>';
            if (section) section.hidden = false;
            return;
        }

        const weakTopics = Array.isArray(diagnostic.weakTopics) ? diagnostic.weakTopics : [];
        const nodes = Array.isArray(diagnostic.recommendedNodes) ? diagnostic.recommendedNodes : [];
        const blogs = Array.isArray(diagnostic.recommendedBlogs) ? diagnostic.recommendedBlogs : [];

        const tipHtml = diagnostic.aiCoachingTip
            ? `
                <div class="cq-alert" style="margin-bottom: 0.9rem; border-color: var(--cq-accent); background: var(--cq-accent-soft);">
                    <strong>${CQ.icon('sparkles', { size: 'sm' })} AI Coaching Tip:</strong> ${CQ.escapeHTML(diagnostic.aiCoachingTip)}
                </div>
            `
            : '';

        const weakHtml = weakTopics.length
            ? `
                <div style="margin-bottom: 1rem;">
                    <div class="cq-label" style="margin-bottom: 0.45rem;">Weak Topics &amp; Practice Links</div>
                    <div class="cq-stack" style="gap: 0.5rem;">
                        ${weakTopics
                            .map((wt) => {
                                const nodeUrl = safeInternalHref(
                                    wt.nodeLink,
                                    `/play/${encodeURIComponent(wt.language || 'Python')}?topic=${encodeURIComponent(wt.topic || 'Fundamentals')}`
                                );
                                const accPart =
                                    typeof wt.accuracy === 'number'
                                        ? `${Math.round(wt.accuracy)}% accuracy · `
                                        : '';
                                return `
                                    <div class="cq-flex-between" style="padding: 0.65rem 0.85rem; border-radius: var(--cq-radius-sm); border: 1px solid var(--cq-border); background: var(--cq-surface-2); gap: 0.75rem; flex-wrap: wrap;">
                                        <div>
                                            <strong>${CQ.escapeHTML(wt.language || '')} · ${CQ.escapeHTML(wt.topic || 'Fundamentals')}</strong>
                                            <div class="cq-muted" style="font-size: 0.82rem;">
                                                ${CQ.escapeHTML(accPart)}${CQ.escapeHTML(String(wt.failCount ?? 0))} failures · Weakness Score: ${CQ.escapeHTML(String(wt.score ?? 0))}
                                            </div>
                                        </div>
                                        <a href="${CQ.escapeHTML(nodeUrl)}" class="cq-btn cq-btn-secondary cq-btn-sm">Play Topic ${CQ.icon('arrow-right', { size: 'sm' })}</a>
                                    </div>
                                `;
                            })
                            .join('')}
                    </div>
                </div>
            `
            : '';

        const nodesHtml = nodes.length
            ? `
                <div style="margin-bottom: 1rem;">
                    <div class="cq-label" style="margin-bottom: 0.45rem;">Recommended Play Tracks</div>
                    <div class="cq-row" style="gap: 0.5rem; flex-wrap: wrap;">
                        ${nodes
                            .map((node) => {
                                const href = safeInternalHref(
                                    node.url,
                                    `/play/${encodeURIComponent(node.language || 'Python')}?topic=${encodeURIComponent(node.topic || 'Fundamentals')}`
                                );
                                const label = node.label || `${node.language || 'Python'}: ${node.topic || 'Fundamentals'}`;
                                return `<a href="${CQ.escapeHTML(href)}" class="cq-btn cq-btn-secondary cq-btn-sm">${CQ.icon('play', { size: 'sm' })} ${CQ.escapeHTML(label)}</a>`;
                            })
                            .join('')}
                    </div>
                </div>
            `
            : '';

        const blogsHtml = blogs.length
            ? `
                <div>
                    <div class="cq-label" style="margin-bottom: 0.45rem;">Recommended Study Blogs</div>
                    <div class="cq-row" style="gap: 0.5rem; flex-wrap: wrap;">
                        ${blogs
                            .map((b) => {
                                const blogUrl = safeInternalHref(
                                    b.url || (b.slug ? `/blogs/${encodeURIComponent(b.slug)}` : '/blogs'),
                                    '/blogs'
                                );
                                return `
                                    <a href="${CQ.escapeHTML(blogUrl)}" class="cq-pill" style="display: inline-flex; align-items: center; gap: 0.4rem; padding: 0.4rem 0.75rem; border: 1px solid var(--cq-border); background: var(--cq-surface-2); font-weight: 600;">
                                        <span>${CQ.icon('book', { size: 'sm' })} ${CQ.escapeHTML(b.title || 'Community Article')}</span>
                                        <span class="cq-badge cq-badge-accent">${CQ.escapeHTML(b.language || 'General')}</span>
                                    </a>
                                `;
                            })
                            .join('')}
                    </div>
                </div>
            `
            : '';

        body.innerHTML = `
            <div style="margin-bottom: 0.85rem;">
                ${diagnostic.weekKey ? `<span class="cq-badge" style="margin-bottom: 0.45rem;">Week ${CQ.escapeHTML(diagnostic.weekKey)}</span>` : ''}
                <p style="margin: 0.25rem 0 0; line-height: 1.55;">${CQ.escapeHTML(diagnostic.summary || 'Weekly diagnostic ready.')}</p>
            </div>
            ${tipHtml}
            ${weakHtml}
            ${nodesHtml}
            ${blogsHtml}
        `;

        if (section) section.hidden = false;
    }

    async function loadDiagnostic({ forceRefresh = false } = {}) {
        const section = document.getElementById('section-diagnostic');
        const body = document.getElementById('profile-diagnostic-body');
        if (!state.isOwnProfile) {
            if (section) section.hidden = true;
            return;
        }

        if (section) section.hidden = false;

        try {
            const url = forceRefresh ? '/api/player/diagnostic?refresh=1' : '/api/player/diagnostic';
            const res = await CQ.api(url);
            const diagnostic = res && res.diagnostic ? res.diagnostic : res;
            renderDiagnostic(diagnostic);
            if (forceRefresh) {
                CQ.toast('Weekly diagnostic refreshed!', 'success');
            }
        } catch (err) {
            if (body) {
                body.innerHTML = `<div class="cq-muted">${CQ.escapeHTML(err.message || 'Unable to load weekly diagnostic right now.')}</div>`;
            }
        }
    }

    function renderLanguageMastery(languageStats) {
        const container = document.getElementById('language-mastery-list');
        if (!container) return;
        const stats = languageStats && typeof languageStats === 'object' ? languageStats : {};
        const languages = CQ.SUPPORTED_LANGUAGES || ['Java', 'Python', 'C/C++', 'Web', 'JavaScript/TypeScript', 'SQL'];
        const tracksPill = document.querySelector('#section-mastery .cq-card-header .cq-pill');
        if (tracksPill) {
            tracksPill.textContent = `${languages.length} ${languages.length === 1 ? 'Track' : 'Tracks'}`;
        }

        const maxXp = Math.max(
            200,
            ...languages.map((lang) => (stats[lang] && Number(stats[lang].xp)) || 0)
        );

        container.innerHTML = languages
            .map((lang) => {
                const entry = stats[lang] || {};
                const xp = Number(entry.xp || 0);
                const solved = Number(entry.solved || 0);
                const attempted = Number(entry.attempted || 0);
                const correct = Number(entry.correct || 0);
                const accuracy = attempted > 0 ? Math.round((correct / attempted) * 100) : 0;
                const topicsDone = Array.isArray(entry.topicsCompleted) ? entry.topicsCompleted.length : 0;
                const pct = xp > 0 ? Math.max(6, Math.min(100, Math.round((xp / maxXp) * 100))) : 0;

                return `
                    <div class="mastery-row">
                        <div class="cq-flex-between" style="font-size: 0.9rem;">
                            <strong>${CQ.escapeHTML(lang)}</strong>
                            <span class="cq-muted">${xp} XP · ${solved} solved${attempted > 0 ? ` (${accuracy}% acc)` : ''}${topicsDone > 0 ? ` · ${topicsDone} topics` : ''}</span>
                        </div>
                        <div class="mastery-bar-track" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100">
                            <div class="mastery-bar-fill" style="width: ${pct}%;"></div>
                        </div>
                    </div>
                `;
            })
            .join('');
    }

    function renderBadges(badges) {
        const grid = document.getElementById('badges-grid');
        const pill = document.getElementById('badges-count-pill');
        if (!grid) return;
        const list = Array.isArray(badges) ? badges : [];
        if (pill) pill.textContent = `${list.length} ${list.length === 1 ? 'badge' : 'badges'}`;

        if (!list.length) {
            grid.innerHTML = '<div class="cq-empty" style="grid-column: 1 / -1;">No badges earned yet.</div>';
            return;
        }

        grid.innerHTML = list
            .map(
                (b) => {
                    const badgeIconName = BADGE_ICON_MAP[b.id] || 'medal';
                    return `
                <div class="badge-card">
                    <div class="badge-icon" aria-hidden="true">${CQ.icon(badgeIconName, { size: 'lg' })}</div>
                    <div>
                        <div style="font-weight: 700; font-size: 0.95rem;">${CQ.escapeHTML(b.name || b.id)}</div>
                        <div class="cq-muted" style="font-size: 0.82rem; margin-top: 0.15rem;">${CQ.escapeHTML(b.description || '')}</div>
                        ${b.earnedAt ? `<div class="cq-muted" style="font-size: 0.75rem; margin-top: 0.25rem;">${CQ.escapeHTML(CQ.formatDate(b.earnedAt))}</div>` : ''}
                    </div>
                </div>
            `;
                }
            )
            .join('');
    }

    function renderContributionsPage() {
        const list = document.getElementById('contributions-list');
        const toggleWrap = document.getElementById('contributions-toggle-wrap');
        const toggleBtn = document.getElementById('contributions-toggle-btn');
        const countPill = document.getElementById('contributions-count-pill');
        if (!list) return;

        const total = state.allContributionHtml.length;
        if (countPill) {
            countPill.textContent = `${total}`;
            countPill.classList.toggle('hidden', total === 0);
        }

        const visibleItems = state.showAllContributions
            ? state.allContributionHtml
            : state.allContributionHtml.slice(0, CONTRIBUTIONS_PAGE_SIZE);

        list.innerHTML = visibleItems.join('');

        if (toggleWrap && toggleBtn) {
            const needsToggle = total > CONTRIBUTIONS_PAGE_SIZE;
            toggleWrap.classList.toggle('hidden', !needsToggle);
            toggleWrap.hidden = !needsToggle;
            toggleBtn.textContent = state.showAllContributions
                ? 'Show less'
                : `Show all (${total})`;
        }
    }

    async function loadRecentContributions(profile) {
        const total = (profile.publishedBlogsCount || 0) + (profile.publishedQuizzesCount || 0);
        const section = document.getElementById('section-contributions');
        if (!total) {
            if (section) section.hidden = true;
            return;
        }

        try {
            const authorParam = encodeURIComponent(profile.username);
            const [blogsRes, quizzesRes] = await Promise.all([
                CQ.api(`/api/blogs?author=${authorParam}&limit=50`),
                CQ.api(`/api/quizzes?author=${authorParam}&limit=50`),
            ]);
            const uname = profile.username.toLowerCase();
            const userBlogs = (blogsRes.blogs || []).filter(
                (b) => !b.authorId?.username || b.authorId.username.toLowerCase() === uname
            );
            const userQuizzes = (quizzesRes.quizzes || []).filter(
                (q) => !q.authorId?.username || q.authorId.username.toLowerCase() === uname
            );

            if (!userBlogs.length && !userQuizzes.length) {
                if (section) section.hidden = true;
                return;
            }

            state.allContributionHtml = [
                ...userBlogs.map((b) => `
                    <div class="cq-card" style="padding: 0.9rem;">
                        <div class="cq-row" style="gap: 0.4rem; margin-bottom: 0.4rem;">
                            <span class="cq-badge cq-badge-accent">Blog</span>
                            <span class="cq-badge">${CQ.escapeHTML(b.language || 'General')}</span>
                        </div>
                        <a href="/blogs/${encodeURIComponent(b.slug)}" style="font-weight: 600; color: inherit; text-decoration: none;">${CQ.escapeHTML(b.title)}</a>
                        <div class="cq-muted" style="font-size: 0.82rem; margin-top: 0.35rem;">${CQ.icon('arrow-up', { size: 'sm' })} ${Number(b.upvoteCount || 0)} · ${CQ.icon('eye', { size: 'sm' })} ${Number(b.views || 0)}</div>
                    </div>
                `),
                ...userQuizzes.map((q) => `
                    <div class="cq-card" style="padding: 0.9rem;">
                        <div class="cq-row" style="gap: 0.4rem; margin-bottom: 0.4rem;">
                            <span class="cq-badge cq-badge-success">Quiz</span>
                            <span class="cq-badge">${CQ.escapeHTML(q.language)}</span>
                        </div>
                        <a href="/quizzes/${encodeURIComponent(q.slug)}" style="font-weight: 600; color: inherit; text-decoration: none;">${CQ.escapeHTML(q.title)}</a>
                        <div class="cq-muted" style="font-size: 0.82rem; margin-top: 0.35rem;">${CQ.icon('help', { size: 'sm' })} ${Number(q.questionCount || 0)} questions · ${CQ.icon('play', { size: 'sm' })} ${Number(q.playCount || 0)} plays</div>
                    </div>
                `),
            ];
            state.showAllContributions = false;
            if (section) section.hidden = false;
            renderContributionsPage();
        } catch (_err) {
            if (section) section.hidden = true;
        }
    }

    document.addEventListener('DOMContentLoaded', async () => {
        try {
            const { user } = await CQ.initShell({
                activeNav: 'profile',
                requireAuth: false,
            });
            state.currentUser = user || null;
        } catch (_err) {
            state.currentUser = null;
        }

        const username = getUsernameFromUrl();
        const requestedTab = getProfileTabFromUrl();
        const hero = document.getElementById('profile-hero-card');
        if (!username) {
            if (hero) hero.innerHTML = '<div class="cq-empty">Username is missing.</div>';
            return;
        }

        const refreshDiagnosticBtn = document.getElementById('refresh-diagnostic-btn');
        if (refreshDiagnosticBtn) {
            refreshDiagnosticBtn.addEventListener('click', async () => {
                refreshDiagnosticBtn.disabled = true;
                const origHtml = refreshDiagnosticBtn.innerHTML;
                refreshDiagnosticBtn.textContent = 'Refreshing...';
                try {
                    await loadDiagnostic({ forceRefresh: true });
                } finally {
                    refreshDiagnosticBtn.disabled = false;
                    refreshDiagnosticBtn.innerHTML = origHtml;
                }
            });
        }

        const contributionsToggleBtn = document.getElementById('contributions-toggle-btn');
        if (contributionsToggleBtn) {
            contributionsToggleBtn.addEventListener('click', () => {
                state.showAllContributions = !state.showAllContributions;
                renderContributionsPage();
            });
        }

        try {
            const profile = await CQ.api(`/api/user/profile/${encodeURIComponent(username)}`);
            state.profile = profile;
            state.isOwnProfile = Boolean(
                state.currentUser &&
                state.currentUser.username &&
                profile.username &&
                state.currentUser.username.toLowerCase() === profile.username.toLowerCase()
            );

            renderHero(profile);
            renderLanguageMastery(profile.languageStats);
            renderBadges(profile.badges);

            await Promise.all([
                loadDiagnostic({ forceRefresh: false }),
                loadRecentContributions(profile),
            ]);

            if (requestedTab && PROFILE_SECTION_TARGETS[requestedTab]) {
                const targetEl = document.querySelector(PROFILE_SECTION_TARGETS[requestedTab]);
                if (targetEl && !targetEl.hidden) {
                    targetEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }
            }
        } catch (err) {
            if (hero) {
                hero.innerHTML = `<div class="cq-empty">${CQ.escapeHTML(err.message || 'Coder profile not found.')}</div>`;
            }
            const masteryList = document.getElementById('language-mastery-list');
            const badgesGrid = document.getElementById('badges-grid');
            if (masteryList) masteryList.innerHTML = '';
            if (badgesGrid) badgesGrid.innerHTML = '';
        }
    });
})();
