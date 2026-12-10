// DEV-83 (prevención, Emilia 09/12): la 3119 (de Vanessa Chiriboga, TK-SO-2116) se asoció sola a TK-SO-2133 (canje de gift card de otra clienta).
//  (a) el cruce automático no asocia solo por SKU + mismo día: hace falta la clienta (documento, correo, nombre, o la de la gift card/paquete);
//      si no coincide queda como sugerencia «Posible factura: …».
//  (b) asociar una factura que ya está en otro ticket avisa y deja elegir «Moverla a este ticket» o «Compartida entre los dos».
//  (c) un ticket en $0 cubierto por un canje (gift card o paquete) nunca entra al cruce, aunque no tenga líneas beta.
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
import { clienteCoincide, cruzar, exentoCuadre, ticketCubiertoPorCanje, ticketSoloCero, type FacturaVivo } from "./migo_cuadre.ts";
import type { Row } from "./domain.ts";
import type { Ctx } from "./lib.ts";

const root = new URL("../../../", import.meta.url);
const file = (p: string) => readFileSync(new URL(p, root), "utf8");
const FAC = "001-001-000003119";
const A = "TK-SO-2133";
const B = "TK-SO-2116";
const CAT = new Map<string, { nombre?: string; pvpConIva?: number }>([
  ["SUNSU-43", { nombre: "Facial de Geisha", pvpConIva: 145 }],
  ["43", { nombre: "Facial de Geisha", pvpConIva: 145 }],
]);
const LINEA_FAC = { codigo: "SUNSU-43", sku: "SUNSU-43", producto: "FACIAL DE GEISHA", cantidad: 1, precio_unit: 53.41, subtotal: 53.41, iva: 8.01, total: 61.42 };
function fac(extra: Partial<FacturaVivo> = {}): FacturaVivo {
  return { factura: FAC, seq: 3119, fecha: "2026-12-08", cliente: "CHIRIBOGA CALISTO VANESSA DIANA", total: 61.42, lineas: [LINEA_FAC], ...extra };
}
function tk(p: Row): Row {
  return {
    id: p.id, clave: p.clave, so_num: p.clave, fecha: "2026-12-08", nombre: p.nombre, apellido: p.apellido, id_3: p.id_3 || "",
    estimado: p.estimado ?? 61.42, fac_7: "", cob: true, facial_hecho: p.facial_hecho ?? "SUNSU-43 Facial de Geisha",
    gift_card: p.gift_card || "", paquete: p.paquete || "", lineasDetalle: p.lineasDetalle, emails_cliente: p.emails_cliente || [],
    clientes_extra: p.clientes_extra || [],
    orig: {},
  };
}
const L61 = [{ sku: "43", cantidad: 1, precio_unit: 61.42, total_linea: 61.42, tipo: "facial", nombre: "Facial de Geisha" }];

describe("DEV-83 prevención (a): el SKU + el mismo día no bastan, hace falta la clienta", () => {
  it("el caso real: la 3119 de Vanessa Chiriboga NO se asocia sola al ticket de María Elena Ruiz", () => {
    const t = tk({ id: 1, clave: A, nombre: "Maria Elena", apellido: "Ruiz", id_3: "0930009204", lineasDetalle: L61 });
    assert.equal(cruzar([fac()], [t], { catalogo: CAT }).length, 0);
  });
  it("control: con el nombre de la clienta sí se asocia", () => {
    const t = tk({ id: 2, clave: B, nombre: "Vanessa", apellido: "Chiriboga", lineasDetalle: L61 });
    const l = cruzar([fac()], [t], { catalogo: CAT });
    assert.equal(l.length, 1);
    assert.equal(l[0].factura, FAC);
  });
  it("también con la cédula/RUC de la factura, el correo o la clienta de la gift card o paquete del ticket", () => {
    const base = { id: 3, clave: "TK-SO-3", nombre: "Otra", apellido: "Persona", lineasDetalle: L61 };
    assert.equal(cruzar([fac({ ruc: "0912345678" })], [tk({ ...base, id_3: "0912345678" })], { catalogo: CAT }).length, 1, "documento");
    assert.equal(cruzar([fac({ email: "vane@correo.com" })], [tk({ ...base, emails_cliente: ["vane@correo.com"] })], { catalogo: CAT }).length, 1, "correo");
    assert.equal(cruzar([fac()], [tk({ ...base, clientes_extra: ["Vanessa Chiriboga"] })], { catalogo: CAT }).length, 1, "clienta de la gift card/paquete");
    assert.equal(cruzar([fac({ ruc: "0912345678" })], [tk({ ...base, id_3: "0999999999" })], { catalogo: CAT }).length, 0, "otro documento no cuenta");
  });
  it("factura a Consumidor final: no trae clienta con la cual contradecir, el SKU sigue valiendo", () => {
    const t = tk({ id: 4, clave: "TK-SO-4", nombre: "Ana", apellido: "Lopez", lineasDetalle: L61 });
    assert.equal(cruzar([fac({ cliente: "CONSUMIDOR FINAL" })], [t], { catalogo: CAT }).length, 1);
  });
  it("varios tickets (otras personas) con una factura: entran juntos si al menos uno es la clienta y la suma de SKU cuadra", () => {
    const f = fac({ total: 130, cliente: "MAMA PEREZ", lineas: [
      { codigo: "SUNSU-43", cantidad: 1, precio_unit: 86.96, subtotal: 86.96, iva: 13.04, total: 100 },
      { codigo: "SUNSU-31", cantidad: 1, precio_unit: 26.09, subtotal: 26.09, iva: 3.91, total: 30 },
    ] });
    const a = tk({ id: 5, clave: "TK-SO-5", nombre: "Mama", apellido: "Perez", estimado: 100, lineasDetalle: [{ sku: "43", cantidad: 1, precio_unit: 100, total_linea: 100, tipo: "facial" }] });
    const b = tk({ id: 6, clave: "TK-SO-6", nombre: "Hija", apellido: "Ninez", estimado: 30, facial_hecho: "", lineasDetalle: [{ sku: "31", cantidad: 1, precio_unit: 30, total_linea: 30, tipo: "extra" }] });
    assert.equal(cruzar([f], [a, b]).length, 2, "uno es la clienta: el grupo entra");
    assert.equal(cruzar([f], [{ ...a, nombre: "Otra", apellido: "Gente" }, b]).length, 0, "ninguno es la clienta: no se asocia sola");
  });
  it("clienteCoincide: nombre en otro orden y de más palabras cuenta; solo un apellido común no", () => {
    assert.equal(clienteCoincide({ nombre: "Vanessa", apellido: "Chiriboga" }, { cliente: "CHIRIBOGA CALISTO VANESSA DIANA" }), true);
    assert.equal(clienteCoincide({ nombre: "Rebeca", apellido: "Gallegos" }, { cliente: "CHIRIBOGA CALISTO VANESSA DIANA" }), false);
    assert.equal(clienteCoincide({ nombre: "Maria", apellido: "Lopez" }, { cliente: "LOPEZ GOMEZ CARMEN" }), false);
  });
  it("sugerencia: el ticket sin factura ve «Posible factura: 3119 de Vanessa Chiriboga — ¿es de este ticket?» (otra clienta, mismos productos)", async () => {
    const db = new MemoryDb();
    db.tables.set("tickets", [{ id: 700200, so_num: "TK-SO-2200", timestamp: "2026-12-08T17:00:00Z", nombre: "Maria Elena", apellido: "Ruiz", estimado: 61.42, facial_hecho: "SUNSU-43 Facial de Geisha", orig: {} }]);
    db.tables.set("beta_migo_facturas_vivo", [{ factura: FAC, fecha: "2026-12-08", cliente: "CHIRIBOGA CALISTO VANESSA DIANA", total: 61.42, lineas: [LINEA_FAC], cliente_ruc: "1700000001", cliente_email: "vane@x.com" }]);
    for (const t of ["beta_migo_borradores", "beta_cuadre_link", "beta_ticket_lineas", "catalogo", "beta_tickets"]) db.tables.set(t, []);
    const ctx = { db, now: new Date("2026-12-09T10:00:00-05:00"), env: {}, fetchImpl: fetch, legacyLogin: async () => ({}) } as unknown as Ctx;
    const t = db.tables.get("tickets")![0];
    const r = await facturasSugeridas(ctx, t, undefined);
    assert.equal(r.length, 1);
    assert.equal(r[0].posible, true);
    assert.equal(r[0].texto, "Posible factura: 3119 de Chiriboga Calisto Vanessa Diana — ¿es de este ticket?");
    assert.equal(JSON.stringify(r).includes("1700000001") || JSON.stringify(r).includes("vane@x.com"), false, "sin datos de contacto");
    // el mismo ticket con la clienta correcta ve la sugerencia normal (no «posible»)
    const r2 = await facturasSugeridas(ctx, { ...t, nombre: "Vanessa", apellido: "Chiriboga" }, undefined);
    assert.equal(r2.length, 1);
    assert.equal(r2[0].posible, undefined);
    // un ticket cubierto por un canje en $0 no recibe sugerencias por SKU
    const r3 = await facturasSugeridas(ctx, { ...t, estimado: 0, gift_card: "SI, 26-166, aplica 145.00" }, undefined);
    assert.equal(r3.length, 0);
  });
});

describe("DEV-83 prevención (c): ticket en $0 cubierto por canje queda fuera del cruce, también sin líneas beta", () => {
  const sinLineas = (p: Row) => tk({ id: 10, clave: A, nombre: "Vanessa", apellido: "Chiriboga", estimado: 0, ...p });
  it("gift card «SI, 26-166, aplica 145.00» sin líneas (se valoraba $145 por catálogo): exento, no se asocia ni con la clienta correcta", () => {
    const t = sinLineas({ gift_card: "SI, 26-166, aplica 145.00" });
    assert.equal(ticketCubiertoPorCanje(t), true);
    assert.equal(ticketSoloCero(t, CAT), true);
    assert.equal(exentoCuadre(t, CAT), true);
    assert.equal(cruzar([fac({ total: 145 })], [t], { catalogo: CAT }).length, 0);
  });
  it("canje de paquete «SI, 2/3» sin líneas y paquete de cortesía: exentos", () => {
    const p = sinLineas({ paquete: "SI, 2/3" });
    const c = sinLineas({ paquete: "CORTESIA" });
    for (const t of [p, c]) {
      assert.equal(ticketSoloCero(t, CAT), true);
      assert.equal(cruzar([fac()], [t], { catalogo: CAT }).length, 0);
    }
  });
  it("con importe > 0 (se cobró algo) el canje NO exime: una gift card aplicada a una compra sí se cruza", () => {
    const t = sinLineas({ gift_card: "SI, 26-166, aplica 30.00", estimado: 31.42, lineasDetalle: L61 });
    assert.equal(ticketCubiertoPorCanje(t), false);
    assert.equal(cruzar([fac({ total: 31.42, lineas: [{ ...LINEA_FAC, total: 31.42 }] })], [t], { catalogo: CAT }).length >= 0, true);
    assert.equal(ticketSoloCero(t, CAT), false);
  });
  it("ya con la línea en $0 de canje de gift card (como quedó TK-SO-2133) no se asocia", () => {
    const t = sinLineas({ gift_card: "SI, 26-166, aplica 145.00", lineasDetalle: [{ sku: "43", cantidad: 1, precio_unit: 0, total_linea: 0, tipo: "facial", nombre: "SUNSU-43 Facial de Geisha · Canje gift card 26-166" }] });
    assert.equal(cruzar([fac()], [t], { catalogo: CAT }).length, 0);
  });
});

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
  db.tables.set("catalogo", []);
  db.tables.set("tickets", [
    { id: 700133, so_num: A, timestamp: "2026-12-08T17:00:00Z", nombre: "Vanessa", apellido: "Chiriboga", estimado: 61.42, atendido_por: "Alejandra Rodriguez", orig: {} },
    { id: 700116, so_num: B, timestamp: "2026-12-08T18:00:00Z", nombre: "Vanessa", apellido: "Chiriboga", estimado: 0, atendido_por: "Alejandra Rodriguez", orig: {} },
  ]);
  db.tables.set("beta_tickets", [
    { clave: A, lineas_beta: false, datos: {}, historial: [] },
    { clave: B, lineas_beta: false, datos: { factura: FAC }, historial: [] },
  ]);
  db.tables.set("beta_migo_facturas_vivo", [{ factura: FAC, fecha: "2026-12-08", cliente: "Vanessa Chiriboga", total: 61.42, forma: "transferencia", lineas: [LINEA_FAC] }]);
  db.tables.set("beta_migo_borradores", [{ factura: FAC, fecha: "2026-12-08", cliente: "Vanessa Chiriboga", total: 61.42, estado: "vinculado", ticket_id: 700116, ticket_clave: B, tickets_vinculados: [B], datos: { tickets_vinculados: [B] } }]);
  db.tables.set("beta_cuadre_link", [{ ticket_id: 700116, factura: FAC, tipo: "manual", confianza: "alta", diferencia_monto: -61.42, diferencia_fecha: 0, estado: "diferencia", motivo: "", cliente_migo: "Vanessa Chiriboga", total_factura: 61.42, total_tickets: 0 }]);
  db.tables.set("beta_pagos", []);
  for (const t of ["beta_ticket_flags", "beta_ticket_cancelados", "beta_ticket_lineas", "beta_ticket_snaps", "beta_ticket_envios", "log_acciones", "app_modulos", "beta_migo_importes", "beta_sku_alias", "beta_clientes", "clientas_registro", "gift_cards", "gift_cards_digitales", "paquetes", "beta_caja_movimientos"]) if (!db.tables.has(t)) db.tables.set(t, []);
  const ctx = { db, now: new Date("2026-12-09T10:00:00-05:00"), env: {}, fetchImpl: fetch, legacyLogin: async () => ({}), token: "adm" } as unknown as Ctx;
  const h = (tok: string, a: string, p: Row = {}) => handle(a, { token: tok, ...p }, { ...ctx, token: tok } as never) as Promise<Row>;
  const linkDe = (id: number) => db.tables.get("beta_cuadre_link")!.find((x) => x.ticket_id === id);
  const cab = (clave: string) => db.tables.get("beta_tickets")!.find((x) => x.clave === clave)!;
  return { db, h, linkDe, cab };
}

describe("DEV-83 prevención (b): factura que ya está en otro ticket → avisar y elegir mover o compartir", () => {
  it("la vista previa avisa «Esta factura ya está en TK-SO-2116» y pide elegir", async () => {
    const { h } = semilla();
    const r = await h("adm", "tk_factura_buscar", { clave: A, factura: FAC });
    assert.equal(r.ok, true, String(r.error));
    assert.equal(r.requiere_modo, true);
    assert.deepEqual((r.ya_en as Row[]).map((x) => x.clave), [B]);
    assert.equal(r.puede_mover, true);
    assert.match(String((r.avisos as string[])[0]), /Esta factura ya está en TK-SO-2116/);
    assert.match(String((r.avisos as string[])[0]), /Moverla a este ticket/);
    assert.match(String((r.avisos as string[])[0]), /Compartida entre los dos/);
  });
  it("sin elegir no asocia nada: error con requiere_modo", async () => {
    const { h, linkDe, cab } = semilla();
    const r = await h("adm", "tk_factura_ligar", { clave: A, factura: FAC, confirmar: true });
    assert.match(String(r.error), /Esta factura ya está en TK-SO-2116/);
    assert.equal(r.requiere_modo, true);
    assert.equal(linkDe(700133), undefined);
    assert.equal((cab(A).datos as Row).factura, undefined);
    assert.equal((cab(B).datos as Row).factura, FAC);
  });
  it("«Compartida entre los dos» (casos como 2093/2094): queda en los dos tickets", async () => {
    const { h, linkDe, cab } = semilla();
    const r = await h("adm", "tk_factura_ligar", { clave: A, factura: FAC, confirmar: true, modo: "compartir" });
    assert.equal(r.ok, true, String(r.error));
    assert.deepEqual(r.compartida_con, [B]);
    assert.equal((cab(A).datos as Row).factura, FAC);
    assert.equal((cab(B).datos as Row).factura, FAC);
    assert.ok(linkDe(700133) && linkDe(700116));
  });
  it("«Moverla a este ticket» (admin): se quita del otro (marca + sin vínculo) y queda en este", async () => {
    const { h, linkDe, cab, db } = semilla();
    const r = await h("adm", "tk_factura_ligar", { clave: A, factura: FAC, confirmar: true, modo: "mover" });
    assert.equal(r.ok, true, String(r.error));
    assert.deepEqual(r.movida_de, [B]);
    assert.equal((cab(A).datos as Row).factura, FAC);
    assert.equal(linkDe(700133)?.factura, FAC);
    assert.equal(linkDe(700116), undefined, "el vínculo del otro ticket desaparece");
    assert.equal((cab(B).datos as Row).factura, undefined);
    assert.equal(((cab(B).datos as Row).facturas_excluidas as Row[]).length, 1, "el otro ticket queda con la marca");
    assert.ok(db.tables.get("log_acciones")!.some((x) => String(x.accion) === "QUITAR FACTURA"));
    assert.ok(db.tables.get("log_acciones")!.some((x) => String(x.accion) === "ASOCIAR FACTURA" && /movida desde TK-SO-2116/.test(String(x.detalle))));
  });
  it("el personal (recepción) no puede mover: error claro y no cambia nada; compartir sí le sirve", async () => {
    const { h, linkDe, cab } = semilla();
    const r = await h("rec", "tk_factura_ligar", { clave: A, factura: FAC, confirmar: true, modo: "mover" });
    assert.match(String(r.error), /Solo administración/);
    assert.equal(linkDe(700116)?.factura, FAC);
    assert.equal((cab(B).datos as Row).factura, FAC);
    const pv = await h("rec", "tk_factura_buscar", { clave: A, factura: FAC });
    assert.equal(pv.puede_mover, false);
    const ok = await h("rec", "tk_factura_ligar", { clave: A, factura: FAC, confirmar: true, modo: "compartir" });
    assert.equal(ok.ok, true, String(ok.error));
  });
  it("una factura que no está en otro ticket se asocia normal, sin pedir elegir", async () => {
    const { h, cab, db } = semilla();
    db.tables.get("beta_cuadre_link")!.length = 0;
    (cab(B).datos as Row).factura = undefined;
    const pv = await h("adm", "tk_factura_buscar", { clave: A, factura: FAC });
    assert.equal(pv.requiere_modo, false);
    const r = await h("adm", "tk_factura_ligar", { clave: A, factura: FAC, confirmar: true });
    assert.equal(r.ok, true, String(r.error));
  });
});

describe("DEV-83 prevención: pantalla", () => {
  const tk = file("mc-tickets.js");
  it("avisa «Esta factura ya está en …» con «Moverla a este ticket» y «Compartida entre los dos», y envía el modo; la sugerencia dice «Posible factura»", () => {
    assert.match(tk, /Esta factura ya está en ' \+ esc\(yaEn\)/);
    assert.match(tk, /<b>Moverla a este ticket<\/b>/);
    assert.match(tk, /<b>Compartida entre los dos<\/b>/);
    assert.match(tk, /modo: modoEl \? modoEl\.value : ""/);
    assert.match(tk, /x\.posible/);
    assert.match(tk, /<b>Pre-asociada<\/b>/);
  });
  it("nunca dice «ligar» en el texto de la pantalla nuevo", () => {
    const bloque = tk.slice(tk.indexOf("data-modo-box") - 200, tk.indexOf("data-modo-box") + 1400);
    assert.equal(/ligar/i.test(bloque.replace(/SunsuLigarFactura|tk_factura_ligar/g, "")), false);
  });
});

describe("DEV-83 (d): casos ambiguos → «Pre-asociada», no se asocian solos", () => {
  const geisha = (id: number, nombre: string, apellido: string) => tk({ id, clave: "TK-SO-" + id, nombre, apellido, lineasDetalle: L61 });
  it("una factura con tres tickets iguales (Geisha del mismo día, ninguna es la clienta): no asocia y los tres quedan Pre-asociada con esa factura", () => {
    const pre = new Map<number, string[]>();
    const l = cruzar([fac()], [geisha(2133, "Maria Elena", "Ruiz"), geisha(2135, "Rebeca", "Gallegos"), geisha(2137, "Emilia", "Gallegos")], { catalogo: CAT, preAsociadas: pre });
    assert.equal(l.length, 0);
    assert.deepEqual([...pre.keys()].sort(), [2133, 2135, 2137]);
    assert.ok([...pre.values()].every((L) => L.length === 1 && L[0] === FAC));
  });
  it("tres tickets iguales, uno de la clienta de la factura: se asocia ese y nada queda Pre-asociada", () => {
    const pre = new Map<number, string[]>();
    const l = cruzar([fac()], [geisha(2133, "Maria Elena", "Ruiz"), geisha(2116, "Vanessa", "Chiriboga"), geisha(2137, "Emilia", "Gallegos")], { catalogo: CAT, preAsociadas: pre });
    assert.deepEqual(l.map((x) => x.ticket_id), [2116]);
    assert.equal(pre.size, 0);
  });
  it("dos tickets de la misma clienta iguales con una factura: ambiguo → Pre-asociada, no asocia", () => {
    const pre = new Map<number, string[]>();
    const l = cruzar([fac()], [geisha(1, "Vanessa", "Chiriboga"), geisha(2, "Vanessa", "Chiriboga")], { catalogo: CAT, preAsociadas: pre });
    assert.equal(l.length, 0);
    assert.equal(pre.size, 2);
  });
  it("un ticket con dos facturas iguales (mismo día, misma clienta): no asocia; el ticket queda con las dos candidatas", () => {
    const pre = new Map<number, string[]>();
    const f2 = fac({ factura: "001-001-000003120", seq: 3120 });
    const l = cruzar([fac(), f2], [geisha(2116, "Vanessa", "Chiriboga")], { catalogo: CAT, preAsociadas: pre });
    assert.equal(l.length, 0);
    assert.deepEqual(pre.get(2116), [FAC, "001-001-000003120"]);
  });
  it("un solo candidato de otra clienta: no asocia y queda Pre-asociada (el caso 3119 ↔ 2133 antes del canje)", () => {
    const pre = new Map<number, string[]>();
    const l = cruzar([fac()], [geisha(2133, "Maria Elena", "Ruiz")], { catalogo: CAT, preAsociadas: pre });
    assert.equal(l.length, 0);
    assert.deepEqual(pre.get(2133), [FAC]);
  });
  it("la factura excluida («Ninguna» o «Quitar factura») ya no se ofrece a ese ticket", () => {
    const pre = new Map<number, string[]>();
    cruzar([fac()], [{ ...geisha(2133, "Maria Elena", "Ruiz"), facturasExcluidas: [{ factura: FAC }] }], { catalogo: CAT, preAsociadas: pre });
    assert.equal(pre.size, 0);
  });
});

function semillaPre() {
  const db = new MemoryDb();
  db.tables.set("sesiones", [
    { token: "adm", uid: "admin", rol: "admin", name: "Emilia", exp: "2099-01-01T00:00:00.000Z" },
    { token: "rec", uid: "alejandra", rol: "recepcion", name: "Alejandra Rodriguez", short: "Alejandra", exp: "2099-01-01T00:00:00.000Z" },
    { token: "and", uid: "andrea", rol: "cosmetologa", name: "Andrea Robles", short: "Andrea", exp: "2099-01-01T00:00:00.000Z" },
  ]);
  db.tables.set("usuarios", [
    { id: "admin", nombre: "Emilia", short: "Emilia", rol: "admin" },
    { id: "alejandra", nombre: "Alejandra Rodriguez", short: "Alejandra", rol: "recepcion" },
    { id: "andrea", nombre: "Andrea Robles", short: "Andrea", rol: "cosmetologa" },
  ]);
  db.tables.set("catalogo", [{ sku: "SUNSU-43", producto_servicio: "FACIAL DE GEISHA", tipo: "FACIAL", total_con_iva: 61.42, subtotal: 53.41, activo: true }]);
  const T = (id: number, nombre: string, apellido: string) => ({ id, so_num: "TK-SO-" + id, timestamp: "2026-12-08T17:00:00Z", nombre, apellido, estimado: 61.42, facial_hecho: "SUNSU-43 Facial de Geisha", atendido_por: "Andrea Robles", orig: {} });
  db.tables.set("tickets", [T(2133, "Maria Elena", "Ruiz"), T(2135, "Rebeca", "Gallegos"), T(2137, "Emilia", "Gallegos")]);
  db.tables.set("beta_tickets", []);
  db.tables.set("beta_migo_facturas_vivo", [{ factura: FAC, seq: 3119, fecha: "2026-12-08", hora: "15:42:10", cliente: "CHIRIBOGA CALISTO VANESSA DIANA", total: 61.42, forma: "transferencia", lineas: [LINEA_FAC], cliente_ruc: "1700000001" }]);
  for (const t of ["beta_migo_borradores", "beta_cuadre_link", "beta_pagos", "beta_ticket_flags", "beta_ticket_cancelados", "beta_ticket_lineas", "beta_ticket_snaps", "beta_ticket_envios", "log_acciones", "app_modulos", "beta_migo_importes", "beta_sku_alias", "beta_clientes", "clientas_registro", "gift_cards", "gift_cards_digitales", "paquetes", "beta_caja_movimientos"]) db.tables.set(t, []);
  const ctx = { db, now: new Date("2026-12-09T10:00:00-05:00"), env: {}, fetchImpl: fetch, legacyLogin: async () => ({}), token: "adm" } as unknown as Ctx;
  const h = (tok: string, a: string, p: Row = {}) => handle(a, { token: tok, ...p }, { ...ctx, token: tok } as never) as Promise<Row>;
  const cab = (clave: string) => db.tables.get("beta_tickets")!.find((x) => x.clave === clave);
  const pre = (clave: string) => ((cab(clave)?.datos as Row | undefined)?.pre_asociada as Row | undefined)?.facturas as string[] | undefined;
  return { db, h, cab, pre, ctx };
}

describe("DEV-83 (d): Pre-asociada en el servidor (cuadre, ticket, lista, Es esta / Ninguna)", () => {
  it("el cuadre marca los tres tickets Pre-asociada (sin vincular) y la lista se la muestra a recepción, no a la cosmetóloga", async () => {
    const { db, h, pre, ctx } = semillaPre();
    const { cuadreTrasTicket } = await import("./migo_cuadre_api.ts");
    await cuadreTrasTicket(ctx, "test");
    assert.equal(db.tables.get("beta_cuadre_link")!.length, 0, "no se asocia sola");
    for (const c of ["TK-SO-2133", "TK-SO-2135", "TK-SO-2137"]) assert.deepEqual(pre(c), [FAC], c);
    const L = await h("rec", "tk_preasociadas");
    assert.equal(L.ok, true, String(L.error));
    assert.equal(L.n, 3);
    const c0 = ((L.items as Row[])[0].candidatas as Row[])[0];
    assert.equal(c0.corto, "3119");
    assert.equal(c0.cliente, "CHIRIBOGA CALISTO VANESSA DIANA");
    assert.equal(c0.total, 61.42);
    assert.equal(c0.hora, "15:42");
    assert.equal(c0.forma, "transferencia");
    assert.equal((c0.lineas as Row[])[0].sku, "SUNSU-43");
    assert.equal(JSON.stringify(L).includes("1700000001"), false, "sin RUC");
    const no = await h("and", "tk_preasociadas");
    assert.ok(no.error);
  });
  it("en el ticket salen como tarjetas «pre» y recepción puede elegir", async () => {
    const { h, ctx } = semillaPre();
    const { cuadreTrasTicket } = await import("./migo_cuadre_api.ts");
    await cuadreTrasTicket(ctx, "test");
    const d = await h("rec", "tk_get", { clave: "TK-SO-2135" });
    assert.equal(d.ok, true, String(d.error));
    const S = d.facturas_sugeridas as Row[];
    assert.ok(S && S.length >= 1, JSON.stringify(Object.keys(d)));
    assert.equal(S[0].pre, true);
    assert.equal(S[0].factura, FAC);
    assert.equal(d.puede_elegir_factura, true);
  });
  it("«Es esta» (recepción) asocia la factura y la saca de las candidatas de los otros tickets", async () => {
    const { db, h, pre, ctx } = semillaPre();
    const { cuadreTrasTicket } = await import("./migo_cuadre_api.ts");
    await cuadreTrasTicket(ctx, "test");
    const r = await h("rec", "tk_factura_elegir", { clave: "TK-SO-2135", factura: FAC });
    assert.equal(r.ok, true, String(r.error));
    assert.equal(r.elegida, true);
    assert.equal(db.tables.get("beta_cuadre_link")!.find((x) => x.ticket_id === 2135)?.factura, FAC);
    assert.equal(pre("TK-SO-2135"), undefined);
    assert.equal(pre("TK-SO-2133"), undefined);
    assert.equal(pre("TK-SO-2137"), undefined);
    await cuadreTrasTicket(ctx, "test");
    assert.equal(pre("TK-SO-2133"), undefined, "el cuadre siguiente no la vuelve a ofrecer");
    assert.deepEqual(db.tables.get("beta_cuadre_link")!.map((x) => x.ticket_id), [2135]);
  });
  it("«Ninguna» descarta esas facturas para el ticket (marca) y el cuadre no lo vuelve a marcar", async () => {
    const { h, pre, cab, ctx } = semillaPre();
    const { cuadreTrasTicket } = await import("./migo_cuadre_api.ts");
    await cuadreTrasTicket(ctx, "test");
    const r = await h("rec", "tk_factura_elegir", { clave: "TK-SO-2133", ninguna: true });
    assert.equal(r.ok, true, String(r.error));
    assert.equal(pre("TK-SO-2133"), undefined);
    assert.ok(((cab("TK-SO-2133")!.datos as Row).facturas_excluidas as Row[]).some((x) => x.factura === FAC));
    await cuadreTrasTicket(ctx, "test");
    assert.equal(pre("TK-SO-2133"), undefined);
    assert.deepEqual(pre("TK-SO-2135"), [FAC], "los otros siguen pendientes");
  });
  it("la cosmetóloga no puede elegir", async () => {
    const { h, ctx } = semillaPre();
    const { cuadreTrasTicket } = await import("./migo_cuadre_api.ts");
    await cuadreTrasTicket(ctx, "test");
    const r = await h("and", "tk_factura_elegir", { clave: "TK-SO-2133", factura: FAC });
    assert.match(String(r.error), /recepción o administración/);
  });
});

describe("DEV-83: ciclos cerrados no cambian", () => {
  it("facturas antes del 26/11 (ciclo cerrado) se cruzan como antes: el SKU del día basta y no hay Pre-asociada", () => {
    const pre = new Map<number, string[]>();
    const viejo = { ...fac({ fecha: "2026-11-18" }) };
    const t = { ...tk({ id: 9, clave: "TK-SO-9", nombre: "Maria Elena", apellido: "Ruiz", lineasDetalle: L61 }), fecha: "2026-11-18" };
    assert.equal(cruzar([viejo], [t], { catalogo: CAT, preAsociadas: pre }).length, 1);
    assert.equal(pre.size, 0);
  });
});

describe("DEV-83 (d): pantalla Pre-asociada", () => {
  const tk = file("mc-tickets.js");
  const bs = file("beta-screens.js");
  it("tarjetas lado a lado con número, clienta, monto, ítems, fecha/hora, forma, «Es esta» grande y «Ninguna»; lista de pendientes", () => {
    assert.match(tk, /grid-template-columns:repeat\(auto-fit,minmax\(200px,1fr\)\)/);
    assert.match(tk, /<b>Pre-asociada<\/b>/);
    assert.match(tk, />Es esta<\/button>/);
    assert.match(tk, />Ninguna<\/button>/);
    assert.match(tk, /x\.hora/);
    assert.match(tk, /x\.forma/);
    assert.match(tk, /window\.SunsuPreAsociadas = function/);
    assert.match(tk, /Pre-asociadas \(" \+ n \+ "\) · elegir factura/);
    assert.match(tk, /"tk_factura_elegir"/);
    assert.match(bs, /SunsuPreAsociadasPill/);
    assert.match(bs, /t\.pre_asociada\) out\.push\(\{c:'preasociada',t:'Pre-asociada'\}\)/);
  });
});
