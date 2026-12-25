const crypto = require('crypto');
const axios = require('axios');

const AVATAR_PRESETS = [
    'default_coder',
    'wizard',
    'astronaut',
    'ninja',
    'robot',
    'scholar',
    'architect',
    'bug_hunter',
];

const MAX_AVATAR_LENGTH = 500;
const MAX_AVATAR_BYTES = 2 * 1024 * 1024; // 2 MB
const ALLOWED_IMAGE_MIMES = new Set([
    'image/png',
    'image/jpeg',
    'image/webp',
    'image/gif',
]);

const graphemeSegmenter =
    typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
        ? new Intl.Segmenter('en', { granularity: 'grapheme' })
        : null;

function isPresetAvatar(value) {
    if (typeof value !== 'string') return false;
    return AVATAR_PRESETS.includes(value.trim());
}

function isSingleEmoji(value) {
    if (typeof value !== 'string') return false;
    const trimmed = value.trim();
    if (!trimmed || trimmed.length > 64) return false;
    if (/[\s\u0000-\u001F\u007F]/.test(trimmed)) return false;

    let segments;
    if (graphemeSegmenter) {
        segments = [...graphemeSegmenter.segment(trimmed)].map((s) => s.segment);
    } else {
        segments = Array.from(trimmed);
    }

    if (segments.length !== 1) return false;
    return /\p{Extended_Pictographic}/u.test(segments[0]);
}

function isValidHttpsImageUrl(value) {
    if (typeof value !== 'string') return false;
    const trimmed = value.trim();
    if (!trimmed || trimmed.length > MAX_AVATAR_LENGTH) return false;
    if (/[\s\u0000-\u001F\u007F]/.test(trimmed)) return false;

    try {
        const parsed = new URL(trimmed);
        return parsed.protocol === 'https:' && Boolean(parsed.hostname);
    } catch (_err) {
        return false;
    }
}

function validateAvatarValue(value) {
    if (typeof value !== 'string') {
        return {
            valid: false,
            value: null,
            kind: null,
            error: 'Avatar must be a string.',
        };
    }

    const trimmed = value.trim();
    if (!trimmed) {
        return {
            valid: false,
            value: null,
            kind: null,
            error: 'Avatar cannot be empty.',
        };
    }

    if (trimmed.length > MAX_AVATAR_LENGTH) {
        return {
            valid: false,
            value: null,
            kind: null,
            error: `Avatar must be at most ${MAX_AVATAR_LENGTH} characters.`,
        };
    }

    if (isPresetAvatar(trimmed)) {
        return { valid: true, value: trimmed, kind: 'preset', error: null };
    }
    if (isSingleEmoji(trimmed)) {
        return { valid: true, value: trimmed, kind: 'emoji', error: null };
    }
    if (isValidHttpsImageUrl(trimmed)) {
        return { valid: true, value: trimmed, kind: 'url', error: null };
    }

    return {
        valid: false,
        value: null,
        kind: null,
        error: 'Avatar must be a valid preset ID, a single emoji, or an https:// image URL.',
    };
}

function createHttpError(message, statusCode, code) {
    const err = new Error(message);
    err.statusCode = statusCode;
    if (code) err.code = code;
    return err;
}

function parseImageDataUrl(imageDataUrl) {
    if (typeof imageDataUrl !== 'string' || !imageDataUrl.trim()) {
        throw createHttpError('imageDataUrl is required.', 400, 'INVALID_IMAGE_DATA_URL');
    }

    const trimmed = imageDataUrl.trim();
    const match = /^data:([^;,]+);base64,([A-Za-z0-9+/=]+)$/.exec(trimmed);
    if (!match) {
        throw createHttpError(
            'Invalid image data URL. Expected base64-encoded PNG, JPEG, WebP, or GIF.',
            400,
            'INVALID_IMAGE_DATA_URL'
        );
    }

    const mimeType = match[1].toLowerCase();
    if (!ALLOWED_IMAGE_MIMES.has(mimeType)) {
        throw createHttpError(
            'Unsupported image MIME type. Allowed: image/png, image/jpeg, image/webp, image/gif.',
            400,
            'UNSUPPORTED_IMAGE_MIME'
        );
    }

    const base64Payload = match[2];
    const buffer = Buffer.from(base64Payload, 'base64');
    if (!buffer || buffer.length === 0) {
        throw createHttpError('Image data is empty.', 400, 'INVALID_IMAGE_DATA_URL');
    }
    if (buffer.length > MAX_AVATAR_BYTES) {
        throw createHttpError(
            'Avatar image exceeds maximum size of 2 MB.',
            400,
            'IMAGE_TOO_LARGE'
        );
    }

    return {
        dataUrl: trimmed,
        mimeType,
        byteLength: buffer.length,
    };
}

async function uploadAvatarToCloudinary(imageDataUrl) {
    const cloudName = String(process.env.CLOUDINARY_CLOUD_NAME || '').trim();
    const apiKey = String(process.env.CLOUDINARY_API_KEY || '').trim();
    const apiSecret = String(process.env.CLOUDINARY_API_SECRET || '').trim();

    if (!cloudName || !apiKey || !apiSecret) {
        throw createHttpError(
            'Cloudinary upload is not configured. Please set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET in .env.',
            503,
            'CLOUDINARY_NOT_CONFIGURED'
        );
    }

    const parsed = parseImageDataUrl(imageDataUrl);
    const folder =
        String(process.env.CLOUDINARY_FOLDER || 'code-quest/avatars').trim() ||
        'code-quest/avatars';
    const uploadPreset = String(process.env.CLOUDINARY_UPLOAD_PRESET || '').trim();
    const timestamp = Math.floor(Date.now() / 1000);

    const signParams = {
        folder,
        timestamp,
        ...(uploadPreset ? { upload_preset: uploadPreset } : {}),
    };

    const canonical = Object.keys(signParams)
        .sort()
        .map((key) => `${key}=${signParams[key]}`)
        .join('&');
    const signature = crypto
        .createHash('sha1')
        .update(`${canonical}${apiSecret}`)
        .digest('hex');

    const uploadUrl = `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/image/upload`;
    const response = await axios.post(
        uploadUrl,
        {
            file: parsed.dataUrl,
            api_key: apiKey,
            signature,
            ...signParams,
        },
        {
            timeout: 15000,
        }
    );

    const data = response && response.data;
    if (!data || !data.secure_url || !isValidHttpsImageUrl(data.secure_url)) {
        throw createHttpError(
            'Cloudinary did not return a valid secure_url.',
            502,
            'CLOUDINARY_UPLOAD_FAILED'
        );
    }

    return {
        secureUrl: data.secure_url,
        publicId: data.public_id || null,
        bytes: parsed.byteLength,
        mimeType: parsed.mimeType,
    };
}

module.exports = {
    AVATAR_PRESETS,
    MAX_AVATAR_LENGTH,
    MAX_AVATAR_BYTES,
    ALLOWED_IMAGE_MIMES,
    isPresetAvatar,
    isSingleEmoji,
    isValidHttpsImageUrl,
    validateAvatarValue,
    parseImageDataUrl,
    uploadAvatarToCloudinary,
};
