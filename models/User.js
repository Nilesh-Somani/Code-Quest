const mongoose = require('mongoose');
const { validateAvatarValue } = require('../utils/avatar');

const UserSchema = new mongoose.Schema(
    {
        email: {
            type: String,
            unique: true,
            required: true,
            lowercase: true,
            trim: true,
        },
        username: {
            type: String,
            unique: true,
            sparse: true,
            lowercase: true,
            trim: true,
            match: [/^[a-z0-9_]{3,24}$/, 'Username must be 3-24 lowercase alphanumeric or underscore characters'],
        },
        displayName: {
            type: String,
            trim: true,
            maxlength: 40,
            default: '',
        },
        password: {
            type: String,
            required: true,
        },
        role: {
            type: String,
            enum: ['user', 'admin'],
            default: 'user',
        },
        theme: {
            type: String,
            enum: ['system', 'light', 'dark'],
            default: 'system',
        },
        avatar: {
            type: String,
            trim: true,
            maxlength: 500,
            default: 'default_coder',
            validate: {
                validator(v) {
                    if (v === undefined || v === null || v === '') return true;
                    return validateAvatarValue(v).valid;
                },
                message:
                    'Avatar must be a valid preset ID, a single emoji, or an https:// image URL',
            },
        },
        bio: {
            type: String,
            trim: true,
            maxlength: 240,
            default: '',
        },
        emailVerified: {
            type: Boolean,
            default: false,
        },
        emailVerificationTokenHash: {
            type: String,
            default: '',
        },
        emailVerificationExpiresAt: {
            type: Date,
            default: null,
        },
        passwordResetTokenHash: {
            type: String,
            default: '',
        },
        passwordResetExpiresAt: {
            type: Date,
            default: null,
        },
        tokenVersion: {
            type: Number,
            default: 0,
        },
        passwordChangedAt: {
            type: Date,
            default: null,
        },
    },
    { timestamps: true }
);

UserSchema.statics.PUBLIC_PROJECTION = 'username displayName avatar bio createdAt';

UserSchema.methods.toPublicJSON = function () {
    return {
        id: this._id,
        username: this.username,
        displayName: this.displayName || this.username || 'Coder',
        avatar: this.avatar || 'default_coder',
        bio: this.bio || '',
        createdAt: this.createdAt,
    };
};

UserSchema.set('toJSON', {
    transform(_doc, ret) {
        delete ret.password;
        delete ret.emailVerificationTokenHash;
        delete ret.emailVerificationExpiresAt;
        delete ret.passwordResetTokenHash;
        delete ret.passwordResetExpiresAt;
        delete ret.__v;
        return ret;
    },
});

UserSchema.index({ emailVerificationTokenHash: 1 }, { sparse: true });
UserSchema.index({ passwordResetTokenHash: 1 }, { sparse: true });

module.exports = mongoose.model('User', UserSchema);
