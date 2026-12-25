// DEV-98 (Emilia 2026-12-15): precio por unidad con tres campos ligados — Subtotal (sin IVA) · IVA · Total (con IVA).
// Lo guardado NO cambia: precio_unit sigue siendo el total por unidad CON IVA; los totales, comisiones, cruce con Migo y PDF salen de ahí.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const root = new URL("../../../", import.meta.url);
const file = (rel: string) => readFileSync(new URL(rel, root), "utf8");
const mc = file("mc-tickets.js");
const beta = file("beta-screens.js");

function cargarIva() {
  const win: Record<string, unknown> = { addEventListener() {}, removeEventListener() {} };
  const ctx: Record<string, unknown> = { window: win, document: { getElementById: () => null, head: { appendChild() {} }, createElement: () => ({}), addEventListener() {} }, console, setTimeout, navigator: {} };
  ctx.self = win;
  vm.createContext(ctx);
  vm.runInContext(mc, ctx);
  const raw = win.MCTkIva as { tasa: number; desdeTotal(v: number): R; desdeSub(v: number): R; desdeIva(v: number): R; desdeCampo(k: string, v: number | string): R };
  const plano = (f: (...a: never[]) => R) => (...a: unknown[]) => ({ ...(f as (...x: unknown[]) => R)(...a) }); // objetos del contexto vm → normales
  return { tasa: raw.tasa, desdeTotal: plano(raw.desdeTotal), desdeSub: plano(raw.desdeSub), desdeIva: plano(raw.desdeIva), desdeCampo: plano(raw.desdeCampo as never) } as typeof raw;
}
type R = { sub: number; iva: number; tot: number };
const r2 = (v: number) => Math.round(v * 100) / 100;

describe("DEV-98 · Subtotal · IVA · Total ligados (mc-tickets.js)", () => {
  const I = cargarIva();
  it("usa la tasa 15 % de la app (IVA 1.15)", () => {
    assert.equal(I.tasa, 0.15);
  });
  it("escribir el TOTAL calcula subtotal = total / 1.15 e IVA = total − subtotal", () => {
    assert.deepEqual(I.desdeTotal(30), { sub: 26.09, iva: 3.91, tot: 30 });
    assert.deepEqual(I.desdeTotal(65), { sub: 56.52, iva: 8.48, tot: 65 });
    assert.deepEqual(I.desdeTotal(115), { sub: 100, iva: 15, tot: 115 });
    assert.deepEqual(I.desdeCampo("tot", "30"), { sub: 26.09, iva: 3.91, tot: 30 });
  });
  it("escribir el SUBTOTAL calcula IVA = subtotal × 15 % y total = subtotal + IVA", () => {
    assert.deepEqual(I.desdeSub(100), { sub: 100, iva: 15, tot: 115 });
    assert.deepEqual(I.desdeSub(26.09), { sub: 26.09, iva: 3.91, tot: 30 });
    assert.deepEqual(I.desdeSub(78.55), { sub: 78.55, iva: 11.78, tot: 90.33 });
    assert.deepEqual(I.desdeCampo("sub", "100"), { sub: 100, iva: 15, tot: 115 });
  });
  it("escribir el IVA calcula el subtotal y el total", () => {
    assert.deepEqual(I.desdeIva(15), { sub: 100, iva: 15, tot: 115 });
    assert.deepEqual(I.desdeCampo("iva", 3), { sub: 20, iva: 3, tot: 23 });
  });
  it("cero, vacío y negativos: $0 sigue valiendo (canje, cortesía, gift cubierta)", () => {
    assert.deepEqual(I.desdeTotal(0), { sub: 0, iva: 0, tot: 0 });
    assert.deepEqual(I.desdeSub(0), { sub: 0, iva: 0, tot: 0 });
    assert.deepEqual(I.desdeCampo("tot", ""), { sub: 0, iva: 0, tot: 0 });
    assert.deepEqual(I.desdeTotal(-5), { sub: 0, iva: 0, tot: 0 });
  });
  it("todo sale redondeado a centavos y total = subtotal + IVA en cada dirección", () => {
    for (let c = 1; c <= 30000; c += 7) {
      const t = c / 100;
      const a = I.desdeTotal(t);
      assert.equal(a.tot, t);
      assert.equal(r2(a.sub + a.iva), t, "total " + t);
      assert.equal(a.sub, r2(a.sub));
      const b = I.desdeSub(t);
      assert.equal(r2(b.sub + b.iva), b.tot, "sub " + t);
      assert.equal(b.iva, r2(b.iva));
    }
  });
  it("ida y vuelta: total → subtotal → total no cambia el precio guardado", () => {
    for (let c = 100; c <= 30000; c += 13) {
      const t = c / 100;
      assert.ok(r2(Math.abs(I.desdeSub(I.desdeTotal(t).sub).tot - t)) <= 0.01, "total " + t);
    }
  });
  it("13 × $30 (el caso de Playtime): el 30 es el TOTAL con IVA por unidad; la línea suma $390.00 y el ticket = suma de líneas", () => {
    const u = I.desdeTotal(30);
    assert.equal(r2(13 * u.tot), 390);
    const lineas = [13 * u.tot, 2 * I.desdeTotal(65).tot];
    assert.equal(r2(lineas[0] + lineas[1]), 520);
  });
});

describe("DEV-98 · el editor de línea escribe el mismo valor guardado", () => {
  it("tres campos por línea (data-p3 sub / iva / tot) con etiquetas en español", () => {
    assert.match(mc, /data-p3="' \+ k \+ '"/);
    assert.match(mc, /c\("sub", "Subtotal", "sin IVA"/);
    assert.match(mc, /c\("iva", "IVA"/);
    assert.match(mc, /c\("tot", "Total", "con IVA"/);
  });
  it("el handler guarda SOLO precio_unit (total con IVA por unidad) y recalcula la línea y el ticket desde ahí", () => {
    const i = mc.indexOf('var k = ev.target.getAttribute && ev.target.getAttribute("data-p3"); if (!k) return;');
    assert.ok(i > 0);
    const h = mc.slice(i, i + 700);
    assert.match(h, /var r = ivaDesdeCampo\(k, ev\.target\.value\);/);
    assert.match(h, /l\.precio_unit = r\.tot; l\.estimado = false;/);
    assert.match(h, /calc\(\); pintarMontos\(tr, l\); pintarTot\(\); marcar\(\);/);
    assert.doesNotMatch(h, /api\(|await |repintar|pintarLin\(/, "sin llamadas ni repintado: el cambio es instantáneo");
  });
  it("el total de la línea sigue saliendo de cantidad × precio_unit (calc no cambió)", () => {
    assert.match(mc, /var br = r2\(l\.cantidad \* l\.precio_unit\), dm = descDe\(br, l\.descuento_tipo, l\.descuento_valor\); l\.descuento_monto = dm; l\.total_linea = r2\(br - dm\);/);
  });
  it("la unidad y la cantidad quedan como están: Cant. y Desc. siguen siendo celdas editables; las líneas $0 (canje/cortesía) no muestran campos editables", () => {
    assert.match(mc, /"Cant\. " \+ leHtml\(ed, "cantidad"/);
    assert.match(mc, /\(l\.pend \? "" : precio3Html\(l, ed && !fijo\)\)/);
    assert.match(mc, /var fijo = \(l\.cortesia \|\| l\.canje \|\| l\.consumoInterno\) && !\(l\.precio_unit > 0\);/);
  });
  it("sin edición (historial ajeno, solo lectura) se ve el texto Subtotal · IVA · Total y nunca los campos", () => {
    assert.match(mc, /if \(!editable\) return '<div class="mctk-dr"><span>Precio unit\.<\/span><span>Subtotal '/);
  });
  it("la línea muestra también el desglose de TODA la línea (cantidad × unidad) y se actualiza en vivo", () => {
    assert.match(mc, /<span>Total línea<\/span><span data-l3>/);
    assert.match(mc, /q\("\[data-l3\]"\)\.textContent = "Subtotal "/);
    assert.match(mc, /q\("\[data-pr\]"\)\.textContent = \$m\(precioVisible\(l\)\)/);
  });
  it("Agregar gift: Subtotal · IVA · Total ligados; el valor agregado es el total con IVA (#mctk-gcval)", () => {
    assert.match(mc, /id="mctk-gcsub"/);
    assert.match(mc, /id="mctk-gciv"/);
    assert.match(mc, /id="mctk-gcval"/);
    assert.match(mc, /function ligarGc\(k\)/);
    assert.match(mc, /addGiftValor\(vv && vv\.value\)/);
  });
  it("no se tocó el guardado ni la lista de tickets: propuesta sigue mandando precio_unit y la lista no suma dinero para staff", () => {
    assert.match(mc, /precio_unit: r2\(v \* IVA\)/);
    assert.doesNotMatch(mc, /data-p3[^]{0,300}suma/);
    assert.doesNotMatch(file("mc-nav.js"), /MCTkIva|data-p3/);
  });
});

describe("DEV-98 · formulario de ticket nuevo (Venta Gift Card)", () => {
  function cargarFn() {
    const m = /function _gcDesdeCampo\(k,raw\)\{[\s\S]*?\n\}/.exec(beta);
    assert.ok(m, "_gcDesdeCampo existe");
    return new Function(m![0] + "; return _gcDesdeCampo;")() as (k: string, raw: string) => R;
  }
  it("mismas cuentas que las líneas: total, subtotal e IVA", () => {
    const f = cargarFn();
    assert.deepEqual(f("tot", "30"), { sub: 26.09, iva: 3.91, tot: 30 });
    assert.deepEqual(f("sub", "100"), { sub: 100, iva: 15, tot: 115 });
    assert.deepEqual(f("iva", "15"), { sub: 100, iva: 15, tot: 115 });
    assert.deepEqual(f("tot", ""), { sub: 0, iva: 0, tot: 0 });
  });
  it("tres campos y T.gcVenta.valor sigue siendo el total con IVA", () => {
    assert.match(beta, /id="gcv-sub"/);
    assert.match(beta, /id="gcv-ivain"/);
    assert.match(beta, /id="gcv-tot"/);
    assert.match(beta, /T\.gcVenta\.valor=_gcDesdeCampo\(k,raw\)\.tot;/);
  });
});

describe("DEV-98 · versión", () => {
  it("cache y ?v= subidos", () => {
    assert.match(file("sw.js"), /const CACHE = "sunsu-2026-12-23-PAGO-DIRECTO-SALDO"/);
    assert.match(file("index.html"), /window\.SUNSU_CACHE = "sunsu-2026-12-23-PAGO-DIRECTO-SALDO"/);
    assert.match(file("index.html"), /beta-screens\.js\?v=20261224dashfresco/);
    assert.match(file("index.html"), /mc-tickets\.js\?v=20261221gcmulti/);
  });
});
