const CACHE_NAME = "cue2code-runtimes-v1";

self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

function getScopePath() {
  try {
    if (self.registration && self.registration.scope) {
      return new URL(self.registration.scope).pathname;
    }
  } catch {
    /* ignore malformed scope */
  }
  return "/ide";
}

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

  const scopePath = getScopePath();
  const isIdeDocument =
    url.pathname === "/ide" ||
    url.pathname.startsWith("/ide/") ||
    (scopePath === "/" && url.pathname === "/");
  if (isIdeDocument) {
    event.respondWith(
      fetch(event.request)
        .then((fresh) => {
          if (fresh && fresh.ok) {
            void caches
              .open(CACHE_NAME)
              .then((cache) => cache.put(event.request, fresh.clone()));
          }
          return fresh;
        })
        .catch(() => caches.match(event.request)),
    );
  }
});
