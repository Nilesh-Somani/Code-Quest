(function () {
    'use strict';

    const MAX_AVATAR_UPLOAD_BYTES = 2 * 1024 * 1024;
    const ALLOWED_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
    const AVATAR_MODES = ['presets', 'emoji', 'image'];
    const SECTION_TAB_TARGETS = {
        account: '#section-account',
        profile: '#section-account',
        appearance: '#section-appearance',
        security: '#section-security',
        actions: '#section-links',
        links: '#section-links',
    };

    function getTabFromUrl() {
        const parts = window.location.pathname.split('/').filter(Boolean);
        if (parts[0] === 'profile' && parts[1]) {
            try {
                return decodeURIComponent(parts[1]).trim().toLowerCase();
            } catch (_err) {
                return String(parts[1]).trim().toLowerCase();
            }
        }
        const params = new URLSearchParams(window.location.search);
        return (params.get('tab') || '').trim().toLowerCase();
    }

    const state = {
        user: null,
        savedTheme: 'system',
        selectedAvatar: 'default_coder',
        activeAvatarTab: 'presets',
        inPageNav: null,
        uploadingAvatar: false,
        savedProfileSnapshot: null,
    };

    function isPresetAvatar(value) {
        const presets = CQ.AVATAR_PRESETS || [];
        return presets.some((p) => p.key === String(value || '').trim());
    }

    function isSingleEmoji(value) {
        if (typeof CQ.isSingleEmoji === 'function') {
            return CQ.isSingleEmoji(value);
        }
        if (typeof value !== 'string') return false;
        const trimmed = value.trim();
        if (!trimmed || trimmed.length > 64) return false;
        if (/[\s\u0000-\u001F\u007F]/.test(trimmed)) return false;

        let segments;
        if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
            segments = [...new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(trimmed)].map(
                (s) => s.segment
            );
        } else {
            segments = Array.from(trimmed);
        }
        return segments.length === 1 && /\p{Extended_Pictographic}/u.test(segments[0]);
    }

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

    function syncNavbarAvatar(user) {
        if (!user) return;
        const trigger = document.querySelector('.cq-nav-profile-dropdown .cq-nav-dropdown-trigger');
        if (!trigger) return;

        const existingBadge = trigger.querySelector('.cq-avatar-badge');
        if (existingBadge) {
            mountAvatar(existingBadge, user.avatar, user.displayName || user.username);
            return;
        }

        const firstSpan = trigger.querySelector('span:first-child');
        if (!firstSpan) return;

        firstSpan.innerHTML = '';
        if (isValidHttpsImageUrl(user.avatar)) {
            const badge = document.createElement('span');
            badge.className = 'cq-avatar-badge';
            badge.style.width = '22px';
            badge.style.height = '22px';
            badge.style.verticalAlign = 'middle';
            badge.style.marginRight = '0.35rem';
            mountAvatar(badge, user.avatar, user.displayName || user.username);
            firstSpan.appendChild(badge);
            firstSpan.appendChild(document.createTextNode(`@${user.username}`));
        } else {
            const glyph = CQ.getAvatarGlyph(user.avatar, user.displayName || user.username);
            firstSpan.textContent = `${glyph} @${user.username}`;
        }
    }

    function normalizeThemePreference(value) {
        return value === 'dark' || value === 'light' || value === 'system' ? value : 'system';
    }

    function getThemePreference() {
        if (typeof CQ.getThemePreference === 'function') {
            return normalizeThemePreference(CQ.getThemePreference());
        }
        return state.user ? normalizeThemePreference(state.user.theme) : 'system';
    }

    function updateBioCounter(value) {
        const countEl = document.getElementById('settings-bio-count');
        if (countEl) {
            countEl.textContent = `${String(value || '').length} / 240`;
        }
    }

    function syncThemeControl(themePref, { errorMessage = '' } = {}) {
        const pref = normalizeThemePreference(themePref);
        const select = document.getElementById('settings-theme-select');
        const status = document.getElementById('settings-theme-status');
        if (select && select.value !== pref) {
            select.value = pref;
        }
        if (status) {
            status.setAttribute('aria-live', 'polite');
            if (errorMessage) {
                status.textContent = errorMessage;
                status.style.color = 'var(--cq-danger)';
                return;
            }
            status.style.color = '';
            const effective = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
            if (pref === 'system') {
                status.textContent = `Follows browser or OS preference (${effective} active)`;
            } else {
                status.textContent = pref === 'dark' ? 'Dark theme active' : 'Light theme active';
            }
        }
    }

    function describeAvatar(avatar) {
        const val = String(avatar || 'default_coder').trim();
        const preset = (CQ.AVATAR_PRESETS || []).find((p) => p.key === val);
        if (preset) {
            return {
                mode: 'presets',
                title: `Preset: ${preset.label}`,
                hint: 'Built-in Code Quest avatar preset.',
            };
        }
        if (isValidHttpsImageUrl(val)) {
            return {
                mode: 'image',
                title: 'Custom Image Avatar',
                hint: val,
            };
        }
        if (isSingleEmoji(val)) {
            return {
                mode: 'emoji',
                title: `Custom Emoji: ${val}`,
                hint: 'Single-emoji avatar active.',
            };
        }
        return {
            mode: 'presets',
            title: 'Preset: Coder',
            hint: 'Choose a preset, 1 emoji, or an image.',
        };
    }

    function updateLiveAvatarPreview(avatar, displayName) {
        const chosen = String(avatar || 'default_coder').trim() || 'default_coder';
        state.selectedAvatar = chosen;

        const hiddenInput = document.getElementById('settings-avatar');
        if (hiddenInput) hiddenInput.value = chosen;

        const pickerPreviewEl = document.getElementById('avatar-picker-preview');
        const headerAvatarEl = document.getElementById('settings-header-avatar');
        const resolvedName =
            displayName !== undefined
                ? displayName
                : document.getElementById('settings-display-name')?.value.trim() ||
                  state.user?.displayName ||
                  state.user?.username ||
                  'Coder';

        mountAvatar(pickerPreviewEl, chosen, resolvedName);
        mountAvatar(headerAvatarEl, chosen, resolvedName);

        const info = describeAvatar(chosen);
        const labelEl = document.getElementById('avatar-preview-label');
        const hintEl = document.getElementById('avatar-preview-hint');
        if (labelEl) labelEl.textContent = info.title;
        if (hintEl) hintEl.textContent = info.hint;

        renderAvatarPresets(chosen);
    }

    function switchAvatarTab(mode, { updateUrl = true } = {}) {
        const target = AVATAR_MODES.includes(mode) ? mode : 'presets';
        state.activeAvatarTab = target;

        document.querySelectorAll('[data-avatar-tab]').forEach((tabBtn) => {
            const active = tabBtn.dataset.avatarTab === target;
            tabBtn.classList.toggle('is-active', active);
            tabBtn.setAttribute('aria-selected', active ? 'true' : 'false');
        });

        AVATAR_MODES.forEach((m) => {
            const panel = document.getElementById(`avatar-panel-${m}`);
            if (panel) panel.hidden = m !== target;
        });

        if (updateUrl && window.history && typeof window.history.replaceState === 'function') {
            window.history.replaceState(null, '', `/profile/${encodeURIComponent(target)}`);
        }
    }

    function renderAccountHeader(user, previewOverrides = null) {
        const headerEl = document.getElementById('settings-account-header');
        if (!headerEl || !user) return;

        const displayName =
            previewOverrides && previewOverrides.displayName !== undefined
                ? previewOverrides.displayName || user.username
                : user.displayName || user.username;
        const avatar =
            previewOverrides && previewOverrides.avatar !== undefined
                ? previewOverrides.avatar || 'default_coder'
                : user.avatar || 'default_coder';

        const profileHref = `/u/${encodeURIComponent(user.username)}`;
        const isAdmin = user.role === 'admin';

        const roleBadgeHtml = isAdmin
            ? '<span class="cq-badge cq-badge-warn">admin</span>'
            : `<span class="cq-badge">${CQ.escapeHTML(user.role || 'user')}</span>`;
        const eloBadgeHtml = `<span class="cq-badge cq-badge-accent">${CQ.icon('trophy', { size: 'sm' })} ${CQ.escapeHTML(String(user.eloRating ?? 1200))} ELO</span>`;
        const adminLinkHtml = isAdmin
            ? '<a href="/admin" class="cq-btn cq-btn-secondary cq-btn-sm">Admin Dashboard</a>'
            : '';

        headerEl.innerHTML = `
            <div class="settings-header">
                <div class="cq-row" style="gap: 1rem; align-items: center;">
                    <div id="settings-header-avatar" class="settings-avatar-lg" aria-hidden="true"></div>
                    <div>
                        <div class="cq-row" style="gap: 0.5rem; align-items: center; flex-wrap: wrap;">
                            <h1 style="margin: 0; font-size: 1.5rem;">${CQ.escapeHTML(displayName)}</h1>
                            ${roleBadgeHtml}
                            ${eloBadgeHtml}
                        </div>
                        <div class="cq-muted" style="margin-top: 0.2rem; font-size: 0.92rem;">
                            @${CQ.escapeHTML(user.username)}
                            ${user.rankTitle ? ` · ${CQ.escapeHTML(user.rankTitle)}` : ''}
                        </div>
                    </div>
                </div>
                <div class="cq-row" style="gap: 0.5rem;">
                    ${adminLinkHtml}
                    <a href="${profileHref}" class="cq-btn cq-btn-secondary cq-btn-sm">View Coder Profile ${CQ.icon('arrow-right', { size: 'sm' })}</a>
                </div>
            </div>
        `;

        mountAvatar(document.getElementById('settings-header-avatar'), avatar, displayName);
    }

    function renderAvatarPresets(selectedKey) {
        const bar = document.getElementById('settings-avatar-presets');
        if (!bar) return;

        const presets = CQ.AVATAR_PRESETS || [];
        bar.innerHTML = presets
            .map((preset) => {
                const isActive = preset.key === selectedKey;
                return `
                    <button
                        type="button"
                        class="avatar-choice${isActive ? ' is-active' : ''}"
                        data-avatar-key="${CQ.escapeHTML(preset.key)}"
                        aria-pressed="${isActive ? 'true' : 'false'}"
                    >
                        <span>${CQ.escapeHTML(preset.glyph)} ${CQ.escapeHTML(preset.label)}</span>${isActive ? ` ${CQ.icon('check', { size: 'sm' })}` : ''}
                    </button>
                `;
            })
            .join('');

        bar.querySelectorAll('[data-avatar-key]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const key = btn.dataset.avatarKey;
                updateLiveAvatarPreview(key);
            });
        });
    }

    function renderQuickActions(user) {
        const list = document.getElementById('quick-actions-list');
        if (!list || !user) return;

        const profileHref = `/u/${encodeURIComponent(user.username)}`;
        const diagnosticHref = `${profileHref}/diagnostic`;
        const links = [
            { label: 'View Coder Profile', href: profileHref, badge: '@' + user.username },
            { label: 'View Weekly Diagnostic', href: diagnosticHref, badge: 'Insights' },
            { label: 'Review Deck', href: '/review', badge: 'Practice' },
            { label: 'Creator Studio', href: '/create', badge: 'Author' },
        ];

        if (user.role === 'admin') {
            links.push({ label: 'Admin Dashboard', href: '/admin', badge: 'Admin' });
        }

        list.innerHTML =
            links
                .map(
                    (item) => `
                <a href="${item.href}" class="cq-btn cq-btn-secondary settings-action-link">
                    <span>${CQ.escapeHTML(item.label)}</span>
                    <span class="cq-badge">${CQ.escapeHTML(item.badge)}</span>
                </a>
            `
                )
                .join('') +
            '<button type="button" id="settings-logout-btn" class="cq-btn cq-btn-danger" style="width: 100%; margin-top: 0.35rem;">Log Out</button>';

        const logoutBtn = document.getElementById('settings-logout-btn');
        if (logoutBtn) {
            logoutBtn.addEventListener('click', () => CQ.logout());
        }
    }

    function renderSecurityEmailInfo(user) {
        const section = document.getElementById('section-security');
        if (!section || !user) return;

        let infoCard = document.getElementById('security-email-info');
        if (!infoCard) {
            infoCard = document.createElement('div');
            infoCard.id = 'security-email-info';
            infoCard.className = 'cq-card';
            infoCard.style.marginBottom = '1rem';
            const banner = document.getElementById('email-verify-banner');
            if (banner && banner.parentNode === section) {
                section.insertBefore(infoCard, banner);
            } else {
                section.appendChild(infoCard);
            }
        }

        const emailText = user.email ? String(user.email) : 'Email unavailable';
        const isVerified = user.emailVerified === true;
        const statusBadge = isVerified
            ? `<span class="cq-badge cq-badge-success">${CQ.icon('check', { size: 'sm' })} Verified</span>`
            : '<span class="cq-badge cq-badge-warn">Unverified</span>';

        infoCard.innerHTML = `
            <div class="cq-flex-between" style="flex-wrap: wrap; gap: 0.65rem;">
                <div>
                    <div class="cq-label" style="margin-bottom: 0.15rem;">Account Email</div>
                    <div id="security-email-value" style="font-weight: 600; word-break: break-all;">${CQ.escapeHTML(emailText)}</div>
                </div>
                <div id="security-email-status" aria-live="polite">${statusBadge}</div>
            </div>
        `;
    }

    function updateEmailVerifyBanner(user) {
        const banner = document.getElementById('email-verify-banner');
        const verifiedPill = document.getElementById('email-verified-pill');
        const needsVerify = Boolean(user && user.emailVerified === false);

        if (banner) {
            banner.classList.toggle('hidden', !needsVerify);
            banner.hidden = !needsVerify;
        }
        if (verifiedPill) {
            const isVerified = Boolean(user && user.emailVerified === true);
            verifiedPill.classList.toggle('hidden', !isVerified);
            verifiedPill.hidden = !isVerified;
        }
        renderSecurityEmailInfo(user);
    }

    function captureSavedProfileSnapshot() {
        const displayNameEl = document.getElementById('settings-display-name');
        const bioEl = document.getElementById('settings-bio');
        state.savedProfileSnapshot = {
            displayName: displayNameEl
                ? displayNameEl.value.trim()
                : String(state.user?.displayName || state.user?.username || '').trim(),
            bio: bioEl ? bioEl.value.trim() : String(state.user?.bio || '').trim(),
            avatar: String(state.selectedAvatar || state.user?.avatar || 'default_coder').trim() || 'default_coder',
        };
    }

    function isProfileDirty() {
        if (!state.user || !state.savedProfileSnapshot) return false;
        const displayNameEl = document.getElementById('settings-display-name');
        const bioEl = document.getElementById('settings-bio');
        const currentName = displayNameEl
            ? displayNameEl.value.trim()
            : state.savedProfileSnapshot.displayName;
        const currentBio = bioEl ? bioEl.value.trim() : state.savedProfileSnapshot.bio;
        const currentAvatar = String(state.selectedAvatar || 'default_coder').trim() || 'default_coder';
        return (
            currentName !== state.savedProfileSnapshot.displayName ||
            currentBio !== state.savedProfileSnapshot.bio ||
            currentAvatar !== state.savedProfileSnapshot.avatar
        );
    }

    function populateSettingsForm(user) {
        const displayNameEl = document.getElementById('settings-display-name');
        const bioEl = document.getElementById('settings-bio');
        const emojiInput = document.getElementById('avatar-emoji-input');
        const urlInput = document.getElementById('avatar-url-input');

        if (displayNameEl) displayNameEl.value = user.displayName || user.username || '';
        if (bioEl) bioEl.value = user.bio || '';

        const currentAvatar = user.avatar || 'default_coder';
        if (emojiInput) {
            emojiInput.value = isSingleEmoji(currentAvatar) ? currentAvatar : '';
        }
        if (urlInput) {
            urlInput.value = isValidHttpsImageUrl(currentAvatar) ? currentAvatar : '';
        }

        updateBioCounter(user.bio || '');
        updateLiveAvatarPreview(currentAvatar, user.displayName || user.username);
        switchAvatarTab(describeAvatar(currentAvatar).mode, { updateUrl: false });
        syncThemeControl(getThemePreference());
        captureSavedProfileSnapshot();
    }

    async function persistTheme(nextTheme, { notifyError = true } = {}) {
        const normalized = normalizeThemePreference(nextTheme);
        try {
            const res = await CQ.api('/api/user/theme', {
                method: 'POST',
                body: { theme: normalized },
            });
            state.savedTheme = normalizeThemePreference((res && res.theme) || normalized);
            if (state.user) state.user.theme = state.savedTheme;
            CQ.updateCachedUser({ theme: state.savedTheme });
            syncThemeControl(state.savedTheme);
            return { ok: true, error: null };
        } catch (err) {
            const msg = err?.message || 'Failed to save theme preference';
            syncThemeControl(normalized, { errorMessage: `Could not save theme: ${msg}` });
            if (notifyError) {
                CQ.toast(msg, 'error');
            }
            return { ok: false, error: msg };
        }
    }

    function setFeedback(el, message, tone = 'muted') {
        if (!el) return;
        el.setAttribute('aria-live', 'polite');
        el.textContent = message;
        el.style.color =
            tone === 'error'
                ? 'var(--cq-danger)'
                : tone === 'success'
                    ? 'var(--cq-success)'
                    : 'var(--cq-muted)';
    }

    function setInputValidation(inputEl, message = '') {
        if (!inputEl) return;
        const field = inputEl.closest('.cq-field') || inputEl.parentElement;
        const errId = `${inputEl.id || 'settings-field'}-error`;
        let errEl = field ? document.getElementById(errId) : null;

        if (message) {
            inputEl.setAttribute('aria-invalid', 'true');
            inputEl.setAttribute('aria-describedby', errId);
            if (field) {
                if (!errEl) {
                    errEl = document.createElement('div');
                    errEl.id = errId;
                    errEl.className = 'cq-field-error';
                    errEl.setAttribute('aria-live', 'polite');
                    errEl.style.color = 'var(--cq-danger)';
                    errEl.style.fontSize = '0.82rem';
                    errEl.style.marginTop = '0.35rem';
                    field.appendChild(errEl);
                }
                errEl.textContent = message;
                errEl.hidden = false;
            }
        } else {
            inputEl.removeAttribute('aria-invalid');
            if (inputEl.getAttribute('aria-describedby') === errId) {
                inputEl.removeAttribute('aria-describedby');
            }
            if (errEl) {
                errEl.textContent = '';
                errEl.hidden = true;
            }
        }
    }

    function handleEmojiInput({ applyOnValid = false, notifyInvalid = false } = {}) {
        const input = document.getElementById('avatar-emoji-input');
        const feedback = document.getElementById('avatar-emoji-feedback');
        if (!input) return false;

        const raw = input.value.trim();
        if (!raw) {
            input.removeAttribute('aria-invalid');
            if (feedback && input.getAttribute('aria-describedby') === 'avatar-emoji-feedback') {
                input.removeAttribute('aria-describedby');
            }
            setFeedback(
                feedback,
                'Enter strictly 1 emoji character. Plain text or multiple emojis are not allowed.',
                'muted'
            );
            return false;
        }

        if (!isSingleEmoji(raw)) {
            input.setAttribute('aria-invalid', 'true');
            input.setAttribute('aria-describedby', 'avatar-emoji-feedback');
            setFeedback(
                feedback,
                'Invalid input: enter strictly 1 emoji (e.g. 🚀). Plain text, numbers, and multiple emojis are blocked.',
                'error'
            );
            if (notifyInvalid) {
                CQ.toast('Please enter strictly 1 valid emoji.', 'warn');
            }
            return false;
        }

        input.removeAttribute('aria-invalid');
        input.setAttribute('aria-describedby', 'avatar-emoji-feedback');
        setFeedback(feedback, `Valid single emoji selected: ${raw}`, 'success');
        if (applyOnValid) {
            updateLiveAvatarPreview(raw);
        }
        return true;
    }

    function readFileAsDataUrl(file) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ''));
            reader.onerror = () => reject(new Error('Failed to read image file.'));
            reader.readAsDataURL(file);
        });
    }

    function loadImageElement(src) {
        return new Promise((resolve, reject) => {
            const img = new Image();
            img.onload = () => resolve(img);
            img.onerror = () => reject(new Error('Unable to decode selected image.'));
            img.src = src;
        });
    }

    function estimateDataUrlBytes(dataUrl) {
        const commaIdx = dataUrl.indexOf(',');
        if (commaIdx === -1) return dataUrl.length;
        const base64 = dataUrl.slice(commaIdx + 1);
        return Math.floor((base64.length * 3) / 4);
    }

    async function prepareImageDataUrl(file) {
        if (!file || !ALLOWED_IMAGE_TYPES.has(file.type)) {
            throw new Error('Please choose a PNG, JPEG, WebP, or GIF image.');
        }

        const rawDataUrl = await readFileAsDataUrl(file);
        if (file.type === 'image/gif' && estimateDataUrlBytes(rawDataUrl) <= MAX_AVATAR_UPLOAD_BYTES) {
            return rawDataUrl;
        }

        const img = await loadImageElement(rawDataUrl);
        const maxSide = 512;
        const scale = Math.min(1, maxSide / Math.max(img.width || 1, img.height || 1));
        const width = Math.max(1, Math.round((img.width || maxSide) * scale));
        const height = Math.max(1, Math.round((img.height || maxSide) * scale));

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
            if (estimateDataUrlBytes(rawDataUrl) <= MAX_AVATAR_UPLOAD_BYTES) return rawDataUrl;
            throw new Error('Image is too large and browser canvas resizing is unavailable.');
        }
        ctx.drawImage(img, 0, 0, width, height);

        const targetMime = file.type === 'image/png' ? 'image/webp' : file.type === 'image/gif' ? 'image/png' : 'image/jpeg';
        const qualities = [0.88, 0.76, 0.62, 0.48];
        for (const q of qualities) {
            const candidate = canvas.toDataURL(targetMime, q);
            if (estimateDataUrlBytes(candidate) <= MAX_AVATAR_UPLOAD_BYTES) {
                return candidate;
            }
        }
        const fallback = canvas.toDataURL('image/jpeg', 0.5);
        if (estimateDataUrlBytes(fallback) <= MAX_AVATAR_UPLOAD_BYTES) {
            return fallback;
        }
        throw new Error('Compressed image still exceeds the 2 MB limit.');
    }

    async function handleAvatarFileUpload(file) {
        if (!file || state.uploadingAvatar) return;
        const statusEl = document.getElementById('avatar-upload-status');
        const chooseBtn = document.getElementById('avatar-choose-file-btn');

        state.uploadingAvatar = true;
        if (chooseBtn) chooseBtn.disabled = true;
        setFeedback(statusEl, 'Preparing & uploading avatar image...', 'muted');

        try {
            const imageDataUrl = await prepareImageDataUrl(file);
            const res = await CQ.api('/api/user/avatar/upload', {
                method: 'POST',
                body: { imageDataUrl },
            });

            const nextUser = res && res.user ? res.user : null;
            const avatarUrl = (res && res.avatarUrl) || (nextUser && nextUser.avatar);
            if (!avatarUrl) {
                throw new Error('Upload succeeded without an avatar URL.');
            }

            state.user = {
                ...state.user,
                ...(nextUser || {}),
                avatar: avatarUrl,
            };

            const urlInput = document.getElementById('avatar-url-input');
            if (urlInput) urlInput.value = avatarUrl;

            CQ.updateCachedUser(nextUser || { avatar: avatarUrl });
            updateLiveAvatarPreview(avatarUrl);
            syncNavbarAvatar(state.user);
            if (state.savedProfileSnapshot) {
                state.savedProfileSnapshot.avatar = avatarUrl;
            }
            setFeedback(statusEl, 'Avatar image uploaded and saved!', 'success');
            CQ.toast('Avatar uploaded!', 'success');
        } catch (err) {
            const msg = err?.message || 'Avatar upload failed.';
            setFeedback(statusEl, msg, 'error');
            CQ.toast(msg, 'error', 4500);
        } finally {
            state.uploadingAvatar = false;
            if (chooseBtn) chooseBtn.disabled = false;
        }
    }

    async function applyAvatarProfileOnly(avatarValue, triggerBtn = null) {
        if (triggerBtn) triggerBtn.disabled = true;
        try {
            const updated = await CQ.api('/api/user/profile', {
                method: 'PUT',
                body: { avatar: avatarValue },
            });
            state.user = {
                ...state.user,
                ...updated,
                avatar: updated.avatar || avatarValue,
            };
            CQ.updateCachedUser(updated);
            updateLiveAvatarPreview(state.user.avatar);
            syncNavbarAvatar(state.user);
            if (state.savedProfileSnapshot) {
                state.savedProfileSnapshot.avatar = state.user.avatar;
            }
            CQ.toast('Avatar updated!', 'success');
            return true;
        } catch (err) {
            CQ.toast(err.message || 'Failed to update avatar.', 'error');
            return false;
        } finally {
            if (triggerBtn) triggerBtn.disabled = false;
        }
    }

    async function handleSaveSettings(e) {
        e.preventDefault();
        if (!state.user) return;

        const saveBtn = document.getElementById('save-settings-btn');
        const displayNameInput = document.getElementById('settings-display-name');
        const bioInput = document.getElementById('settings-bio');
        const themeSelect = document.getElementById('settings-theme-select');
        const urlInput = document.getElementById('avatar-url-input');
        const urlFeedback = document.getElementById('avatar-url-feedback');

        const displayName = displayNameInput.value.trim();
        const bio = bioInput.value.trim();
        const desiredTheme = normalizeThemePreference(
            themeSelect ? themeSelect.value : getThemePreference()
        );

        setInputValidation(displayNameInput, '');
        if (!displayName) {
            setInputValidation(displayNameInput, 'Display name is required.');
            CQ.toast('Display name is required', 'warn');
            displayNameInput.focus();
            return;
        }

        if (state.activeAvatarTab === 'emoji') {
            const emojiVal = document.getElementById('avatar-emoji-input')?.value.trim() || '';
            if (emojiVal) {
                if (!handleEmojiInput({ applyOnValid: true, notifyInvalid: true })) {
                    return;
                }
            }
        } else if (state.activeAvatarTab === 'image') {
            const urlVal = urlInput?.value.trim() || '';
            if (urlVal && urlVal !== state.selectedAvatar) {
                if (!isValidHttpsImageUrl(urlVal)) {
                    urlInput?.setAttribute('aria-invalid', 'true');
                    urlInput?.setAttribute('aria-describedby', 'avatar-url-feedback');
                    setFeedback(urlFeedback, 'Enter a valid https:// image URL (max 500 chars).', 'error');
                    CQ.toast('Please enter a valid https:// image URL.', 'warn');
                    urlInput?.focus();
                    return;
                }
                urlInput?.removeAttribute('aria-invalid');
                updateLiveAvatarPreview(urlVal, displayName);
            }
        }

        const avatar = state.selectedAvatar || 'default_coder';
        if (saveBtn) saveBtn.disabled = true;

        try {
            const updated = await CQ.api('/api/user/profile', {
                method: 'PUT',
                body: { displayName, avatar, bio },
            });

            state.user = {
                ...state.user,
                displayName: updated.displayName || displayName,
                avatar: updated.avatar || avatar,
                bio: updated.bio !== undefined ? updated.bio : bio,
            };

            let themeSaveResult = { ok: true, error: null };
            if (desiredTheme !== state.savedTheme) {
                themeSaveResult = await persistTheme(desiredTheme, { notifyError: false });
            } else {
                syncThemeControl(desiredTheme);
            }

            if (themeSaveResult.ok) {
                state.user.theme = desiredTheme;
                CQ.applyTheme(desiredTheme);
            }

            CQ.updateCachedUser({
                displayName: state.user.displayName,
                avatar: state.user.avatar,
                bio: state.user.bio,
                ...(themeSaveResult.ok ? { theme: desiredTheme } : {}),
            });

            const navNameEl = document.getElementById('cq-nav-user-name');
            if (navNameEl) {
                navNameEl.textContent = state.user.displayName || state.user.username;
            }

            renderAccountHeader(state.user);
            updateLiveAvatarPreview(state.user.avatar, state.user.displayName);
            syncNavbarAvatar(state.user);
            captureSavedProfileSnapshot();

            if (!themeSaveResult.ok) {
                CQ.toast(
                    `Profile saved, but theme preference failed to save: ${themeSaveResult.error}`,
                    'error',
                    5000
                );
            } else {
                syncThemeControl(desiredTheme);
                CQ.toast('Account settings saved!', 'success');
            }
        } catch (err) {
            CQ.toast(err.message || 'Failed to save account settings', 'error');
        } finally {
            if (saveBtn) saveBtn.disabled = false;
        }
    }

    async function handleChangePassword(e) {
        e.preventDefault();
        const form = e.currentTarget;
        const currentInput = form.querySelector('#current-password, [name="currentPassword"]');
        const newInput = form.querySelector('#new-password, [name="newPassword"]');
        const confirmInput = form.querySelector('#confirm-new-password, [name="confirmNewPassword"]');
        const submitBtn = form.querySelector('button[type="submit"]');

        const currentPassword = currentInput ? currentInput.value : '';
        const newPassword = newInput ? newInput.value : '';
        const confirmNewPassword = confirmInput ? confirmInput.value : newPassword;

        setInputValidation(currentInput, '');
        setInputValidation(newInput, '');
        setInputValidation(confirmInput, '');

        if (!currentPassword) {
            setInputValidation(currentInput, 'Please enter your current password.');
            CQ.toast('Please enter your current password.', 'warn');
            currentInput?.focus();
            return;
        }
        if (!newPassword || newPassword.length < 6) {
            setInputValidation(newInput, 'New password must be at least 6 characters.');
            CQ.toast('New password must be at least 6 characters.', 'warn');
            newInput?.focus();
            return;
        }
        if (confirmInput && newPassword !== confirmNewPassword) {
            setInputValidation(confirmInput, 'New passwords do not match.');
            CQ.toast('New passwords do not match.', 'warn');
            confirmInput?.focus();
            return;
        }

        if (submitBtn) submitBtn.disabled = true;
        try {
            const res = await CQ.api('/api/auth/change-password', {
                method: 'POST',
                body: { currentPassword, newPassword },
            });
            if (res && res.token && state.user) {
                if (typeof CQ.setAuthSession === 'function') {
                    CQ.setAuthSession(res.token, state.user);
                } else if (typeof CQ.setToken === 'function') {
                    CQ.setToken(res.token);
                }
            }
            form.reset();
            setInputValidation(currentInput, '');
            setInputValidation(newInput, '');
            setInputValidation(confirmInput, '');
            CQ.toast(res?.message || 'Password updated successfully!', 'success');
        } catch (err) {
            const msg = err.message || 'Failed to change password.';
            if (err.status === 401 && currentInput) {
                setInputValidation(currentInput, msg);
            }
            CQ.toast(msg, 'error');
        } finally {
            if (submitBtn) submitBtn.disabled = false;
        }
    }

    document.addEventListener('DOMContentLoaded', async () => {
        const headerEl = document.getElementById('settings-account-header');
        const contentEl = document.getElementById('settings-content');
        const params = new URLSearchParams(window.location.search);
        const initialTab = getTabFromUrl();

        if (params.get('verified') === '1') {
            CQ.toast('Email verified successfully!', 'success', 4500);
        }

        state.inPageNav = CQ.initInPageNav([
            { id: 'section-account', target: '#section-account', label: 'Profile', icon: 'user' },
            { id: 'section-appearance', target: '#section-appearance', label: 'Appearance', icon: 'sliders' },
            { id: 'section-security', target: '#section-security', label: 'Security', icon: 'lock' },
            { id: 'section-links', target: '#section-links', label: 'Actions', icon: 'award' },
        ]);

        let shellUser = null;
        try {
            const res = await CQ.initShell({
                activeNav: 'settings',
                requireAuth: true,
            });
            shellUser = res.user;
        } catch (_err) {
            if (headerEl) {
                headerEl.innerHTML = '<div class="cq-empty">Unable to load session. <a href="/login">Go to Login</a></div>';
            }
            return;
        }

        if (!shellUser) return;

        let activeUser = { ...shellUser };
        try {
            const me = await CQ.api('/api/auth/me');
            if (me && me.username) {
                activeUser = { ...activeUser, ...me };
                CQ.updateCachedUser(me);
                const resolvedTheme = normalizeThemePreference(me.theme || getThemePreference());
                CQ.applyTheme(resolvedTheme);
            }
        } catch (_err) {
            // Fall back to shellUser if /api/auth/me fails transiently
        }

        if (params.get('verified') === '1') {
            activeUser.emailVerified = true;
            CQ.updateCachedUser({ emailVerified: true });
        }

        state.user = activeUser;
        state.savedTheme = normalizeThemePreference(activeUser.theme || getThemePreference());

        ['avatar-emoji-feedback', 'avatar-url-feedback', 'avatar-upload-status', 'settings-theme-status'].forEach((id) => {
            const el = document.getElementById(id);
            if (el) el.setAttribute('aria-live', 'polite');
        });

        renderAccountHeader(state.user);
        updateEmailVerifyBanner(state.user);
        populateSettingsForm(state.user);
        renderQuickActions(state.user);
        syncNavbarAvatar(state.user);

        if (contentEl) {
            contentEl.hidden = false;
            CQ.enhanceFields(contentEl);
        }
        syncThemeControl(getThemePreference());
        state.inPageNav?.refresh();

        if (AVATAR_MODES.includes(initialTab)) {
            switchAvatarTab(initialTab, { updateUrl: params.has('tab') && !params.has('verified') });
        } else if (SECTION_TAB_TARGETS[initialTab]) {
            if (params.has('tab') && !params.has('verified') && window.history && typeof window.history.replaceState === 'function') {
                window.history.replaceState(null, '', `/profile/${encodeURIComponent(initialTab)}`);
            }
            const targetSection = document.querySelector(SECTION_TAB_TARGETS[initialTab]);
            if (targetSection) {
                targetSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }
        }

        // Avatar mode tabs
        document.querySelectorAll('[data-avatar-tab]').forEach((tabBtn) => {
            tabBtn.addEventListener('click', () => {
                switchAvatarTab(tabBtn.dataset.avatarTab);
            });
        });

        // Custom Emoji mode events
        const emojiInput = document.getElementById('avatar-emoji-input');
        const emojiApplyBtn = document.getElementById('avatar-emoji-apply-btn');
        if (emojiInput) {
            emojiInput.addEventListener('input', () => {
                handleEmojiInput({ applyOnValid: true, notifyInvalid: false });
            });
        }
        if (emojiApplyBtn) {
            emojiApplyBtn.addEventListener('click', async () => {
                if (!handleEmojiInput({ applyOnValid: true, notifyInvalid: true })) return;
                await applyAvatarProfileOnly(emojiInput.value.trim(), emojiApplyBtn);
            });
        }

        // Image Upload + Link mode events
        const fileInput = document.getElementById('avatar-file-input');
        const chooseFileBtn = document.getElementById('avatar-choose-file-btn');
        const dropzone = document.getElementById('avatar-upload-dropzone');
        const urlInput = document.getElementById('avatar-url-input');
        const urlPreviewBtn = document.getElementById('avatar-url-preview-btn');
        const urlApplyBtn = document.getElementById('avatar-url-apply-btn');
        const urlFeedback = document.getElementById('avatar-url-feedback');

        if (chooseFileBtn && fileInput) {
            chooseFileBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                fileInput.click();
            });
        }
        if (dropzone && fileInput) {
            dropzone.addEventListener('click', (e) => {
                if (e.target === chooseFileBtn) return;
                fileInput.click();
            });
            dropzone.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    fileInput.click();
                }
            });
            dropzone.addEventListener('dragover', (e) => {
                e.preventDefault();
                dropzone.classList.add('is-dragover');
            });
            dropzone.addEventListener('dragleave', () => {
                dropzone.classList.remove('is-dragover');
            });
            dropzone.addEventListener('drop', (e) => {
                e.preventDefault();
                dropzone.classList.remove('is-dragover');
                const file = e.dataTransfer?.files?.[0];
                if (file) handleAvatarFileUpload(file);
            });
        }
        if (fileInput) {
            fileInput.addEventListener('change', () => {
                const file = fileInput.files?.[0];
                if (file) handleAvatarFileUpload(file);
                fileInput.value = '';
            });
        }

        if (urlPreviewBtn && urlInput) {
            urlPreviewBtn.addEventListener('click', () => {
                const url = urlInput.value.trim();
                if (!isValidHttpsImageUrl(url)) {
                    urlInput.setAttribute('aria-invalid', 'true');
                    urlInput.setAttribute('aria-describedby', 'avatar-url-feedback');
                    setFeedback(urlFeedback, 'Please enter a valid https:// image URL (max 500 chars).', 'error');
                    CQ.toast('Please enter a valid https:// image URL.', 'warn');
                    urlInput.focus();
                    return;
                }
                urlInput.removeAttribute('aria-invalid');
                urlInput.setAttribute('aria-describedby', 'avatar-url-feedback');
                setFeedback(urlFeedback, 'Preview updated. Click Apply or Save Settings to persist.', 'success');
                updateLiveAvatarPreview(url);
            });
        }

        if (urlApplyBtn && urlInput) {
            urlApplyBtn.addEventListener('click', async () => {
                const url = urlInput.value.trim();
                if (!isValidHttpsImageUrl(url)) {
                    urlInput.setAttribute('aria-invalid', 'true');
                    urlInput.setAttribute('aria-describedby', 'avatar-url-feedback');
                    setFeedback(urlFeedback, 'Please enter a valid https:// image URL (max 500 chars).', 'error');
                    CQ.toast('Please enter a valid https:// image URL.', 'warn');
                    urlInput.focus();
                    return;
                }
                urlInput.removeAttribute('aria-invalid');
                urlInput.setAttribute('aria-describedby', 'avatar-url-feedback');
                const ok = await applyAvatarProfileOnly(url, urlApplyBtn);
                if (ok) {
                    setFeedback(urlFeedback, 'Avatar image URL applied!', 'success');
                }
            });
        }

        if (urlInput) {
            urlInput.addEventListener('input', () => {
                if (urlInput.hasAttribute('aria-invalid') && isValidHttpsImageUrl(urlInput.value.trim())) {
                    urlInput.removeAttribute('aria-invalid');
                }
            });
        }

        // Email verification resend
        const resendVerifyBtn = document.getElementById('resend-verify-btn');
        if (resendVerifyBtn) {
            resendVerifyBtn.addEventListener('click', async () => {
                resendVerifyBtn.disabled = true;
                try {
                    const res = await CQ.api('/api/auth/resend-verification', { method: 'POST' });
                    if (res?.alreadyVerified) {
                        state.user.emailVerified = true;
                        CQ.updateCachedUser({ emailVerified: true });
                        updateEmailVerifyBanner(state.user);
                        CQ.toast(res.message || 'Email is already verified.', 'info');
                    } else {
                        CQ.toast(res?.message || 'Verification email sent!', 'success');
                    }
                } catch (err) {
                    CQ.toast(err.message || 'Could not send verification email.', 'error');
                } finally {
                    resendVerifyBtn.disabled = false;
                }
            });
        }

        const changePasswordForm = document.getElementById('change-password-form');
        if (changePasswordForm) {
            changePasswordForm.addEventListener('submit', handleChangePassword);
            ['#current-password', '#new-password', '#confirm-new-password'].forEach((sel) => {
                const inp = changePasswordForm.querySelector(sel);
                inp?.addEventListener('input', () => setInputValidation(inp, ''));
            });
        }

        const displayNameInput = document.getElementById('settings-display-name');
        const bioInput = document.getElementById('settings-bio');
        const themeSelect = document.getElementById('settings-theme-select');
        const settingsForm = document.getElementById('settings-form');

        if (displayNameInput) {
            displayNameInput.addEventListener('input', () => {
                if (displayNameInput.value.trim()) {
                    setInputValidation(displayNameInput, '');
                }
                renderAccountHeader(state.user, {
                    displayName: displayNameInput.value.trim(),
                    avatar: state.selectedAvatar,
                });
            });
        }

        if (bioInput) {
            bioInput.addEventListener('input', (e) => {
                updateBioCounter(e.target.value);
            });
        }

        if (themeSelect) {
            themeSelect.addEventListener('change', async () => {
                const nextTheme = normalizeThemePreference(themeSelect.value);
                CQ.applyTheme(nextTheme);
                syncThemeControl(nextTheme);
                const result = await persistTheme(nextTheme, { notifyError: true });
                if (result.ok) {
                    CQ.toast('Theme preference updated!', 'success');
                }
            });
        }

        const themeObserver = new MutationObserver(() => {
            if (!document.getElementById('settings-theme-status')?.style.color) {
                syncThemeControl(getThemePreference());
            }
        });
        themeObserver.observe(document.documentElement, {
            attributes: true,
            attributeFilter: ['data-theme'],
        });

        window.addEventListener('cq:theme-changed', () => {
            syncThemeControl(getThemePreference());
        });

        window.addEventListener('beforeunload', (e) => {
            if (isProfileDirty()) {
                e.preventDefault();
                e.returnValue = '';
            }
        });

        if (settingsForm) {
            settingsForm.addEventListener('submit', handleSaveSettings);
        }
    });
})();
