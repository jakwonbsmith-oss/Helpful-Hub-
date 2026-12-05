/* Helpful Hub service worker — shows web-push notifications even when the
   hub isn't open, and opens the hub when one is tapped. The server sends
   { title, body, tag, url } as the push payload (see server/src/push.ts).
   Plain, no build step: this file is copied as-is from client/public.

   Offline: the app shell ("/" + the logo) is precached on install, and
   same-origin app assets are cached as they're fetched, so a repeat visit
   can still open the hub with no connection. When a page load fails and
   nothing is cached, a friendly offline page is shown instead.
   Only page navigations ever get the fallback — API calls, Google sign-in,
   and anything else pass straight through to the network, and API
   responses are never cached. */

const SHELL_CACHE = "helpful-hub-shell-v1";
const ASSET_CACHE = "helpful-hub-assets-v1";
const SHELL_URLS = ["/", "/logo-mark.png"];

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    /* Not JSON — show a generic notice rather than nothing. */
  }
  const title = data.title || "Helpful Hub";
  const body = data.body || "";
  const tag = data.tag || undefined;
  const url = data.url || "/";
  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      tag,
      icon: "/logo-mark.png",
      badge: "/logo-mark.png",
      requireInteraction: true,
      vibrate: [200, 100, 200],
      data: { url },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "/";
  const target = new URL(url, self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ("focus" in client) {
          if (client.url !== target && "navigate" in client) {
            try {
              client.navigate(target);
            } catch {
              /* already on the hub — just focus it */
            }
          }
          return client.focus();
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(target);
    }),
  );
});

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(SHELL_URLS))
      .catch(() => {
        /* First visit was offline, or a file is missing — the install
           still succeeds; the fallback page below covers the no-cache case. */
      }),
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== SHELL_CACHE && key !== ASSET_CACHE)
          .map((key) => caches.delete(key)),
      ),
    ),
  );
  self.clients.claim();
});

/* Friendly offline page, in the app's own look (near-black navy, bright
   blue accent). Inline here so it works even when nothing was ever cached. */
function offlineResponse() {
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>You're offline — Helpful Hub</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #020814; color: #e2e8f0; font-family: system-ui, -apple-system, "Segoe UI", sans-serif; padding: 24px; }
  main { max-width: 420px; text-align: center; }
  h1 { font-size: 26px; margin: 0 0 12px; color: #ffffff; }
  p { font-size: 16px; line-height: 1.5; margin: 0 0 24px; color: #94a3b8; }
  button { background: #60a5fa; color: #ffffff; border: 0; border-radius: 12px; padding: 14px 28px; font-size: 16px; font-weight: 800; cursor: pointer; }
  button:active { opacity: 0.85; }
</style>
</head>
<body>
<main>
<h1>You're offline</h1>
<p>Helpful Hub needs a connection to load your hub. Check your connection and try again — your hub data is safe, nothing is lost.</p>
<button type="button" onclick="location.reload()">Retry</button>
</main>
</body>
</html>`;
  return new Response(html, {
    status: 200,
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  // Only our own origin — Google sign-in and anything else cross-origin
  // passes straight through.
  if (url.origin !== self.location.origin) return;
  // Never touch the API.
  if (url.pathname.startsWith("/api/")) return;

  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((res) => {
          // Keep a fresh copy of the app shell for the next offline visit.
          // Only the home page is cached as the shell — other pages
          // (like /privacy) must never overwrite it.
          if (res.ok && url.pathname === "/") {
            const copy = res.clone();
            caches
              .open(SHELL_CACHE)
              .then((cache) => cache.put("/", copy))
              .catch(() => {});
          }
          return res;
        })
        .catch(async () => {
          // The cached shell only answers for the home page itself;
          // every other page gets the offline screen instead.
          if (url.pathname === "/") {
            const cached = (await caches.match(req)) || (await caches.match("/"));
            if (cached) return cached;
          }
          return offlineResponse();
        }),
    );
    return;
  }

  // App assets (the built JS/CSS and images): serve from cache when we
  // have them, and refresh the cache in the background. The built files
  // have hashed names, so a cached copy can never be a stale version.
  if (
    req.destination === "script" ||
    req.destination === "style" ||
    req.destination === "image" ||
    req.destination === "font" ||
    url.pathname.startsWith("/assets/")
  ) {
    event.respondWith(
      caches.open(ASSET_CACHE).then(async (cache) => {
        const cached = await cache.match(req);
        const network = fetch(req)
          .then((res) => {
            if (res.ok) cache.put(req, res.clone()).catch(() => {});
            return res;
          })
          .catch(() => null);
        if (cached) return cached;
        const fresh = await network;
        if (fresh) return fresh;
        return Response.error();
      }),
    );
  }
});
