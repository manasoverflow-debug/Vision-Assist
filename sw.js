// Service worker: makes Vision Assist installable and fast to reopen.
// Static files are cached; AI requests always go to the network. Bump VERSION on each release.
const VERSION = "v2";
const CACHE = `vision-assist-${VERSION}`;
const SHELL = [
  "./", "index.html", "css/styles.css",
  "js/main.js", "js/speech.js",
  "js/modules/keyEcho.js", "js/modules/typingTest.js", "js/modules/visionReader.js",
  "js/modules/homeControl.js", "js/modules/emergency.js", "js/utils/storage.js",
  "assets/favicon.svg", "assets/manifest.webmanifest", "assets/icon-192.png", "assets/icon-512.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/.netlify/")) return;

  // Network first so a fresh deploy shows up immediately; fall back to cache when offline.
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        const copy = res.clone();
        if (res.ok) caches.open(CACHE).then((c) => c.put(e.request, copy));
        return res;
      })
      .catch(() => caches.match(e.request).then((hit) => hit || caches.match("index.html")))
  );
});
