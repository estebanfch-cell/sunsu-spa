// DEV-83 (Emilia 09/12/2026): un ticket en $0 cubierto por una gift card (TK-SO-2133, «SI, 26-166, aplica 145.00»)
// cuenta como cerrado igual que el canje de paquete: «Canje de gift card», sin «Por cobrar» ni «Falta factura».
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
import { canjeGiftCero, ETQ_SIN_COBRO, exentoFaltaFactura, tipoSinCobro } from "./sin_cobro.ts";
import { alertasFaltaFactura } from "./voucher_ocr_api.ts";
import type { Row } from "./domain.ts";
import type { Ctx } from "./lib.ts";

const root = new URL("../../../", import.meta.url);
const file = (p: string) => readFileSync(new URL(p, root), "utf8");

describe("DEV-83 · reconocer el canje de gift card en $0", () => {
  it("gift_card «SI…» con estimado 0 = canje_gift; etiqueta «Canje de gift card»", () => {
    const t = { gift_card: "SI, 26-166, aplica 145.00", estimado: 0, facial_hecho: "SUNSU-43 Facial de Geisha" };
    assert.equal(canjeGiftCero(t), true);
    assert.equal(tipoSinCobro(t), "canje_gift");
    assert.equal(ETQ_SIN_COBRO.canje_gift, "Canje de gift card");
    assert.equal(exentoFaltaFactura(t), true);
  });
  it("con extras cobrados (estimado > 0) NO es canje en $0: sigue pidiendo factura por lo cobrado", () => {
    const t = { gift_card: "SI, 26-166, aplica 145.00", estimado: 15 };
    assert.equal(tipoSinCobro(t), null);
    assert.equal(exentoFaltaFactura(t), false);
  });
  it("con líneas beta cobradas (total > 0) NO es canje en $0, aunque el estimado de la hoja sea 0", () => {
    const t = { gift_card: "SI, 26-166, aplica 145.00", estimado: 0 };
    const cab = { lineas_beta: true, total: 15 };
    assert.equal(tipoSinCobro(t, cab), null);
    assert.equal(exentoFaltaFactura(t, cab), false);
    assert.equal(tipoSinCobro(t, { lineas_beta: true, total: 0 }), "canje_gift");
  });
  it("sin gift card, «NO» o anulado: no es canje de gift card", () => {
    assert.equal(tipoSinCobro({ gift_card: "NO", estimado: 0 }), null);
    assert.equal(tipoSinCobro({ gift_card: "", estimado: 0 }), null);
    assert.equal(tipoSinCobro({ gift_card: "SI, 26-166, aplica 145.00", estimado: 0, orig: { anulado: true } }), null);
  });
  it("el canje de paquete, la cortesía y el consumo interno siguen igual", () => {
    assert.equal(tipoSinCobro({ paquete: "SI, 2/3", estimado: 0 }), "canje");
    assert.equal(tipoSinCobro({ paquete: "CORTESIA", estimado: 0 }), "cortesia");
    assert.equal(tipoSinCobro({ nombre: "Sunsu", apellido: "Spa", estimado: 0 }), "interno");
  });
});

function semilla() {
  const db = new MemoryDb();
  db.tables.set("sesiones", [{ token: "adm", uid: "admin", rol: "admin", name: "Emilia", exp: "2099-01-01T00:00:00.000Z" }]);
  db.tables.set("usuarios", [{ id: "admin", nombre: "Emilia", short: "Emilia", rol: "admin", bloqueado: false }]);
  db.tables.set("catalogo", [
    { sku: "SUNSU-43", producto_servicio: "FACIAL DE GEISHA", tipo: "FACIAL", total_con_iva: 145, subtotal: 126.09, activo: true },
    { sku: "SUNSU-02", producto_servicio: "FACIAL REPARACIÓN", tipo: "FACIAL", total_con_iva: 95, subtotal: 82.61, activo: true },
    { sku: "SUNSU-ML-007", producto_servicio: "Sun Protection Mild - Dr.esthe", tipo: "PRODUCTO", total_con_iva: 75, subtotal: 65.22, activo: true },
  ]);
  db.tables.set("tickets", [
    // TK-SO-2133: facial Geisha canjeado con la gift card 26-166 (aplica 145): $0
    { id: 646420, so_num: "TK-SO-2133", timestamp: "2026-12-08T18:00:00+00:00", nombre: "Clienta", apellido: "Gift", id_3: "1713922092", facial_hecho: "SUNSU-43 Facial de Geisha", gift_card: "SI, 26-166, aplica 145.00", estimado: 0, atendido_por: "Daniela", orig: {} },
    // canje de gift card con extras cobrados (un producto de $75): estimado 75 → pide factura
    { id: 646421, so_num: "TK-SO-2134", timestamp: "2026-12-08T18:30:00+00:00", nombre: "Otra", apellido: "Clienta", id_3: "1713921995", facial_hecho: "SUNSU-43 Facial de Geisha", ml_007: "1", gift_card: "SI, 26-167, aplica 145.00", estimado: 75, atendido_por: "Daniela", orig: {} },
    // control: venta normal sin factura
    { id: 700002, so_num: "TK-SO-9002", timestamp: "2026-12-09T12:00:00+00:00", nombre: "Clienta", apellido: "Normal", id_3: "0102030405", facial_hecho: "SUNSU-02 Facial Reparación", estimado: 95, atendido_por: "Andrea Robles", orig: {} },
  ]);
  db.tables.set("beta_tickets", [
    { clave: "TK-SO-2133", lineas_beta: false, datos: { forma_pago: "transferencia" } },
  ]);
  for (const t of ["erp_productos", "erp_bodegas", "erp_stock", "erp_movimientos", "app_modulos", "beta_ticket_lineas", "solicitudes_cambio", "clientas_registro", "beta_pagos", "beta_cuadre_link", "beta_migo_facturas_vivo", "beta_ticket_flags", "beta_ticket_cancelados", "beta_ticket_envios", "gift_cards", "log_acciones", "beta_clientes"]) if (!db.tables.has(t)) db.tables.set(t, []);
  const ctx = { db, now: new Date("2026-12-09T23:00:00-05:00"), env: {}, fetchImpl: fetch, legacyLogin: async () => ({}), token: "adm" } as unknown as Ctx;
  const h = (a: string, p: Row = {}) => handle(a, { token: "adm", ...p }, { ...ctx, token: "adm" } as never) as Promise<Row>;
  return { db, ctx, h };
}

describe("DEV-83 · TK-SO-2133: lista, detalle y alertas", () => {
  it("lista: $0, «Canje de gift card», cerrado y sin Falta factura; la lista dice lo mismo que el detalle", async () => {
    const { h } = semilla();
    const lista = await h("tk_historial", { desde: "2026-12-08", hasta: "2026-12-09", offset: 0, limit: 50 });
    const it2133 = ((lista.items || []) as Row[]).find((x) => x.so_num === "TK-SO-2133")!;
    assert.ok(it2133);
    assert.equal(it2133.sin_cobro, "canje_gift");
    assert.equal(it2133.estado_doc, "cerrado");
    assert.ok(!(it2133.led as Row)?.faltaFactura);
    assert.equal(Number(it2133.total), 0);
    const d = await h("tk_get", { clave: "TK-SO-2133" });
    assert.equal(Number((d.totales as Row).total), Number(it2133.total), "total lista = total detalle");
    assert.equal(Number((d.totales as Row).total), 0);
  });
  it("detalle: Cerrado + «Canje de gift card», sin «Por cobrar» ni «Falta factura»", async () => {
    const { h } = semilla();
    const d = await h("tk_get", { clave: "TK-SO-2133" });
    const chips = ((d.chips || []) as Row[]).map((c) => String(c.t));
    assert.ok(chips.includes("Canje de gift card"), chips.join(", "));
    assert.ok(!chips.includes("Falta factura"), chips.join(", "));
    assert.ok(!chips.includes("Por cobrar"), chips.join(", "));
    assert.ok(!d.falta_factura);
    const tk = d.ticket as Row;
    assert.equal(tk.estado, "cerrado");
    const leds = (tk.leds as Row[]).map((l) => String(l.t));
    assert.ok(!leds.includes("Por cobrar") && !leds.includes("Falta factura"), leds.join(", "));
    assert.ok(leds.includes("Cerrado"));
    const L = (d.lineas as Row[]);
    assert.ok(L.length > 0 && L.every((l) => Number(l.precio_unit) === 0), "todas las líneas a $0");
  });
  it("filtros de la lista: no sale en «Sin factura» / «No cuadra» y sí en «Cerrado»", async () => {
    const { h } = semilla();
    const sf = await h("tk_historial", { desde: "2026-12-08", hasta: "2026-12-09", est: "sinfactura", offset: 0, limit: 50 });
    assert.ok(!((sf.items || []) as Row[]).some((x) => x.so_num === "TK-SO-2133"));
    const ce = await h("tk_historial", { desde: "2026-12-08", hasta: "2026-12-09", est: "cerrado", offset: 0, limit: 50 });
    assert.ok(((ce.items || []) as Row[]).some((x) => x.so_num === "TK-SO-2133"));
    const pc = await h("tk_historial", { desde: "2026-12-08", hasta: "2026-12-09", est: "porcobrar", offset: 0, limit: 50 });
    assert.ok(!((pc.items || []) as Row[]).some((x) => x.so_num === "TK-SO-2133"));
  });
  it("alertas de falta de factura: no incluyen el canje en $0; el canje con extras cobrados sí", async () => {
    const { ctx } = semilla();
    const claves = (await alertasFaltaFactura(ctx)).map((x) => x.clave);
    assert.ok(!claves.includes("TK-SO-2133"));
    assert.ok(claves.includes("TK-SO-2134"), "canje con extras cobrados sigue pidiendo factura");
    assert.ok(claves.includes("TK-SO-9002"));
  });
  it("canje con extras cobrados: no es canje_gift, conserva «Falta factura» y su total", async () => {
    const { h } = semilla();
    const lista = await h("tk_historial", { desde: "2026-12-08", hasta: "2026-12-09", offset: 0, limit: 50 });
    const it2134 = ((lista.items || []) as Row[]).find((x) => x.so_num === "TK-SO-2134")!;
    assert.notEqual(it2134.sin_cobro, "canje_gift");
    assert.equal((it2134.led as Row)?.faltaFactura, 1);
    const d = await h("tk_get", { clave: "TK-SO-2134" });
    assert.equal(Number((d.totales as Row).total), Number(it2134.total));
    assert.ok(Number(it2134.total) > 0);
  });
  it("una venta normal no cambia", async () => {
    const { h } = semilla();
    const lista = await h("tk_historial", { desde: "2026-12-08", hasta: "2026-12-09", offset: 0, limit: 50 });
    const it9002 = ((lista.items || []) as Row[]).find((x) => x.so_num === "TK-SO-9002")!;
    assert.equal((it9002.led as Row)?.faltaFactura, 1);
    assert.equal(it9002.sin_cobro, undefined);
  });
});

describe("DEV-83 · pantalla", () => {
  it("las etiquetas y la exención de la lista conocen canje_gift", () => {
    assert.match(file("beta-screens.js"), /x==='canje_gift'\?'Canje de gift card'/);
    assert.match(file("mc-maestro.js"), /sin_cobro === "canje_gift" \? "Canje de gift card"/);
    assert.match(file("mc-tickets.js"), /sin_cobro === "canje_gift" \? "Canje de gift card"/);
    const js = file("beta-screens.js");
    const fn = js.slice(js.indexOf("function _tkFaltaFactura(t){"), js.indexOf("function _tkFaltaVoucher"));
    assert.match(fn, /t\.sin_cobro==='canje_gift'/);
  });
});
