// 18/12/2026 (ráfagas HTTP 546 «CPU Time exceeded»): cada petición de la función `api` volvía a bajar
// y a parsear `sesiones`, `app_usuarios`, `app_modulos` y `app_usuario_permisos`. En horario laboral
// eso sumaba 20–50 errores 546 por hora y el bootstrap (6–9 s) pasaba el tope de ~2 s de CPU del worker.
//
// Caché EN MEMORIA DEL PROCESO (no cruza de un isolate a otro). TTL corta: 45 s las sesiones, 90 s
// usuarios y permisos. Se invalida en ESTE proceso al cerrar sesión, cambiar contraseña/PIN, usuario,
// rol o permisos. Una sesión vencida (exp / expires_at) NUNCA se acepta desde aquí: se vuelve a leer.
// El resto de las tablas sigue siendo solo del pedido (db.ts vacía su memoria en cada escritura).
import type { Row } from "./domain.ts";

/** Sesiones activas. Dentro del rango pedido (30–60 s). */
export const TTL_SESION_MS = 45_000;
/** app_usuarios, app_usuario_permisos. Dentro del rango pedido (60–120 s). */
export const TTL_PERMISO_MS = 90_000;
/** app_modulos casi no cambia: 60 s en el isolate, se tira al escribir módulos. */
export const TTL_MODULOS_MS = 60_000;
/** Alias de clientas: 60 s, solo cuando una acción de clientas los pide. */
export const TTL_ALIAS_MS = 60_000;
/** Tablas de consulta compartida (catálogo, clientas, tickets del ciclo). 30–45 s. */
export const TTL_LOOKUP_MS = 45_000;
export const TTL_CORTO_MS = 30_000;

const TTL_TABLA: Record<string, number> = {
  sesiones: TTL_SESION_MS,
  app_usuarios: TTL_PERMISO_MS,
  app_modulos: TTL_MODULOS_MS,
  app_usuario_permisos: TTL_PERMISO_MS,
  beta_cliente_alias: TTL_ALIAS_MS,
  // 19/12/2026: cl_get / comisiones / consignación / agenda releían estas tablas enteras en cada pedido.
  catalogo: TTL_PERMISO_MS,
  cosmetologas: TTL_PERMISO_MS,
  usuarios: TTL_PERMISO_MS,
  configuracion: TTL_PERMISO_MS,
  promos: TTL_PERMISO_MS,
  ciclo_override: TTL_PERMISO_MS,
  inventario_base: TTL_PERMISO_MS,
  erp_bodegas: TTL_PERMISO_MS,
  erp_proveedores: TTL_PERMISO_MS,
  beta_sku_alias: TTL_PERMISO_MS,
  beta_proveedores_ficha: TTL_PERMISO_MS,
  beta_acuity_calendars: TTL_PERMISO_MS,
  paquetes: TTL_LOOKUP_MS,
  gift_cards: TTL_LOOKUP_MS,
  clientas_registro: TTL_LOOKUP_MS,
  beta_clientes: TTL_LOOKUP_MS,
  beta_paquete_ajustes: TTL_LOOKUP_MS,
  tickets: TTL_CORTO_MS,
  beta_tickets: TTL_CORTO_MS,
  beta_ticket_lineas: TTL_CORTO_MS,
  beta_ticket_snaps: TTL_CORTO_MS,
  beta_migo_facturas_vivo: TTL_CORTO_MS,
  beta_migo_lineas: TTL_CORTO_MS,
  erp_productos: TTL_LOOKUP_MS,
  erp_movimientos: TTL_CORTO_MS,
  erp_stock: TTL_LOOKUP_MS,
  erp_oc: TTL_LOOKUP_MS,
  erp_oc_lineas: TTL_LOOKUP_MS,
  ordenes_compra: TTL_LOOKUP_MS,
  beta_consig_restock: TTL_LOOKUP_MS,
  erp_consignacion_consumo: TTL_LOOKUP_MS,
  multas_descuentos: TTL_LOOKUP_MS,
  beta_citas_ticket: TTL_CORTO_MS,
  wa_enviados: TTL_CORTO_MS,
  beta_ticket_flags: TTL_CORTO_MS,
  solicitudes_cambio: TTL_CORTO_MS,
  beta_cuadre_link: TTL_CORTO_MS,
  beta_pagos: TTL_CORTO_MS,
  beta_ajustes: TTL_LOOKUP_MS,
  beta_ajuste_lineas: TTL_LOOKUP_MS,
  beta_conteos: TTL_LOOKUP_MS,
  beta_conteo_lineas: TTL_LOOKUP_MS,
};

interface Tabla { at: number; rows: Row[] }
interface Resuelta { at: number; exp: number; ses: Record<string, unknown> }

let activa = false;
let reloj: () => number = () => Date.now();
const tablas = new Map<string, Tabla>();
const resueltas = new Map<string, Resuelta>();
/** Una sola lectura PostgREST por tabla mientras el isolate está frío o el TTL venció. */
const inflightTablas = new Map<string, Promise<Row[]>>();
const genTabla = new Map<string, number>();
let genCiclo = 0;
const TABLAS_CICLO = new Set([
  "tickets", "beta_tickets", "beta_ticket_lineas", "beta_ticket_snaps", "beta_migo_facturas_vivo",
  "catalogo", "cosmetologas", "usuarios", "promos", "ciclo_override", "multas_descuentos",
  "app_kv", "configuracion",
]);
export function generacionCiclo(): number { return genCiclo; }

function ahora(): number { return reloj(); }
function clonar<T>(v: T): T {
  if (v == null) return v;
  return JSON.parse(JSON.stringify(v)) as T;
}

export function cacheProcesoActiva(): boolean { return activa; }
export function activarCacheProceso(): void { activa = true; }
export function desactivarCacheProceso(): void { activa = false; olvidarCacheProceso(); }
export function olvidarCacheProceso(): void { tablas.clear(); resueltas.clear(); inflightTablas.clear(); genTabla.clear(); genCiclo = 0; }
export function tablaEnCacheProceso(table: string): boolean { return !!TTL_TABLA[table]; }
function bumpGen(table: string): void {
  genTabla.set(table, (genTabla.get(table) || 0) + 1);
  inflightTablas.delete(table);
  tablas.delete(table);
}
/**
 * Lectura coalescida de una tabla con TTL: N pedidos concurrentes en un isolate frío
 * comparten UN viaje a PostgREST. Sin caché activa, llama a `cargar` tal cual.
 */
export async function cargarTablaCoalescida(table: string, cargar: () => Promise<Row[]>): Promise<Row[]> {
  if (!activa || !TTL_TABLA[table]) return cargar();
  const hit = leerTablaCache(table);
  if (hit) return hit;
  let pr = inflightTablas.get(table);
  if (!pr) {
    const gen = genTabla.get(table) || 0;
    pr = cargar().then((rows) => {
      if ((genTabla.get(table) || 0) === gen) guardarTablaCache(table, rows);
      return rows;
    }).finally(() => { if (inflightTablas.get(table) === pr) inflightTablas.delete(table); });
    inflightTablas.set(table, pr);
  }
  const rows = await pr;
  return rows.slice();
}
/** Reloj inyectable para las pruebas de TTL. `null` vuelve a Date.now. */
export function _relojCache(fn: (() => number) | null): void { reloj = fn || (() => Date.now()); }

/** Vigencia de una fila de sesión. `expires_at` si viene; si no, `exp` (la columna real). Sin fecha válida, no está vigente. */
export function expMsDe(row: { exp?: unknown; expires_at?: unknown } | null | undefined): number {
  if (!row) return NaN;
  const alias = row.expires_at;
  const raw = alias != null && String(alias) !== "" ? alias : row.exp;
  return new Date(String(raw ?? "")).getTime();
}
export function sesionVigente(row: { exp?: unknown; expires_at?: unknown } | null | undefined, nowMs: number): boolean {
  const ms = expMsDe(row);
  return ms > nowMs;
}

export function leerTablaCache(table: string): Row[] | null {
  if (!activa) return null;
  const ttl = TTL_TABLA[table];
  if (!ttl) return null;
  const e = tablas.get(table);
  if (!e) return null;
  if (ahora() - e.at > ttl) { tablas.delete(table); return null; }
  return e.rows.slice();
}
export function guardarTablaCache(table: string, rows: Row[]): void {
  if (!activa || !TTL_TABLA[table]) return;
  tablas.set(table, { at: ahora(), rows: clonar(rows) });
}

export function leerSesionResuelta(token: string, nowMs: number): Record<string, unknown> | null {
  if (!activa || !token) return null;
  const e = resueltas.get(token);
  if (!e) return null;
  if (ahora() - e.at > TTL_SESION_MS || !(e.exp > nowMs)) {
    resueltas.delete(token);
    return null;
  }
  return clonar(e.ses);
}
export function guardarSesionResuelta(token: string, ses: Record<string, unknown>, expMs: number): void {
  if (!activa || !token || !(expMs > 0)) return;
  resueltas.set(token, { at: ahora(), exp: expMs, ses: clonar(ses) });
}
export function _sesionEnCache(token: string): boolean { return resueltas.has(token); }

function quitarToken(token: string): void {
  if (token) resueltas.delete(token);
  const tab = tablas.get("sesiones");
  if (tab && token) tab.rows = tab.rows.filter((r) => String(r.token || "") !== token);
}
function parcharSesion(token: string, row: Row): void {
  const e = token ? resueltas.get(token) : undefined;
  if (e) {
    if (row.exp != null && String(row.exp) !== "") {
      const ms = new Date(String(row.exp)).getTime();
      if (ms > 0) e.exp = ms;
    }
    if ("modo_prueba" in row) e.ses = { ...e.ses, prueba: row.modo_prueba === true };
  }
  const tab = tablas.get("sesiones");
  if (tab && token) tab.rows = tab.rows.map((r) => String(r.token || "") === token ? { ...r, ...row } : r);
}
function soloEstos(row: Row, claves: string[]): boolean {
  const ks = Object.keys(row);
  return ks.length > 0 && ks.every((k) => claves.includes(k));
}

/** Llamar en cada escritura del api. Solo toca la caché de auth; el resto de tablas no vive aquí. */
export function notarEscrituraAuth(table: string, op: string, match: Row | null, row: Row | null): void {
  if (!activa) return;
  if (table === "sesiones") {
    const tk = String((match && match.token) || (row && row.token) || "");
    if (op === "delete") { quitarToken(tk); return; }
    if (op === "update" && row && soloEstos(row, ["exp", "modo_prueba", "local_id"])) { parcharSesion(tk, row); return; }
    bumpGen("sesiones");
    if (tk) resueltas.delete(tk);
    else resueltas.clear();
    return;
  }
  if (table === "app_usuarios" || table === "usuarios") {
    bumpGen("app_usuarios");
    bumpGen("usuarios");
    genCiclo++;
    resueltas.clear();
    return;
  }
  // Contraseña (beta_credenciales) o PIN ya cubierto por el update de app_usuarios.
  if (table === "beta_credenciales") { resueltas.clear(); return; }
  if (table === "app_modulos") { bumpGen("app_modulos"); return; }
  if (table === "app_usuario_permisos" || table === "app_perfiles_permiso") {
    bumpGen("app_usuario_permisos");
    resueltas.clear();
    return;
  }
  if (table === "beta_cliente_alias") { bumpGen("beta_cliente_alias"); return; }
  // El rol staff/cosmetóloga sale de esta tabla al armar la sesión.
  if (table === "cosmetologas") { bumpGen("cosmetologas"); genCiclo++; resueltas.clear(); return; }
  if (TTL_TABLA[table]) bumpGen(table);
  if (table === "usuarios") bumpGen("app_usuarios");
  if (TABLAS_CICLO.has(table)) genCiclo++;
}

export function notarRpcAuth(name: string): void {
  if (!activa) return;
  if (/app_usuario_permiso_guardar|app_perfil_permiso_guardar/.test(name)) {
    bumpGen("app_usuario_permisos");
    bumpGen("app_modulos");
    resueltas.clear();
  }
}
