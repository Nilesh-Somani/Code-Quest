require('dotenv').config();
const bcrypt = require('bcrypt');
const mongoose = require('mongoose');
const slugify = require('slugify');

const User = require('../models/User');
const Player = require('../models/Player');
const Question = require('../models/Question');
const QuestionDraft = require('../models/QuestionDraft');
const BlogPost = require('../models/BlogPost');
const BlogComment = require('../models/BlogComment');
const UserQuiz = require('../models/UserQuiz');
const DailyChallenge = require('../models/DailyChallenge');
const PlayerQuestionState = require('../models/PlayerQuestionState');
const DuelMatch = require('../models/DuelMatch');

const { ensureDefaultAdmin } = require('../services/auth/ensureDefaultAdmin');
const {
    verifyBlogSubmission,
    verifyQuizSubmission,
} = require('../services/moderation/contentVerifier');
const {
    computeContentHash,
    normalizeQuestionText,
    extractTokens,
    validateQuestionStructure,
    checkLevelAlignment,
} = require('../services/questions/dedupAndLevelCheck');
const { seedNPCs, seedQuestions } = require('./seedInitialQuestions');
const { seedCommunity } = require('./seedCommunity');
const { computeRankTitle, awardBadgeIfNew } = require('../utils/ranks');
const { getBlankMarker } = require('../utils/fillBlank');
const { AVATAR_PRESETS } = require('../utils/avatar');

const DEMO_PASSWORD = 'DemoUser@123';

function getPresetAvatar(index) {
    return AVATAR_PRESETS[index % AVATAR_PRESETS.length];
}

const DEMO_USERS = [
    {
        username: 'maya_lin',
        email: 'maya@demo.codequest.dev',
        displayName: 'Maya Lin',
        avatar: getPresetAvatar(6), // architect
        bio: 'Staff systems engineer exploring Python generators, TypeScript generics, and query optimization.',
        xp: 8420,
        weeklyXp: 680,
        streakCount: 24,
        longestStreak: 34,
        eloRating: 1740,
        duelStats: { wins: 19, losses: 4, draws: 1 },
        badges: [
            'first_solve',
            'streak_3',
            'streak_7',
            'topic_master',
            'polyglot',
            'bug_hunter',
            'daily_hero',
            'community_author',
            'quiz_creator',
            'xp_500',
            'xp_2000',
        ],
        progress: {
            qIndex: 2,
            roundCorrect: 2,
            nextPuzzleAt: 4,
            puzzleIndex: 2,
            showingPromo: false,
            tier: 2,
            diff: 2,
            language: 'Python',
        },
        languageStats: {
            Python: {
                xp: 3120,
                solved: 48,
                attempted: 52,
                correct: 48,
                bugsFound: 14,
                topicsCompleted: ['Fundamentals', 'Data Structures', 'Functions & Modules', 'OOP & Decorators'],
                topicSolved: {
                    Fundamentals: 10,
                    'Data Structures': 12,
                    'Functions & Modules': 10,
                    'OOP & Decorators': 9,
                    'Async & Generators': 7,
                },
            },
            'JavaScript/TypeScript': {
                xp: 2640,
                solved: 38,
                attempted: 42,
                correct: 38,
                bugsFound: 10,
                topicsCompleted: ['Fundamentals', 'Closures & Scope', 'Async & Promises'],
                topicSolved: {
                    Fundamentals: 9,
                    'Closures & Scope': 8,
                    'Async & Promises': 8,
                    'TypeScript Types': 7,
                    'Modules & Patterns': 6,
                },
            },
            SQL: {
                xp: 1580,
                solved: 24,
                attempted: 26,
                correct: 24,
                bugsFound: 6,
                topicsCompleted: ['Fundamentals', 'Filtering & Sorting'],
                topicSolved: {
                    Fundamentals: 7,
                    'Filtering & Sorting': 6,
                    'Joins & Relations': 6,
                    'Aggregations & Grouping': 5,
                },
            },
            'C/C++': {
                xp: 1080,
                solved: 16,
                attempted: 19,
                correct: 16,
                bugsFound: 4,
                topicsCompleted: ['Fundamentals'],
                topicSolved: {
                    Fundamentals: 6,
                    'Pointers & Memory': 5,
                    'STL & Templates': 5,
                },
            },
        },
    },
    {
        username: 'liam_vance',
        email: 'liam@demo.codequest.dev',
        displayName: 'Liam Vance',
        avatar: getPresetAvatar(1), // wizard
        bio: 'Backend specialist focused on Java concurrency, C++ RAII memory ownership, and relational schemas.',
        xp: 7610,
        weeklyXp: 540,
        streakCount: 18,
        longestStreak: 25,
        eloRating: 1680,
        duelStats: { wins: 16, losses: 5, draws: 2 },
        badges: [
            'first_solve',
            'streak_3',
            'streak_7',
            'topic_master',
            'polyglot',
            'bug_hunter',
            'daily_hero',
            'xp_500',
            'xp_2000',
        ],
        progress: {
            qIndex: 3,
            roundCorrect: 3,
            nextPuzzleAt: 5,
            puzzleIndex: 1,
            showingPromo: false,
            tier: 2,
            diff: 1,
            language: 'Java',
        },
        languageStats: {
            Java: {
                xp: 3180,
                solved: 44,
                attempted: 49,
                correct: 44,
                bugsFound: 11,
                topicsCompleted: ['Fundamentals', 'Control Flow & Methods', 'OOP & Classes', 'Collections & Generics'],
                topicSolved: {
                    Fundamentals: 10,
                    'Control Flow & Methods': 10,
                    'OOP & Classes': 9,
                    'Collections & Generics': 8,
                    'Concurrency & Streams': 7,
                },
            },
            'C/C++': {
                xp: 2450,
                solved: 32,
                attempted: 36,
                correct: 32,
                bugsFound: 9,
                topicsCompleted: ['Fundamentals', 'Pointers & Memory'],
                topicSolved: {
                    Fundamentals: 8,
                    'Pointers & Memory': 8,
                    'Arrays & Strings': 6,
                    'Structs & Classes': 5,
                    'STL & Templates': 5,
                },
            },
            SQL: {
                xp: 1980,
                solved: 26,
                attempted: 29,
                correct: 26,
                bugsFound: 5,
                topicsCompleted: ['Fundamentals', 'Joins & Relations'],
                topicSolved: {
                    Fundamentals: 7,
                    'Filtering & Sorting': 6,
                    'Joins & Relations': 7,
                    'Aggregations & Grouping': 6,
                },
            },
        },
    },
    {
        username: 'sara_patel',
        email: 'sara@demo.codequest.dev',
        displayName: 'Sara Patel',
        avatar: getPresetAvatar(5), // scholar
        bio: 'Frontend architect obsessed with accessible HTML landmarks, CSS Grid systems, and strict TypeScript.',
        xp: 6890,
        weeklyXp: 490,
        streakCount: 15,
        longestStreak: 21,
        eloRating: 1590,
        duelStats: { wins: 14, losses: 6, draws: 1 },
        badges: [
            'first_solve',
            'streak_3',
            'streak_7',
            'topic_master',
            'polyglot',
            'daily_hero',
            'community_author',
            'quiz_creator',
            'xp_500',
            'xp_2000',
        ],
        progress: {
            qIndex: 1,
            roundCorrect: 1,
            nextPuzzleAt: 4,
            puzzleIndex: 0,
            showingPromo: false,
            tier: 1,
            diff: 2,
            language: 'JavaScript/TypeScript',
        },
        languageStats: {
            Web: {
                xp: 2890,
                solved: 40,
                attempted: 43,
                correct: 40,
                bugsFound: 10,
                topicsCompleted: ['Fundamentals', 'Semantic HTML', 'CSS Layout & Grid', 'DOM & Events'],
                topicSolved: {
                    Fundamentals: 9,
                    'Semantic HTML': 9,
                    'CSS Layout & Grid': 9,
                    'DOM & Events': 8,
                    'Accessibility & Performance': 5,
                },
            },
            'JavaScript/TypeScript': {
                xp: 2740,
                solved: 36,
                attempted: 40,
                correct: 36,
                bugsFound: 8,
                topicsCompleted: ['Fundamentals', 'Closures & Scope', 'TypeScript Types'],
                topicSolved: {
                    Fundamentals: 8,
                    'Closures & Scope': 8,
                    'Async & Promises': 7,
                    'TypeScript Types': 8,
                    'Modules & Patterns': 5,
                },
            },
            Python: {
                xp: 1260,
                solved: 18,
                attempted: 20,
                correct: 18,
                bugsFound: 4,
                topicsCompleted: ['Fundamentals'],
                topicSolved: {
                    Fundamentals: 7,
                    'Data Structures': 6,
                    'Functions & Modules': 5,
                },
            },
        },
    },
    {
        username: 'noah_kim',
        email: 'noah@demo.codequest.dev',
        displayName: 'Noah Kim',
        avatar: getPresetAvatar(3), // ninja
        bio: 'Algorithm enthusiast grinding C++ templates, pointer arithmetic, and dynamic programming puzzles.',
        xp: 5400,
        weeklyXp: 420,
        streakCount: 11,
        longestStreak: 16,
        eloRating: 1510,
        duelStats: { wins: 11, losses: 6, draws: 1 },
        badges: [
            'first_solve',
            'streak_3',
            'streak_7',
            'topic_master',
            'polyglot',
            'daily_hero',
            'xp_500',
            'xp_2000',
        ],
        progress: {
            qIndex: 2,
            roundCorrect: 2,
            nextPuzzleAt: 4,
            puzzleIndex: 1,
            showingPromo: false,
            tier: 1,
            diff: 1,
            language: 'C/C++',
        },
        languageStats: {
            'C/C++': {
                xp: 2680,
                solved: 34,
                attempted: 39,
                correct: 34,
                bugsFound: 8,
                topicsCompleted: ['Fundamentals', 'Pointers & Memory', 'Arrays & Strings'],
                topicSolved: {
                    Fundamentals: 8,
                    'Pointers & Memory': 8,
                    'Arrays & Strings': 7,
                    'Structs & Classes': 6,
                    'STL & Templates': 5,
                },
            },
            Python: {
                xp: 1640,
                solved: 22,
                attempted: 25,
                correct: 22,
                bugsFound: 5,
                topicsCompleted: ['Fundamentals', 'Data Structures'],
                topicSolved: {
                    Fundamentals: 7,
                    'Data Structures': 6,
                    'Functions & Modules': 5,
                    'OOP & Decorators': 4,
                },
            },
            Java: {
                xp: 1080,
                solved: 14,
                attempted: 17,
                correct: 14,
                bugsFound: 3,
                topicsCompleted: ['Fundamentals'],
                topicSolved: {
                    Fundamentals: 6,
                    'Control Flow & Methods': 4,
                    'OOP & Classes': 4,
                },
            },
        },
    },
    {
        username: 'elena_rostova',
        email: 'elena@demo.codequest.dev',
        displayName: 'Elena Rostova',
        avatar: getPresetAvatar(2), // astronaut
        bio: 'Data engineer crafting analytical SQL queries, indexing strategies, and Python data workflows.',
        xp: 4850,
        weeklyXp: 360,
        streakCount: 9,
        longestStreak: 14,
        eloRating: 1460,
        duelStats: { wins: 9, losses: 5, draws: 2 },
        badges: [
            'first_solve',
            'streak_3',
            'streak_7',
            'topic_master',
            'polyglot',
            'xp_500',
            'xp_2000',
        ],
        progress: {
            qIndex: 1,
            roundCorrect: 1,
            nextPuzzleAt: 3,
            puzzleIndex: 0,
            showingPromo: false,
            tier: 1,
            diff: 1,
            language: 'SQL',
        },
        languageStats: {
            SQL: {
                xp: 2540,
                solved: 32,
                attempted: 35,
                correct: 32,
                bugsFound: 7,
                topicsCompleted: ['Fundamentals', 'Filtering & Sorting', 'Joins & Relations'],
                topicSolved: {
                    Fundamentals: 8,
                    'Filtering & Sorting': 7,
                    'Joins & Relations': 7,
                    'Aggregations & Grouping': 5,
                    'Subqueries & Indexing': 5,
                },
            },
            Python: {
                xp: 1490,
                solved: 20,
                attempted: 23,
                correct: 20,
                bugsFound: 4,
                topicsCompleted: ['Fundamentals'],
                topicSolved: {
                    Fundamentals: 6,
                    'Data Structures': 5,
                    'Functions & Modules': 5,
                    'Async & Generators': 4,
                },
            },
            'JavaScript/TypeScript': {
                xp: 820,
                solved: 11,
                attempted: 13,
                correct: 11,
                bugsFound: 2,
                topicsCompleted: [],
                topicSolved: {
                    Fundamentals: 4,
                    'Async & Promises': 4,
                    'TypeScript Types': 3,
                },
            },
        },
    },
    {
        username: 'devon_brooks',
        email: 'devon@demo.codequest.dev',
        displayName: 'Devon Brooks',
        avatar: getPresetAvatar(7), // bug_hunter
        bio: 'QA automation lead tracking down subtle off-by-one defects across Java, JS, and Python.',
        xp: 3240,
        weeklyXp: 310,
        streakCount: 7,
        longestStreak: 12,
        eloRating: 1380,
        duelStats: { wins: 7, losses: 5, draws: 1 },
        badges: [
            'first_solve',
            'streak_3',
            'streak_7',
            'bug_hunter',
            'topic_master',
            'polyglot',
            'xp_500',
            'xp_2000',
        ],
        progress: {
            qIndex: 2,
            roundCorrect: 2,
            nextPuzzleAt: 4,
            puzzleIndex: 0,
            showingPromo: false,
            tier: 1,
            diff: 0,
            language: 'Java',
        },
        languageStats: {
            Java: {
                xp: 1320,
                solved: 18,
                attempted: 21,
                correct: 18,
                bugsFound: 7,
                topicsCompleted: ['Fundamentals'],
                topicSolved: {
                    Fundamentals: 6,
                    'Control Flow & Methods': 5,
                    'OOP & Classes': 4,
                    'Collections & Generics': 3,
                },
            },
            'JavaScript/TypeScript': {
                xp: 1080,
                solved: 14,
                attempted: 17,
                correct: 14,
                bugsFound: 5,
                topicsCompleted: ['Fundamentals'],
                topicSolved: {
                    Fundamentals: 5,
                    'Closures & Scope': 5,
                    'Async & Promises': 4,
                },
            },
            Python: {
                xp: 840,
                solved: 12,
                attempted: 14,
                correct: 12,
                bugsFound: 4,
                topicsCompleted: [],
                topicSolved: {
                    Fundamentals: 4,
                    'Data Structures': 4,
                    'Functions & Modules': 4,
                },
            },
        },
    },
    {
        username: 'priya_nair',
        email: 'priya@demo.codequest.dev',
        displayName: 'Priya Nair',
        avatar: getPresetAvatar(4), // robot
        bio: 'Full-stack builder writing community SQL deep-dives and TypeScript challenge packs.',
        xp: 2980,
        weeklyXp: 350,
        streakCount: 6,
        longestStreak: 10,
        eloRating: 1340,
        duelStats: { wins: 6, losses: 4, draws: 1 },
        badges: [
            'first_solve',
            'streak_3',
            'topic_master',
            'polyglot',
            'community_author',
            'xp_500',
            'xp_2000',
        ],
        progress: {
            qIndex: 3,
            roundCorrect: 2,
            nextPuzzleAt: 5,
            puzzleIndex: 1,
            showingPromo: false,
            tier: 1,
            diff: 1,
            language: 'SQL',
        },
        languageStats: {
            SQL: {
                xp: 1260,
                solved: 18,
                attempted: 20,
                correct: 18,
                bugsFound: 4,
                topicsCompleted: ['Fundamentals', 'Filtering & Sorting'],
                topicSolved: {
                    Fundamentals: 6,
                    'Filtering & Sorting': 5,
                    'Joins & Relations': 4,
                    'Subqueries & Indexing': 3,
                },
            },
            'JavaScript/TypeScript': {
                xp: 980,
                solved: 13,
                attempted: 15,
                correct: 13,
                bugsFound: 3,
                topicsCompleted: [],
                topicSolved: {
                    Fundamentals: 4,
                    'Async & Promises': 5,
                    'TypeScript Types': 4,
                },
            },
            Web: {
                xp: 740,
                solved: 10,
                attempted: 12,
                correct: 10,
                bugsFound: 2,
                topicsCompleted: [],
                topicSolved: {
                    'Semantic HTML': 4,
                    'CSS Layout & Grid': 3,
                    'DOM & Events': 3,
                },
            },
        },
    },
    {
        username: 'alex_chen',
        email: 'alex@demo.codequest.dev',
        displayName: 'Alex Chen',
        avatar: getPresetAvatar(0), // default_coder
        bio: 'Interactive showcase learner mastering Python, TypeScript, Web, and SQL via spaced repetition and duels.',
        xp: 2450,
        weeklyXp: 460,
        streakCount: 8,
        longestStreak: 12,
        eloRating: 1310,
        duelStats: { wins: 5, losses: 4, draws: 1 },
        badges: [
            'first_solve',
            'streak_3',
            'streak_7',
            'topic_master',
            'polyglot',
            'xp_500',
            'xp_2000',
        ],
        progress: {
            qIndex: 4,
            roundCorrect: 3,
            nextPuzzleAt: 6,
            puzzleIndex: 1,
            showingPromo: false,
            tier: 1,
            diff: 1,
            language: 'Python',
        },
        languageStats: {
            Python: {
                xp: 980,
                solved: 15,
                attempted: 18,
                correct: 15,
                bugsFound: 4,
                topicsCompleted: ['Fundamentals', 'Data Structures'],
                topicSolved: {
                    Fundamentals: 6,
                    'Data Structures': 5,
                    'Functions & Modules': 3,
                    'OOP & Decorators': 1,
                },
            },
            'JavaScript/TypeScript': {
                xp: 720,
                solved: 11,
                attempted: 13,
                correct: 11,
                bugsFound: 3,
                topicsCompleted: ['Fundamentals'],
                topicSolved: {
                    Fundamentals: 5,
                    'Closures & Scope': 4,
                    'Async & Promises': 2,
                },
            },
            SQL: {
                xp: 450,
                solved: 7,
                attempted: 9,
                correct: 7,
                bugsFound: 2,
                topicsCompleted: [],
                topicSolved: {
                    Fundamentals: 4,
                    'Filtering & Sorting': 2,
                    'Joins & Relations': 1,
                },
            },
            Web: {
                xp: 300,
                solved: 5,
                attempted: 6,
                correct: 5,
                bugsFound: 1,
                topicsCompleted: [],
                topicSolved: {
                    'Semantic HTML': 3,
                    'CSS Layout & Grid': 2,
                },
            },
        },
    },
    {
        username: 'omar_farooq',
        email: 'omar@demo.codequest.dev',
        displayName: 'Omar Farooq',
        avatar: getPresetAvatar(3), // ninja
        bio: 'High-velocity sprint learner climbing the weekly XP leaderboard with daily Python and JS drills.',
        xp: 1750,
        weeklyXp: 940,
        streakCount: 5,
        longestStreak: 7,
        eloRating: 1260,
        duelStats: { wins: 3, losses: 3, draws: 0 },
        badges: [
            'first_solve',
            'streak_3',
            'topic_master',
            'daily_hero',
            'xp_500',
        ],
        progress: {
            qIndex: 2,
            roundCorrect: 2,
            nextPuzzleAt: 4,
            puzzleIndex: 0,
            showingPromo: false,
            tier: 0,
            diff: 1,
            language: 'JavaScript/TypeScript',
        },
        languageStats: {
            'JavaScript/TypeScript': {
                xp: 890,
                solved: 13,
                attempted: 15,
                correct: 13,
                bugsFound: 3,
                topicsCompleted: ['Fundamentals'],
                topicSolved: {
                    Fundamentals: 6,
                    'Closures & Scope': 4,
                    'Async & Promises': 3,
                },
            },
            Python: {
                xp: 580,
                solved: 8,
                attempted: 10,
                correct: 8,
                bugsFound: 2,
                topicsCompleted: [],
                topicSolved: {
                    Fundamentals: 4,
                    'Data Structures': 4,
                },
            },
            Web: {
                xp: 280,
                solved: 4,
                attempted: 5,
                correct: 4,
                bugsFound: 1,
                topicsCompleted: [],
                topicSolved: {
                    'DOM & Events': 2,
                    'CSS Layout & Grid': 2,
                },
            },
        },
    },
    {
        username: 'zoe_hart',
        email: 'zoe@demo.codequest.dev',
        displayName: 'Zoe Hart',
        avatar: getPresetAvatar(5), // scholar
        bio: 'Starter learner building strong coding habits across Python fundamentals and semantic HTML.',
        xp: 480,
        weeklyXp: 210,
        streakCount: 2,
        longestStreak: 3,
        eloRating: 1200,
        duelStats: { wins: 1, losses: 2, draws: 0 },
        badges: ['first_solve'],
        progress: {
            qIndex: 1,
            roundCorrect: 1,
            nextPuzzleAt: 3,
            puzzleIndex: 0,
            showingPromo: false,
            tier: 0,
            diff: 0,
            language: 'Python',
        },
        languageStats: {
            Python: {
                xp: 310,
                solved: 5,
                attempted: 7,
                correct: 5,
                bugsFound: 1,
                topicsCompleted: [],
                topicSolved: {
                    Fundamentals: 3,
                    'Data Structures': 2,
                },
            },
            Web: {
                xp: 170,
                solved: 3,
                attempted: 4,
                correct: 3,
                bugsFound: 0,
                topicsCompleted: [],
                topicSolved: {
                    'Semantic HTML': 2,
                    Fundamentals: 1,
                },
            },
        },
    },
];

const DEMO_BLOGS = [
    {
        authorUsername: 'maya_lin',
        status: 'published',
        views: 312,
        upvoters: ['liam_vance', 'sara_patel', 'alex_chen', 'elena_rostova', 'omar_farooq'],
        title: 'Building Memory-Safe Data Pipelines with Python Generators and yield',
        slug: 'python-generators-and-lazy-pipelines-guide',
        language: 'Python',
        topic: 'Async & Generators',
        tags: ['python', 'generators', 'yield', 'memory'],
        summary: 'Stream large datasets one record at a time using Python generator functions and generator expressions instead of materializing intermediate lists.',
        markdownBody: `## Streaming Records Without Memory Spikes

When processing log files or database batches in Python, chaining list comprehensions builds a full copy in RAM at every stage. Replacing those lists with generator functions using \`yield\` keeps memory usage constant.

### Composing Lazy Stages

\`\`\`python
def parse_events(lines):
    for line in lines:
        cleaned = line.strip()
        if cleaned and not cleaned.startswith("#"):
            yield cleaned.split(",")

def high_xp_events(records, threshold=100):
    for username, xp_text in records:
        xp = int(xp_text)
        if xp >= threshold:
            yield (username, xp)
\`\`\`

### Consuming the Pipeline

\`\`\`python
top_events = high_xp_events(parse_events(raw_lines), threshold=150)
for user, points in top_events:
    print(f"{user}: {points}")
\`\`\`

### Practical Rules

- Use generator functions whenever an output sequence is consumed once.
- Reach for \`itertools.islice\` when you need the first \`N\` items from a lazy stream without slicing a list.`,
    },
    {
        authorUsername: 'sara_patel',
        status: 'published',
        views: 268,
        upvoters: ['maya_lin', 'alex_chen', 'priya_nair', 'devon_brooks', 'omar_farooq'],
        title: 'TypeScript Discriminated Unions and Exhaustive Switch Guards',
        slug: 'typescript-discriminated-unions-exhaustive-checks',
        language: 'JavaScript/TypeScript',
        topic: 'TypeScript Types',
        tags: ['typescript', 'unions', 'type-safety', 'patterns'],
        summary: 'Model challenge states safely with tagged union types and use the never type to catch unhandled variants at compile time.',
        markdownBody: `## Replacing Optional Flag Soup with Discriminated Unions

Boolean flags like \`isLoading\` and \`hasError\` allow impossible states when combined loosely. A discriminated union uses a shared literal property such as \`status\` so TypeScript narrows fields automatically.

### Defining a Tagged State Union

\`\`\`typescript
type SubmissionState =
  | { status: "idle" }
  | { status: "running"; startedAt: number }
  | { status: "passed"; xpEarned: number }
  | { status: "failed"; reason: string };
\`\`\`

### Enforcing Exhaustiveness with never

\`\`\`typescript
function assertNever(value: never): never {
  throw new Error(\`Unhandled state: \${JSON.stringify(value)}\`);
}

function renderSummary(state: SubmissionState): string {
  switch (state.status) {
    case "idle":
      return "Ready to submit";
    case "running":
      return \`Running since \${state.startedAt}\`;
    case "passed":
      return \`Earned \${state.xpEarned} XP\`;
    case "failed":
      return state.reason;
    default:
      return assertNever(state);
  }
}
\`\`\`

### Why It Pays Off

- Adding a new union variant immediately triggers a TypeScript compiler error anywhere \`switch\` misses a case.`,
    },
    {
        authorUsername: 'priya_nair',
        status: 'published',
        views: 224,
        upvoters: ['maya_lin', 'elena_rostova', 'liam_vance', 'alex_chen'],
        title: 'Designing Composite SQL Indexes Without Slowing Down Writes',
        slug: 'sql-composite-indexes-and-query-plans',
        language: 'SQL',
        topic: 'Subqueries & Indexing',
        tags: ['sql', 'indexes', 'performance', 'query-planner'],
        summary: 'Understand leftmost prefix rules in composite B-tree indexes so your WHERE and ORDER BY clauses hit index scans cleanly.',
        markdownBody: `## Column Order Matters in Composite Indexes

A composite B-tree index on \`(language, status, created_at)\` is sorted first by \`language\`, then by \`status\`, and finally by \`created_at\`. Queries that skip the leading column often cannot use that index efficiently.

### Matching Query Predicates to Index Order

\`\`\`sql
CREATE INDEX idx_questions_lang_status_created
ON questions (language, status, created_at DESC);

SELECT id, topic, difficulty
FROM questions
WHERE language = 'Python'
  AND status = 'published'
ORDER BY created_at DESC
LIMIT 20;
\`\`\`

### Avoiding Redundant Indexes

- Place equality filters (\`=\`) before range filters (\`>\`, \`<\`, \`BETWEEN\`) when ordering index columns.
- Check query plans with \`EXPLAIN\` before adding a new index because every \`INSERT\` and \`UPDATE\` must maintain all indexes on the table.`,
    },
    {
        authorUsername: 'alex_chen',
        status: 'pending_admin',
        views: 0,
        upvoters: [],
        title: 'Implementing Roving Tabindex and Accessible Focus Rings in Vanilla JS',
        slug: 'web-accessible-focus-rings-and-keyboard-roving-tabindex',
        language: 'Web',
        topic: 'Accessibility & Performance',
        tags: ['web', 'accessibility', 'keyboard', 'aria'],
        summary: 'Keep tab navigation crisp inside custom toolbars and option lists using roving tabindex and :focus-visible styling.',
        markdownBody: `## Keyboard Ergonomics for Custom Controls

When building custom tab bars or option groups in vanilla HTML and JavaScript, letting every item sit in the page \`Tab\` order forces keyboard users to press \`Tab\` dozens of times. Roving \`tabindex\` keeps one active item reachable at \`tabindex="0"\` while arrow keys move focus internally.

### Managing Arrow Key Focus Movement

\`\`\`javascript
function activateOption(options, nextIndex) {
  options.forEach((btn, idx) => {
    const isActive = idx === nextIndex;
    btn.tabIndex = isActive ? 0 : -1;
    btn.setAttribute("aria-selected", String(isActive));
    if (isActive) btn.focus();
  });
}
\`\`\`

### Styling Keyboard Focus Clearly

\`\`\`css
.option-btn:focus-visible {
  outline: 2px solid #38bdf8;
  outline-offset: 2px;
}
\`\`\`

### Checklist Before Shipping

- Always pair \`:focus-visible\` outlines with high-contrast colors instead of removing outlines with \`outline: none\`.`,
    },
];

const DEMO_QUIZZES = [
    {
        authorUsername: 'maya_lin',
        status: 'published',
        playCount: 42,
        totalScoreSum: 112,
        upvoters: ['alex_chen', 'sara_patel', 'liam_vance', 'omar_farooq'],
        completedByUsernames: ['alex_chen', 'sara_patel', 'omar_farooq'],
        title: 'Python OOP, Decorators & Dunder Methods Mastery',
        slug: 'python-oop-decorators-and-dunder-methods',
        description: 'Sharpen your understanding of Python decorators, functools.wraps, and special dunder methods.',
        language: 'Python',
        tier: 'Intermediate',
        difficulty: 'Medium',
        tags: ['python', 'oop', 'decorators', 'dunder'],
        questions: [
            {
                type: 'MCQ',
                prompt: 'Which special method controls the human-readable string returned by str(obj) in Python?',
                codeBlock: 'class Hero:\n    def ___(self):\n        return "Hero(Lv1)"',
                options: ['__init__', '__str__', '__len__', '__call__'],
                correctIndex: 1,
                explanation: '__str__ returns the user-friendly string representation used by str(obj) and print(obj).',
            },
            {
                type: 'FindTheBug',
                prompt: 'Click the line that calls the wrapped function without forwarding its return value.',
                codeBlock: 'def log_call(fn):\n    def wrapper(*args, **kwargs):\n        print("Calling", fn.__name__)\n        fn(*args, **kwargs)\n    return wrapper',
                buggyLineIndex: 3,
                explanation: 'Line 4 invokes fn(*args, **kwargs) without return, causing wrapper to always return None.',
            },
            {
                type: 'FillInBlank',
                prompt: `Complete the decorator helper that preserves the original function name and docstring: @functools.${getBlankMarker('wraps')}(fn)`,
                codeBlock: `import functools\n\ndef trace(fn):\n    @functools.${getBlankMarker('wraps')}(fn)\n    def inner(*args, **kwargs):\n        return fn(*args, **kwargs)\n    return inner`,
                blankAnswer: 'wraps',
                acceptableAnswers: ['wraps'],
                explanation: '@functools.wraps(fn) copies __name__, __doc__, and metadata from fn onto the wrapper function.',
            },
        ],
    },
    {
        authorUsername: 'sara_patel',
        status: 'published',
        playCount: 35,
        totalScoreSum: 91,
        upvoters: ['maya_lin', 'alex_chen', 'priya_nair', 'devon_brooks'],
        completedByUsernames: ['maya_lin', 'alex_chen', 'priya_nair'],
        title: 'TypeScript Type Narrowing, Generics & Async Control',
        slug: 'typescript-generics-narrowing-and-async-patterns',
        description: 'Practice narrowing union types, writing generic constraints, and spotting subtle async bugs.',
        language: 'JavaScript/TypeScript',
        tier: 'Intermediate',
        difficulty: 'Medium',
        tags: ['typescript', 'generics', 'narrowing', 'async'],
        questions: [
            {
                type: 'MCQ',
                prompt: 'Which TypeScript type forces you to narrow or check a value before performing operations on it?',
                codeBlock: 'function parsePayload(raw: unknown) {\n  // Check type before access\n}',
                options: ['any', 'unknown', 'object', 'Function'],
                correctIndex: 1,
                explanation: 'unknown is the type-safe top type in TypeScript; unlike any, it requires narrowing before property access.',
            },
            {
                type: 'FindTheBug',
                prompt: 'Click the line that returns Promise<number>[] instead of awaiting all async transformations.',
                codeBlock: 'async function doubleAll(ids) {\n  const tasks = ids.map(async (id) => id * 2);\n  return tasks;\n}',
                buggyLineIndex: 2,
                explanation: 'tasks is an array of Promises; line 3 should return await Promise.all(tasks) to resolve the values.',
            },
            {
                type: 'FillInBlank',
                prompt: `Fill in the TypeScript operator that creates a union of a type's property keys: K extends ${getBlankMarker('keyof')} T`,
                codeBlock: `function pickProp<T, K extends ${getBlankMarker('keyof')} T>(obj: T, key: K): T[K] {\n  return obj[key];\n}`,
                blankAnswer: 'keyof',
                acceptableAnswers: ['keyof'],
                explanation: 'keyof T produces a union of all public property names of type T, ensuring key is valid.',
            },
        ],
    },
    {
        authorUsername: 'priya_nair',
        status: 'pending_admin',
        playCount: 0,
        totalScoreSum: 0,
        upvoters: [],
        completedByUsernames: [],
        title: 'SQL Window Functions, CTEs & Ranking Checkup',
        slug: 'sql-window-functions-and-cte-checkup',
        description: 'Pending moderation review: practice OVER partitions, RANK vs DENSE_RANK, and readable CTE pipelines.',
        language: 'SQL',
        tier: 'Advanced',
        difficulty: 'Medium',
        tags: ['sql', 'window-functions', 'cte', 'ranking'],
        questions: [
            {
                type: 'MCQ',
                prompt: 'Which SQL window function assigns consecutive ranks without gaps when ties occur?',
                codeBlock: 'SELECT username, DENSE_RANK() OVER (ORDER BY xp DESC) AS rnk FROM players;',
                options: ['ROW_NUMBER()', 'RANK()', 'DENSE_RANK()', 'NTILE(4)'],
                correctIndex: 2,
                explanation: 'DENSE_RANK() assigns identical ranks to ties without leaving gaps in the subsequent rank numbers.',
            },
            {
                type: 'FindTheBug',
                prompt: 'Click the line that filters a window function result directly in WHERE, which SQL disallows.',
                codeBlock: 'SELECT username, xp,\n  RANK() OVER (ORDER BY xp DESC) AS pos\nFROM players\nWHERE RANK() OVER (ORDER BY xp DESC) <= 3;',
                buggyLineIndex: 3,
                explanation: 'Window functions cannot appear in WHERE; wrap the query in a CTE or subquery and filter pos <= 3 outside.',
            },
            {
                type: 'FillInBlank',
                prompt: `Complete the window clause that resets ranking per programming language: OVER (${getBlankMarker('PARTITION')} BY language ORDER BY xp DESC)`,
                codeBlock: `SELECT language, username,\n  ROW_NUMBER() OVER (${getBlankMarker('PARTITION')} BY language ORDER BY xp DESC) AS lang_rank\nFROM scores;`,
                blankAnswer: 'PARTITION',
                acceptableAnswers: ['PARTITION'],
                explanation: 'PARTITION BY divides rows into independent windows per language before ordering and ranking.',
            },
        ],
    },
];

const DEMO_BLOG_COMMENTS = [
    {
        blogSlug: 'python-generators-and-lazy-pipelines-guide',
        authorUsername: 'alex_chen',
        body: 'Switching our CSV parser from list comprehensions to yield cut peak memory in half during local runs.',
        upvoters: ['maya_lin', 'liam_vance', 'omar_farooq'],
        replies: [
            {
                authorUsername: 'maya_lin',
                body: 'Glad it helped! Pairing yield with itertools.islice is also great for bounded previews.',
                upvoters: ['alex_chen', 'sara_patel'],
            },
            {
                authorUsername: 'elena_rostova',
                body: 'Watch out for consuming a generator twice—if you need two passes, materialize only the tiny final aggregate.',
                upvoters: ['maya_lin', 'alex_chen'],
            },
        ],
    },
    {
        blogSlug: 'python-generators-and-lazy-pipelines-guide',
        authorUsername: 'zoe_hart',
        body: 'Is there an easy rule for when to pick yield instead of returning a regular list?',
        upvoters: ['maya_lin'],
        replies: [
            {
                authorUsername: 'liam_vance',
                body: 'If callers only iterate once or might stop early (like finding the first match), yield is usually cleaner.',
                upvoters: ['zoe_hart', 'maya_lin'],
            },
        ],
    },
    {
        blogSlug: 'typescript-discriminated-unions-exhaustive-checks',
        authorUsername: 'alex_chen',
        body: 'The assertNever helper immediately caught a missing case when we added a timeout state to our quiz runner.',
        upvoters: ['sara_patel', 'priya_nair'],
        replies: [
            {
                authorUsername: 'sara_patel',
                body: 'Yes! Getting compile-time feedback instead of a silent undefined branch is my favorite TypeScript pattern.',
                upvoters: ['alex_chen'],
            },
        ],
    },
    {
        blogSlug: 'sql-composite-indexes-and-query-plans',
        authorUsername: 'noah_kim',
        body: 'Putting equality columns before range predicates cleared up why one of our leaderboard queries kept doing a full scan.',
        upvoters: ['priya_nair', 'elena_rostova'],
        replies: [
            {
                authorUsername: 'priya_nair',
                body: 'EXPLAIN QUERY PLAN makes that difference super obvious once you compare the two column orders.',
                upvoters: ['noah_kim'],
            },
        ],
    },
    {
        blogSlug: 'python-mutable-default-arguments-guide',
        authorUsername: 'omar_farooq',
        body: 'This classic Python gotcha tripped me up on my first quest—None as the sentinel makes it crystal clear.',
        upvoters: ['maya_lin', 'alex_chen'],
        replies: [],
    },
];

const DEMO_BATCH_ID = 'demo-batch-1';

const DEMO_QUESTION_DRAFTS = [
    {
        type: 'MCQ',
        language: 'Python',
        tier: 'Intermediate',
        difficulty: 'Medium',
        topic: 'Data Structures',
        story: 'Blinka inspects your mastery of Python frequency counters in the Archive Vault.',
        question: 'What does Counter(["py", "js", "py", "sql", "py"]).most_common(2) return?',
        codeBlock: 'from collections import Counter\ncounts = Counter(["py", "js", "py", "sql", "py"])\nprint(counts.most_common(2))',
        options: [
            '[("py", 3), ("js", 1)]',
            '{"py": 3, "js": 1}',
            '["py", "js"]',
            '[("py", 3), ("sql", 1)]',
        ],
        correctIndex: 0,
        explanation: 'Counter.most_common(2) returns a list of the top 2 (element, count) tuples ordered by frequency, breaking ties by insertion order.',
        hint: 'most_common(n) returns a list of tuples sorted from highest count to lowest.',
        source: 'ai',
        aiMeta: {
            provider: 'gemini',
            model: 'gemini-3.5-flash-lite',
            promptVersion: 'v2-demo',
            verifiedLevel: 'aligned',
        },
    },
    {
        type: 'FindTheBug',
        language: 'JavaScript/TypeScript',
        tier: 'Intermediate',
        difficulty: 'Medium',
        topic: 'Async & Promises',
        story: 'Dino found a batch loader that resolves before its asynchronous jobs actually finish.',
        question: 'Click the line that produces an array of unresolved Promises instead of waiting for them to settle.',
        codeBlock: 'async function loadProfiles(ids, fetchProfile) {\n  const list = ids.map(async (id) => fetchProfile(id));\n  const profiles = list;\n  return profiles;\n}',
        buggyLineIndex: 2,
        explanation: 'Mapping an async callback creates an array of pending Promises; line 3 should await Promise.all(list) before returning.',
        hint: 'Look at how the array returned by ids.map(async ...) is handled before return.',
        source: 'ai',
        aiMeta: {
            provider: 'gemini',
            model: 'gemini-3.5-flash-lite',
            promptVersion: 'v2-demo',
            verifiedLevel: 'aligned',
        },
    },
    {
        type: 'FillInBlank',
        language: 'SQL',
        tier: 'Intermediate',
        difficulty: 'Medium',
        topic: 'Joins & Relations',
        story: 'Slonik wants NULL bonus scores replaced with 0 in a player report.',
        question: `Fill in the standard SQL function that returns the first non-NULL expression: SELECT ${getBlankMarker('COALESCE')}(bonus, 0) FROM rewards;`,
        codeBlock: `SELECT player_id, ${getBlankMarker('COALESCE')}(bonus, 0) AS effective_bonus\nFROM rewards;`,
        blankAnswer: 'COALESCE',
        acceptableAnswers: ['COALESCE'],
        explanation: 'COALESCE(a, b, ...) evaluates arguments in order and returns the first non-NULL value, defaulting NULL bonus rows to 0.',
        hint: 'It is an 8-letter ANSI SQL function for providing a fallback when a column is NULL.',
        source: 'ai',
        aiMeta: {
            provider: 'gemini',
            model: 'gemini-3.5-flash-lite',
            promptVersion: 'v2-demo',
            verifiedLevel: 'aligned',
        },
    },
];

async function upsertDemoUserAndPlayer(spec, hashedPassword, todayKey, now) {
    let user = await User.findOne({
        $or: [{ email: spec.email }, { username: spec.username }],
    });

    if (!user) {
        user = await User.create({
            email: spec.email,
            username: spec.username,
            displayName: spec.displayName,
            password: hashedPassword,
            role: 'user',
            avatar: spec.avatar,
            bio: spec.bio,
            emailVerified: true,
        });
    } else {
        user.email = spec.email;
        user.username = spec.username;
        user.displayName = spec.displayName;
        user.password = hashedPassword;
        user.role = 'user';
        user.avatar = spec.avatar;
        user.bio = spec.bio;
        user.emailVerified = true;
        await user.save();
    }

    let player = await Player.findOne({
        $or: [{ userId: user._id }, { email: user.email }],
    });

    if (!player) {
        player = new Player({
            email: user.email,
            userId: user._id,
        });
    }

    player.email = user.email;
    player.userId = user._id;
    player.xp = spec.xp;
    player.weeklyXp = spec.weeklyXp;
    player.weeklyResetAt = now;
    player.rankTitle = computeRankTitle(spec.xp);
    player.streakCount = spec.streakCount;
    player.longestStreak = spec.longestStreak;
    player.lastActiveDate = todayKey;
    player.hearts = 5;
    player.maxHearts = 5;
    player.heartsUpdatedAt = now;
    player.eloRating = spec.eloRating;
    player.duelStats = {
        wins: spec.duelStats.wins,
        losses: spec.duelStats.losses,
        draws: spec.duelStats.draws,
    };
    player.languageStats = spec.languageStats;
    player.progress = spec.progress;

    for (const badgeId of spec.badges) {
        awardBadgeIfNew(player, badgeId);
    }

    player.markModified('languageStats');
    await player.save();

    return { user, player };
}

async function upsertDemoBlogsAndQuizzes(usersByUsername, { skipAI = true } = {}) {
    let blogsUpserted = 0;
    let quizzesUpserted = 0;
    const errors = [];

    const hadAiKey = Object.prototype.hasOwnProperty.call(process.env, 'AI_API_KEY');
    const savedAiKey = process.env.AI_API_KEY;
    if (skipAI) {
        delete process.env.AI_API_KEY;
    }

    try {
        for (const blog of DEMO_BLOGS) {
            const author = usersByUsername.get(blog.authorUsername);
            if (!author) continue;

            const slug = slugify(blog.slug || blog.title, { lower: true, strict: true });
            const existing = await BlogPost.findOne({ slug }).select('_id').lean();
            const verification = await verifyBlogSubmission(
                {
                    ...blog,
                    existingId: existing ? existing._id : null,
                },
                { existingDocs: [], skipAI }
            );

            if (!verification.passed) {
                errors.push({ type: 'blog', slug, reasons: verification.autoCheckReport.checks });
                continue;
            }

            const upvoteIds = (blog.upvoters || [])
                .map((u) => usersByUsername.get(u))
                .filter(Boolean)
                .map((u) => u._id);

            await BlogPost.findOneAndUpdate(
                { slug },
                {
                    $set: {
                        title: blog.title.trim(),
                        slug,
                        authorId: author._id,
                        language: blog.language,
                        topic: blog.topic || 'General',
                        tags: blog.tags || [],
                        summary: verification.sanitizedSummary || blog.summary || '',
                        markdownBody: blog.markdownBody.trim(),
                        sanitizedHtml: verification.sanitizedHtml,
                        status: blog.status,
                        contentHash: verification.contentHash,
                        autoCheckReport: verification.autoCheckReport,
                        upvotes: upvoteIds,
                        upvoteCount: upvoteIds.length,
                        views: blog.views || 0,
                    },
                },
                { upsert: true, new: true }
            );
            blogsUpserted += 1;
        }

        // Add demo upvotes to starter published blogs as well
        const starterUpvoters = ['maya_lin', 'alex_chen', 'sara_patel', 'omar_farooq']
            .map((u) => usersByUsername.get(u))
            .filter(Boolean)
            .map((u) => u._id);
        if (starterUpvoters.length > 0) {
            const starterBlogs = await BlogPost.find({
                status: 'published',
                slug: { $nin: DEMO_BLOGS.map((b) => b.slug) },
            });
            for (const doc of starterBlogs) {
                const merged = Array.from(
                    new Set([
                        ...(Array.isArray(doc.upvotes) ? doc.upvotes.map(String) : []),
                        ...starterUpvoters.map(String),
                    ])
                ).map((id) => new mongoose.Types.ObjectId(id));
                doc.upvotes = merged;
                doc.upvoteCount = merged.length;
                if (!doc.views || doc.views < 40) {
                    doc.views = 145;
                }
                await doc.save();
            }
        }

        for (const quiz of DEMO_QUIZZES) {
            const author = usersByUsername.get(quiz.authorUsername);
            if (!author) continue;

            const slug = slugify(quiz.slug || quiz.title, { lower: true, strict: true });
            const existing = await UserQuiz.findOne({ slug }).select('_id').lean();
            const verification = await verifyQuizSubmission(
                {
                    ...quiz,
                    existingId: existing ? existing._id : null,
                },
                { existingDocs: [], skipAI }
            );

            if (!verification.passed) {
                errors.push({ type: 'quiz', slug, reasons: verification.autoCheckReport.checks });
                continue;
            }

            const upvoteIds = (quiz.upvoters || [])
                .map((u) => usersByUsername.get(u))
                .filter(Boolean)
                .map((u) => u._id);
            const completedIds = (quiz.completedByUsernames || [])
                .map((u) => usersByUsername.get(u))
                .filter(Boolean)
                .map((u) => u._id);

            await UserQuiz.findOneAndUpdate(
                { slug },
                {
                    $set: {
                        title: quiz.title.trim(),
                        slug,
                        description: quiz.description || '',
                        authorId: author._id,
                        language: quiz.language,
                        tier: quiz.tier,
                        difficulty: quiz.difficulty,
                        tags: quiz.tags || [],
                        questions: quiz.questions,
                        status: quiz.status,
                        contentHash: verification.contentHash,
                        autoCheckReport: verification.autoCheckReport,
                        playCount: quiz.playCount || 0,
                        totalScoreSum: quiz.totalScoreSum || 0,
                        upvotes: upvoteIds,
                        upvoteCount: upvoteIds.length,
                        completedBy: completedIds,
                    },
                },
                { upsert: true, new: true }
            );
            quizzesUpserted += 1;
        }
    } finally {
        if (skipAI) {
            if (hadAiKey) {
                process.env.AI_API_KEY = savedAiKey;
            } else {
                delete process.env.AI_API_KEY;
            }
        }
    }

    return { blogsUpserted, quizzesUpserted, errors };
}

async function upsertDemoComments(usersByUsername) {
    let commentsUpserted = 0;

    for (const thread of DEMO_BLOG_COMMENTS) {
        const blog = await BlogPost.findOne({ slug: thread.blogSlug }).select('_id').lean();
        const author = usersByUsername.get(thread.authorUsername);
        if (!blog || !author) continue;

        const topUpvotes = (thread.upvoters || [])
            .map((u) => usersByUsername.get(u))
            .filter(Boolean)
            .map((u) => u._id);

        const parentComment = await BlogComment.findOneAndUpdate(
            {
                blogId: blog._id,
                authorId: author._id,
                parentCommentId: null,
                body: thread.body,
            },
            {
                $set: {
                    blogId: blog._id,
                    authorId: author._id,
                    parentCommentId: null,
                    body: thread.body,
                    upvotes: topUpvotes,
                    upvoteCount: topUpvotes.length,
                    isDeleted: false,
                },
            },
            { upsert: true, new: true }
        );
        commentsUpserted += 1;

        for (const reply of thread.replies || []) {
            const replyAuthor = usersByUsername.get(reply.authorUsername);
            if (!replyAuthor) continue;

            const replyUpvotes = (reply.upvoters || [])
                .map((u) => usersByUsername.get(u))
                .filter(Boolean)
                .map((u) => u._id);

            await BlogComment.findOneAndUpdate(
                {
                    blogId: blog._id,
                    authorId: replyAuthor._id,
                    parentCommentId: parentComment._id,
                    body: reply.body,
                },
                {
                    $set: {
                        blogId: blog._id,
                        authorId: replyAuthor._id,
                        parentCommentId: parentComment._id,
                        body: reply.body,
                        upvotes: replyUpvotes,
                        upvoteCount: replyUpvotes.length,
                        isDeleted: false,
                    },
                },
                { upsert: true, new: true }
            );
            commentsUpserted += 1;
        }
    }

    return { commentsUpserted };
}

async function upsertDailyChallenge(usersByUsername, todayKey) {
    const candidate =
        (await Question.findOne({
            status: 'published',
            language: 'Python',
            tier: 'Intermediate',
        }).lean()) ||
        (await Question.findOne({ status: 'published' }).lean());

    if (!candidate) {
        return { upserted: false, dateKey: todayKey };
    }

    const completedBy = ['maya_lin', 'liam_vance', 'sara_patel', 'omar_farooq', 'noah_kim']
        .map((u) => usersByUsername.get(u))
        .filter(Boolean)
        .map((u) => u._id);

    await DailyChallenge.findOneAndUpdate(
        { dateKey: todayKey },
        {
            $set: {
                dateKey: todayKey,
                language: candidate.language,
                topic: candidate.topic || 'Fundamentals',
                questionId: candidate._id,
                completedBy,
            },
        },
        { upsert: true, new: true }
    );

    return {
        upserted: true,
        dateKey: todayKey,
        language: candidate.language,
        completedCount: completedBy.length,
    };
}

async function upsertSpacedRepetitionAndBookmarks(usersByUsername, playersByUsername, now) {
    const publishedQuestions = await Question.find({ status: 'published' })
        .sort({ createdAt: 1, _id: 1 })
        .limit(40)
        .lean();

    if (publishedQuestions.length < 15) {
        return { statesUpserted: 0, alexBookmarks: 0 };
    }

    const hoursAgo = (h) => new Date(now.getTime() - h * 60 * 60 * 1000);
    const hoursAhead = (h) => new Date(now.getTime() + h * 60 * 60 * 1000);

    let statesUpserted = 0;

    async function upsertState(user, question, fields) {
        if (!user || !question) return;
        await PlayerQuestionState.findOneAndUpdate(
            { userId: user._id, questionId: question._id },
            {
                $set: {
                    userId: user._id,
                    questionId: question._id,
                    language: question.language,
                    status: fields.status,
                    consecutiveCorrect: fields.consecutiveCorrect,
                    failCount: fields.failCount,
                    nextReviewAt: fields.nextReviewAt,
                    lastAnsweredAt: fields.lastAnsweredAt,
                    requeueInSession: false,
                },
            },
            { upsert: true, new: true }
        );
        statesUpserted += 1;
    }

    const alexUser = usersByUsername.get('alex_chen');
    const alexPlayer = playersByUsername.get('alex_chen');

    // Alex Chen: 2 failed (due immediately), 2 learning due in past, 2 learning upcoming, 4 mastered
    const alexSpecs = [
        { q: publishedQuestions[0], status: 'failed', consecutiveCorrect: 0, failCount: 2, nextReviewAt: hoursAgo(4), lastAnsweredAt: hoursAgo(20) },
        { q: publishedQuestions[6], status: 'failed', consecutiveCorrect: 0, failCount: 1, nextReviewAt: hoursAgo(2), lastAnsweredAt: hoursAgo(12) },
        { q: publishedQuestions[1], status: 'learning', consecutiveCorrect: 1, failCount: 1, nextReviewAt: hoursAgo(6), lastAnsweredAt: hoursAgo(30) },
        { q: publishedQuestions[7], status: 'learning', consecutiveCorrect: 1, failCount: 0, nextReviewAt: hoursAgo(1), lastAnsweredAt: hoursAgo(25) },
        { q: publishedQuestions[2], status: 'learning', consecutiveCorrect: 2, failCount: 0, nextReviewAt: hoursAhead(18), lastAnsweredAt: hoursAgo(6) },
        { q: publishedQuestions[8], status: 'learning', consecutiveCorrect: 2, failCount: 0, nextReviewAt: hoursAhead(36), lastAnsweredAt: hoursAgo(4) },
        { q: publishedQuestions[3], status: 'mastered', consecutiveCorrect: 3, failCount: 0, nextReviewAt: hoursAhead(168), lastAnsweredAt: hoursAgo(8) },
        { q: publishedQuestions[4], status: 'mastered', consecutiveCorrect: 4, failCount: 0, nextReviewAt: hoursAhead(240), lastAnsweredAt: hoursAgo(10) },
        { q: publishedQuestions[9], status: 'mastered', consecutiveCorrect: 3, failCount: 0, nextReviewAt: hoursAhead(144), lastAnsweredAt: hoursAgo(14) },
        { q: publishedQuestions[10], status: 'mastered', consecutiveCorrect: 3, failCount: 0, nextReviewAt: hoursAhead(192), lastAnsweredAt: hoursAgo(18) },
    ];
    for (const item of alexSpecs) {
        await upsertState(alexUser, item.q, item);
    }

    // Add 3 published question IDs to Alex Chen's bookmarks and bookmarkMeta
    let alexBookmarks = 0;
    if (alexPlayer) {
        const bookmarkChoices = [
            {
                q: publishedQuestions.find((q) => q.language === 'Python' && q._id !== publishedQuestions[0]._id) || publishedQuestions[11],
                folder: 'Python Prep',
                tags: ['python', 'review'],
            },
            {
                q: publishedQuestions.find((q) => q.language === 'JavaScript/TypeScript') || publishedQuestions[12],
                folder: 'JS & TS',
                tags: ['async', 'patterns'],
            },
            {
                q: publishedQuestions.find((q) => q.language === 'SQL') || publishedQuestions[13],
                folder: 'SQL Queries',
                tags: ['sql', 'joins'],
            },
        ];

        const uniqueIds = [];
        const seen = new Set();
        const meta = {};
        for (const choice of bookmarkChoices) {
            if (!choice.q) continue;
            const idStr = String(choice.q._id);
            if (seen.has(idStr)) continue;
            seen.add(idStr);
            uniqueIds.push(choice.q._id);
            meta[idStr] = {
                folder: choice.folder,
                tags: choice.tags,
                updatedAt: now,
            };
        }

        alexPlayer.bookmarks = uniqueIds;
        alexPlayer.bookmarkMeta = meta;
        alexPlayer.markModified('bookmarkMeta');
        await alexPlayer.save();
        alexBookmarks = uniqueIds.length;
    }

    // Zoe Hart: starter spaced-repetition items
    const zoeUser = usersByUsername.get('zoe_hart');
    const zoeSpecs = [
        { q: publishedQuestions[0], status: 'failed', consecutiveCorrect: 0, failCount: 1, nextReviewAt: hoursAgo(3), lastAnsweredAt: hoursAgo(10) },
        { q: publishedQuestions[1], status: 'learning', consecutiveCorrect: 1, failCount: 0, nextReviewAt: hoursAhead(12), lastAnsweredAt: hoursAgo(2) },
        { q: publishedQuestions[5], status: 'mastered', consecutiveCorrect: 3, failCount: 0, nextReviewAt: hoursAhead(120), lastAnsweredAt: hoursAgo(16) },
    ];
    for (const item of zoeSpecs) {
        await upsertState(zoeUser, item.q, item);
    }

    // Omar Farooq: sprint spaced-repetition items
    const omarUser = usersByUsername.get('omar_farooq');
    const omarSpecs = [
        { q: publishedQuestions[6], status: 'learning', consecutiveCorrect: 1, failCount: 1, nextReviewAt: hoursAgo(2), lastAnsweredAt: hoursAgo(26) },
        { q: publishedQuestions[11], status: 'learning', consecutiveCorrect: 2, failCount: 0, nextReviewAt: hoursAhead(24), lastAnsweredAt: hoursAgo(5) },
        { q: publishedQuestions[12], status: 'mastered', consecutiveCorrect: 3, failCount: 0, nextReviewAt: hoursAhead(144), lastAnsweredAt: hoursAgo(9) },
    ];
    for (const item of omarSpecs) {
        await upsertState(omarUser, item.q, item);
    }

    return { statesUpserted, alexBookmarks };
}

async function upsertDuelMatches(usersByUsername, now) {
    const questions = await Question.find({ status: 'published' })
        .sort({ createdAt: 1, _id: 1 })
        .limit(20)
        .select('_id language')
        .lean();

    const pickQuestionIds = (language) => {
        const matching = questions.filter((q) => q.language === language).map((q) => q._id);
        if (matching.length >= 3) return matching.slice(0, 5);
        return questions.slice(0, 5).map((q) => q._id);
    };

    const daysAgo = (d, durationMs) => {
        const startedAt = new Date(now.getTime() - d * 24 * 60 * 60 * 1000);
        return { startedAt, endedAt: new Date(startedAt.getTime() + durationMs) };
    };

    const duelDefs = [
        {
            roomId: 'demo-duel-1',
            mode: 'pvp',
            duelMode: 'standard',
            language: 'Python',
            tier: 'Intermediate',
            durationMs: 92000,
            daysAgo: 1,
            p1: { username: 'alex_chen', score: 420, correctCount: 4, eloBefore: 1294, eloAfter: 1310, eloDelta: 16 },
            p2: { username: 'omar_farooq', score: 310, correctCount: 3, eloBefore: 1276, eloAfter: 1260, eloDelta: -16 },
            winnerUsername: 'alex_chen',
        },
        {
            roomId: 'demo-duel-2',
            mode: 'pvp',
            duelMode: 'standard',
            language: 'JavaScript/TypeScript',
            tier: 'Intermediate',
            durationMs: 105000,
            daysAgo: 2,
            p1: { username: 'sara_patel', score: 460, correctCount: 5, eloBefore: 1578, eloAfter: 1590, eloDelta: 12 },
            p2: { username: 'alex_chen', score: 350, correctCount: 3, eloBefore: 1306, eloAfter: 1294, eloDelta: -12 },
            winnerUsername: 'sara_patel',
        },
        {
            roomId: 'demo-duel-3',
            mode: 'pvp',
            duelMode: 'algorithm',
            language: 'Python',
            tier: 'Advanced',
            durationMs: 138000,
            daysAgo: 3,
            p1: { username: 'maya_lin', score: 500, correctCount: 5, eloBefore: 1726, eloAfter: 1740, eloDelta: 14 },
            p2: { username: 'liam_vance', score: 440, correctCount: 4, eloBefore: 1694, eloAfter: 1680, eloDelta: -14 },
            winnerUsername: 'maya_lin',
        },
        {
            roomId: 'demo-duel-4',
            mode: 'pvp',
            duelMode: 'standard',
            language: 'C/C++',
            tier: 'Intermediate',
            durationMs: 114000,
            daysAgo: 4,
            p1: { username: 'noah_kim', score: 380, correctCount: 4, eloBefore: 1510, eloAfter: 1510, eloDelta: 0 },
            p2: { username: 'elena_rostova', score: 380, correctCount: 4, eloBefore: 1460, eloAfter: 1460, eloDelta: 0 },
            winnerUsername: null,
        },
        {
            roomId: 'demo-duel-5',
            mode: 'bot',
            duelMode: 'standard',
            language: 'SQL',
            tier: 'Basic',
            durationMs: 78000,
            daysAgo: 5,
            p1: { username: 'alex_chen', score: 450, correctCount: 5, eloBefore: 1296, eloAfter: 1306, eloDelta: 10 },
            p2: {
                isBot: true,
                username: 'codequest_bot',
                displayName: 'Cipher Bot',
                avatar: 'robot',
                score: 300,
                correctCount: 3,
                eloBefore: 1250,
                eloAfter: 1250,
                eloDelta: 0,
            },
            winnerUsername: 'alex_chen',
        },
    ];

    let matchesUpserted = 0;
    for (const def of duelDefs) {
        const u1 = usersByUsername.get(def.p1.username);
        if (!u1) continue;

        const u2 = def.p2.isBot ? null : usersByUsername.get(def.p2.username);
        if (!def.p2.isBot && !u2) continue;

        const { startedAt, endedAt } = daysAgo(def.daysAgo, def.durationMs);
        const winnerUser = def.winnerUsername ? usersByUsername.get(def.winnerUsername) : null;

        const players = [
            {
                userId: u1._id,
                username: u1.username,
                displayName: u1.displayName,
                avatar: u1.avatar,
                score: def.p1.score,
                correctCount: def.p1.correctCount,
                finishedAt: endedAt,
                isBot: false,
                eloBefore: def.p1.eloBefore,
                eloAfter: def.p1.eloAfter,
                eloDelta: def.p1.eloDelta,
            },
            def.p2.isBot
                ? {
                      userId: null,
                      username: def.p2.username,
                      displayName: def.p2.displayName,
                      avatar: def.p2.avatar,
                      score: def.p2.score,
                      correctCount: def.p2.correctCount,
                      finishedAt: endedAt,
                      isBot: true,
                      eloBefore: def.p2.eloBefore,
                      eloAfter: def.p2.eloAfter,
                      eloDelta: def.p2.eloDelta,
                  }
                : {
                      userId: u2._id,
                      username: u2.username,
                      displayName: u2.displayName,
                      avatar: u2.avatar,
                      score: def.p2.score,
                      correctCount: def.p2.correctCount,
                      finishedAt: endedAt,
                      isBot: false,
                      eloBefore: def.p2.eloBefore,
                      eloAfter: def.p2.eloAfter,
                      eloDelta: def.p2.eloDelta,
                  },
        ];

        await DuelMatch.findOneAndUpdate(
            { roomId: def.roomId },
            {
                $set: {
                    roomId: def.roomId,
                    mode: def.mode,
                    duelMode: def.duelMode,
                    language: def.language,
                    tier: def.tier,
                    status: 'completed',
                    players,
                    questionIds: pickQuestionIds(def.language),
                    winnerUserId: winnerUser ? winnerUser._id : null,
                    durationMs: def.durationMs,
                    startedAt,
                    endedAt,
                },
            },
            { upsert: true, new: true }
        );
        matchesUpserted += 1;
    }

    return { matchesUpserted };
}

async function upsertQuestionDrafts() {
    let draftsUpserted = 0;
    const errors = [];

    for (const candidate of DEMO_QUESTION_DRAFTS) {
        const structure = validateQuestionStructure(candidate);
        if (!structure.valid) {
            errors.push({ type: candidate.type, errors: structure.errors });
            continue;
        }

        const alignment = checkLevelAlignment(candidate);
        const contentHash = computeContentHash(candidate);
        const normalized = normalizeQuestionText(candidate);
        const tokens = extractTokens(`${candidate.topic || ''} ${normalized}`);

        await QuestionDraft.findOneAndUpdate(
            { batchId: DEMO_BATCH_ID, contentHash },
            {
                $set: {
                    ...candidate,
                    status: 'pending_review',
                    batchId: DEMO_BATCH_ID,
                    contentHash,
                    tokens,
                    qualityScore: alignment.score,
                    reviewedBy: null,
                    reviewedAt: null,
                    reviewNote: '',
                    approvedQuestionId: null,
                },
            },
            { upsert: true, new: true }
        );
        draftsUpserted += 1;
    }

    return { draftsUpserted, batchId: DEMO_BATCH_ID, errors };
}

async function seedDemoData({ skipAI = true } = {}) {
    const now = new Date();
    const todayKey = now.toISOString().slice(0, 10);

    // 1. Ensure default admin & verified status + linked Player
    const adminResult = await ensureDefaultAdmin();
    if (adminResult && adminResult.email) {
        const adminUser = await User.findOne({ email: adminResult.email });
        if (adminUser) {
            if (!adminUser.emailVerified) {
                adminUser.emailVerified = true;
                await adminUser.save();
            }
            const existingPlayer = await Player.findOne({
                $or: [{ userId: adminUser._id }, { email: adminUser.email }],
            });
            if (!existingPlayer) {
                await Player.create({
                    email: adminUser.email,
                    userId: adminUser._id,
                });
            }
        }
    }

    // 2. Upsert 10 demo user accounts & linked Player profiles
    const hashedPassword = await bcrypt.hash(DEMO_PASSWORD, 10);
    const usersByUsername = new Map();
    const playersByUsername = new Map();

    for (const spec of DEMO_USERS) {
        const { user, player } = await upsertDemoUserAndPlayer(
            spec,
            hashedPassword,
            todayKey,
            now
        );
        usersByUsername.set(spec.username, user);
        playersByUsername.set(spec.username, player);
    }

    // 3. Seed NPCs, 227 Questions, and Starter Community Content
    const npcs = await seedNPCs();
    const questions = await seedQuestions({ includeExpanded: true });
    const starterCommunity = await seedCommunity({ skipAI });

    // 4. Seed Extra Demo Blogs, Quizzes, Upvotes, and BlogComment Threads
    const demoCommunity = await upsertDemoBlogsAndQuizzes(usersByUsername, { skipAI });
    const demoComments = await upsertDemoComments(usersByUsername);

    // 5. Upsert Today's Daily Challenge
    const dailyChallenge = await upsertDailyChallenge(usersByUsername, todayKey);

    // 6. Upsert Spaced Repetition States & Bookmarks
    const reviewAndBookmarks = await upsertSpacedRepetitionAndBookmarks(
        usersByUsername,
        playersByUsername,
        now
    );

    // 7. Upsert 5 Completed DuelMatch Records
    const duels = await upsertDuelMatches(usersByUsername, now);

    // 8. Upsert 3 pending_review QuestionDraft Items
    const drafts = await upsertQuestionDrafts();

    return {
        admin: adminResult,
        demoUsersUpserted: usersByUsername.size,
        npcs,
        questions: {
            total: questions.total,
            inserted: questions.inserted,
            skipped: questions.skipped,
            errors: questions.errors,
        },
        starterCommunity,
        demoCommunity,
        demoComments,
        dailyChallenge,
        reviewAndBookmarks,
        duels,
        drafts,
    };
}

async function main() {
    if (!process.env.MONGO_URI) {
        console.error('MONGO_URI is required');
        process.exit(1);
    }

    await mongoose.connect(process.env.MONGO_URI);
    try {
        const summary = await seedDemoData();
        console.log('[seedDemoData]', JSON.stringify(summary));
    } finally {
        await mongoose.disconnect();
    }
}

if (require.main === module) {
    main().catch((err) => {
        console.error('[seedDemoData] failed:', err);
        process.exit(1);
    });
}

module.exports = {
    DEMO_PASSWORD,
    DEMO_USERS,
    seedDemoData,
};
