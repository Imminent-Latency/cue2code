const CACHE_NAME = "cue2code-ide-runtimes-v1";

self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET") return;
  // Never intercept or cache dynamic/local API routes.
  if (url.pathname.startsWith("/api/")) return;

  if (url.pathname.startsWith("/runtimes/") || url.pathname.startsWith("/monaco/")) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const hit = await cache.match(event.request);
        if (hit) return hit;
        const fresh = await fetch(event.request);
        if (fresh.ok) {
          void cache.put(event.request, fresh.clone());
        }
        return fresh;
      }),
    );
    return;
  }

  if (url.pathname === "/ide" || url.pathname.startsWith("/ide/")) {
    event.respondWith(
      fetch(event.request).catch(() => caches.match(event.request)),
    );
  }
});
