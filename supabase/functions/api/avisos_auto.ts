// TK223 / TK224 (Emilia): un aviso resuelto se apaga solo. Las filas de beta_notificaciones
// y los erp_avisos de bajo mínimo se reevalúan al cargar y al resolver, sin
// esperar a que alguien pulse ×. El dismiss manual (notif_leer / ×) se mantiene.
// TK224: si el ticket ya está cancelado o no existe, la solicitud pendiente
// y su aviso (incluido el virtual sol:) también se apagan. No se toca el ticket.
import type { Ctx } from "./lib.ts";
import { s, type Row } from "./domain.ts";
import { consultar } from "./query.ts";

/** Avisos informativos: se quedan hasta que la persona los lea o los descarte con ×. */
export const AVISOS_FYI = new Set([
  "solicitud_aprobada", "solicitud_rechazada",
  "permiso_aprobado", "permiso_rechazado",
  "conteo_aprobado", "conteo_devuelto",
]);

export type DatosAvisos = { solicitudes: Row[]; permisos: Row[]; conteos: Row[]; ajustes?: Row[]; ticketsInactivos?: Set<string> };

/** Avisos que piden una acción: se quedan en la campana mientras el pendiente siga vivo. */
export const AVISOS_ACCIONABLES = new Set([
  "edicion_ticket", "solicitud", "permiso", "conteo", "conteo_revision",
  "anulacion_ticket", "ajuste_aprobar", "ajuste",
]);

export type CategoriaAviso = "edicion" | "cancelacion" | "permiso" | "otro";

export function esAvisoDescartado(n: Row): boolean {
  return s(n.titulo) === "Aviso descartado";
}

export function esAvisoAccionable(n: Row): boolean {
  return AVISOS_ACCIONABLES.has(s(n.tipo));
}

export function categoriaDeAviso(n: Row, sol?: Row): CategoriaAviso {
  const tipo = s(n.tipo);
  if (tipo === "permiso" || tipo === "permiso_aprobado" || tipo === "permiso_rechazado") return "permiso";
  const tabla = s(sol && sol.tabla);
  const solTipo = s(sol && sol.tipo);
  const titulo = s(n.titulo).toLowerCase();
  const esTicket = tipo === "edicion_ticket" || tipo === "anulacion_ticket" || /ticket/.test(tabla);
  if (esTicket) {
    if (tipo === "anulacion_ticket" || solTipo === "eliminacion" || /eliminar|anulaci[oó]n|cancelaci[oó]n/.test(titulo)) return "cancelacion";
    return "edicion";
  }
  return "otro";
}

export function ticketDeLink(link: string): string {
  const m = s(link).match(/#\/m\/tickets\/t\/([^/?#]+)/);
  return m ? decodeURIComponent(m[1]) : "";
}

export function permisoDeAviso(n: Row, permisos: Row[]): Row | undefined {
  const ref = s(n.ref_id);
  if (ref) {
    const hit = permisos.find((p) => s(p.id_1) === ref || String(p.sheet_row) === ref || String(p.id) === ref);
    if (hit) return hit;
  }
  const m = s(n.cuerpo || n.texto).match(/^(.+?)\s+pidió\s+(\S+)\s+del\s+(\d{4}-\d{2}-\d{2})\s+al\s+(\d{4}-\d{2}-\d{2})/i);
  if (!m) return undefined;
  const nombre = s(m[1]).trim().toLowerCase();
  const tipo = s(m[2]).trim().toLowerCase();
  const d1 = m[3], d2 = m[4];
  return permisos.find((p) => {
    const em = s(p.empleada).trim().toLowerCase();
    const tp = s(p.tipo).trim().toLowerCase();
    const fi = s(p.fecha_inicio).slice(0, 10);
    const ff = s(p.fecha_fin).slice(0, 10);
    return em === nombre && (tp === tipo || tp.includes(tipo) || tipo.includes(tp)) && fi === d1 && (ff === d2 || (!ff && d1 === d2));
  });
}

function ticketDeAviso(n: Row, sol?: Row): string {
  return s(sol && sol.fila) || ticketDeLink(s(n.link || n.ruta));
}

/** true = el aviso todavía describe un pendiente; false = ya se resolvió y debe apagarse. */
export function avisoSigueVigente(n: Row, data: DatosAvisos): boolean {
  const tipo = s(n.tipo);
  if (AVISOS_FYI.has(tipo)) return true;
  if (tipo === "edicion_ticket" || tipo === "solicitud" || tipo === "anulacion_ticket") {
    const id = s(n.ref_id) || s(n.id).replace(/^sol:/, "");
    const sol = data.solicitudes.find((r) => s(r.id) === id);
    const fila = ticketDeAviso(n, sol);
    if (fila && data.ticketsInactivos && data.ticketsInactivos.has(fila)) return false;
    if (sol) return s(sol.estado) === "pendiente" && sol.prueba !== true;
    if (!fila) return false;
    return data.solicitudes.some((r) => s(r.fila) === fila && s(r.estado) === "pendiente" && r.prueba !== true);
  }
  if (tipo === "permiso") {
    const p = permisoDeAviso(n, data.permisos);
    if (!p) return true;
    return /pend/i.test(s(p.estado)) && !p.borrado_at;
  }
  if (tipo === "conteo" || tipo === "conteo_revision") {
    const ref = s(n.ref_id);
    const c = data.conteos.find((x) => s(x.id) === ref || s(x.numero) === ref);
    if (!c) return false;
    const est = s(c.estado);
    if (tipo === "conteo_revision") return est === "en_revision";
    return est !== "aprobado" && est !== "cancelado";
  }
  if (tipo === "ajuste_aprobar" || tipo === "ajuste") {
    const ref = s(n.ref_id);
    const aj = (data.ajustes || []).find((x) => s(x.id) === ref || s(x.numero) === ref);
    if (!aj) return false;
    return s(aj.estado) === "pendiente";
  }
  return true;
}

async function todas(ctx: Ctx, t: string): Promise<Row[]> {
  try { return await ctx.db.all(t); } catch { return []; }
}

const INACTIVOS = new WeakMap<object, Promise<Set<string>>>();

/**
 * Claves/SO de tickets cancelados o anulados. 04/12 (app lenta, 546): antes bajaba la tabla tickets entera
 * (~7 MB, hasta 3 veces por pedido de notif_mias/getSolicitudes) solo para mirar orig.anulado/cancelado.
 * Ahora pide solo las filas marcadas y solo so_num, y se calcula una vez por pedido.
 * beta_tickets no tiene orig ni anulado: las cancelaciones de la beta están en beta_ticket_cancelados.
 */
export function cargarTicketsInactivos(ctx: Ctx): Promise<Set<string>> {
  const key = ctx.db as unknown as object;
  const hit = INACTIVOS.get(key);
  if (hit) return hit;
  const p = (async () => {
    const out = new Set<string>();
    const add = (v: string) => { if (v) out.add(v); };
    for (const r of await todas(ctx, "beta_ticket_cancelados")) {
      add(s(r.clave)); add(s(r.so_num));
    }
    try {
      const { rows } = await consultar(ctx.db, "tickets", {
        cols: ["so_num"],
        filtros: [{ op: "or", de: [{ col: "orig->>anulado", op: "eq", val: "true" }, { col: "orig->>cancelado", op: "eq", val: "true" }] }],
      });
      for (const r of rows) add(s(r.so_num));
    } catch { /* sin tickets: solo los cancelados de la beta */ }
    return out;
  })();
  INACTIVOS.set(key, p);
  return p;
}

export async function cargarDatosAvisos(ctx: Ctx): Promise<DatosAvisos> {
  const [solicitudes, permisos, conteos, ajustes, ticketsInactivos] = await Promise.all([
    todas(ctx, "solicitudes_cambio"),
    todas(ctx, "permisos"),
    todas(ctx, "beta_conteos"),
    todas(ctx, "beta_ajustes"),
    cargarTicketsInactivos(ctx),
  ]);
  return { solicitudes, permisos, conteos, ajustes, ticketsInactivos };
}

function yaHayAviso(existentes: Row[], refs: string[]): boolean {
  const keys = new Set(refs.filter(Boolean));
  return existentes.some((x) => {
    if (esAvisoDescartado(x)) return false;
    return keys.has(s(x.ref_id)) || keys.has(s(x.id)) || keys.has(s(x.id).replace(/^sol:/, ""));
  });
}

/** Avisos vivos para admin, armados desde las tablas fuente aunque no exista fila previa. */
export function avisosVivosAdmin(data: DatosAvisos, existentes: Row[]): Row[] {
  const out: Row[] = [];
  for (const r of data.solicitudes) {
    if (s(r.estado) !== "pendiente" || r.prueba === true) continue;
    const sid = s(r.id);
    if (!sid) continue;
    if (s(r.tabla) === "ticket_detalle" && data.ticketsInactivos && data.ticketsInactivos.has(s(r.fila))) continue;
    if (yaHayAviso(existentes, [sid, "sol:" + sid])) continue;
    const linkSol = s(r.enlace) || (s(r.tabla) === "ticket_detalle" ? "#/m/tickets/t/" + encodeURIComponent(s(r.fila)) : "");
    if (linkSol && existentes.some((x) => s(x.link) === linkSol && (s(x.tipo) === "edicion_ticket" || s(x.tipo) === "anulacion_ticket" || s(x.tipo) === "solicitud"))) continue;
    const anu = s(r.tipo) === "eliminacion";
    const ticket = s(r.tabla) === "ticket_detalle" || s(r.tabla) === "tickets";
    const link = s(r.enlace) || (ticket ? "#/m/tickets/t/" + encodeURIComponent(s(r.fila)) : "#/m/solicitudes");
    const item: Row = {
      id: "sol:" + sid, tipo: ticket ? "edicion_ticket" : "solicitud",
      titulo: ticket
        ? (anu ? "Solicitud para eliminar ticket" : "Solicitud de edición de ticket")
        : (s(r.etiqueta) || (anu ? "Solicitud de eliminación" : "Solicitud de cambio")),
      cuerpo: (s(r.solicitante) || "Alguien") + (anu ? " pidió eliminar " : " pidió ") + (s(r.fila) || s(r.etiqueta) || "un cambio") + (s(r.motivo) ? " · " + s(r.motivo) : ""),
      link, ref_id: sid, leida: false, pendiente: true, fecha: s(r.creado),
    };
    item.categoria = categoriaDeAviso(item, r);
    out.push(item);
  }
  for (const p of data.permisos) {
    if (!/pend/i.test(s(p.estado)) || p.borrado_at) continue;
    const pid = s(p.id_1) || s(p.id) || String(p.sheet_row || "");
    if (!pid || yaHayAviso(existentes, [pid, "perm:" + pid])) continue;
    if (existentes.some((x) => s(x.tipo) === "permiso" && permisoDeAviso(x, [p]))) continue;
    const item: Row = {
      id: "perm:" + pid, tipo: "permiso",
      titulo: "Solicitud de permiso",
      cuerpo: (s(p.empleada) || "Alguien") + " pidió " + s(p.tipo).toLowerCase() + " del " + s(p.fecha_inicio).slice(0, 10) + " al " + s(p.fecha_fin || p.fecha_inicio).slice(0, 10) + ".",
      link: "#/m/personal/permisos", ref_id: pid, leida: false, pendiente: true,
      fecha: s(p.solicitado || p.created_at || p.fecha_inicio),
      categoria: "permiso",
    };
    out.push(item);
  }
  for (const a of data.ajustes || []) {
    if (s(a.estado) !== "pendiente") continue;
    const aid = s(a.id) || s(a.numero);
    if (!aid || yaHayAviso(existentes, [aid, "aj:" + aid])) continue;
    out.push({
      id: "aj:" + aid, tipo: "ajuste_aprobar",
      titulo: "Ajuste para aprobar: " + (s(a.numero) || aid),
      cuerpo: (s(a.creado_por) || "Alguien") + " pidió un ajuste" + (s(a.motivo) ? " · " + s(a.motivo) : "") + ".",
      link: "#/m/ajustes/a/" + encodeURIComponent(aid), ref_id: aid, leida: false, pendiente: true,
      fecha: s(a.creado_at), categoria: "otro",
    });
  }
  for (const c of data.conteos) {
    if (s(c.estado) !== "en_revision") continue;
    const cid = s(c.id) || s(c.numero);
    if (!cid || yaHayAviso(existentes, [cid, s(c.numero), "cf:" + cid])) continue;
    out.push({
      id: "cf:" + cid, tipo: "conteo_revision",
      titulo: "Conteo para revisar: " + (s(c.numero) || cid),
      cuerpo: (s(c.asignado_a) || "El equipo") + " envió el conteo a revisión.",
      link: "#/m/conteos/cf/" + encodeURIComponent(cid), ref_id: cid, leida: false, pendiente: true,
      fecha: s(c.enviado_at || c.updated_at || c.created_at), categoria: "otro",
    });
  }
  return out;
}

export async function notificarAdminsBandeja(ctx: Ctx, ses: { uid?: string; name?: string }, aviso: { tipo: string; titulo: string; cuerpo: string; link: string; ref_id: string }): Promise<void> {
  const { esAdmin } = await import("./permisos.ts");
  const users = (await todas(ctx, "usuarios")).concat(await todas(ctx, "app_usuarios"));
  const vistos = new Set<string>();
  const now = ctx.now.toISOString();
  const actor = s(ses.name) || s(ses.uid) || "sistema";
  for (const u of users) {
    if (!esAdmin(s(u.rol || u.role))) continue;
    if (u.bloqueado === true) continue;
    const uid = s(u.uid) || s(u.id);
    if (!uid || vistos.has(uid)) continue;
    vistos.add(uid);
    try {
      await ctx.db.write(actor, "beta_notificaciones", "insert", {}, {
        id: crypto.randomUUID(), usuario: uid, tipo: aviso.tipo,
        titulo: aviso.titulo, cuerpo: aviso.cuerpo, link: aviso.link, ref_id: aviso.ref_id, created_at: now,
      });
    } catch { /* sigue con el resto */ }
  }
}

/** Cierra las filas de beta_notificaciones ligadas a un pendiente ya resuelto. */
export async function cerrarAvisosDeRef(ctx: Ctx, actor: string, refId: string): Promise<number> {
  const ref = s(refId);
  if (!ref) return 0;
  const rows = await todas(ctx, "beta_notificaciones");
  const now = ctx.now.toISOString();
  let n = 0;
  for (const r of rows) {
    if (s(r.leida_at)) continue;
    if (s(r.ref_id) !== ref && s(r.id) !== ref && s(r.id) !== "sol:" + ref) continue;
    if (AVISOS_FYI.has(s(r.tipo))) continue;
    try {
      await ctx.db.write(actor, "beta_notificaciones", "update", { id: r.id }, { leida_at: now });
      n++;
    } catch { /* no frena la resolución */ }
  }
  return n;
}

/** Cierra solicitudes de ticket que ya están cancelados. No toca el ticket. */
export async function cerrarSolicitudesTicketInactivo(ctx: Ctx, actor: string, inactivos?: Set<string>): Promise<number> {
  const inact = inactivos || await cargarTicketsInactivos(ctx);
  if (!inact.size) return 0;
  const sols = await todas(ctx, "solicitudes_cambio");
  const now = ctx.now.toISOString();
  let n = 0;
  for (const r of sols) {
    if (s(r.tabla) !== "ticket_detalle" || s(r.estado) !== "pendiente" || r.prueba === true) continue;
    if (!inact.has(s(r.fila))) continue;
    try {
      await ctx.db.write(actor, "solicitudes_cambio", "update", { id: r.id }, {
        estado: "aprobado",
        resuelto_at: now,
        resuelto_por: actor,
        comentario: "auto: el ticket ya estaba cancelado o eliminado",
      });
      n++;
    } catch { /* no frena la lista */ }
  }
  return n;
}

const OCULTOS_PROP = new Set(["__antes", "__campos", "__payload", "_via", "_campos", "_cambios", "edicion_form", "form", "paqPick", "colQ", "facial_hecho", "servicios_adicionales", "diff", "propuesta", "lineas", "totales", "datos"]);

function normDato(v: unknown): string {
  return s(v).replace(/\s+/g, " ").trim().toLowerCase()
    .replace(/^(sí)$/i, "si").replace(/^(yes|true)$/i, "si").replace(/^(no|false)$/i, "no");
}

/** Extrae pares campo/después de una solicitud (sin claves internas). */
export function cambiosPropuestos(sol: Row): { clave: string; despues: string }[] {
  const prop = (sol.propuestos && typeof sol.propuestos === "object" ? sol.propuestos : {}) as Row;
  const out: { clave: string; despues: string }[] = [];
  const add = (clave: string, despues: unknown) => {
    if (!clave || OCULTOS_PROP.has(clave) || clave.charAt(0) === "_") return;
    if (despues == null || typeof despues === "object") return;
    out.push({ clave, despues: s(despues) });
  };
  if (Array.isArray(prop._cambios)) {
    for (const c of prop._cambios as Row[]) add(s(c.clave || c.campo || c.etiqueta), c.despues);
  }
  const P = (prop.propuesta && typeof prop.propuesta === "object" ? prop.propuesta : null) as Row | null;
  const after = (P && P.despues && typeof P.despues === "object" ? P.despues as Row : null);
  const datos = (prop.datos && typeof prop.datos === "object" ? prop.datos as Row : (after && after.datos && typeof after.datos === "object" ? after.datos as Row : null));
  if (datos) for (const k of Object.keys(datos)) add(k, datos[k]);
  if (after) {
    for (const k of Object.keys(after)) {
      if (k === "datos" || k === "lineas" || k === "totales" || k === "descuento") continue;
      add(k, after[k]);
    }
    const tot = after.totales && typeof after.totales === "object" ? after.totales as Row : null;
    if (tot && tot.total != null) add("total", tot.total);
  }
  for (const k of Object.keys(prop)) add(k, prop[k]);
  // unique by clave, last wins
  const seen = new Map<string, string>();
  for (const c of out) seen.set(c.clave, c.despues);
  return [...seen.entries()].map(([clave, despues]) => ({ clave, despues }));
}

function valorActual(actual: Row, clave: string): unknown {
  if (clave in actual) return actual[clave];
  const d = actual.datos && typeof actual.datos === "object" ? actual.datos as Row : null;
  if (d && clave in d) return d[clave];
  const aliases: Record<string, string[]> = {
    autorizaFotos: ["autoriza_fotos", "autoriza fotos"],
    autoriza_fotos: ["autorizaFotos"],
    retorno: ["fechaRetorno", "fecha_retorno"],
    total: ["estimado", "total"],
    vendido_por: ["vendidoPor"],
    nombres: ["nombre"],
    apellidos: ["apellido"],
    fecha_compra: ["fechaCompra"],
    cliente_codigo: ["clienteCodigo"],
    sesiones: ["total"],
  };
  for (const a of aliases[clave] || []) {
    if (a in actual) return actual[a];
    if (d && a in d) return d[a];
  }
  return undefined;
}

/** true solo si hay cambios comparables y TODOS ya están en el registro actual. Si no hay certeza, false. */
export function solicitudYaReflejada(sol: Row, actual: Row | null | undefined): boolean {
  if (!actual) return false;
  const cambios = cambiosPropuestos(sol);
  if (!cambios.length) return false;
  return cambios.every((c) => {
    const v = valorActual(actual, c.clave);
    if (v === undefined) return false;
    return normDato(v) === normDato(c.despues);
  });
}

async function actualDeSolicitud(ctx: Ctx, sol: Row): Promise<Row | null> {
  const tabla = s(sol.tabla), fila = s(sol.fila);
  if (!fila) return null;
  if (tabla === "cliente_beta") {
    const rows = await todas(ctx, "beta_clientes");
    const hit = rows.find((r) => s(r.key) === fila || s(r.clave) === fila || s(r.id) === fila || s(r.cedula) === fila.replace(/^c:/, ""));
    return hit || null;
  }
  if (tabla === "paquete_beta") {
    const paqs = await todas(ctx, "paquetes");
    const hit = paqs.find((r) => String(r.id) === fila || String(r.sheet_row) === fila || s(r.codigo) === fila || s(r.beta_codigo) === fila);
    if (!hit) return null;
    const ajs = await todas(ctx, "beta_paquete_ajustes");
    const aj = ajs.find((a) => String(a.paquete_id) === String(hit.id)) || null;
    const { vistaPaquete } = await import("./paquetes_beta.ts");
    const v = vistaPaquete(hit, aj);
    if (v.borrado || hit.borrado_at) return null;
    return v as unknown as Row;
  }
    if (tabla === "ticket_detalle") {
    const cabs = await todas(ctx, "beta_tickets");
    const cab = cabs.find((r) => s(r.clave) === fila || s(r.so_num) === fila);
    if (cab) {
      const d = (cab.datos && typeof cab.datos === "object" ? cab.datos as Row : {});
      const tot = d.totales && typeof d.totales === "object" ? d.totales as Row : {};
      return { ...d, datos: d, total: tot.total ?? d.total ?? cab.estimado, clave: s(cab.clave) };
    }
    // Solo esa fila (antes bajaba la tabla tickets entera por cada solicitud pendiente).
    const tks = (await consultar(ctx.db, "tickets", { filtros: [{ col: "so_num", op: "eq", val: fila }], limite: 5 }).catch(() => ({ rows: [] as Row[] }))).rows;
    const tk = tks.find((r) => s(r.clave) === fila || s(r.so_num) === fila);
    return tk || null;
  }
  return null;
}

/** Cierra solicitudes pendientes cuyo cambio ya está aplicado. No toca el ticket ni la ficha. */
export async function cerrarSolicitudesYaAplicadas(ctx: Ctx, actor: string): Promise<number> {
  const sols = await todas(ctx, "solicitudes_cambio");
  const now = ctx.now.toISOString();
  let n = 0;
  for (const r of sols) {
    if (s(r.estado) !== "pendiente" || r.prueba === true) continue;
    if (s(r.tabla) !== "cliente_beta" && s(r.tabla) !== "ticket_detalle" && s(r.tabla) !== "paquete_beta") continue;
    let actual: Row | null = null;
    try { actual = await actualDeSolicitud(ctx, r); } catch { actual = null; }
    if (!solicitudYaReflejada(r, actual)) continue;
    try {
      await ctx.db.write(actor, "solicitudes_cambio", "update", { id: r.id }, {
        estado: "aprobado",
        resuelto_at: now,
        resuelto_por: actor,
        comentario: "auto: el cambio ya estaba aplicado",
      });
      await cerrarAvisosDeRef(ctx, actor, s(r.id));
      n++;
    } catch { /* no frena la lista */ }
  }
  return n;
}

/** Marca leídas las notificaciones cuya condición ya no aplica. No borra tickets. */
export async function resolverAvisosObsoletos(ctx: Ctx, actor: string): Promise<number> {
  try { await cerrarSolicitudesTicketInactivo(ctx, actor); } catch { /* sigue con los avisos */ }
  try { await cerrarSolicitudesYaAplicadas(ctx, actor); } catch { /* sigue con los avisos */ }
  const rows = await todas(ctx, "beta_notificaciones");
  if (!rows.length) return 0;
  const data = await cargarDatosAvisos(ctx);
  const now = ctx.now.toISOString();
  let n = 0;
  for (const r of rows) {
    if (s(r.leida_at)) continue;
    if (avisoSigueVigente(r, data)) continue;
    try {
      await ctx.db.write(actor, "beta_notificaciones", "update", { id: r.id }, { leida_at: now });
      n++;
    } catch { /* no frena la lista */ }
  }
  return n;
}

/** Cierra solicitudes pendientes de un registro (p. ej. paquete_beta o ticket_detalle) cuando un admin lo edita o elimina directo. */
export async function cerrarSolicitudesDeRegistro(
  ctx: Ctx,
  actor: string,
  tabla: string,
  fila: string,
  comentario = "auto: editado directamente por admin",
): Promise<number> {
  const f = s(fila).trim();
  if (!tabla || !f) return 0;
  const sols = await todas(ctx, "solicitudes_cambio");
  const now = ctx.now.toISOString();
  let n = 0;
  for (const r of sols) {
    if (s(r.estado) !== "pendiente" || r.prueba === true) continue;
    if (s(r.tabla) !== tabla || s(r.fila).trim() !== f) continue;
    try {
      await ctx.db.write(actor, "solicitudes_cambio", "update", { id: r.id }, {
        estado: "aprobado",
        resuelto_at: now,
        resuelto_por: actor,
        comentario,
      });
      await cerrarAvisosDeRef(ctx, actor, s(r.id));
      n++;
    } catch { /* no frena el guardado */ }
  }
  return n;
}
