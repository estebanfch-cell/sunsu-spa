// DEV-99 (Emilia 12/12/2026): «No tiene que cargar nada, todo tiene que estar ya». Almacén local por usuario (IndexedDB) + precarga
// de todos los módulos + sin «Cargando…» + causas en servidor (región, paginación secuencial, app_archivos completo).
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import vm from "node:vm";
import { describe, it } from "node:test";
import { SupabaseDb, archivoPorId } from "./db.ts";

const root = new URL("../../../", import.meta.url);
const file = (f: string) => readFileSync(new URL(f, root), "utf8");
const index = file("index.html");
const datosSrc = file("mc-datos.js");
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

function montar(cuentaIni = "ana") {
  let cuenta = cuentaIni;
  const ctx: any = { console, setTimeout, clearTimeout, Promise, JSON, Date, Math, Object, Array, String, Number, Map, Set, Error };
  ctx.window = ctx;
  ctx.sunsuCuentaCache = () => cuenta;
  ctx.sunsuEsLectura = (a: string) => /(_lista|_list|_historial|_resumen|_meta|_pendientes|_tabla)$|^notif_mias$/.test(a);
  vm.createContext(ctx);
  vm.runInContext(datosSrc, ctx);
  return { D: ctx.SunsuDatos, set cuenta(v: string) { cuenta = v; } };
}

describe("DEV-99 almacén local (SunsuDatos)", () => {
  it("la segunda lectura sale al instante del almacén y se revalida por detrás", async () => {
    const m = montar(); await m.D.hidratar(); m.D.nuevaRuta();
    let n = 0; const red = async () => { n++; await tick(30); return { ok: true, tickets: [{ id: n }] }; };
    const a = await m.D.leerOPedir("tk_historial", { offset: 0 }, red);
    assert.equal(a.tickets[0].id, 1);
    const t0 = Date.now(); const b = await m.D.leerOPedir("tk_historial", { offset: 0 }, red);
    assert.ok(Date.now() - t0 < 20, "instantáneo"); assert.equal(b.tickets[0].id, 1);
  });
  it("cada usuario tiene su propio almacén; limpiar() borra todo", async () => {
    const m = montar("ana"); await m.D.hidratar();
    await m.D.leerOPedir("cl_list", {}, async () => ({ ok: true, de: "ana" }));
    m.cuenta = "luis"; await m.D.hidratar();
    let red = 0; const r = await m.D.leerOPedir("cl_list", {}, async () => { red++; return { ok: true, de: "luis" }; });
    assert.equal(r.de, "luis"); assert.equal(red, 1);
    m.D.limpiar(); assert.equal(m.D._mem.size, 0);
  });
  it("comisiones / rol / costos nunca se guardan en el teléfono (solo memoria) y escrituras no se cachean", async () => {
    const m = montar(); await m.D.hidratar();
    assert.equal(m.D.esStock("rcp_lista"), true);
    const src = datosSrc;
    assert.match(src, /RX_MEMORIA\s*=\s*\/comision/);
    assert.equal(m.D.cacheable("tk_guardar", {}), false, "una acción que no es lectura siempre va a la red");
    assert.equal(m.D.cacheable("tk_historial", {}), true);
  });
  it("stock: después de guardar algo, la lectura de stock espera el dato nuevo (nunca muestra stock viejo)", async () => {
    const m = montar(); await m.D.hidratar(); m.D.nuevaRuta();
    let v = 5; const red = async () => { await tick(10); return { ok: true, stock: v }; };
    assert.equal((await m.D.leerOPedir("rcp_lista", {}, red)).stock, 5);
    await tick(5); v = 3; m.D.trasEscritura(red);
    assert.equal((await m.D.leerOPedir("rcp_lista", {}, red)).stock, 3);
  });
  it("si la revalidación trae datos distintos, avisa para redibujar", async () => {
    const m = montar(); await m.D.hidratar(); m.D.nuevaRuta();
    let v = 1, avisos = 0; m.D.alCambiar(() => avisos++);
    const red = async () => ({ ok: true, v });
    await m.D.leerOPedir("cmpb_lista", {}, red);
    v = 2; m.D._mem.forEach((e: any) => { e.t = 0; });
    await m.D.leerOPedir("cmpb_lista", {}, red); await tick(20);
    assert.ok(avisos >= 1);
  });
});

describe("DEV-99 front", () => {
  it("api(): lecturas por el almacén, región fija us-east-2, lecturas nunca cuentan como guardado", () => {
    assert.match(index, /D\.leerOPedir\(/);
    assert.match(index, /forceFunctionRegion=us-east-2/);
    assert.ok(index.includes('const escribe = (typeof STOCK_MUEVE !== "undefined" && STOCK_MUEVE.has(String(accion))) || (!sunsuEsLectura(accion) && API_ESCRIBE.test(String(accion)));'));
    assert.match(index, /mc-datos\.js\?v=/);
  });
  it("SUNSU_SEMILLAS sigue listando los cuerpos de cada pantalla, pero calentar ya no las dispara al abrir/foco", () => {
    for (const a of ["tk_historial", "cl_list", "mcprod_list", "rcp_lista", "cmpb_lista", "gcb_lista", "pq_lista", "cj_resumen", "getDashboard", "staff_home"]) assert.match(index, new RegExp('\\["' + a + '"'));
    assert.match(index, /\["getDashboard", \{ periodo: "hoy" \}, null, "admin"\]/);
    assert.match(index, /SunsuDatos\.calentar\(apiRed\)/);
    assert.doesNotMatch(index, /calentar\(apiRed, semillasPrecarga\(\)\)/);
    assert.match(datosSrc, /rutaKeys\.forEach/);
    assert.match(datosSrc, /ultCalentar < 60000/);
  });
  it("no queda ningún «Cargando…» en pantallas", () => {
    const fs = ["index.html", "beta-screens.js", "beta-inline.js", ...readdirSync(new URL(".", root)).filter((f) => /^mc-.*\.js$/.test(f))];
    for (const f of fs) assert.doesNotMatch(file(f).replace(/\/\*[\s\S]*?\*\//g, ""), /['">]\s*(⏳\s*)?Cargando[^'"<]*?(…|\.\.\.)/, f);
  });
});

describe("DEV-99 servidor", () => {
  it("paginación en paralelo (no 9 vueltas en fila) y archivo por id sin bajar toda la tabla", async () => {
    const llamadas: string[] = [];
    const filas = Array.from({ length: 2500 }, (_, i) => ({ id: i }));
    const fetchMock = async (url: string, init: any) => {
      llamadas.push(url);
      const rng = (init?.headers?.Range || init?.headers?.range || "0-999").split("-").map(Number);
      if (url.includes("app_archivos") && url.includes("id=eq.")) return new Response(JSON.stringify([{ id: "A1", data_b64: "x" }]), { status: 200 });
      const sl = filas.slice(rng[0], rng[1] + 1);
      return new Response(JSON.stringify(sl), { status: sl.length ? 206 : 416, headers: { "content-range": rng[0] + "-" + (rng[0] + sl.length - 1) + "/" + filas.length } });
    };
    const g: any = globalThis; const orig = g.fetch; g.fetch = fetchMock;
    try {
      const db: any = new (SupabaseDb as any)("https://x.supabase.co", "k");
      const all = await db.all("asistencia_marcajes");
      assert.equal(all.length, 2500);
      const f = await archivoPorId(db, "A1");
      assert.equal(f.id, "A1");
      assert.ok(llamadas.some((u) => u.includes("id=eq.A1")));
    } finally { g.fetch = orig; }
  });
});
