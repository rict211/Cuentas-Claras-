// Cuentas Claras: service worker para instalar la app y usarla sin conexión.
// Sube VERSION cada vez que publiques cambios: así la app instalada se actualiza sola al volver a abrirla.
const VERSION = "cc-v35";
const SHELL = ["./", "index.html", "app.js", "manifest.webmanifest", "icon-192.png", "icon-512.png", "icon-maskable-512.png", "apple-touch-icon.png", "qrcode.js"];
// Caché aparte con los recordatorios de pago; no se borra al actualizar.
const AVISOS = "cc-avisos";
const FONTS = ["fonts.googleapis.com", "fonts.gstatic.com"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: "reload" })))).then(() => self.skipWaiting()));
});

self.addEventListener("activate", e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== VERSION && k !== AVISOS).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  // La app: primero la red (para recibir actualizaciones), si no hay conexión, la copia guardada.
  if (req.mode === "navigate") {
    e.respondWith(fetch(req.url, { cache: "no-cache", credentials: "same-origin" }).then(r => {
      if (r.redirected) return Response.redirect(r.url, 302);
      // Solo la app se guarda como index.html; otras páginas (roadmap, descargar) no la reemplazan.
      const esApp = /\/(index\.html)?$/.test(url.pathname);
      if (r.ok && esApp) { const copy = r.clone(); caches.open(VERSION).then(c => c.put("index.html", copy)); }
      return r;
    }).catch(() => /\/(index\.html)?$/.test(url.pathname) ? caches.match("index.html") : caches.match(req).then(hit => hit || caches.match("index.html"))));
    return;
  }

  // El código de la app va igual que la página: primero la red, para que las dos sean de la misma versión.
  if (url.origin === location.origin && url.pathname.endsWith("/app.js")) {
    e.respondWith(fetch(req.url, { cache: "no-cache" }).then(r => {
      if (r.ok) { const copy = r.clone(); caches.open(VERSION).then(c => c.put("app.js", copy)); return r; }
      return caches.match("app.js").then(hit => hit || r);
    }).catch(() => caches.match("app.js")));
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

// ----- Recordatorios de pago -----
// Al tocar un aviso se abre la app (o se trae al frente si ya estaba abierta).
self.addEventListener("notificationclick", e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(cs => {
    for (const c of cs) if ("focus" in c) return c.focus();
    return self.clients.openWindow("./");
  }));
});

// Revisión con la app cerrada: solo Chrome en Android con la app instalada. El navegador decide cuándo
// (más o menos una vez al día) y puede no hacerlo. La app deja en caché la lista de avisos ya traducida.
self.addEventListener("periodicsync", e => { if (e.tag === "cc-avisos") e.waitUntil(revisarAvisos()); });

async function revisarAvisos() {
  const c = await caches.open(AVISOS), r = await c.match("avisos.json");
  if (!r) return;
  const s = await r.json(), d = new Date();
  const hoy = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  const ahora = String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
  const enFoco = s.fc === -1 || s.fc > Date.now();
  s.sent = s.sent || {}; s.held = s.held || [];
  // Por cada pago, el aviso más reciente que ya toca (misma regla que avPick en index.html):
  // desde su día a la hora elegida. Como el teléfono decide cuándo revisar, puede salir más tarde.
  const por = {};
  for (const ev of s.ev || []) if ((ev.at < hoy || (ev.at === hoy && (ev.hora || "00:00") <= ahora)) && ev.hasta >= hoy) {
    const id = ev.k.split("|")[0];
    if (!por[id] || ev.k.endsWith("|h")) por[id] = ev;
  }
  for (const ev of Object.values(por)) {
    if (s.sent[ev.k]) continue;
    // Modo concentración: solo pasan los pagos importantes; lo demás espera a que la app lo muestre.
    if (enFoco && !ev.imp) { if (!s.held.includes(ev.k)) s.held.push(ev.k); continue; }
    const tarde = ev.k.endsWith("|h") && ev.at < hoy && ev.tl;
    await self.registration.showNotification(tarde ? ev.tl : ev.ti, { body: ev.bo, tag: ev.k, icon: "icon-192.png", badge: "icon-192.png" });
    s.sent[ev.k] = hoy;
    if (ev.k.endsWith("|h")) { const q = ev.k.slice(0, -1) + "s"; s.sent[q] = s.sent[q] || hoy; }
  }
  await c.put("avisos.json", new Response(JSON.stringify(s), { headers: { "Content-Type": "application/json" } }));
}
