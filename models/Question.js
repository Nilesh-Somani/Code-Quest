// server/models/Question.js
const mongoose = require('mongoose');

const questionSchema = new mongoose.Schema({
    type: {
        type: String,
        enum: ['MCQ', 'Puzzle', 'Promotional'],
        required: true
    },
    language: { type: String, required: true },
    tier: { type: String, enum: ['Basic', 'Intermediate', 'Advanced'], required: true },
    difficulty: { type: String, enum: ['Easy', 'Medium', 'Hard'], required: true },

    // Shared intro or context
    story: { type: String, required: true },

    // For MCQ & Promotional
    question: {
        type: String,
        required: function () {
            return this.type === 'MCQ' || this.type === 'Promotional';
        }
    },
    codeBlock: {
        type: String,
        default: ''  // optional, but present if your MCQ or Promo has sample code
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
            message: 'Options must be an array of 4 strings.'
        }
    },
    correctIndex: {
        type: Number,
        required: function () {
            return this.type === 'MCQ' || this.type === 'Promotional';
        },
        min: 0,
        max: 3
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
            message: 'Puzzle must have at least 6 lines.'
        }
    }

}, { timestamps: true });

module.exports = mongoose.model('Question', questionSchema);