const SUPPORTED_LANGUAGES = [
    'Java',
    'Python',
    'C/C++',
    'Web',
    'JavaScript/TypeScript',
    'SQL',
];

const TIERS = ['Basic', 'Intermediate', 'Advanced'];

const DIFFS = ['Easy', 'Medium', 'Hard'];

const TOPICS_BY_LANGUAGE = {
    Java: [
        'Fundamentals',
        'Control Flow & Methods',
        'OOP & Classes',
        'Collections & Generics',
        'Concurrency & Streams',
    ],
    Python: [
        'Fundamentals',
        'Data Structures',
        'Functions & Modules',
        'OOP & Decorators',
        'Async & Generators',
    ],
    'C/C++': [
        'Fundamentals',
        'Pointers & Memory',
        'Arrays & Strings',
        'Structs & Classes',
        'STL & Templates',
    ],
    Web: [
        'Fundamentals',
        'Semantic HTML',
        'CSS Layout & Grid',
        'DOM & Events',
        'Accessibility & Performance',
    ],
    'JavaScript/TypeScript': [
        'Fundamentals',
        'Closures & Scope',
        'Async & Promises',
        'TypeScript Types',
        'Modules & Patterns',
    ],
    SQL: [
        'Fundamentals',
        'Filtering & Sorting',
        'Joins & Relations',
        'Aggregations & Grouping',
        'Subqueries & Indexing',
    ],
};

const RANK_THRESHOLDS = [
    { minXp: 2500, title: 'Grandmaster Architect' },
    { minXp: 1600, title: 'Systems Archon' },
    { minXp: 1000, title: 'Algorithm Adept' },
    { minXp: 600, title: 'Logic Knight' },
    { minXp: 300, title: 'Syntax Ranger' },
    { minXp: 100, title: 'Script Initiate' },
    { minXp: 0, title: 'Apprentice Coder' },
];

function computeRankTitle(xp) {
    const numericXp = typeof xp === 'number' && Number.isFinite(xp) && xp > 0 ? xp : 0;
    for (const rank of RANK_THRESHOLDS) {
        if (numericXp >= rank.minXp) {
            return rank.title;
        }
    }
    return 'Apprentice Coder';
}

const BADGE_CATALOG = {
    first_solve: {
        id: 'first_solve',
        name: 'First Blood',
        icon: '⚔️',
        description: 'Solved your very first coding challenge.',
    },
    streak_3: {
        id: 'streak_3',
        name: 'Spark Keeper',
        icon: '🔥',
        description: 'Maintained a 3-day learning streak.',
    },
    streak_7: {
        id: 'streak_7',
        name: 'Week Warrior',
        icon: '🌟',
        description: 'Maintained a 7-day learning streak.',
    },
    streak_30: {
        id: 'streak_30',
        name: 'Eternal Flame',
        icon: '👑',
        description: 'Maintained a 30-day learning streak.',
    },
    topic_master: {
        id: 'topic_master',
        name: 'Topic Master',
        icon: '🎓',
        description: 'Completed a topic in any language skill tree.',
    },
    polyglot: {
        id: 'polyglot',
        name: 'Polyglot Explorer',
        icon: '🧭',
        description: 'Solved challenges across 3 or more languages.',
    },
    bug_hunter: {
        id: 'bug_hunter',
        name: 'Bug Hunter',
        icon: '🐛',
        description: 'Solved 10 Find-the-Bug challenges.',
    },
    daily_hero: {
        id: 'daily_hero',
        name: 'Daily Challenger',
        icon: '📅',
        description: 'Completed a Daily Challenge.',
    },
    community_author: {
        id: 'community_author',
        name: 'Lore Scribe',
        icon: '✍️',
        description: 'Published an approved community blog post.',
    },
    quiz_creator: {
        id: 'quiz_creator',
        name: 'Quest Architect',
        icon: '🧩',
        description: 'Published an approved community quiz.',
    },
    xp_500: {
        id: 'xp_500',
        name: 'Rising Scholar',
        icon: '📈',
        description: 'Earned 500 total XP.',
    },
    xp_2000: {
        id: 'xp_2000',
        name: 'Code Legend',
        icon: '🏆',
        description: 'Earned 2,000 total XP.',
    },
};

function awardBadgeIfNew(player, badgeId) {
    if (!player || typeof player !== 'object') return null;
    const badge = BADGE_CATALOG[badgeId];
    if (!badge) return null;

    if (!Array.isArray(player.badges)) {
        player.badges = [];
    }

    const alreadyEarned = player.badges.some((b) => b && b.id === badgeId);
    if (alreadyEarned) return null;

    const awarded = {
        id: badge.id,
        name: badge.name,
        icon: badge.icon,
        description: badge.description,
        earnedAt: new Date(),
    };
    player.badges.push(awarded);
    return awarded;
}

module.exports = {
    SUPPORTED_LANGUAGES,
    TIERS,
    DIFFS,
    TOPICS_BY_LANGUAGE,
    RANK_THRESHOLDS,
    BADGE_CATALOG,
    computeRankTitle,
    awardBadgeIfNew,
};
