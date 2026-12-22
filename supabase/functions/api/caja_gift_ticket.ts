// Cada gift card física de una conversión (paquete o membresía) cobra una caja INV-123 ($3 con IVA).
// Las digitales no. Si además se vende una gift con «Agregar caja», esa caja se suma.
// La pantalla llegó a contar dos veces la lista activa (T.paq2gcSlots es alias de slots3 o slots6):
// 3 físicas se guardaban como 6 cajas. Esto corre solo al CREAR el ticket, sobre el payload
// que está entrando. No lee ni reescribe tickets ya guardados.
import { CAJA_GIFT } from "./alias_migo.ts";
import { n, round2, s, skuCode, type Row } from "./domain.ts";

export const PRECIO_CAJA_CON_IVA = CAJA_GIFT.pvp;

function esCaja(sku: string): boolean {
  return skuCode(sku) === CAJA_GIFT.sku;
}

/** Físicas de la conversión. slots3 y slots6 son las listas reales; un mismo código no se cobra dos veces. */
export function cajasFisicasDeSlots(slots3: unknown, slots6: unknown): number {
  const list = ([] as unknown[]).concat(Array.isArray(slots3) ? slots3 : [], Array.isArray(slots6) ? slots6 : []);
  const codes = new Set<string>();
  let anon = 0;
  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const sl = raw as Row;
    if (s(sl.tipo) !== "fisica") continue;
    const cod = s(sl.codigo).toUpperCase();
    if (!cod) { anon++; continue; }
    if (codes.has(cod)) continue;
    codes.add(cod);
  }
  return codes.size + anon;
}

function traeMarcaCaja(p: Row): boolean {
  return Object.prototype.hasOwnProperty.call(p, "gcCaja") || Object.prototype.hasOwnProperty.call(p, "gc_caja");
}

function cajaVentaMarcada(p: Row): boolean {
  const v = p.gcCaja !== undefined ? p.gcCaja : p.gc_caja;
  return v === true || v === 1 || v === "1" || v === "true";
}

function qtyCajaEn(productos: Row): { total: number; keys: string[] } {
  const keys: string[] = [];
  let total = 0;
  for (const [k, v] of Object.entries(productos)) {
    if (!esCaja(k)) continue;
    keys.push(k);
    const q = n(v);
    if (q > 0) total += q;
  }
  return { total, keys };
}

/**
 * Cantidad que debe quedar en INV-123, o null si este payload no se toca
 * (venta suelta de cajas, o un extra que no es el doble conteo).
 * Con gcCaja (pantalla nueva): físicas + 1 si la venta lleva caja. Sube si faltan;
 * baja solo cuando el exceso es exactamente una caja por cada física (el bug).
 * Sin la marca (pantalla vieja): solo el patrón caja + 2×físicas.
 */
export function qtyCajaGiftEsperada(p: Row, enviada: number): number | null {
  const fisicas = cajasFisicasDeSlots(p.paq2gcSlots3, p.paq2gcSlots6);
  if (traeMarcaCaja(p)) {
    // DEV-137: X gift cards vendidas con caja → X cajas (1 si no viene cantidad).
    const cantGc = Math.floor(n(p.gc_cantidad));
    const caja = cajaVentaMarcada(p) ? (cantGc > 1 ? Math.min(50, cantGc) : 1) : 0;
    if (fisicas === 0 && caja === 0) return null;
    const esperada = fisicas + caja;
    if (enviada === esperada) return esperada;
    if (enviada < esperada) return esperada;
    if (fisicas > 0 && enviada === esperada + fisicas) return esperada;
    return null;
  }
  if (!(fisicas > 0)) return null;
  if (enviada === fisicas * 2) return fisicas;
  if (enviada === fisicas * 2 + 1) return fisicas + 1;
  return null;
}

function ajusteEstimado(estimado: number, deltaCajas: number, descuento: unknown): number {
  if (!(estimado > 0) || deltaCajas === 0) return estimado;
  const dsc = s(descuento);
  if (/directo/i.test(dsc)) return estimado;
  let factor = 1;
  if (/%/.test(dsc) && /productos|total/i.test(dsc)) {
    const m = /(\d+(?:\.\d+)?)\s*%/.exec(dsc);
    if (m) factor = Math.max(0, 1 - Number(m[1]) / 100);
  }
  return round2(Math.max(0, estimado - deltaCajas * PRECIO_CAJA_CON_IVA * factor));
}

/** Corrige productos.INV-123 y el estimado del alta. No escribe en la base. */
export function corregirCajasGiftPayload(p: Row): { corregido: boolean; antes: number; despues: number } {
  const src = p.productos && typeof p.productos === "object" && !Array.isArray(p.productos) ? p.productos as Row : {};
  const { total, keys } = qtyCajaEn(src);
  const esperada = qtyCajaGiftEsperada(p, total);
  if (esperada == null || esperada === total) return { corregido: false, antes: total, despues: total };
  const prods: Row = { ...src };
  for (const k of keys) delete prods[k];
  if (esperada > 0) prods[CAJA_GIFT.sku] = esperada;
  p.productos = prods;
  if (p.estimado != null && p.estimado !== "") p.estimado = ajusteEstimado(n(p.estimado), total - esperada, p.descuento);
  return { corregido: true, antes: total, despues: esperada };
}
