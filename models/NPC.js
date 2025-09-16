const mongoose = require('mongoose');

const NPCSchema = new mongoose.Schema({
    name: { type: String, required: true },         // NPC name (displayed)
    image: { type: String, required: true },        // Image filename (without path prefix)
    tier: { type: String, required: true },         // Basic / Intermediate / Advanced
    diff: { type: String, required: true },         // Easy / Medium / Hard
});

module.exports = mongoose.model('NPC', NPCSchema);