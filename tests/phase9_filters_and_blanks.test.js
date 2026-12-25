const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const axios = require('axios');
const express = require('express');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const request = require('supertest');

const {
    getBlankLength,
    getBlankMarker,
    hasBlankMarker,
    normalizeBlankMarker,
} = require('../utils/fillBlank');
const {
    generateQuestionBatch,
    normalizeAICandidate,
} = require('../services/questions/aiQuestionGenerator');
const { validateQuestionStructure } = require('../services/questions/dedupAndLevelCheck');
const { validateQuizQuestions } = require('../services/moderation/contentVerifier');
const {
    sanitizeQuestionForClient,
    buildRoundWithMeta,
} = require('../services/questions/questionPoolService');
const authenticate = require('../middleware/authenticate');
const gameRouter = require('../routes/game');
const { backfillQuestions } = require('../scripts/backfillQuestions');
const { app: serverApp } = require('../server');

const User = require('../models/User');
const Player = require('../models/Player');
const Question = require('../models/Question');
const PlayerQuestionState = require('../models/PlayerQuestionState');
const QuestionDraft = require('../models/QuestionDraft');
const UserQuiz = require('../models/UserQuiz');

function restoreEnv(key, val) {
    if (val === undefined) delete process.env[key];
    else process.env[key] = val;
}

describe('Phase 9 - FillInBlank Length Utilities & Validation', () => {
    it('getBlankLength and getBlankMarker compute exact trimmed lengths with minimum 1', () => {
        assert.equal(getBlankLength('&'), 1);
        assert.equal(getBlankLength(' & '), 1);
        assert.equal(getBlankLength('in'), 2);
        assert.equal(getBlankLength('range'), 5);
        assert.equal(getBlankLength('addEventListener'), 16);
        assert.equal(getBlankLength(''), 1);
        assert.equal(getBlankLength(null), 1);

        assert.equal(getBlankMarker('&'), '_');
        assert.equal(getBlankMarker('in'), '__');
        assert.equal(getBlankMarker('len'), '___');
        assert.equal(getBlankMarker('range'), '_____');
        assert.equal(getBlankMarker('addEventListener'), '________________');
        assert.equal(getBlankMarker(''), '_');
    });

    it('hasBlankMarker handles 1-char edge cases and rejects snake_case identifiers', () => {
        assert.equal(hasBlankMarker('const mask = a _ b;', '&'), true);
        assert.equal(hasBlankMarker('x = _(5)', '&'), true);
        assert.equal(hasBlankMarker('Use [blank] here.', '&'), true);
        assert.equal(hasBlankMarker('Use ___ here.', '&'), true);

        // Snake case and dunder identifiers must NOT count as 1-char blank markers
        assert.equal(hasBlankMarker('my_var = 1', '&'), false);
        assert.equal(hasBlankMarker('snake_case_name = a + b', '&'), false);
        assert.equal(hasBlankMarker('def __init__(self): pass', '&'), false);
        assert.equal(hasBlankMarker('arr_0 + arr_1', '&'), false);

        // Multi-char exact length markers and legacy markers
        assert.equal(hasBlankMarker('for i in _____(5):', 'range'), true);
        assert.equal(hasBlankMarker('for i in ___(5):', 'range'), true);
        assert.equal(hasBlankMarker('no blank in my_var', 'range'), false);
        assert.equal(hasBlankMarker('', 'range'), false);
    });

    it('normalizeBlankMarker normalizes markers while preserving __init__ and my_var', () => {
        const pyCode = 'class Foo:\n    def __init__(self):\n        my_var = ___(1)';
        assert.equal(
            normalizeBlankMarker(pyCode, 'range'),
            'class Foo:\n    def __init__(self):\n        my_var = _____(1)'
        );

        assert.equal(
            normalizeBlankMarker('Use [blank] with my_var.__init__()', '&'),
            'Use _ with my_var.__init__()'
        );

        assert.equal(
            normalizeBlankMarker('def __init__(self): self.my_var = ____', 'in'),
            'def __init__(self): self.my_var = __'
        );
    });
});

describe('Phase 9 - AI Prompting, Normalization, Validators & Client Sanitization', () => {
    const origEnv = { ...process.env };
    const origAxiosPost = axios.post;
    const origQFindOne = Question.findOne;
    const origQFind = Question.find;
    const origDFindOne = QuestionDraft.findOne;
    const origDFind = QuestionDraft.find;

    afterEach(() => {
        axios.post = origAxiosPost;
        Question.findOne = origQFindOne;
        Question.find = origQFind;
        QuestionDraft.findOne = origDFindOne;
        QuestionDraft.find = origDFind;
        restoreEnv('AI_API_KEY', origEnv.AI_API_KEY);
        restoreEnv('AI_PROVIDER', origEnv.AI_PROVIDER);
        restoreEnv('AI_MODEL', origEnv.AI_MODEL);
    });

    it('generateQuestionBatch(FillInBlank) includes length-matched underscore rules in AI prompt', async () => {
        process.env.AI_API_KEY = 'mock-key';
        process.env.AI_PROVIDER = 'gemini';
        process.env.AI_MODEL = 'gemini-3.5-flash-lite';

        let capturedPayload = '';
        axios.post = async (_url, body) => {
            capturedPayload = JSON.stringify(body);
            return {
                data: {
                    candidates: [
                        {
                            content: {
                                parts: [
                                    {
                                        text: JSON.stringify([
                                            {
                                                story: 'Looping across items.',
                                                question: 'Use [blank] to generate a number sequence.',
                                                codeBlock: 'for i in ___(5):',
                                                blankAnswer: 'range',
                                                explanation: 'range produces an integer sequence.',
                                            },
                                        ]),
                                    },
                                ],
                            },
                        },
                    ],
                },
            };
        };
        Question.findOne = () => ({ select: () => ({ lean: async () => null }) });
        Question.find = () => ({ select: () => ({ limit: () => ({ lean: async () => [] }) }) });
        QuestionDraft.findOne = () => ({ select: () => ({ lean: async () => null }) });
        QuestionDraft.find = () => ({ select: () => ({ limit: () => ({ lean: async () => [] }) }) });

        const batchRes = await generateQuestionBatch({
            language: 'Python',
            tier: 'Basic',
            difficulty: 'Easy',
            topic: 'Fundamentals',
            type: 'FillInBlank',
            count: 1,
            persist: false,
        });

        assert.match(capturedPayload, /blankAnswer\.trim\(\)\.length/);
        assert.match(capturedPayload, /repeat/);
        assert.match(capturedPayload, /NOT always/);
        assert.equal(batchRes.staged, 1);
        assert.equal(batchRes.candidates[0].question, 'Use _____ to generate a number sequence.');
        assert.equal(batchRes.candidates[0].codeBlock, 'for i in _____(5):');
    });

    it('normalizeAICandidate normalizes FillInBlank markers to exact blankAnswer length', () => {
        const oneChar = normalizeAICandidate(
            {
                story: 'Bitwise story.',
                question: 'Apply [blank] to mask bits.',
                codeBlock: 'const res = a ___ b;',
                blankAnswer: ' & ',
                explanation: 'Bitwise AND uses &.',
            },
            { language: 'JavaScript/TypeScript', tier: 'Basic', difficulty: 'Easy', type: 'FillInBlank' }
        );
        assert.equal(oneChar.question, 'Apply _ to mask bits.');
        assert.equal(oneChar.codeBlock, 'const res = a _ b;');
        assert.equal(oneChar.blankAnswer, '&');

        const fiveChar = normalizeAICandidate(
            {
                story: 'Loop story.',
                question: 'Use [blank] in Python.',
                codeBlock: 'for i in ____(3):',
                blankAnswer: 'range',
                explanation: 'range produces sequence.',
            },
            { language: 'Python', tier: 'Basic', difficulty: 'Easy', type: 'FillInBlank' }
        );
        assert.equal(fiveChar.question, 'Use _____ in Python.');
        assert.equal(fiveChar.codeBlock, 'for i in _____(3):');

        const sixteenChar = normalizeAICandidate(
            {
                story: 'DOM story.',
                question: 'Register with [blank].',
                codeBlock: 'btn.___("click", fn);',
                blankAnswer: 'addEventListener',
                explanation: 'addEventListener registers DOM listeners.',
            },
            { language: 'Web', tier: 'Basic', difficulty: 'Medium', type: 'FillInBlank' }
        );
        assert.equal(sixteenChar.question, 'Register with ________________.');
        assert.equal(sixteenChar.codeBlock, 'btn.________________("click", fn);');
    });

    it('validateQuestionStructure and validateQuizQuestions accept 1-char _ and 2-char __ FillInBlank items', () => {
        const q1 = validateQuestionStructure({
            type: 'FillInBlank',
            language: 'Python',
            tier: 'Basic',
            difficulty: 'Easy',
            story: 'Combine bits.',
            question: 'Complete the bitwise AND expression:',
            codeBlock: 'mask = a _ b',
            blankAnswer: '&',
            explanation: 'Use & for bitwise AND in Python.',
        });
        assert.equal(q1.valid, true, `Expected valid 1-char FillInBlank: ${q1.errors.join(', ')}`);

        const q2 = validateQuestionStructure({
            type: 'FillInBlank',
            language: 'Python',
            tier: 'Basic',
            difficulty: 'Easy',
            story: 'Check membership.',
            question: 'Check if x is in items:',
            codeBlock: 'found = x __ items',
            blankAnswer: 'in',
            explanation: 'The in operator checks membership.',
        });
        assert.equal(q2.valid, true, `Expected valid 2-char FillInBlank: ${q2.errors.join(', ')}`);

        const qMissing = validateQuestionStructure({
            type: 'FillInBlank',
            language: 'Python',
            tier: 'Basic',
            difficulty: 'Easy',
            story: 'Missing blank.',
            question: 'Check my_var value:',
            codeBlock: 'my_var = 5',
            blankAnswer: '&',
            explanation: 'Should reject snake_case without blank marker.',
        });
        assert.equal(qMissing.valid, false);

        const quizValid = validateQuizQuestions([
            {
                type: 'FillInBlank',
                prompt: 'Fill in the bitwise operator:',
                codeBlock: 'const z = x _ y;',
                blankAnswer: '&',
                explanation: 'Bitwise AND uses a single ampersand.',
            },
            {
                type: 'FillInBlank',
                prompt: 'Fill in the membership keyword:',
                codeBlock: 'if key __ dict_obj:',
                blankAnswer: 'in',
                explanation: 'Python checks dictionary keys with in.',
            },
        ]);
        assert.equal(quizValid.passed, true, `Expected valid quiz: ${quizValid.reasons.join(', ')}`);

        const quizInvalid = validateQuizQuestions([
            {
                type: 'FillInBlank',
                prompt: 'No blank in snake_case_ident',
                codeBlock: 'const my_var = 1;',
                blankAnswer: '&',
                explanation: 'Should fail because my_var is not a blank marker.',
            },
        ]);
        assert.equal(quizInvalid.passed, false);
    });

    it('sanitizeQuestionForClient exposes blankLength without leaking blankAnswer', () => {
        const sanitized = sanitizeQuestionForClient({
            _id: '507f1f77bcf86cd799439001',
            type: 'FillInBlank',
            language: 'Python',
            tier: 'Basic',
            difficulty: 'Easy',
            topic: 'Fundamentals',
            story: 'Iterate cleanly.',
            question: 'Use _____ to iterate in Python.',
            codeBlock: 'for i in _____(4):',
            blankAnswer: 'range',
            acceptableAnswers: ['range', 'xrange'],
            explanation: 'range returns an immutable sequence.',
            hint: 'Starts with r.',
        });

        assert.equal(sanitized.blankLength, 5);
        assert.equal(sanitized.blankAnswer, undefined);
        assert.equal('blankAnswer' in sanitized, false);
        assert.equal('acceptableAnswers' in sanitized, false);

        const oneCharSanitized = sanitizeQuestionForClient({
            _id: '507f1f77bcf86cd799439002',
            type: 'FillInBlank',
            language: 'Web',
            tier: 'Basic',
            difficulty: 'Easy',
            topic: 'DOM & Events',
            story: 'Select.',
            question: 'Use _ for single char.',
            blankAnswer: '?',
        });
        assert.equal(oneCharSanitized.blankLength, 1);
        assert.equal('blankAnswer' in oneCharSanitized, false);
    });
});

describe('Phase 9 - buildRoundWithMeta, Routes, Backfill & Server /play Route', () => {
    const origEnv = { ...process.env };
    const origUserFindOne = User.findOne;
    const origPlayerFindOne = Player.findOne;
    const origStateFind = PlayerQuestionState.find;
    const origQuestionFind = Question.find;
    const origQuestionBulkWrite = Question.bulkWrite;
    const origDraftFind = QuestionDraft.find;
    const origDraftBulkWrite = QuestionDraft.bulkWrite;
    const origQuizFind = UserQuiz.find;
    const origQuizBulkWrite = UserQuiz.bulkWrite;
    const origReadyStateDesc = Object.getOwnPropertyDescriptor(mongoose.connection, 'readyState');

    beforeEach(() => {
        process.env.JWT_SECRET = 'phase9-test-secret';
        delete process.env.AI_API_KEY;
        authenticate.clearUserCache();
        gameRouter.clearTracksCache();
    });

    afterEach(() => {
        restoreEnv('JWT_SECRET', origEnv.JWT_SECRET);
        restoreEnv('AI_API_KEY', origEnv.AI_API_KEY);
        User.findOne = origUserFindOne;
        Player.findOne = origPlayerFindOne;
        PlayerQuestionState.find = origStateFind;
        Question.find = origQuestionFind;
        Question.bulkWrite = origQuestionBulkWrite;
        QuestionDraft.find = origDraftFind;
        QuestionDraft.bulkWrite = origDraftBulkWrite;
        UserQuiz.find = origQuizFind;
        UserQuiz.bulkWrite = origQuizBulkWrite;
        if (origReadyStateDesc) {
            Object.defineProperty(mongoose.connection, 'readyState', origReadyStateDesc);
        } else {
            delete mongoose.connection.readyState;
        }
        authenticate.clearUserCache();
        gameRouter.clearTracksCache();
    });

    function makeQuestionDoc(id, overrides = {}) {
        return {
            _id: id,
            status: 'published',
            type: 'MCQ',
            language: 'Python',
            tier: 'Intermediate',
            difficulty: 'Medium',
            topic: 'Data Structures',
            story: `Story ${id}`,
            question: `Question ${id}`,
            options: ['A', 'B', 'C', 'D'],
            correctIndex: 0,
            explanation: `Explanation ${id}`,
            ...overrides,
        };
    }

    it('buildRoundWithMeta filters dueDocs to requested (tier, difficulty, topic) and populates filterMeta', async () => {
        const userId = '507f1f77bcf86cd799439101';
        const dueDocs = [
            makeQuestionDoc('due-match', {
                tier: 'Intermediate',
                difficulty: 'Medium',
                topic: 'Data Structures',
            }),
            makeQuestionDoc('due-wrong-tier', {
                tier: 'Basic',
                difficulty: 'Medium',
                topic: 'Data Structures',
            }),
            makeQuestionDoc('due-wrong-topic', {
                tier: 'Intermediate',
                difficulty: 'Medium',
                topic: 'Fundamentals',
            }),
        ];
        const cellDocs = Array.from({ length: 8 }, (_, idx) =>
            makeQuestionDoc(`cell-${idx}`, {
                tier: 'Intermediate',
                difficulty: 'Medium',
                topic: 'Data Structures',
                type: ['MCQ', 'FindTheBug', 'FillInBlank', 'MCQ'][idx % 4],
                ...(idx % 4 === 2 ? { blankAnswer: 'dict', question: 'Use ____ for mapping.' } : {}),
            })
        );

        PlayerQuestionState.find = (query) => {
            if (query && query.nextReviewAt) {
                return {
                    sort: () => ({
                        limit: () => ({
                            lean: async () => dueDocs.map((d) => ({ questionId: d._id })),
                        }),
                    }),
                };
            }
            return {
                select: () => ({ lean: async () => [] }),
            };
        };

        Question.find = (query = {}) => {
            let results = [];
            if (query._id && Array.isArray(query._id.$in)) {
                const want = new Set(query._id.$in.map(String));
                results = dueDocs.filter((d) => want.has(String(d._id)));
            } else {
                results = cellDocs.filter((d) => {
                    if (query.language && d.language !== query.language) return false;
                    if (query.tier && d.tier !== query.tier) return false;
                    if (query.difficulty && d.difficulty !== query.difficulty) return false;
                    if (query.topic && d.topic !== query.topic) return false;
                    if (query._id && Array.isArray(query._id.$nin)) {
                        const excluded = new Set(query._id.$nin.map(String));
                        if (excluded.has(String(d._id))) return false;
                    }
                    return true;
                });
            }
            return {
                limit: () => ({ lean: async () => results }),
                lean: async () => results,
            };
        };

        const exactRes = await buildRoundWithMeta({
            userId,
            language: 'Python',
            tier: 'Intermediate',
            diff: 'Medium',
            topic: 'Data Structures',
        });

        const returnedIds = exactRes.questions.map((q) => q.id);
        assert.equal(returnedIds.includes('due-match'), true);
        assert.equal(returnedIds.includes('due-wrong-tier'), false);
        assert.equal(returnedIds.includes('due-wrong-topic'), false);
        assert.equal(exactRes.questions[0].isReview, true);
        assert.equal(exactRes.questions.length, 8);
        assert.deepEqual(exactRes.filterMeta, {
            requestedTier: 'Intermediate',
            requestedDiff: 'Medium',
            requestedTopic: 'Data Structures',
            exactCellCount: 8,
            usedFallback: false,
            fallbackReason: null,
        });

        // Now test fallback when exact cell has only 2 questions
        const sparsePool = [
            makeQuestionDoc('exact-1', { tier: 'Intermediate', difficulty: 'Medium', topic: 'Data Structures' }),
            makeQuestionDoc('exact-2', { tier: 'Intermediate', difficulty: 'Medium', topic: 'Fundamentals' }),
            ...Array.from({ length: 4 }, (_, idx) =>
                makeQuestionDoc(`other-diff-${idx}`, {
                    tier: 'Intermediate',
                    difficulty: 'Easy',
                    topic: 'Data Structures',
                })
            ),
            ...Array.from({ length: 4 }, (_, idx) =>
                makeQuestionDoc(`other-tier-${idx}`, {
                    tier: 'Basic',
                    difficulty: 'Easy',
                    topic: 'Fundamentals',
                })
            ),
        ];

        PlayerQuestionState.find = (query) => {
            if (query && query.nextReviewAt) {
                return { sort: () => ({ limit: () => ({ lean: async () => [] }) }) };
            }
            return { select: () => ({ lean: async () => [] }) };
        };
        Question.find = (query = {}) => {
            const excluded = new Set(
                query._id && Array.isArray(query._id.$nin) ? query._id.$nin.map(String) : []
            );
            const results = sparsePool.filter((d) => {
                if (excluded.has(String(d._id))) return false;
                if (query.language && d.language !== query.language) return false;
                if (query.tier && d.tier !== query.tier) return false;
                if (query.difficulty && d.difficulty !== query.difficulty) return false;
                if (query.topic && d.topic !== query.topic) return false;
                return true;
            });
            return {
                limit: () => ({ lean: async () => results }),
                lean: async () => results,
            };
        };

        const fallbackRes = await buildRoundWithMeta({
            userId,
            language: 'Python',
            tier: 'Intermediate',
            diff: 'Medium',
            topic: 'Data Structures',
        });

        assert.equal(fallbackRes.questions.length, 8);
        assert.equal(fallbackRes.filterMeta.exactCellCount, 2);
        assert.equal(fallbackRes.filterMeta.usedFallback, true);
        assert.ok(fallbackRes.filterMeta.fallbackReason);
    });

    it('GET /api/game/tracks?tier=Intermediate&diff=Medium returns selectedTier, selectedDiff, cellCounts, and scoped topicStatsByLanguage', async () => {
        const app = express();
        app.use(express.json());
        app.use('/api/game', gameRouter);

        const userId = '507f1f77bcf86cd799439102';
        const token = jwt.sign(
            { id: userId, email: 'tracks9@test.local', username: 'tracks9_user', role: 'user' },
            process.env.JWT_SECRET
        );

        Object.defineProperty(mongoose.connection, 'readyState', {
            configurable: true,
            get: () => 1,
        });

        User.findOne = () => ({
            select: () => ({
                lean: async () => ({
                    _id: userId,
                    email: 'tracks9@test.local',
                    username: 'tracks9_user',
                    role: 'user',
                }),
            }),
        });

        Player.findOne = async () => ({
            userId,
            email: 'tracks9@test.local',
            hearts: 5,
            maxHearts: 5,
            heartsUpdatedAt: new Date(),
            progress: { language: 'Python', tier: 'Basic', diff: 'Easy' },
            languageStats: {},
            async save() {
                return this;
            },
        });

        const publishedDocs = [
            {
                _id: 'q-basic-easy',
                language: 'Python',
                tier: 'Basic',
                difficulty: 'Easy',
                topic: 'Fundamentals',
            },
            {
                _id: 'q-int-med-1',
                language: 'Python',
                tier: 'Intermediate',
                difficulty: 'Medium',
                topic: 'Data Structures',
            },
            {
                _id: 'q-int-med-2',
                language: 'Python',
                tier: 'Intermediate',
                difficulty: 'Medium',
                topic: 'Data Structures',
            },
            {
                _id: 'q-int-med-3',
                language: 'Python',
                tier: 'Intermediate',
                difficulty: 'Medium',
                topic: 'OOP & Decorators',
            },
            {
                _id: 'q-sql-int-med',
                language: 'SQL',
                tier: 'Intermediate',
                difficulty: 'Medium',
                topic: 'Joins & Relations',
            },
        ];

        PlayerQuestionState.find = (query = {}) => ({
            select: () => ({
                lean: async () => {
                    if (query.nextReviewAt) {
                        return [
                            { language: 'Python', questionId: 'q-int-med-2' },
                            { language: 'Python', questionId: 'q-basic-easy' },
                        ];
                    }
                    return [
                        { language: 'Python', questionId: 'q-int-med-1', status: 'mastered' },
                        { language: 'Python', questionId: 'q-basic-easy', status: 'mastered' },
                    ];
                },
            }),
        });

        Question.find = (query = {}) => ({
            select: () => ({
                lean: async () => {
                    if (query._id && Array.isArray(query._id.$in)) {
                        const want = new Set(query._id.$in.map(String));
                        return publishedDocs
                            .filter((d) => want.has(String(d._id)))
                            .map((d) => ({ _id: d._id }));
                    }
                    return publishedDocs;
                },
            }),
        });

        const res = await request(app)
            .get('/api/game/tracks?tier=Intermediate&diff=Medium')
            .set('Authorization', `Bearer ${token}`);

        assert.equal(res.status, 200);
        assert.equal(res.body.selectedTier, 'Intermediate');
        assert.equal(res.body.selectedDiff, 'Medium');
        assert.equal(res.body.cellCounts.Python.Basic.Easy, 1);
        assert.equal(res.body.cellCounts.Python.Intermediate.Medium, 3);
        assert.equal(res.body.cellCounts.SQL.Intermediate.Medium, 1);

        // topicStatsByLanguage is scoped to (Intermediate, Medium) only
        assert.deepEqual(res.body.topicStatsByLanguage.Python['Data Structures'], {
            available: 2,
            solved: 1,
            due: 1,
        });
        assert.deepEqual(res.body.topicStatsByLanguage.Python['OOP & Decorators'], {
            available: 1,
            solved: 0,
            due: 0,
        });
        assert.deepEqual(res.body.topicStatsByLanguage.Python.Fundamentals, {
            available: 0,
            solved: 0,
            due: 0,
        });
        assert.deepEqual(res.body.topicStatsByLanguage.SQL['Joins & Relations'], {
            available: 1,
            solved: 0,
            due: 0,
        });
    });

    it('POST /api/game/round/start returns filterMeta', async () => {
        const app = express();
        app.use(express.json());
        app.use('/api/game', gameRouter);

        const userId = '507f1f77bcf86cd799439103';
        const token = jwt.sign(
            { id: userId, email: 'round9@test.local', username: 'round9_user', role: 'user' },
            process.env.JWT_SECRET
        );

        User.findOne = () => ({
            select: () => ({
                lean: async () => ({
                    _id: userId,
                    email: 'round9@test.local',
                    username: 'round9_user',
                    role: 'user',
                }),
            }),
        });

        Player.findOne = async () => ({
            userId,
            email: 'round9@test.local',
            hearts: 5,
            maxHearts: 5,
            heartsUpdatedAt: new Date(),
            progress: { language: 'Python', tier: 'Basic', diff: 'Easy' },
            languageStats: {},
            activeRound: null,
            markModified() {},
            async save() {
                return this;
            },
        });

        const cellDocs = Array.from({ length: 8 }, (_, idx) =>
            makeQuestionDoc(`start-q-${idx}`, {
                language: 'Python',
                tier: 'Intermediate',
                difficulty: 'Medium',
                topic: 'Data Structures',
            })
        );

        PlayerQuestionState.find = (query = {}) => {
            if (query.nextReviewAt) {
                return { sort: () => ({ limit: () => ({ lean: async () => [] }) }) };
            }
            return { select: () => ({ lean: async () => [] }) };
        };

        Question.find = (query = {}) => {
            const results = cellDocs.filter((d) => {
                if (query.language && d.language !== query.language) return false;
                if (query.tier && d.tier !== query.tier) return false;
                if (query.difficulty && d.difficulty !== query.difficulty) return false;
                if (query.topic && d.topic !== query.topic) return false;
                return true;
            });
            return {
                limit: () => ({ lean: async () => results }),
                lean: async () => results,
            };
        };

        const res = await request(app)
            .post('/api/game/round/start')
            .set('Authorization', `Bearer ${token}`)
            .send({
                language: 'Python',
                tier: 'Intermediate',
                diff: 'Medium',
                topic: 'Data Structures',
            });

        assert.equal(res.status, 200);
        assert.equal(res.body.tier, 'Intermediate');
        assert.equal(res.body.diff, 'Medium');
        assert.equal(res.body.topic, 'Data Structures');
        assert.equal(res.body.questions.length, 8);
        assert.deepEqual(res.body.filterMeta, {
            requestedTier: 'Intermediate',
            requestedDiff: 'Medium',
            requestedTopic: 'Data Structures',
            exactCellCount: 8,
            usedFallback: false,
            fallbackReason: null,
        });
    });

    it('backfillQuestions({ dryRun: false }) migrates legacy ___ FillInBlank records in Question, QuestionDraft, and UserQuiz', async () => {
        const questionDocs = [
            {
                _id: 'q-legacy-1',
                type: 'FillInBlank',
                language: 'Python',
                tier: 'Basic',
                difficulty: 'Easy',
                topic: 'Fundamentals',
                question: 'Use ___ to iterate.',
                codeBlock: 'def __init__(self):\n    my_var = ___(5)',
                blankAnswer: 'range',
                contentHash: 'legacy-hash-1',
                tokens: ['legacy'],
                source: 'seed',
                status: 'published',
            },
            {
                _id: 'q-legacy-2',
                type: 'FillInBlank',
                language: 'JavaScript/TypeScript',
                tier: 'Basic',
                difficulty: 'Easy',
                topic: 'Fundamentals',
                question: 'Bitwise AND uses ___ here.',
                codeBlock: 'const mask = a ___ b;',
                blankAnswer: '&',
                contentHash: 'legacy-hash-2',
                tokens: ['legacy'],
                source: 'seed',
                status: 'published',
            },
        ];

        const draftDocs = [
            {
                _id: 'draft-legacy-1',
                type: 'FillInBlank',
                language: 'Python',
                tier: 'Basic',
                difficulty: 'Easy',
                topic: 'Fundamentals',
                question: 'Check membership with ___.',
                codeBlock: 'if item ___ bucket:',
                blankAnswer: 'in',
                contentHash: 'legacy-draft-hash',
                tokens: ['legacy'],
            },
        ];

        const quizDocs = [
            {
                _id: 'quiz-legacy-1',
                language: 'Python',
                tier: 'Basic',
                difficulty: 'Easy',
                title: 'Legacy Quiz',
                contentHash: 'legacy-quiz-hash',
                questions: [
                    {
                        type: 'FillInBlank',
                        prompt: 'Exit a function using ___.',
                        codeBlock: 'def fn():\n    my_var = 1\n    ___ my_var',
                        blankAnswer: 'return',
                        explanation: 'return outputs a value from a function.',
                    },
                ],
            },
        ];

        const capturedQuestionOps = [];
        const capturedDraftOps = [];
        const capturedQuizOps = [];

        Question.find = () => ({ lean: async () => questionDocs });
        Question.bulkWrite = async (ops) => {
            capturedQuestionOps.push(...ops);
            return { modifiedCount: ops.length };
        };

        QuestionDraft.find = () => ({ lean: async () => draftDocs });
        QuestionDraft.bulkWrite = async (ops) => {
            capturedDraftOps.push(...ops);
            return { modifiedCount: ops.length };
        };

        UserQuiz.find = () => ({ lean: async () => quizDocs });
        UserQuiz.bulkWrite = async (ops) => {
            capturedQuizOps.push(...ops);
            return { modifiedCount: ops.length };
        };

        const summary = await backfillQuestions({ dryRun: false });

        assert.equal(summary.dryRun, false);
        assert.equal(summary.totalQuestions, 2);
        assert.equal(summary.updated, 2);
        assert.equal(summary.draftsUpdated, 1);
        assert.equal(summary.quizzesUpdated, 1);

        assert.equal(capturedQuestionOps.length, 2);
        assert.equal(
            capturedQuestionOps[0].updateOne.update.$set.question,
            'Use _____ to iterate.'
        );
        assert.equal(
            capturedQuestionOps[0].updateOne.update.$set.codeBlock,
            'def __init__(self):\n    my_var = _____(5)'
        );
        assert.notEqual(capturedQuestionOps[0].updateOne.update.$set.contentHash, 'legacy-hash-1');

        assert.equal(
            capturedQuestionOps[1].updateOne.update.$set.question,
            'Bitwise AND uses _ here.'
        );
        assert.equal(
            capturedQuestionOps[1].updateOne.update.$set.codeBlock,
            'const mask = a _ b;'
        );

        assert.equal(capturedDraftOps.length, 1);
        assert.equal(
            capturedDraftOps[0].updateOne.update.$set.question,
            'Check membership with __.'
        );
        assert.equal(
            capturedDraftOps[0].updateOne.update.$set.codeBlock,
            'if item __ bucket:'
        );

        assert.equal(capturedQuizOps.length, 1);
        const migratedQuizItem = capturedQuizOps[0].updateOne.update.$set.questions[0];
        assert.equal(migratedQuizItem.prompt, 'Exit a function using ______.');
        assert.equal(
            migratedQuizItem.codeBlock,
            'def fn():\n    my_var = 1\n    ______ my_var'
        );
        assert.notEqual(capturedQuizOps[0].updateOne.update.$set.contentHash, 'legacy-quiz-hash');
    });

    it('server.js GET /play/python/Intermediate/Medium returns HTTP 200 HTML', async () => {
        const res = await request(serverApp).get('/play/python/Intermediate/Medium');
        assert.equal(res.status, 200);
        assert.match(res.headers['content-type'] || '', /text\/html/i);
        assert.match(res.text, /<!DOCTYPE html>/i);
    });
});
