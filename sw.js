// Where I've Been service worker: makes the app installable, starts it faster, shows a page when offline,
// and shows chat notifications. Pages always come from the network first, so new versions appear right away.
const CACHE = "wib-shell-v1";
const SHELL = ["/", "/index.html", "/config.js", "/countries-data.js", "/manifest.webmanifest", "/offline.html",
  "/icons/icon-192.png", "/icons/icon-512.png", "/icons/apple-touch-icon.png"];
// Libraries and map data from these hosts use versioned URLs, so a cached copy stays correct.
const CDN = ["cdnjs.cloudflare.com", "cdn.jsdelivr.net", "unpkg.com", "esm.sh", "fonts.googleapis.com", "fonts.gstatic.com", "flagcdn.com"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => Promise.all(SHELL.map(u => c.add(u).catch(() => {})))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin === location.origin) {
    if (req.mode === "navigate") {           // pages: network first, then the saved copy, then the offline page
      e.respondWith(fetch(req).then(r => { const copy = r.clone(); caches.open(CACHE).then(c => c.put("/index.html", copy)).catch(() => {}); return r; })
        .catch(() => caches.match("/index.html").then(r => r || caches.match("/offline.html"))));
      return;
    }
    if (/\.(js|png|webmanifest|html|css)$/.test(url.pathname)) {   // own files: network first, saved copy offline
      e.respondWith(fetch(req).then(r => { if (r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(req, copy)); } return r; })
        .catch(() => caches.match(req)));
    }
    return;
  }
  if (CDN.includes(url.hostname)) {          // libraries: saved copy first, refreshed in the background
    e.respondWith(caches.match(req).then(hit => {
      const net = fetch(req).then(r => { if (r.ok || r.type === "opaque") { const copy = r.clone(); caches.open(CACHE).then(c => c.put(req, copy)); } return r; });
      return hit || net;
    }));
  }
  // Everything else (Supabase, chat, Wikipedia, World Bank…) goes straight to the network.
});

/* Chat notifications */
self.addEventListener("push", e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || "Where I've Been", {
    body: d.body || "", tag: d.tag || undefined, renotify: !!d.tag, data: { url: d.url || "/" },
    icon: "/icons/icon-192.png", badge: "/icons/icon-192.png"
  }));
});
self.addEventListener("notificationclick", e => {
  e.notification.close();
  const target = new URL((e.notification.data && e.notification.data.url) || "/", location.origin).href;
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(list => {
    for (const w of list) if (w.url.startsWith(location.origin)) { w.focus(); w.postMessage({ type: "open", url: target }); return; }
    return self.clients.openWindow(target);
  }));
});
