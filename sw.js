// Cuentas Claras: service worker para instalar la app y usarla sin conexión.
// Sube VERSION cada vez que publiques cambios: así la app instalada se actualiza sola al volver a abrirla.
const VERSION = "cc-v11";
const SHELL = ["./", "index.html", "manifest.webmanifest", "icon-192.png", "icon-512.png", "icon-maskable-512.png", "apple-touch-icon.png", "qrcode.js"];
const FONTS = ["fonts.googleapis.com", "fonts.gstatic.com"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  // Otras páginas del sitio (web/, roadmap…): las maneja el navegador, sin tocar la copia de la app.
  const base = new URL(self.registration.scope).pathname;
  const isApp = url.pathname === base || url.pathname === base + "index.html";
  if (req.mode === "navigate" && !isApp) return;

  // La app: primero la red (para recibir actualizaciones), si no hay conexión, la copia guardada.
  if (req.mode === "navigate") {
    e.respondWith(fetch(req.url, { cache: "no-cache", credentials: "same-origin" }).then(r => {
      if (r.redirected) return Response.redirect(r.url, 302);
      const copy = r.clone(); caches.open(VERSION).then(c => c.put("index.html", copy)); return r;
    }).catch(() => caches.match("index.html")));
    return;
  }

  // Archivos propios (íconos, manifiesto): primero la caché.
  if (url.origin === location.origin) {
    e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(r => {
      if (r.ok) { const copy = r.clone(); caches.open(VERSION).then(c => c.put(req, copy)); }
      return r;
    })));
    return;
  }

  // Tipografía: se guarda para verse igual sin conexión.
  if (FONTS.includes(url.hostname)) {
    e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(r => {
      const copy = r.clone(); caches.open(VERSION).then(c => c.put(req, copy)); return r;
    })));
  }
  // Tasas de cambio y TradingView van siempre directo a la red (datos en vivo).
});
