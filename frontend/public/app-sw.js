// CLINOVA app service worker, scope /app/ (separate from the spatial
// mapping worker at /). It caches nothing: visit and deployment data must
// always be live. It exists so the app can be installed and can show
// notifications on Android (which requires a service worker).
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", () => {});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      const open = list.find((c) => new URL(c.url).pathname.startsWith("/app"));
      return open ? open.focus() : self.clients.openWindow("/app/");
    })
  );
});
