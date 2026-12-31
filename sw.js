// Cuentas Claras: service worker para instalar la app y usarla sin conexión.
// Sube VERSION cada vez que publiques cambios: así la app instalada se actualiza sola al volver a abrirla.
const VERSION = "cc-v44";
const SHELL = ["./", "index.html", "app.js", "manifest.webmanifest", "icon-192.png", "icon-512.png", "icon-maskable-512.png", "apple-touch-icon.png", "qrcode.js", "fuentes/bricolage-600.woff2", "fuentes/bricolage-700.woff2"];
// Caché aparte con los recordatorios de pago; no se borra al actualizar.
const AVISOS = "cc-avisos";
// Lector de facturas (carpeta lector/, unos 6 MB): se guarda al usarlo por primera vez y no se borra al actualizar.
// Si cambias un archivo de lector/, cambia este nombre.
const LECTOR = "cc-lector-1";
// Lo que llega del menú Compartir espera aquí hasta que la app lo lee y lo borra (shIn en app.js).
const COMPARTIDO = "cc-compartir";

// Se descarga todo o nada, para que la página y su código sean siempre de la misma versión.
// ?v= evita que un servidor intermedio entregue un archivo de la versión anterior.
self.addEventListener("install", e => {
  e.waitUntil(caches.open(VERSION).then(c => Promise.all(SHELL.map(u => fetch(u + "?v=" + VERSION, { cache: "reload" }).then(r => {
    if (!r.ok) throw new Error(u + " " + r.status);
    return c.put(u, r);
  })))).then(() => self.skipWaiting()));
});

self.addEventListener("activate", e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== VERSION && k !== AVISOS && k !== LECTOR && k !== COMPARTIDO).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

const guardado = k => caches.open(VERSION).then(c => c.match(k));

self.addEventListener("fetch", e => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method === "POST" && req.mode === "navigate" && url.origin === location.origin && url.pathname.endsWith("/compartir")) {
    e.respondWith(recibir(req).catch(() => {}).then(() => Response.redirect("./?compartido=1", 303)));
    return;
  }
  if (req.method !== "GET") return;

  if (req.mode === "navigate") {
    // La app abre siempre desde la copia guardada, sin esperar a la red: con wifi sin datos o señal muy débil
    // la red no falla, se queda colgada. Las versiones nuevas llegan al cambiar VERSION (la app se recarga sola).
    if (/\/(index\.html)?$/.test(url.pathname)) e.respondWith(guardado("index.html").then(hit => hit || fetch(req)));
    // Otras páginas (roadmap, descargar): de la red y, si no hay, se abre la app.
    else e.respondWith(fetch(req.url, { cache: "no-cache", credentials: "same-origin" })
      .then(r => r.redirected ? Response.redirect(r.url, 302) : r)
      .catch(() => guardado("index.html").then(hit => hit || Response.error())));
    return;
  }

  // Archivos propios (código, letra, íconos): primero la copia guardada.
  if (url.origin === location.origin) {
    if (/\/lector\/[^/]+$/.test(url.pathname)) {
      e.respondWith(caches.open(LECTOR).then(c => c.match(req).then(hit => hit || fetch(req).then(r => {
        if (r.ok) { const copy = r.clone(); e.waitUntil(c.put(req, copy).catch(() => {})); }
        return r;
      }))));
      return;
    }
    e.respondWith(guardado(req).then(hit => hit || fetch(req).then(r => {
      if (r.ok) { const copy = r.clone(); caches.open(VERSION).then(c => c.put(req, copy)); }
      return r;
    })));
  }
  // Tasas de cambio y TradingView van siempre directo a la red (datos en vivo).
});

// Guarda en el teléfono el texto o la primera imagen que se compartió. No sale a la red.
async function recibir(req) {
  await caches.delete(COMPARTIDO);
  const d = await req.formData(), fotos = d.getAll("fotos").filter(x => x.size && /^image\//.test(x.type));
  const q = ["titulo", "texto", "enlace"].map(k => String(d.get(k) || "").trim()).filter((x, i, a) => x && a.indexOf(x) === i).join("\n").slice(0, 5000);
  const c = await caches.open(COMPARTIDO);
  if (fotos[0]) await c.put("imagen", new Response(fotos[0], { headers: { "Content-Type": fotos[0].type } }));
  await c.put("datos", new Response(JSON.stringify({ ts: Date.now(), q, n: fotos.length })));
}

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
