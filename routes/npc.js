const express = require('express');
const NPC = require('../models/NPC');
const router = express.Router();

router.get('/', async (req, res) => {
    const npcs = await NPC.find();
    res.json(npcs);
});

module.exports = router;