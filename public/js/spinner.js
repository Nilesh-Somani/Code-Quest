// Animate Loading Text with wave
const baseAnimDelay = 100; // per-character delay
const defaultDelay = 2400;

function showSpinner(baseText = 'Loading') {
    document.getElementById('spinner-overlay').classList.add('active');
    document.getElementById('spinner-text').innerHTML = `
    <div class="loading-spinner"></div>
    <div class="loading-text">
      ${[...baseText + '...'].map((l, i) => `<span style="animation-delay:${i * baseAnimDelay}ms">${l}</span>`).join('')}
    </div>
  `;
}

// Animate "Loading game assets..." with wave
const loadingAssetsText = document.getElementById('loading-assets-text');
const text = 'Loading Game Assets...';
loadingAssetsText.innerHTML = [...text]
    .map((char, i) => `<span style="animation-delay:${i * baseAnimDelay}ms">${char}</span>`)
    .join('');