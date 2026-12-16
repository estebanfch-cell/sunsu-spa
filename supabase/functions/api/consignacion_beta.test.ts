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
import { periodos } from "./consignacion_beta_api.ts";
import { runErp } from "./erp.ts";
import { resolverPrecio, preciosDesdeOrdenes, ocLegacyDelPeriodo } from "./consig_precios.ts";

function semilla() {
  const db = new MemoryDb();
  db.tables.set("sesiones", [{ token: "adm", uid: "admin", rol: "super_admin", name: "Emilia", exp: "2099-01-01T00:00:00.000Z" }]);
  db.tables.set("usuarios", [{ id: "admin", nombre: "Emilia", rol: "super_admin" }]);
  db.tables.set("erp_bodegas", [{ id: "11111111-1111-4111-8111-111111111111", codigo: "VENTA", nombre: "Venta", tipo: "venta", activa: true }]);
  db.tables.set("erp_proveedores", [{ id: "p1", nombre: "Hebetronic S.A", activo: true, legacy_sheet_row: 3 }]);
  db.tables.set("proveedores", [{ sheet_row: 3, nombre: "Hebetronic S.A", familia: "HT" }]);
  db.tables.set("erp_productos", [{ id: "a", sku: "HT-001", nombre: "Sérum", costo_promedio: 10, activo: true, uso: "venta" }]);
  db.tables.set("erp_stock", [{ id: 1, producto_id: "a", bodega_id: "11111111-1111-4111-8111-111111111111", cantidad: 7 }]);
  db.tables.set("tickets", [
    { id: 1, sheet_row: 10, timestamp: "2026-11-05T15:00:00Z", orig: { "HT-001 Sérum": 2 }, estimado: 20 },
    { id: 2, sheet_row: 11, timestamp: "2026-11-20T15:00:00Z", orig: { "HT-001 Sérum": 1 }, estimado: 10 },
  ]);
  for (const t of ["erp_oc", "erp_oc_lineas", "erp_oc_pagos", "erp_recepciones", "erp_recepcion_lineas", "erp_movimientos", "beta_oc_cotizaciones", "beta_consig_restock", "beta_actas", "log_acciones", "erp_consignacion_consumo"]) db.tables.set(t, []);
  return db;
}
// deno-lint-ignore no-explicit-any
const h = (db: MemoryDb, action: string, p: Record<string, unknown> = {}) => handle(action, { token: "adm", ...p }, { db, now: new Date("2026-11-17T20:00:00Z"), env: {}, fetchImpl: fetch, legacyLogin: async () => ({}), token: "adm" } as never) as Promise<Record<string, any>>;

describe("consignación en Compras (TK26)", () => {
  it("periodos: el por defecto es la quincena anterior", () => {
    const P = periodos(new Date("2026-11-17T20:00:00Z"));
    assert.equal(P[0].label, "16-fin Nov 2026");
    const d = P.find((x) => x.defecto)!;
    assert.equal(d.desde, "2026-11-01"); assert.equal(d.hasta, "2026-11-15");
    const ene = periodos(new Date("2026-01-03T20:00:00Z"));
    assert.equal(ene[1].desde, "2025-12-16"); assert.equal(ene[1].hasta, "2025-12-31");
  });
  it("calcula lo vendido, crea la OC del periodo una sola vez y el pedido de restock", async () => {
    const db = semilla();
    const c = await h(db, "cns_calc", { proveedor_id: "p1", anio: 2026, mes: 11, quincena: 1 });
    assert.equal(c.ok, true, JSON.stringify(c));
    assert.equal(c.desde, "2026-11-01");
    // DEV-74b: una sola bodega Venta; lo que tiene un producto de consignación ahí ES consignación.
    assert.equal(c.stock[0].consignacion, 7);
    assert.equal(c.stock[0].venta, 0);
    const oc = await h(db, "cns_crear_oc", { proveedor_id: "p1", anio: 2026, mes: 11, quincena: 1 });
    assert.equal(c.fact.length, 1); assert.equal(c.fact[0].vendido, 2);
    assert.equal(oc.ok, true, JSON.stringify(oc));
    assert.match((await h(db, "cns_crear_oc", { proveedor_id: "p1", anio: 2026, mes: 11, quincena: 1 })).error, /Ya existe/);
    const g = await h(db, "cmpb_get", { id: oc.id });
    assert.equal(g.oc.estado, "Aprobada");
    const r = await h(db, "cns_restock_guardar", { proveedor_id: "p1", desde: c.desde, hasta: c.hasta, lineas: [{ producto_id: "a", cantidad: 3 }] });
    assert.equal(r.numero, "RST-2026-0001");
    const l = await h(db, "rcp_lista");
    assert.ok(l.items.some((x: Record<string, unknown>) => x.id === "rst:" + r.id), "el restock aparece en Recepciones");
    assert.ok(!l.items.some((x: Record<string, unknown>) => x.id === oc.id), "la OC de consignación no se recibe");
    const d = await h(db, "rcp_get", { id: "rst:" + r.id });
    assert.equal(d.bloqueado, "", "DEV-74b: el restock entra a Venta, no necesita otra bodega");
  });
  it("al recibir una OC se genera el acta y el admin la firma", async () => {
    const db = semilla();
    const oc = await h(db, "cmpb_crear", { proveedor_id: "p1", lineas: [{ producto_id: "a", cantidad: 2 }] });
    const r = await h(db, "rcp_recibir", { oc_id: oc.id, grupos: [{ producto_id: "a", accion: "recibido", cantidad: 2 }] });
    assert.equal(r.acta, "ACTA-2026-0001");
    const g = await h(db, "cmpb_get", { id: oc.id });
    assert.equal(g.oc.actas.length, 1);
    assert.equal(g.oc.actas[0].lineas[0].recibido, 2);
    const png = "data:image/png;base64," + "A".repeat(300);
    assert.equal((await h(db, "acta_firmar", { id: g.oc.actas[0].id, firma: png, nombre: "Emilia" })).ok, true);
    assert.equal((await h(db, "cmpb_get", { id: oc.id })).oc.actas[0].firmadoPor, "Emilia");
  });
});

const CONS = "66666666-6666-4666-8666-666666666666", VEN = "11111111-1111-4111-8111-111111111111";
function semilla27() {
  const db = semilla();
  db.tables.get("erp_bodegas")!.push({ id: CONS, codigo: "CONSIGNACION", nombre: "Consignación", tipo: "consignacion", activa: true });
  db.tables.set("beta_stock_movimientos", []);
  return db;
}
const mov = (db: MemoryDb, pid: string, bod: string) => (db.tables.get("erp_movimientos") || []).filter((x) => x.producto_id === pid && x.bodega_id === bod).reduce((a, x) => a + Number(x.delta), 0);

describe("bodega CONSIGNACION (TK27)", () => {
  it("el restock (RST) se recibe en Recepciones y entra a Venta con dueño consignación (DEV-74b), con acta", async () => {
    const db = semilla27();
    const c0 = Number((db.tables.get("erp_productos") || []).find((x) => x.id === "a")?.costo_promedio ?? 0);
    const r = await h(db, "cns_restock_guardar", { proveedor_id: "p1", desde: "2026-11-01", hasta: "2026-11-15", lineas: [{ producto_id: "a", cantidad: 5 }] });
    const d = await h(db, "rcp_get", { id: "rst:" + r.id });
    assert.equal(d.bloqueado, ""); assert.equal(d.oc.recibible, true);
    assert.equal(d.grupos[0].bodega_id, VEN);
    const x = await h(db, "rcp_recibir", { oc_id: "rst:" + r.id, grupos: [{ producto_id: "a", accion: "recibido", cantidad: 3 }] });
    assert.equal(x.ok, true, JSON.stringify(x));
    assert.equal(x.acta, "ACTA-2026-0001");
    assert.equal(mov(db, "a", VEN), 3);
    assert.equal(mov(db, "a", CONS), 0);
    assert.ok((db.tables.get("erp_movimientos") || []).every((m) => m.propietario === "consignacion"));
    // TK74: un restock no trae costo; no debe bajar el costo promedio del producto.
    const pa = (db.tables.get("erp_productos") || []).find((x) => x.id === "a");
    assert.equal(Number(pa?.costo_promedio ?? 0), c0, "el costo promedio no cambia con un restock sin costo");
    assert.equal((await h(db, "rcp_get", { id: "rst:" + r.id })).oc.estado, "Recibida parcial");
    assert.match((await h(db, "rcp_recibir", { oc_id: "rst:" + r.id, grupos: [{ producto_id: "a", accion: "recibido", cantidad: 9 }] })).error, /solo quedan 2/);
    const y = await h(db, "rcp_recibir", { oc_id: "rst:" + r.id, grupos: [{ producto_id: "a", accion: "no_recibido" }] });
    assert.equal(y.estado, "recibida");
    assert.ok(!(await h(db, "rcp_lista")).items.some((i: Record<string, unknown>) => i.id === "rst:" + r.id));
    // la OC de consignación del periodo, creada después, muestra el acta del restock
    const oc = await h(db, "cns_crear_oc", { proveedor_id: "p1", anio: 2026, mes: 11, quincena: 1 });
    assert.equal((await h(db, "cmpb_get", { id: oc.id })).oc.actas.length, 1); // DEV-93: una sola acta por orden (antes eran 2: recibido + no recibido)
  });
  it("una OC normal de un producto en consignación entra a Venta con dueño consignación (DEV-74b)", async () => {
    const db = semilla27();
    const oc = await h(db, "cmpb_crear", { proveedor_id: "p1", lineas: [{ producto_id: "a", cantidad: 2 }] });
    const d = await h(db, "rcp_get", { id: oc.id });
    assert.equal(d.grupos[0].bodega_id, VEN);
    assert.ok(!d.bodegas.some((b: Record<string, unknown>) => b.codigo === "CONSIGNACION"), "Consignación no se elige como bodega");
    await h(db, "rcp_recibir", { oc_id: oc.id, grupos: [{ producto_id: "a", accion: "recibido", cantidad: 2 }] });
    assert.equal(mov(db, "a", CONS), 0);
    assert.equal(mov(db, "a", VEN), 2);
    assert.equal((db.tables.get("erp_movimientos") || []).find((m) => m.producto_id === "a")?.propietario, "consignacion");
  });
  it("la venta toma primero stock propio de Venta y, si falta, CONSIGNACION (sin dejarla negativa); la edición devuelve a donde salió", async () => {
    const db = semilla27();
    db.tables.get("erp_stock")!.push({ id: 2, producto_id: "a", bodega_id: CONS, cantidad: 2 });
    // Venta tiene 7 propias: las 3 salen de ahí, no de consignación.
    await runErp("stock_delta", { moves: [{ sku: "HT-001", bodega_id: VEN, delta: -3, tipo: "venta", ticket_ref: "T1", legacy_ref: "vta:T1" }] }, db, "admin", new Date("2026-11-17T20:00:00Z"));
    assert.equal(mov(db, "a", CONS), 0);
    assert.equal(mov(db, "a", VEN), -3);
    // edición del ticket: quita 2 → vuelven a Venta (de ahí salieron)
    await runErp("stock_delta", { moves: [{ sku: "HT-001", bodega_id: VEN, delta: 2, tipo: "anulacion", ticket_ref: "T1", legacy_ref: "edit:T1:x" }] }, db, "admin", new Date("2026-11-17T20:05:00Z"));
    assert.equal(mov(db, "a", CONS), 0);
    assert.equal(mov(db, "a", VEN), -1);
    // si lo propio no alcanza, el resto sale de CONSIGNACION, sin dejarla negativa
    const db3 = semilla27();
    db3.tables.get("erp_stock")!.find((x) => x.producto_id === "a" && x.bodega_id === VEN)!.cantidad = 1;
    db3.tables.get("erp_stock")!.push({ id: 2, producto_id: "a", bodega_id: CONS, cantidad: 2 });
    await runErp("stock_delta", { moves: [{ sku: "HT-001", bodega_id: VEN, delta: -3, tipo: "venta", ticket_ref: "T3", legacy_ref: "vta:T3" }] }, db3, "admin", new Date("2026-11-17T20:00:00Z"));
    assert.equal(mov(db3, "a", VEN), -1);
    assert.equal(mov(db3, "a", CONS), -2);
    // sin stock en CONSIGNACION sigue saliendo de Venta
    const db2 = semilla27();
    await runErp("stock_delta", { moves: [{ sku: "HT-001", bodega_id: VEN, delta: -1, tipo: "venta", ticket_ref: "T2" }] }, db2, "admin", new Date("2026-11-17T20:00:00Z"));
    assert.equal(mov(db2, "a", VEN), -1); assert.equal(mov(db2, "a", CONS), 0);
  });
  it("DEV-74b: ya no hay «conteo inicial» a otra bodega; la consignación está en Venta", async () => {
    const db = semilla27();
    const c = await h(db, "cns_conteo_inicial", { proveedor_id: "p1" });
    assert.equal(c.ok, true, JSON.stringify(c));
    assert.equal(c.items[0].consignacion, 7); assert.equal(c.items[0].venta, 0);
    assert.match((await h(db, "cns_conteo_transferir", { proveedor_id: "p1", items: [{ producto_id: "a", desde: "VENTA", cantidad: 7 }] })).error, /Ya no hace falta/);
    assert.equal(mov(db, "a", CONS), 0); assert.equal(mov(db, "a", VEN), 0);
    const k = await h(db, "cns_calc", { proveedor_id: "p1", anio: 2026, mes: 11, quincena: 1 });
    assert.equal(k.fact[0].vendido, 2);
    assert.equal(k.items[0].stock, 7);
    assert.equal(k.stockNota, "");
  });
  it.skip("(antes de DEV-74b) conteo inicial a la bodega CONSIGNACION", async () => {
    const db = semilla27();
    const c = await h(db, "cns_conteo_inicial", { proveedor_id: "p1" });
    assert.equal(c.ok, true, JSON.stringify(c));
    assert.equal(c.items[0].venta, 7); assert.equal(c.items[0].consignacion, 0);
    assert.match((await h(db, "cns_conteo_transferir", { proveedor_id: "p1", items: [{ producto_id: "a", desde: "VENTA", cantidad: 8 }] })).error, /solo hay 7/);
    const t = await h(db, "cns_conteo_transferir", { proveedor_id: "p1", items: [{ producto_id: "a", desde: "VENTA", cantidad: 7 }] });
    assert.equal(t.ok, true, JSON.stringify(t));
    assert.equal(mov(db, "a", CONS), 7); assert.equal(mov(db, "a", VEN), -7);
    assert.ok((db.tables.get("log_acciones") || []).some((l) => /CONSIG CONTEO INICIAL/.test(JSON.stringify(l))));
    const c2 = await h(db, "cns_conteo_inicial", { proveedor_id: "p1" });
    assert.equal(c2.items[0].consignacion, 7); assert.equal(c2.items[0].venta, 0); assert.equal(c2.items[0].yaPasado, 7);
    // el cálculo de consignación sigue igual: lo vendido del periodo y stock Venta + Consignación
    const k = await h(db, "cns_calc", { proveedor_id: "p1", anio: 2026, mes: 11, quincena: 1 });
    assert.equal(k.fact[0].vendido, 2);
    assert.equal(k.items[0].stock, 7);
    assert.equal(k.stockNota, "");
  });
});


describe("precio de consignación (TK70)", () => {
  it("resolverPrecio: manual gana, luego la última OC, luego el costo de ficha", () => {
    const g = new Map([["ML-001", { precio: 99, fuente: "manual", oc_numero: "OC-1" }]]);
    const oc = new Map([["ML-001", { precio: 55.95652173913044, oc_numero: "OC-2026-087" }], ["ML-002", { precio: 50.86956521739131, oc_numero: "OC-2026-087" }]]);
    assert.equal(resolverPrecio("ML-001", { guardados: g, ultimaOc: oc, costo: 82.61 }).fuente, "manual");
    assert.equal(resolverPrecio("ML-001", { guardados: g, ultimaOc: oc, costo: 82.61 }).precio, 99);
    assert.equal(resolverPrecio("SUNSU-ML-002", { ultimaOc: oc, costo: 73.91 }).precio, 50.86956521739131);
    assert.equal(resolverPrecio("ML-002", { ultimaOc: oc, costo: 73.91 }).fuente, "oc");
    assert.equal(resolverPrecio("ML-007", { ultimaOc: oc, costo: 52.17 }).precio, 52.17);
    assert.equal(resolverPrecio("ML-007", { ultimaOc: oc, costo: 52.17 }).fuente, "costo");
  });
  it("preciosDesdeOrdenes toma el de la última OC y ocLegacyDelPeriodo encuentra OC-2026-087", () => {
    const ordenes = [
      { numorden: "OC-2026-077", proveedor: "Atencio Aguas Francisco Javier", json: JSON.stringify({ prov: { familia: "ML" }, qLabel: "1-15 Oct 2026", fact: [{ sku: "SUNSU-ML-001", vendido: 5, compra: 55.95652173913044 }] }) },
      { numorden: "OC-2026-087", fecha: "17/11/2026 08:50", proveedor: "Atencio Aguas Francisco Javier", json: JSON.stringify({
        prov: { familia: "ML", nombre: "Atencio Aguas Francisco Javier" }, qLabel: "1-15 Nov 2026",
        fact: [
          { sku: "SUNSU-ML-001", vendido: 8, compra: 55.95652173913044 },
          { sku: "SUNSU-ML-002", vendido: 1, compra: 50.86956521739131 },
          { sku: "SUNSU-ML-004", vendido: 1, compra: 36.73913043478261 },
          { sku: "SUNSU-ML-005", vendido: 5, compra: 48.04347826086957 },
        ],
      }) },
    ];
    const p = preciosDesdeOrdenes(ordenes, "ML");
    assert.equal(p.get("ML-001")?.oc_numero, "OC-2026-087");
    assert.equal(p.get("ML-001")?.precio, 55.95652173913044);
    const leg = ocLegacyDelPeriodo(ordenes, "ML", "1-15 Nov 2026");
    assert.equal(leg?.numero, "OC-2026-087");
    assert.equal(leg?.total, 891.8);
  });
  it("cns_calc de 1-15 Nov usa el precio de OC-2026-087 (no el costo_promedio) y llega a $891.80", async () => {
    const db = new MemoryDb();
    db.tables.set("sesiones", [{ token: "adm", uid: "admin", rol: "super_admin", name: "Emilia", exp: "2099-01-01T00:00:00.000Z" }]);
    db.tables.set("usuarios", [{ id: "admin", nombre: "Emilia", rol: "super_admin" }]);
    db.tables.set("erp_bodegas", [
      { id: "11111111-1111-4111-8111-111111111111", codigo: "VENTA", nombre: "Venta", tipo: "venta", activa: true },
      { id: "66666666-6666-4666-8666-666666666666", codigo: "CONSIGNACION", nombre: "Consignación", tipo: "consignacion", activa: true },
    ]);
    db.tables.set("erp_proveedores", [{ id: "at", nombre: "Atencio Aguas Francisco Javier", activo: true, ruc: "1715933022001", legacy_sheet_row: 4 }]);
    db.tables.set("proveedores", [{ sheet_row: 4, nombre: "Atencio Aguas Francisco Javier", familia: "ML" }]);
    const prods = [
      { id: "m1", sku: "ML-001", nombre: "PDRN", costo_promedio: 82.61, activo: true, uso: "venta" },
      { id: "m2", sku: "ML-002", nombre: "Eye Cream", costo_promedio: 73.91, activo: true, uso: "venta" },
      { id: "m4", sku: "ML-004", nombre: "Toner", costo_promedio: 52.17, activo: true, uso: "venta" },
      { id: "m5", sku: "ML-005", nombre: "Serum", costo_promedio: 70.87, activo: true, uso: "venta" },
    ];
    db.tables.set("erp_productos", prods);
    db.tables.set("erp_stock", [
      { producto_id: "m1", bodega_id: "11111111-1111-4111-8111-111111111111", cantidad: 15 },
    ]);
    db.tables.set("tickets", [
      { id: 1, timestamp: "2026-11-03T15:00:00Z", orig: { "ML-001": 8 } },
      { id: 2, timestamp: "2026-11-04T15:00:00Z", orig: { "ML-002": 1 } },
      { id: 3, timestamp: "2026-11-05T15:00:00Z", orig: { "ML-004": 1 } },
      { id: 4, timestamp: "2026-11-06T15:00:00Z", orig: { "ML-005": 5 } },
    ]);
    const json087 = JSON.stringify({
      prov: { familia: "ML", nombre: "Atencio Aguas Francisco Javier" }, qLabel: "1-15 Nov 2026",
      fact: [
        { sku: "SUNSU-ML-001", vendido: 8, compra: 55.95652173913044 },
        { sku: "SUNSU-ML-002", vendido: 1, compra: 50.86956521739131 },
        { sku: "SUNSU-ML-004", vendido: 1, compra: 36.73913043478261 },
        { sku: "SUNSU-ML-005", vendido: 5, compra: 48.04347826086957 },
      ],
    });
    db.tables.set("ordenes_compra", [{ numorden: "OC-2026-087", fecha: "17/11/2026 08:50", proveedor: "Atencio Aguas Francisco Javier", json: json087 }]);
    for (const t of ["erp_oc", "erp_oc_lineas", "erp_oc_pagos", "erp_recepciones", "erp_recepcion_lineas", "erp_movimientos", "beta_oc_cotizaciones", "beta_consig_restock", "beta_actas", "log_acciones", "erp_consignacion_consumo", "beta_consig_precios", "catalogo", "cabina_inventario", "inventario_base"]) db.tables.set(t, []);
    const c = await h(db, "cns_calc", { proveedor_id: "at", anio: 2026, mes: 11, quincena: 1 });
    assert.equal(c.ok, true, JSON.stringify(c));
    const por = Object.fromEntries((c.fact || []).map((x: { sku: string }) => [x.sku, x]));
    assert.equal(por["ML-001"].vendido, 8);
    assert.equal(por["ML-001"].compra, 55.95652173913044);
    assert.equal(por["ML-001"].subtotal, 447.65);
    assert.equal(por["ML-002"].compra, 50.86956521739131);
    assert.equal(por["ML-004"].compra, 36.73913043478261);
    assert.equal(por["ML-005"].compra, 48.04347826086957);
    assert.equal(por["ML-005"].subtotal, 240.22);
    assert.equal(c.totales.subtotal, 775.48);
    assert.equal(c.totales.iva, 116.32);
    assert.equal(c.totales.total, 891.8);
    assert.equal(c.ocLegacy.numero, "OC-2026-087");
    const st = (c.stock || []).find((x: { sku: string }) => x.sku === "ML-001");
    assert.equal(st.consignacion, 15, "DEV-74b: ML-001 en Venta es de consignación");
    assert.equal(st.venta, 0);
    assert.equal(st.enSunsu, 15);
    const blocked = await h(db, "cns_crear_oc", { proveedor_id: "at", anio: 2026, mes: 11, quincena: 1 });
    assert.match(String(blocked.error), /OC-2026-087/);
  });
  it("cns_precios_guardar deja el precio manual y el cálculo lo usa", async () => {
    const db = semilla();
    const g = await h(db, "cns_precios_guardar", { proveedor_id: "p1", precios: [{ sku: "HT-001", precio: 7.5 }] });
    assert.equal(g.ok, true, JSON.stringify(g));
    const c = await h(db, "cns_calc", { proveedor_id: "p1", anio: 2026, mes: 11, quincena: 1 });
    assert.equal(c.fact[0].compra, 7.5);
    assert.equal(c.fact[0].precioFuente, "manual");
    assert.equal(c.totales.subtotal, 15);
    assert.equal(c.totales.total, 17.25);
  });

  it("stock en Sunsu incluye consignación de SKUs que se venden desde cabina o inactivos (t1027u)", async () => {
    const CONS = "66666666-6666-4666-8666-666666666666";
    const db = semilla();
    db.tables.set("erp_proveedores", [{ id: "at", nombre: "Atencio Aguas Francisco Javier", activo: true, legacy_sheet_row: 4 }]);
    db.tables.set("proveedores", [{ sheet_row: 4, nombre: "Atencio Aguas Francisco Javier", familia: "ML" }]);
    db.tables.get("erp_bodegas")!.push({ id: CONS, codigo: "CONSIGNACION", nombre: "Consignación", tipo: "consignacion", activa: true });
    db.tables.set("erp_productos", [
      { id: "m11", sku: "ML-011", nombre: "Moisture Cleansing Gel", activo: true, uso: "ambos" },
      { id: "m6", sku: "ML-006", nombre: "Cica Pepta Cream", activo: false, uso: "ambos" },
      { id: "m1", sku: "ML-001", nombre: "Ampoule", activo: true, uso: "venta" },
    ]);
    db.tables.set("erp_stock", [
      { producto_id: "m11", bodega_id: CONS, cantidad: 5 },
      { producto_id: "m6", bodega_id: CONS, cantidad: 5 },
      { producto_id: "m1", bodega_id: "11111111-1111-4111-8111-111111111111", cantidad: 6 },
    ]);
    db.tables.set("tickets", []);
    const c = await h(db, "cns_calc", { proveedor_id: "at", anio: 2026, mes: 11, quincena: 2 });
    assert.equal(c.ok, true, JSON.stringify(c));
    const por = Object.fromEntries((c.stock || []).map((x: { sku: string }) => [x.sku, x]));
    assert.equal(por["ML-011"].consignacion, 5);
    assert.equal(por["ML-011"].enSunsu, 5);
    assert.equal(por["ML-006"].consignacion, 5);
    assert.equal(por["ML-006"].enSunsu, 5);
    assert.equal(por["ML-001"].consignacion, 6, "DEV-74b: en Venta y de consignación");
    assert.equal(por["ML-001"].enSunsu, 6);
  });
  it("04/12/2026: si falla a medias, el reintento con la misma clave completa el pedido sin duplicar stock", async () => {
    const db = semilla27();
    const r = await h(db, "cns_restock_guardar", { proveedor_id: "p1", desde: "2026-11-01", hasta: "2026-11-15", lineas: [{ producto_id: "a", cantidad: 5 }] });
    const write0 = db.write.bind(db);
    // Falla al guardar el pedido después de mover el stock → se deshace todo.
    (db as unknown as { write: typeof db.write }).write = async (actor, table, op, match, row) => {
      if (table === "beta_consig_restock") throw new Error("se cayó la conexión");
      return await write0(actor, table, op, match, row);
    };
    const f = await h(db, "rcp_recibir", { oc_id: "rst:" + r.id, idem: "k1", grupos: [{ producto_id: "a", accion: "recibido", cantidad: 3 }] });
    assert.match(String(f.error), /Vuelve a tocar el botón: no se duplica/);
    (db as unknown as { write: typeof db.write }).write = write0;
    const x = await h(db, "rcp_recibir", { oc_id: "rst:" + r.id, idem: "k1", grupos: [{ producto_id: "a", accion: "recibido", cantidad: 3 }] });
    assert.equal(x.ok, true, JSON.stringify(x));
    assert.equal(mov(db, "a", VEN), 3);
    // Doble toque / reintento con la misma clave: no vuelve a sumar.
    const y = await h(db, "rcp_recibir", { oc_id: "rst:" + r.id, idem: "k1", grupos: [{ producto_id: "a", accion: "recibido", cantidad: 3 }] });
    assert.equal(y.ok, true); assert.equal(y.duplicado, true);
    assert.equal(mov(db, "a", VEN), 3);
    const st = (db.tables.get("erp_stock") || []).find((z) => z.producto_id === "a" && z.bodega_id === VEN);
    assert.equal(Number(st?.cantidad), 10, "7 que había + 3 recibidas, todo en Venta");
    const m = (db.tables.get("erp_movimientos") || []).find((z) => z.producto_id === "a" && z.bodega_id === VEN);
    assert.equal(m?.propietario, "consignacion", "lo recibido de consignación queda con dueño");
    assert.equal(m?.legacy_ref, `rst:${r.id}:k1:a`);
    const rst = (db.tables.get("beta_consig_restock") || []).find((z) => z.id === r.id);
    assert.equal(((rst?.lineas as Record<string, unknown>[])[0]).recibido, 3);
  });
});

describe("PDF orden de pedido completa", () => {
  it("el detalle trae restock y stock guardados, conserva el cero y no mete tickets", async () => {
    const db = semilla();
    db.tables.get("erp_productos")!.push({ id: "b", sku: "HT-002", nombre: "Tónico", costo_promedio: 8, activo: true, uso: "venta" });
    const c = await h(db, "cns_calc", { proveedor_id: "p1", anio: 2026, mes: 11, quincena: 1 });
    const oc = await h(db, "cns_crear_oc", { proveedor_id: "p1", anio: 2026, mes: 11, quincena: 1 });
    assert.equal(oc.ok, true, JSON.stringify(oc));
    const g0 = await h(db, "cmpb_get", { id: oc.id });
    assert.equal(g0.oc.pedido.qLabel, c.label);
    const st = g0.oc.pedido.stock as Record<string, unknown>[];
    assert.equal(st.find((x) => x.sku === "HT-001")!.stockCorte, 7);
    assert.equal(st.find((x) => x.sku === "HT-002")!.stockCorte, 0, "el cero se guarda, no se omite");
    assert.deepEqual(g0.oc.pedido.restock, []);
    assert.equal(JSON.stringify(g0.oc.pedido).includes("TK-"), false);
    assert.equal("tickets" in g0.oc.pedido, false);
    db.tables.get("beta_consig_restock")!.push(
      { id: "acta", numero: "RST-ACTA", proveedor_id: "p1", oc_id: null, desde: "2026-11-10", hasta: "2026-11-10", estado: "abierta", created_at: "2026-11-10T00:00:00Z", lineas: [{ sku: "HT-008", nombre: "Acta", cantidad: 9 }] },
      { id: "anul", numero: "RST-ANUL", proveedor_id: "p1", oc_id: oc.id, desde: "2026-11-01", hasta: "2026-11-15", estado: "anulada", created_at: "2026-11-16T00:00:00Z", lineas: [{ sku: "HT-007", nombre: "Anulada", cantidad: 5 }] },
      { id: "otra", numero: "RST-OTRA", proveedor_id: "p1", oc_id: null, desde: "2026-10-01", hasta: "2026-10-15", estado: "abierta", created_at: "2026-10-16T00:00:00Z", lineas: [{ sku: "HT-003", nombre: "Otra", cantidad: 2 }] },
    );
    const r = await h(db, "cns_restock_guardar", { proveedor_id: "p1", desde: c.desde, hasta: c.hasta, lineas: [{ producto_id: "a", cantidad: 3 }, { producto_id: "b", cantidad: 0 }] });
    const g = await h(db, "cmpb_get", { id: oc.id });
    assert.deepEqual(g.oc.pedido.restock.map((x: Record<string, unknown>) => [x.sku, x.cant]), [["HT-001", 3]]);
    assert.equal(g.oc.pedido.restock.some((x: Record<string, unknown>) => x.sku === "HT-008" || x.sku === "HT-007" || x.sku === "HT-003"), false);
    assert.equal(r.numero.startsWith("RST-"), true);
    const row = db.tables.get("erp_oc")!.find((x) => x.id === oc.id)!;
    (row.snap as Record<string, unknown>).stock = [{ sku: "HT-009", nombre: "Vacío", tipo: "CONSIG", stockCorte: 0 }];
    (row.snap as Record<string, unknown>).directa = [];
    const g2 = await h(db, "cmpb_get", { id: oc.id });
    assert.deepEqual(g2.oc.pedido.stock, [{ sku: "HT-009", nombre: "Vacío", tipo: "CONSIG", stockCorte: 0 }]);
    const compra = await h(db, "cmpb_crear", { proveedor_id: "p1", lineas: [{ producto_id: "a", cantidad: 1 }] });
    assert.equal((await h(db, "cmpb_get", { id: compra.id })).oc.pedido, undefined);
  });
  it("una OC vieja sin restock ni stock igual trae las tres listas vacías", async () => {
    const db = semilla();
    db.tables.get("erp_oc")!.push({
      id: "oc-vieja", numero: "OC-2026-092", proveedor_id: "p1", fecha: "2026-12-16", tipo: "consignacion",
      flujo: "Aprobada", estado: "abierta", q_label: "Consignación 1-15 Dic 2026 · 2026-12-01 al 2026-12-15",
      subtotal: 434.09, iva: 65.11, total: 499.2, pagado: 0, saldo: 499.2,
      snap: { tipo: "consignacion", conIva: true, desde: "2026-12-01", hasta: "2026-12-15", periodo: "1-15 Dic 2026", familia: "HT" },
    });
    db.tables.get("erp_oc_lineas")!.push({ id: "l1", oc_id: "oc-vieja", producto_id: "a", cantidad: 1, precio: 16.63, orden: 0 });
    const g = await h(db, "cmpb_get", { id: "oc-vieja" });
    assert.equal(g.oc.numero, "OC-2026-092");
    assert.equal(g.oc.pedido.qLabel, "1-15 Dic 2026");
    assert.deepEqual(g.oc.pedido.restock, []);
    assert.deepEqual(g.oc.pedido.directa, []);
    assert.equal(g.oc.pedido.stock.find((x: Record<string, unknown>) => x.sku === "HT-001")!.stockCorte, 7, "sin snap.stock usa el de venta");
    assert.equal(g.oc.lineas[0].pedido, 1);
    assert.equal(g.oc.lineas[0].precio, 16.63);
  });
  it("el restock enlazado entra y el de otro proveedor no; sin snap el stock de venta incluye el cero", async () => {
    const db = semilla();
    db.tables.get("erp_productos")!.push({ id: "b", sku: "HT-002", nombre: "Tónico", costo_promedio: 8, activo: true, uso: "venta" });
    db.tables.get("erp_oc")!.push({
      id: "oc092", numero: "OC-2026-092", proveedor_id: "p1", fecha: "2026-12-16", tipo: "consignacion",
      flujo: "Aprobada", estado: "abierta", subtotal: 16.63, iva: 2.49, total: 19.12, pagado: 0,
      snap: { tipo: "consignacion", conIva: true, desde: "2026-12-01", hasta: "2026-12-15", periodo: "1-15 Dic 2026", familia: "HT",
        descuento: { porcentaje: 5, etiqueta: "5% descuento" }, preciosNormales: { "HT-001": 17.51 } },
    });
    db.tables.get("erp_oc_lineas")!.push({ id: "l92", oc_id: "oc092", producto_id: "a", cantidad: 1, precio: 16.63, orden: 0 });
    db.tables.get("beta_consig_restock")!.push(
      { id: "r10", numero: "RST-2026-0010", proveedor_id: "p1", oc_id: "oc092", desde: "2026-12-01", hasta: "2026-12-15", estado: "abierta", created_at: "2026-12-16T12:00:00Z",
        lineas: [{ producto_id: "a", sku: "HT-001", nombre: "Sérum", cantidad: 4 }, { producto_id: "b", sku: "HT-002", nombre: "Tónico", cantidad: 20 }] },
      { id: "r12", numero: "RST-2026-0012", proveedor_id: "otro", oc_id: "oc-ht", desde: "2026-12-01", hasta: "2026-12-15", estado: "abierta", created_at: "2026-12-16T18:00:00Z",
        lineas: [{ sku: "HT-014", nombre: "Ajeno", cantidad: 9 }] },
    );
    const g = await h(db, "cmpb_get", { id: "oc092" });
    assert.deepEqual(g.oc.pedido.restock.map((x: Record<string, unknown>) => [x.sku, x.cant]), [["HT-001", 4], ["HT-002", 20]]);
    assert.equal(g.oc.pedido.stock.find((x: Record<string, unknown>) => x.sku === "HT-001")!.stockCorte, 7);
    assert.equal(g.oc.pedido.stock.find((x: Record<string, unknown>) => x.sku === "HT-002")!.stockCorte, 0);
    assert.equal(g.oc.lineas[0].precioNormal, 17.51);
    assert.equal(g.oc.lineas[0].descuentoPct, 5);
    assert.equal(g.oc.lineas[0].descuentoEtiqueta, "5% descuento");
    assert.equal(JSON.stringify(db.tables.get("erp_stock")), JSON.stringify([{ id: 1, producto_id: "a", bodega_id: "11111111-1111-4111-8111-111111111111", cantidad: 7 }]), "no escribe stock");
  });
  it("Aphlora sin restock y con la venta en cero imprime cero, no un físico distinto", async () => {
    const db = semilla();
    db.tables.set("erp_proveedores", [{ id: "ph", nombre: "Aphlora", activo: true, legacy_sheet_row: 9 }]);
    db.tables.set("proveedores", [{ sheet_row: 9, nombre: "Aphlora", familia: "PH" }]);
    db.tables.set("erp_productos", ["PH-001", "PH-002", "PH-003", "PH-004", "PH-005", "PH-007", "PH-008"].map((sku, i) => ({ id: "ph" + i, sku, nombre: sku, activo: true, uso: "venta" })));
    db.tables.set("erp_stock", []);
    db.tables.get("erp_oc")!.push({
      id: "oc094", numero: "OC-2026-094", proveedor_id: "ph", fecha: "2026-12-16", tipo: "consignacion",
      flujo: "Aprobada", estado: "abierta", subtotal: 0, iva: 0, total: 0, pagado: 0,
      snap: { tipo: "consignacion", desde: "2026-12-01", hasta: "2026-12-15", periodo: "1-15 Dic 2026", familia: "PH" },
    });
    const g = await h(db, "cmpb_get", { id: "oc094" });
    assert.deepEqual(g.oc.pedido.restock, []);
    assert.deepEqual(g.oc.pedido.stock.map((x: Record<string, unknown>) => [x.sku, x.stockCorte]), [
      ["PH-001", 0], ["PH-002", 0], ["PH-003", 0], ["PH-004", 0], ["PH-005", 0], ["PH-007", 0], ["PH-008", 0],
    ]);
  });
  it("el botón nuevo está en Documentos y el PDF de la OC sigue igual", () => {
    const root = new URL("../../../", import.meta.url);
    const oc = readFileSync(new URL("mc-compras.js", root), "utf8");
    const beta = readFileSync(new URL("beta-screens.js", root), "utf8");
    assert.match(oc, /id="mcoc-pdf">📄 PDF de la OC/);
    assert.match(oc, /MCDocPdf\.ver\(o\.numero, specOc\(o\)\)/);
    assert.match(oc, /o\.tipo === "consignacion" \? '<button type="button" id="mcoc-pdf-orden"/);
    assert.match(oc, /Orden de pedido completa/);
    const fn = oc.slice(oc.indexOf("function pdfOrdenCompleta"), oc.indexOf("function dlg"));
    assert.match(fn, /_pdfOCFondo\(/);
    assert.match(fn, /GCD_PAG3_URL/);
    assert.match(fn, /precioNormal/);
    assert.match(fn, /descuentoEtiqueta/);
    assert.doesNotMatch(fn, /_pdfOC\(/);
    assert.doesNotMatch(fn, /Cargando|Generando|cmpb_get|cns_calc/);
    const pdf = beta.slice(beta.indexOf("function _pdfOCFondo"), beta.indexOf("function renderEntradas"));
    const iBar = pdf.indexOf("barra('STOCK EN SUNSU')");
    const iIf = pdf.indexOf("if(itemsStock&&itemsStock.length)");
    assert.ok(iBar > 0 && iIf > iBar, "la barra de stock se dibuja aunque no haya filas");
    assert.match(pdf, /Sin stock registrado en esta orden/);
    assert.match(pdf, /precioNormal/);
    assert.match(pdf, /% descuento/);
    assert.match(pdf, /ORDEN DE RESTOCK — REPEDIDO/);
    assert.match(pdf, /FACTURACIÓN — VENDIDO EN /);
    assert.match(pdf, /_fondoA4Sunsu\(fondo\|\|null\)/);
    const firmas = pdf.slice(pdf.lastIndexOf("// Firmas"), pdf.indexOf("_entregarPDF(doc, numOrden"));
    assert.doesNotMatch(firmas, /salto\(70\)/, "las firmas no saltan de página si todavía caben");
    assert.match(firmas, /y\+altoFirma>piso/);
    assert.match(pdf, /splitTextToSize\(String\(it\.nombre/);
  });
});
