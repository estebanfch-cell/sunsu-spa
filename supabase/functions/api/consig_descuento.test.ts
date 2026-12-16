// Allskin, diciembre 2026: 5% solo dentro de la quincena. La base es el precio normal
// (el de antes del 16/12/2026 17:42 UTC), aunque beta_consig_precios haya quedado
// en el valor ya descontado. Enero 2027 vuelve al normal. No se toca consig_tope.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { MemoryDb } from "./db.ts";
import { handle } from "./handlers.ts";
import "./compras_api.ts";
import "./compras_beta_api.ts";
import "./recepciones_api.ts";
import "./consignacion_beta_api.ts";
import { round2, type Row } from "./domain.ts";
import { etiquetaDescuento, precioLiquidacionConsig, type DescConsig } from "./consig_descuento.ts";

const NORMAL: Record<string, number> = {
  "AS-001": 17.51, "AS-002": 11.26, "AS-004": 16.91, "AS-005": 18.41, "AS-007": 20.39, "AS-009": 14.35, "AS-010": 20.30,
};
const APLICADO: Record<string, number> = {
  "AS-001": 16.63, "AS-002": 10.70, "AS-004": 16.06, "AS-005": 17.49, "AS-007": 19.37, "AS-009": 13.63, "AS-010": 19.29,
};
const QTY: Record<string, number> = { "AS-001": 1, "AS-002": 11, "AS-004": 5, "AS-005": 3, "AS-007": 1, "AS-009": 8, "AS-010": 2 };

function desc(pct = 5): DescConsig {
  return {
    id: "d1", familia: "AS", porcentaje: pct, desde: "2026-12-01", hasta: "2026-12-31", activo: true,
    preciosBase: { ...NORMAL }, preciosAplicados: { ...APLICADO }, nota: "", updatedAt: "2026-12-16T17:42:53Z",
  };
}

describe("descuento Allskin: la base es el precio normal", () => {
  it("5% de cada normal da el precio que Emilia ya había calculado, una sola vez", () => {
    const d = desc();
    for (const [sku, normal] of Object.entries(NORMAL)) {
      const sobreNormal = precioLiquidacionConsig(normal, [d], sku, "2026-12-01", "2026-12-15");
      const sobreYaDescontado = precioLiquidacionConsig(APLICADO[sku], [d], sku, "2026-12-01", "2026-12-15");
      assert.equal(sobreNormal.compra, APLICADO[sku], sku);
      assert.equal(sobreNormal.precioNormal, normal, sku);
      assert.equal(sobreNormal.etiqueta, "5% descuento");
      assert.equal(sobreYaDescontado.compra, APLICADO[sku], sku + " no se vuelve a descontar");
      assert.equal(sobreYaDescontado.precioNormal, normal);
      assert.notEqual(sobreYaDescontado.compra, round2(APLICADO[sku] * 0.95));
    }
  });

  it("1–15 Dic con las cantidades de Emilia: subtotal 434.09, IVA 65.11, total 499.20", () => {
    const d = desc();
    let sub = 0;
    for (const [sku, q] of Object.entries(QTY)) {
      const p = precioLiquidacionConsig(APLICADO[sku], [d], sku, "2026-12-01", "2026-12-15");
      sub = round2(sub + round2(q * p.compra));
    }
    const iva = round2(sub * 0.15);
    assert.equal(sub, 434.09);
    assert.equal(iva, 65.11);
    assert.equal(round2(sub + iva), 499.20);
  });

  it("16–31 Dic también lleva el 5%; enero 2027 vuelve al normal sin cambiar el %", () => {
    const d = desc();
    const dic = precioLiquidacionConsig(APLICADO["AS-001"], [d], "AS-001", "2026-12-16", "2026-12-31");
    const ene = precioLiquidacionConsig(APLICADO["AS-001"], [d], "AS-001", "2027-01-01", "2027-01-15");
    const ene2 = precioLiquidacionConsig(19.29, [d], "AS-010", "2027-01-16", "2027-01-31");
    const as10yaNormal = precioLiquidacionConsig(20.30, [d], "AS-010", "2027-01-01", "2027-01-15");
    assert.equal(dic.compra, 16.63);
    assert.equal(dic.etiqueta, "5% descuento");
    assert.equal(ene.compra, 17.51);
    assert.equal(ene.descuentoPct, 0);
    assert.equal(ene.etiqueta, "");
    assert.equal(ene2.compra, 20.30, "AS-010 guardado en 19.29 vuelve a 20.30");
    assert.equal(as10yaNormal.compra, 20.30, "AS-010 que nunca se pisó sigue en 20.30");
  });

  it("un precio nuevo, distinto del normal y del ya descontado, se respeta", () => {
    const d = desc();
    const p = precioLiquidacionConsig(18, [d], "AS-001", "2026-12-01", "2026-12-15");
    assert.equal(p.precioNormal, 18);
    assert.equal(p.compra, round2(18 * 0.95));
    const ene = precioLiquidacionConsig(18, [d], "AS-001", "2027-01-01", "2027-01-15");
    assert.equal(ene.compra, 18);
  });

  it("la etiqueta sale del porcentaje guardado", () => {
    assert.equal(etiquetaDescuento(5), "5% descuento");
    assert.equal(etiquetaDescuento(5.5), "5.5% descuento");
  });
});

const V = "11111111-1111-4111-8111-111111111111";
const SKUS = Object.keys(NORMAL);

function dbAllskin(): MemoryDb {
  const db = new MemoryDb();
  db.tables.set("sesiones", [{ token: "adm", uid: "admin", rol: "super_admin", name: "Emilia", exp: "2099-01-01T00:00:00.000Z" }]);
  db.tables.set("usuarios", [{ id: "admin", nombre: "Emilia", rol: "super_admin" }]);
  db.tables.set("erp_bodegas", [{ id: V, codigo: "VENTA", nombre: "Venta", tipo: "venta", activa: true }]);
  db.tables.set("erp_proveedores", [
    { id: "as", nombre: "Allskin Company S.A.S", activo: true },
    { id: "ht", nombre: "Hebetronic S.A", activo: true },
  ]);
  db.tables.set("erp_productos", [
    ...SKUS.map((sku) => ({ id: "p" + sku, sku, nombre: "Prod " + sku, costo_promedio: 1, activo: true, uso: "venta" })),
    { id: "pht", sku: "HT-001", nombre: "Sérum", costo_promedio: 9, activo: true, uso: "venta" },
  ]);
  db.tables.set("beta_consig_precios", [
    ...SKUS.map((sku) => ({ id: "pr" + sku, familia: "AS", sku, precio: APLICADO[sku], fuente: "manual", oc_numero: "" })),
    { id: "prht", familia: "HT", sku: "HT-001", precio: 10, fuente: "oc", oc_numero: "OC-1" },
  ]);
  db.tables.set("beta_consig_descuentos", [{
    id: "d-as", familia: "AS", porcentaje: 5, desde: "2026-12-01", hasta: "2026-12-31", activo: true,
    precios_base: { ...NORMAL }, precios_aplicados: { ...APLICADO },
    nota: "diciembre 2026", updated_at: "2026-12-16T17:42:53.000Z",
  }]);
  const cesta: Row = { beta: true };
  for (const [sku, q] of Object.entries(QTY)) cesta[sku] = q;
  db.tables.set("tickets", [
    { id: 1, origin: "beta", timestamp: "2026-12-05T18:00:00Z", orig: cesta },
    { id: 2, origin: "beta", timestamp: "2026-12-20T18:00:00Z", orig: { beta: true, "AS-001": 1, "AS-010": 1 } },
    { id: 3, origin: "beta", timestamp: "2027-01-08T18:00:00Z", orig: { beta: true, "AS-001": 1, "AS-010": 1, "HT-001": 1 } },
  ]);
  db.tables.set("erp_stock", []);
  db.tables.set("erp_movimientos", []);
  for (const t of ["erp_oc", "erp_oc_lineas", "erp_oc_pagos", "ordenes_compra", "beta_migo_facturas_vivo", "beta_cuadre_link", "log_acciones", "erp_consignacion_consumo", "beta_proveedores_ficha"]) db.tables.set(t, []);
  return db;
}

const h = (db: MemoryDb, action: string, p: Record<string, unknown> = {}) =>
  handle(action, { token: "adm", ...p }, { db, now: new Date("2026-12-16T18:00:00Z"), env: {}, fetchImpl: fetch, legacyLogin: async () => ({}), token: "adm" } as never) as Promise<Record<string, any>>;

function linea(c: Record<string, any>, sku: string) {
  return (c.fact as Row[]).find((x) => x.sku === sku)!;
}

describe("liquidación Allskin en pantalla (cns_calc)", () => {
  it("1–15 Dic 2026 aplica 5% sobre el normal aunque lo guardado ya esté descontado", async () => {
    const db = dbAllskin();
    const c = await h(db, "cns_calc", { proveedor_id: "as", anio: 2026, mes: 12, quincena: 1 });
    assert.equal(c.ok, true, JSON.stringify(c.error || c));
    assert.equal(c.desde, "2026-12-01");
    assert.equal(c.hasta, "2026-12-15");
    assert.equal(c.descuento.etiqueta, "5% descuento");
    for (const sku of SKUS) {
      const it = linea(c, sku);
      assert.equal(it.precioNormal, NORMAL[sku], sku);
      assert.equal(it.compra, APLICADO[sku], sku);
      assert.equal(it.descuentoPct, 5);
      assert.equal(it.descuentoEtiqueta, "5% descuento");
      assert.equal(it.vendido, QTY[sku]);
      assert.equal(it.subtotal, round2(QTY[sku] * APLICADO[sku]));
    }
    assert.equal(c.totales.subtotal, 434.09);
    assert.equal(c.totales.iva, 65.11);
    assert.equal(c.totales.total, 499.20);
    assert.equal(db.tables.get("beta_consig_precios")!.find((r) => r.sku === "AS-001")!.precio, 16.63, "el cálculo no reescribe el precio guardado");
  });

  it("16–31 Dic 2026 también; enero 2027 es el precio normal", async () => {
    const db = dbAllskin();
    const q2 = await h(db, "cns_calc", { proveedor_id: "as", anio: 2026, mes: 12, quincena: 2 });
    assert.equal(q2.ok, true, JSON.stringify(q2.error || q2));
    assert.equal(q2.desde, "2026-12-16");
    assert.equal(q2.hasta, "2026-12-31");
    assert.equal(linea(q2, "AS-001").compra, 16.63);
    assert.equal(linea(q2, "AS-001").precioNormal, 17.51);
    assert.equal(linea(q2, "AS-010").compra, 19.29);
    assert.equal(linea(q2, "AS-010").descuentoEtiqueta, "5% descuento");
    const ene = await h(db, "cns_calc", { proveedor_id: "as", anio: 2027, mes: 1, quincena: 1 });
    assert.equal(ene.ok, true, JSON.stringify(ene.error || ene));
    assert.equal(ene.descuento, null);
    assert.equal(linea(ene, "AS-001").compra, 17.51);
    assert.equal(linea(ene, "AS-001").descuentoPct, 0);
    assert.equal(linea(ene, "AS-010").compra, 20.30);
    const ht = await h(db, "cns_calc", { proveedor_id: "ht", anio: 2026, mes: 12, quincena: 1 });
    assert.equal(ht.fact.length, 0, "Hebetronic no tiene venta en diciembre");
    const htEne = await h(db, "cns_calc", { proveedor_id: "ht", anio: 2027, mes: 1, quincena: 1 });
    assert.equal(linea(htEne, "HT-001").compra, 10);
    assert.equal(linea(htEne, "HT-001").descuentoPct, 0);
  });

  it("el admin cambia el % y las fechas; el precio normal anotado no se pierde", async () => {
    const db = dbAllskin();
    const g = await h(db, "cns_descuento_guardar", { proveedor_id: "as", id: "d-as", porcentaje: 8, desde: "2026-12-01", hasta: "2026-12-31" });
    assert.equal(g.ok, true, JSON.stringify(g));
    assert.equal(g.descuento.etiqueta, "8% descuento");
    const row = db.tables.get("beta_consig_descuentos")![0];
    assert.equal((row.precios_base as Row)["AS-009"], 14.35);
    const c = await h(db, "cns_calc", { proveedor_id: "as", anio: 2026, mes: 12, quincena: 1 });
    assert.equal(linea(c, "AS-009").precioNormal, 14.35);
    assert.equal(linea(c, "AS-009").compra, round2(14.35 * 0.92));
    assert.notEqual(linea(c, "AS-009").compra, round2(13.63 * 0.92));
    const fuera = await h(db, "cns_descuento_guardar", { proveedor_id: "as", id: "d-as", porcentaje: 5, desde: "2026-11-01", hasta: "2026-11-30" });
    assert.equal(fuera.ok, true);
    const dic = await h(db, "cns_calc", { proveedor_id: "as", anio: 2026, mes: 12, quincena: 1 });
    assert.equal(dic.descuento, null);
    assert.equal(linea(dic, "AS-001").compra, 17.51, "fuera de las fechas vuelve el normal, no el 16.63 guardado");
  });
});

describe("la OC ya creada no se recalcula", () => {
  it("guarda el precio cobrado en la línea y el normal en el snap; cambiar el % después no la toca", async () => {
    const db = dbAllskin();
    db.tables.set("erp_movimientos", [{ id: "m1", producto_id: "pAS-001", bodega_id: V, tipo: "recepcion", doc_tipo: "entrada", delta: 20, fecha: "2026-11-01T15:00:00Z" }]);
    db.tables.set("tickets", [{ id: 1, origin: "beta", timestamp: "2026-12-05T18:00:00Z", orig: { beta: true, "AS-001": 1 } }]);
    const oc = await h(db, "cns_crear_oc", { proveedor_id: "as", anio: 2026, mes: 12, quincena: 1 });
    assert.equal(oc.ok, true, JSON.stringify(oc));
    const lineaOc = db.tables.get("erp_oc_lineas")![0];
    const cab = db.tables.get("erp_oc")![0];
    assert.equal(Number(lineaOc.precio), 16.63);
    assert.equal(Number(lineaOc.subtotal), 16.63);
    const snap = cab.snap as Row;
    assert.equal((snap.preciosNormales as Row)["AS-001"], 17.51);
    assert.equal((snap.descuento as Row).porcentaje, 5);
    assert.equal(db.tables.get("beta_consig_precios")!.find((r) => r.sku === "AS-001")!.precio, 16.63, "fuente manual: no se pisa al crear la OC");
    await h(db, "cns_descuento_guardar", { proveedor_id: "as", id: "d-as", porcentaje: 10, desde: "2026-12-01", hasta: "2026-12-31" });
    assert.equal(Number(db.tables.get("erp_oc_lineas")![0].precio), 16.63);
    assert.equal(Number(db.tables.get("erp_oc")![0].total), Number(cab.total));
    const g = await h(db, "cmpb_get", { id: oc.id });
    assert.equal(g.oc.lineas[0].precio, 16.63);
    assert.equal(g.oc.lineas[0].precioNormal, 17.51);
    assert.equal(g.oc.lineas[0].descuentoPct, 5);
    assert.equal(g.oc.lineas[0].descuentoEtiqueta, "5% descuento");
  });

  it("si el precio guardado no es manual, la OC deja el normal y no el valor ya descontado", async () => {
    const db = dbAllskin();
    const row = db.tables.get("beta_consig_precios")!.find((r) => r.sku === "AS-002")!;
    row.fuente = "oc";
    db.tables.set("erp_movimientos", [{ id: "m1", producto_id: "pAS-002", bodega_id: V, tipo: "recepcion", doc_tipo: "entrada", delta: 30, fecha: "2026-11-01T15:00:00Z" }]);
    db.tables.set("tickets", [{ id: 1, origin: "beta", timestamp: "2026-12-20T18:00:00Z", orig: { beta: true, "AS-002": 2 } }]);
    const oc = await h(db, "cns_crear_oc", { proveedor_id: "as", anio: 2026, mes: 12, quincena: 2 });
    assert.equal(oc.ok, true, JSON.stringify(oc));
    assert.equal(Number(db.tables.get("erp_oc_lineas")![0].precio), 10.70);
    assert.equal(db.tables.get("beta_consig_precios")!.find((r) => r.sku === "AS-002")!.precio, 11.26);
  });
});

describe("pantalla y PDF", () => {
  it("la liquidación muestra el precio tachado, «5% descuento», el valor unitario y el valor", () => {
    const js = readFileSync(new URL("../../../mc-consignacion.js", import.meta.url), "utf8");
    const pdf = readFileSync(new URL("../../../mc-docpdf.js", import.meta.url), "utf8");
    const oc = readFileSync(new URL("../../../mc-compras.js", import.meta.url), "utf8");
    assert.match(js, /<s>/);
    assert.match(js, /% descuento/);
    assert.match(js, /valor unitario/);
    assert.match(js, /strike:\s*true/);
    assert.match(js, /Valor unitario/);
    assert.match(js, /cns_descuento_guardar/);
    assert.match(pdf, /strike/);
    assert.match(oc, /Valor unitario/);
    assert.match(oc, /strike:\s*true/);
  });

  it("la migración anota los normales, el 5% de diciembre y restaura solo el valor ya descontado", () => {
    const sql = readFileSync(new URL("../../../docs/supabase/20261216_consig_descuento_allskin.sql", import.meta.url), "utf8");
    assert.match(sql, /beta_consig_descuentos/);
    assert.match(sql, /5/);
    assert.match(sql, /2026-12-01/);
    assert.match(sql, /2026-12-31/);
    for (const [sku, normal] of Object.entries(NORMAL)) assert.match(sql, new RegExp(sku + "\":" + normal));
    for (const [sku, apl] of Object.entries(APLICADO)) assert.match(sql, new RegExp(sku.replace("-", "\\-") + ".*" + apl + "|" + apl));
    assert.match(sql, /AS-010/);
    assert.match(sql, /19\.29/);
    assert.match(sql, /20\.30/);
    assert.match(sql, /round\(p\.precio, 2\) = v\.descontado/);
  });
});
