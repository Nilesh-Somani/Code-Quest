const fs = require('fs');
const http = require('http');
const path = require('path');
const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const helmet = require('helmet');
const { rateLimit } = require('express-rate-limit');
require('dotenv').config();

const authRoutes = require('./routes/auth');
const userRoutes = require('./routes/user');
const playerRoutes = require('./routes/player');
const npcRoutes = require('./routes/npc');
const questionRoutes = require('./routes/question');
const gameRoutes = require('./routes/game');
const dailyRoutes = require('./routes/daily');
const blogRoutes = require('./routes/blogs');
const quizRoutes = require('./routes/quizzes');
const adminRoutes = require('./routes/admin');
const leaderboardRoutes = require('./routes/leaderboard');
const duelRoutes = require('./routes/duels');
const { ensureDefaultAdmin } = require('./services/auth/ensureDefaultAdmin');
const { initDuelServer } = require('./services/duels/duelServer');

const app = express();
const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');

app.set('trust proxy', 1);

const disableUpgradeInsecure =
    process.env.NODE_ENV !== 'production' ||
    String(process.env.BASE_URL || '').trim().startsWith('http://');

app.use(
    helmet({
        crossOriginResourcePolicy: { policy: 'cross-origin' },
        contentSecurityPolicy: {
            directives: {
                defaultSrc: ["'self'"],
                scriptSrc: ["'self'"],
                scriptSrcAttr: ["'none'"],
                styleSrc: [
                    "'self'",
                    "'unsafe-inline'",
                    'https://fonts.googleapis.com',
                ],
                fontSrc: [
                    "'self'",
                    'https://fonts.gstatic.com',
                    'data:',
                ],
                imgSrc: ["'self'", 'data:', 'https:'],
                connectSrc: [
                    "'self'",
                    'ws:',
                    'wss:',
                ],
                ...(disableUpgradeInsecure ? { upgradeInsecureRequests: null } : {}),
            },
        },
    })
);

const normalizedBaseUrl = process.env.BASE_URL
    ? process.env.BASE_URL.trim().replace(/\/+$/, '')
    : '';
const normalizedRenderExternalUrl = process.env.RENDER_EXTERNAL_URL
    ? process.env.RENDER_EXTERNAL_URL.trim().replace(/\/+$/, '')
    : '';
const allowedOrigins = new Set(
    [
        normalizedBaseUrl,
        normalizedRenderExternalUrl,
        ...String(process.env.CORS_ORIGINS || '')
            .split(',')
            .map((origin) => origin.trim().replace(/\/+$/, ''))
            .filter(Boolean),
    ].filter(Boolean)
);
const LOCAL_DEV_ORIGIN_RE = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

const corsOptions = {
    origin(origin, callback) {
        if (!origin) {
            return callback(null, true);
        }
        const normalized = String(origin).trim().replace(/\/+$/, '');
        if (allowedOrigins.has(normalized)) {
            return callback(null, true);
        }
        if (process.env.NODE_ENV !== 'production' && LOCAL_DEV_ORIGIN_RE.test(normalized)) {
            return callback(null, true);
        }
        return callback(null, false);
    },
    credentials: true,
};

app.use(cors(corsOptions));
app.use(cookieParser());
app.use('/api/user/avatar/upload', express.json({ limit: '4mb' }));
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

const aiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 120,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message: 'Rate limit exceeded, please slow down.' },
});

const blogWriteLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 40,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message: 'Too many blog or comment submissions, please try again later.' },
});

const quizWriteLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message: 'Too many quiz submissions, please try again later.' },
});

const avatarUploadLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 20,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message: 'Too many avatar upload requests, please try again later.' },
});

app.get('/health', async (_req, res) => {
    let dbConnected = mongoose.connection.readyState === 1;
    if (dbConnected && mongoose.connection.db) {
        let timer = null;
        try {
            await Promise.race([
                mongoose.connection.db.admin().ping(),
                new Promise((_, reject) => {
                    timer = setTimeout(() => reject(new Error('DB ping timeout')), 1500);
                }),
            ]);
        } catch (_err) {
            dbConnected = false;
        } finally {
            if (timer) clearTimeout(timer);
        }
    }
    return res.status(dbConnected ? 200 : 503).json({
        status: dbConnected ? 'ok' : 'degraded',
        db: dbConnected ? 'connected' : 'disconnected',
        uptime: process.uptime(),
    });
});

// Targeted endpoint rate limiters
app.post('/api/game/hint', aiLimiter);
app.post('/api/admin/questions/generate', aiLimiter);
app.post('/api/blogs', blogWriteLimiter);
app.post('/api/blogs/:slug/comments', blogWriteLimiter);
app.post('/api/quizzes', quizWriteLimiter);
app.post('/api/user/avatar/upload', avatarUploadLimiter);

// API Routes
app.use('/api/auth', authRoutes);
app.use('/api/user', userRoutes);
app.use('/api/player', playerRoutes);
app.use('/api/npcs', npcRoutes);
app.use('/api/game', gameRoutes);
app.use('/api/daily', dailyRoutes);
app.use('/api/questions', questionRoutes);
app.use('/api/blogs', blogRoutes);
app.use('/api/quizzes', quizRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/leaderboard', leaderboardRoutes);
app.use('/api/duels', duelRoutes);

app.use('/api', (_req, res) => {
    return res.status(404).json({ message: 'API endpoint not found' });
});

function redirectPreserveQuery(targetPath) {
    return (req, res) => {
        const qIdx = req.originalUrl.indexOf('?');
        const query = qIdx >= 0 ? req.originalUrl.slice(qIdx) : '';
        return res.redirect(301, `${targetPath}${query}`);
    };
}

// Legacy .html 301 redirects (registered before static middleware)
app.get('/index.html', (_req, res) => res.redirect(301, '/'));
app.get('/login.html', (_req, res) => res.redirect(301, '/login'));
app.get('/register.html', (_req, res) => res.redirect(301, '/register'));
app.get('/game.html', redirectPreserveQuery('/play'));
app.get('/play.html', (_req, res) => res.redirect(301, '/play'));
app.get('/review.html', (_req, res) => res.redirect(301, '/review'));
app.get('/daily.html', (_req, res) => res.redirect(301, '/daily'));
app.get('/profile.html', (_req, res) => res.redirect(301, '/profile'));

// Self-hosted vendor static assets (registered before public static middleware)
app.use('/vendor/prismjs', express.static(path.join(__dirname, 'node_modules', 'prismjs')));
app.use('/vendor/marked', express.static(path.join(__dirname, 'node_modules', 'marked', 'lib')));
app.use('/vendor/sortablejs', express.static(path.join(__dirname, 'node_modules', 'sortablejs')));

app.use(express.static(PUBLIC_DIR));

function sendPage(res, primaryFile, fallbackFile = 'login.html') {
    const primaryPath = path.join(PUBLIC_DIR, primaryFile);
    if (fs.existsSync(primaryPath)) {
        return res.sendFile(primaryPath);
    }
    const fallbackPath = path.join(PUBLIC_DIR, fallbackFile);
    if (fs.existsSync(fallbackPath)) {
        return res.sendFile(fallbackPath);
    }
    return res.status(404).send('Page not found');
}

const LANGUAGE_SLUG_MAP = {
    java: 'java',
    python: 'python',
    'c/c++': 'c-cpp',
    'c-cpp': 'c-cpp',
    cpp: 'c-cpp',
    web: 'web',
    'javascript/typescript': 'javascript-typescript',
    'javascript-typescript': 'javascript-typescript',
    jsts: 'javascript-typescript',
    sql: 'sql',
};

function toLanguageSlug(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    const mapped = LANGUAGE_SLUG_MAP[raw.toLowerCase()];
    if (mapped) return mapped;
    return raw
        .toLowerCase()
        .replace(/\+\+/g, 'pp')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
}

function buildCleanAuthNextRedirect(base, nextRaw) {
    if (typeof nextRaw !== 'string') return base;
    const trimmed = nextRaw.trim();
    if (!trimmed || !trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.includes('\\')) {
        return base;
    }
    const pathOnly = trimmed.split(/[?#]/)[0];
    if (
        !pathOnly ||
        pathOnly === '/' ||
        pathOnly === '/login' ||
        pathOnly === '/register' ||
        pathOnly.startsWith('/login/') ||
        pathOnly.startsWith('/register/')
    ) {
        return base;
    }
    const segments = pathOnly
        .split('/')
        .filter(Boolean)
        .map((seg) => encodeURIComponent(seg));
    return segments.length ? `${base}/next/${segments.join('/')}` : base;
}

// Clean Page Routes
app.get('/', (_req, res) => sendPage(res, 'index.html', 'login.html'));
app.get('/login', (req, res) => {
    if (
        req.query.next !== undefined &&
        req.query.verified === undefined &&
        req.query.resetToken === undefined
    ) {
        return res.redirect(302, buildCleanAuthNextRedirect('/login', String(req.query.next)));
    }
    return sendPage(res, 'login.html');
});
app.get(['/login/next', '/login/next/*'], (_req, res) => sendPage(res, 'login.html'));
app.get('/reset-password', (_req, res) => sendPage(res, 'login.html'));
app.get('/register', (req, res) => {
    if (
        req.query.next !== undefined &&
        req.query.verified === undefined &&
        req.query.resetToken === undefined
    ) {
        return res.redirect(302, buildCleanAuthNextRedirect('/register', String(req.query.next)));
    }
    return sendPage(res, 'register.html', 'login.html');
});
app.get(['/register/next', '/register/next/*'], (_req, res) =>
    sendPage(res, 'register.html', 'login.html')
);
app.get('/game', redirectPreserveQuery('/play'));
app.get('/play', (_req, res) => sendPage(res, 'play.html', 'game.html'));
app.get('/play/:language', (_req, res) => sendPage(res, 'play.html', 'game.html'));
app.get('/play/:language/:tier', (_req, res) => sendPage(res, 'play.html', 'game.html'));
app.get('/play/:language/:tier/:difficulty', (_req, res) => sendPage(res, 'play.html', 'game.html'));
app.get('/review', (_req, res) => sendPage(res, 'review.html', 'game.html'));
app.get('/daily', (_req, res) => sendPage(res, 'daily.html', 'game.html'));
app.get('/leaderboard', (req, res) => {
    if (req.query.scope !== undefined || req.query.language !== undefined) {
        const rawScope = String(req.query.scope || '').trim().toLowerCase();
        const rawLang = String(req.query.language || '').trim();
        const langSlug = rawLang && rawLang.toLowerCase() !== 'all' ? toLanguageSlug(rawLang) : '';
        if (rawScope === 'language' || (!rawScope && langSlug)) {
            return res.redirect(
                302,
                langSlug ? `/leaderboard/language/${encodeURIComponent(langSlug)}` : '/leaderboard/language'
            );
        }
        if (['global', 'weekly', 'elo'].includes(rawScope)) {
            return res.redirect(
                302,
                langSlug
                    ? `/leaderboard/${encodeURIComponent(rawScope)}/${encodeURIComponent(langSlug)}`
                    : `/leaderboard/${encodeURIComponent(rawScope)}`
            );
        }
        return res.redirect(302, '/leaderboard');
    }
    return sendPage(res, 'leaderboard.html', 'profile.html');
});
app.get('/leaderboard/:scope', (_req, res) => sendPage(res, 'leaderboard.html', 'profile.html'));
app.get('/leaderboard/:scope/:language', (_req, res) =>
    sendPage(res, 'leaderboard.html', 'profile.html')
);
app.get('/blogs', (req, res) => {
    if (req.query.language !== undefined || req.query.search !== undefined) {
        const rawLang = String(req.query.language || '').trim();
        const langSlug = rawLang && rawLang.toLowerCase() !== 'all' ? toLanguageSlug(rawLang) : '';
        const searchVal = String(req.query.search || '').trim();
        if (langSlug && searchVal) {
            return res.redirect(
                302,
                `/blogs/language/${encodeURIComponent(langSlug)}/search/${encodeURIComponent(searchVal)}`
            );
        }
        if (langSlug) {
            return res.redirect(302, `/blogs/language/${encodeURIComponent(langSlug)}`);
        }
        if (searchVal) {
            return res.redirect(302, `/blogs/search/${encodeURIComponent(searchVal)}`);
        }
        return res.redirect(302, '/blogs');
    }
    return sendPage(res, 'blogs.html', 'login.html');
});
app.get('/blogs/language/:language/search/:search', (_req, res) =>
    sendPage(res, 'blogs.html', 'login.html')
);
app.get('/blogs/language/:language', (_req, res) => sendPage(res, 'blogs.html', 'login.html'));
app.get('/blogs/search/:search', (_req, res) => sendPage(res, 'blogs.html', 'login.html'));
app.get('/blogs/:slug', (_req, res) => sendPage(res, 'blog-detail.html', 'blogs.html'));
app.get('/quizzes', (req, res) => {
    if (req.query.language !== undefined || req.query.search !== undefined) {
        const rawLang = String(req.query.language || '').trim();
        const langSlug = rawLang && rawLang.toLowerCase() !== 'all' ? toLanguageSlug(rawLang) : '';
        const searchVal = String(req.query.search || '').trim();
        if (langSlug && searchVal) {
            return res.redirect(
                302,
                `/quizzes/language/${encodeURIComponent(langSlug)}/search/${encodeURIComponent(searchVal)}`
            );
        }
        if (langSlug) {
            return res.redirect(302, `/quizzes/language/${encodeURIComponent(langSlug)}`);
        }
        if (searchVal) {
            return res.redirect(302, `/quizzes/search/${encodeURIComponent(searchVal)}`);
        }
        return res.redirect(302, '/quizzes');
    }
    return sendPage(res, 'quizzes.html', 'game.html');
});
app.get('/quizzes/language/:language/search/:search', (_req, res) =>
    sendPage(res, 'quizzes.html', 'game.html')
);
app.get('/quizzes/language/:language', (_req, res) => sendPage(res, 'quizzes.html', 'game.html'));
app.get('/quizzes/search/:search', (_req, res) => sendPage(res, 'quizzes.html', 'game.html'));
app.get('/quizzes/:slug', (_req, res) => sendPage(res, 'quiz-detail.html', 'quizzes.html'));
app.get('/create', (req, res) => {
    if (req.query.editBlog) {
        return res.redirect(302, `/create/edit-blog/${encodeURIComponent(String(req.query.editBlog).trim())}`);
    }
    if (req.query.editQuiz) {
        return res.redirect(302, `/create/edit-quiz/${encodeURIComponent(String(req.query.editQuiz).trim())}`);
    }
    if (req.query.tab !== undefined) {
        const tab = String(req.query.tab || '').trim().toLowerCase();
        return res.redirect(302, tab ? `/create/${encodeURIComponent(tab)}` : '/create');
    }
    return sendPage(res, 'create.html', 'game.html');
});
app.get('/create/:tab', (_req, res) => sendPage(res, 'create.html', 'game.html'));
app.get('/create/:tab/:id', (_req, res) => sendPage(res, 'create.html', 'game.html'));
app.get('/u/:username', (_req, res) => sendPage(res, 'public-profile.html', 'profile.html'));
app.get('/u/:username/:tab', (_req, res) => sendPage(res, 'public-profile.html', 'profile.html'));
app.get('/profile', (_req, res) => sendPage(res, 'profile.html'));
app.get('/profile/:tab', (_req, res) => sendPage(res, 'profile.html'));
app.get('/admin', (_req, res) => sendPage(res, 'admin.html', 'profile.html'));
app.get('/duels', (_req, res) => sendPage(res, 'duels.html', 'game.html'));

app.use((err, _req, res, _next) => {
    if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
        return res.status(400).json({ message: 'Invalid JSON in request body' });
    }
    if (
        err &&
        (err.type === 'entity.too.large' || err.status === 413 || err.statusCode === 413)
    ) {
        return res.status(413).json({ message: 'Request payload too large' });
    }
    const status =
        err && Number.isInteger(err.statusCode || err.status)
            ? err.statusCode || err.status
            : 500;
    if (status >= 500 && process.env.NODE_ENV !== 'test') {
        console.error('❌ Express error:', err);
    }
    return res.status(status).json({
        message: status >= 500 ? 'Internal server error' : err.message || 'Request failed',
    });
});

async function connectDB(uri = process.env.MONGO_URI) {
    if (!uri) {
        throw new Error('MONGO_URI is not configured');
    }
    if (mongoose.connection.readyState === 1) {
        return mongoose.connection;
    }
    await mongoose.connect(uri);
    console.log('✅ MongoDB connected');
    return mongoose.connection;
}

function createServer() {
    const httpServer = http.createServer(app);
    const io = initDuelServer(httpServer);
    return { app, httpServer, io };
}

if (require.main === module) {
    if (!process.env.JWT_SECRET) {
        throw new Error('JWT_SECRET is not configured');
    }

    let activeHttpServer = null;
    let shuttingDown = false;

    const shutdown = (signal, exitCode = 0) => {
        if (shuttingDown) return;
        shuttingDown = true;
        console.log(`\n🛑 ${signal} received, shutting down gracefully...`);
        const forceTimer = setTimeout(() => {
            console.error('❌ Forced exit after shutdown timeout');
            process.exit(exitCode || 1);
        }, 10000);
        forceTimer.unref();

        const closeDbAndExit = async () => {
            try {
                await mongoose.disconnect();
            } catch (discErr) {
                console.error('❌ Error disconnecting MongoDB:', discErr);
            }
            clearTimeout(forceTimer);
            process.exit(exitCode);
        };

        if (activeHttpServer) {
            activeHttpServer.close(() => {
                closeDbAndExit();
            });
        } else {
            closeDbAndExit();
        }
    };

    process.on('unhandledRejection', (reason) => {
        console.error('❌ Unhandled Promise Rejection:', reason);
    });
    process.on('uncaughtException', (err) => {
        console.error('❌ Uncaught Exception:', err);
        shutdown('uncaughtException', 1);
    });
    process.on('SIGTERM', () => shutdown('SIGTERM', 0));
    process.on('SIGINT', () => shutdown('SIGINT', 0));

    connectDB()
        .then(async () => {
            const adminInfo = await ensureDefaultAdmin();
            if (adminInfo.action === 'skipped') {
                console.warn(`⚠️ Default admin creation skipped (${adminInfo.email})`);
            } else {
                console.log(`✅ Default admin ready (${adminInfo.email} / @${adminInfo.username})`);
            }
            const { httpServer } = createServer();
            activeHttpServer = httpServer;
            httpServer.listen(PORT, () =>
                console.log(`🚀 Server running at http://localhost:${PORT}`)
            );
        })
        .catch((err) => {
            console.error('❌ MongoDB connection error:', err);
            process.exit(1);
        });
}

module.exports = { app, connectDB, createServer };
