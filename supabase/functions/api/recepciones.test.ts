import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MemoryDb } from "./db.ts";
import { handle } from "./handlers.ts";
import "./compras_api.ts";
import "./compras_beta_api.ts";
import "./recepciones_api.ts";
import { readFileSync } from "node:fs";
import { agrupar, codigoProveedorStaff, destinoDe, origenDe, repartir, BOD_CASA, BOD_CABINA, BOD_CONSIG, BOD_VENTA } from "./recepciones.ts";
import { codigoSunsuDe, mismaBarra } from "./etiquetas.ts";
import type { Row } from "./domain.ts";

function semilla() {
  const db = new MemoryDb();
  db.tables.set("sesiones", [{ token: "adm", uid: "admin", rol: "admin", name: "Emilia", exp: "2099-01-01T00:00:00.000Z" }]);
  db.tables.set("usuarios", [{ id: "admin", nombre: "Emilia", rol: "admin" }]);
  db.tables.set("erp_bodegas", [
    { id: BOD_VENTA, codigo: "VENTA", nombre: "Venta", tipo: "venta", activa: true },
    { id: BOD_CASA, codigo: "CASA", nombre: "Casa", tipo: "casa", activa: true },
    { id: "22222222-2222-4222-8222-222222222222", codigo: "CABINA", nombre: "Cabina 1", tipo: "cabina", activa: true },
  ]);
  db.tables.set("erp_proveedores", [{ id: "p1", nombre: "Judith", activo: true }]);
  db.tables.set("erp_productos", [
    { id: "a", sku: "JN-001", nombre: "Crema", costo_promedio: 10, activo: true, uso: "venta" },
    { id: "b", sku: "SU-001", nombre: "Gasa", costo_promedio: 2, activo: true, uso: "cabina" },
  ]);
  for (const t of ["erp_oc", "erp_oc_lineas", "erp_oc_pagos", "erp_recepciones", "erp_recepcion_lineas", "erp_stock", "erp_kardex", "beta_oc_cotizaciones", "log_acciones", "proveedores"]) db.tables.set(t, []);
  return db;
}
// deno-lint-ignore no-explicit-any
const mk = (now: string) => (db: MemoryDb, action: string, p: Record<string, unknown> = {}) => handle(action, { token: "adm", ...p }, { db, now: new Date(now), env: {}, fetchImpl: fetch, legacyLogin: async () => ({}), token: "adm" } as never) as Promise<Record<string, any>>;

describe("recepciones (TK25)", () => {
  it("origen, destino, agrupar y repartir", () => {
    assert.equal(origenDe({ sku: "HT-007" }), "consignacion");
    assert.equal(origenDe({ sku: "SU-001" }), "propio");
    assert.equal(origenDe({ sku: "HT-007", beta_origen: "propio" }), "propio");
    assert.equal(destinoDe({ sku: "SU-001", uso: "venta" }).bodega_id, BOD_VENTA);
    assert.equal(destinoDe({ sku: "SU-002", uso: "cabina" }).bodega_id, BOD_CASA);
    assert.equal(destinoDe({ sku: "HT-007", uso: "venta" }).bodega_id, BOD_VENTA, "DEV-74b: una sola bodega Venta");
    assert.equal(destinoDe({ sku: "VK-015", uso: "venta" }).bodega_id, BOD_VENTA, "VK sin interruptor del proveedor entra como propio");
    assert.equal(destinoDe({ sku: "VK-015", uso: "venta" }, new Set(["VK"])).bodega_id, BOD_VENTA);
    assert.equal(destinoDe({ sku: "ML-011", uso: "ambos" }, new Set(["ML"])).bodega_id, BOD_CABINA);
    const prods = new Map<string, Row>([["a", { id: "a", sku: "JN-001", nombre: "Crema", uso: "venta" }]]);
    const g = agrupar([{ id: "l1", producto_id: "a", cantidad: 2, recibido: 0 }, { id: "l2", producto_id: "a", cantidad: 3, recibido: 1 }], prods, new Date());
    assert.equal(g.length, 1);
    assert.equal(g[0].pedido, 5); assert.equal(g[0].pendiente, 4);
    assert.deepEqual(repartir([{ id: "l1", cantidad: 2, recibido: 0 }, { id: "l2", cantidad: 3, recibido: 1 }], 3), [{ id: "l1", cantidad: 2 }, { id: "l2", cantidad: 1 }]);
  });
  it("recibe a la bodega correcta, anula y deshace dentro de 1 hora", async () => {
    const db = semilla();
    const h = mk("2026-11-17T20:00:00Z");
    const oc = await h(db, "cmpb_crear", { proveedor_id: "p1", lineas: [{ producto_id: "a", cantidad: 2 }, { producto_id: "a", cantidad: 3 }, { producto_id: "b", cantidad: 4 }] });
    assert.equal(oc.ok, true, JSON.stringify(oc));
    const d = await h(db, "rcp_get", { id: oc.id });
    assert.equal(d.grupos.length, 2, "JN-001 repetido va en una sola fila");
    const stock = (pid: string, bod: string) => (db.tables.get("erp_movimientos") || []).filter((x) => x.producto_id === pid && x.bodega_id === bod).reduce((a, x) => a + Number(x.delta), 0);
    const v0 = stock("a", BOD_VENTA), c0 = stock("b", BOD_CASA);
    const r = await h(db, "rcp_recibir", { oc_id: oc.id, grupos: [{ producto_id: "a", accion: "recibido", cantidad: 4 }, { producto_id: "b", accion: "no_recibido" }] });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(stock("a", BOD_VENTA) - v0, 4);
    const d2 = await h(db, "rcp_get", { id: oc.id });
    assert.equal(d2.oc.estado, "Recibida parcial");
    const gb = d2.grupos.find((g: Row) => g.producto_id === "b");
    assert.equal(gb.pendiente, 0); assert.equal(gb.deshacer, 4);
    const tarde = mk("2026-11-17T21:30:00Z");
    assert.match((await tarde(db, "rcp_no_recibido_undo", { oc_id: oc.id, producto_id: "b" })).error, /1 hora/);
    const u = await h(db, "rcp_no_recibido_undo", { oc_id: oc.id, producto_id: "b" });
    assert.equal(u.ok, true, JSON.stringify(u));
    const d3 = await h(db, "rcp_get", { id: oc.id });
    assert.equal(d3.grupos.find((g: Row) => g.producto_id === "b").pendiente, 4);
    const r2 = await h(db, "rcp_recibir", { oc_id: oc.id, grupos: [{ producto_id: "a", accion: "recibido", cantidad: 1 }, { producto_id: "b", accion: "recibido", cantidad: 4 }] });
    assert.equal(r2.ok, true, JSON.stringify(r2));
    assert.equal(stock("b", BOD_CASA) - c0, 4);
    assert.equal((await h(db, "cmpb_get", { id: oc.id })).oc.estado, "Recibida");
  });
  it("el código Sunsu es el SKU de Migo y la recepción no muestra la razón social", async () => {
    assert.equal(codigoSunsuDe("HT-001"), "SUNSU-HT-001");
    assert.equal(codigoSunsuDe("SUNSU-HT-001"), "SUNSU-HT-001");
    assert.equal(codigoSunsuDe("ht-001", "SUNSU-HT-001"), "SUNSU-HT-001");
    assert.equal(codigoSunsuDe("SUNSU-02"), "");
    assert.equal(codigoSunsuDe("02"), "");
    assert.equal(codigoSunsuDe("INV-107"), "");
    assert.equal(codigoSunsuDe("SUNSU-INV-107"), "");
    assert.equal(mismaBarra("SUNSU-HT-001", "HT-001"), true);
    assert.equal(mismaBarra("8809937360834.0", "8809937360834"), true);
    assert.equal(mismaBarra("SUNSU-HT-001", "SUNSU-HT-002"), false);
    assert.equal(codigoProveedorStaff({ nombre: "Hebetronic S.A" }, [{ nombre: "Hebetronic S.A", familia: "HT" }]), "HT");
    assert.equal(codigoProveedorStaff({ nombre: "Judith" }, [], ["JN-001", "SU-001"]), "");
    assert.equal(codigoProveedorStaff(undefined, [], ["VK-005"]), "VK");
    const db = semilla();
    db.tables.get("erp_productos")!.find((p) => p.id === "a")!.codigo_barras = "8809937360834.0";
    const h = mk("2026-11-17T20:00:00Z");
    const oc = await h(db, "cmpb_crear", { proveedor_id: "p1", lineas: [{ producto_id: "a", cantidad: 5 }] });
    const d = await h(db, "rcp_get", { id: oc.id });
    assert.equal(d.oc.proveedor, "Judith", "el admin ve la razón social");
    db.tables.get("sesiones")!.push({ token: "cos", uid: "u-ana", rol: "cosmetologa", name: "Ana", exp: "2099-01-01T00:00:00.000Z" });
    db.tables.get("usuarios")!.push({ id: "u-ana", nombre: "Ana", rol: "cosmetologa" });
    const staff = await h(db, "rcp_get", { id: oc.id, token: "cos" });
    assert.equal(staff.oc.proveedor, "JN", "el personal solo ve el código");
    assert.equal(JSON.stringify(staff).includes("Judith"), false);
    const g = d.grupos.find((x: Row) => x.producto_id === "a");
    assert.equal(g.codigoSunsu, "SUNSU-JN-001");
    assert.deepEqual(g.barras, ["8809937360834"]);
    assert.equal(db.tables.get("erp_productos")!.find((p) => p.id === "a")!.codigo_barras, "8809937360834.0");
    const js = readFileSync(new URL("../../../mc-recepciones.js", import.meta.url), "utf8");
    const etq = readFileSync(new URL("../../../mc-etiquetas.js", import.meta.url), "utf8");
    const prod = readFileSync(new URL("../../../mc-productos.js", import.meta.url), "utf8");
    const conteo = readFileSync(new URL("../../../mc-conteo.js", import.meta.url), "utf8");
    const html = readFileSync(new URL("../../../index.html", import.meta.url), "utf8");
    const sql = readFileSync(new URL("../../../docs/supabase/pending/0070_codigo_sunsu.sql", import.meta.url), "utf8");
    assert.match(js, /data-print/);
    assert.match(js, /Etiquetas pegadas/);
    assert.match(js, /MCEtiquetas/);
    assert.match(etq, /51mm/);
    assert.match(etq, /19mm/);
    assert.doesNotMatch(etq, /50 mm × 20 mm/);
    assert.match(etq, /\\u2605/);
    assert.match(etq, /white-space:normal/);
    assert.doesNotMatch(etq, />cons</);
    assert.match(etq, /text-align:center/);
    assert.doesNotMatch(etq, /CONSIGNACIÓN/);
    assert.doesNotMatch(etq, /89mm/);
    assert.doesNotMatch(etq, /30252/);
    assert.match(prod, /MCEtiquetas\.boton/);
    assert.match(conteo, /MCEtiquetas\.boton/);
    assert.match(html, /MCEtiquetas\.boton/);
    assert.doesNotMatch(js, /Hebetronic/);
    assert.match(sql, /NO APLICADO/);
    assert.match(sql, /codigo_sunsu/);
    assert.doesNotMatch(sql, /set\s+codigo_barras/i);
    assert.match(sql, /cabina_inventario\.codigo_barras se deja igual/);
  });
  it("04/12/2026: recibir una OC es idempotente con la misma clave y guarda el dueño", async () => {
    const db = semilla();
    const h = mk("2026-12-04T20:00:00Z");
    const oc = await h(db, "cmpb_crear", { proveedor_id: "p1", lineas: [{ producto_id: "a", cantidad: 5 }] });
    const stock = () => (db.tables.get("erp_movimientos") || []).filter((x) => x.producto_id === "a").reduce((a, x) => a + Number(x.delta), 0);
    const r = await h(db, "rcp_recibir", { oc_id: oc.id, idem: "tap1", grupos: [{ producto_id: "a", accion: "recibido", cantidad: 2 }] });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(stock(), 2);
    const r2 = await h(db, "rcp_recibir", { oc_id: oc.id, idem: "tap1", grupos: [{ producto_id: "a", accion: "recibido", cantidad: 2 }] });
    assert.equal(r2.ok, true); assert.equal(r2.duplicado, true);
    assert.equal(stock(), 2, "el doble toque no suma dos veces");
    assert.equal((db.tables.get("erp_recepciones") || []).length, 1);
    const st = (db.tables.get("erp_stock") || []).find((x) => x.producto_id === "a");
    assert.ok(["sunsu", "consignacion"].includes(String(st?.propietario)), "la recepción deja el dueño en erp_stock");
    const r3 = await h(db, "rcp_recibir", { oc_id: oc.id, idem: "tap2", grupos: [{ producto_id: "a", accion: "recibido", cantidad: 3 }] });
    assert.equal(r3.ok, true); assert.equal(stock(), 5);
  });
});
