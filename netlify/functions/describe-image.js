// Netlify Function: POST /.netlify/functions/describe-image
// Body: { image: "<base64, no data: prefix>", mimeType: "image/jpeg", lang: "en" | "kn" | "hi",
//         mode: "read" | "describe" | "ask" | "currency" | "medicine" | "product" | "walk",
//         question?: string (ask mode), previous?: string (walk mode) }
// Returns: { text: "...", provider: "groq" | "gemini" }
//
// Two AI providers work together. See chooseProviders() in lib.js for the routing rules.
import { LANG_NAMES, PROMPTS, validate, extractText, extractGroqText, chooseProviders } from "./lib.js";

const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-2.5-flash";
const GROQ_MODEL = process.env.GROQ_MODEL || "qwen/qwen3.8-27b";
// Netlify's free plan stops functions after about 10 seconds, so one 8 second budget is shared by both providers.
// When a backup exists, the first provider gets at most FIRST_SHARE_MS so the backup still has time to answer.
const BUDGET_MS = 8_000;
const FIRST_SHARE_MS = 5_000;
const MIN_USEFUL_MS = 1_200;

const json = (statusCode, body) => ({
  statusCode,
  headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  body: JSON.stringify(body),
});

class ProviderError extends Error {
  constructor(provider, status, detail) {
    super(`${provider} failed (${status})`);
    this.provider = provider;
    this.status = status;
    this.detail = detail;
  }
}

async function post(url, headers, body, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { method: "POST", signal: ctrl.signal, headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
  } finally {
    clearTimeout(timer);
  }
}

const PROVIDERS = {
  async gemini({ prompt, image, mimeType, timeoutMs }) {
    const res = await post(
      `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`,
      { "x-goog-api-key": process.env.GEMINI_API_KEY },
      {
        contents: [{ parts: [{ text: prompt }, { inline_data: { mime_type: mimeType, data: image } }] }],
        generationConfig: { temperature: 0.2, maxOutputTokens: 600 },
      },
      timeoutMs
    );
    if (!res.ok) throw new ProviderError("gemini", res.status, await res.text());
    return extractText(await res.json());
  },

  async groq({ prompt, image, mimeType, timeoutMs }) {
    // Groq exposes an OpenAI-compatible chat completions API.
    const res = await post(
      "https://api.groq.com/openai/v1/chat/completions",
      { Authorization: `Bearer ${process.env.GROQ_API_KEY}` },
      {
        model: GROQ_MODEL,
        temperature: 0.2,
        max_completion_tokens: 800,
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: prompt },
              { type: "image_url", image_url: { url: `data:${mimeType};base64,${image}` } },
            ],
          },
        ],
      },
      timeoutMs
    );
    if (!res.ok) throw new ProviderError("groq", res.status, await res.text());
    return extractGroqText(await res.json());
  },
};

const TRANSIENT = new Set([429, 500, 503]);

// Try one provider within its time slice, with one quick retry on a transient error if time allows.
async function attempt(name, args, deadline, isLast) {
  const slice = () => {
    const left = deadline - Date.now();
    return isLast ? left : Math.min(left, FIRST_SHARE_MS);
  };
  try {
    return await PROVIDERS[name]({ ...args, timeoutMs: slice() });
  } catch (err) {
    const transient = err.name === "AbortError" || TRANSIENT.has(err.status);
    if (isLast && transient && slice() > MIN_USEFUL_MS + 600) {
      await new Promise((r) => setTimeout(r, 600));
      return PROVIDERS[name]({ ...args, timeoutMs: slice() });
    }
    throw err;
  }
}

export const handler = async (event) => {
  if (event.httpMethod !== "POST") return json(405, { error: "Use POST" });

  let payload;
  try {
    payload = JSON.parse(event.body || "{}");
  } catch {
    return json(400, { error: "Invalid JSON" });
  }

  const checked = validate(payload);
  if (!checked.ok) return json(checked.status, { error: checked.error });
  const { image, mimeType, mode, lang, question, previous } = checked.value;

  const order = chooseProviders({ mode, lang }, process.env);
  if (!order.length) return json(500, { error: "Server needs GROQ_API_KEY or GEMINI_API_KEY" });

  const args = { prompt: PROMPTS[mode]({ lang: LANG_NAMES[lang], question, previous }), image, mimeType };
  const deadline = Date.now() + BUDGET_MS;
  let timedOut = false;

  for (let i = 0; i < order.length; i++) {
    const name = order[i];
    if (deadline - Date.now() < MIN_USEFUL_MS) { timedOut = true; break; }
    try {
      const text = await attempt(name, args, deadline, i === order.length - 1);
      if (text) return json(200, { text, provider: name });
      console.error(`${name} returned no text, trying next provider`);
    } catch (err) {
      timedOut ||= err?.name === "AbortError";
      console.error(`${name} error`, err.status || "", err.detail || err.message);
    }
  }

  return json(timedOut ? 504 : 502, { error: timedOut ? "The vision service took too long" : "Vision service error" });
};
