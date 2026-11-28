// TK2033 (Emilia 28/11): «Pagado» no suma dos veces el mismo cobro (Migo / sistema anterior + beta_pagos).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { MemoryDb } from "./db.ts";
import { handle } from "./handlers.ts";
import "./tickets_lista_api.ts";
import "./tickets_beta_api.ts";
import "./pagos_caja_api.ts";
import "./tk_ligar_factura_api.ts";
import { estadoCobro, montoMigoDelTicket, pagosLegadoSinDuplicar, sisEfectivo } from "./pagos_caja.ts";
import type { Row } from "./domain.ts";
import type { Ctx } from "./lib.ts";

const root = new URL("../../../", import.meta.url);
const file = (p: string) => readFileSync(new URL(p, root), "utf8");

describe("TK2033: pagado no se duplica", () => {
  it("sisEfectivo: Migo/sistema solo queda lo que beta_pagos no cubre", () => {
    assert.equal(sisEfectivo(34.88, 0), 34.88);
    assert.equal(sisEfectivo(0, 34.88), 0);
    assert.equal(sisEfectivo(34.88, 34.88), 0);
    assert.equal(sisEfectivo(75, 80), 0);
    assert.equal(sisEfectivo(171.5, 100), 71.5);
    assert.equal(sisEfectivo(15, 15.00), 0);
  });

  it("estadoCobro: con factura Migo y el mismo pago en beta, pagado es una sola vez y el saldo es 0", () => {
    const a = estadoCobro({ cobrado: true, cobradoMonto: 34.88, totalLineas: 34.88, pagadoBeta: 34.88 });
    assert.equal(a.pagado, 34.88);
    assert.equal(a.pagadoSis, 34.88);
    assert.equal(a.pagadoSisEfectivo, 0);
    assert.equal(a.saldo, 0);
    const b = estadoCobro({ cobrado: true, cobradoMonto: 75, totalLineas: 75, pagadoBeta: 80 });
    assert.equal(b.pagado, 80);
    assert.equal(b.saldo, 0);
    const c = estadoCobro({ cobrado: true, cobradoMonto: 171.5, totalLineas: 171.5, pagadoBeta: 100 });
    assert.equal(c.pagado, 171.5);
    assert.equal(c.pagadoSisEfectivo, 71.5);
    assert.equal(c.saldo, 0);
    const solo = estadoCobro({ cobrado: true, cobradoMonto: 129.99, totalLineas: 130, pagadoBeta: 0 });
    assert.equal(solo.pagado, 129.99);
    assert.equal(solo.saldo, 0);
  });

  it("montoMigoDelTicket: en factura compartida no se atribuye el total de la factura a un solo ticket", () => {
    assert.equal(montoMigoDelTicket(332.35, 166.18), 166.18);
    assert.equal(montoMigoDelTicket(34.88, 34.88), 34.88);
    assert.equal(montoMigoDelTicket(80, 75), 75);  // no es compartida, pero no inflamos el estimado
    assert.equal(montoMigoDelTicket(0, 50), 0);
  });

  it("pagosLegadoSinDuplicar: quita la fila de Migo ya registrada en beta_pagos; deja la forma que falta", () => {
    const migo = [
      { metodo: "efectivo", monto: 100, fuente: "migo" },
      { metodo: "tarjeta", monto: 71.5, ref: "950", fuente: "migo" },
    ];
    assert.deepEqual(pagosLegadoSinDuplicar(migo, []), migo);
    assert.equal(pagosLegadoSinDuplicar(migo, [{ metodo: "efectivo", monto: 100 }, { metodo: "tarjeta", monto: 71.5, ref: "950" }]).length, 0);
    const resto = pagosLegadoSinDuplicar(migo, [{ metodo: "efectivo", monto: 100 }]);
    assert.equal(resto.length, 1);
    assert.equal(resto[0].metodo, "tarjeta");
    // misma ref aunque el monto se redondee, o «no_registrado» del mismo monto
    assert.equal(pagosLegadoSinDuplicar([{ metodo: "no_registrado", monto: 34.88 }], [{ metodo: "tarjeta", monto: 34.88, ref: "002880" }]).length, 0);
    assert.equal(pagosLegadoSinDuplicar([{ metodo: "tarjeta", monto: 34.88, ref: "002880" }], [{ metodo: "tarjeta", monto: 34.88, ref: "2880" }]).length, 0);
  });

  it("tk_get y pg_ticket de un canje con diferencia (2033): pagado $34.88, sin fila legado duplicada, saldo 0", async () => {
    const db = new MemoryDb();
    db.tables.set("sesiones", [{ token: "adm", uid: "admin", rol: "admin", name: "Emilia", exp: "2099-01-01T00:00:00.000Z" }]);
    db.tables.set("usuarios", [{ id: "admin", nombre: "Emilia", short: "Emilia", rol: "admin" }]);
    db.tables.set("catalogo", [{ sku: "SUNSU-40", producto_servicio: "FACIAL RESET 3X1", tipo: "FACIAL", total_con_iva: 65, subtotal: 56.52, activo: true }]);
    db.tables.set("tickets", [
      { id: 700001, so_num: "TK-SO-2033", timestamp: "2026-11-27T23:50:00Z", nombre: "Ana Sofia", apellido: "Taco", estimado: 34.88, fac: true, fac_7: "3048", atendido_por: "Evelyn Pilco", orig: {} },
    ]);
    db.tables.set("beta_tickets", [{
      clave: "TK-SO-2033", lineas_beta: true, subtotal: 30.33, iva: 4.55, total: 34.88,
      datos: { factura: "001-001-000003048", forma_pago: "tarjeta", pago_migo: { factura: "001-001-000003048", total: 34.88, forma: "tarjeta", fuente: "migo" } },
    }]);
    db.tables.set("beta_ticket_lineas", [
      { id: "l1", ticket_clave: "TK-SO-2033", orden: 1, tipo: "facial", sku: "40", nombre: "Canje paquete PACK-183", cantidad: 1, precio_unit: 0, total_linea: 0 },
      { id: "l2", ticket_clave: "TK-SO-2033", orden: 2, tipo: "servicio", sku: "40", nombre: "Diferencia por mejora de paquete", cantidad: 1, precio_unit: 34.88, total_linea: 34.88, comision: 0 },
    ]);
    db.tables.set("beta_pagos", [
      { id: "p1", ticket_clave: "TK-SO-2033", metodo: "tarjeta", monto: 34.88, ref: "002880", anulado: false },
    ]);
    for (const t of ["beta_cuadre_link", "beta_ticket_flags", "beta_migo_facturas_vivo", "beta_migo_borradores", "log_acciones", "app_modulos", "beta_sku_alias", "gift_cards", "gift_cards_digitales", "paquetes", "catalogo"]) if (!db.tables.has(t)) db.tables.set(t, []);
    const ctx = { db, now: new Date("2026-11-28T14:00:00-05:00"), env: {}, fetchImpl: fetch, legacyLogin: async () => ({}), token: "adm" } as unknown as Ctx;
    const h = (a: string, p: Row = {}) => handle(a, { token: "adm", ...p }, ctx as never) as Promise<Row>;
    const d = await h("tk_get", { clave: "TK-SO-2033" });
    assert.equal(d.ok, true, String(d.error));
    const pg = d.pagos as Row;
    assert.equal(pg.pagado, 34.88, JSON.stringify(pg));
    assert.equal(pg.saldo, 0);
    assert.equal(pg.pagadoBeta, 34.88);
    assert.equal(((pg.pagosLegado || []) as Row[]).length, 0);
    const caja = await h("pg_ticket", { clave: "TK-SO-2033", total: 34.88 });
    assert.equal(caja.ok, true, String(caja.error));
    assert.equal(caja.pagado, 34.88);
    assert.equal(caja.pagadoBeta, 34.88);
    assert.equal(caja.legado, 0);
    assert.equal(((caja.pagosLegado || []) as Row[]).length, 0);
    assert.equal(caja.saldo, 0);
  });

  it("pg_ticket: factura Migo compartida (332.35) no pone $332.35 de pagado en un ticket de $166.18 ya cubierto en beta", async () => {
    const db = new MemoryDb();
    db.tables.set("sesiones", [{ token: "adm", uid: "admin", rol: "admin", name: "Emilia", exp: "2099-01-01T00:00:00.000Z" }]);
    db.tables.set("usuarios", [{ id: "admin", nombre: "Emilia", rol: "admin" }]);
    db.tables.set("tickets", [
      { id: 646265, so_num: "TK-SO-1974", timestamp: "2026-11-23T17:59:51Z", nombre: "Joaquin", apellido: "Regalado", estimado: 166.18, orig: {} },
    ]);
    db.tables.set("beta_tickets", [{
      clave: "TK-SO-1974", lineas_beta: true, total: 166.18,
      datos: { factura: "001-001-000003007", pago_migo: { factura: "001-001-000003007", total: 332.35, forma: "tarjeta" } },
    }]);
    db.tables.set("beta_pagos", [{ id: "p", ticket_clave: "TK-SO-1974", metodo: "tarjeta", monto: 166.18, ref: "2564" }]);
    for (const t of ["beta_cuadre_link", "beta_ticket_lineas", "beta_migo_facturas_vivo", "beta_caja_movimientos", "log_acciones"]) db.tables.set(t, []);
    const h = (a: string, p: Row = {}) => handle(a, { token: "adm", ...p }, { db, now: new Date("2026-11-28T14:00:00-05:00"), env: {}, fetchImpl: fetch, legacyLogin: async () => ({}), token: "adm" } as never) as Promise<Row>;
    const caja = await h("pg_ticket", { clave: "TK-SO-1974", total: 166.18 });
    assert.equal(caja.ok, true, String(caja.error));
    assert.equal(caja.pagado, 166.18, JSON.stringify(caja));
    assert.equal(caja.legado, 0);
    assert.equal(caja.saldo, 0);
    const d = await h("tk_get", { clave: "TK-SO-1974" });
    assert.equal((d.pagos as Row).pagado, 166.18, JSON.stringify(d.pagos));
  });

  it("la pantalla no suma legado + beta y, si beta ya cubre, la factura Migo se muestra asociada sin un segundo monto", () => {
    const js = file("mc-tickets.js");
    const caja = file("mc-caja.js");
    assert.match(js, /Pagado del resumen: si hay pagos reales/);
    assert.match(js, /Jamás la suma de ambos/);
    assert.match(caja, /Factura Migo .+ asociada/);
    assert.match(caja, /pagosLegadoSinDuplicar|Number\(r\.legado\) > 0\.009/);
  });
});
