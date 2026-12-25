const MAX_CODE_LENGTH = 8192;

const JS_THREAT_PATTERNS = [
    { re: /\brequire\s*\(/, reason: 'Blocked JS pattern: require()' },
    {
        re: /\bimport\s*\(|(?:^|[;\n{}])\s*import\s+(?:[\w*{]|__STR__)|\bimport\.meta\b/,
        reason: 'Blocked JS pattern: import statement/expression',
    },
    { re: /\bprocess\s*(?:\.|\[)/, reason: 'Blocked JS pattern: process access' },
    { re: /\bchild_process\b/, reason: 'Blocked JS pattern: child_process' },
    {
        re: /\bfs\s*\.\s*(?:read|write|append|open|unlink|rm|rmdir|mkdir|readdir|stat|lstat|access|exists|chmod|chown|copy|rename|createReadStream|createWriteStream|promises|constants)\w*/,
        reason: 'Blocked JS pattern: fs module',
    },
    {
        re: /\b(?:net|dgram)\s*\.\s*(?:createServer|createConnection|connect|createSocket|Socket)\b/,
        reason: 'Blocked JS pattern: net/dgram module',
    },
    {
        re: /\b(?:http|https)\s*\.\s*(?:request|get|createServer|globalAgent|Agent)\b/,
        reason: 'Blocked JS pattern: http/https module',
    },
    { re: /\bworker_threads\b/, reason: 'Blocked JS pattern: worker_threads' },
    {
        re: /\bvm\s*\.\s*(?:runIn|createContext|Script|compileFunction|measureMemory)\w*/,
        reason: 'Blocked JS pattern: vm module',
    },
    {
        re: /\bos\s*\.\s*(?:cpus|homedir|tmpdir|hostname|platform|arch|release|networkInterfaces|userInfo|endianness|freemem|totalmem|loadavg|uptime|type|version)\b/,
        reason: 'Blocked JS pattern: os module',
    },
    { re: /\beval\s*\(/, reason: 'Blocked JS pattern: eval()' },
    { re: /\bFunction\s*\(/, reason: 'Blocked JS pattern: Function() constructor' },
    { re: /\bglobalThis\b/, reason: 'Blocked JS pattern: globalThis' },
    { re: /__proto__/, reason: 'Blocked JS pattern: __proto__' },
    { re: /constructor\s*\.\s*constructor/, reason: 'Blocked JS pattern: constructor.constructor' },
    { re: /constructor\s*\[/, reason: 'Blocked JS pattern: constructor[...]' },
    { re: /Reflect\./, reason: 'Blocked JS pattern: Reflect API' },
    { re: /\bXMLHttpRequest\b/, reason: 'Blocked JS pattern: XMLHttpRequest' },
    { re: /\bfetch\s*\(/, reason: 'Blocked JS pattern: fetch()' },
    { re: /\bWebSocket\b/, reason: 'Blocked JS pattern: WebSocket' },
];

const PYTHON_THREAT_PATTERNS = [
    {
        re: /\bimport\s+(?:[\w.]+\s*,\s*)*(os|sys|subprocess|socket|shutil|ctypes|pathlib|urllib|http|requests|multiprocessing|threading|pty|fcntl|signal|importlib|builtins)\b/,
        reason: 'Blocked Python import of restricted system module',
    },
    {
        re: /\bfrom\s+(os|sys|subprocess|socket|shutil|ctypes|pathlib|urllib|http|requests|importlib|builtins)\b/,
        reason: 'Blocked Python from-import of restricted system module',
    },
    { re: /__import__/, reason: 'Blocked Python pattern: __import__' },
    {
        re: /\b(eval|exec|compile|open|breakpoint|input|globals|locals|vars|dir|getattr|setattr|delattr|memoryview)\s*\(/,
        reason: 'Blocked Python builtin call',
    },
    {
        re: /\b(getattr|setattr|delattr)\b/,
        reason: 'Blocked Python reflection builtin',
    },
    {
        re: /\.(?:format|format_map)\s*\(/,
        reason: 'Blocked Python pattern: .format() / .format_map()',
    },
    {
        re: /\{[^{}"':]*\.[A-Za-z_][\w.]*\}/,
        reason: 'Blocked Python format-string attribute access',
    },
    {
        re: /__(subclasses|globals|builtins|code|bases|mro|import|loader)__/,
        reason: 'Blocked Python dunder reflection attribute',
    },
];

const CPP_THREAT_PATTERNS = [
    { re: /\bsystem\s*\(/, reason: 'Blocked C/C++ pattern: system()' },
    { re: /\bpopen\s*\(/, reason: 'Blocked C/C++ pattern: popen()' },
    {
        re: /\b(fork|execv|execl|execve|socket|connect|bind)\s*\(/,
        reason: 'Blocked C/C++ process/socket call',
    },
    { re: /<sys\/socket\.h>/, reason: 'Blocked C/C++ header: <sys/socket.h>' },
    { re: /<unistd\.h>/, reason: 'Blocked C/C++ header: <unistd.h>' },
    { re: /\bRemoveDirectory\b/, reason: 'Blocked C/C++ pattern: RemoveDirectory' },
    { re: /\bCreateProcess\b/, reason: 'Blocked C/C++ pattern: CreateProcess' },
];

const JAVA_THREAT_PATTERNS = [
    { re: /Runtime\.getRuntime/, reason: 'Blocked Java pattern: Runtime.getRuntime' },
    { re: /\bProcessBuilder\b/, reason: 'Blocked Java pattern: ProcessBuilder' },
    { re: /java\.io\.File/, reason: 'Blocked Java pattern: java.io.File' },
    { re: /java\.nio\.file/, reason: 'Blocked Java pattern: java.nio.file' },
    { re: /java\.net\./, reason: 'Blocked Java pattern: java.net.*' },
    { re: /Class\.forName/, reason: 'Blocked Java pattern: Class.forName' },
    { re: /System\.exit/, reason: 'Blocked Java pattern: System.exit' },
    { re: /Thread\.sleep/, reason: 'Blocked Java pattern: Thread.sleep' },
];

const SQL_FORBIDDEN_KEYWORDS = new Set([
    'INSERT',
    'UPDATE',
    'DELETE',
    'DROP',
    'ALTER',
    'CREATE',
    'TRUNCATE',
    'ATTACH',
    'DETACH',
    'PRAGMA',
    'VACUUM',
    'REINDEX',
    'ANALYZE',
    'LOAD_EXTENSION',
    'LOAD_FILE',
    'XP_CMDSHELL',
]);

/**
 * Single-pass left-to-right SQL lexer handling string literals ('...'),
 * quoted identifiers ("...", `...`, [...]), block comments, and line comments (--...)
 * in one pass so comment-in-string tricks cannot desynchronize tokenization.
 */
function tokenizeSql(code) {
    const src = String(code || '');
    const tokens = [];
    const strippedParts = [];
    let hasUnclosedString = false;
    let hasUnclosedComment = false;
    let i = 0;

    while (i < src.length) {
        const ch = src[i];

        if (/\s/.test(ch)) {
            strippedParts.push(' ');
            i += 1;
            continue;
        }

        // Line comment: -- ... \n
        if (ch === '-' && src[i + 1] === '-') {
            i += 2;
            while (i < src.length && src[i] !== '\n') {
                i += 1;
            }
            strippedParts.push(' ');
            continue;
        }

        // Block comment: /* ... */
        if (ch === '/' && src[i + 1] === '*') {
            const closeIdx = src.indexOf('*/', i + 2);
            if (closeIdx === -1) {
                hasUnclosedComment = true;
                i = src.length;
            } else {
                i = closeIdx + 2;
            }
            strippedParts.push(' ');
            continue;
        }

        // Single-quoted string literal ('...''...')
        if (ch === "'") {
            let j = i + 1;
            let closed = false;
            while (j < src.length) {
                if (src[j] === "'") {
                    if (src[j + 1] === "'") {
                        j += 2;
                        continue;
                    }
                    closed = true;
                    j += 1;
                    break;
                }
                j += 1;
            }
            if (!closed) hasUnclosedString = true;
            tokens.push({ type: 'string', value: src.slice(i, j) });
            strippedParts.push(' __STR__ ');
            i = j;
            continue;
        }

        // Double-quoted or backtick-quoted identifier ("...""...", `...``...`)
        if (ch === '"' || ch === '`') {
            const quote = ch;
            let j = i + 1;
            let closed = false;
            while (j < src.length) {
                if (src[j] === quote) {
                    if (src[j + 1] === quote) {
                        j += 2;
                        continue;
                    }
                    closed = true;
                    j += 1;
                    break;
                }
                j += 1;
            }
            if (!closed) hasUnclosedString = true;
            tokens.push({ type: 'quoted_ident', value: src.slice(i, j) });
            strippedParts.push(' __IDENT__ ');
            i = j;
            continue;
        }

        // Bracket-quoted identifier ([...])
        if (ch === '[') {
            const closeIdx = src.indexOf(']', i + 1);
            if (closeIdx === -1) {
                hasUnclosedString = true;
                tokens.push({ type: 'quoted_ident', value: src.slice(i) });
                strippedParts.push(' __IDENT__ ');
                i = src.length;
            } else {
                tokens.push({ type: 'quoted_ident', value: src.slice(i, closeIdx + 1) });
                strippedParts.push(' __IDENT__ ');
                i = closeIdx + 1;
            }
            continue;
        }

        // Number literal
        if (/[0-9]/.test(ch)) {
            let j = i + 1;
            if (ch === '0' && (src[j] === 'x' || src[j] === 'X')) {
                j += 1;
                while (j < src.length && /[0-9a-fA-F]/.test(src[j])) j += 1;
            } else {
                while (j < src.length && /[0-9.]/.test(src[j])) j += 1;
            }
            const num = src.slice(i, j);
            tokens.push({ type: 'number', value: num });
            strippedParts.push(num);
            i = j;
            continue;
        }

        // Unquoted identifier / keyword
        if (/[A-Za-z_]/.test(ch)) {
            let j = i + 1;
            while (j < src.length && /[A-Za-z0-9_$]/.test(src[j])) {
                j += 1;
            }
            const raw = src.slice(i, j);
            tokens.push({ type: 'word', value: raw.toUpperCase(), raw });
            strippedParts.push(raw);
            i = j;
            continue;
        }

        // Punctuation / operator
        tokens.push({ type: 'punct', value: ch });
        strippedParts.push(ch);
        i += 1;
    }

    return {
        tokens,
        stripped: strippedParts.join('').replace(/\s+/g, ' ').trim(),
        hasUnclosedString,
        hasUnclosedComment,
    };
}

function stripSqlCommentsAndStrings(code) {
    return tokenizeSql(code).stripped;
}

function findForbiddenSqlTokenReason(tokens) {
    for (let i = 0; i < tokens.length; i += 1) {
        const tok = tokens[i];
        if (tok.type !== 'word') continue;

        if (SQL_FORBIDDEN_KEYWORDS.has(tok.value)) {
            return `Blocked SQL keyword/statement: ${tok.value}`;
        }

        if (tok.value === 'REPLACE') {
            const next = tokens[i + 1];
            const isScalarFn = next && next.type === 'punct' && next.value === '(';
            if (!isScalarFn) {
                return 'Blocked mutating SQL statement: REPLACE';
            }
        }

        if (tok.value === 'INTO') {
            const next = tokens[i + 1];
            if (next && next.type === 'word' && (next.value === 'OUTFILE' || next.value === 'DUMPFILE')) {
                return `Blocked SQL pattern: INTO ${next.value}`;
            }
        }
    }
    return null;
}

/**
 * Strip JS/TS comments, string literals, regex literals, and static template
 * text while keeping interpolated expressions inside `${...}` intact so threat
 * scanning does not falsely trigger on comments or benign string literals.
 */
function stripJsCommentsAndStrings(code) {
    const src = String(code || '');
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

    function scanTemplate(startIdx) {
        let j = startIdx + 1;
        out.push(' __STR__ ');
        while (j < src.length) {
            const ch = src[j];
            if (ch === '\\') {
                j += 2;
                continue;
            }
            if (ch === '`') {
                return j + 1;
            }
            if (ch === '$' && src[j + 1] === '{') {
                out.push(' ');
                j += 2;
                let depth = 1;
                let subStart = j;
                while (j < src.length && depth > 0) {
                    const c = src[j];
                    if (c === "'" || c === '"') {
                        const q = c;
                        j += 1;
                        while (j < src.length) {
                            if (src[j] === '\\') {
                                j += 2;
                                continue;
                            }
                            if (src[j] === q) {
                                j += 1;
                                break;
                            }
                            j += 1;
                        }
                        continue;
                    }
                    if (c === '`') {
                        // Nested template literal inside ${...}
                        if (j > subStart) {
                            out.push(stripJsCommentsAndStrings(src.slice(subStart, j)));
                        }
                        j = scanTemplate(j);
                        subStart = j;
                        continue;
                    }
                    if (c === '{') depth += 1;
                    else if (c === '}') {
                        depth -= 1;
                        if (depth === 0) {
                            if (j > subStart) {
                                out.push(stripJsCommentsAndStrings(src.slice(subStart, j)));
                            }
                            j += 1;
                            break;
                        }
                    }
                    j += 1;
                }
                out.push(' ');
                continue;
            }
            j += 1;
        }
        return j;
    }

    while (i < src.length) {
        const ch = src[i];

        if (/\s/.test(ch)) {
            out.push(ch);
            i += 1;
            continue;
        }

        // Line comment: // ...
        if (ch === '/' && src[i + 1] === '/') {
            i += 2;
            while (i < src.length && src[i] !== '\n') i += 1;
            out.push(' ');
            continue;
        }

        // Block comment: /* ... */
        if (ch === '/' && src[i + 1] === '*') {
            const closeIdx = src.indexOf('*/', i + 2);
            i = closeIdx === -1 ? src.length : closeIdx + 2;
            out.push(' ');
            continue;
        }

        // Single or double quoted string
        if (ch === "'" || ch === '"') {
            const quote = ch;
            i += 1;
            while (i < src.length) {
                if (src[i] === '\\') {
                    i += 2;
                    continue;
                }
                if (src[i] === quote) {
                    i += 1;
                    break;
                }
                i += 1;
            }
            out.push(' __STR__ ');
            prevTokenType = 'literal';
            continue;
        }

        // Template literal
        if (ch === '`') {
            i = scanTemplate(i);
            prevTokenType = 'literal';
            continue;
        }

        // Regex literal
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
            out.push(' __RE__ ');
            i = j;
            prevTokenType = 'literal';
            continue;
        }

        // Identifiers / keywords
        if (/[A-Za-z_$]/.test(ch)) {
            let j = i + 1;
            while (j < src.length && /[A-Za-z0-9_$]/.test(src[j])) j += 1;
            const word = src.slice(i, j);
            out.push(word);
            prevTokenType = regexPrefixKeywords.has(word) ? 'keyword' : 'ident';
            i = j;
            continue;
        }

        // Numbers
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

    return out.join('');
}

function getPatternsForLanguage(language) {
    switch (language) {
        case 'JavaScript/TypeScript':
        case 'Web':
            return JS_THREAT_PATTERNS;
        case 'Python':
            return PYTHON_THREAT_PATTERNS;
        case 'C/C++':
            return CPP_THREAT_PATTERNS;
        case 'Java':
            return JAVA_THREAT_PATTERNS;
        default:
            return [];
    }
}

function scanCode(code, language) {
    if (typeof code !== 'string' || !code.trim()) {
        return {
            safe: false,
            blockedReason: 'Code cannot be empty.',
        };
    }

    if (code.length > MAX_CODE_LENGTH) {
        return {
            safe: false,
            blockedReason: `Code exceeds maximum length of ${MAX_CODE_LENGTH} characters.`,
        };
    }

    if (language === 'SQL') {
        const { tokens } = tokenizeSql(code);
        const forbiddenReason = findForbiddenSqlTokenReason(tokens);
        if (forbiddenReason) {
            return {
                safe: false,
                blockedReason: forbiddenReason,
            };
        }
        return {
            safe: true,
            blockedReason: null,
        };
    }

    const scanTarget =
        language === 'JavaScript/TypeScript' || language === 'Web'
            ? stripJsCommentsAndStrings(code)
            : code;

    const patterns = getPatternsForLanguage(language);
    for (const rule of patterns) {
        if (rule.re.test(scanTarget)) {
            return {
                safe: false,
                blockedReason: rule.reason,
            };
        }
    }

    return {
        safe: true,
        blockedReason: null,
    };
}

module.exports = {
    MAX_CODE_LENGTH,
    scanCode,
    stripJsCommentsAndStrings,
    tokenizeSql,
    stripSqlCommentsAndStrings,
    findForbiddenSqlTokenReason,
};
