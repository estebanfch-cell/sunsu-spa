import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MemoryDb } from "./db.ts";
import { handle } from "./handlers.ts";
import "./tickets_beta_api.ts";
import "./pagos_caja_api.ts";
import { facturasDelTicket } from "./pagos_caja_api.ts";
import type { Row } from "./domain.ts";

// DEV-158: el efectivo de Migo 3263 ($60) entró a la caja el 23/12 y el 24/12 se registró otra vez como
// «Ticket TK-SO-2347 · María Azucena Romero» $60. La factura es mixta (efectivo $60 + tarjeta $65) y está
// compartida con TK-SO-2348, así que el cruce quedó en «diferencia» y pago_migo todavía no estaba escrito.
function semilla(now = "2026-12-24T16:58:10Z") {
  const db = new MemoryDb();
  db.tables.set("sesiones", [
    { token: "adm", uid: "admin", rol: "admin", name: "Emilia", exp: "2099-01-01T00:00:00.000Z" },
    { token: "rec", uid: "u-ale", rol: "recepcion", name: "Alejandra Rodriguez", exp: "2099-01-01T00:00:00.000Z" },
  ]);
  db.tables.set("usuarios", [{ id: "admin", nombre: "Emilia", rol: "admin" }, { id: "u-ale", nombre: "Alejandra Rodriguez", rol: "recepcion" }]);
  db.tables.set("tickets", [
    { id: 646688, so_num: "TK-SO-2347", beta_num: "TK-20261223-2087", timestamp: "2026-12-23T16:17:13+00:00", nombre: "María Azucena", apellido: "Romero", atendido_por: "Daniela Mora", estimado: 110, origin: "beta" },
  ]);
  db.tables.set("caja_chica", [{ sheet_row: 1, fecha_hora: "13/11/2026 15:34", tipo: "💸 DESCARGA", saldo: 236.57 }]);
  for (const t of ["beta_pagos", "beta_caja_movimientos", "beta_caja_cierres", "log_acciones", "app_archivos", "beta_tickets", "beta_cuadre_link"]) db.tables.set(t, []);
  db.tables.set("beta_migo_facturas_vivo", [
    { factura: "001-001-000003263", fecha: "2026-12-23", cliente: "Azucena Romero", total: 125, forma: "mixto", formas_pago: [{ forma: "efectivo", valor: 60 }, { forma: "tarjeta", valor: 65 }] },
  ]);
  const h = (a: string, tok: string, p: Row = {}) => handle(a, { token: tok, ...p }, { db, now: new Date(now), env: {}, fetchImpl: fetch, legacyLogin: async () => ({}), token: tok } as never) as Promise<Row>;
  return { db, h };
}
const efectivo = (db: MemoryDb) => db.tables.get("beta_caja_movimientos")!.filter((m) => m.tipo === "efectivo_ticket" && m.anulado !== true);

describe("DEV-158 · efectivo de ticket + efectivo factura Migo no se cuenta dos veces", () => {
  it("facturasDelTicket: pago_migo, datos.factura y cruce en cualquier estado", () => {
    const cabs = [{ clave: "TK-SO-2347", datos: { factura: "001-001-000003263" } }];
    assert.deepEqual([...facturasDelTicket("TK-SO-2347", 646688, cabs, [], [])], ["MIGO:000003263"]);
    const links = [{ ticket_id: 646688, factura: "001-001-000003263", estado: "diferencia" }];
    assert.deepEqual([...facturasDelTicket("TK-SO-2347", 646688, [], links, [])], ["MIGO:000003263"]);
    assert.equal(facturasDelTicket("TK-SO-9999", 1, cabs, links, []).size, 0);
  });

  it("Migo ya metió el efectivo y luego se cobra en efectivo el ticket con factura asociada a mano (cruce diferencia, sin pago_migo)", async () => {
    const { db, h } = semilla();
    await h("cj_iniciar", "adm", { desdeHoja: true });
    assert.equal((await h("cj_resumen", "rec", {})).saldo, 296.57); // 236.57 + 60 de Migo 3263
    // Alejandra asoció la 3263 a mano: datos.factura sí, pago_migo todavía no; cruce «diferencia».
    db.tables.get("beta_tickets")!.push({ clave: "TK-SO-2347", datos: { factura: "001-001-000003263", forma_pago: "mixto", factura_ligar: { nueva: "001-001-000003263" } } });
    db.tables.get("beta_cuadre_link")!.push({ ticket_id: 646688, factura: "001-001-000003263", estado: "diferencia", total_factura: 125, total_tickets: 110 });
    const pg = await h("pg_registrar", "rec", { clave: "TK-SO-2347", total: 110, metodo: "efectivo", monto: 60 });
    assert.equal(pg.ok, true, JSON.stringify(pg));
    assert.equal(efectivo(db).length, 1, JSON.stringify(efectivo(db)));
    assert.equal(efectivo(db)[0].ref, "MIGO:000003263");
    assert.equal((await h("cj_resumen", "rec", {})).saldo, 296.57);
    // el pago queda registrado en el ticket, solo que sin segundo movimiento de caja
    const pago = db.tables.get("beta_pagos")!.find((p) => p.ticket_clave === "TK-SO-2347")!;
    assert.equal(pago.caja_mov_id ?? null, null);
  });

  it("al revés: el ticket cobró en efectivo primero y la factura mixta llega después → no entra otra vez por Migo", async () => {
    const { db, h } = semilla();
    db.tables.set("beta_migo_facturas_vivo", []);
    await h("cj_iniciar", "adm", { desdeHoja: true });
    db.tables.get("beta_tickets")!.push({ clave: "TK-SO-2347", datos: { factura: "001-001-000003263", forma_pago: "mixto" } });
    const pg = await h("pg_registrar", "rec", { clave: "TK-SO-2347", total: 110, metodo: "efectivo", monto: 60 });
    assert.equal(pg.ok, true, JSON.stringify(pg));
    assert.equal(efectivo(db).length, 1);
    db.tables.get("beta_migo_facturas_vivo")!.push(
      { factura: "001-001-000003263", fecha: "2026-12-23", cliente: "Azucena Romero", total: 125, forma: "mixto", formas_pago: [{ forma: "efectivo", valor: 60 }, { forma: "tarjeta", valor: 65 }] },
    );
    // pago_migo llega después, con forma «mixto»
    (db.tables.get("beta_tickets")![0].datos as Row).pago_migo = { factura: "001-001-000003263", forma: "mixto", total: 125 };
    assert.equal((await h("cj_resumen", "rec", {})).saldo, 296.57);
    assert.equal(efectivo(db).length, 1, JSON.stringify(efectivo(db)));
  });

  it("un ticket sin factura Migo sigue metiendo su efectivo a la caja", async () => {
    const { db, h } = semilla();
    db.tables.set("beta_migo_facturas_vivo", []);
    await h("cj_iniciar", "adm", { desdeHoja: true });
    const pg = await h("pg_registrar", "rec", { clave: "TK-SO-2347", total: 110, metodo: "efectivo", monto: 60 });
    assert.equal(pg.ok, true, JSON.stringify(pg));
    assert.equal(efectivo(db).length, 1);
    assert.match(String(efectivo(db)[0].ref), /^PAGO:/);
  });
});
