// DEV-83 (Emilia 09/12, TK-SO-2133): «Quitar factura» (solo admin). Deshace una factura Migo mal asociada a UN ticket
// sin tocar los otros tickets de esa factura, y el cruce automático no la vuelve a asociar a ese ticket.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { MemoryDb } from "./db.ts";
import { handle } from "./handlers.ts";
import "./tickets_lista_api.ts";
import "./tickets_beta_api.ts";
import "./migo_cuadre_api.ts";
import "./tk_ligar_factura_api.ts";
import "./tk_quitar_factura_api.ts";
import { facturasSugeridas } from "./tk_ligar_factura_api.ts";
import { cruzar, facturaExcluida, seqsExcluidas, type FacturaVivo } from "./migo_cuadre.ts";
import type { Row } from "./domain.ts";
import type { Ctx } from "./lib.ts";

const root = new URL("../../../", import.meta.url);
const file = (p: string) => readFileSync(new URL(p, root), "utf8");
const CACHE = "sunsu-2026-12-23-PAGO-DIRECTO-SALDO";
const FAC = "001-001-000003119";
const A = "TK-SO-2133";
const B = "TK-SO-2116";

type Opciones = { bManual?: boolean; bTotal?: number; borrador?: "ambos" | "solo_a" };

function semilla(o: Opciones = {}) {
  const bManual = o.bManual !== false;
  const bTotal = o.bTotal ?? 0;
  const db = new MemoryDb();
  db.tables.set("sesiones", [
    { token: "adm", uid: "admin", rol: "admin", name: "Emilia", exp: "2099-01-01T00:00:00.000Z" },
    { token: "rec", uid: "alejandra", rol: "recepcion", name: "Alejandra Rodriguez", short: "Alejandra", exp: "2099-01-01T00:00:00.000Z" },
    { token: "and", uid: "andrea", rol: "cosmetologa", name: "Andrea Robles", short: "Andrea", exp: "2099-01-01T00:00:00.000Z" },
    { token: "vis", uid: "visor1", rol: "visor", name: "Visor Skin", short: "Visor", exp: "2099-01-01T00:00:00.000Z" },
  ]);
  db.tables.set("usuarios", [
    { id: "admin", nombre: "Emilia", short: "Emilia", rol: "admin" },
    { id: "alejandra", nombre: "Alejandra Rodriguez", short: "Alejandra", rol: "recepcion" },
    { id: "andrea", nombre: "Andrea Robles", short: "Andrea", rol: "cosmetologa" },
    { id: "visor1", nombre: "Visor Skin", short: "Visor", rol: "visor" },
  ]);
  db.tables.set("catalogo", [
    { sku: "SUNSU-02", producto_servicio: "FACIAL REPARACIÓN", tipo: "FACIAL", total_con_iva: 65, subtotal: 56.52, activo: true },
  ]);
  const aTotal = bManual && bTotal > 0 ? 61.42 - bTotal : 61.42;
  db.tables.set("tickets", [
    { id: 700133, so_num: A, timestamp: "2026-12-08T17:00:00Z", nombre: "Maria Elena", apellido: "Ruiz", estimado: aTotal, fac: true, atendido_por: "Andrea Robles", orig: {} },
    { id: 700116, so_num: B, timestamp: "2026-12-08T18:00:00Z", nombre: "Vanessa", apellido: "Chiriboga", estimado: bTotal, atendido_por: "Andrea Robles", orig: {} },
  ]);
  const pagoMigo = { factura: FAC, forma: "transferencia", fecha: "2026-12-08", total: 61.42, fuente: "migo" };
  db.tables.set("beta_tickets", [
    { clave: A, lineas_beta: false, datos: { factura: FAC, forma_pago: "transferencia", pago_migo: pagoMigo, factura_pdf: { url: "https://x/f.pdf", factura: FAC, fuente: "migo" }, otro: "se queda" }, historial: [] },
    { clave: B, lineas_beta: false, datos: bManual ? { factura: FAC, factura_ligar: { por: "Alejandra", at: "2026-12-08T20:00:00Z", anterior: null, nueva: FAC } } : {}, historial: [] },
  ]);
  db.tables.set("beta_migo_facturas_vivo", [{
    factura: FAC, fecha: "2026-12-08", cliente: "Maria Elena Ruiz", total: 61.42, forma: "transferencia",
    lineas: [{ sku: "SUNSU-02", codigo: "SUNSU-02", producto: "FACIAL REPARACIÓN", cantidad: 1, total: 61.42 }],
  }]);
  const ticketsDelBorrador = o.borrador === "solo_a" || !bManual ? [A] : [A, B];
  db.tables.set("beta_migo_borradores", [{
    factura: FAC, fecha: "2026-12-08", cliente: "Maria Elena Ruiz", total: 61.42, forma: "transferencia", estado: "vinculado",
    ticket_id: 700133, ticket_clave: A, tickets_vinculados: ticketsDelBorrador, datos: { tickets_vinculados: ticketsDelBorrador },
    aprobado_por: "Alejandra", aprobado_at: "2026-12-08T20:00:00Z", asignado_a: "Andrea Robles",
  }]);
  const links: Row[] = [{
    ticket_id: 700133, factura: FAC, tipo: "numero", confianza: "alta", diferencia_monto: bManual && bTotal > 0 ? 0 : 0, diferencia_fecha: 0,
    estado: "cuadra", motivo: "", cliente_migo: "Maria Elena Ruiz", total_factura: 61.42, total_tickets: 61.42,
  }];
  if (bManual) links.push({
    ticket_id: 700116, factura: FAC, tipo: "manual", confianza: "alta", diferencia_monto: bTotal > 0 ? 0 : -61.42 + 61.42 * 0, diferencia_fecha: 0,
    estado: bTotal > 0 ? "cuadra" : "cuadra", motivo: "Asociado a mano por Alejandra", cliente_migo: "Maria Elena Ruiz", total_factura: 61.42, total_tickets: 61.42,
  });
  db.tables.set("beta_cuadre_link", links);
  db.tables.set("beta_pagos", [
    { id: "pm1", ticket_clave: A, ticket_id: 700133, fecha: "2026-12-08T17:00:00.000Z", metodo: "transferencia", monto: 61.42, nota: "Factura Migo " + FAC + " · forma 1", registrado_por: "Migo (import)", caja_mov_id: null },
    { id: "pv1", ticket_clave: A, ticket_id: 700133, fecha: "2026-12-08T17:30:00.000Z", metodo: "tarjeta", monto: 10, ref: "123", nota: "voucher de la clienta", registrado_por: "Alejandra" },
  ]);
  for (const t of [
    "beta_ticket_flags", "beta_ticket_cancelados", "beta_ticket_lineas", "beta_ticket_snaps", "beta_ticket_envios", "log_acciones", "app_modulos",
    "beta_migo_importes", "beta_sku_alias", "beta_clientes", "clientas_registro", "gift_cards", "gift_cards_digitales", "paquetes", "beta_caja_movimientos",
  ]) if (!db.tables.has(t)) db.tables.set(t, []);
  const ctx = { db, now: new Date("2026-12-09T10:00:00-05:00"), env: {}, fetchImpl: fetch, legacyLogin: async () => ({}), token: "adm" } as unknown as Ctx;
  const h = (tok: string, a: string, p: Row = {}) => handle(a, { token: tok, ...p }, { ...ctx, token: tok } as never) as Promise<Row>;
  const linkDe = (id: number) => db.tables.get("beta_cuadre_link")!.find((x) => x.ticket_id === id);
  const cab = (clave: string) => db.tables.get("beta_tickets")!.find((x) => x.clave === clave)!;
  const borr = () => db.tables.get("beta_migo_borradores")!.find((x) => x.factura === FAC)!;
  return { db, h, linkDe, cab, borr, ctx };
}

describe("DEV-83 Quitar factura: servidor", () => {
  it("solo un admin puede: recepción, cosmetóloga y visor reciben error y no cambia nada", async () => {
    const { db, h, linkDe, cab } = semilla();
    for (const tok of ["rec", "and", "vis"]) {
      const r = await h(tok, "tk_factura_quitar", { clave: A, confirmar: true });
      assert.ok(r.error, tok + " no debe poder");
      assert.equal(r.ok, undefined);
    }
    assert.ok(linkDe(700133), "el vínculo sigue");
    assert.equal((cab(A).datos as Row).factura, FAC);
    assert.equal(db.tables.get("beta_pagos")!.filter((x) => x.anulado === true).length, 0);
    assert.equal(db.tables.get("log_acciones")!.filter((x) => String(x.accion) === "QUITAR FACTURA").length, 0);
  });

  it("sin confirmar solo muestra qué pasaría (otros tickets, pagos Migo) y no escribe nada", async () => {
    const { db, h, linkDe, cab } = semilla();
    const r = await h("adm", "tk_factura_quitar", { clave: A });
    assert.equal(r.ok, true, String(r.error));
    assert.equal(r.preview, true);
    assert.deepEqual(r.facturas, [FAC]);
    assert.deepEqual(r.otros_tickets, [B]);
    assert.deepEqual((r.pagos_migo as Row[]).map((x) => x.monto), [61.42]);
    assert.ok(linkDe(700133));
    assert.equal((cab(A).datos as Row).facturas_excluidas, undefined);
    assert.equal(db.tables.get("beta_pagos")!.filter((x) => x.anulado === true).length, 0);
  });

  it("un ticket sin factura no se puede quitar nada", async () => {
    const { h } = semilla({ bManual: false });
    const r = await h("adm", "tk_factura_quitar", { clave: B, confirmar: true });
    assert.match(String(r.error), /no tiene factura/i);
  });

  it("quitar de 2133: borra SU vínculo (deja el de 2116), limpia cabecera, anula el pago Migo, repunta el borrador, deja marca y bitácora", async () => {
    const { db, h, linkDe, cab, borr } = semilla();
    const r = await h("adm", "tk_factura_quitar", { clave: A, confirmar: true, motivo: "La factura es de Vanessa Chiriboga" });
    assert.equal(r.ok, true, String(r.error));
    assert.equal(r.quitada, true);
    assert.deepEqual(r.facturas, [FAC]);
    assert.deepEqual(r.otros_tickets, [B]);
    // vínculos: el de A no está, el de B sigue (manual)
    assert.equal(linkDe(700133), undefined, "el vínculo de 2133 debe desaparecer");
    const lb = linkDe(700116);
    assert.ok(lb, "el vínculo de 2116 debe seguir");
    assert.equal(lb!.factura, FAC);
    assert.equal(lb!.tipo, "manual");
    // cabecera de A: sin factura, sin pago Migo, sin PDF; lo demás intacto
    const d = cab(A).datos as Row;
    assert.equal(d.factura, undefined);
    assert.equal(d.pago_migo, undefined);
    assert.equal(d.factura_pdf, undefined);
    assert.equal(d.otro, "se queda");
    assert.equal(d.forma_pago, "transferencia");
    const ex = d.facturas_excluidas as Row[];
    assert.equal(ex.length, 1);
    assert.equal(ex[0].factura, FAC);
    assert.match(String(ex[0].por), /Emilia/);
    assert.equal(ex[0].motivo, "La factura es de Vanessa Chiriboga");
    assert.equal((ex[0].pago_migo as Row).total, 61.42, "queda respaldo del pago Migo quitado");
    const hist = cab(A).historial as Row[];
    assert.ok(hist.some((x) => x.accion === "quitar factura"));
    // la cabecera de B no se toca
    assert.equal((cab(B).datos as Row).factura, FAC);
    // pagos: el de Migo anulado (no borrado), el voucher de la clienta intacto
    const pagos = db.tables.get("beta_pagos")!;
    assert.equal(pagos.length, 2, "ningún pago se borra");
    const pm = pagos.find((x) => x.id === "pm1")!;
    assert.equal(pm.anulado, true);
    assert.match(String(pm.anulado_motivo), /Factura 001-001-000003119 quitada/);
    assert.ok(pm.anulado_por && pm.anulado_at);
    assert.notEqual(pagos.find((x) => x.id === "pv1")!.anulado, true);
    assert.deepEqual((r.pagos_anulados as Row[]).map((x) => x.id), ["pm1"]);
    // borrador: pasa a 2116 (asociado a mano)
    assert.equal(borr().estado, "vinculado");
    assert.equal(borr().ticket_clave, B);
    assert.equal(borr().ticket_id, 700116);
    assert.deepEqual(borr().tickets_vinculados, [B]);
    // bitácora
    const log = db.tables.get("log_acciones")!.filter((x) => x.accion === "QUITAR FACTURA");
    assert.equal(log.length, 1);
    assert.match(String(log[0].detalle), /TK-SO-2133/);
    assert.match(String(log[0].detalle), /001-001-000003119/);
    assert.match(String(log[0].detalle), /Vanessa Chiriboga/);
    assert.match(String(log[0].usuario), /Emilia/);
  });

  it("si el borrador solo apuntaba a este ticket y no hay otro asociado a mano, queda sin asociar (pendiente de nuevo)", async () => {
    const { h, borr } = semilla({ bManual: false });
    const r = await h("adm", "tk_factura_quitar", { clave: A, confirmar: true });
    assert.equal(r.ok, true, String(r.error));
    assert.equal(borr().estado, "asignado", "tenía cosmetóloga asignada: vuelve a asignado");
    assert.equal(borr().ticket_clave, null);
    assert.equal(borr().ticket_id, null);
    assert.deepEqual(borr().tickets_vinculados, []);
    assert.equal(borr().aprobado_por, null);
  });

  it("borrador de producción (solo ticket_id, sin ticket_clave ni tickets_vinculados): también pasa al ticket asociado a mano", async () => {
    const { db, h, borr } = semilla();
    Object.assign(borr(), { ticket_clave: null, tickets_vinculados: undefined, datos: {}, aprobado_por: "Migo cron (migo-cron)" });
    assert.equal(db.tables.get("beta_migo_borradores")!.length, 1);
    const r = await h("adm", "tk_factura_quitar", { clave: A, confirmar: true });
    assert.equal(r.ok, true, String(r.error));
    assert.equal(borr().estado, "vinculado");
    assert.equal(borr().ticket_id, 700116);
    assert.equal(borr().ticket_clave, B);
    assert.deepEqual((r.borrador as Row[])[0], { factura: FAC, accion: "repuntado", ticket_clave: B });
  });

  it("el vínculo manual que queda en la misma factura recalcula su suma y su estado", async () => {
    const { h, linkDe } = semilla({ bTotal: 31.42 });
    // A 30.00 + B 31.42 = 61.42
    const antes = linkDe(700116)!;
    assert.equal(antes.estado, "cuadra");
    const r = await h("adm", "tk_factura_quitar", { clave: A, confirmar: true });
    assert.equal(r.ok, true, String(r.error));
    const lb = linkDe(700116)!;
    assert.equal(lb.tipo, "manual");
    assert.equal(lb.total_tickets, 31.42);
    assert.equal(lb.diferencia_monto, -30);
    assert.equal(lb.estado, "diferencia");
  });

  it("el cuadre horario NO vuelve a asociar esa factura a ese ticket (y sin la marca sí lo haría)", async () => {
    const { db, h, linkDe, cab } = semilla({ bManual: false });
    const r = await h("adm", "tk_factura_quitar", { clave: A, confirmar: true });
    assert.equal(r.ok, true, String(r.error));
    for (let i = 0; i < 2; i++) {
      const c = await h("adm", "migo_cuadre_hora", {});
      assert.ok(!c.error, String(c.error));
    }
    assert.equal(linkDe(700133), undefined, "no debe volver el vínculo automático");
    assert.equal((cab(A).datos as Row).factura, undefined);
    assert.equal((cab(A).datos as Row).pago_migo, undefined);
    assert.equal(db.tables.get("beta_pagos")!.filter((x) => x.ticket_clave === A && x.anulado !== true && /Factura Migo/.test(String(x.nota))).length, 0, "no se crea otro pago Migo");
    assert.equal((cab(A).datos as Row).facturas_excluidas ? ((cab(A).datos as Row).facturas_excluidas as Row[]).length : 0, 1);
    // control: quitando la marca, el mismo cuadre sí la vuelve a asociar → la marca es lo que lo evita
    const d = { ...(cab(A).datos as Row) };
    delete d.facturas_excluidas;
    cab(A).datos = d;
    await h("adm", "migo_cuadre_hora", {});
    assert.ok(linkDe(700133), "sin la marca el cruce automático vuelve a asociarla");
    assert.equal(linkDe(700133)!.factura, FAC);
  });

  it("la marca también se respeta cuando el cuadre corre al guardar un ticket (cuadreTrasTicket)", async () => {
    const { h, linkDe, ctx } = semilla({ bManual: false });
    await h("adm", "tk_factura_quitar", { clave: A, confirmar: true });
    const { cuadreTrasTicket } = await import("./migo_cuadre_api.ts");
    const x = await cuadreTrasTicket(ctx, "Emilia (admin)");
    assert.equal(x.ok, true, JSON.stringify(x));
    assert.equal(linkDe(700133), undefined);
  });

  it("asociar a mano otra vez (Asociar factura) es explícito: limpia la marca y vuelve a asociar", async () => {
    const { h, linkDe, cab } = semilla({ bManual: false });
    await h("adm", "tk_factura_quitar", { clave: A, confirmar: true });
    assert.equal(linkDe(700133), undefined);
    const r = await h("adm", "tk_factura_ligar", { clave: A, factura: "3119", confirmar: true });
    assert.equal(r.ok, true, String(r.error));
    assert.equal(linkDe(700133)!.tipo, "manual");
    assert.equal((cab(A).datos as Row).factura, FAC);
    assert.equal((cab(A).datos as Row).facturas_excluidas, undefined, "la marca de esa factura se limpia");
    await h("adm", "migo_cuadre_hora", {});
    assert.ok(linkDe(700133), "el vínculo manual sobrevive");
  });

  it("la factura quitada no se vuelve a sugerir en el ticket", async () => {
    const { db, h, cab, borr } = semilla({ bManual: false });
    const t = db.tables.get("tickets")!.find((x) => x.so_num === A)!;
    const ctx = { db, now: new Date("2026-12-09T10:00:00-05:00") } as unknown as Ctx;
    // sin factura, sin marca y con la factura libre (borrador pendiente, sin vínculos): se sugiere
    Object.assign(borr(), { estado: "pendiente", ticket_id: null, ticket_clave: null, tickets_vinculados: [] });
    db.tables.set("beta_cuadre_link", []);
    const d0 = { ...(cab(A).datos as Row) }; delete d0.factura; delete d0.pago_migo;
    const antes = await facturasSugeridas(ctx, { ...t, fecha: "2026-12-08" }, { ...cab(A), datos: d0 });
    assert.equal(antes.some((x) => x.factura === FAC), true, "control: sin marca se sugiere");
    const q = await h("adm", "tk_factura_quitar", { clave: A, confirmar: true });
    assert.equal(q.ok, true, String(q.error));
    Object.assign(borr(), { estado: "pendiente", ticket_id: null, ticket_clave: null, tickets_vinculados: [] });
    const despues = await facturasSugeridas(ctx, { ...t, fecha: "2026-12-08" }, cab(A));
    assert.equal(despues.some((x) => x.factura === FAC), false);
  });

  it("el total de la lista y el del ticket siguen iguales (y no cambian) después de quitar la factura", async () => {
    const { db, h } = semilla();
    db.tables.get("beta_tickets")!.find((x) => x.clave === A)!.lineas_beta = true;
    db.tables.get("beta_tickets")!.find((x) => x.clave === A)!.total = 61.42;
    db.tables.get("beta_ticket_lineas")!.push({ id: "l1", ticket_clave: A, orden: 1, tipo: "facial", sku: "02", nombre: "Facial Reparación", cantidad: 1, precio_unit: 61.42, total_linea: 61.42 });
    const totales = async () => {
      const g = await h("adm", "tk_get", { clave: A });
      assert.equal(g.ok, true, String(g.error));
      const lista = await h("adm", "tk_historial", { desde: "2026-12-08", hasta: "2026-12-08", offset: 0, limit: 50 });
      const fila = ((lista.items || lista.rows || lista.tickets || []) as Row[]).find((x) => String(x.so_num || x.clave) === A);
      assert.ok(fila, "el ticket sale en la lista: " + JSON.stringify(Object.keys(lista)));
      return { detalle: Number((g.totales as Row).total), lista: Number(fila!.total) };
    };
    const antes = await totales();
    assert.equal(antes.detalle, 61.42);
    assert.equal(antes.lista, antes.detalle);
    const r = await h("adm", "tk_factura_quitar", { clave: A, confirmar: true });
    assert.equal(r.ok, true, String(r.error));
    const despues = await totales();
    assert.equal(despues.detalle, 61.42);
    assert.equal(despues.lista, despues.detalle, "lista y ticket deben seguir iguales");
  });

  it("repetir la acción (ya sin factura) da error claro y no duplica marcas ni anulaciones", async () => {
    const { db, h, cab } = semilla({ bManual: false });
    const a = await h("adm", "tk_factura_quitar", { clave: A, confirmar: true });
    assert.equal(a.ok, true, String(a.error));
    const b = await h("adm", "tk_factura_quitar", { clave: A, confirmar: true });
    assert.match(String(b.error), /no tiene factura/i);
    assert.equal(((cab(A).datos as Row).facturas_excluidas as Row[]).length, 1);
    assert.equal(db.tables.get("beta_pagos")!.filter((x) => x.anulado === true).length, 1);
  });
});

describe("DEV-83 Quitar factura: el cruce respeta la marca", () => {
  const fac = (seq: number, cliente: string, total: number, lineas: Row[] = []): FacturaVivo => ({
    factura: "001-001-" + String(seq).padStart(9, "0"), seq, fecha: "2026-12-08", cliente, total, forma: "transferencia", lineas: lineas as never,
  });
  const tk = (id: number, extra: Row = {}): Row => ({
    id, clave: "TK-SO-" + id, so_num: "TK-SO-" + id, fecha: "2026-12-08", nombre: "Maria Elena", apellido: "Ruiz", estimado: 61.42, facturasExcluidas: [], ...extra,
  });

  it("seqsExcluidas / facturaExcluida: acepta textos u objetos y la marca no aplica si el ticket trae esa factura explícita", () => {
    assert.deepEqual([...seqsExcluidas({ facturasExcluidas: [{ factura: FAC }, "3120"] })].sort(), [3119, 3120]);
    assert.equal(facturaExcluida({ facturasExcluidas: [{ factura: FAC }] }, 3119), true);
    assert.equal(facturaExcluida({ facturasExcluidas: [{ factura: FAC }] }, 3118), false);
    assert.equal(facturaExcluida({ facturasExcluidas: [{ factura: FAC }], facturaBeta: FAC }, 3119), false);
    assert.equal(facturaExcluida({}, 3119), false);
    assert.equal(facturaExcluida({ facturasExcluidas: [{ factura: FAC }] }, null), false);
  });

  it("nombre+fecha+monto, ventana ±3 días y número: el par excluido no se asocia, otro ticket sí", () => {
    const f = fac(3119, "Maria Elena Ruiz", 61.42);
    const libre = cruzar([f], [tk(1)]);
    assert.equal(libre.length, 1, "sin marca se asocia");
    const excl = cruzar([f], [tk(1, { facturasExcluidas: [{ factura: FAC }] })]);
    assert.equal(excl.length, 0, "con marca no");
    const otro = cruzar([f], [tk(1, { facturasExcluidas: [{ factura: FAC }] }), tk(2)]);
    assert.deepEqual(otro.map((L) => L.ticket_id), [2], "el otro ticket sí se asocia");
    // día siguiente (ventana ±3 días)
    const sigLibre = cruzar([f], [tk(1, { fecha: "2026-12-09" })], { ventana: { desde: "" } });
    assert.equal(sigLibre.length, 1, "control: sin marca la ventana la asocia");
    const sig = cruzar([f], [tk(1, { fecha: "2026-12-09", facturasExcluidas: [{ factura: FAC }] })], { ventana: { desde: "" } });
    assert.equal(sig.length, 0);
    // número en el ticket: una marca no gana a una factura puesta a propósito
    const num = cruzar([f], [tk(1, { facturaBeta: FAC, facturasExcluidas: [{ factura: FAC }] })]);
    assert.equal(num.length, 1);
    assert.equal(num[0].tipo, "numero");
  });

  it("por SKU el mismo día: con marca el ticket no entra a la combinación de esa factura", () => {
    const lineas = [{ sku: "SUNSU-02", codigo: "SUNSU-02", producto: "FACIAL REPARACIÓN", cantidad: 1, total: 65 }];
    const f = fac(3119, "Ana Lopez", 65, lineas);
    const t1 = tk(1, { nombre: "Ana", apellido: "Lopez", estimado: 65, lineasDetalle: [{ sku: "SUNSU-02", codigo: "SUNSU-02", producto: "FACIAL REPARACIÓN", cantidad: 1, precio_unit: 65, total: 65 }] });
    assert.equal(cruzar([f], [t1]).length, 1, "control: por SKU se asocia");
    assert.equal(cruzar([f], [{ ...t1, facturasExcluidas: [{ factura: FAC }] }]).length, 0);
  });
});

describe("DEV-83 Quitar factura: pantalla", () => {
  const tk = file("mc-tickets.js");
  const bloque = tk.slice(tk.indexOf("window.SunsuQuitarFactura = function"), tk.indexOf("window.SunsuLigarFactura = function"));

  it("el botón está junto a Asociar/Cambiar factura, solo admin, solo con factura asociada", () => {
    assert.ok(bloque.length > 500, "existe el diálogo");
    assert.match(tk, /function puedeQuitarFactura\(\)/);
    assert.match(tk, /d && d\.admin && !d\.soloLectura && !\(t && t\.cancelado\) && typeof val === "function" && val\("factura"\)/);
    assert.match(tk, /id="mctk-quitar-fac-menu">Quitar factura</);
    assert.match(tk, /id="mctk-quitar-fac">Quitar factura</);
    const menu = tk.indexOf("mctk-ligar-fac-menu");
    assert.ok(tk.indexOf("mctk-quitar-fac-menu") > menu && tk.indexOf("mctk-quitar-fac-menu") - menu < 600, "junto a Asociar/Cambiar factura");
    assert.match(tk, /"#mctk-quitar-fac, #mctk-quitar-fac-menu"/);
  });

  it("confirma antes de actuar, pide motivo opcional y llama a la acción con confirmar", () => {
    assert.match(bloque, /Motivo \(opcional\)/);
    assert.match(bloque, /tk_factura_quitar", \{ clave: clave \}/);
    assert.match(bloque, /tk_factura_quitar", \{ clave: clave, motivo: \(mot\.value \|\| ""\)\.trim\(\), confirmar: true \}/);
    assert.match(bloque, /¿Quitar la factura/);
    assert.match(bloque, /Cancelar/);
  });

  it("nunca dice «ligar» en el texto de la pantalla", () => {
    assert.equal(/ligar/i.test(bloque), false);
    assert.equal(/ligar/i.test(tk.slice(tk.indexOf("function puedeQuitarFactura"), tk.indexOf("function accionesItemsHtml"))), false);
    assert.equal(/ligar/i.test("Quitar factura"), false);
  });

  it("la acción está registrada, con permiso de módulo y revisa admin en el servidor; la caché se subió", () => {
    assert.match(file("supabase/functions/api/index.ts"), /import "\.\/tk_quitar_factura_api\.ts";/);
    assert.match(file("supabase/functions/api/permisos.ts"), /tk_factura_quitar: "tickets"/);
    const api = file("supabase/functions/api/tk_quitar_factura_api.ts");
    assert.match(api, /extend\("tk_factura_quitar", ADMIN/);
    assert.match(api, /if \(!esAdmin\(ses\.rol\)\)/);
    assert.match(file("sw.js"), new RegExp('const CACHE = "' + CACHE + '"'));
    assert.match(file("index.html"), new RegExp('window\\.SUNSU_CACHE = "' + CACHE + '"'));
    assert.match(file("package.json"), /dev83_quitar_factura\.test\.ts/);
  });
});
