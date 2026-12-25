const mongoose = require('mongoose');
const NPC = require('../models/NPC');
const { LANGUAGE_NPCS } = require('../utils/npcs');
const { checkAndInsertQuestion } = require('../services/questions/dedupAndLevelCheck');
const { EXPANDED_QUESTIONS, seedExpandedQuestions } = require('./seedExpandedQuestions');
const { seedCommunity } = require('./seedCommunity');
const { ensureQuestionTextIndex } = require('./backfillQuestions');

const INITIAL_NPCS = LANGUAGE_NPCS;

const INITIAL_QUESTIONS = [
    // ================= PYTHON =================
    {
        type: 'MCQ',
        language: 'Python',
        tier: 'Basic',
        difficulty: 'Easy',
        topic: 'Fundamentals',
        story: 'Blinka tests your grasp of Python list indexing at the Citadel Gate.',
        question: 'What is the output of the following Python snippet?',
        codeBlock: 'nums = [10, 20, 30, 40]\nprint(nums[-1])',
        options: ['10', '40', '30', 'IndexError'],
        correctIndex: 1,
        explanation: 'Negative index -1 in Python accesses the last element of the list, which is 40.',
        hint: 'Negative indices count backwards from the end of a sequence.',
        source: 'seed',
        status: 'published',
    },
    {
        type: 'Puzzle',
        language: 'Python',
        tier: 'Basic',
        difficulty: 'Easy',
        topic: 'Data Structures',
        story: 'Assemble a Python function that sums all even numbers in a list.',
        question: 'Arrange the lines in the correct order to define sum_evens(numbers).',
        puzzleText: [
            'def sum_evens(numbers):',
            '    total = 0',
            '    for n in numbers:',
            '        if n % 2 == 0:',
            '            total += n',
            '    return total',
        ],
        explanation: 'The function initializes total, loops through numbers, checks evenness with n % 2 == 0, accumulates, and returns total.',
        hint: 'Start with the def signature, initialize total, then loop and check modulo 2.',
        source: 'seed',
        status: 'published',
    },
    {
        type: 'FindTheBug',
        language: 'Python',
        tier: 'Basic',
        difficulty: 'Easy',
        topic: 'Functions & Modules',
        story: 'A scribe wrote a greeting helper, but one line causes a runtime error.',
        question: 'Click the line containing the bug.',
        codeBlock: 'def greet(name, times):\n    message = "Hi " + name\n    for i in range(times):\n        print(message)\n    return mesage',
        buggyLineIndex: 4,
        explanation: 'Line 5 misspells "message" as "mesage", which raises a NameError when returned.',
        hint: 'Check the variable spelling in the return statement.',
        source: 'seed',
        status: 'published',
    },
    {
        type: 'FillInBlank',
        language: 'Python',
        tier: 'Basic',
        difficulty: 'Easy',
        topic: 'Fundamentals',
        story: 'Complete the Python dictionary lookup without raising a KeyError.',
        question: 'Fill in the missing method name: score = stats.___("python", 0)',
        codeBlock: 'stats = {"java": 10}\nscore = stats.___("python", 0)',
        blankAnswer: 'get',
        acceptableAnswers: ['get'],
        explanation: 'dict.get(key, default) safely returns the default value (0) when the key is absent.',
        hint: 'Dictionaries have a 3-letter method that accepts a fallback default.',
        source: 'seed',
        status: 'published',
    },
    {
        type: 'Promotional',
        language: 'Python',
        tier: 'Basic',
        difficulty: 'Easy',
        topic: 'Data Structures',
        story: 'Pass Blinka\'s promotion trial to advance to the next Python rank.',
        question: 'Which Python data structure stores unique, unordered elements and supports O(1) membership checks?',
        codeBlock: '',
        options: ['list', 'tuple', 'set', 'str'],
        correctIndex: 2,
        explanation: 'A Python set stores unique hashable elements with average O(1) membership testing.',
        hint: 'Think of mathematical collections without duplicates.',
        source: 'seed',
        status: 'published',
    },
    {
        type: 'MCQ',
        language: 'Python',
        tier: 'Intermediate',
        difficulty: 'Medium',
        topic: 'OOP & Decorators',
        story: 'Blinka presents a riddle about Python list comprehensions.',
        question: 'What does [x * x for x in range(4) if x % 2 == 1] evaluate to?',
        codeBlock: 'result = [x * x for x in range(4) if x % 2 == 1]',
        options: ['[0, 1, 4, 9]', '[1, 9]', '[1, 4, 9]', '[0, 4]'],
        correctIndex: 1,
        explanation: 'range(4) yields 0, 1, 2, 3. Filtering x % 2 == 1 keeps 1 and 3, whose squares are [1, 9].',
        hint: 'Filter odd numbers from 0..3 first, then square each.',
        source: 'seed',
        status: 'published',
    },

    // ================= JAVA =================
    {
        type: 'MCQ',
        language: 'Java',
        tier: 'Basic',
        difficulty: 'Easy',
        topic: 'Fundamentals',
        story: 'At the Iron Gate of Types, Duke asks about Java string comparison.',
        question: 'Which method properly compares the text contents of two Java String objects?',
        codeBlock: 'String a = new String("quest");\nString b = new String("quest");',
        options: ['a == b', 'a.equals(b)', 'a.compare(b)', 'a === b'],
        correctIndex: 1,
        explanation: 'In Java, == compares object references, whereas .equals() compares string character contents.',
        hint: 'Use a method on String rather than reference equality.',
        source: 'seed',
        status: 'published',
    },
    {
        type: 'Puzzle',
        language: 'Java',
        tier: 'Basic',
        difficulty: 'Easy',
        topic: 'Control Flow & Methods',
        story: 'Rebuild the Java main method that prints numbers 1 through 3.',
        question: 'Order the lines to form a valid Java class.',
        puzzleText: [
            'public class Counter {',
            '    public static void main(String[] args) {',
            '        for (int i = 1; i <= 3; i++) {',
            '            System.out.println(i);',
            '        }',
            '    }',
            '}',
        ],
        explanation: 'A Java program wraps main inside a class, runs the for loop from 1 to 3, and closes all braces.',
        hint: 'Match each opening brace with its closing brace at the right indentation.',
        source: 'seed',
        status: 'published',
    },
    {
        type: 'FindTheBug',
        language: 'Java',
        tier: 'Basic',
        difficulty: 'Easy',
        topic: 'Control Flow & Methods',
        story: 'Duke found an array loop that crashes at runtime.',
        question: 'Identify the line that causes an ArrayIndexOutOfBoundsException.',
        codeBlock: 'int[] scores = {10, 20, 30};\nint sum = 0;\nfor (int i = 0; i <= scores.length; i++) {\n    sum += scores[i];\n}',
        buggyLineIndex: 2,
        explanation: 'Using i <= scores.length reads index 3 on a 3-element array (valid indices are 0..2). It should be i < scores.length.',
        hint: 'Look closely at the loop termination condition.',
        source: 'seed',
        status: 'published',
    },
    {
        type: 'FillInBlank',
        language: 'Java',
        tier: 'Basic',
        difficulty: 'Easy',
        topic: 'OOP & Classes',
        story: 'Seal the Java constant declaration so the value cannot be reassigned.',
        question: 'Fill in the keyword that marks a Java variable constant: public static _____ int MAX_HP = 100;',
        codeBlock: 'public static _____ int MAX_HP = 100;',
        blankAnswer: 'final',
        acceptableAnswers: ['final'],
        explanation: 'The final keyword prevents reassignment of a variable in Java.',
        hint: 'It is a 5-letter Java modifier meaning unchangeable.',
        source: 'seed',
        status: 'published',
    },
    {
        type: 'Promotional',
        language: 'Java',
        tier: 'Basic',
        difficulty: 'Easy',
        topic: 'OOP & Classes',
        story: 'Unlock the next Java chamber by answering this promotion challenge.',
        question: 'Which Java keyword allows a subclass to inherit from a parent class?',
        codeBlock: 'class Wizard ___ Character {}',
        options: ['implements', 'extends', 'inherits', 'super'],
        correctIndex: 1,
        explanation: 'Classes use "extends" to inherit from a superclass in Java ("implements" is for interfaces).',
        hint: 'Think of the keyword used between a subclass and a superclass.',
        source: 'seed',
        status: 'published',
    },
    {
        type: 'MCQ',
        language: 'Java',
        tier: 'Intermediate',
        difficulty: 'Medium',
        topic: 'Collections & Generics',
        story: 'Duke asks about Java collection performance.',
        question: 'Which Java collection guarantees unique elements AND maintains insertion order?',
        codeBlock: '',
        options: ['HashSet', 'TreeSet', 'LinkedHashSet', 'ArrayList'],
        correctIndex: 2,
        explanation: 'LinkedHashSet combines hash-table uniqueness with a doubly-linked list preserving insertion order.',
        hint: 'It combines HashSet uniqueness with linked ordering.',
        source: 'seed',
        status: 'published',
    },

    // ================= C/C++ =================
    {
        type: 'MCQ',
        language: 'C/C++',
        tier: 'Basic',
        difficulty: 'Easy',
        topic: 'Fundamentals',
        story: 'At the Forge of Pointers, check how C++ outputs text to standard output.',
        question: 'Which operator is used with std::cout to send output to the console in C++?',
        codeBlock: '#include <iostream>\nint main() {\n    std::cout ___ "Hello";\n}',
        options: ['>>', '<<', '->', '::'],
        correctIndex: 1,
        explanation: 'The stream insertion operator << sends data to std::cout (>> is used with std::cin).',
        hint: 'Think of the arrows pointing toward std::cout.',
        source: 'seed',
        status: 'published',
    },
    {
        type: 'Puzzle',
        language: 'C/C++',
        tier: 'Basic',
        difficulty: 'Easy',
        topic: 'Fundamentals',
        story: 'Assemble a minimal C++ program that doubles an integer and returns 0.',
        question: 'Arrange the C++ lines in valid execution order.',
        puzzleText: [
            '#include <iostream>',
            'int main() {',
            '    int x = 5;',
            '    int doubled = x * 2;',
            '    std::cout << doubled;',
            '    return 0;',
            '}',
        ],
        explanation: 'Preprocessor #include comes first, followed by main(), variable initialization, output, and return 0.',
        hint: 'Headers go at the top, main() wraps the body, and return 0 ends it.',
        source: 'seed',
        status: 'published',
    },
    {
        type: 'FindTheBug',
        language: 'C/C++',
        tier: 'Basic',
        difficulty: 'Easy',
        topic: 'Pointers & Memory',
        story: 'A C function tries to swap two integers, but one line breaks pointer dereferencing.',
        question: 'Click the buggy line in this C pointer example.',
        codeBlock: 'int val = 42;\nint *ptr = &val;\n*ptr = 99;\nint copy = ptr;\nprintf("%d", copy);',
        buggyLineIndex: 3,
        explanation: 'Assigning ptr (an int*) directly to int copy omits the dereference operator *; it should be int copy = *ptr;.',
        hint: 'Look for where a pointer address is assigned to an int without dereferencing.',
        source: 'seed',
        status: 'published',
    },
    {
        type: 'FillInBlank',
        language: 'C/C++',
        tier: 'Basic',
        difficulty: 'Easy',
        topic: 'Pointers & Memory',
        story: 'Obtain the memory address of variable age in C.',
        question: 'Fill in the address-of operator: int *p = _age;',
        codeBlock: 'int age = 21;\nint *p = _age;',
        blankAnswer: '&',
        acceptableAnswers: ['&'],
        explanation: 'The unary & operator returns the memory address of a variable.',
        hint: 'It is a single symbol known as the address-of operator.',
        source: 'seed',
        status: 'published',
    },
    {
        type: 'Promotional',
        language: 'C/C++',
        tier: 'Basic',
        difficulty: 'Easy',
        topic: 'Arrays & Strings',
        story: 'Clear the C/C++ Novice Trial to earn your promotion.',
        question: 'What character marks the end of a C-style string in memory?',
        codeBlock: 'char word[] = "code";',
        options: ["'\\n'", "'\\0'", "'EOF'", "' '"],
        correctIndex: 1,
        explanation: 'C strings are null-terminated with the "\\0" character.',
        hint: 'It is called the null terminator.',
        source: 'seed',
        status: 'published',
    },
    {
        type: 'MCQ',
        language: 'C/C++',
        tier: 'Advanced',
        difficulty: 'Medium',
        topic: 'STL & Templates',
        story: 'Konqi inspects your mastery of modern C++ smart pointers.',
        question: 'Which C++ smart pointer enforces exclusive ownership and cannot be copied?',
        codeBlock: '#include <memory>',
        options: ['std::shared_ptr', 'std::unique_ptr', 'std::weak_ptr', 'std::auto_ptr'],
        correctIndex: 1,
        explanation: 'std::unique_ptr models exclusive ownership and only supports move semantics, not copying.',
        hint: 'Its name directly describes single, exclusive ownership.',
        source: 'seed',
        status: 'published',
    },

    // ================= WEB =================
    {
        type: 'MCQ',
        language: 'Web',
        tier: 'Basic',
        difficulty: 'Easy',
        topic: 'Semantic HTML',
        story: 'At the Web Weaver\'s Loom, choose the best semantic HTML tag.',
        question: 'Which HTML element semantically represents the primary navigation links of a page?',
        codeBlock: '',
        options: ['<div class="links">', '<nav>', '<section>', '<aside>'],
        correctIndex: 1,
        explanation: '<nav> communicates a major navigation block to browsers and screen readers.',
        hint: 'It is a 3-letter semantic tag short for navigation.',
        source: 'seed',
        status: 'published',
    },
    {
        type: 'Puzzle',
        language: 'Web',
        tier: 'Basic',
        difficulty: 'Easy',
        topic: 'CSS Layout & Grid',
        story: 'Construct a centered flex container rule in CSS.',
        question: 'Order the CSS lines to define a centered flex layout.',
        puzzleText: [
            '.card-row {',
            '    display: flex;',
            '    justify-content: center;',
            '    align-items: center;',
            '    gap: 16px;',
            '}',
        ],
        explanation: 'Setting display: flex enables justify-content, align-items, and gap on the container.',
        hint: 'Open the .card-row selector, declare display: flex first, and close with }.',
        source: 'seed',
        status: 'published',
    },
    {
        type: 'FindTheBug',
        language: 'Web',
        tier: 'Basic',
        difficulty: 'Easy',
        topic: 'Accessibility & Performance',
        story: 'An accessibility audit flagged a broken image element.',
        question: 'Click the line that violates HTML accessibility or valid attribute syntax.',
        codeBlock: '<article class="hero">\n  <h1>Welcome</h1>\n  <img src="banner.png" alt="">\n  <a hrf="/start">Play</a>\n</article>',
        buggyLineIndex: 3,
        explanation: 'Line 4 misspells the anchor attribute "href" as "hrf", breaking navigation.',
        hint: 'Inspect the anchor tag attribute name carefully.',
        source: 'seed',
        status: 'published',
    },
    {
        type: 'FillInBlank',
        language: 'Web',
        tier: 'Basic',
        difficulty: 'Easy',
        topic: 'DOM & Events',
        story: 'Attach a click handler to a button element in the browser DOM.',
        question: 'Complete the DOM method: btn.________________("click", handleStart);',
        codeBlock: 'const btn = document.querySelector("#start");\nbtn.________________("click", handleStart);',
        blankAnswer: 'addEventListener',
        acceptableAnswers: ['addEventListener'],
        explanation: 'element.addEventListener(event, handler) registers an event callback on a DOM node.',
        hint: 'It starts with "addEvent..." in camelCase.',
        source: 'seed',
        status: 'published',
    },
    {
        type: 'Promotional',
        language: 'Web',
        tier: 'Basic',
        difficulty: 'Easy',
        topic: 'CSS Layout & Grid',
        story: 'Pass the Web Apprentice Trial to advance.',
        question: 'Which CSS unit scales relative to the root <html> element font size?',
        codeBlock: 'h1 { font-size: 2___; }',
        options: ['em', 'rem', 'px', 'vh'],
        correctIndex: 1,
        explanation: 'rem stands for "root em", always relative to the root <html> font-size rather than parent elements.',
        hint: 'The "r" in this unit stands for "root".',
        source: 'seed',
        status: 'published',
    },
    {
        type: 'MCQ',
        language: 'Web',
        tier: 'Intermediate',
        difficulty: 'Medium',
        topic: 'CSS Layout & Grid',
        story: 'Sara asks about responsive CSS Grid tracks.',
        question: 'What does grid-template-columns: repeat(3, 1fr) create?',
        codeBlock: '.grid {\n  display: grid;\n  grid-template-columns: repeat(3, 1fr);\n}',
        options: [
            '3 rows of fixed 1px height',
            '3 equal-width columns sharing available space',
            '1 column repeated 3 times vertically',
            '3 columns each fixed to 100px',
        ],
        correctIndex: 1,
        explanation: 'repeat(3, 1fr) defines 3 columns each taking 1 fraction of the remaining grid container width.',
        hint: 'fr stands for fractional unit of available space.',
        source: 'seed',
        status: 'published',
    },

    // ================= JAVASCRIPT / TYPESCRIPT =================
    {
        type: 'MCQ',
        language: 'JavaScript/TypeScript',
        tier: 'Basic',
        difficulty: 'Easy',
        topic: 'Fundamentals',
        story: 'Dino challenges your knowledge of JavaScript strict equality.',
        question: 'What does 5 === "5" evaluate to in JavaScript?',
        codeBlock: 'console.log(5 === "5");',
        options: ['true', 'false', 'undefined', 'TypeError'],
        correctIndex: 1,
        explanation: 'Strict equality (===) checks both value and type without coercion; number 5 !== string "5".',
        hint: '=== does not convert types before comparing.',
        source: 'seed',
        status: 'published',
    },
    {
        type: 'Puzzle',
        language: 'JavaScript/TypeScript',
        tier: 'Basic',
        difficulty: 'Easy',
        topic: 'Async & Promises',
        story: 'Arrange an async JavaScript function that fetches JSON safely.',
        question: 'Order the lines to form loadUser(url).',
        puzzleText: [
            'async function loadUser(url) {',
            '    const res = await fetch(url);',
            '    if (!res.ok) {',
            '        throw new Error("Request failed");',
            '    }',
            '    return res.json();',
            '}',
        ],
        explanation: 'An async function awaits fetch(url), validates res.ok, and returns res.json().',
        hint: 'Fetch first, check res.ok, then parse JSON.',
        source: 'seed',
        status: 'published',
    },
    {
        type: 'FindTheBug',
        language: 'JavaScript/TypeScript',
        tier: 'Basic',
        difficulty: 'Easy',
        topic: 'Closures & Scope',
        story: 'A TypeScript/JS developer tried to reassign a constant counter.',
        question: 'Click the line that throws a TypeError at runtime.',
        codeBlock: 'const limit = 10;\nlet count = 0;\ncount += 1;\nlimit = 20;\nconsole.log(count, limit);',
        buggyLineIndex: 3,
        explanation: 'Variables declared with const cannot be reassigned; line 4 throws "Assignment to constant variable".',
        hint: 'Check which variable was declared with const.',
        source: 'seed',
        status: 'published',
    },
    {
        type: 'FillInBlank',
        language: 'JavaScript/TypeScript',
        tier: 'Basic',
        difficulty: 'Easy',
        topic: 'TypeScript Types',
        story: 'Define a TypeScript interface property that is optional.',
        question: 'Fill in the symbol that makes bio optional in TypeScript: interface User { name: string; bio_: string; }',
        codeBlock: 'interface User {\n  name: string;\n  bio_: string;\n}',
        blankAnswer: '?',
        acceptableAnswers: ['?'],
        explanation: 'Appending ? before the colon marks a TypeScript interface property as optional.',
        hint: 'It is a single punctuation character.',
        source: 'seed',
        status: 'published',
    },
    {
        type: 'Promotional',
        language: 'JavaScript/TypeScript',
        tier: 'Basic',
        difficulty: 'Easy',
        topic: 'Fundamentals',
        story: 'Complete this JS/TS gatekeeper question to advance.',
        question: 'Which Array method creates a new array containing only elements that pass a predicate?',
        codeBlock: 'const adults = ages.___(age => age >= 18);',
        options: ['map', 'filter', 'reduce', 'forEach'],
        correctIndex: 1,
        explanation: 'Array.prototype.filter returns a new array of elements for which the callback returns truthy.',
        hint: 'Think of keeping only elements that match a condition.',
        source: 'seed',
        status: 'published',
    },
    {
        type: 'MCQ',
        language: 'JavaScript/TypeScript',
        tier: 'Intermediate',
        difficulty: 'Medium',
        topic: 'Closures & Scope',
        story: 'Dino demonstrates lexical closures.',
        question: 'What does this closure snippet log?',
        codeBlock: 'function makeAdder(x) {\n  return (y) => x + y;\n}\nconst add5 = makeAdder(5);\nconsole.log(add5(3));',
        options: ['5', '3', '8', 'undefined'],
        correctIndex: 2,
        explanation: 'The returned arrow function closes over x = 5, so add5(3) returns 5 + 3 = 8.',
        hint: 'add5 remembers the value passed to makeAdder.',
        source: 'seed',
        status: 'published',
    },

    // ================= SQL =================
    {
        type: 'MCQ',
        language: 'SQL',
        tier: 'Basic',
        difficulty: 'Easy',
        topic: 'Filtering & Sorting',
        story: 'In the Vault of Tables, query active players by XP.',
        question: 'Which SQL clause filters rows BEFORE any grouping occurs?',
        codeBlock: 'SELECT username, xp FROM players ___ xp > 100;',
        options: ['HAVING', 'WHERE', 'ORDER BY', 'GROUP BY'],
        correctIndex: 1,
        explanation: 'WHERE filters individual rows before aggregation; HAVING filters grouped results.',
        hint: 'It is the standard 5-letter row-filtering keyword.',
        source: 'seed',
        status: 'published',
    },
    {
        type: 'Puzzle',
        language: 'SQL',
        tier: 'Basic',
        difficulty: 'Easy',
        topic: 'Filtering & Sorting',
        story: 'Assemble a SQL query that returns the top 5 highest-XP players.',
        question: 'Order the SQL clauses into a valid SELECT statement.',
        puzzleText: [
            'SELECT username, xp',
            'FROM players',
            'WHERE active = 1',
            'ORDER BY xp DESC',
            'LIMIT 5',
            ';',
        ],
        explanation: 'SQL execution syntax orders clauses as SELECT, FROM, WHERE, ORDER BY, and LIMIT.',
        hint: 'Start with SELECT, specify FROM, filter with WHERE, then sort and limit.',
        source: 'seed',
        status: 'published',
    },
    {
        type: 'FindTheBug',
        language: 'SQL',
        tier: 'Basic',
        difficulty: 'Easy',
        topic: 'Aggregations & Grouping',
        story: 'A reporting query fails in SQL because of an invalid filter clause.',
        question: 'Click the line that misuses WHERE with an aggregate function.',
        codeBlock: 'SELECT language, COUNT(*) AS total\nFROM questions\nWHERE COUNT(*) > 5\nGROUP BY language\nORDER BY total DESC;',
        buggyLineIndex: 2,
        explanation: 'Aggregate conditions like COUNT(*) > 5 must be placed in a HAVING clause after GROUP BY, not in WHERE.',
        hint: 'Aggregate functions cannot be filtered in WHERE.',
        source: 'seed',
        status: 'published',
    },
    {
        type: 'FillInBlank',
        language: 'SQL',
        tier: 'Basic',
        difficulty: 'Easy',
        topic: 'Joins & Relations',
        story: 'Connect players with their badges using a SQL join.',
        question: 'Fill in the keyword that returns all rows from the left table even when no match exists in the right table: SELECT * FROM players ____ JOIN badges ON players.id = badges.player_id;',
        codeBlock: 'SELECT players.username, badges.name\nFROM players\n____ JOIN badges ON players.id = badges.player_id;',
        blankAnswer: 'LEFT',
        acceptableAnswers: ['LEFT', 'LEFT OUTER'],
        explanation: 'LEFT JOIN (or LEFT OUTER JOIN) preserves every row from the left table even if there is no matching row on the right.',
        hint: 'Think of the direction of the first table in the join.',
        source: 'seed',
        status: 'published',
    },
    {
        type: 'Promotional',
        language: 'SQL',
        tier: 'Basic',
        difficulty: 'Easy',
        topic: 'Fundamentals',
        story: 'Pass the SQL Guild Trial to unlock Intermediate queries.',
        question: 'Which SQL keyword removes duplicate rows from a SELECT result set?',
        codeBlock: 'SELECT ___ language FROM questions;',
        options: ['UNIQUE', 'DISTINCT', 'ONLY', 'SINGLE'],
        correctIndex: 1,
        explanation: 'SELECT DISTINCT eliminates duplicate rows in the query output.',
        hint: 'It starts with D.',
        source: 'seed',
        status: 'published',
    },
    {
        type: 'MCQ',
        language: 'SQL',
        tier: 'Intermediate',
        difficulty: 'Medium',
        topic: 'Subqueries & Indexing',
        story: 'Slonik asks how databases speed up lookups.',
        question: 'What is the primary trade-off of adding multiple B-tree indexes to a heavily written SQL table?',
        codeBlock: 'CREATE INDEX idx_players_xp ON players(xp);',
        options: [
            'SELECT queries become slower',
            'INSERT, UPDATE, and DELETE operations become slower due to index maintenance',
            'Primary keys stop working',
            'Rows are automatically deleted',
        ],
        correctIndex: 1,
        explanation: 'Indexes accelerate reads/lookups, but every write (INSERT/UPDATE/DELETE) must also update the index structures.',
        hint: 'Think about what happens to indexes whenever rows change.',
        source: 'seed',
        status: 'published',
    },

    // ================= CODE CHALLENGES =================
    {
        type: 'CodeChallenge',
        language: 'Python',
        tier: 'Basic',
        difficulty: 'Easy',
        topic: 'Data Structures',
        story: 'At the Trial of Live Execution, Blinka asks you to forge a Python function that totals even numbers.',
        question: 'Write a function sum_even(nums) that takes a list of integers nums and returns the sum of all even integers in the list.',
        starterCode: 'def sum_even(nums):\n    # Return the sum of all even integers in nums\n    pass\n',
        functionName: 'sum_even',
        testCases: [
            {
                input: [[1, 2, 3, 4, 5, 6]],
                expected: 12,
                description: 'Mixed positive integers [1..6]',
                isHidden: false,
            },
            {
                input: [[1, 3, 5]],
                expected: 0,
                description: 'No even numbers present',
                isHidden: false,
            },
            {
                input: [[]],
                expected: 0,
                description: 'Empty list returns 0',
                isHidden: true,
            },
            {
                input: [[-4, -1, 0, 2]],
                expected: -2,
                description: 'Negative even numbers and zero',
                isHidden: true,
            },
        ],
        timeLimitMs: 2000,
        explanation: 'Iterate over nums (or use sum(n for n in nums if n % 2 == 0)) to add only elements divisible by 2.',
        hint: 'Use the modulo operator n % 2 == 0 inside a loop or generator expression.',
        source: 'seed',
        status: 'published',
    },
    {
        type: 'CodeChallenge',
        language: 'JavaScript/TypeScript',
        tier: 'Basic',
        difficulty: 'Easy',
        topic: 'Fundamentals',
        story: 'The Mirror Gatekeeper speaks in backwards sentences—reverse the word order to unlock the portal.',
        question: 'Write a function reverseWords(str) that reverses the order of space-separated words in str.',
        starterCode: 'function reverseWords(str) {\n  // Reverse the order of words separated by single spaces\n  \n}\n',
        functionName: 'reverseWords',
        testCases: [
            {
                input: ['hello world'],
                expected: 'world hello',
                description: 'Two words',
                isHidden: false,
            },
            {
                input: ['code quest rpg'],
                expected: 'rpg quest code',
                description: 'Three words',
                isHidden: false,
            },
            {
                input: ['single'],
                expected: 'single',
                description: 'Single word unchanged',
                isHidden: true,
            },
            {
                input: ['alpha beta gamma delta'],
                expected: 'delta gamma beta alpha',
                description: 'Four words reversed',
                isHidden: true,
            },
        ],
        timeLimitMs: 2000,
        explanation: 'Split the string on spaces with str.trim().split(/\\s+/), call .reverse(), and join back with " ".',
        hint: 'Combine String.prototype.split, Array.prototype.reverse, and Array.prototype.join.',
        source: 'seed',
        status: 'published',
    },
];

async function seedNPCs() {
    const validImages = INITIAL_NPCS.map((n) => n.image);
    await NPC.deleteMany({ image: { $nin: validImages } });

    let upserted = 0;
    for (const npc of INITIAL_NPCS) {
        const { id: _id, ...npcDoc } = npc;
        await NPC.findOneAndUpdate(
            { language: npc.language },
            { $set: npcDoc },
            { upsert: true, new: true }
        );
        upserted += 1;
    }
    return { upserted };
}

async function seedQuestions({ includeExpanded = !process.argv.includes('--initial-only') } = {}) {
    await ensureQuestionTextIndex();

    let inserted = 0;
    let skipped = 0;
    const errors = [];

    for (const q of INITIAL_QUESTIONS) {
        const result = await checkAndInsertQuestion(q, { skipAISecondary: true });
        if (result.inserted) {
            inserted += 1;
        } else {
            skipped += 1;
            if (!String(result.reason || '').toLowerCase().includes('duplicate')) {
                errors.push({ language: q.language, type: q.type, reason: result.reason });
            }
        }
    }

    let expanded = null;
    if (includeExpanded) {
        expanded = await seedExpandedQuestions();
        inserted += expanded.inserted;
        skipped += expanded.skipped;
        errors.push(...expanded.errors);
    }

    return {
        total: INITIAL_QUESTIONS.length + (expanded ? expanded.total : 0),
        initialTotal: INITIAL_QUESTIONS.length,
        inserted,
        skipped,
        errors,
        ...(expanded ? { expanded } : {}),
    };
}

async function runSeed(argv = process.argv.slice(2)) {
    const npcsOnly = argv.includes('--npcs-only');
    const questionsOnly = argv.includes('--questions-only');
    const seedNpcsFlag = argv.includes('--seed-npcs');
    const initialOnly = argv.includes('--initial-only');
    const skipCommunity = argv.includes('--skip-community');

    const shouldSeedNpcs = seedNpcsFlag || !questionsOnly;
    const shouldSeedQuestions = !npcsOnly;
    const shouldSeedCommunity = !npcsOnly && !questionsOnly && !skipCommunity;

    const summary = {};
    if (shouldSeedNpcs) {
        summary.npcs = await seedNPCs();
    }
    if (shouldSeedQuestions) {
        summary.questions = await seedQuestions({ includeExpanded: !initialOnly });
    }
    if (shouldSeedCommunity) {
        summary.community = await seedCommunity();
    }
    return summary;
}

async function main() {
    if (!process.env.MONGO_URI) {
        console.error('MONGO_URI is required');
        process.exit(1);
    }

    await mongoose.connect(process.env.MONGO_URI);
    try {
        const summary = await runSeed();
        console.log('[seedInitialQuestions]', JSON.stringify(summary));
    } finally {
        await mongoose.disconnect();
    }
}

if (require.main === module) {
    require('dotenv').config();
    main().catch((err) => {
        console.error('[seedInitialQuestions] failed:', err);
        process.exit(1);
    });
}

module.exports = {
    INITIAL_NPCS,
    INITIAL_QUESTIONS,
    EXPANDED_QUESTIONS,
    seedNPCs,
    seedQuestions,
    seedExpandedQuestions,
    seedCommunity,
    runSeed,
};
