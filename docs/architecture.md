# Code Quest Architecture

Code Quest is a full-stack, gamified coding education and real-time duel platform built on Node.js, Express, MongoDB/Mongoose, Socket.IO, and a custom zero-framework vanilla HTML/CSS/JS frontend.

---

## 1. System Overview & Request Flow

![System Architecture](./assets/system-architecture.png)

[`server.js`](../server.js) creates a single `http.Server` shared between Express HTTP routes and the Socket.IO duel server (`initDuelServer`):

```
Client Browser (HTML/CSS/JS + Socket.IO Client)
   │
   ├── HTTP/HTTPS ──► Express App (server.js)
   │                    ├─ trust proxy (1), Helmet CSP, strict CORS, cookieParser
   │                    ├─ Body parsers (1mb default; 4mb for /api/user/avatar/upload)
   │                    ├─ Route rate limiters (auth, AI, blogs, quizzes, avatar, run-code)
   │                    ├─ /health (MongoDB ping -> 200 ok | 503 degraded)
   │                    ├─ /api/* route modules (12 Express routers)
   │                    ├─ Legacy .html (301) & query-param (302) redirects
   │                    ├─ Self-hosted /vendor/{prismjs,marked,sortablejs}
   │                    └─ Clean page routes (/, /play, /duels, /daily, /review, /blogs, /quizzes, ...)
   │
   └── WebSocket ───► Socket.IO Duel Server (services/duels/duelServer.js)
                        ├─ JWT handshake auth (handshake.auth.token or httpOnly cookie)
                        ├─ Strict CORS (BASE_URL, RENDER_EXTERNAL_URL, CORS_ORIGINS)
                        ├─ Optional @socket.io/redis-adapter (USE_REDIS_ADAPTER=true + REDIS_URL)
                        ├─ Matchmaking queue, 6-char private rooms (5m TTL), Bot matches
                        └─ Server-authoritative scoring, Elo updates & DuelMatch persistence
```

### Startup & Lifecycle
- In `NODE_ENV=production`, `server.js` requires `MONGO_URI` and `JWT_SECRET`, runs `ensureDefaultAdmin()` ([`services/auth/ensureDefaultAdmin.js`](../services/auth/ensureDefaultAdmin.js)), and marks any stale `active` `DuelMatch` documents as `abandoned` on startup.
- Graceful shutdown (`SIGTERM` / `SIGINT`) closes the HTTP server, disconnects MongoDB, and closes Redis adapter clients if enabled.

---

## 2. Data Layer (11 Mongoose Models)

![Entity-Relationship Diagram](./assets/er-diagram.png)

All schemas live under [`models/`](../models) (with shared question fields defined in [`models/questionFields.js`](../models/questionFields.js)):

| Model | File | Purpose |
| --- | --- | --- |
| `User` | [`models/User.js`](../models/User.js) | Credentials (`email`, `username`, `displayName`, `password`), `role` (`user`/`admin`), `theme`, `avatar`, `bio`, `tokenVersion`, and SHA-256 email-verification / password-reset token hashes. |
| `Player` | [`models/Player.js`](../models/Player.js) | Gamification state: `xp`, `weeklyXp`, `weeklyResetAt`, `rankTitle`, `streakCount`, `longestStreak`, `hearts`/`maxHearts`, `languageStats`, `badges`, `bookmarks` + `bookmarkMeta`, `activeRound`, `eloRating`, `duelStats`, `weeklyDiagnostic`, and `progress`. |
| `Question` | [`models/Question.js`](../models/Question.js) | Published & moderated challenge bank (`MCQ`, `Puzzle`, `Promotional`, `FindTheBug`, `FillInBlank`, `CodeChallenge`) with unique `contentHash`, Jaccard `tokens`, `qualityScore`, `source` (`seed`/`ai`/`community`), and `aiMeta`. |
| `QuestionDraft` | [`models/QuestionDraft.js`](../models/QuestionDraft.js) | Admin staging table for AI-generated batches (`pending_review`, `approved`, `rejected`), tracking `batchId`, reviewer metadata, and `approvedQuestionId`. |
| `PlayerQuestionState` | [`models/PlayerQuestionState.js`](../models/PlayerQuestionState.js) | Per-user spaced-repetition state (`seen`, `failed`, `learning`, `mastered`), `consecutiveCorrect`, `failCount`, `nextReviewAt`, and `requeueInSession` indexed by `(userId, questionId)`. |
| `NPC` | [`models/NPC.js`](../models/NPC.js) | Language mentor characters (`Duke`, `Blinka`, `Konqi`, `Sara`, `Deno`, `Slonik`) with dialogue arrays (`greetings`, `correctLines`, `wrongLines`, `hintLines`, `victoryLines`). |
| `BlogPost` | [`models/BlogPost.js`](../models/BlogPost.js) | Community articles with `slug`, `markdownBody`, `sanitizedHtml`, optional `linkedQuestionId`, Stage 1 `autoCheckReport`, Stage 2 `adminReview`, `upvotes`/`upvoteCount`, and `views`. |
| `BlogComment` | [`models/BlogComment.js`](../models/BlogComment.js) | Threaded comments (`parentCommentId`, max depth 5 enforced in `routes/blogs.js`), `upvotes`/`upvoteCount`, and `isDeleted` soft-delete flag. |
| `UserQuiz` | [`models/UserQuiz.js`](../models/UserQuiz.js) | Community quizzes embedding `QuizQuestionItemSchema` (`MCQ`, `FindTheBug`, `FillInBlank`), moderation metadata, `promoteToGlobalPool` flag, `playCount`, `totalScoreSum`, and `completedBy`. |
| `DailyChallenge` | [`models/DailyChallenge.js`](../models/DailyChallenge.js) | One deterministic challenge per UTC `YYYY-MM-DD` `dateKey`, tracking `completedBy` user IDs for the `+50 XP` daily reward. |
| `DuelMatch` | [`models/DuelMatch.js`](../models/DuelMatch.js) | Persisted PvP and Bot duel records (`roomId`, `mode`, `duelMode`, `language`, `tier`, `status`, per-player scores and Elo deltas, `questionIds`, `winnerUserId`, `durationMs`). |

---

## 3. Curriculum & Challenge Engine

### Curriculum Grid (6 Languages × 3 Tiers × 3 Difficulties)
Defined in [`utils/ranks.js`](../utils/ranks.js):
- **6 Languages:** `Java`, `Python`, `C/C++`, `Web`, `JavaScript/TypeScript`, `SQL` (5 curated topics per language in `TOPICS_BY_LANGUAGE`).
- **3 Tiers × 3 Difficulties:** `Basic`, `Intermediate`, `Advanced` × `Easy`, `Medium`, `Hard` (**54 cells** total, populated with **227 seeded questions** via [`scripts/seedDemoData.js`](../scripts/seedDemoData.js)).

### Challenge Types
Defined in [`models/questionFields.js`](../models/questionFields.js) and graded server-side in [`services/questions/questionPoolService.js`](../services/questions/questionPoolService.js):
1. **`MCQ`** — 4-option multiple choice (`correctIndex` `0..3`).
2. **`FindTheBug`** — Multi-line `codeBlock` where the learner selects `buggyLineIndex`.
3. **`FillInBlank`** — Prompt/snippet with a length-matched underscore blank (`_`.repeat(`blankAnswer.trim().length`) enforced by [`utils/fillBlank.js`](../utils/fillBlank.js)) and `acceptableAnswers` normalization; client receives only `blankLength`.
4. **`Puzzle`** — Ordered code lines (`puzzleText`, shuffled server-side before delivery, minimum 6 lines) reassembled via drag-and-drop (`SortableJS`) or keyboard controls.
5. **`CodeChallenge`** — Function or SQL query problem with `starterCode`, `functionName`, and public/hidden `testCases` executed inside the sandbox. *(Schema also supports `Promotional` announcements.)*

### SM-Style Spaced Repetition & Round Assembly
Handled in [`services/questions/questionPoolService.js`](../services/questions/questionPoolService.js):
- `buildRoundWithMeta()` assembles up to **8 challenges** per round: up to 3 due `PlayerQuestionState` review items matching the requested `(language, tier, difficulty, topic)` followed by balanced unseen questions, falling back smoothly across topics/difficulties/tiers if a cell has fewer than 8 unseen items and returning `filterMeta` transparency to the UI.
- `recordAnswer()` updates `PlayerQuestionState` (skipped in **Practice Mode** so hearts and spaced-repetition intervals remain untouched):
  - **Incorrect:** resets `consecutiveCorrect` to `0`, increments `failCount`, sets `status = 'failed'`, schedules `nextReviewAt = +10 minutes` (`REVIEW_DELAY_FAIL_MS`), sets `requeueInSession = true` (re-queued 3 slots later in the active round), and deducts 1 heart (regenerating at 1 heart per `30 minutes`).
  - **1st Correct (Recovery / First Solve):** sets `status = 'learning'` and schedules `nextReviewAt = +24 hours` (`REVIEW_DELAY_RECOVERY_MS`).
  - **2nd Consecutive Correct:** promotes to `status = 'mastered'` (`nextReviewAt = null`).
- Weekly weak-topic diagnostics are generated by [`services/questions/diagnosticService.js`](../services/questions/diagnosticService.js) using recent failed/learning states and cached on `Player.weeklyDiagnostic`.

### AI Batch Generation & Verification Pipeline
- **Provider Client ([`services/ai/aiClient.js`](../services/ai/aiClient.js)):** Unified JSON-structured client supporting `gemini` (default `gemini-3.5-flash-lite`), `groq` (`llama-3.3-70b-versatile`), `together` (`meta-llama/Llama-3.3-70B-Instruct-Turbo`), `openai` (`gpt-4o-mini`), and `anthropic` (`claude-3-5-haiku-latest`), with retry/backoff and markdown-fence JSON extraction.
- **Generator ([`services/questions/aiQuestionGenerator.js`](../services/questions/aiQuestionGenerator.js)):** Generates type-specific candidates (including length-matched `FillInBlank` prompts and Java/C++/SQL `CodeChallenge` harnesses). When `persist: false` (admin studio `/api/admin/questions/generate`), validated candidates land in `QuestionDraft` (`pending_review`); during automatic pool replenishment (`cellCount < 6` in `buildRoundWithMeta`), validated questions are inserted directly into `Question`.
- **Deduplication & Level Check ([`services/questions/dedupAndLevelCheck.js`](../services/questions/dedupAndLevelCheck.js)):** Validates schema rules, rejects exact SHA-256 `contentHash` matches, rejects near-duplicates via Jaccard token similarity (`>= 0.72` across up to 200 recent cell questions + batch tokens), checks tier/difficulty alignment heuristics (`qualityScore`), and optionally invokes a secondary AI verifier.

---

## 4. Code Execution Sandbox

Implemented across [`services/sandbox/threatScanner.js`](../services/sandbox/threatScanner.js) and [`services/sandbox/codeRunner.js`](../services/sandbox/codeRunner.js):

| Language | Runtime Mechanism | Isolation & Limits |
| --- | --- | --- |
| **JavaScript / TypeScript** (`JavaScript/TypeScript`, `Web`) | Native Node `worker_threads` (`stripSimpleTypeScript` transpiles TS annotations) | `threatScanner` strips comments/strings and blocks `require`, `import`, `process`, `fs`, `vm`, `eval`, `Function`, prototype/Reflect tricks; `Worker` runs with `env: {}`, `64 MB` old-gen / `16 MB` young-gen heap limits, `timeoutMs <= 5000` ms (`+500ms` kill timer). |
| **Python** | Native `python` / `python3` subprocess (`-I` isolated mode) | Blocks restricted system modules, `__import__`, `eval`/`exec`/`open`/`getattr`, `.format()`/`format_map()` traversal, and dunder reflection; minimal `env`, `64 KB` stdout buffer, `timeoutMs <= 5000` ms (`+300ms` kill). |
| **SQL** | Native WebAssembly SQLite (`sql.js`) inside `worker_threads` | Single-pass SQL lexer (`tokenizeSql`) + `validateReadOnlySqlQuery` enforces read-only `SELECT`/`WITH` queries; blocks DDL/DML/PRAGMA, `WITH RECURSIVE`, and `zeroblob(...)`; `128 MB` / `32 MB` worker heap limits, `MAX_SQL_ROWS = 500`. |
| **Java & C/C++** | Optional external **Piston v2** (`PISTON_API_URL`) | Scanned for `Runtime.getRuntime`, `ProcessBuilder`, `system()`, `popen()`, socket/file APIs; runs remotely with `134217728` bytes memory limit and bounded compile/run timeouts. |

Hidden test case inputs, expected outputs, and actual values are stripped when `maskHidden: true` (used on `POST /api/game/run-code` and `duel:run_code`).

---

## 5. Frontend Design System

- **Theme Tokens & Styles ([`public/css/variables.css`](../public/css/variables.css), [`public/css/design-system.css`](../public/css/design-system.css)):** Defines `--cq-*` design tokens for typography (`Inter`, `JetBrains Mono`), surfaces, semantic status colors, Prism syntax highlighting, and custom shadows across `light`, `dark`, and `system` (`prefers-color-scheme`) modes.
- **App Shell & Component Toolkit ([`public/js/appShell.js`](../public/js/appShell.js)):**
  - **SVG Icon Registry (`CQ.icon` / `CQ.ICONS`):** Central `24x24` `currentColor` inline SVG icons for navigation, HUD pills (hearts, streak, XP), editors, modals, and data tables.
  - **Theme Engine (`CQ.applyTheme`, `CQ.getThemePreference`, `CQ.resolveEffectiveTheme`):** Synchronizes `localStorage`, `<html data-theme="...">`, and authenticated `/api/user/theme` persistence.
  - **Custom Controls & Navigation:** Provides `CQ.initShell()`, `CQ.modal`, `CQ.confirm`, `CQ.toast`, `CQ.initTooltips`, `CQ.createDataTable`, `CQ.createCodeEditor`, `CQ.mountCodeChallenge`, and `CQ.buildAuthUrl()` to enforce clean path-based URLs and zero-native-dialog UI consistency across all pages in [`public/`](../public).

---

## 6. Quest & Duel Flow

End-to-end interaction across skill tree filtering (`GET /tracks/:tier/:diff` and `POST /round/start`), server-side sandbox grading & SM-style spaced repetition (`POST /api/game/answer`), and real-time 1v1 Socket.IO duels (`duel:join_queue`, `duel:matched`, `duel:submit_answer` / `duel:run_code`, `duel:finished`) with Elo settlement in [`services/duels/duelServer.js`](../services/duels/duelServer.js):

![Quest & Duel Sequence Diagram](./assets/quest-duel-sequence.png)

---

## 7. Role Boundaries

Capability mapping across public discovery (**Guest Visitor**), interactive learning & sandboxes (**Learner (User)**), daily quests & real-time duels (**Duelist & Daily**), community blogs & quizzes (**Community Creator**), and moderation & AI question curation (**Administrator**):

![Use Case Diagram](./assets/use-case-diagram.png)
