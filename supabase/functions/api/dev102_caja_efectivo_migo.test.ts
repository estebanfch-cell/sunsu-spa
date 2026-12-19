import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MemoryDb } from "./db.ts";
import { handle } from "./handlers.ts";
import "./tickets_beta_api.ts";
import "./pagos_caja_api.ts";
import { efectivoDeFactura, efectivoMigoPorReconciliar, efectivoMigoPorRegistrar, MOTIVO_MIGO_SIN_EFECTIVO, refMigo } from "./pagos_caja.ts";
import type { Row } from "./domain.ts";

// DEV-102 (Emilia t1192u): el efectivo de los tickets cobrados con factura Migo entra solo a la caja chica.
function semilla(now = "2026-12-15T22:00:00Z") {
  const db = new MemoryDb();
  db.tables.set("sesiones", [
    { token: "adm", uid: "admin", rol: "admin", name: "Emilia", exp: "2099-01-01T00:00:00.000Z" },
    { token: "rec", uid: "u-ale", rol: "recepcion", name: "Alejandra", exp: "2099-01-01T00:00:00.000Z" },
  ]);
  db.tables.set("usuarios", [{ id: "admin", nombre: "Emilia", rol: "admin" }, { id: "u-ale", nombre: "Alejandra", rol: "recepcion" }]);
  db.tables.set("tickets", []);
  db.tables.set("caja_chica", [{ sheet_row: 1, fecha_hora: "13/11/2026 15:34", tipo: "💸 DESCARGA", saldo: 236.57 }]);
  for (const t of ["beta_pagos", "beta_caja_movimientos", "beta_caja_cierres", "log_acciones", "app_archivos", "beta_tickets"]) db.tables.set(t, []);
  db.tables.set("beta_migo_facturas_vivo", [
    { factura: "001-001-000002900", fecha: "2026-11-10", cliente: "ANTES", total: 50, forma: "efectivo", formas_pago: [{ forma: "efectivo", valor: 50 }] },
    { factura: "001-001-000003013", fecha: "2026-11-24", cliente: "ADRIANA", total: 15, forma: "efectivo", formas_pago: [{ forma: "efectivo", valor: 15 }] },
    { factura: "001-001-000003131", fecha: "2026-12-09", cliente: "MIKAELA", total: 156.17, forma: "mixto", formas_pago: [{ forma: "tarjeta", valor: 76.17 }, { forma: "efectivo", valor: 80 }] },
    { factura: "001-001-000003178", fecha: "2026-12-15", cliente: "TARJETA", total: 44.85, forma: "tarjeta", formas_pago: [{ forma: "tarjeta", valor: 44.85 }] },
  ]);
  const h = (a: string, tok: string, p: Row = {}) => handle(a, { token: tok, ...p }, { db, now: new Date(now), env: {}, fetchImpl: fetch, legacyLogin: async () => ({}), token: tok } as never) as Promise<Row>;
  return { db, h };
}

describe("DEV-102 · efectivo Migo → caja chica", () => {
  it("reglas puras", () => {
    assert.equal(refMigo("001-001-000003174"), "MIGO:000003174");
    assert.equal(efectivoDeFactura({ forma: "mixto", formas_pago: [{ forma: "tarjeta", valor: 10 }, { forma: "efectivo", valor: 5.5 }] }), 5.5);
    assert.equal(efectivoDeFactura({ forma: "efectivo", total: 12 }), 12);
    assert.equal(efectivoDeFactura({ forma: "tarjeta", total: 12 }), 0);
    assert.equal(efectivoDeFactura({ forma: "", formas_pago: [], pendiente_pago: true, total: 448.5 }), 0); // DEV-99: emitida sin cobro
    const f = [{ factura: "1", fecha: "2026-12-01", forma: "efectivo", total: 5 }, { factura: "2", fecha: "2026-12-01", forma: "efectivo", total: 7 }];
    assert.deepEqual(efectivoMigoPorRegistrar(f, [{ ref: "MIGO:1", anulado: true }], "2026-11-13", new Set(["MIGO:2"])), []);
    const rec = efectivoMigoPorReconciliar(
      [{ factura: "001-001-000003201", fecha: "2026-12-16", cliente: "ANA", total: 178.5, forma: "tarjeta", formas_pago: [{ forma: "tarjeta", valor: 178.5 }] }],
      [{ id: "m1", ref: "MIGO:000003201", entrada: 178.5, anulado: false }],
      "2026-12-15",
    );
    assert.equal(rec.length, 1);
    assert.equal(rec[0].accion, "anular");
  });

  it("la caja suma solo el efectivo Migo desde la apertura, una sola vez, y deja la entrega", async () => {
    const { db, h } = semilla();
    await h("cj_iniciar", "adm", { desdeHoja: true });
    await h("cj_mov", "rec", { tipo: "gasto", monto: 100, detalle: "compras" });
    const r = await h("cj_resumen", "rec", { desde: "2026-11-01", hasta: "2026-12-15" });
    assert.equal(r.saldo, 231.57); // 236.57 + 15 + 80 − 100 (sin la de antes de la apertura ni la de tarjeta)
    const mig = db.tables.get("beta_caja_movimientos")!.filter((m) => String(m.ref).startsWith("MIGO:"));
    assert.equal(mig.length, 2);
    assert.equal(mig[0].tipo, "efectivo_ticket");
    assert.equal((await h("cj_resumen", "rec", {})).saldo, 231.57); // no duplica
    assert.equal(db.tables.get("beta_caja_movimientos")!.filter((m) => String(m.ref).startsWith("MIGO:")).length, 2);
    assert.match(String((await h("cj_mov", "rec", { tipo: "deposito", monto: 300, quien: "Alejandra", detalle: "Entrega" })).error), /Fondos insuficientes: la caja tiene \$231\.57/);
    const ok = await h("cj_mov", "rec", { tipo: "deposito", monto: 200, quien: "Alejandra", detalle: "Entrega" });
    assert.equal(ok.saldo, 31.57);
  });

  it("el efectivo llega aunque recepción registre el gasto antes de abrir la caja (cj_mov sincroniza)", async () => {
    const { h } = semilla();
    await h("cj_iniciar", "adm", { desdeHoja: true });
    const ok = await h("cj_mov", "rec", { tipo: "deposito", monto: 330, quien: "Alejandra", detalle: "Entrega" });
    assert.equal(ok.ok, true);
    assert.equal(ok.saldo, 1.57);
  });

  it("un admin puede anular un efectivo Migo y no vuelve a entrar", async () => {
    const { db, h } = semilla();
    await h("cj_iniciar", "adm", { desdeHoja: true });
    await h("cj_resumen", "adm", {});
    const m = db.tables.get("beta_caja_movimientos")!.find((x) => x.ref === "MIGO:000003131")!;
    assert.equal((await h("cj_anular", "adm", { id: m.id, motivo: "factura anulada en Migo" })).ok, true);
    assert.equal((await h("cj_resumen", "adm", {})).saldo, 251.57);
  });

  it("DEV-102b: tras el reinicio (cuadre) del 15/12, una factura vieja que luego se cobra en efectivo no vuelve a entrar", async () => {
    const { db, h } = semilla("2026-12-15T23:00:00Z");
    await h("cj_iniciar", "adm", { desdeHoja: true });
    await h("cj_resumen", "adm", {});
    const c = await h("cj_cuadre", "adm", { contado: 32.9, nota: "Saldo inicial 15/12/2026 acordado con Emi – reinicio de caja" });
    assert.equal(c.ok, true);
    assert.equal((await h("cj_resumen", "adm", {})).saldo, 32.9);
    // la factura 3111 (08/12) estaba sin cobro y después se cobra en efectivo; y aparece otra vieja
    db.tables.get("beta_migo_facturas_vivo")!.push(
      { factura: "001-001-000003111", fecha: "2026-12-08", cliente: "AZUCENA", total: 175.5, forma: "efectivo", formas_pago: [{ forma: "efectivo", valor: 175.5 }] },
    );
    assert.equal((await h("cj_resumen", "rec", {})).saldo, 32.9);
    assert.equal(db.tables.get("beta_caja_movimientos")!.some((m) => m.ref === "MIGO:000003111"), false);
    // una factura nueva del 16/12 en efectivo sí entra
    db.tables.get("beta_migo_facturas_vivo")!.push(
      { factura: "001-001-000003190", fecha: "2026-12-16", cliente: "NUEVA", total: 20, forma: "efectivo", formas_pago: [{ forma: "efectivo", valor: 20 }] },
    );
    const r2 = await h("cj_resumen", "rec", {});
    assert.equal(r2.saldo, 52.9);
  });

  it("si Migo corrige la factura a tarjeta, el MIGO:* se anula y la caja vuelve al saldo real", async () => {
    const { db, h } = semilla("2026-12-16T22:00:00Z");
    await h("cj_iniciar", "adm", { desdeHoja: true });
    await h("cj_cuadre", "adm", { contado: 32.9, nota: "Saldo inicial 15/12/2026 acordado con Emi – reinicio de caja" });
    db.tables.get("beta_migo_facturas_vivo")!.push(
      { factura: "001-001-000003201", fecha: "2026-12-16", cliente: "ANA", total: 178.5, forma: "efectivo", formas_pago: [{ forma: "efectivo", valor: 178.5 }] },
    );
    assert.equal((await h("cj_resumen", "adm", {})).saldo, 211.4);
    const vivo = db.tables.get("beta_migo_facturas_vivo")!.find((f) => String(f.factura).endsWith("3201"))!;
    vivo.forma = "tarjeta";
    vivo.formas_pago = [{ forma: "tarjeta", valor: 178.5 }];
    const r = await h("cj_resumen", "adm", {});
    assert.equal(r.saldo, 32.9);
    const mov = db.tables.get("beta_caja_movimientos")!.find((m) => m.ref === "MIGO:000003201")!;
    assert.equal(mov.anulado, true);
    assert.equal(mov.anulado_motivo, MOTIVO_MIGO_SIN_EFECTIVO);
    assert.equal(db.tables.get("beta_caja_movimientos")!.filter((m) => m.ref === "MIGO:000003201").length, 1);
    assert.ok((db.tables.get("log_acciones") || []).some((l) => String(l.accion).includes("MIGO ANULAR")));
  });

  it("si Migo cambia el monto de efectivo, el MIGO:* se ajusta sin borrar el historial", async () => {
    const { db, h } = semilla("2026-12-16T22:00:00Z");
    await h("cj_iniciar", "adm", { desdeHoja: true });
    await h("cj_cuadre", "adm", { contado: 32.9, nota: "reinicio" });
    db.tables.get("beta_migo_facturas_vivo")!.push(
      { factura: "001-001-000003202", fecha: "2026-12-16", cliente: "BEA", total: 80, forma: "mixto", formas_pago: [{ forma: "efectivo", valor: 80 }] },
    );
    assert.equal((await h("cj_resumen", "adm", {})).saldo, 112.9);
    const vivo = db.tables.get("beta_migo_facturas_vivo")!.find((f) => String(f.factura).endsWith("3202"))!;
    vivo.formas_pago = [{ forma: "tarjeta", valor: 50 }, { forma: "efectivo", valor: 30 }];
    assert.equal((await h("cj_resumen", "adm", {})).saldo, 62.9);
    const movs = db.tables.get("beta_caja_movimientos")!.filter((m) => m.ref === "MIGO:000003202");
    assert.equal(movs.length, 1);
    assert.equal(movs[0].entrada, 30);
    assert.equal(movs[0].anulado === true, false);
  });

  it("un MIGO anulado a mano no se restaura aunque la factura vuelva a tener efectivo", async () => {
    const { db, h } = semilla();
    await h("cj_iniciar", "adm", { desdeHoja: true });
    await h("cj_resumen", "adm", {});
    const m = db.tables.get("beta_caja_movimientos")!.find((x) => x.ref === "MIGO:000003131")!;
    assert.equal((await h("cj_anular", "adm", { id: m.id, motivo: "factura anulada en Migo" })).ok, true);
    const vivo = db.tables.get("beta_migo_facturas_vivo")!.find((f) => String(f.factura).endsWith("3131"))!;
    vivo.formas_pago = [{ forma: "efectivo", valor: 80 }];
    await h("cj_resumen", "adm", {});
    const otra = db.tables.get("beta_caja_movimientos")!.find((x) => x.ref === "MIGO:000003131")!;
    assert.equal(otra.anulado, true);
    assert.equal(otra.anulado_motivo, "factura anulada en Migo");
  });
});
