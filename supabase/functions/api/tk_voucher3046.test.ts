// Factura 3046 (Emilia 28/11): un voucher de $496.05 que paga DOS tickets de una misma factura (TK-SO-2030 + TK-SO-2032).
// 1) el voucher compartido se compara UNA vez contra la suma de los tickets de la factura;
// 2) lineasSinteticas / contextoVoucher / vínculo manual aplican desc_lineas y canje (2030 = $481.05, no $529.50 ni $624.50);
// 3) partir un voucher cuando el destino ya tiene esa Ref fija el monto en vez de dar error;
// 4) el cuadre de líneas del hermano se arma con lineasDe() y catálogo (2032 no dice «2 líneas por corregir»).
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { MemoryDb } from "./db.ts";
import { handle } from "./handlers.ts";
import "./erp_api.ts";
import "./inline_api.ts";
import "./tickets_beta_api.ts";
import "./pagos_caja_api.ts";
import "./tickets_lista_api.ts";
import "./voucher_ocr_api.ts";
import "./tk_ligar_factura_api.ts";
import { recomputarCrucesTicket } from "./voucher_ocr_api.ts";
import { cruzarVoucherConTicket, sumaVouchersTicket, montoAtribuibleDe } from "./voucher_ocr.ts";
import { lineasSinteticas, totalValorTicket } from "./ticket_lista_card.ts";
import { lineasDeTicket } from "./migo_lineas.ts";
import { totalTicketCuadre } from "./cuadre_sku.ts";
import { compararLineasVisual, resumenCuadre } from "./cuadre_lineas.ts";
import type { Row } from "./domain.ts";

const root = new URL("../../../", import.meta.url);
const file = (p: string) => readFileSync(new URL(p, root), "utf8");
const CACHE = "sunsu-2026-12-23-PAGO-DIRECTO-SALDO";
const n = (v: unknown) => Number(v) || 0;
const s = (v: unknown) => String(v ?? "");

const MAP = new Map<string, Row>([
  ["02", { sku: "SUNSU-02", total_con_iva: 65, producto_servicio: "FACIAL REPARACIÓN" }],
  ["15", { sku: "SUNSU-15", total_con_iva: 14.996, producto_servicio: "Ampolla Especial" }],
  ["31", { sku: "SUNSU-31", total_con_iva: 14.996, producto_servicio: "PDRN SERUM" }],
  ["37", { sku: "SUNSU-37", total_con_iva: 14.996, producto_servicio: "DEPILACIÓN CON HILO CEJAS Y BIGOTE" }],
  ["38", { sku: "SUNSU-38", total_con_iva: 14.996, producto_servicio: "DEPILACIÓN CON HILO CEJAS" }],
  ["40", { sku: "SUNSU-40", total_con_iva: 95, producto_servicio: "FACIAL RESET 3x1" }],
  ["54", { sku: "SUNSU-54", total_con_iva: 484.5, producto_servicio: "PAQUETE (6) FACIALES DE GINSENG" }],
]);
const CATALOGO = [...MAP.values()].map((x) => ({ ...x, activo: true }));
const CAT_NORM = new Map<string, { nombre?: string; pvpConIva?: number }>([...MAP.entries()].flatMap(([k, v]) => [[k, { nombre: s(v.producto_servicio), pvpConIva: n(v.total_con_iva) }], [s(v.sku), { nombre: s(v.producto_servicio), pvpConIva: n(v.total_con_iva) }]] as [string, { nombre?: string; pvpConIva?: number }][]));

const DESC_PACK = { sku: "SUNSU-54", modo: "$", bruto: 484.5, monto: 48.45, promo: "Black Friday · Ginseng x6 · 10% adicional", valor: 48.45, nombre: "x6 Facial de Ginseng" };
const T2030 = (depil = "SUNSU-38 Depilación con Hilo Cejas"): Row => ({
  id: 646321, so_num: "TK-SO-2030", beta_num: "TK-20261127-1675", timestamp: "2026-11-27T18:51:14+00:00", atendido_por: "Andrea Robles",
  id_3: "1802464444", nombre: "Marisol", apellido: "Pazmiño", estimado: 481.038, paquete: "SI, 3/6", gift_card: "", venta_gift: "",
  facial_hecho: "SUNSU-40 Facial Reset 3x1", compra_pack_3: "", compra_pack_6: "SUNSU-54 x6 Facial de Ginseng",
  servicios_adicionales: "SUNSU-15 Ampolla Especial · Ácido Ascórbico | SUNSU-31 PDRN Serum | " + depil,
  origin: "beta", orig: { beta: true, so_num: "TK-SO-2030", desc_lineas: [DESC_PACK], justificacion_descuento: "Promoción" },
});
const T2032: Row = {
  id: 646323, so_num: "TK-SO-2032", beta_num: "TK-20261127-1677", timestamp: "2026-11-27T19:52:18+00:00", atendido_por: "Evelyn Anabel Toapanta Quishpe",
  id_3: "1752225407", nombre: "Camila", apellido: "Torres", estimado: 14.996, paquete: "SI, 3/3", gift_card: "", venta_gift: "",
  facial_hecho: "SUNSU-02 Facial Reparación", compra_pack_3: "", compra_pack_6: "",
  servicios_adicionales: "SUNSU-15 Ampolla Especial · Hidratación", origin: "beta", orig: { beta: true, so_num: "TK-SO-2032" },
};
const FAC = "001-001-000003046";
const LINEA = (sku: string, producto: string, cantidad: number, total: number, descuento = 0, unit = 0) => {
  const sub = Math.round((total / 1.15) * 100) / 100;
  return { sku, codigo: sku, producto, cantidad, total, precio_unit: unit || Math.round((total / cantidad / 1.15) * 100) / 100, descuento, subtotal: sub, iva: Math.round((total - sub) * 100) / 100, tipo: "" };
};
const FACTURA = {
  factura: FAC, seq: 3046, fecha: "2026-11-27", cliente: "PAZMIÑO OCAMPO SANDRA MARISOL", total: 496.05, subtotal: 431.34, descuento: 0, forma: "tarjeta",
  formas_pago: [{ forma: "tarjeta", valor: 496.05 }],
  lineas: [
    LINEA("SUNSU-38", "DEPILACIÓN CON HILO", 1, 15),
    LINEA("SUNSU-15", "Ampolla Especial", 2, 30),
    LINEA("SUNSU-31", "PDRN SERUM", 1, 15),
    LINEA("SUNSU-54", "PAQUETE (6) FACIALES DE GINSENG", 1, 436.05, 42.13, 421.3),
  ],
};
const voucher = (url: string) => ({ url, por: "Alejandra Rodriguez", pago_id: null, ocr: { estado: "ok", tipo: "voucher_tarjeta", monto: 496.05, referencia: "001022", fecha: "2026-11-27", hora: "17:10", banco_red: "Medianet · American Express" } });
const datosTk = (url: string) => ({ factura: FAC, forma_pago: "tarjeta", pago_migo: { fecha: "2026-11-27", forma: "tarjeta", total: 496.05, fuente: "migo", factura: FAC }, comprobantes: [voucher(url)] });

function semilla(opts: { depil?: string } = {}) {
  const db = new MemoryDb({
    sesiones: [{ token: "adm", uid: "admin", rol: "admin", name: "Emilia", exp: "2099-01-01T00:00:00.000Z" }],
    usuarios: [{ id: "admin", nombre: "Emilia", short: "Emilia", rol: "admin", bloqueado: false }],
    catalogo: CATALOGO,
    tickets: [T2030(opts.depil), T2032],
    beta_tickets: [
      { clave: "TK-SO-2030", datos: datosTk("archivo:23b7dd57c2244742b894"), historial: [] },
      { clave: "TK-SO-2032", datos: datosTk("archivo:12347be4fa004aa4b02e"), historial: [] },
    ],
    beta_pagos: [], beta_migo_facturas: [], beta_migo_facturas_vivo: [FACTURA],
    beta_cuadre_link: [
      { ticket_id: 646321, factura: FAC, tipo: "manual", confianza: "alta", estado: "diferencia", total_factura: 496.05, total_tickets: 624.5, diferencia_monto: 128.45, facturas: [] },
      { ticket_id: 646323, factura: FAC, tipo: "manual", confianza: "alta", estado: "diferencia", total_factura: 496.05, total_tickets: 639.5, diferencia_monto: 143.45, facturas: [] },
    ],
    erp_productos: [], erp_bodegas: [], erp_stock: [], erp_movimientos: [], app_modulos: [], cabina_inventario: [], inventario_base: [], promos: [],
    beta_ticket_lineas: [], solicitudes_cambio: [], clientas_registro: [], beta_stock_movimientos: [], log_acciones: [], app_archivos: [], paquetes: [],
  });
  const h = (a: string, p: Row = {}) => handle(a, { token: "adm", ...p }, { db, now: new Date("2026-11-28T22:00:00Z"), env: {}, fetchImpl: fetch, legacyLogin: async () => ({}), token: "adm" } as never) as Promise<Row>;
  return { db, h };
}
const datosDe = async (db: MemoryDb, clave: string) => ((await db.all("beta_tickets")).find((x) => x.clave === clave)!.datos as Row);

describe("Factura 3046 · totales con descuento por línea y canje", () => {
  it("lineasSinteticas aplica desc_lineas y canje: TK-SO-2030 = $481.05 (no $529.50)", () => {
    const L = lineasSinteticas(T2030(), MAP, true);
    const pack = L.find((x) => s(x.sku) === "54")!;
    assert.equal(n(pack.precio_unit), 484.5);
    assert.equal(n(pack.total_linea), 436.05);
    assert.equal(s(pack.descuento_tipo), "$");
    assert.equal(n(pack.descuento_valor), 48.45);
    const facial = L.find((x) => s(x.sku) === "40")!;
    assert.equal(n(facial.total_linea), 0);
    assert.equal(totalValorTicket(T2030(), { map: MAP, canje: true }), 481.05);
  });
  it("un ticket SIN desc_lineas se calcula igual que antes", () => {
    assert.equal(totalValorTicket({ ...T2030(), orig: { beta: true } }, { map: MAP, canje: true }), 529.5);
    assert.equal(totalValorTicket(T2032, { map: MAP, canje: true }), 15);
  });
  it("el total del cron (totalTicketCuadre) y las líneas por SKU de 2030 también aplican el descuento: $481.05", () => {
    assert.equal(totalTicketCuadre(T2030(), CAT_NORM), 481.05);
    const pack = lineasDeTicket(T2030(), CAT_NORM).find((l) => l.sku === "54" || /54/.test(l.codigo))!;
    assert.equal(pack.totalCon, 436.05);
    assert.equal(pack.unitSin, 421.3);
    assert.equal(pack.descuento, 42.13);
  });
  it("vínculo manual: «Asociar factura» calcula el total correcto (canje + descuento), no $624.50", async () => {
    const { h } = semilla();
    const r = await h("tk_factura_buscar", { clave: "TK-SO-2030", factura: FAC });
    assert.equal(r.ok, true, s(r.error));
    assert.equal(n((r.ticket as Row).total), 481.05);
    const l = (r.ligados as Row[]).find((x) => x.clave === "TK-SO-2032")!;
    assert.equal(n(l.total), 15);
    assert.equal(n(r.suma), 496.05);
    assert.equal((r.coinciden as Row).monto_suma, true);
  });
});

describe("Factura 3046 · voucher compartido entre los tickets de una factura", () => {
  const v = { estado: "ok" as const, tipo: "voucher_tarjeta", monto: 496.05, referencia: "001022" };
  it("la foto entera $496.05 cuadra UNA vez con 2032 ($15) + 2030 ($481.05), y con la factura", () => {
    const c = cruzarVoucherConTicket(v, { totalTicket: 15, totalFacturaMigo: 496.05, facturaMigo: FAC, hermanosTotal: 481.05, hermanos: ["TK-SO-2030"] });
    assert.equal(c.estado, "cuadra");
    assert.equal(c.descuadre_ticket, false);
    assert.equal(c.descuadre_factura, false);
    assert.match(c.mensaje, /TK-SO-2030/);
    assert.match(c.mensaje, /496\.05/);
    const d = cruzarVoucherConTicket(v, { totalTicket: 481.05, totalFacturaMigo: 496.05, facturaMigo: FAC, hermanosTotal: 15, hermanos: ["TK-SO-2032"] });
    assert.equal(d.estado, "cuadra");
  });
  it("ya partido: $15 en 2032 y $481.05 en 2030 cuadran cada uno con su ticket y con la factura (la suma del grupo = factura)", () => {
    const a = cruzarVoucherConTicket(v, { totalTicket: 15, totalFacturaMigo: 496.05, facturaMigo: FAC, montoAtribuible: 15, hermanosTotal: 481.05, hermanos: ["TK-SO-2030"] });
    assert.equal(a.estado, "cuadra", a.mensaje);
    const b = cruzarVoucherConTicket(v, { totalTicket: 481.05, totalFacturaMigo: 496.05, facturaMigo: FAC, montoAtribuible: 481.05, hermanosTotal: 15, hermanos: ["TK-SO-2032"] });
    assert.equal(b.estado, "cuadra", b.mensaje);
  });
  it("sin hermanos el descuadre real se sigue marcando (voucher $496.05 vs ticket $15)", () => {
    const c = cruzarVoucherConTicket(v, { totalTicket: 15, totalFacturaMigo: 496.05, facturaMigo: FAC });
    assert.equal(c.estado, "descuadre");
    assert.equal(c.descuadre_ticket, true);
  });
  it("si la suma del grupo NO cuadra con el voucher, sigue en descuadre", () => {
    const c = cruzarVoucherConTicket(v, { totalTicket: 15, totalFacturaMigo: 496.05, facturaMigo: FAC, hermanosTotal: 300, hermanos: ["TK-SO-2030"] });
    assert.equal(c.estado, "descuadre");
  });
  it("no se cuenta doble: dos copias de la misma Ref suman una sola vez", () => {
    const comps: Row[] = [{ url: "a", ocr: { estado: "ok", monto: 496.05, referencia: "001022" } }, { url: "b", ocr: { estado: "ok", monto: 496.05, referencia: "001022" } }];
    assert.equal(sumaVouchersTicket(comps).suma, 496.05);
  });
  it("recomputarCrucesTicket (contexto con hermanos de la factura): 2030 y 2032 sin descuadre", async () => {
    const { db } = semilla();
    const ctx = { db, now: new Date("2026-11-28T22:00:00Z"), env: {} } as never;
    for (const clave of ["TK-SO-2032", "TK-SO-2030"]) {
      const r = (await db.all("tickets")).find((x) => x.so_num === clave)!;
      const cab = (await db.all("beta_tickets")).find((x) => x.clave === clave)!;
      const datos = cab.datos as Row;
      await recomputarCrucesTicket(ctx, r, cab, datos);
      const c = (datos.comprobantes as Row[])[0].cruce as Row;
      assert.equal(c.estado, "cuadra", clave + ": " + s(c.mensaje));
      assert.equal((datos.cruce_ticket as Row).estado, "cuadra", clave);
    }
  });
});

describe("Factura 3046 · partir el voucher cuando el destino ya tiene esa Ref", () => {
  it("asignar $481.05 de 2032 → 2030 fija el monto (sin error), cada ticket queda con su parte y no se doblan", async () => {
    const { h, db } = semilla();
    const r = await h("tk_voucher_abono", { clave: "TK-SO-2032", url: "archivo:12347be4fa004aa4b02e", hacia_clave: "TK-SO-2030", monto: 481.05 });
    assert.equal(r.ok, true, s(r.error));
    const d32 = await datosDe(db, "TK-SO-2032"), d30 = await datosDe(db, "TK-SO-2030");
    const c32 = (d32.comprobantes as Row[])[0], c30 = (d30.comprobantes as Row[])[0];
    assert.equal(montoAtribuibleDe(c32), 15);
    assert.equal(montoAtribuibleDe(c30), 481.05);
    assert.equal(montoAtribuibleDe(c32) + montoAtribuibleDe(c30), 496.05);
    assert.equal((d32.cruce_ticket as Row).estado, "cuadra", s((d32.cruce_ticket as Row).mensaje));
    assert.equal((d30.cruce_ticket as Row).estado, "cuadra", s((d30.cruce_ticket as Row).mensaje));
    assert.equal(n((d30.cruce_ticket as Row).monto_atribuible), 481.05);
    // misma Ref + abono recibido en el destino: no suma doble
    assert.equal(sumaVouchersTicket(d30.comprobantes as Row[], d30.abonos_recibidos as Row[]).suma, 481.05);
    assert.equal(sumaVouchersTicket(d32.comprobantes as Row[], d32.abonos_recibidos as Row[]).suma, 15);
  });
  it("repetir el mismo reparto es idempotente y quitar el abono limpia también la copia espejo del destino", async () => {
    const { h, db } = semilla();
    const p = { clave: "TK-SO-2032", url: "archivo:12347be4fa004aa4b02e", hacia_clave: "TK-SO-2030", monto: 481.05 };
    assert.equal((await h("tk_voucher_abono", p)).ok, true);
    assert.equal((await h("tk_voucher_abono", p)).ok, true);
    const c30 = ((await datosDe(db, "TK-SO-2030")).comprobantes as Row[])[0];
    assert.equal((c30.abonos as Row[]).length, 1);
    const q = await h("tk_voucher_abono", { ...p, quitar: true });
    assert.equal(q.ok, true, s(q.error));
    const d30 = await datosDe(db, "TK-SO-2030"), d32 = await datosDe(db, "TK-SO-2032");
    assert.equal(montoAtribuibleDe((d30.comprobantes as Row[])[0]), 496.05);
    assert.equal(montoAtribuibleDe((d32.comprobantes as Row[])[0]), 496.05);
    assert.equal(((d30.abonos_recibidos as Row[]) || []).length, 0);
  });
  it("sigue rechazando un monto mayor al disponible y un destino igual al origen", async () => {
    const { h } = semilla();
    const over = await h("tk_voucher_abono", { clave: "TK-SO-2032", url: "archivo:12347be4fa004aa4b02e", hacia_clave: "TK-SO-2030", monto: 600 });
    assert.match(s(over.error), /quedan/i);
    const mismo = await h("tk_voucher_abono", { clave: "TK-SO-2032", url: "archivo:12347be4fa004aa4b02e", hacia_clave: "TK-SO-2032", monto: 10 });
    assert.match(s(mismo.error), /otro ticket/i);
  });
  it("el mensaje viejo «Quítalo de un ticket antes de partirlo» ya no existe", () => {
    assert.doesNotMatch(file("supabase/functions/api/voucher_ocr_api.ts"), /antes de partirlo/);
  });
});

describe("Factura 3046 · cuadre de líneas del ticket hermano", () => {
  it("compararLineasVisual de 2032 con las líneas de 2030 (catálogo + descuento + canje) no deja filas por corregir", () => {
    const l30 = [
      { sku: "SUNSU-40", nombre: "FACIAL RESET 3x1", tipo: "facial", cantidad: 1, precio_unit: 0, total_linea: 0, canje: true },
      { sku: "SUNSU-54", nombre: "PAQUETE (6) FACIALES DE GINSENG", tipo: "paquete", cantidad: 1, precio_unit: 484.5, total_linea: 436.05, descuento: 48.45 },
      { sku: "SUNSU-15", nombre: "Ampolla Especial", tipo: "extra", cantidad: 1, precio_unit: 14.996, total_linea: 15 },
      { sku: "SUNSU-31", nombre: "PDRN SERUM", tipo: "extra", cantidad: 1, precio_unit: 14.996, total_linea: 15 },
      { sku: "SUNSU-38", nombre: "DEPILACIÓN CON HILO CEJAS", tipo: "extra", cantidad: 1, precio_unit: 14.996, total_linea: 15 },
    ].map((l) => ({ ...l, codigo: l.sku, total: l.total_linea }));
    const l32 = [
      { sku: "SUNSU-02", nombre: "FACIAL REPARACIÓN", tipo: "facial", cantidad: 1, precio_unit: 0, total_linea: 0, canje: true },
      { sku: "SUNSU-15", nombre: "Ampolla Especial", tipo: "extra", cantidad: 1, precio_unit: 14.996, total_linea: 15 },
    ].map((l) => ({ ...l, codigo: l.sku, total: l.total_linea }));
    const tk32 = { ...T2032, clave: "TK-SO-2032", lineas: l32, lineasDetalle: l32 };
    const tk30 = { ...T2030(), clave: "TK-SO-2030", lineas: l30, lineasDetalle: l30 };
    const rows = compararLineasVisual([tk32, tk30], FACTURA.lineas as Row[], undefined, undefined, { focus: 0 });
    const r = resumenCuadre(rows, FAC, { hermanos: ["TK-SO-2030"] });
    assert.equal(r.ok, true, JSON.stringify(rows.filter((x) => x.estado !== "ok" && x.estado !== "canje_ok")));
    assert.equal(r.nDiff, 0);
  });
  it("tk_get de 2032 (con 2030 sin líneas beta): «Cuadra», sin «líneas por corregir» ni fila «Falta en ticket»", async () => {
    const { h } = semilla();
    const r = await h("tk_get", { clave: "TK-SO-2032" });
    assert.equal(r.ok, true, s(r.error));
    const cu = r.cuadre as Row;
    assert.ok(cu, "falta cuadre");
    assert.equal(cu.ok, true, s(cu.texto) + " · " + JSON.stringify((r.cuadre_lineas as Row[]).filter((x) => x.estado !== "ok" && x.estado !== "canje_ok")));
    assert.doesNotMatch(s(cu.texto), /por corregir/);
    assert.match(s(cu.texto), /TK-SO-2030/);
    assert.equal((r.cuadre_lineas as Row[]).some((x) => x.estado === "falta"), false);
    assert.equal(n((r.totales as Row).total), 15);
  });
  it("tk_get de 2030 muestra total $481.05 y cuadra con su hermano 2032", async () => {
    const { h } = semilla();
    const r = await h("tk_get", { clave: "TK-SO-2030" });
    assert.equal(r.ok, true, s(r.error));
    assert.equal(n((r.totales as Row).total), 481.05);
    const cu = r.cuadre as Row;
    assert.equal(cu.ok, true, s(cu.texto) + " · " + JSON.stringify((r.cuadre_lineas as Row[]).filter((x) => x.estado !== "ok" && x.estado !== "canje_ok")));
  });
});

describe("Factura 3046 · caché PWA", () => {
  it("caché " + CACHE, () => {
    assert.match(file("index.html"), new RegExp('window\\.SUNSU_CACHE = "' + CACHE + '"'));
    assert.match(file("sw.js"), new RegExp('const CACHE = "' + CACHE + '"'));
  });
});
