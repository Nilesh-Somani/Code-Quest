const fs = require('fs');
const path = require('path');
const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const axios = require('axios');

const Question = require('../models/Question');
const { SUPPORTED_LANGUAGES, computeRankTitle, awardBadgeIfNew } = require('../utils/ranks');
const {
    isAIConfigured,
    getAIConfig,
    generateStructuredJSON,
    parseJSONSafely,
} = require('../services/ai/aiClient');
const {
    VALID_TYPES,
    normalizeQuestionText,
    computeContentHash,
    extractTokens,
    jaccardSimilarity,
    validateQuestionStructure,
    checkLevelAlignment,
    checkAndInsertQuestion,
} = require('../services/questions/dedupAndLevelCheck');
const {
    evaluateAnswer,
    regenerateHearts,
    recordAnswer,
    sanitizeQuestionForClient,
} = require('../services/questions/questionPoolService');
const { INITIAL_NPCS, INITIAL_QUESTIONS } = require('../scripts/seedInitialQuestions');

describe('Phase 2 - AI Client', () => {
    const origEnv = { ...process.env };

    afterEach(() => {
        process.env.AI_API_KEY = origEnv.AI_API_KEY;
        process.env.AI_PROVIDER = origEnv.AI_PROVIDER;
        process.env.AI_MODEL = origEnv.AI_MODEL;
    });

    it('reports configuration and defaults cleanly', async () => {
        delete process.env.AI_API_KEY;
        delete process.env.AI_PROVIDER;
        delete process.env.AI_MODEL;

        assert.equal(isAIConfigured(), false);
        assert.deepEqual(getAIConfig(), { provider: 'gemini', model: 'gemini-3.5-flash-lite' });

        const res = await generateStructuredJSON({ userPrompt: 'test' });
        assert.equal(res, null);

        process.env.AI_API_KEY = 'test-key';
        process.env.AI_PROVIDER = 'groq';
        assert.equal(isAIConfigured(), true);
        assert.deepEqual(getAIConfig(), {
            provider: 'groq',
            model: 'llama-3.3-70b-versatile',
        });
    });

    it('strips markdown JSON fences and parses via mocked axios', async () => {
        assert.deepEqual(parseJSONSafely('```json\n{"ok": true}\n```'), { ok: true });

        process.env.AI_API_KEY = 'mock-key';
        process.env.AI_PROVIDER = 'openai';
        process.env.AI_MODEL = 'gpt-4o-mini';

        const origPost = axios.post;
        axios.post = async () => ({
            data: {
                choices: [
                    {
                        message: {
                            content: '```json\n[{"q": 1}]\n```',
                        },
                    },
                ],
            },
        });

        try {
            const parsed = await generateStructuredJSON({
                systemPrompt: 'sys',
                userPrompt: 'usr',
            });
            assert.deepEqual(parsed, [{ q: 1 }]);
        } finally {
            axios.post = origPost;
        }
    });
});

describe('Phase 2 - dedupAndLevelCheck', () => {
    const baseMCQ = {
        type: 'MCQ',
        language: 'Python',
        tier: 'Basic',
        difficulty: 'Easy',
        topic: 'Fundamentals',
        story: 'A gatekeeper asks about Python lists.',
        question: 'What does len([1, 2, 3]) return?',
        codeBlock: 'nums = [1, 2, 3]\nprint(len(nums))',
        options: ['2', '3', '4', 'Error'],
        correctIndex: 1,
        explanation: 'The list contains 3 elements so len() returns 3.',
    };

    it('normalizes text and computes deterministic contentHash', () => {
        const q1 = { ...baseMCQ };
        const q2 = {
            ...baseMCQ,
            story: 'Completely different flavor story text.',
            codeBlock: 'nums = [1, 2, 3] # trailing comment\nprint(len(nums))  ',
        };
        const q3 = { ...baseMCQ, language: 'JavaScript/TypeScript' };

        assert.equal(computeContentHash(q1), computeContentHash(q2));
        assert.notEqual(computeContentHash(q1), computeContentHash(q3));

        const norm = normalizeQuestionText(q2);
        assert.equal(norm.includes('trailing comment'), false);
        assert.equal(norm.includes('completely different'), true);
    });

    it('extracts capped unique tokens and calculates Jaccard similarity', () => {
        const tokensA = extractTokens('python list len print nums array loop');
        const tokensB = extractTokens('python list len print nums loop index');
        const sim = jaccardSimilarity(tokensA, tokensB);
        assert.ok(sim > 0.7 && sim < 1);
        assert.equal(jaccardSimilarity([], tokensA), 0);
    });

    it('validates structure for all 5 question types', () => {
        assert.equal(validateQuestionStructure(baseMCQ).valid, true);

        const dupOptions = { ...baseMCQ, options: ['3', '3', '4', '5'] };
        assert.equal(validateQuestionStructure(dupOptions).valid, false);

        const shortPuzzle = {
            type: 'Puzzle',
            language: 'Python',
            tier: 'Basic',
            difficulty: 'Easy',
            story: 'Order lines.',
            puzzleText: ['a = 1', 'b = 2', 'print(a + b)'],
            explanation: 'Adds numbers.',
        };
        assert.equal(validateQuestionStructure(shortPuzzle).valid, false);

        const validBug = {
            type: 'FindTheBug',
            language: 'Python',
            tier: 'Basic',
            difficulty: 'Easy',
            story: 'Find the bug.',
            question: 'Which line fails?',
            codeBlock: 'x = 1\ny = 0\nprint(x / y)',
            buggyLineIndex: 2,
            explanation: 'Division by zero.',
        };
        assert.equal(validateQuestionStructure(validBug).valid, true);
        assert.equal(
            validateQuestionStructure({ ...validBug, buggyLineIndex: 9 }).valid,
            false
        );

        const validBlank = {
            type: 'FillInBlank',
            language: 'Python',
            tier: 'Basic',
            difficulty: 'Easy',
            story: 'Fill blank.',
            question: 'Use ___ to get length.',
            codeBlock: '___([1, 2])',
            blankAnswer: 'len',
            explanation: 'len() returns length.',
        };
        assert.equal(validateQuestionStructure(validBlank).valid, true);
        assert.equal(
            validateQuestionStructure({ ...validBlank, question: 'No marker', codeBlock: 'x' })
                .valid,
            false
        );
    });

    it('checks tier/difficulty level alignment heuristics', () => {
        const basicWithMutex = {
            ...baseMCQ,
            tier: 'Basic',
            difficulty: 'Easy',
            question: 'How does a mutex semaphore prevent deadlock?',
        };
        const resBad = checkLevelAlignment(basicWithMutex);
        assert.equal(resBad.aligned, false);
        assert.ok(resBad.score < 60);

        const advWithMutex = {
            ...basicWithMutex,
            tier: 'Advanced',
            difficulty: 'Hard',
        };
        const resGood = checkLevelAlignment(advWithMutex);
        assert.equal(resGood.aligned, true);

        const basicLongPuzzle = {
            type: 'Puzzle',
            language: 'Python',
            tier: 'Basic',
            difficulty: 'Easy',
            story: 'Order lines.',
            puzzleText: ['1', '2', '3', '4', '5', '6', '7', '8', '9'],
            explanation: 'Too many lines for Basic.',
        };
        assert.equal(checkLevelAlignment(basicLongPuzzle).aligned, false);
    });

    it('checkAndInsertQuestion rejects exact hash, rejects fuzzy Jaccard, and inserts valid unique question', async () => {
        const origFindOne = Question.findOne;
        const origFind = Question.find;
        const origSave = Question.prototype.save;

        try {
            // 1. Exact duplicate
            Question.findOne = () => ({
                select: () => ({
                    lean: async () => ({ _id: 'existing-1' }),
                }),
            });
            const exactRes = await checkAndInsertQuestion(baseMCQ, { skipAISecondary: true });
            assert.equal(exactRes.inserted, false);
            assert.match(exactRes.reason, /Exact duplicate/i);

            // 2. Fuzzy Jaccard duplicate
            Question.findOne = () => ({
                select: () => ({
                    lean: async () => null,
                }),
            });
            const candidateTokens = extractTokens(
                `${baseMCQ.topic} ${normalizeQuestionText(baseMCQ)}`
            );
            Question.find = () => ({
                select: () => ({
                    limit: () => ({
                        lean: async () => [{ tokens: candidateTokens }],
                    }),
                }),
            });
            const fuzzyRes = await checkAndInsertQuestion(baseMCQ, { skipAISecondary: true });
            assert.equal(fuzzyRes.inserted, false);
            assert.match(fuzzyRes.reason, /Jaccard/i);

            // 3. Unique valid question inserts cleanly
            Question.find = () => ({
                select: () => ({
                    limit: () => ({
                        lean: async () => [{ tokens: ['unrelated', 'sql', 'select', 'join'] }],
                    }),
                }),
            });
            Question.prototype.save = async function mockSave() {
                return this;
            };
            const okRes = await checkAndInsertQuestion(baseMCQ, { skipAISecondary: true });
            assert.equal(okRes.inserted, true);
            assert.equal(okRes.question.contentHash, computeContentHash(baseMCQ));
            assert.ok(Array.isArray(okRes.question.tokens) && okRes.question.tokens.length > 0);
        } finally {
            Question.findOne = origFindOne;
            Question.find = origFind;
            Question.prototype.save = origSave;
        }
    });
});

describe('Phase 2 - Ranks, Evaluation, Spaced Repetition & recordAnswer', () => {
    function createMockStateModel(initialStates = []) {
        const store = new Map(
            initialStates.map((s) => [`${s.userId}:${s.questionId}`, { ...s }])
        );
        return class MockState {
            constructor(doc) {
                Object.assign(this, doc);
            }
            async save() {
                store.set(`${this.userId}:${this.questionId}`, { ...this });
                return this;
            }
            static async findOne({ userId, questionId }) {
                const found = store.get(`${userId}:${questionId}`);
                return found ? new MockState(found) : null;
            }
        };
    }

    it('computeRankTitle maps XP thresholds accurately', () => {
        assert.equal(computeRankTitle(0), 'Apprentice Coder');
        assert.equal(computeRankTitle(100), 'Script Initiate');
        assert.equal(computeRankTitle(300), 'Syntax Ranger');
        assert.equal(computeRankTitle(600), 'Logic Knight');
        assert.equal(computeRankTitle(1000), 'Algorithm Adept');
        assert.equal(computeRankTitle(1600), 'Systems Archon');
        assert.equal(computeRankTitle(2500), 'Grandmaster Architect');
    });

    it('evaluateAnswer grades all 5 question types server-side', () => {
        assert.equal(
            evaluateAnswer({ type: 'MCQ', correctIndex: 2, options: ['a', 'b', 'c', 'd'] }, { selectedIndex: 2 })
                .correct,
            true
        );
        assert.equal(
            evaluateAnswer({ type: 'Promotional', correctIndex: 0, options: ['a', 'b', 'c', 'd'] }, { selectedIndex: 1 })
                .correct,
            false
        );
        assert.equal(
            evaluateAnswer(
                { type: 'Puzzle', puzzleText: ['a', 'b', 'c', 'd', 'e', 'f'] },
                { orderedLines: ['a', 'b', 'c', 'd', 'e', 'f'] }
            ).correct,
            true
        );
        assert.equal(
            evaluateAnswer(
                { type: 'FindTheBug', codeBlock: 'l0\nl1\nl2', buggyLineIndex: 1 },
                { selectedLineIndex: 1 }
            ).correct,
            true
        );
        assert.equal(
            evaluateAnswer(
                { type: 'FillInBlank', blankAnswer: 'DISTINCT', acceptableAnswers: ['distinct'] },
                { text: '  distinct ' }
            ).correct,
            true
        );
    });

    it('sanitizeQuestionForClient strips answer keys', () => {
        const sanitized = sanitizeQuestionForClient({
            _id: 'q1',
            type: 'MCQ',
            language: 'Python',
            tier: 'Basic',
            difficulty: 'Easy',
            story: 'Story',
            question: 'Q?',
            options: ['1', '2', '3', '4'],
            correctIndex: 1,
            buggyLineIndex: 0,
            blankAnswer: 'x',
            acceptableAnswers: ['x'],
            contentHash: 'abc',
            tokens: ['a'],
        });
        assert.equal(sanitized.correctIndex, undefined);
        assert.equal(sanitized.buggyLineIndex, undefined);
        assert.equal(sanitized.blankAnswer, undefined);
        assert.equal(sanitized.acceptableAnswers, undefined);
        assert.equal(sanitized.contentHash, undefined);
    });

    it('recordAnswer handles fail -> +10m, 1st recovery -> +1d, 2nd correct -> mastered, hearts, streaks & badges', async () => {
        const MockState = createMockStateModel();
        const player = {
            xp: 0,
            weeklyXp: 200,
            weeklyResetAt: new Date('2026-01-01T00:00:00Z'), // > 7 days before 2026-01-20
            rankTitle: 'Apprentice Coder',
            streakCount: 2,
            longestStreak: 2,
            lastActiveDate: '2026-01-19',
            hearts: 5,
            maxHearts: 5,
            heartsUpdatedAt: new Date('2026-01-20T10:00:00Z'),
            languageStats: {},
            badges: [],
            activeRound: { combo: 0 },
        };

        const question = {
            _id: 'q100',
            type: 'MCQ',
            language: 'Python',
            tier: 'Basic',
            difficulty: 'Easy',
            topic: 'Fundamentals',
            options: ['A', 'B', 'C', 'D'],
            correctIndex: 1,
            explanation: 'B is right.',
        };

        const t0 = new Date('2026-01-20T10:00:00Z');

        // 1. Fail answer: +10 min review, requeued, heart deducted, weeklyXp reset
        const failRes = await recordAnswer({
            userId: 'u1',
            player,
            question,
            answerPayload: { selectedIndex: 0 },
            stateModel: MockState,
            now: t0,
        });
        assert.equal(failRes.correct, false);
        assert.equal(failRes.xpEarned, 0);
        assert.equal(failRes.hearts, 4);
        assert.equal(failRes.stateStatus, 'failed');
        assert.equal(failRes.requeued, true);
        assert.equal(player.weeklyXp, 0);

        const failedState = await MockState.findOne({ userId: 'u1', questionId: 'q100' });
        assert.equal(failedState.failCount, 1);
        assert.equal(failedState.consecutiveCorrect, 0);
        assert.equal(failedState.nextReviewAt.getTime() - t0.getTime(), 10 * 60 * 1000);

        // 2. Heart regen after 30 mins + 1st recovery -> learning (+1 day) + streak_3 + first_solve
        const t1 = new Date(t0.getTime() + 30 * 60 * 1000);
        const rec1Res = await recordAnswer({
            userId: 'u1',
            player,
            question,
            answerPayload: { selectedIndex: 1 },
            stateModel: MockState,
            now: t1,
        });
        assert.equal(rec1Res.correct, true);
        assert.equal(rec1Res.hearts, 5); // regenerated 1 heart after 30m
        assert.equal(rec1Res.stateStatus, 'learning');
        assert.equal(rec1Res.requeued, false);
        assert.equal(rec1Res.streakCount, 3);
        assert.ok(rec1Res.xpEarned >= 10);
        assert.ok(rec1Res.newBadges.some((b) => b.id === 'first_solve'));
        assert.ok(rec1Res.newBadges.some((b) => b.id === 'streak_3'));

        const learningState = await MockState.findOne({ userId: 'u1', questionId: 'q100' });
        assert.equal(learningState.consecutiveCorrect, 1);
        assert.equal(learningState.nextReviewAt.getTime() - t1.getTime(), 24 * 60 * 60 * 1000);

        // 3. 2nd consecutive correct -> mastered
        const t2 = new Date(t1.getTime() + 24 * 60 * 60 * 1000);
        const rec2Res = await recordAnswer({
            userId: 'u1',
            player,
            question,
            answerPayload: { selectedIndex: 1 },
            stateModel: MockState,
            now: t2,
        });
        assert.equal(rec2Res.correct, true);
        assert.equal(rec2Res.stateStatus, 'mastered');
        assert.equal(rec2Res.streakCount, 4);

        const masteredState = await MockState.findOne({ userId: 'u1', questionId: 'q100' });
        assert.equal(masteredState.consecutiveCorrect, 2);
        assert.equal(masteredState.nextReviewAt, null);
    });

    it('regenerateHearts does not exceed maxHearts and practice mode skips heart deduction', async () => {
        const MockState = createMockStateModel();
        const player = {
            xp: 495,
            weeklyXp: 0,
            weeklyResetAt: new Date('2026-01-20T00:00:00Z'),
            hearts: 2,
            maxHearts: 5,
            heartsUpdatedAt: new Date('2026-01-20T00:00:00Z'),
            languageStats: {},
            badges: [],
        };
        const now = new Date('2026-01-20T01:05:00Z'); // +65 min => +2 hearts => 4
        assert.equal(regenerateHearts(player, now), 4);

        const res = await recordAnswer({
            userId: 'u2',
            player,
            question: {
                _id: 'q200',
                type: 'MCQ',
                language: 'Java',
                tier: 'Basic',
                difficulty: 'Easy',
                options: ['a', 'b', 'c', 'd'],
                correctIndex: 0,
            },
            answerPayload: { selectedIndex: 3 },
            isPractice: true,
            stateModel: MockState,
            now,
        });
        assert.equal(res.hearts, 4); // not deducted in practice mode
    });

    it('awardBadgeIfNew prevents duplicate badges', () => {
        const player = { badges: [] };
        const first = awardBadgeIfNew(player, 'daily_hero');
        const second = awardBadgeIfNew(player, 'daily_hero');
        assert.ok(first);
        assert.equal(second, null);
        assert.equal(player.badges.length, 1);
    });
});

describe('Phase 2 - Seed Data Integrity', () => {
    it('defines all 6 language NPCs matching existing public/npcs/* files', () => {
        assert.equal(INITIAL_NPCS.length, 6);
        const npcsDir = path.join(__dirname, '..', 'public', 'npcs');
        const seenLangs = new Set();
        for (const npc of INITIAL_NPCS) {
            seenLangs.add(npc.language);
            assert.ok(npc.image.startsWith('/npcs/'), `Expected /npcs/ path, got ${npc.image}`);
            const filename = path.basename(npc.image);
            assert.equal(fs.existsSync(path.join(npcsDir, filename)), true, filename);
        }
        for (const lang of SUPPORTED_LANGUAGES) {
            assert.equal(seenLangs.has(lang), true, `Missing language NPC for ${lang}`);
        }
    });

    it('covers all 6 languages and 5 question types with valid structure and level alignment', () => {
        const seenLangs = new Set();
        const seenTypes = new Set();

        for (const q of INITIAL_QUESTIONS) {
            seenLangs.add(q.language);
            seenTypes.add(q.type);
            const struct = validateQuestionStructure(q);
            assert.equal(
                struct.valid,
                true,
                `Structure invalid for ${q.language}/${q.type}: ${struct.errors.join(', ')}`
            );
            const align = checkLevelAlignment(q);
            assert.equal(
                align.aligned,
                true,
                `Level misaligned for ${q.language}/${q.type}: ${align.reason}`
            );
        }

        for (const lang of SUPPORTED_LANGUAGES) {
            assert.equal(seenLangs.has(lang), true, `Missing seed questions for ${lang}`);
        }
        for (const type of VALID_TYPES) {
            assert.equal(seenTypes.has(type), true, `Missing seed questions for ${type}`);
        }
    });
});
