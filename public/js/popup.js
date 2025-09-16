// Popup
const popupOverlay = document.getElementById('popup-overlay');
function showPopup(message, autoHide = true, duration = 2000) {
    popupOverlay.classList.remove('hidden');
    popupOverlay.innerHTML = `
    <div class="popup${autoHide ? ' auto-fade' : ''}">${message}</div>
  `;

    if (autoHide) {
        setTimeout(() => {
            popupOverlay.classList.add('hidden');
            popupOverlay.innerHTML = ''; // clear content after fade
        }, duration);
    }
}