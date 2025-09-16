const mongoose = require('mongoose');
const PlayerSchema = new mongoose.Schema({
    email: { type: String, required: true, unique: true }, // or reference userId
    createdAt: { type: Date, default: Date.now },
    progress: {
        qIndex: { type: Number, default: 0 },
        roundCorrect: { type: Number, default: 0 },
        nextPuzzleAt: { type: Number, default: 3 },
        puzzleIndex: { type: Number, default: 0 },
        showingPromo: { type: Boolean, default: false },
        mcqPool: { type: Array, default: [] },
        puzzlePool: { type: Array, default: [] },
        promotionPool: { type: Array, default: [] },
        tier: { type: Number, default: 0 },
        diff: { type: Number, default: 0 },
        language: { type: String, default: '' }
    }
});
module.exports = mongoose.model('Player', PlayerSchema);