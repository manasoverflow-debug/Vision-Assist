// Letter-by-letter feedback for a text field.
// Works inside this page only (a browser page cannot hear keys in other apps).

import { speak } from "../speech.js";

let audioCtx;

// Short low beep used as an error cue.
function beep() {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.frequency.value = 220;
    gain.gain.value = 0.2;
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + 0.15);
  } catch {
    // Audio not available; stay silent.
  }
}

function lastWord(text) {
  const words = text.trimEnd().split(/\s+/);
  return words[words.length - 1] || "";
}

function describeKey(key) {
  if (key.length === 1 && key !== " ") {
    if (key >= "A" && key <= "Z") return `capital ${key}`;
    return key;
  }
  return null;
}

// getExpectedChar (optional): function(position) => the character the user
// should type next. Plug the typing test in here to get an error cue.
export function attachKeyEcho(field, { getExpectedChar, speakKeys = true } = {}) {
  function onKeyDown(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    const pos = field.selectionStart;
    const before = field.value.slice(0, pos);

    // Beep-only mode (used by the typing test, which speaks words itself).
    if (!speakKeys) {
      if (getExpectedChar && e.key.length === 1) {
        const expected = getExpectedChar(pos);
        if (expected !== undefined && expected !== e.key) beep();
      }
      return;
    }

    switch (e.key) {
      case "Backspace": {
        const removed = before.slice(-1);
        speak(removed ? `deleted ${removed}` : "nothing to delete", { interrupt: true });
        return;
      }
      case " ":
        speak(lastWord(before) || "space", { interrupt: true });
        return;
      case "Enter":
        speak("new line", { interrupt: true });
        return;
      default: {
        const spoken = describeKey(e.key);
        if (!spoken) return;

        if (getExpectedChar) {
          const expected = getExpectedChar(pos);
          if (expected !== undefined && expected !== e.key) beep();
        }
        speak(spoken, { interrupt: true });
      }
    }
  }

  field.addEventListener("keydown", onKeyDown);
  return () => field.removeEventListener("keydown", onKeyDown);
}
