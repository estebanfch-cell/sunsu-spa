import { qtyPagableProveedor } from "./inventario_modelo.ts";
// TK-OC1630 (Emilia t1017u): OC de consignación 16–30 nov 2026.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MemoryDb } from "./db.ts";
import { borradorConsig, refsTicketConsig, ymdEcConsig } from "./ventas.ts";
import { siguienteOc } from "./compras_beta.ts";
import { pendientesRestock } from "./consignacion_beta_api.ts";

const VENTA = "11111111-1111-4111-8111-111111111111";
function semilla() {
  const db = new MemoryDb();
  db.tables.set("erp_proveedores", [{ id: "p1", nombre: "Allskin Company S.A.S", activo: true, legacy_sheet_row: 3 }]);
  db.tables.set("proveedores", [{ sheet_row: 3, nombre: "Allskin Company S.A.S", familia: "AS" }]);
  db.tables.set("erp_productos", [{ id: "a2", sku: "AS-002", nombre: "Jabón", costo_promedio: 11.26, activo: true, uso: "venta" }]);
  db.tables.set("erp_bodegas", [{ id: VENTA, codigo: "VENTA", nombre: "Venta", tipo: "venta" }]);
  db.tables.set("erp_stock", []);
  db.tables.set("tickets", [
    // 17-nov: sin kardex (antes del kardex de ventas) → cuenta por ticket
    { id: 1, sheet_row: 1902, so_num: "TK-SO-1902", timestamp: "2026-11-17T18:00:43Z", as_002: 1 },
    // 19-nov: tiene kardex → manda el kardex, no se cuenta doble
    { id: 2, sheet_row: 1925, so_num: "TK-SO-1925", beta_num: "TK-20261119-1571", timestamp: "2026-11-19T15:22:00Z", as_002: 1 },
    // borrado y anulado: no cuentan
    { id: 3, sheet_row: 1930, so_num: "TK-SO-1930", timestamp: "2026-11-20T15:00:00Z", as_002: 1, borrado_at: "2026-11-20T16:00:00Z" },
    { id: 4, sheet_row: 1931, so_num: "TK-SO-1931", timestamp: "2026-11-20T15:00:00Z", as_002: 1, orig: { anulado: true } },
    // 30-nov 20:00 Ecuador = 1-dic UTC: es del periodo 16–30
    { id: 5, sheet_row: 1940, so_num: "TK-SO-1940", timestamp: "2026-12-01T01:00:00Z", as_002: 1 },
    // 1-dic Ecuador: fuera
    { id: 6, sheet_row: 1941, so_num: "TK-SO-1941", timestamp: "2026-12-01T15:00:00Z", as_002: 1 },
  ]);
  db.tables.set("erp_movimientos", [
    { id: 1, fecha: "2026-11-19T15:22:36Z", producto_id: "a2", bodega_id: VENTA, delta: -1, tipo: "venta", ticket_ref: "TK-20261119-1571", propietario: "consignacion" },
  ]);
  db.tables.set("erp_consignacion_consumo", []);
  db.tables.set("beta_consig_precios", [{ familia: "AS", sku: "AS-002", precio: 11.26, fuente: "oc", oc_numero: "OC-2026-085" }]);
  return db;
}

describe("TK-OC1630 consignación 16–30 nov", () => {
  it("cuenta los tickets sin movimiento de kardex y no duplica los que sí lo tienen", async () => {
    const r = await borradorConsig(semilla(), new Date("2026-12-02T20:00:00Z"), { proveedor_id: "p1", familia: "AS", anio: 2026, mes: 11, quincena: 2, soloConsig: true });
    assert.equal(r.ok, true, JSON.stringify(r));
    const it = (r.items as Record<string, unknown>[]).find((x) => x.sku === "AS-002")!;
    assert.equal(it.vendido, 3); // 1902 (ticket) + 1571 (kardex) + 1940 (30-nov noche Ecuador)
    assert.equal((r.totales as Record<string, number>).subtotal, 33.78);
    assert.equal((r.totales as Record<string, number>).iva, 5.07);
  });
  it("fecha de Ecuador y referencias del ticket", () => {
    assert.equal(ymdEcConsig("2026-12-01T01:00:00Z"), "2026-11-30");
    assert.equal(ymdEcConsig("2026-11-16"), "2026-11-16");
    assert.deepEqual(refsTicketConsig({ beta_num: "TK-20261119-1571", so_num: "TK-SO-1925", sheet_row: 1925 }), ["TK-20261119-1571", "TK-SO-1925", "TK-ROW-1925"]);
  });
  it("el número de OC sigue la secuencia real (hoja vieja hasta 087) con 3 dígitos", () => {
    const app = [{ numero: "OC-2026-079" }, { numero: "OC-2026-0080" }, { numero: "OC-2026-0081" }, { numero: null }];
    assert.equal(siguienteOc(app, [{ numorden: "OC-2026-087" }, { numorden: "OC-2026-085" }], 2026), "OC-2026-088");
    assert.equal(siguienteOc([...app, { numero: "OC-2026-088" }], [{ numorden: "OC-2026-087" }], 2026), "OC-2026-089");
    assert.equal(siguienteOc([], [], 2027), "OC-2027-001");
  });
  it("restock: lo no recibido de pedidos anteriores sale como pendiente", () => {
    const rst = [
      { id: "r3", numero: "RST-2026-0003", estado: "abierta", desde: "2026-11-01", hasta: "2026-11-15", created_at: "2026-11-18T18:53:55Z", lineas: [{ producto_id: "a3", sku: "AS-003", nombre: "Crema", cantidad: 10, recibido: 0 }, { producto_id: "a6", sku: "AS-006", nombre: "Patch", cantidad: 5, recibido: 0 }] },
      { id: "r1", numero: "RST-2026-0001", estado: "recibida", desde: "2026-11-01", hasta: "2026-11-15", created_at: "2026-11-18T18:42:03Z", lineas: [{ sku: "ML-005", cantidad: 8, recibido: 8 }] },
      { id: "r5", numero: "RST-2026-0005", estado: "abierta", desde: "2026-11-16", hasta: "2026-11-30", created_at: "2026-12-02T21:52:21Z", lineas: [{ sku: "AS-002", cantidad: 8, recibido: 0 }] },
    ];
    const P = pendientesRestock(rst, "2026-11-16");
    assert.deepEqual(P.map((x) => [x.rst, x.sku, x.pendiente]), [["RST-2026-0003", "AS-003", 10], ["RST-2026-0003", "AS-006", 5]]);
  });
  it("un alias no convierte VK-007 en HT-003 ni lo cuenta dos veces", async () => {
    const db = new MemoryDb();
    db.tables.set("erp_proveedores", [{ id: "pv", nombre: "Maira Fernanda Moya Rojas", activo: true, legacy_sheet_row: 5 }, { id: "ph", nombre: "Hebetronic S.A", activo: true, legacy_sheet_row: 4 }]);
    db.tables.set("proveedores", [{ sheet_row: 5, nombre: "Maira Fernanda Moya Rojas", familia: "VK" }, { sheet_row: 4, nombre: "Hebetronic S.A", familia: "HT" }]);
    db.tables.set("erp_productos", [{ id: "v7", sku: "VK-007", sku_proveedor: "VK-007", nombre: "Foam VK", activo: true, uso: "venta" }, { id: "h3", sku: "HT-003", sku_proveedor: "HT-003", nombre: "Foam HT", activo: true, uso: "venta" }]);
    db.tables.set("beta_sku_alias", [{ alias: "VK-007", sku: "HT-003" }]);
    db.tables.set("erp_bodegas", [{ id: VENTA, codigo: "VENTA", nombre: "Venta", tipo: "venta" }]);
    db.tables.set("erp_stock", []);
    db.tables.set("tickets", [{ id: 9, sheet_row: 1984, so_num: "TK-SO-1984", beta_num: "TK-20261124-1629", timestamp: "2026-11-24T17:41:49Z", vk_007: 1 }]);
    db.tables.set("erp_movimientos", [{ id: 1, fecha: "2026-11-24T22:41:49Z", producto_id: "v7", bodega_id: VENTA, delta: -1, tipo: "venta", ticket_ref: "TK-20261124-1629" }]);
    db.tables.set("erp_consignacion_consumo", []);
    const now = new Date("2026-12-02T20:00:00Z");
    const vk = await borradorConsig(db, now, { proveedor_id: "pv", familia: "VK", anio: 2026, mes: 11, quincena: 2, soloConsig: true });
    const ht = await borradorConsig(db, now, { proveedor_id: "ph", familia: "HT", anio: 2026, mes: 11, quincena: 2, soloConsig: true });
    assert.deepEqual((vk.fact as Record<string, unknown>[]).map((x) => [x.sku, x.vendido]), [["VK-007", 1]]);
    assert.deepEqual((ht.fact as Record<string, unknown>[]).map((x) => [x.sku, x.vendido]), []);
  });
  it("deshacer una recepción (anulacion de doc recepcion) no cuenta como vendido", () => {
    assert.equal(qtyPagableProveedor({ tipo: "anulacion", delta: -5, propietario: "consignacion", doc_tipo: "recepcion" }, { codigo: "VENTA", tipo: "venta" }), 0);
    assert.equal(qtyPagableProveedor({ tipo: "anulacion", delta: 1, propietario: "consignacion", doc_tipo: "ticket" }, { codigo: "VENTA", tipo: "venta" }), -1);
    assert.equal(qtyPagableProveedor({ tipo: "venta", delta: -2, propietario: "consignacion", doc_tipo: "ticket" }, { codigo: "VENTA", tipo: "venta" }), 2);
  });
});
