function getCookie(name) {
    const match = document.cookie.match(new RegExp('(^| )' + name + '=([^;]+)'));
    return match ? match[2] : null;
}

(function () {
    const html = document.documentElement;
    const toggle = document.getElementById('theme-toggle');
    const token = getCookie('token');
    const email = token ? JSON.parse(atob(token.split('.')[1])).email : null;

    async function saveTheme(theme) {
        if (!email) return;
        await fetch('/api/user/theme', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: 'Bearer ' + token
            },
            body: JSON.stringify({ email, theme })
        });
    }

    async function applyTheme() {
        let theme;

        // If signed in, fetch from DB first
        if (email) {
            try {
                const res = await fetch('/api/user/theme/' + email, {
                    headers: { Authorization: 'Bearer ' + token }
                });
                const data = await res.json();
                theme = data.theme || 'light';
            } catch (err) {
                console.error("Failed to fetch theme from DB", err);
            }
        }

        // Fallback to localStorage if not signed in or failed fetch
        if (!theme) {
            theme = localStorage.getItem('theme') || 'light';
        }

        html.setAttribute('data-theme', theme);
        toggle.textContent = theme === 'dark' ? '☀️' : '🌙';
        localStorage.setItem('theme', theme);
    }

    applyTheme();

    toggle.addEventListener('click', () => {
        let theme = html.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
        html.setAttribute('data-theme', theme);
        toggle.textContent = theme === 'dark' ? '☀️' : '🌙';
        localStorage.setItem('theme', theme);
        saveTheme(theme);
    });
})();