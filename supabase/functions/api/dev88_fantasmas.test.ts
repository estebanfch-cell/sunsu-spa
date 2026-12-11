// DEV-88 (Emilia 11/12/2026): tickets de la hoja con columnas corridas contaban un producto «fantasma», y la OC de
// consignación cobraba sin tope. Una sola versión por ticket + tope recibido − ya cobrado + Migo ±3 días en rojo.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { productQtys } from "./domain.ts";
import { cobradoPorSku, evaluarLinea, migoPorSku, recibidoPorSku } from "./consig_tope.ts";
import { MemoryDb } from "./db.ts";
import { handle } from "./handlers.ts";
import "./compras_api.ts";
import "./compras_beta_api.ts";
import "./recepciones_api.ts";
import "./consignacion_beta_api.ts";
import "./actas_api.ts";

describe("DEV-88 · una sola versión del ticket de la hoja", () => {
  it("TK-SO-1918 sin migrar (vk_015 + orig VK-013) cuenta solo VK-013", () => {
    const r = { origin: "sheet", vk_015: 1, as_002: 1, orig: { "VK-013": 1, "AS-002": 1, NOMBRE: "X" } };
    assert.deepEqual(productQtys(r).map((x) => x.sku + ":" + x.qty).sort(), ["AS-002:1", "VK-013:1"]);
  });
  it("ticket de la hoja ya migrado: columnas y orig coinciden, cuenta una vez", () => {
    assert.deepEqual(productQtys({ origin: "sheet", vk_013: 1, orig: { "VK-013": 1 } }), [{ sku: "VK-013", qty: 1 }]);
  });
  it("ticket de la hoja sin productos en orig usa las columnas", () => {
    assert.deepEqual(productQtys({ origin: "sheet", ht_002: 2, orig: { NOMBRE: "Ana" } }), [{ sku: "HT-002", qty: 2 }]);
  });
  it("ticket de la beta no cambia: columnas + códigos sin columna del orig", () => {
    const r = { origin: "beta", vk_012: 2, orig: { beta: true, "VK-012": 2, "INV-123": 1 } };
    assert.deepEqual(productQtys(r).map((x) => x.sku + ":" + x.qty), ["VK-012:2", "INV-123:1"]);
  });
});

describe("DEV-88 · tope de la OC de consignación", () => {
  const sku = (m: Record<string, unknown>) => String(m.sku);
  it("recibido = recepciones y sus reversos (VK-015: 4 +5 −5 +5 −5 = 4)", () => {
    const movs = [
      { sku: "VK-015", tipo: "recepcion", doc_tipo: "entrada", delta: 4 },
      { sku: "VK-015", tipo: "venta", doc_tipo: "ticket", delta: -1 },
      { sku: "VK-015", tipo: "recepcion", doc_tipo: "recepcion", delta: 5 },
      { sku: "VK-015", tipo: "anulacion", doc_tipo: "recepcion", delta: -5 },
      { sku: "VK-015", tipo: "recepcion", doc_tipo: "restock", delta: 5 },
      { sku: "VK-015", tipo: "ajuste", doc_tipo: "restock", delta: -5 },
      { sku: "VK-015", tipo: "ajuste", doc_tipo: "ajuste", delta: 1 },
    ];
    assert.equal(recibidoPorSku(movs, sku).get("VK-015"), 4);
  });
  it("ya cobrado suma OC viejas (fact) y del app, sin la OC excluida ni canceladas", () => {
    const ordenes = [{ numorden: "OC-2026-074", json: JSON.stringify({ fact: [{ sku: "SUNSU-VK-015", vendido: 4 }] }) }];
    const ocs = [{ id: "o91", numero: "OC-2026-091", tipo: "consignacion", estado: "abierta" }, { id: "oX", numero: "OC-X", tipo: "consignacion", estado: "cancelada" }];
    const lin = [{ oc_id: "o91", producto_id: "p15", cantidad: 1 }, { oc_id: "oX", producto_id: "p15", cantidad: 9 }];
    const de = (id: string) => id === "p15" ? "VK-015" : "";
    assert.equal(cobradoPorSku(ordenes, ocs, lin, de).total.get("VK-015"), 5);
    assert.equal(cobradoPorSku(ordenes, ocs, lin, de, new Set(["o91"])).total.get("VK-015"), 4);
  });
  it("bloquea cobrar más que recibido − ya cobrado; historial incompleto solo avisa", () => {
    const a = evaluarLinea("VK-015", 1, 4, 4, 0, 0);
    assert.equal(a.bloquea, true); assert.equal(a.exceso, 1); assert.equal(a.rojo, true);
    const b = evaluarLinea("VK-013", 1, 20, 3, 1, 16);
    assert.equal(b.bloquea, false); assert.equal(b.rojo, false);
    const c = evaluarLinea("HT-003", 2, 34, 47, 2, 5);
    assert.equal(c.historialOk, false); assert.equal(c.bloquea, false);
    const d = evaluarLinea("HT-001", 2, 0, 0, null, 7);
    assert.equal(d.historialOk, false, "stock sin recepción registrada = historial incompleto"); assert.equal(d.bloquea, false);
  });
  it("Migo ±3 días: falta factura del producto = rojo", () => {
    const fac = [
      { factura: "001-001-000002966", fecha: "2026-11-18", lineas: [{ codigo: "SUNSU-VK-013", cantidad: 1, total: 38.53 }] },
      { factura: "001-001-000003012", fecha: "2026-12-02", lineas: [{ codigo: "SUNSU-VK-009", cantidad: 1, total: 43.99 }] },
      { factura: "001-001-000003100", fecha: "2026-12-05", lineas: [{ codigo: "SUNSU-VK-009", cantidad: 1, total: 43.99 }] },
    ];
    const m = migoPorSku(fac, "2026-11-16", "2026-11-30", (c) => c);
    assert.equal(m.hayDatos, true);
    assert.equal(m.qty.get("VK-013"), 1);
    assert.equal(m.qty.get("VK-009"), 1, "3012 (02/12) entra por ±3 días; 3100 (05/12) no");
    const r = evaluarLinea("VK-012", 1, 7, 3, m.qty.get("VK-012") || 0, 3);
    assert.equal(r.rojo, true); assert.equal(r.bloquea, false);
  });
});

describe("DEV-88 · cns_crear_oc bloquea el exceso y no escribe nada", () => {
  it("VK-015 ya cobrado completo: la OC no se crea", async () => {
    const db = new MemoryDb();
    const V = "11111111-1111-4111-8111-111111111111";
    db.tables.set("sesiones", [{ token: "adm", uid: "admin", rol: "super_admin", name: "Emilia", exp: "2099-01-01T00:00:00.000Z" }]);
    db.tables.set("usuarios", [{ id: "admin", nombre: "Emilia", rol: "super_admin" }]);
    db.tables.set("erp_bodegas", [{ id: V, codigo: "VENTA", nombre: "Venta", tipo: "venta", activa: true }]);
    db.tables.set("erp_proveedores", [{ id: "p1", nombre: "Maira Fernanda Moya Rojas", activo: true, legacy_sheet_row: 9 }]);
    db.tables.set("proveedores", [{ sheet_row: 9, nombre: "Maira Fernanda Moya Rojas", familia: "VK" }]);
    db.tables.set("erp_productos", [{ id: "p15", sku: "VK-015", nombre: "Producto 15", costo_promedio: 19.83, activo: true, uso: "venta" }]);
    db.tables.set("erp_stock", []);
    db.tables.set("beta_proveedores_ficha", [{ familia: "VK", consignacion: true }]);
    db.tables.set("erp_movimientos", [{ id: 1, producto_id: "p15", bodega_id: V, tipo: "recepcion", doc_tipo: "entrada", delta: 4, fecha: "2026-10-21T19:00:00Z" }]);
    db.tables.set("ordenes_compra", [{ numorden: "OC-2026-074", json: JSON.stringify({ qLabel: "1-15 Oct 2026", prov: { familia: "VK" }, fact: [{ sku: "SUNSU-VK-015", vendido: 4, compra: 19.83 }] }) }]);
    db.tables.set("tickets", [{ id: 1, origin: "beta", timestamp: "2026-11-18T15:00:00Z", vk_015: 1, orig: { beta: true, "VK-015": 1 } }]);
    for (const t of ["erp_oc", "erp_oc_lineas", "erp_oc_pagos", "erp_recepciones", "erp_recepcion_lineas", "beta_oc_cotizaciones", "beta_consig_restock", "beta_actas", "log_acciones", "erp_consignacion_consumo", "beta_migo_facturas_vivo"]) db.tables.set(t, []);
    // deno-lint-ignore no-explicit-any
    const h = (a: string, p: Record<string, unknown> = {}) => handle(a, { token: "adm", ...p }, { db, now: new Date("2026-12-02T20:00:00Z"), env: {}, fetchImpl: fetch, legacyLogin: async () => ({}), token: "adm" } as never) as Promise<Record<string, any>>;
    const c = await h("cns_calc", { proveedor_id: "p1", anio: 2026, mes: 11, quincena: 2 });
    assert.equal(c.ok, true, JSON.stringify(c));
    const it15 = c.items.find((x: Record<string, unknown>) => x.sku === "VK-015");
    assert.equal(it15.control.bloquea, true);
    assert.match(c.control.error, /VK-015/);
    const oc = await h("cns_crear_oc", { proveedor_id: "p1", anio: 2026, mes: 11, quincena: 2 });
    assert.match(String(oc.error), /más de lo recibido/);
    assert.equal(db.tables.get("erp_oc")!.length, 0, "no se escribió nada");
    assert.equal(db.tables.get("erp_oc_lineas")!.length, 0);
  });
});
