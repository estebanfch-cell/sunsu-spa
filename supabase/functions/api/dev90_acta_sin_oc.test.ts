// DEV-90 (Emilia 12/12/2026): acta de recepción (RST) SIN orden de pago de consignación.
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
import "./portal_api.ts";
import { controlConsig } from "./consig_tope.ts";

const VEN = "11111111-1111-4111-8111-111111111111";
function semilla() {
  const db = new MemoryDb();
  db.tables.set("sesiones", [
    { token: "adm", uid: "admin", rol: "super_admin", name: "Emilia", exp: "2099-01-01T00:00:00.000Z" },
    { token: "rec", uid: "u-rec", rol: "cosmetologa", name: "Recepción", exp: "2099-01-01T00:00:00.000Z" },
  ]);
  db.tables.set("usuarios", [{ id: "admin", nombre: "Emilia", rol: "super_admin" }, { id: "u-rec", nombre: "Recepción", rol: "cosmetologa" }]);
  db.tables.set("erp_bodegas", [{ id: VEN, codigo: "VENTA", nombre: "Venta", tipo: "venta", activa: true }]);
  db.tables.set("erp_proveedores", [{ id: "pas", nombre: "Allskin Company", ruc: "1790000000001", activo: true, legacy_sheet_row: 5 }, { id: "pht", nombre: "Hebetronic S.A", activo: true, legacy_sheet_row: 3 }]);
  db.tables.set("proveedores", [{ sheet_row: 5, nombre: "Allskin Company", familia: "AS" }, { sheet_row: 3, nombre: "Hebetronic S.A", familia: "HT" }]);
  db.tables.set("erp_productos", [
    { id: "a2", sku: "AS-002", nombre: "Eyenlip 2", costo_promedio: 5, activo: true, uso: "venta" },
    { id: "a6", sku: "AS-006", nombre: "Eyenlip 6", costo_promedio: 5, activo: true, uso: "venta" },
    { id: "a10", sku: "AS-010", nombre: "Eyenlip 10", costo_promedio: 5, activo: true, uso: "venta" },
    { id: "h1", sku: "HT-001", nombre: "Sérum", costo_promedio: 10, activo: true, uso: "venta" },
  ]);
  db.tables.set("erp_stock", []);
  db.tables.set("tickets", []);
  for (const t of ["erp_oc", "erp_oc_lineas", "erp_oc_pagos", "erp_recepciones", "erp_recepcion_lineas", "erp_movimientos", "beta_oc_cotizaciones", "beta_consig_restock", "beta_actas", "log_acciones", "erp_consignacion_consumo", "beta_stock_movimientos"]) db.tables.set(t, []);
  return db;
}
const mk = (now: string) => (db: MemoryDb, action: string, p: Record<string, unknown> = {}) => handle(action, { token: "adm", ...p }, { db, now: new Date(now), env: {}, fetchImpl: fetch, legacyLogin: async () => ({}), token: p.token || "adm" } as never) as Promise<Record<string, any>>; // deno-lint-ignore no-explicit-any
const h = mk("2026-12-12T15:00:00Z");
const stock = (db: MemoryDb, pid: string) => (db.tables.get("erp_stock") || []).filter((x) => x.producto_id === pid).reduce((a, x) => a + Number(x.cantidad), 0);
const kardex = (db: MemoryDb, pid: string) => (db.tables.get("erp_movimientos") || []).filter((x) => x.producto_id === pid).reduce((a, x) => a + Number(x.delta), 0);
const LIN = [{ producto_id: "a2", cantidad: 7 }, { producto_id: "a6", cantidad: 2 }, { producto_id: "a10", cantidad: 3 }];

describe("DEV-90 acta de recepción sin orden de pago", () => {
  it("crea el RST con la numeración normal, sin OC, sin pago y sin mover stock", async () => {
    const db = semilla();
    const f = await h(db, "cns_acta_form", { proveedor_id: "pas" });
    assert.equal(f.ok, true, JSON.stringify(f));
    assert.deepEqual(f.productos.map((p: Record<string, unknown>) => p.sku), ["AS-002", "AS-006", "AS-010"], "solo productos de ese proveedor");
    assert.equal(f.productos[0].codigoSunsu, "SUNSU-AS-002");
    const r = await h(db, "cns_acta_crear", { proveedor_id: "pas", lineas: LIN, nota: "pedido de OC-079 que llegó tarde", idem: "t1" });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.numero, "RST-2026-0001");
    assert.equal((db.tables.get("erp_oc") || []).length, 0, "no crea OC");
    assert.equal((db.tables.get("erp_oc_lineas") || []).length, 0);
    assert.equal((db.tables.get("erp_oc_pagos") || []).length, 0, "no crea pago");
    assert.equal((db.tables.get("erp_movimientos") || []).length, 0, "el stock NO se mueve al crear el acta");
    assert.equal(stock(db, "a2"), 0);
    const x = (db.tables.get("beta_consig_restock") || [])[0];
    assert.equal(x.estado, "abierta"); assert.equal(x.oc_id, null); assert.equal(x.desde, "2026-12-12"); assert.equal(x.hasta, "2026-12-12");
    assert.match(String(x.nota), /llegó tarde/);
    // el siguiente RST sigue la misma secuencia (también el de un pedido normal)
    const r2 = await h(db, "cns_acta_crear", { proveedor_id: "pas", lineas: [{ sku: "AS-002", cantidad: 1 }] });
    assert.equal(r2.numero, "RST-2026-0002");
    const rp = await h(db, "cns_restock_guardar", { proveedor_id: "pas", desde: "2026-12-01", hasta: "2026-12-15", lineas: [{ producto_id: "a2", cantidad: 4 }] });
    assert.equal(rp.numero, "RST-2026-0003", "el pedido de restock del periodo no se mezcla con el acta (se crea aparte)");
  });
  it("reintento con la misma clave no duplica; validaciones", async () => {
    const db = semilla();
    const a = await h(db, "cns_acta_crear", { proveedor_id: "pas", lineas: LIN, idem: "dup" });
    const b = await h(db, "cns_acta_crear", { proveedor_id: "pas", lineas: LIN, idem: "dup" });
    assert.equal(b.duplicado, true); assert.equal(b.numero, a.numero);
    assert.equal((db.tables.get("beta_consig_restock") || []).length, 1);
    assert.match((await h(db, "cns_acta_crear", { proveedor_id: "pas", lineas: [{ producto_id: "h1", cantidad: 1 }] })).error, /no es de Allskin/, "nunca mezcla códigos de otro proveedor");
    assert.match((await h(db, "cns_acta_crear", { proveedor_id: "pas", lineas: [] })).error, /al menos un producto/);
    assert.match((await h(db, "cns_acta_crear", { proveedor_id: "zzz", lineas: LIN })).error, /proveedor/);
    assert.match((await h(db, "cns_acta_crear", { proveedor_id: "pas", lineas: LIN, token: "rec" })).error || "", /administrador|permis|acceso/i, "solo admin la crea");
    const dos = await h(db, "cns_acta_crear", { proveedor_id: "pas", lineas: [{ producto_id: "a2", cantidad: 2 }, { sku: "AS-002", cantidad: 3 }] });
    assert.equal((db.tables.get("beta_consig_restock") || []).find((x) => x.numero === dos.numero)!.lineas[0].cantidad, 5, "repetido: suma una sola línea");
  });
  it("aparece en Recepciones (admin y personal); recepción cuenta, confirma y el stock sube por kardex una sola vez", async () => {
    const db = semilla();
    const r = await h(db, "cns_acta_crear", { proveedor_id: "pas", lineas: LIN, nota: "x" });
    const lista = await h(db, "rcp_lista", { token: "rec" });
    const it = (lista.items || []).find((i: Record<string, unknown>) => i.id === "rst:" + r.id);
    assert.ok(it, "el acta aparece en la lista de Recepciones del personal");
    assert.equal(it.tipo, "restock"); assert.equal(it.estado, "Por recibir"); assert.equal(it.proveedor, "AS", "el personal solo ve el código del proveedor");
    assert.equal(JSON.stringify(it).includes("Allskin"), false);
    assert.ok((await h(db, "rcp_lista")).items.some((i: Record<string, unknown>) => i.id === "rst:" + r.id && i.proveedor === "Allskin Company"));
    const d = await h(db, "rcp_get", { id: "rst:" + r.id, token: "rec" });
    assert.equal(d.oc.recibible, true); assert.equal(d.bloqueado, "");
    assert.equal(JSON.stringify(d).includes("Allskin"), false);
    assert.deepEqual(d.grupos.map((g: Record<string, unknown>) => [g.codigoSunsu, g.pedido, g.bodega_id]), [["SUNSU-AS-002", 7, VEN], ["SUNSU-AS-006", 2, VEN], ["SUNSU-AS-010", 3, VEN]], "trae el código Sunsu para las etiquetas");
    // recepción cuenta menos de lo pedido en una línea y confirma
    const c = await h(db, "rcp_recibir", { oc_id: "rst:" + r.id, idem: "k1", token: "rec", grupos: [{ producto_id: "a2", accion: "recibido", cantidad: 7 }, { producto_id: "a6", accion: "recibido", cantidad: 2 }] });
    assert.equal(c.ok, true, JSON.stringify(c));
    assert.equal(c.estado, "abierta"); assert.match(c.acta, /^ACTA-2026-/);
    assert.equal(kardex(db, "a2"), 7); assert.equal(stock(db, "a2"), 7, "el stock sube con lo contado");
    assert.equal(kardex(db, "a6"), 2); assert.equal(kardex(db, "a10"), 0);
    // doble toque con la misma clave: no vuelve a sumar
    const dup = await h(db, "rcp_recibir", { oc_id: "rst:" + r.id, idem: "k1", token: "rec", grupos: [{ producto_id: "a2", accion: "recibido", cantidad: 7 }] });
    assert.equal(dup.duplicado, true); assert.equal(stock(db, "a2"), 7);
    assert.match((await h(db, "rcp_recibir", { oc_id: "rst:" + r.id, token: "rec", grupos: [{ producto_id: "a2", accion: "recibido", cantidad: 1 }] })).error, /solo quedan 0/);
    const fin = await h(db, "rcp_recibir", { oc_id: "rst:" + r.id, idem: "k2", token: "rec", grupos: [{ producto_id: "a10", accion: "recibido", cantidad: 3 }] });
    assert.equal(fin.estado, "recibida"); assert.equal(stock(db, "a10"), 3);
    assert.ok(!(await h(db, "rcp_lista", { token: "rec" })).items.some((i: Record<string, unknown>) => i.id === "rst:" + r.id), "recibida: sale de la lista");
    assert.ok((db.tables.get("erp_movimientos") || []).every((m) => m.propietario === "consignacion" && m.tipo === "recepcion"));
    assert.equal((db.tables.get("erp_oc_pagos") || []).length, 0);
    // ya con productos recibidos no se puede anular
    const r3 = await h(db, "cns_acta_crear", { proveedor_id: "pas", lineas: [{ producto_id: "a2", cantidad: 1 }] });
    assert.equal((await h(db, "cns_restock_anular", { id: r3.id })).ok, true, "sin recibir se puede anular");
    const r4 = await h(db, "cns_acta_crear", { proveedor_id: "pas", lineas: [{ producto_id: "a2", cantidad: 2 }] });
    await h(db, "rcp_recibir", { oc_id: "rst:" + r4.id, idem: "k4", grupos: [{ producto_id: "a2", accion: "recibido", cantidad: 1 }] });
    assert.match((await h(db, "cns_restock_anular", { id: r4.id })).error, /ya tiene productos recibidos/);
  });
  it("no se mezcla con el pedido de restock ni la OC del periodo ni con «pendiente»", async () => {
    const db = semilla();
    const ac = await h(db, "cns_acta_crear", { proveedor_id: "pas", lineas: LIN });
    const rp = await h(db, "cns_restock_guardar", { proveedor_id: "pas", desde: "2026-12-01", hasta: "2026-12-15", lineas: [{ producto_id: "a2", cantidad: 4 }] });
    assert.notEqual(rp.id, ac.id);
    assert.match((await h(db, "cns_restock_guardar", { id: ac.id, proveedor_id: "pas", desde: "2026-12-12", hasta: "2026-12-12", lineas: LIN })).error, /sin orden de pago/);
    const c = await h(db, "cns_calc", { proveedor_id: "pas", anio: 2026, mes: 12, quincena: 2 });
    assert.equal(c.restock, null, "el acta no es el pedido de restock del periodo");
    assert.deepEqual(c.pendientes.map((x: Record<string, unknown>) => x.rst), [rp.numero], "el pedido anterior sí es pendiente; el acta sin orden no");
    const rows = db.tables.get("beta_consig_restock")!;
    assert.equal(rows.find((x) => x.id === rp.id)!.oc_id ?? null, null);
    const form = await h(db, "cns_acta_form", { proveedor_id: "pas" });
    assert.deepEqual(form.actas.map((a: Record<string, unknown>) => a.numero), [ac.numero]);
  });
  it("conteo recibido de la OC de consignación: el acta suma una sola vez aunque un pedido anterior diga «no llegó»", async () => {
    const db = semilla();
    // pedido anterior (RST) con AS-002 ×7 marcado «no llegó»: no mueve stock ni cuenta como recibido
    const ant = await h(db, "cns_restock_guardar", { proveedor_id: "pas", desde: "2026-11-01", hasta: "2026-11-15", lineas: [{ producto_id: "a2", cantidad: 7 }] });
    await h(db, "rcp_recibir", { oc_id: "rst:" + ant.id, grupos: [{ producto_id: "a2", accion: "no_recibido" }] });
    assert.equal((db.tables.get("erp_movimientos") || []).length, 0);
    // Desde el conteo del 04/12 (AS-002 = 5) se puede cobrar lo contado sin una recepción nueva.
    // Cobrar más que conteo + recepciones posteriores sigue bloqueado. El acta, creada y no contada, no suma.
    let ctl = await controlConsig(db, [{ sku: "AS-002", cantidad: 1 }], "2026-12-01", "2026-12-15");
    assert.equal(ctl.lineas[0].tope, 5); assert.equal(ctl.bloqueos.length, 0, "el conteo de 5 alcanza para 1");
    ctl = await controlConsig(db, [{ sku: "AS-002", cantidad: 6 }], "2026-12-01", "2026-12-15");
    assert.equal(ctl.bloqueos.length, 1, "6 es más que el conteo 5");
    const ac = await h(db, "cns_acta_crear", { proveedor_id: "pas", lineas: [{ producto_id: "a2", cantidad: 7 }] });
    ctl = await controlConsig(db, [{ sku: "AS-002", cantidad: 6 }], "2026-12-01", "2026-12-15");
    assert.equal(ctl.lineas[0].tope, 5, "creada pero sin contar: la recepción todavía no entra");
    assert.equal(ctl.bloqueos.length, 1);
    await h(db, "rcp_recibir", { oc_id: "rst:" + ac.id, idem: "z", grupos: [{ producto_id: "a2", accion: "recibido", cantidad: 7 }] });
    ctl = await controlConsig(db, [{ sku: "AS-002", cantidad: 12 }], "2026-12-01", "2026-12-15");
    assert.equal(ctl.lineas[0].tope, 12, "conteo 5 + recepción 7, una sola vez"); assert.equal(ctl.bloqueos.length, 0);
    ctl = await controlConsig(db, [{ sku: "AS-002", cantidad: 13 }], "2026-12-01", "2026-12-15");
    assert.equal(ctl.bloqueos.length, 1, "cobrar 13 con tope 12 sigue bloqueado");
  });
  it("interfaz: botón en Consignación, permisos y caché", () => {
    const js = readFileSync(new URL("../../../mc-consignacion.js", import.meta.url), "utf8");
    assert.match(js, /Nueva acta de recepción \(sin orden de pago\)/);
    assert.match(js, /cns_acta_crear/); assert.match(js, /cns_acta_form/);
    const p = readFileSync(new URL("./permisos.ts", import.meta.url), "utf8");
    assert.match(p, /cns_acta_crear: "compras"/); assert.match(p, /cns_acta_form: "compras"/);
    const up = readFileSync(new URL("./usuario_permisos.ts", import.meta.url), "utf8");
    assert.match(up, /cns_acta_crear: "compras"/);
  });
});
