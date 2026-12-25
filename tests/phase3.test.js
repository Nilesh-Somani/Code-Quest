const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');
const request = require('supertest');

const {
    verifyBlogSubmission,
    verifyQuizSubmission,
    sanitizeMarkdown,
    validateQuizQuestions,
    jaccardSimilarity,
    extractTokens,
} = require('../services/moderation/contentVerifier');

const blogsRouter = require('../routes/blogs');
const quizzesRouter = require('../routes/quizzes');
const adminRouter = require('../routes/admin');
const leaderboardRouter = require('../routes/leaderboard');

const VALID_BLOG_BODY = [
    'Understanding closures in JavaScript is essential for writing clean asynchronous code and managing private state.',
    '',
    '```javascript',
    'function makeCounter() {',
    '  let count = 0;',
    '  return () => ++count;',
    '}',
    '```',
    '',
    'Each invocation of `makeCounter()` creates a new lexical environment that persists across calls.',
].join('\n');

const VALID_MCQ = {
    type: 'MCQ',
    prompt: 'What does Array.prototype.map return in JavaScript?',
    options: [
        'A new array of the same length',
        'The mutated original array',
        'A single reduced value',
        'A boolean indicator',
    ],
    correctIndex: 0,
    explanation: 'map() creates and returns a new array populated with callback results.',
};

const VALID_FIND_THE_BUG = {
    type: 'FindTheBug',
    prompt: 'Identify the buggy line in this Python loop.',
    codeBlock: 'total = 0\nfor i in range(5)\n    total += i\nprint(total)',
    buggyLineIndex: 1,
    explanation: 'The for statement on line 2 is missing a trailing colon (:).',
};

const VALID_FILL_BLANK = {
    type: 'FillInBlank',
    prompt: 'In SQL, the ___ clause filters grouped rows after aggregation.',
    blankAnswer: 'HAVING',
    acceptableAnswers: ['having'],
    explanation: 'HAVING filters groups created by GROUP BY, whereas WHERE filters individual rows.',
};

describe('Phase 3 - contentVerifier.js', () => {
    it('accepts a valid technical blog and advances status to pending_admin', async () => {
        const result = await verifyBlogSubmission(
            {
                title: 'Mastering JavaScript Closures',
                summary: 'A concise guide to lexical scope and closures.',
                markdownBody: VALID_BLOG_BODY,
                language: 'JavaScript/TypeScript',
                topic: 'Closures & Scope',
                tags: ['closures', 'javascript'],
            },
            { existingDocs: [] }
        );

        assert.equal(result.passed, true);
        assert.equal(result.status, 'pending_admin');
        assert.ok(result.score >= 80);
        assert.ok(result.sanitizedHtml.includes('<pre><code'));
        assert.ok(result.contentHash && result.contentHash.length === 64);
        assert.equal(result.autoCheckReport.passed, true);
        assert.ok(result.autoCheckReport.checkedAt instanceof Date);
    });

    it('strips XSS payloads and rejects dangerous blog submissions', async () => {
        const xssBody = [
            'Here is a seemingly normal technical post about web development and JavaScript arrays.',
            '',
            '<script>alert("xss")</script>',
            '<img src="x" onerror="alert(1)" />',
            '',
            '[Click here](javascript:alert(document.cookie))',
            '',
            '```js',
            'const x = [1, 2, 3];',
            '```',
        ].join('\n');

        const result = await verifyBlogSubmission(
            {
                title: 'Web Arrays and Script Safety',
                markdownBody: xssBody,
                language: 'Web',
            },
            { existingDocs: [] }
        );

        assert.equal(result.passed, false);
        assert.equal(result.status, 'rejected_auto');
        assert.equal(result.autoCheckReport.checks.sanitization.passed, false);
        assert.equal(result.autoCheckReport.checks.sanitization.dangerousDetected, true);
        assert.equal(result.sanitizedHtml.includes('<script'), false);
        assert.equal(result.sanitizedHtml.includes('onerror='), false);
        assert.equal(result.sanitizedHtml.includes('javascript:'), false);
    });

    it('rejects markdown that becomes empty after sanitization', () => {
        const res = sanitizeMarkdown('<script>alert(1)</script><iframe src="https://evil.example"></iframe>');
        assert.equal(res.passed, false);
        assert.equal(res.dangerousDetected, true);
        assert.equal(res.emptyAfterSanitize, true);
        assert.equal(res.sanitizedHtml, '');
    });

    it('rejects blog lacking code snippets or failing schema length', async () => {
        const shortRes = await verifyBlogSubmission(
            {
                title: 'Short',
                markdownBody: 'Too short.',
                language: 'InvalidLang',
            },
            { existingDocs: [] }
        );
        assert.equal(shortRes.passed, false);
        assert.equal(shortRes.status, 'rejected_auto');
        assert.equal(shortRes.autoCheckReport.checks.schema.passed, false);

        const noCodeRes = await verifyBlogSubmission(
            {
                title: 'General thoughts on programming style',
                markdownBody:
                    'Writing clean software requires discipline, thoughtful naming, consistent formatting, clear documentation, and regular refactoring over time to keep complexity low for everyone on the team.',
                language: 'Python',
            },
            { existingDocs: [] }
        );
        assert.equal(noCodeRes.passed, false);
        assert.equal(noCodeRes.status, 'rejected_auto');
        assert.equal(noCodeRes.autoCheckReport.checks.quality.passed, false);
        assert.equal(noCodeRes.autoCheckReport.checks.quality.hasCode, false);
    });

    it('detects duplicate blogs via contentHash and Jaccard similarity while excluding existingId', async () => {
        const first = await verifyBlogSubmission(
            {
                title: 'Mastering JavaScript Closures',
                summary: 'Lexical scope',
                markdownBody: VALID_BLOG_BODY,
                language: 'JavaScript/TypeScript',
            },
            { existingDocs: [] }
        );

        const existingDocs = [
            {
                _id: 'blog-1',
                title: 'Mastering JavaScript Closures',
                summary: 'Lexical scope',
                markdownBody: VALID_BLOG_BODY,
                contentHash: first.contentHash,
            },
        ];

        const duplicateRes = await verifyBlogSubmission(
            {
                title: 'Mastering JavaScript Closures',
                summary: 'Lexical scope',
                markdownBody: VALID_BLOG_BODY,
                language: 'JavaScript/TypeScript',
            },
            { existingDocs }
        );
        assert.equal(duplicateRes.passed, false);
        assert.equal(duplicateRes.status, 'rejected_auto');
        assert.equal(duplicateRes.autoCheckReport.checks.duplicate.exactMatch, true);

        const selfEditRes = await verifyBlogSubmission(
            {
                title: 'Mastering JavaScript Closures',
                summary: 'Lexical scope',
                markdownBody: VALID_BLOG_BODY,
                language: 'JavaScript/TypeScript',
                existingId: 'blog-1',
            },
            { existingDocs }
        );
        assert.equal(selfEditRes.passed, true);
        assert.equal(selfEditRes.status, 'pending_admin');
    });

    it('accepts a valid multi-type community quiz and advances to pending_admin', async () => {
        const result = await verifyQuizSubmission(
            {
                title: 'Full-Stack Fundamentals Quiz',
                description: 'Test your JS, Python, and SQL skills.',
                language: 'JavaScript/TypeScript',
                tier: 'Basic',
                difficulty: 'Easy',
                questions: [VALID_MCQ, VALID_FIND_THE_BUG, VALID_FILL_BLANK],
            },
            { existingDocs: [] }
        );

        assert.equal(result.passed, true);
        assert.equal(result.status, 'pending_admin');
        assert.ok(result.score >= 85);
        assert.equal(result.autoCheckReport.checks.schema.passed, true);
        assert.equal(result.autoCheckReport.checks.safety.passed, true);
    });

    it('rejects invalid MCQ (duplicate options, bad correctIndex, short explanation)', async () => {
        const result = await verifyQuizSubmission(
            {
                title: 'Broken MCQ Quiz',
                language: 'Java',
                questions: [
                    {
                        type: 'MCQ',
                        prompt: 'Which keyword defines a class in Java?',
                        options: ['class', 'CLASS', 'struct', 'def'],
                        correctIndex: 5,
                        explanation: 'Too short',
                    },
                ],
            },
            { existingDocs: [] }
        );

        assert.equal(result.passed, false);
        assert.equal(result.status, 'rejected_auto');
        assert.equal(result.autoCheckReport.checks.schema.passed, false);
        const reasons = result.autoCheckReport.checks.schema.reasons.join(' | ');
        assert.match(reasons, /distinct/i);
        assert.match(reasons, /correctIndex/i);
        assert.match(reasons, /explanation/i);
    });

    it('rejects invalid FindTheBug and FillInBlank questions', () => {
        const res = validateQuizQuestions([
            {
                type: 'FindTheBug',
                prompt: 'Find the bug',
                codeBlock: 'int x = 5;',
                buggyLineIndex: 2,
                explanation: 'Missing semicolon or out of bounds line.',
            },
            {
                type: 'FillInBlank',
                prompt: 'Complete the statement without marker',
                blankAnswer: '',
                explanation: 'Needs both marker and non-empty blankAnswer.',
            },
        ]);

        assert.equal(res.passed, false);
        assert.ok(res.reasons.some((r) => /at least 2 lines/i.test(r)));
        assert.ok(res.reasons.some((r) => /blankAnswer/i.test(r)));
        assert.ok(res.reasons.some((r) => /___/i.test(r)));
    });

    it('rejects quiz with XSS or profanity in prompts/options', async () => {
        const result = await verifyQuizSubmission(
            {
                title: 'Unsafe Quiz Attempt',
                language: 'Web',
                questions: [
                    {
                        ...VALID_MCQ,
                        prompt: 'Click <script>alert(1)</script> to continue',
                    },
                ],
            },
            { existingDocs: [] }
        );

        assert.equal(result.passed, false);
        assert.equal(result.status, 'rejected_auto');
        assert.equal(result.autoCheckReport.checks.safety.passed, false);
    });

    it('computes Jaccard similarity accurately on token arrays', () => {
        const a = extractTokens('JavaScript closures lexical scope functions');
        const b = extractTokens('JavaScript closures lexical scope variables');
        const sim = jaccardSimilarity(a, b);
        assert.ok(sim > 0.5 && sim < 1);
    });
});

describe('Phase 3 - Route Auth & Validation Guards', () => {
    const prevSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'phase3-test-secret';

    const app = express();
    app.use(express.json());
    app.use('/api/blogs', blogsRouter);
    app.use('/api/quizzes', quizzesRouter);
    app.use('/api/admin', adminRouter);
    app.use('/api/leaderboard', leaderboardRouter);

    it('blocks unauthenticated access to /api/blogs/mine and /api/quizzes/mine', async () => {
        const blogRes = await request(app).get('/api/blogs/mine');
        assert.equal(blogRes.status, 401);

        const quizRes = await request(app).get('/api/quizzes/mine');
        assert.equal(quizRes.status, 401);
    });

    it('enforces admin role on /api/admin/*', async () => {
        const userToken = jwt.sign(
            { id: '507f1f77bcf86cd799439011', email: 'u@example.com', role: 'user' },
            process.env.JWT_SECRET
        );

        const unauthRes = await request(app).get('/api/admin/moderation/queue');
        assert.equal(unauthRes.status, 401);

        const nonAdminRes = await request(app)
            .get('/api/admin/moderation/queue')
            .set('Authorization', `Bearer ${userToken}`);
        assert.equal(nonAdminRes.status, 403);
    });

    it('validates scope and language params on /api/leaderboard', async () => {
        const badScope = await request(app).get('/api/leaderboard?scope=unknown');
        assert.equal(badScope.status, 400);

        const missingLang = await request(app).get('/api/leaderboard?scope=language');
        assert.equal(missingLang.status, 400);
    });

    it('validates decision kind/body on /api/admin/moderation/:kind/:id/decision', async () => {
        const adminToken = jwt.sign(
            { id: '507f1f77bcf86cd799439012', email: 'admin@example.com', role: 'admin' },
            process.env.JWT_SECRET
        );

        const badKind = await request(app)
            .post('/api/admin/moderation/invalid/507f1f77bcf86cd799439011/decision')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ decision: 'approve' });
        assert.equal(badKind.status, 400);

        const badDecision = await request(app)
            .post('/api/admin/moderation/blog/507f1f77bcf86cd799439011/decision')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ decision: 'maybe' });
        assert.equal(badDecision.status, 400);

        if (prevSecret === undefined) {
            delete process.env.JWT_SECRET;
        } else {
            process.env.JWT_SECRET = prevSecret;
        }
    });
});
