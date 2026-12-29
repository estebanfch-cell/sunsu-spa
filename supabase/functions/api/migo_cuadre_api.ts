// Import de facturas Migo (solo lectura), cruce horario, marcas rojo/amarillo y borradores
// «Pendiente de aprobar» cuando la factura llega antes que el ticket. Nunca emite ni anula facturas.
import { extend, crearTicket } from "./handlers.ts";
import { ADMIN, ecuadorParts, n, s, skuCode, type Row } from "./domain.ts";
import { actorOf, guardarArchivo, logAccion, type Ctx, type Ses } from "./lib.ts";
import { claveDe } from "./ticket_beta.ts";
import { leerSerie } from "./series.ts";
import { consultar, type Filtro } from "./query.ts";
import { esAdmin } from "./permisos.ts";
import {
  abiertoSinTicket, asigDe, asignarBorradoresAbiertos, cosmDeCita,
  listoBorrador, puedeGestionarBorradores, puedeVerBorrador as puedeVerBorradorAsig, sinAsignarDelDia,
} from "./borradores_asig.ts";
import {
  borradorSePuedeVincular, clavesDeBorrador, cruzar, exentoCuadre, estadoBorrador, facSeq, facturaNorm, cobradoEnSistema, facturaSinCobro, flagsDeseadas, formaAComp, formaDeTicket, FALTA_CUADRE_DESDE,
  mensajeNoVincula,
  candidatosParaFactura, ticketClaveValida, facturasSinTicket, fechaGye, idFlag, NUNCA_TICKET_ID, ofertaBorrador, parseFacturaVivo, splitCliente,
  type CandidatoBorrador,
  type CambioSku, type FacturaVivo, type FlagDeseada, type LinkCuadre,
} from "./migo_cuadre.ts";
import { compararFacturaYTickets } from "./migo_lineas.ts";
import { difPorSku } from "./cuadre_sku.ts";
import { mapaAliases, type AliasMap } from "./inventario_modelo.ts";
import { asegurarPaquetesVenta } from "./paquete_venta.ts";
import { canjeDuplicadoPorFactura, lineaCanjeFaltante } from "./canje_linea.ts";
import { aDiferenciaMejora } from "./canje_beta.ts";
import { paquetesDe } from "./ventas.ts";
import { normCedula, normNombre } from "./domain.ts";
import { catalogoBorradores, lineasBorradorDeFactura, lineasTicketDeBorrador, type LineaBorrador } from "./borrador_lineas.ts";
import { contactoDeFactura } from "./clientes_contacto.ts";
import { rellenarContactosDeFuentes } from "./clientes_contacto_api.ts";

async function todas(ctx: Ctx, t: string): Promise<Row[]> { try { return await ctx.db.all(t); } catch { return []; } }
function fechasDias(ymd: string, d: number): string {
  const t0 = new Date(s(ymd).slice(0, 10) + "T12:00:00Z"); t0.setUTCDate(t0.getUTCDate() + d); return t0.toISOString().slice(0, 10);
}
async function logSafe(ctx: Ctx, actor: string, accion: string, detalle: string): Promise<void> {
  try { await logAccion(ctx.db, actor, accion, detalle); } catch { /* tests o log no listo */ }
}

function pubBorrador(b0: Row, vivo?: FacturaVivo | null, tickets?: Row[], catalogo?: Row[]): Row {
  const lineasVivo = vivo && Array.isArray(vivo.lineas) ? vivo.lineas as Row[] : [];
  const lineas0 = Array.isArray(b0.lineas) ? b0.lineas as Row[] : [];
  // TK96: la factura viva manda (si está cargada); el borrador es su copia.
  const lineas = lineasVivo.length ? lineasVivo : lineas0;
  const avisos = tickets && tickets.length ? compararFacturaYTickets(lineas, tickets).map((a) => a.texto) : [];
  const descCab = n(vivo?.descuento ?? b0.descuento);
  const armado = catalogo ? lineasBorradorDeFactura(lineas, catalogo, { descuento: descCab, lineas }) : null;
  const hayDesc = !!(armado && ((armado.lineas || []).some((l) => n(l.descuento_con) > 0.004) || n(armado.descuento_cabecera_con) > 0.004 || descCab > 0.004));
  return {
    factura: s(b0.factura), fecha: s(b0.fecha).slice(0, 10), cliente: s(b0.cliente),
    total: n(b0.total), forma: s(b0.forma), lineas, descuento: descCab || null,
    descuento_cabecera_con: armado ? n(armado.descuento_cabecera_con) : 0,
    hay_descuento: hayDesc,
    pide_justificacion: hayDesc,
    sin_items: !lineas.length,
    avisos_lineas: armado ? armado.avisos.concat(avisos) : avisos,
    ...(armado ? { lineas_ticket: armado.lineas, total_lineas: armado.total } : {}),
    estado: s(b0.estado), estado_txt: borradorSePuedeVincular(b0.estado) ? "Pendiente de aprobar" : s(b0.estado),
    asignado_a: asigDe(b0) || null, bandeja: s(b0.estado) === "pendiente" && !asigDe(b0),
    listo: listoBorrador(b0), por_completar: abiertoSinTicket(b0) && !listoBorrador(b0),
    ticket_id: n(b0.ticket_id) || null, ticket_clave: s(b0.ticket_clave) || null,
    ticket_claves: clavesDeBorrador(b0),
    datos: (b0.datos && typeof b0.datos === "object" ? b0.datos : {}) as Row,
    nota: s(b0.nota) || null, acuity: s(b0.acuity_appointment_id) || null,
  };
}

function ticketsDeBorrador(b0: Row, tickets: Row[], candidatos?: { clave?: string; id?: number }[]): Row[] {
  const claves = new Set(clavesDeBorrador(b0));
  const ids = new Set<number>();
  if (n(b0.ticket_id)) ids.add(n(b0.ticket_id));
  for (const c of candidatos || []) {
    if (s(c.clave)) claves.add(s(c.clave));
    if (n(c.id)) ids.add(n(c.id));
  }
  return tickets.filter((t) => claves.has(s(t.clave)) || ids.has(n(t.id)));
}

function puedeVerBorrador(ses: Ses, b0: Row, hoy?: string): boolean { return puedeVerBorradorAsig(ses, b0, hoy); }

type VentanaTickets = { desde: string; claves: string[]; ids: number[] };

/**
 * 04/12 (app lenta, 546): la lista de borradores solo necesita los tickets cercanos a sus facturas y los ya
 * vinculados. Antes bajaba la tabla tickets entera (~7 MB) en cada carga. Si algo falla, baja todo como antes.
 */
async function ticketsVentana(ctx: Ctx, v: VentanaTickets): Promise<Row[]> {
  const claves = [...new Set(v.claves.filter(Boolean))];
  const ids = [...new Set(v.ids.filter((x) => Number.isFinite(x) && x > 0))];
  if (claves.length > 300 || ids.length > 300) return (await todas(ctx, "tickets")).filter((t) => !t.borrado_at);
  const sheets = claves.map((k) => /^r(\d+)$/.exec(k)).filter(Boolean).map((m) => Number(m![1]));
  const de: Filtro[] = [{ col: "timestamp", op: "gte", val: v.desde }];
  if (claves.length) { de.push({ col: "so_num", op: "in", val: claves }); de.push({ col: "beta_num", op: "in", val: claves }); }
  if (ids.length) de.push({ col: "id", op: "in", val: ids });
  if (sheets.length) de.push({ col: "sheet_row", op: "in", val: sheets });
  try {
    return (await consultar(ctx.db, "tickets", { filtros: [{ op: "or", de }, { col: "borrado_at", op: "is_null" }] })).rows;
  } catch {
    return (await todas(ctx, "tickets")).filter((t) => !t.borrado_at);
  }
}

/** Compara valores JSON sin importar el orden de claves (Postgres jsonb las devuelve ordenadas). */
export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a == null || b == null) return a == null && b == null;
  if (typeof a !== typeof b) return false;
  if (typeof a !== "object") return false;
  const aArr = Array.isArray(a);
  const bArr = Array.isArray(b);
  if (aArr || bArr) {
    if (!aArr || !bArr || a.length !== (b as unknown[]).length) return false;
    for (let i = 0; i < a.length; i++) if (!deepEqual(a[i], (b as unknown[])[i])) return false;
    return true;
  }
  const ao = a as Record<string, unknown>;
  const bo = b as Record<string, unknown>;
  const ak = Object.keys(ao);
  if (ak.length !== Object.keys(bo).length) return false;
  for (const k of ak) {
    if (!Object.prototype.hasOwnProperty.call(bo, k)) return false;
    if (!deepEqual(ao[k], bo[k])) return false;
  }
  return true;
}

function facturasDeLink(row: { factura?: unknown; facturas?: unknown }): string[] {
  const arr = Array.isArray(row.facturas) ? (row.facturas as unknown[]).map((x) => s(x)).filter(Boolean) : [];
  if (arr.length) return arr;
  const una = s(row.factura);
  return una ? [una] : [];
}

function linkSinCambio(prev: Row, L: LinkCuadre, facturasNext: string[]): boolean {
  return s(prev.factura) === s(L.factura)
    && deepEqual(facturasDeLink(prev), facturasNext)
    && n(prev.total_factura) === n(L.total_factura)
    && s(prev.tipo) === s(L.tipo)
    && s(prev.motivo) === s(L.motivo);
}

export async function ticketsParaCuadre(ctx: Ctx, ventana?: VentanaTickets): Promise<Row[]> {
  const ticketsP = ventana
    ? ticketsVentana(ctx, ventana)
    : todas(ctx, "tickets").then((rows) => rows.filter((t) => !t.borrado_at));
  const [tickets, cancRows, clientes, registros, facturasVivo, giftCards] = await Promise.all([
    ticketsP,
    todas(ctx, "beta_ticket_cancelados"),
    todas(ctx, "beta_clientes"),
    todas(ctx, "clientas_registro"),
    todas(ctx, "beta_migo_facturas_vivo"),
    todas(ctx, "gift_cards"),
  ]);
  const canc = new Set(cancRows.filter((c) => c.revertido !== true).map((c) => n(c.ticket_id)));
  const clavesTk = [...new Set(tickets.map((t) => claveDe(t, leerSerie(t, "so_num"))).filter(Boolean))];
  let cabRows: Row[] = [];
  let lineasAll: Row[] = [];
  if (ventana && clavesTk.length && clavesTk.length <= 400) {
    const [cabRes, linRes] = await Promise.all([
      consultar(ctx.db, "beta_tickets", { filtros: [{ col: "clave", op: "in", val: clavesTk }], limite: clavesTk.length + 8 }).then((r) => r.rows).catch(() => todas(ctx, "beta_tickets")),
      consultar(ctx.db, "beta_ticket_lineas", { filtros: [{ col: "ticket_clave", op: "in", val: clavesTk }] }).then((r) => r.rows).catch(() => todas(ctx, "beta_ticket_lineas")),
    ]);
    cabRows = cabRes;
    lineasAll = linRes;
  } else {
    [cabRows, lineasAll] = await Promise.all([
      todas(ctx, "beta_tickets"),
      todas(ctx, "beta_ticket_lineas"),
    ]);
  }
  const cabs = new Map(cabRows.map((c) => [s(c.clave), c]));
  const lineasByClave = new Map<string, Row[]>();
  for (const l of lineasAll) {
    const k = s(l.ticket_clave);
    if (!k) continue;
    const a = lineasByClave.get(k) || [];
    a.push(l);
    lineasByClave.set(k, a);
  }
  // TK210: correos de la ficha de la clienta (por cédula o clave) para el cruce con el correo del RIDE.
  const emailsPor = new Map<string, Set<string>>();
  const addMail = (k: string, e: unknown) => { const m = s(e).trim().toLowerCase(); if (!k || !m.includes("@")) return; const S = emailsPor.get(k) || new Set<string>(); S.add(m); emailsPor.set(k, S); };
  for (const c of clientes) {
    const dc = (c.datos && typeof c.datos === "object" ? c.datos : {}) as Row;
    const ced = normCedula(s(c.cedula) || s(dc.cedula) || (s(c.key).startsWith("c:") ? s(c.key).slice(2) : ""));
    const mail = s(dc.email) || s(c.email);
    addMail(s(c.key), mail); if (ced) addMail("c:" + ced, mail);
  }
  for (const c of registros) { const ced = normCedula(c.cedula); if (ced) addMail("c:" + ced, c.email); }
  for (const f of facturasVivo) { const ced = normCedula(f.cliente_ruc); if (ced) addMail("c:" + ced, f.cliente_email); }
  // DEV-83 (a): la clienta de la gift card del ticket cuenta como «clienta del ticket» (compradora / a quien va dirigida).
  const gcPor = new Map<string, string[]>();
  try {
    const { extraerCodigosGc, leerNotas } = await import("./gift_beta.ts");
    for (const g of giftCards) {
      const cod = s(g.codigo).trim();
      if (!cod) continue;
      const nt = leerNotas(g.notas);
      gcPor.set(cod, [s(g.nombre_comprador), s(g.para), nt.para, nt.de].map((x) => x.trim()).filter(Boolean));
    }
    void extraerCodigosGc;
  } catch { /* gift cards opcionales */ }
  const out: Row[] = [];
  for (const r of tickets) {
    if (canc.has(n(r.id))) continue;
    const clave = claveDe(r, leerSerie(r, "so_num"));
    const cab = cabs.get(clave);
    const d = (cab?.datos || {}) as Row;
    const o0 = (r.orig && typeof r.orig === "object" ? r.orig : {}) as Row;
    const cedTk = normCedula(r.id_3);
    const mails = new Set<string>([...(emailsPor.get("c:" + cedTk) || []), ...(emailsPor.get(s(o0.cliente_key)) || [])]);
    const ocrV = (Array.isArray(d.comprobantes) ? d.comprobantes as Row[] : [])
      .filter((x) => x && x.borrado !== true && x.ocr && typeof x.ocr === "object" && s((x.ocr as Row).estado) === "ok")
      .map((x) => ({ fecha: s((x.ocr as Row).fecha), monto: n((x.ocr as Row).monto), referencia: s((x.ocr as Row).referencia) }));
    const dets = (lineasByClave.get(clave) || []).slice().sort((a, b0) => n(a.orden) - n(b0.orden)).map((l) => ({
      sku: s(l.sku), codigo: s(l.sku), producto: s(l.nombre), tipo: s(l.tipo), cantidad: n(l.cantidad) || 1,
      precio_unit: n(l.precio_unit), descuento: n(l.descuento_monto),
      subtotal: n(l.total_linea) ? Math.round((n(l.total_linea) / 1.15) * 100) / 100 : 0,
      total: n(l.total_linea),
    }));
    out.push({
      ...r, clave, fecha: fechaGye(r.timestamp),
      facturaBeta: s(d.factura),
      facturasExcluidas: Array.isArray(d.facturas_excluidas) ? d.facturas_excluidas : [],
      preAsociada: d.pre_asociada && typeof d.pre_asociada === "object" ? d.pre_asociada : null,
      nombre: s(d.nombre) || s(r.nombre),
      apellido: s(d.apellido) || s(r.apellido),
      extras: s(r.extras) || s((r.orig && typeof r.orig === "object" ? r.orig as Row : {})["Servicios Adicionales "]),
      lineasDetalle: dets,
      emails_cliente: [...mails], ocr_vouchers: ocrV,
      clientes_extra: s(r.gift_card).trim() ? [...new Set((s(r.gift_card).match(/\d{2}-\d{2,4}[A-Za-z]?/g) || []).flatMap((c) => gcPor.get(c) || []))] : [],
      // TK81: con líneas beta, el monto del ticket es el total actual (no el cobrado viejo de la hoja).
      ...(cab && cab.lineas_beta === true && dets.length && n(cab.total) > 0 ? { estimado: n(cab.total) } : {}),
    });
  }
  return out;
}

export function facturasDeFilas(rows: Row[]): FacturaVivo[] {
  const out: FacturaVivo[] = [];
  for (const r of rows) {
    const f = parseFacturaVivo(r);
    if (f) out.push(f);
  }
  return out;
}

function linkDesdeFila(p0: Row): LinkCuadre {
  const facs = Array.isArray(p0.facturas) ? (p0.facturas as unknown[]).map((x) => s(x)).filter(Boolean) : [];
  const tipo = s(p0.tipo);
  const conf = s(p0.confianza);
  const est = s(p0.estado);
  return {
    ticket_id: n(p0.ticket_id), factura: s(p0.factura),
    tipo: (tipo === "manual" || tipo === "numero" || tipo === "nombre_fecha_monto" || tipo === "sku_fecha" || tipo === "sku_fecha_suma" || tipo === "facturas_suma" || tipo === "ventana_3d" ? tipo : "manual"),
    confianza: (conf === "alta" || conf === "media" ? conf : "alta"),
    diferencia_monto: n(p0.diferencia_monto), diferencia_fecha: n(p0.diferencia_fecha),
    estado: (est === "cuadra" || est === "redondeo" || est === "diferencia" ? est : "diferencia"),
    motivo: s(p0.motivo), cliente_migo: s(p0.cliente_migo), total_factura: n(p0.total_factura), total_tickets: n(p0.total_tickets),
    ...(facs.length > 1 ? { facturas: facs } : {}),
  };
}

export async function guardarLinks(ctx: Ctx, actor: string, links: LinkCuadre[]): Promise<void> {
  const prev = await todas(ctx, "beta_cuadre_link");
  const packed = new Map<number, LinkCuadre>();
  for (const L of links) {
    const cur = packed.get(L.ticket_id);
    if (!cur) { packed.set(L.ticket_id, { ...L, facturas: L.facturas || [L.factura] }); continue; }
    const facs = [...new Set([...(cur.facturas || [cur.factura]), L.factura, ...(L.facturas || [])])];
    packed.set(L.ticket_id, { ...cur, facturas: facs, total_factura: L.total_factura || cur.total_factura, motivo: [cur.motivo, L.motivo].filter(Boolean).join("; ") });
  }
  // TK219: un vínculo manual (Alejandra/staff lo confirmó) no lo pisa ni lo borra el cruce automático.
  for (const p0 of prev) {
    if (s(p0.tipo) !== "manual") continue;
    const id = n(p0.ticket_id);
    if (!id) continue;
    packed.set(id, linkDesdeFila(p0));
  }
  const nextIds = new Set(packed.keys());
  for (const p0 of prev) {
    if (!nextIds.has(n(p0.ticket_id))) await ctx.db.write(actor, "beta_cuadre_link", "delete", { ticket_id: p0.ticket_id }, null);
  }
  const byId = new Map(prev.map((p0) => [n(p0.ticket_id), p0]));
  const now = ctx.now.toISOString();
  for (const L of packed.values()) {
    const facturasNext = facturasDeLink(L);
    const existente = byId.get(L.ticket_id);
    if (existente && linkSinCambio(existente, L, facturasNext)) continue;
    const row: Row = { ...L, updated_at: now };
    if ((L.facturas || []).length <= 1) delete (row as { facturas?: string[] }).facturas;
    try {
      if (existente) await ctx.db.write(actor, "beta_cuadre_link", "update", { ticket_id: L.ticket_id }, row);
      else await ctx.db.write(actor, "beta_cuadre_link", "insert", {}, row);
    } catch {
      const { facturas: _f, ...rest } = row as Row & { facturas?: string[] };
      if (existente) await ctx.db.write(actor, "beta_cuadre_link", "update", { ticket_id: L.ticket_id }, rest);
      else await ctx.db.write(actor, "beta_cuadre_link", "insert", {}, rest);
    }
  }
}

const KIND_ID = /^(monto|clienta|sinfac|lineas)$/;

async function syncFlags(ctx: Ctx, actor: string, deseadas: FlagDeseada[]): Promise<{ creadas: number; resueltas: number; nuevas: Row[] }> {
  const prev = await todas(ctx, "beta_ticket_flags");
  const want = new Map(deseadas.map((f) => [idFlag(f.ticket_id, f.kind), f]));
  const now = ctx.now.toISOString();
  let creadas = 0, resueltas = 0;
  const nuevas: Row[] = [];
  for (const f of prev) {
    const id = s(f.id);
    const m = /^migo:(\d+):(monto|clienta|sinfac|lineas)$/.exec(id);
    if (!m) continue;
    const tid = Number(m[1]);
    if (tid === NUNCA_TICKET_ID) continue;
    if (want.has(id)) continue;
    if (f.resuelto === true) continue;
    await ctx.db.write(actor, "beta_ticket_flags", "update", { id }, {
      resuelto: true, resuelto_por: actor, resuelto_at: now, nota: m[2] === "lineas" ? "cuadró automáticamente: las líneas del ticket ya coinciden con la factura" : m[2] === "clienta" ? "facturado a otro nombre: no es un error (regla 18/11)" : "cuadró automáticamente", updated_at: now,
    });
    resueltas++;
    try { await logAccion(ctx.db, actor, "FLAG AUTO-RESUELTO", `${s(f.ticket_clave)} · ${s(f.motivo)}${f.factura ? " · " + s(f.factura) : ""}`); } catch { /* log opcional */ }
  }
  for (const [id, d] of want) {
    if (d.ticket_id === NUNCA_TICKET_ID) continue;
    const ex = prev.find((x) => s(x.id) === id);
    if (ex) {
      if (ex.resuelto === true) continue; // un admin ya lo dio por cerrado
      await ctx.db.write(actor, "beta_ticket_flags", "update", { id }, {
        motivo: d.motivo, detalle: d.detalle, factura: d.factura, fuente: "migo", updated_at: now,
      });
      continue;
    }
    await ctx.db.write(actor, "beta_ticket_flags", "insert", {}, {
      id, ticket_id: d.ticket_id, ticket_clave: d.ticket_clave, motivo: d.motivo, detalle: d.detalle,
      factura: d.factura, fuente: "migo", resuelto: false, created_at: now, updated_at: now,
    });
    creadas++;
    nuevas.push({ ticket: d.ticket_clave, factura: d.factura || null, color: "rojo", motivo: d.motivo, kind: d.kind });
  }
  return { creadas, resueltas, nuevas };
}

async function facturasYaVinculadas(ctx: Ctx, solo?: string[]): Promise<Set<string>> {
  const set = new Set<string>();
  let links: Row[] = [];
  if (solo && solo.length && solo.length <= 400) {
    try {
      links = (await consultar(ctx.db, "beta_cuadre_link", { filtros: [{ col: "factura", op: "in", val: solo }], limite: solo.length + 8 })).rows;
    } catch { links = await todas(ctx, "beta_cuadre_link"); }
  } else {
    links = await todas(ctx, "beta_cuadre_link");
  }
  for (const L of links) {
    if (s(L.factura)) set.add(s(L.factura));
    const arr = Array.isArray(L.facturas) ? L.facturas as unknown[] : [];
    for (const f of arr) if (s(f)) set.add(s(f));
  }
  return set;
}

async function syncBorradores(ctx: Ctx, actor: string, facturas: FacturaVivo[], links: LinkCuadre[]): Promise<{ nuevos: number; vinculados: number; creados: Row[] }> {
  const existentes = await todas(ctx, "beta_migo_borradores");
  const byFac = new Map(existentes.map((b) => [s(b.factura), b]));
  const linkedFac = new Set(links.map((L) => L.factura));
  const linksByFac = new Map<string, LinkCuadre[]>();
  for (const L of links) {
    const a = linksByFac.get(L.factura) || [];
    a.push(L); linksByFac.set(L.factura, a);
  }
  const now = ctx.now.toISOString();
  let nuevos = 0, vinculados = 0;
  const creados: Row[] = [];
  // Si la factura ya tiene ticket, el borrador pendiente se vincula solo.
  for (const b0 of existentes) {
    if (!borradorSePuedeVincular(b0.estado)) continue;
    if (!linkedFac.has(s(b0.factura))) continue;
    const Ls = linksByFac.get(s(b0.factura)) || [];
    const L = Ls[0];
    // TK2033: sin cosmetóloga (o en «Vacante»), la factura queda con quien atendió el ticket.
    let atendio = "";
    if (!asigDe(b0) && n(L.ticket_id)) {
      try { atendio = s((await consultar(ctx.db, "tickets", { filtros: [{ col: "id", op: "eq", val: n(L.ticket_id) }], limite: 1 })).rows[0]?.atendido_por); } catch { atendio = ""; }
    }
    await ctx.db.write(actor, "beta_migo_borradores", "update", { factura: b0.factura }, {
      estado: "vinculado", ticket_id: L.ticket_id, ticket_clave: null, aprobado_por: actor, aprobado_at: now,
      nota: "el ticket apareció después; se vinculó solo", updated_at: now,
      ...(atendio ? { asignado_a: atendio, asignado_por: actor, assigned_at: now } : {}),
    });
    vinculados++;
  }
  for (const f of facturasSinTicket(facturas, links)) {
    if (byFac.has(f.factura)) continue;
    const cita = await cosmDeCita(ctx, f.cliente, f.fecha);
    const estado = cita ? "asignado" : "pendiente";
    await ctx.db.write(actor, "beta_migo_borradores", "insert", {}, {
      factura: f.factura, fecha: f.fecha, cliente: f.cliente, total: f.total, forma: f.forma || "",
      lineas: f.lineas || [], estado,
      asignado_a: cita ? cita.persona : null,
      asignado_por: cita ? "acuity" : null,
      assigned_at: cita ? now : null,
      acuity_appointment_id: cita ? cita.appointment_id : null,
      datos: {}, created_at: now, updated_at: now,
    });
    nuevos++;
    creados.push({ factura: f.factura, ticket: null, estado });
  }
  for (const f of facturas) {
    const b0 = byFac.get(f.factura);
    if (!b0) continue;
    if (!(f.lineas && f.lineas.length)) continue;
    await ctx.db.write(actor, "beta_migo_borradores", "update", { factura: f.factura }, {
      lineas: f.lineas, updated_at: now,
    });
  }
  await asignarBorradoresAbiertos(ctx, actor);
  return { nuevos, vinculados, creados };
}


export async function aplicarDatosMigo(ctx: Ctx, actor: string, tickets: Row[], links: LinkCuadre[], facturas: FacturaVivo[]): Promise<number> {
  const byFac = new Map(facturas.map((f) => [f.factura, f]));
  const vivoPdf = new Map((await todas(ctx, "beta_migo_facturas_vivo")).map((r) => [s(r.factura), s(r.pdf_archivo)]));
  const byId = new Map(tickets.map((t) => [n(t.id), t]));
  const cabs = new Map((await todas(ctx, "beta_tickets")).map((c) => [s(c.clave), c]));
  const now = ctx.now.toISOString();
  let nAct = 0;
  for (const L of links) {
    if (L.ticket_id === NUNCA_TICKET_ID) continue;
    const t = byId.get(L.ticket_id);
    if (!t) continue;
    const clave = s(t.clave) || claveDe(t, leerSerie(t, "so_num"));
    if (!clave) continue;
    const inv = byFac.get(L.factura);
    const cab = cabs.get(clave);
    const prev = { ...((cab?.datos && typeof cab.datos === "object" ? cab.datos : {}) as Row) };
    const forma = formaDeTicket(t, prev, inv?.forma);
    const next: Row = { ...prev };
    next.factura = L.factura;
    if (inv && facturaSinCobro(inv) && !cobradoEnSistema(t)) {
      // DEV-100: factura emitida sin cobro → «Factura OK» pero el ticket sigue «Por cobrar»: sin pago_migo, con marca.
      next.factura_sin_cobro = true;
      delete next.pago_migo;
    } else {
      delete next.factura_sin_cobro; // llegó el cobro (o factura ya cobrada): camino normal
      if (forma) next.forma_pago = forma;
      next.pago_migo = {
        factura: L.factura,
        forma: (inv?.forma || forma || "").slice(0, 80),
        fecha: inv?.fecha || "",
        total: inv?.total ?? L.total_factura,
        fuente: "migo",
      };
    }
    const pdfUrl = s((prev.factura_pdf && typeof prev.factura_pdf === "object" ? (prev.factura_pdf as Row).url : "") || vivoPdf.get(L.factura));
    if (pdfUrl) next.factura_pdf = { url: pdfUrl, factura: L.factura, fuente: "migo" };
    if (deepEqual(prev, next)) continue;
    try {
      if (cab) await ctx.db.write(actor, "beta_tickets", "update", { clave }, { datos: next, updated_at: now, actualizado_por: actor });
      else await ctx.db.write(actor, "beta_tickets", "insert", {}, { clave, sheet_row: t.sheet_row ?? null, datos: next, actualizado_por: actor, updated_at: now });
      cabs.set(clave, { ...(cab || {}), clave, datos: next });
      nAct++;
    } catch { /* overlay opcional; no tocar tickets/Sheets */ }
  }
  return nAct;
}

/**
 * TK91 (Emilia 18/11): las formas de pago de la factura Migo (también mixtas: efectivo + transferencia + tarjeta)
 * pasan a Pagos del ticket vinculado, cada una con su monto. Solo si el ticket no tiene ya ese pago (ni cobro del
 * sistema anterior, que ya se muestra con las formas de Migo), solo vínculo por número y factura de un solo ticket. Nunca duplica
 * (marca «Factura Migo <factura> · forma n» en la nota); no mueve la caja chica (el efectivo ya entró). Queda en el log.
 */
export function pagosMigoParaTicket(inv: FacturaVivo, pagosBeta: Row[]): { metodo: string; monto: number; idx: number }[] {
  const formas = inv.formas_pago && inv.formas_pago.length ? inv.formas_pago : (inv.forma && inv.forma !== "mixto" ? [{ forma: inv.forma, valor: inv.total }] : []);
  const vivos = pagosBeta.filter((p) => p.anulado !== true);
  let resta = Math.round((n(inv.total) - vivos.reduce((a, p) => a + n(p.monto), 0)) * 100) / 100;
  const usados = new Set<string>();
  const out: { metodo: string; monto: number; idx: number }[] = [];
  formas.forEach((f, idx) => {
    const metodo = metodoDeMigo(f.forma);
    const monto = Math.round(n(f.valor) * 100) / 100;
    if (!metodo || !(monto > 0)) return;
    if (vivos.some((p) => s(p.nota) === marcaPagoMigo(inv.factura, idx))) return;
    const ya = vivos.find((p) => !usados.has(s(p.id)) && s(p.metodo) === metodo && Math.abs(n(p.monto) - monto) <= 0.05);
    if (ya) { usados.add(s(ya.id)); return; }
    if (!(resta > 0.05)) return;
    const m = Math.min(monto, resta);
    out.push({ metodo, monto: Math.round(m * 100) / 100, idx });
    resta = Math.round((resta - m) * 100) / 100;
  });
  return out;
}
export function marcaPagoMigo(factura: string, idx: number): string { return "Factura Migo " + factura + " · forma " + (idx + 1); }
export function metodoDeMigo(forma: unknown): string {
  const u = s(forma).toLowerCase();
  if (/deuna/.test(u)) return "deuna";
  if (/tarj|cr[eé]dito corriente|d[eé]bito|visa|master|diners|amex/.test(u)) return "tarjeta";
  if (/trans|dep[oó]s|pichincha|produbanco|guayaquil/.test(u)) return "transferencia";
  if (/efec|cash/.test(u)) return "efectivo";
  if (/gift/.test(u)) return "gift_card";
  return ""; // crédito de cliente, nota de crédito, cargo a cuenta: no son cobros del ticket
}
async function aplicarPagosMigo(ctx: Ctx, actor: string, tickets: Row[], links: LinkCuadre[], facturas: FacturaVivo[]): Promise<number> {
  let pagosAll: Row[];
  try { pagosAll = await ctx.db.all("beta_pagos"); } catch { return 0; }
  const byFac = new Map(facturas.map((f) => [f.factura, f]));
  const byId = new Map(tickets.map((t) => [n(t.id), t]));
  const porFac = new Map<string, number>();
  for (const L of links) porFac.set(L.factura, (porFac.get(L.factura) || 0) + 1);
  const now = ctx.now.toISOString();
  let nuevos = 0;
  for (const L of links) {
    if (L.ticket_id === NUNCA_TICKET_ID || porFac.get(L.factura) !== 1 || L.confianza !== "alta") continue; // solo vínculo por número de factura, una factura = un ticket
    if (Math.abs(n(L.diferencia_fecha)) > 3) continue; // TK92: factura de otra fecha (p. ej. # mal tipeado): no se adivina el pago
    const t = byId.get(L.ticket_id), inv = byFac.get(L.factura);
    if (!t || !inv) continue;
    // Con cobro del sistema anterior (monto en el ticket), Pagos ya lo muestra repartido con las formas de Migo
    // (formasPagoMigo → filasPagoLegado): copiarlo sería duplicar.
    if (n(t.estimado) > 0) continue;
    const clave = s(t.clave) || claveDe(t, leerSerie(t, "so_num"));
    const beta = pagosAll.filter((p) => s(p.ticket_clave) === clave);
    for (const x of pagosMigoParaTicket(inv, beta)) {
      const row = { id: crypto.randomUUID(), ticket_clave: clave, ticket_id: t.id ?? null, fecha: inv.fecha ? inv.fecha + "T17:00:00.000Z" : now, metodo: x.metodo, monto: x.monto, ref: null, nota: marcaPagoMigo(inv.factura, x.idx), registrado_por: "Migo (import)", caja_mov_id: null };
      try {
        await ctx.db.write(actor, "beta_pagos", "insert", {}, row);
        pagosAll.push(row);
        nuevos++;
        await logSafe(ctx, actor, "PAGO MIGO", clave + " · " + inv.factura + " · " + x.metodo + " $" + x.monto.toFixed(2));
      } catch { /* sin tabla o id repetido: no duplica */ }
    }
  }
  return nuevos;
}

/** TK81: precio de catálogo con IVA por código (SUNSU-15 → "15"). */
async function catalogoPrecios(ctx: Ctx): Promise<Map<string, { nombre?: string; pvpConIva?: number }>> {
  const m = new Map<string, { nombre?: string; pvpConIva?: number }>();
  try {
    for (const c of await todas(ctx, "catalogo")) {
      const k = skuCode(s(c.sku)); if (!k) continue;
      m.set(k, { nombre: s(c.producto_servicio), pvpConIva: Math.round(n(c.total_con_iva) * 100) / 100 });
    }
  } catch { /* sin catálogo */ }
  return m;
}
async function aliasesCuadre(ctx: Ctx): Promise<AliasMap> {
  try { return mapaAliases(await todas(ctx, "beta_sku_alias")); } catch { return new Map(); }
}
export async function datosCuadre(ctx: Ctx): Promise<{ catalogo: Map<string, { nombre?: string; pvpConIva?: number }>; aliases: AliasMap }> {
  const [catalogo, aliases] = await Promise.all([catalogoPrecios(ctx), aliasesCuadre(ctx)]);
  return { catalogo, aliases };
}
/** TK81: línea del ticket con otro SKU del mismo servicio (mismo precio y cantidad) → manda la factura. Se registra una vez y queda en el log. */
async function registrarCambiosSku(ctx: Ctx, actor: string, cambios: CambioSku[]): Promise<number> {
  if (!cambios.length) return 0;
  const prev = new Set((await todas(ctx, "beta_ticket_flags")).map((f) => s(f.id)));
  const now = ctx.now.toISOString();
  let nuevos = 0;
  for (const c of cambios) {
    const id = "migo:" + c.ticket_id + ":sku:" + c.desde + ">" + c.hacia;
    if (prev.has(id)) continue;
    prev.add(id);
    await ctx.db.write(actor, "beta_ticket_flags", "insert", {}, {
      id, ticket_id: c.ticket_id, ticket_clave: c.ticket_clave, motivo: "Línea corregida con la factura", detalle: c.texto,
      factura: c.factura, fuente: "migo", resuelto: true, resuelto_por: actor, resuelto_at: now,
      nota: "mismo servicio, mismo precio y cantidad; SKU de la factura", created_at: now, updated_at: now,
    });
    try { await logAccion(ctx.db, actor, "LÍNEA CORREGIDA POR FACTURA", c.ticket_clave + " · " + c.factura + " · " + c.texto); } catch { /* log opcional */ }
    nuevos++;
  }
  return nuevos;
}
/** TK81 (Emilia 18/11): los flags se recalculan cada vez que cambian las líneas de un ticket (sin tocar cruces ni borradores). */
export async function reevaluarFlags(ctx: Ctx, actor: string): Promise<Row> {
  const tickets = await ticketsParaCuadre(ctx);
  const facturas = facturasDeFilas(await todas(ctx, "beta_migo_facturas_vivo"));
  if (!facturas.length) return { ok: true, omitido: "sin facturas" };
  const links = cruzar(facturas, tickets, await datosCuadre(ctx));
  let importadoGye = "";
  for (const r of await todas(ctx, "beta_migo_importes")) { const g = fechaGye(r.imported_at); if (g > importadoGye) importadoGye = g; }
  const cambios: CambioSku[] = [];
  const flags = flagsDeseadas({ tickets, links, facturas, hoyGye: ecuadorParts(ctx.now).ymd, importadoGye, cambios, ...await datosCuadre(ctx) });
  const fl = await syncFlags(ctx, actor, flags);
  const cs = await registrarCambiosSku(ctx, actor, cambios);
  return { ok: true, flags_abiertas: flags.length, flags_creadas: fl.creadas, flags_resueltas: fl.resueltas, lineas_corregidas: cs };
}

async function correrCuadre(ctx: Ctx, actor: string): Promise<Row> {
  const tickets = await ticketsParaCuadre(ctx);
  const facturas = facturasDeFilas(await todas(ctx, "beta_migo_facturas_vivo"));
  const preAsociadas = new Map<number, string[]>();
  const links = cruzar(facturas, tickets, { ...await datosCuadre(ctx), preAsociadas });
  await guardarLinks(ctx, actor, links);
  // DEV-83 (d): marca/limpia «Pre-asociada» en la cabecera (beta_tickets.datos.pre_asociada). Sin migración.
  let preAs = 0;
  try { const { syncPreAsociadas } = await import("./tk_preasociada_api.ts"); preAs = await syncPreAsociadas(ctx, actor, tickets, preAsociadas); } catch { preAs = 0; }
  const datosMigo = await aplicarDatosMigo(ctx, actor, tickets, links, facturas);
  const pagosMigo = await aplicarPagosMigo(ctx, actor, tickets, links, facturas);
  const hoyGye = ecuadorParts(ctx.now).ymd;
  const imports = await todas(ctx, "beta_migo_importes");
  let importadoGye = "";
  for (const r of imports) {
    const g = fechaGye(r.imported_at);
    if (g > importadoGye) importadoGye = g;
  }
  const cambios: CambioSku[] = [];
  const flags = flagsDeseadas({ tickets, links, facturas, hoyGye, importadoGye, cambios, ...await datosCuadre(ctx) });
  const fl = await syncFlags(ctx, actor, flags);
  const cs = await registrarCambiosSku(ctx, actor, cambios);
  const br = await syncBorradores(ctx, actor, facturas, links);
  // TK212: factura vinculada de un día anterior a la subida → «Subido tarde» (solo tickets desde el deploy de TK210).
  let tarde: Row[] = [];
  try { const { evaluarTardeAuto } = await import("./tarde_auto.ts"); tarde = await evaluarTardeAuto(ctx, actor); } catch { tarde = []; }
  const flagsNuevas = fl.nuevas || [];
  const porFacturar = flagsNuevas.filter((x) => s(x.kind) === "sinfac").map((x) => ({
    ticket: s(x.ticket), factura: x.factura || null, motivo: s(x.motivo) || "Sin factura en Migo",
  }));
  return {
    ok: true, hoy: hoyGye, importado: importadoGye || null, facturas: facturas.length, links: links.length,
    datos_migo: datosMigo, pagos_migo: pagosMigo, pre_asociadas: preAs, flags_abiertas: flags.length, flags_creadas: fl.creadas, flags_resueltas: fl.resueltas, lineas_corregidas: cs,
    borradores_nuevos: br.nuevos, borradores_vinculados: br.vinculados, ...(tarde.length ? { subidos_tarde: tarde } : {}),
    // Solo novedades de ESTA corrida (para el resumen del CLI). No cambia el cruce.
    resumen: { borradores: br.creados || [], flags: flagsNuevas, por_facturar: porFacturar },
  };
}

/** TK139: al crear o editar un ticket se corre el motor al instante (vínculo + sale de Borradores). */
export async function cuadreTrasTicket(ctx: Ctx, actor: string): Promise<Row> {
  try { return await correrCuadre(ctx, actor); }
  catch { return { ok: false, omitido: "cuadre" }; }
}

/**
 * 28/11 (Emilia: «envío un ticket y tiene que enviar enseguida»): el cuadre completo tardaba ~34 s DENTRO del envío
 * (TK-SO-2037). Ahora corre en segundo plano y uno a la vez; en tests (sin EdgeRuntime) sigue en línea.
 */
export async function cuadreEnFondo(ctx: Ctx, actor: string): Promise<Row> {
  const { hayFondo, enFondoUnico } = await import("./fondo.ts");
  if (!hayFondo()) return await cuadreTrasTicket(ctx, actor);
  void enFondoUnico("cuadre", () => cuadreTrasTicket(ctx, actor));
  return { ok: true, en_fondo: true };
}


function idDeUrlArchivo(url: unknown): string {
  const u = s(url);
  return u.startsWith("archivo:") ? u.slice(8) : "";
}

function nombrePdfMigo(fac: string): string {
  return "Factura " + fac;
}

function pdfYaEnlazado(datos: Row, fac: string): string {
  const uno = datos.factura_pdf && typeof datos.factura_pdf === "object" ? datos.factura_pdf as Row : null;
  if (uno) {
    const f = facturaNorm(uno.factura) || fac;
    if (f === fac) {
      const id = idDeUrlArchivo(uno.url);
      if (id) return id;
    }
  }
  if (Array.isArray(datos.factura_pdfs)) {
    for (const x of datos.factura_pdfs as Row[]) {
      if (!x || typeof x !== "object") continue;
      const f = facturaNorm(x.factura) || fac;
      if (f !== fac) continue;
      const id = idDeUrlArchivo(x.url);
      if (id) return id;
    }
  }
  return "";
}

/** Metadatos de PDFs Migo (sin data_b64). Nunca se baja app_archivos entera ni el blob. */
async function archivosFacturaMigo(ctx: Ctx): Promise<Row[]> {
  try {
    return (await consultar(ctx.db, "app_archivos", {
      cols: ["id", "kind", "nombre", "created_at"],
      filtros: [{ col: "kind", op: "eq", val: "factura_migo" }],
    })).rows;
  } catch {
    return [];
  }
}

function indexarPdfsMigo(rows: Row[]): { byId: Map<string, Row>; byFac: Map<string, Row[]> } {
  const byId = new Map<string, Row>();
  const byFac = new Map<string, Row[]>();
  for (const r of rows) {
    const id = s(r.id);
    if (!id) continue;
    byId.set(id, r);
    const fac = facturaNorm(r.nombre);
    if (!fac) continue;
    const L = byFac.get(fac) || [];
    L.push(r);
    byFac.set(fac, L);
  }
  return { byId, byFac };
}

function pdfMasReciente(rows: Row[]): string {
  if (!rows.length) return "";
  const ord = [...rows].sort((a, b) => s(b.created_at).localeCompare(s(a.created_at)) || s(b.id).localeCompare(s(a.id)));
  return s(ord[0].id);
}

function registrarPdfMigo(idx: { byId: Map<string, Row>; byFac: Map<string, Row[]> }, fac: string, id: string, createdAt: string): void {
  const row: Row = { id, kind: "factura_migo", nombre: nombrePdfMigo(fac), created_at: createdAt };
  idx.byId.set(id, row);
  const L = idx.byFac.get(fac) || [];
  L.push(row);
  idx.byFac.set(fac, L);
}

async function facturasConPdfMigo(ctx: Ctx): Promise<string[]> {
  const idx = indexarPdfsMigo(await archivosFacturaMigo(ctx));
  const set = new Set<string>(idx.byFac.keys());
  for (const r of await todas(ctx, "beta_migo_facturas_vivo")) {
    const fac = facturaNorm(r.factura);
    const id = idDeUrlArchivo(r.pdf_archivo);
    if (fac && id && idx.byId.has(id)) set.add(fac);
  }
  return [...set].sort();
}

async function adjuntarPdfsMigo(ctx: Ctx, actor: string, raw: unknown): Promise<Row> {
  const items = Array.isArray(raw) ? raw as Row[] : [];
  if (!items.length) return { ok: true, adjuntos: 0, tickets: 0, pendientes: 0, omitidos: 0, reutilizados: 0 };
  const now = ctx.now.toISOString();
  const tickets = await ticketsParaCuadre(ctx);
  const links = await todas(ctx, "beta_cuadre_link");
  const cabs = new Map((await todas(ctx, "beta_tickets")).map((c) => [s(c.clave), c]));
  const vivos = new Map((await todas(ctx, "beta_migo_facturas_vivo")).map((r) => [s(r.factura), r]));
  const idx = indexarPdfsMigo(await archivosFacturaMigo(ctx));
  let adjuntos = 0, nTk = 0, omitidos = 0, reutilizados = 0;
  const pendientes: string[] = [];
  for (const it of items) {
    const fac = facturaNorm(it.factura || it.nombre);
    const data = s(it.data || it.data_url || it.imagen || it.pdf);
    if (!fac || facSeq(fac) === null) { omitidos++; continue; }
    if (!data.includes("base64,")) { omitidos++; continue; }

    const seq = facSeq(fac)!;
    const ids = new Set<number>();
    for (const L of links) if (s(L.factura) === fac && n(L.ticket_id) !== NUNCA_TICKET_ID) ids.add(n(L.ticket_id));
    for (const tk of tickets) {
      if (n(tk.id) === NUNCA_TICKET_ID) continue;
      if (facSeq(tk.facturaBeta || tk.fac_7) === seq) ids.add(n(tk.id));
    }

    // 1) Si un ticket o la factura viva ya apunta a un archivo que existe, se reutiliza ese id.
    let id = "";
    const vivo = vivos.get(fac);
    const vivoId = vivo ? idDeUrlArchivo(vivo.pdf_archivo) : "";
    if (vivoId && idx.byId.has(vivoId)) id = vivoId;
    if (!id) {
      for (const tid of ids) {
        const tk = tickets.find((x) => n(x.id) === tid);
        if (!tk) continue;
        const clave = s(tk.clave) || claveDe(tk, leerSerie(tk, "so_num"));
        const cab = clave ? cabs.get(clave) : undefined;
        const prev = (cab?.datos && typeof cab.datos === "object" ? cab.datos : {}) as Row;
        const ligado = pdfYaEnlazado(prev, fac);
        if (ligado && idx.byId.has(ligado)) { id = ligado; break; }
      }
    }
    // 2) Si ya hay un factura_migo con el mismo nombre / número, se reutiliza el más reciente.
    if (!id) id = pdfMasReciente(idx.byFac.get(fac) || []);
    // 3) Primera vez: se inserta una sola fila y las corridas siguientes la reutilizan.
    if (!id) {
      id = (await guardarArchivo(ctx.db, actor, "factura_migo", nombrePdfMigo(fac), data)) || "";
      if (!id) { omitidos++; continue; }
      registrarPdfMigo(idx, fac, id, now);
    } else {
      reutilizados++;
    }

    const url = "archivo:" + id;
    if (vivo && s(vivo.pdf_archivo) !== url) {
      try { await ctx.db.write(actor, "beta_migo_facturas_vivo", "update", { factura: fac }, { pdf_archivo: url, updated_at: now }); }
      catch { /* columna nueva opcional */ }
      vivos.set(fac, { ...vivo, pdf_archivo: url });
    }
    if (!ids.size) { adjuntos++; pendientes.push(fac); continue; }
    for (const tid of ids) {
      const tk = tickets.find((x) => n(x.id) === tid);
      if (!tk) continue;
      const clave = s(tk.clave) || claveDe(tk, leerSerie(tk, "so_num"));
      if (!clave) continue;
      const cab = cabs.get(clave);
      const prev = { ...((cab?.datos && typeof cab.datos === "object" ? cab.datos : {}) as Row) };
      const ya = pdfYaEnlazado(prev, fac);
      // El ticket ya apunta a un archivo vivo de esta factura: no se reescribe.
      if (ya && idx.byId.has(ya)) continue;
      const next: Row = {
        ...prev,
        factura: s(prev.factura) || fac,
        factura_pdf: { url, factura: fac, fuente: "migo", por: actor, fecha: now },
      };
      try {
        if (cab) await ctx.db.write(actor, "beta_tickets", "update", { clave }, { datos: next, updated_at: now, actualizado_por: actor });
        else await ctx.db.write(actor, "beta_tickets", "insert", {}, { clave, sheet_row: tk.sheet_row ?? null, datos: next, actualizado_por: actor, updated_at: now });
        cabs.set(clave, { ...(cab || {}), clave, datos: next });
        nTk++;
      } catch { /* overlay opcional */ }
    }
    adjuntos++;
  }
  await logSafe(ctx, actor, "MIGO PDF", adjuntos + " pdfs, " + nTk + " tickets, " + pendientes.length + " sin ticket, " + reutilizados + " reutilizados");
  return { ok: true, adjuntos, tickets: nTk, pendientes: pendientes.length, pendientes_fac: pendientes, omitidos, reutilizados };
}

async function importarFacturas(ctx: Ctx, ses: Ses, p: Row): Promise<Row> {
  const raw = Array.isArray(p.facturas) ? p.facturas as Row[] : [];
  const parsed = raw.map(parseFacturaVivo).filter((x): x is FacturaVivo => !!x);
  if (!parsed.length) return { error: "No llegaron facturas para importar" };
  const actor = actorOf(ses);
  const now = ctx.now.toISOString();
  const prev = new Map((await todas(ctx, "beta_migo_facturas_vivo")).map((r) => [s(r.factura), r]));
  let nNuevas = 0, nAct = 0;
  // DEV-99: las facturas emitidas SIN cobro (pendiente_pago) entran igual, pero nunca pisan la forma/pagos de una factura ya cobrada.
  const pendientes = new Set(raw.filter((x) => x && x.pendiente_pago === true).map((x) => parseFacturaVivo(x)?.factura).filter((x): x is string => !!x));
  for (const f of parsed) {
    const ya = prev.get(f.factura);
    if (ya && pendientes.has(f.factura) && (s(ya.forma) || (Array.isArray(ya.formas_pago) && (ya.formas_pago as unknown[]).length > 0))) continue;
    const row = {
      factura: f.factura, seq: f.seq, fecha: f.fecha, hora: f.hora || null, cliente: f.cliente,
      total: f.total, subtotal: f.subtotal ?? null, descuento: f.descuento ?? null, forma: f.forma || null,
      lineas: f.lineas || [], imported_at: now, updated_at: now,
      ...(f.formas_pago && f.formas_pago.length ? { formas_pago: f.formas_pago } : {}),
    };
    if (prev.has(f.factura)) {
      await ctx.db.write(actor, "beta_migo_facturas_vivo", "update", { factura: f.factura }, row);
      nAct++;
    } else {
      await ctx.db.write(actor, "beta_migo_facturas_vivo", "insert", {}, row);
      nNuevas++;
    }
  }
  const maxSeq = parsed.reduce((a, f) => Math.max(a, f.seq), 0);
  const fechas = parsed.map((f) => f.fecha).sort();
  await ctx.db.write(actor, "beta_migo_importes", "insert", {}, {
    fecha_desde: s(p.fecha_desde) || fechas[0], fecha_hasta: s(p.fecha_hasta) || fechas[fechas.length - 1],
    n_facturas: parsed.length, n_nuevas: nNuevas, n_actualizadas: nAct, max_seq: maxSeq,
    fuente: s(p.fuente) || "json", actor, imported_at: now,
  });
  const cuadre = await correrCuadre(ctx, actor);
  let pdfs: Row = { adjuntos: 0 };
  if (Array.isArray(p.pdfs) && (p.pdfs as unknown[]).length) {
    pdfs = await adjuntarPdfsMigo(ctx, actor, p.pdfs);
  }
  await logSafe(ctx, actor, "MIGO IMPORTAR", parsed.length + " facturas, +" + nNuevas + " nuevas, máx " + maxSeq);
  let contactos: Row | null = null;
  try {
    const extras = raw.map((f) => contactoDeFactura(f)).filter((x): x is NonNullable<typeof x> => !!x);
    if (extras.length) contactos = await rellenarContactosDeFuentes(ctx, actor, extras);
  } catch { /* el import no depende del relleno de contactos */ }
  return { ok: true, importadas: parsed.length, nuevas: nNuevas, actualizadas: nAct, max_seq: maxSeq, cuadre, pdfs, contactos };
}

extend("migo_importar", ADMIN, (p, ctx, ses) => importarFacturas(ctx, ses, p));
extend("migo_adjuntar_pdfs", ADMIN, (p, ctx, ses) => adjuntarPdfsMigo(ctx, actorOf(ses), p.pdfs));
extend("migo_pdfs_adjuntos", ADMIN, async (_p, ctx) => {
  const facturas = await facturasConPdfMigo(ctx);
  return { ok: true, facturas, n: facturas.length };
});
extend("migo_cuadre_hora", ADMIN, async (_p, ctx, ses) => {
  const actor = actorOf(ses);
  const out = await correrCuadre(ctx, actor);
  await logSafe(ctx, actor, "MIGO CUADRE", "links " + n(out.links) + ", flags " + n(out.flags_abiertas));
  try {
    const extras = (await todas(ctx, "beta_migo_facturas_vivo")).map((f) => contactoDeFactura(f)).filter((x): x is NonNullable<typeof x> => !!x);
    if (extras.length) (out as Row).contactos = await rellenarContactosDeFuentes(ctx, actor, extras);
  } catch { /* el cuadre ya quedó */ }
  return out;
});
extend("migo_cuadre_estado", ADMIN, async (_p, ctx) => {
  const facs = await todas(ctx, "beta_migo_facturas_vivo");
  const imps = [...(await todas(ctx, "beta_migo_importes"))].sort((a, b) => s(b.imported_at).localeCompare(s(a.imported_at)));
  const last = imps[0];
  const flags = (await todas(ctx, "beta_ticket_flags")).filter((f) => !f.resuelto && s(f.fuente) === "migo" && n(f.ticket_id) !== NUNCA_TICKET_ID);
  const bor = await todas(ctx, "beta_migo_borradores");
  const pend = bor.filter((b0) => s(b0.estado) === "pendiente");
  const asig = bor.filter((b0) => s(b0.estado) === "asignado");
  return {
    ok: true,
    facturas: facs.length,
    max_seq: facs.reduce((a, r) => Math.max(a, n(r.seq)), 0) || null,
    ultimo_import: last ? { at: s(last.imported_at), n: n(last.n_facturas), max_seq: n(last.max_seq), fuente: s(last.fuente) } : null,
    flags_abiertas: flags.length,
    bandeja: pend.length,
    pendientes_aprobar: asig.length + pend.length,
  };
});

extend("migo_borradores_lista", "any", async (_p, ctx, ses) => {
  const rows = await todas(ctx, "beta_migo_borradores");
  const vivas = rows.filter((b0) => borradorSePuedeVincular(b0.estado));
  const facsLista = [...new Set(rows.map((b0) => s(b0.factura)).filter(Boolean))];
  const linkedFac = await facturasYaVinculadas(ctx, facsLista);
  const sinTicket = (b0: Row) => !s(b0.ticket_clave) && !n(b0.ticket_id) && !linkedFac.has(s(b0.factura));
  const gestiona = puedeGestionarBorradores(ses);
  // Admin: «mias» = ya completadas, pendientes de aprobar (sin ticket).
  // El personal ve las suyas asignadas que aún no tienen ticket.
  // «Facturas sin ticket» (bandeja) queda para las que todavía no se completaron.
  const mias = vivas.filter((b0) => {
    if (!puedeVerBorrador(ses, b0) || !sinTicket(b0)) return false;
    return gestiona ? listoBorrador(b0) : s(b0.estado) === "asignado";
  });
  const bandeja = gestiona ? vivas.filter((b0) => sinTicket(b0) && !listoBorrador(b0)) : [];
  const hoy = ecuadorParts(ctx.now).ymd;
  const vinculados = (gestiona ? rows : rows.filter((b0) => puedeVerBorrador(ses, b0)))
    .filter((b0) => ["vinculado", "aprobado"].includes(s(b0.estado)) && s(b0.ticket_clave) && s(b0.vinculado_at || b0.aprobado_at || b0.updated_at || b0.assigned_at).slice(0, 10) >= fechasDias(hoy, -2)) // TK94: «Vinculadas» solo 2 días; después se ocultan (no se borran)
    .sort((a, b) => s(b.updated_at).localeCompare(s(a.updated_at)))
    .slice(0, 30);
  const pendientes = gestiona ? vivas.filter(sinTicket) : mias;
  const mostrados = [...mias, ...bandeja, ...vinculados, ...pendientes];
  const fechas = mostrados.map((b0) => s(b0.fecha).slice(0, 10)).filter((f) => /^\d{4}-\d{2}-\d{2}$/.test(f)).sort();
  // Ventana: 10 días antes de la factura más vieja que se muestra (los candidatos miran ±3 días).
  const desde = fechasDias(fechas[0] || hoy, -10);
  const tickets = await ticketsParaCuadre(ctx, {
    desde,
    claves: mostrados.flatMap((b0) => clavesDeBorrador(b0)),
    ids: mostrados.map((b0) => n(b0.ticket_id)).filter((x) => x > 0),
  });
  let vivoRows: Row[] = [];
  const facsMostradas = [...new Set(mostrados.map((b0) => s(b0.factura)).filter(Boolean))];
  if (facsMostradas.length && facsMostradas.length <= 400) {
    try {
      vivoRows = (await consultar(ctx.db, "beta_migo_facturas_vivo", { filtros: [{ col: "factura", op: "in", val: facsMostradas }], limite: facsMostradas.length + 8 })).rows;
    } catch { vivoRows = await todas(ctx, "beta_migo_facturas_vivo"); }
  } else {
    vivoRows = await todas(ctx, "beta_migo_facturas_vivo");
  }
  const vivos = new Map(facturasDeFilas(vivoRows).map((f) => [f.factura, f]));
  const catB = await catalogoBorradores(ctx);
  const conPub = (b0: Row, conCand = false) => {
    const vb = vivos.get(s(b0.factura));
    const cands = conCand ? candidatosParaFactura({ factura: s(b0.factura), fecha: s(b0.fecha), cliente: s(b0.cliente), total: n(b0.total), lineas: (Array.isArray(b0.lineas) ? b0.lineas as Row[] : []), ruc: vb?.ruc, email: vb?.email }, tickets) : [];
    const tks = ticketsDeBorrador(b0, tickets, cands);
    const pub = pubBorrador(b0, vivos.get(s(b0.factura)) || null, tks, catB);
    if (conCand) pub.candidatos = cands;
    return pub;
  };
  return {
    ok: true,
    mias: mias.map((b0) => conPub(b0)),
    bandeja: bandeja.map((b0) => conPub(b0, true)),
    vinculados: vinculados.map((b0) => conPub(b0)),
    pendientes: pendientes.map((b0) => conPub(b0)),
  };
});

extend("mb_facturas_borrador", "any", async (_p, ctx, ses) => {
  const { listaFacturasBorrador } = await import("./borradores_asig.ts");
  const items = await listaFacturasBorrador(ctx, ses, ecuadorParts(ctx.now).ymd);
  return { ok: true, items, gestiona: puedeGestionarBorradores(ses), hoy: ecuadorParts(ctx.now).ymd };
});

extend("migo_borrador_get", "any", async (p, ctx, ses) => {
  const fac = facturaNorm(p.factura);
  const b0 = (await todas(ctx, "beta_migo_borradores")).find((x) => s(x.factura) === fac);
  if (!b0) return { error: "No encontré ese borrador" };
  const hoyB = ecuadorParts(ctx.now).ymd;
  if (!puedeVerBorrador(ses, b0, hoyB) && s(b0.estado) !== "pendiente") return { error: "No tienes permiso" };
  if (s(b0.estado) === "pendiente" && !asigDe(b0) && !puedeGestionarBorradores(ses) && !sinAsignarDelDia(b0, hoyB)) return { error: "Esta factura está en la bandeja de admin o recepción" };
  const tickets = await ticketsParaCuadre(ctx);
  const vivo = facturasDeFilas(await todas(ctx, "beta_migo_facturas_vivo")).find((f) => f.factura === fac) || null;
  const cands = (!s(b0.ticket_clave) && !n(b0.ticket_id))
    ? candidatosParaFactura({ factura: s(b0.factura), fecha: s(b0.fecha), cliente: s(b0.cliente), total: n(b0.total), lineas: (Array.isArray(b0.lineas) ? b0.lineas as Row[] : []), ruc: vivo?.ruc, email: vivo?.email }, tickets)
    : [];
  const pub = pubBorrador(b0, vivo, ticketsDeBorrador(b0, tickets, cands), await catalogoBorradores(ctx));
  // TK98: en los que no cuadran, qué SKU/línea hace la diferencia.
  const facL = (vivo && Array.isArray(vivo.lineas) && vivo.lineas.length ? vivo.lineas : (Array.isArray(b0.lineas) ? b0.lineas : [])) as Row[];
  const { catalogo: catC, aliases: alC } = await datosCuadre(ctx);
  for (const c of cands as (Row & { claves: string[]; cuadra: boolean })[]) {
    if (c.cuadra || !facL.length) continue;
    const tks = c.claves.map((k) => tickets.find((t) => s(t.clave) === k || s(t.so_num) === k)).filter(Boolean) as Row[];
    const dif = difPorSku(facL, tks, catC, alC);
    if (dif.length) { c.dif_sku = dif; c.motivo = (s(c.motivo) ? s(c.motivo) + " " : "") + dif.join(" · "); }
  }
  if (cands.length) pub.candidatos = cands;
  // TK132: todo lo que trae el RIDE (el contacto sale solo para quien puede verlo: redactar).
  try { const { clienteDeFactura } = await import("./cliente_factura.ts"); const c = await clienteDeFactura(ctx, fac); if (c) pub.cliente_datos = c; } catch { /* sin datos */ }
  return { ok: true, borrador: pub };
});

extend("migo_borrador_guardar", "any", async (p, ctx, ses) => {
  const fac = facturaNorm(p.factura);
  const b0 = (await todas(ctx, "beta_migo_borradores")).find((x) => s(x.factura) === fac);
  if (!b0) return { error: "No encontré ese borrador" };
  if (!borradorSePuedeVincular(b0.estado)) return { error: "Ese borrador ya no se edita" };
  if (!puedeVerBorrador(ses, b0, ecuadorParts(ctx.now).ymd)) return { error: "No tienes permiso" };
  const prev = (b0.datos && typeof b0.datos === "object" ? b0.datos : {}) as Row;
  const datos = { ...prev, ...((p.datos && typeof p.datos === "object" ? p.datos : {}) as Row) };
  const patch: Row = { datos, updated_at: ctx.now.toISOString() };
  if (p.nota != null) patch.nota = s(p.nota).slice(0, 500);
  if (Array.isArray(p.lineas)) patch.lineas = p.lineas;
  await ctx.db.write(actorOf(ses), "beta_migo_borradores", "update", { factura: fac }, patch);
  return { ok: true };
});

extend("migo_borrador_asignar", "any", async (p, ctx, ses) => {
  if (!puedeGestionarBorradores(ses)) return { error: "No tienes permiso" };
  const fac = facturaNorm(p.factura);
  const b0 = (await todas(ctx, "beta_migo_borradores")).find((x) => s(x.factura) === fac);
  if (!b0) return { error: "No encontré ese borrador" };
  if (!borradorSePuedeVincular(b0.estado)) return { error: "Ese borrador ya no se asigna" };
  const quien = s(p.asignado_a).trim();
  if (/^vacante$/i.test(quien)) return { error: "«Vacante» no es una persona: elige una cosmetóloga" };
  if (!quien) return { error: "Indica la cosmetóloga" };
  const now = ctx.now.toISOString();
  await ctx.db.write(actorOf(ses), "beta_migo_borradores", "update", { factura: fac }, {
    estado: "asignado", asignado_a: quien, asignado_por: actorOf(ses), assigned_at: now, updated_at: now,
  });
  return { ok: true };
});


extend("migo_borrador_buscar", ADMIN, async (p, ctx, _ses) => {
  const q = s(p.q).trim().toLowerCase();
  if (q.length < 2) return { ok: true, items: [] };
  const pal = q.split(/\s+/).filter(Boolean).slice(0, 5);
  const items = [];
  for (const t of await ticketsParaCuadre(ctx)) {
    if (!ticketClaveValida(t) || exentoCuadre(t)) continue;
    const blob = (s(t.clave || t.so_num) + " " + s(t.nombre) + " " + s(t.apellido) + " " + s(t.atendido_por)).toLowerCase();
    if (!pal.every((w) => blob.includes(w))) continue;
    const fac = s(t.facturaBeta || t.fac_7);
    items.push({
      id: n(t.id), clave: s(t.clave || t.so_num), nombre: (s(t.nombre) + " " + s(t.apellido)).trim(),
      fecha: s(t.fecha).slice(0, 10), total: n(t.estimado), cosmetologa: s(t.atendido_por),
      factura: fac && !/sin/i.test(fac) ? fac : "",
    });
    if (items.length >= 20) break;
  }
  return { ok: true, items };
});

extend("migo_borrador_vincular", ADMIN, async (p, ctx, ses) => {
  const fac = facturaNorm(p.factura);
  const b0 = (await todas(ctx, "beta_migo_borradores")).find((x) => s(x.factura) === fac);
  if (!b0) return { error: "No encontré ese borrador" };
  const ya = clavesDeBorrador(b0);
  const est = estadoBorrador(b0.estado);
  if (est !== "vinculado" && !borradorSePuedeVincular(b0.estado)) return { error: mensajeNoVincula(b0.estado, ya) };
  const raw = Array.isArray(p.tickets) ? p.tickets as unknown[] : (p.ticket_clave || p.ticket_id ? [p.ticket_clave || p.ticket_id] : []);
  const want = raw.map((x) => s(x)).filter(Boolean);
  if (!want.length) return { error: "Elige un ticket para vincular" };
  const todos = await ticketsParaCuadre(ctx);
  const picks: Row[] = [];
  for (const w of want) {
    const hit = todos.find((t) => s(t.clave) === w || s(t.so_num) === w || s(t.id) === w || s(t.sheet_row) === w);
    if (!hit) return { error: "No encontré el ticket " + w };
    if (n(hit.id) === NUNCA_TICKET_ID || !ticketClaveValida(hit)) return { error: "Ese ticket no se vincula" };
    picks.push(hit);
  }
  const actor = actorOf(ses);
  const now = ctx.now.toISOString();
  const pedidas = picks.map((t) => s(t.clave) || s(t.so_num));
  if (est === "vinculado") {
    const have = new Set(ya);
    if (pedidas.every((k) => have.has(k))) {
      return { ok: true, ya_vinculado: true, vinculado: true, factura: fac, ticket_clave: ya[0] || pedidas[0], tickets: ya.length ? ya : pedidas, mensaje: mensajeNoVincula("vinculado", ya.length ? ya : pedidas) };
    }
  }
  const claves = est === "vinculado" ? ya.concat(pedidas.filter((k) => !ya.includes(k))) : pedidas;
  const porEscribir = est === "vinculado" ? picks.filter((t) => !ya.includes(s(t.clave) || s(t.so_num))) : picks;
  for (const tk of porEscribir) {
    const clave = s(tk.clave) || claveDe(tk, leerSerie(tk, "so_num"));
    try {
      const cab = (await todas(ctx, "beta_tickets")).find((c) => s(c.clave) === clave);
      const prev = { ...((cab?.datos && typeof cab.datos === "object" ? cab.datos : {}) as Row) };
      const datos = { ...prev, factura: fac, forma_pago: prev.forma_pago || formaDeTicket(tk, prev, s(b0.forma)) };
      if (cab) await ctx.db.write(actor, "beta_tickets", "update", { clave }, { datos, updated_at: now, actualizado_por: actor });
      else await ctx.db.write(actor, "beta_tickets", "insert", {}, { clave, sheet_row: tk.sheet_row ?? null, datos, actualizado_por: actor, updated_at: now });
    } catch { /* overlay; no tocar Sheets */ }
  }
  const datosB = { ...((b0.datos && typeof b0.datos === "object" ? b0.datos : {}) as Row), tickets_vinculados: claves };
  const updB: Row = {
    estado: "vinculado", ticket_id: n(b0.ticket_id) || n(picks[0].id) || null, ticket_clave: s(b0.ticket_clave) || claves[0],
    aprobado_por: actor, aprobado_at: now, updated_at: now,
    nota: claves.length > 1 ? "vinculada a " + claves.join(" + ") : (s(b0.nota) || "vinculada a " + claves[0]),
    datos: datosB, tickets_vinculados: claves,
  };
  try {
    await ctx.db.write(actor, "beta_migo_borradores", "update", { factura: fac }, updB);
  } catch {
    delete updB.tickets_vinculados;
    await ctx.db.write(actor, "beta_migo_borradores", "update", { factura: fac }, updB);
  }
  await correrCuadre(ctx, actor);
  await logSafe(ctx, actor, "MIGO BORRADOR", "vinculó " + fac + " → " + claves.join(" + "));
  return { ok: true, vinculado: true, factura: fac, ticket_clave: claves[0], tickets: claves };
});

// TK98: diferencia por SKU de la combinación marcada en «Vincular ticket».
extend("migo_dif_sku", ADMIN, async (p, ctx) => {
  const fac = facturaNorm(p.factura);
  const b0 = (await todas(ctx, "beta_migo_borradores")).find((x) => s(x.factura) === fac);
  const vivo = facturasDeFilas(await todas(ctx, "beta_migo_facturas_vivo")).find((f) => f.factura === fac) || null;
  const facL = (vivo && vivo.lineas.length ? vivo.lineas : (Array.isArray(b0?.lineas) ? b0!.lineas : [])) as Row[];
  if (!facL.length) return { ok: true, dif: [] };
  const want = (Array.isArray(p.tickets) ? p.tickets as unknown[] : []).map((x) => s(x)).filter(Boolean);
  const todos = await ticketsParaCuadre(ctx);
  const tks = want.map((k) => todos.find((t) => s(t.clave) === k || s(t.so_num) === k)).filter(Boolean) as Row[];
  const { catalogo: catD, aliases: alD } = await datosCuadre(ctx);
  return { ok: true, dif: difPorSku(facL, tks, catD, alD) };
});

extend("migo_borrador_descartar", ADMIN, async (p, ctx, ses) => {

  const fac = facturaNorm(p.factura);
  const b0 = (await todas(ctx, "beta_migo_borradores")).find((x) => s(x.factura) === fac);
  if (!b0) return { error: "No encontré ese borrador" };
  if (!borradorSePuedeVincular(b0.estado)) return { error: "Ese borrador ya no se descarta" };
  const now = ctx.now.toISOString();
  await ctx.db.write(actorOf(ses), "beta_migo_borradores", "update", { factura: fac }, {
    estado: "descartado", nota: s(p.nota).slice(0, 300) || s(b0.nota), updated_at: now,
  });
  return { ok: true };
});

extend("migo_borrador_aprobar", "any", async (p, ctx, ses) => {
  const fac = facturaNorm(p.factura);
  const b0 = (await todas(ctx, "beta_migo_borradores")).find((x) => s(x.factura) === fac);
  if (!b0) return { error: "No encontré ese borrador" };
  if (!borradorSePuedeVincular(b0.estado)) return { error: "Ese borrador ya no se aprueba" };
  if (!esAdmin(ses.rol)) return { error: "Solo una administradora puede aprobar el ticket. Tu completar queda pendiente de aprobar." };
  const d = { ...((b0.datos && typeof b0.datos === "object" ? b0.datos : {}) as Row), ...((p.datos && typeof p.datos === "object" ? p.datos : {}) as Row) };
  const { exigeJustificacionDescuento, descuentosDeFactura } = await import("./cuadre_lineas.ts");
  const just = s(p.justificacion_descuento) || s(d.justificacion_descuento);
  const descFac = descuentosDeFactura({ descuento: n(b0.descuento), lineas: Array.isArray(b0.lineas) ? b0.lineas as Row[] : [] });
  const errJ = exigeJustificacionDescuento(descFac.hayDescuento ? Math.max(descFac.descuentoLineasCon, descFac.descuentoCabeceraSin, 1) : 0, just);
  if (errJ) return { error: errJ };
  if (just.trim()) d.justificacion_descuento = just.trim().slice(0, 400);
  const nom = splitCliente(s(d.nombre) && s(d.apellido) ? s(d.nombre) + " " + s(d.apellido) : b0.cliente);
  const cosm = s(p.cosmetologa) || s(d.cosmetologa) || asigDe(b0);
  if (!cosm) return { error: "Asigna una cosmetóloga antes de aprobar" };
  const creado = await crearTicket({
    token: ses.token,
    nombre: nom.nombre, apellido: nom.apellido, cedula: s(d.cedula), _factura_cliente: fac,
    cosmetologa: cosm, estimado: n(b0.total),
    notas: s(d.notas) || s(d.notas_generales) || s(p.notas) || s(b0.nota),
    justificacion_descuento: just,
    recomendaciones: s(d.recomendaciones),
    facial: s(d.facial) || s(d.facial_hecho),
    extras: s(d.extras) || s(d.servicios_adicionales) || s(d.cabina),
    fechaRetorno: s(d.retorno) || s(d.fecha_retorno),
    ignorar_borrador: true,
  }, ctx, ses) as Row;
  if (creado.error || creado.ok === false) return creado;
  const actor = actorOf(ses);
  const now = ctx.now.toISOString();
  const tid = n(creado.id);
  const clave = s(creado.so_num) || s(creado.beta_num);
  // DEV-100: borrador de una factura emitida SIN cobro: el ticket nace facturado pero «Por cobrar» (sin cob, sin fac_7 ni forma).
  let sinCobro = false;
  try { sinCobro = facturaSinCobro((await todas(ctx, "beta_migo_facturas_vivo")).find((x) => s(x.factura) === fac)); } catch { sinCobro = false; }
  if (tid) {
    await ctx.db.write(actor, "tickets", "update", { id: tid }, sinCobro
      ? { fac: true, cob: false }
      : { fac: true, fac_7: String(facSeq(fac) || ""), cob: true, comp: formaAComp(b0.forma) });
  }
  try {
    const cab = (await todas(ctx, "beta_tickets")).find((c) => s(c.clave) === clave);
    const datos = { ...((cab?.datos || {}) as Row), factura: fac, atendio: cosm, ...(sinCobro ? { factura_sin_cobro: true } : {}) };
    if (cab) await ctx.db.write(actor, "beta_tickets", "update", { clave }, { datos, updated_at: now, actualizado_por: actor });
    else await ctx.db.write(actor, "beta_tickets", "insert", {}, { clave, datos, actualizado_por: actor, updated_at: now });
  } catch { /* overlay opcional */ }
  try { await lineasDeFacturaATicket(ctx, actor, fac, { ...creado, clave, id: tid, so_num: creado.so_num }); } catch { /* el ticket ya quedó; el cuadre avisa */ }
  await ctx.db.write(actor, "beta_migo_borradores", "update", { factura: fac }, {
    estado: "aprobado", ticket_id: tid || null, ticket_clave: clave, aprobado_por: actor, aprobado_at: now, updated_at: now,
    datos: d,
  });
  await correrCuadre(ctx, actor);
  await logSafe(ctx, actor, "MIGO BORRADOR", "aprobó " + fac + " → " + clave);
  return { ok: true, ticket: creado.beta_num || clave, so_num: creado.so_num, id: tid, factura: fac };
});

extend("migo_borradores_reasignar", ADMIN, async (_p, ctx, ses) => {
  const r = await asignarBorradoresAbiertos(ctx, actorOf(ses));
  return { ok: true, ...r };
});

export async function ofrecerBorradorMigo(ctx: Ctx, p: Row): Promise<Row | null> {
  const bor = await todas(ctx, "beta_migo_borradores");
  const hit = ofertaBorrador(bor, {
    nombre: p.nombre, apellido: p.apellido, estimado: p.estimado,
    fecha: s(p.fecha) || ecuadorParts(ctx.now).ymd, factura: p.factura || p.fac_7 || p.fac,
  });
  return hit ? pubBorrador(hit) : null;
}

/**
 * TK96: el ticket que nace de un borrador lleva EXACTAMENTE las líneas de la factura (SKU, cantidad, precio
 * unitario con IVA), sin promos ni descuentos automáticos: el total del ticket es el de la factura. Solo escribe
 * la beta (beta_tickets / beta_ticket_lineas); no mueve stock ni toca Sheets.
 */
export async function lineasDeFacturaATicket(ctx: Ctx, actor: string, factura: string, ticket: Row): Promise<{ ok: boolean; total?: number; lineas?: number }> {
  const fac = facturaNorm(factura);
  // DEV-69: lecturas filtradas. Bajar facturas/borradores/tickets/líneas ENTEROS agotaba el CPU de la función (CPU Time exceeded)
  // y mataba la escritura a medias: quedaba lineas_beta=true sin líneas.
  const unaFila = async (tabla: string, col: string, val: string): Promise<Row[]> => {
    try { return (await consultar(ctx.db, tabla, { filtros: [{ col, op: "eq", val }] })).rows; } catch { return []; }
  };
  let filasVivo = await unaFila("beta_migo_facturas_vivo", "factura", fac);
  if (!filasVivo.length) filasVivo = await todas(ctx, "beta_migo_facturas_vivo");
  const vivo = facturasDeFilas(filasVivo).find((f) => f.factura === fac);
  let borr = await unaFila("beta_migo_borradores", "factura", fac);
  if (!borr.length) borr = await todas(ctx, "beta_migo_borradores");
  const b0 = borr.find((x) => s(x.factura) === fac);
  const fuente = (vivo && Array.isArray(vivo.lineas) && vivo.lineas.length ? vivo.lineas : (Array.isArray(b0?.lineas) ? b0!.lineas : [])) as Row[];
  if (!fuente.length) return { ok: false };
  const armado = lineasBorradorDeFactura(fuente, await catalogoBorradores(ctx), { descuento: n(vivo?.descuento ?? b0?.descuento), lineas: fuente });
  const clave = s(ticket.clave) || claveDe(ticket, leerSerie(ticket, "so_num"));
  if (!clave) return { ok: false };
  const now = ctx.now.toISOString();
  const descCab = n(armado.descuento_cabecera_con);
  const total = armado.total;
  const subtotal = Math.round((total / 1.15) * 100) / 100;
  let cabs = await unaFila("beta_tickets", "clave", clave);
  if (!cabs.length) cabs = (await todas(ctx, "beta_tickets")).filter((c) => s(c.clave) === clave);
  const cab = cabs[0];
  const hist = [...(Array.isArray(cab?.historial) ? cab!.historial as Row[] : []), { fecha: now, actor, accion: "factura Migo", detalle: "líneas de la factura " + fac, total }].slice(-100);
  const fila: Row = {
    lineas_beta: true, subtotal, iva: Math.round((total - subtotal) * 100) / 100, total,
    descuento_tipo: descCab > 0.004 ? "$" : null, descuento_valor: descCab > 0.004 ? descCab : 0, descuento_monto: descCab, promo_nombre: null, promo_monto: 0,
    datos: { ...((cab?.datos || {}) as Row), factura: fac }, historial: hist, actualizado_por: actor, updated_at: now,
  };
  // DEV-69, atómico: 1) la cabecera existe y NO dice lineas_beta; 2) se escriben las líneas; 3) recién al final se prende lineas_beta con los totales.
  // Si la función muere en medio (CPU, red), el ticket queda sin bandera y sigue contando con lo que guardó, nunca con «cero líneas».
  if (cab) {
    if (cab.lineas_beta === true) await ctx.db.write(actor, "beta_tickets", "update", { clave }, { lineas_beta: false, updated_at: now, actualizado_por: actor });
  } else await ctx.db.write(actor, "beta_tickets", "insert", {}, { clave, sheet_row: ticket.sheet_row ?? null, datos: fila.datos, actualizado_por: actor, updated_at: now });
  for (const l of await unaFila("beta_ticket_lineas", "ticket_clave", clave)) await ctx.db.write(actor, "beta_ticket_lineas", "delete", { id: l.id }, null);
  let i = 0;
  let cjLinea: Row | null = null;
  // TK112: si el ticket usa una sesión de paquete, su línea de canje en $0 va aunque las demás salgan de la factura.
  try {
    let full: Row = ticket;
    if (n(ticket.id)) { const f1 = await unaFila("tickets", "id", String(n(ticket.id))); if (f1[0]) full = f1[0]; }
    const tk = { ...full, ...ticket, paquete: s(ticket.paquete) || s(full.paquete), facial_hecho: s(ticket.facial_hecho) || s(full.facial_hecho), timestamp: s(ticket.timestamp) || s(full.timestamp) };
    const paqs = await paquetesDe(ctx.db, normCedula(s(tk.id_3 || tk.cedula)), normNombre(s(tk.nombre) + " " + s(tk.apellido)));
    cjLinea = lineaCanjeFaltante(tk, lineasTicketDeBorrador(armado.lineas) as unknown as Row[], paqs);
    // DEV-165: no duplicar en este ticket el canje que corresponde a otro ticket de la misma clienta ese día.
    if (cjLinea) {
      const { cargarCanjesDia, canjeYaEnOtroTicket } = await import("./canje_atribucion.ts");
      const dia = s(tk.timestamp).replace(" ", "T").slice(0, 10);
      const ctxCanje = await cargarCanjesDia(ctx.db, [dia]);
      if (canjeYaEnOtroTicket(tk, paqs, ctxCanje)) cjLinea = null;
    }
  } catch { /* sin paquete: el cuadre lo marca en amarillo */ }
  // TK2033: con canje de paquete, la línea del mismo facial con monto parcial es la «Diferencia por mejora de paquete» (servicio, comisión $0).
  const lineasT = cjLinea ? aDiferenciaMejora(lineasTicketDeBorrador(armado.lineas) as unknown as Row[], cjLinea) : lineasTicketDeBorrador(armado.lineas);
  // TK-SO-2078: si la factura ya trae ese facial cobrado, no se deja también la línea de canje $0 del mismo SKU.
  if (cjLinea && canjeDuplicadoPorFactura(cjLinea, lineasT)) cjLinea = null;
  if (cjLinea) {
    await ctx.db.write(actor, "beta_ticket_lineas", "insert", {}, { id: crypto.randomUUID(), ticket_clave: clave, orden: ++i, ...cjLinea });
    await logSafe(ctx, actor, "LINEA CANJE PAQUETE", clave + " · " + s(cjLinea.nombre) + " · $0");
  }
  for (const l of lineasT) {
    await ctx.db.write(actor, "beta_ticket_lineas", "insert", {}, { id: crypto.randomUUID(), ticket_clave: clave, orden: ++i, ...l });
  }
  // Solo si se escribió al menos una línea se prende la bandera; si no, el ticket sigue como estaba (sin lineas_beta).
  if (i > 0) await ctx.db.write(actor, "beta_tickets", "update", { clave }, fila);
  else { await logSafe(ctx, actor, "MIGO LINEAS SIN ESCRIBIR", clave + " ← " + fac + " · sin líneas, no se activa lineas_beta"); return { ok: false }; }
  await logSafe(ctx, actor, "MIGO BORRADOR LINEAS", clave + " ← " + fac + " · " + armado.lineas.length + " líneas · $" + total.toFixed(2));
  // DEV-74: las líneas de la factura son la venta real: el stock se ajusta a ellas (antes no se movía nada → TK-SO-2106).
  try {
    let fila: Row = ticket;
    if (n(ticket.id)) { const f1 = await unaFila("tickets", "id", String(n(ticket.id))); if (f1[0]) fila = { ...f1[0], ...ticket, orig: f1[0].orig ?? ticket.orig, timestamp: f1[0].timestamp ?? ticket.timestamp }; }
    const { sincronizarStockTicket } = await import("./stock_ticket.ts");
    await sincronizarStockTicket(ctx.db, actor, fila, ctx.now, { despues: lineasT as unknown as { tipo?: string; sku: string; cantidad: number }[], nota: "factura " + fac });
  } catch (e) { await logSafe(ctx, actor, "STOCK TICKET ERROR", clave + " ← " + fac + " · " + (e instanceof Error ? e.message : String(e)).slice(0, 300)); }
  // TK110: la venta de paquete de la factura crea su paquete si falta (idempotente).
  try { const pq = await asegurarPaquetesVenta(ctx, actor, ticket, lineasTicketDeBorrador(armado.lineas), fac); if (pq.length) await logSafe(ctx, actor, "PAQUETE VENTA", clave + " → " + pq.join(", ")); } catch { /* sin paquete no frena el ticket */ }
  return { ok: true, total, lineas: armado.lineas.length };
}

export async function vincularBorradorATicket(ctx: Ctx, ses: Ses, factura: string, ticket: Row): Promise<Row> {
  const fac = facturaNorm(factura);
  const b0 = (await todas(ctx, "beta_migo_borradores")).find((x) => s(x.factura) === fac);
  if (!b0) return { error: "No encontré ese borrador" };
  const ya = clavesDeBorrador(b0);
  const est = estadoBorrador(b0.estado);
  const actor = actorOf(ses);
  const now = ctx.now.toISOString();
  const clave = claveDe(ticket, leerSerie(ticket, "so_num"));
  if (est === "vinculado") {
    if (ya.includes(clave)) return { ok: true, ya_vinculado: true, vinculado: true, factura: fac, clave, tickets: ya, mensaje: mensajeNoVincula("vinculado", ya) };
    // se puede sumar este ticket a los que ya tiene la factura (sigue abajo)
  } else if (!borradorSePuedeVincular(b0.estado)) {
    return { error: mensajeNoVincula(b0.estado, ya) };
  }
  if (n(ticket.id)) {
    await ctx.db.write(actor, "tickets", "update", { id: ticket.id }, {
      fac: true, fac_7: String(facSeq(fac) || ticket.fac_7 || ""),
    });
  }
  try {
    const cab = (await todas(ctx, "beta_tickets")).find((c) => s(c.clave) === clave);
    const datos = { ...((cab?.datos || {}) as Row), factura: fac };
    if (cab) await ctx.db.write(actor, "beta_tickets", "update", { clave }, { datos, updated_at: now, actualizado_por: actor });
    else await ctx.db.write(actor, "beta_tickets", "insert", {}, { clave, sheet_row: ticket.sheet_row ?? null, datos, actualizado_por: actor, updated_at: now });
  } catch { /* */ }
  await ctx.db.write(actor, "beta_migo_borradores", "update", { factura: fac }, {
    estado: "vinculado", ticket_id: ticket.id ?? null, ticket_clave: clave, aprobado_por: actor, aprobado_at: now, updated_at: now,
    nota: s(b0.nota) || "vinculado al crear el ticket",
    // TK2033: sin cosmetóloga (o en «Vacante»), la factura queda con quien atendió el ticket.
    ...(!asigDe(b0) && s(ticket.atendido_por || ticket.cosmetologa) ? { asignado_a: s(ticket.atendido_por || ticket.cosmetologa), asignado_por: actor, assigned_at: now } : {}),
  });
  await correrCuadre(ctx, actor);
  return { ok: true, vinculado: true, factura: fac, clave };
}

export { KIND_ID, pubBorrador };

/** TK210: dry-run de la ventana ±3 días sobre los últimos N días. Solo lectura: no escribe vínculos. */
export async function dryRunVentana(ctx: Ctx, dias = 14): Promise<Row> {
  const tickets = await ticketsParaCuadre(ctx);
  const facturas = facturasDeFilas(await todas(ctx, "beta_migo_facturas_vivo"));
  const hoy = ecuadorParts(ctx.now).ymd;
  const desde = fechasDias(hoy, -dias);
  let captura: Row | null = null;
  const datos = await datosCuadre(ctx);
  const actuales = cruzar(facturas, tickets, { ...datos, ventana: false });
  cruzar(facturas, tickets, { ...datos, ventana: { desde: "" }, onVentana: (r) => { captura = r as unknown as Row; } });
  const ya = new Set(actuales.map((L) => L.factura));
  const yaTk = new Set(actuales.map((L) => L.ticket_id));
  const pub = (c: Row) => ({
    factura: s(c.factura), fecha_factura: s(c.fecha_factura), tickets: c.claves, ticket_ids: c.ticket_ids,
    senales: c.senales, dias: c.dias, suma: c.suma, total_factura: c.total_factura, confianza: c.confianza, motivo: c.motivo,
    ...(c.razon ? { razon: c.razon } : {}),
  });
  const cap = (captura || { links: [], sugerencias: [] }) as Row;
  const enRango = (c: Row) => s(c.fecha_factura) >= desde && !ya.has(s(c.factura)) && !(c.ticket_ids as number[]).some((id) => yaTk.has(id));
  return {
    ok: true, dry_run: true, desde, hasta: hoy, facturas_revisadas: facturas.filter((f) => f.fecha >= desde).length,
    vincularia: (cap.links as Row[]).filter(enRango).map(pub),
    sugerencias: (cap.sugerencias as Row[]).filter(enRango).map(pub),
  };
}

extend("migo_ventana_dryrun", ADMIN, async (p, ctx) => dryRunVentana(ctx, Math.min(60, Math.max(1, n(p.dias) || 14))));
