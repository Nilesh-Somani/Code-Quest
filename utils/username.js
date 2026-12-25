const crypto = require('crypto');

const USERNAME_REGEX = /^[a-z0-9_]{3,24}$/;

function normalizeBaseUsername(email) {
    const localPart = String(email || '').split('@')[0].toLowerCase();
    let cleaned = localPart.replace(/[^a-z0-9_]/g, '_').replace(/_+/g, '_').replace(/^_+|_+$/g, '');
    if (cleaned.length < 3) {
        cleaned = (cleaned + '_coder').slice(0, 18);
        if (cleaned.length < 3) cleaned = 'coder_user';
    }
    return cleaned.slice(0, 18);
}

async function generateUniqueUsername(email, UserModel) {
    const base = normalizeBaseUsername(email);
    let candidate = base;
    let attempt = 0;

    while (attempt < 20) {
        const exists = await UserModel.exists({ username: candidate });
        if (!exists) return candidate;

        attempt += 1;
        const hash = crypto
            .createHash('sha256')
            .update(`${email}:${attempt}:${Date.now()}`)
            .digest('hex')
            .slice(0, 4);
        candidate = `${base.slice(0, 19)}_${hash}`;
    }

    return `user_${crypto.randomBytes(4).toString('hex')}`;
}

module.exports = {
    USERNAME_REGEX,
    normalizeBaseUsername,
    generateUniqueUsername,
};
