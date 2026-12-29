// DEV-165: cada uso de paquete del día corresponde a un solo ticket de la misma clienta y del mismo día.
// Tiene prioridad el ticket que contiene la línea de canje de ese paquete. Si ninguno la tiene,
// el aviso queda en un solo ticket (el que marcó el uso, o el primero que pueda mostrarlo).
import { addDays, cedulasCompatibles, n, normCedula, normNombre, s, type Row } from "./domain.ts";
import type { Db } from "./db.ts";
import { consultar, type Filtro } from "./query.ts";
import { claveDe } from "./ticket_beta.ts";
import { leerSerie } from "./series.ts";
import { alertaCanje, esLineaCanje } from "./canje_linea.ts";
import { sesionPaquete } from "./sin_cobro.ts";

const diaDe = (v: unknown) => s(v).replace(" ", "T").slice(0, 10);
const clave = (t: Row) => claveDe(t, leerSerie(t, "so_num"));
const obj = (v: unknown): Row => v && typeof v === "object" ? v as Row : {};
const refs = (t: Row) => [clave(t), s(t.so_num), s(t.beta_num), s(t.clave)].filter(Boolean);
const mismoTicket = (a: Row, b: Row) =>
  a.id != null && b.id != null && s(a.id) !== "" && s(b.id) !== "" ? s(a.id) === s(b.id) : clave(a) === clave(b);

export interface CanjesDia {
  tickets: Row[];
  cabs: Map<string, Row>;
  lineas: Map<string, Row[]>;
  cancelados: Set<string>;
}
export const faltaCanje = (a: string[]) => a.some((x) => x.startsWith("Uso de paquete sin línea de canje"));

function trozos<T>(a: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < a.length; i += size) out.push(a.slice(i, i + size));
  return out;
}

/** Lee solo los días necesarios, sin depender de la búsqueda, los filtros ni la página de la lista. */
export async function cargarCanjesDia(db: Db, dias: string[], previo?: { cabs?: Map<string, Row>; cancelados?: Row[]; anulados?: Set<number> }): Promise<CanjesDia> {
  const ds = [...new Set(dias)].filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  const buscados = new Set(ds);
  const rangos: { desde: string; hasta: string }[] = [];
  for (const d of ds) {
    const ult = rangos[rangos.length - 1];
    if (ult && d <= addDays(ult.hasta, 3)) ult.hasta = d;
    else rangos.push({ desde: d, hasta: d });
  }
  const tickets: Row[] = [];
  const cancelados = new Set<string>();
  for (const c of previo?.cancelados || []) if (c.revertido !== true) cancelados.add(s(c.ticket_id));
  for (const id of previo?.anulados || []) cancelados.add(s(id));
  const anuladosCompletos = !!previo?.anulados && !!previo?.cancelados;

  for (const grupo of trozos(rangos, 6)) {
    await Promise.all(grupo.map(async (r) => {
      const F: Filtro[] = [
        { col: "borrado_at", op: "is_null" },
        { col: "timestamp", op: "gte", val: r.desde + "T00:00:00" },
        { col: "timestamp", op: "lt", val: addDays(r.hasta, 1) + "T00:00:00" },
      ];
      const [q, anul] = await Promise.all([
        consultar(db, "tickets", { cols: ["id", "sheet_row", "timestamp", "so_num", "beta_num", "nombre", "apellido", "id_3", "paquete", "facial_hecho", "gift_card", "borrado_at"], filtros: F }),
        anuladosCompletos ? Promise.resolve({ rows: [] as Row[] }) :
          consultar(db, "tickets", { cols: ["id"], filtros: [...F, { op: "or", de: [{ col: "orig->>anulado", op: "eq", val: "true" }, { col: "orig->>cancelado", op: "eq", val: "true" }] }] }),
      ]);
      tickets.push(...q.rows.filter((t) => buscados.has(diaDe(t.timestamp))));
      for (const a of anul.rows) cancelados.add(s(a.id));
    }));
  }

  const cabs = previo?.cabs || new Map<string, Row>();
  const lineas = new Map<string, Row[]>();
  const claves = [...new Set(tickets.map(clave).filter(Boolean))];
  for (const grupo of trozos(claves, 150)) {
    const [ls, cs] = await Promise.all([
      consultar(db, "beta_ticket_lineas", { cols: ["ticket_clave", "tipo", "sku", "nombre", "cantidad", "precio_unit", "total_linea"], filtros: [{ col: "ticket_clave", op: "in", val: grupo }] }),
      previo?.cabs ? Promise.resolve({ rows: [] as Row[] }) :
        consultar(db, "beta_tickets", { cols: ["clave", "lineas_beta", "datos"], filtros: [{ col: "clave", op: "in", val: grupo }] }),
    ]);
    for (const c of cs.rows) cabs.set(s(c.clave), c);
    for (const l of ls.rows) {
      const k = s(l.ticket_clave);
      const a = lineas.get(k) || [];
      a.push(l); lineas.set(k, a);
    }
  }
  if (!previo?.cancelados && tickets.length) {
    for (const grupo of trozos(tickets.map((t) => n(t.id)).filter(Boolean), 150)) {
      const cs = await consultar(db, "beta_ticket_cancelados", { cols: ["ticket_id", "revertido"], filtros: [{ col: "ticket_id", op: "in", val: grupo }] });
      for (const c of cs.rows) if (c.revertido !== true) cancelados.add(s(c.ticket_id));
    }
  }
  return { tickets, cabs, lineas, cancelados };
}

function identidad(t: Row, ctx: CanjesDia): { ced: string; nom: string } {
  const d = obj(ctx.cabs.get(clave(t))?.datos);
  return {
    ced: s(d.cedula || t.id_3 || t.cedula),
    nom: normNombre((s(d.nombre || t.nombre) + " " + s(d.apellido || t.apellido)).trim()).replace(/z/g, "s"),
  };
}
function mismaClienta(a: Row, b: Row, ctx: CanjesDia): boolean {
  const x = identidad(a, ctx), y = identidad(b, ctx);
  const cx = normCedula(x.ced), cy = normCedula(y.ced);
  if (cx && cy && (cx === cy || cedulasCompatibles(x.ced, y.ced))) return true;
  return !!x.nom && x.nom === y.nom && (!cx || !cy);
}
const inactivo = (t: Row, ctx: CanjesDia) =>
  !!t.borrado_at || ctx.cancelados.has(s(t.id)) || obj(t.orig).anulado === true || obj(t.orig).cancelado === true;

export interface AsignacionCanje {
  paquete: Row;
  uso: Row;
  ticket: Row;
  conLinea: boolean;
}

/** Reparte los usos del día entre los tickets. Cada línea de canje cubre una sesión (o las que indique su cantidad). */
export function atribuirCanjes(t: Row, paqs: Row[], ctx: CanjesDia, lineasActuales?: Row[]): AsignacionCanje[] | null {
  const dia = diaDe(t.timestamp);
  const grupo = ctx.tickets.filter((o) => !o.borrado_at && diaDe(o.timestamp) === dia && (mismoTicket(o, t) || mismaClienta(t, o, ctx)));
  const pos = grupo.findIndex((o) => mismoTicket(o, t));
  if (pos >= 0) grupo[pos] = { ...grupo[pos], ...t };
  else grupo.push(t);
  if (grupo.length < 2) return null;

  const activos = grupo.filter((o) => !inactivo(o, ctx));
  if (!activos.length) return null;
  activos.sort((a, b) => s(a.timestamp).localeCompare(s(b.timestamp)) || n(a.id) - n(b.id) || clave(a).localeCompare(clave(b)));

  const lineasDe = (o: Row): Row[] => mismoTicket(o, t) && lineasActuales ? lineasActuales : (ctx.lineas.get(clave(o)) || []);
  const usos: { p: Row; u: Row; ligados: string[] }[] = [];
  for (const p of paqs) for (const u of (Array.isArray(p.usos) ? p.usos as Row[] : [])) {
    if (u.usado && diaDe(u.fecha) === dia) {
      const ligados = Array.isArray(u.tickets) ? (u.tickets as unknown[]).map(s).filter(Boolean) : s(u.ticket) ? [s(u.ticket)] : [];
      usos.push({ p, u, ligados });
    }
  }
  if (!usos.length) return null;

  const ligado = (o: Row, x: typeof usos[number]) => x.ligados.some((k) => refs(o).includes(k));
  const declara = (o: Row, x: typeof usos[number]) => {
    const ses = sesionPaquete(o);
    return !!ses && (!ses.n || ses.n === n(x.u.slot)) && (!ses.total || !n(x.p.total) || ses.total === n(x.p.total));
  };
  interface Linea { t: Row; l: Row; quedan: number }
  const lineas: Linea[] = [];
  for (const o of activos) for (const l of lineasDe(o)) {
    if (!esLineaCanje(l)) continue;
    const soloGc = /^\s*SI\b/i.test(s(o.gift_card)) && !sesionPaquete(o) && !/canje paquete/i.test(s(l.nombre));
    if (soloGc && !usos.some((x) => ligado(o, x))) continue;
    lineas.push({ t: o, l, quedan: Math.max(1, n(l.cantidad || 1)) });
  }

  const pares: { ui: number; li: number; score: number }[] = [];
  usos.forEach((x, ui) => lineas.forEach((y, li) => {
    const nombre = s(y.l.nombre);
    const codigos = [s(x.p.codigo), ...(Array.isArray(x.p.codigos) ? (x.p.codigos as unknown[]).map(s) : [])].filter(Boolean).map((c) => c.toUpperCase());
    const marcado = /canje\s+paquete\s+((?:TEST-)?(?:PACK|PQ)-\d+)/i.exec(nombre);
    if (marcado && !codigos.includes(marcado[1].toUpperCase())) return;
    const sesLinea = /sesi[oó]n\s+(\d+)\s*\/\s*(\d+)/i.exec(nombre);
    const sesN = sesLinea ? n(sesLinea[1]) : 0;
    let score = 10;
    if (marcado) score += 100;
    if (ligado(y.t, x)) score += 60;
    if (declara(y.t, x)) score += 20;
    if (sesN) score += sesN === n(x.u.slot) ? 15 : -30;
    pares.push({ ui, li, score });
  }));
  pares.sort((a, b) => b.score - a.score || a.ui - b.ui || a.li - b.li);
  const asignados = new Map<number, Row>();
  for (const p of pares) {
    if (asignados.has(p.ui)) continue;
    const l = lineas[p.li];
    if (l.quedan <= 0) continue;
    l.quedan--;
    asignados.set(p.ui, l.t);
  }

  const visible = (o: Row) => mismoTicket(o, t) || (ctx.cabs.get(clave(o))?.lineas_beta === true && (ctx.lineas.get(clave(o)) || []).length > 0);
  return usos.map((x, ui) => {
    const con = asignados.get(ui);
    if (con) return { paquete: x.p, uso: x.u, ticket: con, conLinea: true };
    // El aviso tiene que verse: se elige entre los tickets que muestran avisos y no tienen ya su propio canje.
    const sinLinea = activos.filter((o) => visible(o) && !lineasDe(o).some(esLineaCanje));
    const visibles = activos.filter(visible);
    const candidatos = sinLinea.length ? sinLinea : visibles.length ? visibles : activos;
    const elegido = candidatos.find((o) => ligado(o, x))
      || candidatos.find((o) => declara(o, x))
      || candidatos.find((o) => !!sesionPaquete(o))
      || candidatos[0];
    return { paquete: x.p, uso: x.u, ticket: elegido, conLinea: false };
  });
}

/** Avisos del ticket teniendo en cuenta los demás tickets de la clienta ese mismo día. */
export function alertaCanjeDelDia(t: Row, lineas: Row[], paqs: Row[], gcCanje: boolean, ctx: CanjesDia | null): string[] {
  const original = alertaCanje(t, lineas, paqs, gcCanje);
  if (!ctx || !faltaCanje(original)) return original;
  const atrib = atribuirCanjes(t, paqs, ctx, lineas);
  if (!atrib) return original;
  const salida: string[] = [];
  for (const a of atrib) {
    if (a.conLinea || !mismoTicket(a.ticket, t)) continue;
    const aviso = "Uso de paquete sin línea de canje en $0" + (s(a.paquete.codigo) ? " (" + s(a.paquete.codigo) + ")" : "");
    if (!salida.includes(aviso)) salida.push(aviso);
  }
  return [...original.filter((x) => !x.startsWith("Uso de paquete sin línea de canje")), ...salida];
}

/** No propone ni agrega en otro ticket un canje que ya está registrado en un ticket de la misma clienta ese día. */
export function canjeYaEnOtroTicket(t: Row, paqs: Row[], ctx: CanjesDia): boolean {
  const atrib = atribuirCanjes(t, paqs, ctx, []);
  if (!atrib) return false;
  const dia = diaDe(t.timestamp);
  // Queda al menos un uso pendiente que puede corresponder a este ticket.
  return !atrib.some((a) => {
    if (a.conLinea) return false;
    const ligados = Array.isArray(a.uso.tickets) ? (a.uso.tickets as unknown[]).map(s).filter(Boolean) : [];
    const otros = ctx.tickets.filter((o) => !mismoTicket(o, t) && !inactivo(o, ctx) && diaDe(o.timestamp) === dia && mismaClienta(t, o, ctx));
    return !ligados.some((k) => otros.some((o) => refs(o).includes(k)));
  });
}
