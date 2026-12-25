// 24/12/2026 (Emilia, «Ventas hoy en cero?»): el Dashboard del 24 dic mostraba la copia de las 10:50
// (VENTA SIN IVA $0.00, 4 tickets) a las 6:46 PM. api() entrega la copia local del mismo día al instante y
// revalida por detrás; pasados 10 s desde que se abrió la pantalla, esa revalidación no avisa para repintar.
// El Dashboard ahora pide el dato fresco (fresco: 1) en Día, Semana, Mes, Año y rango.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, it } from "node:test";

const root = new URL("../../../", import.meta.url);
const file = (f: string) => readFileSync(new URL(f, root), "utf8");

function extraerFn(src: string, nombre: string): string {
  const i = src.indexOf("function " + nombre + "(");
  assert.ok(i >= 0, nombre);
  let d = 0, j = src.indexOf("{", i);
  for (; j < src.length; j++) {
    if (src[j] === "{") d++;
    else if (src[j] === "}" && --d === 0) break;
  }
  return src.slice(i, j + 1);
}

const tick = (ms: number) => new Promise((r) => setTimeout(r, ms));
const HOY = "2026-12-24";
const copia1050 = { ok: true, hoy: HOY, desde: HOY, hasta: HOY, periodo: "hoy", actualizado: "10:50", actual: { ventaSinIva: 0, tickets: 4, faciales: 0 } };
const real = { ok: true, hoy: HOY, desde: HOY, hasta: HOY, periodo: "hoy", actualizado: "18:46", actual: { ventaSinIva: 1427.63, tickets: 19, faciales: 7 } };

function cargarDatos() {
  const ctx: Record<string, unknown> = { console, setTimeout, clearTimeout, Promise, JSON, Date, Math, Object, Array, String, Number, Map, Set, Error, Intl, isNaN };
  ctx.window = ctx;
  ctx.sunsuCuentaCache = () => "emi";
  ctx.sunsuEsLectura = (a: string) => a.startsWith("get");
  vm.createContext(ctx);
  vm.runInContext(file("mc-datos.js"), ctx);
  return ctx as unknown as { SunsuDatos: {
    hidratar: () => Promise<void>;
    poner: (a: string, b: unknown, d: unknown) => void;
    nuevaRuta: () => void;
    alCambiar: (f: (k: string, a: string) => void) => void;
    leerOPedir: (a: string, b: unknown, red: (a: string, b: unknown) => Promise<unknown>) => Promise<Record<string, unknown>>;
  }; __asisAhora?: () => Date };
}

describe("DEV-156 Dashboard: pide el dato fresco y no se queda con la copia de la mañana", () => {
  it("_dashPedir llama a getDashboard con fresco: 1 (Día, Semana, Mes, Año y rango)", async () => {
    const src = file("beta-screens.js");
    for (const st of [
      { periodo: "hoy" }, { periodo: "semana" }, { periodo: "mes" }, { periodo: "ano" },
      { periodo: "rango", desde: HOY, hasta: HOY },
    ]) {
      const llamadas: { accion: string; body: Record<string, unknown> }[] = [];
      const ctx: Record<string, unknown> = { console, Date, Intl, JSON, String, Object, Promise, setTimeout };
      ctx.api = (accion: string, body: Record<string, unknown>) => { llamadas.push({ accion, body }); return Promise.resolve(real); };
      vm.createContext(ctx);
      vm.runInContext([extraerFn(src, "_dashHoyEc"), extraerFn(src, "_dashBody"), extraerFn(src, "_dashPedir"), "var _dashInflight={};"].join("\n"), ctx);
      const d = await (ctx as unknown as { _dashPedir: (s: unknown) => Promise<Record<string, unknown>> })._dashPedir(st);
      assert.equal(d.actualizado, "18:46");
      assert.equal(llamadas.length, 1);
      assert.equal(llamadas[0].accion, "getDashboard");
      assert.equal(llamadas[0].body.fresco, 1, st.periodo + " pide fresco");
      assert.equal(llamadas[0].body.periodo, st.periodo);
      if (st.periodo === "rango") { assert.equal(llamadas[0].body.desde, HOY); assert.equal(llamadas[0].body.hasta, HOY); }
    }
  });

  it("sin fresco, api() devuelve la copia de las 10:50 y la revalidación tardía no avisa para repintar", async () => {
    const c = cargarDatos();
    const D = c.SunsuDatos;
    await D.hidratar();
    D.poner("getDashboard", { periodo: "hoy" }, copia1050);
    await tick(4100);
    const avisos: string[] = [];
    D.alCambiar((_k, a) => avisos.push(a));
    D.nuevaRuta();
    await tick(10100);
    let viajes = 0;
    const red = async () => { viajes++; return real; };
    const r = await D.leerOPedir("getDashboard", { periodo: "hoy" }, red);
    assert.equal(r.actualizado, "10:50", "la copia vieja del mismo día se entrega al instante");
    await tick(200);
    assert.equal(viajes, 1, "sí revalida por detrás");
    assert.deepEqual(avisos, [], "pero no avisa para repintar pasados 10 s");
  });

  it("con fresco: 1 se espera al servidor y llega el dato real", async () => {
    const c = cargarDatos();
    const D = c.SunsuDatos;
    await D.hidratar();
    D.poner("getDashboard", { periodo: "hoy" }, copia1050);
    await tick(4100);
    let viajes = 0;
    const red = async (_a: string, b: unknown) => { viajes++; assert.equal((b as { fresco?: number }).fresco, 1); return real; };
    const r = await D.leerOPedir("getDashboard", { periodo: "hoy", fresco: 1 }, red);
    assert.equal(viajes, 1);
    assert.equal(r.actualizado, "18:46");
    assert.equal((r.actual as { ventaSinIva: number }).ventaSinIva, 1427.63);
    // Semana / Mes / Año con copia guardada: también van al servidor.
    for (const periodo of ["semana", "mes", "ano"]) {
      D.poner("getDashboard", { periodo }, { ...copia1050, periodo });
      const x = await D.leerOPedir("getDashboard", { periodo, fresco: 1 }, async () => ({ ...real, periodo }));
      assert.equal(x.actualizado, "18:46", periodo);
    }
  });

  it("index.html carga la versión nueva de beta-screens.js", () => {
    assert.match(file("index.html"), /beta-screens\.js\?v=20261224dashfresco/);
  });
});
