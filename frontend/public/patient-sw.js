// CLINOVA patient app service worker, scope /patient/. Caches nothing (all
// data is live); it exists so the app can be installed and show notifications.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", () => {});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      const open = list.find((c) => new URL(c.url).pathname.startsWith("/patient"));
      return open ? open.focus() : self.clients.openWindow("/patient/home");
    })
  );
});
