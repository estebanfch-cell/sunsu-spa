// ➕ Clientes › «+ Nuevo cliente» (Emilia 21/12/2026): el equipo crea una clienta desde Clientes, sin esperar el
// formulario. Antes de crear se buscan posibles duplicadas: misma cédula → nunca se duplica; mismo nombre,
// celular o correo → aviso con la ficha existente (abrirla o «Crear de todos modos»). La ficha nueva es una fila de
// clientas_registro (igual que registro.html / la app), así aparece al instante en cl_list; correo, notas y datos
// extra van a su ficha beta_clientes. También lo usa registro_publico para no crear otra ficha de alguien que ya
// está (p. ej. fichas antiguas con cédula de relleno «xxxxxN»).
import { extend } from "./handlers.ts";
import type { Ctx, Ses } from "./lib.ts";
import { actorOf, logAccion, nextSheet } from "./lib.ts";
import { acceso, esVisor, matrizDe } from "./permisos.ts";
import { cedulaVer, detectarIdentificacion, ecuadorParts, normCedula, normNombre, s, telefonoEc, type Row } from "./domain.ts";
import { clientesResumen, codigoCliente } from "./ventas.ts";
import { canonDeClave, cargarAlias } from "./clientes_alias.ts";
import { lite, overlays, verPrivados } from "./clientes_beta_api.ts";

async function todas(ctx: Ctx, t: string): Promise<Row[]> { try { return await ctx.db.all(t); } catch { return []; } }

/** Celular comparable: solo dígitos, sin 593 ni ceros delante; se comparan los últimos 9. */
export function telClave(v: unknown): string {
  const d = telefonoEc(v).replace(/\D/g, "").replace(/^593/, "").replace(/^0+/, "");
  return d.length >= 7 ? d.slice(-9) : "";
}
export const mailClave = (v: unknown) => s(v).trim().toLowerCase();
/** Nombre comparable: sin tildes, minúsculas, solo letras/números, palabras ordenadas (no importa el orden). */
export function nombreClave(v: unknown): string {
  return normNombre(v).replace(/[^a-z0-9ñ ]+/g, " ").split(/\s+/).filter(Boolean).sort().join(" ");
}
const tokens = (v: unknown) => new Set(nombreClave(v).split(" ").filter(Boolean));
/** Mismo nombre, o uno contenido en el otro con al menos 2 palabras iguales («Joselin Baez» ⊂ «Joselin Gabriela Báez Torres»). */
export function nombreCompatible(a: unknown, b: unknown): boolean {
  const A = tokens(a), B = tokens(b);
  if (!A.size || !B.size) return false;
  const comunes = [...A].filter((t) => B.has(t)).length;
  return comunes === A.size || comunes === B.size ? comunes >= Math.min(2, Math.min(A.size, B.size)) : false;
}
const esRelleno = (ced: unknown) => /^x{3,}\d*$/i.test(s(ced).trim().replace(/\.0+$/, ""));

export interface ClienteConocido { key: string; codigo: string; nombre: string; cedula: string; telefono: string; email: string; visitas: number }

/** Todas las clientas que hoy existen (las mismas de cl_list, incluidas las unidas) con su celular y correo. */
export async function clientesConocidos(ctx: Ctx): Promise<ClienteConocido[]> {
  try { await cargarAlias(ctx.db); } catch { /* sin alias */ }
  const ses = { rol: "admin", name: "sistema", short: "sistema", uid: "sistema", priv: {} } as unknown as Parameters<typeof lite>[0];
  const [res, ov, regs, beta] = await Promise.all([clientesResumen(ctx.db, lite(ses), true, true), overlays(ctx), todas(ctx, "clientas_registro"), todas(ctx, "beta_clientes")]);
  const telReg = new Map<string, string>(), mailReg = new Map<string, string>();
  for (const r of regs) {
    if (r.borrado_at) continue;
    const k = canonDeClave("c:" + normCedula(r.cedula)) ;
    const keys = normCedula(r.cedula) ? [k] : ["n:" + normNombre((s(r.nombre) + " " + s(r.apellido)).trim())];
    for (const kk of keys) {
      if (s(r.telefono).trim() && !telReg.has(kk)) telReg.set(kk, s(r.telefono));
      const o = r.orig && typeof r.orig === "object" ? (r.orig as Row) : {};
      const em = s(o.email || o.EMAIL || o.correo);
      if (em && !mailReg.has(kk)) mailReg.set(kk, em);
    }
  }
  const telBeta = new Map<string, string>(), mailBeta = new Map<string, string>();
  for (const b of beta) {
    const k = canonDeClave(s(b.key)), d = (b.datos && typeof b.datos === "object" ? b.datos : {}) as Row;
    const t = s(d.telefono || b.telefono); if (t && !telBeta.has(k)) telBeta.set(k, t);
    const m = s(d.email); if (m && !mailBeta.has(k)) mailBeta.set(k, m);
  }
  const out: ClienteConocido[] = [];
  for (const c of (res.clientes || []) as Row[]) {
    const k = s(c.key), o = ov.get(k);
    if (o?.borrado === true) continue;
    const d = (o?.datos || {}) as Row;
    const nombres = d.nombres != null ? s(d.nombres) : s(c.nombres), apellido = d.apellido != null ? s(d.apellido) : s(c.apellido);
    out.push({
      key: k, codigo: s(o?.codigo) || s(c.codigo), nombre: (nombres + " " + apellido).trim() || s(c.nombre),
      cedula: s(d.cedula ?? c.cedula), telefono: s(d.telefono) || telBeta.get(k) || s(c.telefono) || telReg.get(k) || "",
      email: s(d.email) || mailBeta.get(k) || mailReg.get(k) || "", visitas: Number(c.visitas) || 0,
    });
  }
  return out;
}

export interface Busqueda { cedula?: string; nombre: string; telefono?: string; email?: string }
export interface Coincidencia extends ClienteConocido { motivos: string[] }

/** Coincidencias con clientas existentes. cedula = misma cédula normalizada (bloquea). */
export function buscarCoincidencias(todos: ClienteConocido[], b: Busqueda): { cedula: Coincidencia[]; posibles: Coincidencia[] } {
  const ced = normCedula(b.cedula), tel = telClave(b.telefono), mail = mailClave(b.email), nom = nombreClave(b.nombre);
  const porCedula: Coincidencia[] = [], posibles: Coincidencia[] = [];
  for (const c of todos) {
    if (ced && (normCedula(c.cedula) === ced || c.key === "c:" + ced)) { porCedula.push({ ...c, motivos: ["misma cédula"] }); continue; }
    const motivos: string[] = [];
    if (nom && nombreClave(c.nombre) === nom) motivos.push("mismo nombre");
    if (tel && telClave(c.telefono) === tel) motivos.push("mismo celular");
    if (mail && mailClave(c.email) === mail) motivos.push("mismo correo");
    if (motivos.length) posibles.push({ ...c, motivos });
  }
  const peso = (x: Coincidencia) => x.motivos.length * 10 + (x.motivos.includes("mismo nombre") ? 5 : 0);
  posibles.sort((x, y) => peso(y) - peso(x) || x.nombre.localeCompare(y.nombre));
  return { cedula: porCedula, posibles: posibles.slice(0, 8) };
}

const vista = (c: Coincidencia, conContacto: boolean) => ({
  key: c.key, codigo: c.codigo, nombre: c.nombre, cedula: cedulaVer(c.cedula), motivos: c.motivos,
  ...(conContacto ? { telefono: c.telefono ? telefonoEc(c.telefono) : "", email: c.email } : {}),
});

/** Código C- libre: el de la fila nueva, o el siguiente si ese código ya lo usa otra ficha (beta_clientes.codigo). */
async function codigoLibre(ctx: Ctx, sheet_row: number, regs: Row[], beta: Row[]): Promise<{ sheet_row: number; codigo: string }> {
  const usados = new Set<string>();
  for (const r of regs) { const c = codigoCliente(r); if (c) usados.add(c); }
  for (const b of beta) if (s(b.codigo)) usados.add(s(b.codigo).toUpperCase());
  let sr = sheet_row;
  for (let i = 0; i < 10000; i++, sr++) {
    const cod = codigoCliente({ sheet_row: sr });
    if (!usados.has(cod)) return { sheet_row: sr, codigo: cod };
  }
  return { sheet_row: sr, codigo: codigoCliente({ sheet_row: sr }) };
}

async function puedeCrear(ctx: Ctx, ses: Ses): Promise<string | null> {
  if (esVisor(ses.rol)) return "Esta cuenta solo puede consultar clientas";
  if (acceso(ses.rol, "clientes", await matrizDe(ctx.db)) === "no") return "No tienes acceso a Clientes";
  return null;
}

extend("cl_crear", "any", async (p, ctx, ses) => {
  const no = await puedeCrear(ctx, ses);
  if (no) return { error: no };
  let nombres = s(p.nombres ?? p.nombre).trim().replace(/\s+/g, " ");
  let apellido = s(p.apellido ?? p.apellidos).trim().replace(/\s+/g, " ");
  if (!apellido && nombres.includes(" ")) { const w = nombres.split(" "); if (w.length >= 3) { apellido = w.slice(-2).join(" "); nombres = w.slice(0, -2).join(" "); } else { apellido = w[1]; nombres = w[0]; } }
  if (!nombres) return { error: "Escribe el nombre" };
  if (!apellido) return { error: "Escribe el apellido" };
  const nombre = (nombres + " " + apellido).trim();
  let ced = "", tipoId = "";
  const cedRaw = s(p.cedula).trim();
  if (cedRaw) {
    const det = detectarIdentificacion(cedRaw, p.tipoIdentificacion || p.tipo_identificacion || (/[a-z]/i.test(cedRaw) ? "pasaporte" : "cedula"));
    if (det.error) return { error: det.error, ...(det.sugerencia ? { sugerencia: det.sugerencia } : {}) };
    ced = normCedula(det.valor) || s(det.valor);
    tipoId = s(det.tipo);
  }
  const telefono = s(p.telefono).trim();
  if (telefono && telefono.replace(/\D/g, "").length < 7) return { error: "El teléfono no parece válido" };
  const email = mailClave(p.email);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: "Email inválido" };
  const nacimiento = s(p.fecha_nacimiento ?? p.nacimiento).trim();
  if (nacimiento && !/^\d{4}-\d{2}-\d{2}$/.test(nacimiento)) return { error: "Fecha de nacimiento: usa AAAA-MM-DD" };
  const notas = s(p.notas).trim().slice(0, 500);
  const forzar = p.forzar === true || p.forzar === "true";

  const conocidos = await clientesConocidos(ctx);
  const coin = buscarCoincidencias(conocidos, { cedula: ced, nombre, telefono, email });
  const verContacto = verPrivados(ses, await matrizDe(ctx.db));
  if (coin.cedula.length) {
    const c = coin.cedula[0];
    return { ok: false, duplicadoCedula: true, error: `Ya existe una clienta con esa cédula: ${c.nombre}${c.codigo ? " (" + c.codigo + ")" : ""}`, existente: vista(c, verContacto) };
  }
  if (coin.posibles.length && !forzar) {
    return { ok: false, posibleDuplicado: true, coincidencias: coin.posibles.map((c) => vista(c, verContacto)),
      mensaje: "Puede que esta clienta ya esté registrada. Revisa las coincidencias antes de crear otra ficha." };
  }

  const [regs, beta] = await Promise.all([todas(ctx, "clientas_registro"), todas(ctx, "beta_clientes")]);
  const libre = await codigoLibre(ctx, await nextSheet(ctx.db, "clientas_registro"), regs, beta);
  const ec = ecuadorParts(ctx.now);
  const key = ced ? canonDeClave("c:" + ced) : "n:" + normNombre(nombre);
  if (!ced && conocidos.some((c) => c.key === key) && !forzar) {
    return { ok: false, posibleDuplicado: true, coincidencias: conocidos.filter((c) => c.key === key).map((c) => vista({ ...c, motivos: ["mismo nombre"] }, verContacto)) };
  }
  const saved = await ctx.db.write(actorOf(ses), "clientas_registro", "insert", {}, {
    sheet_row: libre.sheet_row, timestamp: ec.isoWall, cedula: ced, nombre: nombres, apellido, telefono: telefono || null,
    fecha_de_nacimiento: nacimiento || null,
    orig: { cedula: ced, nombre: nombres, fuente: "cl_crear", ...(email ? { email } : {}), ...(tipoId ? { tipo_identificacion: tipoId } : {}), creado_por: ses.name },
  });
  const codigo = codigoCliente(saved && saved.sheet_row != null ? saved : { sheet_row: libre.sheet_row }) || libre.codigo;
  // Correo, notas y código reservado → ficha (beta_clientes).
  const datos: Row = { nombres, apellido, ...(ced ? { cedula: ced } : {}), ...(telefono ? { telefono } : {}), ...(email ? { email } : {}), ...(nacimiento ? { nacimiento } : {}), ...(notas ? { notas } : {}) };
  const ahora = ctx.now.toISOString();
  const previa = beta.find((b) => s(b.key) === key);
  const hist = { fecha: ahora, por: ses.name, accion: "creada desde Clientes" + (forzar && coin.posibles.length ? " (confirmado aunque había coincidencias)" : "") };
  const filaBeta: Row = { datos: { ...((previa?.datos as Row) || {}), ...datos }, historial: [...(Array.isArray(previa?.historial) ? previa!.historial as Row[] : []), hist], actualizado_por: ses.name, updated_at: ahora };
  try {
    if (previa) await ctx.db.write(actorOf(ses), "beta_clientes", "update", { key }, filaBeta);
    else await ctx.db.write(actorOf(ses), "beta_clientes", "insert", {}, { key, ...filaBeta, nombre, cedula: ced || null, telefono: telefono || null, origen: "cl_crear", created_at: ahora, borrado: false });
  } catch { /* la ficha ya existe en el registro; los extras se pueden completar después */ }
  await logAccion(ctx.db, actorOf(ses), "CLIENTA CREAR", `${codigo} · ${nombre}${ced ? " · " + ced : " · sin cédula"} · ${key}${forzar && coin.posibles.length ? " · forzado con " + coin.posibles.length + " coincidencia(s)" : ""}`).catch(() => null);
  return { ok: true, clave: key, key, codigo, cliente: { key, codigo, nombre, nombres, apellido, cedula: cedulaVer(ced), telefono, email } };
});

/**
 * registro_publico: si la cédula es nueva pero ya hay una ficha de la MISMA persona (nombre compatible) con el mismo
 * celular o correo —típico de las fichas antiguas con cédula «xxxxxN»—, no se crea otra ficha.
 *  • Si esa ficha tiene cédula de relleno y todavía no llenó el formulario, se completa esa misma fila con sus datos
 *    y su cédula real (conserva su código).
 *  • Si no, se responde «ya registrada» y recepción lo revisa en Clientes › Duplicados.
 * Familiares que solo comparten celular pero tienen otro nombre NO coinciden.
 */
export async function registroExistentePorContacto(ctx: Ctx, d: { nombre: string; telefono: string; email: string }): Promise<{ fila: Row; cliente: ClienteConocido } | null> {
  if (!telClave(d.telefono) && !mailClave(d.email)) return null;
  const conocidos = await clientesConocidos(ctx);
  const tel = telClave(d.telefono), mail = mailClave(d.email);
  const cand = conocidos.filter((c) => nombreCompatible(d.nombre, c.nombre) && ((tel && telClave(c.telefono) === tel) || (mail && mailClave(c.email) === mail)));
  if (cand.length !== 1) return null;
  const c = cand[0];
  const regs = await todas(ctx, "clientas_registro");
  const fila = regs.find((r) => !r.borrado_at && (normCedula(r.cedula) ? canonDeClave("c:" + normCedula(r.cedula)) === c.key : "n:" + normNombre((s(r.nombre) + " " + s(r.apellido)).trim()) === c.key));
  return fila ? { fila, cliente: c } : null;
}
export const cedulaDeRelleno = esRelleno;
