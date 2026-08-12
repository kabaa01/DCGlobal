/**
 * service-worker.js — makes Decision Compass installable and usable
 * offline, per the standard "app shell" caching pattern.
 *
 * IMPORTANT — what this deliberately does NOT cache:
 * The AI chat model (downloaded by chat.js via WebLLM, from WebLLM's
 * own Hugging Face-hosted CDN) is NOT touched by this service worker.
 * WebLLM manages its own model caching internally via the browser's
 * Cache API / IndexedDB, and is multiple gigabytes — trying to also
 * cache-first it here would fight with WebLLM's own cache management
 * and offers no benefit. This service worker only covers the app shell
 * itself (HTML/CSS/JS/icons), which is what makes the five-lens wizard,
 * guidance coach, history, and settings all work fully offline even on
 * a first visit with no connectivity after that first load. The AI
 * chat specifically requires being online for its one-time model
 * download, same as installing any other offline-capable app that has
 * an optional heavy feature.
 *
 * Relative paths throughout (never a leading "/") deliberately, so this
 * works correctly whether deployed at the root of a GitHub Pages user
 * site (https://username.github.io/) or under a project subpath
 * (https://username.github.io/repo-name/) — see docs/DEPLOY.md.
 */

const CACHE_VERSION = "decision-compass-v2";
const APP_SHELL = [
  "./",
  "./index.html",
  "./manifest.json",
  "./css/styles.css",
  "./js/app.js",
  "./js/engine.js",
  "./js/coach.js",
  "./js/models.js",
  "./js/storage.js",
  "./js/sheets-sync.js",
  "./js/chat.js",
  "./js/i18n.js",
  "./js/i18n/en.json",
  "./js/i18n/es.json",
  "./js/i18n/fr.json",
  "./js/i18n/ar.json",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/favicon-32.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_VERSION)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((k) => k !== CACHE_VERSION).map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);

  // Never intercept cross-origin requests (WebLLM's model CDN, the
  // dynamic esm.run import, or the user's Google Apps Script Sheets
  // sync endpoint) — only cache-manage same-origin app-shell files.
  if (url.origin !== self.location.origin) return;

  // Only handle GET; POST (e.g. any same-origin form submission) must
  // always go to the network untouched.
  if (event.request.method !== "GET") return;

  event.respondWith(
    caches.match(event.request).then((cached) => {
      if (cached) return cached;
      return fetch(event.request)
        .then((response) => {
          // Cache a copy of newly-fetched app-shell files for next time,
          // but don't cache opaque/error responses.
          if (response && response.status === 200 && response.type === "basic") {
            const copy = response.clone();
            caches.open(CACHE_VERSION).then((cache) => cache.put(event.request, copy));
          }
          return response;
        })
        .catch(() => {
          // Offline and not in cache: for a navigation request, fall
          // back to the cached app shell so the SPA can still boot and
          // show its own "you're offline" state rather than a browser
          // error page.
          if (event.request.mode === "navigate") {
            return caches.match("./index.html");
          }
          return new Response("", { status: 408, statusText: "Offline" });
        });
    })
  );
});
