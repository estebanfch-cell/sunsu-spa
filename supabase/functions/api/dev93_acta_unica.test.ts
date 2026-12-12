// DEV-93: una sola acta por orden (OC o RST, con o sin OC).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { MemoryDb } from "./db.ts";
import { handle } from "./handlers.ts";
import "./compras_api.ts";
import "./compras_beta_api.ts";
import "./recepciones_api.ts";
import "./consignacion_beta_api.ts";
import "./actas_api.ts";

const VEN = "11111111-1111-4111-8111-111111111111";
function semilla() {
  const db = new MemoryDb();
  db.tables.set("sesiones", [
    { token: "adm", uid: "admin", rol: "super_admin", name: "Emilia", exp: "2099-01-01T00:00:00.000Z" },
    { token: "rec", uid: "u-rec", rol: "recepcion", name: "Alejandra", exp: "2099-01-01T00:00:00.000Z" },
  ]);
  db.tables.set("usuarios", [{ id: "admin", nombre: "Emilia", rol: "super_admin" }, { id: "u-rec", nombre: "Alejandra", rol: "recepcion" }]);
  db.tables.set("erp_bodegas", [{ id: VEN, codigo: "VENTA", nombre: "Venta", tipo: "venta", activa: true }]);
  db.tables.set("erp_proveedores", [{ id: "pas", nombre: "Allskin Company", activo: true, legacy_sheet_row: 5 }]);
  db.tables.set("proveedores", [{ sheet_row: 5, nombre: "Allskin Company", familia: "AS" }]);
  db.tables.set("erp_productos", [
    { id: "a2", sku: "AS-002", nombre: "Jabón", costo_promedio: 5, activo: true, uso: "venta" },
    { id: "a6", sku: "AS-006", nombre: "Parches", costo_promedio: 5, activo: true, uso: "venta" },
    { id: "a10", sku: "AS-010", nombre: "Crema", costo_promedio: 5, activo: true, uso: "venta" },
  ]);
  db.tables.set("erp_stock", [{ id: 1, producto_id: "a2", bodega_id: VEN, cantidad: -1 }, { id: 2, producto_id: "a10", bodega_id: VEN, cantidad: -1 }]);
  db.tables.set("tickets", []);
  for (const t of ["erp_oc", "erp_oc_lineas", "erp_oc_pagos", "erp_recepciones", "erp_recepcion_lineas", "erp_movimientos", "beta_oc_cotizaciones", "beta_consig_restock", "beta_actas", "log_acciones", "erp_consignacion_consumo", "beta_stock_movimientos"]) db.tables.set(t, []);
  db.tables.get("beta_consig_restock")!.push({ id: "rsa-dev90-allskin-20261212", numero: "RST-2026-0009", proveedor_id: "pas", oc_id: null, familia: "AS", desde: "2026-12-12", hasta: "2026-12-12", estado: "abierta", nota: "x",
    lineas: [{ producto_id: "a2", sku: "AS-002", nombre: "Jabón", cantidad: 7, recibido: 0 }, { producto_id: "a6", sku: "AS-006", nombre: "Parches", cantidad: 2, recibido: 0 }, { producto_id: "a10", sku: "AS-010", nombre: "Crema", cantidad: 3, recibido: 0 }] });
  return db;
}
const ID = "rst:rsa-dev90-allskin-20261212";
const h = (db: MemoryDb, action: string, p: Record<string, unknown> = {}, token = "rec") => handle(action, { token, ...p }, { db, now: new Date("2026-12-12T16:40:00Z"), env: {}, fetchImpl: fetch, legacyLogin: async () => ({}), token } as never) as Promise<Record<string, any>>; // deno-lint-ignore no-explicit-any
const stock = (db: MemoryDb, pid: string) => (db.tables.get("erp_stock") || []).filter((x) => x.producto_id === pid).reduce((a, x) => a + Number(x.cantidad), 0);

async function recibirPorProducto(db: MemoryDb) {
  for (const [i, [pid, q]] of ([["a2", 7], ["a6", 2], ["a10", 3]] as [string, number][]).entries()) {
    const r = await h(db, "rcp_recibir", { oc_id: ID, idem: "p" + i, grupos: [{ producto_id: pid, accion: "recibido", cantidad: q }] });
    assert.equal(r.ok, true, JSON.stringify(r));
  }
}


const actasDb = (db: MemoryDb) => db.tables.get("beta_actas") || [];
const OC = "44444444-4444-4444-8444-444444444444";
function conOc(db: MemoryDb) {
  db.tables.get("erp_oc")!.push({ id: OC, numero: "OC-2026-0100", proveedor_id: "pas", tipo: "compra", estado: "aprobada", fecha: "2026-12-10" });
  db.tables.get("erp_oc_lineas")!.push(
    { id: "l1", oc_id: OC, producto_id: "a2", cantidad: 7, recibido: 0, orden: 1 },
    { id: "l2", oc_id: OC, producto_id: "a6", cantidad: 2, recibido: 0, orden: 2 },
  );
}

describe("DEV-93 una acta por orden", () => {
  it("RST sin OC recibido producto por producto: una sola acta con el mismo número y fecha/hora y usuario por línea; stock igual que antes", async () => {
    const db = semilla();
    await recibirPorProducto(db);
    assert.equal(actasDb(db).length, 1);
    const a = actasDb(db)[0];
    assert.equal(a.numero, "ACTA-2026-0001");
    const L = a.lineas as Record<string, unknown>[];
    assert.deepEqual(L.map((l) => [l.sku, l.recibido]), [["AS-002", 7], ["AS-006", 2], ["AS-010", 3]]);
    for (const l of L) { assert.ok(l.fecha, "fecha por línea"); assert.ok(l.por, "usuario por línea"); }
    const d = await h(db, "rcp_get", { id: ID });
    assert.equal(d.recepciones.length, 1);
    assert.equal(d.recepciones[0].numero, "ACTA-2026-0001");
    assert.equal(d.recepciones[0].lineas.length, 3);
    assert.equal(stock(db, "a2"), 6); assert.equal(stock(db, "a6"), 2); assert.equal(stock(db, "a10"), 2);
    assert.equal((db.tables.get("erp_movimientos") || []).length, 3);
  });

  it("reintento con la misma clave no agrega líneas otra vez", async () => {
    const db = semilla();
    await recibirPorProducto(db);
    const r = await h(db, "rcp_recibir", { oc_id: ID, idem: "p0", grupos: [{ producto_id: "a2", accion: "recibido", cantidad: 7 }] });
    assert.equal(r.ok, true);
    assert.equal(actasDb(db).length, 1);
    assert.equal((actasDb(db)[0].lineas as unknown[]).length, 3);
    assert.equal(stock(db, "a2"), 6);
  });

  it("OC recibida en dos veces: una sola acta con las líneas de ambas recepciones", async () => {
    const db = semilla();
    conOc(db);
    const r1 = await h(db, "rcp_recibir", { oc_id: OC, idem: "o1", grupos: [{ producto_id: "a2", accion: "recibido", cantidad: 3 }] });
    assert.equal(r1.ok, true, JSON.stringify(r1));
    const r2 = await h(db, "rcp_recibir", { oc_id: OC, idem: "o2", grupos: [{ producto_id: "a2", accion: "recibido", cantidad: 4 }, { producto_id: "a6", accion: "recibido", cantidad: 2 }] });
    assert.equal(r2.ok, true, JSON.stringify(r2));
    assert.equal(r2.acta, r1.acta, "mismo número de acta");
    const g = await h(db, "cmpb_get", { id: OC }, "adm");
    assert.equal(g.oc.actas.length, 1, JSON.stringify(g.oc.actas));
    assert.deepEqual(g.oc.actas[0].lineas.map((l: Record<string, unknown>) => [l.sku, l.recibido]), [["AS-002", 3], ["AS-002", 4], ["AS-006", 2]]);
    assert.equal(actasDb(db).length, 1);
  });

  it("órdenes que ya tenían varias actas (como RST-2026-0009) se muestran agrupadas en la primera, sin tocar datos", async () => {
    const db = semilla();
    const rs = db.tables.get("beta_consig_restock")![0];
    rs.estado = "recibida";
    (rs.lineas as Record<string, unknown>[]).forEach((l, i) => { l.recibido = [7, 2, 3][i]; });
    const mk = (n: string, sku: string, q: number, t: string) => ({ id: "a" + n, numero: "ACTA-2026-" + n, oc_id: null, restock_id: rs.id, recepcion_id: null, proveedor_id: "pas", lineas: [{ sku, nombre: sku, pedido: q, recibido: q, no_recibido: 0, bodega: "Venta (consignación)" }], creado_por: "Alejandra", created_at: t });
    actasDb(db).push(mk("0008", "AS-002", 7, "2026-12-12T16:38:20Z"), mk("0009", "AS-006", 2, "2026-12-12T16:38:22Z"), mk("0010", "AS-010", 3, "2026-12-12T16:38:48Z"));
    const antes = JSON.stringify(actasDb(db));
    const d = await h(db, "rcp_get", { id: ID });
    assert.equal(d.recepciones.length, 1);
    assert.equal(d.recepciones[0].numero, "ACTA-2026-0008");
    assert.deepEqual(d.recepciones[0].agrupadas, ["ACTA-2026-0008", "ACTA-2026-0009", "ACTA-2026-0010"]);
    assert.deepEqual(d.recepciones[0].lineas.map((l: Record<string, unknown>) => [l.sku, l.recibido, l.por]), [["AS-002", 7, "Alejandra"], ["AS-006", 2, "Alejandra"], ["AS-010", 3, "Alejandra"]]);
    assert.equal(JSON.stringify(actasDb(db)), antes, "no se modifica ninguna acta guardada");
  });

  it("la pantalla muestra una sola acta con fecha/hora y usuario por línea", () => {
    const js = readFileSync(new URL("../../../mc-recepciones.js", import.meta.url), "utf8");
    const co = readFileSync(new URL("../../../mc-compras.js", import.meta.url), "utf8");
    for (const f of [js, co]) { assert.ok(f.includes('{ t: "Fecha / hora"')); assert.ok(f.includes("agrupadas")); }
    assert.ok(js.includes("Cada orden tiene una sola acta"));
  });
});
