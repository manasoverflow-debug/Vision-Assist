// Camera assistant: camera + Gemini via a Netlify function.
//
// Keys:  R read text      D describe scene     Q ask a follow-up question about the last picture
//        C currency       M medicine label     P product (veg / non-veg, ingredients)
//        W walk mode on/off (speaks only what changes)
//        L language       Space repeat         Esc back to the menu
import { speak, hasVoice, listenOnce, recognitionSupported, stopSpeaking } from "../speech.js";

const ENDPOINT = "/.netlify/functions/describe-image";
const LANGS = [
  { code: "en", name: "English", tag: "en-IN" },
  { code: "kn", name: "Kannada", tag: "kn-IN" },
  { code: "hi", name: "Hindi", tag: "hi-IN" },
];
const MAX_SIDE = 1024; // small upload = fast + under Netlify's body limit
const WALK_INTERVAL_MS = 7000;
const REQUEST_TIMEOUT_MS = 12000; // just above the server's 8 second budget
const NO_CHANGE = /^\W*no\s*change\W*$/i;

const WORKING = {
  read: "Reading, please hold steady.",
  describe: "Looking, please hold steady.",
  currency: "Checking the money, please hold it flat and steady.",
  medicine: "Reading the medicine label, please hold steady.",
  product: "Checking the product, please hold steady.",
  ask: "Let me look.",
};

let section = null;
let video = null;
let stream = null;
let busy = false;
let lastResult = "";
let lastImage = null; // the picture follow-up questions refer to
let langIndex = 0;
let onExit = null;
let walking = false;
let walkTimer = null;
let walkLast = "";

// Menu prompts stay in English; only the AI's result uses the chosen language.
const say = (text, localized = false) =>
  speak(text, localized ? { interrupt: true, lang: activeLang().tag } : { interrupt: true });

function getSection() {
  let el = document.getElementById("vision-panel");
  if (!el) {
    el = document.createElement("section");
    el.id = "vision-panel";
    el.setAttribute("aria-label", "Camera assistant");
    el.tabIndex = -1;
    (document.getElementById("workspace") || document.body).appendChild(el);
  }
  return el;
}

export async function openVisionReader({ onExit: exit } = {}) {
  closeVisionReader();
  onExit = exit || null;
  section = getSection();
  section.hidden = false;
  section.innerHTML = `
    <h2>Camera assistant</h2>
    <video id="vr-video" autoplay playsinline muted aria-hidden="true"></video>
    <p id="vr-status" role="status">Starting camera</p>
    <p id="vr-result" aria-live="polite"></p>
    <form id="vr-ask" class="ask" autocomplete="off">
      <label for="vr-q">Ask about the last picture (or press Q and speak)</label>
      <div class="ask-row">
        <input id="vr-q" type="text" maxlength="300" placeholder="For example: what colour is the shirt?">
        <button type="submit">Ask</button>
      </div>
    </form>
    <p class="keys">R read · D describe · Q ask · C currency · M medicine · P product · W walk mode · L language · Space repeat · Esc menu</p>`;
  video = section.querySelector("#vr-video");
  section.querySelector("#vr-ask").addEventListener("submit", (e) => {
    e.preventDefault();
    const input = section.querySelector("#vr-q");
    const q = input.value.trim();
    if (q) { input.value = ""; askQuestion(q); }
  });

  // Move focus off any button so Space/Enter don't re-trigger it.
  document.activeElement?.blur();
  section.focus();

  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" } },
      audio: false,
    });
    video.srcObject = stream;
    await video.play();
  } catch {
    setStatus("Camera not available");
    speak("I could not open the camera. Please allow camera access and try again.");
    return;
  }

  setStatus("Ready");
  speak(
    "Camera assistant. R reads text. D describes the scene. Q asks a question about the last picture. " +
      "C checks money, M reads a medicine label, P checks a product. W starts walking mode. " +
      "L changes language. Escape goes back."
  );
  window.addEventListener("keydown", onKey);
}

export function closeVisionReader() {
  window.removeEventListener("keydown", onKey);
  stopWalk(false);
  if (stream) stream.getTracks().forEach((t) => t.stop());
  stream = null;
  busy = false;
  lastImage = null;
  if (section) {
    section.hidden = true;
    section.innerHTML = "";
  }
}

function onKey(e) {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  // Let people type a question without triggering shortcuts.
  if (document.activeElement?.tagName === "INPUT") {
    if (e.key === "Escape") { document.activeElement.blur(); section?.focus(); }
    return;
  }
  const k = e.key.toLowerCase();
  const modes = { r: "read", d: "describe", c: "currency", m: "medicine", p: "product" };

  if (modes[k]) { e.preventDefault(); stopWalk(false); analyze(modes[k]); }
  else if (k === "q") { e.preventDefault(); stopWalk(false); voiceQuestion(); }
  else if (k === "w") { e.preventDefault(); walking ? stopWalk(true) : startWalk(); }
  else if (k === " " || k === "enter") { e.preventDefault(); if (lastResult) say(lastResult, true); }
  else if (k === "l") { e.preventDefault(); cycleLanguage(); }
  else if (k === "escape") { e.preventDefault(); closeVisionReader(); stopSpeaking(); onExit?.(); }
}

// Falls back to English when the device can't speak the chosen language.
function activeLang() {
  const l = LANGS[langIndex];
  return hasVoice(l.tag) ? l : LANGS[0];
}

function cycleLanguage() {
  langIndex = (langIndex + 1) % LANGS.length;
  const { name, tag } = LANGS[langIndex];
  if (hasVoice(tag)) say(`Language set to ${name}`);
  else say(`Language set to ${name}, but this device has no ${name} voice, so results will stay in English.`);
}

function setStatus(msg) {
  const el = section?.querySelector("#vr-status");
  if (el) el.textContent = msg;
}

function showResult(text) {
  lastResult = text;
  const out = section?.querySelector("#vr-result");
  if (out) out.textContent = text;
}

function captureFrame() {
  const w = video?.videoWidth, h = video?.videoHeight;
  if (!w || !h) return null;
  const scale = Math.min(1, MAX_SIDE / Math.max(w, h));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  canvas.getContext("2d").drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.8).split(",")[1];
}

// One place that talks to the server, with a timeout and friendly errors.
async function callServer(body) {
  if (!navigator.onLine) throw Object.assign(new Error("offline"), { offline: true });
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(ENDPOINT, {
      method: "POST",
      signal: ctrl.signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mimeType: "image/jpeg", lang: activeLang().code, ...body }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data.text || "";
  } finally {
    clearTimeout(timer);
  }
}

function explainError(err) {
  if (err?.offline) return "You are offline. The camera assistant needs the internet. Typing tools still work.";
  if (err?.name === "AbortError") return "That took too long. Please try again.";
  return "Sorry, I could not analyze that. Check your internet and try again.";
}

async function analyze(mode, { image = captureFrame(), question } = {}) {
  if (busy) return;
  if (!image) { say("The camera is not ready yet."); return; }

  busy = true;
  setStatus("Working");
  say(WORKING[mode] || "One moment.");

  try {
    const text = await callServer({ image, mode, question });
    lastImage = image;
    showResult(text);
    setStatus("Done");
    say(text, true);
  } catch (err) {
    console.error(err);
    setStatus("Error");
    say(explainError(err));
  } finally {
    busy = false;
  }
}

// ---- Follow-up questions -------------------------------------------------

async function voiceQuestion() {
  if (busy) return;
  if (!recognitionSupported()) {
    say("Voice questions need Chrome. Type your question in the box instead.");
    section?.querySelector("#vr-q")?.focus();
    return;
  }
  await say(lastImage ? "Ask your question about the last picture." : "Point the camera, then ask your question.");
  setStatus("Listening");
  const heard = await listenOnce({ lang: LANGS[langIndex].tag });
  if (!heard) { setStatus("Ready"); say("I did not catch that. Press Q to try again."); return; }
  askQuestion(heard);
}

function askQuestion(question) {
  // Use the picture the user just heard about; if there is none yet, use what the camera sees now.
  analyze("ask", { image: lastImage || captureFrame(), question });
}

// ---- Walk mode -----------------------------------------------------------

function startWalk() {
  if (!video?.videoWidth) { say("The camera is not ready yet."); return; }
  walking = true;
  walkLast = "";
  setStatus("Walking mode on");
  say("Walking mode on. I will only speak when something changes. Hold the phone steady and facing ahead. Press W to stop.")
    .then(() => { if (walking) scheduleWalk(500); });
}

function stopWalk(announce) {
  const was = walking;
  walking = false;
  clearTimeout(walkTimer);
  walkTimer = null;
  if (was && announce) { setStatus("Walking mode off"); say("Walking mode off."); }
}

function scheduleWalk(delay = WALK_INTERVAL_MS) {
  clearTimeout(walkTimer);
  if (walking) walkTimer = setTimeout(walkTick, delay);
}

async function walkTick() {
  if (!walking) return;
  if (busy) return scheduleWalk(1500);

  const image = captureFrame();
  if (!image) return scheduleWalk();

  busy = true;
  try {
    const text = await callServer({ image, mode: "walk", previous: walkLast });
    if (!walking) return;
    if (text && !NO_CHANGE.test(text)) {
      walkLast = text;
      lastImage = image;
      showResult(text);
      await speak(text, { interrupt: false, lang: activeLang().tag });
    }
  } catch (err) {
    console.error(err);
    if (walking) {
      stopWalk(false);
      setStatus("Walking mode stopped");
      say(err?.offline ? "You are offline, so I stopped walking mode." : "I lost the connection, so I stopped walking mode.");
      return;
    }
  } finally {
    busy = false;
  }
  scheduleWalk();
}
