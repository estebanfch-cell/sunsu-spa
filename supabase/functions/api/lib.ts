import { cacheProcesoActiva, expMsDe, guardarSesionResuelta, leerSesionResuelta, sesionVigente } from "./cache_proceso.ts";
import { enPrueba, type Db } from "./db.ts";
import { ecuadorParts, siguienteBetaNum, siguienteTestTicket, s, type Row } from "./domain.ts";
import { normalizarRol, puedePriv, type PrivFlag } from "./permisos.ts";
import { consultar, unaFila } from "./query.ts";

export interface Ses {
  uid: string;
  rol: string;
  name: string;
  short: string;
  color: string;
  token: string;
  prueba?: boolean;
  bloqueado?: boolean;
  /** Permisos por usuario: de quién más ve datos por persona ("*" = todas). */
  personas?: string[];
  /** Interruptores de privacidad resueltos para esta petición (TK73). */
  priv?: { telefonos?: boolean; emails?: boolean; sector?: boolean; costos?: boolean; descargas?: boolean; tickets_todos?: boolean };
}

export interface Ctx {
  db: Db;
  now: Date;
  env: Record<string, string | undefined>;
  fetchImpl: typeof fetch;
  legacyLogin: (pin: string) => Promise<Row>;
  /** Si está puesta, la acción corre con esta persona y no con la dueña del token. */
  ses?: Ses | null;
  /** DEV-100: el contexto original del pedido (sin sesión ni base envuelta), para que «bootstrap» corra cada lectura igual que sola. */
  raiz?: Ctx;
}

export function actorOf(ses: Ses | null, fallback = ""): string {
  if (ses) return `${ses.name} (${ses.uid})`;
  return fallback || "beta";
}

/** Duración de una sesión: 90 días, con renovación deslizante si queda menos de 45. */
export const SESION_MS = 90 * 24 * 3600 * 1000;
export const SESION_RENOVAR_SI_QUEDA_MS = 45 * 24 * 3600 * 1000;
export function expSesion(now: Date, ms = SESION_MS): string {
  return new Date(now.getTime() + ms).toISOString();
}

const inflightSes = new Map<string, Promise<Ses | null>>();

function copiaSes(ses: Ses): Ses {
  return { ...ses, ...(ses.priv ? { priv: { ...ses.priv } } : {}), ...(ses.personas ? { personas: [...ses.personas] } : {}) };
}

export async function loadSes(ctx: Ctx, token: unknown): Promise<Ses | null> {
  const tk = s(token);
  if (!tk) return null;
  // Caché de proceso: bootstrap llama loadSes una vez por lectura (hasta BOOT_MAX). Sin esto cada una
  // vuelve a copiar la tabla de sesiones y el worker se pasa de CPU (HTTP 546).
  if (cacheProcesoActiva()) {
    const hit = leerSesionResuelta(tk, ctx.now.getTime());
    if (hit) return copiaSes(hit as unknown as Ses);
    const ya = inflightSes.get(tk);
    if (ya) return ya.then((s0) => s0 ? copiaSes(s0) : null);
    const p = loadSesDesdeDb(ctx, tk).finally(() => { if (inflightSes.get(tk) === p) inflightSes.delete(tk); });
    inflightSes.set(tk, p);
    return p.then((s0) => s0 ? copiaSes(s0) : null);
  }
  return loadSesDesdeDb(ctx, tk);
}

async function usuarioAppPorId(db: Db, uid: string): Promise<Row | undefined> {
  let a: Row | undefined;
  try { a = await unaFila(db, "app_usuarios", "id", uid); } catch { a = undefined; }
  if (!a) {
    try { a = await unaFila(db, "app_usuarios", "usuario", uid); } catch { a = undefined; }
  }
  if (!a) return undefined;
  if (String(a.id ?? a.usuario) !== uid && String(a.id ?? "") !== uid && String(a.usuario ?? "") !== uid) return undefined;
  return { id: a.id ?? a.usuario, nombre: a.nombre ?? a.name ?? a.usuario, short: a.short ?? a.nombre ?? a.name, rol: a.rol ?? a.role, color: a.color, bloqueado: a.bloqueado };
}

async function loadSesDesdeDb(ctx: Ctx, tk: string): Promise<Ses | null> {
  let ses: Row | undefined;
  try {
    const rows = (await consultar(ctx.db, "sesiones", { filtros: [{ col: "token", op: "eq", val: tk }], limite: 1 })).rows;
    ses = rows.find((r) => String(r.token ?? "") === tk);
  } catch { ses = undefined; }
  if (!ses) return null;
  // exp / expires_at se validan SIEMPRE, también si la fila salió de la caché de la tabla.
  const expMs = expMsDe(ses);
  if (!sesionVigente(ses, ctx.now.getTime())) return null;
  let u: Row | undefined = await usuarioAppPorId(ctx.db, String(ses.uid));
  if (!u) {
    try {
      const row = await unaFila(ctx.db, "usuarios", "id", String(ses.uid));
      if (row && String(row.id) === String(ses.uid)) u = row;
    } catch { u = undefined; }
  }
  if (!u || u.bloqueado === true) return null;
  let rol = normalizarRol(String(u.rol || ses.rol));
  if (String(u.rol) === "staff") {
    let m: Row | undefined;
    try { m = await unaFila(ctx.db, "cosmetologas", "id", String(u.id)); } catch { m = undefined; }
    rol = m && m.es_cosmetologa === true ? "cosmetologa" : "asistente_cosmetologia";
  }
  let vigente = expMs;
  const queda = expMs - ctx.now.getTime();
  if (queda < SESION_RENOVAR_SI_QUEDA_MS) {
    const nuevo = expSesion(ctx.now);
    await ctx.db.write(s(u.nombre) || "sesion", "sesiones", "update", { token: tk }, { exp: nuevo }).catch(() => null);
    const ms = new Date(nuevo).getTime();
    if (ms > 0) vigente = ms;
  }
  const out: Ses = {
    uid: String(u.id), rol, name: String(u.nombre),
    short: s(u.short) || String(u.nombre), color: s(u.color), token: tk,
    prueba: ses.modo_prueba === true,
  };
  if (cacheProcesoActiva() && vigente > ctx.now.getTime()) guardarSesionResuelta(tk, out as unknown as Record<string, unknown>, vigente);
  return out;
}

/** La persona a mirar, sin su sesión. La vista no hereda el modo prueba del admin. */
export async function loadUsuario(ctx: Ctx, uid: unknown): Promise<Ses | null> {
  const id = s(uid);
  if (!id) return null;
  let u: Row | undefined = await usuarioAppPorId(ctx.db, id);
  if (!u) {
    try {
      const row = await unaFila(ctx.db, "usuarios", "id", id);
      if (row && String(row.id) === id) u = row;
    } catch { u = undefined; }
  }
  if (!u) return null;
  if (u.bloqueado === true) return { uid: String(u.id), rol: "", name: "", short: "", color: "", token: "", bloqueado: true };
  let rol = normalizarRol(String(u.rol || ""));
  if (String(u.rol) === "staff") {
    let m: Row | undefined;
    try { m = await unaFila(ctx.db, "cosmetologas", "id", String(u.id)); } catch { m = undefined; }
    rol = m && m.es_cosmetologa === true ? "cosmetologa" : "asistente_cosmetologia";
  }
  return {
    uid: String(u.id), rol, name: String(u.nombre || u.name || id),
    short: s(u.short) || String(u.nombre || u.name || id), color: s(u.color), token: "",
  };
}

export async function kvGet(db: Db, key: string): Promise<Row> {
  const rows = await db.all("app_kv");
  const r = rows.find((x) => x.clave === key);
  const v = r?.valor;
  if (v && typeof v === "object") return v as Row;
  return {};
}
export async function kvSet(db: Db, actor: string, key: string, valor: unknown): Promise<void> {
  const rows = await db.all("app_kv");
  if (rows.some((x) => x.clave === key)) await db.write(actor, "app_kv", "update", { clave: key }, { valor });
  else await db.write(actor, "app_kv", "insert", {}, { clave: key, valor });
}

export function esTicketBeta(r: Row): boolean {
  if (s(r.origin) === "beta" || s(r.origin) === "test") return true;
  const o = r.orig;
  if (o && typeof o === "object") {
    const orig = o as Row;
    if (s(orig.fuente) === "ov_save" || orig.beta === true) return true;
  }
  return false;
}

/** Número de ticket de la beta. sheet_row queda nulo para no chocar con la hoja. En modo prueba la serie es TEST-TK- y no llama next_ticket_num. */
export async function asignarTicketBeta(db: Db, now: Date): Promise<{ origin: "beta" | "test"; sheet_row: null; beta_num: string }> {
  const ec = ecuadorParts(now);
  const ymd = ec.ymd.replace(/-/g, "");
  if (enPrueba(db)) {
    const rows = await db.all("tickets");
    return { origin: "test", sheet_row: null, beta_num: siguienteTestTicket(rows, ec.ymd) };
  }
  try {
    const raw = await db.rpc("next_ticket_num", {});
    const v = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw) : NaN;
    if (Number.isFinite(v) && v > 0) {
      return { origin: "beta", sheet_row: null, beta_num: `TK-${ymd}-${String(Math.trunc(v)).padStart(4, "0")}` };
    }
  } catch { /* sin ticket_seq, el piso 900000 no pisa una fila de la hoja */ }
  const rows = await db.all("tickets");
  return { origin: "beta", sheet_row: null, beta_num: siguienteBetaNum(rows, ec.ymd) };
}

/**
 * Espejo de tickets_reimportar: borra solo filas con sheet_row de la hoja.
 * origin beta y origin test se conservan. docs/supabase/tools/import.py
 * usa el mismo filtro. TRUNCATE no pasa por el trigger.
 */
export async function reimportarTickets(db: Db, actor: string, filas: Row[]): Promise<{ borradas: number; escritas: number; conservadas: number }> {
  const prev = await db.all("tickets");
  const beta = prev.filter(esTicketBeta);
  const betaSheets = new Set(beta.map((r) => r.sheet_row).filter((x) => x != null).map((x) => Number(x)));
  let borradas = 0;
  for (const r of prev) {
    if (esTicketBeta(r)) continue;
    if (r.sheet_row == null || r.sheet_row === "") continue;
    const match = r.id != null ? { id: r.id } : { sheet_row: r.sheet_row };
    await db.write(actor, "tickets", "delete", match, null);
    borradas++;
  }
  let escritas = 0;
  for (const f of filas) {
    const sr = Number(f.sheet_row);
    if (!sr) continue;
    if (betaSheets.has(sr)) continue;
    const row: Row = { ...f, origin: "sheet", sheet_row: sr };
    delete row.id;
    delete row.beta_num;
    const hit = (await db.all("tickets")).find((r) => Number(r.sheet_row) === sr && !esTicketBeta(r));
    if (hit) await db.write(actor, "tickets", "update", hit.id != null ? { id: hit.id } : { sheet_row: sr }, row);
    else await db.write(actor, "tickets", "insert", {}, row);
    escritas++;
  }
  return { borradas, escritas, conservadas: beta.length };
}

export async function nextSheet(db: Db, table: string): Promise<number> {
  // Solo la columna sheet_row (antes bajaba la tabla entera: log_acciones en cada ticket).
  const rows = (await consultar(db, table, { cols: ["sheet_row"] })).rows;
  let m = 1;
  for (const r of rows) m = Math.max(m, Number(r.sheet_row) || 0);
  return m + 1;
}
export async function rowBySheet(db: Db, table: string, sheetRow: number): Promise<Row | null> {
  if (!Number.isFinite(sheetRow)) return null;
  const rows = (await consultar(db, table, { filtros: [{ col: "sheet_row", op: "eq", val: sheetRow }], limite: 5 })).rows;
  return rows.find((r) => Number(r.sheet_row) === sheetRow) || null;
}

export async function logAccion(db: Db, actor: string, accion: string, detalle: string): Promise<void> {
  const ec = ecuadorParts();
  const sheet_row = await nextSheet(db, "log_acciones");
  await db.write(actor, "log_acciones", "insert", {}, {
    sheet_row, fecha: ec.isoWall, usuario: actor, accion, detalle, orig: { fecha: ec.stamp, usuario: actor, accion, detalle },
  });
}

export function publico(u: Row) {
  return { id: u.id, name: u.nombre, short: u.short, role: u.rol, color: u.color, bloqueado: !!u.bloqueado, pinReset: !!u.pin_reset };
}

export async function ensureUsers(db: Db, actor: string): Promise<void> {
  const rows = await db.all("usuarios");
  if (rows.length) return;
  const seed = [
    ["efch", "EFCH", "EFCH", "super_admin", "#3D5A7A"],
    ["emi", "Emi", "Emi", "admin", "#8FA8C8"],
    ["andrea", "Andrea Robles", "Andrea", "cosmetologa", "#5B7FA6"],
    ["daniela", "Daniela Mora", "Daniela", "cosmetologa", "#C4943A"],
    ["dejaneira", "Dejaneira Espinoza", "Dejaneira", "asistente_cosmetologia", "#7A9E8A"],
    ["alejandra", "Alejandra Rodriguez", "Alejandra", "recepcion", "#D4956A"],
  ];
  for (const [id, nombre, short, rol, color] of seed) {
    await db.write(actor, "usuarios", "insert", {}, { id, nombre, short, rol, color, bloqueado: false, pin_reset: false });
  }
}

function flagPriv(ses: Ses | null, id: PrivFlag): boolean {
  if (!ses) return false;
  if (ses.priv && ses.priv[id] !== undefined) return !!ses.priv[id];
  return puedePriv(ses.rol, id);
}

/** Teléfono de clientas: admin, o el interruptor ver_telefonos / flag telefonos (TK73). */
export function conTelefono(ses: Ses | null): boolean { return flagPriv(ses, "telefonos"); }
export function conEmail(ses: Ses | null): boolean { return flagPriv(ses, "emails"); }
export function conSector(ses: Ses | null): boolean { return flagPriv(ses, "sector"); }
export function conDescargas(ses: Ses | null): boolean { return flagPriv(ses, "descargas"); }


/** Copia a una tabla de la migración 0008. Columnas que no existan se ignoran en app_write; un NOT NULL distinto no tumba la acción que ya se guardó en kv. */
export async function espejo(db: Db, actor: string, table: string, row: Row): Promise<void> {
  try { await db.write(actor, table, "insert", {}, row); } catch { /* la copia en app_kv sigue vigente */ }
}

// Personas dadas de baja (tabla personal_bajas). Se esconden de listas y selectores; el historial queda.
export async function bajasDe(db: { all: (t: string) => Promise<Record<string, unknown>[]> }): Promise<(nombre: string) => boolean> {
  let rows: Record<string, unknown>[] = [];
  try { rows = await db.all("personal_bajas"); } catch { rows = []; }
  const norm = (x: unknown) => String(x ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
  const set = new Set<string>();
  for (const r of rows) for (const k of [r.nombre, r.nombre_app, r.cedula]) if (norm(k)) set.add(norm(k));
  return (nombre: string) => set.has(norm(nombre));
}

/**
 * DEV-31b (Emilia t908u): EFCH y Emi son administradoras, no empleadas. Devuelve un predicado por nombre (nombre
 * completo, corto, id o alias) para sacarlas de Asistencia, Rol de pagos, pre-rol y Configuración de rol.
 * No borra nada: solo se filtra.
 */
export async function adminesDe(db: { all: (t: string) => Promise<Record<string, unknown>[]> }): Promise<(nombre: string) => boolean> {
  const norm = (x: unknown) => String(x ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
  const set = new Set<string>(["emi", "emilia", "efch", "esteban"]);
  const visor = new Set<string>();
  for (const tabla of ["usuarios", "app_usuarios"]) {
    let rows: Record<string, unknown>[] = [];
    try { rows = await db.all(tabla); } catch { rows = []; }
    for (const r of rows) {
      const rol = String(r.rol ?? r.role ?? "");
      if (rol === "visor") {
        for (const k of [r.nombre, r.name, r.short, r.id, r.uid]) if (norm(k)) visor.add(norm(k));
        continue;
      }
      if (rol !== "admin" && rol !== "super_admin") continue;
      for (const k of [r.nombre, r.name, r.short, r.id, r.uid]) if (norm(k)) set.add(norm(k));
    }
  }
  // "Skin Analysis" is the visor station, not a staff member. Keep it out of selectors even if the role row is missing.
  for (const k of ["skin analysis", "visor", "skinanalysis"]) visor.add(k);
  return (nombre: string) => {
    const n = norm(nombre);
    if (!n) return false;
    if (set.has(n) || set.has(n.split(" ")[0])) return true;
    if (visor.has(n) || visor.has(n.split(" ")[0])) return true;
    return false;
  };
}

export async function guardarArchivo(db: Db, actor: string, kind: string, nombre: string, dataUrl: string, maxB64 = 1_500_000): Promise<string | null> {
  const i = dataUrl.indexOf("base64,");
  if (i < 0) return null;
  const mime = dataUrl.slice(5, dataUrl.indexOf(";")) || "image/jpeg";
  const b64 = dataUrl.slice(i + 7);
  const tope = /pdf/i.test(mime) ? Math.max(maxB64, 4_000_000) : maxB64;
  if (b64.length > tope) return null;
  const id = crypto.randomUUID().replace(/-/g, "").slice(0, 20);
  await db.write(actor, "app_archivos", "insert", {}, { id, kind, nombre, mime, data_b64: b64, created_by: actor });
  return id;
}

/** Copia opcional a Storage. Si el bucket no existe o falla, el archivo ya está en app_archivos. */
export async function copiarAStorage(env: Record<string, string | undefined>, fetchImpl: typeof fetch, bucket: string, path: string, dataUrl: string): Promise<boolean> {
  const base = String(env.SUPABASE_URL || "").replace(/\/$/, "");
  const key = String(env.SUPABASE_SERVICE_ROLE_KEY || "");
  const i = dataUrl.indexOf("base64,");
  if (!base || !key || i < 0) return false;
  const mime = dataUrl.slice(5, dataUrl.indexOf(";")) || "application/octet-stream";
  const b64 = dataUrl.slice(i + 7);
  try {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const res = await fetchImpl(`${base}/storage/v1/object/${encodeURIComponent(bucket)}/${encodeURIComponent(path)}`, {
      method: "POST",
      headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": mime, "x-upsert": "true" },
      body: bytes as unknown as BodyInit,
    });
    return res.ok;
  } catch {
    return false;
  }
}
