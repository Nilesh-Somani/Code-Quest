# Contributing to Code Quest

Thank you for your interest in contributing to **Code Quest**! Please review the setup steps, test workflow, and codebase conventions below before opening a pull request.

---

## Prerequisites

- **Node.js `>= 20.0.0`** (enforced in [`package.json`](./package.json) `engines.node`; required for the built-in `node --test` runner).
- **MongoDB** (local MongoDB instance or a [MongoDB Atlas](https://www.mongodb.com/atlas) cluster for `MONGO_URI`).
- **Python 3** (`python` or `python3` on `PATH`, or `PYTHON_BIN`) if you plan to run Python `CodeChallenge` sandboxes locally.
- **Docker (optional)** — [`docker-compose.yml`](./docker-compose.yml) provides:
  - **Piston** (`ghcr.io/engineer-man/piston:latest` on `127.0.0.1:2000`) for Java and C/C++ `CodeChallenge` execution.
  - **Redis** (`redis:7-alpine` under `--profile scale` on `127.0.0.1:6379`) when testing horizontal Socket.IO scaling (`USE_REDIS_ADAPTER=true`).

---

## Local Setup

1. **Install dependencies:**
   ```bash
   npm install
   ```

2. **Configure environment variables:**
   ```bash
   cp .env.example .env
   ```
   At minimum, set `MONGO_URI` and a strong `JWT_SECRET` in `.env`. See [`.env.example`](./.env.example) and the [README Deployment Guide](./README.md#render-deployment--environment-variables-guide) for optional AI, Piston, Redis, SMTP, and Cloudinary settings.

3. **Optional — Seed demo showcase data:**
   ```bash
   npm run seed:demo
   ```
   This idempotently populates 1 admin, 10 demo learners, 6 language NPCs, 227 questions, blogs, quizzes, comments, a Daily Challenge, spaced-repetition review items, `DuelMatch` history, and pending AI `QuestionDraft` records.

4. **Optional — Backfill / normalize questions only:**
   ```bash
   npm run migrate:questions
   ```
   Runs [`scripts/backfillQuestions.js`](./scripts/backfillQuestions.js) to normalize question content hashes, search tokens, and length-matched `FillInBlank` underscore markers without modifying user accounts.

5. **Start the server:**
   ```bash
   npm start
   ```
   The app listens on `http://localhost:3000` (or `PORT` from `.env`).

6. **Run the automated test suite:**
   ```bash
   npm test
   ```
   Executes all `159` unit and integration tests via `node --test tests/**/*.test.js`. All tests must pass before submitting changes.

---

## Code Conventions

### 1. Clean Path-Based URLs
- All first-party links, filters, pagination, tabs, and redirects must use **clean, human-readable path-based URLs**:
  - Play Arena: `/play/:language/:tier/:difficulty`
  - Leaderboards: `/leaderboard/:scope/:language` (`global`, `weekly`, `language`, `elo`)
  - Community Blogs & Quizzes: `/blogs/language/:language/search/:search`, `/blogs/:slug`, `/quizzes/language/:language/search/:search`, `/quizzes/:slug`
  - Creation Studio & Profiles: `/create/:tab`, `/create/edit-blog/:id`, `/create/edit-quiz/:id`, `/profile/:tab`, `/u/:username/:tab`
  - Auth `next` redirects: `/login/next/<path>` and `/register/next/<path>` (via `CQ.buildAuthUrl` in [`public/js/appShell.js`](./public/js/appShell.js))
- **Never introduce internal `?tab=`, `?scope=`, or `?next=` query-parameter URLs.** Legacy query and `.html` routes are only kept as canonical `301`/`302` redirects in [`server.js`](./server.js).

### 2. Custom Theme-Matched UI & SVG Iconography
- Style all components with the design tokens in [`public/css/variables.css`](./public/css/variables.css) and [`public/css/design-system.css`](./public/css/design-system.css) so every surface, border, state, and code/chart element works seamlessly in both **Light** and **Dark** themes.
- Use the shared custom UI primitives in [`public/js/appShell.js`](./public/js/appShell.js): `CQ.modal`, `CQ.confirm`, `CQ.toast`, `CQ.initTooltips`, `CQ.createDataTable`, and `CQ.createCodeEditor`. Do **not** use native `window.alert()`, `window.confirm()`, `window.prompt()`, or raw `title="..."` attributes for tooltips.
- Render all structural UI icons via `CQ.icon(name, opts)` from the inline SVG registry in [`public/js/appShell.js`](./public/js/appShell.js). Do **not** use raw Unicode emojis as structural icons in navbars, buttons, tabs, badges, or table headers.

### 3. Server-Side Validation, Sanitization & Grading
- **Never trust client state** for XP, hearts, streaks, Elo ratings, quiz scores, or answer keys:
  - Sanitize challenge payloads with `sanitizeQuestionForClient()` ([`services/questions/questionPoolService.js`](./services/questions/questionPoolService.js)) before sending them to clients.
  - Grade all answers, run-code evaluations, and duel scoring server-side.
- Validate all incoming payloads (using `express-validator` or explicit type/bounds checks in route handlers) and enforce ownership/role checks via [`middleware/authenticate.js`](./middleware/authenticate.js) and [`middleware/requireAdmin.js`](./middleware/requireAdmin.js).
- Sanitize user-authored Markdown and HTML through [`services/moderation/contentVerifier.js`](./services/moderation/contentVerifier.js) (`marked` + `sanitize-html` allowlist) and strip HTML from comments (`sanitizeHtml` with `allowedTags: []`).
- Keep `FillInBlank` underscore markers length-matched (`_`.repeat(`blankAnswer.trim().length`)) using [`utils/fillBlank.js`](./utils/fillBlank.js).

---

## Pull Request Checklist

1. Create a focused branch from `main` for your feature or fix.
2. Add or update unit/integration tests under [`tests/`](./tests) covering new behavior and edge cases.
3. Run `npm test` and confirm all `159+` tests pass with zero failures.
4. Verify any modified pages work in both Light and Dark themes across desktop and mobile viewports.
5. Update relevant documentation in [`docs/`](./docs) or [`README.md`](./README.md) if routes, models, or environment variables change.
