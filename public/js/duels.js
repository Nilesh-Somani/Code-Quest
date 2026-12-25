(function () {
    'use strict';

    const state = {
        user: null,
        socket: null,
        waitMode: null, // 'queue' | 'room' | null
        waitStartedAt: 0,
        waitTimer: null,
        autoAdvanceTimer: null,
        autoAdvanceInterval: null,
        forfeitFallbackTimer: null,
        roomCode: '',
        roomId: '',
        questions: [],
        duelMode: 'standard',
        totalQuestions: 5,
        currentIndex: 0,
        currentQuestion: null,
        currentCcUi: null,
        answeredCurrent: false,
        pendingSubmit: false,
        pendingRunCode: false,
        answerResultReceived: false,
        sortableInstance: null,
        countdownInterval: null,
        endsAtMs: 0,
        durationMs: 120000,
        you: { name: 'You', score: 0, correctCount: 0, results: [], eloRating: 1200 },
        opponent: { name: 'Opponent', score: 0, results: [], eloRating: 1200, isBot: false },
        historyTable: null,
        lastConfig: { language: 'Python', tier: 'Basic', duelMode: 'standard', mode: 'bot' },
    };

    function highlightLine(line, prismLang) {
        try {
            if (window.Prism && window.Prism.languages && window.Prism.languages[prismLang]) {
                return window.Prism.highlight(line || ' ', window.Prism.languages[prismLang], prismLang);
            }
        } catch (_err) {
            // fallback
        }
        return CQ.escapeHTML(line || ' ');
    }

    function destroySortable() {
        if (state.sortableInstance && typeof state.sortableInstance.destroy === 'function') {
            state.sortableInstance.destroy();
        }
        state.sortableInstance = null;
    }

    function clearAutoAdvanceTimers() {
        if (state.autoAdvanceTimer) {
            clearTimeout(state.autoAdvanceTimer);
            state.autoAdvanceTimer = null;
        }
        if (state.autoAdvanceInterval) {
            clearInterval(state.autoAdvanceInterval);
            state.autoAdvanceInterval = null;
        }
    }

    function clearForfeitTimer() {
        if (state.forfeitFallbackTimer) {
            clearTimeout(state.forfeitFallbackTimer);
            state.forfeitFallbackTimer = null;
        }
        const forfeitBtn = document.getElementById('duel-forfeit-btn');
        if (forfeitBtn) {
            forfeitBtn.disabled = false;
            forfeitBtn.textContent = 'Forfeit';
        }
    }

    function stopTimers() {
        if (state.waitTimer) {
            clearInterval(state.waitTimer);
            state.waitTimer = null;
        }
        if (state.countdownInterval) {
            clearInterval(state.countdownInterval);
            state.countdownInterval = null;
        }
        clearAutoAdvanceTimers();
        clearForfeitTimer();
    }

    function setSocketBadge(text, badgeClass = '', iconName = '') {
        const el = document.getElementById('duel-socket-status');
        if (!el) return;
        const iconHtml = iconName ? `${CQ.icon(iconName, { size: 'sm' })} ` : '';
        el.innerHTML = `${iconHtml}<span>${CQ.escapeHTML(text)}</span>`;
        el.className = `cq-pill ${badgeClass}`.trim();
    }

    function showLobby() {
        destroySortable();
        if (state.countdownInterval) {
            clearInterval(state.countdownInterval);
            state.countdownInterval = null;
        }
        clearAutoAdvanceTimers();
        clearForfeitTimer();
        document.getElementById('duel-lobby-view')?.classList.remove('hidden');
        document.getElementById('duel-arena-view')?.classList.add('hidden');
    }

    function showArena() {
        document.getElementById('duel-lobby-view')?.classList.add('hidden');
        document.getElementById('duel-arena-view')?.classList.remove('hidden');
    }

    function setWaitingState(mode, { roomCode = '' } = {}) {
        state.waitMode = mode;
        state.roomCode = roomCode;
        const card = document.getElementById('duel-waiting-card');
        const titleEl = document.getElementById('duel-waiting-title');
        const subEl = document.getElementById('duel-waiting-sub');
        const codeWrap = document.getElementById('duel-room-code-wrap');
        const codeDisplay = document.getElementById('duel-room-code-display');

        if (state.waitTimer) {
            clearInterval(state.waitTimer);
            state.waitTimer = null;
        }

        if (!mode) {
            card?.classList.add('hidden');
            codeWrap?.classList.add('hidden');
            setModeButtonsDisabled(false);
            return;
        }

        setModeButtonsDisabled(true);
        card?.classList.remove('hidden');
        state.waitStartedAt = Date.now();

        if (mode === 'room') {
            if (titleEl) titleEl.textContent = 'Private Room Ready — Share Code with Opponent';
            if (codeDisplay) codeDisplay.textContent = roomCode || '------';
            codeWrap?.classList.remove('hidden');
        } else {
            const lang = document.getElementById('duel-language')?.value || 'Python';
            const tier = document.getElementById('duel-tier')?.value || 'Basic';
            const duelMode = document.getElementById('duel-mode-select')?.value || 'standard';
            const modePrefix = duelMode === 'algorithm' ? 'Algorithm ' : '';
            if (titleEl) titleEl.textContent = `Searching for ${modePrefix}${lang} (${tier}) opponent...`;
            codeWrap?.classList.add('hidden');
        }

        const updateElapsed = () => {
            const sec = Math.max(0, Math.floor((Date.now() - state.waitStartedAt) / 1000));
            if (subEl) {
                subEl.textContent = mode === 'room'
                    ? `Waiting for friend to join · ${sec}s`
                    : `Live matchmaking active · ${sec}s`;
            }
        };
        updateElapsed();
        state.waitTimer = setInterval(updateElapsed, 1000);
    }

    function setModeButtonsDisabled(disabled) {
        const flag = Boolean(disabled);
        ['duel-find-btn', 'duel-create-room-btn', 'duel-bot-btn', 'duel-room-input'].forEach((id) => {
            const el = document.getElementById(id);
            if (el) el.disabled = flag;
        });
        const joinSubmit = document.querySelector('#duel-join-room-form button[type="submit"]');
        if (joinSubmit) joinSubmit.disabled = flag;
    }

    function syncDuelPuzzleButtons(listEl) {
        if (!listEl) return;
        const items = Array.from(listEl.querySelectorAll('.cq-puzzle-item'));
        const total = items.length;
        items.forEach((item, idx) => {
            const upBtn = item.querySelector('[data-move="up"]');
            const downBtn = item.querySelector('[data-move="down"]');
            if (upBtn) {
                upBtn.disabled = state.answeredCurrent || idx === 0;
                upBtn.setAttribute('aria-label', `Move line ${idx + 1} of ${total} up`);
            }
            if (downBtn) {
                downBtn.disabled = state.answeredCurrent || idx === total - 1;
                downBtn.setAttribute('aria-label', `Move line ${idx + 1} of ${total} down`);
            }
        });
    }

    function renderPips(mountId, results, total) {
        const el = document.getElementById(mountId);
        if (!el) return;
        const count = Math.max(1, total || 5);
        const list = Array.isArray(results) ? results : [];
        let html = '';
        for (let i = 0; i < count; i += 1) {
            const r = list[i];
            let cls = '';
            if (r === true || r === 'correct') cls = 'is-correct';
            else if (r === false || r === 'wrong') cls = 'is-wrong';
            else if (r === 'done') cls = 'is-done';
            html += `<span class="cq-duel-pip ${cls}"></span>`;
        }
        el.innerHTML = html;
    }

    function updateScoreboard() {
        const youNameEl = document.getElementById('duel-you-name');
        const youScoreEl = document.getElementById('duel-you-score');
        const youEloEl = document.getElementById('duel-you-elo');
        const oppNameEl = document.getElementById('duel-opp-name');
        const oppScoreEl = document.getElementById('duel-opp-score');
        const oppEloEl = document.getElementById('duel-opp-elo');
        const qCounterEl = document.getElementById('duel-q-counter');

        if (youEloEl) {
            youEloEl.textContent = `${Number(state.you.eloRating || 1200)} ELO`;
        }
        if (oppEloEl) {
            oppEloEl.textContent = state.opponent.isBot
                ? 'Bot'
                : `${Number(state.opponent.eloRating || 1200)} ELO`;
        }

        if (youNameEl) {
            const baseYou = state.you.name || 'You';
            youNameEl.textContent = !youEloEl && state.you.eloRating
                ? `${baseYou} (${Number(state.you.eloRating)} ELO)`
                : baseYou;
        }
        if (youScoreEl) youScoreEl.textContent = `${Number(state.you.score || 0)} pts`;
        if (oppNameEl) {
            const baseOpp = state.opponent.name || 'Opponent';
            oppNameEl.textContent = !oppEloEl && !state.opponent.isBot && state.opponent.eloRating
                ? `${baseOpp} (${Number(state.opponent.eloRating)} ELO)`
                : baseOpp;
        }
        if (oppScoreEl) oppScoreEl.textContent = `${Number(state.opponent.score || 0)} pts`;
        if (qCounterEl) qCounterEl.textContent = `Q ${Math.min(state.currentIndex + 1, state.totalQuestions)} / ${state.totalQuestions}`;

        renderPips('duel-you-pips', state.you.results, state.totalQuestions);
        renderPips('duel-opp-pips', state.opponent.results, state.totalQuestions);
    }

    function startCountdown(endsAtMs, durationMs) {
        if (state.countdownInterval) {
            clearInterval(state.countdownInterval);
            state.countdownInterval = null;
        }
        state.durationMs = Math.max(1000, Number(durationMs) || 120000);
        state.endsAtMs = endsAtMs || Date.now() + state.durationMs;

        const numEl = document.getElementById('duel-timer-num');
        const barEl = document.getElementById('duel-timer-bar');

        const tick = () => {
            const remaining = Math.max(0, state.endsAtMs - Date.now());
            const secs = Math.ceil(remaining / 1000);
            const pct = Math.max(0, Math.min(100, (remaining / state.durationMs) * 100));
            if (numEl) {
                numEl.textContent = `${secs}s`;
                numEl.classList.toggle('is-urgent', secs <= 7);
            }
            if (barEl) {
                barEl.style.width = `${pct.toFixed(1)}%`;
            }
            if (remaining <= 0 && state.countdownInterval) {
                clearInterval(state.countdownInterval);
                state.countdownInterval = null;
            }
        };

        tick();
        state.countdownInterval = setInterval(tick, 150);
    }

    function renderDuelQuestion(question, index = 0) {
        destroySortable();
        clearAutoAdvanceTimers();
        const q = question?.question && typeof question.question === 'object' ? question.question : question;
        if (!q) return;

        state.currentQuestion = q;
        state.currentIndex = Number(index ?? state.currentIndex ?? 0);
        state.answeredCurrent = false;
        state.pendingSubmit = false;
        state.pendingRunCode = false;
        state.answerResultReceived = false;
        state.currentCcUi = null;

        showArena();
        updateScoreboard();

        const langEl = document.getElementById('duel-q-lang');
        const typeEl = document.getElementById('duel-q-type');
        const topicEl = document.getElementById('duel-q-topic');
        const body = document.getElementById('duel-question-body');
        const feedback = document.getElementById('duel-round-feedback');

        if (langEl) langEl.textContent = q.language || state.lastConfig.language;
        if (typeEl) typeEl.textContent = q.type || 'MCQ';
        if (topicEl) topicEl.textContent = q.topic || 'Fundamentals';
        if (feedback) {
            feedback.className = 'cq-explanation-drawer hidden';
            feedback.innerHTML = '';
        }
        if (!body) return;

        const prismLang = CQ.prismLang(q.language || state.lastConfig.language);
        const headingHtml = `<h2 style="margin:0 0 0.85rem; font-size:1.15rem; font-weight:700;">${CQ.escapeHTML(q.question || 'Solve this challenge')}</h2>`;

        function emitAnswer(answerPayload, uiMeta = {}) {
            if (state.answeredCurrent || !state.socket) return;
            state.answeredCurrent = true;
            state.pendingSubmit = true;
            if (uiMeta.lockDom !== false) {
                body.querySelectorAll('button, input').forEach((el) => {
                    el.disabled = true;
                });
            }
            if (state.sortableInstance && typeof state.sortableInstance.option === 'function') {
                state.sortableInstance.option('disabled', true);
            }
            uiMeta.selectedButton?.classList.add('selected');

            state.socket.emit('duel:submit_answer', {
                roomId: state.roomId,
                questionId: q._id || q.id,
                answerPayload,
            });
        }

        if (q.type === 'MCQ' || q.type === 'Promotional') {
            const keys = ['A', 'B', 'C', 'D', 'E'];
            const codeHtml = q.codeBlock
                ? `<div class="cq-code-block"><pre><code class="language-${prismLang}">${CQ.escapeHTML(q.codeBlock)}</code></pre></div>`
                : '';
            body.innerHTML = `
                ${headingHtml}
                ${codeHtml}
                <div class="cq-stack" style="gap:0.55rem; margin-top:0.85rem;">
                    ${(q.options || [])
                        .map(
                            (opt, idx) => `
                            <button type="button" class="cq-option-btn" data-duel-opt="${idx}">
                                <span class="cq-option-key">${keys[idx] || idx + 1}</span>
                                <span>${CQ.escapeHTML(opt)}</span>
                            </button>
                        `
                        )
                        .join('')}
                </div>
            `;
            CQ.highlightCode(body);
            body.querySelectorAll('[data-duel-opt]').forEach((btn) => {
                btn.addEventListener('click', () => {
                    emitAnswer({ selectedIndex: Number(btn.getAttribute('data-duel-opt')) }, { selectedButton: btn });
                });
            });
        } else if (q.type === 'FindTheBug') {
            const lines = String(q.codeBlock || '').split('\n');
            let selectedLineIndex = null;
            body.innerHTML = `
                ${headingHtml}
                <div class="cq-bug-lines">
                    ${lines
                        .map(
                            (line, idx) => `
                            <button type="button" class="cq-bug-line" data-duel-line="${idx}">
                                <span class="cq-bug-linenum">${idx + 1}</span>
                                <span class="cq-bug-code">${highlightLine(line, prismLang)}</span>
                            </button>
                        `
                        )
                        .join('')}
                </div>
                <div class="cq-flex-between" style="margin-top:0.95rem;">
                    <span class="cq-muted" id="duel-bug-lbl">Select the buggy line above.</span>
                    <button type="button" class="cq-btn cq-btn-primary" id="duel-bug-submit" disabled>${CQ.icon('flag', { size: 'sm' })} <span>Submit Bug Line</span></button>
                </div>
            `;
            const subBtn = document.getElementById('duel-bug-submit');
            const lbl = document.getElementById('duel-bug-lbl');
            body.querySelectorAll('[data-duel-line]').forEach((btn) => {
                btn.addEventListener('click', () => {
                    if (state.answeredCurrent) return;
                    body.querySelectorAll('[data-duel-line]').forEach((b) => b.classList.remove('selected'));
                    btn.classList.add('selected');
                    selectedLineIndex = Number(btn.getAttribute('data-duel-line'));
                    if (lbl) lbl.textContent = `Line ${selectedLineIndex + 1} selected`;
                    if (subBtn) subBtn.disabled = false;
                });
            });
            subBtn?.addEventListener('click', () => {
                if (selectedLineIndex !== null) emitAnswer({ selectedLineIndex });
            });
        } else if (q.type === 'FillInBlank') {
            const codeHtml = q.codeBlock
                ? `<div class="cq-code-block"><pre><code class="language-${prismLang}">${CQ.escapeHTML(q.codeBlock)}</code></pre></div>`
                : '';
            body.innerHTML = `
                ${headingHtml}
                ${codeHtml}
                <form id="duel-fill-form" class="cq-row" style="margin-top:1rem;">
                    <input type="text" class="cq-input" id="duel-fill-input" placeholder="Type missing answer..." style="flex:1; min-width:200px; font-family:var(--cq-mono);" required />
                    <button type="submit" class="cq-btn cq-btn-primary">Submit</button>
                </form>
            `;
            CQ.highlightCode(body);
            if (typeof CQ.enhanceFillBlankBlocks === 'function') {
                const headingEl = body.querySelector('h2');
                if (headingEl) CQ.enhanceFillBlankBlocks(headingEl, q.blankLength);
                body.querySelectorAll('.cq-code-block').forEach((el) => {
                    CQ.enhanceFillBlankBlocks(el, q.blankLength);
                });
            }
            const inp = document.getElementById('duel-fill-input');
            inp?.focus();
            document.getElementById('duel-fill-form')?.addEventListener('submit', (e) => {
                e.preventDefault();
                const text = inp ? inp.value.trim() : '';
                if (text) emitAnswer({ text });
            });
        } else if (q.type === 'Puzzle') {
            const lines = Array.isArray(q.puzzleText) ? q.puzzleText : [];
            body.innerHTML = `
                ${headingHtml}
                <ul class="cq-puzzle-list" id="duel-puzzle-list">
                    ${lines
                        .map(
                            (line) => `
                            <li class="cq-puzzle-item" data-line="${CQ.escapeHTML(line)}">
                                <span aria-hidden="true" class="cq-muted">⋮⋮</span>
                                <code class="cq-puzzle-code">${CQ.escapeHTML(line)}</code>
                                <div class="cq-row" style="gap:0.25rem;">
                                    <button type="button" class="cq-btn cq-btn-ghost cq-btn-sm" data-move="up" aria-label="Move up">↑</button>
                                    <button type="button" class="cq-btn cq-btn-ghost cq-btn-sm" data-move="down" aria-label="Move down">↓</button>
                                </div>
                            </li>
                        `
                        )
                        .join('')}
                </ul>
                <div style="margin-top:1rem;">
                    <button type="button" class="cq-btn cq-btn-primary" id="duel-puzzle-submit">${CQ.icon('check', { size: 'sm' })} <span>Submit Order</span></button>
                </div>
            `;
            const listEl = document.getElementById('duel-puzzle-list');
            if (listEl && window.Sortable) {
                state.sortableInstance = window.Sortable.create(listEl, {
                    animation: 150,
                    onEnd: () => syncDuelPuzzleButtons(listEl),
                });
            }
            syncDuelPuzzleButtons(listEl);
            listEl?.addEventListener('click', (e) => {
                const moveBtn = e.target.closest('[data-move]');
                if (!moveBtn || state.answeredCurrent) return;
                const item = moveBtn.closest('.cq-puzzle-item');
                if (!item) return;
                const dir = moveBtn.getAttribute('data-move');
                let moved = false;
                if (dir === 'up' && item.previousElementSibling) {
                    listEl.insertBefore(item, item.previousElementSibling);
                    moved = true;
                }
                if (dir === 'down' && item.nextElementSibling) {
                    listEl.insertBefore(item.nextElementSibling, item);
                    moved = true;
                }
                if (moved) syncDuelPuzzleButtons(listEl);
            });
            document.getElementById('duel-puzzle-submit')?.addEventListener('click', () => {
                if (!listEl) return;
                const orderedLines = Array.from(listEl.querySelectorAll('.cq-puzzle-item')).map((li) =>
                    li.getAttribute('data-line')
                );
                emitAnswer({ orderedLines });
            });
        } else if (q.type === 'CodeChallenge') {
            state.currentCcUi = CQ.mountCodeChallenge(body, q, {
                submitLabel: 'Submit Duel Solution',
                onRun: async ({ code }, ccUi) => {
                    state.currentCcUi = ccUi;
                    if (!state.socket || !state.socket.connected) {
                        ccUi.showRunError('Not connected to duel server.');
                        ccUi.setRunning(false);
                        return;
                    }
                    state.pendingRunCode = true;
                    state.socket.emit('duel:run_code', {
                        roomId: state.roomId,
                        questionId: q._id || q.id,
                        code,
                    });
                },
                onSubmit: async ({ code }, ccUi) => {
                    if (state.answeredCurrent || !state.socket) return;
                    state.currentCcUi = ccUi;
                    ccUi.lock();
                    emitAnswer({ code }, { lockDom: false });
                },
            });
        }
    }

    function handleAnswerResult(res) {
        state.pendingSubmit = false;
        state.answerResultReceived = true;
        const feedback = document.getElementById('duel-round-feedback');
        const body = document.getElementById('duel-question-body');
        const q = state.currentQuestion;
        const correct = Boolean(res.correct);

        const pointsEarned = Number(res.pointsEarned ?? 0);
        if (typeof res.score === 'number') state.you.score = res.score;
        if (typeof res.correctCount === 'number') state.you.correctCount = res.correctCount;
        state.you.results[state.currentIndex] = correct ? 'correct' : 'wrong';
        updateScoreboard();

        let codeSummaryBadge = '';
        if (q && q.type === 'CodeChallenge') {
            if (res.codeRunResult) {
                const mergedResult = { ...res.codeRunResult, correct };
                if (state.currentCcUi && typeof state.currentCcUi.showResults === 'function') {
                    state.currentCcUi.showResults(mergedResult);
                } else if (typeof CQ.renderCodeChallengeResults === 'function') {
                    const resultsMount = body?.querySelector('[data-cc-results]');
                    if (resultsMount) {
                        CQ.renderCodeChallengeResults(resultsMount, mergedResult, { isSubmission: true });
                    }
                }
                const resultsArr = Array.isArray(res.codeRunResult.results) ? res.codeRunResult.results : [];
                const passedTests = Number(
                    res.codeRunResult.passedCount ??
                    res.codeRunResult.passedTests ??
                    resultsArr.filter((r) => r.passed || r.ok).length
                );
                const totalTests = Number(
                    res.codeRunResult.totalCount ??
                    res.codeRunResult.totalTests ??
                    resultsArr.length
                );
                if (totalTests > 0) {
                    codeSummaryBadge = `<span class="cq-badge ${correct ? 'cq-badge-success' : 'cq-badge-danger'}">${passedTests} / ${totalTests} Tests Passed</span>`;
                }
            }
        } else if (q && (q.type === 'MCQ' || q.type === 'Promotional') && body) {
            const correctIdx = res.correctAnswer?.correctIndex;
            body.querySelectorAll('[data-duel-opt]').forEach((btn) => {
                const idx = Number(btn.getAttribute('data-duel-opt'));
                if (idx === correctIdx) btn.classList.add('correct');
                else if (btn.classList.contains('selected') && !correct) btn.classList.add('wrong');
            });
        } else if (q && q.type === 'FindTheBug' && body) {
            const buggyIdx = res.correctAnswer?.buggyLineIndex;
            body.querySelectorAll('[data-duel-line]').forEach((btn) => {
                const idx = Number(btn.getAttribute('data-duel-line'));
                if (idx === buggyIdx) btn.classList.add('correct');
                else if (btn.classList.contains('selected') && !correct) btn.classList.add('wrong');
            });
        }

        if (feedback) {
            const nextIndex = state.currentIndex + 1;
            const hasNext = nextIndex < state.questions.length;
            const delayMs = q && q.type === 'CodeChallenge' ? 2400 : 1200;
            const expectedBlankHtml =
                !correct && q && q.type === 'FillInBlank' && res.correctAnswer?.blankAnswer
                    ? `<p style="margin:0.5rem 0 0;"><strong>Expected Answer:</strong> <code>${CQ.escapeHTML(res.correctAnswer.blankAnswer)}</code></p>`
                    : '';
            feedback.className = `cq-explanation-drawer ${correct ? 'correct' : 'wrong'}`;
            feedback.innerHTML = `
                <div class="cq-flex-between" style="flex-wrap:wrap; gap:0.5rem;">
                    <div class="cq-row" style="gap:0.45rem;">
                        <strong>${correct ? `${CQ.icon('check', { size: 'sm' })} Correct!` : `${CQ.icon('x', { size: 'sm' })} Incorrect`}</strong>
                        ${pointsEarned > 0 ? `<span class="cq-badge cq-badge-success">+${pointsEarned} pts</span>` : ''}
                        ${codeSummaryBadge}
                    </div>
                    ${
                        hasNext
                            ? `<div class="cq-row" style="gap:0.5rem; align-items:center;"><span class="cq-muted" id="duel-autoadvance-status" style="font-size:0.82rem;">Next question in ${(delayMs / 1000).toFixed(1)}s...</span><button type="button" class="cq-btn cq-btn-secondary cq-btn-sm" id="duel-next-btn">Next Question →</button></div>`
                            : `<span class="cq-muted" style="font-size:0.84rem;">All ${state.totalQuestions} answered — waiting for opponent...</span>`
                    }
                </div>
                ${expectedBlankHtml}
                ${res.explanation ? `<p style="margin:0.55rem 0 0;">${CQ.escapeHTML(res.explanation)}</p>` : ''}
            `;

            if (hasNext) {
                let advanced = false;
                const advance = () => {
                    if (advanced) return;
                    advanced = true;
                    clearAutoAdvanceTimers();
                    if (state.questions[nextIndex]) {
                        renderDuelQuestion(state.questions[nextIndex], nextIndex);
                    }
                };
                document.getElementById('duel-next-btn')?.addEventListener('click', advance);
                clearAutoAdvanceTimers();
                const startedAt = Date.now();
                const statusEl = document.getElementById('duel-autoadvance-status');
                state.autoAdvanceInterval = setInterval(() => {
                    if (!statusEl || !document.body.contains(statusEl)) {
                        clearInterval(state.autoAdvanceInterval);
                        state.autoAdvanceInterval = null;
                        return;
                    }
                    const remSec = Math.max(0, (delayMs - (Date.now() - startedAt)) / 1000);
                    statusEl.textContent = `Next question in ${remSec.toFixed(1)}s...`;
                }, 100);
                state.autoAdvanceTimer = setTimeout(advance, delayMs);
            }
        }
    }

    function showDuelSummaryModal(summary) {
        stopTimers();
        destroySortable();
        showLobby();

        if (summary.hud) CQ.updateHud(summary.hud);
        state.historyTable?.reload(true);

        const yourScore = Number(summary.yourScore ?? state.you.score ?? 0);
        const oppScore = Number(summary.opponentScore ?? state.opponent.score ?? 0);
        const outcome = summary.outcome || (yourScore > oppScore ? 'win' : yourScore < oppScore ? 'loss' : 'draw');
        const xpEarned = Number(summary.xpEarned ?? 0);
        const accuracy = Number(
            summary.accuracy ??
                (state.totalQuestions > 0
                    ? Math.round((state.you.results.filter((r) => r === 'correct').length / state.totalQuestions) * 100)
                    : 0)
        );

        const bannerTitle =
            outcome === 'win'
                ? 'Victory!'
                : outcome === 'draw'
                    ? 'Draw Match!'
                    : 'Duel Complete';
        const bannerBadgeClass =
            outcome === 'win'
                ? 'cq-badge-success'
                : outcome === 'draw'
                    ? 'cq-badge-warn'
                    : 'cq-badge-danger';

        let eloBadgeHtml = '';
        if (summary.isBotMatch || summary.mode === 'bot') {
            eloBadgeHtml = '<span class="cq-badge">Unranked (Bot)</span>';
        } else if (summary.eloAward && typeof summary.eloAward.eloDelta === 'number') {
            const delta = Number(summary.eloAward.eloDelta);
            const sign = delta > 0 ? '+' : '';
            const eloCls = delta > 0 ? 'cq-badge-success' : delta < 0 ? 'cq-badge-danger' : 'cq-badge-warn';
            eloBadgeHtml = `<span class="cq-badge ${eloCls}">${sign}${delta} ELO (${Number(summary.eloAward.eloAfter ?? 1200)})</span>`;
        }

        CQ.modal({
            title: bannerTitle,
            subtitle: `${state.you.name} vs ${state.opponent.name}`,
            size: 'md',
            content: `
                <div class="cq-stack" style="gap:1rem;">
                    <div class="cq-flex-between" style="flex-wrap:wrap; gap:0.5rem;">
                        <span class="cq-badge ${bannerBadgeClass}">${CQ.icon(outcome === 'win' ? 'trophy' : outcome === 'draw' ? 'shield' : 'swords', { size: 'sm' })} ${CQ.escapeHTML(outcome.toUpperCase())}</span>
                        <div class="cq-row" style="gap:0.45rem; flex-wrap:wrap;">
                            ${eloBadgeHtml}
                            ${xpEarned > 0 ? `<span class="cq-badge cq-badge-accent">+${xpEarned} XP Earned</span>` : ''}
                        </div>
                    </div>
                    <div class="cq-grid-3">
                        <div class="cq-card cq-card-subtle" style="text-align:center;">
                            <div class="cq-muted" style="font-size:0.78rem;">Your Score</div>
                            <div style="font-size:1.5rem; font-weight:800; color:var(--cq-accent);">${yourScore}</div>
                        </div>
                        <div class="cq-card cq-card-subtle" style="text-align:center;">
                            <div class="cq-muted" style="font-size:0.78rem;">Opponent</div>
                            <div style="font-size:1.5rem; font-weight:800;">${oppScore}</div>
                        </div>
                        <div class="cq-card cq-card-subtle" style="text-align:center;">
                            <div class="cq-muted" style="font-size:0.78rem;">Accuracy</div>
                            <div style="font-size:1.5rem; font-weight:800;">${accuracy}%</div>
                        </div>
                    </div>
                </div>
            `,
            footerButtons: [
                {
                    label: 'Back to Lobby',
                    variant: 'secondary',
                    onClick: (m) => m.close('lobby'),
                },
                {
                    label: state.lastConfig.mode === 'room' ? 'Create New Room' : 'Play Again',
                    variant: 'primary',
                    onClick: (m) => {
                        m.close('replay');
                        if (state.lastConfig.mode === 'queue') {
                            document.getElementById('duel-find-btn')?.click();
                        } else if (state.lastConfig.mode === 'room') {
                            document.getElementById('duel-create-room-btn')?.click();
                        } else {
                            document.getElementById('duel-bot-btn')?.click();
                        }
                    },
                },
            ],
        });
    }

    function initSocket() {
        if (typeof window.io !== 'function') {
            setSocketBadge('Socket.IO unavailable', 'cq-badge-danger');
            return;
        }

        const token = CQ.getToken();
        const socket = window.io({
            withCredentials: true,
            auth: token ? { token } : undefined,
        });
        state.socket = socket;

        socket.on('connect', () => {
            setSocketBadge('Connected', 'cq-badge-success', 'check');
        });

        socket.on('disconnect', () => {
            setSocketBadge('Disconnected', 'cq-badge-danger', 'x');
        });

        socket.on('connect_error', (err) => {
            setSocketBadge('Connection Error', 'cq-badge-warn', 'alert');
            CQ.toast(err.message || 'Socket connection failed', 'error');
        });

        socket.on('duel:queued', () => {
            setWaitingState('queue');
        });

        socket.on('duel:left_queue', () => {
            setWaitingState(null);
        });

        socket.on('duel:room_created', (data) => {
            const code = data?.roomCode || data?.code || '';
            setWaitingState('room', { roomCode: code });
        });

        socket.on('duel:matched', (data = {}) => {
            setWaitingState(null);
            clearAutoAdvanceTimers();
            clearForfeitTimer();
            state.roomId = data.roomId || '';
            state.questions = Array.isArray(data.questions) ? data.questions : [];
            state.duelMode = data.duelMode || state.lastConfig?.duelMode || 'standard';
            if (data.language) {
                state.lastConfig.language = data.language;
                const langSel = document.getElementById('duel-language');
                if (langSel) langSel.value = data.language;
            }
            if (data.tier) {
                state.lastConfig.tier = data.tier;
                const tierSel = document.getElementById('duel-tier');
                if (tierSel) tierSel.value = data.tier;
            }
            if (data.duelMode) {
                state.lastConfig.duelMode = data.duelMode;
                const modeSel = document.getElementById('duel-mode-select');
                if (modeSel) modeSel.value = data.duelMode;
            }
            if (data.mode === 'bot') {
                state.lastConfig.mode = 'bot';
            } else if (data.mode === 'pvp' && state.lastConfig.mode !== 'room') {
                state.lastConfig.mode = 'queue';
            }
            let startIndex = 0;
            let initialResults = [];
            if (data.reconnected && Array.isArray(data.answeredIds)) {
                const answeredSet = new Set(data.answeredIds.map((id) => String(id)));
                initialResults = state.questions.map((qItem) =>
                    answeredSet.has(String(qItem._id || qItem.id)) ? 'done' : undefined
                );
                const firstUnanswered = state.questions.findIndex(
                    (qItem) => !answeredSet.has(String(qItem._id || qItem.id))
                );
                startIndex =
                    firstUnanswered !== -1
                        ? firstUnanswered
                        : Math.max(0, state.questions.length - 1);
            }
            state.currentIndex = startIndex;
            state.totalQuestions = state.questions.length || (state.duelMode === 'algorithm' ? 2 : 5);
            state.endsAtMs = data.endsAt ? new Date(data.endsAt).getTime() : Date.now() + 120000;
            state.durationMs = Number(data.durationMs || 120000);

            const players = Array.isArray(data.players) ? data.players : [];
            const myId = String(state.user?.id || '');
            const youPlayer = players.find((p) => !p.isBot && String(p.userId) === myId) || players[0] || {};
            const oppPlayer = players.find((p) => p !== youPlayer) || {};

            state.you = {
                name: youPlayer.displayName || (youPlayer.username ? `@${youPlayer.username}` : (state.user?.username ? `@${state.user.username}` : 'You')),
                score: Number(youPlayer.score || 0),
                correctCount: Number(youPlayer.correctCount || 0),
                results: initialResults,
                eloRating: Number(youPlayer.eloRating ?? state.you.eloRating ?? 1200),
            };
            state.opponent = {
                name: oppPlayer.displayName || (oppPlayer.username ? `@${oppPlayer.username}` : (oppPlayer.isBot ? 'Cipher Bot' : 'Opponent')),
                score: Number(oppPlayer.score || 0),
                results: [],
                eloRating: oppPlayer.isBot ? 1200 : Number(oppPlayer.eloRating ?? 1200),
                isBot: Boolean(oppPlayer.isBot),
            };

            showArena();
            updateScoreboard();
            startCountdown(state.endsAtMs, state.durationMs);
            if (state.questions.length > 0) {
                renderDuelQuestion(state.questions[startIndex], startIndex);
            }
        });

        socket.on('duel:run_code_result', (data) => {
            state.pendingRunCode = false;
            if (!data) return;
            const currentQId = String(state.currentQuestion?._id || state.currentQuestion?.id || '');
            if (data.questionId && currentQId && String(data.questionId) !== currentQId) {
                return;
            }
            if (state.currentCcUi) {
                if (typeof state.currentCcUi.showRunResults === 'function') {
                    state.currentCcUi.showRunResults(data);
                } else if (typeof state.currentCcUi.showResults === 'function') {
                    state.currentCcUi.showResults(data, { isSubmission: false });
                }
                if (typeof state.currentCcUi.setRunning === 'function') {
                    state.currentCcUi.setRunning(false);
                }
            } else {
                const resultsMount = document.querySelector('#duel-question-body [data-cc-results]');
                if (resultsMount && typeof CQ.renderCodeChallengeResults === 'function') {
                    CQ.renderCodeChallengeResults(resultsMount, data, { isSubmission: false });
                }
            }
        });

        socket.on('duel:answer_result', (data) => {
            handleAnswerResult(data);
        });

        socket.on('duel:opponent_progress', (data) => {
            if (!data) return;
            if (!data.isBot && String(data.userId) === String(state.user?.id)) return;
            state.opponent.score = Number(data.score || 0);
            const answeredCount = Math.max(0, Math.min(state.totalQuestions, Number(data.answeredCount || 0)));
            const results = [];
            for (let i = 0; i < answeredCount; i += 1) {
                results.push('done');
            }
            state.opponent.results = results;
            updateScoreboard();
        });

        socket.on('duel:finished', (data = {}) => {
            clearForfeitTimer();
            if (data.hud) {
                CQ.updateHud(data.hud);
            }
            const players = Array.isArray(data.players) ? data.players : [];
            const myId = String(state.user?.id || '');
            const youPlayer = players.find((p) => !p.isBot && String(p.userId) === myId) || {};
            const oppPlayer = players.find((p) => p !== youPlayer) || {};

            const outcome = data.isDraw
                ? 'draw'
                : data.winnerKey === myId
                    ? 'win'
                    : 'loss';

            const xpEarned = Number(data.xpAwards?.[myId] ?? (outcome === 'win' ? 60 : 25));
            const totalQ = Math.max(1, state.totalQuestions || 5);
            const correctCount = Number(youPlayer.correctCount ?? state.you.correctCount ?? 0);
            const accuracy = Math.round((correctCount / totalQ) * 100);

            if (youPlayer.score !== undefined) state.you.score = Number(youPlayer.score);
            if (oppPlayer.score !== undefined) state.opponent.score = Number(oppPlayer.score);

            const eloAward = data.eloAwards?.[myId] || null;
            if (eloAward && typeof eloAward.eloAfter === 'number') {
                state.you.eloRating = eloAward.eloAfter;
                const eloEl = document.getElementById('duel-your-elo');
                if (eloEl) eloEl.innerHTML = `${CQ.icon('trophy', { size: 'sm' })} <span>${eloAward.eloAfter} ELO</span>`;
            }

            showDuelSummaryModal({
                yourScore: Number(youPlayer.score ?? state.you.score ?? 0),
                opponentScore: Number(oppPlayer.score ?? state.opponent.score ?? 0),
                outcome,
                xpEarned,
                accuracy,
                eloAward,
                hud: data.hud || null,
                mode: data.mode || state.lastConfig.mode,
                isBotMatch: Boolean(oppPlayer.isBot || data.mode === 'bot'),
            });
        });

        socket.on('duel:error', (err) => {
            setWaitingState(null);
            const msg = String(err?.message || 'Duel error occurred');
            const arenaEl = document.getElementById('duel-arena-view');
            const inArena = arenaEl && !arenaEl.classList.contains('hidden');
            if (inArena) {
                state.currentCcUi?.setRunning?.(false);
                const isRunCodeError =
                    msg.includes('Code execution rate limit') ||
                    msg.includes('run_code') ||
                    (!state.pendingSubmit && state.pendingRunCode);

                if (isRunCodeError) {
                    state.pendingRunCode = false;
                    if (!state.answeredCurrent) {
                        state.currentCcUi?.showRunError?.(msg);
                    }
                } else if (state.pendingSubmit && !state.answerResultReceived) {
                    state.pendingSubmit = false;
                    if (!msg.includes('Question already answered')) {
                        state.answeredCurrent = false;
                        if (state.currentCcUi) {
                            state.currentCcUi.unlock?.();
                        } else {
                            const body = document.getElementById('duel-question-body');
                            if (body) {
                                body.querySelectorAll('button, input, textarea').forEach((el) => {
                                    el.disabled = false;
                                });
                                const bugSubmit = document.getElementById('duel-bug-submit');
                                if (bugSubmit && !body.querySelector('[data-duel-line].selected')) {
                                    bugSubmit.disabled = true;
                                }
                                syncDuelPuzzleButtons(document.getElementById('duel-puzzle-list'));
                            }
                            if (state.sortableInstance && typeof state.sortableInstance.option === 'function') {
                                state.sortableInstance.option('disabled', false);
                            }
                        }
                    }
                }
            }
            CQ.toast(msg, 'error');
        });
    }

    function initHistoryTable() {
        const mount = document.getElementById('duels-history-table');
        if (!mount) return;

        state.historyTable = CQ.createDataTable(mount, {
            searchPlaceholder: 'Filter duels by opponent or language...',
            pageSize: 8,
            emptyText: 'No duels played yet. Start a live duel or Bot Sprint above!',
            fetcher: async () => {
                try {
                    const res = await CQ.api('/api/duels/history');
                    const elo = Number(res?.summary?.eloRating ?? 1200);
                    state.you.eloRating = elo;
                    const eloEl = document.getElementById('duel-your-elo');
                    if (eloEl) {
                        eloEl.innerHTML = `${CQ.icon('trophy', { size: 'sm' })} <span>${elo} ELO</span>`;
                    }
                    const matches = Array.isArray(res?.matches) ? res.matches : Array.isArray(res) ? res : [];
                    const myId = String(state.user?.id || '');
                    return matches.map((m) => {
                        const players = Array.isArray(m.players) ? m.players : [];
                        const youPlayer = players.find((p) => !p.isBot && String(p.userId) === myId) || {};
                        const oppPlayer = players.find((p) => p !== youPlayer) || {};

                        const yourScore = Number(youPlayer.score ?? 0);
                        const opponentScore = Number(oppPlayer.score ?? 0);
                        const opponentName = oppPlayer.isBot
                            ? (oppPlayer.displayName || 'Cipher Bot')
                            : (oppPlayer.displayName || (oppPlayer.username ? `@${oppPlayer.username}` : 'Player'));

                        let outcome = 'draw';
                        if (m.winnerUserId) {
                            outcome = String(m.winnerUserId) === myId ? 'win' : 'loss';
                        } else if (yourScore !== opponentScore) {
                            outcome = yourScore > opponentScore ? 'win' : 'loss';
                        } else {
                            const yourCorrect = Number(youPlayer.correctCount ?? 0);
                            const oppCorrect = Number(oppPlayer.correctCount ?? 0);
                            if (yourCorrect !== oppCorrect) {
                                outcome = yourCorrect > oppCorrect ? 'win' : 'loss';
                            } else {
                                const yTime = youPlayer.finishedAt ? new Date(youPlayer.finishedAt).getTime() : Number.POSITIVE_INFINITY;
                                const oTime = oppPlayer.finishedAt ? new Date(oppPlayer.finishedAt).getTime() : Number.POSITIVE_INFINITY;
                                if (yTime !== oTime) {
                                    outcome = yTime < oTime ? 'win' : 'loss';
                                }
                            }
                        }

                        const rawBackendXp =
                            m.xpEarned ??
                            youPlayer.xpEarned ??
                            (m.xpAwards && m.xpAwards[myId] !== undefined ? m.xpAwards[myId] : undefined);
                        const answeredCount = Number(youPlayer.answeredCount ?? youPlayer.correctCount ?? 0);
                        const zeroAnswerOrAbandoned =
                            m.status === 'abandoned' ||
                            (answeredCount === 0 && yourScore === 0 && !youPlayer.finishedAt);
                        const xpEarned =
                            rawBackendXp !== undefined && rawBackendXp !== null
                                ? Number(rawBackendXp)
                                : outcome === 'win' && m.status !== 'abandoned'
                                  ? 60
                                  : zeroAnswerOrAbandoned
                                    ? 0
                                    : 25;

                        return {
                            createdAt: m.startedAt || m.createdAt,
                            language: m.language,
                            tier: m.tier,
                            duelMode: m.duelMode || 'standard',
                            opponentName,
                            yourScore,
                            opponentScore,
                            outcome,
                            xpEarned,
                        };
                    });
                } catch (err) {
                    if (err.status === 404) return [];
                    throw err;
                }
            },
            columns: [
                {
                    key: 'createdAt',
                    label: 'Date',
                    sortable: true,
                    render: (r) => CQ.escapeHTML(CQ.formatDate(r.createdAt || r.finishedAt) || '—'),
                },
                {
                    key: 'language',
                    label: 'Track',
                    sortable: true,
                    render: (r) => `${CQ.escapeHTML(r.language || '-')} · ${CQ.escapeHTML(r.tier || '-')}${r.duelMode === 'algorithm' ? ' · Algo' : ''}`,
                },
                {
                    key: 'opponentName',
                    label: 'Opponent',
                    sortable: true,
                    render: (r) => CQ.escapeHTML(r.opponentName || r.opponent?.username || (r.isBot ? 'QuestBot' : 'Player')),
                },
                {
                    key: 'score',
                    label: 'Score',
                    render: (r) => `<strong>${Number(r.yourScore ?? 0)}</strong> – ${Number(r.opponentScore ?? 0)}`,
                },
                {
                    key: 'outcome',
                    label: 'Result',
                    sortable: true,
                    render: (r) => {
                        const res = String(r.outcome || 'draw').toLowerCase();
                        const cls = res === 'win' ? 'cq-badge-success' : res === 'loss' ? 'cq-badge-danger' : 'cq-badge-warn';
                        return `<span class="cq-badge ${cls}">${CQ.escapeHTML(res.toUpperCase())}</span>`;
                    },
                },
                {
                    key: 'xpEarned',
                    label: 'XP',
                    sortable: true,
                    render: (r) => {
                        const xp = Number(r.xpEarned || 0);
                        return xp > 0
                            ? `<span class="cq-badge cq-badge-accent">+${xp} XP</span>`
                            : '<span class="cq-badge">0 XP</span>';
                    },
                },
            ],
        });
    }

    document.addEventListener('DOMContentLoaded', async () => {
        const { user } = await CQ.initShell({ activeNav: 'duels', requireAuth: true });
        if (!user) return;
        state.user = user;

        initSocket();
        initHistoryTable();

        const getConfig = () => ({
            language: document.getElementById('duel-language')?.value || 'Python',
            tier: document.getElementById('duel-tier')?.value || 'Basic',
            duelMode: document.getElementById('duel-mode-select')?.value || 'standard',
        });

        document.getElementById('duel-find-btn')?.addEventListener('click', () => {
            if (!state.socket || !state.socket.connected) {
                CQ.toast('Connecting to duel server...', 'warn');
                return;
            }
            const cfg = getConfig();
            state.lastConfig = { ...cfg, mode: 'queue' };
            setWaitingState('queue');
            state.socket.emit('duel:join_queue', cfg);
        });

        document.getElementById('duel-create-room-btn')?.addEventListener('click', () => {
            if (!state.socket || !state.socket.connected) {
                CQ.toast('Connecting to duel server...', 'warn');
                return;
            }
            const cfg = getConfig();
            state.lastConfig = { ...cfg, mode: 'room' };
            state.socket.emit('duel:create_room', cfg);
        });

        document.getElementById('duel-join-room-form')?.addEventListener('submit', (e) => {
            e.preventDefault();
            if (!state.socket || !state.socket.connected) {
                CQ.toast('Connecting to duel server...', 'warn');
                return;
            }
            const code = (document.getElementById('duel-room-input')?.value || '').trim().toUpperCase();
            if (!code) return;
            state.lastConfig = { ...getConfig(), mode: 'room' };
            state.socket.emit('duel:join_room', { roomCode: code, code });
        });

        document.getElementById('duel-bot-btn')?.addEventListener('click', () => {
            if (!state.socket || !state.socket.connected) {
                CQ.toast('Connecting to duel server...', 'warn');
                return;
            }
            const cfg = getConfig();
            state.lastConfig = { ...cfg, mode: 'bot' };
            state.socket.emit('duel:start_bot', cfg);
        });

        document.getElementById('duel-copy-code-btn')?.addEventListener('click', async () => {
            if (!state.roomCode) return;
            try {
                await navigator.clipboard.writeText(state.roomCode);
                CQ.toast(`Copied room code ${state.roomCode}!`, 'success');
            } catch (_err) {
                CQ.toast(`Room code: ${state.roomCode}`, 'info');
            }
        });

        document.getElementById('duel-cancel-wait-btn')?.addEventListener('click', () => {
            if (state.socket) {
                if (state.waitMode === 'queue') {
                    state.socket.emit('duel:leave_queue');
                } else if (state.waitMode === 'room') {
                    state.socket.emit('duel:leave_room', { roomCode: state.roomCode });
                }
            }
            setWaitingState(null);
        });

        document.getElementById('duel-forfeit-btn')?.addEventListener('click', async () => {
            const ok = await CQ.confirm({
                title: 'Forfeit Duel?',
                message: 'Forfeiting ends the duel immediately and counts as a loss.',
                confirmText: 'Forfeit Match',
                variant: 'danger',
            });
            if (!ok) return;
            const forfeitBtn = document.getElementById('duel-forfeit-btn');
            if (state.socket && state.socket.connected) {
                clearForfeitTimer();
                if (forfeitBtn) {
                    forfeitBtn.disabled = true;
                    forfeitBtn.textContent = 'Forfeiting...';
                }
                state.socket.emit('duel:forfeit', { roomId: state.roomId });
                state.forfeitFallbackTimer = setTimeout(() => {
                    state.forfeitFallbackTimer = null;
                    showLobby();
                    state.historyTable?.reload(true);
                }, 2500);
            } else {
                showLobby();
            }
        });
    });
})();
