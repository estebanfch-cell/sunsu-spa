// DEV-88 (Emilia 11/12/2026): una OC de consignación NUNCA cobra al proveedor más unidades que
// recibido − ya cobrado (por SKU), y cada línea se cruza con las facturas Migo del mismo producto en el
// periodo (±3 días): la que no tiene factura suficiente se marca en rojo. Nace de la OC-091 (VK), que cobró
// VK-015/VK-012/VK-013/VK-009 «fantasma» de tickets de la hoja con columnas corridas.
import { esCancelado, n, productQtys, round2, s, skuCode, type Row } from "./domain.ts";
import type { Db } from "./db.ts";
import { normalizarLineaFactura } from "./migo_lineas.ts";
import { exentoFaltaFactura } from "./sin_cobro.ts";
import { esBodegaVenta } from "./inventario_modelo.ts";
import { baseConteoVenta, evaluarConConteo, familiaSkuConteo, saldoDesdeConteo } from "./consig_conteo_venta.ts";
import { fechaLiqConsig, qtysGuardadasTicket, quincenaDe, ticketDeMovConsig, ymdEcConsig } from "./ventas.ts";

export const VENTANA_MIGO_DIAS = 3;
/** Documentos de entrada al stock: la recepción y sus reversos (anulación / ajuste del mismo documento). */
const DOCS_RECEPCION = new Set(["recepcion", "restock", "entrada", "oc"]);

export type SkuDe = (m: Row) => string;

/** Bodegas cuyo conteo físico es mercadería del proveedor (Venta / Consignación). Cabina y Oficina no. */
const BODEGAS_CONTEO_RECIBIDO = new Set(["", "CONSIGNACION", "VENTA", "BCONSIG"]);

function compacto(v: string): string {
  return v.toLowerCase().replace(/[^a-z0-9]/g, "");
}
/** «aj002» dentro de «reg1204aj002as009» sí; dentro de «aj0021» no. */
function blobTieneClave(blob: string, clave: string): boolean {
  if (clave.length < 3 || !blob) return false;
  let i = 0;
  while ((i = blob.indexOf(clave, i)) >= 0) {
    const after = blob[i + clave.length];
    if (!after || !/\d/.test(after)) return true;
    i += 1;
  }
  return false;
}
function clavesAjuste(a: Row): string[] {
  return [...new Set([compacto(s(a.numero)), compacto(s(a.id))].filter((k) => k.length >= 3))];
}
/** Conteo físico ya aplicado. Un pendiente, un rechazo o una corrección suelta no entran. */
export function ajustesConteoAplicados(ajustes: Row[]): Row[] {
  return ajustes.filter((a) => {
    const est = s(a.estado);
    if (est === "pendiente" || est === "rechazado" || est === "cancelado") return false;
    if (est && est !== "aplicado") return false;
    if (!est && !s(a.aplicado_at)) return false;
    return s(a.origen) === "conteo" || /conteo/i.test(s(a.motivo)) || /conteo/i.test(s(a.nota));
  });
}
function esMovConteoFisico(m: Row, claves: string[]): boolean {
  const tipo = s(m.tipo), doc = s(m.doc_tipo);
  if (tipo === "conteo" || doc === "conteo" || doc === "conteo_fisico") return true;
  if (tipo !== "ajuste" && doc !== "ajuste") return false;
  if (/conteo/i.test(s(m.nota) + " " + s(m.doc_numero))) return true;
  const blob = compacto([m.legacy_ref, m.nota, m.doc_id, m.doc_numero].map((x) => s(x)).join(" "));
  return claves.some((k) => blobTieneClave(blob, k));
}

/** Recibido por SKU = recepciones del kardex + sus anulaciones / reversos (mismo tipo de documento)
 *  + el stock que un conteo físico aplicado encontró (o no encontró).
 *  El conteo suma o resta aunque la nota del kardex ya no diga «conteo»: la copia de conciliación
 *  dejó «reg1204:aj002:AS-009» y el motivo vive en beta_ajustes. Un ajuste suelto (corrección, merma,
 *  daño) no es una recepción: no mueve el tope. Un conteo que ya está en el kardex no se vuelve a sumar
 *  desde la línea del ajuste. */
export function recibidoPorSku(movs: Row[], skuDe: SkuDe, ajustes: Row[] = [], lineasAj: Row[] = []): Map<string, number> {
  const aplicados = ajustesConteoAplicados(ajustes);
  const claves = aplicados.flatMap(clavesAjuste);
  const vistos = new Set<string>();
  const out = new Map<string, number>();
  const add = (sku: string, d: number) => {
    if (!sku || !d) return;
    out.set(sku, round2((out.get(sku) || 0) + d));
  };
  const marcar = (m: Row) => {
    const blob = compacto([m.legacy_ref, m.nota, m.doc_id, m.doc_numero].map((x) => s(x)).join(" "));
    for (const k of claves) if (blobTieneClave(blob, k)) vistos.add(k);
    const doc = s(m.doc_id);
    if (!doc) return;
    for (const a of aplicados) {
      if (doc !== s(a.id) && doc !== s(a.conteo_id)) continue;
      for (const k of clavesAjuste(a)) vistos.add(k);
    }
  };
  for (const m of movs) {
    const tipo = s(m.tipo), doc = s(m.doc_tipo);
    if (esMovConteoFisico(m, claves)) {
      marcar(m);
      add(skuDe(m), n(m.delta));
      continue;
    }
    const esRec = tipo === "recepcion" || (DOCS_RECEPCION.has(doc) && (tipo === "anulacion" || tipo === "ajuste"));
    if (!esRec) continue;
    add(skuDe(m), n(m.delta));
  }
  for (const a of aplicados) {
    const ks = clavesAjuste(a);
    if (ks.some((k) => vistos.has(k))) continue;
    const bod = s(a.bodega).toUpperCase();
    if (!BODEGAS_CONTEO_RECIBIDO.has(bod)) continue;
    for (const l of lineasAj) {
      if (s(l.ajuste_id) !== s(a.id) && s(l.ajuste_id) !== s(a.numero)) continue;
      add(skuCode(s(l.sku)), n(l.diferencia));
    }
  }
  return out;
}

function jsonDe(v: unknown): Row {
  try { return (typeof v === "string" ? JSON.parse(v) : (v || {})) as Row; } catch { return {}; }
}

/** Números de erp_oc que están cancelados y no tienen otra fila viva con el mismo número.
 *  La copia vieja (Aphlora 046, 053, 054, 063, 069, 078) no trae líneas ni tipo: cancelar
 *  con cmpb_cancelar solo pone estado = cancelada ahí, y el json.fact de ordenes_compra
 *  seguiría contando como ya cobrado. Una gemela abierta, o ninguna gemela, no entra. */
function numerosGemelaCancelada(ocs: Row[]): Set<string> {
  const viva = new Set<string>();
  const cancelada = new Set<string>();
  for (const o of ocs) {
    const num = s(o.numero);
    if (!num) continue;
    if (s(o.estado) === "cancelada") cancelada.add(num);
    else viva.add(num);
  }
  for (const num of viva) cancelada.delete(num);
  return cancelada;
}

/** Ya cobrado por SKU: OC de consignación del sistema viejo (ordenes_compra.fact) + las del app (erp_oc no canceladas).
 *  excluir: ids / números de OC que no cuentan (la OC del mismo periodo que se está calculando).
 *  Si la gemela en erp_oc (mismo número) está cancelada, el fact viejo no cuenta. */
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
  const gemelaCancelada = numerosGemelaCancelada(ocs);
  // Una quincena se liquida una sola vez. Las OC viejas del mismo proveedor y la misma quincena
  // (borradores repetidos: HT 048/049, ML 051/052 y 040/045, AS 041/042/044) no se suman: cuenta la de
  // número más alto, que es la que se envió. No se borra ni se marca ninguna OC.
  // La gemela cancelada sigue en este desempate (no revive el borrador más bajo) y no suma al final.
  const legs: { num: string; j: Row; fam: string; q: string }[] = [];
  for (const o of ordenes) {
    const num = s(o.numorden);
    if (!num || vistos.has(num) || excluir.has(num)) continue;
    const j = jsonDe(o.json);
    legs.push({ num, j, fam: familiaOc(j), q: s(j.qLabel) });
  }
  const gana = new Map<string, string>();
  for (const c of legs) {
    if (!c.fam || !c.q) continue;
    const k = c.fam + "|" + c.q;
    const prev = gana.get(k);
    if (!prev || rankOc(c.num) > rankOc(prev)) gana.set(k, c.num);
  }
  for (const c of legs) {
    if (c.fam && c.q && gana.get(c.fam + "|" + c.q) !== c.num) continue;
    if (gemelaCancelada.has(c.num)) continue;
    for (const it of (Array.isArray(c.j.fact) ? c.j.fact as Row[] : [])) add(skuCode(s(it.sku)), c.num, n(it.vendido || it.cant));
  }
  return { total, detalle };
}

function familiaOc(j: Row): string {
  const f = s((j.prov as Row | undefined)?.familia).toUpperCase();
  if (f) return f;
  const fact = Array.isArray(j.fact) ? j.fact as Row[] : [];
  const m = skuCode(s(fact[0]?.sku)).match(/^([A-Z]{2,3})-/);
  return m ? m[1] : "";
}
function rankOc(num: string): number {
  const m = num.match(/(\d{4})\D+(\d+)\s*$/);
  return m ? Number(m[1]) * 100000 + Number(m[2]) : 0;
}

const MES_Q = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
/** «1-15 Dic 2026» / «16-fin Nov 2026» → fechas de esa quincena. */
export function quincenaDeEtiqueta(qLabel: string): { ini: string; fin: string } | null {
  const m = s(qLabel).trim().match(/^(1-15|16-fin)\s+([A-Za-zÁÉÍÓÚáéíóúñ]{3,})\s+(\d{4})$/);
  if (!m) return null;
  const mes = MES_Q.indexOf(m[2].slice(0, 3).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")) + 1;
  if (!mes) return null;
  const q = quincenaDe(Number(m[3]), mes, m[1] === "1-15" ? 1 : 16);
  return { ini: q.ini, fin: q.fin };
}

/** Quincenas que ya tienen OC de consignación, por familia. Una factura de esa quincena no se vuelve a contar en la siguiente. */
export function periodosCerradosConsig(ordenes: Row[], ocs: Row[]): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  const add = (fam: string, ini: string, fin: string) => {
    const f = s(fam).toUpperCase();
    if (!f || !/^\d{4}-\d{2}-\d{2}$/.test(ini) || !/^\d{4}-\d{2}-\d{2}$/.test(fin)) return;
    const set = out.get(f) || new Set<string>();
    set.add(ini + "|" + fin);
    out.set(f, set);
  };
  for (const o of ordenes) {
    const j = jsonDe(o.json);
    const q = quincenaDeEtiqueta(s(j.qLabel));
    if (q) add(familiaOc(j), q.ini, q.fin);
  }
  for (const o of ocs) {
    if (s(o.tipo) !== "consignacion" || s(o.estado) === "cancelada") continue;
    const snap = jsonDe(o.snap);
    add(s(snap.familia) || s((snap.prov as Row | undefined)?.familia), s(snap.desde).slice(0, 10), s(snap.hasta).slice(0, 10));
  }
  return out;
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
 *  pero lo marca para revisar. Rojo = faltan unidades en Migo del mismo producto en el periodo (±3 días).
 *  `exento` = unidades de consumo interno (RUC de Sunsu): se le deben al proveedor y no piden factura. */
export function evaluarLinea(sku: string, vendido: number, recibido: number, yaCobrado: number, migo: number | null, stockActual = 0, exento = 0): Control {
  // Historial completo = lo recibido explica lo ya cobrado Y el stock que hay hoy (recibido − cobrado ≥ stock).
  // Si hay stock que ninguna recepción registra (stock anterior al sistema, conteo inicial), no se bloquea: se avisa.
  const historialOk = recibido >= yaCobrado && round2(recibido - yaCobrado) >= round2(Math.max(0, stockActual));
  const tope = round2(Math.max(0, recibido - yaCobrado));
  const exceso = historialOk ? round2(Math.max(0, vendido - tope)) : 0;
  const exigido = round2(Math.max(0, vendido - Math.max(0, exento)));
  const faltaMigo = migo == null ? 0 : round2(Math.max(0, exigido - migo));
  const bits: string[] = [];
  if (exceso > 0) bits.push(`Se cobrarían ${vendido} y solo quedan ${tope} por cobrar (recibido ${recibido} − ya cobrado ${yaCobrado})`);
  if (!historialOk) bits.push(`Historial incompleto: recibido ${recibido}, ya cobrado ${yaCobrado}, stock hoy ${round2(stockActual)}. Revisar antes de pagar`);
  if (faltaMigo > 0) bits.push(migo ? `Migo solo tiene ${migo} unidad(es) de este producto en el periodo (±3 días)` : "Sin unidades de este producto en Migo en el periodo (±3 días)");
  return { sku, vendido, recibido, yaCobrado, tope, historialOk, exceso, bloquea: exceso > 0, migo, faltaMigo, rojo: exceso > 0 || faltaMigo > 0, facturasMigo: [], motivo: bits.join(" · ") };
}

export type TicketCruce = {
  fecha: string;
  skus: { sku: string; qty: number }[];
  /** Consumo interno (RUC de Sunsu o clienta Sunsu Spa): se debe, no pide factura. */
  exento: boolean;
  /** Factura ligada, si hay. */
  factura: string;
  /** El vínculo lo puso una persona (beta_cuadre_link.tipo = manual): manda sobre el código de la línea. */
  manual: boolean;
};

function mismaFac(a: unknown, b: unknown): boolean {
  const x = s(a).replace(/\D/g, ""), y = s(b).replace(/\D/g, "");
  if (!x || !y) return false;
  return x === y || (x.length >= 6 && y.length >= 6 && (x.endsWith(y) || y.endsWith(x)));
}
function lineasFactura(f: Row): Row[] {
  if (Array.isArray(f.lineas)) return f.lineas as Row[];
  try { const p = JSON.parse(s(f.lineas)); return Array.isArray(p) ? p as Row[] : []; } catch { return []; }
}
function familiaSku(sku: string): string {
  const m = skuCode(sku).match(/^([A-Z]{2,3})-/);
  return m ? m[1] : "";
}
function claveQuincena(fecha: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return "";
  const q = quincenaDe(Number(fecha.slice(0, 4)), Number(fecha.slice(5, 7)), Number(fecha.slice(8, 10)));
  return q.ini + "|" + q.fin;
}

/** Unidades Migo que cubren la liquidación.
 *  1) El vínculo manual ticket↔factura manda: cubre las unidades del ticket aunque la línea de Migo traiga otro código.
 *  2) El resto sale de las líneas de Migo del mismo producto, en el periodo ±3 días.
 *  3) Una factura cuya fecha cae en una quincena anterior ya cerrada no se vuelve a contar (el ±3 días no la arrastra).
 *  Las unidades exentas (consumo interno sin factura) no piden factura. */
export function cruceMigo(facturas: Row[], tickets: TicketCruce[], ini: string, fin: string, canon: (code: string) => string, cerradas: Map<string, Set<string>>, dias = VENTANA_MIGO_DIAS): { qty: Map<string, number>; hayDatos: boolean; facturas: Map<string, string[]>; exento: Map<string, number> } {
  const a = sumarDias(ini, -dias), b = sumarDias(fin, dias);
  const qty = new Map<string, number>();
  const facs = new Map<string, string[]>();
  const exento = new Map<string, number>();
  let hayDatos = false;
  const sumar = (sku: string, q: number, num: string) => {
    if (!sku || !(q > 0)) return;
    qty.set(sku, round2((qty.get(sku) || 0) + q));
    if (!num) return;
    const x = facs.get(sku) || [];
    const n6 = num.replace(/\D/g, "").slice(-6);
    if (n6 && !x.includes(n6)) x.push(n6);
    facs.set(sku, x);
  };
  type Fac = { num: string; fecha: string; enVentana: boolean; lineas: { sku: string; cant: number }[] };
  const lista: Fac[] = [];
  for (const f of facturas) {
    const fecha = s(f.fecha).slice(0, 10);
    const enVentana = !!fecha && fecha >= a && fecha <= b;
    if (enVentana) hayDatos = true;
    const lineas: { sku: string; cant: number }[] = [];
    for (const l of lineasFactura(f)) {
      const nl = normalizarLineaFactura(l);
      if (!nl || !nl.sku) continue;
      lineas.push({ sku: canon(skuCode(nl.sku)), cant: nl.cantidad });
    }
    lista.push({ num: s(f.factura), fecha, enVentana, lineas });
  }
  const usado = new Map<string, number>();
  const clave = (num: string, sku: string) => num + "|" + sku;
  for (const t of tickets) {
    if (!t.fecha || t.fecha < ini || t.fecha > fin) continue;
    const fac = t.factura ? lista.find((f) => mismaFac(f.num, t.factura)) : undefined;
    for (const ln of t.skus) {
      const sku = canon(skuCode(ln.sku));
      if (!sku || !(ln.qty > 0)) continue;
      if (t.exento && !t.factura) {
        exento.set(sku, round2((exento.get(sku) || 0) + ln.qty));
        continue;
      }
      if (!t.manual || !t.factura) continue;
      const enFac = fac ? fac.lineas.filter((l) => l.sku === sku).reduce((p, l) => p + l.cant, 0) : 0;
      const llave = fac?.num || t.factura;
      const ya = usado.get(clave(llave, sku)) || 0;
      const toma = Math.min(ln.qty, Math.max(0, enFac - ya));
      if (toma > 0) usado.set(clave(llave, sku), ya + toma);
      sumar(sku, ln.qty, fac?.num || t.factura);
    }
  }
  for (const f of lista) {
    if (!f.enVentana) continue;
    for (const ln of f.lineas) {
      const fam = familiaSku(ln.sku);
      const kq = claveQuincena(f.fecha);
      if (f.fecha < ini && kq && cerradas.get(fam)?.has(kq)) continue;
      const queda = round2(ln.cant - (usado.get(clave(f.num, ln.sku)) || 0));
      if (queda > 0) sumar(ln.sku, queda, f.num);
    }
  }
  return { qty, hayDatos, facturas: facs, exento };
}

/** Carga lo necesario y evalúa las líneas [{sku, cantidad}] de una OC de consignación del periodo ini..fin. */
export async function controlConsig(db: Db, lineas: { sku: string; cantidad: number }[], ini: string, fin: string, excluir: Set<string> = new Set()): Promise<{ lineas: Control[]; bloqueos: Control[]; rojas: Control[]; migoDatos: boolean; error?: string }> {
  const all = async (t: string) => { try { return await db.all(t); } catch { return [] as Row[]; } };
  const [prods, movs, ordenes, ocs, ocl, migoRows, stock, tickets, links, ajustes, ajLineas, conteos, conteoLineas, bodegas] = await Promise.all([all("erp_productos"), all("erp_movimientos"), all("ordenes_compra"), all("erp_oc"), all("erp_oc_lineas"), all("beta_migo_facturas_vivo"), all("erp_stock"), all("tickets"), all("beta_cuadre_link"), all("beta_ajustes"), all("beta_ajuste_lineas"), all("beta_conteos"), all("beta_conteo_lineas"), all("erp_bodegas")]);
  const porId = new Map(prods.map((p) => [s(p.id), p]));
  const porSku = new Set(prods.map((p) => skuCode(s(p.sku))));
  const alterno = new Map<string, string>();
  for (const p of prods) for (const k of [p.sku_proveedor, p.codigo_interno]) { const c = skuCode(s(k)); if (c && !porSku.has(c)) alterno.set(c, skuCode(s(p.sku))); }
  const canon = (c: string) => porSku.has(c) ? c : (alterno.get(c) || c);
  const skuDeProducto = (id: string) => { const p = porId.get(id); return p ? skuCode(s(p.sku)) : ""; };
  const rec = recibidoPorSku(movs, (m) => skuDeProducto(s(m.producto_id)), ajustes, ajLineas);
  const cob = cobradoPorSku(ordenes, ocs, ocl, skuDeProducto, excluir);
  const linkDe = new Map<number, Row>();
  for (const L of links) if (s(L.factura) && s(L.estado) !== "rechazado") linkDe.set(n(L.ticket_id), L);
  const cruce: TicketCruce[] = [];
  for (const t of tickets) {
    if (t.borrado_at || esCancelado(t)) continue;
    const fecha = ymdEcConsig(t.timestamp);
    if (!fecha || fecha < ini || fecha > fin) continue;
    const L = linkDe.get(n(t.id));
    const skus: { sku: string; qty: number }[] = [];
    for (const pr of productQtys(t)) skus.push({ sku: pr.sku, qty: pr.qty });
    if (!skus.length) continue;
    cruce.push({ fecha, skus, exento: exentoFaltaFactura(t), factura: L ? s(L.factura) : "", manual: !!L && s(L.tipo) === "manual" });
  }
  const mg = cruceMigo(migoRows, cruce, ini, fin, canon, periodosCerradosConsig(ordenes, ocs));
  const stk = new Map<string, number>();
  for (const r of stock) { const k = skuDeProducto(s(r.producto_id)); if (k) stk.set(k, round2((stk.get(k) || 0) + n(r.cantidad))); }
  const porRef = new Map<string, Row>();
  for (const t of tickets) {
    if (t.borrado_at) continue;
    for (const r of [s(t.beta_num), s(t.so_num), t.sheet_row != null && s(t.sheet_row) ? "TK-ROW-" + s(t.sheet_row) : ""]) {
      const k = r.trim().toUpperCase();
      if (k && !porRef.has(k)) porRef.set(k, t);
    }
  }
  const bodegasVenta = new Set<string>(["11111111-1111-4111-8111-111111111111", "66666666-6666-4666-8666-666666666666"]);
  for (const b of bodegas) if (esBodegaVenta(b.codigo, b.tipo)) bodegasVenta.add(s(b.id));
  const hasta = fin + "T23:59:59.999Z";
  const skuDeMov = (m: Row) => skuDeProducto(s(m.producto_id)) || skuCode(s(m.sku));
  const bases = baseConteoVenta(conteos, conteoLineas, skuDeProducto, hasta, prods.map((p) => skuCode(s(p.sku))), movs, bodegasVenta);
  const fechaVenta = (m: Row) => fechaLiqConsig(m, ticketDeMovConsig(m, porRef));
  // Unidades de tickets en blanco: ya revisadas. No se pintan en rojo por falta de factura Migo
  // (consumo interno, pago directo, o ticket blanco con su factura). El tope de conteo sigue mandando.
  const blancos = await (await import("./consig_ticket_blanco.ts")).ticketsEnBlanco(db, tickets);
  let lineasBeta: Row[] = [];
  try { lineasBeta = await db.all("beta_ticket_lineas"); } catch { lineasBeta = []; }
  let fichas: Row[] = [];
  try { fichas = await db.all("beta_proveedores_ficha"); } catch { fichas = []; }
  const famOn = new Set(fichas.filter((r) => r.consignacion === true).map((r) => s(r.familia).toUpperCase()));
  const exentoBlanco = new Map<string, number>();
  for (const t of tickets) {
    if (t.borrado_at || esCancelado(t)) continue;
    const fecha = ymdEcConsig(t.timestamp);
    if (!fecha || fecha < ini || fecha > fin) continue;
    const refs = [s(t.id), s(t.so_num), s(t.beta_num)].filter(Boolean);
    if (!refs.some((r) => blancos.has(r))) continue;
    const fuente = qtysGuardadasTicket(t, lineasBeta) || productQtys(t).map((pr) => ({ sku: pr.sku, qty: pr.qty }));
    for (const pr of fuente) {
      const sku = canon(skuCode(pr.sku));
      if (!sku || !(pr.qty > 0) || !famOn.has(familiaSkuConteo(sku))) continue;
      exentoBlanco.set(sku, round2((exentoBlanco.get(sku) || 0) + pr.qty));
    }
  }
  const out: Control[] = [];
  const agg = new Map<string, number>();
  for (const l of lineas) { const k = canon(skuCode(l.sku)); agg.set(k, round2((agg.get(k) || 0) + n(l.cantidad))); }
  for (const [sku, q] of agg) {
    if (!(q > 0)) continue;
    const migoQty = mg.hayDatos ? (mg.qty.get(sku) || 0) : null;
    // Solo se exime lo que de verdad se cobra de tickets en blanco. El resto (un ticket rojo del mismo SKU) sigue pidiendo Migo.
    const exento = round2(Math.max(mg.exento.get(sku) || 0, Math.min(q, exentoBlanco.get(sku) || 0)));
    const base = bases.get(sku);
    let c: Control;
    if (base && familiaSkuConteo(sku)) {
      const saldo = saldoDesdeConteo(base, movs, (m) => skuDeProducto(s(m.producto_id)) || skuCode(s(m.sku)), ini, fin, fechaVenta, bodegasVenta);
      const ev = evaluarConConteo(sku, q, saldo, base);
      const exigido = round2(Math.max(0, q - Math.max(0, exento)));
      const faltaMigo = migoQty == null ? 0 : round2(Math.max(0, exigido - migoQty));
      const bits = [ev.motivo, faltaMigo > 0 ? (migoQty ? `Migo solo tiene ${migoQty} unidad(es) de este producto en el periodo (±3 días)` : "Sin unidades de este producto en Migo en el periodo (±3 días)") : ""].filter(Boolean);
      c = {
        sku, vendido: q, recibido: round2(base.contado + saldo.recepciones), yaCobrado: round2(Math.max(0, saldo.ventasAntesIni)),
        tope: ev.tope, historialOk: true, exceso: ev.exceso, bloquea: ev.bloquea,
        migo: migoQty, faltaMigo, rojo: ev.bloquea || faltaMigo > 0, facturasMigo: mg.facturas.get(sku) || [], motivo: bits.join(" · "),
      };
    } else {
      c = evaluarLinea(sku, q, rec.get(sku) || 0, cob.total.get(sku) || 0, migoQty, stk.get(sku) || 0, exento);
      c.facturasMigo = mg.facturas.get(sku) || [];
    }
    out.push(c);
  }
  out.sort((a, b) => a.sku.localeCompare(b.sku));
  const bloqueos = out.filter((c) => c.bloquea);
  return {
    lineas: out, bloqueos, rojas: out.filter((c) => c.rojo), migoDatos: mg.hayDatos,
    ...(bloqueos.length ? { error: "No se puede cobrar al proveedor más de lo recibido: " + bloqueos.map((c) => `${c.sku}: ${c.motivo || `tope ${c.tope}, este periodo ${c.vendido}`}`).join("; ") } : {}),
  };
}
