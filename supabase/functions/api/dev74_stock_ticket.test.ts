// DEV-74 (Emilia 07/12/2026): cada venta descuenta en el momento, de la bodega correcta, sin doble descuento.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { MemoryDb } from "./db.ts";
import { handle } from "./handlers.ts";
import "./tickets_beta_api.ts";
import "./tickets_cancelar_api.ts";
import { lineasDeFacturaATicket } from "./migo_cuadre_api.ts";
import { BODEGA_CABINA, BODEGA_CONSIGNACION, BODEGA_VENTA } from "./erp.ts";
import { BODEGA_DE, CORTE_STOCK_TICKETS, despuesDelCorte, destinoVenta, planStockTicket, qtyProductos, sincronizarStockTicket } from "./stock_ticket.ts";
import type { Row } from "./domain.ts";

const P: Row[] = [
  { id: "vk12", sku: "VK-012", nombre: "345 Relief Cream", clase: "producto", uso: "venta", activo: true },
  { id: "as9", sku: "AS-009", nombre: "AC Clear foam", clase: "producto", uso: "venta", activo: true },
  { id: "ht6", sku: "HT-006", nombre: "Peach serum", clase: "producto", uso: "venta", activo: true },
  { id: "su9", sku: "SU-009", nombre: "Olive lip mask", clase: "producto", uso: "venta", activo: true },
  { id: "jn8", sku: "JN-008", nombre: "RiRe", clase: "producto", uso: "venta", activo: true },
  { id: "inv2", sku: "INV-002", nombre: "Biodance", clase: "producto", uso: "cabina", activo: true },
  { id: "ml9", sku: "ML-009", nombre: "Mask", clase: "producto", uso: "ambos", activo: true },
  { id: "ml1", sku: "ML-001", nombre: "PDRN propio", clase: "producto", uso: "venta", activo: true, beta_origen: "propio" },
];
const ON = new Set(["AS", "HT", "ML", "PH", "VK"]);
const FICHAS = ["AS", "HT", "ML", "PH", "VK"].map((f) => ({ familia: f, consignacion: true })).concat([{ familia: "JN", consignacion: false }]);
const prodMap = () => new Map(P.map((p) => [String(p.sku), p]));

function db0(stock: Row[] = [], movs: Row[] = []) {
  const db = new MemoryDb();
  db.tables.set("erp_productos", P.map((p) => ({ ...p })));
  db.tables.set("erp_bodegas", [
    { id: BODEGA_VENTA, codigo: "VENTA", nombre: "Venta", tipo: "venta", activo: true },
    { id: BODEGA_CABINA, codigo: "CABINA", nombre: "Cabina", tipo: "cabina", activo: true },
    { id: BODEGA_CONSIGNACION, codigo: "CONSIGNACION", nombre: "Consignación", tipo: "consignacion", activo: true },
  ]);
  db.tables.set("beta_proveedores_ficha", FICHAS);
  db.tables.set("erp_stock", stock);
  db.tables.set("erp_movimientos", movs);
  return db;
}
const stockDe = (db: MemoryDb, pid: string, bod: string) => (db.tables.get("erp_stock") || []).filter((r) => r.producto_id === pid && r.bodega_id === bod).reduce((a, r) => a + Number(r.cantidad), 0);
const movsDe = (db: MemoryDb, ref: string) => (db.tables.get("erp_movimientos") || []).filter((m) => m.ticket_ref === ref);
const NOW = new Date("2026-12-07T17:00:00Z");
const TK_POST = { id: 9001, beta_num: "TK-20261207-1", so_num: "TK-SO-9001", timestamp: "2026-12-07 11:00:00+00", orig: { beta: true } };

describe("DEV-74 destino de la venta", () => {
  it("consignación → CONSIGNACION (dueño; misma bodega Venta, DEV-74b); propio → VENTA; uso cabina y máscaras ML-009 → CABINA; producto apagado «propio» → VENTA", () => {
    const m = prodMap();
    assert.equal(destinoVenta(m.get("VK-012")!, ON), "CONSIGNACION");
    assert.equal(destinoVenta(m.get("HT-006")!, ON), "CONSIGNACION", "todo HT es consignación");
    assert.equal(destinoVenta(m.get("AS-009")!, ON), "CONSIGNACION");
    assert.equal(destinoVenta(m.get("SU-009")!, ON), "VENTA");
    assert.equal(destinoVenta(m.get("JN-008")!, ON), "VENTA", "JN no es consignación");
    assert.equal(destinoVenta(m.get("INV-002")!, ON), "CABINA", "uso cabina también descuenta");
    assert.equal(destinoVenta(m.get("ML-009")!, ON), "CABINA");
    assert.equal(destinoVenta(m.get("ML-001")!, ON), "VENTA");
    assert.equal(BODEGA_DE.CONSIGNACION, BODEGA_VENTA, "DEV-74b: consignación y propio salen de la misma bodega Venta");
  });
  it("corte del conteo 04/12 18:45 (reloj de pared)", () => {
    assert.equal(CORTE_STOCK_TICKETS, "2026-12-04T18:45:00");
    assert.equal(despuesDelCorte({ timestamp: "2026-12-05 15:23:34+00" }), true);
    assert.equal(despuesDelCorte({ timestamp: "2026-11-27T10:00:00Z" }), false);
    assert.equal(despuesDelCorte({}), true, "ticket nuevo sin fecha");
  });
  it("plan: debita solo lo que falta y con dueño; devuelve a la bodega de donde salió", () => {
    const quiere = qtyProductos([{ tipo: "producto", sku: "VK-012", cantidad: 2 }, { tipo: "extra", sku: "15", cantidad: 1 }, { tipo: "producto", sku: "SU-009", cantidad: 1 }]);
    const movs = [{ producto_id: "vk12", bodega_id: BODEGA_CONSIGNACION, delta: -1, tipo: "venta", ticket_ref: "R" }];
    const plan = planStockTicket({ ref: "R", quiere, base: "kardex", movs, prods: prodMap(), famsOn: ON });
    assert.equal(plan.length, 2);
    const vk = plan.find((m) => m.producto_id === "vk12")!;
    assert.equal(vk.delta, -1); assert.equal(vk.bodega_id, BODEGA_VENTA, "DEV-74b: una sola bodega Venta"); assert.equal(vk.propietario, "consignacion");
    const su = plan.find((m) => m.producto_id === "su9")!;
    assert.equal(su.delta, -1); assert.equal(su.bodega_id, BODEGA_VENTA); assert.equal(su.propietario, "sunsu");
    const dev = planStockTicket({ ref: "R", quiere: new Map(), base: "kardex", movs, prods: prodMap(), famsOn: ON });
    // Lo que salió de la antigua bodega Consignación vuelve a Venta, con dueño consignación.
    assert.deepEqual(dev.map((m) => [m.producto_id, m.bodega_id, m.delta, m.tipo, m.propietario]), [["vk12", BODEGA_VENTA, 1, "anulacion", "consignacion"]]);
  });
});

describe("DEV-74 sincronizarStockTicket (kardex en memoria)", () => {
  it("alta: consignación sale de Venta con dueño consignación, cabina de Cabina; repetir no descuenta otra vez", async () => {
    const db = db0([
      { producto_id: "vk12", bodega_id: BODEGA_VENTA, sububicacion: "", lote: "", cantidad: 5, propietario: "consignacion" },
      { producto_id: "inv2", bodega_id: BODEGA_CABINA, sububicacion: "", lote: "", cantidad: 23, propietario: "sunsu" },
    ]);
    const tk = { ...TK_POST, orig: { beta: true, "VK-012": 1, "INV-002": 3 } };
    const m1 = await sincronizarStockTicket(db, "test", tk, NOW);
    assert.equal(m1.length, 2);
    assert.equal(stockDe(db, "vk12", BODEGA_VENTA), 4);
    assert.equal(stockDe(db, "vk12", BODEGA_CONSIGNACION), 0, "DEV-74b: nada en la antigua bodega Consignación");
    assert.equal(stockDe(db, "inv2", BODEGA_CABINA), 20);
    const m2 = await sincronizarStockTicket(db, "test", tk, NOW);
    assert.equal(m2.length, 0, "idempotente");
    assert.equal(stockDe(db, "vk12", BODEGA_VENTA), 4);
    assert.equal(movsDe(db, "TK-20261207-1").find((m) => m.producto_id === "vk12")!.propietario, "consignacion");
  });
  it("edición: 1 → 3 descuenta 2; 3 → 1 devuelve 2 a la misma bodega", async () => {
    const db = db0([{ producto_id: "as9", bodega_id: BODEGA_VENTA, sububicacion: "", lote: "", cantidad: 5, propietario: "consignacion" }]);
    await sincronizarStockTicket(db, "t", TK_POST, NOW, { despues: [{ tipo: "producto", sku: "AS-009", cantidad: 1 }] });
    assert.equal(stockDe(db, "as9", BODEGA_VENTA), 4);
    await sincronizarStockTicket(db, "t", TK_POST, NOW, { despues: [{ tipo: "producto", sku: "AS-009", cantidad: 3 }], antes: [{ tipo: "producto", sku: "AS-009", cantidad: 1 }] });
    assert.equal(stockDe(db, "as9", BODEGA_VENTA), 2);
    await sincronizarStockTicket(db, "t", TK_POST, NOW, { despues: [{ tipo: "producto", sku: "AS-009", cantidad: 1 }], antes: [{ tipo: "producto", sku: "AS-009", cantidad: 3 }] });
    assert.equal(stockDe(db, "as9", BODEGA_VENTA), 4);
    await sincronizarStockTicket(db, "t", TK_POST, NOW, { despues: [{ tipo: "producto", sku: "AS-009", cantidad: 1 }] });
    assert.equal(stockDe(db, "as9", BODEGA_VENTA), 4, "volver a guardar igual no mueve");
  });
  it("si una llamada anterior falló, la siguiente completa la venta (TK-SO-2106)", async () => {
    const db = db0([{ producto_id: "vk12", bodega_id: BODEGA_VENTA, sububicacion: "", lote: "", cantidad: 5, propietario: "consignacion" }]);
    // El alta no tenía productos (vienen de la factura) y la factura escribió las líneas sin mover stock.
    await sincronizarStockTicket(db, "t", TK_POST, NOW, { despues: [{ tipo: "producto", sku: "VK-012", cantidad: 1 }] });
    assert.equal(stockDe(db, "vk12", BODEGA_VENTA), 4);
  });
  it("ticket anterior al conteo: no re-descuenta huecos viejos, solo el cambio de esta edición", async () => {
    const db = db0([{ producto_id: "su9", bodega_id: BODEGA_VENTA, sububicacion: "", lote: "", cantidad: 13, propietario: "sunsu" }]);
    const viejo = { id: 1727, so_num: "TK-SO-1727", beta_num: "TK-20261103-1", timestamp: "2026-11-03 10:00:00+00", orig: { beta: true, "SU-009": 1 } };
    const L1 = [{ tipo: "producto", sku: "SU-009", cantidad: 1 }];
    assert.equal((await sincronizarStockTicket(db, "t", viejo, NOW, { despues: L1, antes: L1 })).length, 0);
    assert.equal(stockDe(db, "su9", BODEGA_VENTA), 13, "el conteo del 04/12 ya absorbió esa venta");
    await sincronizarStockTicket(db, "t", viejo, NOW, { despues: [{ tipo: "producto", sku: "SU-009", cantidad: 2 }], antes: L1 });
    assert.equal(stockDe(db, "su9", BODEGA_VENTA), 12);
  });
  it("ticket cancelado devuelve lo que sacó", async () => {
    const db = db0([{ producto_id: "vk12", bodega_id: BODEGA_VENTA, sububicacion: "", lote: "", cantidad: 5, propietario: "consignacion" }]);
    await sincronizarStockTicket(db, "t", { ...TK_POST, orig: { beta: true, "VK-012": 2 } }, NOW);
    assert.equal(stockDe(db, "vk12", BODEGA_VENTA), 3);
    await sincronizarStockTicket(db, "t", { ...TK_POST, orig: { beta: true, "VK-012": 2, anulado: true } }, NOW);
    assert.equal(stockDe(db, "vk12", BODEGA_VENTA), 5);
  });
});

describe("DEV-74 líneas de la factura Migo descuentan stock", () => {
  it("asociar la factura con productos (AS-009, VK-012) descuenta de Venta (dueño consignación), una sola vez", async () => {
    const db = db0([
      { producto_id: "vk12", bodega_id: BODEGA_VENTA, sububicacion: "", lote: "", cantidad: 5, propietario: "consignacion" },
      { producto_id: "as9", bodega_id: BODEGA_VENTA, sububicacion: "", lote: "", cantidad: 5, propietario: "consignacion" },
    ]);
    db.tables.set("tickets", [{ ...TK_POST, id: 646397, so_num: "TK-SO-2106", beta_num: "TK-20261205-1751", timestamp: "2026-12-05 15:23:34+00" }]);
    db.tables.set("beta_migo_facturas_vivo", [{ factura: "001-001-000003104", seq: 3104, fecha: "2026-12-05", total: 73.17, lineas: [
      { codigo: "SUNSU-VK-012", sku: "SUNSU-VK-012", producto: "DR. ALTHEA 345 Relief Cream", cantidad: 1, precio_unit: 39.13, total: 45 },
      { codigo: "SUNSU-AS-009", sku: "SUNSU-AS-009", producto: "AC CLEAR Clensing foam", cantidad: 1, precio_unit: 24.5, total: 28.17 },
    ] }]);
    db.tables.set("catalogo", [
      { sku: "SUNSU-VK-012", producto_servicio: "DR. ALTHEA 345 Relief Cream", tipo: "PRODUCTO", total_con_iva: 45, subtotal: 39.13, activo: true },
      { sku: "SUNSU-AS-009", producto_servicio: "AC CLEAR Clensing foam", tipo: "PRODUCTO", total_con_iva: 28.17, subtotal: 24.5, activo: true },
    ]);
    for (const t of ["beta_migo_borradores", "beta_tickets", "beta_ticket_lineas", "beta_paquete_ajustes", "log_acciones", "beta_sku_alias", "paquetes"]) db.tables.set(t, []);
    const ctx = { db, now: NOW } as never;
    const tk = { id: 646397, so_num: "TK-SO-2106", beta_num: "TK-20261205-1751", clave: "TK-SO-2106", timestamp: "2026-12-05 15:23:34+00" };
    const r = await lineasDeFacturaATicket(ctx, "test", "001-001-000003104", tk);
    assert.equal(r.ok, true);
    const prods = (db.tables.get("beta_ticket_lineas") || []).filter((l) => l.tipo === "producto").map((l) => l.sku).sort();
    assert.deepEqual(prods, ["AS-009", "VK-012"]);
    assert.equal(stockDe(db, "vk12", BODEGA_VENTA), 4);
    assert.equal(stockDe(db, "as9", BODEGA_VENTA), 4);
    await lineasDeFacturaATicket(ctx, "test", "001-001-000003104", tk);
    assert.equal(stockDe(db, "vk12", BODEGA_VENTA), 4, "reasociar no descuenta otra vez");
    assert.equal(stockDe(db, "as9", BODEGA_VENTA), 4);
  });
});

describe("DEV-74 alta de ticket por la API", () => {
  it("crearTicket con un producto de consignación descuenta de Venta con dueño consignación (DEV-74b)", async () => {
    const db = db0([{ producto_id: "vk12", bodega_id: BODEGA_VENTA, sububicacion: "", lote: "", cantidad: 5, propietario: "consignacion" }]);
    db.tables.set("sesiones", [{ token: "adm", uid: "admin", rol: "admin", name: "Emilia", exp: "2099-01-01T00:00:00.000Z" }]);
    db.tables.set("usuarios", [{ id: "admin", nombre: "Emilia", rol: "admin" }]);
    for (const t of ["log_acciones", "tickets", "gift_cards", "gift_cards_digitales", "catalogo", "paquetes", "beta_tickets", "beta_ticket_lineas"]) db.tables.set(t, []);
    const h = (a: string, p: Row = {}) => handle(a, { token: "adm", ...p }, { now: NOW, env: {}, fetchImpl: fetch, legacyLogin: async () => ({}), db, token: "adm" } as never) as Promise<Row>;
    const r = await h("crearTicket", { nombre: "Jazmín", apellido: "Jurado", cedula: "1700000001", estimado: 45, cosmetologa: "Daniela Mora", productos: { "VK-012": 1 }, ignorar_borrador: true, forzar_duplicado: true });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(stockDe(db, "vk12", BODEGA_VENTA), 4);
    assert.equal(stockDe(db, "vk12", BODEGA_CONSIGNACION), 0);
    assert.equal(movsDe(db, (db.tables.get("erp_movimientos") || []).find((m) => m.producto_id === "vk12")!.ticket_ref as string)[0].propietario, "consignacion");
  });
});

describe("DEV-74 todos los caminos usan el mismo descuento", () => {
  const f = (x: string) => readFileSync(new URL("./" + x, import.meta.url), "utf8");
  it("alta, edición, factura Migo y los envoltorios viejos llaman a sincronizarStockTicket", () => {
    assert.match(f("handlers.ts"), /sincronizarStockTicket\(ctx\.db, actor,/);
    assert.match(f("tickets_beta_api.ts"), /sincronizarStockTicket\(ctx\.db, actorOf\(ses\), r, ctx\.now, \{ despues: L, antes: actuales/);
    assert.match(f("migo_cuadre_api.ts"), /sincronizarStockTicket\(ctx\.db, actor, fila, ctx\.now/);
    assert.match(f("compras_flujo.ts"), /sincronizarStockTicket/);
    assert.match(f("tickets_cancelar_api.ts"), /sincronizarStockTicket/);
    assert.doesNotMatch(f("compras_flujo.ts"), /if \(uso === "cabina"\) continue;\n\s*moves\.push/);
  });
});
