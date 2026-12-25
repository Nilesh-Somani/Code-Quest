const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const axios = require('axios');

const { scanCode } = require('../services/sandbox/threatScanner');
const { runCodeChallenge, buildPistonHarness } = require('../services/sandbox/codeRunner');

function restoreEnv(key, val) {
    if (val === undefined) delete process.env[key];
    else process.env[key] = val;
}

describe('Phase 6 - SQL threatScanner & sql.js native sandbox', () => {
    const origPiston = process.env.PISTON_API_URL;

    afterEach(() => {
        restoreEnv('PISTON_API_URL', origPiston);
    });

    it('blocks dangerous SQLite/SQL admin and mutating statements while allowing read-only SELECT/WITH', () => {
        const blockedQueries = [
            'DROP TABLE users;',
            'drop   table students;',
            'ALTER TABLE users ADD COLUMN role TEXT;',
            'TRUNCATE TABLE logs;',
            'DELETE FROM users WHERE id = 1;',
            'UPDATE users SET role = "admin";',
            'INSERT INTO users VALUES (1, "x");',
            'CREATE TABLE hack (x INT);',
            'REPLACE INTO users VALUES (1, "x");',
            'PRAGMA table_info(users);',
            'ATTACH DATABASE "/tmp/evil.db" AS evil;',
            'DETACH DATABASE evil;',
            'SELECT load_extension("evil.so");',
            'VACUUM;',
            'SELECT * FROM users INTO OUTFILE "/tmp/out.txt";',
            'SELECT LOAD_FILE("/etc/passwd");',
            'EXEC xp_cmdshell "whoami";',
        ];

        for (const q of blockedQueries) {
            const res = scanCode(q, 'SQL');
            assert.equal(res.safe, false, `Expected SQL query to be blocked: ${q}`);
            assert.ok(res.blockedReason);
        }

        const safeQueries = [
            'SELECT id, name, created_at, updated_at, is_deleted FROM users WHERE active = 1;',
            'WITH top_users AS (SELECT id, REPLACE(name, "a", "b") AS clean_name FROM users) SELECT * FROM top_users;',
        ];

        for (const q of safeQueries) {
            assert.deepEqual(scanCode(q, 'SQL'), { safe: true, blockedReason: null });
        }
    });

    it('executes SELECT, JOIN, GROUP BY, and empty-row queries against real sql.js even when PISTON_API_URL is set', async () => {
        process.env.PISTON_API_URL = 'http://localhost:2000/api/v2';

        const schemaSql = `
            CREATE TABLE departments (id INTEGER PRIMARY KEY, name TEXT);
            CREATE TABLE employees (id INTEGER PRIMARY KEY, name TEXT, dept_id INTEGER, salary INTEGER);
        `;

        const testCases = [
            {
                description: 'Engineering & Sales totals',
                isHidden: false,
                input: [
                    {
                        schemaSql,
                        seedSql: `
                            INSERT INTO departments VALUES (1, 'Engineering'), (2, 'Sales'), (3, 'Legal');
                            INSERT INTO employees VALUES
                                (1, 'Alice', 1, 120),
                                (2, 'Bob', 1, 100),
                                (3, 'Carol', 2, 90);
                        `,
                    },
                ],
                expected: [
                    { department: 'Engineering', headcount: 2, total_salary: 220 },
                    { department: 'Sales', headcount: 1, total_salary: 90 },
                ],
            },
            {
                description: 'Empty employees returns empty array',
                isHidden: true,
                input: [
                    {
                        setupSql: `
                            ${schemaSql}
                            INSERT INTO departments VALUES (1, 'Engineering');
                        `,
                    },
                ],
                expected: [],
            },
            {
                description: 'Raw SQL string setup format',
                isHidden: false,
                input: [
                    `${schemaSql}
                     INSERT INTO departments VALUES (1, 'Ops');
                     INSERT INTO employees VALUES (10, 'Dan', 1, 75);`,
                ],
                expected: [{ department: 'Ops', headcount: 1, total_salary: 75 }],
            },
        ];

        const goodQuery = `
            WITH dept_stats AS (
                SELECT d.name AS department, COUNT(e.id) AS headcount, SUM(e.salary) AS total_salary
                FROM departments d
                INNER JOIN employees e ON e.dept_id = d.id
                GROUP BY d.id, d.name
            )
            SELECT department, headcount, total_salary
            FROM dept_stats
            ORDER BY total_salary DESC;
        `;

        const res = await runCodeChallenge({
            code: goodQuery,
            language: 'SQL',
            functionName: 'query',
            testCases,
            maskHidden: true,
        });

        assert.equal(res.ok, true);
        assert.equal(res.blocked, false);
        assert.equal(res.passedCount, 3);
        assert.equal(res.totalCount, 3);
        assert.equal(res.allPassed, true);
        assert.deepEqual(res.results[0].actual, testCases[0].expected);
        assert.equal(res.results[1].isHidden, true);
        assert.equal(res.results[1].passed, true);
        assert.equal(res.results[1].actual, undefined);
    });

    it('handles wrong SQL query, SQL syntax error, stacked queries, and threatScanner blocks', async () => {
        delete process.env.PISTON_API_URL;

        const testCases = [
            {
                description: 'Active users',
                isHidden: false,
                setupSql: 'CREATE TABLE users (id INT, name TEXT, active INT); INSERT INTO users VALUES (1, "Ada", 1), (2, "Bob", 0);',
                expected: [{ id: 1, name: 'Ada' }],
            },
        ];

        const wrongRes = await runCodeChallenge({
            code: 'SELECT id, name FROM users;',
            language: 'SQL',
            testCases,
        });
        assert.equal(wrongRes.ok, true);
        assert.equal(wrongRes.allPassed, false);
        assert.equal(wrongRes.passedCount, 0);

        const syntaxRes = await runCodeChallenge({
            code: 'SELCT id, name FORM users;',
            language: 'SQL',
            testCases,
        });
        assert.equal(syntaxRes.ok, false);
        assert.equal(syntaxRes.allPassed, false);
        assert.ok(syntaxRes.error);

        const stackedRes = await runCodeChallenge({
            code: 'SELECT 1; SELECT 2;',
            language: 'SQL',
            testCases,
        });
        assert.equal(stackedRes.ok, false);
        assert.match(stackedRes.error, /Multiple SQL statements/i);

        for (const threat of [
            'DROP TABLE users;',
            'PRAGMA user_version = 1;',
            'ATTACH DATABASE ":memory:" AS aux;',
        ]) {
            const blockedRes = await runCodeChallenge({
                code: threat,
                language: 'SQL',
                testCases,
            });
            assert.equal(blockedRes.ok, false);
            assert.equal(blockedRes.blocked, true);
            assert.ok(blockedRes.blockedReason);
        }
    });
});

describe('Phase 6 - Java & C/C++ Piston Integration', () => {
    const origPiston = process.env.PISTON_API_URL;
    const origAxiosPost = axios.post;

    afterEach(() => {
        restoreEnv('PISTON_API_URL', origPiston);
        axios.post = origAxiosPost;
    });

    it('keeps PISTON_API_URL error for Java and C/C++ when unset', async () => {
        delete process.env.PISTON_API_URL;

        for (const language of ['Java', 'C/C++']) {
            const res = await runCodeChallenge({
                code: 'int add(int a, int b) { return a + b; }',
                language,
                functionName: 'add',
                testCases: [{ input: [1, 2], expected: 3 }],
            });
            assert.equal(res.ok, false);
            assert.match(res.error, /PISTON_API_URL/);
            assert.match(res.error, /SQL/);
        }
    });

    it('builds C++ typed harness and parses __CQ_RESULT__ via mocked Piston API', async () => {
        process.env.PISTON_API_URL = 'http://localhost:2000/api/v2';

        let capturedPayload = null;
        axios.post = async (url, payload) => {
            capturedPayload = { url, payload };
            const markerMatch = String(payload.files[0].content || '').match(
                /__CQ_RES_[a-f0-9]{24}__/
            );
            assert.ok(markerMatch, 'Expected per-run nonce marker in C++ harness');
            return {
                data: {
                    compile: { code: 0, stderr: '' },
                    run: {
                        code: 0,
                        stdout: `debug trace\n${markerMatch[0]}[{"actual":6,"error":null},{"actual":0,"error":null}]\n`,
                        stderr: '',
                    },
                },
            };
        };

        const cppCode = `
int sumPositive(vector<int> nums) {
    int total = 0;
    for (int n : nums) if (n > 0) total += n;
    return total;
}`;
        const testCases = [
            { input: [[1, -2, 2, 3]], expected: 6, description: 'positives', isHidden: false },
            { input: [[]], expected: 0, description: 'empty', isHidden: true },
        ];

        const res = await runCodeChallenge({
            code: cppCode,
            language: 'C/C++',
            functionName: 'sumPositive',
            testCases,
            maskHidden: true,
        });

        assert.equal(capturedPayload.url, 'http://localhost:2000/api/v2/execute');
        assert.equal(capturedPayload.payload.language, 'c++');
        assert.equal(capturedPayload.payload.files[0].name, 'main.cpp');
        assert.match(capturedPayload.payload.files[0].content, /__cq_to_json/);
        assert.match(capturedPayload.payload.files[0].content, /vector<int>\{1, -2, 2, 3\}/);
        assert.match(capturedPayload.payload.files[0].content, /vector<int>\{\}/);

        assert.equal(res.ok, true);
        assert.equal(res.passedCount, 2);
        assert.equal(res.allPassed, true);
        assert.equal(res.stdout, 'debug trace');
        assert.equal(res.results[1].actual, undefined);
    });

    it('builds Java typed harness (class Solution & bare static method) and reports compile errors', async () => {
        process.env.PISTON_API_URL = 'http://localhost:2000/api/v2';

        const bareStaticHarness = buildPistonHarness({
            code: 'public static int sumList(List<Integer> nums) { int s = 0; for (int n : nums) s += n; return s; }',
            language: 'Java',
            functionName: 'sumList',
            testCases: [
                { input: [[1, 2, 3]], expected: 6 },
                { input: [[]], expected: 0 },
            ],
        });
        assert.match(bareStaticHarness, /class Solution/);
        assert.match(bareStaticHarness, /public class Main/);
        assert.match(bareStaticHarness, /Arrays\.asList\(1, 2, 3\)/);
        assert.match(bareStaticHarness, /Collections\.emptyList\(\)/);

        let capturedPayload = null;
        axios.post = async (_url, payload) => {
            capturedPayload = payload;
            const markerMatch = String(payload.files[0].content || '').match(
                /__CQ_RES_[a-f0-9]{24}__/
            );
            assert.ok(markerMatch, 'Expected per-run nonce marker in Java harness');
            return {
                data: {
                    compile: { code: 0, stderr: '' },
                    run: {
                        code: 0,
                        stdout: `${markerMatch[0]}[{"actual":"olleh","error":null}]\n`,
                    },
                },
            };
        };

        const res = await runCodeChallenge({
            code: 'public class Solution {\n  public String reverseStr(String s) {\n    return new StringBuilder(s).reverse().toString();\n  }\n}',
            language: 'Java',
            functionName: 'reverseStr',
            testCases: [{ input: ['hello'], expected: 'olleh', description: 'word' }],
        });

        assert.equal(capturedPayload.language, 'java');
        assert.equal(capturedPayload.files[0].name, 'Main.java');
        assert.equal(capturedPayload.files[0].content.includes('public class Solution'), false);
        assert.equal(res.ok, true);
        assert.equal(res.allPassed, true);

        // Compile error handling
        axios.post = async () => ({
            data: {
                compile: { code: 1, stderr: 'Main.java:10: error: cannot find symbol' },
                run: {},
            },
        });
        const compileErr = await runCodeChallenge({
            code: 'class Solution { int f() { return unknownVar; } }',
            language: 'Java',
            functionName: 'f',
            testCases: [{ input: [], expected: 0 }],
        });
        assert.equal(compileErr.ok, false);
        assert.match(compileErr.error, /cannot find symbol/);
    });

    it('supports full-program stdin/stdout mode when functionName === "main" for Java & C/C++', async () => {
        process.env.PISTON_API_URL = 'http://localhost:2000/api/v2';

        const calls = [];
        axios.post = async (_url, payload) => {
            calls.push(payload);
            const nums = String(payload.stdin || '')
                .trim()
                .split(/\s+/)
                .map(Number);
            return {
                data: {
                    compile: { code: 0, stderr: '' },
                    run: { code: 0, stdout: `${nums[0] + nums[1]}\n`, stderr: '' },
                },
            };
        };

        const cppMain = `
#include <iostream>
int main() {
    int a, b;
    std::cin >> a >> b;
    std::cout << (a + b) << std::endl;
    return 0;
}`;

        const res = await runCodeChallenge({
            code: cppMain,
            language: 'C/C++',
            functionName: 'main',
            testCases: [
                { input: ['3 4\n'], expected: '7', description: '3+4', isHidden: false },
                { input: ['10 20\n'], expected: '30', description: '10+20', isHidden: true },
            ],
            maskHidden: true,
        });

        assert.equal(calls.length, 2);
        assert.equal(calls[0].files[0].content, cppMain);
        assert.equal(calls[0].stdin, '3 4\n');
        assert.equal(calls[1].stdin, '10 20\n');
        assert.equal(res.ok, true);
        assert.equal(res.passedCount, 2);
        assert.equal(res.allPassed, true);
        assert.equal(res.results[0].actual, '7');
        assert.equal(res.results[1].actual, undefined);
    });
});

describe('Phase 6 - Sandbox Security Regression Tests', () => {
    const origPiston = process.env.PISTON_API_URL;
    const origAxiosPost = axios.post;

    afterEach(() => {
        restoreEnv('PISTON_API_URL', origPiston);
        axios.post = origAxiosPost;
    });

    it('JS VM isolation blocks console.log["construc"+"tor"](...), leaves process.env undefined, and isolates prototype mutations', async () => {
        delete process.env.PISTON_API_URL;

        const ctorEscapeRes = await runCodeChallenge({
            code: `function solve() { return console.log['construc' + 'tor']('return 1')(); }`,
            language: 'JavaScript/TypeScript',
            functionName: 'solve',
            testCases: [{ input: [], expected: 1 }],
        });
        assert.equal(ctorEscapeRes.ok, true);
        assert.equal(ctorEscapeRes.allPassed, false);
        assert.equal(ctorEscapeRes.passedCount, 0);
        assert.match(
            ctorEscapeRes.results[0].error || '',
            /Code generation from strings disallowed/i
        );

        const processEnvRes = await runCodeChallenge({
            code: `
function solve() {
    const proc = this['pro' + 'cess'];
    return {
        procType: typeof proc,
        envType: proc ? typeof proc.env : 'undefined',
    };
}`,
            language: 'JavaScript/TypeScript',
            functionName: 'solve',
            testCases: [
                {
                    input: [],
                    expected: { procType: 'undefined', envType: 'undefined' },
                },
            ],
        });
        assert.equal(processEnvRes.ok, true);
        assert.equal(processEnvRes.allPassed, true);
        assert.deepEqual(processEnvRes.results[0].actual, {
            procType: 'undefined',
            envType: 'undefined',
        });

        const protoRes = await runCodeChallenge({
            code: `
function solve(n) {
    if (n === 0) {
        Array.prototype.cqLeaked = 'leaked';
    }
    return Array.prototype.cqLeaked || 'clean';
}`,
            language: 'JavaScript/TypeScript',
            functionName: 'solve',
            testCases: [
                { input: [0], expected: 'leaked', description: 'mutates prototype in case 0' },
                { input: [1], expected: 'clean', description: 'fresh VM context in case 1' },
            ],
        });
        assert.equal(protoRes.ok, true);
        assert.equal(protoRes.allPassed, true);
        assert.equal(protoRes.passedCount, 2);
        assert.equal(protoRes.results[0].actual, 'leaked');
        assert.equal(protoRes.results[1].actual, 'clean');
    });

    it('Python AST escape blocks gi_frame and _attr attribute traversal', async () => {
        delete process.env.PISTON_API_URL;

        const giFrameRes = await runCodeChallenge({
            code: 'def solve():\n    g = (x for x in [1])\n    return g.gi_frame',
            language: 'Python',
            functionName: 'solve',
            testCases: [{ input: [], expected: null }],
        });
        assert.equal(giFrameRes.ok, false);
        assert.equal(giFrameRes.allPassed, false);
        assert.match(giFrameRes.error, /gi_frame.*forbidden/i);

        const privAttrRes = await runCodeChallenge({
            code: 'def solve(x):\n    return x._attr',
            language: 'Python',
            functionName: 'solve',
            testCases: [{ input: [1], expected: null }],
        });
        assert.equal(privAttrRes.ok, false);
        assert.equal(privAttrRes.allPassed, false);
        assert.match(privAttrRes.error, /_attr.*forbidden/i);
    });

    it('SQL blocks stacked/CTE mutations, allows string literals containing DELETE, and times out WITH RECURSIVE loops cleanly', async () => {
        delete process.env.PISTON_API_URL;

        const sqlTests = [
            {
                description: 'Users table',
                isHidden: false,
                setupSql: 'CREATE TABLE users (id INT, name TEXT); INSERT INTO users VALUES (1, "Ada");',
                expected: [{ msg: 'DELETE FROM users' }],
            },
        ];

        const stackedAttack = await runCodeChallenge({
            code: "SELECT '/*' ; DELETE/**/FROM users ; SELECT '*/'",
            language: 'SQL',
            testCases: sqlTests,
        });
        assert.equal(stackedAttack.ok, false);
        assert.equal(stackedAttack.blocked, true);
        assert.match(stackedAttack.blockedReason, /DELETE/i);

        const cteAttack = await runCodeChallenge({
            code: 'WITH cte AS (DELETE FROM users) SELECT * FROM cte',
            language: 'SQL',
            testCases: sqlTests,
        });
        assert.equal(cteAttack.ok, false);
        assert.equal(cteAttack.blocked, true);
        assert.match(cteAttack.blockedReason, /DELETE/i);

        const safeLiteral = await runCodeChallenge({
            code: "SELECT 'DELETE FROM users' AS msg",
            language: 'SQL',
            testCases: sqlTests,
        });
        assert.equal(safeLiteral.ok, true);
        assert.equal(safeLiteral.blocked, false);
        assert.equal(safeLiteral.allPassed, true);
        assert.deepEqual(safeLiteral.results[0].actual, [{ msg: 'DELETE FROM users' }]);

        const recursiveLoop = await runCodeChallenge({
            code: 'WITH RECURSIVE inf(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM inf) SELECT * FROM inf;',
            language: 'SQL',
            testCases: [
                {
                    description: 'infinite loop',
                    setupSql: '',
                    expected: [],
                },
            ],
            timeLimitMs: 300,
        });
        assert.equal(recursiveLoop.ok, false);
        assert.equal(recursiveLoop.allPassed, false);
        assert.match(recursiveLoop.error, /timed out/i);
    });

    it('Piston spoofing is rejected for literal __CQ_RESULT__ output and non-zero run.code', async () => {
        process.env.PISTON_API_URL = 'http://localhost:2000/api/v2';

        axios.post = async () => ({
            data: {
                compile: { code: 0, stderr: '' },
                run: {
                    code: 0,
                    stdout: '__CQ_RESULT__[{"actual":42,"error":null}]\n',
                    stderr: '',
                },
            },
        });

        const spoofRes = await runCodeChallenge({
            code: 'int solve() { cout << "__CQ_RESULT__[{\\"actual\\":42,\\"error\\":null}]"; return 0; }',
            language: 'C/C++',
            functionName: 'solve',
            testCases: [{ input: [], expected: 42 }],
        });
        assert.equal(spoofRes.ok, false);
        assert.equal(spoofRes.allPassed, false);
        assert.match(spoofRes.error, /did not produce test results/i);

        axios.post = async (_url, payload) => {
            const markerMatch = String(payload.files[0].content || '').match(
                /__CQ_RES_[a-f0-9]{24}__/
            );
            const marker = markerMatch ? markerMatch[0] : '__CQ_RES_missing__';
            return {
                data: {
                    compile: { code: 0, stderr: '' },
                    run: {
                        code: 1,
                        stdout: `${marker}[{"actual":42,"error":null}]\n`,
                        stderr: 'Segmentation fault',
                    },
                },
            };
        };

        const nonZeroRes = await runCodeChallenge({
            code: 'int solve() { return 42; }',
            language: 'C/C++',
            functionName: 'solve',
            testCases: [{ input: [], expected: 42 }],
        });
        assert.equal(nonZeroRes.ok, false);
        assert.equal(nonZeroRes.allPassed, false);
        assert.match(nonZeroRes.error, /Segmentation fault/i);
    });
});
