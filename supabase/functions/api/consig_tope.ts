// DEV-88 (Emilia 11/12/2026): una OC de consignación NUNCA cobra al proveedor más unidades que
// recibido − ya cobrado (por SKU), y cada línea se cruza con las facturas Migo del mismo producto en el
// periodo (±3 días): la que no tiene factura suficiente se marca en rojo. Nace de la OC-091 (VK), que cobró
// VK-015/VK-012/VK-013/VK-009 «fantasma» de tickets de la hoja con columnas corridas.
import { n, round2, s, skuCode, type Row } from "./domain.ts";
import type { Db } from "./db.ts";
import { normalizarLineaFactura } from "./migo_lineas.ts";

export const VENTANA_MIGO_DIAS = 3;
/** Documentos de entrada al stock: la recepción y sus reversos (anulación / ajuste del mismo documento). */
const DOCS_RECEPCION = new Set(["recepcion", "restock", "entrada", "oc"]);

export type SkuDe = (m: Row) => string;

/** Recibido por SKU = recepciones del kardex + sus anulaciones / reversos (mismo tipo de documento). */
export function recibidoPorSku(movs: Row[], skuDe: SkuDe): Map<string, number> {
  const out = new Map<string, number>();
  for (const m of movs) {
    const tipo = s(m.tipo), doc = s(m.doc_tipo);
    const esRec = tipo === "recepcion" || (DOCS_RECEPCION.has(doc) && (tipo === "anulacion" || tipo === "ajuste"));
    if (!esRec) continue;
    const sku = skuDe(m);
    if (!sku) continue;
    out.set(sku, round2((out.get(sku) || 0) + n(m.delta)));
  }
  return out;
}

function jsonDe(v: unknown): Row {
  try { return (typeof v === "string" ? JSON.parse(v) : (v || {})) as Row; } catch { return {}; }
}

/** Ya cobrado por SKU: OC de consignación del sistema viejo (ordenes_compra.fact) + las del app (erp_oc no canceladas).
 *  excluir: ids / números de OC que no cuentan (la OC del mismo periodo que se está calculando). */
export function cobradoPorSku(ordenes: Row[], ocs: Row[], lineas: Row[], skuDeProducto: (id: string) => string, excluir: Set<string> = new Set()): { total: Map<string, number>; detalle: Map<string, { oc: string; cant: number }[]> } {
  const total = new Map<string, number>();
  const detalle = new Map<string, { oc: string; cant: number }[]>();
  const add = (sku: string, oc: string, q: number) => {
    if (!sku || !(q > 0)) return;
    total.set(sku, round2((total.get(sku) || 0) + q));
    const d = detalle.get(sku) || []; d.push({ oc, cant: q }); detalle.set(sku, d);
  };
  const vistos = new Set<string>();
  const consig = ocs.filter((o) => s(o.tipo) === "consignacion" && s(o.estado) !== "cancelada" && !excluir.has(s(o.id)) && !excluir.has(s(o.numero)));
  const porOc = new Map(consig.map((o) => [s(o.id), o]));
  for (const l of lineas) {
    const o = porOc.get(s(l.oc_id)); if (!o) continue;
    add(skuDeProducto(s(l.producto_id)), s(o.numero), n(l.cantidad));
    vistos.add(s(o.numero));
  }
  for (const o of ordenes) {
    const num = s(o.numorden);
    if (vistos.has(num) || excluir.has(num)) continue;
    const j = jsonDe(o.json);
    for (const it of (Array.isArray(j.fact) ? j.fact as Row[] : [])) add(skuCode(s(it.sku)), num, n(it.vendido || it.cant));
  }
  return { total, detalle };
}

function sumarDias(ymd: string, d: number): string {
  const t = Date.parse(ymd + "T12:00:00Z");
  return Number.isFinite(t) ? new Date(t + d * 86400e3).toISOString().slice(0, 10) : ymd;
}

/** Unidades por SKU en facturas Migo del periodo ±3 días. hayDatos = hay al menos una factura importada en esa ventana. */
export function migoPorSku(facturas: Row[], ini: string, fin: string, canon: (code: string) => string, dias = VENTANA_MIGO_DIAS): { qty: Map<string, number>; hayDatos: boolean; facturas: Map<string, string[]> } {
  const a = sumarDias(ini, -dias), b = sumarDias(fin, dias);
  const qty = new Map<string, number>();
  const facs = new Map<string, string[]>();
  let hayDatos = false;
  for (const f of facturas) {
    const fecha = s(f.fecha).slice(0, 10);
    if (!fecha || fecha < a || fecha > b) continue;
    hayDatos = true;
    const L = Array.isArray(f.lineas) ? f.lineas as Row[] : (() => { try { return JSON.parse(s(f.lineas)) as Row[]; } catch { return []; } })();
    for (const l of L) {
      const nl = normalizarLineaFactura(l); if (!nl || !nl.sku) continue;
      const sku = canon(skuCode(nl.sku));
      qty.set(sku, round2((qty.get(sku) || 0) + nl.cantidad));
      const x = facs.get(sku) || []; const num = s(f.factura).slice(-6); if (!x.includes(num)) x.push(num); facs.set(sku, x);
    }
  }
  return { qty, hayDatos, facturas: facs };
}

export type Control = {
  sku: string; vendido: number; recibido: number; yaCobrado: number; tope: number;
  historialOk: boolean; exceso: number; bloquea: boolean;
  migo: number | null; faltaMigo: number; rojo: boolean; facturasMigo: string[]; motivo: string;
};

/** Regla por línea. Bloquea si se cobraría más que recibido − ya cobrado. Si el historial del SKU está
 *  incompleto (ya se cobró más de lo que el kardex registra recibido: stock anterior al sistema), no bloquea
 *  pero lo marca para revisar. Rojo = faltan facturas Migo del mismo producto en el periodo (±3 días). */
export function evaluarLinea(sku: string, vendido: number, recibido: number, yaCobrado: number, migo: number | null, stockActual = 0): Control {
  // Historial completo = lo recibido explica lo ya cobrado Y el stock que hay hoy (recibido − cobrado ≥ stock).
  // Si hay stock que ninguna recepción registra (stock anterior al sistema, conteo inicial), no se bloquea: se avisa.
  const historialOk = recibido >= yaCobrado && round2(recibido - yaCobrado) >= round2(Math.max(0, stockActual));
  const tope = round2(Math.max(0, recibido - yaCobrado));
  const exceso = historialOk ? round2(Math.max(0, vendido - tope)) : 0;
  const faltaMigo = migo == null ? 0 : round2(Math.max(0, vendido - migo));
  const bits: string[] = [];
  if (exceso > 0) bits.push(`Se cobrarían ${vendido} y solo quedan ${tope} por cobrar (recibido ${recibido} − ya cobrado ${yaCobrado})`);
  if (!historialOk) bits.push(`Historial incompleto: recibido ${recibido}, ya cobrado ${yaCobrado}, stock hoy ${round2(stockActual)}. Revisar antes de pagar`);
  if (faltaMigo > 0) bits.push(migo ? `Migo solo tiene ${migo} factura(s) de este producto en el periodo (±3 días)` : "Sin factura Migo de este producto en el periodo (±3 días)");
  return { sku, vendido, recibido, yaCobrado, tope, historialOk, exceso, bloquea: exceso > 0, migo, faltaMigo, rojo: exceso > 0 || faltaMigo > 0, facturasMigo: [], motivo: bits.join(" · ") };
}

/** Carga lo necesario y evalúa las líneas [{sku, cantidad}] de una OC de consignación del periodo ini..fin. */
export async function controlConsig(db: Db, lineas: { sku: string; cantidad: number }[], ini: string, fin: string, excluir: Set<string> = new Set()): Promise<{ lineas: Control[]; bloqueos: Control[]; rojas: Control[]; migoDatos: boolean; error?: string }> {
  const all = async (t: string) => { try { return await db.all(t); } catch { return [] as Row[]; } };
  const [prods, movs, ordenes, ocs, ocl, migoRows, stock] = await Promise.all([all("erp_productos"), all("erp_movimientos"), all("ordenes_compra"), all("erp_oc"), all("erp_oc_lineas"), all("beta_migo_facturas_vivo"), all("erp_stock")]);
  const porId = new Map(prods.map((p) => [s(p.id), p]));
  const porSku = new Set(prods.map((p) => skuCode(s(p.sku))));
  const alterno = new Map<string, string>();
  for (const p of prods) for (const k of [p.sku_proveedor, p.codigo_interno]) { const c = skuCode(s(k)); if (c && !porSku.has(c)) alterno.set(c, skuCode(s(p.sku))); }
  const canon = (c: string) => porSku.has(c) ? c : (alterno.get(c) || c);
  const skuDeProducto = (id: string) => { const p = porId.get(id); return p ? skuCode(s(p.sku)) : ""; };
  const rec = recibidoPorSku(movs, (m) => skuDeProducto(s(m.producto_id)));
  const cob = cobradoPorSku(ordenes, ocs, ocl, skuDeProducto, excluir);
  const mg = migoPorSku(migoRows, ini, fin, canon);
  const stk = new Map<string, number>();
  for (const r of stock) { const k = skuDeProducto(s(r.producto_id)); if (k) stk.set(k, round2((stk.get(k) || 0) + n(r.cantidad))); }
  const out: Control[] = [];
  const agg = new Map<string, number>();
  for (const l of lineas) { const k = canon(skuCode(l.sku)); agg.set(k, round2((agg.get(k) || 0) + n(l.cantidad))); }
  for (const [sku, q] of agg) {
    if (!(q > 0)) continue;
    const c = evaluarLinea(sku, q, rec.get(sku) || 0, cob.total.get(sku) || 0, mg.hayDatos ? (mg.qty.get(sku) || 0) : null, stk.get(sku) || 0);
    c.facturasMigo = mg.facturas.get(sku) || [];
    out.push(c);
  }
  out.sort((a, b) => a.sku.localeCompare(b.sku));
  const bloqueos = out.filter((c) => c.bloquea);
  return {
    lineas: out, bloqueos, rojas: out.filter((c) => c.rojo), migoDatos: mg.hayDatos,
    ...(bloqueos.length ? { error: "No se puede cobrar al proveedor más de lo recibido: " + bloqueos.map((c) => `${c.sku} (recibido ${c.recibido}, ya cobrado ${c.yaCobrado}, este periodo ${c.vendido})`).join("; ") } : {}),
  };
}
