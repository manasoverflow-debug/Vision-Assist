// Typing speed test, ported from the Streamlit version.
// Modes: normal, speed focus (counts every typed character),
// word-by-word voice, and speed focus with word-by-word voice.

import { speak, stopSpeaking, setRate } from "../speech.js";
import { attachKeyEcho } from "./keyEcho.js";
import { saveScore, progressSummary } from "../utils/storage.js";

const PASSAGES = [
  "Technology has changed the way people learn, work, communicate, and solve problems.",
  "With the right tools, information can be organized and shared quickly.",
  "Learning to type accurately is an important computer skill.",
  "Regular practice can improve speed, confidence, concentration, and productivity.",
  "Artificial intelligence can help people analyze information and recognize useful patterns.",
  "Modern software allows people to solve complex problems more efficiently.",
  "Good communication requires patience, attention, and clear expression.",
  "Listening carefully can help people understand different ideas and perspectives.",
  "Every successful project begins with a clear goal and a practical plan.",
  "Breaking a large task into smaller steps makes it easier to complete.",
  "Computers are powerful tools for education, creativity, and research.",
  "Students can use technology to write programs, create presentations, and explore ideas.",
  "Accessibility makes technology easier to use for everyone.",
  "Screen readers, speech output, and keyboard navigation can remove barriers.",
  "Practice is one of the most effective ways to improve a skill.",
  "Small improvements made consistently can produce significant results over time.",
  "The internet provides access to an enormous amount of information.",
  "Important information should always be checked against trustworthy sources.",
  "Modern factories use sensors and software to monitor machines and production.",
  "Data can help engineers identify problems before they become serious.",
  "Data analysis helps organizations understand what is happening in their systems.",
  "Good analysis combines accurate data, appropriate methods, and careful interpretation.",
  "Programming teaches people to break complex problems into logical steps.",
  "A well-designed program is easier to understand, test, maintain, and improve.",
  "Time management can make difficult tasks feel more manageable.",
  "Setting priorities can improve focus when several tasks need attention.",
  "Reading regularly can strengthen vocabulary and comprehension.",
  "It also exposes people to different ideas, writing styles, and experiences.",
  "Problem solving involves identifying a problem and evaluating possible solutions.",
  "Good decisions are easier when people understand their choices and consequences.",
];

const LINES_FOR = { 30: 4, 60: 8, 120: 15 };
const MIN_SECONDS_TO_SAVE = 5; // ignore accidental instant finishes

const $ = (id) => document.getElementById(id);
const el = {
  panel: $("ttPanel"), setup: $("ttSetup"), mode: $("ttMode"),
  duration: $("ttDuration"), rate: $("ttRate"), start: $("ttStart"),
  test: $("ttTest"), passage: $("ttPassage"), input: $("ttInput"),
  live: $("ttLive"), finish: $("ttFinish"),
  results: $("ttResults"), summary: $("ttSummary"), again: $("ttAgain"),
};

let session = null;
let timer = null;
let detachEcho = null;

function pickPassage(duration) {
  const pool = [...PASSAGES];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, LINES_FOR[duration]).join("\n");
}

// Exact start and end position of every word in the passage.
function buildWords(passage) {
  return [...passage.matchAll(/\S+/g)].map((m) => ({
    word: m[0],
    start: m.index,
    end: m.index + m[0].length,
  }));
}

function speakWord(index) {
  if (index <= session.spoken || index >= session.words.length) return;
  session.spoken = index;
  speak(session.words[index].word, { interrupt: true });
}

// Speak the next word when the typist is within 3 letters of the end
// of the current word.
function updateWordSpeech() {
  const typed = el.input.value.length;
  const { words } = session;

  let active = words.length - 1;
  for (let i = 0; i < words.length; i++) {
    if (typed <= words[i].end) { active = i; break; }
  }

  const cur = words[active];
  const trigger = Math.max(cur.start + 1, cur.end - 3);
  if (typed >= trigger && active + 1 < words.length && session.spoken <= active) {
    speakWord(active + 1);
  }
}

function elapsedSeconds() {
  return Math.min((performance.now() - session.startedAt) / 1000, session.duration);
}

function calculate(elapsed) {
  const typed = el.input.value;
  const { passage, speedFocus } = session;

  let correct = 0;
  const n = Math.min(typed.length, passage.length);
  for (let i = 0; i < n; i++) if (typed[i] === passage[i]) correct++;

  const incorrect = n - correct + Math.max(typed.length - passage.length, 0);
  const checked = correct + incorrect;
  const accuracy = checked ? (correct / checked) * 100 : 100;

  // Speed focus counts every typed character; other modes count correct ones.
  const chars = speedFocus ? typed.length : correct;
  const minutes = Math.max(elapsed, 0.1) / 60;
  const wpm = chars / 5 / minutes;

  const typedWords = typed.trim() ? typed.trim().split(/\s+/) : [];
  const passageWords = passage.replace(/\n/g, " ").trim().split(/\s+/);
  let correctWords = 0;
  typedWords.forEach((w, i) => { if (w === passageWords[i]) correctWords++; });

  return {
    wpm: Math.round(wpm),
    accuracy: Math.round(accuracy * 10) / 10,
    correct, incorrect, correctWords,
    seconds: Math.floor(elapsed),
  };
}

function tick() {
  const elapsed = elapsedSeconds();
  const r = calculate(elapsed);
  el.live.textContent =
    `${Math.floor(elapsed)}s of ${session.duration}s | ${r.wpm} WPM | ${r.accuracy}% accuracy`;
  if (elapsed >= session.duration) finish();
}

function finish() {
  if (!session || session.done) return;
  session.done = true;
  clearInterval(timer);
  stopSpeaking();
  detachEcho?.();
  el.input.disabled = true;

  const elapsed = elapsedSeconds();
  const r = calculate(elapsed);

  // Save to score history and check for a personal best.
  let isNewBest = false;
  if (elapsed >= MIN_SECONDS_TO_SAVE && el.input.value.length > 0) {
    ({ isNewBest } = saveScore({
      wpm: r.wpm,
      accuracy: r.accuracy,
      mode: el.mode.value,
      duration: session.duration,
    }));
  }

  const text =
    `${r.wpm} words per minute. ${r.accuracy} percent accuracy. ` +
    `${r.correctWords} correct words. ${r.incorrect} wrong characters.` +
    (isNewBest ? " New personal best!" : "");

  el.summary.textContent = text;
  el.test.hidden = true;
  el.results.hidden = false;
  speak(`Test finished. ${text} Press P to hear your progress.`, { interrupt: true });
  el.again.focus();
}

function startTest() {
  const mode = el.mode.value;
  const duration = Number(el.duration.value);
  const passage = pickPassage(duration);

  session = {
    duration,
    passage,
    words: buildWords(passage),
    speech: mode.includes("word"),
    speedFocus: mode.startsWith("speed"),
    spoken: -1,
    startedAt: performance.now(),
    done: false,
  };

  el.setup.hidden = true;
  el.results.hidden = true;
  el.test.hidden = false;
  el.passage.textContent = passage;
  el.input.value = "";
  el.input.disabled = false;
  el.input.focus();

  // Error beep only. Letter speech stays off so it never talks over the words.
  detachEcho?.();
  detachEcho = attachKeyEcho(el.input, {
    speakKeys: false,
    getExpectedChar: (pos) => session.passage[pos],
  });

  if (session.speech) {
    session.spoken = 0;
    speak(`Start. ${session.words[0].word}`, { interrupt: true });
  } else {
    speak("Start typing.", { interrupt: true });
  }

  clearInterval(timer);
  timer = setInterval(tick, 100);
}

export function openTypingTest() {
  clearInterval(timer);
  detachEcho?.();
  session = null;
  el.panel.hidden = false;
  el.setup.hidden = false;
  el.test.hidden = true;
  el.results.hidden = true;
  el.mode.focus();
  speak(
    "Typing speed test. Choose a mode and a duration, then press start. Press P to hear your progress.",
    { interrupt: true }
  );
}

export function closeTypingTest() {
  clearInterval(timer);
  detachEcho?.();
  stopSpeaking();
  session = null;
  if (el.panel) el.panel.hidden = true;
}

el.start?.addEventListener("click", startTest);
el.finish?.addEventListener("click", finish);
el.again?.addEventListener("click", openTypingTest);
el.rate?.addEventListener("input", () => setRate(el.rate.value));
el.input?.addEventListener("input", () => {
  if (!session || session.done) return;
  if (session.speech) updateWordSpeech();
  if (el.input.value.length >= session.passage.length) finish();
});

// P = hear saved progress. Works on the setup and results screens, never while typing.
document.addEventListener("keydown", (e) => {
  if (e.key.toLowerCase() !== "p" || e.ctrlKey || e.metaKey || e.altKey) return;
  if (!el.panel || el.panel.hidden) return;
  if (document.activeElement === el.input) return;
  speak(progressSummary(), { interrupt: true });
});
