const express = require('express');
const mongoose = require('mongoose');
const NPC = require('../models/NPC');
const { LANGUAGE_NPCS, LANGUAGE_NPC_IMAGES } = require('../utils/npcs');

const router = express.Router();

function enrichNpcWithCatalog(doc) {
    const obj = doc && typeof doc.toObject === 'function' ? doc.toObject() : { ...doc };
    const template = LANGUAGE_NPCS.find(
        (item) => item.image === obj.image || (obj.language && item.language === obj.language)
    );
    if (!template) return obj;
    return {
        ...template,
        ...obj,
        id: obj.id || template.id,
        greetings:
            Array.isArray(obj.greetings) && obj.greetings.length > 0
                ? obj.greetings
                : template.greetings,
        correctLines:
            Array.isArray(obj.correctLines) && obj.correctLines.length > 0
                ? obj.correctLines
                : template.correctLines,
        wrongLines:
            Array.isArray(obj.wrongLines) && obj.wrongLines.length > 0
                ? obj.wrongLines
                : template.wrongLines,
        hintLines:
            Array.isArray(obj.hintLines) && obj.hintLines.length > 0
                ? obj.hintLines
                : template.hintLines,
        victoryLines:
            Array.isArray(obj.victoryLines) && obj.victoryLines.length > 0
                ? obj.victoryLines
                : template.victoryLines,
    };
}

router.get('/', async (_req, res) => {
    try {
        const isMocked = NPC.find !== mongoose.Model.find;
        if (mongoose.connection.readyState !== 1 && !isMocked) {
            return res.json(LANGUAGE_NPCS);
        }

        const query = NPC.find();
        const raw = query && typeof query.lean === 'function' ? await query.lean() : await query;
        const npcs = Array.isArray(raw) ? raw : [];

        const currentNpcs = npcs.filter((n) => n && LANGUAGE_NPC_IMAGES.has(n.image));
        if (currentNpcs.length === LANGUAGE_NPCS.length) {
            return res.json(currentNpcs.map(enrichNpcWithCatalog));
        }

        return res.json(LANGUAGE_NPCS);
    } catch (_err) {
        return res.json(LANGUAGE_NPCS);
    }
});

module.exports = router;