// DEV-96-GC (Andrea, 14-dic-2026): al convertir una sesión de un paquete a gift card se generaban
// TODAS las gift cards del paquete (3 en un pack x3, 6 en un pack x6) porque toggleP2GC creaba un
// slot por sesión. Ahora se genera SOLO UNA; «+ Agregar gift card» suma otra de a una (máx. una por
// sesión) y «Quitar» saca las que sobran, dejando siempre al menos una.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import vm from "node:vm";

const root = new URL("../../../", import.meta.url);
const js = readFileSync(new URL("beta-screens.js", root), "utf8");

type Slot = { codigo: string; gcFila: unknown; tipo: string };
type Ctx = Record<string, any>;

function bloque(): string {
  const a = js.indexOf("function _allReservedFilas(");
  const b = js.indexOf("function notasConvPaqueteGC(");
  const c = js.indexOf("/* DEV-96-GC: agregar");
  const d = js.indexOf("/* TK188: «Siguiente código");
  assert.ok(a > 0 && b > a && c > 0 && d > c, "bloques de la conversión paquete→GC");
  return js.slice(a, b) + "\n" + js.slice(c, d);
}

/** Simula el formulario: DOM mínimo y un servidor de códigos que solo LEE (como getCodigosGC). */
function montar(pack: 3 | 6) {
  const els: Record<string, { style: Record<string, string>; innerHTML: string }> = {};
  const pedidos: string[] = [];
  let siguiente = 203;
  const ctx: Ctx = {
    T: { pack3: pack === 3 ? "SUNSU-17 Pack" : null, pack6: pack === 6 ? "SUNSU-23 Pack" : null, paq2gc: false, paq2gcSlots: [], paq2gcSlots3: [], paq2gcSlots6: [], paq2gcN: 0 },
    document: { getElementById: (id: string) => (els[id] ||= { style: {}, innerHTML: "" }) },
    APPS_SCRIPT_URL: "https://api.test/",
    toast: () => {},
    updatePreview: () => {},
    fetch: (url: string) => {
      pedidos.push(url);
      const u = new URL(url);
      const nPed = Number(u.searchParams.get("n") || 1);
      const codigos = Array.from({ length: nPed }, () => ({ codigo: "26-" + siguiente++, fila: null }));
      return Promise.resolve({ json: () => Promise.resolve({ codigos }) });
    },
  };
  vm.createContext(ctx);
  vm.runInContext(bloque(), ctx);
  const slots = (): Slot[] => ctx.T[pack === 3 ? "paq2gcSlots3" : "paq2gcSlots6"];
  const html = (): string => (els["p2gc-slots-" + pack] || { innerHTML: "" }).innerHTML;
  return { ctx, slots, html, pedidos };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

describe("DEV-96-GC · paquete → gift card: una sola, y agregar/quitar de a una", () => {
  it("pack x3: marcar «convierte sesiones a Gift Card» genera SOLO UNA gift card y pide UN código", async () => {
    const m = montar(3);
    m.ctx.toggleP2GC(true, 3);
    await tick();
    assert.equal(m.slots().length, 1);
    assert.deepEqual([...m.slots().map((s) => s.codigo)], ["26-203"]);
    assert.equal(m.pedidos.length, 1);
    assert.match(m.pedidos[0], /getCodigosGC&n=1\b/);
    assert.match(m.html(), /GC #1/);
    assert.doesNotMatch(m.html(), /GC #2/);
    assert.match(m.html(), /\+ Agregar gift card/);
    assert.doesNotMatch(m.html(), /Quitar esta gift card/, "la única gift card de la conversión no se puede quitar");
  });

  it("pack x6: también genera solo una", async () => {
    const m = montar(6);
    m.ctx.toggleP2GC(true, 6);
    await tick();
    assert.equal(m.slots().length, 1);
    assert.match(m.pedidos[0], /getCodigosGC&n=1\b/);
  });

  it("«+ Agregar gift card» suma de a una, cada una con su código; «Quitar» las saca una por una", async () => {
    const m = montar(3);
    m.ctx.toggleP2GC(true, 3);
    await tick();
    m.ctx.agregarPaqGC(3);
    await tick();
    assert.deepEqual([...m.slots().map((s) => s.codigo)], ["26-203", "26-204"]);
    assert.match(m.pedidos[1], /getCodigosGC&n=1\b/);
    assert.match(m.pedidos[1], /excludeCodigos=26-203/);
    m.ctx.agregarPaqGC(3);
    await tick();
    assert.deepEqual([...m.slots().map((s) => s.codigo)], ["26-203", "26-204", "26-205"]);
    assert.match(m.html(), /Quitar esta gift card/);
    assert.doesNotMatch(m.html(), /\+ Agregar gift card/, "no más gift cards que sesiones del paquete");
    m.ctx.agregarPaqGC(3);
    await tick();
    assert.equal(m.slots().length, 3, "tope = sesiones del paquete");
    // quitar la del medio: queda 26-203 y 26-205
    m.ctx.quitarPaqGC(1, 3);
    assert.deepEqual([...m.slots().map((s) => s.codigo)], ["26-203", "26-205"]);
    m.ctx.quitarPaqGC(1, 3);
    assert.deepEqual([...m.slots().map((s) => s.codigo)], ["26-203"]);
    m.ctx.quitarPaqGC(0, 3);
    assert.deepEqual([...m.slots().map((s) => s.codigo)], ["26-203"], "siempre queda al menos la de la conversión");
    assert.match(m.html(), /\+ Agregar gift card/);
  });

  it("desmarcar y volver a marcar conserva lo que la chica armó (no vuelve a crear 3)", async () => {
    const m = montar(3);
    m.ctx.toggleP2GC(true, 3);
    await tick();
    m.ctx.agregarPaqGC(3);
    await tick();
    m.ctx.toggleP2GC(false, 3);
    m.ctx.toggleP2GC(true, 3);
    await tick();
    assert.equal(m.slots().length, 2);
  });

  it("el texto ya no dice «3/6 Gift Cards — una por sesión» y la edición usa el mismo formulario", () => {
    assert.doesNotMatch(js, /Gift Cards — una por sesión/);
    assert.match(js, /function agregarPaqGC\(/);
    assert.match(js, /function quitarPaqGC\(/);
    assert.match(js, /function _tkCargarEdicion\(/);
    // al editar, el ticket se abre en el mismo formulario (renderTicket), así que usa toggleP2GC
    const ed = js.slice(js.indexOf("function _tkCargarEdicion("), js.indexOf("function _tkCargarEdicion(") + 4000);
    assert.match(ed, /renderTicket|go\('#\/doc\/ov'\)/);
  });

  it("solo se envían las gift cards que quedaron en pantalla", () => {
    assert.match(js, /paq2gcSlots3:\s+\(T\.paq2gcSlots3\|\|\[\]\)\.filter\(function\(s\)\{return s&&s\.codigo;\}\)/);
    assert.match(js, /paq2gcSlots6:\s+\(T\.paq2gcSlots6\|\|\[\]\)\.filter\(function\(s\)\{return s&&s\.codigo;\}\)/);
  });
});
