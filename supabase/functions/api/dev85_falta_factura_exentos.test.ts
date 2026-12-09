// DEV-85 (9/12/2026): consumo interno de Sunsu (TK-SO-2139) y cortesías en $0 (TK-SO-2135, TK-SO-2137) salían con
// «Falta factura» en la lista porque las líneas sintéticas tomaban el precio de catálogo ($110 / $145).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { MemoryDb } from "./db.ts";
import { handle } from "./handlers.ts";
import "./erp_api.ts";
import "./inline_api.ts";
import "./tickets_beta_api.ts";
import "./tickets_lista_api.ts";
import "./voucher_ocr_api.ts";
import { esConsumoInterno, esCortesiaTicket, esRucInterno, exentoFaltaFactura, tipoSinCobro } from "./sin_cobro.ts";
import { faltaFacturaTicket } from "./tickets_beta_api.ts";
import { alertasFaltaFactura } from "./voucher_ocr_api.ts";
import type { Row } from "./domain.ts";
import type { Ctx } from "./lib.ts";

const root = new URL("../../../", import.meta.url);
const file = (p: string) => readFileSync(new URL(p, root), "utf8");

describe("DEV-85 · reconocer consumo interno y cortesía", () => {
  it("el RUC 1793219469001 se reconoce aunque el nombre no diga Sunsu Spa (normCedula le quita el 001)", () => {
    assert.equal(esRucInterno("1793219469001"), true);
    assert.equal(esRucInterno("c:1793219469001"), true);
    assert.equal(esRucInterno("1793219469"), true);
    assert.equal(esRucInterno("1713922092"), false);
    assert.equal(esConsumoInterno({ id_3: "1793219469001", nombre: "Consumo", apellido: "Cabina" }), true);
    assert.equal(esConsumoInterno({ nombre: "Otra", apellido: "Clienta", orig: { cliente_key: "c:1793219469001" } }), true);
    assert.equal(esConsumoInterno({ nombre: "Sunsu", apellido: "Spa" }), true);
    assert.equal(esConsumoInterno({ id_3: "1713922092", nombre: "Emilia", apellido: "Gallegos" }), false);
  });
  it("cortesía marcada en «Paquete?» = CORTESIA o en el motivo de descuento", () => {
    assert.equal(esCortesiaTicket({ paquete: "CORTESIA" }), true);
    assert.equal(esCortesiaTicket({ orig: { justificacion_descuento: "Cortesía" } }), true);
    assert.equal(esCortesiaTicket({ paquete: "SI, 2/3" }), false);
    assert.equal(tipoSinCobro({ paquete: "CORTESIA", estimado: 0, facial_hecho: "SUNSU-43 Facial de Geisha" }), "cortesia");
  });
  it("exento: interno siempre; cortesía solo si no se cobró nada", () => {
    assert.equal(exentoFaltaFactura({ id_3: "1793219469001", nombre: "Sunsu", apellido: "Spa", estimado: 0 }), true);
    assert.equal(exentoFaltaFactura({ paquete: "CORTESIA", estimado: 0 }), true);
    assert.equal(exentoFaltaFactura({ paquete: "CORTESIA", estimado: 15 }), false);
    assert.equal(exentoFaltaFactura({ estimado: 0, facial_hecho: "SUNSU-43" }), false);
    assert.equal(faltaFacturaTicket({ total: 145, fecha: "2026-12-08", exento: true }), false);
    assert.equal(faltaFacturaTicket({ total: 145, fecha: "2026-12-08" }), true);
  });
});

function semilla() {
  const db = new MemoryDb();
  db.tables.set("sesiones", [{ token: "adm", uid: "admin", rol: "admin", name: "Emilia", exp: "2099-01-01T00:00:00.000Z" }]);
  db.tables.set("usuarios", [{ id: "admin", nombre: "Emilia", short: "Emilia", rol: "admin", bloqueado: false }]);
  db.tables.set("catalogo", [
    { sku: "SUNSU-ML-001", producto_servicio: "Rejuvenating Ampoule PDRN Salmon - Dr.esthe", tipo: "PRODUCTO", total_con_iva: 110, subtotal: 95.65, activo: true },
    { sku: "SUNSU-43", producto_servicio: "FACIAL DE GEISHA", tipo: "FACIAL", total_con_iva: 145, subtotal: 126.09, activo: true },
    { sku: "SUNSU-ML-007", producto_servicio: "Sun Protection Mild - Dr.esthe", tipo: "PRODUCTO", total_con_iva: 75, subtotal: 65.22, activo: true },
    { sku: "SUNSU-02", producto_servicio: "FACIAL REPARACIÓN", tipo: "FACIAL", total_con_iva: 95, subtotal: 82.61, activo: true },
  ]);
  db.tables.set("tickets", [
    // TK-SO-2139: consumo interno, ML-001 (precio catálogo $110), estimado 0
    { id: 646426, so_num: "TK-SO-2139", timestamp: "2026-12-09T10:57:09+00:00", nombre: "Sunsu", apellido: "Spa", id_3: "1793219469001", ml_001: "1", estimado: 0, atendido_por: "Evelyn Anabel Toapanta Quishpe", orig: { beta: true, "ML-001": 1 } },
    // interno solo por RUC (nombre distinto)
    { id: 700001, so_num: "TK-SO-9001", timestamp: "2026-12-09T11:00:00+00:00", nombre: "Cabina", apellido: "Sunsu consumo", id_3: "1793219469001", ml_001: "1", estimado: 0, atendido_por: "Evelyn", orig: {} },
    // TK-SO-2135 / 2137: cortesías (Paquete? = CORTESIA), Geisha $145 de catálogo
    { id: 646422, so_num: "TK-SO-2135", timestamp: "2026-12-08T19:34:37+00:00", nombre: "Rebeca", apellido: "Gallegos", id_3: "1713921995001", facial_hecho: "SUNSU-43 Facial de Geisha", paquete: "CORTESIA", estimado: 0, atendido_por: "Daniela Mora", orig: { justificacion_descuento: "Cortesía" } },
    { id: 646424, so_num: "TK-SO-2137", timestamp: "2026-12-08T19:40:15+00:00", nombre: "Emilia", apellido: "Gallegos", id_3: "1713922092", facial_hecho: "SUNSU-43 Facial de Geisha", paquete: "CORTESIA", estimado: 0, atendido_por: "Daniela Mora", orig: { justificacion_descuento: "Cortesía" } },
    // TK-SO-2130: pago directo (ya exento antes)
    { id: 646417, so_num: "TK-SO-2130", timestamp: "2026-12-08T16:29:38+00:00", nombre: "Emilia", apellido: "Gallegos", id_3: "1713922092", ml_007: "1", estimado: 0, atendido_por: "Alejandra Rodriguez", notas_generales: "Pago Directo EGB · 🏷 Descuento: Directo", orig: { justificacion_descuento: "Pago directo" } },
    // control: venta normal sin factura → sigue «Falta factura»
    { id: 700002, so_num: "TK-SO-9002", timestamp: "2026-12-09T12:00:00+00:00", nombre: "Clienta", apellido: "Normal", id_3: "0102030405", facial_hecho: "SUNSU-02 Facial Reparación", estimado: 95, atendido_por: "Andrea Robles", orig: {} },
  ]);
  db.tables.set("beta_tickets", [
    { clave: "TK-SO-2135", lineas_beta: false, datos: { forma_pago: "transferencia" } },
    { clave: "TK-SO-2137", lineas_beta: false, datos: { forma_pago: "transferencia" } },
  ]);
  for (const t of ["erp_productos", "erp_bodegas", "erp_stock", "erp_movimientos", "app_modulos", "beta_ticket_lineas", "solicitudes_cambio", "clientas_registro", "beta_pagos", "beta_cuadre_link", "beta_migo_facturas_vivo", "beta_ticket_flags", "beta_ticket_cancelados", "beta_ticket_envios", "gift_cards", "log_acciones", "beta_clientes"]) if (!db.tables.has(t)) db.tables.set(t, []);
  const ctx = { db, now: new Date("2026-12-09T23:00:00-05:00"), env: {}, fetchImpl: fetch, legacyLogin: async () => ({}), token: "adm" } as unknown as Ctx;
  const h = (a: string, p: Row = {}) => handle(a, { token: "adm", ...p }, { ...ctx, token: "adm" } as never) as Promise<Row>;
  return { db, ctx, h };
}

describe("DEV-85 · lista, detalle y alertas", () => {
  it("lista: 2139 (interno) y 2135/2137 (cortesía) sin Falta factura y en $0, igual que el detalle", async () => {
    const { h } = semilla();
    const r = await h("tk_historial", { desde: "2026-12-08", hasta: "2026-12-09", offset: 0, limit: 50 });
    const by = Object.fromEntries(((r.items || []) as Row[]).map((x) => [String(x.so_num), x]));
    for (const k of ["TK-SO-2139", "TK-SO-9001", "TK-SO-2135", "TK-SO-2137", "TK-SO-2130"]) {
      assert.ok(by[k], "falta " + k);
      assert.ok(!(by[k].led as Row)?.faltaFactura, k + " no debe marcar Falta factura");
      assert.equal(Number(by[k].total), 0, k + " total lista");
    }
    assert.equal(by["TK-SO-2139"].sin_cobro, "interno");
    assert.equal(by["TK-SO-9001"].sin_cobro, "interno");
    assert.equal(by["TK-SO-2135"].sin_cobro, "cortesia");
    assert.equal(by["TK-SO-2137"].sin_cobro, "cortesia");
    assert.equal((by["TK-SO-9002"].led as Row)?.faltaFactura, 1, "venta normal sin factura sigue marcada");
    const sin = await h("tk_historial", { desde: "2026-12-08", hasta: "2026-12-09", seg: "corregir", offset: 0, limit: 50 });
    const nums = ((sin.items || []) as Row[]).map((x) => x.so_num);
    for (const k of ["TK-SO-2139", "TK-SO-2135", "TK-SO-2137"]) assert.ok(!nums.includes(k), k + " en No cuadra");
    assert.ok(nums.includes("TK-SO-9002"));
  });
  it("detalle: chip gris Consumo interno / Cortesía, sin Falta factura ni Por cobrar", async () => {
    const { h } = semilla();
    for (const [k, chip] of [["TK-SO-2139", "Consumo interno"], ["TK-SO-2135", "Cortesía"], ["TK-SO-2137", "Cortesía"]] as const) {
      const d = await h("tk_get", { clave: k });
      const chips = ((d.chips || []) as Row[]).map((c) => String(c.t));
      assert.ok(chips.includes(chip), k + ": " + chips.join(", "));
      assert.ok(!chips.includes("Falta factura"), k);
      assert.ok(!chips.includes("Por cobrar"), k);
      assert.ok(!d.falta_factura, k);
      assert.equal(Number((d.totales as Row)?.total), 0, k + " total detalle");
    }
  });
  it("alertas de falta de factura: no incluyen interno ni cortesías en $0", async () => {
    const { ctx } = semilla();
    const claves = (await alertasFaltaFactura(ctx)).map((x) => x.clave);
    for (const k of ["TK-SO-2139", "TK-SO-9001", "TK-SO-2135", "TK-SO-2137", "TK-SO-2130"]) assert.ok(!claves.includes(k), k);
    assert.ok(claves.includes("TK-SO-9002"));
  });
  it("pantalla: la lista no pinta «Falta factura» si sin_cobro es interno o cortesía", () => {
    const js = file("beta-screens.js");
    const fn = js.slice(js.indexOf("function _tkFaltaFactura(t){"), js.indexOf("function _tkFaltaVoucher"));
    assert.match(fn, /t\.sin_cobro==='interno'\|\|t\.sin_cobro==='cortesia'/);
  });
});

describe("DEV-85 · pago directo: la lista y el ticket muestran el mismo total ($0)", () => {
  it("TK-SO-2130: totales del detalle = total de la lista = $0 (el producto sigue en las líneas para el stock)", async () => {
    const { h } = semilla();
    const lista = await h("tk_historial", { desde: "2026-12-08", hasta: "2026-12-09", offset: 0, limit: 50 });
    const it2130 = ((lista.items || []) as Row[]).find((x) => x.so_num === "TK-SO-2130")!;
    const d = await h("tk_get", { clave: "TK-SO-2130" });
    const tt = d.totales as Row;
    assert.equal(Number(it2130.total), 0);
    assert.equal(Number(tt.total), 0);
    assert.equal(Number(tt.subtotal), 0);
    assert.equal(Number(tt.iva), 0);
    assert.equal(Number(tt.total), Number(it2130.total));
    assert.equal(d.pago_directo, true);
    const L = d.lineas as Row[];
    assert.ok(L.some((l) => String(l.sku) === "ML-007" && Number(l.cantidad) === 1), "el producto sigue en el ticket");
  });
  it("una venta normal conserva su total en el detalle y en la lista", async () => {
    const { h } = semilla();
    const lista = await h("tk_historial", { desde: "2026-12-08", hasta: "2026-12-09", offset: 0, limit: 50 });
    const it9002 = ((lista.items || []) as Row[]).find((x) => x.so_num === "TK-SO-9002")!;
    const d = await h("tk_get", { clave: "TK-SO-9002" });
    assert.equal(Number((d.totales as Row).total), Number(it9002.total));
    assert.ok(Number(it9002.total) > 0);
  });
  it("pantalla del ticket: calc() da total 0 con pago_directo y la vista previa lo hereda de la lista", () => {
    const mt = file("mc-tickets.js");
    assert.match(mt, /K\.d && K\.d\.pago_directo === true\) \{ dt = base; tot = 0; sub = 0; \}/);
    assert.match(mt, /pago_directo: !!\(t\.pago_directo === true \|\| L\.pagoDirecto\)/);
  });
});
