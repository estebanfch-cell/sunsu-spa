// DEV-151: ticket pago directo (ej. TK-SO-2331) debe quedar con Total $0.00, Saldo $0.00,
// sin caja de Pagos/cobro, comisiones en $0 y detectado aunque tickets.notas_generales tenga texto previo.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { MemoryDb } from "./db.ts";
import { handle } from "./handlers.ts";
import { esPagoDirectoMarca, type Row } from "./domain.ts";
import "./tickets_beta_api.ts";
import "./pagos_caja_api.ts";
import type { Ctx } from "./lib.ts";

const root = new URL("../../../", import.meta.url);
const file = (p: string) => readFileSync(new URL(p, root), "utf8");
const CACHE = "sunsu-2026-12-23-PAGO-DIRECTO-SALDO";
const CLAVE = "TK-SO-2331";

function semilla() {
  const db = new MemoryDb();
  db.tables.set("sesiones", [
    { token: "adm", uid: "efch", rol: "admin", name: "EFCH", exp: "2099-01-01T00:00:00.000Z" },
    { token: "rec", uid: "alejandra", rol: "recepcion", name: "Alejandra Rodriguez", exp: "2099-01-01T00:00:00.000Z" },
  ]);
  db.tables.set("usuarios", [
    { id: "efch", nombre: "EFCH", short: "EFCH", rol: "admin" },
    { id: "alejandra", nombre: "Alejandra Rodriguez", short: "Alejandra", rol: "recepcion" },
  ]);
  db.tables.set("catalogo", [
    { sku: "JN-005", producto_servicio: "PDRN Cream - Dermaline", tipo: "PRODUCTO", total_con_iva: 65, subtotal: 56.52, compra_comision: 54, activo: true },
    { sku: "JN-006", producto_servicio: "PDRN Ampoule - Dermaline", tipo: "PRODUCTO", total_con_iva: 60, subtotal: 52.17, compra_comision: 49.5, activo: true },
    { sku: "JN-008", producto_servicio: "Black Tea Time Reverse Eye Cream", tipo: "PRODUCTO", total_con_iva: 49, subtotal: 42.61, compra_comision: 39.5, activo: true },
  ]);
  db.tables.set("erp_productos", [
    { id: "p5", sku: "JN-005", nombre: "PDRN Cream - Dermaline", costo_promedio: 30, activo: true },
    { id: "p6", sku: "JN-006", nombre: "PDRN Ampoule - Dermaline", costo_promedio: 30, activo: true },
    { id: "p8", sku: "JN-008", nombre: "Black Tea Time Reverse Eye Cream", costo_promedio: 30, activo: true },
  ]);
  db.tables.set("tickets", [{
    id: 646672, so_num: CLAVE, beta_num: "TK-20261223-2071", timestamp: "2026-12-23T11:01:11Z",
    nombre: "Emilia", apellido: "Gallegos", id_3: "1713922092",
    estimado: 173.995, atendido_por: "Alejandra Rodriguez", fac_7: null,
    notas_generales: "Productos para retirar Srta Belén Gomez De La Torre",
    orig: { beta: true, so_num: CLAVE, cliente_codigo: "C-00260", "JN-005": 1, "JN-006": 1, "JN-008": 1 },
  }]);
  db.tables.set("beta_tickets", [{
    clave: CLAVE, lineas_beta: true, subtotal: 151.3, iva: 22.7, total: 174,
    datos: { notas: "Pago Directo EGB" }, historial: [],
  }]);
  db.tables.set("beta_ticket_lineas", [
    { id: "l1", ticket_clave: CLAVE, orden: 1, tipo: "producto", sku: "JN-005", nombre: "PDRN Cream - Dermaline", cantidad: 1, precio_unit: 65, total_linea: 65, comision: 0.76 },
    { id: "l2", ticket_clave: CLAVE, orden: 2, tipo: "producto", sku: "JN-006", nombre: "PDRN Ampoule - Dermaline", cantidad: 1, precio_unit: 60, total_linea: 60, comision: 0.8 },
    { id: "l3", ticket_clave: CLAVE, orden: 3, tipo: "producto", sku: "JN-008", nombre: "Black Tea Time Reverse Eye Cream", cantidad: 1, precio_unit: 49, total_linea: 49, comision: 0.93 },
  ]);
  for (const t of [
    "app_modulos", "solicitudes_cambio", "clientas_registro", "clientas_antiguas", "beta_pagos",
    "beta_cuadre_link", "beta_migo_facturas_vivo", "beta_migo_facturas", "beta_ticket_flags",
    "beta_ticket_cancelados", "beta_ticket_envios", "beta_ticket_snaps", "log_acciones",
    "audit_log", "beta_clientes", "gift_cards", "gift_cards_digitales", "paquetes",
    "beta_sku_alias", "cosmetologas", "promociones", "beta_caja_movimientos",
  ]) {
    if (!db.tables.has(t)) db.tables.set(t, []);
  }
  const ctx = { db, now: new Date("2026-12-23T22:45:00Z"), env: {}, fetchImpl: fetch, legacyLogin: async () => ({}), token: "adm" } as unknown as Ctx;
  const h = (token: string, accion: string, p: Row = {}) => handle(accion, { token, ...p }, { ...ctx, token } as never) as Promise<Row>;
  return { db, ctx, h };
}

describe("DEV-151 · pago directo con saldo $0", () => {
  it("esPagoDirectoMarca detecta datos.notas aunque tickets.notas_generales tenga texto previo", () => {
    assert.equal(
      esPagoDirectoMarca(
        { notas_generales: "Productos para retirar Srta Belén Gomez De La Torre" },
        { datos: { notas: "Pago Directo EGB" } },
      ),
      true,
    );
    assert.equal(
      esPagoDirectoMarca(
        { orig: { justificacion_descuento: "Promo vieja" } },
        { datos: { justificacion_descuento: "Pago directo" } },
      ),
      true,
    );
  });

  it("tk_get devuelve pago_directo=true, total $0, pagos.saldo $0, sin falta_factura y líneas intactas", async () => {
    const { h } = semilla();
    const det = await h("adm", "tk_get", { clave: CLAVE });
    assert.equal(det.ok, true);
    assert.equal(det.pago_directo, true);
    assert.equal(det.falta_factura, undefined);
    assert.equal((det.totales as Row).total, 0);
    assert.equal((det.totales as Row).subtotal, 0);
    assert.equal((det.totales as Row).iva, 0);
    assert.equal((det.pagos as Row).saldo, 0);
    assert.equal((det.pagos as Row).total, 0);
    assert.equal((det.pagos as Row).cobrado, true);
    assert.deepEqual(det.pagosFaltan, []);
    assert.equal((det.lineas as Row[]).length, 3);
    assert.ok((det.chips as Row[]).some((c) => c.k === "pagodirecto"));
  });

  it("pg_ticket devuelve saldo 0 y pago_directo=true (incluso si llega total=174); pg_registrar rechaza cobro", async () => {
    const { h } = semilla();
    const pg = await h("adm", "pg_ticket", { clave: CLAVE, total: 174 });
    assert.equal(pg.ok, true);
    assert.equal(pg.pago_directo, true);
    assert.equal(pg.saldo, 0);
    assert.equal(pg.total, 0);

    const reg = await h("adm", "pg_registrar", { clave: CLAVE, metodo: "efectivo", monto: 174, total: 174 });
    assert.match(String(reg.error), /pago directo/i);
  });

  it("tk_guardar al cambiar notas a Pago Directo EGB deja beta_tickets.total=0 y comisiones=0 sin borrar líneas", async () => {
    const { db, h } = semilla();
    // Partir sin marca en beta_tickets.datos (antes de editar a pago directo)
    db.tables.set("beta_tickets", [{
      clave: CLAVE, lineas_beta: true, subtotal: 151.3, iva: 22.7, total: 174,
      datos: {}, historial: [],
    }]);
    const g = await h("adm", "tk_guardar", { clave: CLAVE, datos: { notas: "Pago Directo EGB" } });
    assert.equal(g.ok, true, JSON.stringify(g));
    assert.equal(g.total, 0);

    const cab = (await db.all("beta_tickets")).find((c) => c.clave === CLAVE)!;
    assert.equal(cab.total, 0);
    assert.equal(cab.subtotal, 0);
    assert.equal(cab.iva, 0);
    const lins = (await db.all("beta_ticket_lineas")).filter((l) => l.ticket_clave === CLAVE);
    assert.equal(lins.length, 3);
    assert.ok(lins.every((l) => Number(l.comision) === 0), "todas las comisiones en $0");
    assert.equal(lins.reduce((a, l) => a + Number(l.total_linea), 0), 174, "valor referencial de líneas intacto");
  });

  it("frontend oculta caja de pagos y muestra Pago directo con Saldo $0.00; caché sincronizada", () => {
    const tk = file("mc-tickets.js");
    const cj = file("mc-caja.js");
    const sw = file("sw.js");
    const html = file("index.html");
    assert.ok(tk.includes("Valor líneas (ref.)"));
    assert.ok(tk.includes("if (hp && K.d && (K.d.pago_directo === true"));
    assert.ok(cj.includes("if (r.pago_directo === true)"));
    assert.match(sw, new RegExp('CACHE = "' + CACHE + '"'));
    assert.match(html, new RegExp('SUNSU_CACHE = "' + CACHE + '"'));
  });
});
