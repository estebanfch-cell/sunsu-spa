// DEV-100 (Emilia 15/12): una factura Migo emitida SIN cobro se puede asociar al ticket (Factura OK, Falta factura se limpia),
// pero el ticket sigue «Por cobrar»: sin pago, sin efectivo en caja chica. Cuando llega el cobro, camino normal, una sola vez.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MemoryDb } from "./db.ts";
import { handle } from "./handlers.ts";
import "./tickets_lista_api.ts";
import "./migo_cuadre_api.ts";
import "./tk_ligar_factura_api.ts";
import "./tk_quitar_factura_api.ts";
import "./tickets_beta_api.ts";
import "./pagos_caja_api.ts";
import { facturaSinCobro } from "./migo_cuadre.ts";
import { estaCobrado, estaPagado, hayFactura } from "./tickets_beta_api.ts";
import type { Row } from "./domain.ts";
import type { Ctx } from "./lib.ts";

const FAC = "001-001-000003169";
const FAC_PAG = "001-001-000003172";

function semilla() {
  const db = new MemoryDb();
  db.tables.set("sesiones", [
    { token: "adm", uid: "admin", rol: "admin", name: "Emilia", exp: "2099-01-01T00:00:00.000Z" },
    { token: "rec", uid: "alejandra", rol: "recepcion", name: "Alejandra Rodriguez", short: "Alejandra", exp: "2099-01-01T00:00:00.000Z" },
  ]);
  db.tables.set("usuarios", [
    { id: "admin", nombre: "Emilia", short: "Emilia", rol: "admin" },
    { id: "alejandra", nombre: "Alejandra Rodriguez", short: "Alejandra", rol: "recepcion" },
  ]);
  db.tables.set("catalogo", [{ sku: "SUNSU-35", producto_servicio: "GIFT CARD", tipo: "GIFT", total_con_iva: 34.5, subtotal: 30, activo: true }]);
  db.tables.set("tickets", [
    { id: 900001, so_num: "TK-SO-2203", beta_num: "TK-20261215-9001", timestamp: "2026-12-15T14:30:43Z", nombre: "Playtime", apellido: "", estimado: 448.5, atendido_por: "Emilia", orig: {} },
    { id: 900002, so_num: "TK-SO-2204", beta_num: "TK-20261215-9002", timestamp: "2026-12-15T15:00:00Z", nombre: "Geomar", apellido: "Leon", estimado: 95, atendido_por: "Emilia", orig: {} },
  ]);
  db.tables.set("beta_tickets", [
    { clave: "TK-SO-2203", lineas_beta: false, datos: {}, historial: [] },
    { clave: "TK-SO-2204", lineas_beta: false, datos: {}, historial: [] },
  ]);
  db.tables.set("beta_migo_facturas_vivo", [
    { factura: FAC, seq: 3169, fecha: "2026-12-15", cliente: "PLAYTIME CIA. LTDA.", total: 448.5, subtotal: 390, forma: null, formas_pago: null,
      lineas: [{ sku: "SUNSU-35", codigo: "SUNSU-35", producto: "GIFT CARD PLAYTIME", cantidad: 13, precio_unit: 30, total: 448.5 }] },
    { factura: FAC_PAG, seq: 3172, fecha: "2026-12-15", cliente: "GEOMAR LEON", total: 95, subtotal: 82.6, forma: "tarjeta", formas_pago: [{ forma: "tarjeta", valor: 95 }],
      lineas: [{ sku: "SUNSU-01", codigo: "SUNSU-01", producto: "FACIAL", cantidad: 1, total: 95 }] },
  ]);
  db.tables.set("beta_migo_borradores", [
    { factura: FAC, fecha: "2026-12-15", cliente: "PLAYTIME CIA. LTDA.", total: 448.5, forma: "", estado: "pendiente", datos: {} },
    { factura: FAC_PAG, fecha: "2026-12-15", cliente: "GEOMAR LEON", total: 95, forma: "tarjeta", estado: "pendiente", datos: {} },
  ]);
  for (const t of ["beta_cuadre_link", "beta_ticket_flags", "beta_ticket_cancelados", "beta_ticket_lineas", "beta_ticket_snaps", "beta_ticket_envios", "beta_pagos",
    "log_acciones", "app_modulos", "beta_migo_importes", "beta_sku_alias", "beta_clientes", "clientas_registro", "beta_caja_movimientos"]) if (!db.tables.has(t)) db.tables.set(t, []);
  const ctx = { db, now: new Date("2026-12-15T18:00:00-05:00"), env: {}, fetchImpl: fetch, legacyLogin: async () => ({}), token: "rec" } as unknown as Ctx;
  const h = (tok: string, a: string, p: Row = {}) => handle(a, { token: tok, ...p }, { ...ctx, token: tok } as never) as Promise<Row>;
  return { db, h };
}
const datosDe = (db: MemoryDb, clave: string) => ((db.tables.get("beta_tickets") || []).find((c) => c.clave === clave)?.datos || {}) as Row;
const cab = (db: MemoryDb, clave: string) => (db.tables.get("beta_tickets") || []).find((c) => c.clave === clave) as Row;
const tk = (db: MemoryDb, so: string) => (db.tables.get("tickets") || []).find((t) => t.so_num === so) as Row;

describe("DEV-100 factura emitida sin cobro", () => {
  it("facturaSinCobro: sin forma ni valores = pendiente; con forma o con formas_pago = cobrada", () => {
    assert.equal(facturaSinCobro({ forma: "", formas_pago: [] }), true);
    assert.equal(facturaSinCobro({ forma: null, formas_pago: null }), true);
    assert.equal(facturaSinCobro({ forma: "tarjeta" }), false);
    assert.equal(facturaSinCobro({ forma: "", formas_pago: [{ forma: "efectivo", valor: 10 }] }), false);
    assert.equal(facturaSinCobro(undefined), false);
  });

  it("asociar a mano una factura sin cobro: Factura OK, pero el ticket sigue Por cobrar (sin pago, sin caja)", async () => {
    const { db, h } = semilla();
    const r = await h("rec", "tk_factura_ligar", { clave: "TK-SO-2203", factura: "3169", confirmar: true });
    assert.equal(r.ok, true, String(r.error));
    const d = datosDe(db, "TK-SO-2203");
    assert.equal(d.factura, FAC);
    assert.equal(d.factura_sin_cobro, true);
    assert.equal(d.pago_migo, undefined, "sin cobro no hay pago_migo");
    assert.equal((db.tables.get("beta_pagos") || []).length, 0);
    assert.equal((db.tables.get("beta_caja_movimientos") || []).length, 0);
    // lectores
    const row = tk(db, "TK-SO-2203");
    assert.equal(hayFactura(row.fac_7, d.factura, undefined), true, "Factura OK");
    assert.equal(estaCobrado(row, d.factura, undefined, cab(db, "TK-SO-2203")), false);
    assert.equal(estaPagado(row, { factura: d.factura, linkFac: FAC, pagadoBeta: 0, total: 448.5, cab: cab(db, "TK-SO-2203") }), false);
    const g = await h("rec", "tk_get", { clave: "TK-SO-2203" });
    const leds = ((g.ticket as Row).leds as Row[]) || [];
    assert.match(String(leds.find((x) => x.k === "fac")?.t), /Facturado/);
    assert.equal(leds.find((x) => x.k === "cob")?.t, "Por cobrar");
    const chips = ((g.chips as Row[]) || []);
    assert.equal(chips.find((x) => x.k === "cobro")?.t, "Por cobrar");
    assert.equal(chips.find((x) => x.k === "fac")?.t, "Facturado");
    assert.equal(chips.find((x) => x.k === "estado")?.t, "Abierto");
    const pg = await h("rec", "pg_ticket", { clave: "TK-SO-2203", total: 448.5 });
    assert.equal(pg.ok, true, String(pg.error));
    assert.equal(Number(pg.saldo), 448.5);
    assert.equal(pg.factura_migo, undefined);
    const hist = await h("rec", "tk_historial", { desde: "2026-12-15", hasta: "2026-12-15" });
    const it = ((hist.items as Row[]) || []).find((x) => x.so === "TK-SO-2203" || x.clave === "TK-SO-2203" || x.so_num === "TK-SO-2203");
    if (it) {
      assert.notEqual(it.cob, true);
      assert.equal((it.led as Row | undefined)?.pagoMigo, undefined);
      assert.ok((it.led as Row | undefined)?.factura, "la lista muestra la factura");
    }
  });

  it("cuando llega el cobro (efectivo): camino normal, el ticket queda pagado y el efectivo entra a caja UNA vez", async () => {
    const { db, h } = semilla();
    await h("rec", "tk_factura_ligar", { clave: "TK-SO-2203", factura: "3169", confirmar: true });
    // apertura de caja (admin) y primer resumen: la factura sin cobro no mete efectivo
    const ap = await h("adm", "cj_iniciar", { monto: 100, detalle: "apertura" });
    assert.equal(ap.error, undefined, String(ap.error));
    await h("adm", "cj_resumen", {});
    const movs0 = (db.tables.get("beta_caja_movimientos") || []).filter((m) => String(m.ref || "").startsWith("MIGO:"));
    assert.equal(movs0.length, 0);
    // Migo trae el cobro (misma factura, ahora en Cobros Realizados)
    const imp = await h("adm", "migo_importar", { fuente: "xls", facturas: [
      { factura: FAC, fecha: "2026-12-15", cliente: "PLAYTIME CIA. LTDA.", total: 448.5, subtotal: 390, forma: "efectivo", formas_pago: [{ forma: "efectivo", valor: 448.5 }],
        lineas: [{ sku: "SUNSU-35", codigo: "SUNSU-35", producto: "GIFT CARD PLAYTIME", cantidad: 13, precio_unit: 30, total: 448.5 }] },
    ] });
    assert.equal(imp.ok, true, String(imp.error));
    const d = datosDe(db, "TK-SO-2203");
    assert.equal(d.factura_sin_cobro, undefined, "la marca se quita al llegar el cobro");
    assert.equal((d.pago_migo as Row).forma, "efectivo");
    assert.equal(estaCobrado(tk(db, "TK-SO-2203"), d.factura, undefined, cab(db, "TK-SO-2203")), true);
    const g = await h("rec", "tk_get", { clave: "TK-SO-2203" });
    const chips = ((g.chips as Row[]) || []);
    assert.equal(chips.find((x) => x.k === "cobro")?.t, "Pagado");
    assert.equal(chips.find((x) => x.k === "fac")?.t, "Facturado");
    const pg = await h("rec", "pg_ticket", { clave: "TK-SO-2203", total: 448.5 });
    assert.equal(Number(pg.saldo), 0);
    // efectivo en caja chica: una sola vez, aunque se recalcule varias veces
    await h("adm", "cj_resumen", {});
    await h("adm", "cj_resumen", {});
    const movs = (db.tables.get("beta_caja_movimientos") || []).filter((m) => String(m.ref || "").startsWith("MIGO:") && m.anulado !== true);
    assert.equal(movs.length, 1);
    assert.equal(Number(movs[0].entrada), 448.5);
  });

  it("factura YA cobrada: se comporta como siempre (pago_migo, cobrado, sin marca)", async () => {
    const { db, h } = semilla();
    const r = await h("rec", "tk_factura_ligar", { clave: "TK-SO-2204", factura: "3172", confirmar: true });
    assert.equal(r.ok, true, String(r.error));
    const d = datosDe(db, "TK-SO-2204");
    assert.equal(d.factura, FAC_PAG);
    assert.equal(d.factura_sin_cobro, undefined);
    assert.equal((d.pago_migo as Row).forma, "tarjeta");
    assert.equal(estaCobrado(tk(db, "TK-SO-2204"), d.factura, undefined, cab(db, "TK-SO-2204")), true);
  });

  it("auto-match (import horario) con una factura sin cobro: ticket facturado, sigue por cobrar, y al llegar el cobro queda pagado", async () => {
    const { db, h } = semilla();
    db.tables.set("beta_migo_facturas_vivo", []); // sin la 3172 de la misma clienta: el cruce no es ambiguo
    db.tables.set("beta_migo_borradores", []);
    const fila = { factura: "001-001-000003180", fecha: "2026-12-15", cliente: "GEOMAR LEON", total: 95, subtotal: 82.6, forma: "", formas_pago: [], pendiente_pago: true,
      lineas: [{ sku: "SUNSU-01", codigo: "SUNSU-01", producto: "FACIAL", cantidad: 1, total: 95 }] };
    const r1 = await h("adm", "migo_importar", { fuente: "xls", facturas: [fila] });
    assert.equal(r1.ok, true, String(r1.error));
    const d = datosDe(db, "TK-SO-2204");
    assert.equal(d.factura, "001-001-000003180", "el cruce automático liga la factura");
    assert.equal(d.factura_sin_cobro, true);
    assert.equal(d.pago_migo, undefined);
    assert.equal(estaCobrado(tk(db, "TK-SO-2204"), d.factura, undefined, cab(db, "TK-SO-2204")), false);
    assert.equal((db.tables.get("beta_pagos") || []).length, 0);
    const r2 = await h("adm", "migo_importar", { fuente: "xls", facturas: [{ ...fila, forma: "transferencia", formas_pago: [{ forma: "transferencia", valor: 95 }], pendiente_pago: undefined }] });
    assert.equal(r2.ok, true, String(r2.error));
    const d2 = datosDe(db, "TK-SO-2204");
    assert.equal(d2.factura_sin_cobro, undefined);
    assert.equal((d2.pago_migo as Row).forma, "transferencia");
    assert.equal(estaCobrado(tk(db, "TK-SO-2204"), d2.factura, undefined, cab(db, "TK-SO-2204")), true);
  });

  it("aprobar el borrador de una factura sin cobro crea el ticket facturado pero SIN cobrar (cob=false, sin forma)", async () => {
    const { db, h } = semilla();
    db.tables.set("tickets", []);
    db.tables.set("beta_tickets", []);
    const r = await h("adm", "migo_borrador_aprobar", { factura: FAC, cosmetologa: "Emilia" });
    assert.equal(r.ok, true, String(r.error));
    const row = (db.tables.get("tickets") || []).find((x) => Number(x.id) === Number(r.id)) as Row;
    assert.ok(row, "ticket creado");
    assert.notEqual(row.cob, true);
    assert.ok(!row.fac_7);
    assert.ok(!row.comp);
    const d = datosDe(db, String(r.so_num || ""));
    assert.equal(d.factura, FAC);
    assert.equal(d.factura_sin_cobro, true);
    assert.equal(estaCobrado(row, d.factura, undefined, cab(db, String(r.so_num || ""))), false);
  });

  it("quitar la factura de un ticket sin cobro limpia la marca", async () => {
    const { db, h } = semilla();
    await h("rec", "tk_factura_ligar", { clave: "TK-SO-2203", factura: "3169", confirmar: true });
    const q = await h("adm", "tk_factura_quitar", { clave: "TK-SO-2203", factura: FAC, confirmar: true, motivo: "prueba" });
    assert.equal(q.ok, true, String(q.error));
    const d = datosDe(db, "TK-SO-2203");
    assert.equal(d.factura, undefined);
    assert.equal(d.factura_sin_cobro, undefined);
  });
});
