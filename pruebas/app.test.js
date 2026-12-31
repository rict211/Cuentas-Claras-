// Pruebas de la app en un teléfono simulado. Para correrlas: cd pruebas && npm ci && npm test
const { test, before, after } = require("node:test"), assert = require("node:assert/strict");
const http = require("node:http"), fs = require("node:fs"), path = require("node:path");
const { chromium, devices } = require("playwright");

const RAIZ = path.join(__dirname, ".."), TIPOS = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".png": "image/png", ".webmanifest": "application/manifest+json", ".woff2": "font/woff2" };
let srv, nav, URL_, colgada = false, swNuevo = "";
before(async () => {
  srv = http.createServer((q, r) => {
    if (colgada) return; // conectado pero sin datos: la red no responde ni falla
    let u = new URL(q.url, "http://x").pathname; if (u === "/") u = "/index.html";
    if (u === "/marco") { r.writeHead(200, { "content-type": TIPOS[".html"] }); return r.end('<iframe src="/" width="400" height="600"></iframe>'); }
    if (u === "/otra-app") { r.writeHead(200, { "content-type": TIPOS[".html"] }); return r.end("<p>Otra app</p>"); }
    const f = path.normalize(path.join(RAIZ, u));
    if (!f.startsWith(RAIZ + path.sep) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); }
    r.writeHead(200, { "content-type": TIPOS[path.extname(f)] || "application/octet-stream" }); r.end(u === "/sw.js" && swNuevo ? fs.readFileSync(f, "utf8").replace(/const VERSION = "[^"]*"/, `const VERSION = "${swNuevo}"`) : fs.readFileSync(f));
  });
  await new Promise(ok => srv.listen(0, "127.0.0.1", ok));
  URL_ = `http://localhost:${srv.address().port}`; nav = await chromium.launch();
});
after(async () => { await nav.close(); srv.close(); });

// Abre la app con un presupuesto ya creado. Falla si hay errores o si las reglas de seguridad (CSP) bloquean algo.
function prueba(nombre, fn, { sw = "block", armar = true } = {}) {
  test(nombre, async () => {
    const c = await nav.newContext({ ...devices["Pixel 7"], locale: "es-CO", serviceWorkers: sw }), p = await c.newPage(), malos = [];
    p.setDefaultTimeout(8000);
    p.on("pageerror", e => malos.push(e.message));
    p.on("console", m => { if (/Content Security Policy/.test(m.text())) malos.push(m.text()); });
    await c.route(u => u.hostname !== "localhost", r => r.abort());
    try {
      if (armar) {
        await p.clock.install(); await p.goto(URL_);
        await p.evaluate(() => { S.done = 1; S.cur = "COP"; S.inc = 2000000; save(); T = "reg"; R(); });
      }
      await fn(p, c, malos); assert.deepEqual(malos, []);
    } finally { await c.close(); }
  });
}
const aviso = p => p.locator("#ts").innerText(), cuantos = p => p.evaluate(() => S.tx.length);
async function anotar(p, monto, nota = "") {
  await p.fill("#rn", nota); await p.fill("#ra", ""); await p.locator("#ra").click(); await p.keyboard.type(monto); await p.click("[data-a=add]");
}
const abrirTodo = p => p.evaluate(() => document.querySelectorAll("details").forEach(d => d.open = true));

prueba("no guarda montos ni fechas que no sirven", async p => {
  for (const [m, re] of [["", /mayor que cero/], ["20.000", /2 decimales/], ["1.234.567", /puntos/], ["-5", /mayor/], ["9999999999999", /grande/]]) {
    await anotar(p, m); assert.match(await aviso(p), re, m); assert.equal(await cuantos(p), 0, m);
  }
  await p.fill("#ra", "5"); await p.fill("#rd", "0202-12-01"); await p.click("[data-a=add]");
  assert.match(await aviso(p), /año/); assert.equal(await cuantos(p), 0);
});
prueba("avisa de un movimiento igual y deja guardarlo", async p => {
  await anotar(p, "20000", "Café"); assert.equal(await cuantos(p), 1);
  await anotar(p, "20000", "Café"); assert.match(await aviso(p), /igual/); assert.equal(await cuantos(p), 1);
  await p.click("#ts button"); assert.equal(await cuantos(p), 2);
  await anotar(p, "20000", "Pan"); assert.equal(await cuantos(p), 3);
});
prueba("deshace los borrados y quita el aviso a los 10 segundos", async p => {
  for (const n of ["a", "b", "c"]) await anotar(p, "100", n);
  const antes = await p.evaluate(() => JSON.stringify(S.tx));
  await p.locator("[data-a=del]").first().click(); await p.locator("[data-a=del]").first().click();
  assert.match(await aviso(p), /2 movimientos/); await p.click("[data-a=tab][data-v=res]"); await p.click("#ts button");
  assert.equal(await p.evaluate(() => JSON.stringify(JSON.parse(localStorage.mp_v1).tx)), antes);
  await p.click("[data-a=tab][data-v=his]"); await p.locator("[data-a=del]").first().click();
  await p.clock.fastForward(10500); assert.equal(await aviso(p), ""); assert.equal(await cuantos(p), 2);
});
prueba("suma en centavos exactos y reparte todo el dinero extra", async p => {
  assert.equal(await p.evaluate(() => suA([{ a: .1 }, { a: .2 }])), .3);
  assert.equal(await p.evaluate(() => {
    S.ex.a = 100.01; const b = document.createElement("button"); b.dataset.a = "xr"; document.body.append(b); b.click(); b.remove();
    return suA(S.tx.filter(x => x.t === "out"));
  }), 100.01);
});
prueba("valida el ingreso, las metas y las deudas", async p => {
  await p.evaluate(() => { T = "aju"; R(); }); await abrirTodo(p);
  const inc = p.locator("[data-k=incp],[data-k=inc]").first();
  await inc.fill("2.000"); await inc.blur(); assert.equal(await p.evaluate(() => S.inc), 2000000);
  await inc.fill("2500000"); await inc.blur(); assert.equal(await p.evaluate(() => S.inc), 2500000);
  await p.evaluate(() => { T = "met"; R(); }); await abrirTodo(p);
  await p.fill("#gon", "Viaje"); await p.fill("#goa", "1.000"); await p.click("[data-a=goa]"); assert.equal(await p.evaluate(() => S.go.length), 0);
  await p.fill("#goa", "1000000"); await p.click("[data-a=goa]"); assert.equal(await p.evaluate(() => S.go.length), 1);
  await p.evaluate(() => { S.cur = "USD"; S.db = [{ id: "d1", n: "Tarjeta", b: 100.123456, c: 500, i: 3, iu: "m", d: td(), ts: Date.now() - 1e6 }]; R(); }); await abrirTodo(p);
  await p.clock.fastForward(1000); await p.click("[data-a=dbp]"); assert.equal(await p.evaluate(() => dbNow(S.db[0])), 0);
});
prueba("registra por frase y cuenta los repetidos de un Excel", async p => {
  await p.fill("#voq", "almuerzo 20 mil guardar cambio"); await p.click("[data-a=vou]");
  assert.deepEqual(await p.evaluate(() => S.tx.map(x => x.a)), [20000]);
  const m = await p.evaluate(() => { const g = ["2026-12-01", "Gasto", "Ocio", "20.000", "a"]; return xImport([{ r: [["Fecha", "Tipo", "Categoría", "Monto", "Nota"], g, g] }]); });
  assert.match(m, /repetidos en el archivo: 1/); assert.equal(await cuantos(p), 2);
});
prueba("el dictado elige la cuenta que se nombra", async p => {
  // [frase, cuenta, categoría o null para no revisarla, nota o null]
  const casos = [
    ["almuerzo 20 mil cuenta bancaria", "ban", "fijos", "Almuerzo"], ["ayer almuerzo 20 mil en la cuenta bancaria", "ban", "fijos", "Almuerzo"],
    ["Almuerzo 20.000 bancaria", "ban", "fijos", "Almuerzo"], ["cuenta bancaria almuerzo 20 mil", "ban", "fijos", "Almuerzo"],
    ["gasté 20 mil en almuerzo con el banco", "ban", "fijos", "Almuerzo"], ["taxi 15 mil pagado con tarjeta débito", "ban", "fijos", "Taxi"],
    ["cine 30 mil en efectivo", "efe", "ocio", "Cine"], ["pagué en efectivo 30 mil de cine", "efe", "ocio", "Cine"],
    ["almuerzo 20 mil con tarjeta de crédito", "tar", "fijos", "Almuerzo"], ["almuerzo 20 mil tarjeta", "tar", "fijos", "Almuerzo"],
    ["mercado 90 mil de la cuenta de ahorros el 15 de diciembre", "aho", "fijos", "Mercado"], ["almuerzo 20 mil con Nequi", "nq", "fijos", "Almuerzo"],
    ["almuerzo 20 mil davi plata", "dv", "fijos", "Almuerzo"], ["me pagaron el sueldo 2 millones en la cuenta bancaria", "ban", null, null],
    ["me consignaron 500 mil a la cuenta de ahorros", "aho", null, null], ["cuenta bancaria", "ban", null, null], ["en efectivo", "efe", null, null],
    ["pagué la tarjeta de crédito 200 mil", "", "deuda", null], ["pagué 200 mil de la tarjeta de crédito con la cuenta bancaria", "ban", "deuda", null],
    ["pasé 50 mil a la cuenta de ahorros", "", "liq", null], ["ahorro 50 mil", "", "liq", null], ["ahorré 50 mil en efectivo", "efe", "liq", null],
    ["la cuenta del restaurante 50 mil", "", "ocio", null], ["comisión del banco 10 mil", "", "", null], ["retiro de efectivo 100 mil", "", "", null], ["almuerzo 20 mil", "", "fijos", "Almuerzo"],
  ];
  const r = await p.evaluate(c => { S.acc.push({ id: "nq", n: "Cuenta Nequi", t: "a", b: 0, d: 0 }, { id: "dv", n: "Daviplata", t: "a", b: 0, d: 0 }); return c.map(([q]) => voParse(q, null, "out")); }, casos);
  assert.deepEqual(casos.map(([q, , c, n], i) => [q, r[i].ac, c === null ? null : r[i].c, n === null ? null : r[i].n]), casos);
  assert.deepEqual(await p.evaluate(() => { S.lang = "en"; const a = voParse("lunch 20 with bank account", null, "out"); S.lang = "pt"; const b = voParse("almoço 20 na conta bancária", null, "out"); S.lang = "es"; return [a.ac, a.n, b.ac, b.n]; }), ["ban", "Lunch", "ban", "Almoço"]);
  // En el formulario: se elige, se puede corregir diciendo solo la cuenta y se guarda con ella.
  await p.fill("#voq", "almuerzo 20 mil cuenta bancaria"); await p.click("[data-a=vou]"); assert.equal(await p.inputValue("#rac"), "ban");
  await p.fill("#voq", "en efectivo"); await p.click("[data-a=vou]"); assert.equal(await p.inputValue("#rac"), "efe"); assert.equal(await p.inputValue("#ra"), "20000");
  await p.fill("#voq", "cuenta bancaria guardar cambio"); await p.click("[data-a=vou]");
  assert.deepEqual(await p.evaluate(() => S.tx.map(x => [x.ac, x.a, x.n])), [["ban", 20000, "Almuerzo"]]); assert.match(await p.locator("#app").innerText(), /Guardado: .*Cuenta bancaria/);
});
prueba("el dictado cambia la moneda principal", async p => {
  const casos = [ // con USD y teléfono en es-CO
    ["cambiar moneda a euros", "EUR"], ["Cambiar la moneda de USD a pesos colombianos.", "COP"], ["cambia de dólares a pesos mexicanos", "MXN"], ["cambiar moneda a pesos", "COP"],
    ["cambiar dólares a soles", "PEN"], ["poner la moneda en reales por favor", "BRL"], ["cámbiame todo a libras esterlinas", "GBP"], ["cambiar a dólares canadienses", "CAD"], ["cambiar moneda a dólares", "USD"],
    ["quiero cambiar la moneda a bolivianos", "BOB"], ["cambiar moneda a euros guardar cambio", "EUR"], ["change currency to Chilean pesos", "CLP"], ["mudar moeda para reais", "BRL"], ["cambiar a euros en vez de dólares", "EUR"],
    ["cambiar la configuración de USD a otra moneda", "op"], ["cambiar moneda", "op"], ["cambiar moneda a yenes", "no"], ["cambiar moneda a pesos uruguayos", "no"],
    ...["cambiar 20 dólares a pesos", "cambio de moneda 50 mil", "almuerzo 20 dólares", "compré dólares", "euros", "cambiar la llanta 80 mil", "cambio de aceite 90 mil", "almuerzo 20 mil guardar cambio", "guardar cambio", "cambio de dólares a pesos 300 mil", "pasé 50 mil a la cuenta de ahorros", "cuenta bancaria", "cambiar moneda a veinte euros"].map(q => [q, null]),
  ];
  const r = await p.evaluate(c => { S.cur = "USD"; return c.map(([q]) => { const x = voCur(q); return [q, x && (x.to || (x.op ? "op" : "no"))]; }); }, casos);
  assert.deepEqual(r, casos);
  // Convierte lo guardado y lo que está escrito en el monto, y se puede deshacer.
  const di = async q => { await p.fill("#voq", q); await p.click("[data-a=vou]"); }, est = () => p.evaluate(() => { const d = JSON.parse(localStorage.getItem("mp_v1")); return [d.cur, d.tx[0].a]; });
  await p.evaluate(() => { S.rt.r.COP = 4000; S.rt.r.EUR = .9; R(); });
  await anotar(p, "10", "Café"); await p.fill("#ra", "5"); await di("cambiar moneda a pesos colombianos");
  assert.deepEqual(await est(), ["COP", 40000]); assert.equal(await p.inputValue("#ra"), "20000"); assert.match(await p.locator("#app").innerText(), /Convertí tus montos de USD a COP/);
  await p.click("[data-a=vod]"); assert.deepEqual(await est(), ["USD", 10]); assert.equal(await p.inputValue("#ra"), "5"); assert.match(await p.locator("#app").innerText(), /quedó como estaba/);
  // Si falta la moneda, pregunta; se responde hablando o tocando.
  await di("cambiar la configuración de USD a otra moneda"); assert.equal(await p.locator("[data-a=voc]").count(), 10); await di("euros"); assert.deepEqual(await est(), ["EUR", 9]);
  await di("cambiar moneda"); await p.click("[data-a=voc][data-v=USD]"); assert.deepEqual(await est(), ["USD", 10]);
  // «Pesos» sin país conocido: pregunta cuáles.
  await p.evaluate(() => Object.defineProperty(navigator, "languages", { value: ["es-419"] })); await di("cambiar moneda a pesos"); assert.equal(await p.locator("[data-a=voc]").count(), 4);
  await di("colombianos"); assert.deepEqual(await est(), ["COP", 40000]);
});
prueba("ajustes por voz: entiende varias órdenes y no confunde los gastos", async p => {
  const casos = [ // [frase, órdenes en Registrar; null si es un movimiento]
    ["cambia el idioma a inglés, la moneda a dólares y ocio 10 por ciento", "lang:en cur:USD set:ocio:10"], ["gastos fijos treinta y cinco por ciento", "set:fijos:35"], ["pon ocio en 10% y diezmo diez por ciento", "set:ocio:10 set:diezmo:10"],
    ["crea la categoría Mascotas con 5 por ciento", "new:Mascotas:5"], ["presupuesto de ocio 500 mil", "set:ocio:500000"], ["mi ingreso mensual es de 3 millones", "inc:3000000"], ["me pagan el 15 y el 30", "pay:15,30"], ["día de pago 5", "pay:5"],
    ["agrega la cuenta Nequi con saldo 50 mil", "acc:Nequi:50000"], ["agrega subcategoría gimnasio en ocio", "sub:ocio:Gimnasio"], ["pon el tema oscuro", "th:dark"], ["pon el tema rosa", "th:rose"], ["zapatos rosa 50 mil", null], ["avísame al 90 por ciento", "lm:90"], ["saldo de la cuenta bancaria 300 mil", "bal:ban:300000"],
    ["change language to Spanish and leisure 10 percent", "lang:es set:ocio:10"],
    ...["ocio 50 mil", "almuerzo 20 mil", "zapatos 50 mil con 10 por ciento de descuento", "agrega almuerzo 20 mil cuenta bancaria", "sueldo mensual 2 millones", "me pagaron 500 mil", "me pagan 20 mil", "me pagan 20", "pagué el curso de inglés 200 mil", "agrega ingreso 500 mil", "cobro de arriendo 300 mil", "borra la categoría ocio", "guardar cambio"].map(q => [q, null]),
  ];
  const r = await p.evaluate(c => c.map(([q]) => { const x = cfParse(q, null, false); return [q, x && x.ops.map(o => [o.k, o.to, o.c, o.n, o.d && o.d.join(), o.v].filter(v => v !== undefined && v !== null && v !== "").join(":")).join(" ")]; }), casos);
  assert.deepEqual(r, casos);
});
prueba("ajustes por voz: aplica, pregunta la categoría y deshace todo", async p => {
  const di = async q => { await p.fill("#voq", q); await p.click("[data-a=vou]"); }, est = () => p.evaluate(() => { const d = JSON.parse(localStorage.getItem("mp_v1")); return [d.lang, d.cur, d.inc, d.p.ocio, d.tx[0].a]; });
  await p.evaluate(() => { S.rt.r.COP = 4000; S.inc = 20000000; R(); }); await anotar(p, "40000", "Café");
  await di("ingresa a configuraciones y cambia el idioma de español a ingles y cambia la moneda a usd, agrega en categoria y porcentaje 1000 usd y guarda los cambios");
  assert.equal(await p.evaluate(() => T), "aju"); assert.deepEqual(await est(), ["en", "USD", 5000, 10, 10]); assert.match(await p.locator("#app").innerText(), /For which category/);
  await p.click("[data-a=voc][data-v=ocio]"); assert.deepEqual(await est(), ["en", "USD", 5000, 20, 10]); assert.match(await p.locator("#app").innerText(), /add up to 110%/);
  await p.click("[data-a=vod]"); assert.deepEqual(await est(), ["es", "COP", 20000000, 10, 40000]);
  // Lo que no entiende o no sirve se avisa y no cambia nada; un cambio hecho a mano después no se pierde al deshacer.
  for (const [q, re] of [["ocio 300 por ciento", /no puede pasar/], ["almuerzo rico", /No entendí/], ["cambia el idioma a francés", /español, inglés y portugués/]]) { await di(q); assert.match(await p.locator("#app").innerText(), re, q); }
  assert.deepEqual(await est(), ["es", "COP", 20000000, 10, 40000]);
  await di("agrega categoría de ingreso <b>Arriendos</b>, ocio 12%"); await abrirTodo(p); await p.fill("[data-k=inc]", "9000000"); await p.locator("[data-k=inc]").blur();
  await p.click("[data-a=vod]"); assert.deepEqual(await est(), ["es", "COP", 9000000, 10, 40000]); assert.equal(await p.evaluate(() => S.ic.length), 3);
});
prueba("convierte un gasto dictado en otra moneda", async p => {
  const di = async q => { await p.fill("#voq", q); await p.click("[data-a=vou]"); };
  await p.evaluate(() => { S.rt.r.COP = 4000; S.rt.r.CAD = 2; });
  assert.deepEqual(await p.evaluate(() => ["almuerzo 20 dólares", "cena 30 dólares canadienses", "mercado 50 mil pesos", "5 libras de carne 40 mil"].map(q => voParse(q, null, "out").a)), [80000, 60000, 50000, 40000]);
  await di("almuerzo 20 dólares"); assert.equal(await p.inputValue("#ra"), "80000"); assert.match(await p.locator("#app").innerText(), /Convertí/);
  await di("almuerzo 20 dólares guardar cambio"); assert.deepEqual(await p.evaluate(() => S.tx.map(x => [x.a, x.n])), [[80000, "Almuerzo"]]);
  // Pesos sin país conocido y app en dólares: no guarda sola.
  await p.evaluate(() => { S.cur = "USD"; Object.defineProperty(navigator, "languages", { value: ["es-419"] }); }); await di("taxi 15 mil pesos guardar cambio"); assert.equal(await cuantos(p), 1); assert.match(await p.locator("#app").innerText(), /qué país/);
});
prueba("ajustes por voz: el micrófono de abajo dicta desde cualquier pantalla", async (p, c) => {
  // Un micrófono de mentira que entrega la frase de window.DICE.
  await c.addInitScript(() => { window.SpeechRecognition = window.webkitSpeechRecognition = class { start() { window.OYE = this; } abort() { } }; });
  await p.reload(); const b = p.locator("#mic [data-a=mic]"), oir = q => p.evaluate(q => { const r = [[{ transcript: q }]]; OYE.onresult({ results: r }); }, q), txt = () => p.locator("#app").innerText();
  for (const x of ["res", "his", "met", "reg", "div", "aju"]) {
    await p.click(`[data-a=tab][data-v=${x}]`); assert.ok(await b.isVisible(), x);
    const [m, t] = [await b.boundingBox(), await p.locator("#tabs").boundingBox()]; assert.ok(m.y + m.height <= t.y, "no tapa el menú");
  }
  await p.click("[data-a=tab][data-v=res]"); await b.click(); assert.match(await txt(), /Escuchando/); assert.match(await b.innerText(), /Detener/);
  await oir("almuerzo 20 mil guardar cambio"); assert.equal(await cuantos(p), 1);
  await p.click("[data-a=tab][data-v=met]"); await b.click(); await oir("tema oscuro"); assert.equal(await p.evaluate(() => S.th), "dark");
  await p.click("[data-a=tab][data-v=aju]"); await b.click(); await oir("ocio 12 por ciento"); assert.deepEqual(await p.evaluate(() => [T, S.p.ocio]), ["aju", 12]);
  await b.click(); await oir("taxi 15 mil"); assert.equal(await p.evaluate(() => T), "reg"); assert.equal(await p.inputValue("#ra"), "15000");
  await b.click(); await b.click(); assert.match(await b.innerText(), /Dictar/); // el segundo toque lo detiene
  await p.locator("#rn").focus(); assert.ok(!await b.isVisible()); // no estorba al escribir
});
prueba("bloquea con PIN, cifra lo guardado y vuelve a abrir", async p => {
  await anotar(p, "4321", "Secreto"); await p.evaluate(() => lkDo("pin"));
  await p.fill("#lki", "482915"); await p.fill("#lkj", "482915"); if (await p.locator("#lkj").count()) await p.click("#lkgo").catch(() => {});
  await p.waitForSelector("#lkc"); await p.check("#lkk"); await p.click("#lkgo"); await p.waitForFunction(() => DK && !LS);
  const disco = await p.evaluate(() => JSON.stringify(localStorage)); assert.ok(!disco.includes("Secreto")); assert.ok(!disco.includes("mp_v1"));
  await p.reload(); assert.equal(await cuantos(p), 0);
  await p.fill("#lki", "111222"); await p.waitForFunction(() => /incorrecto/.test(document.body.innerText)); assert.equal(await cuantos(p), 0);
  await p.fill("#lki", "482915"); await p.waitForFunction(() => S.tx.length === 1 && S.tx[0].n === "Secreto");
});
prueba("restaura una copia buena y rechaza una alterada", async p => {
  await anotar(p, "50", "Copia"); const r = await p.evaluate(() => {
    const x = JSON.parse(JSON.stringify(S)); bkRead(JSON.stringify(x)); const buena = !!BR;
    x.cats[0].col = '"><img src=x onerror=alert(1)>'; bkRead(JSON.stringify(x)); return [buena, !!BR];
  }); assert.deepEqual(r, [true, false]);
});
prueba("un código escondido en una nota no corre", async p => {
  await anotar(p, "50", '<img src=x onerror="window.MAL=1">'); await p.click("[data-a=tab][data-v=his]");
  assert.equal(await p.locator("#app img").count(), 0); assert.equal(await p.evaluate(() => window.MAL), undefined);
});
prueba("las reglas de la página bloquean código metido a la fuerza", async (p, c, malos) => {
  await p.evaluate(() => {
    const s = document.createElement("script"); s.textContent = "window.MAL=1"; document.body.append(s);
    const f = document.createElement("iframe"); f.srcdoc = "<script>parent.MAL=2</" + "script>"; document.body.append(f);
    const d = document.createElement("div"); d.innerHTML = '<img src="data:x" onerror="window.MAL=3">'; document.body.append(d);
  });
  await p.waitForFunction(() => true); await new Promise(ok => setTimeout(ok, 500));
  assert.equal(await p.evaluate(() => window.MAL), undefined); assert.ok(malos.length >= 2); malos.length = 0;
});
prueba("todas las pantallas abren en los tres idiomas", async p => {
  for (const l of ["es", "en", "pt"]) for (const v of ["res", "his", "met", "reg", "div", "aju", "plan"]) {
    await p.evaluate(([l, v]) => { S.lang = l; T = v; R(); }, [l, v]); assert.ok((await p.locator("#app").innerText()).length > 40, l + v);
  }
});
prueba("no se abre dentro de otra página", async (p, c, malos) => {
  await p.goto(URL_ + "/marco"); const f = p.frameLocator("iframe");
  await f.locator("a", { hasText: "Abrir Mis Cuentas Claras" }).waitFor(); assert.equal(await f.locator("#tabs button").count(), 0);
  assert.equal(malos.length, 1); malos.length = 0;
}, { armar: false });
// Facturas inventadas, hechas para estas pruebas.
const factura = async (p, n, boton = "ftg") => { const [e] = await Promise.all([p.waitForEvent("filechooser"), p.click(`[data-a=${boton}]`)]); await e.setFiles(typeof n === "string" ? path.join(__dirname, "facturas", n) : n); };
const leida = p => p.locator("#app [role=status]").filter({ hasText: /Leí:|No pude|No se pudo/ }).innerText({ timeout: 40000 });
prueba("lee la foto de una factura sin enviarla y no guarda sola", async p => {
  const fuera = []; p.on("request", r => { const u = new URL(r.url()); if (/^http/.test(u.protocol) && u.hostname !== "localhost" && !/goatcounter/.test(u.hostname) || r.method() !== "GET") fuera.push(r.url()); });
  await p.evaluate(() => { S.cur = "MXN"; R(); });
  await factura(p, "factura-sombra.jpg", "ftc"); assert.match(await leida(p), /Leí: .*312/);
  assert.deepEqual(await p.evaluate(() => [$("#ra").value, $("#rd").value, $("#rn").value, $("#rc").value]), ["312.5", "2026-12-15", "FARMACIA SAN MIGUEL", "fijos"]);
  assert.equal(await cuantos(p), 0); assert.deepEqual(fuera, []);
  await p.click("[data-a=add]"); assert.deepEqual(await p.evaluate(() => S.tx.map(x => x.a)), [312.5]);
});
prueba("cancelar la lectura no cambia el formulario y un archivo dañado avisa", async p => {
  await p.fill("#ra", "777"); await factura(p, "factura-nitida.jpg"); await p.click("[data-a=ftx]");
  await p.waitForTimeout(1500); assert.equal(await p.inputValue("#ra"), "777"); assert.equal(await p.locator("#ftp").count(), 0);
  await factura(p, { name: "x.jpg", mimeType: "image/jpeg", buffer: Buffer.from("nada") });
  assert.match(await leida(p), /No pude leer/); assert.equal(await p.inputValue("#ra"), "777");
});
prueba("saca el total, la fecha y el comercio del texto de una factura", async p => {
  const lee = (q, l = "es") => p.evaluate(([q, l]) => { S.lang = l; const r = ftParse(q, new Date(2026, 11, 31)); S.lang = "es"; return [r.a, r.d, r.n, r.ok]; }, [q, l]);
  assert.deepEqual(await lee("TIENDA EL SOL\nVencimiento Timbrado: 31/12/2030\nFecha de emisión: 08/11/2026\nSUBTOTAL 45.900\nIVA 2.850\nTOTAL A PAGAR $ 48.750\nEFECTIVO 50.000\nCAMBIO 1.250"), [48750, "2026-11-08", "TIENDA EL SOL", 1]);
  assert.deepEqual(await lee("TIENDA EL SOL\nSUBTOTAL 45.900\nIVA 2.850\nTOTAL $ 438.750\nEFECTIVO 50.000\nCAMBIO 1.250"), [438750, "", "TIENDA EL SOL", 0]);
  assert.deepEqual(await lee("CORNER MARKET\n12/09/2026\nTOTAL 1,227.36", "en"), [1227.36, "2026-12-09", "CORNER MARKET", 1]);
  assert.deepEqual(await lee("Acme Servicios S.A.\n5 DIC 2026\nIVA 10% TOTAL\nTotal 7.105,00"), [7105, "2026-12-05", "Acme Servicios S.A.", 1]);
  assert.equal((await lee("EL SOL MARKET\nSUBTOTAL 25.68\nTAX 1.68\nTOTAL 27.30"))[3], 0);
  assert.deepEqual(await lee("31/02/2026\nhola"), [0, "", "", 1]);
  assert.equal(await p.evaluate(() => { const k = Object.keys(D.en).filter(x => /factura|foto|lector/i.test(x)); return k.every(x => D.pt[x]); }), true);
});
prueba("lee facturas sin internet después del primer uso", async (p, c) => {
  await conCopia(p); await p.evaluate(() => { S.done = 1; S.cur = "COP"; S.inc = 2000000; save(); T = "reg"; R(); });
  await factura(p, "factura-nitida.jpg"); assert.match(await leida(p), /48\D?750/);
  await c.setOffline(true); await p.reload(); await p.evaluate(() => { T = "reg"; R(); });
  await factura(p, "factura-nitida.jpg"); assert.match(await leida(p), /48\D?750/);
}, { sw: "allow", armar: false });
const conCopia = async p => { await p.goto(URL_); await p.waitForFunction(() => !!navigator.serviceWorker.controller); };
prueba("sin internet abre, guarda un gasto y lo conserva", async (p, c) => {
  await conCopia(p); await c.setOffline(true); await p.reload(); await p.locator("#app button").first().waitFor();
  await p.evaluate(() => { S.done = 1; S.cur = "COP"; S.inc = 2000000; save(); T = "reg"; R(); });
  await anotar(p, "20000", "Café"); assert.equal(await cuantos(p), 1);
  await p.reload(); assert.equal(await cuantos(p), 1);
  assert.ok(await p.evaluate(async () => (await document.fonts.load('700 20px "Bricolage Grotesque"')).length));
  for (const v of ["res", "his", "met", "reg", "div", "aju", "plan"]) {
    await p.evaluate(v => { T = v; R(); }, v); assert.ok((await p.locator("#app").innerText()).length > 40, v);
  }
}, { sw: "allow", armar: false });
prueba("abre con wifi o señal sin datos (la red se queda colgada)", async (p, c) => {
  await conCopia(p); await p.close(); colgada = true;
  try {
    for (const u of ["/", "/?src=play", "/index.html"]) {
      const q = await c.newPage(); await q.goto(URL_ + u, { timeout: 4000 }); await q.locator("#app button").first().waitFor({ timeout: 4000 }); await q.close();
    }
  } finally { colgada = false; }
}, { sw: "allow", armar: false });
prueba("la app instalada se actualiza sola a la versión nueva", async p => {
  await conCopia(p); swNuevo = "cc-nueva";
  try {
    await p.reload();
    await p.waitForFunction(async () => { const k = await caches.keys(); return k.includes("cc-nueva") && !k.some(x => /^cc-v/.test(x)); });
    await p.locator("#app button").first().waitFor();
  } finally { swNuevo = ""; }
}, { sw: "allow", armar: false });
// Imita el menú Compartir de Android: envía el formulario del manifiesto desde una página sin reglas propias.
const compartir = async (p, texto, foto) => {
  await p.goto(URL_ + "/otra-app"); const b = foto && fs.readFileSync(path.join(__dirname, "facturas", foto)).toString("base64");
  await Promise.all([p.waitForURL(u => !/otra-app|compartido/.test(u.href)), p.evaluate(([q, b]) => {
    const f = document.createElement("form"); f.method = "post"; f.enctype = "multipart/form-data"; f.action = "/compartir";
    const i = document.createElement("input"); i.name = "texto"; i.value = q; f.append(i);
    if (b) { const g = document.createElement("input"), d = new DataTransfer(); g.type = "file"; g.name = "fotos"; d.items.add(new File([Uint8Array.from(atob(b), x => x.charCodeAt(0))], "a.jpg", { type: "image/jpeg" })); g.files = d.files; f.append(g); }
    document.body.append(f); f.submit();
  }, [texto, b])]);
};
const armada = async p => { await conCopia(p); await p.evaluate(() => { S.done = 1; S.cur = "COP"; S.inc = 2000000; save(); }); };
const copias = p => p.evaluate(async () => (await caches.keys()).includes("cc-compartir"));
prueba("recibe texto compartido, llena el gasto y no obedece órdenes del texto", async p => {
  await armada(p); await compartir(p, "Banco: Compraste $45.900,00 en EXITO CALLE 80 con tu T.Deb *1234, el 30/12/2026. Saldo $900.000. Dudas 018000931987");
  await p.waitForSelector("#ra"); await p.waitForFunction(() => $("#ra").value);
  assert.deepEqual(await p.evaluate(() => [$("#ra").value, $("#rd").value, $("#rn").value]), ["45900", "2026-12-30", "EXITO CALLE 80"]);
  assert.equal(await cuantos(p), 0); assert.equal(await copias(p), false);
  await compartir(p, "tema oscuro"); await p.waitForFunction(() => VZ.m); assert.equal(await p.evaluate(() => S.th), "");
  await compartir(p, "almuerzo 20 mil guardar cambio"); await p.waitForFunction(() => VZ.m); assert.equal(await cuantos(p), 0); assert.equal(await p.inputValue("#ra"), "20000");
}, { sw: "allow", armar: false });
prueba("recibe una foto compartida y con PIN espera a desbloquear", async p => {
  await armada(p); await compartir(p, "", "factura-nitida.jpg"); assert.match(await leida(p), /48\D?750/); assert.equal(await copias(p), false);
  await p.evaluate(() => lkDo("pin")); await p.fill("#lki", "482915"); await p.fill("#lkj", "482915"); if (await p.locator("#lkj").count()) await p.click("#lkgo").catch(() => {});
  await p.waitForSelector("#lkc"); await p.check("#lkk"); await p.click("#lkgo"); await p.waitForFunction(() => DK && !LS);
  await p.goto(URL_ + "/otra-app"); await p.evaluate(() => { const f = document.createElement("form"); f.method = "post"; f.enctype = "multipart/form-data"; f.action = "/compartir"; f.innerHTML = '<input name="texto" value="taxi 15 mil">'; document.body.append(f); f.submit(); });
  await p.waitForSelector("#lki"); assert.equal(await copias(p), true); assert.equal(await p.locator("#ra").count(), 0);
  await p.fill("#lki", "482915"); await p.waitForFunction(() => $("#ra") && $("#ra").value === "15000"); assert.equal(await copias(p), false);
}, { sw: "allow", armar: false });
prueba("entiende mensajes de bancos y no confunde saldos ni teléfonos", async p => {
  const lee = q => p.evaluate(q => { const r = shMsg(q); return [r.t, r.a, r.n]; }, q);
  for (const [q, r] of [
    ["Recibiste $1.250.000 de ANA GOMEZ en tu cuenta *9911. Llama al 6013430000", ["in", 1250000, "ANA GOMEZ"]],
    ["Saldo disponible: $300.000. Pago por $12.500 a TIENDA D1", ["out", 12500, "TIENDA D1"]],
    ["Transferiste $ 50.000 a Luis Perez desde tu cuenta 1234567890", ["out", 50000, "Luis Perez"]],
    ["Tu clave es 884213, no la compartas con nadie. Línea 018000912345", ["out", 0, ""]],
  ]) assert.deepEqual(await lee(q), r, q);
  await p.fill("#voq", "Compraste $45.900 en EXITO con tu tarjeta *1234. Dudas llama al 018000931987"); await p.click("[data-a=vou]");
  assert.equal(await p.inputValue("#ra"), "45900");
  assert.equal(await p.evaluate(() => { shUse('Compra $900 en <img src=x onerror="window.MAL=1">X'); shUse('Compra $900 en X<img src=x onerror="window.MAL=1">'); return $("#app").querySelectorAll("img").length; }), 0);
});
prueba("el botón de cámara ofrece foto, imagen, pegar y escribir desde cualquier pantalla", async (p, c) => {
  await c.grantPermissions(["clipboard-read", "clipboard-write"]);
  for (const x of ["res", "his", "met", "reg", "div", "aju"]) {
    await p.click(`[data-a=tab][data-v=${x}]`); await p.click("#mic .mas"); assert.equal(await p.locator("#mnu button").count(), 4, x);
    for (const b of await p.locator("#mnu button").all()) { const m = await b.boundingBox(); assert.ok(m.x >= 0 && m.y >= 0 && m.height >= 44); }
    await p.keyboard.press("Escape"); assert.equal(await p.locator("#mnu").count(), 0);
  }
  await p.click("[data-a=tab][data-v=res]"); await p.click("#mic .mas"); await p.evaluate(() => navigator.clipboard.writeText("Pagaste $8.000 en PANADERIA SOL")); await p.click("[data-a=pgt]");
  await p.waitForFunction(() => $("#ra") && $("#ra").value === "8000"); assert.equal(await p.locator("#mnu").count(), 0); assert.equal(await cuantos(p), 0);
  await p.click("[data-a=tab][data-v=met]"); await p.click("#mic .mas"); await p.click("[data-a=esf]"); assert.equal(await p.evaluate(() => document.activeElement.id), "voq");
  await p.click("[data-a=tab][data-v=his]"); await p.click("#mic .mas"); await factura(p, "factura-nitida.jpg"); assert.match(await leida(p), /48\D?750/);
});
prueba("modo claro, oscuro y automático", async p => {
  const ve = () => p.evaluate(() => [S.th, getComputedStyle(document.body).backgroundColor, document.querySelector("meta[name=theme-color]").content]);
  const CLARO = ["rgb(234, 246, 240)", "#0f4a33"], OSCURO = ["rgb(14, 23, 20)", "#0e1714"], op = v => p.locator(`.tha [data-v="${v}"]`);
  await p.emulateMedia({ colorScheme: "light" }); await p.click("[data-a=tab][data-v=res]"); assert.deepEqual(await ve(), ["", ...CLARO]);
  await p.click(".hth [data-a=th]"); assert.deepEqual(await ve(), ["dark", ...OSCURO]);
  await p.reload(); assert.deepEqual(await ve(), ["dark", ...OSCURO], "se recuerda al volver a abrir");
  await p.click("[data-a=tab][data-v=aju]"); assert.equal(await op("dark").getAttribute("aria-pressed"), "true");
  await p.emulateMedia({ colorScheme: "dark" }); await op("light").click(); assert.deepEqual(await ve(), ["light", ...CLARO], "manda la elección, no el teléfono");
  await op("").click(); assert.deepEqual(await ve(), ["", ...OSCURO]);
  await p.click("[data-a=tab][data-v=res]"); await p.emulateMedia({ colorScheme: "light" });
  await p.waitForFunction(() => document.querySelector(".hth [data-a=th]").dataset.v === "dark"); assert.deepEqual(await ve(), ["", ...CLARO], "sigue al teléfono");
});
prueba("tema rosa con dorado", async p => {
  const ve = () => p.evaluate(() => [S.th, getComputedStyle(document.body).backgroundColor, document.querySelector("meta[name=theme-color]").content]), ROSA = ["rose", "rgb(253, 226, 234)", "#b23a63"];
  await p.emulateMedia({ colorScheme: "dark" }); await p.click("[data-a=tab][data-v=aju]"); await p.click('.tha [data-v="rose"]');
  assert.deepEqual(await ve(), ROSA, "manda la elección, no el teléfono"); assert.equal(await p.locator('.tha [data-v="rose"]').getAttribute("aria-pressed"), "true");
  await p.reload(); assert.deepEqual(await ve(), ROSA, "se recuerda al volver a abrir");
  await p.click("[data-a=tab][data-v=res]"); await p.click(".hth [data-a=th]"); assert.equal((await ve())[0], "dark");
  await p.click(".hth [data-a=th]"); assert.deepEqual(await ve(), ROSA, "del oscuro vuelve al rosa, no al verde");
  await p.click("[data-a=tab][data-v=aju]"); await p.setViewportSize({ width: 320, height: 800 });
  assert.equal(await p.evaluate(() => [...document.querySelectorAll(".tha .seg button")].every(b => b.scrollWidth <= b.clientWidth)), true, "los nombres caben en teléfonos angostos");
});
prueba("la tarjeta del Resumen no se monta sobre el menú de abajo", async p => {
  await p.click("[data-a=tab][data-v=res]");
  const tapado = await p.evaluate(() => { const m = document.querySelector("#tabs").getBoundingClientRect(), b = document.querySelector(".hbg"); document.querySelector(".hero").style.marginTop = "1500px"; scrollBy(0, b.getBoundingClientRect().top - m.top - 8); const r = b.querySelector(".big").getBoundingClientRect(); return !document.elementFromPoint(r.left + 20, r.top + r.height / 2).closest("#tabs"); });
  assert.equal(tapado, false);
});
prueba("los montos grandes no se cortan en teléfonos angostos", async (p, c) => {
  for (const [w, inc] of [[412, 2400000], [360, 2400000], [360, 98765432], [320, 98765432]]) {
    await p.setViewportSize({ width: w, height: 800 });
    const mal = await p.evaluate(inc => {
      S.inc = inc; S.tx = [{ id: 1, d: td(), ac: S.acc[0].id, ic: "", t: "out", c: "fijos", s: "", dt: "", a: Math.round(inc / 2), n: "" }]; const mal = [];
      const fuera = (sel, lim) => document.querySelectorAll(sel).forEach(e => { const r = document.createRange(); r.selectNodeContents(e); if (r.getBoundingClientRect().right > lim + .5) mal.push(e.textContent); });
      T = "res"; R(); const h = document.querySelector(".hero"), b = h.getBoundingClientRect(); fuera(".hero .kv div", b.right - parseFloat(getComputedStyle(h).paddingRight));
      T = "aju"; OP.p = true; R(); fuera("[data-s=p] .xr b", document.querySelector("#app").getBoundingClientRect().right - 16); return mal;
    }, inc);
    assert.deepEqual(mal, [], `${w}px con ${inc}`);
  }
});
for (const f of ["inicio", "descargar", "privacidad", "roadmap"])
  prueba(`${f}.html abre sin que sus reglas bloqueen nada`, async p => { await p.goto(`${URL_}/${f}.html`); assert.ok((await p.locator("body").innerText()).length > 100); }, { armar: false });
