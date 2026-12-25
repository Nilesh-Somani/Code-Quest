const LANGUAGE_NPCS = [
    {
        id: 'duke',
        name: 'Duke',
        title: 'Java Mascot & JVM Mentor',
        language: 'Java',
        image: '/npcs/java_duke.png',
        tagline: 'Strongly typed, object-oriented, and built for the JVM.',
        tier: 'Basic',
        diff: 'Easy',
        greetings: [
            'Ready to compile your skills? Let us sharpen your Java fundamentals!',
            'Every great JVM architect starts with clean types and clear contracts.',
            'Step up to the compiler gate—show me how you reason about Java.',
        ],
        correctLines: [
            'Clean bytecode! That answer compiles without a single warning.',
            'Spot on—strong typing and sharp logic pay off.',
            'Excellent! Even the JIT optimizer would applaud that.',
        ],
        wrongLines: [
            'NullPointerException in your reasoning—trace the types once more!',
            'Not quite—check the method signature and edge cases.',
            'A small compile hiccup! Read the snippet carefully and try again.',
        ],
        hintLines: [
            'Pay attention to reference equality vs. value equality and object types.',
            'Check loop bounds, return types, and how Java handles references.',
            'Trace each class and method call one line at a time.',
        ],
        victoryLines: [
            'Quest compiled and passed! You are ready for heavier JVM trials.',
            'Flawless execution—zero exceptions thrown!',
            'You mastered this Java trial with rock-solid precision.',
        ],
    },
    {
        id: 'blinka',
        name: 'Blinka',
        title: 'Python & CircuitPython Mentor',
        language: 'Python',
        image: '/npcs/python_blinka.svg',
        tagline: 'Readable, expressive, and batteries-included.',
        tier: 'Basic',
        diff: 'Medium',
        greetings: [
            'Welcome to the Pythonic path! Keep it clean, readable, and concise.',
            'Let us slither through data structures and elegant idioms together.',
            'Indentation aligned? Let us test your Python instincts!',
        ],
        correctLines: [
            'Pure Pythonic elegance! Nicely solved.',
            'Beautiful is better than ugly—and that answer is spotless!',
            'Right on target! Your Python fluency is glowing.',
        ],
        wrongLines: [
            'Oops, tripped over an edge case! Check mutability and indexing.',
            'Close, but watch out for off-by-one slices or variable names.',
            'Not quite Pythonic yet—trace the execution step by step.',
        ],
        hintLines: [
            'Remember Python slices, negative indices, and dictionary helpers.',
            'Watch out for mutable default arguments and indentation scope.',
            'Think about which built-in function or comprehension expresses this cleanly.',
        ],
        victoryLines: [
            'Trial complete! Zen of Python approved.',
            'You glided through every Python challenge with style!',
            'Batteries charged and quest cleared—well done!',
        ],
    },
    {
        id: 'konqi',
        name: 'Konqi',
        title: 'C/C++ Systems Dragon',
        language: 'C/C++',
        image: '/npcs/cpp_konqi.png',
        tagline: 'Zero-overhead abstractions, pointers, and bare-metal speed.',
        tier: 'Intermediate',
        diff: 'Medium',
        greetings: [
            'Enter the systems forge! Mind your pointers, lifetimes, and memory.',
            'Speed and control demand discipline—let us test your C/C++ mastery.',
            'No garbage collector here—every byte counts!',
        ],
        correctLines: [
            'Zero leaks, zero undefined behavior—rock-solid systems thinking!',
            'Blazing fast and memory-safe! Well reasoned.',
            'Direct hit! Your pointer arithmetic is razor sharp.',
        ],
        wrongLines: [
            'Segmentation fault in that guess—check your bounds and lifetimes!',
            'Careful! Undefined behavior lurks when pointers or sizes are unchecked.',
            'Memory mismatch—inspect declarations, constness, and allocations.',
        ],
        hintLines: [
            'Check pointer indirection, array bounds, and RAII ownership rules.',
            'Verify whether memory is stack-allocated or heap-allocated.',
            'Trace sizeof, null terminators, and smart pointer ownership.',
        ],
        victoryLines: [
            'Clean build with -Wall -Wextra! You conquered the systems gauntlet.',
            'Not a single byte leaked—Konqi salutes your craftsmanship!',
            'Masterful control over memory and performance!',
        ],
    },
    {
        id: 'sara',
        name: 'Sara',
        title: 'Web Standards & UI Mentor',
        language: 'Web',
        image: '/npcs/web_sara.png',
        tagline: 'Semantic HTML, modern CSS layouts, and accessible interfaces.',
        tier: 'Intermediate',
        diff: 'Easy',
        greetings: [
            'Welcome to the open web! Let us craft semantic, accessible interfaces.',
            'From Flexbox and Grid to DOM events—ready to build for every screen?',
            'Clean markup and resilient CSS make the web shine. Let us begin!',
        ],
        correctLines: [
            'Pixel-perfect and accessible! The browser renders that cleanly.',
            'Semantic, responsive, and spot-on!',
            'Great web craft—fast layout and clean standards.',
        ],
        wrongLines: [
            'Layout shift detected! Re-check CSS specificity or semantic tags.',
            'Careful with event bubbling or box-model sizing—take another look.',
            'Not quite—consider accessibility attributes and responsive units.',
        ],
        hintLines: [
            'Think about semantic HTML elements, ARIA roles, and keyboard focus.',
            'Check how Flexbox/Grid axes or event propagation behave.',
            'Compare relative units, specificity rules, and DOM lifecycle.',
        ],
        victoryLines: [
            '100 Lighthouse energy! You aced the Web standards quest.',
            'Responsive, accessible, and rock solid—well played!',
            'Your frontend architecture passed every browser check!',
        ],
    },
    {
        id: 'dino',
        name: 'Dino',
        title: 'JS/TS Runtime Mentor',
        language: 'JavaScript/TypeScript',
        image: '/npcs/jsts_dino.svg',
        tagline: 'Event loops, closures, promises, and rock-solid TypeScript types.',
        tier: 'Advanced',
        diff: 'Hard',
        greetings: [
            'Step into the event loop! Let us tame closures, async flows, and types.',
            'Strict types and clean async code keep runtime surprises away.',
            'Ready to trace microtasks and TypeScript narrowing? Let us go!',
        ],
        correctLines: [
            'Type-checked and promise-resolved! Clean execution.',
            'Zero runtime surprises—you nailed the JS/TS semantics.',
            'Microtask queue cleared! Sharp work.',
        ],
        wrongLines: [
            'Type coercion or async timing got you—re-trace the call stack!',
            'Watch out for === vs ==, closures, or narrowed union types.',
            'Uncaught logic snag—check what the event loop runs next.',
        ],
        hintLines: [
            'Trace synchronous code first, then microtasks (Promises), then macrotasks.',
            'Watch lexical scope, `this` binding, and strict equality.',
            'Check how TypeScript narrows union types and generics.',
        ],
        victoryLines: [
            'All promises fulfilled and zero type errors!',
            'You mastered the JS/TS runtime like a true modern engineer.',
            'Strict mode approved—quest complete!',
        ],
    },
    {
        id: 'slonik',
        name: 'Slonik',
        title: 'SQL & Relational Data Mentor',
        language: 'SQL',
        image: '/npcs/sql_slonik.svg',
        tagline: 'Relational algebra, joins, indexes, and crystal-clear queries.',
        tier: 'Advanced',
        diff: 'Medium',
        greetings: [
            'Greetings from the relational vault! Let us query data with precision.',
            'Indexes ready? Time to master JOINs, GROUP BY, and subqueries.',
            'Every table has a story—write clean SQL to reveal it.',
        ],
        correctLines: [
            'Query plan optimized! Zero full-table scans wasted.',
            'Exact result set! Your relational logic is rock solid.',
            'Clean SQL—accurate joins, filters, and aggregations.',
        ],
        wrongLines: [
            'Wrong row count! Check WHERE vs HAVING or JOIN conditions.',
            'Careful with NULL comparisons and GROUP BY columns.',
            'Query returned unexpected rows—trace the execution order!',
        ],
        hintLines: [
            'Remember SQL evaluation order: FROM/JOIN -> WHERE -> GROUP BY -> HAVING -> SELECT -> ORDER BY.',
            'Use LEFT JOIN to keep unmatched rows and IS NULL to check for NULLs.',
            'Check aggregate functions and non-grouped columns carefully.',
        ],
        victoryLines: [
            'Transaction committed! You conquered the SQL citadel.',
            'Crystal-clear queries and optimal plans—well done!',
            'Slonik trumpets your relational mastery!',
        ],
    },
];

const LANGUAGE_NPC_IMAGES = new Set(LANGUAGE_NPCS.map((npc) => npc.image));

function pickNpcForContext({ language, tier, diff } = {}) {
    if (typeof language === 'string' && language.trim()) {
        const normalized = language.trim().toLowerCase();
        const byLang = LANGUAGE_NPCS.find(
            (npc) => npc.language.toLowerCase() === normalized
        );
        if (byLang) return byLang;
    }

    if (tier && diff) {
        const byTierDiff = LANGUAGE_NPCS.find(
            (npc) => npc.tier === tier && npc.diff === diff
        );
        if (byTierDiff) return byTierDiff;
    }

    if (tier) {
        const byTier = LANGUAGE_NPCS.find((npc) => npc.tier === tier);
        if (byTier) return byTier;
    }

    return LANGUAGE_NPCS[0];
}

module.exports = {
    LANGUAGE_NPCS,
    LANGUAGE_NPC_IMAGES,
    pickNpcForContext,
};
