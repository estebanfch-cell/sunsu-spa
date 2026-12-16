// Tope de consignación desde el último conteo físico de la bodega Venta.
// Emilia, 16/12/2026: el punto de partida es su conteo; después solo se suman recepciones
// y se restan ventas confirmadas (también las que el kardex marcó propietario «sunsu»).
// Una OC bloquea solo si se cobrarían unidades que nunca hubo.
//
// El conteo del 04/12/2026 (18:34–18:45 EC, «Registro conciliación 04/12/2026») no está en
// beta_conteos (ahí solo hay CF-001 Oficina y CF-002 cancelado). Las filas reg1204:* del kardex
// son asientos de conciliación (deltas, varios dicen «no cambia el stock»), no la cantidad contada.
// No se inserta nada en producción: la cantidad contada vive aquí. Un conteo aprobado posterior
// de Venta o Consignación (beta_conteos + beta_conteo_lineas) reemplaza esta base para su familia.
import { n, round2, s, skuCode, type Row } from "./domain.ts";

export type BaseConteo = { sku: string; contado: number; corte: string; conteo: string };

/** Corte del registro: último movimiento de la conciliación, 19:45 EC del 04/12 = 00:45 UTC del 05/12. */
export const CORTE_CONTEO_VENTA_20261204 = "2026-12-05T00:45:00.000Z";
export const CONTEO_VENTA_20261204 = "reg1204";

/** Cantidad contada por SKU. PH (Aphlora) no se contó. SU-009 sí, pero no se le paga a un proveedor. */
export const CONTADO_VENTA_20261204: Record<string, number> = {
  "AS-001": 5, "AS-002": 5, "AS-003": 0, "AS-004": 13, "AS-005": 10, "AS-006": 0, "AS-007": 5, "AS-009": 5, "AS-010": 0,
  "JN-001": 16, "JN-003": 2, "JN-005": 11, "JN-006": 26, "JN-008": 14, "JN-009": 0,
  "BV-001": 3,
  "ML-001": 11, "ML-002": 10, "ML-003": 0, "ML-004": 2, "ML-005": 5, "ML-006": 5, "ML-007": 2, "ML-011": 5, "ML-013": 5, "ML-015": 5,
  "HT-007": 6, "HT-010": 4,
  "VK-001": 0, "VK-005": 8, "VK-006": 5, "VK-007": 3, "VK-008": 0, "VK-009": 6, "VK-010": 5, "VK-011": 3, "VK-012": 5, "VK-013": 17, "VK-014": 2, "VK-015": 0, "VK-016": 6, "VK-017": 2,
  "SU-009": 13,
};

export function familiaSkuConteo(sku: string): string {
  const m = skuCode(sku).match(/^([A-Z]{2,3})-/);
  return m ? m[1] : "";
}

const esVentaTk = (m: Row) => s(m.tipo) === "venta" || (s(m.tipo) === "anulacion" && s(m.doc_tipo) === "ticket");
const esRecepcion = (m: Row) => s(m.tipo) === "recepcion" || (["recepcion", "restock", "entrada", "oc"].includes(s(m.doc_tipo)) && ["anulacion", "ajuste"].includes(s(m.tipo)));
/** Cuadres contables (DEV-99) y el propio registro del conteo: no son mercadería que entra o sale. */
export function esAsientoDelConteo(m: Row): boolean {
  const tipo = s(m.tipo), doc = s(m.doc_tipo);
  return doc === "cuadre" || doc === "conteo" || doc === "conteo_fisico" || doc === "desliga" || tipo === "conteo"
    || /^(dev99b?-cuadre|reg1204):/.test(s(m.legacy_ref))
    || /^Registro conciliación/i.test(s(m.nota));
}

type Evento = { corte: string; conteo: string; lineas: Map<string, number> };

function eventoConfig(hasta: string): Evento | null {
  if (CORTE_CONTEO_VENTA_20261204 > hasta) return null;
  const lineas = new Map<string, number>();
  for (const [sku, q] of Object.entries(CONTADO_VENTA_20261204)) lineas.set(sku, q);
  return { corte: CORTE_CONTEO_VENTA_20261204, conteo: CONTEO_VENTA_20261204, lineas };
}

/** Último conteo que manda, por SKU. Un conteo aprobado de Venta/Consignación posterior pisa la base del 04/12
 *  en las familias que contó. Un SKU de una familia contada que no aparece quedó en 0. */
export function baseConteoVenta(conteos: Row[], lineas: Row[], skuDeProducto: (id: string) => string, hasta: string, skusConocidos: string[] = []): Map<string, BaseConteo> {
  const eventos: Evento[] = [];
  const cfg = eventoConfig(hasta);
  if (cfg) eventos.push(cfg);
  const ok = conteos.filter((c) => s(c.estado) === "aprobado" && ["VENTA", "CONSIGNACION"].includes(s(c.bodega).toUpperCase()))
    .map((c) => ({ c, corte: new Date(s(c.stock_aplicado_at) || s(c.aprobado_at) || s(c.fecha)).toISOString() }))
    .filter((x) => Number.isFinite(Date.parse(x.corte)) && x.corte <= hasta)
    .sort((a, b) => a.corte.localeCompare(b.corte));
  for (const { c, corte } of ok) {
    const lineasEv = new Map<string, number>();
    for (const l of lineas) {
      if (s(l.conteo_id) !== s(c.id) || l.contado == null || s(l.contado) === "") continue;
      const sku = skuDeProducto(s(l.producto_id)) || skuCode(s(l.sku));
      if (sku) lineasEv.set(sku, n(l.contado));
    }
    if (lineasEv.size) eventos.push({ corte, conteo: s(c.numero) || s(c.id), lineas: lineasEv });
  }
  eventos.sort((a, b) => a.corte.localeCompare(b.corte));
  const out = new Map<string, BaseConteo>();
  const famCorte = new Map<string, string>();
  for (const ev of eventos) {
    const fams = new Set<string>();
    for (const sku of ev.lineas.keys()) {
      const f = familiaSkuConteo(sku);
      if (f) fams.add(f);
    }
    for (const [sku, base] of out) {
      if (fams.has(familiaSkuConteo(sku)) && base.corte < ev.corte) out.delete(sku);
    }
    for (const f of fams) famCorte.set(f, ev.corte);
    for (const [sku, q] of ev.lineas) out.set(sku, { sku, contado: q, corte: ev.corte, conteo: ev.conteo });
  }
  for (const sku of skusConocidos) {
    const f = familiaSkuConteo(sku);
    const corteFam = famCorte.get(f);
    if (!f || !corteFam || out.has(sku)) continue;
    const muestra = [...out.values()].find((b) => familiaSkuConteo(b.sku) === f && b.corte === corteFam);
    if (!muestra) continue;
    out.set(sku, { sku, contado: 0, corte: muestra.corte, conteo: muestra.conteo });
  }
  return out;
}

export type SaldoConteo = {
  saldoFin: number; recepciones: number; ventas: number; ajustes: number;
  ventasAntesIni: number; ventasPrevias: number;
};

/** Saldo al cierre de la quincena y las ventas que arman el tope.
 *  La venta cae en la fecha de su ticket. El propietario «sunsu» no la esconde: igual salió de la bodega. */
export function saldoDesdeConteo(
  base: BaseConteo, movs: Row[], skuDe: (m: Row) => string, ini: string, fin: string,
  fechaTicket: (m: Row) => string, bodegas: Set<string>,
): SaldoConteo {
  let rec = 0, ven = 0, aj = 0, antes = 0, previas = 0;
  const corteMs = Date.parse(base.corte);
  for (const m of movs) {
    if (skuDe(m) !== base.sku || !bodegas.has(s(m.bodega_id))) continue;
    if (esAsientoDelConteo(m) || s(m.tipo).startsWith("transferencia")) continue;
    const t = Date.parse(s(m.fecha));
    if (!Number.isFinite(t)) continue;
    if (esVentaTk(m)) {
      const f = fechaTicket(m) || s(m.fecha).slice(0, 10);
      const qty = -n(m.delta);
      if (t > corteMs) {
        if (f <= fin) ven += qty;
        if (f < ini) antes += qty;
      } else if (f >= ini && f <= fin) previas += qty;
      continue;
    }
    if (!(t > corteMs) || s(m.fecha).slice(0, 10) > fin) continue;
    if (esRecepcion(m)) rec += n(m.delta);
    else aj += n(m.delta);
  }
  return {
    saldoFin: round2(base.contado + rec - ven + aj),
    recepciones: round2(rec), ventas: round2(ven), ajustes: round2(aj),
    ventasAntesIni: round2(antes), ventasPrevias: round2(previas),
  };
}

/** Bloquea solo lo que dejaría cobradas más unidades de las que hubo en la quincena.
 *  tope = contado + vendidas en la quincena antes del corte + recepciones − mermas
 *  − lo vendido después del corte en quincenas anteriores (ya salió y se cobra en su OC). */
export function evaluarConConteo(sku: string, vendidoPeriodo: number, saldo: SaldoConteo, base: BaseConteo) {
  const tope = round2(Math.max(0, base.contado + saldo.ventasPrevias + saldo.recepciones + Math.min(0, saldo.ajustes) - saldo.ventasAntesIni));
  const exceso = round2(Math.max(0, vendidoPeriodo - tope));
  return {
    sku, vendido: vendidoPeriodo, conteo: base.contado, conteoCorte: base.corte,
    ventasPrevias: saldo.ventasPrevias, recepciones: saldo.recepciones, ventasPost: saldo.ventas,
    saldoFin: saldo.saldoFin, tope, exceso, bloquea: exceso > 0,
    motivo: exceso > 0
      ? `Se cobrarían ${vendidoPeriodo} y desde el conteo ${base.conteo} solo hubo ${tope} (conteo ${base.contado} + recepciones ${saldo.recepciones} + vendidas en la quincena antes del conteo ${saldo.ventasPrevias})`
      : "",
  };
}
