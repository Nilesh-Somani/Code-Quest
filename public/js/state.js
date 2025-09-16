// State
let npcs = {}; // still used for NPC selection from DB
let canSaveOrLoad = false;
let questionLock = false;
let questionsBank = {
    MCQ: {},
    Puzzle: {},
    Promotional: {}
};

// Game Progress
let progress = {
    tier: 0,
    diff: 0,
    qIndex: 0,
    roundCorrect: 0,
    nextPuzzleAt: 3,
    puzzleIndex: 0,
    showingPromo: false,
    mcqPool: [],
    puzzlePool: [],
    promotionPool: [],
    language: null
};

// Elements
const tiers = ['Basic', 'Intermediate', 'Advanced'];
const diffs = ['Easy', 'Medium', 'Hard'];