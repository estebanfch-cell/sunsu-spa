// Marcar pago directo en un ticket ya guardado: solo admin, total $0, sin «Falta factura»,
// y sin tocar líneas, gift cards, cajas, paquetes ni el listado de consignación.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { MemoryDb } from "./db.ts";
import { handle } from "./handlers.ts";
import "./tickets_beta_api.ts";
import "./tickets_lista_api.ts";
import "./tk_pago_directo_api.ts";
import { borradorConsig } from "./ventas.ts";
import type { Row } from "./domain.ts";
import type { Ctx } from "./lib.ts";

const root = new URL("../../../", import.meta.url);
const file = (p: string) => readFileSync(new URL(p, root), "utf8");
const CLAVE = "TK-SO-2244";
const NOTAS = "Paquete convertido en gift cards. Gift vendida y dos cajas.";
const CACHE = "sunsu-2026-12-23-PAGO-DIRECTO-SALDO";

function semilla() {
  const db = new MemoryDb();
  db.tables.set("sesiones", [
    { token: "adm", uid: "emi", rol: "admin", name: "Emilia", exp: "2099-01-01T00:00:00.000Z" },
    { token: "rec", uid: "alejandra", rol: "recepcion", name: "Alejandra Rodriguez", exp: "2099-01-01T00:00:00.000Z" },
    { token: "cos", uid: "andrea", rol: "cosmetologa", name: "Andrea Robles", exp: "2099-01-01T00:00:00.000Z" },
  ]);
  db.tables.set("usuarios", [
    { id: "emi", nombre: "Emilia", short: "Emilia", rol: "admin" },
    { id: "alejandra", nombre: "Alejandra Rodriguez", short: "Alejandra", rol: "recepcion" },
    { id: "andrea", nombre: "Andrea Robles", short: "Andrea", rol: "cosmetologa" },
  ]);
  db.tables.set("catalogo", [
    { sku: "ML-007", producto_servicio: "Sun Protection Mild", tipo: "PRODUCTO", total_con_iva: 75, subtotal: 65.22, activo: true },
    { sku: "SUNSU-53", producto_servicio: "x3 Facial de Ginseng", tipo: "PAQUETE", total_con_iva: 150, subtotal: 130.43, activo: true },
    { sku: "INV-123", producto_servicio: "Caja gift", tipo: "PRODUCTO", total_con_iva: 3, subtotal: 2.61, activo: true },
  ]);
  db.tables.set("erp_proveedores", [{ id: "p1", nombre: "Atencio", activo: true }]);
  db.tables.set("proveedores", [{ sheet_row: 1, nombre: "Atencio", familia: "ML" }]);
  db.tables.set("erp_productos", [{ id: "pml", sku: "ML-007", nombre: "Sun Protection Mild", costo_promedio: 40, activo: true, uso: "venta" }]);
  db.tables.set("erp_bodegas", [{ id: "11111111-1111-4111-8111-111111111111", codigo: "VENTA", nombre: "Venta", tipo: "venta", activa: true }]);
  db.tables.set("erp_stock", [{ id: 1, producto_id: "pml", bodega_id: "11111111-1111-4111-8111-111111111111", cantidad: 5, propietario: "consignacion" }]);
  db.tables.set("erp_movimientos", [{
    id: "m1", producto_id: "pml", bodega_id: "11111111-1111-4111-8111-111111111111", delta: -1, tipo: "venta",
    ticket_ref: CLAVE, propietario: "consignacion", fecha: "2026-11-05T15:00:00Z", sku: "ML-007",
  }]);
  db.tables.set("beta_proveedores_ficha", [{ familia: "ML", consignacion: true }]);
  db.tables.set("tickets", [{
    id: 2244, so_num: CLAVE, timestamp: "2026-11-05T15:00:00Z", nombre: "Vanesa", apellido: "Chiriboga",
    estimado: 80, atendido_por: "Andrea Robles", fac_7: null, ml_007: 1,
    notas_generales: NOTAS, venta_gift: "26-2244", gift_card: "",
    paquete: "", compra_pack_3: "SUNSU-53 x3 Facial de Ginseng", compra_pack_6: "",
    orig: { cliente_codigo: "C-9", "ML-007 Sun Protection": 1 },
  }, {
    id: 1952, so_num: "TK-SO-1952", timestamp: "2026-10-02T15:00:00Z", nombre: "Emilia", apellido: "Gallegos",
    estimado: 0, atendido_por: "Alejandra Rodriguez", fac_7: null, ml_001: 1,
    notas_generales: "Pago Directo EGB · 🏷 Descuento: Directo",
    orig: { justificacion_descuento: "Pago directo", "ML-001": 1 },
  }]);
  db.tables.set("beta_tickets", [
    { clave: CLAVE, lineas_beta: true, datos: { factura: "" }, historial: [] },
    { clave: "TK-SO-1952", lineas_beta: false, datos: {}, historial: [] },
  ]);
  db.tables.set("beta_ticket_lineas", [
    { id: "l1", ticket_clave: CLAVE, orden: 1, tipo: "producto", sku: "ML-007", nombre: "Sun Protection Mild", cantidad: 1, precio_unit: 75, total_linea: 75 },
    { id: "l2", ticket_clave: CLAVE, orden: 2, tipo: "gift", sku: "35", nombre: "Gift card 26-2244", cantidad: 1, precio_unit: 65, total_linea: 65 },
    { id: "l3", ticket_clave: CLAVE, orden: 3, tipo: "paquete", sku: "SUNSU-53", nombre: "x3 Facial de Ginseng", cantidad: 1, precio_unit: 150, total_linea: 150 },
    { id: "l4", ticket_clave: CLAVE, orden: 4, tipo: "extra", sku: "INV-123", nombre: "Caja gift", cantidad: 2, precio_unit: 3, total_linea: 6 },
  ]);
  db.tables.set("gift_cards", [{ codigo_gc: "26-2244", valor: "65", nombre_comprador: "Vanesa", apellido_comprador: "Chiriboga", usado: false }]);
  for (const t of ["app_modulos", "solicitudes_cambio", "clientas_registro", "beta_pagos", "beta_cuadre_link", "beta_migo_facturas_vivo", "beta_ticket_flags", "beta_ticket_cancelados", "beta_ticket_envios", "beta_ticket_snaps", "log_acciones", "audit_log", "beta_clientes", "gift_cards_digitales", "paquetes", "beta_sku_alias", "erp_consignacion_consumo"]) {
    if (!db.tables.has(t)) db.tables.set(t, []);
  }
  const ctx = { db, now: new Date("2026-11-06T18:00:00Z"), env: {}, fetchImpl: fetch, legacyLogin: async () => ({}), token: "adm" } as unknown as Ctx;
  const h = (token: string, accion: string, p: Row = {}) => handle(accion, { token, ...p }, { ...ctx, token } as never) as Promise<Row>;
  return { db, ctx, h };
}

function vendidoMl(db: MemoryDb, now: Date) {
  return borradorConsig(db, now, { proveedor_id: "p1", familia: "ML", anio: 2026, mes: 11, quincena: 1 }).then((r) => {
    const it = ((r.fact || []) as Row[]).find((x) => x.sku === "ML-007");
    return it ? Number(it.vendido) : 0;
  });
}

describe("tk_marcar_pago_directo", () => {
  it("recepción y cosmetóloga no pueden; el ticket no cambia", async () => {
    const { db, h } = semilla();
    const antes = JSON.stringify(await db.all("tickets"));
    const rec = await h("rec", "tk_marcar_pago_directo", { clave: CLAVE, nota: "prueba" });
    const cos = await h("cos", "tk_marcar_pago_directo", { clave: CLAVE });
    assert.match(String(rec.error), /permiso|administr/i);
    assert.match(String(cos.error), /permiso|administr/i);
    assert.equal(JSON.stringify(await db.all("tickets")), antes);
    assert.equal((await db.all("audit_log")).length, 0);
    assert.equal((await db.all("beta_ticket_lineas")).length, 4);
  });

  it("el admin lo deja en $0, cerrado y sin Falta factura, y conserva líneas, gifts, cajas, paquete y consignación", async () => {
    const { db, ctx, h } = semilla();
    const vendidoAntes = await vendidoMl(db, ctx.now);
    assert.ok(vendidoAntes > 0, "el producto de consignación entra al listado antes de marcar");
    const lineas = JSON.stringify(await db.all("beta_ticket_lineas"));
    const stock = JSON.stringify(await db.all("erp_stock"));
    const movs = JSON.stringify(await db.all("erp_movimientos"));
    const gifts = JSON.stringify(await db.all("gift_cards"));
    const snaps = JSON.stringify(await db.all("beta_ticket_snaps"));
    const nWrites = db.writes.length;

    const r = await h("adm", "tk_marcar_pago_directo", { clave: CLAVE, nota: "lo pagó la dueña" });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.pago_directo, true);
    assert.equal(r.estimado, 0);

    const tablasTocadas = db.writes.slice(nWrites).map((w) => w.table);
    assert.deepEqual(tablasTocadas.filter((t) => /lineas|stock|movim|gift_cards|snaps|paquetes/.test(t)), []);
    assert.ok(tablasTocadas.includes("tickets"));
    assert.ok(tablasTocadas.includes("beta_tickets"));
    assert.ok(tablasTocadas.includes("audit_log"));
    assert.equal(JSON.stringify(await db.all("beta_ticket_lineas")), lineas);
    assert.equal(JSON.stringify(await db.all("erp_stock")), stock);
    assert.equal(JSON.stringify(await db.all("erp_movimientos")), movs);
    assert.equal(JSON.stringify(await db.all("gift_cards")), gifts);
    assert.equal(JSON.stringify(await db.all("beta_ticket_snaps")), snaps);

    const tk = (await db.all("tickets")).find((x) => x.so_num === CLAVE)!;
    assert.equal(tk.estimado, 0);
    assert.equal(tk.ml_007, 1);
    assert.equal(tk.venta_gift, "26-2244");
    assert.equal(tk.compra_pack_3, "SUNSU-53 x3 Facial de Ginseng");
    assert.match(String(tk.notas_generales), /Pago Directo EGB/);
    assert.match(String(tk.notas_generales), /Paquete convertido/);
    assert.equal((tk.orig as Row).cliente_codigo, "C-9");
    assert.equal((tk.orig as Row)["ML-007 Sun Protection"], 1);
    assert.equal((tk.orig as Row).justificacion_descuento, "Pago directo");

    const aud = (await db.all("audit_log")).find((x) => x.accion === "MARCAR_PAGO_DIRECTO");
    assert.ok(aud, "audit_log");
    assert.match(String(aud!.actor), /Emilia/);
    assert.match(String(aud!.actor), /emi/);
    assert.equal((aud!.despues as Row).nota, "lo pagó la dueña");
    assert.equal(aud!.fila_id, CLAVE);

    const det = await h("adm", "tk_get", { clave: CLAVE });
    assert.equal(det.ok, true, JSON.stringify(det.error || det));
    assert.equal(det.pago_directo, true);
    assert.equal(det.puede_quitar_pago_directo, true);
    assert.equal((det.totales as Row).total, 0);
    assert.equal(det.falta_factura, undefined);
    const chips = ((det.chips || []) as Row[]).map((c) => c.k + "|" + c.t);
    assert.ok(chips.some((c) => c === "pagodirecto|Pago directo"), chips.join(", "));
    assert.ok(chips.some((c) => c.startsWith("estado|Cerrado")), chips.join(", "));
    assert.ok(!chips.some((c) => /Falta factura/.test(c)), chips.join(", "));
    const ls = (det.lineas || []) as Row[];
    assert.deepEqual(ls.map((l) => [l.sku, l.cantidad, l.precio_unit]), [
      ["ML-007", 1, 75], ["35", 1, 65], ["SUNSU-53", 1, 150], ["INV-123", 2, 3],
    ]);
    const gcs = (det.giftcards || []) as Row[];
    assert.ok(gcs.some((g) => g.codigo === "26-2244" && g.uso === "vendida"));
    assert.equal(tk.compra_pack_3, "SUNSU-53 x3 Facial de Ginseng");
    assert.ok(ls.some((l) => l.sku === "SUNSU-53" && l.tipo === "paquete" && l.precio_unit === 150));

    const lista = await h("adm", "tk_historial", { desde: "2026-11-01", hasta: "2026-11-15", offset: 0, limit: 50 });
    const item = ((lista.items || []) as Row[]).find((x) => x.so_num === CLAVE);
    assert.ok(item, JSON.stringify((lista.items || []).map((x: Row) => x.so_num)));
    assert.equal(item!.pago_directo, true);
    assert.equal(item!.total, 0);
    assert.equal(item!.estado_doc, "cerrado");
    assert.equal((item!.led as Row).pagoDirecto, 1);
    assert.equal((item!.led as Row).faltaFactura, undefined);

    assert.equal(await vendidoMl(db, ctx.now), vendidoAntes);

    const otra = await h("adm", "tk_marcar_pago_directo", { clave: CLAVE });
    assert.equal(otra.ya, true);
    assert.equal(String((await db.all("tickets")).find((x) => x.so_num === CLAVE)!.notas_generales).split("Pago Directo EGB").length, 2);

    const q = await h("adm", "tk_marcar_pago_directo", { clave: CLAVE, quitar: true, nota: "fue un error" });
    assert.equal(q.ok, true, JSON.stringify(q));
    assert.equal(q.pago_directo, false);
    const tk2 = (await db.all("tickets")).find((x) => x.so_num === CLAVE)!;
    assert.equal(tk2.estimado, 80);
    assert.equal(tk2.notas_generales, NOTAS);
    assert.equal(tk2.ml_007, 1);
    assert.equal(tk2.venta_gift, "26-2244");
    assert.equal((tk2.orig as Row).cliente_codigo, "C-9");
    assert.equal((tk2.orig as Row).justificacion_descuento, undefined);
    assert.equal(JSON.stringify(await db.all("beta_ticket_lineas")), lineas);
    const det2 = await h("adm", "tk_get", { clave: CLAVE });
    assert.equal(det2.pago_directo, undefined);
    assert.equal(det2.puede_quitar_pago_directo, undefined);
    assert.ok(Number((det2.totales as Row).total) > 0);
    assert.equal(det2.falta_factura, true);
    const audQ = (await db.all("audit_log")).find((x) => x.accion === "QUITAR_PAGO_DIRECTO");
    assert.ok(audQ);
    assert.equal((audQ!.despues as Row).nota, "fue un error");
    assert.match(String(audQ!.actor), /Emilia/);
    assert.equal(await vendidoMl(db, ctx.now), vendidoAntes);
  });

  it("un pago directo de origen no se quita (no hay marca reversible) y no pierde el producto", async () => {
    const { db, h } = semilla();
    const antes = JSON.stringify((await db.all("tickets")).find((x) => x.so_num === "TK-SO-1952"));
    const ya = await h("adm", "tk_marcar_pago_directo", { clave: "TK-SO-1952" });
    assert.equal(ya.ya, true);
    assert.equal(ya.reversible, false);
    const q = await h("adm", "tk_marcar_pago_directo", { clave: "TK-SO-1952", quitar: true });
    assert.match(String(q.error), /ticket original/);
    assert.equal(JSON.stringify((await db.all("tickets")).find((x) => x.so_num === "TK-SO-1952")), antes);
  });

  it("un ticket con sesión de paquete no pierde el precio de las líneas al marcarlo", async () => {
    const { db, h } = semilla();
    const rows = await db.all("tickets");
    const tk = rows.find((x) => x.so_num === CLAVE)!;
    tk.paquete = "SI, 1/3 Ginseng";
    tk.compra_pack_3 = "";
    db.tables.set("tickets", rows);
    const r = await h("adm", "tk_marcar_pago_directo", { clave: CLAVE, nota: "sesión" });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.pago_directo, true);
    const det = await h("adm", "tk_get", { clave: CLAVE });
    assert.equal((det.totales as Row).total, 0);
    const facial = ((det.lineas || []) as Row[]).find((l) => l.sku === "SUNSU-53");
    assert.equal(facial && facial.precio_unit, 150);
    assert.equal(((det.lineas || []) as Row[]).find((l) => l.sku === "ML-007")!.precio_unit, 75);
  });
});

describe("pantalla Marcar pago directo", () => {
  it("el botón es solo de admin, confirma con nota y la caché sube de versión", () => {
    const tk = file("mc-tickets.js");
    const html = file("index.html");
    const sw = file("sw.js");
    assert.match(tk, /function puedeMarcarPagoDirecto\(\)/);
    assert.match(tk, /!d \|\| !d\.admin \|\| d\.soloLectura \|\| d\.ajeno/);
    assert.match(tk, /Marcar pago directo/);
    assert.match(tk, /Quitar pago directo/);
    assert.match(tk, /window\.api\("tk_marcar_pago_directo"/);
    assert.match(tk, /Nota \(opcional\)/);
    assert.match(html, /\|marcar\|/);
    const enHtml = (html.match(/window\.SUNSU_CACHE = "([^"]+)"/) || [])[1];
    const enSw = (sw.match(/const CACHE = "([^"]+)"/) || [])[1];
    assert.equal(enHtml, enSw);
    assert.equal(enSw, CACHE);
  });
});
