<p><img src="./public/favicon.svg" alt="Code Quest logo" width="44" height="44" /></p>

# Code Quest

**A full-stack, gamified coding quest, spaced-repetition, and real-time duel platform.**

[![License: MIT](https://img.shields.io/badge/License-MIT-4f46e5.svg)](./LICENSE)
[![Node.js >= 20](https://img.shields.io/badge/Node.js-%3E%3D20.0.0-10b981.svg)](./package.json)
[![Tests: 159 Passing](https://img.shields.io/badge/Tests-159%20passing-0ea5e9.svg)](./tests)

[Features](#features) · [Tech Stack](#tech-stack) · [Diagrams](#architecture--uml-diagrams) · [Quick Start](#quick-start) · [Demo Accounts](#demo-showcase-data--accounts) · [Render Guide](#render-deployment--environment-variables-guide) · [Architecture](./docs/architecture.md) · [API & Sockets](./docs/api.md) · [Contributing](./CONTRIBUTING.md) · [Security](./SECURITY.md)

---

## Features

- **6 Language Tracks & 54 Curriculum Cells:** Structured paths across `Java`, `Python`, `C/C++`, `Web`, `JavaScript/TypeScript`, and `SQL` (`Basic`, `Intermediate`, `Advanced` × `Easy`, `Medium`, `Hard`), guided by 6 language mentor NPCs and 227 seeded challenges.
- **6 Challenge Mechanics:** `MCQ`, `FindTheBug`, length-matched `FillInBlank`, drag-and-drop/keyboard `Puzzle`, live `CodeChallenge`, plus `Promotional` spotlights.
- **Sandboxed Code Execution:** Native isolated execution for **JavaScript/TypeScript** (`worker_threads`), **Python** (`-I` subprocess), and **SQL** (`sql.js` WebAssembly SQLite), plus optional **Piston v2** integration for **Java** and **C/C++**.
- **Spaced-Repetition & Diagnostics:** SM-style `PlayerQuestionState` scheduling (`+10m` failure re-queue, `+24h` recovery, `mastered` promotion), Practice Mode, categorized bookmarks, and weekly weak-topic diagnostics.
- **Real-Time Duels & Elo Rankings:** Socket.IO PvP matchmaking, 6-character private rooms, and Bot matches in **Fast Duel** (`5` challenges / `120s`) and **Algorithm Duel** (`2` `CodeChallenge` problems / `300s`) modes, with optional Redis adapter scaling.
- **Daily Quests, Badges & Leaderboards:** Deterministic daily challenges (`+50 XP`), hearts regeneration, daily streaks, 12 unlockable badges, and Global, Weekly, Per-Language, and Elo leaderboards.
- **Community Studio & Two-Stage Moderation:** Markdown technical blogs with threaded comments, linked challenges, and user-created quizzes verified by automated sanitization/dedup checks and an Admin Moderation & AI Draft Review Studio (`/admin`).
- **Custom Light / Dark / System UI:** Design-token theme engine, custom modals/toasts/dropdowns/code editors, inline SVG iconography, and clean path-based URLs.

---

## Tech Stack

| Layer | Technologies |
| --- | --- |
| **Runtime & Server** | Node.js (`>= 20`), Express `4`, Socket.IO `4` (`@socket.io/redis-adapter` + `redis` optional) |
| **Database** | MongoDB, Mongoose `9` (11 models) |
| **Auth & Security** | `jsonwebtoken` (`httpOnly` cookies + `tokenVersion`), `bcrypt`, `helmet` CSP, `cors`, `express-rate-limit`, `express-validator`, `sanitize-html` |
| **Sandboxes & AI** | Node `worker_threads`, Python `-I` subprocess, `sql.js`, Piston v2, multi-provider AI (`gemini`, `groq`, `together`, `openai`, `anthropic`) |
| **Frontend** | Vanilla HTML/CSS/JS (`public/css/variables.css`, `design-system.css`, `appShell.js`), self-hosted `PrismJS`, `marked`, `SortableJS` |
| **Testing** | Built-in `node --test` + `supertest` (`159` passing tests) |

---

## Architecture & UML Diagrams

| System Architecture | MongoDB Schema Topology (ER Diagram) |
| --- | --- |
| ![System Architecture](./docs/assets/system-architecture.png) | ![Entity-Relationship Diagram](./docs/assets/er-diagram.png) |

See [docs/architecture.md](./docs/architecture.md) for the full technical breakdown, including the [Quest & Duel Sequence Diagram](./docs/architecture.md#6-quest--duel-flow) and [Use Case Diagram](./docs/architecture.md#7-role-boundaries).

---

## Quick Start

1. **Install dependencies:**
   ```bash
   npm install
   ```

2. **Configure environment variables:**
   Copy `.env.example` to `.env` and fill in your MongoDB connection string and JWT secret:
   ```bash
   cp .env.example .env
   ```
   Required variables in `.env`:
   - `MONGO_URI` — MongoDB connection string
   - `JWT_SECRET` — strong random secret for JWT signing

3. **Start the server:**
   ```bash
   npm start
   ```
   The server starts at `http://localhost:3000` (or `PORT` from `.env`) and automatically ensures the built-in default admin account exists.

4. **Run the test suite:**
   ```bash
   npm test
   ```

---

## Database Scripts

- **Seed initial NPCs & starter challenges:**
  ```bash
  node scripts/seedInitialQuestions.js
  ```
- **Import dataset questions:**
  ```bash
  node scripts/importDatasetQuestions.js
  ```
- **Migrate existing users, backfill question hashes/tokens, and ensure default admin:**
  ```bash
  npm run migrate
  ```
  (Runs `node scripts/migrateUsers.js && node scripts/backfillQuestions.js`. Pass `--dry-run` to `node scripts/migrateUsers.js --dry-run` to preview changes without writing.)

### Question-Only Migration (without User Migration)

If you already migrated users—or only need to normalize/backfill question hashes, tokens, and `FillInBlank` markers or seed questions without touching `User`/`Player` accounts or NPCs/community data—run:

- **Backfill question hashes, tokens, and blank markers only:**
  ```bash
  npm run migrate:questions
  ```
  (Runs `node scripts/backfillQuestions.js`.)
- **Seed initial + expanded questions only (skips NPCs and community seeding):**
  ```bash
  npm run seed:questions
  ```
  (Runs `node scripts/seedInitialQuestions.js --questions-only`.)

---

## Demo Showcase Data & Accounts

Populate a showcase-ready database (1 verified admin, 10 demo learners, NPCs, 227 questions, starter + extra demo blogs & community quizzes, pending moderation items, blog comment threads, today's Daily Challenge, spaced-repetition review items & bookmarks, 5 completed `DuelMatch` records, and 3 `pending_review` AI `QuestionDraft` items):

```bash
npm run seed:demo
```
(Equivalent to `node scripts/seedDemoData.js`. The script is idempotent and safe to re-run.)

### Seeded Accounts (`DemoUser@123` for all demo users)

| Email | Username | Password | Role / Showcase Highlights |
| --- | --- | --- | --- |
| `admin@codequest.local` | `admin` | `Admin@12345` (or `ADMIN_PASSWORD`) | **Admin** — Access `/admin` for Moderation Queue (`pending_admin` blog & quiz) and Question Drafts (`demo-batch-1`) |
| `maya@demo.codequest.dev` | `maya_lin` | `DemoUser@123` | Top global & ELO leaderboard (`8420 XP`, `1740 ELO`), published Python blog & quiz author |
| `liam@demo.codequest.dev` | `liam_vance` | `DemoUser@123` | High-rank Java/C++ contender (`7610 XP`, `1680 ELO`), active commenter & duel participant |
| `sara@demo.codequest.dev` | `sara_patel` | `DemoUser@123` | Frontend/TypeScript specialist (`6890 XP`, `1590 ELO`), published TS blog & quiz author |
| `noah@demo.codequest.dev` | `noah_kim` | `DemoUser@123` | Competitive C/C++ & Python solver (`5400 XP`, `1510 ELO`), duel participant & commenter |
| `elena@demo.codequest.dev` | `elena_rostova` | `DemoUser@123` | SQL & Python data specialist (`4850 XP`, `1460 ELO`), duel participant & commenter |
| `devon@demo.codequest.dev` | `devon_brooks` | `DemoUser@123` | Bug Hunter showcase (`3240 XP`, `1380 ELO`) |
| `priya@demo.codequest.dev` | `priya_nair` | `DemoUser@123` | Published SQL blog author + `pending_admin` SQL quiz author (`2980 XP`, `1340 ELO`) |
| `alex@demo.codequest.dev` | `alex_chen` | `DemoUser@123` | **Primary interactive learner showcase** (`2450 XP`, `1310 ELO`) — Basic & Intermediate skill-tree progress, 3 categorized bookmarks, due & upcoming Review Deck items, duel history, and a `pending_admin` Web blog |
| `omar@demo.codequest.dev` | `omar_farooq` | `DemoUser@123` | Weekly sprint leader (`1750 XP`, `940 weeklyXp`, `1260 ELO`), due review items & duel history |
| `zoe@demo.codequest.dev` | `zoe_hart` | `DemoUser@123` | Starter learner showcase (`480 XP`, `1200 ELO`) with initial Python/Web progress & review items |

> **Note:** In `NODE_ENV=production`, `ensureDefaultAdmin()` requires `ADMIN_PASSWORD` to be explicitly set before creating the default admin account.

---

## Default Admin Account

On server startup (`npm start`) and during `npm run migrate`, Code Quest automatically ensures an admin account exists:

- **Email:** `admin@codequest.local`
- **Username:** `admin`
- **Password:** `Admin@12345`

You can customize these credentials via `.env`:
- `ADMIN_EMAIL`
- `ADMIN_PASSWORD`
- `ADMIN_USERNAME`
- `ADMIN_DISPLAY_NAME` (optional, defaults to `Code Quest Admin`)
- `ADMIN_RESET_PASSWORD=true` (optional, resets password when promoting an existing non-admin account matching `ADMIN_EMAIL`)

Sign in at `/login` and visit `/admin` to review community moderation queues and trigger AI question generation.

---

## AI Question Generation Setup

Code Quest supports AI-powered question generation via `/api/admin/questions/generate` and automatic pool replenishment when a round has fewer than 6 unseen questions.

Configure `.env`:
```env
AI_PROVIDER=gemini
AI_API_KEY=your-api-key-here
AI_MODEL=gemini-3.5-flash-lite
```

Supported providers and default models:
- `gemini` (default, Google AI Studio): `gemini-3.5-flash-lite`
- `groq`: `llama-3.3-70b-versatile`
- `together`: `meta-llama/Llama-3.3-70B-Instruct-Turbo`
- `openai`: `gpt-4o-mini`
- `anthropic`: `claude-3-5-haiku-latest`

---

## Render Deployment & Environment Variables Guide

Code Quest includes a [`render.yaml`](./render.yaml) Blueprint (`buildCommand: npm install`, `startCommand: node server.js`, `healthCheckPath: /health`). After deploying to Render with a MongoDB Atlas cluster (`MONGO_URI`), you can populate the showcase dataset from the Render Shell (or locally against the target `MONGO_URI`) via `npm run seed:demo`.

### Core & URL Variables

| Variable | Required on Render? | How to Obtain / Configure |
| --- | --- | --- |
| `PORT` | Auto-injected by Render | Render automatically sets `PORT` at runtime (`server.js` falls back to `3000` locally). **Do not hardcode `PORT` in the Render dashboard.** |
| `RENDER_EXTERNAL_URL` | Auto-injected by Render | Render automatically provides `https://<your-service>.onrender.com`. `server.js` and `services/duels/duelServer.js` automatically trust it for CORS and Socket.IO origins. |
| `BASE_URL` | Recommended | Set to your public HTTPS URL (e.g., `https://code-quest.onrender.com` or your custom domain). Used for email verification/reset links, secure cookies, CSP `upgrade-insecure-requests`, and CORS. |
| `MONGO_URI` | Required | From **MongoDB Atlas** -> *Database* -> *Connect* -> *Drivers* (Node.js). Whitelist `0.0.0.0/0` in Atlas Network Access so Render's dynamic IPs can connect. |
| `JWT_SECRET` | Required | Generated automatically by `render.yaml` (`generateValue: true`), or set a strong 32+ char random string. |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` / `ADMIN_USERNAME` | Required for production admin | In `NODE_ENV=production`, `ADMIN_PASSWORD` must be set in Render Environment Variables so `ensureDefaultAdmin()` (and `npm run seed:demo`) creates the admin account (`admin@codequest.local` / `admin` by default). |

### Code Execution Sandbox (`PISTON_API_URL`)

- JavaScript, Python, and SQL `CodeChallenge` questions execute natively inside the app without Piston.
- **Java** and **C/C++** `CodeChallenge` execution requires an external [Piston](https://github.com/engineer-man/piston) v2 endpoint:
  - `PISTON_API_URL`: Set to your self-hosted Piston service URL ending in `/api/v2` (for example, `https://your-piston-service.onrender.com/api/v2` or `http://localhost:2000/api/v2` locally; see [`docker-compose.yml`](./docker-compose.yml)).
  - Leave `PISTON_API_URL` blank if your online demo only needs JavaScript, Python, and SQL live execution.

### Transactional Email (`SMTP_*`) — Optional

Used for account email verification and password reset emails (`services/email/mailer.js`). If `SMTP_HOST` is left empty, email delivery is safely skipped (and `seed:demo` pre-verifies all demo accounts with `emailVerified: true`).

- `SMTP_HOST`: SMTP server hostname (e.g., `smtp.resend.com`, `smtp.gmail.com`, `smtp-relay.brevo.com`, or `sandbox.smtp.mailtrap.io` for testing).
- `SMTP_PORT`: `587` (STARTTLS, default in `render.yaml`) or `465` (SSL/TLS; `SMTP_SECURE=true` is automatically enabled on port `465`).
- `SMTP_USER`: SMTP username or API user (e.g., `resend` for Resend, or your SMTP login email).
- `SMTP_PASS`: SMTP password or provider API key / Gmail App Password.
- `SMTP_FROM`: Verified sender address shown in users' inboxes (e.g., `"Code Quest <no-reply@yourdomain.com>"`; falls back to `SMTP_USER` or `no-reply@codequest.local`).

### Avatar Image Uploads (`CLOUDINARY_*`) — Optional

Users can always choose built-in avatar presets, emojis, or `https://` image URLs without Cloudinary. To enable direct custom image file uploads in `/profile`:

1. Create a free account at [Cloudinary](https://cloudinary.com/) and open **Settings / Programmable Media Dashboard**.
2. Copy your credentials into Render Environment Variables:
   - `CLOUDINARY_CLOUD_NAME`: Your Cloudinary **Cloud name**.
   - `CLOUDINARY_API_KEY`: Your Cloudinary **API Key**.
   - `CLOUDINARY_API_SECRET`: Your Cloudinary **API Secret** (used by `utils/avatar.js` to sign uploads server-side).
   - `CLOUDINARY_UPLOAD_PRESET`: Optional upload preset name from **Settings -> Upload -> Upload presets** (included in the signed upload payload if configured).
   - `CLOUDINARY_FOLDER`: Optional target folder (defaults to `code-quest/avatars` in `render.yaml`).

---

## Documentation & License

- [Architecture Overview](./docs/architecture.md)
- [API & Socket.IO Reference](./docs/api.md)
- [Contributing Guide](./CONTRIBUTING.md)
- [Security Policy](./SECURITY.md)
- [MIT License](./LICENSE)
