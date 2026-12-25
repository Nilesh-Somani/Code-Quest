(function () {
    'use strict';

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

    const state = {
        scope: 'global',
        language: 'Python',
        currentUser: null,
    };

    function scoreLabel(scope) {
        if (scope === 'weekly') return 'Weekly XP';
        if (scope === 'language') return `${state.language} XP`;
        if (scope === 'elo') return 'Duel ELO';
        return 'Total XP';
    }

    function formatDuelRecord(duelStats) {
        const wins = Number(duelStats?.wins || 0);
        const losses = Number(duelStats?.losses || 0);
        const draws = Number(duelStats?.draws || 0);
        return `${wins}W / ${losses}L${draws > 0 ? ` / ${draws}D` : ''}`;
    }

    function formatEntryScore(entry) {
        if (state.scope === 'elo') {
            return `${Number(entry?.score || entry?.eloRating || 1200).toLocaleString()} ELO`;
        }
        return `${Number(entry?.score || 0).toLocaleString()} XP`;
    }

    function renderPodium(entries) {
        const podiumEl = document.getElementById('podium-section');
        if (!podiumEl) return;

        if (!entries || entries.length === 0) {
            podiumEl.innerHTML = '';
            podiumEl.hidden = true;
            return;
        }

        podiumEl.hidden = false;
        const top3 = entries.slice(0, 3).map((entry, idx) => ({
            ...entry,
            rank: Number(entry?.rank) || idx + 1,
        }));
        const order = top3.length === 3 ? [top3[1], top3[0], top3[2]] : top3;
        const medalColors = { 1: 'var(--cq-warn)', 2: 'var(--cq-muted)', 3: 'var(--cq-bronze, #b45309)' };
        const tierClasses = { 1: 'is-first', 2: 'is-second', 3: 'is-third' };

        podiumEl.innerHTML = order
            .map((entry) => {
                const rankNum = Number(entry.rank);
                const profileHref = `/u/${encodeURIComponent(entry.username)}`;
                const avatarHtml = CQ.renderAvatarHtml(entry.avatar, entry.displayName || entry.username);
                const medalHtml =
                    rankNum >= 1 && rankNum <= 3
                        ? `${CQ.icon('medal', { size: 'lg' })}<span>#${rankNum}</span>`
                        : `<span>#${rankNum}</span>`;
                return `
                    <article class="lb-podium-card ${tierClasses[rankNum] || ''}">
                        <div class="lb-medal" aria-label="Rank ${rankNum}" style="display:inline-flex; align-items:center; justify-content:center; gap:0.25rem; font-size:1.1rem; font-weight:800; color:${medalColors[rankNum] || 'var(--cq-text)'};">${medalHtml}</div>
                        <div class="lb-avatar" style="margin: 0 auto 0.5rem;">${avatarHtml}</div>
                        <div style="margin-bottom: 0.25rem;">
                            <a class="lb-user-link" href="${profileHref}">${CQ.escapeHTML(entry.displayName || entry.username)}</a>
                        </div>
                        <div class="lb-muted" style="margin-bottom: 0.5rem;">@${CQ.escapeHTML(entry.username)}</div>
                        <div style="margin-bottom: 0.5rem;">
                            <span class="cq-badge cq-badge-accent">${CQ.escapeHTML(entry.rankTitle)}</span>
                        </div>
                        <div class="lb-score">${formatEntryScore(entry)}</div>
                        <div class="lb-muted" style="margin-top: 0.4rem; display:inline-flex; align-items:center; gap:0.3rem; flex-wrap:wrap; justify-content:center;">
                            ${
                                state.scope === 'elo'
                                    ? `${CQ.icon('swords', { size: 'sm' })} ${CQ.escapeHTML(formatDuelRecord(entry.duelStats))} · ${CQ.icon('award', { size: 'sm' })} ${Number(entry.badgeCount || 0)} badges`
                                    : `${CQ.icon('flame', { size: 'sm' })} ${Number(entry.streakCount || 0)} streak · ${CQ.icon('award', { size: 'sm' })} ${Number(entry.badgeCount || 0)} badges`
                            }
                        </div>
                    </article>
                `;
            })
            .join('');
    }

    function renderTable(entries) {
        const bodyEl = document.getElementById('leaderboard-body');
        const countPill = document.getElementById('player-count-pill');
        const headingEl = document.getElementById('table-heading');
        if (!bodyEl) return;

        const label = scoreLabel(state.scope);
        const isElo = state.scope === 'elo';
        if (headingEl) {
            headingEl.textContent =
                state.scope === 'weekly'
                    ? 'Weekly Sprint Rankings'
                    : state.scope === 'language'
                        ? `${state.language} Mastery Rankings`
                        : isElo
                            ? '1v1 Duel ELO Rankings'
                            : 'Global All-Time Rankings';
        }
        if (countPill) {
            countPill.textContent = `${entries.length} ${entries.length === 1 ? 'player' : 'players'}`;
        }

        if (!entries || entries.length === 0) {
            bodyEl.innerHTML = '<div class="cq-empty">No ranked players found for this scope yet.</div>';
            return;
        }

        const myUsername = state.currentUser && state.currentUser.username ? state.currentUser.username.toLowerCase() : '';

        const rows = entries
            .map((entry) => {
                const isMe = myUsername && entry.username && entry.username.toLowerCase() === myUsername;
                const profileHref = `/u/${encodeURIComponent(entry.username)}`;
                const avatarHtml = CQ.renderAvatarHtml(entry.avatar, entry.displayName || entry.username);
                return `
                    <tr class="${isMe ? 'is-me' : ''}">
                        <td><strong>#${Number(entry.rank)}</strong></td>
                        <td>
                            <div class="cq-row" style="gap: 0.65rem; align-items: center;">
                                <span class="lb-avatar lb-avatar-sm">${avatarHtml}</span>
                                <div>
                                    <a class="lb-user-link" href="${profileHref}">${CQ.escapeHTML(entry.displayName || entry.username)}</a>
                                    <div class="lb-muted">@${CQ.escapeHTML(entry.username)}</div>
                                </div>
                            </div>
                        </td>
                        <td><span class="cq-badge">${CQ.escapeHTML(entry.rankTitle)}</span></td>
                        <td>${isElo ? `${CQ.icon('swords', { size: 'sm' })} ${CQ.escapeHTML(formatDuelRecord(entry.duelStats))}` : `${CQ.icon('flame', { size: 'sm' })} ${Number(entry.streakCount || 0)}`}</td>
                        <td>${CQ.icon('award', { size: 'sm' })} ${Number(entry.badgeCount || 0)}</td>
                        <td class="lb-score">${formatEntryScore(entry)}</td>
                    </tr>
                `;
            })
            .join('');

        bodyEl.innerHTML = `
            <table class="lb-table">
                <thead>
                    <tr>
                        <th>Rank</th>
                        <th>Coder</th>
                        <th>Rank Title</th>
                        <th>${isElo ? 'W / L Record' : 'Streak'}</th>
                        <th>Badges</th>
                        <th>${CQ.escapeHTML(label)}</th>
                    </tr>
                </thead>
                <tbody>${rows}</tbody>
            </table>
        `;
    }

    function renderYourRank(currentUserRank) {
        const card = document.getElementById('your-rank-card');
        if (!card) return;

        if (!currentUserRank) {
            card.hidden = true;
            return;
        }

        card.hidden = false;
        document.getElementById('your-rank-pos').textContent = `#${Number(currentUserRank.rank)}`;
        const nameEl = document.getElementById('your-rank-name');
        if (state.currentUser) {
            nameEl.textContent = `${state.currentUser.displayName || state.currentUser.username} (You)`;
            const link = document.getElementById('your-profile-link');
            if (link && state.currentUser.username) {
                link.href = `/u/${encodeURIComponent(state.currentUser.username)}`;
            }
        }
        const titleEl = document.getElementById('your-rank-title');
        if (titleEl) {
            const baseTitle = currentUserRank.rankTitle || 'Apprentice Coder';
            titleEl.textContent =
                state.scope === 'elo' && currentUserRank.duelStats
                    ? `${baseTitle} · ${formatDuelRecord(currentUserRank.duelStats)}`
                    : baseTitle;
        }
        const scoreEl = document.getElementById('your-rank-score');
        if (scoreEl) {
            scoreEl.textContent = formatEntryScore(currentUserRank);
        }
    }

    async function loadLeaderboard() {
        const bodyEl = document.getElementById('leaderboard-body');
        if (bodyEl) {
            bodyEl.innerHTML = '<div class="cq-empty">Loading leaderboard...</div>';
        }

        const params = new URLSearchParams({ scope: state.scope, limit: '50' });
        if (state.scope === 'language') {
            params.set('language', state.language);
        }

        try {
            const data = await CQ.api(`/api/leaderboard?${params.toString()}`);
            const list = Array.isArray(data.leaderboard) ? data.leaderboard : [];
            renderPodium(list);
            renderTable(list);
            renderYourRank(data.currentUserRank || null);
        } catch (err) {
            if (bodyEl) {
                bodyEl.innerHTML = `<div class="cq-empty">${CQ.escapeHTML(err.message || 'Failed to load leaderboard.')}</div>`;
            }
            CQ.toast(err.message || 'Failed to load leaderboard', 'error');
        }
    }

    function buildLeaderboardPath() {
        if (state.scope === 'language') {
            return `/leaderboard/language/${encodeURIComponent(toLanguageSlug(state.language))}`;
        }
        if (state.scope === 'weekly' || state.scope === 'elo') {
            return `/leaderboard/${encodeURIComponent(state.scope)}`;
        }
        return '/leaderboard';
    }

    function syncUrlParams() {
        const nextPath = buildLeaderboardPath();
        const hash = window.location.hash || '';
        window.history.replaceState(null, '', `${nextPath}${hash}`);
    }

    function syncTabAccessibility() {
        const tabs = document.querySelectorAll('#scope-tabs .cq-tab');
        const rankingsSection = document.getElementById('rankings-section');
        tabs.forEach((t) => {
            const active = (t.dataset.scope || 'global') === state.scope;
            t.classList.toggle('active', active);
            t.setAttribute('aria-selected', active ? 'true' : 'false');
            if (active && rankingsSection && t.id) {
                rankingsSection.setAttribute('aria-labelledby', t.id);
            }
        });
    }

    function setupTabs() {
        const tabs = document.querySelectorAll('#scope-tabs .cq-tab');
        const langBar = document.getElementById('language-filter-bar');
        const langSelect = document.getElementById('language-select');

        tabs.forEach((btn) => {
            btn.addEventListener('click', () => {
                const nextScope = btn.dataset.scope || 'global';
                if (state.scope === nextScope) return;
                state.scope = nextScope;

                syncTabAccessibility();

                if (langBar) {
                    langBar.hidden = state.scope !== 'language';
                }
                syncUrlParams();
                loadLeaderboard();
            });
        });

        if (langSelect) {
            langSelect.addEventListener('change', () => {
                state.language = langSelect.value;
                if (state.scope === 'language') {
                    syncUrlParams();
                    loadLeaderboard();
                }
            });
        }
    }

    document.addEventListener('DOMContentLoaded', async () => {
        try {
            const { user } = await CQ.initShell({
                activeNav: 'leaderboard',
                requireAuth: false,
            });
            state.currentUser = user || null;
        } catch (_err) {
            state.currentUser = null;
        }

        const pathMatch = window.location.pathname.match(/^\/leaderboard(?:\/([^/]+)(?:\/([^/]+))?)?\/?$/i);
        const pathScope = pathMatch && pathMatch[1] ? decodeURIComponent(pathMatch[1]).toLowerCase() : '';
        const pathLangRaw = pathMatch && pathMatch[2] ? decodeURIComponent(pathMatch[2]) : '';

        const params = new URLSearchParams(window.location.search);
        const queryScope = (params.get('scope') || '').trim().toLowerCase();
        const queryLang = (params.get('language') || '').trim();

        const resolvedScope = ['global', 'weekly', 'language', 'elo'].includes(pathScope)
            ? pathScope
            : ['global', 'weekly', 'language', 'elo'].includes(queryScope)
              ? queryScope
              : 'global';
        state.scope = resolvedScope;

        const resolvedLang = fromLanguageSlug(pathLangRaw) || fromLanguageSlug(queryLang);
        const langSelect = document.getElementById('language-select');
        if (resolvedLang && langSelect && Array.from(langSelect.options).some((o) => o.value === resolvedLang)) {
            state.language = resolvedLang;
            langSelect.value = resolvedLang;
        }

        if (window.location.search || pathScope === 'global') {
            syncUrlParams();
        }

        syncTabAccessibility();
        const langBar = document.getElementById('language-filter-bar');
        if (langBar) langBar.hidden = state.scope !== 'language';

        setupTabs();
        await loadLeaderboard();
    });
})();
