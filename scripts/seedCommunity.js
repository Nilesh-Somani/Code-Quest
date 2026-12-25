const bcrypt = require('bcrypt');
const crypto = require('crypto');
const mongoose = require('mongoose');
const slugify = require('slugify');

const User = require('../models/User');
const Player = require('../models/Player');
const BlogPost = require('../models/BlogPost');
const UserQuiz = require('../models/UserQuiz');
const { computeRankTitle, awardBadgeIfNew } = require('../utils/ranks');
const {
    verifyBlogSubmission,
    verifyQuizSubmission,
} = require('../services/moderation/contentVerifier');

const STARTER_BLOGS = [
    {
        title: 'Python Mutable Default Arguments and How to Avoid Subtle State Leaks',
        slug: 'python-mutable-default-arguments-guide',
        language: 'Python',
        topic: 'Functions & Modules',
        tags: ['python', 'functions', 'best-practices', 'bugs'],
        summary: 'Understand why default list or dict parameters persist across function calls in Python and how the None sentinel pattern fixes it cleanly.',
        markdownBody: `## Why Default Lists Share State Across Calls

In Python, function parameter defaults are evaluated **once** when the \`def\` statement executes—not on every function call. When a default value is a mutable object such as a \`list\` or \`dict\`, every invocation that omits the argument mutates the exact same object in memory.

### The Classic Bug

\`\`\`python
def register_quest(quest_name, log=[]):
    log.append(quest_name)
    return log

print(register_quest("arrays"))  # ['arrays']
print(register_quest("trees"))   # ['arrays', 'trees'] -> unexpected!
\`\`\`

### The Idiomatic Sentinel Pattern

Use \`None\` as the default value and create a fresh container inside the function body whenever the argument is omitted:

\`\`\`python
def register_quest(quest_name, log=None):
    if log is None:
        log = []
    log.append(quest_name)
    return log
\`\`\`

### Key Takeaways

- Treat \`None\` as your default sentinel for mutable parameters (\`list\`, \`dict\`, \`set\`).
- If a caller explicitly passes a list, \`log is None\` is \`False\`, preserving caller-owned mutation intentionally.
- Use \`dataclasses.field(default_factory=list)\` for mutable attributes on dataclass models.`,
    },
    {
        title: 'Mastering Async/Await, Promise.allSettled, and Error Boundaries in JavaScript',
        slug: 'mastering-async-await-promise-allsettled-js',
        language: 'JavaScript/TypeScript',
        topic: 'Async & Promises',
        tags: ['javascript', 'typescript', 'promises', 'async'],
        summary: 'Choose the right Promise combinator for concurrent requests and avoid sequential await bottlenecks in Node.js and browser apps.',
        markdownBody: `## Concurrent vs. Sequential Awaiting

A common performance pitfall in JavaScript is awaiting independent promises one after another inside a function or loop, doubling or tripling total latency unnecessarily.

### Avoid Sequential Bottlenecks

\`\`\`javascript
// Slow: waits for user before even starting badges fetch
const user = await fetchUser(id);
const badges = await fetchBadges(id);
\`\`\`

### Run Independent Tasks Concurrently

When tasks do not depend on each other, start them together and choose the combinator that matches your failure tolerance:

\`\`\`javascript
async function loadDashboard(userId) {
  const [userRes, badgesRes] = await Promise.allSettled([
    fetchUser(userId),
    fetchBadges(userId),
  ]);

  const user = userRes.status === "fulfilled" ? userRes.value : null;
  const badges = badgesRes.status === "fulfilled" ? badgesRes.value : [];
  return { user, badges };
}
\`\`\`

### Choosing Your Combinator

- \`Promise.all\`: Fail-fast when every result is strictly required.
- \`Promise.allSettled\`: Best for dashboards where partial results are still useful.
- \`Promise.any\`: Resolves on the first fulfilled promise, ignoring individual rejections unless all fail.`,
    },
    {
        title: 'SQL Execution Order: Why WHERE Cannot Filter Aggregates and How HAVING Works',
        slug: 'sql-execution-order-where-vs-having',
        language: 'SQL',
        topic: 'Aggregations & Grouping',
        tags: ['sql', 'sqlite', 'aggregations', 'queries'],
        summary: 'Walk through the logical evaluation order of SQL clauses so GROUP BY, WHERE, HAVING, and ORDER BY queries behave predictably.',
        markdownBody: `## Logical Evaluation Order vs. Written Syntax

Although we write \`SELECT\` first in SQL, the database engine logically evaluates clauses in a very different sequence:

1. \`FROM\` and \`JOIN\` assemble the candidate row set.
2. \`WHERE\` filters individual rows before any grouping occurs.
3. \`GROUP BY\` collapses matching rows into summary groups.
4. \`HAVING\` filters those summary groups using aggregate values.
5. \`SELECT\`, \`ORDER BY\`, and \`LIMIT\` project and sort the final result.

### Putting Both Filters Together

\`\`\`sql
SELECT
  language,
  COUNT(*) AS solved_count,
  AVG(score) AS avg_score
FROM submissions
WHERE status = 'accepted'
GROUP BY language
HAVING COUNT(*) >= 5
ORDER BY avg_score DESC, language ASC;
\`\`\`

### Practical Rules

- Put row-level predicates (\`status = 'accepted'\`) in \`WHERE\` so fewer rows enter grouping.
- Put aggregate predicates (\`COUNT(*) >= 5\`) in \`HAVING\`.
- Always include a deterministic tie-breaker in \`ORDER BY\` when sorting results for tests or pagination.`,
    },
    {
        title: 'RAII and Smart Pointers in Modern C++: Eliminating Manual Delete Leaks',
        slug: 'modern-cpp-raii-and-smart-pointers',
        language: 'C/C++',
        topic: 'Pointers & Memory',
        tags: ['cpp', 'raii', 'memory', 'smart-pointers'],
        summary: 'Learn how Resource Acquisition Is Initialization (RAII) and std::unique_ptr prevent memory leaks on early returns and exceptions.',
        markdownBody: `## Why Raw new and delete Are Fragile

When a function allocates heap memory with raw \`new\`, every early \`return\` or thrown exception must remember to call \`delete\` (or \`delete[]\`). Missing even one path causes a memory leak.

### Fragile Raw Pointer Code

\`\`\`cpp
void processBuffer(bool abortEarly) {
    int* buf = new int[64];
    if (abortEarly) {
        return; // Leak! delete[] was skipped
    }
    delete[] buf;
}
\`\`\`

### Safe Ownership with RAII

With \`std::unique_ptr\` or \`std::vector\`, ownership is tied to scope lifetime. When the stack frame unwinds for any reason, the destructor automatically frees the resource:

\`\`\`cpp
#include <memory>
#include <vector>

void processBufferSafe(bool abortEarly) {
    auto buf = std::make_unique<int[]>(64);
    std::vector<int> scratch(64, 0);
    if (abortEarly) {
        return; // Cleanly freed automatically
    }
}
\`\`\`

### Guidelines for Modern C++

- Prefer stack values and \`std::vector\` for dynamic arrays.
- Use \`std::make_unique\` for exclusive heap ownership and \`std::make_shared\` only when ownership is genuinely shared.`,
    },
];

const EXTRA_COMMUNITY_BLOGS = [
    {
        title: 'Java String Immutability, equals() vs ==, and StringBuilder Performance',
        slug: 'java-string-immutability-equals-stringbuilder',
        language: 'Java',
        topic: 'OOP & Classes',
        tags: ['java', 'strings', 'oop', 'performance'],
        summary: 'Learn why Java Strings are immutable, why == compares references instead of characters, and when to use StringBuilder inside loops.',
        markdownBody: `## Reference Equality vs. Value Equality

In Java, \`==\` checks whether two variables point to the **exact same object** in memory, whereas \`.equals()\` compares the character sequence of two \`String\` instances.

### The Classic Reference Trap

\`\`\`java
String expected = new String("quest");
String actual = new String("quest");

System.out.println(expected == actual);      // false (different objects)
System.out.println(expected.equals(actual)); // true  (same characters)
\`\`\`

### Avoiding O(n²) Concatenation in Loops

Because \`String\` objects are immutable, concatenating inside a loop with \`+=\` allocates a new copy on every iteration. Use \`StringBuilder\` for linear-time assembly:

\`\`\`java
StringBuilder sb = new StringBuilder();
for (String token : List.of("code", "quest", "rpg")) {
    if (sb.length() > 0) sb.append("-");
    sb.append(token);
}
String slug = sb.toString();
\`\`\`

### Key Takeaways

- Always compare \`String\` values with \`Objects.equals(a, b)\` or \`"literal".equals(var)\` to prevent \`NullPointerException\`.
- Reach for \`StringBuilder\` whenever building strings dynamically inside loops.`,
    },
    {
        title: 'Semantic HTML, Accessible Forms, and CSS Grid vs Flexbox Layouts',
        slug: 'semantic-html-accessible-forms-css-grid-flexbox',
        language: 'Web',
        topic: 'CSS Layout & Grid',
        tags: ['html', 'css', 'flexbox', 'grid', 'accessibility'],
        summary: 'Combine semantic landmarks and explicit form labels with CSS Grid for two-dimensional page shells and Flexbox for single-axis toolbars.',
        markdownBody: `## Choosing Grid or Flexbox Intentionally

CSS Flexbox shines along a **single axis** (navigation bars, button groups, badge rows), while CSS Grid excels at **two-dimensional layouts** (dashboards, card galleries, sidebar shells).

### Responsive Card Grid Without Media Queries

\`\`\`css
.quest-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
  gap: 1rem;
}

.toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
}
\`\`\`

### Semantic Landmarks and Form Labels

Prefer native \`<button>\`, \`<nav>\`, \`<main>\`, and \`<label for="...">\` elements over clickable \`<div>\` elements so keyboard navigation and screen readers work out of the box:

\`\`\`html
<main>
  <form aria-label="Search challenges">
    <label for="topic-input">Topic</label>
    <input id="topic-input" type="search" name="topic" />
    <button type="submit">Filter</button>
  </form>
</main>
\`\`\`

### Practical Checklist

- Pair every form control with an explicit \`<label>\` using matching \`for\` and \`id\`.
- Reserve \`<div>\` and \`<span>\` for styling hooks when no semantic HTML element fits.`,
    },
];

const STARTER_QUIZZES = [
    {
        title: 'JavaScript & TypeScript Essentials Checkup',
        slug: 'js-ts-essentials-checkup',
        description: 'Test your grasp of JavaScript closures, strict equality, array bugs, and TypeScript utility keywords.',
        language: 'JavaScript/TypeScript',
        tier: 'Basic',
        difficulty: 'Easy',
        tags: ['javascript', 'typescript', 'closures', 'fundamentals'],
        questions: [
            {
                type: 'MCQ',
                prompt: 'What does Array.isArray([]) return in JavaScript?',
                codeBlock: 'console.log(Array.isArray([]), typeof []);',
                options: ['true', 'false', '"array"', 'undefined'],
                correctIndex: 0,
                explanation: 'Array.isArray([]) returns true, whereas typeof [] returns "object".',
            },
            {
                type: 'FindTheBug',
                prompt: 'Click the line that loses elements because map callback does not return a value.',
                codeBlock: 'const nums = [1, 2, 3];\nconst doubled = nums.map((n) => {\n  n * 2;\n});\nconsole.log(doubled);',
                buggyLineIndex: 2,
                explanation: 'Inside a block body {}, map requires an explicit return n * 2; otherwise it returns undefined.',
            },
            {
                type: 'FillInBlank',
                prompt: 'Complete the TypeScript utility type that makes all properties optional: type Draft = _______<User>;',
                codeBlock: 'interface User { id: string; bio: string; }\ntype Draft = _______<User>;',
                blankAnswer: 'Partial',
                acceptableAnswers: ['Partial'],
                explanation: 'Partial<T> constructs a type with all properties of T set to optional.',
            },
        ],
    },
    {
        title: 'SQL Query Craft: Joins, NULLs & Aggregations',
        slug: 'sql-query-craft-joins-nulls-aggregations',
        description: 'Spot common SQL bugs with NULL comparisons, grouping rules, and LEFT JOIN counting.',
        language: 'SQL',
        tier: 'Intermediate',
        difficulty: 'Medium',
        tags: ['sql', 'joins', 'aggregations', 'nulls'],
        questions: [
            {
                type: 'MCQ',
                prompt: 'Which COUNT expression counts only rows where column mentor_id is non-NULL?',
                codeBlock: 'SELECT COUNT(*), COUNT(mentor_id) FROM players;',
                options: ['COUNT(*)', 'COUNT(mentor_id)', 'COUNT(1)', 'COUNT(NULL)'],
                correctIndex: 1,
                explanation: 'COUNT(column) skips NULL values in that column, whereas COUNT(*) counts every row.',
            },
            {
                type: 'FindTheBug',
                prompt: 'Click the line that breaks LEFT JOIN preservation by turning it into an effective INNER JOIN.',
                codeBlock: 'SELECT u.username, o.id\nFROM users u\nLEFT JOIN orders o ON o.user_id = u.id\nWHERE o.total > 50;',
                buggyLineIndex: 3,
                explanation: 'Filtering o.total > 50 in WHERE discards rows where o is NULL; move that predicate into the ON clause.',
            },
            {
                type: 'FillInBlank',
                prompt: 'Fill in the SQL clause that removes duplicate rows from the result set: SELECT ________ topic FROM questions;',
                codeBlock: 'SELECT ________ topic FROM questions;',
                blankAnswer: 'DISTINCT',
                acceptableAnswers: ['DISTINCT'],
                explanation: 'SELECT DISTINCT deduplicates rows in the projected result set.',
            },
        ],
    },
    {
        title: 'Pythonic Fluency: Comprehensions, Generators & Traps',
        slug: 'pythonic-fluency-comprehensions-generators',
        description: 'Challenge your Python instincts across slicing, dictionary lookups, and mutable defaults.',
        language: 'Python',
        tier: 'Intermediate',
        difficulty: 'Medium',
        tags: ['python', 'generators', 'dictionaries', 'pitfalls'],
        questions: [
            {
                type: 'MCQ',
                prompt: 'What does "codequest"[::-1] evaluate to in Python?',
                codeBlock: 'word = "codequest"\nprint(word[::-1])',
                options: ['"codequest"', '"tseuqeodc"', '"tseuqedoc"', 'TypeError'],
                correctIndex: 2,
                explanation: 'Slice step -1 reverses the string character-by-character, producing "tseuqedoc".',
            },
            {
                type: 'FindTheBug',
                prompt: 'Click the line that raises a KeyError if "bonus" is missing from stats.',
                codeBlock: 'stats = {"xp": 100}\nxp = stats.get("xp", 0)\nbonus = stats["bonus"]\nprint(xp + bonus)',
                buggyLineIndex: 2,
                explanation: 'Indexing stats["bonus"] directly raises KeyError when absent; use stats.get("bonus", 0) instead.',
            },
            {
                type: 'FillInBlank',
                prompt: 'Fill in the built-in function to pair two lists element-by-element: for a, b in ___(names, scores):',
                codeBlock: 'for name, score in ___(names, scores):\n    print(name, score)',
                blankAnswer: 'zip',
                acceptableAnswers: ['zip'],
                explanation: 'zip(iter1, iter2) yields tuples pairing corresponding items from each iterable.',
            },
            {
                type: 'MCQ',
                prompt: 'Which expression creates a lazy generator rather than materializing a full list in memory?',
                codeBlock: '',
                options: [
                    '[x * 2 for x in range(1000)]',
                    '(x * 2 for x in range(1000))',
                    '{x * 2 for x in range(1000)}',
                    'list(range(1000))',
                ],
                correctIndex: 1,
                explanation: 'Parentheses around a comprehension create a generator expression that yields items lazily.',
            },
        ],
    },
    {
        title: 'Java Core & Collections Gauntlet',
        slug: 'java-core-collections-gauntlet',
        description: 'Verify your Java fundamentals covering String equality, Collections, and Stream terminals.',
        language: 'Java',
        tier: 'Basic',
        difficulty: 'Medium',
        tags: ['java', 'collections', 'oop', 'strings'],
        questions: [
            {
                type: 'MCQ',
                prompt: 'Which Java interface defines the natural ordering compareTo(T o) method?',
                codeBlock: 'class Player implements ___\u003cPlayer\u003e {}',
                options: ['Comparator', 'Comparable', 'Iterable', 'Serializable'],
                correctIndex: 1,
                explanation: 'java.lang.Comparable<T> declares int compareTo(T o) for natural ordering on a class.',
            },
            {
                type: 'FindTheBug',
                prompt: 'Click the line that compares two heap-allocated Strings by reference instead of content.',
                codeBlock: 'String a = new String("quest");\nString b = new String("quest");\nif (a == b) {\n    System.out.println("Match");\n}',
                buggyLineIndex: 2,
                explanation: 'a == b compares object references and evaluates to false; use a.equals(b).',
            },
            {
                type: 'FillInBlank',
                prompt: 'Fill in the Java keyword used inside a subclass constructor to invoke the parent constructor: _____(name);',
                codeBlock: 'class Mage extends Hero {\n    Mage(String name) {\n        _____(name);\n    }\n}',
                blankAnswer: 'super',
                acceptableAnswers: ['super'],
                explanation: 'super(...) calls the immediate parent class constructor and must appear as the first statement.',
            },
        ],
    },
];

const EXTRA_COMMUNITY_QUIZZES = [
    {
        title: 'C/C++ Pointers, Memory Ownership & STL Essentials',
        slug: 'cpp-pointers-memory-stl-essentials',
        description: 'Test your C and C++ instincts on null pointers, array bounds, references, and STL containers.',
        language: 'C/C++',
        tier: 'Basic',
        difficulty: 'Medium',
        tags: ['cpp', 'pointers', 'memory', 'stl'],
        questions: [
            {
                type: 'MCQ',
                prompt: 'Which C++ smart pointer enforces exclusive ownership and cannot be copied?',
                codeBlock: '#include <memory>\nauto ptr = std::make_unique<int>(42);',
                options: ['std::shared_ptr', 'std::unique_ptr', 'std::weak_ptr', 'std::auto_ptr'],
                correctIndex: 1,
                explanation: 'std::unique_ptr owns its resource exclusively and only supports move semantics, not copying.',
            },
            {
                type: 'FindTheBug',
                prompt: 'Click the line that reads one element past the end of the vector.',
                codeBlock: 'std::vector<int> nums = {10, 20, 30};\nfor (size_t i = 0; i <= nums.size(); ++i) {\n    std::cout << nums[i] << "\\n";\n}',
                buggyLineIndex: 1,
                explanation: 'Using i <= nums.size() accesses nums[nums.size()], which is out of bounds; use i < nums.size().',
            },
            {
                type: 'FillInBlank',
                prompt: 'Complete the modern C++ null pointer literal: int* node = _______;',
                codeBlock: 'int* node = _______;',
                blankAnswer: 'nullptr',
                acceptableAnswers: ['nullptr'],
                explanation: 'nullptr is the type-safe null pointer literal introduced in C++11.',
            },
        ],
    },
    {
        title: 'Web Platform: Semantic HTML, CSS Layout & DOM Events',
        slug: 'web-platform-html-css-dom-events',
        description: 'Check your mastery of semantic markup, CSS layout behavior, and browser DOM event handling.',
        language: 'Web',
        tier: 'Basic',
        difficulty: 'Easy',
        tags: ['html', 'css', 'dom', 'events', 'accessibility'],
        questions: [
            {
                type: 'MCQ',
                prompt: 'Which CSS property distributes flex items along the main axis?',
                codeBlock: '.nav { display: flex; /* align horizontally */ }',
                options: ['align-items', 'justify-content', 'grid-area', 'flex-wrap'],
                correctIndex: 1,
                explanation: 'justify-content aligns flex items along the main axis, whereas align-items aligns along the cross axis.',
            },
            {
                type: 'FindTheBug',
                prompt: 'Click the line where querySelector fails to match the button by id because the # prefix is missing.',
                codeBlock: 'const form = document.querySelector("#login-form");\nconst submitBtn = document.querySelector("submit-btn");\nsubmitBtn.disabled = true;',
                buggyLineIndex: 1,
                explanation: 'querySelector uses CSS selectors, so an id requires #submit-btn rather than submit-btn.',
            },
            {
                type: 'FillInBlank',
                prompt: 'Fill in the event method that stops a form submission from reloading the page: event.______________();',
                codeBlock: 'form.addEventListener("submit", (event) => {\n  event.______________();\n});',
                blankAnswer: 'preventDefault',
                acceptableAnswers: ['preventDefault'],
                explanation: 'event.preventDefault() cancels the browser default action such as form navigation.',
            },
        ],
    },
];

async function ensureStarterAuthor(authorEmail) {
    const resolvedEmail = String(authorEmail || 'mentor@codequest.local').trim().toLowerCase();
    let user = await User.findOne({ email: resolvedEmail });

    if (!user) {
        let username = 'codequest_mentor';
        const usernameTaken = await User.exists({ username });
        if (usernameTaken) {
            username = `mentor_${crypto.randomBytes(2).toString('hex')}`;
        }
        const hashedPassword = await bcrypt.hash(
            process.env.MENTOR_PASSWORD || 'Mentor@12345',
            10
        );
        user = await User.create({
            email: resolvedEmail,
            username,
            displayName: 'Cipher Mentor',
            password: hashedPassword,
            role: 'user',
            avatar: 'wizard',
            bio: 'Guild mentor sharing curated engineering guides and community quizzes.',
            emailVerified: true,
        });
    }

    let player = await Player.findOne({
        $or: [{ userId: user._id }, { email: user.email }],
    });

    if (!player) {
        const starterXp = 420;
        player = new Player({
            email: user.email,
            userId: user._id,
            xp: starterXp,
            weeklyXp: 120,
            rankTitle: computeRankTitle(starterXp),
            streakCount: 5,
            longestStreak: 7,
            languageStats: {
                Python: { xp: 140, solved: 12, attempted: 14 },
                'JavaScript/TypeScript': { xp: 120, solved: 10, attempted: 11 },
                SQL: { xp: 100, solved: 8, attempted: 9 },
                'C/C++': { xp: 60, solved: 5, attempted: 6 },
            },
        });
        awardBadgeIfNew(player, 'first_solve');
        awardBadgeIfNew(player, 'streak_3');
        awardBadgeIfNew(player, 'community_author');
        awardBadgeIfNew(player, 'quiz_creator');
        await player.save();
    } else if (!player.userId || String(player.userId) !== String(user._id)) {
        player.userId = user._id;
        await player.save();
    }

    return { user, player };
}

async function seedCommunity({ authorEmail, skipAI = true } = {}) {
    const { user } = await ensureStarterAuthor(authorEmail);

    let blogsUpserted = 0;
    let quizzesUpserted = 0;
    const errors = [];

    const blogsToSeed = [...STARTER_BLOGS, ...EXTRA_COMMUNITY_BLOGS];
    const quizzesToSeed = [...STARTER_QUIZZES, ...EXTRA_COMMUNITY_QUIZZES];

    const hadAiKey = Object.prototype.hasOwnProperty.call(process.env, 'AI_API_KEY');
    const savedAiKey = process.env.AI_API_KEY;
    if (skipAI) {
        delete process.env.AI_API_KEY;
    }

    try {
        for (const blog of blogsToSeed) {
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

            await BlogPost.findOneAndUpdate(
                { slug },
                {
                    $set: {
                        title: blog.title.trim(),
                        slug,
                        authorId: user._id,
                        language: blog.language,
                        topic: blog.topic || 'General',
                        tags: blog.tags || [],
                        summary: blog.summary || '',
                        markdownBody: blog.markdownBody.trim(),
                        sanitizedHtml: verification.sanitizedHtml,
                        status: 'published',
                        contentHash: verification.contentHash,
                        autoCheckReport: verification.autoCheckReport,
                    },
                },
                { upsert: true, new: true }
            );
            blogsUpserted += 1;
        }

        for (const quiz of quizzesToSeed) {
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

            await UserQuiz.findOneAndUpdate(
                { slug },
                {
                    $set: {
                        title: quiz.title.trim(),
                        slug,
                        description: quiz.description || '',
                        authorId: user._id,
                        language: quiz.language,
                        tier: quiz.tier || 'Basic',
                        difficulty: quiz.difficulty || 'Easy',
                        tags: quiz.tags || [],
                        questions: quiz.questions,
                        status: 'published',
                        contentHash: verification.contentHash,
                        autoCheckReport: verification.autoCheckReport,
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

    return {
        author: {
            email: user.email,
            username: user.username,
            displayName: user.displayName,
        },
        blogsUpserted,
        quizzesUpserted,
        errors,
    };
}

async function main() {
    if (!process.env.MONGO_URI) {
        console.error('MONGO_URI is required');
        process.exit(1);
    }

    await mongoose.connect(process.env.MONGO_URI);
    try {
        const summary = await seedCommunity();
        console.log('[seedCommunity]', JSON.stringify(summary));
    } finally {
        await mongoose.disconnect();
    }
}

if (require.main === module) {
    require('dotenv').config();
    main().catch((err) => {
        console.error('[seedCommunity] failed:', err);
        process.exit(1);
    });
}

module.exports = {
    STARTER_BLOGS,
    EXTRA_COMMUNITY_BLOGS,
    STARTER_QUIZZES,
    EXTRA_COMMUNITY_QUIZZES,
    ensureStarterAuthor,
    seedCommunity,
};
