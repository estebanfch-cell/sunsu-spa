// 25/12/2026 (Emilia, gift card 26-259): editó Para / De / Facial / Valor, salió «guardado» (y en la base sí quedó:
// para «Andrea», de «Wiro y Monica», servicio «Facial Premium», valor 65), pero el detalle y el certificado seguían
// con Para «—», De «Andrea Pozo», Facial «—», Valor «—».
// Causa: al guardar, el detalle recarga con api("gcb_get") y el almacén local (mc-datos.js) devolvía al instante la copia
// de ANTES del guardado, revalidando por detrás. Esa revalidación solo repinta si la lectura entró en rutaKeys, y eso solo
// pasa en los primeros 10 s desde que se abrió la app (nuevaRuta se llama una sola vez). Pasado ese tiempo, la pantalla
// se quedaba con lo viejo. Paquetes (pq_get) y la ficha de clienta (cl_get) recargan igual después de guardar.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, it } from "node:test";

const root = new URL("../../../", import.meta.url);
const file = (f: string) => readFileSync(new URL(f, root), "utf8");
const tick = (ms: number) => new Promise((r) => setTimeout(r, ms));

type D = {
  hidratar: () => Promise<void>;
  poner: (a: string, b: unknown, d: unknown) => void;
  nuevaRuta: () => void;
  trasEscritura: (red: unknown) => void;
  alCambiar: (f: (k: string, a: string) => void) => void;
  leerOPedir: (a: string, b: unknown, red: (a: string, b: unknown) => Promise<unknown>) => Promise<Record<string, unknown>>;
};
function cargarDatos(): D {
  const ctx: Record<string, unknown> = { console, setTimeout, clearTimeout, Promise, JSON, Date, Math, Object, Array, String, Number, Map, Set, Error, Intl, isNaN };
  ctx.window = ctx;
  ctx.sunsuCuentaCache = () => "emi";
  ctx.sunsuEsLectura = (a: string) => /_get$/.test(a) || /^get/.test(a);
  vm.createContext(ctx);
  vm.runInContext(file("mc-datos.js"), ctx);
  return (ctx as unknown as { SunsuDatos: D }).SunsuDatos;
}

const antes = { ok: true, item: { id: 511, codigo: "26-259", para: "", de: "Andrea Pozo", servicio: "", valor: "", mensaje: "" } };
const despues = { ok: true, item: { id: 511, codigo: "26-259", para: "Andrea", de: "Wiro y Monica", servicio: "Facial Premium", valor: "65", mensaje: "" } };
const item = (r: Record<string, unknown>) => r.item as Record<string, unknown>;

describe("DEV-157 Gift card: después de guardar, el detalle muestra lo guardado", () => {
  it("detalle abierto >10 s después de abrir la app: recargar tras guardar espera el dato del servidor", async () => {
    const D = cargarDatos();
    await D.hidratar();
    D.nuevaRuta();
    let servidor: unknown = antes;
    const red = async () => JSON.parse(JSON.stringify(servidor));
    D.poner("gcb_get", { id: "511" }, antes);
    await tick(10100);
    assert.equal(item(await D.leerOPedir("gcb_get", { id: "511" }, red)).de, "Andrea Pozo");
    servidor = despues; // gcb_guardar
    D.trasEscritura(red);
    const r = await D.leerOPedir("gcb_get", { id: "511" }, red); // recargar() del detalle
    assert.equal(item(r).para, "Andrea");
    assert.equal(item(r).de, "Wiro y Monica");
    assert.equal(item(r).servicio, "Facial Premium");
    assert.equal(item(r).valor, "65");
    await tick(50);
    assert.equal(item(await D.leerOPedir("gcb_get", { id: "511" }, red)).para, "Andrea", "al reabrirla sigue lo último guardado");
  });

  it("una revalidación que salió antes del guardado no pisa lo guardado ni se reutiliza", async () => {
    const D = cargarDatos();
    await D.hidratar();
    D.nuevaRuta();
    let servidor: unknown = antes;
    let lento = false;
    const red = async () => {
      const snap = JSON.parse(JSON.stringify(servidor));
      if (lento) await tick(150);
      return snap;
    };
    D.poner("gcb_get", { id: "511" }, antes);
    await tick(4100);
    lento = true;
    void D.leerOPedir("gcb_get", { id: "511" }, red); // copia vieja: revalida por detrás (tarda 150 ms) y lee «antes»
    await tick(20);
    servidor = despues;
    D.trasEscritura(red);
    const r = await D.leerOPedir("gcb_get", { id: "511" }, red);
    assert.equal(item(r).de, "Wiro y Monica");
    await tick(400); // termina la lectura lenta anterior al guardado
    lento = false;
    assert.equal(item(await D.leerOPedir("gcb_get", { id: "511" }, red)).de, "Wiro y Monica");
  });

  it("paquetes (pq_get) y ficha de clienta (cl_get): tras guardar tampoco se entrega la copia anterior", async () => {
    const D = cargarDatos();
    await D.hidratar();
    D.nuevaRuta();
    await tick(10100);
    for (const [accion, body] of [["pq_get", { id: "48" }], ["cl_get", { key: "c:1714489992" }]] as [string, Record<string, unknown>][]) {
      D.poner(accion, body, { ok: true, v: "viejo" });
      let servidor = "viejo";
      const red = async () => ({ ok: true, v: servidor });
      assert.equal((await D.leerOPedir(accion, body, red)).v, "viejo", accion + ": sin guardado se pinta la copia al instante");
      servidor = "nuevo";
      D.trasEscritura(red);
      assert.equal((await D.leerOPedir(accion, body, red)).v, "nuevo", accion);
    }
  });

  it("si el servidor no responde tras guardar, se entrega la última copia conocida (no un error)", async () => {
    const D = cargarDatos();
    await D.hidratar();
    D.nuevaRuta();
    D.poner("gcb_get", { id: "511" }, antes);
    D.trasEscritura(async () => ({}));
    const r = await D.leerOPedir("gcb_get", { id: "511" }, async () => { throw new Error("sin red"); });
    assert.equal(item(r).codigo, "26-259");
  });

  it("sin guardado de por medio, la copia local se sigue entregando al instante", async () => {
    const D = cargarDatos();
    await D.hidratar();
    D.nuevaRuta();
    D.poner("gcb_get", { id: "511" }, antes);
    let viajes = 0;
    const r = await D.leerOPedir("gcb_get", { id: "511" }, async () => { viajes++; return despues; });
    assert.equal(item(r).de, "Andrea Pozo");
  });

  it("el detalle de gift card recarga con gcb_get después de guardar y arma el certificado con esos datos", () => {
    const gc = file("mc-giftcards.js");
    assert.match(gc, /async function cargarDet\(id\) \{ var r = await api\("gcb_get"/);
    assert.match(gc, /listo: async function \(r\) \{[^\n]*await recargar\(\);/);
    assert.match(gc, /facial: \(form && form\.servicio\) \|\| \(v && \(v\.servicio \|\| v\.valor\)\)/);
  });

  it("versión de caché nueva y consistente", () => {
    assert.match(file("sw.js"), /const CACHE = "sunsu-2026-12-28-PDF-ROL-MULTAS"/);
    assert.match(file("index.html"), /window\.SUNSU_CACHE = "sunsu-2026-12-28-PDF-ROL-MULTAS"/);
    assert.match(file("index.html"), /mc-datos\.js\?v=20261225gcedit/);
  });
});
