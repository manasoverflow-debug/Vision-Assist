import { speak, setRate, listenOnce, recognitionSupported } from "./speech.js";
import { attachKeyEcho } from "./modules/keyEcho.js";
import { openTypingTest, closeTypingTest } from "./modules/typingTest.js";
import { openVisionReader, closeVisionReader } from "./modules/visionReader.js";
import { openHomeControl, closeHomeControl } from "./modules/homeControl.js";
import { openEmergency, closeEmergency, triggerSOS } from "./modules/emergency.js";

const startBtn = document.getElementById("start");
const panel = document.getElementById("panel");
const panelTitle = document.getElementById("panel-title");
const editor = document.getElementById("editor");
const rate = document.getElementById("rate");
const statusEl = document.getElementById("status");

let detachEcho = null;
let current = null; // name of the open module, or null at the menu

function say(text, opts) {
  statusEl.textContent = text;
  return speak(text, opts);
}

// Close whatever is open before opening another module.
function closeAll() {
  closeTypingTest();
  closeVisionReader();
  closeHomeControl();
  closeEmergency();
  detachEcho?.();
  detachEcho = null;
  panel.hidden = true;
  current = null;
}

function backToMenu() {
  closeAll();
  startBtn.focus();
  say("Back at the menu. Press Enter to give a voice command, or press 1 to 5.");
}

// A short welcome on the first interaction (browsers only allow speech after a user action).
let welcomed = false;
function welcome(e) {
  if (welcomed) return;
  welcomed = true;
  // Never talk over a deliberate action: shortcuts, Enter/Space, or a click on a control.
  if (e.type === "keydown" && /^([1-5]|e|h|enter| |escape)$/i.test(e.key)) return;
  if (e.type === "pointerdown" && e.target.closest?.("button, a, input, textarea, select")) return;
  say("Welcome to Vision Assist. Press Enter to give a voice command, press 1 to 5 to choose a tool, press E for emergency help, or press H for help.");
}
document.addEventListener("keydown", welcome, { once: true });
document.addEventListener("pointerdown", welcome, { once: true });

// Each module gets a name, spoken keywords, and an open() function.
const modules = {
  keyEcho: {
    title: "Typing echo",
    keywords: ["typing echo", "key echo", "echo", "type"],
    open() {
      closeAll();
      panel.hidden = false;
      panelTitle.textContent = "Typing echo";
      editor.value = "";
      editor.focus();
      detachEcho = attachKeyEcho(editor);
      say("Typing echo is on. Start typing.");
    },
  },
  typingTest: {
    title: "Typing speed test",
    keywords: ["typing test", "speed test", "test"],
    open() {
      closeAll();
      statusEl.textContent = "";
      openTypingTest();
    },
  },
  visionReader: {
    title: "Camera reader",
    keywords: ["read", "camera", "see", "vision"],
    open() {
      closeAll();
      statusEl.textContent = "Camera reader";
      openVisionReader({ onExit: backToMenu });
    },
  },
  homeControl: {
    title: "Home control",
    keywords: ["home", "light", "lights", "control"],
    open() {
      closeAll();
      statusEl.textContent = "Home control";
      openHomeControl({ onExit: backToMenu });
    },
  },
};

modules.emergency = {
  title: "Emergency",
  keywords: ["emergency", "sos", "help me", "i need help"],
  onVoice: triggerSOS, // saying "emergency" acts immediately instead of opening settings
  open() {
    closeAll();
    statusEl.textContent = "Emergency";
    openEmergency({ onExit: backToMenu });
  },
};

const order = ["keyEcho", "typingTest", "visionReader", "homeControl", "emergency"];

const HELP = {
  menu: "Menu help. Press 1 for typing echo, 2 for typing test, 3 for the AI camera assistant, 4 for home control, 5 for emergency settings. " +
    "Press E at any time for emergency help. Or press Enter and say a command.",
  keyEcho: "Typing echo. Every key you press is spoken. Backspace tells you what was deleted. Escape returns to the menu.",
  typingTest: "Typing test. Choose a mode and duration, then press Start. Press P to hear your progress. Escape returns to the menu.",
  visionReader: "Camera assistant. R reads text. D describes the scene. Q asks a question about the last picture. C checks money. M reads a medicine label. P checks a product. W starts or stops walking mode. L changes language. Space repeats. Escape returns to the menu.",
  emergency: "Emergency settings. Enter a contact name and number, then save. Press E from anywhere to send an SOS. Press C to call your contact. Escape returns to the menu.",
  homeControl: "Home control. L toggles the light, F the fan, D the door lock. A reads all status. Space for a voice command. Escape returns to the menu.",
};

function openModule(name) {
  if (!modules[name]) return;
  modules[name].open();
  current = name;
}

function matchCommand(heard) {
  const text = heard.toLowerCase();
  // Longer phrases first so "typing test" wins over "type".
  // Whole-word match so "see" doesn't fire inside other words.
  const entries = Object.entries(modules).flatMap(([name, m]) =>
    m.keywords.map((k) => [k, name])
  );
  entries.sort((a, b) => b[0].length - a[0].length);
  const hit = entries.find(([k]) => new RegExp(`\\b${k}\\b`).test(text));
  return hit ? hit[1] : null;
}

async function voiceLoop() {
  if (!recognitionSupported()) {
    await say("Voice commands need Chrome. Use number keys 1 to 5 instead.");
    return;
  }
  await say("Listening. Say typing echo, typing test, camera, home, or emergency.");
  const heard = await listenOnce();
  statusEl.textContent = heard ? `Heard: ${heard}` : "";
  const name = matchCommand(heard);
  if (name) {
    if (modules[name].onVoice) modules[name].onVoice();
    else openModule(name);
  }
  else await say(heard ? `I heard ${heard}. Try again, or press H for help.` : "I did not hear anything. Press Enter to try again.");
}

// Browsers only allow speech after a user action, so start on click or Enter.
startBtn.addEventListener("click", voiceLoop);

document.querySelectorAll("[data-module]").forEach((btn) =>
  btn.addEventListener("click", () => openModule(btn.dataset.module))
);

// Global keys. Escape leaves the typing modules (camera and home handle their own Escape).
document.addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;

  if (e.key === "Escape" && (current === "keyEcho" || current === "typingTest")) {
    e.preventDefault();
    backToMenu();
    return;
  }

  // Number keys and H must never fire while the user is typing.
  if (["TEXTAREA", "INPUT", "SELECT"].includes(document.activeElement?.tagName)) return;

  if (e.key.toLowerCase() === "e") {
    e.preventDefault();
    triggerSOS();
    return;
  }

  if (e.key.toLowerCase() === "h") {
    e.preventDefault();
    say(HELP[current || "menu"], { interrupt: true });
    return;
  }

  const idx = Number(e.key) - 1;
  if (idx >= 0 && idx < order.length) openModule(order[idx]);
});

rate.addEventListener("input", () => setRate(rate.value));
setRate(rate.value);

startBtn.focus();

// Installable and fast to reload: caches the app shell. AI features still need the internet.
if ("serviceWorker" in navigator && location.protocol !== "file:") {
  window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
}
