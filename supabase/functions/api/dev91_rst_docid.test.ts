// DEV-91: recibir un acta sin orden (id «rsa-…») fallaba porque erp_movimientos.doc_id es uuid.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MemoryDb } from "./db.ts";
import { handle } from "./handlers.ts";
import "./compras_api.ts";
import "./compras_beta_api.ts";
import "./recepciones_api.ts";
import "./consignacion_beta_api.ts";
import "./actas_api.ts";

const VEN = "11111111-1111-4111-8111-111111111111";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function semilla() {
  const db = new MemoryDb();
  db.tables.set("sesiones", [
    { token: "adm", uid: "admin", rol: "super_admin", name: "Emilia", exp: "2099-01-01T00:00:00.000Z" },
    { token: "rec", uid: "u-rec", rol: "recepcion", name: "Recepción", exp: "2099-01-01T00:00:00.000Z" },
  ]);
  db.tables.set("usuarios", [{ id: "admin", nombre: "Emilia", rol: "super_admin" }]);
  db.tables.set("erp_bodegas", [{ id: VEN, codigo: "VENTA", nombre: "Venta", tipo: "venta", activa: true }]);
  db.tables.set("erp_proveedores", [{ id: "pas", nombre: "Allskin Company", activo: true, legacy_sheet_row: 5 }]);
  db.tables.set("proveedores", [{ sheet_row: 5, nombre: "Allskin Company", familia: "AS" }]);
  db.tables.set("erp_productos", [
    { id: "a2", sku: "AS-002", nombre: "Jabón", costo_promedio: 5, activo: true, uso: "venta" },
    { id: "a6", sku: "AS-006", nombre: "Parches", costo_promedio: 5, activo: true, uso: "venta" },
    { id: "a10", sku: "AS-010", nombre: "Crema", costo_promedio: 5, activo: true, uso: "venta" },
  ]);
  // stock negativo como en producción (vendido antes de recibir)
  db.tables.set("erp_stock", [{ id: 1, producto_id: "a2", bodega_id: VEN, cantidad: -1 }, { id: 2, producto_id: "a10", bodega_id: VEN, cantidad: -1 }]);
  db.tables.set("tickets", []);
  for (const t of ["erp_oc", "erp_oc_lineas", "erp_oc_pagos", "erp_recepciones", "erp_recepcion_lineas", "erp_movimientos", "beta_oc_cotizaciones", "beta_consig_restock", "beta_actas", "log_acciones", "erp_consignacion_consumo", "beta_stock_movimientos"]) db.tables.set(t, []);
  return db;
}
const h = (db: MemoryDb, action: string, p: Record<string, unknown> = {}) => handle(action, { token: "adm", ...p }, { db, now: new Date("2026-12-12T16:00:00Z"), env: {}, fetchImpl: fetch, legacyLogin: async () => ({}), token: p.token || "adm" } as never) as Promise<Record<string, any>>; // deno-lint-ignore no-explicit-any
const stock = (db: MemoryDb, pid: string) => (db.tables.get("erp_stock") || []).filter((x) => x.producto_id === pid).reduce((a, x) => a + Number(x.cantidad), 0);

describe("DEV-91 recibir acta sin orden con id no uuid", () => {
  it("el movimiento de kardex no lleva un doc_id que no sea uuid, y el stock sube desde negativo", async () => {
    const db = semilla();
    // acta antigua con id «rsa-…» (como RST-2026-0009), insertada tal cual
    db.tables.get("beta_consig_restock")!.push({ id: "rsa-dev90-allskin-20261212", numero: "RST-2026-0009", proveedor_id: "pas", oc_id: null, familia: "AS", desde: "2026-12-12", hasta: "2026-12-12", estado: "abierta", nota: "x",
      lineas: [{ producto_id: "a2", sku: "AS-002", nombre: "Jabón", cantidad: 7, recibido: 0 }, { producto_id: "a6", sku: "AS-006", nombre: "Parches", cantidad: 2, recibido: 0 }, { producto_id: "a10", sku: "AS-010", nombre: "Crema", cantidad: 3, recibido: 0 }] });
    const r = { id: "rsa-dev90-allskin-20261212" };
    const c = await h(db, "rcp_recibir", { oc_id: "rst:" + r.id, idem: "p1", grupos: [{ producto_id: "a2", accion: "recibido", cantidad: 7 }, { producto_id: "a6", accion: "recibido", cantidad: 2 }, { producto_id: "a10", accion: "recibido", cantidad: 3 }] });
    assert.equal(c.ok, true, JSON.stringify(c));
    const movs = db.tables.get("erp_movimientos") || [];
    assert.equal(movs.length, 3);
    for (const m of movs) assert.ok(m.doc_id == null || UUID.test(String(m.doc_id)), "doc_id uuid o vacío: " + String(m.doc_id));
    assert.ok(movs.every((m) => String(m.legacy_ref).startsWith("rst:" + r.id)), "el RST sigue identificado por legacy_ref");
    assert.equal(stock(db, "a2"), 6); assert.equal(stock(db, "a6"), 2); assert.equal(stock(db, "a10"), 2);
    assert.match(c.acta, /^ACTA-2026-/);
  });
  it("un RST normal (id uuid) sigue guardando su doc_id", async () => {
    const db = semilla();
    const r = await h(db, "cns_restock_guardar", { proveedor_id: "pas", desde: "2026-12-01", hasta: "2026-12-15", lineas: [{ producto_id: "a2", cantidad: 2 }] });
    assert.ok(UUID.test(r.id));
    await h(db, "rcp_recibir", { oc_id: "rst:" + r.id, idem: "n1", grupos: [{ producto_id: "a2", accion: "recibido", cantidad: 2 }] });
    assert.equal((db.tables.get("erp_movimientos") || [])[0].doc_id, r.id);
  });
});

describe("DEV-91 ids uuid en actas nuevas", () => {
  it("cns_acta_crear genera id uuid aunque venga clave anti doble toque, y el reintento devuelve la misma", async () => {
    const db = semilla();
    const a = await h(db, "cns_acta_crear", { proveedor_id: "pas", idem: "clave-nueva", lineas: [{ producto_id: "a2", cantidad: 1 }] });
    assert.ok(UUID.test(a.id), "id uuid: " + a.id);
    const b = await h(db, "cns_acta_crear", { proveedor_id: "pas", idem: "clave-nueva", lineas: [{ producto_id: "a2", cantidad: 1 }] });
    assert.equal(b.duplicado, true); assert.equal(b.id, a.id);
    const c = await h(db, "cns_acta_crear", { proveedor_id: "pas", lineas: [{ producto_id: "a6", cantidad: 1 }] });
    assert.ok(UUID.test(c.id));
    assert.equal((db.tables.get("beta_consig_restock") || []).length, 2);
    const r = await h(db, "rcp_recibir", { oc_id: "rst:" + a.id, idem: "u1", grupos: [{ producto_id: "a2", accion: "recibido", cantidad: 1 }] });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal((db.tables.get("erp_movimientos") || [])[0].doc_id, a.id);
  });
  it("RST-2026-0009 (id rsa-…) sigue igual: el reintento con su clave no crea otra y se recibe sin doc_id inválido", async () => {
    const db = semilla();
    db.tables.get("beta_consig_restock")!.push({ id: "rsa-dev90-allskin-20261212", numero: "RST-2026-0009", proveedor_id: "pas", oc_id: null, familia: "AS", desde: "2026-12-12", hasta: "2026-12-12", estado: "abierta", nota: "x",
      lineas: [{ producto_id: "a2", sku: "AS-002", nombre: "Jabón", cantidad: 7, recibido: 0 }, { producto_id: "a6", sku: "AS-006", nombre: "Parches", cantidad: 2, recibido: 0 }, { producto_id: "a10", sku: "AS-010", nombre: "Crema", cantidad: 3, recibido: 0 }] });
    const again = await h(db, "cns_acta_crear", { proveedor_id: "pas", idem: "dev90-allskin-20261212", lineas: [{ producto_id: "a2", cantidad: 7 }] });
    assert.equal(again.duplicado, true); assert.equal(again.id, "rsa-dev90-allskin-20261212"); assert.equal(again.numero, "RST-2026-0009");
    assert.equal((db.tables.get("beta_consig_restock") || []).length, 1);
    const r = await h(db, "rcp_recibir", { oc_id: "rst:rsa-dev90-allskin-20261212", idem: "v1", grupos: [{ producto_id: "a2", accion: "recibido", cantidad: 7 }, { producto_id: "a6", accion: "recibido", cantidad: 2 }, { producto_id: "a10", accion: "recibido", cantidad: 3 }] });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.ok((db.tables.get("erp_movimientos") || []).every((m) => m.doc_id == null || UUID.test(String(m.doc_id))));
    assert.equal(stock(db, "a2"), 6); assert.equal(stock(db, "a6"), 2); assert.equal(stock(db, "a10"), 2);
    assert.equal((db.tables.get("beta_consig_restock") || [])[0].id, "rsa-dev90-allskin-20261212");
  });
});
