// Minimal service worker so the mapping page can be installed. It deliberately caches nothing:
// mapping links are credentials and spatial API responses must always be live.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", () => {});
