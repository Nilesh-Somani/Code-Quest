const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const Question = require('../models/Question');
const { SUPPORTED_LANGUAGES, TIERS, DIFFS, TOPICS_BY_LANGUAGE } = require('../utils/ranks');
const { getBlankMarker, hasBlankMarker } = require('../utils/fillBlank');
const {
    computeContentHash,
    normalizeQuestionText,
    extractTokens,
    jaccardSimilarity,
    validateQuestionStructure,
    checkLevelAlignment,
} = require('../services/questions/dedupAndLevelCheck');
const { runCodeChallenge, buildPistonHarness } = require('../services/sandbox/codeRunner');
const { verifyBlogSubmission, verifyQuizSubmission } = require('../services/moderation/contentVerifier');
const { INITIAL_QUESTIONS } = require('../scripts/seedInitialQuestions');
const { EXPANDED_QUESTIONS, seedExpandedQuestions } = require('../scripts/seedExpandedQuestions');
const { STARTER_BLOGS, STARTER_QUIZZES } = require('../scripts/seedCommunity');

const SQL_REFERENCE_SOLUTIONS = {
    'Filtering & Sorting': `
        SELECT username, xp
        FROM players
        WHERE active = 1 AND xp >= 200
        ORDER BY xp DESC, username ASC;
    `,
    'Joins & Relations': `
        SELECT c.title, COUNT(e.id) AS enrolled_count
        FROM courses c
        LEFT JOIN enrollments e ON e.course_id = c.id
        GROUP BY c.id, c.title
        ORDER BY enrolled_count DESC, c.title ASC;
    `,
    'Aggregations & Grouping': `
        SELECT category, SUM(amount) AS total_revenue
        FROM orders
        WHERE status = 'completed'
        GROUP BY category
        HAVING SUM(amount) > 100
        ORDER BY total_revenue DESC, category ASC;
    `,
    'Subqueries & Indexing': `
        SELECT e.name, e.department, e.salary
        FROM employees e
        WHERE e.salary > (
            SELECT AVG(e2.salary)
            FROM employees e2
            WHERE e2.department = e.department
        )
        ORDER BY e.salary DESC, e.name ASC;
    `,
};

const JS_WEB_REFERENCE_SOLUTIONS = {
    sumUnique: `
        function sumUnique(nums) {
            const freq = new Map();
            for (const n of nums) freq.set(n, (freq.get(n) || 0) + 1);
            let sum = 0;
            for (const [n, count] of freq.entries()) {
                if (count === 1) sum += n;
            }
            return sum;
        }
    `,
    isPalindrome: `
        function isPalindrome(str) {
            const clean = String(str).toLowerCase().replace(/[^a-z0-9]/g, '');
            let l = 0, r = clean.length - 1;
            while (l < r) {
                if (clean[l] !== clean[r]) return false;
                l += 1;
                r -= 1;
            }
            return true;
        }
    `,
    flattenOnce: `
        function flattenOnce(arr) {
            const out = [];
            for (const item of arr) {
                if (Array.isArray(item)) {
                    for (const inner of item) out.push(inner);
                } else {
                    out.push(item);
                }
            }
            return out;
        }
    `,
    countWords: `
        function countWords(text) {
            const trimmed = String(text).trim();
            if (!trimmed) return {};
            const counts = {};
            for (const word of trimmed.split(/\\s+/)) {
                const key = word.toLowerCase();
                counts[key] = (counts[key] || 0) + 1;
            }
            return counts;
        }
    `,
    slugifyTitle: `
        function slugifyTitle(title) {
            return String(title)
                .trim()
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, '-')
                .replace(/^-+|-+$/g, '');
        }
    `,
    parseQueryString: `
        function parseQueryString(query) {
            const raw = String(query || '').replace(/^\\?/, '').trim();
            if (!raw) return {};
            const out = {};
            for (const pair of raw.split('&')) {
                if (!pair) continue;
                const eqIdx = pair.indexOf('=');
                if (eqIdx === -1) {
                    out[decodeURIComponent(pair)] = '';
                } else {
                    const k = decodeURIComponent(pair.slice(0, eqIdx));
                    const v = decodeURIComponent(pair.slice(eqIdx + 1));
                    out[k] = v;
                }
            }
            return out;
        }
    `,
};

const PYTHON_REFERENCE_SOLUTIONS = {
    count_vowels: `
def count_vowels(text):
    return sum(1 for ch in text.lower() if ch in "aeiou")
`,
    find_max_pair: `
def find_max_pair(nums):
    s = sorted(nums)
    return max(s[0] * s[1], s[-1] * s[-2])
`,
    merge_sorted_unique: `
def merge_sorted_unique(a, b):
    return sorted(set(a) | set(b))
`,
};

describe('Phase 6 - Expanded Question Pack Integrity', () => {
    it('contains >= 180 curated questions covering all 6 languages, 54 cells, 30 topics, and length-matched blanks', () => {
        assert.ok(
            EXPANDED_QUESTIONS.length >= 180,
            `Expected at least 180 expanded questions, got ${EXPANDED_QUESTIONS.length}`
        );

        const byLang = {};
        const byLangType = {};
        const seenTiers = new Set();
        const seenDiffs = new Set();

        for (const q of EXPANDED_QUESTIONS) {
            byLang[q.language] = (byLang[q.language] || 0) + 1;
            const ltKey = `${q.language}:${q.type}`;
            byLangType[ltKey] = (byLangType[ltKey] || 0) + 1;
            seenTiers.add(q.tier);
            seenDiffs.add(q.difficulty);
        }

        for (const lang of SUPPORTED_LANGUAGES) {
            assert.ok((byLang[lang] || 0) > 0, `Missing expanded questions for ${lang}`);
        }
        for (const tier of TIERS) {
            assert.equal(seenTiers.has(tier), true, `Missing tier ${tier}`);
        }
        for (const diff of DIFFS) {
            assert.equal(seenDiffs.has(diff), true, `Missing difficulty ${diff}`);
        }

        assert.ok(byLang['JavaScript/TypeScript'] >= 24);
        assert.ok((byLangType['JavaScript/TypeScript:CodeChallenge'] || 0) >= 4);
        assert.ok((byLangType['JavaScript/TypeScript:FindTheBug'] || 0) >= 5);
        assert.ok((byLangType['JavaScript/TypeScript:FillInBlank'] || 0) >= 5);
        assert.ok((byLangType['JavaScript/TypeScript:Puzzle'] || 0) >= 5);
        assert.ok((byLangType['JavaScript/TypeScript:MCQ'] || 0) >= 5);

        assert.ok(byLang['SQL'] >= 24);
        assert.ok((byLangType['SQL:CodeChallenge'] || 0) >= 4);
        assert.ok((byLangType['SQL:FindTheBug'] || 0) >= 5);
        assert.ok((byLangType['SQL:FillInBlank'] || 0) >= 5);
        assert.ok((byLangType['SQL:Puzzle'] || 0) >= 5);
        assert.ok((byLangType['SQL:MCQ'] || 0) >= 5);

        assert.ok(byLang['Python'] >= 12);
        assert.ok((byLangType['Python:CodeChallenge'] || 0) >= 3);

        assert.ok(byLang['Java'] >= 12);
        assert.ok((byLangType['Java:CodeChallenge'] || 0) >= 3);

        assert.ok(byLang['C/C++'] >= 12);
        assert.ok((byLangType['C/C++:CodeChallenge'] || 0) >= 3);

        assert.ok(byLang['Web'] >= 10);
        assert.ok((byLangType['Web:CodeChallenge'] || 0) >= 2);
        assert.ok((byLangType['Web:FindTheBug'] || 0) >= 2);
        assert.ok((byLangType['Web:FillInBlank'] || 0) >= 2);
        assert.ok((byLangType['Web:Puzzle'] || 0) >= 2);

        const combinedQuestions = [...INITIAL_QUESTIONS, ...EXPANDED_QUESTIONS];

        // Verify all 54 (language, tier, difficulty) cells have >= 3 questions
        let checkedCells = 0;
        for (const lang of SUPPORTED_LANGUAGES) {
            for (const tier of TIERS) {
                for (const diff of DIFFS) {
                    checkedCells += 1;
                    const count = combinedQuestions.filter(
                        (q) => q.language === lang && q.tier === tier && q.difficulty === diff
                    ).length;
                    assert.ok(
                        count >= 3,
                        `Expected >= 3 questions in cell (${lang}, ${tier}, ${diff}), got ${count}`
                    );
                }
            }
        }
        assert.equal(checkedCells, 54);

        // Verify all 30 (language, topic) pairs across TOPICS_BY_LANGUAGE have >= 2 questions
        let checkedTopics = 0;
        for (const lang of SUPPORTED_LANGUAGES) {
            const topics = TOPICS_BY_LANGUAGE[lang] || [];
            for (const topic of topics) {
                checkedTopics += 1;
                const count = combinedQuestions.filter(
                    (q) => q.language === lang && q.topic === topic
                ).length;
                assert.ok(
                    count >= 2,
                    `Expected >= 2 questions for topic (${lang}, ${topic}), got ${count}`
                );
            }
        }
        assert.equal(checkedTopics, 30);

        // Verify all FillInBlank questions in INITIAL_QUESTIONS, EXPANDED_QUESTIONS, and STARTER_QUIZZES
        // have exact length-matched `_` markers via hasBlankMarker / getBlankMarker
        const assertExactBlankMarker = (label, primaryText, codeBlock, blankAnswer) => {
            const expectedMarker = getBlankMarker(blankAnswer);
            const exactMarkerRe = new RegExp(`(?<!_)${expectedMarker}(?!_)`);
            const inPrimary =
                hasBlankMarker(primaryText, blankAnswer) &&
                exactMarkerRe.test(String(primaryText || ''));
            const inCode =
                hasBlankMarker(codeBlock, blankAnswer) &&
                exactMarkerRe.test(String(codeBlock || ''));
            assert.ok(
                inPrimary || inCode,
                `${label} expected exact ${expectedMarker.length}-char blank marker "${expectedMarker}" for answer "${blankAnswer}"`
            );
        };

        for (let i = 0; i < INITIAL_QUESTIONS.length; i += 1) {
            const q = INITIAL_QUESTIONS[i];
            if (q.type !== 'FillInBlank') continue;
            assertExactBlankMarker(`INITIAL[#${i} ${q.language}]`, q.question, q.codeBlock, q.blankAnswer);
        }
        for (let i = 0; i < EXPANDED_QUESTIONS.length; i += 1) {
            const q = EXPANDED_QUESTIONS[i];
            if (q.type !== 'FillInBlank') continue;
            assertExactBlankMarker(`EXPANDED[#${i} ${q.language}]`, q.question, q.codeBlock, q.blankAnswer);
        }
        for (const quiz of STARTER_QUIZZES) {
            for (let i = 0; i < quiz.questions.length; i += 1) {
                const item = quiz.questions[i];
                if (item.type !== 'FillInBlank') continue;
                assertExactBlankMarker(
                    `STARTER_QUIZ[${quiz.slug}#${i}]`,
                    item.prompt,
                    item.codeBlock,
                    item.blankAnswer
                );
            }
        }
    });

    it('passes validateQuestionStructure, checkLevelAlignment (score 100), valid topics, and has zero duplicate hashes or high Jaccard collisions', () => {
        const seenHashes = new Set(INITIAL_QUESTIONS.map((q) => computeContentHash(q)));
        const tokensByBucket = new Map();

        for (const q of INITIAL_QUESTIONS) {
            const bucket = `${q.language}:${q.tier}`;
            if (!tokensByBucket.has(bucket)) tokensByBucket.set(bucket, []);
            const tokens = extractTokens(`${q.topic || ''} ${normalizeQuestionText(q)}`);
            tokensByBucket.get(bucket).push({ label: `${q.language}/${q.type}`, tokens });
        }

        for (let i = 0; i < EXPANDED_QUESTIONS.length; i += 1) {
            const q = EXPANDED_QUESTIONS[i];
            const label = `[#${i} ${q.language}/${q.tier}/${q.type}/${q.topic}]`;

            const struct = validateQuestionStructure(q);
            assert.equal(struct.valid, true, `${label} structure error: ${struct.errors.join(', ')}`);

            const align = checkLevelAlignment(q);
            assert.equal(align.aligned, true, `${label} alignment failed: ${align.reason}`);
            assert.equal(align.score, 100, `${label} alignment score ${align.score}: ${align.reason}`);

            const allowedTopics = TOPICS_BY_LANGUAGE[q.language] || [];
            assert.equal(
                allowedTopics.includes(q.topic),
                true,
                `${label} invalid topic "${q.topic}" for ${q.language}`
            );

            const hash = computeContentHash(q);
            assert.equal(seenHashes.has(hash), false, `${label} duplicate contentHash detected`);
            seenHashes.add(hash);

            const bucket = `${q.language}:${q.tier}`;
            const candidateTokens = extractTokens(`${q.topic || ''} ${normalizeQuestionText(q)}`);
            const existing = tokensByBucket.get(bucket) || [];
            for (const item of existing) {
                const sim = jaccardSimilarity(candidateTokens, item.tokens);
                assert.ok(
                    sim < 0.72,
                    `${label} too similar (${sim.toFixed(2)}) to ${item.label}`
                );
            }
            existing.push({ label, tokens: candidateTokens });
            tokensByBucket.set(bucket, existing);
        }
    });

    it('executes ALL SQL CodeChallenge questions against sql.js and passes 100%', async () => {
        const sqlChallenges = EXPANDED_QUESTIONS.filter(
            (q) => q.language === 'SQL' && q.type === 'CodeChallenge'
        );
        assert.ok(sqlChallenges.length >= 4);

        for (const q of sqlChallenges) {
            assert.equal(q.functionName, 'sql_query');
            const refSql = SQL_REFERENCE_SOLUTIONS[q.topic];
            assert.ok(refSql, `Missing reference SQL solution for topic "${q.topic}"`);

            const res = await runCodeChallenge({
                code: refSql,
                language: 'SQL',
                functionName: q.functionName,
                testCases: q.testCases,
                timeLimitMs: q.timeLimitMs,
            });
            assert.equal(res.ok, true, `SQL challenge "${q.topic}" failed: ${res.error || res.blockedReason}`);
            assert.equal(
                res.allPassed,
                true,
                `SQL challenge "${q.topic}" did not pass all cases: ${JSON.stringify(res.results)}`
            );
        }
    });

    it('executes ALL JavaScript/TypeScript and Web CodeChallenge questions and passes 100%', async () => {
        const jsChallenges = EXPANDED_QUESTIONS.filter(
            (q) =>
                (q.language === 'JavaScript/TypeScript' || q.language === 'Web') &&
                q.type === 'CodeChallenge'
        );
        assert.ok(jsChallenges.length >= 6);

        for (const q of jsChallenges) {
            const refCode = JS_WEB_REFERENCE_SOLUTIONS[q.functionName];
            assert.ok(refCode, `Missing reference JS/Web solution for "${q.functionName}"`);

            const res = await runCodeChallenge({
                code: refCode,
                language: q.language,
                functionName: q.functionName,
                testCases: q.testCases,
                timeLimitMs: q.timeLimitMs,
            });
            assert.equal(res.ok, true, `${q.language} "${q.functionName}" error: ${res.error || res.blockedReason}`);
            assert.equal(
                res.allPassed,
                true,
                `${q.language} "${q.functionName}" failed tests: ${JSON.stringify(res.results)}`
            );
        }
    });

    it('executes ALL Python CodeChallenge questions in the Python sandbox and passes 100%', async () => {
        const pyChallenges = EXPANDED_QUESTIONS.filter(
            (q) => q.language === 'Python' && q.type === 'CodeChallenge'
        );
        assert.ok(pyChallenges.length >= 3);

        for (const q of pyChallenges) {
            const refCode = PYTHON_REFERENCE_SOLUTIONS[q.functionName];
            assert.ok(refCode, `Missing reference Python solution for "${q.functionName}"`);

            const res = await runCodeChallenge({
                code: refCode,
                language: 'Python',
                functionName: q.functionName,
                testCases: q.testCases,
                timeLimitMs: q.timeLimitMs,
            });
            assert.equal(res.ok, true, `Python "${q.functionName}" error: ${res.error || res.blockedReason}`);
            assert.equal(
                res.allPassed,
                true,
                `Python "${q.functionName}" failed tests: ${JSON.stringify(res.results)}`
            );
        }
    });

    it('builds valid Piston harnesses for Java and C/C++ CodeChallenge questions', () => {
        const javaChallenges = EXPANDED_QUESTIONS.filter(
            (q) => q.language === 'Java' && q.type === 'CodeChallenge'
        );
        const cppChallenges = EXPANDED_QUESTIONS.filter(
            (q) => q.language === 'C/C++' && q.type === 'CodeChallenge'
        );
        assert.ok(javaChallenges.length >= 3);
        assert.ok(cppChallenges.length >= 3);

        for (const q of javaChallenges) {
            assert.match(q.starterCode, /class\s+Solution/);
            assert.match(q.starterCode, /public\s+static/);
            const harness = buildPistonHarness({
                code: q.starterCode,
                language: 'Java',
                functionName: q.functionName,
                testCases: q.testCases,
            });
            assert.match(harness, /public class Main/);
            assert.match(harness, /__CQ_RESULT__/);
        }

        for (const q of cppChallenges) {
            const harness = buildPistonHarness({
                code: q.starterCode,
                language: 'C/C++',
                functionName: q.functionName,
                testCases: q.testCases,
            });
            assert.match(harness, /int main\(\)/);
            assert.match(harness, /__CQ_RESULT__/);
        }
    });

    describe('seedExpandedQuestions DB insertion pipeline', () => {
        const origFindOne = Question.findOne;
        const origFind = Question.find;
        const origSave = Question.prototype.save;

        afterEach(() => {
            Question.findOne = origFindOne;
            Question.find = origFind;
            Question.prototype.save = origSave;
        });

        it('inserts all expanded questions via checkAndInsertQuestion without errors', async () => {
            const insertedDocs = [];

            Question.findOne = ({ contentHash }) => ({
                select: () => ({
                    lean: async () => insertedDocs.find((d) => d.contentHash === contentHash) || null,
                }),
            });
            Question.find = ({ language, tier }) => ({
                select: () => ({
                    limit: () => ({
                        lean: async () =>
                            insertedDocs.filter((d) => d.language === language && d.tier === tier),
                    }),
                }),
            });
            Question.prototype.save = async function mockSave() {
                insertedDocs.push(this);
                return this;
            };

            const summary = await seedExpandedQuestions();
            assert.equal(summary.total, EXPANDED_QUESTIONS.length);
            assert.equal(summary.inserted, EXPANDED_QUESTIONS.length);
            assert.equal(summary.skipped, 0);
            assert.deepEqual(summary.errors, []);
        });
    });
});

describe('Phase 6 - Starter Community Blogs & Quizzes', () => {
    let savedAiApiKey;

    beforeEach(() => {
        savedAiApiKey = process.env.AI_API_KEY;
        delete process.env.AI_API_KEY;
    });

    afterEach(() => {
        if (savedAiApiKey === undefined) {
            delete process.env.AI_API_KEY;
        } else {
            process.env.AI_API_KEY = savedAiApiKey;
        }
    });

    it('STARTER_BLOGS has 4 rich articles with code blocks that pass verifyBlogSubmission', async () => {
        assert.equal(STARTER_BLOGS.length, 4);
        const langs = new Set(STARTER_BLOGS.map((b) => b.language));
        for (const expectedLang of ['Python', 'JavaScript/TypeScript', 'SQL', 'C/C++']) {
            assert.equal(langs.has(expectedLang), true, `Missing starter blog for ${expectedLang}`);
        }

        for (const blog of STARTER_BLOGS) {
            assert.ok(blog.markdownBody.length >= 250, `Blog "${blog.slug}" markdown too short`);
            assert.match(blog.markdownBody, /```[\s\S]*```/, `Blog "${blog.slug}" missing fenced code block`);

            const res = await verifyBlogSubmission(blog, { existingDocs: [] });
            assert.equal(
                res.passed,
                true,
                `Blog "${blog.slug}" failed verifyBlogSubmission: ${JSON.stringify(res.autoCheckReport.checks)}`
            );
            assert.ok(res.sanitizedHtml.length > 0);
        }
    });

    it('STARTER_QUIZZES has 4 mixed-type quizzes that pass verifyQuizSubmission', async () => {
        assert.equal(STARTER_QUIZZES.length, 4);
        const langs = new Set(STARTER_QUIZZES.map((q) => q.language));
        for (const expectedLang of ['JavaScript/TypeScript', 'SQL', 'Python', 'Java']) {
            assert.equal(langs.has(expectedLang), true, `Missing starter quiz for ${expectedLang}`);
        }

        for (const quiz of STARTER_QUIZZES) {
            assert.ok(
                quiz.questions.length >= 3 && quiz.questions.length <= 4,
                `Quiz "${quiz.slug}" expected 3-4 questions, got ${quiz.questions.length}`
            );
            const types = new Set(quiz.questions.map((item) => item.type));
            assert.equal(types.has('MCQ'), true);
            assert.equal(types.has('FindTheBug'), true);
            assert.equal(types.has('FillInBlank'), true);

            const res = await verifyQuizSubmission(quiz, { existingDocs: [] });
            assert.equal(
                res.passed,
                true,
                `Quiz "${quiz.slug}" failed verifyQuizSubmission: ${JSON.stringify(res.autoCheckReport.checks)}`
            );
        }
    });
});
