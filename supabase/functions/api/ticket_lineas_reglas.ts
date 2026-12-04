// Reglas de líneas compartidas por el detalle del ticket (tickets_beta_api.lineasDe0) y la tarjeta de la
// lista (ticket_lista_card.lineasSinteticas). Emilia 04/12: el total de la lista tiene que ser SIEMPRE el
// mismo que el del ticket abierto (cortesías, gift cards, canjes, consumo interno, descuentos).
import { n, round2, s, skuCode, type Row } from "./domain.ts";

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
