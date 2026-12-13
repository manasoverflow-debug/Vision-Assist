// Emergency and location.
//
// E (from anywhere, when not typing) = speak where you are and open a pre-filled SOS text
// to your saved contact. C inside this panel = call the contact. Esc = back to the menu.
//
// Honest limits: a web page cannot silently send an SMS, so the message opens in the phone's
// messaging app already written, and the user presses send. India's emergency number is 112.
import { speak } from "../speech.js";

const KEY = "visionAssist.emergencyContact";
const EMERGENCY_NUMBER = "112";

let section = null;
let onExit = null;

const say = (text) => speak(text, { interrupt: true });

export function loadContact() {
  try {
    const c = JSON.parse(localStorage.getItem(KEY) || "null");
    return c && typeof c.number === "string" ? c : null;
  } catch {
    return null;
  }
}

function saveContact(contact) {
  try { localStorage.setItem(KEY, JSON.stringify(contact)); return true; } catch { return false; }
}

// Keeps only characters that can appear in a phone number.
export function cleanNumber(raw) {
  return String(raw || "").replace(/[^\d+]/g, "").replace(/(?!^)\+/g, "");
}

export function buildSosMessage(coords) {
  const where = coords
    ? `My location: https://maps.google.com/?q=${coords.latitude.toFixed(6)},${coords.longitude.toFixed(6)}`
    : "I could not get my location.";
  return `I need help. ${where}`;
}

function smsLink(number, body) {
  const sep = /iPhone|iPad|iPod/i.test(navigator.userAgent) ? "&" : "?";
  return `sms:${number}${sep}body=${encodeURIComponent(body)}`;
}

function getPosition() {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (p) => resolve(p.coords),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 30000 }
    );
  });
}

// Callable from anywhere via the E key or the voice command "emergency".
export async function triggerSOS() {
  const contact = loadContact();
  await say("Emergency. Getting your location.");
  const coords = await getPosition();

  if (coords) {
    const metres = Math.round(coords.accuracy || 0);
    await speak(
      `Your location is latitude ${coords.latitude.toFixed(4)}, longitude ${coords.longitude.toFixed(4)}, ` +
        `accurate to about ${metres} metres.`,
      { interrupt: false }
    );
  } else {
    await speak("I could not get your location. Please allow location access.", { interrupt: false });
  }

  if (contact?.number) {
    await speak(`Opening a message to ${contact.name || "your contact"}. Press send. To call for help, dial ${EMERGENCY_NUMBER}.`, { interrupt: false });
    window.location.href = smsLink(contact.number, buildSosMessage(coords));
  } else {
    await speak(
      `No emergency contact is saved. Press 5 to add one. To call for help now, dial ${EMERGENCY_NUMBER}.`,
      { interrupt: false }
    );
  }
}

function getSection() {
  let el = document.getElementById("emergency-panel");
  if (!el) {
    el = document.createElement("section");
    el.id = "emergency-panel";
    el.setAttribute("aria-label", "Emergency contact");
    el.tabIndex = -1;
    (document.getElementById("workspace") || document.body).appendChild(el);
  }
  return el;
}

export function openEmergency({ onExit: exit } = {}) {
  closeEmergency();
  onExit = exit || null;
  section = getSection();
  section.hidden = false;
  const c = loadContact();
  section.innerHTML = `
    <h2>Emergency</h2>
    <p>Press <kbd>E</kbd> from anywhere to hear where you are and open an SOS message to your contact. In an emergency dial <strong>${EMERGENCY_NUMBER}</strong>.</p>
    <form id="em-form" autocomplete="off">
      <label for="em-name">Contact name</label>
      <input id="em-name" type="text" maxlength="40" value="${(c?.name || "").replace(/"/g, "&quot;")}">
      <label for="em-number">Contact phone number</label>
      <input id="em-number" type="tel" inputmode="tel" maxlength="20" value="${c?.number || ""}" placeholder="+91 98765 43210">
      <button type="submit">Save contact</button>
    </form>
    <button type="button" id="em-test">Test SOS now (press E)</button>
    <button type="button" id="em-call" ${c?.number ? "" : "disabled"}>Call contact (press C)</button>
    <p class="keys">Escape: back to menu</p>`;

  section.querySelector("#em-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const number = cleanNumber(section.querySelector("#em-number").value);
    const name = section.querySelector("#em-name").value.trim();
    if (number.replace("+", "").length < 7) {
      say("That phone number looks too short. Please check it.");
      return;
    }
    const ok = saveContact({ name, number });
    section.querySelector("#em-call").disabled = false;
    say(ok ? `Saved ${name || "contact"}. Press E any time to send an SOS.` : "I could not save the contact on this device.");
  });
  section.querySelector("#em-test").addEventListener("click", triggerSOS);
  section.querySelector("#em-call").addEventListener("click", callContact);

  document.activeElement?.blur();
  section.querySelector("#em-name").focus();
  say(
    c?.number
      ? `Emergency settings. Your contact is ${c.name || "saved"}. Press E from anywhere to send an SOS. Press C to call.`
      : "Emergency settings. Enter a contact name and phone number, then press Save."
  );
  window.addEventListener("keydown", onKey);
}

export function closeEmergency() {
  window.removeEventListener("keydown", onKey);
  if (section) {
    section.hidden = true;
    section.innerHTML = "";
  }
}

function callContact() {
  const c = loadContact();
  if (!c?.number) { say("No contact saved yet."); return; }
  say(`Calling ${c.name || "your contact"}.`).then(() => { window.location.href = `tel:${c.number}`; });
}

function onKey(e) {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === "Escape") {
    e.preventDefault();
    closeEmergency();
    onExit?.();
    return;
  }
  if (["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)) return;
  if (e.key.toLowerCase() === "c") { e.preventDefault(); callContact(); }
}
