// Saves typing-test scores in the browser (localStorage). No server needed.
const KEY = "visionAssist.scores.v1";
const MAX_SAVED = 100;

function readAll() {
  try {
    return JSON.parse(localStorage.getItem(KEY)) || [];
  } catch {
    return [];
  }
}

export function getScores() {
  return readAll();
}

export function getBestWpm() {
  const scores = readAll();
  return scores.length ? Math.max(...scores.map((s) => s.wpm)) : 0;
}

// Call when a test ends: saveScore({ wpm, accuracy, mode, duration })
// Returns { isNewBest, previousBest } so the app can announce it.
export function saveScore({ wpm, accuracy, mode, duration }) {
  const scores = readAll();
  const previousBest = scores.length ? Math.max(...scores.map((s) => s.wpm)) : 0;
  scores.push({ wpm, accuracy, mode, duration, date: new Date().toISOString() });
  try {
    localStorage.setItem(KEY, JSON.stringify(scores.slice(-MAX_SAVED)));
  } catch {
    // Storage full or blocked; the test still works, just not saved.
  }
  return { isNewBest: scores.length > 1 && wpm > previousBest, previousBest };
}

// A sentence to speak aloud about the user's progress.
export function progressSummary() {
  const scores = readAll();
  if (!scores.length) return "You have no saved tests yet.";
  const last = scores[scores.length - 1];
  const best = Math.max(...scores.map((s) => s.wpm));
  const avg = Math.round(scores.reduce((a, s) => a + s.wpm, 0) / scores.length);
  return (
    `You have taken ${scores.length} ${scores.length === 1 ? "test" : "tests"}. ` +
    `Your best is ${best} words per minute. Your average is ${avg}. ` +
    `Your last test was ${last.wpm} words per minute at ${last.accuracy} percent accuracy.`
  );
}

export function clearScores() {
  try { localStorage.removeItem(KEY); } catch {}
}
