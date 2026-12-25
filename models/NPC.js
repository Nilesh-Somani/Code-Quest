const mongoose = require('mongoose');

const NPCSchema = new mongoose.Schema({
    name: { type: String, required: true },         // NPC name (displayed)
    image: { type: String, required: true },        // Image path (e.g. /npcs/java_duke.png)
    tier: { type: String, required: true },         // Basic / Intermediate / Advanced
    diff: { type: String, required: true },         // Easy / Medium / Hard
    language: { type: String, default: '' },        // Associated programming language
    title: { type: String, default: '' },           // Mentor role/title
    tagline: { type: String, default: '' },         // Short mentor tagline
    greetings: { type: [String], default: [] },
    correctLines: { type: [String], default: [] },
    wrongLines: { type: [String], default: [] },
    hintLines: { type: [String], default: [] },
    victoryLines: { type: [String], default: [] },
});

module.exports = mongoose.model('NPC', NPCSchema);