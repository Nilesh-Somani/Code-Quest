// ---------- auth helpers ----------
function getTokenFromCookieOrStorage() {
    const fromLocal = localStorage.getItem('token');
    if (fromLocal) return fromLocal;
    const m = document.cookie.match(/(?:^|; )token=([^;]+)/);
    return m ? decodeURIComponent(m[1]) : null;
}

async function fetchAuthenticatedPlayer() {
    const token = getTokenFromCookieOrStorage();
    if (!token) return null;
    try {
        const res = await fetch('/api/player', {
            headers: { Authorization: 'Bearer ' + token }
        });
        if (!res.ok) return null;
        return await res.json();
    } catch (err) {
        console.warn('fetchAuthenticatedPlayer failed', err);
        return null;
    }
}

Promise.all([
    fetch('/api/npcs').then(r => r.json())
])
    .then(async ([npcList]) => {
        npcs = formatNPCs(npcList);

        // small initial delay to show loading UI
        setTimeout(async () => {
            // remove initial loading overlay (assets loaded)
            document.getElementById('loading-overlay').remove();

            // Try to fetch authenticated player (if logged in)
            const player = await fetchAuthenticatedPlayer();

            // If player exists and has progress, apply it
            if (player && player.progress) {
                // merge server progress defensively into client `progress`
                progress = Object.assign({
                    qIndex: 0,
                    roundCorrect: 0,
                    nextPuzzleAt: 3,
                    puzzleIndex: 0,
                    showingPromo: false,
                    mcqPool: [],
                    puzzlePool: [],
                    promotionPool: [],
                    tier: 0,
                    diff: 0,
                    language: ''
                }, player.progress);

                // sync a window-level lang variable if some parts of code expect it
                if (progress.language) window.lang = progress.language;

                // choose NPC for saved tier/diff (safe get)
                const npcInfo = getNPCInfo();
                document.getElementById('npc-img').src = `chars/${npcInfo.image}`;
                document.getElementById('npc-name').textContent = npcInfo.name;

                // If user selected a language and has some progress (not fresh start)
                const hasDoneSomething = (progress.tier !== 0) || (progress.diff !== 0) ||
                    (progress.qIndex !== 0) || (progress.puzzleIndex !== 0);

                if (progress.language && hasDoneSomething) {
                    // start straight from saved progress, don't show language selector
                    // show small confirmation and start; startRound will preserve progress
                    document.getElementById('lang-select')?.classList.remove('active'); // hide selector
                    showSpinner('Resuming saved game...');
                    // enable save/load buttons according to existing logic (compute canSaveOrLoad)
                    canSaveOrLoad = !(progress.tier === 0 && progress.diff === 0 && progress.qIndex === 0);
                    document.getElementById('save-btn').disabled = !canSaveOrLoad;
                    document.getElementById('load-btn').disabled = !canSaveOrLoad;

                    // start round preserving the loaded progress
                    await startRound({ preserveProgress: true });
                    return;
                }
            }

            // normal fresh flow — show language selector
            document.getElementById('lang-select').classList.add('active');

            const npcInfo = getNPCInfo();
            document.getElementById('npc-img').src = `chars/${npcInfo.image}`;
            document.getElementById('npc-name').textContent = npcInfo.name;

            setupLanguageSelection();
        }, 1500);
    })
    .catch(err => showPopup('Failed to load game data', false, 3000));

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

// Load question when needed
async function loadQuestion(type) {
    const lang = progress.language;
    const tier = tiers[progress.tier];
    const diff = diffs[progress.diff];

    try {
        await sleep(5000);
        const res = await fetch(`/api/questions/fetch/${type}/${lang}/${tier}/${diff}`);
        if (!res.ok) throw new Error('Server returned error');
        const data = await res.json();
        return data;
    } catch (err) {
        console.error(`❌ Error loading ${type}:`, err.message);
        showPopup(`Failed to load ${type}`, false, 2000);
        return null;
    }
}

// Format NPCs into tiers/difficulties like original structure expected
function formatNPCs(list) {
    const formatted = {};
    for (const npc of list) {
        if (!formatted[npc.tier]) formatted[npc.tier] = {};
        formatted[npc.tier][npc.diff] = {
            name: npc.name,
            image: npc.image
        };
    }
    return formatted;
}

function getNPCInfo() {
    return npcs[tiers[progress.tier]][diffs[progress.diff]];
}