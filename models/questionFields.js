const mongoose = require('mongoose');
const { SUPPORTED_LANGUAGES, TIERS, DIFFS } = require('../utils/ranks');

const testCaseSchema = new mongoose.Schema(
    {
        input: { type: mongoose.Schema.Types.Mixed, default: [] },
        expected: { type: mongoose.Schema.Types.Mixed },
        description: { type: String, default: '' },
        isHidden: { type: Boolean, default: false },
    },
    { _id: false }
);

function buildQuestionFields({ uniqueHash = true } = {}) {
    return {
        type: {
            type: String,
            enum: ['MCQ', 'Puzzle', 'Promotional', 'FindTheBug', 'FillInBlank', 'CodeChallenge'],
            required: true,
        },
        language: {
            type: String,
            enum: SUPPORTED_LANGUAGES,
            required: true,
        },
        tier: {
            type: String,
            enum: TIERS,
            required: true,
        },
        difficulty: {
            type: String,
            enum: DIFFS,
            required: true,
        },
        topic: {
            type: String,
            default: 'Fundamentals',
            trim: true,
        },

        // Shared intro or context
        story: { type: String, required: true },

        // Prompt for MCQ, Promotional, FindTheBug, FillInBlank, CodeChallenge
        question: {
            type: String,
            required: function () {
                return ['MCQ', 'Promotional', 'FindTheBug', 'FillInBlank', 'CodeChallenge'].includes(
                    this.type
                );
            },
        },
        codeBlock: {
            type: String,
            default: '',
        },
        options: {
            type: [String],
            validate: {
                validator(v) {
                    if (this.type === 'MCQ' || this.type === 'Promotional') {
                        return Array.isArray(v) && v.length === 4;
                    }
                    return true;
                },
                message: 'Options must be an array of 4 strings.',
            },
        },
        correctIndex: {
            type: Number,
            required: function () {
                return this.type === 'MCQ' || this.type === 'Promotional';
            },
            min: 0,
            max: 3,
        },

        // For Puzzle — an ordered block of code lines
        puzzleText: {
            type: [String],
            validate: {
                validator(v) {
                    if (this.type === 'Puzzle') {
                        return Array.isArray(v) && v.length >= 6;
                    }
                    return true;
                },
                message: 'Puzzle must have at least 6 lines.',
            },
        },

        // For FindTheBug
        buggyLineIndex: {
            type: Number,
            min: 0,
            required: function () {
                return this.type === 'FindTheBug';
            },
        },

        // For FillInBlank
        blankAnswer: {
            type: String,
            required: function () {
                return this.type === 'FillInBlank';
            },
        },
        acceptableAnswers: {
            type: [String],
            default: [],
        },

        // For CodeChallenge
        starterCode: {
            type: String,
            default: '',
        },
        functionName: {
            type: String,
            default: '',
        },
        testCases: {
            type: [testCaseSchema],
            default: [],
        },
        timeLimitMs: {
            type: Number,
            default: 2000,
        },

        // Learning aids
        explanation: { type: String, default: '' },
        hint: { type: String, default: '' },

        // Provenance & moderation
        source: {
            type: String,
            enum: ['seed', 'ai', 'community'],
            default: 'seed',
        },
        authorId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            default: null,
        },
        contentHash: uniqueHash
            ? {
                  type: String,
                  unique: true,
                  sparse: true,
              }
            : {
                  type: String,
                  index: true,
              },
        tokens: {
            type: [String],
            default: [],
        },
        qualityScore: {
            type: Number,
            default: 100,
        },
        aiMeta: {
            provider: { type: String, default: '' },
            model: { type: String, default: '' },
            promptVersion: { type: String, default: '' },
            verifiedLevel: { type: String, default: '' },
        },
    };
}

module.exports = {
    testCaseSchema,
    buildQuestionFields,
};
