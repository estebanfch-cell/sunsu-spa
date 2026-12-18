// Conversión paquete → gift cards: el navegador registraba cada slot con registrarGC
// y crearTicket, al ver el código ya vendido, creaba una copia -B. El ticket guardaba
// 26-210 y las sesiones del paquete apuntaban a 26-210-B.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { MemoryDb } from "./db.ts";
import { handle, resolverCodigosFisicosSlots } from "./handlers.ts";
import { proponerCodigoFisico } from "./gift_beta.ts";
import type { Ctx } from "./lib.ts";
import type { Row } from "./domain.ts";

const root = new URL("../../../", import.meta.url);
const CED = "1712218344";
const OTRA = "1700000028";
const CONV = ["26-210", "26-211", "26-212"];
const VENDIDA = "26-213";

const CAT: Row[] = [
  { sku: "SUNSU-35", producto_servicio: "GIFT CARD", tipo: "GIFT CARD", total_con_iva: 65, subtotal: 56.52, activo: true },
  { sku: "SUNSU-18", producto_servicio: "PAQUETE (3) FACIAL REPARACIÓN", tipo: "PAQUETE", total_con_iva: 175.5, subtotal: 152.61, activo: true },
  { sku: "SUNSU-02", producto_servicio: "FACIAL REPARACIÓN", tipo: "FACIAL", total_con_iva: 65, subtotal: 56.52, activo: true },
];

function blanca(id: number, codigo: string): Row {
  return { id, sheet_row: 200 + id, codigo_gc: codigo, origin: "beta", usado: false, orig: {} };
}
function vendida(id: number, codigo: string, nombre: string, apellido: string, cedula: string): Row {
  return {
    ...blanca(id, codigo),
    dia: 17, mes: 12, ano: 2026,
    cedula_comprador: cedula, nombre_comprador: nombre, apellido_comprador: apellido,
    sku: "SUNSU-35", notas: "Conv. paquete", valor: "Facial Reparación $65",
  };
}

function mundo(cards: Row[]) {
  const db = new MemoryDb();
  db.tables.set("sesiones", [{ token: "adm", uid: "admin", rol: "admin", name: "Emilia", exp: "2099-01-01T00:00:00.000Z" }]);
  db.tables.set("usuarios", [{ id: "admin", nombre: "Emilia", short: "Emilia", rol: "admin" }]);
  for (const t of ["tickets", "beta_tickets", "beta_migo_borradores", "log_acciones", "app_modulos", "beta_gift_ajustes", "paquetes", "erp_movimientos", "erp_stock", "erp_productos", "gift_cards_digitales"]) {
    db.tables.set(t, []);
  }
  db.tables.set("catalogo", CAT.map((c) => ({ ...c })));
  db.tables.set("gift_cards", cards.map((c) => ({ ...c, orig: { ...(c.orig as Row) } })));
  const ctx = { db, now: new Date("2026-12-17T18:00:00Z"), env: {}, fetchImpl: fetch, legacyLogin: async () => ({}), token: "adm" } as unknown as Ctx;
  const run = (extra: Row = {}) => handle("crearTicket", {
    token: "adm", cedula: CED, nombre: "Rebeca", apellido: "Gallegos", cosmetologa: "Emilia",
    ignorar_borrador: true, forzar_duplicado: true,
    pack3: "SUNSU-18 x3 Facial Reparación", estimado: 175.5,
    colR: "GC, 26-210, 26-211, 26-212",
    colS: "SI, 26-213",
    paq2gcSlots3: CONV.map((codigo) => ({ codigo, tipo: "digital" })),
    ...extra,
  }, ctx as never) as Promise<Row>;
  return { db, run };
}

function vivas(db: MemoryDb): Row[] {
  return db.tables.get("gift_cards")!.filter((r) => !r.borrado_at);
}
function porCodigo(db: MemoryDb, codigo: string): Row[] {
  return vivas(db).filter((r) => String(r.codigo_gc) === codigo);
}
function orig(r: Row): Row {
  return r.orig && typeof r.orig === "object" ? r.orig as Row : {};
}

function assertMismosCodigos(db: MemoryDb, codigos: string[], so: string) {
  const tk = db.tables.get("tickets")!.find((t) => t.so_num === so)!;
  assert.ok(tk, "el ticket quedó guardado");
  for (const c of codigos) assert.match(String(tk.gift_card), new RegExp("\\b" + c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\b"));
  assert.doesNotMatch(String(tk.gift_card), /-B/);
  assert.match(String(tk.venta_gift), new RegExp("\\b" + VENDIDA + "\\b"));
  const paq = db.tables.get("paquetes")!.filter((p) => !p.borrado_at);
  assert.equal(paq.length, 1);
  assert.equal(paq[0].fecha_1, "Gift Card, " + codigos[0]);
  assert.equal(paq[0].fecha_2, "Gift Card, " + codigos[1]);
  assert.equal(paq[0].fecha_3, "Gift Card, " + codigos[2]);
  assert.equal(paq[0].uso_1, true);
  const pack = String(paq[0].beta_codigo || orig(paq[0]).codigo);
  assert.match(pack, /^PQ-/);
  const aj = db.tables.get("beta_gift_ajustes")!;
  for (const c of [...codigos, VENDIDA]) {
    const rows = porCodigo(db, c);
    assert.equal(rows.length, 1, c + " debe tener una sola fila, hay " + rows.map((r) => r.codigo_gc).join(","));
    assert.equal(String(orig(rows[0]).ticket_venta), so, c + " sin ticket_venta");
    const ajuste = aj.find((a) => Number(a.gift_id) === Number(rows[0].id));
    assert.equal(String(ajuste?.ticket_venta), so, c + " sin ticket en ajustes");
    if (c !== VENDIDA) {
      assert.equal(String(orig(rows[0]).pack), pack, c + " sin pack");
      assert.match(String(rows[0].notas), /Conv\. paquete/);
      assert.match(String(rows[0].notas), new RegExp(pack));
    }
  }
  assert.equal(vivas(db).filter((r) => /-B\b/.test(String(r.codigo_gc))).length, 0);
}

describe("conversión paquete x3 → gift cards sin copia -B", () => {
  it("3 conversiones + 1 vendida crean exactamente una fila por código", async () => {
    const { db, run } = mundo([...CONV, VENDIDA].map((c, i) => blanca(i + 1, c)));
    const r = await run({ idem: "gc-dup-limpia" });
    assert.equal(r.ok, true, String(r.error || r.gc_error || ""));
    assert.equal(r.gc_error, undefined);
    assert.deepEqual((r.gc_slots as Row[]).map((s) => s.codigo), CONV);
    assertMismosCodigos(db, CONV, String(r.so_num));
    assert.equal(vivas(db).length, 4);
  });

  it("cliente viejo que ya registró los slots a la misma compradora reutiliza la fila", async () => {
    const previas = CONV.map((c, i) => vendida(i + 1, c, "Rebeca", "Gallegos", CED));
    const { db, run } = mundo([...previas, blanca(4, VENDIDA)]);
    const ids = previas.map((c) => c.id);
    const r = await run({ idem: "gc-dup-prereg" });
    assert.equal(r.ok, true, String(r.error || r.gc_error || ""));
    assert.equal(r.gc_error, undefined);
    assert.deepEqual((r.gc_slots as Row[]).map((s) => s.codigo), CONV);
    assertMismosCodigos(db, CONV, String(r.so_num));
    for (const id of ids) {
      const row = vivas(db).find((x) => x.id === id)!;
      assert.ok(CONV.includes(String(row.codigo_gc)), "no se sustituyó la fila " + id + " por un -B");
      assert.equal(String(orig(row).ticket_venta), String(r.so_num));
    }
    assert.equal(vivas(db).length, 4, "no apareció ninguna copia");
  });

  it("colisión con otra compradora sí aplica -B y ticket, sesiones y filas coinciden", async () => {
    const ajenas = CONV.map((c, i) => vendida(i + 1, c, "Olga", "Sierra", OTRA));
    const { db, run } = mundo([...ajenas, blanca(4, VENDIDA)]);
    const r = await run({ idem: "gc-dup-otra" });
    assert.equal(r.ok, true, String(r.error || r.gc_error || ""));
    const sufijos = CONV.map((c) => c + "-B");
    assert.deepEqual((r.gc_slots as Row[]).map((s) => s.codigo), sufijos);
    const tk = db.tables.get("tickets")!.find((t) => t.so_num === r.so_num)!;
    assert.equal(tk.gift_card, "GC, " + sufijos.join(", "));
    assert.match(String(tk.venta_gift), new RegExp("\\b" + VENDIDA + "\\b"));
    const paq = db.tables.get("paquetes")!.find((p) => !p.borrado_at)!;
    assert.equal(paq.fecha_1, "Gift Card, " + sufijos[0]);
    assert.equal(paq.fecha_2, "Gift Card, " + sufijos[1]);
    assert.equal(paq.fecha_3, "Gift Card, " + sufijos[2]);
    const pack = String(paq.beta_codigo);
    for (const c of CONV) {
      const olga = porCodigo(db, c);
      assert.equal(olga.length, 1);
      assert.equal(olga[0].nombre_comprador, "Olga");
      assert.equal(orig(olga[0]).ticket_venta, undefined);
      const copia = porCodigo(db, c + "-B");
      assert.equal(copia.length, 1, "falta " + c + "-B");
      assert.equal(copia[0].nombre_comprador, "Rebeca");
      assert.equal(String(orig(copia[0]).ticket_venta), String(r.so_num));
      assert.equal(String(orig(copia[0]).pack), pack);
      const ajuste = db.tables.get("beta_gift_ajustes")!.find((a) => Number(a.gift_id) === Number(copia[0].id));
      assert.equal(String(ajuste?.ticket_venta), String(r.so_num));
    }
    assert.equal(porCodigo(db, VENDIDA).length, 1);
    assert.equal(vivas(db).length, 7);
  });

  it("un marcarUsoGC viejo (cedula/sku/slots) no vuelve a marcar ni pisa los códigos finales", async () => {
    const { db, run } = mundo([...CONV, VENDIDA].map((c, i) => blanca(i + 1, c)));
    const r = await run({ idem: "gc-dup-marca" });
    assert.equal(r.ok, true, String(r.error || ""));
    const antes = db.tables.get("paquetes")![0].fecha_1;
    const m = await handle("marcarUsoGC", {
      token: "adm", cedula: CED, sku: "SUNSU-18",
      slots: JSON.stringify(CONV.map((codigo) => ({ codigo, tipo: "digital" }))),
    }, { db, now: new Date("2026-12-17T18:00:00Z"), env: {}, fetchImpl: fetch, legacyLogin: async () => ({}), token: "adm" } as never) as Row;
    assert.equal(m.ok, true, String(m.error));
    assert.equal(m.ya, true);
    assert.equal(db.tables.get("paquetes")![0].fecha_1, antes);
    assert.equal(db.tables.get("paquetes")![0].fecha_2, "Gift Card, 26-211");
    assert.equal(String(db.tables.get("paquetes")![0].fecha_4 || ""), "");
  });
});

describe("proponerCodigoFisico distingue misma compradora de otra tarjeta", () => {
  const rebeca = { cedula: CED, nombre: "Rebeca", apellido: "Gallegos" };
  const olga = vendida(1, "26-210", "Olga", "Sierra", OTRA);
  const misma = vendida(2, "26-211", "Rebeca", "Gallegos", CED);
  const familia = vendida(3, "26-189-A", "Rebeca", "Gallegos", CED);

  it("sin compradora, un código vendido sigue proponiendo -B", () => {
    const r = proponerCodigoFisico([olga], "26-210");
    assert.equal(r.codigo, "26-210-B");
    assert.match(String(r.aviso), /26-210-B/);
  });

  it("la misma compradora reutiliza el exacto; otra persona recibe -B", () => {
    assert.equal(proponerCodigoFisico([misma], "26-211", [], rebeca).codigo, "26-211");
    assert.equal(proponerCodigoFisico([misma], "26-211", [], rebeca).aviso, undefined);
    const otra = proponerCodigoFisico([olga], "26-210", [], rebeca);
    assert.equal(otra.codigo, "26-210-B");
  });

  it("otra tarjeta de la misma familia (26-189-A) no reutiliza el base: sigue -B", () => {
    const r = proponerCodigoFisico([familia], "26-189", [], rebeca);
    assert.equal(r.codigo, "26-189-B");
  });

  it("una tarjeta ya usada de la misma compradora no se recicla", () => {
    const usada = { ...misma, usado: true };
    const r = proponerCodigoFisico([usada], "26-211", [], rebeca);
    assert.equal(r.codigo, "26-211-B");
  });

  it("dos slots con el mismo código: el segundo no reutiliza la fila del primero", () => {
    const slots = [{ codigo: "26-211" }, { codigo: "26-211" }];
    const err = resolverCodigosFisicosSlots([misma], slots, rebeca);
    assert.deepEqual(err, []);
    assert.equal(slots[0].codigo, "26-211");
    assert.equal(slots[1].codigo, "26-211-B");
  });
});

describe("el navegador ya no registra las conversiones antes del ticket", () => {
  const js = readFileSync(new URL("beta-screens.js", root), "utf8");

  it("no llama registrarGC ni marcarUsoGC por los slots, y sí deja la venta suelta y Generar", () => {
    const envio = js.slice(js.indexOf("const _gcPromise"), js.indexOf("var _packsNuevos"));
    assert.match(envio, /_gcV\.gcFila/);
    assert.match(envio, /action=registrarGC/);
    assert.equal((envio.match(/action=registrarGC/g) || []).length, 1, "solo la gift vendida aparte");
    assert.doesNotMatch(envio, /_slotPromises/);
    assert.doesNotMatch(js.slice(js.indexOf("const _slotsGC"), js.indexOf("var _postTk")), /action=marcarUsoGC/);
    assert.match(js, /function generarCodigoGC_paq\(/);
    assert.match(js, /function generarCodigoGC\(/);
    assert.match(js, /d\.gc_slots/);
    const suelta = js.slice(js.indexOf("var gcSheetPromise"), js.indexOf("var gcSheetPromise") + 400);
    assert.match(suelta, /action=registrarGC/);
  });
});
