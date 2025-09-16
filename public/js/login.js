const container = document.getElementById('container');
const slider = document.getElementById('slider');
const promoText = document.getElementById('promo-text');
const toggleBtn = document.getElementById('toggle-button');
const loginForm = document.getElementById('auth-form-login');
const registerForm = document.getElementById('auth-form-register');

let mode = 'register'; // default

function toggleSlide() {
    container.classList.toggle('slide');
    mode = mode === 'register' ? 'login' : 'register';

    promoText.textContent = mode === 'login'
        ? 'Already have an account? Log in to continue your adventure.'
        : 'New to Code Quest? Register now and begin your journey!';
    toggleBtn.textContent = mode === 'login' ? 'Login' : 'Register';
}

// Handle mobile form toggle
const loginPanel = document.getElementById('login-panel');
const registerPanel = document.getElementById('register-panel');
const switchToRegisterBtn = document.getElementById('switch-to-register');
const switchToLoginBtn = document.getElementById('switch-to-login');

// Handle Mobile Toggle Logic
function showLoginForm() {
    const mobileLoginActions = document.querySelector(".mobile-login-actions");
    if (mobileLoginActions) mobileLoginActions.style.display = 'flex';

    const mobileRegisterActions = document.querySelector(".mobile-register-actions");
    if (mobileRegisterActions) mobileRegisterActions.style.display = 'none';

    loginPanel.style.display = 'flex';
    registerPanel.style.display = 'none';
}

function showRegisterForm() {
    const mobileRegisterActions = document.querySelector(".mobile-register-actions");
    if (mobileRegisterActions) mobileRegisterActions.style.display = 'flex';

    const mobileLoginActions = document.querySelector(".mobile-login-actions");
    if (mobileLoginActions) mobileLoginActions.style.display = 'none';

    loginPanel.style.display = 'none';
    registerPanel.style.display = 'flex';
}

switchToRegisterBtn.addEventListener('click', showRegisterForm);
switchToLoginBtn.addEventListener('click', showLoginForm);

// Hide one form initially on mobile
function setupResponsiveForms() {
    const mobileLoginActions = document.querySelector(".mobile-login-actions");
    const mobileRegisterActions = document.querySelector(".mobile-register-actions");

    if (mobileLoginActions) mobileLoginActions.style.display = 'none';
    if (mobileRegisterActions) mobileRegisterActions.style.display = 'none';

    if (window.innerWidth <= 768) {
        showLoginForm(); // default to login
    } else {
        loginPanel.style.display = 'flex';
        registerPanel.style.display = 'flex';
    }
}
window.addEventListener('resize', setupResponsiveForms);
setupResponsiveForms(); // Initial call

// Auth handlers
function handleAuth(form, mode) {
    form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const email = form.querySelector('input[name="email"]').value;
        const password = form.querySelector('input[name="password"]').value;

        const res = await fetch(`/api/auth/${mode}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email, password })
        });

        const data = await res.json();
        const messageEl = document.getElementById(`message-${mode}`);

        if (data.token) {
            document.cookie = `token=${data.token}; path=/; secure; SameSite=Strict`;

            // Fetch current theme from localStorage or <html data-theme="...">
            const currentTheme = localStorage.getItem('theme') || document.documentElement.getAttribute('data-theme') || 'light';

            // Send theme to the server
            try {
                await fetch('/api/user/theme', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': `Bearer ${data.token}`
                    },
                    body: JSON.stringify({ theme: currentTheme })
                });
            } catch (error) {
                console.error('Failed to save theme:', error);
            }

            // Redirect after theme is saved
            window.location.href = '/game';
        } else {
            messageEl.textContent = data.message || 'Failed to authenticate.';
        }
    });
}

handleAuth(loginForm, 'login');
handleAuth(registerForm, 'register');