/**
 * Kerala Job Outreach CRM — Offline Service Worker
 * Caches the complete app shell so the CRM loads instantly offline.
 */
const CACHE_NAME = "job-crm-shell-v7";
const SHELL_ASSETS = [
  "/",
  "/index.html",
  "/styles.css?v=7",
  "/manifest.json",
  "/js/seed.js?v=7",
  "/js/utils.js?v=7",
  "/js/matching.js?v=7",
  "/js/analytics.js?v=7",
  "/js/db.js?v=7",
  "/js/sync.js?v=7",
  "/js/intelligence-ui.js?v=7",
  "/js/workspace.js?v=7",
  "/js/app.js?v=7"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  // Never cache Apps Script sync endpoints or cross-origin requests
  if (url.origin !== self.location.origin) return;

  // Navigation requests: network-first with cached shell fallback
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put("/index.html", copy));
          }
          return res;
        })
        .catch(() => caches.match("/index.html").then((r) => r || caches.match("/")))
    );
    return;
  }

  // Static app assets: stale-while-revalidate
  event.respondWith(
    caches.match(req).then((cached) => {
      const networkFetch = fetch(req)
        .then((res) => {
          if (res && res.ok && res.type === "basic") {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
          }
          return res;
        })
        .catch(() => cached);
      return cached || networkFetch;
    })
  );
});
