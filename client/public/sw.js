/* Helpful Hub service worker — shows web-push notifications even when the
   hub isn't open, and opens the hub when one is tapped. The server sends
   { title, body, tag, url } as the push payload (see server/src/push.ts).
   Plain, no build step: this file is copied as-is from client/public. */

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
