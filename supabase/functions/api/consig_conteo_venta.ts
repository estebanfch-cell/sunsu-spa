// Tope de consignación desde el último conteo físico de la bodega Venta.
// Emilia, 16/12/2026: el punto de partida es su conteo; después solo se suman recepciones
// y se restan ventas confirmadas (también las que el kardex marcó propietario «sunsu»).
// Una OC bloquea solo si se cobrarían unidades que nunca hubo.
//
// El conteo del 04/12/2026 no está en beta_conteos. Sus filas de kardex (reg1204:*, «Registro
// conciliación 04/12/2026») son deltas de la conciliación, no la cantidad contada: esa cantidad
// verificada queda como ancla. Un conteo posterior se recupera de los datos, sin inventar:
// el saldo que dejó el último movimiento de ese registro, o —si no hay saldo— el ancla más
// los deltas del kardex hasta ese registro (la recepción, la venta y el ajuste del propio conteo).
// Un cuadre que dice «no cambia el stock» no entra. Un conteo aprobado de Venta/Consignación
// (beta_conteos) también reemplaza el ancla. Si un conteo nuevo no trae saldo y el SKU no tenía
// ancla, la cantidad no se puede saber y se deja la regla anterior.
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

const CONC_RE = /Registro conciliación\s+(\d{2})\/(\d{2})\/(\d{4})/i;
const BODEGAS_VENTA_DEF = new Set(["11111111-1111-4111-8111-111111111111", "66666666-6666-4666-8666-666666666666"]);

/** Cuadre contable que no mueve la cantidad física. No es un conteo nuevo ni un delta de stock. */
export function cuadreSinStock(m: Row): boolean {
  return s(m.doc_tipo) === "cuadre" || /no cambia el stock/i.test(s(m.nota));
}

/** Identidad de un conteo escrito en el kardex como la conciliación del 04/12, pero posterior.
 *  El 04/12 (reg1204 / fecha 04/12/2026) es el ancla y no se recalcula desde sus deltas. */
export function claveConteoKardex(m: Row): string | null {
  if (cuadreSinStock(m)) return null;
  const conc = s(m.nota).match(CONC_RE);
  if (conc) {
    const ymd = `${conc[3]}-${conc[2]}-${conc[1]}`;
    if (ymd === "2026-12-04") return null;
    return "conciliacion:" + ymd;
  }
  const leg = s(m.legacy_ref).match(/^(reg\d+):/i);
  if (leg) {
    if (leg[1].toLowerCase() === "reg1204") return null;
    return "legacy:" + leg[1].toLowerCase();
  }
  const tipo = s(m.tipo), doc = s(m.doc_tipo);
  if (tipo === "conteo" || doc === "conteo" || doc === "conteo_fisico") {
    const id = s(m.doc_numero) || s(m.doc_id);
    return id ? "conteo:" + id : null;
  }
  return null;
}

type Evento = { corte: string; conteo: string; lineas: Map<string, number>; parcial?: boolean; ms?: Row[] };

function eventoConfig(hasta: string): Evento | null {
  if (CORTE_CONTEO_VENTA_20261204 > hasta) return null;
  const lineas = new Map<string, number>();
  for (const [sku, q] of Object.entries(CONTADO_VENTA_20261204)) lineas.set(sku, q);
  return { corte: CORTE_CONTEO_VENTA_20261204, conteo: CONTEO_VENTA_20261204, lineas };
}

function corteIso(v: string): string {
  const t = Date.parse(v);
  return Number.isFinite(t) ? new Date(t).toISOString() : v;
}

/** Cantidad que dejó un conteo de kardex. Primero el saldo guardado en el movimiento; si no hay,
 *  el conteo anterior más los deltas posteriores (incluido el ajuste de esta conciliación). */
export function contadoTrasConteoKardex(sku: string, corte: string, movsDelConteo: Row[], prev: BaseConteo | undefined, movs: Row[], skuDe: (m: Row) => string, bodegas: Set<string>): number | null {
  const propios = movsDelConteo.filter((m) => skuDe(m) === sku && bodegas.has(s(m.bodega_id)) && m.saldo != null && s(m.saldo) !== "" && Number.isFinite(Number(m.saldo)));
  if (propios.length) {
    propios.sort((a, b) => s(a.fecha).localeCompare(s(b.fecha)) || s(a.id).localeCompare(s(b.id), undefined, { numeric: true }));
    return round2(n(propios[propios.length - 1].saldo));
  }
  if (!prev) return null;
  const desde = Date.parse(prev.corte);
  const hastaMs = Date.parse(corte);
  let extra = 0;
  for (const m of movs) {
    if (skuDe(m) !== sku || !bodegas.has(s(m.bodega_id)) || cuadreSinStock(m)) continue;
    const t = Date.parse(s(m.fecha));
    if (!Number.isFinite(t) || !(t > desde && t <= hastaMs)) continue;
    extra += n(m.delta);
  }
  return round2(prev.contado + extra);
}

/** Último conteo que manda, por SKU. Manda el más nuevo entre el ancla del 04/12, un conteo aprobado
 *  y una conciliación posterior escrita en el kardex. En un conteo de hoja (beta_conteos), el SKU de
 *  una familia contada que no aparece quedó en 0. En uno de kardex no se inventa esa cantidad. */
export function baseConteoVenta(conteos: Row[], lineas: Row[], skuDeProducto: (id: string) => string, hasta: string, skusConocidos: string[] = [], movs: Row[] = [], bodegas: Set<string> = BODEGAS_VENTA_DEF): Map<string, BaseConteo> {
  const eventos: Evento[] = [];
  const cfg = eventoConfig(hasta);
  if (cfg) eventos.push(cfg);
  const skuDe = (m: Row) => skuDeProducto(s(m.producto_id)) || skuCode(s(m.sku));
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
  const grupos = new Map<string, Row[]>();
  for (const m of movs) {
    const k = claveConteoKardex(m);
    if (!k || !s(m.fecha)) continue;
    const arr = grupos.get(k) || [];
    arr.push(m);
    grupos.set(k, arr);
  }
  for (const [id, ms] of grupos) {
    const corte = corteIso(ms.map((m) => s(m.fecha)).sort().at(-1) || "");
    if (!corte || corte <= CORTE_CONTEO_VENTA_20261204 || corte > hasta) continue;
    const skusEv = ms.some((m) => { const sku = skuDe(m); return !!sku && bodegas.has(s(m.bodega_id)); });
    if (skusEv) eventos.push({ corte, conteo: id, lineas: new Map(), parcial: true, ms });
  }
  eventos.sort((a, b) => a.corte.localeCompare(b.corte) || (a.parcial ? 1 : 0) - (b.parcial ? 1 : 0));
  const out = new Map<string, BaseConteo>();
  const famCorte = new Map<string, string>();
  for (const ev of eventos) {
    if (ev.parcial && ev.ms) {
      const skusEv = new Set<string>();
      for (const m of ev.ms) {
        const sku = skuDe(m);
        if (sku && bodegas.has(s(m.bodega_id))) skusEv.add(sku);
      }
      const fams = new Set([...skusEv].map(familiaSkuConteo).filter(Boolean));
      const candidatos = new Set<string>(skusEv);
      for (const sku of skusConocidos) if (fams.has(familiaSkuConteo(sku))) candidatos.add(sku);
      for (const sku of out.keys()) if (fams.has(familiaSkuConteo(sku))) candidatos.add(sku);
      for (const sku of candidatos) {
        const q = contadoTrasConteoKardex(sku, ev.corte, ev.ms, out.get(sku), movs, skuDe, bodegas);
        if (q == null) continue;
        out.set(sku, { sku, contado: q, corte: ev.corte, conteo: ev.conteo });
      }
      continue;
    }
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
