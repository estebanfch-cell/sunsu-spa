// DEV-101 (Emilia 12/12/2026, «arregla de profundo»): tk_get, tk_historial, pg_lista y getDashboard arman sus datos en UN viaje.
// Al empezar el pedido se llama UNA función de la base (api_lote_*) que devuelve las filas que esa acción va a leer; las tablas
// grandes que la acción lee completas salen en paralelo en ese mismo instante. Después, cada consulta del código de siempre se
// responde de esas filas SOLO si está garantizado que el resultado es idéntico al de la base (cobertura): si no, va por la red.
// Las reglas de permisos y privacidad no cambian: el mismo código corre sobre las mismas filas.
import type { Row } from "./domain.ts";
import type { Consulta, Filtro, Resultado } from "./query.ts";

/** Un rango de una tabla grande que se pide por la red en páginas paralelas (ordenadas por id), al mismo tiempo que el lote. */
export interface RangoRed { t: string; col: string; gte: string | null; lt: string | null; cols: string[]; paginas: number }
export interface LoteDef { rpc: string; todo: string[]; grandes: string[]; parciales: string[]; args: (body: Row, now: Date) => Row; rangos?: (args: Row) => RangoRed[] }
/* 18/12/2026 (HTTP 546): sesiones, app_usuarios, app_modulos y app_usuario_permisos ya no viajan dentro
   del JSON del lote. Cada pantalla pesada los volvía a parsear enteros y el worker pasaba el tope de CPU.
   Los sirve la caché de proceso (cache_proceso.ts); aquí solo queda el alias de clientas, que es chico. */
const SES = ["beta_cliente_alias"];
const ymdEc = (d: Date) => new Date(d.getTime() - 5 * 3600000).toISOString().slice(0, 10);
const addD = (ymd: string, n: number) => new Date(Date.parse(ymd + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);
const s = (v: unknown) => (v == null ? "" : String(v));

/** Columnas que lee cargarBase (stock mínimo / reorden, 90 días): se inyectan desde productos_api para no duplicar la lista. */
export const LOTE_CTX: { cols90: string[]; bodConsig: string; colsIdx: string[] } = { cols90: [], bodConsig: "", colsIdx: [] };

export const LOTES: Record<string, LoteDef> = {
  tk_get: {
    rpc: "api_lote_tk_get",
    todo: [...SES, "promos", "erp_bodegas", "inventario_base", "beta_sku_alias", "erp_oc_lineas", "erp_oc", "beta_stock_movimientos", "beta_aperturas", "beta_v_producto_revision", "beta_proveedores_ficha", "ordenes_compra", "beta_paquete_ajustes", "cosmetologas", "erp_stock", "beta_ticket_cancelados", "app_kv"],
    grandes: ["catalogo", "cabina_inventario", "erp_productos", "beta_migo_facturas_vivo", "beta_migo_lineas", "paquetes"],
    parciales: ["tickets", "beta_tickets", "beta_ticket_lineas", "beta_pagos", "beta_ticket_envios", "beta_ticket_flags", "beta_cuadre_link", "solicitudes_cambio", "clientas_registro", "clientas_antiguas", "beta_clientes", "envios_tarjetas", "erp_movimientos", "gift_cards", "gift_cards_digitales"],
    args: (b, now) => ({ clave: s(b.clave).trim(), hoy: ymdEc(now), desde90: new Date(now.getTime() - 90 * 86400000).toISOString().slice(0, 10), ...(LOTE_CTX.bodConsig ? { bod_consig: LOTE_CTX.bodConsig } : {}) }),
    rangos: (a) => (LOTE_CTX.cols90.length ? [{ t: "tickets", col: "timestamp", gte: s(a.desde90), lt: null, cols: LOTE_CTX.cols90, paginas: 2 }] : []),
  },
  tk_historial: {
    rpc: "api_lote_tk_historial",
    todo: [...SES, "beta_ticket_cancelados", "beta_pagos", "beta_ticket_flags", "catalogo", "beta_ticket_envios", "beta_migo_borradores", "beta_cuadre_link", "beta_migo_facturas_vivo"],
    grandes: ["beta_tickets", "beta_clientes", "beta_ticket_lineas", "solicitudes_cambio"],
    parciales: ["tickets", "envios_tarjetas", "clientas_registro", "erp_productos"],
    args: (b) => ({ q: s(b.q), desde: s(b.desde), hasta: s(b.hasta), cosm: s(b.cosm), offset: Number(b.offset) || 0, limit: Number(b.limit) || 50, rows: Array.isArray(b.rows) ? b.rows.slice(0, 200) : [] }),
    // El índice de la lista (mismas columnas y fechas que pide tk_historial): en páginas paralelas junto con el lote.
    rangos: (a) => {
      if (s(a.q).trim() || (Array.isArray(a.rows) && a.rows.length) || !LOTE_CTX.colsIdx.length) return [];
      const re = /^\d{4}-\d{2}-\d{2}$/;
      return [{ t: "tickets", col: "timestamp", gte: re.test(s(a.desde)) ? s(a.desde) + "T00:00:00" : null, lt: re.test(s(a.hasta)) ? addD(s(a.hasta), 1) + "T00:00:00" : null, cols: LOTE_CTX.colsIdx, paginas: 3 }];
    },
  },
  pg_lista: {
    rpc: "api_lote_pg_lista",
    todo: [...SES, "beta_pagos"],
    grandes: [],
    parciales: ["tickets"],
    args: (b, now) => {
      const re = /^\d{4}-\d{2}-\d{2}$/, hoy = ymdEc(now);
      const desde = re.test(s(b.desde)) ? s(b.desde) : hoy, hasta = re.test(s(b.hasta)) ? s(b.hasta) : hoy;
      const [a, z] = desde <= hasta ? [desde, hasta] : [hasta, desde];
      return { gte: addD(a, -1) + "T00:00:00", lt: addD(z, 2) + "T00:00:00" };
    },
  },
  getDashboard: {
    rpc: "api_lote_dashboard",
    todo: [...SES, "inventario_base", "erp_oc_lineas", "erp_oc", "catalogo", "ordenes_compra", "cosmetologas", "app_kv", "erp_bodegas", "beta_sku_alias", "erp_stock", "erp_producto_bodega", "erp_avisos", "beta_ticket_cancelados"],
    grandes: ["tickets", "beta_migo_facturas", "beta_migo_lineas", "beta_ticket_snaps", "erp_movimientos", "erp_productos", "beta_tickets", "beta_ticket_lineas"],
    parciales: [],
    args: () => ({}),
  },
};
/** pg_lista (pagos de caja): el rango de tickets que pide al servidor (un día de margen a cada lado; el filtro exacto sigue en JS). */
export function ventanaPgLista(desde: string, hasta: string): { gte: string; lt: string } {
  return { gte: addD(desde, -1) + "T00:00:00", lt: addD(hasta, 2) + "T00:00:00" };
}

// ---------------- Cobertura ----------------
type Tipos = Record<string, Record<string, string>>;
interface Entrada { t: string; tipo: "en" | "rango" | "todo" | "muestra"; col?: string; vals?: string[]; gte?: string | null; lt?: string | null; cols?: string[] | null; rows: Row[] }
export interface Lote { todo: Map<string, Row[]>; parc: Map<string, Entrada[]>; tipos: Tipos; filas: number }

export function armarLote(d: unknown): Lote | null {
  const x = d as { ok?: boolean; e?: Entrada[]; tipos?: Tipos } | null;
  if (!x || x.ok !== true || !Array.isArray(x.e)) return null;
  const L: Lote = { todo: new Map(), parc: new Map(), tipos: x.tipos || {}, filas: 0 };
  for (const e of x.e) {
    if (!e || !e.t || !Array.isArray(e.rows)) continue;
    L.filas += e.rows.length;
    if (e.tipo === "todo") L.todo.set(e.t, e.rows);
    else { const a = L.parc.get(e.t) || []; a.push(e); L.parc.set(e.t, a); }
  }
  return L;
}

const NUM = /^(smallint|integer|bigint|numeric.*|real|double precision)$/;
const FECHA = /^(timestamp.*|date)$/;
const ISO = /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?)?(Z|[+-]\d{2}(:?\d{2})?)?$/;
/** Instante en ms como lo entiende Postgres (sesión en UTC): sin zona = UTC. */
function ms(v: unknown, tipo: string): number | null {
  const t = s(v).trim();
  if (!ISO.test(t)) return null;
  if (tipo === "date") return Date.parse(t.slice(0, 10) + "T00:00:00Z");
  let u = t.replace(" ", "T");
  if (u.length === 10) u += "T00:00:00";
  if (!/(Z|[+-]\d{2}(:?\d{2})?)$/.test(u.slice(10))) u += "Z";
  else u = u.replace(/([+-]\d{2})$/, "$1:00");
  const r = Date.parse(u);
  return Number.isFinite(r) ? r : null;
}
class NoSirve extends Error {}
/** La consulta nombra una columna que la tabla no tiene: PostgREST respondería 400; se responde el mismo error sin viajar. */
export class ColumnaInexistente extends Error {}
const no = (): never => { throw new NoSirve(); };
function tipoDe(tipos: Record<string, string>, col: string): string {
  if (/^\w+->>\w+$/.test(col)) { const k = col.split("->>")[0]; if (!(k in tipos)) throw new ColumnaInexistente(col); const base = tipos[k]; return base === "jsonb" || base === "json" ? "texto-json" : no(); }
  if (/^\w+$/.test(col) && !(col in tipos)) throw new ColumnaInexistente(col);
  return tipos[col] || no();
}
function leer(r: Row, col: string): unknown {
  const m = col.match(/^(\w+)->>(\w+)$/);
  if (!m) return r[col];
  const o = r[m[1]];
  if (!o || typeof o !== "object") return null;
  const v = (o as Row)[m[2]];
  if (v == null) return null;
  return typeof v === "object" ? JSON.stringify(v) : String(v);
}
/** Valor canónico para comparar igualdad como Postgres (por tipo de columna). */
function canon(v: unknown, tipo: string): string {
  if (v == null) return no();
  if (NUM.test(tipo)) { const x = Number(v); return Number.isFinite(x) && s(v).trim() !== "" ? String(x) : no(); }
  if (tipo === "boolean") { const t = s(v).toLowerCase(); return t === "true" || t === "false" ? t : no(); }
  if (FECHA.test(tipo)) { const x = ms(v, tipo); return x == null ? no() : String(x); }
  if (tipo === "uuid") return s(v).toLowerCase();
  if (tipo === "text" || tipo.startsWith("character") || tipo === "texto-json") return s(v);
  return no();
}
function compara(a: unknown, b: unknown, tipo: string): number {
  if (NUM.test(tipo)) return Number(a) - Number(b);
  if (FECHA.test(tipo)) { const x = ms(a, tipo), y = ms(b, tipo); if (x == null || y == null) no(); return x! - y!; }
  if (tipo === "boolean") return (a === true ? 1 : 0) - (b === true ? 1 : 0);
  return no(); // texto: el orden de Postgres (collation) no es el de JS → por la red
}
function cumple(r: Row, f: Filtro, tipos: Record<string, string>): boolean {
  if (f.op === "palabras") return no();
  if (f.op === "or") return f.de.map((x) => cumple(r, x, tipos)).some(Boolean);
  const tipo = tipoDe(tipos, f.col);
  const v = leer(r, f.col);
  switch (f.op) {
    case "is_null": return v == null;
    case "not_null": return v != null;
    case "is_true": return tipo === "boolean" ? v === true : no();
    case "not_true": return tipo === "boolean" ? v == null || v === false : no();
    case "eq": return v == null ? (canon(f.val, tipo), false) : canon(v, tipo) === canon(f.val, tipo);
    case "neq": return v == null ? (canon(f.val, tipo), false) : canon(v, tipo) !== canon(f.val, tipo);
    case "in": { const set = f.val.map((x) => canon(x, tipo)); return v == null ? false : set.includes(canon(v, tipo)); }
    case "gte": case "lt": case "lte": {
      if (!(NUM.test(tipo) || FECHA.test(tipo))) no();
      if (NUM.test(tipo)) canon(f.val, tipo); else if (ms(f.val, tipo) == null) no();
      if (v == null) return false;
      const c = compara(v, f.val, tipo);
      return f.op === "gte" ? c >= 0 : f.op === "lt" ? c < 0 : c <= 0;
    }
  }
  return no();
}
/** Resultado idéntico al de PostgREST para estas filas, o null si no se puede garantizar. */
export function servir(rows: Row[], q: Consulta, tipos: Record<string, string> | undefined): Resultado | null {
  if (!tipos) return null;
  try {
    for (const c of q.cols || []) { if (!/^\w+$/.test(c)) no(); if (!(c in tipos)) throw new ColumnaInexistente(c); }
    let L = rows.filter((r) => (q.filtros || []).every((f) => cumple(r, f, tipos)));
    const ord = q.orden || [];
    if (ord.length) {
      const ts = ord.map((o) => ({ o, tipo: tipoDe(tipos, o.col) }));
      for (const { tipo } of ts) if (!(NUM.test(tipo) || FECHA.test(tipo) || tipo === "boolean")) no();
      L = L.slice().sort((a, b) => {
        for (const { o, tipo } of ts) {
          const x = a[o.col], y = b[o.col];
          if (x == null && y == null) continue;
          // Postgres: NULLS LAST en asc, NULLS FIRST en desc
          if (x == null) return o.desc ? -1 : 1;
          if (y == null) return o.desc ? 1 : -1;
          const c = compara(x, y, tipo);
          if (c) return o.desc ? -c : c;
        }
        return 0;
      });
    }
    const total = L.length, d = q.desde || 0;
    L = q.limite != null ? L.slice(d, d + q.limite) : L.slice(d);
    const out = q.cols && q.cols.length ? L.map((r) => Object.fromEntries(q.cols!.map((c) => [c, r[c] === undefined ? null : r[c]]))) : L;
    return { rows: structuredClone(out), total: q.contar ? total : null };
  } catch (e) {
    if (e instanceof NoSirve) return null;
    throw e;
  }
}
function colsUsadas(q: Consulta): string[] | null {
  const out = new Set<string>();
  const add = (f: Filtro) => { if (f.op === "or") f.de.forEach(add); else if (f.op !== "palabras") out.add(f.col.split("->>")[0]); };
  (q.filtros || []).forEach(add);
  for (const o of q.orden || []) out.add(o.col);
  if (!q.cols || !q.cols.length) return null; // todas
  for (const c of q.cols) out.add(c);
  return [...out];
}
/** Filas de las entradas parciales que garantizan contener TODO lo que la consulta puede devolver; null si ninguna lo garantiza. */
export function cubrir(ents: Entrada[] | undefined, q: Consulta, tipos: Record<string, string> | undefined): Row[] | null {
  if (!ents || !ents.length || !tipos) return null;
  const nec = colsUsadas(q);
  const sirve = (e: Entrada) => !e.cols || (nec != null && nec.every((c) => e.cols!.includes(c)));
  const fs = q.filtros || [];
  try {
    // muestra: «hay alguna fila» (limit 1, sin filtros ni orden)
    if (!fs.length && !(q.orden || []).length && q.limite === 1 && !q.desde) { const m = ents.find((e) => e.tipo === "muestra"); if (m) return m.rows; }
    const cubreSimple = (f: Filtro): Entrada | null => {
      if (f.op !== "eq" && f.op !== "in") return null;
      const tipo = tipoDe(tipos, f.col);
      const vals = f.op === "eq" ? [f.val] : f.val;
      if (!vals.length) return null;
      for (const e of ents) {
        if (e.tipo !== "en" || e.col !== f.col || !sirve(e)) continue;
        const set = new Set((e.vals || []).map((x) => { try { return canon(x, tipo); } catch { return "\u0000"; } }));
        if (vals.every((v) => set.has(canon(v, tipo)))) return e;
      }
      return null;
    };
    for (const f of fs) {
      const e = cubreSimple(f);
      if (e) return e.rows;
      if (f.op === "or" && f.de.length) {
        const es = f.de.map(cubreSimple);
        if (es.every(Boolean)) {
          const vistos = new Set<string>(), out: Row[] = [];
          for (const e2 of es) for (const r of e2!.rows) { const k = r.id != null ? "id:" + s(r.id) : JSON.stringify(r); if (!vistos.has(k)) { vistos.add(k); out.push(r); } }
          return out;
        }
      }
    }
    // rangos (y «todo con columnas» = rango sin límites)
    for (const e of ents) {
      if (e.tipo !== "rango" || !sirve(e)) continue;
      const tipo = tipoDe(tipos, e.col!);
      if (!(FECHA.test(tipo) || NUM.test(tipo))) continue;
      const val = (x: unknown) => (FECHA.test(tipo) ? ms(x, tipo) : Number(x));
      const lo = e.gte != null ? val(e.gte) : null, hi = e.lt != null ? val(e.lt) : null;
      let okLo = lo == null, okHi = hi == null;
      for (const f of fs) {
        if (f.op === "or" || f.op === "palabras" || f.col !== e.col) continue;
        if (f.op === "gte" || f.op === "eq") { const x = val(f.val); if (x != null && lo != null && x >= lo) okLo = true; }
        if (f.op === "lt") { const x = val(f.val); if (x != null && hi != null && x <= hi) okHi = true; }
        if (f.op === "lte" || f.op === "eq") { const x = val(f.val); if (x != null && hi != null && x < hi) okHi = true; }
      }
      if (okLo && okHi) return e.rows;
    }
  } catch (err) {
    if (err instanceof NoSirve) return null;
    throw err;
  }
  return null;
}
