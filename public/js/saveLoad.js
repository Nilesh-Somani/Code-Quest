// saveLoad.js (updated)

// helper: read token from localStorage or cookie (login sets cookie token)
function getToken() {
    const fromLocal = localStorage.getItem('token');
    if (fromLocal) return fromLocal;

    // read cookie named "token"
    const m = document.cookie.match(/(?:^|; )token=([^;]+)/);
    return m ? decodeURIComponent(m[1]) : null;
}

// helper: fetch the authenticated player from server using the token
async function getAuthenticatedPlayer() {
    const token = getToken();
    if (!token) return null;

    try {
        const res = await fetch('/api/player', {
            headers: {
                Authorization: 'Bearer ' + token
            }
        });
        if (!res.ok) return null;
        const player = await res.json();
        return player;
    } catch (err) {
        console.error('Error fetching authenticated player', err);
        return null;
    }
}

// Auto-save helper used by the game (called automatically after promo)
async function autoSaveProgress() {
    const token = getToken();
    if (!token) {
        console.info('Auto-save skipped: no token found.');
        return;
    }

    const player = await getAuthenticatedPlayer();
    if (!player || !player.email) {
        console.info('Auto-save skipped: no player/email available.');
        return;
    }

    showSpinner('Auto-saving progress...');

    try {
        // Step 1: Get existing saved progress from server
        const existingRes = await fetch(`/api/player/${encodeURIComponent(player.email)}`, {
            headers: { Authorization: 'Bearer ' + token }
        });
        const existingData = await existingRes.json();

        let existingProgress = existingData?.progress || {};

        // Step 2: Merge question pools
        const mergedProgress = {
            ...existingProgress,
            ...progress, // overwrite other fields with current state
            mcqPool: [...(existingProgress.mcqPool || []), ...(progress.mcqPool || [])],
            puzzlePool: [...(existingProgress.puzzlePool || []), ...(progress.puzzlePool || [])],
            promotionPool: [...(existingProgress.promotionPool || []), ...(progress.promotionPool || [])]
        };

        // ✅ Reset values to starting state
        mergedProgress.qIndex = 0;
        mergedProgress.roundCorrect = 0;
        mergedProgress.nextPuzzleAt = 3;
        mergedProgress.puzzleIndex = 0;
        mergedProgress.showingPromo = false;

        // Remove duplicates if necessary
        mergedProgress.mcqPool = [...new Set(mergedProgress.mcqPool)];
        mergedProgress.puzzlePool = [...new Set(mergedProgress.puzzlePool)];
        mergedProgress.promotionPool = [...new Set(mergedProgress.promotionPool)];

        // Step 3: Save merged progress
        const res = await fetch('/api/player/save', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: 'Bearer ' + token
            },
            body: JSON.stringify({
                email: player.email,
                progress: mergedProgress
            })
        });

        const result = await res.json();
        if (result?.success) {
            showPopup('💾 Progress auto-saved', true, 1200);
        } else {
            console.warn('Auto-save response:', result);
            showPopup('⚠️ Auto-save failed', false, 1500);
        }
    } catch (err) {
        console.error('Auto-save error', err);
        showPopup('❌ Auto-save failed', false, 2000);
        throw err;
    } finally {
        document.getElementById('spinner-overlay').classList.remove('active');
    }
}

// Save progress locally as a file
document.getElementById('save-btn').onclick = async () => {
    if (!canSaveOrLoad) {
        showPopup('⚠️ You can only save at the start of a level other than Basic-Low');
        return;
    }

    showSpinner('Saving Progress...');
    try {
        // Prepare data to save
        const player = await getAuthenticatedPlayer();
        if (!player || !player.email) {
            throw new Error('Authenticated player not found');
        }

        const saveData = {
            email: player.email,
            progress
        };

        // Create file blob
        const blob = new Blob([JSON.stringify(saveData, null, 2)], { type: "application/json" });

        // Trigger download without appending to DOM
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `CodeQuest_Save_${Date.now()}.json`;
        a.click();
        URL.revokeObjectURL(url);

        showPopup('💾 Progress Saved');
    } catch (err) {
        console.error(err);
        showPopup('❌ Save Failed', false, 2000);
    } finally {
        document.getElementById('spinner-overlay').classList.remove('active');
    }
};

// Load progress from local file
document.getElementById('load-btn').onclick = async () => {
    if (!canSaveOrLoad) {
        showPopup('⚠️ You can only load at the start of a level other than Basic-Low');
        return;
    }

    try {
        // Native File Picker (no input tag)
        const [fileHandle] = await window.showOpenFilePicker({
            types: [{
                description: 'Code Quest Save Files',
                accept: { 'application/json': ['.json'] }
            }],
            multiple: false
        });

        const file = await fileHandle.getFile();
        const text = await file.text();
        const loadedData = JSON.parse(text);

        if (!loadedData.progress) {
            throw new Error('Invalid save file');
        }

        // Merge into current progress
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
        }, loadedData.progress);

        if (progress.language) {
            window.lang = progress.language;
        }

        showPopup('📂 Progress Loaded');
        setTimeout(startRound, 500);
    } catch (err) {
        console.error(err);
        if (err.name !== 'AbortError') { // user canceled
            showPopup('❌ Load Failed', false, 2000);
        }
    } finally {
        document.getElementById('spinner-overlay').classList.remove('active');
    }
};