let sortableInstance;
function launchPuzzle(puz) {
    const npcInfo = getNPCInfo();
    document.getElementById('npc-img').src = `chars/${npcInfo.image}`;
    document.getElementById('npc-name').textContent = npcInfo.name;

    document.querySelector('.mcq-box').classList.add('hidden');
    document.getElementById('puzzle-area').classList.remove('hidden');
    document.getElementById('puzzleStory').innerHTML = `${escapeHTML(puz.story || '')}`;

    const originalLines = puz.puzzleText.slice(); // ordered lines from Together AI
    let shuffled = shuffle(originalLines.slice());
    while (JSON.stringify(shuffled) === JSON.stringify(originalLines)) {
        shuffled = shuffle(originalLines.slice());
    }

    // ✅ Generate solutionOrder using shuffled lines
    const solutionOrder = shuffled.map(line => originalLines.indexOf(line));

    // Store locally to compare on check
    puz._shuffled = shuffled;
    puz._solutionOrder = solutionOrder;

    const list = document.getElementById('puzzle-list');
    list.innerHTML = '';
    shuffled.forEach((line) => {
        const li = document.createElement('li');
        li.className = 'puzzle-line';
        li.innerHTML = `<pre class="puzzle-code">${escapeHTML(line)}</pre>`;
        li.setAttribute('tabindex', '0');
        list.appendChild(li);
    });

    sortableInstance?.destroy();
    sortableInstance = Sortable.create(list, { animation: 150 });

    document.getElementById('spinner-overlay').classList.remove('active');

    document.getElementById('puzzle-check').onclick = () => {
        const userOrder = [...list.children].map(li => li.textContent);

        if (JSON.stringify(userOrder) === JSON.stringify(originalLines)) {
            progress.puzzleIndex++;
            progress.nextPuzzleAt += 3;
            showPopup('✅ Puzzle Solved!');
            showSpinner('Loading MCQ');
            setTimeout(() => {
                document.getElementById('puzzle-area').classList.add('hidden');
                document.getElementById('mcqText').innerHTML = '';
                document.querySelector('.mcq-box').classList.remove('hidden');
                questionLock = false;
                setTimeout(showQuestion, 1500);
            }, defaultDelay);
        } else {
            showPopup('❌ Try again!');
        }
    };
}