function getCookie(name) {
    const match = document.cookie.match(new RegExp('(^| )' + name + '=([^;]+)'));
    return match ? match[2] : null;
}

const token = getCookie('token');
if (!token) {
    alert('Unauthorized. Redirecting to login.');
    window.location.href = 'login.html';
} else {
    window.currentUserEmail = JSON.parse(atob(token.split('.')[1])).email;
    fetch('/api/player/' + currentUserEmail, {
        headers: { Authorization: 'Bearer ' + token }
    })
        .then(res => {
            if (!res.ok) throw new Error('Invalid token');
            return res.json();
        })
        .then(data => {
            console.log('Player loaded:', data);
        })
        .catch(err => {
            alert('Session expired. Please login again.');
            document.cookie = 'token=; Max-Age=0; path=/;';
            window.location.href = 'login.html';
        });
}