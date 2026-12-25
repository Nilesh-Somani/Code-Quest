const bcrypt = require('bcrypt');
const User = require('../../models/User');
const Player = require('../../models/Player');
const {
    USERNAME_REGEX,
    normalizeBaseUsername,
    generateUniqueUsername,
} = require('../../utils/username');

function getDefaultAdminConfig() {
    const email = (process.env.ADMIN_EMAIL || 'admin@codequest.local').trim().toLowerCase();
    const isProduction = process.env.NODE_ENV === 'production';
    const password = process.env.ADMIN_PASSWORD || (isProduction ? '' : 'Admin@12345');
    const rawUsername = (process.env.ADMIN_USERNAME || 'admin').trim().toLowerCase();
    const username = USERNAME_REGEX.test(rawUsername)
        ? rawUsername
        : normalizeBaseUsername(rawUsername || email);
    const displayName =
        (process.env.ADMIN_DISPLAY_NAME || 'Code Quest Admin').trim() || 'Code Quest Admin';

    return {
        email,
        password,
        username,
        displayName,
    };
}

async function ensureLinkedPlayer(user, PlayerModel) {
    let player = await PlayerModel.findOne({
        $or: [{ userId: user._id }, { email: user.email }],
    });

    if (!player) {
        player = await PlayerModel.create({
            email: user.email,
            userId: user._id,
        });
    } else if (!player.userId || String(player.userId) !== String(user._id)) {
        player.userId = user._id;
        await player.save();
    }

    return player;
}

async function ensureDefaultAdmin({ UserModel = User, PlayerModel = Player } = {}) {
    const { email, password, username, displayName } = getDefaultAdminConfig();
    if (process.env.NODE_ENV === 'production' && !password) {
        console.error(
            '[ensureDefaultAdmin] ADMIN_PASSWORD is not configured in production; skipping default admin creation.'
        );
        return {
            action: 'skipped',
            email,
            username,
            role: null,
        };
    }

    let user = await UserModel.findOne({ email });
    let action = 'unchanged';

    if (!user) {
        const usernameTaken = await UserModel.exists({ username });
        const resolvedUsername = usernameTaken
            ? await generateUniqueUsername(email, UserModel)
            : username;
        const hashedPassword = await bcrypt.hash(password, 10);

        user = await UserModel.create({
            email,
            username: resolvedUsername,
            displayName,
            password: hashedPassword,
            role: 'admin',
        });
        action = 'created';
    } else {
        let changed = false;

        if (user.role !== 'admin') {
            user.role = 'admin';
            action = 'promoted';
            changed = true;

            if (process.env.ADMIN_RESET_PASSWORD === 'true') {
                user.password = await bcrypt.hash(password, 10);
            }
        }

        if (!user.username) {
            const usernameTaken = await UserModel.exists({ username });
            user.username = usernameTaken
                ? await generateUniqueUsername(email, UserModel)
                : username;
            if (!user.displayName) {
                user.displayName = displayName;
            }
            changed = true;
        }

        if (changed) {
            await user.save();
        }
    }

    await ensureLinkedPlayer(user, PlayerModel);

    return {
        action,
        email: user.email,
        username: user.username,
        role: 'admin',
    };
}

module.exports = {
    ensureDefaultAdmin,
    getDefaultAdminConfig,
};
