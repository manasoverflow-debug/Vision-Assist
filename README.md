# Vision Assist

**A voice-first AI assistant that lets blind and low-vision people read, see, type and control their home, with no screen and no mouse.**

> According to the WHO, at least 2.2 billion people worldwide have a near or distance vision impairment. Most assistive tools are expensive, single-purpose, or need a dedicated device. Vision Assist runs in any Chrome browser, costs nothing to the user, and speaks three languages.

## What it does

| # | Tool | What it gives the user |
|---|------|------------------------|
| 1 | **Typing echo** | Every key is spoken. Backspace announces what was deleted; Space repeats the word just typed. |
| 2 | **Typing speed coach** | Four modes, word-by-word voice guidance, error beeps, WPM and accuracy, spoken personal bests saved on the device. |
| 3 | **AI camera assistant** | Point the camera and use one key per task, answered aloud in **English, Kannada or Hindi** (see below). |
| 4 | **Home control** | Light, fan and door lock by key or voice ("turn off the fan"). A **simulation** today; the control layer is hardware-ready (see Roadmap). |
| 5 | **Emergency** | Press **E** anywhere: it speaks your location and opens a ready-written SOS text to your saved contact. Also one-key call. |

### Camera assistant keys

| Key | Does |
|-----|------|
| **R** | Read all visible text in order |
| **D** | Describe the scene, hazards first |
| **Q** | Ask a follow-up about the last picture, by voice or typed ("what colour is the shirt?", "is the door open?") |
| **C** | Count Indian rupee notes and coins and give the total |
| **M** | Read a medicine label: name, strength, directions, expiry, warnings (never gives medical advice) |
| **P** | Check a product: name, vegetarian or non-vegetarian mark, ingredients, allergens, expiry |
| **W** | **Walking mode**: checks the scene every few seconds and speaks *only what changed* ("Stairs ahead, two metres on your left") |
| **L** | Cycle language |

Everything is reachable by voice commands, number keys, or single-letter shortcuts. Press **H** anywhere to hear context-aware help. The app is installable on a phone (Add to Home Screen).

## Architecture

```mermaid
flowchart LR
  U[User: voice and keyboard] --> B[Browser app<br/>ES modules, no framework]
  B -->|Web Speech API| S[Speech in and out]
  B -->|frame, max 1024px JPEG, plus question or previous note| F[Netlify Function<br/>validation, timeout, retry, 7 prompt modes]
  F -->|keys stay server side| R{Smart router}
  R -->|fast everyday tasks| Q[Groq vision model]
  R -->|medicine, money, Kannada, Hindi| G[Gemini 2.5 Flash]
  Q -.->|automatic backup| G
  G -.->|automatic backup| Q
  Q --> F
  G --> F
  F --> B
  B -.->|planned, one config line| E[ESP32 relay board<br/>light, fan, door]
  B --> L[(localStorage<br/>scores, SOS contact)]
  B -->|SMS link prefilled| M[Phone messaging app]
```

**Design decisions**

- **Zero dependencies, zero build step.** Fast load, easy to audit, works on low-end devices.
- **Two AI providers, one smart router.** Groq handles the fast everyday tasks (reading, describing, questions, products, walking mode). Gemini goes first for safety-critical tasks (medicine, currency) and for Kannada and Hindi. If either fails or returns nothing, the other answers automatically, so a rate limit or outage doesn't end the demo. Which provider goes first is configurable with environment variables, and works with just one key too.
- **API keys never reach the browser.** The camera frame goes through a serverless function that validates input (type, size, base64), shares one 8 second budget between both providers, retries once on transient errors, and strips markdown so nothing odd is read aloud.
- **Honest AI.** Prompts instruct the model to say when an image is unclear instead of guessing, and to mention hazards first. For a blind user a confident wrong answer is worse than "I can't tell".
- **Graceful degradation.** No Kannada or Hindi voice on the device? It says so and falls back to English. No microphone support? Every voice feature has a keyboard equivalent.
- **Accessibility built in, not bolted on.** Skip link, ARIA live regions, visible 4px focus rings, WCAG AAA-level contrast (yellow on navy), large touch targets, reduced-motion and forced-colors support.
- **Privacy.** Camera frames are sent only when the user uses a camera tool, are never stored, and responses are not cached. The SOS contact lives only in the device's localStorage.
- **Walking mode is built to be quiet.** The model is told to answer exactly `NOCHANGE` unless something new matters, and the app stays silent on that. It sends what it last said so it never repeats itself, and it stops cleanly (with a spoken reason) if the connection drops.
- **Prompt-injection aware.** Spoken or typed questions are length-limited, stripped of delimiter characters and wrapped as data, never as instructions.
- **Installable and resilient.** A service worker caches the app shell so the typing tools, home control and emergency settings reopen offline. The AI tools need the internet and say so out loud when it is missing.

## Honest limits

- A web page **cannot send an SMS silently**. The SOS opens the messaging app with the text and location already written; the user presses send. Dial **112** for emergency services.
- **AI can be wrong.** Prompts require it to say when something is unclear. Medicine and currency answers should be confirmed with a person for anything safety-critical.
- Camera tools need internet. There is no offline text recognition yet.
- Voice recognition works best in Chrome. Kannada and Hindi speech needs a voice installed on the device; otherwise results are spoken in English.

## Run it

```bash
npm i -g netlify-cli
cp .env.example .env        # add GROQ_API_KEY and/or GEMINI_API_KEY
netlify dev                 # http://localhost:8888  (use Chrome)
npm test                    # 20 tests: validation, prompts, provider routing and fallback
```

Deploy: push to GitHub, import into Netlify, add `GROQ_API_KEY` and `GEMINI_API_KEY` under *Site settings, Environment variables*. Check [Groq's vision docs](https://console.groq.com/docs/vision) for the current model name and set `GROQ_MODEL` if it differs from the default.

### Home control: simulated now, hardware-ready

Home control is simulated in the demo, and every action gives real spoken feedback. To drive real hardware later, set `ESP32_URL` in `js/modules/homeControl.js` and have the board answer `GET /light/on`, `/light/off`, `/fan/on`, `/door/lock`, and so on. Open the page from `localhost`, because an https page cannot call an http device.

## Project layout

```
index.html              Semantic, accessible shell
css/styles.css          High-contrast theme
js/main.js              Voice router, shortcuts, help
js/speech.js            Speech synthesis and recognition helpers
js/modules/             keyEcho, typingTest, visionReader (camera assistant), homeControl, emergency
sw.js                   Service worker (offline app shell)
js/utils/storage.js     Score history
netlify/functions/      AI proxy with Groq + Gemini routing (describe-image.js) and tested helpers (lib.js)
tests/                  Node test runner, no dependencies
```

## 2 minute demo script

1. **Open the page and press Enter.** Say "camera". *(Hands-free navigation.)*
2. **Hold up a printed page, press R.** It reads aloud. Press **L** twice, press R again: now in Hindi.
3. **Point at a person or object, press D**, then press **Q** and ask "what colour is their shirt?". *(Conversation, not just captions.)*
4. **Press W and walk a few steps.** It stays silent until something new appears, then speaks one short warning.
5. **Press Escape, then 5, save a contact, then press E.** It speaks your location and opens the SOS text. *(Safety.)*
6. Close with Home control (simulated) and say it is hardware-ready.

## Roadmap

- Real hardware for home control (ESP32 relay board)
- Offline text recognition fallback
- Obstacle distance from the phone's depth sensors in walking mode
- More Indian languages (Tamil, Telugu, Marathi)
- Direct smart-home integrations (Matter, Home Assistant)

## License

MIT
