import { extraerCodigosGc } from "./gift_beta.ts";
// TK98 (Emilia 18/11): tickets en $0 que no se cobran ni se facturan.
//  · Gift card de cortesía («CORTESIA, 26-173, PREMIUM. De: Emilia. Para: Mónica Ribadeneira.»)
//  · Consumo interno (clienta «Sunsu Spa» o RUC de Sunsu): productos sacados para cabina/carrito.
// Se muestran con sus líneas a $0 y estado gris «Cortesía» / «Consumo interno»; nunca «Por cobrar» ni «Sin factura».
import { CEDULA_INTERNA, n, normCedula, round2, s, skuCode, type Row } from "./domain.ts";

export type SinCobro = "cortesia" | "interno" | "canje" | "canje_gift";
// TK99 (Emilia 18/11): canje de sesión de paquete en $0 («Paquete?» = «SI, 2/3»): estado gris «Canje de paquete».
export type GiftCortesia = { codigo: string; tipo: string; de: string; para: string };

function sinTildes(v: unknown): string { return s(v).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim(); }

export function giftCortesia(v: unknown): GiftCortesia | null {
  const x = s(v).trim();
  if (!/^cortes[ií]a\b/i.test(x)) return null;
  const cod = extraerCodigosGc(x)[0] || "";
  const resto = x.replace(/^cortes[ií]a\s*,?\s*/i, "").replace(cod, "").replace(/^\s*,\s*/, "");
  const tipo = s(resto.split(/[.,]/)[0]).replace(/^(de|para):.*/i, "").trim();
  const de = s((resto.match(/\bDe:\s*([^.]+)/i) || [])[1]).trim();
  const para = s((resto.match(/\bPara:\s*([^.]+)/i) || [])[1]).trim();
  return { codigo: cod, tipo, de, para };
}

/** DEV-85: el RUC de Sunsu (1793219469001) comparado en dígitos crudos. normCedula le quita el «001»
 *  final a los RUC, así que antes solo se reconocía por el nombre «Sunsu Spa». */
export function esRucInterno(v: unknown): boolean {
  const d = s(v).replace(/\D/g, "");
  if (!d) return false;
  const base = CEDULA_INTERNA.replace(/\D/g, "");
  return d === base || (base.endsWith("001") && d === base.slice(0, -3));
}

export function esConsumoInterno(t: Row): boolean {
  if (sinTildes(s(t.nombre) + " " + s(t.apellido)) === "sunsu spa") return true;
  const orig = t.orig && typeof t.orig === "object" ? t.orig as Row : {};
  if ([t.id_3, t.cedula, t.ruc, orig.cliente_key, orig.cedula, orig.ruc].some(esRucInterno)) return true;
  // Registro de clienta «SUNSU SPA» (beta_clientes) enlazado al ticket.
  const cli = t.cliente && typeof t.cliente === "object" ? t.cliente as Row : null;
  if (cli && (sinTildes(cli.nombre) === "sunsu spa" || esRucInterno(cli.cedula))) return true;
  return false;
}

/** DEV-85: facial/servicio de cortesía marcado al crear el ticket: col. «Paquete?» = «CORTESIA»
 *  (cobro = cortesía) o motivo de descuento «Cortesía». */
export function esCortesiaTicket(t: Row): boolean {
  if (giftCortesia(t.venta_gift)) return true;
  const orig = t.orig && typeof t.orig === "object" ? t.orig as Row : {};
  if (/^\s*cortes[ií]a\b/i.test(s(t.paquete || orig["Paquete?"]))) return true;
  const just = s(orig.justificacion_descuento) || s(t.justificacion_descuento);
  return /^\s*cortes[ií]a\b/i.test(just);
}

/** DEV-85: ticket que no se factura nunca: consumo interno de Sunsu, o cortesía en $0 (lo cobrado = 0).
 *  Una cortesía con extras cobrados (estimado > 0) sigue pidiendo factura por lo cobrado. */
export function exentoFaltaFactura(t: Row, cab?: Row | null): boolean {
  const orig = t.orig && typeof t.orig === "object" ? t.orig as Row : {};
  if (orig.anulado === true) return false;
  if (esConsumoInterno(t)) return true;
  if (canjeGiftCero(t, cab)) return true; // DEV-83: gift card que cubre todo el ticket: no hay nada que facturar
  return esCortesiaTicket(t) && !(n(t.estimado) > 0.004);
}

/**
 * DEV-83 (Emilia 09/12, TK-SO-2133): ticket en $0 cubierto por completo por una gift card («SI, 26-166, aplica 145.00»).
 * Se trata como el canje de paquete: cerrado, sin «Por cobrar» ni «Falta factura». Si el ticket tiene extras cobrados
 * (estimado > 0, o líneas beta con total > 0) NO es un canje en $0: esos extras siguen pidiendo factura.
 */
export function canjeGiftCero(t: Row, cab?: Row | null): boolean {
  if (n(t.estimado) > 0.004) return false;
  if (!/^\s*SI\b/i.test(s(t.gift_card))) return false;
  if (cab && cab.lineas_beta === true && n(cab.total) > 0.004) return false;
  return true;
}

/** Solo si el ticket no cobró nada (estimado ≤ 0). */
export function tipoSinCobro(t: Row, cab?: Row | null): SinCobro | null {
  const orig = t.orig && typeof t.orig === "object" ? t.orig as Row : {};
  if (orig.anulado === true) return null;
  if (n(t.estimado) > 0.004) return null;
  if (esConsumoInterno(t)) return "interno";
  if (esCortesiaTicket(t)) return "cortesia";
  if (sesionPaquete(t)) return "canje";
  if (canjeGiftCero(t, cab)) return "canje_gift";
  return null;
}
export const ETQ_SIN_COBRO: Record<SinCobro, string> = { cortesia: "Cortesía", interno: "Consumo interno", canje: "Canje de paquete", canje_gift: "Canje de gift card" };

/** Sesión canjeada del paquete: «SI, 2/3» → { n: 2, total: 3 }. Solo «SI…» (canje); «NO» o vacío → null. */
export function sesionPaquete(t: Row): { n: number; total: number } | null {
  const v = s(t.paquete || (t.orig && typeof t.orig === "object" ? (t.orig as Row)["Paquete?"] : ""));
  if (!/^\s*SI\b/i.test(v)) return null;
  const m = /(\d+)\s*\/\s*(\d+)/.exec(v);
  return m ? { n: Number(m[1]), total: Number(m[2]) } : { n: 0, total: 0 };
}

/** Paquete del que sale la sesión: el que tiene un uso con la fecha del ticket; si no, el de N sesiones más reciente. */
export function paqueteDeCanje(paqs: Row[], fecha: string, ses: { n: number; total: number }): Row | null {
  const ymd = s(fecha).slice(0, 10);
  const conFecha = paqs.find((p) => (Array.isArray(p.usos) ? p.usos as Row[] : []).some((u) => u.usado && s(u.fecha).slice(0, 10) === ymd));
  if (conFecha) return conFecha;
  const mismos = paqs.filter((p) => !ses.total || n(p.total) === ses.total).sort((a, b0) => Number(b0.id || 0) - Number(a.id || 0));
  return mismos[0] || null;
}

export function textoCanje(p: Row | null, ses: { n: number; total: number }): string {
  const cod = p ? s(p.codigo) || s(p.sku) : "";
  return ["Canje paquete" + (cod ? " " + cod : ""), ses.total ? "sesión " + ses.n + "/" + ses.total : ""].filter(Boolean).join(" · ");
}

/** Valor nominal de la gift card: $ escrito, o el facial del catálogo por su tipo (K-LIFT → Facial K-Lift), o la gift card estándar. */
export function valorNominalGift(g: GiftCortesia, catalogo: Row[]): number {
  const m = /\$\s*(\d+(?:[.,]\d+)?)/.exec(g.tipo);
  if (m) return round2(Number(m[1].replace(",", ".")));
  const k = sinTildes(g.tipo).replace(/[^a-z0-9]/g, "");
  const pvp = (c: Row) => n(c.total_con_iva) || n(c.pvp) || round2(n(c.subtotal) * 1.15);
  if (k && k !== "premium") {
    const f = (catalogo || []).find((c) => /^facial/i.test(s(c.tipo)) && sinTildes(c.producto_servicio || c.nombre).replace(/[^a-z0-9]/g, "").endsWith(k));
    if (f) return round2(pvp(f));
  }
  const gc = (catalogo || []).find((c) => skuCode(s(c.sku)) === "35");
  return gc ? round2(pvp(gc)) : 65;
}

export function nombreLineaGift(g: GiftCortesia, nominal: number): string {
  return ["Gift card " + g.codigo, g.tipo, g.para ? "para " + g.para : "", nominal > 0 ? "valor $" + nominal.toFixed(2) : ""].filter(Boolean).join(" · ");
}
