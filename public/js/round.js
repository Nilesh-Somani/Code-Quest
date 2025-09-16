function setupLanguageSelection() {
    document.querySelectorAll('.lang-btn').forEach(btn => btn.onclick = () => {
        progress.language = btn.dataset.lang;
        document.getElementById('lang-select').classList.remove('active');
        showSpinner('Loading Questions');
        setTimeout(() => {
            startRound();
        }, defaultDelay);
    });
}

async function startRound(options = {}) {
    const { preserveProgress = false } = options;

    if (!preserveProgress) {
        // initialize fresh round state (original behavior)
        Object.assign(progress, {
            qIndex: 0,
            roundCorrect: 0,
            nextPuzzleAt: 3,
            puzzleIndex: 0,
            showingPromo: false,
            mcqPool: [],
            puzzlePool: [],
            promotionPool: []
        });
    } else {
        // preserve indices/tier/diff/language from server-supplied progress
        // but reset pools so we fetch correct questions for current tier/diff
        progress.mcqPool = [];
        progress.puzzlePool = [];
        progress.promotionPool = [];
        // make sure nextPuzzleAt and other minimal fields exist
        progress.nextPuzzleAt = progress.nextPuzzleAt || 3;
        progress.showingPromo = progress.showingPromo || false;
    }

    // compute canSaveOrLoad from current progress (same logic)
    canSaveOrLoad = !(progress.tier === 0 && progress.diff === 0 && (progress.qIndex === 0 || typeof progress.qIndex === 'undefined'));

    // mark loading and show spinner
    isRoundLoading = true;
    showSpinner('Loading Round Data');

    try {
        const [mcqs, puzzles, promos] = await Promise.all([
            fetchQuestions('MCQ'),
            fetchQuestions('Puzzle'),
            fetchQuestions('Promotional')
        ]);

        progress.mcqPool = mcqs || [];
        progress.puzzlePool = puzzles || [];
        progress.promotionPool = promos || [];

        // Allow questions to be shown
        questionLock = false;

        // render first question for current saved indices
        showQuestion();
    } catch (err) {
        console.error("❌ Failed to load round data:", err);
        showPopup("Failed to start round", false, 2000);
    } finally {
        // Always clear the loading marker & spinner so UI doesn't get stuck.
        isRoundLoading = false;
        // document.getElementById('spinner-overlay').classList.remove('active');
    }
}

async function fetchQuestions(type) {
    const lang = progress.language;
    const tier = tiers[progress.tier];
    const diff = diffs[progress.diff];

    const res = await fetch(`/api/questions/fetch/${type}/${lang}/${tier}/${diff}`);
    if (!res.ok) throw new Error(`${type} fetch failed`);
    return res.json(); // should return array
}

async function refetchFailedTypeOnly(type) {
    showSpinner(`Re-fetching ${type} questions...`);
    try {
        const fetched = await fetchQuestions(type);
        if (type === 'MCQ') progress.mcqPool = fetched;
        else if (type === 'Puzzle') progress.puzzlePool = fetched;
        else if (type === 'Promotional') progress.promotionPool = fetched;

        Object.assign(progress, {
            qIndex: 0,
            roundCorrect: 0,
            puzzleIndex: 0,
            showingPromo: false,
            nextPuzzleAt: 3
        });

        isRoundLoading = false;
        questionLock = false;
        showQuestion();
    } catch (err) {
        console.error(`❌ Failed to re-fetch ${type}`, err);
        showPopup(`Couldn't re-fetch ${type}`, false, 2000);
        isRoundLoading = false;
    } finally {
        isRoundLoading = false;
        questionLock = false;
        // document.getElementById('spinner-overlay').classList.remove('active');
    }
}

async function showQuestion() {
    document.getElementById('mcqText').innerHTML = '';
    document.getElementById('options').innerHTML = '';
    document.getElementById('puzzle-area').classList.add('hidden');
    document.getElementById('options').classList.add('hidden');

    if (questionLock) return;
    questionLock = true;

    // Puzzle
    if (progress.roundCorrect === progress.nextPuzzleAt) {
        const puzzle = progress.puzzlePool[progress.puzzleIndex];
        if (!puzzle) {
            console.warn("❌ Puzzle not found.");
            return finishRound();
        }

        showSpinner('Loading Puzzle');
        return setTimeout(() => launchPuzzle(puzzle), defaultDelay);
    }

    if (progress.puzzleIndex >= progress.puzzlePool.length && !progress.showingPromo) {
        const promo = progress.promotionPool[0]; // use first promo MCQ
        if (promo) {
            progress.showingPromo = true;
            showSpinner('Loading Promotional MCQ');
            return setTimeout(() => renderMCQ(promo), defaultDelay);
        }
    }

    // MCQ
    const mcq = progress.mcqPool[progress.qIndex];
    if (!mcq || !mcq.options) {
        return finishRound();
    }

    showSpinner('Loading MCQ');
    return setTimeout(() => renderMCQ(mcq), defaultDelay);
}

// Finish round
async function finishRound() {
    // advance diff/tier
    progress.diff++;
    if (progress.diff > 2) {
        progress.tier++;
        progress.diff = 0;
    }

    // if all tiers finished
    if (progress.tier >= tiers.length) {
        showPopup("🎉 You've completed all tiers!", false, 3000);
        return;
    }

    // auto-save progress (non-blocking but awaited so we know if it succeeded)
    try {
        await autoSaveProgress(); // function defined in saveLoad.js (see patch)
    } catch (err) {
        console.warn('Auto-save failed', err);
    }

    // Reset per-round indices so next round starts at its beginning
    progress.qIndex = 0;
    progress.roundCorrect = 0;
    progress.nextPuzzleAt = 3;
    progress.puzzleIndex = 0;
    progress.showingPromo = false;
    progress.mcqPool = [];
    progress.puzzlePool = [];
    progress.promotionPool = [];

    // notify user and start next round fresh
    showPopup(`👍 Next: ${tiers[progress.tier]} – ${diffs[progress.diff]}`);
    setTimeout(() => startRound({ preserveProgress: false }), 1500);
}