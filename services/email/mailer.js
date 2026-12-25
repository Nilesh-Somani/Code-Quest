const nodemailer = require('nodemailer');

const MAX_OUTBOX_SIZE = 20;
const devOutbox = [];

function isSmtpConfigured() {
    return Boolean(process.env.SMTP_HOST && process.env.SMTP_HOST.trim());
}

function escapeHtml(value) {
    return String(value || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function resolveOrigin(baseUrl) {
    const raw = baseUrl || process.env.BASE_URL || 'http://localhost:3000';
    return String(raw).trim().replace(/\/+$/, '');
}

let cachedTransportState = null;

function getTransporter() {
    const host = process.env.SMTP_HOST.trim();
    const port = Number(process.env.SMTP_PORT || 587);
    const resolvedPort = Number.isFinite(port) ? port : 587;
    const secure =
        process.env.SMTP_SECURE === 'true' || (Number.isFinite(port) && port === 465);
    const user = process.env.SMTP_USER || '';
    const pass = process.env.SMTP_PASS || '';
    const configKey = `${host}|${resolvedPort}|${secure}|${user}|${pass}`;

    if (
        cachedTransportState &&
        cachedTransportState.configKey === configKey &&
        cachedTransportState.createFn === nodemailer.createTransport
    ) {
        return cachedTransportState.transporter;
    }

    const transportConfig = {
        pool: true,
        maxConnections: 5,
        maxMessages: 100,
        host,
        port: resolvedPort,
        secure,
        connectionTimeout: 10000,
        greetingTimeout: 10000,
        socketTimeout: 15000,
    };

    if (user) {
        transportConfig.auth = { user, pass };
    }

    const transporter = nodemailer.createTransport(transportConfig);
    cachedTransportState = {
        configKey,
        createFn: nodemailer.createTransport,
        transporter,
    };
    return transporter;
}

function recordDevEmail({ to, subject, text, html }) {
    if (devOutbox.length >= MAX_OUTBOX_SIZE) {
        devOutbox.shift();
    }
    devOutbox.push({
        to,
        subject,
        text,
        html,
        sentAt: new Date().toISOString(),
    });
}

async function sendEmail({ to, subject, text, html }) {
    if (!to) {
        throw new Error('Recipient email (to) is required');
    }

    if (!isSmtpConfigured()) {
        recordDevEmail({ to, subject, text, html });
        if (process.env.NODE_ENV !== 'test') {
            console.log(`[mailer] Recorded dev email to ${to} (${subject})`);
        }
        return {
            sent: true,
            transport: 'dev-outbox',
            messageId: null,
        };
    }

    const transporter = getTransporter();
    const from =
        process.env.SMTP_FROM || process.env.SMTP_USER || 'no-reply@codequest.local';

    const info = await transporter.sendMail({
        from,
        to,
        subject,
        text,
        html,
    });

    return {
        sent: true,
        transport: 'smtp',
        messageId: info && info.messageId ? info.messageId : null,
    };
}

async function sendVerificationEmail({ to, username, token, baseUrl }) {
    const origin = resolveOrigin(baseUrl);
    const verifyUrl = `${origin}/api/auth/verify-email?token=${encodeURIComponent(token)}`;
    const safeName = escapeHtml(username || 'Coder');
    const subject = 'Verify your Code-Quest email address';
    const text = [
        `Hi ${username || 'Coder'},`,
        '',
        'Welcome to Code-Quest! Please verify your email address by opening the link below:',
        verifyUrl,
        '',
        'This verification link expires in 24 hours.',
    ].join('\n');

    const html = [
        `<p>Hi ${safeName},</p>`,
        '<p>Welcome to Code-Quest! Please verify your email address by clicking the link below:</p>',
        `<p><a href="${escapeHtml(verifyUrl)}">Verify Email Address</a></p>`,
        '<p>This verification link expires in 24 hours.</p>',
    ].join('');

    return sendEmail({ to, subject, text, html });
}

async function sendPasswordResetEmail({ to, username, token, baseUrl }) {
    const origin = resolveOrigin(baseUrl);
    const resetUrl = `${origin}/reset-password?token=${encodeURIComponent(token)}`;
    const safeName = escapeHtml(username || 'Coder');
    const subject = 'Reset your Code-Quest password';
    const text = [
        `Hi ${username || 'Coder'},`,
        '',
        'We received a request to reset your Code-Quest password. Use the link below to set a new password:',
        resetUrl,
        '',
        'This reset link expires in 1 hour. If you did not request a reset, you can ignore this email.',
    ].join('\n');

    const html = [
        `<p>Hi ${safeName},</p>`,
        '<p>We received a request to reset your Code-Quest password. Click the link below to set a new password:</p>',
        `<p><a href="${escapeHtml(resetUrl)}">Reset Password</a></p>`,
        '<p>This reset link expires in 1 hour. If you did not request a reset, you can ignore this email.</p>',
    ].join('');

    return sendEmail({ to, subject, text, html });
}

function getLastSentEmails() {
    return devOutbox.slice();
}

function clearSentEmails() {
    devOutbox.length = 0;
}

module.exports = {
    isSmtpConfigured,
    sendEmail,
    sendVerificationEmail,
    sendPasswordResetEmail,
    getLastSentEmails,
    clearSentEmails,
};
