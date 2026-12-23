// Cálculo del detalle de ticket de la beta (sin imports de handlers: lo usan la API y las comisiones).
// Precios con IVA (como el PVP del catálogo). Total de línea = cantidad × precio − descuento de línea.
// Total del ticket = Σ líneas − promo − descuento del ticket. Subtotal = total / 1.15; IVA = total − subtotal.
import { IVA, PACK_X3, PACK_X6, facDigitosDe, facialSku, giftAddBackPaquete, giftNetoDeLinea, giftNetoDeTicket, motivosPaqueteComision, n, netoPaqueteReal, packSesiones, round2, s, skuCode, skuSunsu, type FacialLinea, type PaqueteLinea, type PromoPaq, type Row, type TicketIn } from "./domain.ts";

import { esDiferenciaMejora } from "./migo_lineas.ts";
export const IVA_TK = 1.15;
export interface LineaTk { id?: string; tipo: string; sku: string; nombre?: string; cantidad: number; precio_unit: number; descuento_tipo?: string | null; descuento_valor?: number; excluir_comision?: boolean; estimado?: boolean; canje?: boolean; cortesia?: boolean; promo?: string; paqueteSesion?: string; consumoInterno?: boolean; valorNominal?: number; gcCodigo?: string }
export interface Promo { nombre: string; tipo: string; valor: number; valor2?: number; codigos: string[] }

export function descuentoDe(base: number, tipo: string | null | undefined, valor: number): number {
  if (!(base > 0) || !(valor > 0)) return 0;
  if (tipo === "%") return round2(base * Math.min(100, valor) / 100);
  if (tipo === "$") return round2(Math.min(base, valor));
  return 0;
}
/** Promo del ticket (misma regla que el ticket del sistema: solo cae sobre los ítems de sus códigos). */
export function promoMonto(p: Promo | null | undefined, lineas: { sku: string; cantidad: number; unit: number; tipo: string }[]): number {
  if (!p) return 0;
  const cods = (p.codigos || []).map((c) => skuCode(c));
  const units: { p: number; pack: boolean }[] = [];
  for (const l of lineas) {
    if (cods.length && !cods.includes(skuCode(l.sku))) continue;
    for (let i = 0; i < Math.round(l.cantidad); i++) units.push({ p: l.unit, pack: l.tipo === "paquete" });
  }
  const sum = units.reduce((a, u) => a + u.p, 0);
  const t = s(p.tipo).toUpperCase();
  let m = 0;
  if (t === "$") m = Math.min(n(p.valor), sum);
  else if (t === "NXM") {
    const N = Math.round(n(p.valor)), M = Math.round(n(p.valor2));
    if (N >= 2 && M >= 1 && M < N) {
      const ps = units.map((u) => u.p).sort((a, b) => b - a);
      const libres = Math.floor(ps.length / N) * (N - M);
      for (let i = ps.length - libres; i < ps.length; i++) m += ps[i];
    }
  } else if (t === "PACK") { for (const u of units) if (u.pack) m += Math.max(0, u.p - n(p.valor)); }
  else m = sum * n(p.valor) / 100;
  return round2(m);
}
export function calcularTicket(lineas: LineaTk[], desc: { tipo?: string | null; valor?: number }, promo?: Promo | null) {
  const L = lineas.map((l) => {
    const bruto = round2(n(l.cantidad) * n(l.precio_unit));
    const dm = descuentoDe(bruto, l.descuento_tipo, n(l.descuento_valor));
    return { ...l, cantidad: n(l.cantidad), precio_unit: round2(n(l.precio_unit)), descuento_valor: n(l.descuento_valor), descuento_monto: dm, total_linea: round2(bruto - dm) };
  });
  const sumaLineas = round2(L.reduce((a, l) => a + l.total_linea, 0));
  const pm = Math.min(sumaLineas, promoMonto(promo, L.map((l) => ({ sku: l.sku, cantidad: l.cantidad, unit: l.cantidad ? l.total_linea / l.cantidad : 0, tipo: l.tipo }))));
  const base = round2(sumaLineas - pm);
  const dt = descuentoDe(base, desc.tipo, n(desc.valor));
  const total = round2(base - dt);
  const subtotal = round2(total / IVA_TK);
  return { lineas: L, sumaLineas, promoMonto: pm, descuentoMonto: dt, total, subtotal, iva: round2(total - subtotal), descuentoTotal: round2(L.reduce((a, l) => a + l.descuento_monto, 0) + pm + dt) };
}

/** Clave del ticket: la misma que usa la lista (número SO; si no, número beta; si no, r<fila>). */
export function claveDe(r: Row, so: string): string {
  return so || s(r.beta_num) || (r.sheet_row != null && r.sheet_row !== "" ? "r" + s(r.sheet_row) : s(r.id));
}

function prodDeLinea(l: Row): { sku: string; qty: number; ventaNeta?: number; compraComision?: number } {
  return {
    sku: s(l.sku), qty: n(l.cantidad) || 1,
    ...(l.snapshot_at != null && l.snapshot_at !== "" ? { ventaNeta: n(l.venta_neta), compraComision: n(l.compra_comision), comision: n(l.comision) } : {}),
  };
}
function productosDeLineas(L: Row[]) {
  return L.filter((l) => s(l.tipo) === "producto" && l.excluir_comision !== true).map(prodDeLinea);
}
function extrasDeLineas(L: Row[]): string[] {
  const ex: string[] = [];
  for (const l of L.filter((x) => s(x.tipo) === "extra" && x.excluir_comision !== true)) {
    for (let i = 0; i < Math.max(1, Math.round(n(l.cantidad))); i++) ex.push((s(l.sku) + " " + s(l.nombre)).trim());
  }
  return ex;
}
function extraKey(txt: string): string {
  return skuCode(txt) || s(txt).toLowerCase().trim();
}
function mergeProductos(legacy: { sku: string; qty: number; ventaNeta?: number; compraComision?: number }[], lineas: ReturnType<typeof productosDeLineas>) {
  const out = legacy.map((p) => ({ ...p }));
  for (const p of lineas) {
    const i = out.findIndex((x) => skuCode(x.sku) === skuCode(p.sku));
    if (i < 0) out.push({ ...p });
    else {
      if (p.qty > out[i].qty) out[i].qty = p.qty;
      if (p.ventaNeta != null) out[i].ventaNeta = p.ventaNeta;
      if (p.compraComision != null) out[i].compraComision = p.compraComision;
    }
  }
  return out;
}
function mergeExtras(legacy: string | undefined, L: Row[]): string {
  const fromLines = extrasDeLineas(L);
  const excl = new Set(L.filter((l) => s(l.tipo) === "extra" && l.excluir_comision === true).map((l) => extraKey(s(l.sku) + " " + s(l.nombre))));
  const have = new Map<string, number>();
  const out: string[] = [];
  for (const x of fromLines) { out.push(x); have.set(extraKey(x), (have.get(extraKey(x)) || 0) + 1); }
  for (const x of s(legacy).split("|").map((v) => v.trim()).filter(Boolean)) {
    const k = extraKey(x);
    if (excl.has(k)) continue;
    const c = have.get(k) || 0;
    if (c > 0) { have.set(k, c - 1); continue; }
    out.push(x);
  }
  return out.join(" | ");
}
function netoPaqueteLinea(l: Row, cab: Row, tipo: "pack3" | "pack6", fecha?: string): number {
  const cabNeto = tipo === "pack6" && cab.neto_pack6 != null && cab.neto_pack6 !== "" ? n(cab.neto_pack6)
    : (cab.neto_pack != null && cab.neto_pack !== "" ? n(cab.neto_pack) : 0);
  const giftNeto = giftNetoDeLinea(l);
  return netoPaqueteReal({
    ventaNeta: l.venta_neta != null && l.venta_neta !== "" ? n(l.venta_neta) : null,
    totalLinea: n(l.total_linea) > 0 ? n(l.total_linea) : null,
    catalogoSubtotal: cabNeto > 0 ? cabNeto : null,
    giftNeto,
    fecha,
  });
}

export type MigoPaqNeto = { neto: number; descuento: number };

/** Subtotal y descuento sin IVA de cada paquete facturado en Migo, indexado por dígitos de factura + SKU. */
export function mapaMigoPaquetesDet(facturas: Row[]): Map<string, Map<string, MigoPaqNeto>> {
  const out = new Map<string, Map<string, MigoPaqNeto>>();
  for (const f of facturas) {
    const dig = facDigitosDe({ datos: { factura: f.factura } });
    if (!dig) continue;
    const lineas = Array.isArray(f.lineas) ? f.lineas as Row[] : [];
    if (!lineas.length) continue;
    let porSku = out.get(dig);
    if (!porSku) { porSku = new Map(); out.set(dig, porSku); }
    for (const l of lineas) {
      const nombre = s(l.producto || l.nombre);
      const sku = skuSunsu(l.codigo || l.sku, nombre);
      const full = (facialSku(sku) || facialSku(nombre) || s(sku).toUpperCase()).trim();
      const esPaq = PACK_X3.includes(full) || PACK_X6.includes(full) || (/PAQUETE/i.test(nombre) && packSesiones(sku, nombre) >= 3);
      if (!esPaq) continue;
      const sub = n(l.subtotal);
      const tot = n(l.total);
      const neto = sub > 0 ? round2(sub) : (tot > 0 ? round2(tot / IVA) : 0);
      const desc = n(l.descuento ?? l.descuento_monto ?? l.desc);
      if (neto > 0 && full) {
        const prev = porSku.get(full);
        const next = { neto: round2((prev?.neto || 0) + neto), descuento: round2((prev?.descuento || 0) + desc) };
        porSku.set(full, next);
        const corto = skuCode(full);
        if (corto && corto !== full) porSku.set(corto, next);
      }
    }
  }
  return out;
}

/** Subtotal sin IVA de cada paquete facturado en Migo, indexado por dígitos de factura + SKU. */
export function mapaSubtotalMigoPaquetes(facturas: Row[]): Map<string, Map<string, number>> {
  const out = new Map<string, Map<string, number>>();
  for (const [dig, porSku] of mapaMigoPaquetesDet(facturas)) {
    const nums = new Map<string, number>();
    for (const [k, v] of porSku) nums.set(k, v.neto);
    out.set(dig, nums);
  }
  return out;
}

export type MigoMapa = Map<string, Map<string, number | MigoPaqNeto>>;

function asMigo(v: number | MigoPaqNeto | undefined): MigoPaqNeto {
  if (v == null) return { neto: 0, descuento: 0 };
  if (typeof v === "number") return { neto: v, descuento: 0 };
  return { neto: n(v.neto), descuento: n(v.descuento) };
}

function migoPaqDe(mapa: MigoMapa | undefined, fac: string, texto: string): MigoPaqNeto {
  if (!mapa || !fac) return { neto: 0, descuento: 0 };
  const por = mapa.get(fac);
  if (!por) return { neto: 0, descuento: 0 };
  const sku = facialSku(texto) || skuSunsu(texto);
  if (!sku) return { neto: 0, descuento: 0 };
  return asMigo(por.get(skuCode(sku)) || por.get(sku));
}

function netoMigoDe(mapa: Map<string, Map<string, number>> | MigoMapa | undefined, fac: string, texto: string): number {
  return migoPaqDe(mapa as MigoMapa, fac, texto).neto;
}

/** Cruza el subtotal Migo (o la venta neta) y, desde el ciclo abierto, suma de vuelta el gift card si se registró como descuento. */
export function aplicarNetosRealesPaquete<T extends TicketIn>(
  t: T,
  r: Row,
  mapa: MigoMapa,
  cab?: Row,
  opts?: { promos?: PromoPaq[] },
): T {
  const fac = facDigitosDe({ fac_7: r.fac_7, orig: r.orig, datos: cab && cab.datos }) || facDigitosDe({ datos: { factura: cab && (cab.datos as Row || {}).factura } });
  if (!fac && !(t.paquetes && t.paquetes.length) && !t.pack3 && !t.pack6) return t;
  const out = { ...t, paquetes: t.paquetes ? t.paquetes.map((p) => ({ ...p })) : t.paquetes };
  const fecha = s(out.fecha) || s(cab && cab.fecha);
  const promoCab = s(cab && (cab.promo_nombre || cab.promo));
  if ((!out.paquetes || !out.paquetes.length) && (out.pack3 || out.pack6)) {
    const built: PaqueteLinea[] = [];
    if (out.pack3) built.push({ tipo: "pack3", texto: s(out.pack3), neto: n(out.netoPack) });
    if (out.pack6) built.push({ tipo: "pack6", texto: s(out.pack6), neto: n(out.netoPack6) || n(out.netoPack) });
    out.paquetes = built;
  }
  const yaTieneGiftLinea = Boolean(out.paquetes?.some((p) => n(p.giftNeto) > 0));
  let giftTicketRestante = yaTieneGiftLinea ? 0 : giftNetoDeTicket(r);
  const enriquecer = (texto: string, actual: number, p?: PaqueteLinea): PaqueteLinea => {
    const migo = migoPaqDe(mapa, fac, texto);
    const giftLinea = n(p?.giftNeto);
    const usaGiftTicket = !(giftLinea > 0) && giftTicketRestante > 0 && migo.neto > 0 && migo.descuento > 0;
    const giftNeto = giftLinea > 0 ? giftLinea : (usaGiftTicket ? giftTicketRestante : 0);
    // Si no hay Migo, p.neto ya viene de netoPaqueteLinea (con gift add-back). No volver a sumar el gift.
    const neto = migo.neto > 0
      ? netoPaqueteReal({
        migoSubtotal: migo.neto,
        catalogoSubtotal: actual > 0 ? actual : null,
        giftNeto,
        migoDescuento: migo.descuento,
        fecha,
      })
      : (actual > 0 ? actual : netoPaqueteReal({ catalogoSubtotal: actual, giftNeto, fecha }));
    const giftAdd = giftAddBackPaquete({ fecha, giftNeto, migoDescuento: migo.descuento, usedMigo: migo.neto > 0 });
    if (usaGiftTicket && giftAdd > 0) {
      const cercano = Math.abs(giftAdd - giftTicketRestante) <= Math.max(2, 0.05 * Math.max(giftAdd, giftTicketRestante, 1));
      giftTicketRestante = giftAdd >= giftTicketRestante || cercano ? 0 : round2(Math.max(0, giftTicketRestante - giftAdd));
    }
    const motivos = motivosPaqueteComision({
      sku: facialSku(texto) || skuCode(texto) || texto,
      fecha,
      promoLinea: p?.promo,
      promoCab,
      migoDescuento: migo.descuento,
      giftAdd,
      promos: opts?.promos,
    });
    return { tipo: p?.tipo || ( /x?6/i.test(texto) ? "pack6" : "pack3"), texto, neto, giftNeto, promo: p?.promo, motivos };
  };
  if (out.paquetes && out.paquetes.length) {
    out.paquetes = out.paquetes.map((p) => enriquecer(p.texto, n(p.neto), p));
    const p3 = out.paquetes.filter((p) => p.tipo === "pack3");
    const p6 = out.paquetes.filter((p) => p.tipo === "pack6");
    if (p3[0]) out.netoPack = p3[0].neto;
    if (p6[0]) out.netoPack6 = p6[0].neto;
    return out;
  }
  return out;
}
function facialesDeLineas(L: Row[]): FacialLinea[] {
  const out: FacialLinea[] = [];
  for (const l of L.filter((x) => s(x.tipo) === "facial" && x.excluir_comision !== true)) {
    const sku = skuSunsu(l.sku, l.nombre);
    const cantidad = Math.max(1, Math.round(n(l.cantidad) || 1));
    if (sku) out.push({ sku, cantidad });
  }
  return out;
}
function tipoPackDe(l: Row): "pack3" | "pack6" {
  const sku = skuSunsu(l.sku, l.nombre);
  return packSesiones(sku, s(l.nombre)) >= 6 ? "pack6" : "pack3";
}
function paquetesDeLineas(L: Row[], cab: Row, fecha?: string): PaqueteLinea[] {
  const out: PaqueteLinea[] = [];
  const dia = fecha || s(cab.fecha);
  for (const l of L.filter((x) => s(x.tipo) === "paquete" && x.excluir_comision !== true)) {
    const tipo = tipoPackDe(l);
    const promo = s(l.promo || l.promo_nombre) || undefined;
    out.push({
      tipo,
      texto: (skuSunsu(l.sku, l.nombre) + " " + s(l.nombre)).trim(),
      neto: netoPaqueteLinea(l, cab, tipo, dia),
      giftNeto: giftNetoDeLinea(l) || undefined,
      promo,
    });
  }
  return out;
}

/** DEV-69: el respaldo «líneas sin extras/productos» rige desde el inicio del ciclo abierto (26-nov-2026); los cerrados no cambian. */
export const RESPALDO_LINEAS_DESDE = "2026-11-26";

/** DEV-69: ¿alguien editó las líneas a mano (tk_guardar / edición)? Las de la factura Migo y los comprobantes no cuentan. */
export function lineasEditadasAMano(cab: Row | undefined): boolean {
  const h = Array.isArray(cab?.historial) ? cab!.historial as Row[] : [];
  return h.some((x) => { const a = s(x.accion).toLowerCase(); return !!a && a !== "factura migo" && a !== "documento"; });
}

/** Comisiones: aplica sobre el ticket del sistema las exclusiones y TODAS las líneas de la beta (varios faciales/paquetes). */
export function overlayComision<T extends { productos: { sku: string; qty: number; ventaNeta?: number; compraComision?: number }[]; exclFacial: boolean; exclPaquete: boolean; exclProducto: boolean; exclExtras: boolean; extras?: string; facial?: string; pack3?: string; pack6?: string; netoPack?: number; netoPack6?: number; faciales?: FacialLinea[]; paquetes?: PaqueteLinea[]; mejoras?: { neto: number }[] }>(t: T, cab: Row | undefined, lineas: Row[] | undefined): T {
  if (!cab) return t;
  const out = { ...t };
  if (cab.neto_pack != null && cab.neto_pack !== "") out.netoPack = n(cab.neto_pack);
  if (cab.neto_pack6 != null && cab.neto_pack6 !== "") out.netoPack6 = n(cab.neto_pack6);
  if (cab.total != null && cab.total !== "") out.total = n(cab.total);
  if (cab.excluir_cosmetologa === true) { out.exclFacial = true; out.exclPaquete = true; out.exclProducto = true; out.exclExtras = true; return out; }
  const L = lineas || [];
  const hayProd = L.some((l) => s(l.tipo) === "producto");
  const hayExtra = L.some((l) => s(l.tipo) === "extra");
  const hayFacial = L.some((l) => s(l.tipo) === "facial");
  const hayPaq = L.some((l) => s(l.tipo) === "paquete");
  // DEV-69: lineas_beta=true SIN filas en beta_ticket_lineas (la escritura de líneas murió a medias) no manda:
  // el ticket cuenta con lo que guardó (servicios_adicionales / productos), como si la bandera no existiera.
  const modoLineas = cab.lineas_beta === true && L.length > 0;
  if (modoLineas) {
    out.productos = productosDeLineas(L);
    out.extras = extrasDeLineas(L).join(" | ");
    // Líneas sin ningún extra (o producto) pero el ticket sí los trae y nadie editó las líneas a mano: se respalda con lo guardado.
    // Solo del ciclo abierto en adelante (DEV-69): un ciclo ya cerrado no se mueve.
    const abierto = s((out as { fecha?: string }).fecha) >= RESPALDO_LINEAS_DESDE;
    if (abierto && !hayExtra && !lineasEditadasAMano(cab)) {
      const legado = mergeExtras(t.extras, L);
      if (legado) { out.extras = legado; out.exclExtras = false; }
    }
    if (abierto && !hayProd && !lineasEditadasAMano(cab) && t.productos.length) out.productos = t.productos.slice();
  } else {
    const fuera = new Set(L.filter((l) => s(l.tipo) === "producto" && l.excluir_comision === true).map((l) => skuCode(s(l.sku))));
    let prods = fuera.size ? t.productos.filter((p) => !fuera.has(skuCode(p.sku))) : t.productos.slice();
    if (hayProd) prods = mergeProductos(prods, productosDeLineas(L));
    out.productos = prods;
    if (hayExtra) {
      out.extras = mergeExtras(t.extras, L);
      out.exclExtras = false;
    } else if (L.some((l) => s(l.tipo) === "extra" && l.excluir_comision === true)) out.exclExtras = true;
  }
  if (hayFacial) {
    const fac = facialesDeLineas(L);
    out.faciales = fac;
    if (!fac.length) out.exclFacial = true;
    else {
      out.exclFacial = false;
      out.facial = fac.map((f) => f.sku).join(" | ");
    }
  } else if (L.some((l) => s(l.tipo) === "facial" && l.excluir_comision === true)) out.exclFacial = true;
  if (hayPaq) {
    const pks = paquetesDeLineas(L, cab, s((out as { fecha?: string }).fecha) || s(cab.fecha));
    out.paquetes = pks;
    if (!pks.length) out.exclPaquete = true;
    else {
      out.exclPaquete = false;
      const p3 = pks.filter((p) => p.tipo === "pack3");
      const p6 = pks.filter((p) => p.tipo === "pack6");
      if (p3.length) { out.pack3 = p3.map((p) => p.texto).join(" | "); if (p3[0].neto) out.netoPack = p3[0].neto; }
      if (p6.length) { out.pack6 = p6.map((p) => p.texto).join(" | "); if (p6[0].neto) out.netoPack6 = p6[0].neto; }
    }
  } else if (L.some((l) => s(l.tipo) === "paquete" && l.excluir_comision === true)) out.exclPaquete = true;
  // DEV-77: «Diferencia por mejora de paquete» cobrada (solo la diferencia): comisión proporcional, nunca un paquete vendido.
  const mej = mejorasDeLineas(L);
  if (mej.length) out.mejoras = mej;
  return out;
}

/** DEV-77: diferencias por mejora de paquete cobradas (neto sin IVA). El canje en $0 y las líneas con comisión excluida no cuentan. */
export function mejorasDeLineas(L: Row[]): { neto: number }[] {
  const out: { neto: number }[] = [];
  for (const l of L) {
    if (!esDiferenciaMejora({ tipo: l.tipo, nombre: l.nombre, promo: l.promo })) continue;
    if (l.excluir_comision === true || l.canje === true) continue;
    // Las líneas guardan el precio CON IVA; la venta neta (sin IVA) ya viene en el snapshot. Sin snapshot: total de línea ÷ 1.15.
    const bruto = l.snapshot_at != null && l.snapshot_at !== "" && l.venta_neta != null && l.venta_neta !== ""
      ? n(l.venta_neta)
      : (l.total_linea != null && l.total_linea !== "" ? n(l.total_linea) : n(l.precio_unit) * (n(l.cantidad) || 1) - n(l.descuento_monto)) / IVA;
    const neto = round2(bruto);
    if (neto > 0) out.push({ neto });
  }
  return out;
}

/** Carga lo editado en la beta y devuelve una función que lo aplica a cada ticket del cálculo de comisiones. */
export async function overlayDe(db: { all: (t: string) => Promise<Row[]> }) {
  let cabs: Row[] = [], lins: Row[] = [];
  try { cabs = await db.all("beta_tickets"); lins = await db.all("beta_ticket_lineas"); } catch { return <T>(_r: Row, t: T) => t; }
  if (!cabs.length) return <T>(_r: Row, t: T) => t;
  const { leerSerie } = await import("./series.ts");
  const C = new Map(cabs.map((c) => [s(c.clave), c]));
  const P = new Map<string, Row[]>();
  for (const l of lins) { const k = s(l.ticket_clave); P.set(k, [...(P.get(k) || []), l]); }
  // deno-lint-ignore no-explicit-any
  return <T>(r: Row, t: T): T => { const k = claveDe(r, leerSerie(r, "so_num")); return overlayComision(t as any, C.get(k), P.get(k)) as T; };
}
