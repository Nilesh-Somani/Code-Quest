# Code Quest API & Real-Time Reference

All API endpoints are mounted in [`server.js`](../server.js). Unless noted otherwise, protected endpoints accept authentication via either an `httpOnly` cookie (`token` / `cq_token`) or an `Authorization: Bearer <jwt>` header.

---

## 1. Health & System

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/health` | Public | Pings MongoDB (`1500ms` timeout). Returns `200` (`status: 'ok'`) or `503` (`status: 'degraded'`). |

---

## 2. Authentication (`/api/auth/*`)

Defined in [`routes/auth.js`](../routes/auth.js). Rate-limited via `authLimiter` (`60 req / 15 min`) on public/token endpoints.

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `POST` | `/api/auth/register` | Public | Creates `User` + `Player`, sends verification email if SMTP is configured, sets `token`/`cq_token` cookies, and returns `{ token, user }`. |
| `POST` | `/api/auth/login` | Public | Authenticates by `identifier` (email or username) or `email` + `password`; sets cookies and returns `{ token, user }`. |
| `POST` | `/api/auth/logout` | Public | Clears `token` and `cq_token` cookies. |
| `GET` | `/api/auth/me` | Required | Returns current user profile and synced HUD snapshot. |
| `POST` | `/api/auth/change-password` | Required | Validates `currentPassword`, updates password, increments `tokenVersion` (revoking old tokens), and issues a fresh token/cookie. |
| `POST` | `/api/auth/forgot-password` | Public | Generates a 1-hour SHA-256 hashed reset token and sends reset email (always returns generic success). |
| `POST` | `/api/auth/reset-password` | Public | Consumes `token` + `newPassword`, increments `tokenVersion`, and clears cached auth entries. |
| `POST` | `/api/auth/verify-email` | Public | Verifies email with `{ token }` in request body. |
| `GET` | `/api/auth/verify-email` | Public | Verifies `?token=...` from email links and redirects to `/profile?verified=1` or `/login?verified=0`. |
| `POST` | `/api/auth/resend-verification` | Required | Issues a new 24-hour verification token and sends email. |

---

## 3. User Profile & Theme (`/api/user/*`)

Defined in [`routes/user.js`](../routes/user.js).

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/user/theme` | Required | Returns `{ theme }` (`system`, `light`, or `dark`). |
| `GET` | `/api/user/theme/:email` | Required (Owner) | Legacy email-scoped theme lookup with strict ownership check. |
| `POST` | `/api/user/theme` | Required | Updates user `theme` (`system`, `light`, `dark`). |
| `GET` | `/api/user/profile/:username` | Public | Safe public profile (XP, rank, streak, badges, `languageStats`, published counts; omits email/password). |
| `PUT` | `/api/user/profile` | Required | Updates `displayName`, `bio`, and `avatar` (preset, single emoji, or `https://` URL). |
| `POST` | `/api/user/avatar/upload` | Required | Rate-limited (`20 req / 15 min`, `4mb` JSON cap). Signs & uploads `imageDataUrl` to Cloudinary and updates `avatar`. |

---

## 4. Player Progress & Diagnostics (`/api/player/*`)

Defined in [`routes/player.js`](../routes/player.js).

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/player` | Required | Returns authenticated player profile with regenerated hearts and HUD (with in-memory offline fallback cache). |
| `GET` | `/api/player/diagnostic` | Required | Returns weekly weak-topic diagnostic and recommendations (`?refresh=1` forces regeneration). |
| `GET` | `/api/player/:email` | Required (Owner) | Backward-compatible player lookup with strict email ownership verification. |
| `POST` | `/api/player/save` | Required (Owner) | Persists non-score progress preferences (`progress.language`, `tier`, `diff`) only. |

---

## 5. NPCs & Public Samples (`/api/npcs/*`, `/api/questions/*`)

| Method | Path | Auth | File | Description |
| --- | --- | --- | --- | --- |
| `GET` | `/api/npcs` | Public | [`routes/npc.js`](../routes/npc.js) | Lists the 6 language mentor NPCs enriched with dialogue lines from [`utils/npcs.js`](../utils/npcs.js). |
| `GET` | `/api/questions/public/samples` | Public | [`routes/question.js`](../routes/question.js) | Samples up to `limit` (`1..12`, default `6`) published questions (optional `?language=`) with answer keys stripped. |

---

## 6. Play Arena, Code Sandbox & Review Deck (`/api/game/*`)

Defined in [`routes/game.js`](../routes/game.js). All routes require authentication.

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/game/tracks` | Returns supported languages, topics, tiers, difficulties, per-cell question counts (`cellCounts`), scoped `topicStatsByLanguage`, due review counts, and HUD. |
| `POST` | `/api/game/round/start` | Starts a round (`language`, `tier`, `diff`, optional `topic`, `mode`: `'standard' \| 'practice'`) or resumes (`resume: true`). Enforces heart check in standard mode (`403 NO_HEARTS`). |
| `GET` | `/api/game/round/active` | Returns the user's unfinished `activeRound`, sanitized questions, and HUD (or `{ activeRound: null }`). |
| `DELETE` | `/api/game/round/active` | Abandons/clears the current `activeRound`. |
| `POST` | `/api/game/answer` | Grades `{ questionId, answerPayload, usedHint, mode, source }` server-side; updates XP, combo, hearts, streaks, badges, and `PlayerQuestionState` (or review/bookmark deck when `source: 'review'`). |
| `POST` | `/api/game/run-code` | Rate-limited (`20 runs / min` per user). Runs a `CodeChallenge` against public sample tests (`maskHidden: true`) without affecting XP or hearts. |
| `POST` | `/api/game/hint` | Rate-limited (`120 req / 15 min`). Returns cached question hint, AI-generated hint, or rule-based fallback hint. |
| `POST` | `/api/game/bookmark` | Toggles a question bookmark with optional `folder` and `tags`. |
| `PATCH` | `/api/game/bookmark/folder` | Updates `folder` and `tags` metadata for a bookmarked question. |
| `GET` | `/api/game/review-deck` | Returns due `failed`/`learning` spaced-repetition items, `bookmarkedItems`, `folders`, stats (`dueCount`, `learningUpcomingCount`, `masteredCount`, etc.), and HUD (supports `?language=` and `?folder=`). |

---

## 7. Daily Challenge (`/api/daily/*`)

Defined in [`routes/daily.js`](../routes/daily.js).

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/daily` | Optional | Returns today's deterministic UTC `DailyChallenge` (`+50 XP` bonus, `alreadyCompleted`, `completedCount`, sanitized question, and HUD if authenticated). |
| `POST` | `/api/daily/answer` | Required | Validates optional `dateKey`, evaluates `answerPayload`, and atomically records first daily completion (`+50 XP`, streak, and `daily_hero` badge). |

---

## 8. Community Blogs (`/api/blogs/*`)

Defined in [`routes/blogs.js`](../routes/blogs.js).

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/blogs` | Optional | Lists published blogs with filters (`language`, `topic`, `tag`, `search`, `author`, `sort`: `recent \| top`, `page`, `limit`). |
| `GET` | `/api/blogs/mine` | Required | Lists the authenticated author's blogs across all moderation statuses. |
| `GET` | `/api/blogs/:slug` | Optional | Fetches a published blog (incrementing `views`), or non-published blog for its author/admin; includes `linkedQuestion` preview if set. |
| `POST` | `/api/blogs` | Required | Rate-limited (`40 req / 15 min`). Creates a blog and runs Stage 1 `verifyBlogSubmission()`. |
| `PUT` | `/api/blogs/:id` | Required (Author) | Updates an existing blog and re-runs Stage 1 verification. |
| `POST` | `/api/blogs/:id/upvote` | Required | Atomically toggles user upvote on a published blog. |
| `GET` | `/api/blogs/:slug/comments` | Optional | Lists threaded comments for a blog post ordered chronologically. |
| `POST` | `/api/blogs/:slug/comments` | Required | Rate-limited (`40 req / 15 min`). Creates a sanitized top-level comment or reply (`parentCommentId`, max depth `5`). |
| `POST` | `/api/blogs/:slug/comments/:commentId/upvote` | Required | Toggles upvote on a non-deleted comment. |
| `DELETE` | `/api/blogs/:slug/comments/:commentId` | Required | Author, blog owner, or admin deletes comment (soft-deletes to `[deleted]` if replies exist, hard-deletes leaves). |

---

## 9. Community Quizzes (`/api/quizzes/*`)

Defined in [`routes/quizzes.js`](../routes/quizzes.js).

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/quizzes` | Optional | Lists published quizzes with filters (`language`, `tier`, `difficulty`, `search`, `author`, `sort`: `recent \| top`, `page`, `limit`). |
| `GET` | `/api/quizzes/mine` | Required | Lists the authenticated author's quizzes across all moderation statuses. |
| `GET` | `/api/quizzes/:slug` | Optional | Fetches quiz for play (strips answer keys unless `?preview=1` by author/admin; exposes `alreadyCompleted`). |
| `POST` | `/api/quizzes` | Required | Rate-limited (`30 req / 15 min`). Creates a quiz and runs Stage 1 `verifyQuizSubmission()`. |
| `PUT` | `/api/quizzes/:id` | Required (Author) | Updates a quiz and re-runs Stage 1 verification. |
| `POST` | `/api/quizzes/:slug/submit` | Required | Grades `answers[]` server-side and awards up to `150 XP` (`15 XP` per correct answer) on first non-author completion. |
| `POST` | `/api/quizzes/:id/upvote` | Required | Atomically toggles user upvote on a published quiz. |

---

## 10. Leaderboards & Duels REST (`/api/leaderboard/*`, `/api/duels/*`)

| Method | Path | Auth | File | Description |
| --- | --- | --- | --- | --- |
| `GET` | `/api/leaderboard` | Optional | [`routes/leaderboard.js`](../routes/leaderboard.js) | Ranked leaderboard for `scope` (`global`, `weekly`, `language`, `elo`), optional `language`, `limit` (`1..100`), and `currentUserRank`. |
| `GET` | `/api/duels/status` | Public | [`routes/duels.js`](../routes/duels.js) | Returns `{ queuedCount, privateRoomCount, activeMatchCount, redisAdapterEnabled }`. |
| `GET` | `/api/duels/history` | Required | [`routes/duels.js`](../routes/duels.js) | Returns user's recent 20 `DuelMatch` records, `duelStats`, and `summary` (`wins`, `losses`, `draws`, `eloRating`). |

---

## 11. Admin Moderation, AI Drafts & Question CRUD (`/api/admin/*`)

Defined in [`routes/admin.js`](../routes/admin.js). All routes require `authenticate` + `requireAdmin` (`role === 'admin'`).

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/admin/moderation/queue` | Returns `pending_admin` blogs and quizzes sorted oldest-first with counts. |
| `POST` | `/api/admin/moderation/:kind/:id/decision` | Approves or rejects a `blog` or `quiz` (`+50 XP` + badge reward on approval; promotes quiz questions to global `Question` pool if `promoteToGlobalPool` is `true`). |
| `POST` | `/api/admin/moderation/:kind/:id/recheck` | Re-runs Stage 1 `contentVerifier` checks on demand. |
| `GET` | `/api/admin/questions/stats` | Aggregated `Question` counts by language, tier, difficulty, type, source, status, plus `pendingDrafts`. |
| `POST` | `/api/admin/questions/generate` | Rate-limited (`120 req / 15 min`). Generates `1..20` AI candidates into `QuestionDraft` (`pending_review`) with a `batchId`. |
| `GET` | `/api/admin/questions/drafts` | Paginated/filtered list of `QuestionDraft` items. |
| `POST` | `/api/admin/questions/drafts/bulk-approve` | Promotes up to 100 pending drafts (by `ids[]` or `all: true`) into published `Question` documents. |
| `POST` | `/api/admin/questions/drafts/bulk-reject` | Bulk-rejects pending drafts (`ids[]` or `all: true`). |
| `PUT` | `/api/admin/questions/drafts/:id` | Edits a `QuestionDraft`, re-validating structure, level alignment, and `FillInBlank` markers. |
| `POST` | `/api/admin/questions/drafts/:id/approve` | Promotes a single draft to `Question`. |
| `POST` | `/api/admin/questions/drafts/:id/reject` | Marks a draft `rejected` with optional `note`. |
| `DELETE` | `/api/admin/questions/drafts/:id` | Deletes a draft record. |
| `GET` | `/api/admin/questions` | Paginated/filtered CRUD listing across `Question` documents. |
| `POST` | `/api/admin/questions` | Validates, deduplicates, and creates a `Question`. |
| `PUT` | `/api/admin/questions/:id` | Updates a `Question` with duplicate `contentHash` protection. |
| `DELETE` | `/api/admin/questions/:id` | Deletes a `Question` and cleans up related `PlayerQuestionState` entries. |

---

## 12. Real-Time Duels (Socket.IO Events)

Implemented in [`services/duels/duelServer.js`](../services/duels/duelServer.js). Socket connections authenticate via `handshake.auth.token` or the `token` cookie.

| Direction | Event | Payload / Behavior |
| --- | --- | --- |
| Client -> Server | `duel:join_queue` | `{ language, tier, duelMode? }` (`standard`: 5 fast questions / `120s`; `algorithm`: 2 `CodeChallenge` problems / `300s`). Emits `duel:queued` or pairs with a waiting opponent. |
| Client -> Server | `duel:leave_queue` | Removes socket from matchmaking queue and emits `duel:left_queue`. |
| Client -> Server | `duel:create_room` | `{ language, tier, duelMode? }` — creates a 6-character private room (`5 min` TTL) and emits `duel:room_created`. |
| Client -> Server | `duel:join_room` | `{ roomCode }` — joins an existing private room and starts the match for both players. |
| Client -> Server | `duel:leave_room` | Leaves a waiting private room and emits `duel:left_queue`. |
| Client -> Server | `duel:start_bot` | `{ language, tier, duelMode? }` — starts an immediate duel against an automated bot opponent (`DuelBot`). |
| Client -> Server | `duel:run_code` | `{ roomId, questionId, code }` — executes `CodeChallenge` against public sample tests (`20 / 60s` limit) and emits `duel:run_code_result`. |
| Client -> Server | `duel:submit_answer` | `{ roomId, questionId, answerPayload }` — evaluates answer (`20 / 60s` limit), awards speed-weighted points (`100` to `150` pts), emits `duel:answer_result` and broadcasts `duel:opponent_progress`. |
| Client -> Server | `duel:forfeit` | `{ roomId? }` — forfeits active duel to opponent (0-answer forfeits award `0 XP` and `0` Elo delta). |
| Server -> Client | `duel:matched` | Sent when a PvP or Bot match begins (`roomId`, `mode`, `duelMode`, `language`, `tier`, `durationMs`, `endsAtMs`, `players`, sanitized `questions`). |
| Server -> Client | `duel:finished` | Sent on completion, timeout, disconnect grace expiry (`10s`), or forfeit (`winnerUserId`, `winnerKey`, `isDraw`, `players`, `eloAwards`, `xpAwards`, `hud`). |
| Server -> Client | `duel:error` | Error notification `{ message }` when validation, state, or rate-limit checks fail. |

---

## 13. Clean Page Routes

Served from [`server.js`](../server.js):

- **Home & Auth:** `/`, `/login`, `/login/next/*`, `/reset-password`, `/register`, `/register/next/*`
- **Core Learning & Play:** `/play`, `/play/:language`, `/play/:language/:tier`, `/play/:language/:tier/:difficulty`, `/review`, `/daily`, `/duels`
- **Leaderboards:** `/leaderboard`, `/leaderboard/:scope`, `/leaderboard/:scope/:language`
- **Community:** `/blogs`, `/blogs/language/:language`, `/blogs/search/:search`, `/blogs/language/:language/search/:search`, `/blogs/:slug`, `/quizzes`, `/quizzes/language/:language`, `/quizzes/search/:search`, `/quizzes/language/:language/search/:search`, `/quizzes/:slug`, `/create`, `/create/:tab`, `/create/:tab/:id`
- **Profiles & Admin:** `/u/:username`, `/u/:username/:tab`, `/profile`, `/profile/:tab`, `/admin`
- **Legacy Redirects:** `/index.html`, `/login.html`, `/register.html`, `/game.html`, `/play.html`, `/review.html`, `/daily.html`, `/profile.html`, `/game` (`301`), plus query-string `?next=`, `?scope=`, `?language=`, `?search=`, `?tab=`, `?editBlog=`, `?editQuiz=` (`302` to clean paths).
