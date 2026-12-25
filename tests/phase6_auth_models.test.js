const { describe, it, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const bcrypt = require('bcrypt');
const express = require('express');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const nodemailer = require('nodemailer');
const request = require('supertest');

const User = require('../models/User');
const Player = require('../models/Player');
const Question = require('../models/Question');
const BlogPost = require('../models/BlogPost');
const UserQuiz = require('../models/UserQuiz');
const BlogComment = require('../models/BlogComment');
const mailer = require('../services/email/mailer');
const authenticate = require('../middleware/authenticate');
const authRouter = require('../routes/auth');

function restoreEnv(key, val) {
    if (val === undefined) delete process.env[key];
    else process.env[key] = val;
}

function buildAuthApp() {
    const app = express();
    app.use(express.json());
    app.use('/api/auth', authRouter);
    return app;
}

function extractTokenFromEmail(email) {
    const match = String(email?.text || '').match(/token=([a-f0-9]+)/i);
    return match ? match[1] : null;
}

describe('Phase 6 - Schemas, Indexes & User toJSON stripping', () => {
    it('User schema includes verification/reset fields and toJSON strips sensitive fields', () => {
        const userDoc = new User({
            email: 'alice@example.com',
            username: 'alice_dev',
            password: 'hashed_password_123',
            emailVerified: false,
            emailVerificationTokenHash: 'verify_hash_secret',
            emailVerificationExpiresAt: new Date(Date.now() + 60000),
            passwordResetTokenHash: 'reset_hash_secret',
            passwordResetExpiresAt: new Date(Date.now() + 60000),
        });

        const json = userDoc.toJSON();
        assert.equal(json.email, 'alice@example.com');
        assert.equal(json.emailVerified, false);
        assert.equal(json.password, undefined);
        assert.equal(json.emailVerificationTokenHash, undefined);
        assert.equal(json.emailVerificationExpiresAt, undefined);
        assert.equal(json.passwordResetTokenHash, undefined);
        assert.equal(json.passwordResetExpiresAt, undefined);
        assert.equal(json.__v, undefined);
    });

    it('Player schema includes eloRating, duelStats, bookmarkMeta, and weeklyDiagnostic defaults', () => {
        const player = new Player({ email: 'player@example.com' });
        assert.equal(player.eloRating, 1200);
        assert.deepEqual(player.duelStats.toObject ? player.duelStats.toObject() : player.duelStats, {
            wins: 0,
            losses: 0,
            draws: 0,
        });
        assert.deepEqual(player.bookmarkMeta, {});
        assert.equal(player.weeklyDiagnostic, null);

        const indexes = Player.schema.indexes();
        const hasEloIndex = indexes.some(([fields]) => fields.eloRating === 1);
        assert.equal(hasEloIndex, true);
    });

    it('Question, BlogPost, UserQuiz, and BlogComment schemas define required fields and indexes', () => {
        const qIndexes = Question.schema.indexes();
        assert.equal(
            qIndexes.some(
                ([fields]) =>
                    fields.language === 1 &&
                    fields.tier === 1 &&
                    fields.difficulty === 1 &&
                    fields.status === 1 &&
                    fields.type === 1
            ),
            true
        );
        assert.equal(
            qIndexes.some(
                ([fields]) =>
                    fields.question === 'text' &&
                    fields.topic === 'text' &&
                    fields.explanation === 'text'
            ),
            true
        );

        const bIndexes = BlogPost.schema.indexes();
        assert.equal(
            bIndexes.some(([fields]) => fields.status === 1 && fields.createdAt === -1),
            true
        );
        assert.equal(
            bIndexes.some(
                ([fields]) => fields.language === 1 && fields.topic === 1 && fields.status === 1
            ),
            true
        );
        assert.equal(
            bIndexes.some(
                ([fields, opts]) => fields.contentHash === 1 && Boolean(opts && opts.sparse)
            ),
            true
        );

        const uqIndexes = UserQuiz.schema.indexes();
        assert.equal(
            uqIndexes.some(([fields]) => fields.status === 1 && fields.createdAt === -1),
            true
        );
        assert.equal(
            uqIndexes.some(
                ([fields]) => fields.language === 1 && fields.tier === 1 && fields.status === 1
            ),
            true
        );

        const cIndexes = BlogComment.schema.indexes();
        assert.equal(
            cIndexes.some(([fields]) => fields.blogId === 1 && fields.createdAt === 1),
            true
        );
        assert.equal(
            cIndexes.some(([fields]) => fields.parentCommentId === 1 && fields.createdAt === 1),
            true
        );

        const blogId = new mongoose.Types.ObjectId();
        const authorId = new mongoose.Types.ObjectId();
        const comment = new BlogComment({
            blogId,
            authorId,
            body: 'Great explanation of async/await!',
        });
        assert.equal(comment.parentCommentId, null);
        assert.deepEqual(Array.from(comment.upvotes), []);
        assert.equal(comment.upvoteCount, 0);
        assert.equal(comment.isDeleted, false);
    });
});

describe('Phase 6 - Mailer service', () => {
    const origEnv = { ...process.env };
    const origCreateTransport = nodemailer.createTransport;

    beforeEach(() => {
        mailer.clearSentEmails();
        delete process.env.SMTP_HOST;
        delete process.env.SMTP_PORT;
        delete process.env.SMTP_USER;
        delete process.env.SMTP_PASS;
    });

    afterEach(() => {
        mailer.clearSentEmails();
        nodemailer.createTransport = origCreateTransport;
        restoreEnv('SMTP_HOST', origEnv.SMTP_HOST);
        restoreEnv('SMTP_PORT', origEnv.SMTP_PORT);
        restoreEnv('SMTP_USER', origEnv.SMTP_USER);
        restoreEnv('SMTP_PASS', origEnv.SMTP_PASS);
        restoreEnv('SMTP_FROM', origEnv.SMTP_FROM);
    });

    it('records emails in bounded in-memory outbox (max 20) when SMTP is unconfigured', async () => {
        assert.equal(mailer.isSmtpConfigured(), false);
        for (let i = 1; i <= 25; i++) {
            await mailer.sendEmail({
                to: `user${i}@example.com`,
                subject: `Subject ${i}`,
                text: `Body ${i}`,
                html: `<p>Body ${i}</p>`,
            });
        }
        const emails = mailer.getLastSentEmails();
        assert.equal(emails.length, 20);
        assert.equal(emails[0].to, 'user6@example.com');
        assert.equal(emails[19].to, 'user25@example.com');

        mailer.clearSentEmails();
        assert.equal(mailer.getLastSentEmails().length, 0);
    });

    it('uses nodemailer when SMTP_HOST is configured', async () => {
        process.env.SMTP_HOST = 'smtp.example.com';
        process.env.SMTP_PORT = '587';
        process.env.SMTP_USER = 'mailer@example.com';
        process.env.SMTP_PASS = 'secret';

        let capturedMail = null;
        nodemailer.createTransport = () => ({
            sendMail: async (payload) => {
                capturedMail = payload;
                return { messageId: 'msg_123' };
            },
        });

        assert.equal(mailer.isSmtpConfigured(), true);
        const res = await mailer.sendPasswordResetEmail({
            to: 'dev@example.com',
            username: 'devuser',
            token: 'abc123token',
            baseUrl: 'https://codequest.test',
        });
        assert.equal(res.sent, true);
        assert.equal(res.transport, 'smtp');
        assert.equal(res.messageId, 'msg_123');
        assert.equal(capturedMail.to, 'dev@example.com');
        assert.match(capturedMail.text, /https:\/\/codequest\.test\/reset-password\?token=abc123token/);
        assert.equal(mailer.getLastSentEmails().length, 0);
    });
});

describe('Phase 6 - Auth Flows (change-password, forgot/reset, verify/resend)', () => {
    const origEnv = { ...process.env };
    const origUserFindById = User.findById;
    const origUserFindOne = User.findOne;
    const origUserCreate = User.create;
    const origPlayerFindOne = Player.findOne;
    const origPlayerCreate = Player.create;

    beforeEach(() => {
        process.env.JWT_SECRET = 'phase6-test-secret';
        delete process.env.SMTP_HOST;
        mailer.clearSentEmails();
        authenticate.clearUserCache();
    });

    afterEach(() => {
        User.findById = origUserFindById;
        User.findOne = origUserFindOne;
        User.create = origUserCreate;
        Player.findOne = origPlayerFindOne;
        Player.create = origPlayerCreate;
        mailer.clearSentEmails();
        authenticate.clearUserCache();
        restoreEnv('JWT_SECRET', origEnv.JWT_SECRET);
        restoreEnv('SMTP_HOST', origEnv.SMTP_HOST);
        restoreEnv('BASE_URL', origEnv.BASE_URL);
    });

    it('change-password rejects wrong current password and updates password on valid request', async () => {
        const app = buildAuthApp();
        const initialHash = await bcrypt.hash('OldPass123', 10);
        const userRecord = {
            _id: 'u_chg_1',
            email: 'chg@example.com',
            username: 'chg_user',
            password: initialHash,
            role: 'user',
            saveCalled: 0,
            async save() {
                this.saveCalled += 1;
                return this;
            },
        };

        User.findById = async (id) => (id === 'u_chg_1' ? userRecord : null);
        const token = jwt.sign(
            { id: 'u_chg_1', email: 'chg@example.com', username: 'chg_user', role: 'user' },
            process.env.JWT_SECRET
        );

        const wrongRes = await request(app)
            .post('/api/auth/change-password')
            .set('Authorization', `Bearer ${token}`)
            .send({ currentPassword: 'WrongPassword', newPassword: 'NewPassword99' });
        assert.ok(wrongRes.status === 400 || wrongRes.status === 401);
        assert.equal(userRecord.saveCalled, 0);

        const okRes = await request(app)
            .post('/api/auth/change-password')
            .set('Authorization', `Bearer ${token}`)
            .send({ currentPassword: 'OldPass123', newPassword: 'NewPassword99' });
        assert.equal(okRes.status, 200);
        assert.equal(userRecord.saveCalled, 1);
        assert.equal(await bcrypt.compare('NewPassword99', userRecord.password), true);
        assert.equal(await bcrypt.compare('OldPass123', userRecord.password), false);
    });

    it('forgot-password + reset-password sends token via mailer, rejects invalid/expired, and resets password', async () => {
        const app = buildAuthApp();
        const initialHash = await bcrypt.hash('InitPass1', 10);
        const userRecord = {
            _id: 'u_rst_1',
            email: 'resetme@example.com',
            username: 'reset_user',
            password: initialHash,
            passwordResetTokenHash: '',
            passwordResetExpiresAt: null,
            async save() {
                return this;
            },
        };

        User.findOne = async (query) => {
            if (query.email === 'resetme@example.com') return userRecord;
            if (query.passwordResetTokenHash) {
                const notExpired =
                    userRecord.passwordResetExpiresAt &&
                    userRecord.passwordResetExpiresAt > query.passwordResetExpiresAt.$gt;
                if (userRecord.passwordResetTokenHash === query.passwordResetTokenHash && notExpired) {
                    return userRecord;
                }
            }
            return null;
        };

        // Unknown email still returns generic 200 without leaking existence or sending mail
        const unknownRes = await request(app)
            .post('/api/auth/forgot-password')
            .send({ email: 'nobody@example.com' });
        assert.equal(unknownRes.status, 200);
        assert.equal(mailer.getLastSentEmails().length, 0);

        // Known email returns generic 200 without exposing token in body, and dispatches reset email
        const forgotRes = await request(app)
            .post('/api/auth/forgot-password')
            .send({ email: 'resetme@example.com' });
        assert.equal(forgotRes.status, 200);
        assert.equal(forgotRes.body.token, undefined);

        const sent = mailer.getLastSentEmails();
        assert.equal(sent.length, 1);
        assert.equal(sent[0].to, 'resetme@example.com');
        const rawToken = extractTokenFromEmail(sent[0]);
        assert.ok(rawToken && rawToken.length >= 32);

        // Wrong token rejected
        const badTokenRes = await request(app)
            .post('/api/auth/reset-password')
            .send({ token: '0000invalidtoken', newPassword: 'BrandNewPassword1' });
        assert.equal(badTokenRes.status, 400);

        // Expired token rejected
        const savedExpiresAt = userRecord.passwordResetExpiresAt;
        userRecord.passwordResetExpiresAt = new Date(Date.now() - 1000);
        const expiredRes = await request(app)
            .post('/api/auth/reset-password')
            .send({ token: rawToken, newPassword: 'BrandNewPassword1' });
        assert.equal(expiredRes.status, 400);

        // Restore valid expiry and reset password
        userRecord.passwordResetExpiresAt = savedExpiresAt;
        const resetRes = await request(app)
            .post('/api/auth/reset-password')
            .send({ token: rawToken, newPassword: 'BrandNewPassword1' });
        assert.equal(resetRes.status, 200);
        assert.equal(await bcrypt.compare('BrandNewPassword1', userRecord.password), true);
        assert.equal(userRecord.passwordResetTokenHash, '');
        assert.equal(userRecord.passwordResetExpiresAt, null);
    });

    it('register sends verification email, verify-email verifies & clears token, and resend-verification works', async () => {
        const app = buildAuthApp();
        let storedUser = null;

        User.findOne = async (query) => {
            if (query.email && storedUser && storedUser.email === query.email) return storedUser;
            if (query.username && storedUser && storedUser.username === query.username) return storedUser;
            if (query.emailVerificationTokenHash && storedUser) {
                const notExpired =
                    storedUser.emailVerificationExpiresAt &&
                    storedUser.emailVerificationExpiresAt > query.emailVerificationExpiresAt.$gt;
                if (
                    storedUser.emailVerificationTokenHash === query.emailVerificationTokenHash &&
                    notExpired
                ) {
                    return storedUser;
                }
            }
            return null;
        };
        User.findById = async (id) => (storedUser && storedUser._id === id ? storedUser : null);
        User.create = async (doc) => {
            storedUser = {
                _id: 'u_ver_1',
                ...doc,
                async save() {
                    return this;
                },
            };
            return storedUser;
        };
        Player.findOne = async () => null;
        Player.create = async (doc) => ({ _id: 'p_ver_1', ...doc, eloRating: 1200 });

        const regRes = await request(app).post('/api/auth/register').send({
            email: 'verify@example.com',
            username: 'verify_user',
            password: 'Password123',
        });
        assert.equal(regRes.status, 201);
        assert.equal(regRes.body.user.emailVerified, false);
        assert.equal(regRes.body.user.eloRating, 1200);
        assert.ok(storedUser.emailVerificationTokenHash);

        const emailsAfterReg = mailer.getLastSentEmails();
        assert.equal(emailsAfterReg.length, 1);
        const firstToken = extractTokenFromEmail(emailsAfterReg[0]);
        assert.ok(firstToken);

        // Resend verification issues a fresh token and sends another email
        const resendRes = await request(app)
            .post('/api/auth/resend-verification')
            .set('Authorization', `Bearer ${regRes.body.token}`);
        assert.equal(resendRes.status, 200);
        assert.equal(resendRes.body.alreadyVerified, false);

        const emailsAfterResend = mailer.getLastSentEmails();
        assert.equal(emailsAfterResend.length, 2);
        const freshToken = extractTokenFromEmail(emailsAfterResend[1]);
        assert.ok(freshToken && freshToken !== firstToken);

        // Old token should no longer match
        const staleVerifyRes = await request(app)
            .post('/api/auth/verify-email')
            .send({ token: firstToken });
        assert.equal(staleVerifyRes.status, 400);

        // Fresh token verifies email
        const verifyRes = await request(app)
            .post('/api/auth/verify-email')
            .send({ token: freshToken });
        assert.equal(verifyRes.status, 200);
        assert.equal(verifyRes.body.verified, true);
        assert.equal(storedUser.emailVerified, true);
        assert.equal(storedUser.emailVerificationTokenHash, '');
        assert.equal(storedUser.emailVerificationExpiresAt, null);

        // Resend after already verified returns alreadyVerified: true without sending new email
        const alreadyRes = await request(app)
            .post('/api/auth/resend-verification')
            .set('Authorization', `Bearer ${regRes.body.token}`);
        assert.equal(alreadyRes.status, 200);
        assert.equal(alreadyRes.body.alreadyVerified, true);
        assert.equal(mailer.getLastSentEmails().length, 2);

        // GET /api/auth/verify-email supports query token & redirects cleanly
        const directToken = crypto.randomBytes(16).toString('hex');
        storedUser.emailVerified = false;
        storedUser.emailVerificationTokenHash = crypto
            .createHash('sha256')
            .update(directToken)
            .digest('hex');
        storedUser.emailVerificationExpiresAt = new Date(Date.now() + 60000);

        const getVerifyRes = await request(app).get(
            `/api/auth/verify-email?token=${directToken}`
        );
        assert.equal(getVerifyRes.status, 302);
        assert.equal(getVerifyRes.headers.location, '/profile?verified=1');
        assert.equal(storedUser.emailVerified, true);
    });
});

describe('Phase 6 - authenticate resilience cache & DB fallback', () => {
    const origEnv = { ...process.env };
    const origUserFindOne = User.findOne;
    const readyStateDesc = Object.getOwnPropertyDescriptor(mongoose.connection, 'readyState');

    function setMongooseReadyState(val) {
        Object.defineProperty(mongoose.connection, 'readyState', {
            configurable: true,
            get: () => val,
        });
    }

    afterEach(() => {
        User.findOne = origUserFindOne;
        if (readyStateDesc) {
            Object.defineProperty(mongoose.connection, 'readyState', readyStateDesc);
        } else {
            delete mongoose.connection.readyState;
        }
        authenticate.clearUserCache();
        restoreEnv('JWT_SECRET', origEnv.JWT_SECRET);
    });

    it('populates USER_CACHE when DB is connected and serves from cache/claims when DB disconnects or errors', async () => {
        process.env.JWT_SECRET = 'cache-test-secret';
        authenticate.clearUserCache();

        const app = express();
        app.get('/protected', authenticate, (req, res) => res.json({ user: req.user }));

        const token = jwt.sign(
            { id: 'u_cache_1', email: 'cache@example.com', username: 'jwt_name', role: 'user' },
            process.env.JWT_SECRET
        );

        // 1. Connected DB refreshes USER_CACHE with latest DB role/username
        setMongooseReadyState(1);
        User.findOne = () => ({
            select: () => ({
                lean: async () => ({
                    _id: 'u_cache_1',
                    email: 'cache@example.com',
                    username: 'db_updated_name',
                    role: 'admin',
                }),
            }),
        });

        const connectedRes = await request(app)
            .get('/protected')
            .set('Authorization', `Bearer ${token}`);
        assert.equal(connectedRes.status, 200);
        assert.deepEqual(connectedRes.body.user, {
            id: 'u_cache_1',
            email: 'cache@example.com',
            username: 'db_updated_name',
            role: 'admin',
        });

        // 2. DB disconnects (readyState = 0) -> resolves cached DB user instead of stale JWT claims
        setMongooseReadyState(0);
        const disconnectedRes = await request(app)
            .get('/protected')
            .set('Authorization', `Bearer ${token}`);
        assert.equal(disconnectedRes.status, 200);
        assert.equal(disconnectedRes.body.user.username, 'db_updated_name');
        assert.equal(disconnectedRes.body.user.role, 'admin');

        // 3. Transient Mongo error while connected -> falls back to USER_CACHE
        setMongooseReadyState(1);
        User.findOne = () => ({
            select: () => ({
                lean: async () => {
                    throw new Error('MongoNetworkError: transient timeout');
                },
            }),
        });
        const transientErrRes = await request(app)
            .get('/protected')
            .set('Authorization', `Bearer ${token}`);
        assert.equal(transientErrRes.status, 200);
        assert.equal(transientErrRes.body.user.username, 'db_updated_name');

        // 4. After clearUserCache() and disconnected DB -> falls back cleanly to decoded JWT claims
        authenticate.clearUserCache();
        setMongooseReadyState(0);
        const claimsFallbackRes = await request(app)
            .get('/protected')
            .set('Authorization', `Bearer ${token}`);
        assert.equal(claimsFallbackRes.status, 200);
        assert.deepEqual(claimsFallbackRes.body.user, {
            id: 'u_cache_1',
            email: 'cache@example.com',
            username: 'jwt_name',
            role: 'user',
        });
    });
});
