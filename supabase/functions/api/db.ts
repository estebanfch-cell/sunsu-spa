
/* DEV-103 (Comisiones «El servidor está ocupado», 15/12/2026): cada lectura de la memoria del pedido devolvía
   structuredClone(filas). Con tablas grandes (tickets ≈ 2 400 filas × ~110 columnas) eso era ~20 % del CPU de la precarga
   (bootstrap), y el worker de Supabase se apaga al pasar 2 s de CPU acumulados («CPU Time exceeded», respuesta 546).
   copiaFilas hace la MISMA copia profunda (objetos, arreglos y escalares de JSON; Date aparte) con menos CPU. Cada lector
   sigue recibiendo su propia copia: tk_historial, por ejemplo, escribe «comprobante» en las filas que recibe. */
function copiaValor(v: any): any {
  if (v === null || typeof v !== "object") return v;
  if (Array.isArray(v)) {
    const a = new Array(v.length);
    for (let i = 0; i < v.length; i++) a[i] = copiaValor(v[i]);
    return a;
  }
  if (v instanceof Date) return new Date(v.getTime());
  const proto = Object.getPrototypeOf(v);
  if (proto !== Object.prototype && proto !== null) return structuredClone(v);
  const o: any = {};
  for (const k in v) o[k] = copiaValor(v[k]);
  return o;
}
export function copiaFilas<T>(rows: T[]): T[] {
  const out = new Array(rows.length);
  for (let i = 0; i < rows.length; i++) {
    const x: any = rows[i];
    if (x === null || typeof x !== "object" || Array.isArray(x)) { out[i] = copiaValor(x); continue; }
    const proto = Object.getPrototypeOf(x);
    if (proto !== Object.prototype && proto !== null) { out[i] = structuredClone(x); continue; }
    const o: any = {};
    for (const k in x) o[k] = copiaValor(x[k]);
    out[i] = o;
  }
  return out;
}
import { cargarTablaCoalescida, notarEscrituraAuth, notarRpcAuth } from "./cache_proceso.ts";
import type { Row } from "./domain.ts";
import { consultarEnJs, exigirConsultaArchivos, type Consulta, type Resultado, urlConsulta } from "./query.ts";
import { armarLote, ColumnaInexistente, cubrir, servir, type Lote, type LoteDef, type RangoRed } from "./lote.ts";
import { cuerpoEsHtml, ErrorTransitorio, statusEsPasajero, UPSTREAM_TIMEOUT_MS } from "./upstream.ts";

export interface Db {
  all(table: string): Promise<Row[]>;
  write(actor: string, table: string, op: "insert" | "update" | "delete", match: Row, row: Row | null): Promise<Row | null>;
  rpc(name: string, args: Row): Promise<unknown>;
  /** La vista de modo prueba. La base real no lo trae. */
  prueba?: boolean;
}

export function enPrueba(db: Db): boolean {
  return db.prueba === true;
}

export interface WriteLog { actor: string; table: string; op: string; match: Row; row: Row | null }

function clone<T>(v: T): T { return JSON.parse(JSON.stringify(v)); }

export interface MemSnap {
  tables: Map<string, Row[]>;
  writes: WriteLog[];
  seq: Map<string, number>;
}

export class MemoryDb implements Db {
  tables = new Map<string, Row[]>();
  writes: WriteLog[] = [];
  seq = new Map<string, number>();
  /** Si está puesto, la escritura que lo alcanza lanza y applyPlan revierte el plan. */
  failAfterWrites: number | null = null;
  rpcImpl: (name: string, args: Row) => Promise<unknown> = async () => null;

  snapshot(): MemSnap {
    const tables = new Map<string, Row[]>();
    for (const [k, v] of this.tables) tables.set(k, clone(v));
    return { tables, writes: clone(this.writes), seq: new Map(this.seq) };
  }
  restore(snap: MemSnap): void {
    this.tables = snap.tables;
    this.writes = clone(snap.writes);
    this.seq = new Map(snap.seq);
  }

  constructor(seed: Record<string, Row[]> = {}) {
    for (const [k, rows] of Object.entries(seed)) this.tables.set(k, clone(rows));
  }
  async all(table: string): Promise<Row[]> {
    return clone(this.tables.get(table) || []);
  }
  /** Misma regla que PostgREST, aplicada en JS: las pruebas ven los filtros de cl_get / agenda. */
  async consultar(table: string, q: Consulta): Promise<Resultado> {
    if (table === "app_archivos") exigirConsultaArchivos(q);
    return consultarEnJs(await this.all(table), q);
  }
  async write(actor: string, table: string, op: "insert" | "update" | "delete", match: Row, row: Row | null): Promise<Row | null> {
    if (!actor) throw new Error("actor requerido");
    if (this.failAfterWrites != null && this.writes.length >= this.failAfterWrites) {
      throw new Error("fallo a mitad de plan");
    }
    this.writes.push({ actor, table, op, match: clone(match), row: row ? clone(row) : null });
    const list = this.tables.get(table) || [];
    this.tables.set(table, list);
    const matchFn = (r: Row) => Object.entries(match).every(([k, v]) => r[k] === v || String(r[k]) === String(v));
    if (op === "insert") {
      const id = (this.seq.get(table) || 0) + 1;
      this.seq.set(table, id);
      const rec: Row = { id, ...(row || {}) };
      if (table === "cotizaciones" && !rec.numero) {
        const n = (this.seq.get("cot_seq") || 0) + 1;
        this.seq.set("cot_seq", n);
        rec.numero = "COT-" + String(n).padStart(4, "0");
      }
      list.push(rec);
      return clone(rec);
    }
    const i = list.findIndex(matchFn);
    if (i < 0) return null;
    if (op === "delete") {
      const [gone] = list.splice(i, 1);
      return clone(gone);
    }
    list[i] = { ...list[i], ...(row || {}) };
    return clone(list[i]);
  }
  async rpc(name: string, args: Row): Promise<unknown> {
    return this.rpcImpl(name, args);
  }
}

/** Tablas que escribe app_beta_write (0045). */
export const BETA_TABLAS = new Set(["beta_portal_cuentas", "beta_portal_sesiones", "beta_portal_propuestas", "beta_conteos", "beta_conteo_lineas", "beta_notificaciones", "beta_transferencias", "beta_transferencia_lineas", "beta_ajustes", "beta_ajuste_lineas", "beta_stock", "beta_stock_movimientos", "beta_tickets", "beta_ticket_lineas", "beta_clientes", "beta_cliente_notas",
  "beta_acuity_calendars", "beta_citas_ticket", "beta_ticket_envios", "beta_ventas", "beta_venta_lineas", "beta_pagos", "beta_caja_movimientos", "beta_caja_cierres",
  "beta_paquetes", "beta_paquete_usos", "beta_gift_cards", "beta_gift_movimientos", "beta_permisos_usuario", "beta_ticket_flags", "beta_ticket_cancelados", "beta_aperturas", "beta_paquete_ajustes", "beta_multa_tipos", "beta_multas", "beta_cliente_documentos", "beta_credenciales", "beta_gift_ajustes", "beta_gift_documentos", "beta_cliente_alias", "beta_oc_cotizaciones", "beta_consig_restock", "beta_proveedores_ficha", "beta_actas", "beta_migo_facturas_vivo", "beta_migo_importes", "beta_cuadre_link", "beta_migo_borradores", "beta_rol_publicaciones", "beta_empleados", "beta_iess_descuentos", "beta_empleado_docs", "beta_roles", "beta_roles_log", "beta_asistencia_horas_mes", "beta_asistencia_horas_log", "beta_ticket_snaps", "beta_conteo_secciones", "beta_conteo_plan", "beta_conteo_zonas", "erp_sububicaciones", "beta_sububicaciones", "beta_promociones", "beta_consig_precios", "beta_rol_descuentos", "beta_rol_descuentos_log", "beta_rol_firmas", "beta_rol_config", "beta_rol_config_log", "beta_iess_planilla", "beta_consig_descuentos"]);
/* DEV-100 (Emilia 12/12/2026, «arregla de profundo»): cada acción leía 5–60 tablas UNA DETRÁS DE OTRA (~100 ms cada viaje):
   la sesión (sesiones, usuarios, módulos, permisos, alias) y luego los datos. Ahora cada instancia aprende qué tablas lee cada
   acción y, al empezar el pedido, las pide TODAS EN PARALELO a la memoria del pedido. Los datos siguen siendo de ESTE pedido
   (nada se guarda entre pedidos) y cualquier escritura vacía la memoria igual que antes: nunca se lee algo viejo.
   18/12/2026: la excepción es la caché de proceso de sesiones/usuarios/permisos (cache_proceso.ts), con TTL corta. */
const NUNCA_PRECARGAR = new Set([
  "app_archivos", "audit_log", "log_acciones", "asistencia_auditoria", "jibble_time_entries", "jibble_historial", "historial_ventas", "clientas_antiguas",
  // Auth y alias: nunca bajar la tabla entera al empezar el pedido. Sesión/usuario/permisos van por fila; alias solo si la acción los pide.
  "sesiones", "app_usuarios", "app_usuario_permisos", "beta_cliente_alias",
]);
const SIN_SESION = new Set(["version", "getVersion", "ping", "login", "login_pass", "logout", "reset_pedir", "reset_validar", "reset_aplicar"]);
const APRENDIDO = new Map<string, { ult: string[]; ant: string[] }>();
const MAX_PARALELO = 10;
export function tablasAprendidas(accion: string): string[] {
  if (SIN_SESION.has(accion) || accion.startsWith("portal_")) return [];
  const a = APRENDIDO.get(accion);
  if (!a) return [];
  return [...new Set([...a.ult, ...a.ant])].filter((t) => !NUNCA_PRECARGAR.has(t));
}
export function _olvidarAprendido(): void { APRENDIDO.clear(); }
export class SupabaseDb implements Db {
  private url: string;
  private key: string;
  private fetchImpl: typeof fetch;
  private timeoutMs: number;
  constructor(url: string, key: string, fetchImpl: typeof fetch = fetch, timeoutMs = UPSTREAM_TIMEOUT_MS) {
    this.url = url;
    this.key = key;
    this.fetchImpl = fetchImpl;
    this.timeoutMs = timeoutMs > 0 ? timeoutMs : UPSTREAM_TIMEOUT_MS;
  }
  /** Llama a PostgREST con tope de tiempo. Un corte o un fallo de red es transitorio: sin HTML en el error. */
  private async pedir(url: string, init: RequestInit = {}): Promise<Response> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
    try {
      return await this.fetchImpl(url, { ...init, signal: ctrl.signal });
    } catch (e) {
      const detalle = e instanceof Error ? e.name + ": " + e.message : String(e);
      console.error(JSON.stringify({ upstream: "red", url: String(url).split("?")[0], detalle }));
      throw new ErrorTransitorio();
    } finally {
      clearTimeout(timer);
    }
  }
  private async texto(res: Response): Promise<string> {
    try { return await res.text(); } catch { return ""; }
  }
  /** 5xx, timeout o cuerpo HTML: log del detalle y error corto. Un 4xx JSON se conserva, recortado y sin HTML. */
  private async rechazar(res: Response, que: string): Promise<never> {
    const body = await this.texto(res);
    const status = Number(res.status) || 0;
    if (statusEsPasajero(status) || cuerpoEsHtml(body)) {
      console.error(JSON.stringify({ upstream: que, status, body: body.replace(/\s+/g, " ").slice(0, 500) }));
      throw new ErrorTransitorio();
    }
    const corto = body.replace(/\s+/g, " ").trim().slice(0, 300);
    throw new Error(que + " " + status + (corto ? " " + corto : ""));
  }
  private async jsonDe(res: Response, que: string): Promise<unknown> {
    if (res.status === 416) { await this.texto(res); return []; }
    if (!res.ok) return this.rechazar(res, que);
    const body = await this.texto(res);
    if (cuerpoEsHtml(body)) {
      console.error(JSON.stringify({ upstream: que, status: res.status, body: body.replace(/\s+/g, " ").slice(0, 500) }));
      throw new ErrorTransitorio();
    }
    if (!body) return null;
    try { return JSON.parse(body); } catch {
      console.error(JSON.stringify({ upstream: que, status: res.status, body: body.slice(0, 200) }));
      throw new Error(que + " respuesta no JSON");
    }
  }
  private headers(extra: Record<string, string> = {}) {
    return {
      apikey: this.key,
      Authorization: `Bearer ${this.key}`,
      "Content-Type": "application/json",
      ...extra,
    };
  }
  /**
   * 28/11 (app lenta): memoria por pedido de las tablas completas. Varias partes del mismo pedido bajaban la misma
   * tabla una y otra vez (tickets, gift_cards, catalogo…). Cualquier escritura o rpc la vacía entera: nunca se lee
   * algo viejo después de cambiarlo. Solo se activa en el pedido real (index.ts), no en los tests.
   */
  private memo: Map<string, Promise<Row[]>> | null = null;
  /** Llamadas HTTP de este pedido (para el registro de pedidos lentos). */
  llamadas = 0;
  /** DEV-100: traza por pedido (tabla, ms, filas) para medir qué frena cada acción en producción. */
  traza: [string, number, number, number][] = [];
  private nace = Date.now();
  private anotar(t: string, t0: number, filas: number) { if (this.traza.length < 200) this.traza.push([t, Date.now() - t0, filas, t0 - this.nace]); }
  activarMemo(): this { this.memo = new Map(); return this; }
  /** Tablas completas leídas en este pedido (para aprender la próxima precarga). */
  leidas = new Set<string>();
  /** DEV-100: pide en paralelo (máx. 10 a la vez) las tablas que esta acción leyó las últimas veces. */
  precargar(accion: string): number {
    if (!this.memo) return 0;
    const L = tablasAprendidas(accion).filter((t) => !NUNCA_PRECARGAR.has(t) && !this.memo!.has(t) && !this.loteTodo.has(t));
    let activos = 0; const cola: (() => void)[] = [];
    const turno = () => new Promise<void>((res) => { if (activos < MAX_PARALELO) { activos++; res(); } else cola.push(() => { activos++; res(); }); });
    const libre = () => { activos--; const f = cola.shift(); if (f) f(); };
    for (const t of L) {
      const pr = turno().then(() => this.allRed(t)).finally(libre);
      this.memo.set(t, pr);
      pr.catch(() => { if (this.memo?.get(t) === pr) this.memo.delete(t); });
    }
    return L.length;
  }
  /** Al terminar: recuerda las tablas de este pedido y del anterior (lo que cambia según filtros también queda). */
  aprender(accion: string): void {
    if (!accion || SIN_SESION.has(accion) || accion.startsWith("portal_")) return;
    const ult = [...this.leidas].filter((t) => !NUNCA_PRECARGAR.has(t)).slice(0, 60);
    const prev = APRENDIDO.get(accion);
    APRENDIDO.set(accion, { ult, ant: prev ? prev.ult : [] });
    if (APRENDIDO.size > 400) { const k = APRENDIDO.keys().next().value; if (k) APRENDIDO.delete(k); }
  }
  /* DEV-101: lote de la acción (una sola función de la base al empezar el pedido; ver lote.ts). */
  private loteP: Promise<Lote | null> | null = null;
  private loteTodo = new Set<string>();
  private loteParc = new Set<string>();
  /** Consultas respondidas desde el lote o desde una tabla completa ya leída en este pedido (sin viaje). */
  servidas = 0;
  iniciarLote(def: LoteDef, args: Row): void {
    if (!this.memo) return;
    const tablas = [...new Set([...def.todo, ...def.grandes, ...def.parciales, ...tablasAprendidas(String(args.accion || ""))])];
    this.loteTodo = new Set(def.todo);
    this.loteParc = new Set(def.parciales);
    const t0 = Date.now();
    this.llamadas++;
    const pLote = (async () => {
      const res = await this.pedir(this.url + "/rest/v1/rpc/" + encodeURIComponent(def.rpc), { method: "POST", headers: this.headers(), body: JSON.stringify({ p: { ...args, todo: def.todo, tablas } }) });
      if (!res.ok) { await res.text().catch(() => ""); return null; }
      const body = await res.text();
      if (cuerpoEsHtml(body)) return null;
      return armarLote(body ? JSON.parse(body) : null);
    })().catch(() => null).then((l) => { this.anotar("lote:" + def.rpc, t0, l ? l.filas : -1); return l; });
    // Rangos grandes (índice de tickets, 90 días): páginas en paralelo, solo con un token con forma de token de la app.
    const tok = String(args.token || "");
    const pRangos = tok.length >= 16 && def.rangos ? def.rangos(args).map((r) => this.rangoRed(r).catch(() => null)) : [];
    this.loteP = Promise.all([pLote, ...pRangos]).then(([l, ...rs]) => {
      if (!l) return null;
      for (const e of rs) if (e) { const a = l.parc.get(e.t) || []; a.push(e); l.parc.set(e.t, a); l.filas += e.rows.length; }
      return l;
    });
    // Las tablas grandes que la acción lee completas: en paralelo, en este mismo instante (más rápido que en una sola respuesta).
    for (const t of def.grandes) this.all(t).catch(() => {});
  }
  /** Todas las filas de un rango (ordenadas por id para que las páginas paralelas no se pisen). */
  private async rangoRed(r: RangoRed) {
    const filtros = [...(r.gte != null ? [{ col: r.col, op: "gte" as const, val: r.gte }] : []), ...(r.lt != null ? [{ col: r.col, op: "lt" as const, val: r.lt }] : [])];
    const base = { cols: r.cols.includes("id") ? r.cols : [...r.cols, "id"], filtros, orden: [{ col: "id" }] };
    const n = Math.max(1, Math.min(10, r.paginas));
    const pags = await Promise.all(Array.from({ length: n }, (_, i) => this.consultar1(r.t, { ...base, desde: i * 1000, limite: 1000 })));
    const rows: Row[] = [];
    for (const p of pags) rows.push(...p.rows);
    let ult = pags[pags.length - 1].rows.length, d = n * 1000;
    while (ult === 1000 && d < 100000) { const p = await this.consultar1(r.t, { ...base, desde: d, limite: 1000 }); rows.push(...p.rows); ult = p.rows.length; d += 1000; }
    return { t: r.t, tipo: "rango" as const, col: r.col, gte: r.gte, lt: r.lt, cols: base.cols, rows };
  }
  private async consultarLocal(table: string, q: Consulta): Promise<Resultado | null> {
    if (!this.loteP || !this.memo) return null;
    if (!this.loteTodo.has(table) && !this.loteParc.has(table) && !this.memo.has(table)) return null;
    const l = await this.loteP;
    if (!l || this.loteP == null) return null;
    const tipos = l.tipos[table];
    if (!tipos) return null;
    let full: Row[] | null | undefined = l.todo.get(table);
    if (!full && this.memo.has(table)) full = await this.memo.get(table)!.catch(() => null);
    const filas = full || cubrir(l.parc.get(table), q, tipos);
    if (!filas) return null;
    const r = servir(filas, q, tipos);
    if (r) { this.servidas++; this.anotar("lote>" + table, Date.now(), r.rows.length); }
    return r;
  }
  async all(table: string): Promise<Row[]> {
    if (table === "app_archivos") {
      throw new Error("app_archivos no se lee completa: usa consultar con filtro id o kind, sin data_b64 salvo por id");
    }
    this.leidas.add(table);
    if (!this.memo) return this.allRed(table);
    let pr = this.memo.get(table);
    if (!pr && this.loteP && this.loteTodo.has(table)) {
      pr = this.loteP.then((l) => { if (l && l.todo.has(table)) { this.servidas++; return l.todo.get(table)!; } return this.allRed(table); });
      this.memo.set(table, pr);
      pr.catch(() => { this.memo?.delete(table); });
    }
    if (!pr) {
      pr = this.allRed(table);
      this.memo.set(table, pr);
      pr.catch(() => { this.memo?.delete(table); });
    }
    const rows = await pr;
    return copiaFilas(rows);
  }
  /* DEV-99 (Emilia 12/12/2026, «la app es lenta»): antes las páginas de 1000 filas se pedían UNA DETRÁS DE OTRA (asistencia_marcajes
     = 9 viajes seguidos, app_archivos = 36). Ahora la primera página trae el total (count=exact) y el resto se pide EN PARALELO. */
  private async allRed(table: string): Promise<Row[]> {
    if (table === "app_archivos") {
      throw new Error("app_archivos no se lee completa: usa consultar con filtro id o kind, sin data_b64 salvo por id");
    }
    const t0 = Date.now();
    const out = await cargarTablaCoalescida(table, () => this.allRed0(table));
    this.anotar("all:" + table, t0, out.length);
    return out;
  }
  private async allRed0(table: string): Promise<Row[]> {
    if (table === "app_archivos") {
      throw new Error("app_archivos no se lee completa: usa consultar con filtro id o kind, sin data_b64 salvo por id");
    }
    const page = 1000;
    const pedir = async (from: number, contar: boolean) => {
      this.llamadas++;
      const res = await this.pedir(`${this.url}/rest/v1/${encodeURIComponent(table)}?select=*`, {
        headers: this.headers({ Range: `${from}-${from + page - 1}`, Prefer: contar ? "count=exact" : "count=none" }),
      });
      const rows = await this.jsonDe(res, table);
      if (!Array.isArray(rows)) throw new Error(`${table} no es una lista`);
      const cr = (res.headers && typeof res.headers.get === "function" && res.headers.get("content-range")) || "";
      const tot = Number(String(cr).split("/")[1]);
      return { rows: rows as Row[], total: Number.isFinite(tot) ? tot : null };
    };
    const first = await pedir(0, true);
    const out: Row[] = [...first.rows];
    if (first.rows.length < page) return out;
    if (first.total != null && first.total > page) {
      const froms: number[] = [];
      for (let f = page; f < first.total; f += page) froms.push(f);
      const resto = await Promise.all(froms.map((f) => pedir(f, false)));
      for (const r of resto) out.push(...r.rows);
      // Si mientras tanto entraron filas nuevas, se siguen pidiendo en orden (igual que antes).
      let from = page + froms.length * page, last = resto.length ? resto[resto.length - 1].rows.length : page;
      while (last === page) { const r = await pedir(from, false); out.push(...r.rows); last = r.rows.length; from += page; }
      return out;
    }
    // Sin total (fakes de tests): igual que antes, página por página.
    for (let from = page; ; from += page) {
      const r = await pedir(from, false);
      out.push(...r.rows);
      if (r.rows.length < page) break;
    }
    return out;
  }
  /** DEV-99: UN archivo por id (antes se bajaba app_archivos ENTERA, 35 000 filas con base64, para buscar uno). */
  async archivo(id: string): Promise<Row | null> {
    if (!id) return null;
    this.llamadas++;
    const res = await this.pedir(`${this.url}/rest/v1/app_archivos?select=*&id=eq.${encodeURIComponent(id)}&limit=1`, { headers: this.headers({ Prefer: "count=none" }) });
    const rows = await this.jsonDe(res, "app_archivos");
    return Array.isArray(rows) && rows.length ? rows[0] as Row : null;
  }
  /** DEV-100: la misma consulta en el mismo pedido sale de memoria (tk_get repetía beta_cuadre_link ×4, beta_pagos ×2…).
      Igual que all(): cualquier escritura o rpc la vacía. */
  private memoQ: Map<string, Promise<Resultado>> | null = null;
  async consultar(table: string, q: Consulta): Promise<Resultado> {
    if (table === "app_archivos") exigirConsultaArchivos(q);
    if (!this.memo) return this.consultarRed(table, q);
    if (!this.memoQ) this.memoQ = new Map();
    const k = table + "|" + JSON.stringify(q);
    let pr = this.memoQ.get(k);
    if (!pr) {
      pr = this.consultarLocal(table, q).catch((e) => { if (e instanceof ColumnaInexistente) throw new Error(table + " 400 columna inexistente: " + e.message); return null; }).then((x) => x || this.consultarRed(table, q));
      this.memoQ.set(k, pr);
      pr.catch(() => { if (this.memoQ?.get(k) === pr) this.memoQ.delete(k); });
    }
    const r = await pr;
    return { rows: copiaFilas(r.rows), total: r.total };
  }
  private async consultarRed(table: string, q: Consulta): Promise<Resultado> {
    // Sin límite: PostgREST corta en 1000 filas (max-rows), así que se pide por bloques hasta el final.
    if (q.limite == null) {
      // DEV-100: la primera página trae el total y las demás van EN PARALELO (antes una detrás de otra).
      const d0 = q.desde || 0;
      const p1 = await this.consultar1(table, { ...q, desde: d0, limite: 1000, contar: true });
      if (p1.rows.length < 1000) return { rows: p1.rows, total: q.contar ? (p1.total ?? p1.rows.length) : null };
      if (p1.total != null && p1.total > d0 + 1000) {
        const froms: number[] = [];
        for (let f = d0 + 1000; f < p1.total && froms.length < 99; f += 1000) froms.push(f);
        const resto = await Promise.all(froms.map((f) => this.consultar1(table, { ...q, desde: f, limite: 1000, contar: false })));
        const out = [...p1.rows]; for (const r of resto) out.push(...r.rows);
        let f = d0 + 1000 * (froms.length + 1), last = resto.length ? resto[resto.length - 1].rows.length : 1000;
        while (last === 1000 && froms.length < 99) { const r = await this.consultar1(table, { ...q, desde: f, limite: 1000, contar: false }); out.push(...r.rows); last = r.rows.length; f += 1000; }
        return { rows: out, total: q.contar ? p1.total : null };
      }
      const out: Row[] = [...p1.rows]; let total: number | null = p1.total; let d = d0 + p1.rows.length;
      for (let i = 1; i < 100; i++) {
        const r = await this.consultar1(table, { ...q, desde: d, limite: 1000, contar: q.contar && i === 0 });
        if (i === 0) total = r.total;
        out.push(...r.rows); d += r.rows.length;
        if (r.rows.length < 1000) break;
      }
      return { rows: out, total: q.contar ? (total ?? out.length) : null };
    }
    // TK184: PostgREST también corta un límite > 1000 (p. ej. limite: 4000 → solo 1000 filas). Clientas más allá de la
    // fila 1000 «no tenían WhatsApp». Se pide por bloques de 1000 hasta llegar al límite pedido.
    if (q.limite > 1000) {
      // DEV-100: el primer bloque trae el total real; los bloques que faltan (sin pasar del total ni del límite) van EN
      // PARALELO, sin pedir bloques vacíos. Si el servidor no da el total, se sigue en fila como antes (TK184).
      const d0 = q.desde || 0;
      const p1 = await this.consultar1(table, { ...q, desde: d0, limite: 1000, contar: true });
      const out: Row[] = [...p1.rows];
      if (p1.rows.length < 1000) return { rows: out, total: q.contar ? (p1.total ?? out.length) : null };
      if (p1.total != null) {
        const fin = Math.min(d0 + q.limite, p1.total), froms: number[] = [];
        for (let f = d0 + 1000; f < fin && froms.length < 99; f += 1000) froms.push(f);
        const resto = await Promise.all(froms.map((f) => this.consultar1(table, { ...q, desde: f, limite: Math.min(1000, fin - f), contar: false })));
        for (const r of resto) out.push(...r.rows);
        return { rows: out.slice(0, q.limite), total: q.contar ? p1.total : null };
      }
      let d = d0 + 1000;
      for (let i = 1; out.length < q.limite && i < 100; i++) {
        const lim = Math.min(1000, q.limite - out.length);
        const r = await this.consultar1(table, { ...q, desde: d, limite: lim, contar: false });
        out.push(...r.rows); d += r.rows.length;
        if (r.rows.length < lim) break;
      }
      return { rows: out, total: q.contar ? out.length : null };
    }
    return await this.consultar1(table, q);
  }
  private async consultar1(table: string, q: Consulta): Promise<Resultado> {
    const t0 = Date.now();
    const r = await this.consultar10(table, q);
    this.anotar("q:" + table, t0, r.rows.length);
    return r;
  }
  private async consultar10(table: string, q: Consulta): Promise<Resultado> {
    const d = q.desde || 0, lim = q.limite;
    const headers: Record<string, string> = { Prefer: q.contar ? "count=exact" : "count=none" };
    if (lim != null) headers.Range = `${d}-${d + Math.max(0, lim - 1)}`;
    else if (d) headers.Range = `${d}-`;
    this.llamadas++;
    const res = await this.pedir(urlConsulta(this.url, table, q), { headers: this.headers(headers) });
    const rows = await this.jsonDe(res, table);
    const cr = res.headers.get("content-range") || "";
    const tot = q.contar ? Number(cr.split("/")[1]) : NaN;
    return { rows: Array.isArray(rows) ? rows : [], total: Number.isFinite(tot) ? tot : null };
  }
  async write(actor: string, table: string, op: "insert" | "update" | "delete", match: Row, row: Row | null): Promise<Row | null> {
    // Tablas nuevas de la beta (0045+) van por app_beta_write; app_write sigue igual.
    notarEscrituraAuth(table, op, match, row);
    if (this.memo) this.memo.clear();
    if (this.memoQ) this.memoQ.clear();
    this.loteP = null; this.loteTodo.clear(); this.loteParc.clear();
    this.llamadas++;
    const fn = BETA_TABLAS.has(table) ? "app_beta_write" : "app_write";
    const res = await this.pedir(`${this.url}/rest/v1/rpc/${fn}`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify({ p_actor: actor, p_table: table, p_op: op, p_match: match || {}, p_row: row || {} }),
    });
    const data = await this.jsonDe(res, fn + " " + table);
    return (data as Row) || null;
  }
  async rpc(name: string, args: Row): Promise<unknown> {
    notarRpcAuth(name);
    if (this.memo) this.memo.clear();
    if (this.memoQ) this.memoQ.clear();
    this.loteP = null; this.loteTodo.clear(); this.loteParc.clear();
    this.llamadas++;
    const res = await this.pedir(`${this.url}/rest/v1/rpc/${encodeURIComponent(name)}`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify(args),
    });
    return this.jsonDe(res, "rpc " + name);
  }
}

/** DEV-99: busca un archivo por id sin bajar la tabla completa (los fakes de los tests no tienen archivo(): usan all()). */
export async function archivoPorId(db: { all(t: string): Promise<Row[]>; archivo?: (id: string) => Promise<Row | null>; consultar?: (table: string, q: Consulta) => Promise<Resultado> }, id: string): Promise<Row | null> {
  const k = String(id ?? "");
  if (!k) return null;
  if (typeof db.archivo === "function") { try { return await db.archivo(k); } catch { return null; } }
  if (typeof db.consultar === "function") {
    try {
      const r = await db.consultar("app_archivos", { cols: ["id", "kind", "nombre", "mime", "data_b64", "created_at"], filtros: [{ col: "id", op: "eq", val: k }], limite: 1 });
      return r.rows[0] || null;
    } catch { return null; }
  }
  // MemoryDb de tests: la tabla vive en RAM, no hay blob de 442 MB ni PostgREST.
  try { return (await db.all("app_archivos")).find((r) => String(r.id ?? "") === k) || null; } catch { return null; }
}
