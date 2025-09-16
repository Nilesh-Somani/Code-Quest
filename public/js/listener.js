const profileIcon = document.getElementById("profile-icon");
const profileDropdown = document.getElementById("profile-dropdown");

profileIcon.addEventListener("click", () => {
    profileDropdown.classList.toggle("hidden");
});

const logoutBtn = document.getElementById('logout');

logoutBtn.addEventListener('click', async (e) => {
    e.preventDefault(); // Prevent default link behavior

    try {
        const response = await fetch('api/auth/logout', {
            method: 'POST',
            credentials: 'include', // needed if token is stored in cookie
            headers: {
                'Content-Type': 'application/json',
            },
        });

        const result = await response.json();
        showPopup(result.message || 'Logged out');

        // Redirect after popup hides (2s match popup.js default duration)
        setTimeout(() => {
            window.location.href = '/';
        }, 2000);

    } catch (err) {
        showPopup('Logout failed. Try again.');
    }
});