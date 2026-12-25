const axios = require('axios');

const SUPPORTED_PROVIDERS = ['gemini', 'groq', 'together', 'openai', 'anthropic'];

const DEFAULT_MODELS = {
    gemini: 'gemini-3.5-flash-lite',
    groq: 'llama-3.3-70b-versatile',
    together: 'meta-llama/Llama-3.3-70B-Instruct-Turbo',
    openai: 'gpt-4o-mini',
    anthropic: 'claude-3-5-haiku-latest',
};

const OPENAI_COMPATIBLE_ENDPOINTS = {
    openai: 'https://api.openai.com/v1/chat/completions',
    groq: 'https://api.groq.com/openai/v1/chat/completions',
    together: 'https://api.together.xyz/v1/chat/completions',
};

const ANTHROPIC_ENDPOINT = 'https://api.anthropic.com/v1/messages';

function isAIConfigured() {
    return Boolean(process.env.AI_API_KEY && String(process.env.AI_API_KEY).trim());
}

function getAIConfig() {
    const rawProvider = String(process.env.AI_PROVIDER || 'gemini').trim().toLowerCase();
    const provider = SUPPORTED_PROVIDERS.includes(rawProvider) ? rawProvider : 'gemini';
    const rawModel = process.env.AI_MODEL && String(process.env.AI_MODEL).trim();
    const model = rawModel || DEFAULT_MODELS[provider];
    return { provider, model };
}

function stripMarkdownFences(rawText) {
    if (typeof rawText !== 'string') return '';
    let cleaned = rawText.trim();

    const fencedMatch = cleaned.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
    if (fencedMatch) {
        cleaned = fencedMatch[1].trim();
    } else {
        cleaned = cleaned
            .replace(/^```(?:json)?\s*/i, '')
            .replace(/\s*```$/i, '')
            .trim();
    }

    return cleaned;
}

function parseJSONSafely(rawText) {
    if (typeof rawText !== 'string' || !rawText.trim()) return null;

    // 1. Check any fenced code block anywhere in rawText (e.g., wrapped in prose)
    const fenceRe = /```(?:json)?\s*([\s\S]*?)\s*```/gi;
    let fenceMatch;
    while ((fenceMatch = fenceRe.exec(rawText)) !== null) {
        const inner = fenceMatch[1].trim();
        if (!inner) continue;
        try {
            return JSON.parse(inner);
        } catch (_err) {
            // Try next fenced block or fallback below
        }
    }

    const cleaned = stripMarkdownFences(rawText);
    if (!cleaned) return null;

    try {
        return JSON.parse(cleaned);
    } catch (_err) {
        // Attempt to extract the first JSON array or object if wrapped in prose
        const firstBracket = cleaned.indexOf('[');
        const firstBrace = cleaned.indexOf('{');
        let start = -1;
        let end = -1;

        if (firstBracket !== -1 && (firstBrace === -1 || firstBracket < firstBrace)) {
            start = firstBracket;
            end = cleaned.lastIndexOf(']');
        } else if (firstBrace !== -1) {
            start = firstBrace;
            end = cleaned.lastIndexOf('}');
        }

        if (start !== -1 && end > start) {
            try {
                return JSON.parse(cleaned.slice(start, end + 1));
            } catch (_innerErr) {
                return null;
            }
        }
        return null;
    }
}

function isRetryableError(err) {
    if (!err) return false;
    const status = err.response && err.response.status;
    if (status === 429 || (status >= 500 && status < 600)) {
        return true;
    }
    const code = err.code;
    return code === 'ECONNRESET' || code === 'ETIMEDOUT' || code === 'ECONNABORTED';
}

function extractProviderError(err) {
    const status = err?.response?.status ?? null;
    const data = err?.response?.data;
    const message =
        data?.error?.message ||
        (typeof data?.error === 'string' ? data.error : null) ||
        data?.message ||
        err?.message ||
        'AI request failed';
    return {
        status,
        message: String(message),
    };
}

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

async function requestProvider({ provider, model, apiKey, systemPrompt, userPrompt, temperature, timeoutMs }) {
    if (provider === 'gemini') {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
        const payload = {
            contents: [{ role: 'user', parts: [{ text: String(userPrompt || '') }] }],
            generationConfig: {
                temperature,
                maxOutputTokens: 8192,
                responseMimeType: 'application/json',
            },
        };
        if (systemPrompt) {
            payload.systemInstruction = { parts: [{ text: String(systemPrompt) }] };
        }

        const response = await axios.post(url, payload, {
            timeout: timeoutMs,
            headers: {
                'Content-Type': 'application/json',
                'x-goog-api-key': apiKey,
            },
        });

        const parts = response?.data?.candidates?.[0]?.content?.parts;
        if (!Array.isArray(parts)) return '';
        return parts
            .filter((p) => p && !p.thought)
            .map((p) => p.text || '')
            .join('');
    }

    if (provider === 'anthropic') {
        const payload = {
            model,
            max_tokens: 4096,
            temperature,
            messages: [{ role: 'user', content: String(userPrompt || '') }],
        };
        if (systemPrompt) {
            payload.system = String(systemPrompt);
        }

        const response = await axios.post(ANTHROPIC_ENDPOINT, payload, {
            timeout: timeoutMs,
            headers: {
                'Content-Type': 'application/json',
                'x-api-key': apiKey,
                'anthropic-version': '2023-06-01',
            },
        });

        const content = response?.data?.content;
        if (!Array.isArray(content)) return '';
        return content
            .filter((block) => block && block.type === 'text')
            .map((block) => block.text || '')
            .join('');
    }

    const endpoint = OPENAI_COMPATIBLE_ENDPOINTS[provider];
    const messages = [];
    if (systemPrompt) {
        messages.push({ role: 'system', content: String(systemPrompt) });
    }
    messages.push({ role: 'user', content: String(userPrompt || '') });

    const response = await axios.post(
        endpoint,
        {
            model,
            temperature,
            max_tokens: 4096,
            messages,
        },
        {
            timeout: timeoutMs,
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${apiKey}`,
            },
        }
    );

    return response?.data?.choices?.[0]?.message?.content || '';
}

async function generateStructuredJSONDetailed({
    systemPrompt,
    userPrompt,
    temperature = 0.4,
    timeoutMs = 15000,
} = {}) {
    const { provider, model } = getAIConfig();

    if (!isAIConfigured()) {
        return {
            data: null,
            error: 'AI_API_KEY not configured',
            status: null,
            provider,
            model,
        };
    }

    const apiKey = String(process.env.AI_API_KEY).trim();
    const maxRetries = 2;

    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
        try {
            const rawText = await requestProvider({
                provider,
                model,
                apiKey,
                systemPrompt,
                userPrompt,
                temperature,
                timeoutMs,
            });
            const parsed = parseJSONSafely(rawText);
            if (parsed === null) {
                const parseErr = 'AI provider returned invalid or unparseable JSON';
                console.warn(`[aiClient] ${provider}/${model} parse error: ${parseErr}`);
                return {
                    data: null,
                    error: parseErr,
                    status: 200,
                    provider,
                    model,
                };
            }
            return {
                data: parsed,
                error: null,
                status: 200,
                provider,
                model,
            };
        } catch (err) {
            if (attempt < maxRetries && isRetryableError(err)) {
                const backoffMs = 400 * Math.pow(2, attempt);
                await sleep(backoffMs);
                continue;
            }
            const { status, message } = extractProviderError(err);
            console.warn(
                `[aiClient] ${provider}/${model} request failed${status ? ` (HTTP ${status})` : ''}: ${message}`
            );
            return {
                data: null,
                error: message,
                status,
                provider,
                model,
            };
        }
    }

    return {
        data: null,
        error: 'AI request failed after retries',
        status: null,
        provider,
        model,
    };
}

async function generateStructuredJSON(options = {}) {
    const result = await generateStructuredJSONDetailed(options);
    return result.data;
}

module.exports = {
    SUPPORTED_PROVIDERS,
    DEFAULT_MODELS,
    isAIConfigured,
    getAIConfig,
    generateStructuredJSON,
    generateStructuredJSONDetailed,
    stripMarkdownFences,
    parseJSONSafely,
};
