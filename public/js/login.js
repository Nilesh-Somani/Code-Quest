(function () {
    const USERNAME_REGEX = /^[a-z0-9_]{3,24}$/;

    function parseNextTarget() {
        const pathname = window.location.pathname || '';
        const pathMatch = pathname.match(/^\/(?:login|register)\/next(?:\/(.*))?$/);
        if (pathMatch && pathMatch[1]) {
            return { raw: `/${pathMatch[1]}`, hasExplicitNext: true };
        }
        const params = new URLSearchParams(window.location.search);
        const queryNext = params.get('next');
        if (queryNext && typeof queryNext === 'string' && queryNext.trim()) {
            return { raw: queryNext, hasExplicitNext: true };
        }
        return { raw: '', hasExplicitNext: false };
    }

    function getSafeNextUrl() {
        const { raw } = parseNextTarget();
        if (!raw || typeof raw !== 'string') return '/play';
        const trimmed = raw.trim();
        if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.includes('\\')) return '/play';

        try {
            const decoded = decodeURIComponent(trimmed);
            if (!decoded.startsWith('/') || decoded.startsWith('//') || decoded.includes('\\')) {
                return '/play';
            }
        } catch (_err) {
            return '/play';
        }

        const qIndex = trimmed.indexOf('?');
        const hIndex = trimmed.indexOf('#');
        let splitIndex = -1;
        if (qIndex >= 0 && hIndex >= 0) splitIndex = Math.min(qIndex, hIndex);
        else splitIndex = Math.max(qIndex, hIndex);

        const pathname = splitIndex >= 0 ? trimmed.slice(0, splitIndex) : trimmed;
        const suffix = splitIndex >= 0 ? trimmed.slice(splitIndex) : '';

        const cleanMap = {
            '/index.html': '/',
            '/login.html': '/login',
            '/register.html': '/register',
            '/game.html': '/play',
            '/play.html': '/play',
            '/review.html': '/review',
            '/daily.html': '/daily',
            '/profile.html': '/profile',
            '/blogs.html': '/blogs',
            '/blog-detail.html': '/blog-detail',
            '/quizzes.html': '/quizzes',
            '/quiz-detail.html': '/quiz-detail',
            '/leaderboard.html': '/leaderboard',
            '/duels.html': '/duels',
            '/create.html': '/create',
            '/admin.html': '/admin',
            '/public-profile.html': '/public-profile',
        };
        if (cleanMap[pathname]) return `${cleanMap[pathname]}${suffix}`;
        if (/\.html$/i.test(pathname)) return '/play';
        return trimmed;
    }

    function showError(message) {
        const el = document.getElementById('auth-error');
        if (!el) return;
        if (!message) {
            el.textContent = '';
            el.classList.add('hidden');
            return;
        }
        el.textContent = message;
        el.classList.remove('hidden');
    }

    async function syncThemeAfterAuth(serverTheme) {
        let localPref = 'system';
        try {
            localPref = typeof CQ.getThemePreference === 'function'
                ? CQ.getThemePreference()
                : (localStorage.getItem('theme') || 'system');
        } catch (_err) {
            localPref = 'system';
        }
        const hasExplicitLocal = localPref === 'light' || localPref === 'dark';

        if (hasExplicitLocal) {
            try {
                await CQ.api('/api/user/theme', {
                    method: 'POST',
                    body: { theme: localPref },
                });
                CQ.updateCachedUser({ theme: localPref });
            } catch (_err) {
                // non-fatal
            }
            return;
        }

        if (serverTheme === 'light' || serverTheme === 'dark' || serverTheme === 'system') {
            CQ.applyTheme(serverTheme);
        }
    }

    function setElVisible(el, visible) {
        if (!el) return;
        el.classList.toggle('hidden', !visible);
        el.hidden = !visible;
    }

    function setPanelStatus(el, message, variant = 'success') {
        if (!el) return;
        if (!message) {
            el.textContent = '';
            setElVisible(el, false);
            return;
        }
        el.className = `cq-alert cq-alert-${variant}`;
        el.textContent = message;
        setElVisible(el, true);
    }

    document.addEventListener('DOMContentLoaded', async () => {
        const params = new URLSearchParams(window.location.search);
        const { hasExplicitNext } = parseNextTarget();
        const nextUrl = getSafeNextUrl();
        const switchLink = document.getElementById('switch-auth-link');
        if (switchLink) {
            const baseHref = switchLink.getAttribute('href') || '/register';
            switchLink.setAttribute('href', CQ.buildAuthUrl(baseHref, hasExplicitNext ? nextUrl : ''));
        }

        const verifiedParam = params.get('verified');
        if (verifiedParam === '1') {
            CQ.toast('Email verified! You can now sign in.', 'success', 5000);
        } else if (verifiedParam === '0') {
            CQ.toast('Verification link is invalid or expired.', 'warn', 5000);
            showError('Verification link is invalid or expired.');
        }

        const { user } = await CQ.initShell({ activeNav: '' });
        if (user) {
            const banner = document.getElementById('already-signed-in');
            if (banner) {
                banner.innerHTML = `Signed in as <strong>@${CQ.escapeHTML(user.username)}</strong>. <a href="${CQ.escapeHTML(nextUrl)}" style="text-decoration:underline; font-weight:700; margin-left:0.4rem;">Continue ${CQ.icon('arrow-right', { size: 'sm' })}</a>`;
                setElVisible(banner, true);
            }
        }

        const loginForm = document.getElementById('login-form');
        const registerForm = document.getElementById('register-form');
        const submitBtn = document.getElementById('auth-submit-btn');

        document.querySelectorAll('[data-toggle-password]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const targetId = btn.getAttribute('data-toggle-password');
                const input = targetId ? document.getElementById(targetId) : null;
                if (!input) return;
                const willShow = input.type === 'password';
                input.type = willShow ? 'text' : 'password';
                btn.textContent = willShow ? 'Hide' : 'Show';
                btn.setAttribute('aria-pressed', willShow ? 'true' : 'false');
                btn.setAttribute('aria-label', willShow ? 'Hide password' : 'Show password');
            });
        });

        const headerBadge = document.getElementById('auth-header-badge');
        const headerHeading = document.getElementById('auth-heading');
        const headerSubtitle = document.getElementById('auth-subtitle');
        const authSwitchFooter = document.getElementById('auth-switch-footer');

        const showForgotBtn = document.getElementById('show-forgot-btn');
        const backToLoginBtn = document.getElementById('back-to-login-btn');
        const backFromResetBtn = document.getElementById('back-to-login-from-reset-btn');
        const forgotPanel = document.getElementById('forgot-password-panel');
        const forgotForm = document.getElementById('forgot-password-form');
        const forgotStatus = document.getElementById('forgot-status');
        const resetPanel = document.getElementById('reset-password-panel');
        const resetForm = document.getElementById('reset-password-form');
        const resetTokenInput = document.getElementById('reset-token');
        const resetStatus = document.getElementById('reset-status');
        const resetSubmitBtn = document.getElementById('reset-submit-btn');

        let resetRedirectTimer = null;

        function setCardHeader({ badgeIcon, badgeText, heading, subtitle, showFooter }) {
            if (headerBadge && badgeText) {
                const iconHtml = badgeIcon ? `${CQ.icon(badgeIcon, { size: 'sm' })} ` : '';
                headerBadge.innerHTML = `${iconHtml}${CQ.escapeHTML(badgeText)}`;
            }
            if (headerHeading && heading) headerHeading.textContent = heading;
            if (headerSubtitle && subtitle) headerSubtitle.textContent = subtitle;
            if (authSwitchFooter) setElVisible(authSwitchFooter, showFooter);
        }

        function showLoginPanel() {
            if (resetRedirectTimer) {
                clearTimeout(resetRedirectTimer);
                resetRedirectTimer = null;
            }
            if (resetSubmitBtn) resetSubmitBtn.disabled = false;
            showError('');
            setCardHeader({
                badgeIcon: 'swords',
                badgeText: 'Welcome Back',
                heading: 'Sign in to Code Quest',
                subtitle: 'Use your email or username to resume your streak and quests.',
                showFooter: true,
            });
            setElVisible(forgotPanel, false);
            setElVisible(resetPanel, false);
            setElVisible(loginForm, true);
        }

        function showForgotPanel() {
            showError('');
            setPanelStatus(forgotStatus, '');
            setCardHeader({
                badgeIcon: 'shield',
                badgeText: 'Account Recovery',
                heading: 'Forgot your password',
                subtitle: 'Enter your account email and we will send password reset instructions.',
                showFooter: false,
            });
            setElVisible(loginForm, false);
            setElVisible(resetPanel, false);
            setElVisible(forgotPanel, true);
        }

        function showResetPanel(prefillToken = '') {
            if (resetSubmitBtn) resetSubmitBtn.disabled = false;
            showError('');
            setPanelStatus(resetStatus, '');
            setCardHeader({
                badgeIcon: 'lock',
                badgeText: 'Password Reset',
                heading: 'Reset your password',
                subtitle: 'Enter your reset token and choose a new password.',
                showFooter: false,
            });
            setElVisible(loginForm, false);
            setElVisible(forgotPanel, false);
            setElVisible(resetPanel, true);
            if (resetTokenInput && prefillToken) {
                resetTokenInput.value = prefillToken;
            }
        }

        if (showForgotBtn) {
            showForgotBtn.addEventListener('click', showForgotPanel);
        }
        if (backToLoginBtn) {
            backToLoginBtn.addEventListener('click', showLoginPanel);
        }
        if (backFromResetBtn) {
            backFromResetBtn.addEventListener('click', showLoginPanel);
        }

        const resetTokenParam =
            params.get('resetToken') ||
            (window.location.pathname === '/reset-password' ? params.get('token') : '');
        if (resetTokenParam) {
            showResetPanel(resetTokenParam);
        }

        if (forgotForm) {
            forgotForm.addEventListener('submit', async (e) => {
                e.preventDefault();
                setPanelStatus(forgotStatus, '');
                const emailInput = forgotForm.querySelector('#forgot-email, [name="email"], input[type="email"]');
                const email = emailInput ? emailInput.value.trim() : '';
                if (!email) {
                    setPanelStatus(forgotStatus, 'Please enter your email address.', 'danger');
                    return;
                }

                const btn = forgotForm.querySelector('button[type="submit"]');
                if (btn) btn.disabled = true;
                try {
                    const res = await CQ.api('/api/auth/forgot-password', {
                        method: 'POST',
                        body: { email },
                    });
                    setPanelStatus(
                        forgotStatus,
                        res?.message || 'If an account with that email exists, a password reset link has been sent.',
                        'success'
                    );
                } catch (err) {
                    setPanelStatus(forgotStatus, err.message || 'Unable to send password reset email.', 'danger');
                } finally {
                    if (btn) btn.disabled = false;
                }
            });
        }

        if (resetForm) {
            resetForm.addEventListener('submit', async (e) => {
                e.preventDefault();
                setPanelStatus(resetStatus, '');

                const tokenEl = resetTokenInput || resetForm.querySelector('[name="token"]');
                const newPwEl = resetForm.querySelector('#reset-new-password, [name="newPassword"], [name="password"], input[type="password"]');
                const confirmPwEl = resetForm.querySelector('#reset-confirm-password, [name="confirmPassword"], [name="confirmNewPassword"]');

                const token = tokenEl ? tokenEl.value.trim() : '';
                const newPassword = newPwEl ? newPwEl.value : '';

                if (!token) {
                    setPanelStatus(resetStatus, 'Reset token is required.', 'danger');
                    return;
                }
                if (!newPassword || newPassword.length < 6) {
                    setPanelStatus(resetStatus, 'New password must be at least 6 characters.', 'danger');
                    return;
                }
                if (confirmPwEl && confirmPwEl.value !== newPassword) {
                    setPanelStatus(resetStatus, 'Passwords do not match.', 'danger');
                    return;
                }

                const btn = resetForm.querySelector('button[type="submit"]');
                if (btn) btn.disabled = true;
                let resetSucceeded = false;
                try {
                    const res = await CQ.api('/api/auth/reset-password', {
                        method: 'POST',
                        body: { token, newPassword },
                    });
                    resetSucceeded = true;
                    resetForm.reset();
                    const successMsg = res?.message || 'Password has been reset successfully. You can now log in.';
                    setPanelStatus(resetStatus, successMsg, 'success');
                    CQ.toast('Password reset! Returning to sign in...', 'success', 3500);
                    if (window.location.pathname === '/reset-password' || window.location.search.includes('resetToken')) {
                        window.history.replaceState(null, '', '/login');
                    }
                    resetRedirectTimer = setTimeout(() => {
                        showLoginPanel();
                    }, 1800);
                } catch (err) {
                    setPanelStatus(resetStatus, err.message || 'Failed to reset password.', 'danger');
                } finally {
                    if (btn && !resetSucceeded) btn.disabled = false;
                }
            });
        }

        if (loginForm) {
            loginForm.addEventListener('submit', async (e) => {
                e.preventDefault();
                showError('');

                const identifier = loginForm.querySelector('[name="identifier"]').value.trim();
                const password = loginForm.querySelector('[name="password"]').value;

                if (!identifier || !password) {
                    showError('Please enter your email or username and password.');
                    return;
                }

                if (submitBtn) submitBtn.disabled = true;
                try {
                    const data = await CQ.api('/api/auth/login', {
                        method: 'POST',
                        body: { identifier, password },
                    });
                    if (data && data.user) {
                        CQ.setAuthSession(data.token || '', data.user);
                        await syncThemeAfterAuth(data.user.theme);
                    } else if (data && data.token) {
                        CQ.setToken(data.token);
                        await syncThemeAfterAuth(null);
                    }
                    window.location.replace(nextUrl);
                } catch (err) {
                    showError(err.message || 'Login failed. Please check your credentials.');
                    if (submitBtn) submitBtn.disabled = false;
                }
            });
        }

        if (registerForm) {
            const usernameInput = registerForm.querySelector('[name="username"]');
            const usernameFeedback = document.getElementById('register-username-feedback');
            const confirmPasswordInput = registerForm.querySelector('[name="confirmPassword"]');

            function updateUsernameFeedback(showEmptyError = false) {
                if (!usernameInput || !usernameFeedback) return;
                const val = usernameInput.value.trim().toLowerCase();
                if (!val) {
                    usernameFeedback.textContent = showEmptyError ? 'Username is required.' : '';
                    usernameFeedback.style.color = showEmptyError ? 'var(--cq-danger-text)' : '';
                    usernameInput.setAttribute('aria-invalid', showEmptyError ? 'true' : 'false');
                    return;
                }
                if (USERNAME_REGEX.test(val)) {
                    usernameFeedback.innerHTML = `${CQ.icon('check', { size: 'sm' })} Valid username format`;
                    usernameFeedback.style.color = 'var(--cq-success-text)';
                    usernameInput.setAttribute('aria-invalid', 'false');
                } else {
                    usernameFeedback.textContent = 'Must be 3–24 characters using a-z, 0-9, or _.';
                    usernameFeedback.style.color = 'var(--cq-danger-text)';
                    usernameInput.setAttribute('aria-invalid', 'true');
                }
            }

            if (usernameInput) {
                usernameInput.addEventListener('input', () => {
                    usernameInput.value = usernameInput.value.toLowerCase().replace(/[^a-z0-9_]/g, '');
                    updateUsernameFeedback(false);
                });
                usernameInput.addEventListener('blur', () => {
                    updateUsernameFeedback(false);
                });
            }

            registerForm.addEventListener('submit', async (e) => {
                e.preventDefault();
                showError('');

                const email = registerForm.querySelector('[name="email"]').value.trim();
                const username = registerForm.querySelector('[name="username"]').value.trim().toLowerCase();
                const password = registerForm.querySelector('[name="password"]').value;
                const confirmPassword = confirmPasswordInput ? confirmPasswordInput.value : password;

                if (!email) {
                    showError('Please enter a valid email address.');
                    return;
                }
                if (!USERNAME_REGEX.test(username)) {
                    updateUsernameFeedback(true);
                    showError('Username must be 3–24 characters using lowercase letters, numbers, or underscores.');
                    return;
                }
                if (!password || password.length < 6) {
                    showError('Password must be at least 6 characters.');
                    return;
                }
                if (confirmPasswordInput && password !== confirmPassword) {
                    showError('Passwords do not match.');
                    return;
                }

                if (submitBtn) submitBtn.disabled = true;
                try {
                    const data = await CQ.api('/api/auth/register', {
                        method: 'POST',
                        body: { email, username, password },
                    });
                    if (data && data.user) {
                        CQ.setAuthSession(data.token || '', data.user);
                        await syncThemeAfterAuth(data.user.theme);
                    } else if (data && data.token) {
                        CQ.setToken(data.token);
                        await syncThemeAfterAuth(null);
                    }
                    window.location.replace(nextUrl);
                } catch (err) {
                    showError(err.message || 'Registration failed. Please try again.');
                    if (submitBtn) submitBtn.disabled = false;
                }
            });
        }
    });
})();
