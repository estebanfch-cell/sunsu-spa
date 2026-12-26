// 💵 Pagos + caja chica (TK19). Todo en tablas beta_* (beta_pagos, beta_caja_movimientos, beta_caja_cierres):
// la caja de la hoja (caja_chica) se LEE para arrancar con su saldo, nunca se escribe.
import { archivoPorId } from "./db.ts";
import { extend } from "./handlers.ts";
import type { Ctx, Ses } from "./lib.ts";
import { actorOf, guardarArchivo, logAccion } from "./lib.ts";
import { acceso, esAdmin, matrizDe } from "./permisos.ts";
import { b, n, round2, s, saldoPendiente, ymdUtc, type Row } from "./domain.ts";
import { ticketPorClave, agregarComprobante, archivoIdDe, compsVivos, esPagoDirecto, estaCobrado, fotoPendienteDe, vincularComprobante } from "./tickets_beta_api.ts";
import { veTicket } from "./inline_api.ts";
import { claveDe } from "./ticket_beta.ts";
import { consultar } from "./query.ts";
import { ventanaPgLista } from "./lote.ts";
import { leerSerie } from "./series.ts";
import { CATEGORIAS_GASTO, ENTRAN, desdeApertura, desdeUltimoCuadre, efectivoMigoPorRegistrar, reconciliarEfectivoMigo, refMigo, ETQ_CAJA, ETQ_METODO, METODOS, MOV_PERSONAL, SALEN, estadoCobro, filasPagoLegado, metodosPago, montoDe, montoMigoDelTicket, pagosDe, pagosLegadoSinDuplicar, saldoDe } from "./pagos_caja.ts";

async function todas(ctx: Ctx, t: string): Promise<Row[]> { try { return await ctx.db.all(t); } catch { return []; } }
async function hay(ctx: Ctx): Promise<boolean> { try { await ctx.db.all("beta_caja_movimientos"); return true; } catch { return false; } }
const FALTA = "Falta aplicar 20261117_beta_pagos_caja.sql";
async function puedeCaja(ctx: Ctx, ses: Ses): Promise<boolean> { return esAdmin(ses.rol) || acceso(ses.rol, "caja", await matrizDe(ctx.db)) !== "no"; }
async function puedeTickets(ctx: Ctx, ses: Ses): Promise<boolean> { return esAdmin(ses.rol) || acceso(ses.rol, "tickets", await matrizDe(ctx.db)) !== "no"; }
const ec = (d: Date) => new Date(d.getTime() - 5 * 3600000).toISOString().slice(0, 10);
const diaEc = (iso: unknown) => { const t = Date.parse(s(iso)); return Number.isFinite(t) ? ec(new Date(t)) : ""; };

async function movCaja(ctx: Ctx, ses: Ses, row: Row): Promise<Row> {
  const id = crypto.randomUUID();
  await ctx.db.write(actorOf(ses), "beta_caja_movimientos", "insert", {}, { id, fecha: ctx.now.toISOString(), registrado_por: s(ses.name) || actorOf(ses), ...row });
  return { id, ...row };
}
/**
 * DEV-102: mete a la caja el efectivo de las facturas Migo que aún no está (ver efectivoMigoPorRegistrar)
 * y concilia los MIGO:* ya registrados si la factura cambió de forma de pago.
 * Devuelve la lista de movimientos actualizada. Nunca rompe la pantalla: si algo falla, deja la caja como estaba.
 */
async function syncEfectivoMigo(ctx: Ctx, movs: Row[]): Promise<Row[]> {
  const ap = movs.find((m) => s(m.tipo) === "apertura" && m.anulado !== true);
  if (!ap) return movs;
  // DEV-102b: nunca antes del último cuadre (el reinicio de caja del 15/12 ya incluye todo lo anterior).
  const desde = [desdeApertura(ap, diaEc), desdeUltimoCuadre(movs, diaEc)].sort().pop() as string;
  let facturas: Row[] = [];
  try {
    facturas = (await consultar(ctx.db, "beta_migo_facturas_vivo", { cols: ["factura", "fecha", "cliente", "total", "forma", "formas_pago"], filtros: [{ col: "fecha", op: "gte", val: desde }] })).rows;
  } catch { return movs; }
  let escribio = false;
  const ajustes = reconciliarEfectivoMigo(facturas, movs, desde);
  for (const a of ajustes) {
    try {
      if (a.accion === "anular") {
        await ctx.db.write("sistema", "beta_caja_movimientos", "update", { id: a.id }, {
          anulado: true, anulado_por: "sistema", anulado_motivo: a.motivo, anulado_at: ctx.now.toISOString(),
        });
        await logAccion(ctx.db, "sistema", "CAJA EFECTIVO MIGO ANULAR", a.ref + " · " + a.motivo);
      } else if (a.accion === "ajustar") {
        await ctx.db.write("sistema", "beta_caja_movimientos", "update", { id: a.id }, {
          entrada: a.entradaDespues, detalle: s((movs.find((m) => s(m.id) === a.id) || {}).detalle) + " · ajuste " + a.motivo,
        });
        await logAccion(ctx.db, "sistema", "CAJA EFECTIVO MIGO AJUSTE", a.ref + " · " + a.motivo);
      } else if (a.accion === "reactivar") {
        await ctx.db.write("sistema", "beta_caja_movimientos", "update", { id: a.id }, {
          anulado: false, anulado_por: null, anulado_motivo: null, anulado_at: null, entrada: a.entradaDespues,
        });
        await logAccion(ctx.db, "sistema", "CAJA EFECTIVO MIGO REACTIVAR", a.ref + " · " + a.motivo);
      }
      escribio = true;
    } catch { /* otro dispositivo concilió a la vez */ }
  }
  if (escribio) movs = await todas(ctx, "beta_caja_movimientos");
  // Un pago en efectivo registrado con «Cobrar» (beta_pagos) ya metió esa plata: no se cuenta otra vez la factura del ticket.
  const yaEnCaja = new Set<string>();
  const ef = (await todas(ctx, "beta_pagos")).filter((p) => s(p.metodo) === "efectivo" && p.anulado !== true && s(p.caja_mov_id));
  if (ef.length) {
    const cabs = await todas(ctx, "beta_tickets");
    let links: Row[] = [];
    try { links = await todas(ctx, "beta_cuadre_link"); } catch { links = []; }
    let tks: Row[] = [];
    if (links.length) { try { tks = await todas(ctx, "tickets"); } catch { tks = []; } }
    for (const p of ef) {
      // DEV-158: el pago en efectivo ya metió esa plata, sea cual sea la forma de la factura (una factura «mixto»
      // también trae efectivo) y aunque la factura solo esté en datos.factura o en el cruce (pago_migo llega después).
      for (const r of facturasDelTicket(s(p.ticket_clave), p.ticket_id, cabs, links, tks)) yaEnCaja.add(r);
    }
  }
  const nuevos = efectivoMigoPorRegistrar(facturas, movs, desde, yaEnCaja);
  if (!nuevos.length) return movs;
  const out = movs.slice();
  for (const x of nuevos) {
    const t = Math.min(ctx.now.getTime(), Date.parse(s(x.fecha) + "T17:00:00Z"));
    const row: Row = { id: crypto.randomUUID(), fecha: new Date(Number.isFinite(t) ? t : ctx.now.getTime()).toISOString(), tipo: "efectivo_ticket", entrada: n(x.entrada), salida: 0, detalle: s(x.detalle), quien: "Migo", ref: s(x.ref), registrado_por: "Sistema (factura Migo)" };
    try {
      await ctx.db.write("sistema", "beta_caja_movimientos", "insert", {}, row);
      out.push(row);
      await logAccion(ctx.db, "sistema", "CAJA EFECTIVO MIGO", "$" + n(x.entrada).toFixed(2) + " · " + s(x.detalle));
    } catch { /* otro dispositivo lo insertó a la vez (índice único por ref MIGO:) */ }
  }
  return out;
}
/** Saldo del ticket = total − (lo cobrado en el sistema anterior) − pagos de la beta. */
async function formasPagoMigo(ctx: Ctx, fac7: unknown): Promise<Row[] | undefined> {
  const dig = s(fac7).replace(/\.0+$/, "").replace(/\D/g, "").replace(/^0+/, "");
  if (!dig) return undefined;
  const pad = dig.padStart(9, "0");
  const es = (f: unknown) => s(f).replace(/\D/g, "").slice(-9) === pad;
  // TK91: el import vivo (Cobros Realizados) trae cada forma con su monto.
  try {
    const v = (await consultar(ctx.db, "beta_migo_facturas_vivo", { cols: ["factura", "formas_pago"], filtros: [{ op: "palabras", cols: ["factura"], val: [pad] }], limite: 3 })).rows.find((x) => es(x.factura));
    const fp = v && Array.isArray(v.formas_pago) ? (v.formas_pago as Row[]).filter((f) => n(f.valor) > 0) : [];
    if (fp.length) return fp;
  } catch { /* columna aún no aplicada */ }
  try {
    const hit = (await consultar(ctx.db, "beta_migo_facturas", { cols: ["factura", "formas_pago"], filtros: [{ op: "palabras", cols: ["factura"], val: [pad] }], limite: 5 })).rows.find((x) => es(x.factura));
    const fp = hit && Array.isArray(hit.formas_pago) ? hit.formas_pago as Row[] : [];
    if (fp.length) return fp;
  } catch { /* tabla no disponible en pruebas */ }
  try {
    const v = (await consultar(ctx.db, "beta_migo_facturas_vivo", { cols: ["factura", "forma", "total"], filtros: [{ op: "palabras", cols: ["factura"], val: [pad] }], limite: 3 })).rows.find((x) => es(x.factura));
    if (v && s(v.forma)) return [{ forma: s(v.forma), valor: n(v.total) }];
  } catch { /* sin vivo */ }
  return undefined;
}

async function estadoTicket(ctx: Ctx, r: Row, total: number): Promise<Row> {
  const clave = claveDe(r, leerSerie(r, "so_num"));
  const beta = pagosDe(await todas(ctx, "beta_pagos"), clave);
  const pagadoBeta = round2(beta.reduce((a, p) => a + n(p.monto), 0));
  const anulado = r.orig && typeof r.orig === "object" && (r.orig as Row).anulado === true;
  const cab = (await todas(ctx, "beta_tickets")).find((c) => s(c.clave) === clave);
  const pagoDirecto = esPagoDirecto(r, { datos: (cab?.datos && typeof cab.datos === "object" ? cab.datos : {}) as Row });
  // TK156 (Emilia t687u): ticket cobrado por una factura Migo ligada (datos.pago_migo / cuadre «cuadra»).
  // Antes la caja Pagos solo miraba la hoja (cob/fac_7) y beta_pagos → «saldo $175» aunque arriba dijera Pagado.
  const cobradoSis = pagoDirecto ? false : estaCobrado(r);
  const pm = cobradoSis || anulado || pagoDirecto ? null : await pagoMigoDe(ctx, r, clave);
  const cobradoMonto = cobradoSis ? n(r.estimado) : (pm ? montoMigoDelTicket(n(pm.total), total || n(r.estimado)) : 0);
  const st = estadoCobro({ cobrado: cobradoSis || !!pm, cobradoMonto, totalLineas: pagoDirecto ? 0 : total, pagadoBeta, anulado: anulado || pagoDirecto });
  let migo = st.pagadoSisEfectivo > 0 ? await formasPagoMigo(ctx, cobradoSis ? r.fac_7 : pm!.factura) : undefined;
  if (pm && st.pagadoSisEfectivo > 0 && !(migo && migo.length) && s(pm.forma) && s(pm.forma) !== "no_registrado") migo = [{ forma: s(pm.forma), valor: st.pagadoSisEfectivo }];
  let pagosLegado = st.pagadoSisEfectivo > 0 ? filasPagoLegado(cobradoSis ? r.comp : "", st.pagadoSisEfectivo, s(r.timestamp), migo) : [];
  pagosLegado = pagosLegadoSinDuplicar(pagosLegado, beta);
  const migoSinForma = !!pm && !(migo && migo.length) && st.pagadoSisEfectivo > 0;
  if (pm) {
    const facCorta = (s(pm.factura).split("-").pop() || "").replace(/^0+/, "") || s(pm.factura);
    pagosLegado = pagosLegado.map((x) => ({ ...x, fuente: "migo", registrado_por: "Factura Migo " + facCorta, factura_migo: s(pm.factura) }));
  }
  return { clave, beta, legado: st.pagadoSisEfectivo, pagado: st.pagado, pagadoBeta, saldo: pagoDirecto ? 0 : st.saldo, total: pagoDirecto ? 0 : st.total, redondeo: st.redondeo, dif: st.dif, pagosLegado, anulado, ...(pagoDirecto ? { pago_directo: true } : {}),
    ...(pm ? { factura_migo: s(pm.factura), forma_migo: migo && migo.length ? migo.map((f) => s(f.forma)).join(" + ") : "", migo_sin_forma: migoSinForma } : {}) };
}

/** TK156: cobro por factura Migo ligada al ticket (sin marca en la hoja). */
async function pagoMigoDe(ctx: Ctx, r: Row, clave: string): Promise<{ factura: string; total: number; forma: string } | null> {
  const cab = (await todas(ctx, "beta_tickets")).find((c) => s(c.clave) === clave);
  const d = (cab?.datos || {}) as Row;
  const pm = d.pago_migo && typeof d.pago_migo === "object" ? d.pago_migo as Row : null;
  if (pm && s(pm.factura) && n(pm.total) > 0) return { factura: s(pm.factura), total: n(pm.total), forma: s(pm.forma) };
  if (d.factura_sin_cobro === true) return null; // DEV-100: factura emitida sin cobro: el ticket sigue por cobrar
  try {
    const L = (await consultar(ctx.db, "beta_cuadre_link", { filtros: [{ col: "ticket_id", op: "eq", val: r.id }] })).rows.find((x) => s(x.estado) === "cuadra" && s(x.factura));
    if (L && n(L.total_factura) > 0) return { factura: s(L.factura), total: n(L.total_factura), forma: s(d.forma_pago) };
  } catch { /* sin cuadre */ }
  return null;
}

/**
 * DEV-158 (TK-SO-2347 / Migo 3263): todas las facturas Migo ligadas a un ticket, como referencias MIGO:<n>.
 * Mira datos.pago_migo, datos.factura y el cruce beta_cuadre_link (cualquier estado), no solo pago_migo.
 */
export function facturasDelTicket(clave: string, ticketId: unknown, cabs: Row[], links: Row[], tks: Row[]): Set<string> {
  const out = new Set<string>();
  const add = (f: unknown) => { const x = refMigo(f); if (x) out.add(x); };
  const cab = cabs.find((c) => s(c.clave) === clave);
  const d = (cab?.datos && typeof cab.datos === "object" ? cab.datos : {}) as Row;
  const pm = d.pago_migo && typeof d.pago_migo === "object" ? d.pago_migo as Row : {};
  add(pm.factura);
  add(d.factura);
  const ids = new Set<number>();
  if (n(ticketId)) ids.add(n(ticketId));
  for (const t of tks) if (n(t.id) && (s(t.so_num) === clave || s(t.beta_num) === clave)) ids.add(n(t.id));
  for (const L of links) {
    if (!ids.has(n(L.ticket_id))) continue;
    add(L.factura);
    if (Array.isArray(L.facturas)) for (const f of L.facturas as unknown[]) add(typeof f === "object" && f ? (f as Row).factura : f);
  }
  return out;
}

async function efectivoMigoYaEnCaja(ctx: Ctx, clave: string, ticketId: unknown): Promise<boolean> {
  const cabs = await todas(ctx, "beta_tickets");
  let links: Row[] = [];
  try { links = (await consultar(ctx.db, "beta_cuadre_link", { filtros: [{ col: "ticket_id", op: "eq", val: n(ticketId) }] })).rows; } catch { links = []; }
  const refs = facturasDelTicket(clave, ticketId, cabs, links, []);
  if (!refs.size) return false;
  return (await todas(ctx, "beta_caja_movimientos")).some((m) => refs.has(s(m.ref)) && m.anulado !== true);
}

// ---------- Pagos de tickets ----------
function fotoDePago(p: Row, fotos: Row[]): string {
  if (s(p.comprobante_id)) return s(p.comprobante_id).startsWith("archivo:") ? s(p.comprobante_id) : "archivo:" + s(p.comprobante_id);
  const m = s(p.nota).match(/foto\s+(archivo:[\w-]+|https?:\S+)/i);
  if (m) return m[1];
  const hit = fotos.find((f) => s(f.pago_id) === s(p.id));
  return hit ? s(hit.url) : "";
}
extend("pg_ticket", "any", async (p, ctx, ses) => {
  const r = await ticketPorClave(ctx, s(p.clave));
  if (!r) return { error: "Ticket no encontrado" };
  if (!(await veTicket(ctx, ses, r))) return { error: "No tienes permiso para ver ese ticket" };
  const e = await estadoTicket(ctx, r, n(p.total));
  const cab = (await todas(ctx, "beta_tickets")).find((c) => s(c.clave) === s(e.clave));
  const fotos = compsVivos((cab?.datos || {}) as Row).map((x) => ({ url: s(x.url), por: s(x.por), fecha: s(x.fecha), pago_id: s(x.pago_id), ...(x.ocr ? { ocr: x.ocr } : {}), ...(x.cruce ? { cruce: x.cruce } : {}) }));
  const beta = (e.beta as Row[]).map((x) => ({ ...x, foto: fotoDePago(x, fotos) }));
  return { ok: true, ...e, beta, fotos, metodos: METODOS.map((m) => ({ id: m, nombre: ETQ_METODO[m] })), legadoMetodos: metodosPago(r.comp), admin: esAdmin(ses.rol) };
});
extend("pg_registrar", "any", async (p, ctx, ses) => {
  if (!(await hay(ctx))) return { error: FALTA };
  if (!(await puedeTickets(ctx, ses))) return { error: "No tienes permiso" };
  const r = await ticketPorClave(ctx, s(p.clave));
  if (!r) return { error: "Ticket no encontrado" };
  if (!(await veTicket(ctx, ses, r))) return { error: "No tienes permiso para ese ticket" };
  const metodo = s(p.metodo);
  if (!(METODOS as readonly string[]).includes(metodo)) return { error: "Elige la forma de pago" };
  const monto = montoDe(p.monto);
  if (!(monto > 0)) return { error: "Escribe el monto" };
  const total = n(p.total);
  const e = await estadoTicket(ctx, r, total);
  if (e.anulado) return { error: "El ticket está cancelado: no se registra pago" };
  if (e.pago_directo) return { error: "Este ticket es pago directo: no se registra pago" };
  if (!(n(e.saldo) > 0.009)) return { error: e.redondeo ? "Este ticket ya está pagado (la diferencia de centavos es redondeo del sistema anterior)" : "Este ticket ya está pagado", mayor: true };
  if (total > 0 && monto > n(e.saldo) + 0.009 && p.forzar !== true) return { error: "El pago ($" + monto.toFixed(2) + ") es mayor que el saldo ($" + n(e.saldo).toFixed(2) + ")", mayor: true };
  const ref = s(p.ref).trim().slice(0, 80);
  if ((metodo === "tarjeta" || metodo === "transferencia" || metodo === "deuna") && !ref) return { error: "Escribe el número de voucher / comprobante" };
  // TK42/TK97: tarjeta y transferencia piden la foto del voucher. Si ya se subió al ticket (botón Voucher), se enlaza al pago.
  let fotoUrl = "";
  let ocrSubida: Row | null = null;
  const cab = (await todas(ctx, "beta_tickets")).find((c) => s(c.clave) === s(e.clave));
  const pendiente = fotoPendienteDe((cab?.datos || {}) as Row);
  if (/^data:(image\/|application\/pdf)/.test(s(p.imagen))) {
    const f = await agregarComprobante(ctx, ses, r, p.imagen, e.clave + " · " + (ETQ_METODO[metodo] || metodo) + " " + ref, "subió comprobante (cobro en Caja)", undefined, { montoPago: monto, total });
    if (f.error) return f;
    fotoUrl = s(f.url);
    if (f.ocr) ocrSubida = { ocr: f.ocr, cruce: f.cruce };
  } else if (pendiente) {
    fotoUrl = s(pendiente.url);
  }
  if ((metodo === "tarjeta" || metodo === "transferencia") && !fotoUrl) {
    return { error: metodo === "tarjeta" ? "Toma la foto del voucher de la tarjeta" : "Toma la foto del comprobante de la transferencia", foto: true };
  }
  const id = crypto.randomUUID();
  const actor = actorOf(ses), quien = s(ses.name) || actor;
  const cliente = [s(r.nombre), s(r.apellido)].filter(Boolean).join(" ");
  let caja_mov_id: string | null = null;
  // DEV-158: no basta con e.factura_migo (sale de pago_migo o de un cruce «cuadra»): si la factura se asoció a mano y el
  // cruce quedó en «diferencia» (factura compartida), pago_migo todavía no existe y el efectivo Migo ya estaba en caja.
  const yaMigo = metodo === "efectivo" ? await efectivoMigoYaEnCaja(ctx, s(e.clave), r.id) : false;
  if (metodo === "efectivo" && !yaMigo) {
    const m = await movCaja(ctx, ses, { tipo: "efectivo_ticket", entrada: monto, salida: 0, detalle: "Ticket " + e.clave + (cliente ? " · " + cliente : ""), quien: s(r.atendido_por) || quien, ref: "PAGO:" + id });
    caja_mov_id = s(m.id);
  }
  const compId = fotoUrl ? archivoIdDe(fotoUrl) : null;
  await ctx.db.write(actor, "beta_pagos", "insert", {}, { id, ticket_clave: e.clave, ticket_id: r.id ?? null, fecha: ctx.now.toISOString(), metodo, monto, ref: ref || null, nota: (s(p.nota).trim().slice(0, 300) || (fotoUrl ? "foto " + fotoUrl : "")) || null, registrado_por: quien, caja_mov_id, comprobante_id: compId });
  if (fotoUrl) await vincularComprobante(ctx, ses, r, id, fotoUrl);
  await logAccion(ctx.db, actor, "PAGO REGISTRAR", e.clave + " · " + ETQ_METODO[metodo] + " $" + monto.toFixed(2) + (ref ? " · " + ref : "") + (fotoUrl ? " · " + fotoUrl : ""));
  return { ok: true, id, saldo: saldoPendiente(n(e.saldo), monto), foto: fotoUrl || undefined, ...(ocrSubida || {}) };
});
extend("pg_anular", "any", async (p, ctx, ses) => {
  if (!esAdmin(ses.rol)) return { error: "Solo un admin anula pagos" };
  const motivo = s(p.motivo).trim();
  if (!motivo) return { error: "Escribe el motivo" };
  const pg = (await todas(ctx, "beta_pagos")).find((x) => s(x.id) === s(p.id));
  if (!pg) return { error: "Pago no encontrado" };
  if (pg.anulado === true) return { error: "Ya estaba anulado" };
  const now = ctx.now.toISOString(), actor = actorOf(ses);
  await ctx.db.write(actor, "beta_pagos", "update", { id: s(pg.id) }, { anulado: true, anulado_por: s(ses.name) || actor, anulado_motivo: motivo, anulado_at: now });
  if (s(pg.caja_mov_id)) await ctx.db.write(actor, "beta_caja_movimientos", "update", { id: s(pg.caja_mov_id) }, { anulado: true, anulado_por: s(ses.name) || actor, anulado_motivo: "Pago anulado: " + motivo, anulado_at: now });
  await logAccion(ctx.db, actor, "PAGO ANULAR", s(pg.ticket_clave) + " · $" + n(pg.monto).toFixed(2) + " · " + motivo);
  return { ok: true };
});
/** Pagos recibidos en un rango: los de la beta y, del sistema anterior, los tickets cobrados con su forma de pago. */
extend("pg_lista", "any", async (p, ctx, ses) => {
  if (!(await puedeCaja(ctx, ses))) return { error: "No tienes permiso" };
  const hoy = ec(ctx.now);
  const desde = /^\d{4}-\d{2}-\d{2}$/.test(s(p.desde)) ? s(p.desde) : hoy, hasta = /^\d{4}-\d{2}-\d{2}$/.test(s(p.hasta)) ? s(p.hasta) : hoy;
  const beta = (await todas(ctx, "beta_pagos")).filter((x) => { const d = diaEc(x.fecha); return d >= desde && d <= hasta; })
    .map((x) => ({ id: s(x.id), fuente: "beta", fecha: s(x.fecha), clave: s(x.ticket_clave), metodo: s(x.metodo), monto: n(x.monto), ref: s(x.ref), por: s(x.registrado_por), anulado: x.anulado === true, motivo: s(x.anulado_motivo) }));
  const legado: Row[] = [];
  // DEV-101: solo los tickets de esas fechas (un día de margen a cada lado; el filtro exacto sigue abajo). Antes bajaba los 2.400.
  const w = ventanaPgLista(desde <= hasta ? desde : hasta, desde <= hasta ? hasta : desde);
  let tks: Row[];
  try { tks = (await consultar(ctx.db, "tickets", { filtros: [{ col: "timestamp", op: "gte", val: w.gte }, { col: "timestamp", op: "lt", val: w.lt }] })).rows; } catch { tks = await todas(ctx, "tickets"); }
  for (const t of tks) {
    if (t.borrado_at || !b(t.cob)) continue;
    const d = ymdUtc(t.timestamp); if (d < desde || d > hasta) continue;
    const clave = claveDe(t, leerSerie(t, "so_num"));
    const cliente = [s(t.nombre), s(t.apellido)].filter(Boolean).join(" ");
    for (const f of filasPagoLegado(t.comp, n(t.estimado), s(t.timestamp))) {
      legado.push({ id: "", fuente: "sistema", fecha: s(f.fecha), clave, metodo: s(f.metodo), monto: n(f.monto), ref: s(f.ref), por: s(t.atendido_por), cliente });
    }
  }
  const items = [...beta, ...legado].sort((a, b0) => s(b0.fecha).localeCompare(s(a.fecha)));
  const tot = new Map<string, number>();
  for (const x of items) if (!x.anulado) tot.set(s(x.metodo), round2((tot.get(s(x.metodo)) || 0) + n(x.monto)));
  return { ok: true, desde, hasta, items, totales: [...tot.entries()].map(([m, v]) => ({ metodo: m, nombre: ETQ_METODO[m] || m, total: v })).sort((a, b0) => b0.total - a.total), total: round2([...tot.values()].reduce((a, v) => a + v, 0)), etiquetas: ETQ_METODO, admin: esAdmin(ses.rol) };
});

// ---------- Caja chica ----------
async function saldoHoja(ctx: Ctx): Promise<{ saldo: number; fecha: string } | null> {
  const L = (await todas(ctx, "caja_chica")).sort((a, b0) => n(a.sheet_row) - n(b0.sheet_row));
  const u = L[L.length - 1];
  return u ? { saldo: round2(n(u.saldo)), fecha: s(u.fecha_hora) } : null;
}
extend("cj_resumen", "any", async (p, ctx, ses) => {
  if (!(await puedeCaja(ctx, ses))) return { error: "No tienes permiso" };
  if (!(await hay(ctx))) return { error: FALTA };
  const movs = await syncEfectivoMigo(ctx, await todas(ctx, "beta_caja_movimientos"));
  const hoy = ec(ctx.now);
  const desde = /^\d{4}-\d{2}-\d{2}$/.test(s(p.desde)) ? s(p.desde) : hoy, hasta = /^\d{4}-\d{2}-\d{2}$/.test(s(p.hasta)) ? s(p.hasta) : hoy;
  const orden = movs.slice().sort((a, b0) => s(a.fecha).localeCompare(s(b0.fecha)));
  let acc = 0;
  const conSaldo: Row[] = orden.map((m: Row): Row => { if (m.anulado !== true) acc = round2(acc + n(m.entrada) - n(m.salida)); return { ...m, saldo: acc }; });
  const rango = conSaldo.filter((m) => { const d = diaEc(m.fecha); return d >= desde && d <= hasta; }).reverse();
  const porTipo = new Map<string, { entrada: number; salida: number }>();
  for (const m of rango) { if (m.anulado === true) continue; const k = s(m.tipo); const x = porTipo.get(k) || { entrada: 0, salida: 0 }; x.entrada = round2(x.entrada + n(m.entrada)); x.salida = round2(x.salida + n(m.salida)); porTipo.set(k, x); }
  const cierres = (await todas(ctx, "beta_caja_cierres")).sort((a, b0) => s(b0.fecha).localeCompare(s(a.fecha))).slice(0, 15);
  return {
    ok: true, admin: esAdmin(ses.rol), iniciada: movs.some((m) => s(m.tipo) === "apertura" && m.anulado !== true), saldo: saldoDe(movs), desde, hasta,
    movimientos: rango.map((m) => ({ id: s(m.id), fecha: s(m.fecha), tipo: s(m.tipo), etiqueta: ETQ_CAJA[s(m.tipo)] || s(m.tipo), categoria: s(m.categoria), entrada: n(m.entrada), salida: n(m.salida), saldo: n(m.saldo), detalle: s(m.detalle), quien: s(m.quien), por: s(m.registrado_por), ref: s(m.ref), comprobante: !!s(m.comprobante_id), anulado: m.anulado === true, motivo: s(m.anulado_motivo) })),
    porTipo: [...porTipo.entries()].map(([t, v]) => ({ tipo: t, etiqueta: ETQ_CAJA[t] || t, ...v })),
    cierres: cierres.map((c) => ({ fecha: s(c.fecha), saldo_sistema: n(c.saldo_sistema), contado: n(c.contado), diferencia: n(c.diferencia), nota: s(c.nota), por: s(c.cerrado_por) })),
    hoja: await saldoHoja(ctx), categorias: CATEGORIAS_GASTO,
  };
});
extend("cj_iniciar", "any", async (p, ctx, ses) => {
  if (!esAdmin(ses.rol)) return { error: "Solo un admin abre la caja" };
  if (!(await hay(ctx))) return { error: FALTA };
  const movs = await todas(ctx, "beta_caja_movimientos");
  if (movs.some((m) => s(m.tipo) === "apertura" && m.anulado !== true)) return { error: "La caja ya está abierta" };
  let monto: number, detalle: string;
  if (p.desdeHoja === true) {
    const h = await saldoHoja(ctx);
    if (!h) return { error: "La hoja no tiene caja" };
    monto = h.saldo; detalle = "Saldo de la caja de la hoja al " + h.fecha;
  } else {
    monto = Number(String(p.monto ?? "").replace(",", "."));
    if (!(monto >= 0)) return { error: "Monto inválido" };
    monto = round2(monto); detalle = s(p.detalle).trim() || "Apertura de la caja beta";
  }
  const m = await movCaja(ctx, ses, { tipo: "apertura", entrada: monto, salida: 0, detalle, quien: s(ses.name) });
  await logAccion(ctx.db, actorOf(ses), "CAJA APERTURA", "$" + monto.toFixed(2) + " · " + detalle);
  return { ok: true, id: m.id, saldo: monto };
});
extend("cj_mov", "any", async (p, ctx, ses) => {
  if (!(await puedeCaja(ctx, ses))) return { error: "No tienes permiso" };
  if (!(await hay(ctx))) return { error: FALTA };
  const tipo = s(p.tipo);
  if (!SALEN.has(tipo) && !ENTRAN.has(tipo)) return { error: "Tipo inválido" };
  if (!esAdmin(ses.rol) && !MOV_PERSONAL.has(tipo)) return { error: "Solo puedes registrar gastos, consumos o entregas para depósito" };
  const movs = await syncEfectivoMigo(ctx, await todas(ctx, "beta_caja_movimientos"));
  if (!movs.some((m) => s(m.tipo) === "apertura" && m.anulado !== true)) return { error: "Primero un admin abre la caja" };
  const monto = montoDe(p.monto);
  if (!(monto > 0)) return { error: "Escribe el monto" };
  const detalle = s(p.detalle).trim().slice(0, 300);
  if (!detalle) return { error: "Escribe el detalle / justificativo" };
  const quien = s(p.quien).trim().slice(0, 80) || s(ses.name);
  const categoria = tipo === "gasto" ? (CATEGORIAS_GASTO.includes(s(p.categoria)) ? s(p.categoria) : "Otros") : null;
  if (SALEN.has(tipo)) { const sd = saldoDe(movs); if (monto > sd + 0.009) return { error: "Fondos insuficientes: la caja tiene $" + sd.toFixed(2) }; }
  let comprobante_id: string | null = null;
  const img = s(p.comprobante);
  if (img) {
    if (!/^data:(image\/|application\/pdf)/.test(img)) return { error: "El comprobante debe ser foto o PDF" };
    comprobante_id = await guardarArchivo(ctx.db, actorOf(ses), "caja", "Caja " + tipo + " " + ec(ctx.now), img);
    if (!comprobante_id) return { error: "El comprobante pesa más de 1.5 MB" };
  }
  const m = await movCaja(ctx, ses, { tipo, categoria, entrada: ENTRAN.has(tipo) ? monto : 0, salida: SALEN.has(tipo) ? monto : 0, detalle, quien, comprobante_id });
  await logAccion(ctx.db, actorOf(ses), "CAJA " + tipo.toUpperCase(), "$" + monto.toFixed(2) + " · " + detalle);
  return { ok: true, id: m.id, saldo: saldoDe([...movs, m]) };
});
extend("cj_cuadre", "any", async (p, ctx, ses) => {
  if (!(await puedeCaja(ctx, ses))) return { error: "No tienes permiso" };
  if (!(await hay(ctx))) return { error: FALTA };
  const contado = Number(String(p.contado ?? "").replace(",", "."));
  if (!(contado >= 0)) return { error: "Escribe lo que contaste" };
  const movs = await syncEfectivoMigo(ctx, await todas(ctx, "beta_caja_movimientos"));
  if (!movs.some((m) => s(m.tipo) === "apertura" && m.anulado !== true)) return { error: "Primero un admin abre la caja" };
  const sistema = saldoDe(movs), dif = round2(contado - sistema), nota = s(p.nota).trim().slice(0, 300);
  if (Math.abs(dif) >= 0.01 && !nota) return { error: "Hay diferencia de $" + dif.toFixed(2) + ": escribe una nota" };
  let ajuste_id: string | null = null;
  if (Math.abs(dif) >= 0.01) {
    const m = await movCaja(ctx, ses, { tipo: "cuadre", entrada: dif > 0 ? dif : 0, salida: dif < 0 ? -dif : 0, detalle: "Cuadre: contado $" + round2(contado).toFixed(2) + " · " + nota, quien: s(ses.name) });
    ajuste_id = s(m.id);
  }
  await ctx.db.write(actorOf(ses), "beta_caja_cierres", "insert", {}, { id: crypto.randomUUID(), fecha: ctx.now.toISOString(), saldo_sistema: sistema, contado: round2(contado), diferencia: dif, ajuste_id, nota: nota || null, cerrado_por: s(ses.name) || actorOf(ses) });
  await logAccion(ctx.db, actorOf(ses), "CAJA CUADRE", "sistema $" + sistema.toFixed(2) + " · contado $" + round2(contado).toFixed(2) + " · dif $" + dif.toFixed(2));
  return { ok: true, sistema, contado: round2(contado), diferencia: dif };
});
extend("cj_anular", "any", async (p, ctx, ses) => {
  if (!esAdmin(ses.rol)) return { error: "Solo un admin anula movimientos" };
  const motivo = s(p.motivo).trim();
  if (!motivo) return { error: "Escribe el motivo" };
  const m = (await todas(ctx, "beta_caja_movimientos")).find((x) => s(x.id) === s(p.id));
  if (!m) return { error: "Movimiento no encontrado" };
  if (m.anulado === true) return { error: "Ya estaba anulado" };
  if (s(m.tipo) === "efectivo_ticket" && !s(m.ref).startsWith("MIGO:")) return { error: "Este efectivo viene de un pago de ticket: anula el pago en el ticket" };
  await ctx.db.write(actorOf(ses), "beta_caja_movimientos", "update", { id: s(m.id) }, { anulado: true, anulado_por: s(ses.name) || actorOf(ses), anulado_motivo: motivo, anulado_at: ctx.now.toISOString() });
  await logAccion(ctx.db, actorOf(ses), "CAJA ANULAR", (ETQ_CAJA[s(m.tipo)] || s(m.tipo)) + " $" + (n(m.entrada) || n(m.salida)).toFixed(2) + " · " + motivo);
  return { ok: true };
});
extend("cj_comprobante", "any", async (p, ctx, ses) => {
  if (!(await puedeCaja(ctx, ses))) return { error: "No tienes permiso" };
  const m = (await todas(ctx, "beta_caja_movimientos")).find((x) => s(x.id) === s(p.id));
  if (!m || !s(m.comprobante_id)) return { error: "Sin comprobante" };
  const a = await archivoPorId(ctx.db, s(m.comprobante_id));
  if (!a) return { error: "Archivo no encontrado" };
  return { ok: true, url: "data:" + (s(a.mime) || "image/jpeg") + ";base64," + s(a.data_b64) };
});
