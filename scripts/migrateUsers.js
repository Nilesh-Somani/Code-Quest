require('dotenv').config();
const crypto = require('crypto');
const mongoose = require('mongoose');
const User = require('../models/User');
const Player = require('../models/Player');
const { normalizeBaseUsername } = require('../utils/username');
const { ensureDefaultAdmin } = require('../services/auth/ensureDefaultAdmin');

function pickUniqueUsername(email, reservedSet) {
    const base = normalizeBaseUsername(email);
    let candidate = base;
    let attempt = 0;

    while (attempt < 25) {
        if (!reservedSet.has(candidate)) {
            reservedSet.add(candidate);
            return candidate;
        }
        attempt += 1;
        const hash = crypto
            .createHash('sha256')
            .update(`${email}:${attempt}`)
            .digest('hex')
            .slice(0, 4);
        candidate = `${base.slice(0, 19)}_${hash}`;
    }

    const fallback = `user_${crypto.randomBytes(4).toString('hex')}`;
    reservedSet.add(fallback);
    return fallback;
}

async function runBulkBatches(Model, ops, batchSize = 500) {
    for (let i = 0; i < ops.length; i += batchSize) {
        await Model.bulkWrite(ops.slice(i, i + batchSize), { ordered: false });
    }
}

async function migrateUsers({ dryRun = false } = {}) {
    const adminEmail = process.env.ADMIN_EMAIL ? process.env.ADMIN_EMAIL.trim().toLowerCase() : null;
    const users = await User.find({}).lean();
    const reservedUsernames = new Set(users.map((u) => u.username).filter(Boolean));

    const emails = users
        .map((u) => (typeof u.email === 'string' ? u.email.trim().toLowerCase() : ''))
        .filter(Boolean);
    const playerByEmail = new Map();
    const EMAIL_CHUNK = 500;
    for (let i = 0; i < emails.length; i += EMAIL_CHUNK) {
        const players = await Player.find({ email: { $in: emails.slice(i, i + EMAIL_CHUNK) } })
            .select('_id email userId')
            .lean();
        for (const p of players) {
            if (p.email) {
                playerByEmail.set(String(p.email).toLowerCase(), p);
            }
        }
    }

    let usersUpdated = 0;
    let adminsPromoted = 0;
    let playersLinked = 0;
    const userBulkOps = [];
    const playerBulkOps = [];

    for (const u of users) {
        const updates = {};

        if (!u.username) {
            updates.username = pickUniqueUsername(u.email, reservedUsernames);
            if (!u.displayName) {
                updates.displayName = updates.username;
            }
        }

        const isAdminTarget = adminEmail && u.email && u.email.toLowerCase() === adminEmail;
        if (isAdminTarget && u.role !== 'admin') {
            updates.role = 'admin';
            adminsPromoted += 1;
        } else if (!u.role) {
            updates.role = 'user';
        }

        if (Object.keys(updates).length > 0) {
            usersUpdated += 1;
            if (!dryRun) {
                userBulkOps.push({
                    updateOne: {
                        filter: { _id: u._id },
                        update: { $set: updates },
                    },
                });
            }
        }

        const normalizedEmail = typeof u.email === 'string' ? u.email.trim().toLowerCase() : '';
        const player = normalizedEmail ? playerByEmail.get(normalizedEmail) : null;
        if (player && (!player.userId || String(player.userId) !== String(u._id))) {
            playersLinked += 1;
            if (!dryRun) {
                playerBulkOps.push({
                    updateOne: {
                        filter: { _id: player._id },
                        update: { $set: { userId: u._id } },
                    },
                });
            }
        }
    }

    if (!dryRun) {
        if (userBulkOps.length > 0) {
            await runBulkBatches(User, userBulkOps);
        }
        if (playerBulkOps.length > 0) {
            await runBulkBatches(Player, playerBulkOps);
        }
    }

    let defaultAdmin = null;
    if (!dryRun) {
        defaultAdmin = await ensureDefaultAdmin();
    }

    return {
        dryRun,
        totalUsers: users.length,
        usersUpdated,
        adminsPromoted,
        playersLinked,
        defaultAdmin,
    };
}

async function main() {
    const dryRun = process.argv.includes('--dry-run');
    if (!process.env.MONGO_URI) {
        console.error('MONGO_URI is required');
        process.exit(1);
    }

    await mongoose.connect(process.env.MONGO_URI);
    try {
        const summary = await migrateUsers({ dryRun });
        console.log('[migrateUsers]', JSON.stringify(summary));
    } finally {
        await mongoose.disconnect();
    }
}

if (require.main === module) {
    main().catch((err) => {
        console.error('[migrateUsers] failed:', err);
        process.exit(1);
    });
}

module.exports = { migrateUsers };
