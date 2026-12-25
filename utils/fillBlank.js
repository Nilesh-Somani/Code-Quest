function getBlankLength(blankAnswer) {
    return Math.max(1, String(blankAnswer ?? '').trim().length);
}

function getBlankMarker(blankAnswer) {
    return '_'.repeat(getBlankLength(blankAnswer));
}

function hasBlankMarker(text, blankAnswer) {
    const str = typeof text === 'string' ? text : String(text ?? '');
    if (!str) return false;

    const trimmed = String(blankAnswer ?? '').trim();
    if (trimmed.length > 0) {
        const len = trimmed.length;
        if (len === 1) {
            return (
                /(?<![a-zA-Z0-9_])_(?![a-zA-Z0-9_])|(?<![a-zA-Z0-9_])_(?=[a-zA-Z0-9])|(?<=[a-zA-Z0-9])_(?![a-zA-Z0-9_])/.test(
                    str
                ) ||
                /(?<!_)_{3,}(?!_)/.test(str) ||
                /\[blank\]/i.test(str)
            );
        }
        const exactRe = new RegExp(`(?<!_)_{${len}}(?!_)`);
        return (
            exactRe.test(str) ||
            /(?<!_)_{3,}(?!_)/.test(str) ||
            /\[blank\]/i.test(str)
        );
    }

    return (
        /\[blank\]/i.test(str) ||
        /(?<!_)_{3,}(?!_)/.test(str) ||
        /(?<![a-zA-Z0-9_])_(?![a-zA-Z0-9_])/.test(str)
    );
}

function normalizeBlankMarker(text, blankAnswer) {
    if (typeof text !== 'string') return text;

    const trimmed = String(blankAnswer ?? '').trim();
    const targetMarker = trimmed ? getBlankMarker(trimmed) : '___';

    let out = text.replace(/\[blank\]/gi, targetMarker);
    out = out.replace(/(?<![a-zA-Z0-9_])_{2,}(?![a-zA-Z0-9_])/g, targetMarker);
    out = out.replace(/(?<!_)_{3,}(?!_)/g, targetMarker);
    return out;
}

module.exports = {
    getBlankLength,
    getBlankMarker,
    hasBlankMarker,
    normalizeBlankMarker,
};
