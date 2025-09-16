function renderMCQ(q) {
    const npcInfo = getNPCInfo();
    document.getElementById('npc-img').src = `chars/${npcInfo.image}`;
    document.getElementById('npc-name').textContent = npcInfo.name;

    document.getElementById('mcq-header').innerText = '❓ MCQ';
    document.querySelector('.puzzle-box').classList.add('hidden');
    document.querySelector('.mcq-box').classList.remove('hidden');

    if (!q || !Array.isArray(q.options)) {
        showPopup('Invalid MCQ format', false, 2000);
        return;
    }

    const mcqHTML = `
    <div class="story-text">${escapeHTML(q.story || '')}</div>
    ${q.text ? `<div class="question-text">${escapeHTML(q.text)}</div>` : ''}
    ${q.codeBlock ? `<pre class="code-block">${escapeHTML(q.codeBlock)}</pre>` : ''}
  `;
    document.getElementById('mcqText').innerHTML = mcqHTML;

    const optionsContainer = document.getElementById('options');
    optionsContainer.innerHTML = '';
    optionsContainer.classList.remove('hidden');

    q.options.forEach((opt, idx) => {
        const btn = document.createElement('div');
        btn.className = 'option';
        btn.textContent = opt;
        btn.onclick = () => handleMCQ(idx === q.correctIndex);
        optionsContainer.appendChild(btn);
    });

    document.getElementById('spinner-overlay').classList.remove('active');
}

async function handleMCQ(isCorrect) {
    if (!isCorrect) {
        showPopup('❌ Wrong — restarting');
        return setTimeout(() => {
            if (progress.showingPromo) {
                refetchFailedTypeOnly('Promotional');
            } else {
                refetchFailedTypeOnly('MCQ');
            }
        }, 1000);
    }

    if (progress.showingPromo) {
        // solved the promotional MCQ
        progress.showingPromo = false;

        // enable manual save/load
        canSaveOrLoad = true;
        document.getElementById('save-btn').disabled = false;
        document.getElementById('load-btn').disabled = false;

        showPopup('✅ Promo Solved!');

        // release question lock so next round/startRound can proceed
        questionLock = false;

        // move to next round after a short delay
        return setTimeout(finishRound, 1000);
    }

    // normal MCQ correct
    progress.roundCorrect++;
    progress.qIndex++;
    showPopup('✅ Correct!');
    questionLock = false;
    setTimeout(showQuestion, 1000);
}