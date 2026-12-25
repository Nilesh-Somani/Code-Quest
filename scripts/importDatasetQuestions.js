require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const Question = require('../models/Question');
const { TOPICS_BY_LANGUAGE } = require('../utils/ranks');
const { normalizeBlankMarker } = require('../utils/fillBlank');
const {
    normalizeQuestionText,
    computeContentHash,
    extractTokens,
    jaccardSimilarity,
    validateQuestionStructure,
    checkLevelAlignment,
    checkAndInsertQuestion,
} = require('../services/questions/dedupAndLevelCheck');

const DEFAULT_DATASET_PATH = path.join('D:', 'Projects', 'DataSets', 'codequest.questions.json');
const JACCARD_THRESHOLD = 0.72;

const TOPIC_KEYWORD_RULES = {
    Java: {
        'Concurrency & Streams': [
            /\b(thread|runnable|executor|synchronized|volatile|stream|lambda|future|completablefuture|concurrent|lock|atomic|parallel)\b/i,
        ],
        'Collections & Generics': [
            /\b(arraylist|linkedlist|hashmap|hashset|treemap|treeset|linkedhashset|collection|collections|generic|generics|iterator|queue|stack|comparable|comparator|list|map|set)\b/i,
            /<[a-z?][^>]*>/i,
        ],
        'OOP & Classes': [
            /\b(class|object|inherit|inheritance|extends|implements|interface|abstract|polymorphism|encapsulation|override|overload|super|constructor|enum|static|final)\b/i,
        ],
        'Control Flow & Methods': [
            /\b(if|else|switch|case|for|while|do|break|continue|method|return|void|recursion|loop|branch)\b/i,
        ],
    },
    Python: {
        'Async & Generators': [
            /\b(async|await|asyncio|yield|generator|coroutine|iterator|next)\b/i,
        ],
        'OOP & Decorators': [
            /\b(class|__init__|self|super|inherit|inheritance|decorator|property|classmethod|staticmethod|dunder|metaclass|object)\b/i,
            /@\w+/,
        ],
        'Functions & Modules': [
            /\b(def|lambda|return|module|import|from|args|kwargs|scope|closure|recursion|function)\b/i,
        ],
        'Data Structures': [
            /\b(list|tuple|dict|dictionary|set|comprehension|slice|slicing|append|extend|keys|values|items|stack|queue|heap)\b/i,
        ],
    },
    'C/C++': {
        'STL & Templates': [
            /\b(stl|vector|unordered_map|algorithm|sort|iterator|template|typename|unique_ptr|shared_ptr|weak_ptr|smart pointer|std::)\b/i,
        ],
        'Structs & Classes': [
            /\b(struct|class|public|private|protected|constructor|destructor|virtual|override|inherit|inheritance|encapsulation|polymorphism|union|enum)\b/i,
        ],
        'Pointers & Memory': [
            /\b(pointer|pointers|malloc|calloc|realloc|free|new|delete|nullptr|dereference|address|heap|memory|leak|reference)\b/i,
            /\*[a-z_]/i,
        ],
        'Arrays & Strings': [
            /\b(array|arrays|string|strings|char|strlen|strcpy|strcmp|strcat|c-string|buffer|substring)\b/i,
        ],
    },
    Web: {
        'Accessibility & Performance': [
            /\b(aria|accessibility|a11y|alt|screen reader|role|tabindex|wcag|contrast|landmark|lazy|defer|cache|performance|lighthouse|seo|meta)\b/i,
        ],
        'DOM & Events': [
            /\b(dom|document|window|queryselector|getelementbyid|createelement|appendchild|addeventlistener|event|click|submit|preventdefault|innerhtml|textcontent|localstorage|fetch|json)\b/i,
        ],
        'CSS Layout & Grid': [
            /\b(css|flex|flexbox|grid|justify-content|align-items|gap|margin|padding|border|position|display|media|responsive|rem|vh|vw|z-index|selector|stylesheet)\b/i,
        ],
        'Semantic HTML': [
            /\b(html|semantic|nav|header|footer|main|article|section|aside|figure|figcaption|form|label|button|anchor|href|tag|element|attribute|doctype)\b/i,
        ],
    },
    'JavaScript/TypeScript': {
        'TypeScript Types': [
            /\b(typescript|interface|generic|union|intersection|enum|readonly|keyof|never|unknown|any|tuple)\b/i,
        ],
        'Async & Promises': [
            /\b(async|await|promise|then|catch|finally|fetch|settimeout|callback|event loop|microtask|reject|resolve)\b/i,
        ],
        'Closures & Scope': [
            /\b(closure|scope|lexical|hoisting|let|const|var|bind|call|apply|iife|tdz)\b/i,
        ],
        'Modules & Patterns': [
            /\b(export|import|module|esm|commonjs|require|singleton|factory|observer|prototype|class|destructuring|spread|rest)\b/i,
        ],
    },
    SQL: {
        'Subqueries & Indexing': [
            /\b(subquery|nested|exists|cte|index|b-tree|explain|view|trigger|window|partition)\b/i,
        ],
        'Aggregations & Grouping': [
            /\b(count|sum|avg|min|max|group by|having|aggregate|distinct)\b/i,
        ],
        'Joins & Relations': [
            /\b(join|inner join|left join|right join|full join|cross join|foreign key|primary key|references|relation)\b/i,
        ],
        'Filtering & Sorting': [
            /\b(where|order by|limit|offset|like|between|is null|asc|desc|filter|sort)\b/i,
        ],
    },
};

function inferTopic(raw = {}) {
    const languageTopics = TOPICS_BY_LANGUAGE[raw.language];
    const rulesByTopic = TOPIC_KEYWORD_RULES[raw.language];
    if (!Array.isArray(languageTopics) || !rulesByTopic) {
        return 'Fundamentals';
    }

    const puzzleTextJoined = Array.isArray(raw.puzzleText)
        ? raw.puzzleText.join('\n')
        : String(raw.puzzleText || '');

    const searchableText = [
        raw.story || '',
        raw.question || raw.text || '',
        raw.codeBlock || '',
        raw.starterCode || '',
        puzzleTextJoined,
    ].join('\n');

    let bestTopic = 'Fundamentals';
    let bestScore = 0;

    for (const topic of languageTopics) {
        if (topic === 'Fundamentals') continue;
        const patterns = rulesByTopic[topic];
        if (!Array.isArray(patterns)) continue;

        let score = 0;
        for (const pattern of patterns) {
            const globalPattern = new RegExp(
                pattern.source,
                pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`
            );
            const matches = searchableText.match(globalPattern);
            if (matches) {
                score += matches.length;
            }
        }

        if (score > bestScore) {
            bestScore = score;
            bestTopic = topic;
        }
    }

    return bestTopic;
}

function mapLegacyQuestion(raw = {}) {
    const type = raw.type;
    const story = typeof raw.story === 'string' ? raw.story.trim() : '';

    const rawQuestion = typeof raw.question === 'string' && raw.question.trim()
        ? raw.question.trim()
        : typeof raw.text === 'string'
            ? raw.text.trim()
            : '';

    const question = type === 'Puzzle'
        ? (rawQuestion || 'Arrange the code lines in the correct order.')
        : rawQuestion;

    const codeBlock = typeof raw.codeBlock === 'string' ? raw.codeBlock : '';

    const isChoiceType = type === 'MCQ' || type === 'Promotional';
    const options = isChoiceType && Array.isArray(raw.options)
        ? raw.options.map((opt) => (typeof opt === 'string' ? opt.trim() : String(opt ?? '').trim()))
        : undefined;

    const correctIndex = isChoiceType ? raw.correctIndex : undefined;

    const puzzleText = type === 'Puzzle' && Array.isArray(raw.puzzleText)
        ? raw.puzzleText.map((line) => String(line))
        : undefined;

    let explanation = typeof raw.explanation === 'string' ? raw.explanation.trim() : '';
    if (!explanation) {
        if (type === 'Puzzle') {
            explanation = 'Each line executes in sequence to complete the task.';
        } else if (
            isChoiceType &&
            Array.isArray(options) &&
            Number.isInteger(correctIndex) &&
            correctIndex >= 0 &&
            correctIndex < options.length &&
            options[correctIndex]
        ) {
            explanation = `Correct answer: ${options[correctIndex]}.`;
        }
    }

    const mapped = {
        type,
        language: raw.language,
        tier: raw.tier,
        difficulty: raw.difficulty,
        topic: inferTopic(raw),
        story,
        question,
        codeBlock,
        explanation,
        hint: typeof raw.hint === 'string' ? raw.hint.trim() : '',
        source: 'seed',
        status: 'published',
    };

    if (isChoiceType) {
        mapped.options = options;
        mapped.correctIndex = correctIndex;
    }

    if (type === 'Puzzle') {
        mapped.puzzleText = puzzleText;
    }

    if (type === 'FindTheBug') {
        mapped.buggyLineIndex = raw.buggyLineIndex;
    }

    if (type === 'FillInBlank') {
        mapped.blankAnswer = typeof raw.blankAnswer === 'string' ? raw.blankAnswer.trim() : raw.blankAnswer;
        mapped.question = normalizeBlankMarker(mapped.question, mapped.blankAnswer);
        mapped.codeBlock = normalizeBlankMarker(mapped.codeBlock, mapped.blankAnswer);
        if (Array.isArray(raw.acceptableAnswers)) {
            mapped.acceptableAnswers = raw.acceptableAnswers.map((a) => String(a).trim()).filter(Boolean);
        }
    }

    if (type === 'CodeChallenge') {
        mapped.starterCode = typeof raw.starterCode === 'string' ? raw.starterCode : '';
        mapped.functionName = typeof raw.functionName === 'string' ? raw.functionName.trim() : '';
        mapped.testCases = Array.isArray(raw.testCases)
            ? raw.testCases
                  .filter((tc) => tc && typeof tc === 'object')
                  .map((tc) => ({
                      input: Array.isArray(tc.input)
                          ? tc.input
                          : tc.input !== undefined
                            ? [tc.input]
                            : [],
                      expected: tc.expected,
                      description: typeof tc.description === 'string' ? tc.description.trim() : '',
                      isHidden: Boolean(tc.isHidden),
                  }))
            : [];
        const parsedLimit = Number(raw.timeLimitMs);
        mapped.timeLimitMs = Number.isFinite(parsedLimit)
            ? Math.max(200, Math.min(5000, Math.round(parsedLimit)))
            : 2000;
    }

    return mapped;
}

function parseCliArgs(argv = process.argv.slice(2)) {
    let dryRun = false;
    let filePath = DEFAULT_DATASET_PATH;
    let limit = null;

    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i];
        if (arg === '--dry-run') {
            dryRun = true;
        } else if (arg === '--file') {
            const next = argv[i + 1];
            if (!next || next.startsWith('--')) {
                throw new Error('Missing value for --file');
            }
            filePath = path.resolve(next);
            i += 1;
        } else if (arg.startsWith('--file=')) {
            const val = arg.slice('--file='.length);
            if (!val) {
                throw new Error('Missing value for --file=');
            }
            filePath = path.resolve(val);
        } else if (arg === '--limit') {
            const next = argv[i + 1];
            if (!next || next.startsWith('--')) {
                throw new Error('Missing value for --limit');
            }
            const parsed = Number.parseInt(next, 10);
            if (!Number.isInteger(parsed) || parsed < 1) {
                throw new Error(`Invalid --limit value "${next}". Must be a positive integer.`);
            }
            limit = parsed;
            i += 1;
        } else if (arg.startsWith('--limit=')) {
            const val = arg.slice('--limit='.length);
            const parsed = Number.parseInt(val, 10);
            if (!Number.isInteger(parsed) || parsed < 1) {
                throw new Error(`Invalid --limit value "${val}". Must be a positive integer.`);
            }
            limit = parsed;
        }
    }

    return { dryRun, filePath, limit };
}

function classifyInsertRejection(reason = '') {
    const lower = String(reason).toLowerCase();
    if (lower.includes('exact duplicate') || lower.includes('contenthash')) {
        return 'exactDuplicate';
    }
    if (lower.includes('near-duplicate') || lower.includes('jaccard')) {
        return 'nearDuplicate';
    }
    return 'dbError';
}

async function loadExistingDedupState(existingDocsOverride = null) {
    const seenHashes = new Set();
    const tokensByGroup = new Map();

    const docs = Array.isArray(existingDocsOverride)
        ? existingDocsOverride
        : mongoose.connection.readyState === 1
            ? await Question.find({})
                .select('contentHash language tier tokens status topic story question codeBlock starterCode functionName puzzleText')
                .lean()
            : [];

    for (const doc of docs) {
        if (doc.contentHash) {
            seenHashes.add(doc.contentHash);
        }

        if (!doc.status || doc.status === 'published') {
            const groupKey = `${doc.language}::${doc.tier}`;
            let tokens = Array.isArray(doc.tokens) && doc.tokens.length > 0 ? doc.tokens : null;
            if (!tokens) {
                const normalized = normalizeQuestionText(doc);
                tokens = extractTokens(`${doc.topic || ''} ${normalized}`);
            }
            if (!tokensByGroup.has(groupKey)) {
                tokensByGroup.set(groupKey, []);
            }
            tokensByGroup.get(groupKey).push(tokens);
        }
    }

    return { seenHashes, tokensByGroup };
}

async function importDatasetQuestions({
    filePath = DEFAULT_DATASET_PATH,
    dryRun = false,
    limit = null,
    existingDocs = null,
} = {}) {
    const rawContent = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(rawContent);
    if (!Array.isArray(parsed)) {
        throw new Error(`Expected JSON array in dataset file: ${filePath}`);
    }

    const records = Number.isInteger(limit) && limit > 0 ? parsed.slice(0, limit) : parsed;
    const { seenHashes, tokensByGroup } = await loadExistingDedupState(existingDocs);

    const rejectedByReason = {
        invalidStructure: 0,
        levelMisaligned: 0,
        exactDuplicate: 0,
        nearDuplicate: 0,
        dbError: 0,
    };
    const insertedByLanguage = {};
    let acceptedCount = 0;

    for (const raw of records) {
        const candidate = mapLegacyQuestion(raw);

        const structure = validateQuestionStructure(candidate);
        if (!structure.valid) {
            rejectedByReason.invalidStructure += 1;
            continue;
        }

        const alignment = checkLevelAlignment(candidate);
        if (!alignment.aligned) {
            rejectedByReason.levelMisaligned += 1;
            continue;
        }

        const contentHash = computeContentHash(candidate);
        if (seenHashes.has(contentHash)) {
            rejectedByReason.exactDuplicate += 1;
            continue;
        }

        const normalized = normalizeQuestionText(candidate);
        const tokens = extractTokens(`${candidate.topic || ''} ${normalized}`);
        const groupKey = `${candidate.language}::${candidate.tier}`;
        const groupTokens = tokensByGroup.get(groupKey) || [];

        let isNearDuplicate = false;
        for (const existingTokens of groupTokens) {
            if (jaccardSimilarity(tokens, existingTokens) >= JACCARD_THRESHOLD) {
                isNearDuplicate = true;
                break;
            }
        }
        if (isNearDuplicate) {
            rejectedByReason.nearDuplicate += 1;
            continue;
        }

        if (!dryRun) {
            const insertResult = await checkAndInsertQuestion(candidate, { skipAISecondary: true });
            if (!insertResult.inserted) {
                const bucket = classifyInsertRejection(insertResult.reason);
                rejectedByReason[bucket] += 1;
                continue;
            }
        }

        seenHashes.add(contentHash);
        if (!tokensByGroup.has(groupKey)) {
            tokensByGroup.set(groupKey, []);
        }
        tokensByGroup.get(groupKey).push(tokens);

        acceptedCount += 1;
        insertedByLanguage[candidate.language] = (insertedByLanguage[candidate.language] || 0) + 1;
    }

    const summary = {
        dryRun,
        filePath,
        totalRaw: records.length,
        ...(dryRun ? { wouldInsert: acceptedCount } : { inserted: acceptedCount }),
        rejectedByReason,
        insertedByLanguage,
    };

    return summary;
}

async function main() {
    const { dryRun, filePath, limit } = parseCliArgs();

    if (!process.env.MONGO_URI) {
        console.error('MONGO_URI is required');
        process.exit(1);
    }

    await mongoose.connect(process.env.MONGO_URI);
    try {
        const summary = await importDatasetQuestions({ filePath, dryRun, limit });
        console.log(JSON.stringify(summary, null, 2));
    } finally {
        await mongoose.disconnect();
    }
}

if (require.main === module) {
    main().catch((err) => {
        console.error('[importDatasetQuestions] failed:', err);
        process.exit(1);
    });
}

module.exports = {
    mapLegacyQuestion,
    inferTopic,
    importDatasetQuestions,
};
