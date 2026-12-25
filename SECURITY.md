# Security Policy

## Implemented Security Controls

Code Quest enforces defense-in-depth across HTTP transport, authentication, user-generated content, real-time duels, and code execution sandboxes:

### 1. HTTP Headers & Content Security Policy (Helmet)
Configured in [`server.js`](./server.js) using `helmet`:
- **`default-src 'self'`**
- **`script-src 'self'`** and **`script-src-attr 'none'`** (blocks inline scripts and inline DOM event handlers)
- **`style-src 'self' 'unsafe-inline' https://fonts.googleapis.com`**
- **`font-src 'self' https://fonts.gstatic.com data:`**
- **`img-src 'self' data: https:`**
- **`connect-src 'self' ws: wss:`**
- **`upgrade-insecure-requests`** enabled automatically in production when `BASE_URL` is HTTPS.

### 2. Strict CORS Policy
Both Express HTTP routes ([`server.js`](./server.js)) and Socket.IO connections ([`services/duels/duelServer.js`](./services/duels/duelServer.js)) enforce an explicit origin allowlist built from:
- `BASE_URL`
- `RENDER_EXTERNAL_URL`
- `CORS_ORIGINS` (comma-separated)

In `NODE_ENV=production`, requests with an untrusted `Origin` header are rejected (`credentials: true` is only permitted for allowlisted origins). Localhost / `127.0.0.1` / `[::1]` origins are permitted only in non-production environments.

### 3. Rate Limiting & Payload Caps
Request body sizes are capped at `1mb` globally (with `4mb` scoped specifically to `/api/user/avatar/upload`), and targeted `express-rate-limit` limiters guard abuse-prone endpoints:
- **Authentication (`authLimiter` in [`routes/auth.js`](./routes/auth.js)):** `60` requests / `15 min` on `/api/auth/register`, `/login`, `/forgot-password`, `/reset-password`, `/verify-email`, and `/resend-verification`.
- **AI Endpoints (`aiLimiter` in [`server.js`](./server.js)):** `120` requests / `15 min` on `POST /api/game/hint` and `POST /api/admin/questions/generate`.
- **Community Blogs & Comments (`blogWriteLimiter` in [`server.js`](./server.js)):** `40` requests / `15 min` on `POST /api/blogs` and `POST /api/blogs/:slug/comments`.
- **Community Quizzes (`quizWriteLimiter` in [`server.js`](./server.js)):** `30` requests / `15 min` on `POST /api/quizzes`.
- **Avatar Uploads (`avatarUploadLimiter` in [`server.js`](./server.js)):** `20` requests / `15 min` on `POST /api/user/avatar/upload`.
- **Sandbox Execution (`runCodeLimiter` in [`routes/game.js`](./routes/game.js)):** `20` runs / `1 min` per authenticated user on `POST /api/game/run-code`.
- **Duel WebSocket Actions ([`services/duels/duelServer.js`](./services/duels/duelServer.js)):** `20` `duel:run_code` events / `60s` and `20` `duel:submit_answer` events / `60s` per user.

### 4. Authentication, Cookies & Token Revocation
- Passwords are hashed with `bcrypt` (cost factor `10`).
- JWTs are signed with `HS256` (`7d` expiry) and stored in `httpOnly`, `sameSite: 'lax'` cookies (`token` and `cq_token`), with `secure: true` automatically applied over HTTPS.
- [`middleware/authenticate.js`](./middleware/authenticate.js) verifies `User.tokenVersion` (`decoded.tv`) against the database (and invalidates `USER_CACHE` on password changes/resets), immediately revoking all previously issued sessions when a user changes or resets their password.
- Email verification and password reset tokens are generated with `crypto.randomBytes(32)` and stored only as **SHA-256 hashes** (`emailVerificationTokenHash`, `passwordResetTokenHash`) with expiration timestamps.
- Admin endpoints under `/api/admin/*` require both `authenticate` and [`middleware/requireAdmin.js`](./middleware/requireAdmin.js) (`role === 'admin'`).

### 5. User-Generated Content Sanitization & Moderation
- **Blog Markdown & HTML ([`services/moderation/contentVerifier.js`](./services/moderation/contentVerifier.js)):** Rendered with `marked` and sanitized via `sanitize-html` using a strict allowlist of structural/code tags, `http`/`https` link schemes only (no protocol-relative URLs), forced `rel="noopener noreferrer nofollow"`, and HTML-entity-decoded XSS pattern detection (`<script>`, `<iframe>`, `<svg>`, inline `on*=` handlers, `javascript:`/`vbscript:`/`data:text/html` URIs).
- **Comments ([`routes/blogs.js`](./routes/blogs.js)):** All HTML tags are stripped via `sanitizeHtml(body, { allowedTags: [], allowedAttributes: {} })`.
- **Two-Stage Moderation:** Community blogs and quizzes pass automated Stage 1 verification (XSS, profanity, spam, structure, duplicate `contentHash` / Jaccard similarity) before entering `pending_admin` for human approval.

### 6. Code Execution Sandbox Isolation
All `CodeChallenge` submissions pass through [`services/sandbox/threatScanner.js`](./services/sandbox/threatScanner.js) (`MAX_CODE_LENGTH = 8192` characters) and [`services/sandbox/codeRunner.js`](./services/sandbox/codeRunner.js) (`MAX_STDOUT_BYTES = 4096` bytes, `MAX_TIME_LIMIT_MS = 5000` ms, default `2000` ms / `2200` ms for SQLite):
- **JavaScript / TypeScript:** Comments, strings, regexes, and template text are stripped before scanning for `require()`, `import`, `process`, `child_process`, `fs`, `net`/`dgram`, `http`/`https`, `worker_threads`, `vm`, `os`, `eval()`, `Function()`, `globalThis`, `__proto__`, `constructor.constructor`, `Reflect.`, `fetch()`, and `WebSocket`. Code runs inside an isolated `worker_threads` `Worker` with `env: {}`, V8 heap limits (`64 MB` old gen / `16 MB` young gen), and hard termination at `timeoutMs + 500` ms.
- **Python:** Threat scanner blocks dangerous system imports (`os`, `sys`, `subprocess`, `socket`, `shutil`, `ctypes`, `pathlib`, `urllib`, `http`, `requests`, `multiprocessing`, `threading`, `importlib`, `builtins`, etc.), `__import__`, `eval`/`exec`/`compile`/`open`/`globals`/`locals`/`getattr`/`setattr`/`delattr`, `.format()`/`.format_map()`, format-string attribute traversal, and dunder reflection attributes (`__globals__`, `__subclasses__`, `__builtins__`, etc.). Code runs via `execFile(pythonBin, ['-I', '-c', ...])` isolated mode with a minimal environment and hard timeout (`clampedLimitMs + 300` ms).
- **SQLite (`sql.js`):** A single-pass SQL lexer (`tokenizeSql`) and `validateReadOnlySqlQuery` enforce read-only `SELECT` or `WITH` queries, blocking mutating/DDL/pragma keywords (`INSERT`, `UPDATE`, `DELETE`, `DROP`, `ALTER`, `CREATE`, `TRUNCATE`, `ATTACH`, `DETACH`, `PRAGMA`, `VACUUM`, `REINDEX`, `ANALYZE`, `LOAD_EXTENSION`, `LOAD_FILE`, `XP_CMDSHELL`, mutating `REPLACE`, `INTO OUTFILE`/`DUMPFILE`), recursive CTEs (`WITH RECURSIVE`), and `zeroblob(...)` memory-exhaustion payloads. Execution runs in an isolated `Worker` (`env: {}`, `128 MB` old gen / `32 MB` young gen) capped at `MAX_SQL_ROWS = 500`.
- **Java & C/C++ (Optional Piston):** Scanned for dangerous process, filesystem, reflection, and socket APIs before dispatch to Piston with a `128 MiB` (`134217728` bytes) memory limit and bounded compile/run timeouts.

---

## Reporting a Vulnerability

**Please do not report security vulnerabilities via public GitHub issues, pull requests, or discussions.**

If you discover a security vulnerability in Code Quest:

1. **Contact the maintainer privately** via GitHub Security Advisories (**Security -> Advisories -> Report a vulnerability** on the repository) or direct private email to the repository owner.
2. **Include in your report:**
   - Affected endpoint, file path, or sandbox/socket component
   - Step-by-step reproduction details or a minimal proof of concept
   - Expected vs. actual security impact and any suggested remediation
3. **Response process:**
   - We aim to acknowledge private reports within **48 hours** and provide a remediation plan or patch timeline once reproduced.
   - Please allow reasonable time to release and verify a fix before any public disclosure.
