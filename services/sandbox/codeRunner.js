const crypto = require('crypto');
const { Worker } = require('worker_threads');
const { execFile } = require('child_process');
const axios = require('axios');
const {
    scanCode,
    tokenizeSql,
    stripSqlCommentsAndStrings,
    findForbiddenSqlTokenReason,
} = require('./threatScanner');

const MAX_STDOUT_BYTES = 4096;
const MAX_TIME_LIMIT_MS = 5000;
const HARD_KILL_TIMEOUT_MS = 5500;
const MAX_SQL_ROWS = 500;
const PISTON_MEMORY_LIMIT_BYTES = 134217728;
const VALID_IDENTIFIER_RE = /^[a-zA-Z_$][a-zA-Z0-9_$]*$/;

function deepEqual(a, b) {
    if (Object.is(a, b)) return true;
    if (a === null || b === null || typeof a !== typeof b) return false;

    if (Array.isArray(a) || Array.isArray(b)) {
        if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
            return false;
        }
        for (let i = 0; i < a.length; i += 1) {
            if (!deepEqual(a[i], b[i])) return false;
        }
        return true;
    }

    if (typeof a === 'object') {
        const keysA = Object.keys(a);
        const keysB = Object.keys(b);
        if (keysA.length !== keysB.length) return false;
        for (const key of keysA) {
            if (!Object.prototype.hasOwnProperty.call(b, key)) return false;
            if (!deepEqual(a[key], b[key])) return false;
        }
        return true;
    }

    return false;
}

function formatTestResult(tc, index, { passed, actual, error }, maskHidden) {
    const isHidden = Boolean(tc && tc.isHidden);
    const entry = {
        index,
        description: (tc && tc.description) || `Test Case ${index + 1}`,
        isHidden,
        passed: Boolean(passed),
    };

    if (error) {
        entry.error = String(error);
    }

    if (!(isHidden && maskHidden)) {
        entry.input = Array.isArray(tc && tc.input) ? tc.input : [];
        entry.expected = tc ? tc.expected : undefined;
        entry.actual = actual;
    }

    return entry;
}

function summarizeResults(
    rawResults,
    testCases,
    { ok = true, stdout = '', durationMs = 0, error = null, maskHidden = false, equalityFn = deepEqual } = {}
) {
    const results = testCases.map((tc, idx) => {
        const item = rawResults[idx] || { actual: undefined, error: 'Missing test result' };
        const passed = !item.error && equalityFn(item.actual, tc.expected);
        return formatTestResult(tc, idx, { passed, actual: item.actual, error: item.error }, maskHidden);
    });

    const passedCount = results.filter((r) => r.passed).length;
    const totalCount = testCases.length;

    return {
        ok: Boolean(ok),
        blocked: false,
        blockedReason: null,
        ...(error ? { error } : {}),
        passedCount,
        totalCount,
        allPassed: Boolean(ok) && totalCount > 0 && passedCount === totalCount,
        results,
        stdout: String(stdout || '').slice(0, MAX_STDOUT_BYTES),
        durationMs,
    };
}

/**
 * Mask string literals, template literals, comments, and regex literals so TS type
 * stripping does not touch their contents.
 */
function maskJsNonCodeTokens(code) {
    const src = String(code || '');
    const placeholders = [];
    const out = [];
    let i = 0;
    let prevTokenType = 'start';

    const regexAllowedAfter = new Set([
        'start',
        'open_paren',
        'open_bracket',
        'open_brace',
        'comma',
        'semi',
        'colon',
        'assign',
        'question',
        'op',
        'keyword',
    ]);
    const regexPrefixKeywords = new Set([
        'return',
        'case',
        'throw',
        'typeof',
        'void',
        'delete',
        'await',
        'yield',
        'in',
        'instanceof',
        'new',
        'else',
        'do',
    ]);

    function pushMask(raw) {
        const idx = placeholders.length;
        placeholders.push(raw);
        out.push(`__STR_MASK_${idx}__`);
    }

    while (i < src.length) {
        const ch = src[i];

        if (/\s/.test(ch)) {
            out.push(ch);
            i += 1;
            continue;
        }

        if (ch === '/' && src[i + 1] === '/') {
            const nl = src.indexOf('\n', i + 2);
            const end = nl === -1 ? src.length : nl;
            pushMask(src.slice(i, end));
            i = end;
            continue;
        }

        if (ch === '/' && src[i + 1] === '*') {
            const closeIdx = src.indexOf('*/', i + 2);
            const end = closeIdx === -1 ? src.length : closeIdx + 2;
            pushMask(src.slice(i, end));
            i = end;
            continue;
        }

        if (ch === "'" || ch === '"' || ch === '`') {
            const quote = ch;
            let j = i + 1;
            while (j < src.length) {
                if (src[j] === '\\') {
                    j += 2;
                    continue;
                }
                if (src[j] === quote) {
                    j += 1;
                    break;
                }
                j += 1;
            }
            pushMask(src.slice(i, j));
            i = j;
            prevTokenType = 'literal';
            continue;
        }

        if (ch === '/' && regexAllowedAfter.has(prevTokenType)) {
            let j = i + 1;
            let inCharClass = false;
            while (j < src.length) {
                const rc = src[j];
                if (rc === '\\') {
                    j += 2;
                    continue;
                }
                if (rc === '[') inCharClass = true;
                else if (rc === ']') inCharClass = false;
                else if (rc === '/' && !inCharClass) {
                    j += 1;
                    while (j < src.length && /[a-z]/i.test(src[j])) j += 1;
                    break;
                } else if (rc === '\n') {
                    break;
                }
                j += 1;
            }
            pushMask(src.slice(i, j));
            i = j;
            prevTokenType = 'literal';
            continue;
        }

        if (/[A-Za-z_$]/.test(ch)) {
            let j = i + 1;
            while (j < src.length && /[A-Za-z0-9_$]/.test(src[j])) j += 1;
            const word = src.slice(i, j);
            out.push(word);
            prevTokenType = regexPrefixKeywords.has(word) ? 'keyword' : 'ident';
            i = j;
            continue;
        }

        if (/[0-9]/.test(ch)) {
            let j = i + 1;
            while (j < src.length && /[0-9a-fA-FxXbBoO._n]/.test(src[j])) j += 1;
            out.push(src.slice(i, j));
            prevTokenType = 'literal';
            i = j;
            continue;
        }

        out.push(ch);
        if (ch === '(') prevTokenType = 'open_paren';
        else if (ch === '[') prevTokenType = 'open_bracket';
        else if (ch === '{') prevTokenType = 'open_brace';
        else if (ch === ')') prevTokenType = 'close_paren';
        else if (ch === ']') prevTokenType = 'close_bracket';
        else if (ch === '}') prevTokenType = 'close_brace';
        else if (ch === ',') prevTokenType = 'comma';
        else if (ch === ';') prevTokenType = 'semi';
        else if (ch === ':') prevTokenType = 'colon';
        else if (ch === '=') prevTokenType = 'assign';
        else if (ch === '?') prevTokenType = 'question';
        else prevTokenType = 'op';
        i += 1;
    }

    return { masked: out.join(''), placeholders };
}

function findMatchingDelimiter(str, openIdx, openCh, closeCh) {
    let depth = 0;
    for (let i = openIdx; i < str.length; i += 1) {
        const ch = str[i];
        if (ch === openCh) depth += 1;
        else if (ch === closeCh) {
            depth -= 1;
            if (depth === 0) return i;
        }
    }
    return -1;
}

function findMatchingAngle(str, openIdx) {
    let depth = 0;
    for (let i = openIdx; i < str.length; i += 1) {
        const ch = str[i];
        if (ch === '=' && str[i + 1] === '>') {
            i += 1;
            continue;
        }
        if (ch === '<') depth += 1;
        else if (ch === '>') {
            depth -= 1;
            if (depth === 0) return i;
        } else if (ch === '{') {
            const close = findMatchingDelimiter(str, i, '{', '}');
            if (close === -1) return -1;
            i = close;
        } else if (ch === '(') {
            const close = findMatchingDelimiter(str, i, '(', ')');
            if (close === -1) return -1;
            i = close;
        } else if (ch === '[') {
            const close = findMatchingDelimiter(str, i, '[', ']');
            if (close === -1) return -1;
            i = close;
        } else if (ch === ';') {
            return -1;
        }
    }
    return -1;
}

function stripInterfaceAndTypeDecls(src) {
    let out = '';
    let i = 0;
    const declRe = /(?:^|[;\n}])\s*(?:export\s+)?(interface|type)\s+[A-Za-z_$][\w$]*/g;

    while (i < src.length) {
        declRe.lastIndex = i;
        const match = declRe.exec(src);
        if (!match) {
            out += src.slice(i);
            break;
        }

        const fullStart = match.index;
        const leadingChar = src[fullStart];
        const keepOffset = leadingChar === ';' || leadingChar === '\n' || leadingChar === '}' ? 1 : 0;
        const declStart = fullStart + keepOffset;
        const kind = match[1];
        let cursor = match.index + match[0].length;

        while (cursor < src.length && /\s/.test(src[cursor])) cursor += 1;
        if (src[cursor] === '<') {
            const endAngle = findMatchingAngle(src, cursor);
            if (endAngle === -1) {
                out += src.slice(i, cursor + 1);
                i = cursor + 1;
                continue;
            }
            cursor = endAngle + 1;
        }

        if (kind === 'interface') {
            const braceIdx = src.indexOf('{', cursor);
            if (braceIdx === -1) {
                out += src.slice(i, cursor);
                i = cursor;
                continue;
            }
            const headerBetween = src.slice(cursor, braceIdx);
            if (/;/.test(headerBetween)) {
                out += src.slice(i, cursor);
                i = cursor;
                continue;
            }
            const closeBrace = findMatchingDelimiter(src, braceIdx, '{', '}');
            if (closeBrace === -1) {
                out += src.slice(i, braceIdx + 1);
                i = braceIdx + 1;
                continue;
            }
            out += src.slice(i, declStart);
            i = closeBrace + 1;
            continue;
        }

        // kind === 'type'
        while (cursor < src.length && /\s/.test(src[cursor])) cursor += 1;
        if (src[cursor] !== '=') {
            out += src.slice(i, cursor);
            i = cursor;
            continue;
        }
        cursor += 1;
        let depthBrace = 0;
        let depthParen = 0;
        let depthBracket = 0;
        let depthAngle = 0;
        let endIdx = -1;
        for (let j = cursor; j < src.length; j += 1) {
            const ch = src[j];
            if (ch === '=' && src[j + 1] === '>') {
                j += 1;
                continue;
            }
            if (ch === '{') depthBrace += 1;
            else if (ch === '}') depthBrace = Math.max(0, depthBrace - 1);
            else if (ch === '(') depthParen += 1;
            else if (ch === ')') depthParen = Math.max(0, depthParen - 1);
            else if (ch === '[') depthBracket += 1;
            else if (ch === ']') depthBracket = Math.max(0, depthBracket - 1);
            else if (ch === '<') depthAngle += 1;
            else if (ch === '>') depthAngle = Math.max(0, depthAngle - 1);
            else if (
                ch === ';' &&
                depthBrace === 0 &&
                depthParen === 0 &&
                depthBracket === 0 &&
                depthAngle === 0
            ) {
                endIdx = j + 1;
                break;
            }
        }
        if (endIdx === -1) {
            out += src.slice(i, cursor);
            i = cursor;
            continue;
        }
        out += src.slice(i, declStart);
        i = endIdx;
    }

    return out;
}

function stripGenericTypeParams(src) {
    let out = src;
    // Strip declaration generics: function fn<T>(...), class Foo<T>, new Map<K, V>(...)
    const declGenericRe = /(\b(?:function\s+[A-Za-z_$][\w$]*|function|class\s+[A-Za-z_$][\w$]*|new\s+[A-Za-z_$][\w$.]*)\s*)<[^>]*>/;
    let guard = 0;
    while (guard < 100) {
        guard += 1;
        const m = /(\b(?:function(?:\s+[A-Za-z_$][\w$]*)?|class\s+[A-Za-z_$][\w$]*|new\s+[A-Za-z_$][\w$.]*)\s*)</g;
        let match;
        let changed = false;
        let nextOut = '';
        let lastIdx = 0;
        while ((match = m.exec(out)) !== null) {
            const angleStart = match.index + match[0].length - 1;
            const angleEnd = findMatchingAngle(out, angleStart);
            if (angleEnd !== -1) {
                nextOut += out.slice(lastIdx, angleStart);
                lastIdx = angleEnd + 1;
                m.lastIndex = angleEnd + 1;
                changed = true;
            }
        }
        if (!changed) break;
        nextOut += out.slice(lastIdx);
        out = nextOut;
    }
    void declGenericRe;

    // Strip arrow function generics: const f = <T,>(x: T) => ...
    let arrowOut = '';
    let i = 0;
    while (i < out.length) {
        const ch = out[i];
        if (ch === '<') {
            const prevSlice = out.slice(0, i).trimEnd();
            const prevChar = prevSlice ? prevSlice[prevSlice.length - 1] : '';
            const allowedBefore =
                !prevChar || prevChar === '=' || prevChar === '(' || prevChar === ',' || prevChar === ':' || prevChar === ';';
            if (allowedBefore) {
                const angleEnd = findMatchingAngle(out, i);
                if (angleEnd !== -1) {
                    const inside = out.slice(i + 1, angleEnd).trim();
                    const after = out.slice(angleEnd + 1).trimStart();
                    if (
                        inside &&
                        /^[A-Za-z_$]/.test(inside) &&
                        after.startsWith('(')
                    ) {
                        const parenStart = out.indexOf('(', angleEnd + 1);
                        const parenEnd = findMatchingDelimiter(out, parenStart, '(', ')');
                        if (parenEnd !== -1) {
                            const postParen = out.slice(parenEnd + 1).trimStart();
                            if (postParen.startsWith('=>') || postParen.startsWith(':')) {
                                arrowOut += out.slice(0, 0); // keep going, skip <...>
                                i = angleEnd + 1;
                                continue;
                            }
                        }
                    }
                }
            }
        }
        arrowOut += ch;
        i += 1;
    }

    return arrowOut;
}

function splitTopLevelParams(paramsStr) {
    const parts = [];
    let current = '';
    let dParen = 0;
    let dBrace = 0;
    let dBracket = 0;
    let dAngle = 0;

    for (let i = 0; i < paramsStr.length; i += 1) {
        const ch = paramsStr[i];
        if (ch === '=' && paramsStr[i + 1] === '>') {
            current += '=>';
            i += 1;
            continue;
        }
        if (ch === '(') dParen += 1;
        else if (ch === ')') dParen = Math.max(0, dParen - 1);
        else if (ch === '{') dBrace += 1;
        else if (ch === '}') dBrace = Math.max(0, dBrace - 1);
        else if (ch === '[') dBracket += 1;
        else if (ch === ']') dBracket = Math.max(0, dBracket - 1);
        else if (ch === '<') dAngle += 1;
        else if (ch === '>') dAngle = Math.max(0, dAngle - 1);

        if (
            ch === ',' &&
            dParen === 0 &&
            dBrace === 0 &&
            dBracket === 0 &&
            dAngle === 0
        ) {
            parts.push(current);
            current = '';
        } else {
            current += ch;
        }
    }
    if (current || parts.length > 0) parts.push(current);
    return parts;
}

function stripSingleParamType(param) {
    const trimmed = param.trim();
    if (!trimmed) return param;

    let dParen = 0;
    let dBrace = 0;
    let dBracket = 0;
    let dAngle = 0;
    let colonIdx = -1;
    let eqIdx = -1;

    for (let i = 0; i < param.length; i += 1) {
        const ch = param[i];
        if (ch === '=' && param[i + 1] === '>') {
            i += 1;
            continue;
        }
        if (ch === '(') dParen += 1;
        else if (ch === ')') dParen = Math.max(0, dParen - 1);
        else if (ch === '{') dBrace += 1;
        else if (ch === '}') dBrace = Math.max(0, dBrace - 1);
        else if (ch === '[') dBracket += 1;
        else if (ch === ']') dBracket = Math.max(0, dBracket - 1);
        else if (ch === '<') dAngle += 1;
        else if (ch === '>') dAngle = Math.max(0, dAngle - 1);
        else if (dParen === 0 && dBrace === 0 && dBracket === 0 && dAngle === 0) {
            if (ch === ':' && colonIdx === -1) {
                colonIdx = i;
            } else if (ch === '=') {
                eqIdx = i;
                break;
            }
        }
    }

    if (colonIdx === -1) return param;
    let namePart = param.slice(0, colonIdx);
    const cleanedTarget = namePart.replace(/\?\s*$/, '').trim();
    const isValidParamTarget = /^(?:\.\.\.\s*)?(?:[A-Za-z_$][\w$]*|\{[\s\S]*\}|\[[\s\S]*\])$/.test(
        cleanedTarget
    );
    if (!isValidParamTarget) return param;
    namePart = namePart.replace(/\?\s*$/, '');
    const defaultPart = eqIdx !== -1 ? ` ${param.slice(eqIdx).trimStart()}` : '';
    return `${namePart.trimEnd()}${defaultPart}`;
}

function skipReturnTypeSpan(src, colonIdx) {
    let i = colonIdx + 1;
    let dParen = 0;
    let dBrace = 0;
    let dBracket = 0;
    let dAngle = 0;

    while (i < src.length) {
        const ch = src[i];
        if (ch === '=' && src[i + 1] === '>') {
            if (dParen === 0 && dBrace === 0 && dBracket === 0 && dAngle === 0) {
                return i;
            }
            i += 2;
            continue;
        }
        if (ch === '(') dParen += 1;
        else if (ch === ')') dParen = Math.max(0, dParen - 1);
        else if (ch === '[') dBracket += 1;
        else if (ch === ']') dBracket = Math.max(0, dBracket - 1);
        else if (ch === '<') dAngle += 1;
        else if (ch === '>') dAngle = Math.max(0, dAngle - 1);
        else if (ch === '{') {
            if (dParen === 0 && dBrace === 0 && dBracket === 0 && dAngle === 0) {
                // Could be object return type `{ a: number }` followed by `{` or `=>`, OR function body `{`
                const close = findMatchingDelimiter(src, i, '{', '}');
                if (close !== -1) {
                    const afterObj = src.slice(close + 1).trimStart();
                    if (afterObj.startsWith('{') || afterObj.startsWith('=>') || afterObj.startsWith('[')) {
                        i = close + 1;
                        continue;
                    }
                }
                return i;
            }
            dBrace += 1;
        } else if (ch === '}') {
            dBrace = Math.max(0, dBrace - 1);
        } else if (
            (ch === ';' || ch === '\n') &&
            dParen === 0 &&
            dBrace === 0 &&
            dBracket === 0 &&
            dAngle === 0
        ) {
            return -1;
        }
        i += 1;
    }
    return -1;
}

function stripFunctionParamAndReturnTypes(src) {
    let out = '';
    let i = 0;
    while (i < src.length) {
        if (src[i] === '(') {
            const closeIdx = findMatchingDelimiter(src, i, '(', ')');
            if (closeIdx !== -1) {
                const before = src.slice(0, i).trimEnd();
                const prevWordMatch = before.match(/([A-Za-z_$][\w$]*)$/);
                const prevWord = prevWordMatch ? prevWordMatch[1] : '';
                const nonFnKeywords = new Set([
                    'if', 'for', 'while', 'switch', 'catch', 'with',
                    'return', 'throw', 'typeof', 'void', 'delete', 'await', 'yield', 'new',
                ]);
                const isFnPrefix =
                    !nonFnKeywords.has(prevWord) &&
                    (/\bfunction(?:\s+[A-Za-z_$][\w$]*)?$/.test(before) ||
                        /(?:^|[;{}\n])\s*(?:async\s+)?[A-Za-z_$][\w$]*$/.test(before));
                let afterCursor = closeIdx + 1;
                while (afterCursor < src.length && /\s/.test(src[afterCursor])) afterCursor += 1;

                let retEnd = -1;
                if (src[afterCursor] === ':') {
                    retEnd = skipReturnTypeSpan(src, afterCursor);
                }
                const isArrow = src.slice(afterCursor, afterCursor + 2) === '=>';
                const isFnBody = src[afterCursor] === '{' && isFnPrefix;

                if (retEnd !== -1 || isArrow || isFnBody) {
                    const inner = src.slice(i + 1, closeIdx);
                    const cleanedInner = inner.trim()
                        ? splitTopLevelParams(inner).map(stripSingleParamType).join(',')
                        : inner;
                    out += `(${cleanedInner})`;
                    if (retEnd !== -1) {
                        out += ' ';
                        i = retEnd;
                    } else {
                        i = closeIdx + 1;
                    }
                    continue;
                }
            }
        }
        out += src[i];
        i += 1;
    }
    return out;
}

function stripTypeExpressionEnd(src, startIdx) {
    let i = startIdx;
    while (i < src.length && /\s/.test(src[i])) i += 1;
    if (i >= src.length) return -1;

    let dParen = 0;
    let dBrace = 0;
    let dBracket = 0;
    let dAngle = 0;

    while (i < src.length) {
        const ch = src[i];
        if (ch === '=' && src[i + 1] === '>') {
            i += 2;
            continue;
        }
        if (ch === '(') dParen += 1;
        else if (ch === ')') {
            if (dParen === 0 && dBrace === 0 && dBracket === 0 && dAngle === 0) return i;
            dParen -= 1;
        } else if (ch === '{') dBrace += 1;
        else if (ch === '}') {
            if (dParen === 0 && dBrace === 0 && dBracket === 0 && dAngle === 0) return i;
            dBrace -= 1;
        } else if (ch === '[') dBracket += 1;
        else if (ch === ']') {
            if (dParen === 0 && dBrace === 0 && dBracket === 0 && dAngle === 0) return i;
            dBracket -= 1;
        } else if (ch === '<') {
            // Only treat `<` as generic angle bracket when immediately following an identifier or `]`
            const prev = src[i - 1] || '';
            if (/[A-Za-z0-9_$\]]/.test(prev)) {
                dAngle += 1;
            } else if (dParen === 0 && dBrace === 0 && dBracket === 0 && dAngle === 0) {
                return i;
            }
        } else if (ch === '>') {
            if (dAngle > 0) dAngle -= 1;
            else if (dParen === 0 && dBrace === 0 && dBracket === 0) return i;
        } else if (dParen === 0 && dBrace === 0 && dBracket === 0 && dAngle === 0) {
            if (
                ch === ',' ||
                ch === ';' ||
                ch === '=' ||
                ch === '?' ||
                ch === ':' ||
                ch === '+' ||
                ch === '-' ||
                ch === '*' ||
                ch === '/' ||
                ch === '%' ||
                ch === '!' ||
                ch === '\n'
            ) {
                return i;
            }
            if ((ch === '&' || ch === '|') && src[i + 1] === ch) {
                return i;
            }
            if (
                (i === 0 || !/[A-Za-z0-9_$]/.test(src[i - 1])) &&
                src.slice(i, i + 3).match(/^as\b/)
            ) {
                i += 2;
                continue;
            }
        }
        i += 1;
    }
    return i;
}

function stripAsTypeAssertions(src) {
    let out = '';
    let i = 0;
    const asRe = /\bas\b/g;

    while (i < src.length) {
        asRe.lastIndex = i;
        const match = asRe.exec(src);
        if (!match) {
            out += src.slice(i);
            break;
        }

        const asIdx = match.index;
        const before = src.slice(0, asIdx).trimEnd();
        const prevChar = before ? before[before.length - 1] : '';
        const afterStart = asIdx + 2;
        const afterSlice = src.slice(afterStart);
        const wsMatch = afterSlice.match(/^\s+/);
        if (!wsMatch || !/[A-Za-z0-9_$)\]]/.test(prevChar)) {
            out += src.slice(i, afterStart);
            i = afterStart;
            continue;
        }

        const typeStart = afterStart + wsMatch[0].length;
        const firstTypeCh = src[typeStart] || '';
        if (!/[A-Za-z_$({[]/.test(firstTypeCh)) {
            out += src.slice(i, afterStart);
            i = afterStart;
            continue;
        }

        const typeEnd = stripTypeExpressionEnd(src, typeStart);
        if (typeEnd === -1 || typeEnd <= typeStart) {
            out += src.slice(i, afterStart);
            i = afterStart;
            continue;
        }

        out += src.slice(i, asIdx).replace(/[ \t]+$/, '');
        i = typeEnd;
    }

    return out;
}

function stripVariableTypeAnnotations(src) {
    let out = '';
    let i = 0;
    const varRe = /\b(const|let|var)\s+([A-Za-z_$][\w$]*|\{[^}]+\}|\[[^\]]+\])\s*:/g;

    while (i < src.length) {
        varRe.lastIndex = i;
        const match = varRe.exec(src);
        if (!match) {
            out += src.slice(i);
            break;
        }

        const colonIdx = match.index + match[0].length - 1;
        let dParen = 0;
        let dBrace = 0;
        let dBracket = 0;
        let dAngle = 0;
        let stopIdx = -1;

        for (let j = colonIdx + 1; j < src.length; j += 1) {
            const ch = src[j];
            if (ch === '=' && src[j + 1] === '>') {
                j += 1;
                continue;
            }
            if (ch === '(') dParen += 1;
            else if (ch === ')') dParen = Math.max(0, dParen - 1);
            else if (ch === '{') dBrace += 1;
            else if (ch === '}') dBrace = Math.max(0, dBrace - 1);
            else if (ch === '[') dBracket += 1;
            else if (ch === ']') dBracket = Math.max(0, dBracket - 1);
            else if (ch === '<') dAngle += 1;
            else if (ch === '>') dAngle = Math.max(0, dAngle - 1);
            else if (dParen === 0 && dBrace === 0 && dBracket === 0 && dAngle === 0) {
                if (ch === '=' || ch === ';') {
                    stopIdx = j;
                    break;
                }
            }
        }

        if (stopIdx === -1) {
            out += src.slice(i, colonIdx + 1);
            i = colonIdx + 1;
            continue;
        }

        out += src.slice(i, colonIdx).trimEnd() + ' ';
        i = stopIdx;
    }

    return out;
}

/**
 * Strip TypeScript interfaces, type aliases, generics, parameter/return/variable
 * type annotations, and `as Type` assertions without corrupting string literals,
 * regex literals, comments, ternaries, or object literals.
 */
function stripSimpleTypeScript(code) {
    const { masked, placeholders } = maskJsNonCodeTokens(code);

    let transformed = stripInterfaceAndTypeDecls(masked);
    transformed = stripGenericTypeParams(transformed);
    transformed = stripFunctionParamAndReturnTypes(transformed);
    transformed = stripVariableTypeAnnotations(transformed);
    transformed = stripAsTypeAssertions(transformed);

    return transformed.replace(/__STR_MASK_(\d+)__/g, (_m, idx) => placeholders[Number(idx)]);
}

const JS_WORKER_SCRIPT = `
const vm = require('vm');
const { parentPort, workerData } = require('worker_threads');

const { code, functionName, testCases, timeoutMs, maxStdoutBytes } = workerData;
let stdoutBuf = '';

const GUEST_BOOTSTRAP = \`
(function(maxBytes) {
    var stdout = [];
    var stdoutBytes = 0;
    var _isFinite = Number.isFinite;
    var _isArray = Array.isArray;
    var _keys = Object.keys;
    var _Set = Set;
    var _Error = Error;
    var _stringify = JSON.stringify;

    function assertFiniteNumbers(val, seen) {
        if (typeof val === 'number') {
            if (!_isFinite(val)) {
                throw new _Error('Invalid return value (NaN/Infinity not allowed): ' + String(val));
            }
            return;
        }
        if (val && typeof val === 'object') {
            if (!seen) seen = new _Set();
            if (seen.has(val)) {
                throw new _Error('Circular reference in return value');
            }
            seen.add(val);
            if (_isArray(val)) {
                for (var i = 0; i < val.length; i += 1) {
                    assertFiniteNumbers(val[i], seen);
                }
            } else {
                var keys = _keys(val);
                for (var k = 0; k < keys.length; k += 1) {
                    assertFiniteNumbers(val[keys[k]], seen);
                }
            }
            seen.delete(val);
        }
    }

    function appendLog() {
        if (stdoutBytes >= maxBytes) return;
        var parts = [];
        for (var i = 0; i < arguments.length; i += 1) {
            var arg = arguments[i];
            if (typeof arg === 'string') {
                parts.push(arg);
            } else {
                try {
                    parts.push(_stringify(arg));
                } catch (_e) {
                    parts.push(String(arg));
                }
            }
        }
        var line = parts.join(' ') + String.fromCharCode(10);
        var chunk = line.slice(0, maxBytes - stdoutBytes);
        stdout.push(chunk);
        stdoutBytes += chunk.length;
    }
    Object.defineProperty(globalThis, '__cqStdout', {
        value: stdout,
        writable: false,
        enumerable: false,
        configurable: false
    });
    Object.defineProperty(globalThis, '__cqJsonStringify', {
        value: _stringify,
        writable: false,
        enumerable: false,
        configurable: false
    });
    Object.defineProperty(globalThis, '__cqSerializeResult', {
        value: function(val) {
            assertFiniteNumbers(val);
            return _stringify({ value: val });
        },
        writable: false,
        enumerable: false,
        configurable: false
    });
    Object.defineProperty(globalThis, '__cqJsonParse', {
        value: JSON.parse,
        writable: false,
        enumerable: false,
        configurable: false
    });
    globalThis.console = Object.freeze({
        log: function() { appendLog.apply(null, arguments); },
        info: function() { appendLog.apply(null, arguments); },
        warn: function() { appendLog.apply(null, arguments); },
        error: function() { appendLog.apply(null, arguments); }
    });
})(\${Number(maxStdoutBytes) || 4096});
\`;

function createFreshContext() {
    const sandbox = Object.create(null);
    const context = vm.createContext(sandbox, {
        codeGeneration: { strings: false, wasm: false },
    });
    vm.runInContext(GUEST_BOOTSTRAP, context, {
        timeout: timeoutMs,
        filename: 'bootstrap.js',
    });
    return context;
}

function collectGuestStdout(context) {
    if (stdoutBuf.length >= maxStdoutBytes) return;
    try {
        const chunk = vm.runInContext(
            'Array.isArray(globalThis.__cqStdout) ? globalThis.__cqStdout.join("") : ""',
            context,
            { timeout: 100 }
        );
        if (typeof chunk === 'string' && chunk.length > 0) {
            const remaining = maxStdoutBytes - stdoutBuf.length;
            stdoutBuf += chunk.slice(0, remaining);
        }
    } catch (_e) {
        // ignore stdout collection failure
    }
}

try {
    if (testCases.length === 0) {
        const context = createFreshContext();
        vm.runInContext(code, context, { timeout: timeoutMs, filename: 'solution.js' });
        const fnExists = vm.runInContext(
            'typeof ' + functionName + ' === "function"',
            context,
            { timeout: timeoutMs }
        );
        collectGuestStdout(context);
        if (!fnExists) {
            parentPort.postMessage({
                ok: false,
                error: 'Function "' + functionName + '" is not defined.',
                stdout: stdoutBuf,
                results: [],
            });
            process.exit(0);
        }
        parentPort.postMessage({ ok: true, stdout: stdoutBuf, results: [] });
        process.exit(0);
    }

    const results = [];
    for (let i = 0; i < testCases.length; i += 1) {
        const tc = testCases[i];
        const context = createFreshContext();
        vm.runInContext(code, context, { timeout: timeoutMs, filename: 'solution.js' });
        if (i === 0) {
            const fnExists = vm.runInContext(
                'typeof ' + functionName + ' === "function"',
                context,
                { timeout: timeoutMs }
            );
            if (!fnExists) {
                collectGuestStdout(context);
                parentPort.postMessage({
                    ok: false,
                    error: 'Function "' + functionName + '" is not defined.',
                    stdout: stdoutBuf,
                    results: [],
                });
                process.exit(0);
            }
        }
        try {
            const argsJson = JSON.stringify(Array.isArray(tc.input) ? tc.input : []);
            const callExpr =
                '__cqSerializeResult(' +
                functionName +
                '.apply(null, __cqJsonParse(' +
                JSON.stringify(argsJson) +
                ')))';
            const rawOut = vm.runInContext(callExpr, context, {
                timeout: timeoutMs,
                filename: 'harness.js',
            });
            collectGuestStdout(context);
            const parsed = rawOut ? JSON.parse(rawOut) : {};
            results.push({ actual: parsed.value, error: null });
        } catch (err) {
            if (err && (err.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT' || /timed out/i.test(err.message || ''))) {
                parentPort.postMessage({
                    ok: false,
                    error: 'Execution timed out (script limit exceeded).',
                    stdout: stdoutBuf,
                    results: [],
                });
                process.exit(0);
            }
            collectGuestStdout(context);
            results.push({
                actual: undefined,
                error: err && err.message ? err.message : 'Runtime error',
            });
        }
    }

    parentPort.postMessage({ ok: true, stdout: stdoutBuf, results });
} catch (err) {
    parentPort.postMessage({
        ok: false,
        error: err && err.message ? err.message : 'Execution error',
        stdout: stdoutBuf,
        results: [],
    });
}
`;

function runJavaScriptSandbox({ code, functionName, testCases, timeLimitMs, maskHidden }) {
    const startMs = Date.now();
    const timeoutMs = Math.max(100, Math.min(MAX_TIME_LIMIT_MS, Number(timeLimitMs) || 2000));
    const killTimeoutMs = timeoutMs + 500;
    const preparedCode = stripSimpleTypeScript(code);

    return new Promise((resolve) => {
        let settled = false;
        const worker = new Worker(JS_WORKER_SCRIPT, {
            eval: true,
            env: {},
            workerData: {
                code: preparedCode,
                functionName,
                testCases: testCases.map((tc) => ({ input: tc.input })),
                timeoutMs,
                maxStdoutBytes: MAX_STDOUT_BYTES,
            },
            resourceLimits: {
                maxOldGenerationSizeMb: 64,
                maxYoungGenerationSizeMb: 16,
            },
        });

        const finish = (payload) => {
            if (settled) return;
            settled = true;
            clearTimeout(killTimer);
            resolve(payload);
        };

        const killTimer = setTimeout(() => {
            worker.terminate().catch(() => {});
            finish({
                ok: false,
                blocked: false,
                blockedReason: null,
                error: 'Execution timed out (worker limit exceeded).',
                passedCount: 0,
                totalCount: testCases.length,
                allPassed: false,
                results: [],
                stdout: '',
                durationMs: Date.now() - startMs,
            });
        }, killTimeoutMs);

        worker.on('message', (msg) => {
            const durationMs = Date.now() - startMs;
            worker.terminate().catch(() => {});
            if (!msg || !msg.ok) {
                finish({
                    ok: false,
                    blocked: false,
                    blockedReason: null,
                    error: (msg && msg.error) || 'Execution failed.',
                    passedCount: 0,
                    totalCount: testCases.length,
                    allPassed: false,
                    results: [],
                    stdout: String((msg && msg.stdout) || '').slice(0, MAX_STDOUT_BYTES),
                    durationMs,
                });
                return;
            }
            finish(
                summarizeResults(msg.results || [], testCases, {
                    ok: true,
                    stdout: msg.stdout || '',
                    durationMs,
                    maskHidden,
                })
            );
        });

        worker.on('error', (err) => {
            const durationMs = Date.now() - startMs;
            worker.terminate().catch(() => {});
            finish({
                ok: false,
                blocked: false,
                blockedReason: null,
                error: err && err.message ? err.message : 'Worker execution error.',
                passedCount: 0,
                totalCount: testCases.length,
                allPassed: false,
                results: [],
                stdout: '',
                durationMs,
            });
        });

        worker.on('exit', (exitCode) => {
            if (!settled) {
                finish({
                    ok: false,
                    blocked: false,
                    blockedReason: null,
                    error: `Sandbox worker exited unexpectedly (code ${exitCode}).`,
                    passedCount: 0,
                    totalCount: testCases.length,
                    allPassed: false,
                    results: [],
                    stdout: '',
                    durationMs: Date.now() - startMs,
                });
            }
        });
    });
}

const PYTHON_HARNESS_SCRIPT = `
import ast
import json
import sys

try:
    sys.setrecursionlimit(500)
except Exception:
    pass

try:
    import resource
    _mem_limit = 256 * 1024 * 1024
    if hasattr(resource, 'RLIMIT_AS'):
        _soft, _hard = resource.getrlimit(resource.RLIMIT_AS)
        if _hard == resource.RLIM_INFINITY or _hard > _mem_limit:
            _new_hard = _hard if _hard != resource.RLIM_INFINITY else _mem_limit
            resource.setrlimit(resource.RLIMIT_AS, (_mem_limit, _new_hard))
except Exception:
    pass

FORBIDDEN_NAMES = {
    'eval', 'exec', 'compile', 'open', 'breakpoint', 'input',
    'globals', 'locals', 'vars', 'dir', '__import__',
    'getattr', 'setattr', 'delattr', 'memoryview'
}

FORBIDDEN_ATTRS = {
    'gi_frame', 'gi_code', 'cr_frame', 'cr_code', 'ag_frame', 'ag_code',
    'f_back', 'f_globals', 'f_locals', 'f_builtins', 'f_code',
    'tb_frame', 'func_globals', 'func_code',
    'format', 'format_map',
}

def validate_ast(tree):
    for node in ast.walk(tree):
        if isinstance(node, (ast.Import, ast.ImportFrom)):
            raise ValueError('Imports are not allowed in the Python sandbox.')
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute):
            if node.func.attr in ('format', 'format_map'):
                raise ValueError(f'Call to ".{node.func.attr}()" is forbidden in the Python sandbox.')
        if isinstance(node, ast.Attribute):
            if node.attr.startswith('_') or node.attr in FORBIDDEN_ATTRS:
                raise ValueError(f'Attribute access "{node.attr}" is forbidden.')
        if isinstance(node, ast.Name) and node.id in FORBIDDEN_NAMES:
            raise ValueError(f'Use of "{node.id}" is forbidden.')

def main():
    payload = json.loads(sys.stdin.read() or '{}')
    code = payload.get('code', '')
    fn_name = payload.get('functionName', '')
    tests = payload.get('testCases', [])
    stdout_chunks = []
    stdout_len = 0

    def safe_print(*args, sep=' ', end='\\n'):
        nonlocal stdout_len
        if stdout_len >= 4096:
            return
        text = sep.join(str(a) for a in args) + end
        chunk = text[: 4096 - stdout_len]
        stdout_chunks.append(chunk)
        stdout_len += len(chunk)

    safe_builtins = {
        'len': len, 'range': range, 'enumerate': enumerate, 'zip': zip,
        'map': map, 'filter': filter, 'sorted': sorted, 'reversed': reversed,
        'min': min, 'max': max, 'sum': sum, 'abs': abs, 'round': round,
        'pow': pow, 'divmod': divmod, 'any': any, 'all': all,
        'int': int, 'float': float, 'str': str, 'bool': bool,
        'list': list, 'dict': dict, 'set': set, 'tuple': tuple,
        'isinstance': isinstance, 'chr': chr, 'ord': ord,
        'print': safe_print,
        'ValueError': ValueError, 'TypeError': TypeError,
        'IndexError': IndexError, 'KeyError': KeyError,
        'ZeroDivisionError': ZeroDivisionError, 'Exception': Exception,
        'True': True, 'False': False, 'None': None,
    }

    try:
        tree = ast.parse(code, mode='exec')
        validate_ast(tree)
        ns = {'__builtins__': safe_builtins}
        exec(compile(tree, '<solution>', 'exec'), ns, ns)
    except Exception as exc:
        print(json.dumps({'ok': False, 'error': str(exc), 'stdout': ''.join(stdout_chunks), 'results': []}, allow_nan=False))
        return

    fn = ns.get(fn_name)
    if not callable(fn):
        print(json.dumps({'ok': False, 'error': f'Function "{fn_name}" is not defined.', 'stdout': ''.join(stdout_chunks), 'results': []}, allow_nan=False))
        return

    results = []
    for tc in tests:
        args = tc.get('input', [])
        if not isinstance(args, list):
            args = [args]
        try:
            actual = fn(*args)
        except Exception as exc:
            results.append({'actual': None, 'error': str(exc)})
            continue
        try:
            json.dumps(actual, allow_nan=False)
            results.append({'actual': actual, 'error': None})
        except ValueError as exc:
            results.append({'actual': None, 'error': f'Invalid return value (NaN/Infinity not allowed): {exc}'})
        except Exception as exc:
            results.append({'actual': None, 'error': str(exc)})

    try:
        out_json = json.dumps({'ok': True, 'stdout': ''.join(stdout_chunks), 'results': results}, allow_nan=False)
    except ValueError as exc:
        out_json = json.dumps({'ok': False, 'error': f'Serialization error: {exc}', 'stdout': ''.join(stdout_chunks), 'results': []}, allow_nan=False)
    print(out_json)

if __name__ == '__main__':
    main()
`;

function execPythonProcess(pythonBin, payloadJson, timeoutMs) {
    return new Promise((resolve, reject) => {
        const child = execFile(
            pythonBin,
            ['-I', '-c', PYTHON_HARNESS_SCRIPT],
            {
                env: {
                    PATH: process.env.PATH || '',
                    PYTHONIOENCODING: 'utf-8',
                },
                timeout: timeoutMs,
                maxBuffer: 65536,
            },
            (err, stdout, stderr) => {
                if (err) {
                    reject({ err, stdout, stderr });
                    return;
                }
                resolve({ stdout, stderr });
            }
        );

        if (child.stdin) {
            child.stdin.on('error', () => {});
            child.stdin.end(payloadJson);
        }
    });
}

async function runPythonSandbox({ code, functionName, testCases, timeLimitMs, maskHidden }) {
    const startMs = Date.now();
    const clampedLimitMs = Math.max(100, Math.min(MAX_TIME_LIMIT_MS, Number(timeLimitMs) || 2000));
    const timeoutMs = clampedLimitMs + 300;
    const payloadJson = JSON.stringify({
        code,
        functionName,
        testCases: testCases.map((tc) => ({
            input: Array.isArray(tc.input) ? tc.input : [],
        })),
    });

    const candidates = process.env.PYTHON_BIN ? [process.env.PYTHON_BIN] : ['python', 'python3'];
    let output = null;
    let lastFailure = null;

    for (const bin of candidates) {
        try {
            output = await execPythonProcess(bin, payloadJson, timeoutMs);
            break;
        } catch (failure) {
            lastFailure = failure;
            if (failure && failure.err && failure.err.code === 'ENOENT') {
                continue;
            }
            break;
        }
    }

    const durationMs = Date.now() - startMs;

    if (!output) {
        const err = lastFailure && lastFailure.err;
        const timedOut = Boolean(err && (err.killed || err.signal === 'SIGTERM'));
        const message = timedOut
            ? 'Execution timed out (Python time limit exceeded).'
            : (lastFailure && lastFailure.stderr) ||
              (err && err.message) ||
              'Python sandbox execution failed.';
        return {
            ok: false,
            blocked: false,
            blockedReason: null,
            error: String(message).trim(),
            passedCount: 0,
            totalCount: testCases.length,
            allPassed: false,
            results: [],
            stdout: '',
            durationMs,
        };
    }

    try {
        const parsed = JSON.parse(String(output.stdout || '').trim());
        if (!parsed.ok) {
            return {
                ok: false,
                blocked: false,
                blockedReason: null,
                error: parsed.error || 'Python execution error.',
                passedCount: 0,
                totalCount: testCases.length,
                allPassed: false,
                results: [],
                stdout: String(parsed.stdout || '').slice(0, MAX_STDOUT_BYTES),
                durationMs,
            };
        }

        return summarizeResults(parsed.results || [], testCases, {
            ok: true,
            stdout: parsed.stdout || '',
            durationMs,
            maskHidden,
        });
    } catch (_parseErr) {
        return {
            ok: false,
            blocked: false,
            blockedReason: null,
            error: 'Invalid output from Python sandbox.',
            passedCount: 0,
            totalCount: testCases.length,
            allPassed: false,
            results: [],
            stdout: '',
            durationMs,
        };
    }
}

function sqlDeepEqual(a, b) {
    if ((a === null || a === undefined) && (b === null || b === undefined)) return true;
    if (a === null || a === undefined || b === null || b === undefined) return false;
    if (typeof a === 'number' && typeof b === 'number') {
        if (Number.isNaN(a) && Number.isNaN(b)) return true;
        return a === b || Math.abs(a - b) < 1e-9;
    }
    if (typeof a !== typeof b) return false;

    if (Array.isArray(a) || Array.isArray(b)) {
        if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
        for (let i = 0; i < a.length; i += 1) {
            if (!sqlDeepEqual(a[i], b[i])) return false;
        }
        return true;
    }

    if (typeof a === 'object') {
        const keysA = Object.keys(a);
        const keysB = Object.keys(b);
        if (keysA.length !== keysB.length) return false;
        for (const key of keysA) {
            if (!Object.prototype.hasOwnProperty.call(b, key)) return false;
            if (!sqlDeepEqual(a[key], b[key])) return false;
        }
        return true;
    }

    return Object.is(a, b);
}

function extractSqlSetup(tc) {
    const first = Array.isArray(tc && tc.input) && tc.input.length > 0 ? tc.input[0] : null;
    if (typeof first === 'string') return first;
    if (first && typeof first === 'object') {
        if (typeof first.setupSql === 'string') return first.setupSql;
        const parts = [];
        if (typeof first.schemaSql === 'string' && first.schemaSql.trim()) parts.push(first.schemaSql);
        if (typeof first.seedSql === 'string' && first.seedSql.trim()) parts.push(first.seedSql);
        if (parts.length > 0) return parts.join('\n');
    }
    if (tc && typeof tc.setupSql === 'string') return tc.setupSql;
    const topParts = [];
    if (tc && typeof tc.schemaSql === 'string' && tc.schemaSql.trim()) topParts.push(tc.schemaSql);
    if (tc && typeof tc.seedSql === 'string' && tc.seedSql.trim()) topParts.push(tc.seedSql);
    return topParts.join('\n');
}

function validateReadOnlySqlQuery(code) {
    const { tokens, hasUnclosedString, hasUnclosedComment } = tokenizeSql(code);

    if (hasUnclosedString || hasUnclosedComment) {
        return {
            valid: false,
            error: 'Malformed SQL query: unclosed string literal or comment.',
        };
    }

    const forbiddenReason = findForbiddenSqlTokenReason(tokens);
    if (forbiddenReason) {
        return {
            valid: false,
            error: forbiddenReason,
        };
    }

    if (tokens.length === 0) {
        return {
            valid: false,
            error: 'Only read-only SELECT or WITH queries are allowed.',
        };
    }

    for (let i = 0; i < tokens.length; i += 1) {
        const tok = tokens[i];
        if (tok.type === 'word') {
            if (tok.value === 'ZEROBLOB' || tok.value === 'RANDOMBLOB') {
                return {
                    valid: false,
                    error: `Blocked SQL function: ${tok.value} is not allowed.`,
                };
            }
            if (
                tok.value === 'WITH' &&
                tokens[i + 1] &&
                tokens[i + 1].type === 'word' &&
                tokens[i + 1].value === 'RECURSIVE'
            ) {
                return {
                    valid: false,
                    error: 'Blocked SQL pattern: WITH RECURSIVE is not allowed (preventing timed out recursive queries).',
                };
            }
        }
        if (tok.type === 'punct' && tok.value === ';' && i < tokens.length - 1) {
            return {
                valid: false,
                error: 'Multiple SQL statements are not allowed; submit a single SELECT or WITH query.',
            };
        }
    }

    const effectiveTokens =
        tokens[tokens.length - 1].type === 'punct' && tokens[tokens.length - 1].value === ';'
            ? tokens.slice(0, -1)
            : tokens;

    if (
        effectiveTokens.length === 0 ||
        effectiveTokens[0].type !== 'word' ||
        (effectiveTokens[0].value !== 'SELECT' && effectiveTokens[0].value !== 'WITH')
    ) {
        return {
            valid: false,
            error: 'Only read-only SELECT or WITH queries are allowed.',
        };
    }

    return { valid: true, error: null };
}

const SQL_WORKER_SCRIPT = `
const { parentPort, workerData } = require('worker_threads');
const initSqlJs = require(workerData.sqlJsPath);
const MAX_ROWS = ${MAX_SQL_ROWS};

(async () => {
    let SQL;
    try {
        SQL = await initSqlJs();
    } catch (err) {
        parentPort.postMessage({
            ok: false,
            error: (err && err.message) || 'Failed to initialize SQLite sandbox.',
        });
        return;
    }

    const rawResults = [];
    const cases = Array.isArray(workerData.cases) ? workerData.cases : [];

    for (let i = 0; i < cases.length; i += 1) {
        const tc = cases[i];
        let db = null;
        let stmt = null;
        try {
            db = new SQL.Database();
            if (tc && tc.setupSql && tc.setupSql.trim()) {
                db.run(tc.setupSql);
            }

            stmt = db.prepare(workerData.code);
            const columns = stmt.getColumnNames();
            const actual = [];
            while (stmt.step() && actual.length < MAX_ROWS) {
                const row = stmt.get();
                const obj = Object.create(null);
                for (let c = 0; c < columns.length; c += 1) {
                    Object.defineProperty(obj, columns[c], {
                        value: row[c],
                        enumerable: true,
                        writable: true,
                        configurable: true,
                    });
                }
                actual.push(obj);
            }

            rawResults.push({ actual, error: null });
        } catch (err) {
            rawResults.push({
                actual: undefined,
                error: err && err.message ? err.message : 'SQL execution error.',
            });
        } finally {
            if (stmt) {
                try {
                    stmt.free();
                } catch (_freeErr) {
                    // ignore free errors
                }
            }
            if (db) {
                try {
                    db.close();
                } catch (_closeErr) {
                    // ignore close errors
                }
            }
        }
    }

    parentPort.postMessage({ ok: true, results: rawResults });
})().catch((err) => {
    parentPort.postMessage({
        ok: false,
        error: err && err.message ? err.message : 'SQL worker execution error.',
    });
});
`;

function runSqlSandbox({ code, testCases, timeLimitMs, maskHidden }) {
    const startMs = Date.now();
    const validation = validateReadOnlySqlQuery(code);
    if (!validation.valid) {
        return Promise.resolve({
            ok: false,
            blocked: false,
            blockedReason: null,
            error: validation.error,
            passedCount: 0,
            totalCount: testCases.length,
            allPassed: false,
            results: [],
            stdout: '',
            durationMs: Date.now() - startMs,
        });
    }

    const timeoutMs = Math.max(100, Math.min(MAX_TIME_LIMIT_MS, Number(timeLimitMs) || 2200));

    return new Promise((resolve) => {
        let settled = false;
        const worker = new Worker(SQL_WORKER_SCRIPT, {
            eval: true,
            env: {},
            workerData: {
                sqlJsPath: require.resolve('sql.js'),
                code,
                cases: testCases.map((tc) => ({ setupSql: extractSqlSetup(tc) })),
            },
            resourceLimits: {
                maxOldGenerationSizeMb: 128,
                maxYoungGenerationSizeMb: 32,
            },
        });

        const finish = (payload) => {
            if (settled) return;
            settled = true;
            clearTimeout(killTimer);
            resolve(payload);
        };

        const killTimer = setTimeout(() => {
            worker.terminate().catch(() => {});
            finish({
                ok: false,
                blocked: false,
                blockedReason: null,
                error: 'Execution timed out (SQL worker limit exceeded).',
                passedCount: 0,
                totalCount: testCases.length,
                allPassed: false,
                results: [],
                stdout: '',
                durationMs: Date.now() - startMs,
            });
        }, timeoutMs);

        worker.on('message', (msg) => {
            const durationMs = Date.now() - startMs;
            worker.terminate().catch(() => {});
            if (!msg || !msg.ok) {
                finish({
                    ok: false,
                    blocked: false,
                    blockedReason: null,
                    error: (msg && msg.error) || 'SQL execution error.',
                    passedCount: 0,
                    totalCount: testCases.length,
                    allPassed: false,
                    results: [],
                    stdout: '',
                    durationMs,
                });
                return;
            }
            const results = Array.isArray(msg.results) ? msg.results : [];
            if (
                results.length > 0 &&
                results.every((r) => r && r.error && /syntax error|incomplete input/i.test(r.error))
            ) {
                finish({
                    ok: false,
                    blocked: false,
                    blockedReason: null,
                    error: results[0].error,
                    passedCount: 0,
                    totalCount: testCases.length,
                    allPassed: false,
                    results: [],
                    stdout: '',
                    durationMs,
                });
                return;
            }
            finish(
                summarizeResults(results, testCases, {
                    ok: true,
                    stdout: '',
                    durationMs,
                    maskHidden,
                    equalityFn: sqlDeepEqual,
                })
            );
        });

        worker.on('error', (err) => {
            const durationMs = Date.now() - startMs;
            worker.terminate().catch(() => {});
            finish({
                ok: false,
                blocked: false,
                blockedReason: null,
                error: err && err.message ? err.message : 'SQL worker execution error.',
                passedCount: 0,
                totalCount: testCases.length,
                allPassed: false,
                results: [],
                stdout: '',
                durationMs,
            });
        });

        worker.on('exit', (exitCode) => {
            if (!settled) {
                finish({
                    ok: false,
                    blocked: false,
                    blockedReason: null,
                    error: `SQL sandbox worker exited unexpectedly (code ${exitCode}).`,
                    passedCount: 0,
                    totalCount: testCases.length,
                    allPassed: false,
                    results: [],
                    stdout: '',
                    durationMs: Date.now() - startMs,
                });
            }
        });
    });
}

function getPistonLanguageSpec(language) {
    switch (language) {
        case 'JavaScript/TypeScript':
        case 'Web':
            return { language: 'javascript', version: '*', file: 'main.js' };
        case 'Python':
            return { language: 'python', version: '*', file: 'main.py' };
        case 'Java':
            return { language: 'java', version: '*', file: 'Main.java' };
        case 'C/C++':
            return { language: 'c++', version: '*', file: 'main.cpp' };
        default:
            return null;
    }
}

function escapeCLikeString(str) {
    let out = '';
    for (const ch of String(str)) {
        const code = ch.charCodeAt(0);
        if (ch === '\\') out += '\\\\';
        else if (ch === '"') out += '\\"';
        else if (ch === '\b') out += '\\b';
        else if (ch === '\f') out += '\\f';
        else if (ch === '\n') out += '\\n';
        else if (ch === '\r') out += '\\r';
        else if (ch === '\t') out += '\\t';
        else if (code < 0x20) out += `\\${code.toString(8).padStart(3, '0')}`;
        else out += ch;
    }
    return out;
}

function stripCLikeComments(code) {
    const src = String(code || '');
    let out = '';
    let i = 0;
    while (i < src.length) {
        const ch = src[i];
        if (ch === '/' && src[i + 1] === '/') {
            i += 2;
            while (i < src.length && src[i] !== '\n') i += 1;
            out += ' ';
            continue;
        }
        if (ch === '/' && src[i + 1] === '*') {
            const closeIdx = src.indexOf('*/', i + 2);
            i = closeIdx === -1 ? src.length : closeIdx + 2;
            out += ' ';
            continue;
        }
        if (ch === '"' || ch === "'") {
            const quote = ch;
            out += quote;
            i += 1;
            while (i < src.length) {
                const cur = src[i];
                out += cur;
                i += 1;
                if (cur === '\\' && i < src.length) {
                    out += src[i];
                    i += 1;
                    continue;
                }
                if (cur === quote) break;
            }
            continue;
        }
        out += ch;
        i += 1;
    }
    return out;
}

function inferSequenceType(values, fallbackHint) {
    let hasFloat = false;
    let hasString = false;
    let hasBool = false;
    let hasLong = false;
    let hasInt = false;
    let hasArray = false;
    const nested = [];

    for (const val of values) {
        if (Array.isArray(val)) {
            hasArray = true;
            for (const item of val) nested.push(item);
        } else if (typeof val === 'string') {
            hasString = true;
        } else if (typeof val === 'boolean') {
            hasBool = true;
        } else if (typeof val === 'number') {
            if (!Number.isInteger(val)) hasFloat = true;
            else if (val > 2147483647 || val < -2147483648) hasLong = true;
            else hasInt = true;
        }
    }

    if (hasArray) {
        const innerFallback =
            typeof fallbackHint === 'string' && fallbackHint.endsWith('[]')
                ? fallbackHint.slice(0, -2)
                : fallbackHint;
        return `${inferSequenceType(nested, innerFallback)}[]`;
    }
    if (hasString) return 'string';
    if (hasBool) return 'bool';
    if (hasFloat) return 'double';
    if (hasLong) return 'long';
    if (hasInt) return 'int';
    return fallbackHint || 'int';
}

function inferArgTypes(testCases) {
    const samplesByArg = new Map();
    for (const tc of testCases) {
        const inputs = Array.isArray(tc && tc.input) ? tc.input : [];
        for (let i = 0; i < inputs.length; i += 1) {
            if (!samplesByArg.has(i)) samplesByArg.set(i, []);
            const val = inputs[i];
            if (Array.isArray(val)) {
                for (const el of val) samplesByArg.get(i).push(el);
            }
        }
    }
    const inferred = new Map();
    for (const [idx, samples] of samplesByArg.entries()) {
        inferred.set(idx, inferSequenceType(samples));
    }
    return inferred;
}

function cppTypeName(elemType) {
    if (elemType.endsWith('[]')) {
        return `vector<${cppTypeName(elemType.slice(0, -2))}>`;
    }
    switch (elemType) {
        case 'long':
            return 'long long';
        case 'double':
            return 'double';
        case 'bool':
            return 'bool';
        case 'string':
            return 'string';
        default:
            return 'int';
    }
}

function formatCppLiteral(val, elemTypeHint) {
    if (Array.isArray(val)) {
        const effectiveElemType =
            val.length > 0 ? inferSequenceType(val, elemTypeHint) : (elemTypeHint || 'int');
        const vecType = `vector<${cppTypeName(effectiveElemType)}>`;
        if (val.length === 0) return `${vecType}{}`;
        const innerHint = effectiveElemType.endsWith('[]')
            ? effectiveElemType.slice(0, -2)
            : effectiveElemType;
        const elems = val.map((el) => formatCppLiteral(el, innerHint)).join(', ');
        return `${vecType}{${elems}}`;
    }
    if (typeof val === 'string') return `string("${escapeCLikeString(val)}")`;
    if (typeof val === 'boolean') return val ? 'true' : 'false';
    if (typeof val === 'number') {
        if (!Number.isInteger(val)) return String(val);
        if (val > 2147483647 || val < -2147483648) return `${val}LL`;
        return String(val);
    }
    return '0';
}

function buildCppHarness({ code, functionName, testCases, resultMarker = '__CQ_RESULT__' }) {
    const argElemTypes = inferArgTypes(testCases);
    const strippedCode = stripCLikeComments(code);
    const usesSolutionClass = /\b(?:class|struct)\s+Solution\b/.test(strippedCode);
    const callTarget = usesSolutionClass ? `__cq_sol.${functionName}` : functionName;

    const testBlocks = testCases
        .map((tc, idx) => {
            const inputs = Array.isArray(tc && tc.input) ? tc.input : [];
            const argDecls = inputs
                .map(
                    (arg, argIdx) =>
                        `        auto __cq_arg_${idx}_${argIdx} = ${formatCppLiteral(arg, argElemTypes.get(argIdx))};`
                )
                .join('\n');
            const argNames = inputs.map((_arg, argIdx) => `__cq_arg_${idx}_${argIdx}`).join(', ');
            const comma = idx > 0 ? '    __cq_out << ",";\n' : '';
            const declBlock = argDecls ? `${argDecls}\n` : '';
            return `${comma}    try {
${declBlock}        string __cq_val_json_${idx} = __cq_invoke_to_json([&]() { return ${callTarget}(${argNames}); });
        __cq_out << "{\\"actual\\":" << __cq_val_json_${idx} << ",\\"error\\":null}";
    } catch (const exception& __cq_e) {
        __cq_out << "{\\"actual\\":null,\\"error\\":" << __cq_escape_str(__cq_e.what()) << "}";
    } catch (...) {
        __cq_out << "{\\"actual\\":null,\\"error\\":\\"Unknown C++ exception\\"}";
    }`;
        })
        .join('\n');

    return `#include <iostream>
#include <vector>
#include <string>
#include <sstream>
#include <iomanip>
#include <algorithm>
#include <unordered_map>
#include <map>
#include <cmath>
#include <stdexcept>
#include <type_traits>
#include <utility>
using namespace std;

inline string __cq_escape_str(const string& s) {
    string out = "\\"";
    for (unsigned char uc : s) {
        if (uc == '\\\\') out += "\\\\\\\\";
        else if (uc == '"') out += "\\\\\\"";
        else if (uc == '\\b') out += "\\\\b";
        else if (uc == '\\f') out += "\\\\f";
        else if (uc == '\\n') out += "\\\\n";
        else if (uc == '\\r') out += "\\\\r";
        else if (uc == '\\t') out += "\\\\t";
        else if (uc < 0x20) {
            static const char* __cq_hex = "0123456789abcdef";
            out += "\\\\u00";
            out += __cq_hex[(uc >> 4) & 0xf];
            out += __cq_hex[uc & 0xf];
        } else {
            out += static_cast<char>(uc);
        }
    }
    out += "\\"";
    return out;
}

inline string __cq_to_json(int v) { return to_string(v); }
inline string __cq_to_json(long v) { return to_string(v); }
inline string __cq_to_json(long long v) { return to_string(v); }
inline string __cq_to_json(unsigned int v) { return to_string(v); }
inline string __cq_to_json(unsigned long v) { return to_string(v); }
inline string __cq_to_json(unsigned long long v) { return to_string(v); }
inline string __cq_to_json(double v) {
    if (std::isnan(v) || std::isinf(v)) {
        throw std::runtime_error("Invalid return value (NaN/Infinity not allowed)");
    }
    ostringstream oss;
    oss << setprecision(15) << v;
    return oss.str();
}
inline string __cq_to_json(float v) { return __cq_to_json(static_cast<double>(v)); }
inline string __cq_to_json(bool v) { return v ? "true" : "false"; }
inline string __cq_to_json(const char* s) { return s ? __cq_escape_str(string(s)) : "null"; }
inline string __cq_to_json(const string& s) { return __cq_escape_str(s); }
template <typename T>
string __cq_to_json(const vector<T>& vec);
inline string __cq_to_json(const vector<bool>& vec) {
    string out = "[";
    for (size_t i = 0; i < vec.size(); ++i) {
        if (i > 0) out += ",";
        out += (vec[i] ? "true" : "false");
    }
    out += "]";
    return out;
}
template <typename T>
string __cq_to_json(const vector<T>& vec) {
    string out = "[";
    for (size_t i = 0; i < vec.size(); ++i) {
        if (i > 0) out += ",";
        out += __cq_to_json(vec[i]);
    }
    out += "]";
    return out;
}

template <typename Fn>
auto __cq_invoke_to_json(Fn&& fn)
    -> typename enable_if<!is_void<decltype(fn())>::value, string>::type {
    return __cq_to_json(fn());
}
template <typename Fn>
auto __cq_invoke_to_json(Fn&& fn)
    -> typename enable_if<is_void<decltype(fn())>::value, string>::type {
    fn();
    return "null";
}

${code}

int main() {
${usesSolutionClass ? '    Solution __cq_sol;\n' : ''}    ostringstream __cq_out;
    __cq_out << "[";
${testBlocks}
    __cq_out << "]";
    cout << "\\n${resultMarker}" << __cq_out.str() << endl;
    return 0;
}
`;
}

function extractJavaParamDecls(code, functionName) {
    const stripped = stripCLikeComments(code);
    const escapedFn = functionName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`\\b${escapedFn}\\s*\\(([^)]*)\\)`);
    const match = stripped.match(re);
    if (!match || !match[1].trim()) return [];
    const rawParams = match[1];
    const params = [];
    let depth = 0;
    let current = '';
    for (const ch of rawParams) {
        if (ch === '<' || ch === '(' || ch === '[') depth += 1;
        else if (ch === '>' || ch === ')' || ch === ']') depth = Math.max(0, depth - 1);
        if (ch === ',' && depth === 0) {
            params.push(current.trim());
            current = '';
        } else {
            current += ch;
        }
    }
    if (current.trim()) params.push(current.trim());
    return params;
}

function javaArrayTypeName(elemType) {
    if (elemType.endsWith('[]')) {
        return `${javaArrayTypeName(elemType.slice(0, -2))}[]`;
    }
    switch (elemType) {
        case 'long':
            return 'long';
        case 'double':
            return 'double';
        case 'bool':
            return 'boolean';
        case 'string':
            return 'String';
        default:
            return 'int';
    }
}

function javaBoxedTypeName(elemType) {
    if (elemType.endsWith('[]')) {
        return `${javaArrayTypeName(elemType.slice(0, -2))}[]`;
    }
    switch (elemType) {
        case 'long':
            return 'Long';
        case 'double':
            return 'Double';
        case 'bool':
            return 'Boolean';
        case 'string':
            return 'String';
        default:
            return 'Integer';
    }
}

function extractJavaListElementType(paramDecl, fallbackElemType) {
    if (typeof paramDecl === 'string') {
        const listMatch = paramDecl.match(/\b(?:Array)?List\s*</);
        if (listMatch) {
            const start = paramDecl.indexOf('<', listMatch.index);
            let depth = 0;
            let end = -1;
            for (let i = start; i < paramDecl.length; i += 1) {
                if (paramDecl[i] === '<') depth += 1;
                else if (paramDecl[i] === '>') {
                    depth -= 1;
                    if (depth === 0) {
                        end = i;
                        break;
                    }
                }
            }
            if (end > start + 1) {
                const inner = paramDecl.slice(start + 1, end).trim();
                if (inner && inner !== '?') return inner;
            }
        }
    }
    return javaBoxedTypeName(fallbackElemType || 'int');
}

function formatJavaLiteral(val, elemTypeHint, paramDecl, boxedTargetType) {
    const isListParam = typeof paramDecl === 'string' && /\b(?:Array)?List\b/.test(paramDecl);
    if (Array.isArray(val)) {
        const effectiveElemType =
            val.length > 0 ? inferSequenceType(val, elemTypeHint) : (elemTypeHint || 'int');
        const innerHint = effectiveElemType.endsWith('[]')
            ? effectiveElemType.slice(0, -2)
            : effectiveElemType;

        if (isListParam) {
            const javaListElemType = extractJavaListElementType(paramDecl, innerHint);
            if (val.length === 0) {
                return `new ArrayList<${javaListElemType}>(Collections.emptyList())`;
            }
            const childParamDecl = /\b(?:Array)?List\b/.test(javaListElemType) ? javaListElemType : '';
            const elems = val
                .map((el) => formatJavaLiteral(el, innerHint, childParamDecl, javaListElemType))
                .join(', ');
            return `new ArrayList<${javaListElemType}>(Arrays.asList(${elems}))`;
        }

        const arrType = javaArrayTypeName(effectiveElemType);
        if (val.length === 0) return `new ${arrType}{}`;
        const elems = val.map((el) => formatJavaLiteral(el, innerHint, '')).join(', ');
        return `new ${arrType}{${elems}}`;
    }
    if (typeof val === 'string') return `"${escapeCLikeString(val)}"`;
    if (typeof val === 'boolean') return val ? 'true' : 'false';
    if (typeof val === 'number') {
        if (!Number.isInteger(val)) return String(val);
        if (boxedTargetType === 'Double') return `${val}.0`;
        if (boxedTargetType === 'Long' || val > 2147483647 || val < -2147483648) return `${val}L`;
        return String(val);
    }
    return 'null';
}

function transformJavaOutsideStringsAndComments(code, replacer) {
    const src = String(code || '');
    let out = '';
    let i = 0;
    let codeBuf = '';

    const flushCode = () => {
        if (codeBuf) {
            out += replacer(codeBuf);
            codeBuf = '';
        }
    };

    while (i < src.length) {
        const ch = src[i];
        if (ch === '/' && src[i + 1] === '/') {
            flushCode();
            const nl = src.indexOf('\n', i + 2);
            const end = nl === -1 ? src.length : nl;
            out += src.slice(i, end);
            i = end;
            continue;
        }
        if (ch === '/' && src[i + 1] === '*') {
            flushCode();
            const closeIdx = src.indexOf('*/', i + 2);
            const end = closeIdx === -1 ? src.length : closeIdx + 2;
            out += src.slice(i, end);
            i = end;
            continue;
        }
        if (ch === '"' || ch === "'") {
            flushCode();
            const quote = ch;
            let j = i + 1;
            while (j < src.length) {
                const cur = src[j];
                j += 1;
                if (cur === '\\' && j < src.length) {
                    j += 1;
                    continue;
                }
                if (cur === quote) break;
            }
            out += src.slice(i, j);
            i = j;
            continue;
        }
        codeBuf += ch;
        i += 1;
    }
    flushCode();
    return out;
}

function buildJavaHarness({ code, functionName, testCases, resultMarker = '__CQ_RESULT__' }) {
    const argElemTypes = inferArgTypes(testCases);
    const paramDecls = extractJavaParamDecls(code, functionName);

    const userImports = [];
    const bodyWithoutImports = String(code || '').replace(/^\s*import\s+[^;]+;\s*$/gm, (line) => {
        const trimmed = line.trim();
        if (trimmed && trimmed !== 'import java.util.*;') {
            userImports.push(trimmed);
        }
        return '';
    }).trim();

    const strippedBody = stripCLikeComments(bodyWithoutImports);
    const hasSolutionClass = /\bclass\s+Solution\b/.test(strippedBody);
    const hasMainClass = /\bclass\s+Main\b/.test(strippedBody);

    const demotedBody = transformJavaOutsideStringsAndComments(bodyWithoutImports, (segment) =>
        segment.replace(/\bpublic\s+(?=(?:(?:final|abstract|static)\s+)*(?:class|interface|enum)\b)/g, '')
    );

    let solutionBlock;
    if (hasSolutionClass) {
        solutionBlock = hasMainClass
            ? transformJavaOutsideStringsAndComments(demotedBody, (segment) =>
                segment.replace(/\bMain\b/g, '__CqUserMain')
            )
            : demotedBody;
    } else if (hasMainClass) {
        solutionBlock = transformJavaOutsideStringsAndComments(demotedBody, (segment) =>
            segment.replace(/\bMain\b/g, 'Solution')
        );
    } else {
        solutionBlock = `class Solution {\n${demotedBody}\n}`;
    }

    const strippedSolution = stripCLikeComments(solutionBlock);
    const escapedFn = functionName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const isStaticFn = new RegExp(`\\bstatic\\b[^;{]*\\b${escapedFn}\\s*\\(`).test(strippedSolution);
    const callPrefix = isStaticFn ? 'Solution' : '__cqSol';

    const testBlocks = testCases
        .map((tc, idx) => {
            const inputs = Array.isArray(tc && tc.input) ? tc.input : [];
            const argsExpr = inputs
                .map((arg, argIdx) =>
                    formatJavaLiteral(arg, argElemTypes.get(argIdx), paramDecls[argIdx] || '')
                )
                .join(', ');
            const comma = idx > 0 ? '        __cqOut.append(",");\n' : '';
            return `${comma}        try {
            Object __cqVal_${idx} = ${callPrefix}.${functionName}(${argsExpr});
            __cqOut.append("{\\"actual\\":").append(__cqToJson(__cqVal_${idx})).append(",\\"error\\":null}");
        } catch (Throwable __cqE) {
            String __cqMsg = __cqE.getMessage() != null ? __cqE.getMessage() : __cqE.getClass().getSimpleName();
            __cqOut.append("{\\"actual\\":null,\\"error\\":").append(__cqToJson(__cqMsg)).append("}");
        }`;
        })
        .join('\n');

    const extraImportsBlock = userImports.length > 0 ? `${userImports.join('\n')}\n` : '';

    return `import java.util.*;
${extraImportsBlock}
${solutionBlock}

public class Main {
    private static String __cqEscapeStr(String s) {
        if (s == null) return "null";
        StringBuilder sb = new StringBuilder("\\"");
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c == '\\\\') sb.append("\\\\\\\\");
            else if (c == '"') sb.append("\\\\\\"");
            else if (c == '\\b') sb.append("\\\\b");
            else if (c == '\\f') sb.append("\\\\f");
            else if (c == '\\n') sb.append("\\\\n");
            else if (c == '\\r') sb.append("\\\\r");
            else if (c == '\\t') sb.append("\\\\t");
            else if (c < 0x20) sb.append(String.format("\\\\u%04x", (int) c));
            else sb.append(c);
        }
        sb.append("\\"");
        return sb.toString();
    }

    private static String __cqToJson(int v) { return Integer.toString(v); }
    private static String __cqToJson(long v) { return Long.toString(v); }
    private static String __cqToJson(double v) {
        if (Double.isNaN(v) || Double.isInfinite(v)) {
            throw new IllegalArgumentException("Invalid return value (NaN/Infinity not allowed): " + v);
        }
        if (v == Math.rint(v) && Math.abs(v) < 1e15) return Long.toString((long) v);
        return Double.toString(v);
    }
    private static String __cqToJson(float v) { return __cqToJson((double) v); }
    private static String __cqToJson(boolean v) { return v ? "true" : "false"; }
    private static String __cqToJson(String s) { return __cqEscapeStr(s); }

    private static String __cqToJson(int[] arr) {
        if (arr == null) return "null";
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i < arr.length; i++) {
            if (i > 0) sb.append(",");
            sb.append(arr[i]);
        }
        sb.append("]");
        return sb.toString();
    }

    private static String __cqToJson(long[] arr) {
        if (arr == null) return "null";
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i < arr.length; i++) {
            if (i > 0) sb.append(",");
            sb.append(arr[i]);
        }
        sb.append("]");
        return sb.toString();
    }

    private static String __cqToJson(double[] arr) {
        if (arr == null) return "null";
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i < arr.length; i++) {
            if (i > 0) sb.append(",");
            sb.append(__cqToJson(arr[i]));
        }
        sb.append("]");
        return sb.toString();
    }

    private static String __cqToJson(boolean[] arr) {
        if (arr == null) return "null";
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i < arr.length; i++) {
            if (i > 0) sb.append(",");
            sb.append(arr[i] ? "true" : "false");
        }
        sb.append("]");
        return sb.toString();
    }

    private static String __cqToJson(char[] arr) {
        if (arr == null) return "null";
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i < arr.length; i++) {
            if (i > 0) sb.append(",");
            sb.append(__cqEscapeStr(String.valueOf(arr[i])));
        }
        sb.append("]");
        return sb.toString();
    }

    private static String __cqToJson(String[] arr) {
        if (arr == null) return "null";
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i < arr.length; i++) {
            if (i > 0) sb.append(",");
            sb.append(__cqEscapeStr(arr[i]));
        }
        sb.append("]");
        return sb.toString();
    }

    private static String __cqToJson(int[][] arr) {
        if (arr == null) return "null";
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i < arr.length; i++) {
            if (i > 0) sb.append(",");
            sb.append(__cqToJson(arr[i]));
        }
        sb.append("]");
        return sb.toString();
    }

    private static String __cqToJson(List<?> list) {
        if (list == null) return "null";
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i < list.size(); i++) {
            if (i > 0) sb.append(",");
            sb.append(__cqToJson(list.get(i)));
        }
        sb.append("]");
        return sb.toString();
    }

    private static String __cqToJson(Object obj) {
        if (obj == null) return "null";
        if (obj instanceof Integer) return __cqToJson(((Integer) obj).intValue());
        if (obj instanceof Long) return __cqToJson(((Long) obj).longValue());
        if (obj instanceof Double) return __cqToJson(((Double) obj).doubleValue());
        if (obj instanceof Float) return __cqToJson(((Float) obj).floatValue());
        if (obj instanceof Boolean) return __cqToJson(((Boolean) obj).booleanValue());
        if (obj instanceof Character) return __cqEscapeStr(String.valueOf(obj));
        if (obj instanceof Number) return obj.toString();
        if (obj instanceof String) return __cqEscapeStr((String) obj);
        if (obj instanceof int[]) return __cqToJson((int[]) obj);
        if (obj instanceof long[]) return __cqToJson((long[]) obj);
        if (obj instanceof double[]) return __cqToJson((double[]) obj);
        if (obj instanceof boolean[]) return __cqToJson((boolean[]) obj);
        if (obj instanceof char[]) return __cqToJson((char[]) obj);
        if (obj instanceof String[]) return __cqToJson((String[]) obj);
        if (obj instanceof int[][]) return __cqToJson((int[][]) obj);
        if (obj instanceof List<?>) return __cqToJson((List<?>) obj);
        if (obj instanceof Object[]) {
            Object[] arr = (Object[]) obj;
            StringBuilder sb = new StringBuilder("[");
            for (int i = 0; i < arr.length; i++) {
                if (i > 0) sb.append(",");
                sb.append(__cqToJson(arr[i]));
            }
            sb.append("]");
            return sb.toString();
        }
        return __cqEscapeStr(String.valueOf(obj));
    }

    public static void main(String[] args) {
${isStaticFn ? '' : '        Solution __cqSol = new Solution();\n'}        StringBuilder __cqOut = new StringBuilder("[");
${testBlocks}
        __cqOut.append("]");
        System.out.println("\\n${resultMarker}" + __cqOut.toString());
    }
}
`;
}

function buildPistonHarness({ code, language, functionName, testCases, resultMarker = '__CQ_RESULT__' }) {
    if (language === 'C/C++') {
        return buildCppHarness({ code, functionName, testCases, resultMarker });
    }

    if (language === 'Java') {
        return buildJavaHarness({ code, functionName, testCases, resultMarker });
    }

    const testsJson = JSON.stringify(
        testCases.map((tc) => ({ input: Array.isArray(tc.input) ? tc.input : [] }))
    );

    if (language === 'Python') {
        return `${code}\n\nimport json as __cq_json\n__cq_tests = __cq_json.loads(${JSON.stringify(testsJson)})\n__cq_res = []\nfor __tc in __cq_tests:\n    try:\n        __val = ${functionName}(*__tc['input'])\n    except Exception as __e:\n        __cq_res.append({'actual': None, 'error': str(__e)})\n        continue\n    try:\n        __cq_json.dumps(__val, allow_nan=False)\n        __cq_res.append({'actual': __val, 'error': None})\n    except ValueError as __ve:\n        __cq_res.append({'actual': None, 'error': 'Invalid return value (NaN/Infinity not allowed): ' + str(__ve)})\nprint(${JSON.stringify(resultMarker)} + __cq_json.dumps(__cq_res, allow_nan=False))\n`;
    }

    const preparedJs = stripSimpleTypeScript(code);
    return `${preparedJs}\n\nfunction __cqAssertFinite(val, seen) {\n  if (typeof val === 'number') {\n    if (!Number.isFinite(val)) throw new Error('Invalid return value (NaN/Infinity not allowed): ' + String(val));\n    return;\n  }\n  if (val && typeof val === 'object') {\n    if (!seen) seen = new Set();\n    if (seen.has(val)) throw new Error('Circular reference in return value');\n    seen.add(val);\n    if (Array.isArray(val)) {\n      for (let i = 0; i < val.length; i += 1) __cqAssertFinite(val[i], seen);\n    } else {\n      for (const k of Object.keys(val)) __cqAssertFinite(val[k], seen);\n    }\n    seen.delete(val);\n  }\n}\nconst __cqTests = ${testsJson};\nconst __cqRes = __cqTests.map((tc) => {\n  try {\n    const val = ${functionName}(...tc.input);\n    __cqAssertFinite(val);\n    return { actual: val, error: null };\n  } catch (e) {\n    return { actual: undefined, error: e && e.message ? e.message : String(e) };\n  }\n});\nprocess.stdout.write('\\n' + ${JSON.stringify(resultMarker)} + JSON.stringify(__cqRes));\n`;
}

async function runPistonStdinMode({ code, spec, baseUrl, testCases, runTimeout, compileTimeout, axiosTimeout, startMs, maskHidden }) {
    const rawResults = [];
    const stdoutChunks = [];

    for (let i = 0; i < testCases.length; i += 1) {
        const tc = testCases[i];
        const stdinValue = String((Array.isArray(tc && tc.input) ? tc.input[0] : tc && tc.input) ?? '');
        const response = await axios.post(
            `${baseUrl}/execute`,
            {
                language: spec.language,
                version: spec.version,
                files: [{ name: spec.file, content: code }],
                stdin: stdinValue,
                run_timeout: runTimeout,
                compile_timeout: compileTimeout,
                run_memory_limit: PISTON_MEMORY_LIMIT_BYTES,
            },
            { timeout: axiosTimeout }
        );

        const data = response.data || {};
        const compile = data.compile || {};
        const run = data.run || {};

        if ((compile.code !== undefined && compile.code !== null && compile.code !== 0) || Boolean(compile.signal)) {
            return {
                ok: false,
                blocked: false,
                blockedReason: null,
                error: compile.stderr || compile.output || 'Compilation failed.',
                passedCount: 0,
                totalCount: testCases.length,
                allPassed: false,
                results: [],
                stdout: '',
                durationMs: Date.now() - startMs,
            };
        }

        const trimmedOut = String(run.stdout || '').trim();
        if (trimmedOut) stdoutChunks.push(trimmedOut);

        const hasRunFailure =
            (run.code !== undefined && run.code !== null && run.code !== 0) ||
            Boolean(run.signal);

        if (hasRunFailure) {
            const errMsg = run.signal
                ? `Execution terminated by signal ${run.signal}${run.stderr ? `: ${run.stderr}` : ''}`
                : (run.stderr || run.output || `Process exited with code ${run.code}.`);
            rawResults.push({
                actual: trimmedOut,
                error: errMsg,
            });
        } else {
            rawResults.push({
                actual: trimmedOut,
                error: null,
            });
        }
    }

    return summarizeResults(rawResults, testCases, {
        ok: true,
        stdout: stdoutChunks.join('\n'),
        durationMs: Date.now() - startMs,
        maskHidden,
        equalityFn: (actual, expected) => actual === String(expected ?? '').trim(),
    });
}

async function runViaPiston({ code, language, functionName, testCases, timeLimitMs, maskHidden }) {
    const startMs = Date.now();
    const spec = getPistonLanguageSpec(language);
    if (!spec) {
        return {
            ok: false,
            blocked: false,
            blockedReason: null,
            error: `Unsupported language "${language}" for Piston execution.`,
            passedCount: 0,
            totalCount: testCases.length,
            allPassed: false,
            results: [],
            stdout: '',
            durationMs: 0,
        };
    }

    const baseUrl = String(process.env.PISTON_API_URL || '').replace(/\/+$/, '');
    const runTimeout = Math.max(500, Math.min(MAX_TIME_LIMIT_MS, Number(timeLimitMs) || 2000));
    const compileTimeout = 5000;
    const axiosTimeout = compileTimeout + runTimeout + 4000;

    try {
        if ((language === 'Java' || language === 'C/C++') && functionName === 'main') {
            return await runPistonStdinMode({
                code,
                spec,
                baseUrl,
                testCases,
                runTimeout,
                compileTimeout,
                axiosTimeout,
                startMs,
                maskHidden,
            });
        }

        const marker = `__CQ_RES_${crypto.randomBytes(12).toString('hex')}__`;
        const content = buildPistonHarness({ code, language, functionName, testCases, resultMarker: marker });
        const response = await axios.post(
            `${baseUrl}/execute`,
            {
                language: spec.language,
                version: spec.version,
                files: [{ name: spec.file, content }],
                run_timeout: runTimeout,
                compile_timeout: compileTimeout,
                run_memory_limit: PISTON_MEMORY_LIMIT_BYTES,
            },
            { timeout: axiosTimeout }
        );

        const data = response.data || {};
        const run = data.run || {};
        const compile = data.compile || {};
        const durationMs = Date.now() - startMs;

        if ((compile.code !== undefined && compile.code !== null && compile.code !== 0) || Boolean(compile.signal)) {
            return {
                ok: false,
                blocked: false,
                blockedReason: null,
                error: compile.stderr || compile.output || 'Compilation failed.',
                passedCount: 0,
                totalCount: testCases.length,
                allPassed: false,
                results: [],
                stdout: '',
                durationMs,
            };
        }

        if (run.code !== 0 || Boolean(run.signal)) {
            const errMsg = run.signal
                ? `Execution terminated by signal ${run.signal}.`
                : (run.stderr || run.output || `Execution exited with code ${run.code}.`);
            return {
                ok: false,
                blocked: false,
                blockedReason: null,
                error: errMsg,
                passedCount: 0,
                totalCount: testCases.length,
                allPassed: false,
                results: [],
                stdout: String(run.stdout || '').slice(0, MAX_STDOUT_BYTES),
                durationMs,
            };
        }

        const rawStdout = String(run.stdout || '');
        const markerIdx = rawStdout.lastIndexOf(marker);
        if (markerIdx === -1) {
            return {
                ok: false,
                blocked: false,
                blockedReason: null,
                error: run.stderr || run.output || 'Execution did not produce test results.',
                passedCount: 0,
                totalCount: testCases.length,
                allPassed: false,
                results: [],
                stdout: rawStdout.slice(0, MAX_STDOUT_BYTES),
                durationMs,
            };
        }

        const userStdout = rawStdout.slice(0, markerIdx).trim();
        const jsonPart = rawStdout.slice(markerIdx + marker.length).trim();
        const parsedResults = JSON.parse(jsonPart);

        return summarizeResults(parsedResults, testCases, {
            ok: true,
            stdout: userStdout,
            durationMs,
            maskHidden,
        });
    } catch (err) {
        return {
            ok: false,
            blocked: false,
            blockedReason: null,
            error: (err && err.message) || 'Piston API execution error.',
            passedCount: 0,
            totalCount: testCases.length,
            allPassed: false,
            results: [],
            stdout: '',
            durationMs: Date.now() - startMs,
        };
    }
}

async function runCodeChallenge({
    code,
    language,
    functionName,
    testCases = [],
    timeLimitMs = 2000,
    maskHidden = false,
} = {}) {
    const normalizedTests = Array.isArray(testCases) ? testCases : [];
    const scan = scanCode(code, language);

    if (!scan.safe) {
        return {
            ok: false,
            blocked: true,
            blockedReason: scan.blockedReason,
            passedCount: 0,
            totalCount: normalizedTests.length,
            allPassed: false,
            results: [],
            stdout: '',
            durationMs: 0,
        };
    }

    if (language === 'SQL') {
        return runSqlSandbox({
            code,
            functionName: functionName ? String(functionName).trim() : 'query',
            testCases: normalizedTests,
            timeLimitMs,
            maskHidden,
        });
    }

    if (!functionName || !VALID_IDENTIFIER_RE.test(String(functionName).trim())) {
        return {
            ok: false,
            blocked: false,
            blockedReason: null,
            error: 'Invalid or missing functionName.',
            passedCount: 0,
            totalCount: normalizedTests.length,
            allPassed: false,
            results: [],
            stdout: '',
            durationMs: 0,
        };
    }

    const cleanFn = String(functionName).trim();

    if (language === 'JavaScript/TypeScript' || language === 'Web') {
        return runJavaScriptSandbox({
            code,
            functionName: cleanFn,
            testCases: normalizedTests,
            timeLimitMs,
            maskHidden,
        });
    }

    if (language === 'Python') {
        return runPythonSandbox({
            code,
            functionName: cleanFn,
            testCases: normalizedTests,
            timeLimitMs,
            maskHidden,
        });
    }

    if (process.env.PISTON_API_URL) {
        return runViaPiston({
            code,
            language,
            functionName: cleanFn,
            testCases: normalizedTests,
            timeLimitMs,
            maskHidden,
        });
    }

    return {
        ok: false,
        blocked: false,
        blockedReason: null,
        error: 'Piston sandbox URL (PISTON_API_URL) required for compiled languages; JS, Python, and SQL run natively.',
        passedCount: 0,
        totalCount: normalizedTests.length,
        allPassed: false,
        results: [],
        stdout: '',
        durationMs: 0,
    };
}

module.exports = {
    runCodeChallenge,
    buildPistonHarness,
    stripSimpleTypeScript,
    stripSqlCommentsAndStrings,
    validateReadOnlySqlQuery,
    deepEqual,
};
