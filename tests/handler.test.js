import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { handler } from "../netlify/functions/describe-image.js";

const realFetch = globalThis.fetch;
let calls;

const ok = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) });
const fail = (status) => ({ ok: false, status, json: async () => ({}), text: async () => "boom" });
const gemini = (t) => ok({ candidates: [{ content: { parts: [{ text: t }] } }] });
const groq = (t) => ok({ choices: [{ message: { content: t } }] });

// plan maps a host keyword to a response (or a function returning one)
function mockFetch(plan) {
  globalThis.fetch = async (url, init) => {
    const host = url.includes("groq") ? "groq" : "gemini";
    calls.push({ host, url, init, body: JSON.parse(init.body) });
    const r = plan[host];
    return typeof r === "function" ? r() : r;
  };
}

const post = (body) => handler({ httpMethod: "POST", body: JSON.stringify({ image: "QUJD", ...body }) });

beforeEach(() => {
  calls = [];
  process.env.GROQ_API_KEY = "gk";
  process.env.GEMINI_API_KEY = "mk";
});
afterEach(() => { globalThis.fetch = realFetch; });

test("English describe goes to Groq with an OpenAI-style image message", async () => {
  mockFetch({ groq: groq("A door on the left."), gemini: gemini("unused") });
  const res = await post({ mode: "describe", lang: "en" });
  const out = JSON.parse(res.body);
  assert.equal(res.statusCode, 200);
  assert.deepEqual([out.text, out.provider], ["A door on the left.", "groq"]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].init.headers.Authorization, "Bearer gk");
  const part = calls[0].body.messages[0].content[1];
  assert.match(part.image_url.url, /^data:image\/jpeg;base64,QUJD$/);
});

test("Medicine and Hindi go to Gemini first", async () => {
  mockFetch({ groq: groq("unused"), gemini: gemini("Paracetamol 500 mg.") });
  assert.equal(JSON.parse((await post({ mode: "medicine" })).body).provider, "gemini");
  assert.equal(JSON.parse((await post({ mode: "read", lang: "hi" })).body).provider, "gemini");
  assert.equal(calls[0].init.headers["x-goog-api-key"], "mk");
});

test("falls back to Gemini when Groq errors", async () => {
  mockFetch({ groq: fail(429), gemini: gemini("Backup answer.") });
  const out = JSON.parse((await post({ mode: "describe" })).body);
  assert.deepEqual([out.text, out.provider], ["Backup answer.", "gemini"]);
  assert.deepEqual(calls.map((c) => c.host), ["groq", "gemini"]);
});

test("falls back to Groq when Gemini errors, and when a provider returns empty text", async () => {
  mockFetch({ groq: groq("Groq saved it."), gemini: fail(500) });
  assert.equal(JSON.parse((await post({ mode: "medicine" })).body).provider, "groq");
  mockFetch({ groq: groq("From Groq."), gemini: ok({}) });
  assert.equal(JSON.parse((await post({ mode: "currency" })).body).provider, "groq");
});

test("returns 502 when both providers fail", async () => {
  mockFetch({ groq: fail(500), gemini: fail(400) });
  assert.equal((await post({ mode: "describe" })).statusCode, 502);
});

test("works with a single key and reports a clear error with none", async () => {
  delete process.env.GROQ_API_KEY;
  mockFetch({ gemini: gemini("Only Gemini.") });
  assert.equal(JSON.parse((await post({ mode: "describe" })).body).provider, "gemini");
  delete process.env.GEMINI_API_KEY;
  assert.equal((await post({ mode: "describe" })).statusCode, 500);
});

test("validation errors never reach a provider", async () => {
  mockFetch({ groq: groq("x"), gemini: gemini("x") });
  assert.equal((await post({ mode: "ask" })).statusCode, 400);
  assert.equal((await handler({ httpMethod: "GET" })).statusCode, 405);
  assert.equal(calls.length, 0);
});

test("a slow first provider is cut off so the backup can still answer within the 8 second budget", async () => {
  const seen = [];
  globalThis.fetch = async (url, init) => {
    const host = url.includes("groq") ? "groq" : "gemini";
    seen.push(host);
    if (host === "groq") {
      // Hang until the function aborts us.
      return new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" }))));
    }
    return gemini("Backup in time.");
  };
  const t0 = Date.now();
  const out = JSON.parse((await post({ mode: "describe" })).body);
  const elapsed = Date.now() - t0;
  assert.equal(out.provider, "gemini");
  assert.deepEqual(seen, ["groq", "gemini"]);
  assert.ok(elapsed >= 4500 && elapsed < 6500, `groq should be cut near 5s, took ${elapsed}ms`);
});
