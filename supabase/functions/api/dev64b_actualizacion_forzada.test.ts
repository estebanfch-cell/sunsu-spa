// DEV-64b (Emilia 2026-12-04): Andrea seguía viendo «Confirma de qué paquete se canjea la sesión» al editar un canje ya marcado
// (PQ-0009 / TK-SO-2101) porque su teléfono seguía con el JS viejo: beta-screens.js conservaba la misma URL (?v=) y el service worker
// la pedía con la caché HTTP normal (GitHub Pages: max-age=600); además la actualización dependía de tocar un banner.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const root = new URL("../../../", import.meta.url);
const file = (n: string) => readFileSync(new URL(n, root), "utf8");
const sw = file("sw.js");
const html = file("index.html");
const bs = file("beta-screens.js");

function fn(src: string, name: string): string {
  const i = src.indexOf("function " + name + "(");
  assert.ok(i >= 0, "falta " + name);
  let d = 0, k = src.indexOf("{", i);
  for (; k < src.length; k++) { const c = src[k]; if (c === "{") d++; else if (c === "}") { d--; if (d === 0) break; } }
  return src.slice(i, k + 1);
}

// Forma REAL de tk_get de TK-SO-2101 (Belén Calderón → anonimizada): paquete «SI, 2/3», facial canje $0 y una ampolla.
const tkGetReal = {
  ok: true, clave: "TK-SO-2101",
  ticket: { clave: "TK-SO-2101", nombre: "Clienta", apellido: "Prueba", cedula: "1700000000", cosmetologa: "Andrea Robles", paquete: "SI, 2/3", notas: "", recomendaciones: "", retorno: "" },
  lineas: [
    { tipo: "facial", sku: "05", nombre: "FACIAL PORCELANA", cantidad: 1, precio_unit: 0, canje: true },
    { tipo: "extra", sku: "15", nombre: "Ampolla Especial", cantidad: 1, precio_unit: 15 },
  ],
  paquete: { uso: "SI, 2/3" },
};

function front(extra = "") {
  const box = { innerHTML: "" };
  const sb: Record<string, unknown> = {
    console, window: {}, document: { getElementById: (id: string) => (id === "paq-conf" ? box : null) },
    toast: () => {}, go: () => {}, _tkEsc: (s: unknown) => String(s), _paqDuplicados: () => [], _paqPintarLista: () => {}, _paqHayVenta: () => false,
  };
  vm.createContext(sb);
  vm.runInContext("var T; " + fn(bs, "newT") + ";" + fn(bs, "_tkSkuForm") + ";" + fn(bs, "_tkCargarEdicion") + ";" + fn(bs, "_paqPintarConfirm") + ";T=newT();" + extra, sb);
  return { sb, box };
}

describe("DEV-64b editar un canje ya marcado con los datos reales de TK-SO-2101", () => {
  it("con el ticket real: ya marcado (verde), sin pedir elegir paquete/sesión", () => {
    const { sb, box } = front();
    (sb as { __d: unknown }).__d = tkGetReal;
    vm.runInContext("_tkCargarEdicion(__d,'TK-SO-2101'); _paqPintarConfirm();", sb);
    assert.equal(vm.runInContext("T.cobro", sb), "paquete");
    assert.equal(vm.runInContext("T._canjeYaMarcado", sb), "SI, 2/3");
    assert.equal(vm.runInContext("T.usoPaq", sb), "2/3");
    assert.match(box.innerHTML, /Ya marcado en este ticket \(sesión 2\/3\)/);
    assert.doesNotMatch(box.innerHTML, /Marca el paquete/);
  });
  it("cambiar la sesión ya marcada en una edición pide confirmar (nunca por un toque suelto)", () => {
    assert.match(bs, /editando un canje que YA tiene su sesión marcada[\s\S]{0,400}confirm\('Este ticket ya tiene marcada la sesión /);
  });
});

describe("DEV-64b la app nueva llega al teléfono (SW + URL del script)", () => {
  it("beta-screens.js cambia de URL en esta versión (si no, el navegador reusa el viejo hasta 10 min)", () => {
    assert.match(html, /beta-screens\.js\?v=20261224dashfresco/);
    assert.doesNotMatch(html, /beta-screens\.js\?v=20261202segwa/);
  });
  it("el SW revalida siempre los archivos de la app y el nuevo toma el control al instalar", () => {
    assert.match(sw, /fetch\(event\.request, \{ cache: "no-cache" \}\)/);
    assert.match(sw, /cache\.addAll\(FILES\.map\(\(u\) => new Request\(u, \{ cache: "reload" \}\)\)\)\)\.then\(\(\) => self\.skipWaiting\(\)\)/);
    assert.doesNotMatch(sw, /!self\.registration\.active\) return self\.skipWaiting/);
  });
  it("sw.js e index.html llevan el mismo nombre de caché", () => {
    const a = /const CACHE = "([^"]+)"/.exec(sw)![1];
    const b = /window\.SUNSU_CACHE = "([^"]+)"/.exec(html)![1];
    assert.equal(a, b);
    assert.equal(a, "sunsu-2026-12-23-PAGO-DIRECTO-SALDO");
  });
});

// Corre el SunsuUpdate REAL de index.html con un navegador falso.
function actualizador(opts: { hash: string; remote: string; local?: string; activo?: string; intento?: unknown; dirty?: boolean; edicion?: boolean }) {
  const i = html.indexOf("window.SunsuUpdate = (function () {");
  const j = html.indexOf("function mostrarNuevaVersion()", i);
  const code = html.slice(i, j);
  const store: Record<string, string> = {};
  if (opts.intento) store["sunsu.upd.try"] = JSON.stringify(opts.intento);
  const el = (): Record<string, unknown> => ({ hidden: true, style: {}, setAttribute() {}, querySelector: () => ({}), appendChild() {} });
  const state = { reloads: 0, banner: false, cachesBorradas: 0, listeners: {} as Record<string, () => void> };
  const sandbox: Record<string, unknown> = {
    console, Date, JSON, Promise, setTimeout: (f: () => void) => { void f; return 0; }, setInterval: () => 0, clearTimeout() {},
    window: { SUNSU_CACHE: opts.local ?? "v-old", _tkEdicion: opts.edicion ? { clave: "x" } : null, MCProductos: opts.dirty ? { isDirty: () => true } : undefined, addEventListener: (e: string, f: () => void) => { state.listeners[e] = f; } },
    location: { hash: opts.hash, search: "", pathname: "/", reload: () => { state.reloads++; } },
    history: { state: null, replaceState() {} },
    sessionStorage: { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { store[k] = v; }, removeItem: (k: string) => { delete store[k]; } },
    navigator: { serviceWorker: undefined },
    caches: { keys: () => Promise.resolve([]), delete: () => Promise.resolve(true) },
    fetch: () => Promise.resolve({ ok: true, text: () => Promise.resolve('const CACHE = "' + opts.remote + '";') }),
    document: {
      activeElement: opts.activo ? { tagName: opts.activo } : null, visibilityState: "visible", body: { appendChild() { state.banner = true; }, classList: { add() {}, remove() {} } },
      getElementById: () => null, querySelector: () => (opts.dirty ? {} : null), createElement: () => el(), addEventListener: (e: string, f: () => void) => { state.listeners["doc:" + e] = f; },
    },
  };
  sandbox.window = Object.assign(sandbox.window as object, { document: sandbox.document, location: sandbox.location });
  vm.createContext(sandbox);
  vm.runInContext(code + "; window.__upd = window.SunsuUpdate;", sandbox);
  return { sandbox, state, upd: (sandbox.window as { __upd: { pintar(): void; hay(): unknown; parseCache(t: string): string } }).__upd };
}
async function reabrir(o: Parameters<typeof actualizador>[0]) {
  const a = actualizador(o);
  // al volver a la app corre el chequeo REAL de versión (revisarSw) y, con versión nueva, pinta/actualiza
  (a.upd as unknown as { revisarVersionServidor(): void }).revisarVersionServidor();
  await new Promise((r) => setTimeout(r, 30));
  return a;
}

describe("DEV-64b reabrir la app: se actualiza sola si hay versión nueva y no hay un formulario en curso", () => {
  it("versión nueva + pantalla normal → recarga sola (sin tocar el banner)", async () => {
    const a = await reabrir({ hash: "#/m/inicio", remote: "v-new" });
    assert.equal(a.upd.hay(), "app");
    assert.equal(a.state.reloads, 1, "se recargó sola una vez");
    assert.equal(a.state.banner, false, "sin banner que tocar");
  });
  it("misma versión → no hace nada", async () => {
    const a = await reabrir({ hash: "#/m/inicio", remote: "v-old" });
    assert.equal(a.upd.hay(), null);
    assert.equal(a.state.reloads, 0);
  });
});

describe("DEV-64b la recarga automática no pisa un trabajo en curso", () => {
  const src = html.slice(html.indexOf("function puedeRecargarSolo()"), html.indexOf("function leerIntento()"));
  it("no se recarga sola con una edición de ticket, el formulario de ticket, un campo activo o cambios sin guardar", () => {
    for (const k of ["window._tkEdicion", "doc.{1,2}ov\\|s.{1,2}ticket|doc.{1,2}ov", "INPUT|TEXTAREA|SELECT", "data-dirty='1'", "MCProductos", "MCMaestro"]) assert.match(src, new RegExp(k));
  });
  it("no hay bucle: el intento 2 ya no insiste y el automático no pasa por «agotado»", () => {
    const p = html.slice(html.indexOf("function pintar()"), html.indexOf("function notarMotor"));
    assert.ok(p.indexOf("agotado()") < p.indexOf("puedeRecargarSolo()"), "agotado se revisa antes del automático");
    assert.match(p, /puedeRecargarSolo\(\)/);
    assert.doesNotMatch(p, /dismissed\(\)/);
    assert.match(html, /reabiertoTs = n;/);
  });
  it("una edición abierta (_tkEdicion) o un formulario NO se recarga: solo banner", async () => {
    const a = await reabrir({ hash: "#/doc/ov", remote: "v-new", edicion: true });
    assert.equal(a.state.reloads, 0);
    assert.equal(a.state.banner, true, "queda el banner");
  });
  it("un campo de texto activo o cambios sin guardar tampoco se recargan", async () => {
    assert.equal((await reabrir({ hash: "#/m/inicio", remote: "v-new", activo: "TEXTAREA" })).state.reloads, 0);
    assert.equal((await reabrir({ hash: "#/m/inicio", remote: "v-new", dirty: true })).state.reloads, 0);
  });
  it("tras 2 intentos para la misma versión no insiste (sin bucle)", async () => {
    const a = await reabrir({ hash: "#/m/inicio", remote: "v-new", intento: { t: "v-new|", n: 2 } });
    assert.equal(a.state.reloads, 0);
  });
});
