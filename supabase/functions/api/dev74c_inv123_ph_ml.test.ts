// DEV-74c (Emilia 07/12/2026): cajas de gift card (INV-123) sin control de stock;
// PH pendiente de conteo (ella no dio la cantidad); ML no contados el 04/12 salen de Venta.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { MemoryDb } from "./db.ts";
import { esSinControlStock, CAJA_GIFT } from "./alias_migo.ts";
import { BODEGA_CABINA, BODEGA_VENTA } from "./erp.ts";
import { qtyProductos, planStockTicket, sincronizarStockTicket } from "./stock_ticket.ts";
import { famDe } from "./consig_config.ts";
import type { Row } from "./domain.ts";

describe("DEV-74c INV-123 sin control de stock", () => {
  it("esSinControlStock solo cubre la caja de gift card", () => {
    assert.equal(CAJA_GIFT.sku, "INV-123");
    assert.equal(esSinControlStock("INV-123"), true);
    assert.equal(esSinControlStock("SUNSU-INV-123"), true, "skuCode normaliza el prefijo");
    assert.equal(esSinControlStock("VK-012"), false);
    assert.equal(esSinControlStock("35"), false);
  });
  it("qtyProductos ignora INV-123 y deja los demás productos", () => {
    const m = qtyProductos([
      { tipo: "producto", sku: "INV-123", cantidad: 2 },
      { tipo: "producto", sku: "VK-012", cantidad: 1 },
      { tipo: "extra", sku: "15", cantidad: 1 },
    ]);
    assert.equal(m.has("INV-123"), false);
    assert.equal(m.get("VK-012"), 1);
    assert.equal(m.size, 1);
  });
  it("plan y sincronizarStockTicket no descuentan INV-123; sí descuentan el otro producto del ticket", async () => {
    const vk = { id: "vk12", sku: "VK-012", nombre: "345 Relief Cream", clase: "producto", uso: "venta", activo: true };
    const caja = { id: "inv123", sku: "INV-123", nombre: "Caja de gift card", clase: "producto", uso: "venta", activo: true };
    const prods = new Map([["VK-012", vk], ["INV-123", caja]]);
    const on = new Set(["VK"]);
    const plan = planStockTicket({
      ref: "R", quiere: new Map([["INV-123", 1], ["VK-012", 1]]), base: "kardex", movs: [], prods, famsOn: on,
    });
    assert.equal(plan.some((m) => m.producto_id === "inv123"), false);
    assert.equal(plan.find((m) => m.producto_id === "vk12")?.delta, -1);

    const db = new MemoryDb();
    db.tables.set("erp_productos", [vk, caja]);
    db.tables.set("erp_bodegas", [
      { id: BODEGA_VENTA, codigo: "VENTA", nombre: "Venta", tipo: "venta", activo: true },
      { id: BODEGA_CABINA, codigo: "CABINA", nombre: "Cabina", tipo: "cabina", activo: true },
    ]);
    db.tables.set("beta_proveedores_ficha", [{ familia: "VK", consignacion: true }]);
    db.tables.set("erp_stock", [
      { producto_id: "vk12", bodega_id: BODEGA_VENTA, sububicacion: "", lote: "", cantidad: 4, propietario: "consignacion" },
      { producto_id: "inv123", bodega_id: BODEGA_VENTA, sububicacion: "", lote: "", cantidad: 0, propietario: "sunsu" },
    ]);
    db.tables.set("erp_movimientos", []);
    const tk = { id: 1, beta_num: "TK-20261207-caja", timestamp: "2026-12-07 12:00:00+00", orig: { beta: true, "INV-123": 1, "VK-012": 1 } };
    const movs = await sincronizarStockTicket(db, "test", tk, new Date("2026-12-07T18:00:00Z"));
    assert.equal(movs.some((m) => m.producto_id === "inv123"), false);
    const st = (pid: string) => (db.tables.get("erp_stock") || []).filter((r) => r.producto_id === pid).reduce((a, r) => a + Number(r.cantidad), 0);
    assert.equal(st("inv123"), 0, "la cantidad de INV-123 queda como está");
    assert.equal(st("vk12"), 3);
  });
});

describe("DEV-74c PH pendiente de conteo y ML no contados", () => {
  it("la ficha de un PH se marca pendiente de conteo", () => {
    assert.equal(famDe("PH-001"), "PH");
    assert.equal(famDe("PH-007"), "PH");
    const api = readFileSync(new URL("./productos_api.ts", import.meta.url), "utf8");
    assert.ok(api.includes("Pendiente de conteo: Emilia no ha dado la cantidad"));
    assert.ok(api.includes('famDe(code) === "PH"'));
  });
});
