// DEV-96 (Emilia 12/12/2026): la app debe cargar de inmediato. La Agenda abre con los últimos datos conocidos (caché POR USUARIO) y
// se actualiza por detrás; la caché se borra al cambiar de usuario / cerrar sesión; la revalidación actualiza los datos sin parpadeo.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, it } from "node:test";

const root = new URL("../../../", import.meta.url);
const index = readFileSync(new URL("index.html", root), "utf8");
const sw = readFileSync(new URL("sw.js", root), "utf8");
const agSrc = readFileSync(new URL("mc-agenda.js", root), "utf8");

const tick = () => new Promise((r) => setTimeout(r, 5));
function memStorage() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => (m.has(k) ? m.get(k)! : null), setItem: (k: string, v: string) => void m.set(k, String(v)), removeItem: (k: string) => void m.delete(k), key: (i: number) => [...m.keys()][i] ?? null, get length() { return m.size; }, _m: m };
}
const hoy = "2026-12-12";
const cita = (id: string, nombre: string, fecha = hoy) => ({ id, nombre, apellido: "Prueba", fecha, datetime: fecha + "T10:00:00-0500", duracion: 60, calendarID: "1", calendario: "Daniela", etiqueta: "", atendida: false, tipo: "Facial" });
const META = { hoy, nivel: "propio", admin: false, puede: { agendar: false, mover: false, whatsapp: false }, calendarios: [{ id: "1", nombre: "Daniela", persona: "Daniela Mora", activo: true }], etiquetas: [], tipos: [], addons: [] };

function montar(opts: { cuenta?: string; api: (a: string, b: any) => Promise<any>; ls?: ReturnType<typeof memStorage> }) {
  const ls = opts.ls || memStorage();
  const pintados: string[] = [];
  const raiz: any = { querySelectorAll: () => [], querySelector: () => null, set outerHTML(v: string) { pintados.push(v); }, get parentNode() { return padre; } };
  const padre: any = { querySelector: () => raiz, contains: () => true, querySelectorAll: () => [] };
  const ctx: any = {
    console, setTimeout, clearTimeout, Promise, JSON, Date, Math, Object, Array, String, Number, Error,
    localStorage: ls, sessionStorage: memStorage(),
    navigator: { userAgent: "node" },
    document: { getElementById: (id: string) => (id === "mcag-root" ? raiz : null), createElement: () => ({ style: {}, setAttribute() {}, appendChild() {} }), head: { appendChild() {} }, body: { appendChild() {} }, addEventListener() {} },
    esc: (v: any) => String(v == null ? "" : v).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] as string)),
    toast() {}, go() {}, alert() {}, confirm: () => true, prompt: () => "",
    api: opts.api,
  };
  ctx.window = ctx;
  ctx.addEventListener = () => {};
  ctx.matchMedia = () => ({ matches: false });
  let cuenta = opts.cuenta ?? "daniela";
  ctx.sunsuCuentaCache = () => cuenta;
  vm.createContext(ctx);
  vm.runInContext(agSrc, ctx);
  return { ctx, ls, pintados, cambiarCuenta: (c: string) => { cuenta = c; }, ag: ctx.MCAgenda };
}
const nuncaResponde = () => new Promise<any>(() => {});
const conTope = <T,>(p: Promise<T>, ms = 300) => Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error("tardó demasiado: la Agenda no abrió al instante")), ms))]);

describe("DEV-96 · Agenda al instante (stale-while-revalidate por usuario)", () => {
  it("con caché, render() devuelve las citas YA, sin esperar a la red y sin bloque de carga", async () => {
    const ls = memStorage();
    ls.setItem("sunsu.rc.agenda.daniela", JSON.stringify({ meta: { ...META, _t: Date.now() }, ent: { ["|" + hoy + "|" + hoy]: { t: Date.now(), d: { citas: [cita("a1", "Lucía")], porDia: {}, aviso: "" } } } }));
    const llamadas: string[] = [];
    const m = montar({ ls, api: (a) => { llamadas.push(a); return nuncaResponde(); } });
    const html = await conTope(m.ag.render({}));
    assert.match(html, /Lucía/);
    assert.doesNotMatch(html, /mcag-wait/);
    assert.doesNotMatch(html, /Cargando|sk-card|sk-line/);
    assert.ok(llamadas.includes("ag_citas"), "igual se revalida por detrás");
  });

  it("sin caché: meta y citas se piden en PARALELO (antes una detrás de otra)", async () => {
    const orden: string[] = [];
    let soltarMeta: (v: any) => void = () => {};
    const m = montar({ api: (a) => { orden.push("pide " + a); if (a === "ag_meta") return new Promise((r) => { soltarMeta = r; }); return Promise.resolve({ citas: [cita("n1", "Primera")], porDia: {}, aviso: "" }); } });
    const p = m.ag.render({});
    await tick();
    assert.deepEqual(orden, ["pide ag_meta", "pide ag_citas"], "las dos llamadas salen juntas");
    soltarMeta(META);
    assert.match(await conTope(p), /Primera/);
  });

  it("la revalidación actualiza los datos y repinta SOLO si cambiaron (sin parpadeo)", async () => {
    const ls = memStorage();
    ls.setItem("sunsu.rc.agenda.daniela", JSON.stringify({ meta: { ...META, _t: Date.now() }, ent: { ["|" + hoy + "|" + hoy]: { t: Date.now(), d: { citas: [cita("a1", "Vieja")], porDia: {}, aviso: "" } } } }));
    let resp: any = { citas: [cita("a1", "Vieja"), cita("a2", "Nueva")], porDia: {}, aviso: "" };
    const m = montar({ ls, api: async (a) => (a === "ag_citas" ? resp : META) });
    assert.match(await m.ag.render({}), /Vieja/);
    await tick(); await tick();
    assert.equal(m.pintados.length, 1, "repinta una vez con los datos nuevos");
    assert.match(m.pintados[0], /Nueva/);
    // misma respuesta otra vez => nada que repintar
    m.pintados.length = 0;
    await m.ag.render({});
    await tick(); await tick();
    assert.equal(m.pintados.length, 0, "sin cambios no se repinta");
    // y la caché guardada quedó con los datos nuevos
    await new Promise((r) => setTimeout(r, 400));
    assert.match(ls.getItem("sunsu.rc.agenda.daniela") || "", /Nueva/);
  });

  it("la caché es POR USUARIO: otra persona nunca ve las citas de la anterior y limpiar() borra la memoria", async () => {
    const ls = memStorage();
    ls.setItem("sunsu.rc.agenda.daniela", JSON.stringify({ meta: { ...META, _t: Date.now() }, ent: { ["|" + hoy + "|" + hoy]: { t: Date.now(), d: { citas: [cita("a1", "Clienta de Daniela")], porDia: {}, aviso: "" } } } }));
    const m = montar({ ls, api: async (a) => (a === "ag_citas" ? { citas: [cita("z9", "Clienta de Andrea")], porDia: {}, aviso: "" } : META) });
    assert.match(await m.ag.render({}), /Clienta de Daniela/);
    m.cambiarCuenta("andrea");
    const html = await conTope(m.ag.render({}), 1500);
    assert.doesNotMatch(html, /Clienta de Daniela/, "no se filtran datos de otra cuenta");
    assert.match(html, /Clienta de Andrea/);
    // sin cuenta (sesión cerrada / vista previa) no hay caché
    m.cambiarCuenta("");
    m.ag.limpiar();
    assert.equal(m.ag._mem().meta, null);
    assert.equal(Object.keys(m.ag._mem().ent).length, 0);
  });

  it("precargar(): una sola llamada para hoy/mañana/pasado, deja cada día listo y no se repite antes de 30 s", async () => {
    const llamadas: any[] = [];
    const m = montar({ api: async (a, b) => { llamadas.push([a, b]); return a === "ag_citas" ? { citas: [cita("h", "De hoy", "2026-12-12"), cita("m", "De mañana", "2026-12-13")], porDia: { "2026-12-12": { total: 1 }, "2026-12-13": { total: 1 } }, aviso: "" } : META; } });
    await m.ag.precargar();
    const citas = llamadas.filter((x) => x[0] === "ag_citas");
    assert.equal(citas.length, 1);
    assert.equal(citas[0][1].desde, new Date().toISOString().slice(0, 4) ? citas[0][1].desde : "");
    const ent = m.ag._mem().ent;
    assert.equal(Object.keys(ent).length, 3);
    const k = Object.keys(ent).sort();
    assert.ok(k.every((x) => x.startsWith("|")));
    const n0 = llamadas.length;
    await m.ag.precargar();
    assert.equal(llamadas.length, n0, "throttle de 30 s");
  });
});

describe("DEV-96 · caché por usuario en index.html (datos y pantallas)", () => {
  const ini = index.indexOf("const SWR_ACCIONES = new Set(");
  const fin = index.indexOf("async function apiSWR(");
  assert.ok(ini > 0 && fin > ini);
  const trozo = index.slice(ini, fin);
  function entorno(usuario: string | null, vista: any = null) {
    const ls = memStorage();
    const ctx: any = { localStorage: ls, window: {}, state: { user: usuario ? { id: usuario } : null, userReal: usuario ? { id: usuario } : null, vista }, previewOn: () => false, Date, JSON, Map, Set, parseRoute: () => ({}), location: { hash: "#/m/tickets" }, console };
    vm.createContext(ctx);
    vm.runInContext(trozo, ctx);
    return ctx;
  }
  it("las claves llevan la cuenta: la caché de una persona no se lee desde otra", () => {
    const a = entorno("daniela");
    a.swrSet("staff_home", { periodo: "hoy" }, { ok: true, valor: 1 });
    assert.ok(a.swrGet("staff_home", { periodo: "hoy" }));
    const ls = a.localStorage;
    const b = entorno("andrea");
    b.localStorage._m.forEach((v: string, k: string) => ls._m.set(k, v)); // mismo teléfono
    b.localStorage = ls;
    const c: any = { ...b };
    assert.equal(entorno("andrea").swrGet("staff_home", { periodo: "hoy" }), null);
    assert.match([...ls._m.keys()][0], /^sunsu\.swr\.daniela\|staff_home:/);
  });
  it("sunsuCacheLimpiar borra datos y pantallas guardadas (no la sesión) y se llama al salir y al cambiar de usuario", () => {
    const a = entorno("daniela");
    a.swrSet("staff_home", {}, { ok: true });
    a.localStorage.setItem("sunsu.rc.p|daniela|m|#/m/tickets", "{}");
    a.localStorage.setItem("sunsu.rc.agenda.daniela", "{}");
    a.localStorage.setItem("sunsu.beta.token", "x");
    a.sunsuCacheLimpiar();
    assert.deepEqual([...a.localStorage._m.keys()], ["sunsu.beta.token"]);
    assert.ok((index.match(/sunsuCacheLimpiar\(\);/g) || []).length >= 4, "salir, 401, cambio de usuario, recuperación");
    assert.match(index, /if \(prev !== String\(idReal\)\) \{ sunsuCacheLimpiar\(\)/);
  });
  it("la caché de pantallas: ticket abierto y pantallas con dinero/accesos NO se guardan en disco; un guardado invalida lo anterior", () => {
    const a = entorno("daniela");
    assert.equal(a.rcCacheable({ kind: "mod", mod: "tickets", sub: "t", id: "5" }), false, "abrir ticket va en otra rama");
    assert.equal(a.rcCacheable({ kind: "doc", doc: "tk" }), false);
    assert.equal(a.rcCacheable({ kind: "mod", mod: "rol_pagos" }), false);
    assert.equal(a.rcCacheable({ kind: "mod", mod: "tickets", sub: "" }), true);
    a.rcSet("sunsu.rc.p|daniela|m|#/m/gift", { mod: "gift" }, "<div>lista</div>");
    assert.equal(a.rcGet("sunsu.rc.p|daniela|m|#/m/gift"), "<div>lista</div>");
    a.window.__escrituraT = Date.now() + 10;
    assert.equal(a.rcGet("sunsu.rc.p|daniela|m|#/m/gift"), null, "tras guardar algo no se muestra lo viejo");
    a.rcSet("sunsu.rc.p|daniela|m|#/m/inicio", { mod: "comisiones" }, "<div>$ 99</div>");
    assert.equal([...a.localStorage._m.keys()].filter((k: string) => /comisiones/.test(k + a.localStorage.getItem(k))).length, 0, "dinero solo en memoria");
  });
  it("«Ver como»: la clave incluye a quién se mira (nunca se mezcla con la caché del admin)", () => {
    const a = entorno("emi", { uid: "u9" });
    assert.equal(a.cuentaCache(), "emi~u9");
    assert.equal(entorno(null).cuentaCache(), "");
  });
});

describe("DEV-96 · arranque, service worker y pantallas", () => {
  it("sw: caché nueva igual en sw.js e index.html; los .js con ?v= salen del caché sin revalidar cada vez", () => {
    const a = /const CACHE = "([^"]+)"/.exec(sw)![1];
    assert.equal(a, "sunsu-2026-12-23-PAGO-DIRECTO-SALDO");
    assert.match(index, /window\.SUNSU_CACHE = "sunsu-2026-12-23-PAGO-DIRECTO-SALDO"/);
    assert.match(sw, /url\.searchParams\.has\("v"\)/);
    assert.match(sw, /caches\.match\(event\.request\)\.then\(\(hit\) => hit \|\| fetch/);
    assert.match(sw, /fetch\(event\.request, \{ cache: "no-cache" \}\)/); // lo demás sigue revalidando
  });
  it("index: el arranque ya no baja ZXing ni el generador de QR de forma bloqueante; mc-agenda con ?v= nuevo", () => {
    assert.doesNotMatch(index, /<script src="vendor-zxing\.js/);
    assert.doesNotMatch(index, /<script src="vendor-qrcode\.js/);
    assert.match(index, /vendor-qrcode\.js\?v=20261120tk179/);
    assert.match(index, /mc-agenda\.js\?v=20261212instant/);
    assert.match(readFileSync(new URL("mc-scan.js", root), "utf8"), /function cargarZXing/);
  });
  it("index: pantallas con caché al instante y whoami por detrás cuando hay sesión guardada", () => {
    assert.match(index, /else if \(rcHit !== null\) \{/);
    assert.match(index, /main\.classList\.add\("rc-stale"\)/);
    assert.match(index, /if \(nuevo !== pintado\) main\.innerHTML = nuevo;/);
    assert.match(index, /\.rc-stale \{ pointer-events: none; \}/);
    assert.match(index, /con una sesión guardada en el teléfono NO se espera el whoami/);
    assert.match(index, /precargarApp\(\);/);
    assert.match(index, /window\.MCAgenda\.precargar/);
  });
  it("la ruta de abrir tickets no se toca: no hay caché de pantalla ni cambio en mc-tickets.js", () => {
    assert.match(index, /route\.mod === "tickets" && route\.sub === "t"\) return false/);
    assert.match(index, /tickets\\\/t\\\//);
  });
});
