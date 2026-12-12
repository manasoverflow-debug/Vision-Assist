// Speech helpers built on the browser's Web Speech API (free, no API key).
// Voice recognition works best in Chrome.

const synth = window.speechSynthesis;
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;

const settings = { rate: 1.2, lang: "en-IN" };

export function setRate(rate) {
  settings.rate = Number(rate);
}

export function setLang(lang) {
  settings.lang = lang; // default language, e.g. "en-IN", "hi-IN", "kn-IN"
}

// Find an installed voice for a language tag. Exact match first (kn-IN),
// then same language (kn). Returns null if the device has none.
function findVoice(lang) {
  const voices = synth?.getVoices() || [];
  const norm = (s) => s.toLowerCase().replace("_", "-");
  const want = norm(lang);
  const base = want.split("-")[0];
  return (
    voices.find((v) => norm(v.lang) === want) ||
    voices.find((v) => norm(v.lang).split("-")[0] === base) ||
    null
  );
}

// True if this device can speak the language (so you can warn the user if not).
export function hasVoice(lang) {
  return Boolean(findVoice(lang));
}

// Long text is spoken sentence by sentence; Chrome can cut off long utterances.
function chunk(text) {
  if (text.length < 200) return [text];
  return text.match(/[^.!?।\n]+[.!?।]?/g)?.map((s) => s.trim()).filter(Boolean) || [text];
}

// interrupt = true cuts off anything being spoken (best for key echo).
// lang overrides the default language for this call only.
export function speak(text, { interrupt = false, rate = settings.rate, lang = settings.lang } = {}) {
  if (!synth || !text) return Promise.resolve();
  if (interrupt) synth.cancel();

  const voice = findVoice(lang);
  const parts = chunk(text);

  return new Promise((resolve) => {
    parts.forEach((part, i) => {
      const utter = new SpeechSynthesisUtterance(part);
      utter.rate = rate;
      utter.lang = voice ? voice.lang : lang;
      if (voice) utter.voice = voice;
      if (i === parts.length - 1) {
        utter.onend = resolve;
        utter.onerror = resolve;
      }
      synth.speak(utter);
    });
  });
}

export function stopSpeaking() {
  if (synth) synth.cancel();
}

export function recognitionSupported() {
  return Boolean(Recognition);
}

// Listens once and resolves with the spoken text ("" if nothing heard).
export function listenOnce({ lang = settings.lang, timeoutMs = 8000 } = {}) {
  return new Promise((resolve) => {
    if (!Recognition) return resolve("");

    const rec = new Recognition();
    // Never leave the user waiting in silence if the browser stalls.
    const guard = setTimeout(() => { try { rec.stop(); } catch {} }, timeoutMs);
    rec.lang = lang;
    rec.interimResults = false;
    rec.maxAlternatives = 1;

    let heard = "";
    rec.onresult = (e) => { heard = e.results[0][0].transcript; };
    rec.onerror = () => { clearTimeout(guard); resolve(""); };
    rec.onend = () => { clearTimeout(guard); resolve(heard.toLowerCase().trim()); };

    try { rec.start(); } catch { clearTimeout(guard); resolve(""); }
  });
}
