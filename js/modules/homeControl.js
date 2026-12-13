// Home control: simulated by default, optional ESP32 relay board.
// Keys:  L = light   F = fan   D = door lock   A = hear all status
//        Space = voice command ("turn on the light", "lock the door", "status")
//        Esc = back to menu
import { speak, listenOnce, recognitionSupported } from "../speech.js";

// Leave empty for simulated mode. For a real ESP32 on your Wi-Fi, set e.g.
// "http://192.168.1.50" and have it answer GET /light/on, /light/off, /fan/on, /door/lock ...
// Note: an https Netlify page cannot call http:// devices (mixed content),
// so use the ESP32 with the page opened from localhost or the ESP32 itself.
const ESP32_URL = "";

const DEVICES = {
  light: { label: "Light", key: "l", words: ["light", "lights", "lamp"], on: "on", off: "off", onText: "on", offText: "off" },
  fan:   { label: "Fan",   key: "f", words: ["fan"],                     on: "on", off: "off", onText: "on", offText: "off" },
  door:  { label: "Door",  key: "d", words: ["door", "lock"],            on: "lock", off: "unlock", onText: "locked", offText: "unlocked" },
};

const state = { light: false, fan: false, door: true };

let section = null;
let onExit = null;
let listening = false;

const say = (text) => speak(text, { interrupt: true });

function getSection() {
  let el = document.getElementById("home-panel");
  if (!el) {
    el = document.createElement("section");
    el.id = "home-panel";
    el.setAttribute("aria-label", "Home control");
    el.tabIndex = -1;
    (document.getElementById("workspace") || document.body).appendChild(el);
  }
  return el;
}

export function openHomeControl({ onExit: exit } = {}) {
  closeHomeControl();
  onExit = exit || null;
  section = getSection();
  section.hidden = false;
  render();
  document.activeElement?.blur();
  section.focus();
  say(
    "Home control. Press L for light, F for fan, D for door. Press A to hear everything, " +
      "or press Space and say a command. Escape goes back."
  );
  window.addEventListener("keydown", onKey);
}

export function closeHomeControl() {
  window.removeEventListener("keydown", onKey);
  listening = false;
  if (section) {
    section.hidden = true;
    section.innerHTML = "";
  }
}

function describe(name) {
  const d = DEVICES[name];
  return `${d.label} is ${state[name] ? d.onText : d.offText}`;
}

function render() {
  if (!section) return;
  section.innerHTML =
    `<h2>Home control${ESP32_URL ? "" : " (simulated)"}</h2>` +
    Object.entries(DEVICES)
      .map(
        ([name, d]) =>
          `<button type="button" tabindex="-1" data-device="${name}" aria-pressed="${state[name]}">` +
          `${d.label}: ${state[name] ? d.onText : d.offText} (press ${d.key.toUpperCase()})</button>`
      )
      .join("") +
    `<p>A: status. Space: voice command. Escape: menu.</p>`;
  section.querySelectorAll("[data-device]").forEach((b) =>
    b.addEventListener("click", () => toggle(b.dataset.device))
  );
}

async function apply(name, value) {
  state[name] = value;
  render();
  const d = DEVICES[name];
  if (ESP32_URL) {
    try {
      await fetch(`${ESP32_URL}/${name}/${value ? d.on : d.off}`, { mode: "no-cors" });
    } catch {
      say("I could not reach the controller.");
      return;
    }
  }
  say(describe(name));
}

function toggle(name) {
  apply(name, !state[name]);
}

function allStatus() {
  say(Object.keys(DEVICES).map(describe).join(". "));
}

// Turns a sentence like "turn off the fan" into an action. Returns a message to speak.
function handleCommand(heard) {
  const text = heard.toLowerCase();
  if (/\b(status|everything|all)\b/.test(text)) { allStatus(); return; }

  const name = Object.keys(DEVICES).find((n) =>
    DEVICES[n].words.some((w) => new RegExp(`\\b${w}\\b`).test(text))
  );
  if (!name) {
    say(heard ? `I heard ${heard}. Try saying turn on the light.` : "I did not hear anything.");
    return;
  }

  // "unlock" must be checked before "lock".
  if (/\b(off|stop|unlock|open)\b/.test(text)) apply(name, false);
  else if (/\b(on|start|lock|close)\b/.test(text)) apply(name, true);
  else toggle(name);
}

async function listenForCommand() {
  if (listening) return;
  if (!recognitionSupported()) {
    say("Voice commands need Chrome. Use L, F or D instead.");
    return;
  }
  listening = true;
  await say("Listening.");
  const heard = await listenOnce();
  listening = false;
  if (section && !section.hidden) handleCommand(heard);
}

function onKey(e) {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const k = e.key.toLowerCase();
  const name = Object.keys(DEVICES).find((n) => DEVICES[n].key === k);
  if (name) { e.preventDefault(); toggle(name); }
  else if (k === "a") { e.preventDefault(); allStatus(); }
  else if (k === " " || k === "enter") { e.preventDefault(); listenForCommand(); }
  else if (k === "escape") { e.preventDefault(); closeHomeControl(); onExit?.(); }
}
