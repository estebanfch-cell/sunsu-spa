// Reglas de líneas compartidas por el detalle del ticket (tickets_beta_api.lineasDe0) y la tarjeta de la
// lista (ticket_lista_card.lineasSinteticas). Emilia 04/12: el total de la lista tiene que ser SIEMPRE el
// mismo que el del ticket abierto (cortesías, gift cards, canjes, consumo interno, descuentos).
import { b, n, round2, s, skuCode, ymdUtc, type Row } from "./domain.ts";
import { skuMigoABeta } from "./migo_lineas.ts";
import { fechaGye, namesMatch } from "./migo_cuadre.ts";

/** Códigos marcados «[CORTESIA…]» al crear el ticket (servicios adicionales): van en $0 con la píldora Cortesía. */
export function cortesiasDe(r: Row): Set<string> {
  const out = new Set<string>();
  for (const part of s(r.servicios_adicionales).split("|")) {
    if (!/\[CORTES[IÍ]A/i.test(part)) continue;
    const m = part.trim().match(/^(SUNSU-[A-Z]{0,3}-?\d+|[A-Z]{2,3}-\d{3})/i);
    if (m) out.add(skuCode(m[1]));
  }
  return out;
}

/** TK195: si hay una sola línea de gift card, se le asigna lo cobrado que no explican las demás líneas. */
export function asignarCobradoGift(lineas: Row[], cobrado: number): void {
  const gifts = lineas.filter((l) => l.tipo === "gift");
  if (gifts.length !== 1 || !(cobrado > 0)) return;
  const otros = lineas.filter((l) => l.tipo !== "gift" && l.tipo !== "diferencia");
  const sumaOtros = round2(otros.reduce((a, l) => {
    const bruto = round2(n(l.cantidad) * n(l.precio_unit));
    const desc = l.descuento_tipo === "$" ? n(l.descuento_valor) : l.descuento_tipo === "%" ? round2(bruto * n(l.descuento_valor) / 100) : 0;
    return a + bruto - desc;
  }, 0));
  const resto = round2(cobrado - sumaOtros);
  if (resto <= 0.05) return;
  const g = gifts[0];
  const actual = round2(n(g.cantidad) * n(g.precio_unit));
  if (!(actual > 0) || (Math.abs(actual - 34.5) <= 0.05 && Math.abs(resto - actual) > 0.05)) {
    g.precio_unit = n(g.cantidad) ? round2(resto / n(g.cantidad)) : resto;
    g.estimado = false;
  }
}

export type LineaMigo = { sku: string; nombre: string; cantidad: number; unitCon: number; descCon: number; totalCon: number };

/** Líneas de una factura Migo con IVA (una sola copia: la usan el detalle y la lista). */
export function armarLineasMigo(L: Row[]): LineaMigo[] {
  const r2 = (v: number) => Math.round(v * 100) / 100;
  return L.map((l) => {
    const cant = n(l.cantidad) || 1, sub = n(l.subtotal), iva = n(l.iva);
    const tot = n(l.total) || r2(sub + (iva || sub * 0.15));
    const unitSin = n(l.precio_unit) || (cant ? sub / cant : 0);
    const unitCon = r2(unitSin * 1.15), bruto = r2(unitCon * cant);
    return { sku: skuMigoABeta(s(l.codigo || l.sku) || s(l.producto)), nombre: s(l.producto || l.nombre), cantidad: cant, unitCon, descCon: Math.max(0, r2(bruto - tot)), totalCon: r2(tot) };
  }).filter((l) => l.sku || l.nombre);
}

/**
 * Misma regla que `facturaMigoDeTicket` del detalle (TK72/TK195), en memoria y sin consultas: la factura Migo del ticket
 * (por fac_7 o por cruce estricto clienta + fecha + total) manda sobre las líneas cuando su total cuadra con lo cobrado (±$1).
 * Solo usa beta_migo_facturas_vivo (con líneas). Devuelve el total de las líneas de la factura o null.
 */

/* DEV-103: totalFacturaMigoTicket recorría TODAS las facturas Migo por cada ticket y recalculaba los dígitos de cada número de
   factura en cada comparación (≈15 % del CPU de la precarga). Se guardan los dígitos por número y un índice por los últimos 9
   dígitos (débil, por arreglo de facturas del pedido). Devuelve EXACTAMENTE la misma factura que Array.find: la primera que cumple. */
const DIGS = new Map<string, string>();
function digsCacheado(f: unknown): string {
  const k = s(f);
  let v = DIGS.get(k);
  if (v === undefined) { v = k.replace(/\D/g, ""); if (DIGS.size > 20000) DIGS.clear(); DIGS.set(k, v); }
  return v;
}
const INDICE_FAC = new WeakMap<Row[], Map<string, Row[]>>();
function buscarFactura(facturas: Row[], dig: string, pad: string): Row | undefined {
  let idx = INDICE_FAC.get(facturas);
  if (!idx) {
    idx = new Map();
    for (const x of facturas) {
      const d9 = digsCacheado(x.factura).slice(-9);
      const l = idx.get(d9);
      if (l) l.push(x); else idx.set(d9, [x]);
    }
    INDICE_FAC.set(facturas, idx);
  }
  const cand = idx.get(pad);
  if (!cand) return undefined;
  for (const x of cand) if (digsCacheado(x.factura).replace(/^0+/, "").endsWith(dig)) return x;
  return undefined;
}
export function totalFacturaMigoTicket(r: Row, facturas: Row[] | undefined): number | null {
  if (!facturas || !facturas.length) return null;
  const cobrado = n(r.estimado);
  const lineasDe = (f: Row): LineaMigo[] => Array.isArray(f.lineas) && (f.lineas as Row[]).length ? armarLineasMigo(f.lineas as Row[]) : [];
  const digs = digsCacheado;
  const porFac = (fac: string): LineaMigo[] | null => {
    const dig = s(fac).replace(/\.0+$/, "").replace(/\D/g, "").replace(/^0+/, "");
    if (!dig) return null;
    const pad = dig.padStart(9, "0");
    const f = buscarFactura(facturas, dig, pad);
    const L = f ? lineasDe(f) : [];
    return L.length ? L : null;
  };
  let L: LineaMigo[] | null = null;
  let totalFac = 0;
  const fac = s(r.fac_7);
  if (b(r.fac) || fac) {
    const f = (() => { const dig = s(fac).replace(/\.0+$/, "").replace(/\D/g, "").replace(/^0+/, ""); return dig ? buscarFactura(facturas, dig, dig.padStart(9, "0")) : undefined; })();
    L = porFac(fac);
    if (L && f) totalFac = n(f.total);
  }
  if (!L) {
    const nom = (s(r.nombre) + " " + s(r.apellido)).trim();
    if (!(cobrado > 0) || !nom) return null;
    const fechas = [...new Set([fechaGye(r.timestamp), ymdUtc(r.timestamp), ymdUtc(r.created_at)].filter(Boolean))];
    for (const ymd of fechas) {
      const hits = facturas.filter((x) => s(x.fecha).slice(0, 10) === ymd && Math.abs(n(x.total) - cobrado) <= 1 && namesMatch(nom, x.cliente) >= 2 && Array.isArray(x.lineas) && (x.lineas as Row[]).length);
      if (hits.length === 1) { const l2 = porFac(digs(hits[0].factura).slice(-9)); if (l2) { L = l2; totalFac = n(hits[0].total); break; } }
    }
  }
  if (!L || !L.length || Math.abs(totalFac - cobrado) > 1) return null;
  return round2(L.reduce((a, l) => a + l.totalCon, 0));
}
