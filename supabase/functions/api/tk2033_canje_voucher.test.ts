// TK2033 (Emilia 28/11, Ana Sofía Taco): canje de paquete con diferencia pagada con tarjeta.
// 1) el canje siempre se guarda en la beta con su línea $0; 2) la diferencia por mejora se agrega desde la factura asociada;
// 3) el área del voucher aparece con factura de tarjeta sin pago; 4) sugerencias de factura ±3 días; 5) «Vacante» nunca es cosmetóloga.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { MemoryDb } from "./db.ts";
import { handle } from "./handlers.ts";
import "./tickets_lista_api.ts";
import "./migo_cuadre_api.ts";
import "./tk_ligar_factura_api.ts";
import { aDiferenciaMejora, debeGuardarCanjeBeta, diferenciaPosible } from "./canje_beta.ts";
import { asigDe, cosmDeCita, esVacante } from "./borradores_asig.ts";
import { limpiarCacheAcuity } from "./acuity.ts";
import { pagosFaltanFoto } from "./tickets_beta_api.ts";
import { lineasDeFacturaATicket, vincularBorradorATicket } from "./migo_cuadre_api.ts";
import type { Row } from "./domain.ts";
import type { Ctx } from "./lib.ts";

const FAC = "001-001-000003048";
const CANJE = "SUNSU-40 Facial Reset 3x1 · Canje paquete PACK-183 · sesión 3/3";

function semilla(extra: { ticketsExtra?: Row[]; fetchImpl?: typeof fetch; env?: Record<string, string> } = {}) {
  const db = new MemoryDb();
  db.tables.set("sesiones", [
    { token: "adm", uid: "admin", rol: "admin", name: "Emilia", exp: "2099-01-01T00:00:00.000Z" },
    { token: "evy", uid: "evelyn", rol: "cosmetologa", name: "Evelyn Pilco", short: "Evelyn", exp: "2099-01-01T00:00:00.000Z" },
  ]);
  db.tables.set("usuarios", [
    { id: "admin", nombre: "Emilia", short: "Emilia", rol: "admin" },
    { id: "evelyn", nombre: "Evelyn Pilco", short: "Evelyn", rol: "cosmetologa" },
  ]);
  db.tables.set("catalogo", [
    { sku: "SUNSU-40", producto_servicio: "FACIAL RESET 3X1", tipo: "FACIAL", total_con_iva: 65, subtotal: 56.52, activo: true },
  ]);
  db.tables.set("tickets", [
    { id: 700001, so_num: "TK-SO-2033", beta_num: "TK-20261127-1", timestamp: "2026-11-27T23:50:00Z", nombre: "Ana Sofia", apellido: "Taco", id_3: "1700000001", estimado: 0, paquete: "SI, 3/3", facial_hecho: "SUNSU-40 Facial Reset 3x1", atendido_por: "Evelyn Pilco", orig: {} },
    ...(extra.ticketsExtra || []),
  ]);
  db.tables.set("paquetes", [
    { id: 164, sheet_row: 166, beta_codigo: "PACK-183", dia: 1, mes: 11, ano: 2026, cedula: "1700000001", nombres: "Ana Sofia", apellidos: "Taco", sku: "SUNSU-40", paquete: "SUNSU-40 x3 Facial Reset", total: 3, usos: [{ slot: 1, usado: true, fecha: "2026-11-01" }, { slot: 2, usado: true, fecha: "2026-11-10" }, { slot: 3, usado: true, fecha: "2026-11-27" }], orig: {} },
  ]);
  db.tables.set("beta_tickets", [{ clave: "TK-SO-2033", lineas_beta: true, datos: {}, historial: [] }]);
  db.tables.set("beta_ticket_lineas", [
    { id: "l1", ticket_clave: "TK-SO-2033", orden: 1, tipo: "facial", sku: "40", nombre: CANJE, cantidad: 1, precio_unit: 0, total_linea: 0, comision: 0 },
  ]);
  db.tables.set("beta_migo_facturas_vivo", [
    { factura: FAC, fecha: "2026-11-27", cliente: "Ana Sofia Taco", total: 34.88, forma: "tarjeta", cliente_telefono: "0999999999", cliente_email: "ana@example.com",
      lineas: [{ sku: "SUNSU-40", codigo: "SUNSU-40", producto: "FACIAL RESET 3X1", cantidad: 1, precio_unit: 56.52, total: 30.33 }] },
    { factura: "001-001-000003040", fecha: "2026-11-27", cliente: "Otra Persona", total: 34.88, forma: "tarjeta", lineas: [] },
    { factura: "001-001-000003000", fecha: "2026-11-10", cliente: "Ana Sofia Taco", total: 20, forma: "efectivo", lineas: [] },
  ]);
  db.tables.set("beta_migo_borradores", [
    { factura: FAC, fecha: "2026-11-27", cliente: "Ana Sofia Taco", total: 34.88, forma: "tarjeta", estado: "pendiente", asignado_a: "Vacante", datos: {} },
  ]);
  for (const t of ["beta_cuadre_link", "beta_ticket_flags", "beta_ticket_cancelados", "beta_ticket_snaps", "beta_ticket_envios", "beta_pagos", "log_acciones", "app_modulos",
    "beta_migo_importes", "beta_sku_alias", "beta_clientes", "clientas_registro", "beta_paquete_ajustes", "erp_productos", "cosmetologas", "config_comisiones"]) if (!db.tables.has(t)) db.tables.set(t, []);
  const ctx = { db, now: new Date("2026-11-28T10:00:00-05:00"), env: extra.env || {}, fetchImpl: extra.fetchImpl || fetch, legacyLogin: async () => ({}), token: "adm" } as unknown as Ctx;
  const h = (tok: string, a: string, p: Row = {}) => handle(a, { token: tok, ...p }, { ...ctx, token: tok } as never) as Promise<Row>;
  return { db, h, ctx };
}

describe("TK2033: canje con diferencia por mejora", () => {
  it("el alta de un canje sin cobro se guarda en la beta (solo si es un canje $0 limpio)", () => {
    const canje = { tipo: "facial", sku: "40", nombre: CANJE, cantidad: 1, precio_unit: 0 };
    assert.equal(debeGuardarCanjeBeta({ estimado: 0 }, [canje]), true);
    assert.equal(debeGuardarCanjeBeta({ estimado: 0, vincular_borrador: "001-001-000000001" }, [canje]), false, "con factura las líneas salen de la factura");
    assert.equal(debeGuardarCanjeBeta({ estimado: 30 }, [canje]), false, "con cobro sigue el flujo normal");
    assert.equal(debeGuardarCanjeBeta({ estimado: 0 }, [canje, { tipo: "extra", sku: "14", nombre: "Ampolla", precio_unit: 0 }]), false);
    assert.equal(debeGuardarCanjeBeta({ estimado: 0 }, [{ ...canje, nombre: "Facial normal" }]), false);
  });

  it("crearTicket con canje de paquete deja cabecera beta y línea $0 de canje aunque el total sea $0", async () => {
    const { db, h } = semilla();
    db.tables.set("tickets", []);
    db.tables.set("beta_tickets", []);
    db.tables.set("beta_ticket_lineas", []);
    const r = await h("adm", "crearTicket", {
      nombre: "Ana Sofia", apellido: "Taco", cedula: "1700000001", id_3: "1700000001", cosmetologa: "Evelyn Pilco", atendido_por: "Evelyn Pilco",
      facial: "SUNSU-40 Facial Reset 3x1", cobro: "paquete", colQ: "SI, 3/3", estimado: 0, facialPrecio: 0,
      paqPick: { fila: 166, idx: 2, total: 3, nombre: "PACK-183", codigo: "PACK-183" }, ignorar_borrador: true,
    });
    assert.ok(!r.error, String(r.error));
    const L = db.tables.get("beta_ticket_lineas") as Row[];
    const cab = db.tables.get("beta_tickets") as Row[];
    assert.equal(cab.length, 1, JSON.stringify(r).slice(0, 400));
    assert.equal(cab[0].lineas_beta, true);
    assert.equal(L.length, 1);
    assert.match(String(L[0].nombre), /Canje paquete PACK-183 · sesión 3\/3/);
    assert.equal(Number(L[0].precio_unit), 0);
    assert.equal(Number(cab[0].total || 0), 0);
  });

  it("al pasar la factura al ticket, el facial rebajado del mismo canje es «Diferencia por mejora de paquete» (servicio, comisión $0)", () => {
    const canje = { tipo: "facial", sku: "40", nombre: CANJE, precio_unit: 0 };
    const fac = [
      { tipo: "facial", sku: "40", nombre: "FACIAL RESET 3X1", cantidad: 1, precio_unit: 56.52, total_linea: 30.33 },
      { tipo: "extra", sku: "14", nombre: "AMPOLLA", cantidad: 1, precio_unit: 13.04, total_linea: 13.04 },
    ];
    const out = aDiferenciaMejora(fac, canje);
    assert.equal(out[0].tipo, "servicio");
    assert.equal(out[0].nombre, "Diferencia por mejora de paquete");
    assert.equal(out[0].precio_unit, 30.33);
    assert.equal(out[0].total_linea, 30.33);
    assert.equal(out[1].nombre, "AMPOLLA", "lo demás no cambia");
    // Facial a precio de lista = una venta normal, no una diferencia.
    const lleno = [{ tipo: "facial", sku: "40", nombre: "FACIAL RESET 3X1", cantidad: 1, precio_unit: 56.52, total_linea: 56.52 }];
    assert.deepEqual(aDiferenciaMejora(lleno, canje), lleno);
    assert.deepEqual(aDiferenciaMejora(fac, null), fac, "sin canje no se toca");
  });

  it("lineasDeFacturaATicket con ticket de canje: línea de canje $0 + diferencia", async () => {
    const { db, ctx } = semilla();
    db.tables.set("beta_ticket_lineas", []);
    db.tables.set("beta_tickets", []);
    const tk = (db.tables.get("tickets") as Row[])[0];
    const r = await lineasDeFacturaATicket(ctx, "test", FAC, { ...tk, clave: "TK-SO-2033" });
    assert.equal(r.ok, true, String(r.error));
    const L = ((db.tables.get("beta_ticket_lineas") || []) as Row[]).sort((a, b) => Number(a.orden) - Number(b.orden));
    assert.equal(L.length, 2);
    assert.match(String(L[0].nombre), /Canje paquete PACK-183/);
    assert.equal(L[1].nombre, "Diferencia por mejora de paquete");
    assert.equal(L[1].tipo, "servicio");
  });

  it("diferenciaPosible: solo si la factura trae ese facial y hay monto por agregar", () => {
    const lf = [{ sku: "SUNSU-40", total: 30.33 }];
    assert.deepEqual(diferenciaPosible({ canjeSku: "40", totalTicket: 0, totalFactura: 34.88, lineasFactura: lf }), { sku: "40", nombre: "Diferencia por mejora de paquete", monto: 34.88 });
    assert.equal(diferenciaPosible({ canjeSku: "40", totalTicket: 34.88, totalFactura: 34.88, lineasFactura: lf }), null);
    assert.equal(diferenciaPosible({ canjeSku: "40", totalTicket: 0, totalFactura: 34.88, lineasFactura: [{ sku: "SUNSU-02", total: 30 }] }), null);
    assert.equal(diferenciaPosible({ canjeSku: "", totalTicket: 0, totalFactura: 34.88, lineasFactura: lf }), null);
  });

  it("asociar factura: el admin ve la diferencia y la agrega (total del ticket sale de las líneas, comisión $0); el personal no la ve", async () => {
    const { db, h } = semilla();
    const pv = await h("adm", "tk_factura_buscar", { clave: "TK-SO-2033", factura: "3048" });
    assert.equal(pv.ok, true, String(pv.error));
    assert.deepEqual(pv.diferencia, { sku: "40", nombre: "Diferencia por mejora de paquete", monto: 34.88 });
    assert.equal(/0999999999|ana@example/.test(JSON.stringify(pv)), false);
    const pvStaff = await h("evy", "tk_factura_buscar", { clave: "TK-SO-2033", factura: "3048" });
    assert.equal(pvStaff.diferencia, undefined);
    const no = await h("evy", "tk_factura_ligar", { clave: "TK-SO-2033", factura: "3048", confirmar: true, aplicar_diferencia: true });
    assert.match(String(no.error), /administración|diferencia/i);
    const ok = await h("adm", "tk_factura_ligar", { clave: "TK-SO-2033", factura: "3048", confirmar: true, aplicar_diferencia: true });
    assert.equal(ok.ok, true, String(ok.error));
    assert.deepEqual(ok.diferencia_aplicada, { monto: 34.88 });
    const L = ((db.tables.get("beta_ticket_lineas") || []) as Row[]).filter((l) => l.ticket_clave === "TK-SO-2033").sort((a, b) => Number(a.orden) - Number(b.orden));
    assert.equal(L.length, 2);
    assert.equal(L[1].nombre, "Diferencia por mejora de paquete");
    assert.equal(Number(L[1].precio_unit), 34.88);
    assert.equal(Number(L[1].comision || 0), 0);
    const cab = (db.tables.get("beta_tickets") as Row[]).find((c) => c.clave === "TK-SO-2033")!;
    assert.equal(Number(cab.total), 34.88);
    assert.equal((cab.datos as Row).factura, FAC);
    // No se agrega dos veces.
    const otra = await h("adm", "tk_factura_buscar", { clave: "TK-SO-2033", factura: "3048" });
    assert.equal(otra.diferencia, undefined);
  });

  it("tk_get: factura de tarjeta sugerida (misma clienta, ±3 días, sin ticket) y área de voucher aunque no haya pago", async () => {
    const { h } = semilla();
    const d = await h("adm", "tk_get", { clave: "TK-SO-2033" });
    assert.equal(d.ok, true, String(d.error));
    const sug = (d.facturas_sugeridas || []) as Row[];
    assert.deepEqual(sug.map((x) => x.factura), [FAC], "no sugiere otra clienta ni la de hace 17 días");
    assert.equal(sug[0].total, 34.88);
    assert.equal(/0999999999|ana@example/.test(JSON.stringify(sug)), false);
    const pf = (d.pagosFaltan || []) as Row[];
    assert.equal(pf.length, 1);
    assert.equal(pf[0].tipo, "tarjeta");
    assert.equal(pf[0].id, null);
  });

  it("una factura ya asociada a otro ticket no se sugiere; con factura propia no se sugiere nada", async () => {
    const { db, h } = semilla();
    (db.tables.get("beta_migo_borradores") as Row[])[0].ticket_clave = "TK-SO-9999";
    const d = await h("adm", "tk_get", { clave: "TK-SO-2033" });
    assert.equal(d.facturas_sugeridas, undefined);
    const s2 = semilla();
    (s2.db.tables.get("beta_tickets") as Row[])[0].datos = { factura: FAC };
    const d2 = await s2.h("adm", "tk_get", { clave: "TK-SO-2033" });
    assert.equal(d2.facturas_sugeridas, undefined);
  });

  it("pagosFaltanFoto: con pago ya registrado no inventa otro botón; efectivo no pide voucher", () => {
    const migo = { forma: "tarjeta", factura: FAC };
    assert.equal(pagosFaltanFoto({ migo, fecha: "2026-11-27T18:00:00" }).length, 1);
    assert.equal(pagosFaltanFoto({ migo, beta: [{ id: "p1", metodo: "tarjeta" }], fecha: "2026-11-27T18:00:00" })[0].id, "p1");
    assert.equal(pagosFaltanFoto({ migo, comps: [{ url: "archivo:abc" }], fecha: "2026-11-27T18:00:00" }).length, 0);
    assert.equal(pagosFaltanFoto({ migo: { forma: "efectivo" }, fecha: "2026-11-27T18:00:00" }).length, 0);
  });
});

describe("TK2033: «Vacante» nunca es una cosmetóloga", () => {
  it("esVacante / asigDe", () => {
    assert.equal(esVacante("Vacante"), true);
    assert.equal(esVacante(" vacante "), true);
    assert.equal(esVacante("Evelyn"), false);
    assert.equal(asigDe({ asignado_a: "Vacante" }), "");
    assert.equal(asigDe({ asignado_a: "Evelyn Pilco" }), "Evelyn Pilco");
  });

  it("cosmDeCita: una cita en el calendario inactivo «Vacante» no asigna; el calendario activo sí", async () => {
    limpiarCacheAcuity();
    const citas = [
      { id: 1, firstName: "Ana Sofia", lastName: "Taco", datetime: "2026-11-27T13:00:00-0500", calendarID: 14600750, calendar: "Vacante" },
      { id: 2, firstName: "Maria", lastName: "Lopez", datetime: "2026-11-27T14:00:00-0500", calendarID: 11689550, calendar: "Andrea" },
    ];
    const fetchImpl = (async () => new Response(JSON.stringify(citas), { status: 200 })) as unknown as typeof fetch;
    const { db, ctx } = semilla({ fetchImpl, env: { ACUITY_UID: "u", ACUITY_KEY: "k" } });
    db.tables.set("beta_acuity_calendars", [
      { calendar_id: 14600750, nombre: "Vacante", persona: null, activo: false },
      { calendar_id: 11689550, nombre: "Andrea", persona: "Andrea Robles", activo: true },
    ]);
    assert.equal(await cosmDeCita(ctx, "Ana Sofia Taco", "2026-11-27"), null);
    limpiarCacheAcuity();
    const ok = await cosmDeCita(ctx, "Maria Lopez", "2026-11-27");
    assert.equal(ok?.persona, "Andrea Robles");
  });

  it("al vincular el borrador a un ticket sin cosmetóloga (o en «Vacante») queda con quien atendió el ticket (Evelyn)", async () => {
    const { db, ctx } = semilla();
    const tk = (db.tables.get("tickets") as Row[])[0];
    const r = await vincularBorradorATicket(ctx, "test", FAC, { ...tk, clave: "TK-SO-2033" });
    assert.equal(r.ok, true, String(r.error));
    const b = (db.tables.get("beta_migo_borradores") as Row[])[0];
    assert.equal(b.estado, "vinculado");
    assert.equal(b.asignado_a, "Evelyn Pilco");
  });

  it("migo_borrador_asignar rechaza «Vacante»", async () => {
    const { h } = semilla();
    const r = await h("adm", "migo_borrador_asignar", { factura: FAC, asignado_a: "Vacante" });
    assert.match(String(r.error), /Vacante/);
  });
});

describe("TK2033: pantalla", () => {
  const js = readFileSync(new URL("../../../mc-tickets.js", import.meta.url), "utf8");
  it("el ticket muestra las facturas sugeridas con «Asociar» y el cuadro de asociar ofrece agregar la diferencia", () => {
    assert.match(js, /function sugeridasHtml/);
    assert.match(js, /data-sug-fac/);
    assert.match(js, /facturas_sugeridas/);
    assert.match(js, /aplicar_diferencia/);
    assert.match(js, /data-dif/);
    assert.match(js, /SunsuLigarFactura = function \(clave, onDone, prefac\)/);
    assert.equal(/ligar/i.test(js.slice(js.indexOf("function sugeridasHtml"), js.indexOf("function voucherThumbsHtml"))), false, "nada visible con «ligar»");
  });
});
