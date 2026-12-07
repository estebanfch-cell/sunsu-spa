// DEV-74b (Emilia 07/12/2026): UNA sola bodega de Venta. Ahí están los productos de consignación
// (HT, VK, ML, AS, PH…) y los propios (JN, SU, Bazar). Consignación es solo el dueño, para pagar al proveedor.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { MemoryDb } from "./db.ts";
import { BODEGA_CABINA, BODEGA_CONSIGNACION, BODEGA_VENTA, runErp, unaBodegaVenta } from "./erp.ts";
import { duenoConsig } from "./consig_config.ts";
import { qtyPagableProveedor } from "./inventario_modelo.ts";
import { destinoDe } from "./recepciones.ts";
import { KARDEX_GRUPO } from "./stock_unico.ts";
import { BODEGA_DE } from "./stock_ticket.ts";
import type { Row } from "./domain.ts";

const ON = new Set(["AS", "HT", "ML", "PH", "VK"]);
const BODS = [
  { id: BODEGA_VENTA, codigo: "VENTA", nombre: "Venta", tipo: "venta", activo: true },
  { id: BODEGA_CABINA, codigo: "CABINA", nombre: "Cabina", tipo: "cabina", activo: true },
  { id: BODEGA_CONSIGNACION, codigo: "CONSIGNACION", nombre: "Consignación", tipo: "consignacion", activo: true },
];

describe("DEV-74b una sola bodega Venta", () => {
  it("todo lo que ENTRA a la antigua bodega Consignación entra a Venta con dueño consignación", () => {
    const out = unaBodegaVenta([
      { op: "move", producto_id: "a", bodega_id: BODEGA_CONSIGNACION, delta: 3, tipo: "recepcion" },
      { op: "move", producto_id: "a", bodega_id: BODEGA_CONSIGNACION, delta: 1, tipo: "anulacion", propietario: "consignacion" },
      { op: "move", producto_id: "a", bodega_id: BODEGA_CONSIGNACION, delta: -1, tipo: "venta" },
      { op: "move", producto_id: "b", bodega_id: BODEGA_VENTA, delta: 2, tipo: "recepcion", propietario: "sunsu" },
      { op: "upsert", table: "x", bodega_id: BODEGA_CONSIGNACION },
    ] as never[]) as Row[];
    assert.deepEqual(out.map((m) => [m.bodega_id, m.propietario]), [
      [BODEGA_VENTA, "consignacion"], [BODEGA_VENTA, "consignacion"],
      [BODEGA_CONSIGNACION, undefined], // una salida de un saldo viejo puede vaciarlo
      [BODEGA_VENTA, "sunsu"], [BODEGA_CONSIGNACION, undefined],
    ]);
  });
  it("destinos: recepción, ticket y kardex de Productos apuntan a Venta", () => {
    assert.equal(destinoDe({ sku: "HT-007", uso: "venta" }, ON).bodega_id, BODEGA_VENTA);
    assert.equal(destinoDe({ sku: "JN-001", uso: "venta" }, ON).bodega_id, BODEGA_VENTA);
    assert.equal(BODEGA_DE.CONSIGNACION, BODEGA_VENTA);
    assert.equal(KARDEX_GRUPO.BCONSIG, BODEGA_VENTA);
    assert.equal(KARDEX_GRUPO.CONSIGNACION, BODEGA_VENTA);
  });
  it("dueño: HT/VK/ML/AS/PH de consignación (también ML-009…014 que se venden desde cabina); JN, SU, Bazar y «propio» no", () => {
    assert.equal(duenoConsig({ sku: "HT-006" }, ON), true);
    assert.equal(duenoConsig({ sku: "VK-007" }, ON), true);
    assert.equal(duenoConsig({ sku: "ML-011", uso: "ambos" }, ON), true);
    assert.equal(duenoConsig({ sku: "PH-001" }, ON), true);
    assert.equal(duenoConsig({ sku: "JN-001" }, ON), false);
    assert.equal(duenoConsig({ sku: "SU-009" }, ON), false);
    assert.equal(duenoConsig({ sku: "BV-001" }, ON), false);
    assert.equal(duenoConsig({ sku: "ML-001", beta_origen: "propio" }, ON), false);
  });
  it("el pago al proveedor sale del dueño, no de la bodega: Venta+consignación paga igual que la antigua bodega Consignación", () => {
    const [ven, cons] = [BODS[0], BODS[2]];
    const antes = qtyPagableProveedor({ tipo: "venta", delta: -2, bodega_id: BODEGA_CONSIGNACION, propietario: "consignacion" }, cons);
    const ahora = qtyPagableProveedor({ tipo: "venta", delta: -2, bodega_id: BODEGA_VENTA, propietario: "consignacion" }, ven);
    assert.equal(antes, 2); assert.equal(ahora, 2);
    assert.equal(qtyPagableProveedor({ tipo: "venta", delta: -2, bodega_id: BODEGA_VENTA, propietario: "sunsu" }, ven), 0, "lo propio no se paga");
    assert.equal(qtyPagableProveedor({ tipo: "transferencia_in", delta: 5, bodega_id: BODEGA_VENTA, propietario: "consignacion" }, ven), 0, "la migración (transferencia) no es venta");
  });
  it("stock_delta a la bodega Consignación termina en Venta (sin crear stock en la bodega vieja)", async () => {
    const db = new MemoryDb();
    db.tables.set("erp_bodegas", BODS);
    db.tables.set("erp_productos", [{ id: "ht7", sku: "HT-007", nombre: "Serum", clase: "producto", uso: "venta", activo: true }]);
    db.tables.set("erp_stock", [{ producto_id: "ht7", bodega_id: BODEGA_VENTA, sububicacion: "", lote: "", cantidad: 5, propietario: "consignacion" }]);
    db.tables.set("erp_movimientos", []);
    const r = await runErp("stock_delta", { moves: [{ sku: "HT-007", bodega_id: BODEGA_CONSIGNACION, delta: 2, tipo: "ajuste", legacy_ref: "t74b:1" }] }, db, "test", new Date("2026-12-07T18:00:00Z"));
    assert.equal(r.ok, true, JSON.stringify(r));
    const st = (b: string) => (db.tables.get("erp_stock") || []).filter((x) => x.producto_id === "ht7" && x.bodega_id === b).reduce((a, x) => a + Number(x.cantidad), 0);
    assert.equal(st(BODEGA_VENTA), 7);
    assert.equal(st(BODEGA_CONSIGNACION), 0);
  });
  it("UI: Consignación no se elige como bodega; el conteo de Venta incluye consignación y propio", () => {
    const f = (x: string) => readFileSync(new URL("../../../" + x, import.meta.url), "utf8");
    assert.match(f("mc-nav.js"), /DEV-74b[\s\S]*?\.filter\(function \(b\) \{ return String\(b\.codigo \|\| ""\)\.toUpperCase\(\) !== "CONSIGNACION"/);
    assert.match(f("mc-conteo.js"), /data-cf-bod="CONSIGNACION">Venta<small>Todo lo que está a la venta: consignación y propio/);
    assert.doesNotMatch(f("mc-productos.js"), /En consignación \(del proveedor, aparte\)/);
    assert.match(f("mc-consignacion.js"), /var UNA_BODEGA_VENTA = true;/);
  });
});
