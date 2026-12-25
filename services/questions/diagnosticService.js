const mongoose = require('mongoose');
const PlayerQuestionState = require('../../models/PlayerQuestionState');
const BlogPost = require('../../models/BlogPost');
const { isAIConfigured, generateStructuredJSON } = require('../ai/aiClient');
const { SUPPORTED_LANGUAGES, TOPICS_BY_LANGUAGE } = require('../../utils/ranks');

function getIsoWeekKey(date = new Date()) {
    const raw = date instanceof Date ? date : new Date(date);
    const valid = Number.isNaN(raw.getTime()) ? new Date() : raw;
    const d = new Date(Date.UTC(valid.getUTCFullYear(), valid.getUTCMonth(), valid.getUTCDate()));
    const dayNum = d.getUTCDay() || 7;
    d.setUTCDate(d.getUTCDate() + 4 - dayNum);
    const isoYear = d.getUTCFullYear();
    const yearStart = new Date(Date.UTC(isoYear, 0, 1));
    const weekNo = Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
    return `${isoYear}-W${String(weekNo).padStart(2, '0')}`;
}

function escapeRegex(value) {
    return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildNodeLink(language, topic) {
    return `/play/${encodeURIComponent(language)}?topic=${encodeURIComponent(topic)}`;
}

async function findBlogsForTopic(language, topic) {
    try {
        const topicRegex = new RegExp(escapeRegex(topic), 'i');
        const matched = await BlogPost.find({
            status: 'published',
            language,
            topic: { $regex: topicRegex },
        })
            .sort({ upvoteCount: -1, createdAt: -1 })
            .limit(2)
            .select('title slug language topic summary')
            .lean();

        const results = Array.isArray(matched) ? [...matched] : [];
        if (results.length < 2) {
            const excludeIds = results.map((b) => b._id).filter(Boolean);
            const fallbackQuery = {
                status: 'published',
                language,
                ...(excludeIds.length > 0 ? { _id: { $nin: excludeIds } } : {}),
            };
            const fallback = await BlogPost.find(fallbackQuery)
                .sort({ upvoteCount: -1, createdAt: -1 })
                .limit(2 - results.length)
                .select('title slug language topic summary')
                .lean();
            if (Array.isArray(fallback)) {
                results.push(...fallback);
            }
        }

        return results.map((b) => ({
            _id: b._id,
            title: b.title,
            slug: b.slug,
            language: b.language,
            topic: b.topic || topic,
            summary: b.summary || '',
            url: `/blogs/${encodeURIComponent(b.slug)}`,
            forTopic: `${language} · ${topic}`,
        }));
    } catch (_err) {
        return [];
    }
}

async function buildStarterRecommendations(player) {
    const preferredLang =
        player &&
        player.progress &&
        SUPPORTED_LANGUAGES.includes(player.progress.language)
            ? player.progress.language
            : 'Python';
    const topics = TOPICS_BY_LANGUAGE[preferredLang] || ['Fundamentals'];
    const recommendedNodes = topics.slice(0, 2).map((topic) => ({
        language: preferredLang,
        topic,
        label: `${preferredLang}: ${topic}`,
        url: buildNodeLink(preferredLang, topic),
    }));

    const recommendedBlogs = await findBlogsForTopic(preferredLang, topics[0] || 'Fundamentals');
    return { recommendedNodes, recommendedBlogs };
}

async function getOrGenerateWeeklyDiagnostic(
    userId,
    player,
    { forceRefresh = false } = {}
) {
    const currentWeekKey = getIsoWeekKey();
    if (
        !forceRefresh &&
        player &&
        player.weeklyDiagnostic &&
        player.weeklyDiagnostic.weekKey === currentWeekKey
    ) {
        return player.weeklyDiagnostic;
    }

    const targetUserId = userId || (player && player.userId);
    let states = [];
    if (targetUserId) {
        states = await PlayerQuestionState.find({
            userId: targetUserId,
            $or: [{ failCount: { $gt: 0 } }, { status: { $in: ['failed', 'learning'] } }],
        })
            .populate('questionId', 'language topic type tier status')
            .lean();
    }

    const topicBuckets = new Map();
    let totalTrackedFailures = 0;

    for (const state of Array.isArray(states) ? states : []) {
        if (!state || !state.questionId || typeof state.questionId !== 'object') {
            continue;
        }
        const q = state.questionId;
        if (q.status && q.status !== 'published') {
            continue;
        }
        const language = q.language || state.language;
        if (!language) continue;
        const topic = q.topic || 'Fundamentals';
        const failCount =
            typeof state.failCount === 'number' && Number.isFinite(state.failCount)
                ? Math.max(0, state.failCount)
                : 0;
        const statusWeight = state.status === 'failed' ? 2 : 1;
        const score = failCount * 2 + statusWeight;
        totalTrackedFailures += failCount;

        const key = `${language}::${topic}`;
        let bucket = topicBuckets.get(key);
        if (!bucket) {
            bucket = {
                language,
                topic,
                score: 0,
                failCount: 0,
                questionCount: 0,
                tiers: new Set(),
                types: new Set(),
            };
            topicBuckets.set(key, bucket);
        }
        bucket.score += score;
        bucket.failCount += failCount;
        bucket.questionCount += 1;
        if (q && q.tier) bucket.tiers.add(q.tier);
        if (q && q.type) bucket.types.add(q.type);
    }

    const weakTopics = Array.from(topicBuckets.values())
        .sort(
            (a, b) =>
                b.score - a.score ||
                b.failCount - a.failCount ||
                b.questionCount - a.questionCount
        )
        .slice(0, 3)
        .map((entry) => ({
            language: entry.language,
            topic: entry.topic,
            score: entry.score,
            failCount: entry.failCount,
            questionCount: entry.questionCount,
            tiers: Array.from(entry.tiers),
            types: Array.from(entry.types),
            nodeLink: buildNodeLink(entry.language, entry.topic),
        }));

    let recommendedBlogs = [];
    let recommendedNodes = [];
    let summary;

    if (weakTopics.length === 0) {
        const starter = await buildStarterRecommendations(player);
        recommendedNodes = starter.recommendedNodes;
        recommendedBlogs = starter.recommendedBlogs;
        summary =
            'All caught up! You have no unresolved weak topics this week. Keep your streak alive with a fresh skill tree challenge.';
    } else {
        recommendedNodes = weakTopics.map((wt) => ({
            language: wt.language,
            topic: wt.topic,
            label: `${wt.language}: ${wt.topic}`,
            url: wt.nodeLink,
        }));
        const blogGroups = await Promise.all(
            weakTopics.map((wt) => findBlogsForTopic(wt.language, wt.topic))
        );
        const seenBlogKeys = new Set();
        for (const blogs of blogGroups) {
            for (const blog of blogs) {
                const blogKey = blog.slug || (blog._id ? String(blog._id) : blog.title);
                if (!seenBlogKeys.has(blogKey)) {
                    seenBlogKeys.add(blogKey);
                    recommendedBlogs.push(blog);
                }
            }
        }

        const top = weakTopics[0];
        const topicSummary = weakTopics
            .map((wt) => `${wt.language} (${wt.topic})`)
            .join(', ');
        summary = `Focus this week on ${topicSummary}. Top priority: ${top.language} · ${top.topic} (weight ${top.score}, ${top.failCount} failed attempts across ${top.questionCount} challenge${top.questionCount === 1 ? '' : 's'}).`;
    }

    let aiCoachingTip = null;
    if (isAIConfigured()) {
        try {
            const aiResult = await generateStructuredJSON({
                systemPrompt:
                    'You are a concise coding tutor. Return JSON only: {"aiCoachingTip": "..."} with 1-2 actionable study tips.',
                userPrompt: JSON.stringify({
                    weekKey: currentWeekKey,
                    totalTrackedFailures,
                    weakTopics: weakTopics.map((w) => ({
                        language: w.language,
                        topic: w.topic,
                        score: w.score,
                        failCount: w.failCount,
                        types: w.types,
                    })),
                }),
                temperature: 0.4,
                timeoutMs: 6000,
                maxRetries: 0,
            });

            if (aiResult) {
                const rawTip =
                    aiResult.aiCoachingTip || aiResult.coachingTip || aiResult.tip;
                if (typeof rawTip === 'string' && rawTip.trim()) {
                    aiCoachingTip = rawTip.trim();
                }
            }
        } catch (_err) {
            aiCoachingTip = null;
        }
    }

    const diagnostic = {
        weekKey: currentWeekKey,
        generatedAt: new Date(),
        summary,
        aiCoachingTip,
        weakTopics,
        recommendedBlogs,
        recommendedNodes,
        totalTrackedFailures,
    };

    if (player && typeof player === 'object') {
        player.weeklyDiagnostic = diagnostic;
        if (typeof player.markModified === 'function') {
            player.markModified('weeklyDiagnostic');
        }
        if (mongoose.connection.readyState === 1 && typeof player.save === 'function') {
            try {
                await player.save();
            } catch (_err) {
                // Non-fatal: still return generated diagnostic
            }
        }
    }

    return diagnostic;
}

module.exports = {
    getIsoWeekKey,
    getOrGenerateWeeklyDiagnostic,
};
