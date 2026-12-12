// DEV-99 (Emilia 12/12/2026): stock de Venta = conteo físico + recepciones − ventas ± ajustes; kardex = erp_stock siempre.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { MemoryDb } from "./db.ts";
import { applyPlan, BODEGA_VENTA, BODEGA_CONSIGNACION, ErpError, invarianteStock, runErp } from "./erp.ts";
import { sincronizarStockTicket } from "./stock_ticket.ts";
import type { Row } from "./domain.ts";

const P: Row[] = [
  { id: "as9", sku: "AS-009", nombre: "AC Clear foam", clase: "producto", uso: "venta", activo: true },
  { id: "vk12", sku: "VK-012", nombre: "345 Relief Cream", clase: "producto", uso: "venta", activo: true },
  { id: "su9", sku: "SU-009", nombre: "Olive lip mask", clase: "producto", uso: "venta", activo: true },
];
const BOD: Row[] = [
  { id: BODEGA_VENTA, codigo: "VENTA", nombre: "Venta", tipo: "venta", activo: true },
  { id: BODEGA_CONSIGNACION, codigo: "CONSIGNACION", nombre: "Consignación", tipo: "consignacion", activo: true },
];
function db0(stock: Row[], movs: Row[] = [], extra: Record<string, Row[]> = {}) {
  const db = new MemoryDb();
  db.tables.set("erp_productos", P.map((p) => ({ ...p })));
  db.tables.set("erp_bodegas", BOD.map((b) => ({ ...b })));
  db.tables.set("beta_proveedores_ficha", ["AS", "VK"].map((f) => ({ familia: f, consignacion: true })));
  db.tables.set("erp_stock", stock);
  db.tables.set("erp_movimientos", movs);
  for (const [k, v] of Object.entries(extra)) db.tables.set(k, v);
  return db;
}
const stk = (db: MemoryDb, pid: string) => (db.tables.get("erp_stock") || []).filter((r) => r.producto_id === pid && r.bodega_id === BODEGA_VENTA).reduce((a, r) => a + Number(r.cantidad), 0);
const kx = (db: MemoryDb, pid: string) => (db.tables.get("erp_movimientos") || []).filter((m) => m.producto_id === pid && m.bodega_id === BODEGA_VENTA).reduce((a, m) => a + Number(m.delta), 0);

describe("DEV-99 invariante kardex = erp_stock", () => {
  it("marca solo los productos/bodegas que no cuadran", () => {
    const stock = [{ producto_id: "as9", bodega_id: BODEGA_VENTA, cantidad: 2 }, { producto_id: "vk12", bodega_id: BODEGA_VENTA, cantidad: 1 }];
    const movs = [{ producto_id: "as9", bodega_id: BODEGA_VENTA, delta: 5 }, { producto_id: "as9", bodega_id: BODEGA_VENTA, delta: -3 }, { producto_id: "vk12", bodega_id: BODEGA_VENTA, delta: 4 }];
    const r = invarianteStock(stock, movs, P, BOD);
    assert.equal(r.descuadres.length, 1);
    assert.equal(r.descuadres[0].sku, "VK-012");
    assert.equal(r.descuadres[0].erp_stock, 1);
    assert.equal(r.descuadres[0].kardex, 4);
  });
  it("stk_invariante responde por runErp y vacío cuando todo cuadra", async () => {
    const db = db0([{ producto_id: "as9", bodega_id: BODEGA_VENTA, cantidad: 2 }], [{ producto_id: "as9", bodega_id: BODEGA_VENTA, delta: 2 }]);
    const r = await runErp("stk_invariante", { _rol: "admin" }, db, "t", new Date("2026-12-12T20:00:00Z"));
    assert.equal(r.ok, true);
    assert.deepEqual(r.descuadres, []);
  });
  it("solo admin puede pedirlo (erp_api)", () => {
    const src = readFileSync(new URL("./erp_api.ts", import.meta.url), "utf8");
    assert.match(src, /stk_invariante.*!esAdmin\(rol\)/);
  });
});

describe("DEV-99 sin recálculo desde la hoja del 24/10", () => {
  const corte = [{ sku: "AS-009", lugar: "VENTA", fecha: "2026-10-24", cantidad: 50 }];
  it("un ajuste parte de erp_stock (2), no de la hoja (50): -3 pide aprobar negativo", async () => {
    const db = db0([{ id: 1, producto_id: "as9", bodega_id: BODEGA_VENTA, sububicacion: "", lote: "", cantidad: 2 }], [{ producto_id: "as9", bodega_id: BODEGA_VENTA, delta: 2 }], { inventario_corte: corte });
    await assert.rejects(applyPlan(db, "t", [{ op: "move", producto_id: "as9", bodega_id: BODEGA_VENTA, delta: -3, tipo: "ajuste" }], "2026-12-12T20:00:00Z", "ajuste_save"), (e) => e instanceof ErpError);
    await applyPlan(db, "t", [{ op: "move", producto_id: "as9", bodega_id: BODEGA_VENTA, delta: -1, tipo: "ajuste" }], "2026-12-12T20:00:00Z", "ajuste_save");
    assert.equal(stk(db, "as9"), 1);
    assert.equal(kx(db, "as9"), 1, "kardex = erp_stock");
  });
  it("erp.ts ya no lee inventario_corte (cortesVenta/saldoTrasCorte eliminados)", () => {
    const src = readFileSync(new URL("./erp.ts", import.meta.url), "utf8");
    assert.doesNotMatch(src, /async function cortesVenta|function saldoTrasCorte|db\.all\("inventario_corte"\)/);
  });
});

describe("DEV-99 operaciones que mueven stock van en una sola transacción (erp_tx stock_delta)", () => {
  it("traslado/ajuste/conteo: los moves van a erp_tx stock_delta y después los documentos", async () => {
    const db = db0([{ id: 1, producto_id: "su9", bodega_id: BODEGA_VENTA, sububicacion: "", lote: "", cantidad: 5 }]);
    const llamadas: Row[] = [];
    db.rpcImpl = async (name, args) => { llamadas.push({ name, ...args }); return { ok: true }; };
    await applyPlan(db, "t", [
      { op: "upsert", table: "erp_ajustes", match: { id: "aj1" }, row: { numero: "AJ-9" } },
      { op: "move", producto_id: "su9", bodega_id: BODEGA_VENTA, delta: -2, tipo: "ajuste", doc_tipo: "ajuste", doc_id: "aj1" },
    ], "2026-12-12T20:00:00Z", "ajuste_save");
    assert.equal(llamadas.length, 1);
    assert.equal(llamadas[0].name, "erp_tx");
    assert.equal(llamadas[0].p_op, "stock_delta");
    assert.deepEqual((llamadas[0].p_steps as Row[]).map((x) => x.op), ["move"]);
    assert.equal((db.tables.get("erp_ajustes") || []).length, 1, "el documento se guarda");
    assert.equal(stk(db, "su9"), 5, "el stock lo escribió erp_tx (en la base), no un update suelto con cantidad absoluta");
  });
  it("la migración 0099 quita erp_stock de las tablas que erp_tx acepta por upsert", () => {
    const sql = readFileSync(new URL("../../../docs/supabase/pending/0099_dev99_erp_tx_sin_upsert_stock.sql", import.meta.url), "utf8");
    const allowed = sql.slice(sql.indexOf("allowed text[]"), sql.indexOf("];", sql.indexOf("allowed text[]")));
    assert.doesNotMatch(allowed, /'erp_stock'/);
    assert.match(allowed, /'beta_consig_restock'/);
  });
});

describe("DEV-99 ticket con productos solo en líneas (factura Migo, TK-SO-2108)", () => {
  it("re-sincronizar sin «despues» usa beta_ticket_lineas y no devuelve unidades vendidas", async () => {
    const ref = "TK-20261205-1753";
    const db = db0(
      [{ id: 1, producto_id: "as9", bodega_id: BODEGA_VENTA, sububicacion: "", lote: "", cantidad: 1, propietario: "consignacion" }],
      [{ producto_id: "as9", bodega_id: BODEGA_VENTA, delta: 2 }, { producto_id: "as9", bodega_id: BODEGA_VENTA, delta: -1, tipo: "venta", ticket_ref: ref }],
      { beta_ticket_lineas: [{ ticket_clave: "TK-SO-2108", tipo: "producto", sku: "AS-009", cantidad: 1 }, { ticket_clave: "TK-SO-2108", tipo: "facial", sku: "01", cantidad: 1 }] },
    );
    const tk = { id: 646399, beta_num: ref, so_num: "TK-SO-2108", timestamp: "2026-12-05 15:00:00+00", orig: { beta: true } };
    const movs = await sincronizarStockTicket(db, "t", tk, new Date("2026-12-12T20:00:00Z"), { nota: "venta" });
    assert.deepEqual(movs, [], "nada que mover: la venta ya está en el kardex");
    assert.equal(stk(db, "as9"), 1);
  });
});
