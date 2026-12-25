const crypto = require('crypto');
const mongoose = require('mongoose');
const Question = require('../models/Question');
const QuestionDraft = require('../models/QuestionDraft');
const UserQuiz = require('../models/UserQuiz');
const {
    computeContentHash,
    normalizeQuestionText,
    extractTokens,
} = require('../services/questions/dedupAndLevelCheck');
const { normalizeBlankMarker } = require('../utils/fillBlank');

function computeQuestionContentHash(doc) {
    return computeContentHash(doc);
}

function tokenizeQuestion(doc) {
    const normalized = normalizeQuestionText(doc);
    return extractTokens(`${(doc && doc.topic) || ''} ${normalized}`);
}

function computeQuizContentHash(quiz = {}) {
    const questionsText = (Array.isArray(quiz.questions) ? quiz.questions : [])
        .map((item) =>
            [
                item && item.type,
                item && item.prompt,
                item && item.codeBlock,
                ...((item && item.options) || []),
                item && item.blankAnswer,
                item && item.explanation,
            ].join(' ')
        )
        .join(' | ');

    const canonical = `${quiz.language || ''}|${quiz.tier || ''}|${quiz.difficulty || ''}|${quiz.title || ''}|${questionsText}`;
    const normalized = String(canonical || '')
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim();
    return crypto.createHash('sha256').update(normalized, 'utf8').digest('hex');
}

function isModelQueryable(Model) {
    if (!Model || typeof Model.find !== 'function') return false;
    const isConnected = Boolean(mongoose.connection && mongoose.connection.readyState === 1);
    return isConnected || Model.find !== mongoose.Model.find;
}

async function applyBulkUpdates(Model, bulkOps) {
    if (!Model || typeof Model.bulkWrite !== 'function' || bulkOps.length === 0) return;
    const BATCH_SIZE = 500;
    for (let i = 0; i < bulkOps.length; i += BATCH_SIZE) {
        await Model.bulkWrite(bulkOps.slice(i, i + BATCH_SIZE), { ordered: false });
    }
}

const QUESTION_TEXT_INDEX_NAME = 'question_text_topic_text_explanation_text';
const QUESTION_TEXT_LANGUAGE_OVERRIDE = 'textSearchLanguage';

/**
 * Drops a legacy Question text index using MongoDB's default `language` override
 * and resyncs schema indexes so inserts with `language: 'Python' | ...` succeed.
 */
async function ensureQuestionTextIndex({ dryRun = false } = {}) {
    const collection = Question && Question.collection;
    if (!collection) {
        return { checked: false, dropped: false, synced: false };
    }

    const isConnected = Boolean(mongoose.connection && mongoose.connection.readyState === 1);
    const hasOwnGetIndexes = Object.prototype.hasOwnProperty.call(collection, 'getIndexes');
    const hasOwnListIndexes = Object.prototype.hasOwnProperty.call(collection, 'listIndexes');

    // Avoid Mongoose command buffering hangs when models are mocked without an active DB connection.
    if (!isConnected && collection.buffer && !hasOwnGetIndexes && !hasOwnListIndexes) {
        return { checked: false, dropped: false, synced: false };
    }

    const canGetIndexes = typeof collection.getIndexes === 'function';
    const canListIndexes = typeof collection.listIndexes === 'function';
    if (!canGetIndexes && !canListIndexes) {
        return { checked: false, dropped: false, synced: false };
    }

    let indexes;
    try {
        if (hasOwnGetIndexes || (!isConnected && canGetIndexes && !hasOwnListIndexes) || !canListIndexes) {
            indexes = await collection.getIndexes({ full: true });
        } else {
            const cursor = collection.listIndexes();
            indexes = cursor && typeof cursor.toArray === 'function'
                ? await cursor.toArray()
                : await cursor;
        }
    } catch (err) {
        if (err && (err.codeName === 'NamespaceNotFound' || err.code === 26)) {
            return { checked: true, dropped: false, synced: false };
        }
        throw err;
    }

    let textIndex = null;
    if (Array.isArray(indexes)) {
        textIndex = indexes.find((idx) => idx && idx.name === QUESTION_TEXT_INDEX_NAME) || null;
    } else if (indexes && typeof indexes === 'object') {
        const entry = indexes[QUESTION_TEXT_INDEX_NAME];
        if (entry && !Array.isArray(entry) && typeof entry === 'object') {
            textIndex = entry;
        }
    }

    if (!textIndex || textIndex.language_override === QUESTION_TEXT_LANGUAGE_OVERRIDE) {
        return { checked: true, dropped: false, synced: false };
    }

    if (dryRun) {
        return { checked: true, dropped: false, synced: false, needsRecreate: true };
    }

    if (typeof collection.dropIndex === 'function') {
        await collection.dropIndex(QUESTION_TEXT_INDEX_NAME);
    }

    const canSyncIndexes =
        typeof Question.syncIndexes === 'function' &&
        (isConnected || Question.syncIndexes !== mongoose.Model.syncIndexes);
    if (canSyncIndexes) {
        await Question.syncIndexes();
    }

    return { checked: true, dropped: true, synced: canSyncIndexes };
}

async function backfillQuestions({ dryRun = false } = {}) {
    await ensureQuestionTextIndex({ dryRun });

    const questions = await Question.find({}).lean();
    const seenHashes = new Set(questions.map((q) => q.contentHash).filter(Boolean));

    let updated = 0;
    let duplicatesSkipped = 0;
    const bulkOps = [];

    for (const q of questions) {
        const updates = {};
        let blankNormalized = false;
        let effectiveDoc = q;

        if (q.type === 'FillInBlank') {
            const nextQuestion =
                typeof q.question === 'string'
                    ? normalizeBlankMarker(q.question, q.blankAnswer)
                    : q.question;
            const nextCodeBlock =
                typeof q.codeBlock === 'string'
                    ? normalizeBlankMarker(q.codeBlock, q.blankAnswer)
                    : q.codeBlock;

            const questionChanged = typeof q.question === 'string' && nextQuestion !== q.question;
            const codeChanged = typeof q.codeBlock === 'string' && nextCodeBlock !== q.codeBlock;

            if (questionChanged) {
                updates.question = nextQuestion;
                blankNormalized = true;
            }
            if (codeChanged) {
                updates.codeBlock = nextCodeBlock;
                blankNormalized = true;
            }
            if (blankNormalized) {
                effectiveDoc = {
                    ...q,
                    ...(questionChanged ? { question: nextQuestion } : {}),
                    ...(codeChanged ? { codeBlock: nextCodeBlock } : {}),
                };
            }
        }

        if (!q.contentHash || blankNormalized) {
            const hash = computeQuestionContentHash(effectiveDoc);
            if (hash !== q.contentHash) {
                if (seenHashes.has(hash)) {
                    duplicatesSkipped += 1;
                } else {
                    if (q.contentHash) seenHashes.delete(q.contentHash);
                    seenHashes.add(hash);
                    updates.contentHash = hash;
                }
            }
        }

        if (!Array.isArray(q.tokens) || q.tokens.length === 0 || blankNormalized) {
            const tokens = tokenizeQuestion(effectiveDoc);
            if (tokens.length > 0) {
                updates.tokens = tokens;
            }
        }

        if (!q.source) {
            updates.source = 'seed';
        }
        if (!q.status) {
            updates.status = 'published';
        }
        if (!q.topic) {
            updates.topic = 'Fundamentals';
        }

        if (Object.keys(updates).length > 0) {
            updated += 1;
            if (!dryRun) {
                bulkOps.push({
                    updateOne: {
                        filter: { _id: q._id },
                        update: { $set: updates },
                    },
                });
            }
        }
    }

    if (!dryRun && bulkOps.length > 0) {
        await applyBulkUpdates(Question, bulkOps);
    }

    let draftsUpdated = 0;
    if (isModelQueryable(QuestionDraft)) {
        const drafts = await QuestionDraft.find({}).lean();
        const seenDraftHashes = new Set(drafts.map((d) => d.contentHash).filter(Boolean));
        const draftBulkOps = [];

        for (const d of drafts) {
            if (d.type !== 'FillInBlank') continue;

            const nextQuestion =
                typeof d.question === 'string'
                    ? normalizeBlankMarker(d.question, d.blankAnswer)
                    : d.question;
            const nextCodeBlock =
                typeof d.codeBlock === 'string'
                    ? normalizeBlankMarker(d.codeBlock, d.blankAnswer)
                    : d.codeBlock;

            const questionChanged = typeof d.question === 'string' && nextQuestion !== d.question;
            const codeChanged = typeof d.codeBlock === 'string' && nextCodeBlock !== d.codeBlock;

            if (!questionChanged && !codeChanged) continue;

            const updates = {};
            if (questionChanged) updates.question = nextQuestion;
            if (codeChanged) updates.codeBlock = nextCodeBlock;

            const effectiveDraft = {
                ...d,
                ...(questionChanged ? { question: nextQuestion } : {}),
                ...(codeChanged ? { codeBlock: nextCodeBlock } : {}),
            };

            const hash = computeQuestionContentHash(effectiveDraft);
            if (hash !== d.contentHash) {
                if (seenDraftHashes.has(hash)) {
                    duplicatesSkipped += 1;
                } else {
                    if (d.contentHash) seenDraftHashes.delete(d.contentHash);
                    seenDraftHashes.add(hash);
                    updates.contentHash = hash;
                }
            }

            const tokens = tokenizeQuestion(effectiveDraft);
            if (tokens.length > 0) {
                updates.tokens = tokens;
            }

            draftsUpdated += 1;
            if (!dryRun) {
                draftBulkOps.push({
                    updateOne: {
                        filter: { _id: d._id },
                        update: { $set: updates },
                    },
                });
            }
        }

        if (!dryRun && draftBulkOps.length > 0) {
            await applyBulkUpdates(QuestionDraft, draftBulkOps);
        }
    }

    let quizzesUpdated = 0;
    if (isModelQueryable(UserQuiz)) {
        const quizzes = await UserQuiz.find({}).lean();
        const seenQuizHashes = new Set(quizzes.map((qz) => qz.contentHash).filter(Boolean));
        const quizBulkOps = [];

        for (const quiz of quizzes) {
            if (!Array.isArray(quiz.questions) || quiz.questions.length === 0) continue;

            let anyChanged = false;
            const nextQuestions = quiz.questions.map((item) => {
                if (!item || item.type !== 'FillInBlank') return item;

                const nextPrompt =
                    typeof item.prompt === 'string'
                        ? normalizeBlankMarker(item.prompt, item.blankAnswer)
                        : item.prompt;
                const nextCodeBlock =
                    typeof item.codeBlock === 'string'
                        ? normalizeBlankMarker(item.codeBlock, item.blankAnswer)
                        : item.codeBlock;

                const promptChanged = typeof item.prompt === 'string' && nextPrompt !== item.prompt;
                const codeChanged =
                    typeof item.codeBlock === 'string' && nextCodeBlock !== item.codeBlock;

                if (!promptChanged && !codeChanged) return item;

                anyChanged = true;
                return {
                    ...item,
                    ...(promptChanged ? { prompt: nextPrompt } : {}),
                    ...(codeChanged ? { codeBlock: nextCodeBlock } : {}),
                };
            });

            if (!anyChanged) continue;

            const updates = { questions: nextQuestions };
            const hash = computeQuizContentHash({ ...quiz, questions: nextQuestions });
            if (hash !== quiz.contentHash) {
                if (seenQuizHashes.has(hash)) {
                    duplicatesSkipped += 1;
                } else {
                    if (quiz.contentHash) seenQuizHashes.delete(quiz.contentHash);
                    seenQuizHashes.add(hash);
                    updates.contentHash = hash;
                }
            }

            quizzesUpdated += 1;
            if (!dryRun) {
                quizBulkOps.push({
                    updateOne: {
                        filter: { _id: quiz._id },
                        update: { $set: updates },
                    },
                });
            }
        }

        if (!dryRun && quizBulkOps.length > 0) {
            await applyBulkUpdates(UserQuiz, quizBulkOps);
        }
    }

    return {
        dryRun,
        totalQuestions: questions.length,
        updated,
        duplicatesSkipped,
        draftsUpdated,
        quizzesUpdated,
    };
}

async function main() {
    const dryRun = process.argv.includes('--dry-run');
    if (!process.env.MONGO_URI) {
        console.error('MONGO_URI is required');
        process.exit(1);
    }

    await mongoose.connect(process.env.MONGO_URI);
    try {
        const summary = await backfillQuestions({ dryRun });
        console.log('[backfillQuestions]', JSON.stringify(summary));
    } finally {
        await mongoose.disconnect();
    }
}

if (require.main === module) {
    require('dotenv').config();
    main().catch((err) => {
        console.error('[backfillQuestions] failed:', err);
        process.exit(1);
    });
}

module.exports = {
    computeQuestionContentHash,
    tokenizeQuestion,
    ensureQuestionTextIndex,
    backfillQuestions,
};
