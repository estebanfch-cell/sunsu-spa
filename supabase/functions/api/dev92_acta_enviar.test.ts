// DEV-92: recepción puede ver / enviar el acta de un RST (incluidas las actas sin orden) desde 📥 Recepciones.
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

describe("DEV-92 enviar acta desde Recepciones", () => {
  it("recibir producto por producto crea un acta por producto, y rcp_get devuelve las líneas de cada acta para el PDF", async () => {
    const db = semilla();
    await recibirPorProducto(db);
    const d = await h(db, "rcp_get", { id: ID });
    assert.equal(d.ok, true, JSON.stringify(d));
    assert.equal(d.recepciones.length, 3);
    const nums = d.recepciones.map((a: any) => a.numero);
    assert.deepEqual([...nums].sort(), nums, "ordenadas por fecha");
    const tot: Record<string, number> = {};
    for (const a of d.recepciones) {
      assert.equal(a.lineas.length, 1);
      tot[a.lineas[0].sku] = (tot[a.lineas[0].sku] || 0) + a.lineas[0].recibido;
      assert.ok(a.por);
    }
    assert.deepEqual(tot, { "AS-002": 7, "AS-006": 2, "AS-010": 3 });
    assert.equal(stock(db, "a2"), 6); assert.equal(stock(db, "a6"), 2); assert.equal(stock(db, "a10"), 2);
  });

  it("el RST recibido sigue abriéndose por id y aparece en «Recibidas recientes»; ver / listar no toca stock ni crea actas", async () => {
    const db = semilla();
    await recibirPorProducto(db);
    const movs = (db.tables.get("erp_movimientos") || []).length, actas = (db.tables.get("beta_actas") || []).length;
    const l = await h(db, "rcp_lista");
    assert.ok(!l.items.some((o: any) => o.id === ID), "ya no está entre las pendientes");
    const rec = l.recibidas.find((o: any) => o.id === ID);
    assert.ok(rec, JSON.stringify(l.recibidas));
    assert.equal(rec.numero, "RST-2026-0009"); assert.equal(rec.estado, "Recibida");
    const la = await h(db, "rcp_lista", {}, "adm");
    assert.ok(la.recibidas.some((o: any) => o.id === ID));
    const d = await h(db, "rcp_get", { id: ID });
    assert.equal(d.oc.estado, "Recibida"); assert.equal(d.recepciones.length, 3);
    await h(db, "rcp_get", { id: ID }); await h(db, "rcp_lista");
    assert.equal((db.tables.get("erp_movimientos") || []).length, movs);
    assert.equal((db.tables.get("beta_actas") || []).length, actas);
    assert.equal(stock(db, "a2"), 6); assert.equal(stock(db, "a6"), 2); assert.equal(stock(db, "a10"), 2);
  });

  it("recepción ve solo el código del proveedor en el detalle del RST", async () => {
    const db = semilla();
    await recibirPorProducto(db);
    const d = await h(db, "rcp_get", { id: ID });
    assert.ok(!/allskin/i.test(String(d.oc.proveedor)), "proveedor para staff: " + d.oc.proveedor);
    const l = await h(db, "rcp_lista");
    assert.ok(l.recibidas.every((o: any) => !/allskin/i.test(String(o.proveedor))));
  });

  it("la pantalla Recepciones tiene PDF y Enviar por acta y el acta completa, solo con lectura", () => {
    const js = readFileSync(new URL("../../../mc-recepciones.js", import.meta.url), "utf8");
    for (const s of ["data-acta-pdf", "data-acta-share", "rc-acta-todo", "rc-acta-enviar", "Acta de entrega-recepción", "recibidasHtml", "navigator.share"]) assert.ok(js.includes(s), s);
    const fn = js.slice(js.indexOf("function wireActasRst"), js.indexOf("function wireActasRst") + 2500);
    assert.ok(!/rcp_recibir|acta_pdf_guardar|acta_link/.test(fn), "los botones del acta no escriben nada");
  });
});
