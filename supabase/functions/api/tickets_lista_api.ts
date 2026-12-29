import { alertaCanjeDelDia, cargarCanjesDia, faltaCanje, type CanjesDia } from "./canje_atribucion.ts";
// Lista de tickets rápida (hotfix Emilia 17/11: «Cargando historial…» tardaba). Solo Supabase:
// 1) índice con pocas columnas y los filtros en el servidor (conteo y subtotal exactos),
// 2) la página (50) con todas las columnas, 3) LED y marcas de esa página en lote.
// La «reagendada» por Acuity va aparte (tk_reagendadas), después de pintar, y queda en caché 10 min.
import { extend } from "./handlers.ts";
import { resumenOcr, cruzarTicketVouchers } from "./voucher_ocr.ts";
import { aplicarAjuste, vistaPaquete } from "./paquetes_beta.ts";
import { sesionPaquete } from "./sin_cobro.ts";
import { catMap, itemHistorial } from "./handlers.ts";
import type { Ctx, Ses } from "./lib.ts";
import { conTelefono } from "./lib.ts";
import { acceso, esAdmin, esPropio, matrizDe } from "./permisos.ts";
import { cedulasCompatibles, colTicket, ecuadorParts, n, normCedula, normNombre, round2, s, ymdUtc, type Row } from "./domain.ts";
import { leerSerie } from "./series.ts";
import { claveDe } from "./ticket_beta.ts";
import { consultar, type Filtro } from "./query.ts";
import { LOTE_CTX } from "./lote.ts";
import { canjeFacial, esPagoDirecto, estaPagado, faltaDe, faltaFacturaTicket, faseA, facturaCompleta, hayFactura, pagosFaltanFoto, sumaPagosBeta } from "./tickets_beta_api.ts";
import { esperandoFacturaLunes, exentoCuadre, fechaGye, formaDeTicket } from "./migo_cuadre.ts";
import { metodosPago } from "./pagos_caja.ts";
import { citaDeNombre, citasRango, fechaCita } from "./acuity.ts";
import { listarBorradoresVisibles } from "./borradores_asig.ts";
import { exentoFaltaFactura, tipoSinCobro } from "./sin_cobro.ts";
import { alertaCanje, usosParaCanje } from "./canje_linea.ts";
import { FALTA_DESDE } from "./tickets_beta_api.ts";
import { parseGcCanje } from "./ventas.ts";
import { enriquecerItemsLista, totalValorTicket } from "./ticket_lista_card.ts";
import { pendientesPorClave } from "./propuesta_edicion.ts";
import { avisosDuplicado } from "./ticket_idempotencia.ts";
import { asigDe } from "./borradores_asig.ts";

/** DEV-149: nombre comparable para paquetes: sin tildes y s/z equivalentes (Godínez ↔ Godines). */
export const normNombrePaquete = (v: unknown) => normNombre(v).replace(/z/g, "s");
async function todas(ctx: Ctx, t: string): Promise<Row[]> { try { return await ctx.db.all(t); } catch { return []; } }
const addD = (ymd: string, d: number) => { const t = new Date(ymd + "T12:00:00Z"); t.setUTCDate(t.getUTCDate() + d); return t.toISOString().slice(0, 10); };
const YMD = /^\d{4}-\d{2}-\d{2}$/;
const IDX = ["id", "sheet_row", "timestamp", "created_at", "origin", "atendido_por", "estimado", "comp", "comprobante", "cob", "fac", "fac_7", "so_num", "beta_num", "nombre", "apellido", "id_3", "venta_gift", "paquete", "facial_hecho", "servicios_adicionales", "compra_pack_3", "compra_pack_6", "gift_card", "notas_generales"];
// DEV-101: el lote de tk_historial trae el índice con estas columnas (las del índice + las que usan los filtros).
LOTE_CTX.colsIdx = [...new Set([...IDX, "borrado_at", "agendado", "fecha_retorno"])];

async function verTodos(ctx: Ctx, ses: Ses): Promise<boolean> {
  return esAdmin(ses.rol) || acceso(ses.rol, "tickets", await matrizDe(ctx.db)) === "todos";
}
function hhmm(v: unknown): string { const d = new Date(s(v)); return isNaN(d.getTime()) ? "" : d.toISOString().slice(11, 16).replace(":", ""); }

extend("tk_historial", "any", async (p, ctx, ses) => {
  const t0 = Date.now();
  const todos = await verTodos(ctx, ses);
  const hoy = ecuadorParts(ctx.now).ymd;
  const q = s(p.q).trim().slice(0, 80);
  const F: Filtro[] = [{ col: "borrado_at", op: "is_null" }, { col: "timestamp", op: "not_null" }];
  // Con búsqueda se mira todo el historial (como antes); si no, el rango de fechas.
  const soloRows = (Array.isArray(p.rows) ? p.rows : []).map((x: unknown) => n(x)).filter(Boolean).slice(0, 200);
  if (soloRows.length) F.push({ col: "sheet_row", op: "in", val: soloRows });
  else if (!q) {
    if (YMD.test(s(p.desde))) F.push({ col: "timestamp", op: "gte", val: s(p.desde) + "T00:00:00" });
    if (YMD.test(s(p.hasta))) F.push({ col: "timestamp", op: "lt", val: addD(s(p.hasta), 1) + "T00:00:00" });
  }
  if (q) {
    const pal = q.split(/\s+/).filter(Boolean).slice(0, 5);
    F.push({ op: "palabras", cols: ["nombre", "apellido", "id_3", "so_num", "beta_num", "fac_7"], val: pal });
  }
  if (todos && s(p.cosm) && !q) F.push({ col: "atendido_por", op: "eq", val: s(p.cosm) });
  const est = s(p.est), seg = s(p.seg);
  // TK83: pagado / porcobrar / sinfactura / cerrado / abierto se filtran después con hayFactura + estaPagado
  // (el flag fac y el texto «SIN FACTURA» no definen si hay factura; un ticket con método o factura real se trata cobrado).
  // TK155 (Emilia t679u): cancelados ocultos por defecto; solo con filtro «Cancelados» o buscando el número exacto.
  const verCanc = est === "anulado" || est === "cancelado";
  const qExacto = /^(tk-?)?(so|b)-?\d+$/i.test(q.replace(/\s+/g, ""));
  if (seg === "pago_no") F.push({ col: "cob", op: "not_true" });
  if (seg === "reag_no") F.push({ col: "agendado", op: "not_true" });
  if (seg === "porreag") F.push({ col: "agendado", op: "not_true" }, { col: "fecha_retorno", op: "gte", val: addD(hoy, -60) }, { col: "fecha_retorno", op: "lte", val: addD(hoy, 7) + "T23:59:59" });
  const flags = (await todas(ctx, "beta_ticket_flags")).filter((f) => !f.resuelto);
  // TK208: «No cuadra (rojo)» incluye falta de factura; se filtra después, cuando ya hay total de líneas + Migo.
  const extra = seg === "rep_no" ? ["id_3", "so_num", "beta_num"] : seg === "faseA_no" ? ["facial_hecho", "notas_generales", "recomendaciones", "fotos", "fotos_antes", "fotos_despues"] : [];
  // 1) índice
  // DEV-100: índice, cancelados y «subido tarde» no dependen entre sí: van juntos (antes uno tras otro).
  const pIdx = consultar(ctx.db, "tickets", { cols: [...IDX, ...extra], filtros: F, orden: [{ col: "timestamp", desc: true }, { col: "sheet_row", desc: true }] });
  const pAnul = consultar(ctx.db, "tickets", { cols: ["id"], filtros: [{ col: "orig->>anulado", op: "eq", val: "true" }] }).then((x) => new Set(x.rows.map((y) => n(y.id)))).catch(() => new Set<number>());
  const pTarde = consultar(ctx.db, "tickets", { cols: ["id"], filtros: [{ col: "orig->>subido_tarde", op: "eq", val: "true" }] }).then((x) => new Set(x.rows.map((y) => n(y.id)))).catch(() => new Set<number>());
  pIdx.catch(() => {});
  const idx = await pIdx;
  let L = idx.rows;
  if (!todos) L = L.filter((r) => esPropio(s(r.atendido_por), ses));
  const canc = new Set((await todas(ctx, "beta_ticket_cancelados")).filter((c) => c.revertido !== true).map((c) => n(c.ticket_id)));
  const anulIds: Set<number> = await pAnul;
  const esCancelado = (r: Row) => anulIds.has(n(r.id)) || canc.has(n(r.id));
  // TK210: «Subido tarde» (etiqueta neutra en la tarjeta).
  const tardeIds: Set<number> = await pTarde;
  if (verCanc) L = L.filter(esCancelado);
  else if (!qExacto) L = L.filter((r) => !esCancelado(r));
  if (seg === "faseA_no") L = L.filter((r) => !faseA(r));
  // Datos de la beta de todos los tickets (tabla chica): factura corregida y comprobantes subidos.
  const cabsAll = await todas(ctx, "beta_tickets");
  const cabMap = new Map(cabsAll.map((c) => [s(c.clave), c]));
  const linkByTk = new Map((await todas(ctx, "beta_cuadre_link")).map((L) => [n(L.ticket_id), L]));
  const factByFac = new Map((await todas(ctx, "beta_migo_facturas_vivo")).map((f) => [s(f.factura), f]));
  const datosDe = (r: Row) => ((cabMap.get(claveDe(r, leerSerie(r, "so_num")))?.datos || {}) as Row);
  const claveDeR = (r: Row) => claveDe(r, leerSerie(r, "so_num"));
  const pagosPorClaveAll = new Map<string, Row[]>();
  for (const x of (await todas(ctx, "beta_pagos")).filter((p) => p.anulado !== true)) {
    const k = s(x.ticket_clave);
    const L0 = pagosPorClaveAll.get(k) || [];
    L0.push(x);
    pagosPorClaveAll.set(k, L0);
  }
  const pagadoBetaDe = (r: Row) => sumaPagosBeta(pagosPorClaveAll.get(claveDeR(r)));
  const map = await catMap(ctx);
  const facturasVivo = [...factByFac.values()];
  // TK207: el valor de la lista es el total de las líneas, nunca lo cobrado ni el estimado de la hoja.
  const valorDe = (r: Row) => {
    if (esPagoDirecto(r, { datos: datosDe(r) })) return 0;
    const v = totalValorTicket(r, { cab: cabMap.get(claveDeR(r)), map, canje: canjeFacial(r), facturas: facturasVivo });
    return v > 0 ? v : n(r.estimado);
  };
  const totalDe = valorDe;
  // TK98: cortesía / consumo interno en $0 no se factura (no cuenta como «Sin factura»).
  const facDe = (r: Row) => hayFactura(r.fac_7, datosDe(r).factura, linkByTk.get(n(r.id))?.factura);
  const origAnulado = (r: Row) => {
    const orig = r.orig && typeof r.orig === "object" ? r.orig as Row : {};
    return orig.anulado === true || esCancelado(r);
  };
  const faltaFacDe = (r: Row) => faltaFacturaTicket({ anulado: origAnulado(r), facReal: facDe(r), total: totalDe(r), fecha: ymdUtc(r.timestamp), pagoDirecto: esPagoDirecto(r, { datos: datosDe(r) }), exento: exentoFaltaFactura(r, cabMap.get(claveDeR(r))) });
  const cobDe = (r: Row) => estaPagado(r, { factura: datosDe(r).factura, linkFac: linkByTk.get(n(r.id))?.factura, pagadoBeta: pagadoBetaDe(r), total: totalDe(r), cab: cabMap.get(claveDeR(r)) });
  const cerradoDe = (r: Row) => {
    const orig = r.orig && typeof r.orig === "object" ? r.orig as Row : {};
    return orig.anulado === true || esPagoDirecto(r, { datos: datosDe(r) }) || (cobDe(r) && (facDe(r) || (!faltaFacDe(r) && !!tipoSinCobro(r, cabMap.get(claveDeR(r)))) || r.fac === true || s(r.fac).toLowerCase() === "true"));
  };
  if (est === "sinfactura") L = L.filter((r) => faltaFacDe(r));
  if (est === "pagado") L = L.filter((r) => cobDe(r));
  if (est === "porcobrar") L = L.filter((r) => !cobDe(r));
  if (est === "cerrado") L = L.filter((r) => cerradoDe(r) && (r.orig && typeof r.orig === "object" ? (r.orig as Row).anulado !== true : true));
  if (est === "abierto") L = L.filter((r) => !cerradoDe(r));
  // El comprobante de la hoja vive en orig: solo para los que parecen sin comprobante se lee orig (pocos).
  const sinComp = L.filter((r) => faltaDe(r, datosDe(r)).length > 0).map((r) => n(r.id)).filter(Boolean);
  if (sinComp.length) {
    const oo = await consultar(ctx.db, "tickets", { cols: ["id", "orig"], filtros: [{ col: "id", op: "in", val: sinComp.slice(0, 1500) }] });
    const om = new Map(oo.rows.map((x) => [n(x.id), x.orig]));
    for (const r of L) if (om.has(n(r.id))) r.comprobante = colTicket({ comprobante: r.comprobante, orig: om.get(n(r.id)) }, "comprobante");
  }
  // TK112: amarillo del cuadre si hay uso de paquete sin línea de canje en $0 (o línea de canje sin uso). Solo tickets con líneas beta.
  const conLB = L.filter((r) => cabMap.get(claveDe(r, leerSerie(r, "so_num")))?.lineas_beta === true && ymdUtc(r.timestamp) >= FALTA_DESDE);
  const facLin = new Map<string, Row[]>();
  if (conLB.length) {
    try {
      for (const l of (await consultar(ctx.db, "beta_ticket_lineas", { cols: ["ticket_clave", "tipo", "nombre", "precio_unit", "total_linea"], filtros: [{ col: "tipo", op: "eq", val: "facial" }] })).rows) {
        const k = s(l.ticket_clave); const a = facLin.get(k) || []; a.push(l); facLin.set(k, a);
      }
    } catch { /* sin líneas */ }
  }
  // DEV-149: la lista llamaba alertaCanje sin los paquetes de la clienta, así que una línea de canje cuyo uso sí está
  // marcado ese día salía como «sin uso de paquete ese día». Se cargan los paquetes una sola vez y se filtran por clienta.
  const paqsLista: { pc: string; pn: string; cedRaw: unknown; v: Row }[] = [];
  if (conLB.length) {
    try {
      const AJ = new Map(((await todas(ctx, "beta_paquete_ajustes")) as Row[]).map((a) => [String(a.paquete_id), a]));
      for (const r0 of await todas(ctx, "paquetes")) {
        if (r0.borrado_at) continue;
        const aj = AJ.get(String(r0.id)) || null;
        const r = aplicarAjuste(r0, aj);
        if (r.__borrado === true) continue;
        const v = vistaPaquete(r0, aj);
        // usoPaqueteDe lee `usos` (igual que paquetesDe en el detalle).
        v.usos = usosParaCanje(r0, aj, v);
        v.codigos = [...new Set([s(v.codigo), s(r0.codigo), s(r0.beta_codigo), s(((r0.orig || {}) as Row).codigo)].filter(Boolean))];
        paqsLista.push({ pc: normCedula(r.cedula), pn: normNombrePaquete((s(r.nombres) + " " + s(r.apellidos)).trim()), cedRaw: r.cedula, v });
      }
    } catch { /* sin paquetes: se evalúa solo con la hoja */ }
  }
  const paqsDeTicket = (r: Row): Row[] => {
    const d0 = datosDe(r);
    const ced = normCedula(s(d0.cedula || r.id_3)), nom = normNombrePaquete((s(d0.nombre || r.nombre) + " " + s(d0.apellido || r.apellido)).trim());
    return paqsLista.filter((p) => (ced && (p.pc === ced || cedulasCompatibles(p.cedRaw, ced))) || (nom && p.pn === nom && (!ced || !p.pc))).map((p) => p.v);
  };
  // DEV-165: solo si algún ticket parece no tener su canje, se leen todos los tickets de esos días
  // (aunque la búsqueda o el filtro muestren uno solo).
  let canjesDia: CanjesDia | null = null;
  const diasFalta = conLB.filter((r) => faltaCanje(alertaCanje(r, facLin.get(claveDe(r, leerSerie(r, "so_num"))) || [], paqsDeTicket(r))))
    .map((r) => s(r.timestamp).replace(" ", "T").slice(0, 10));
  if (diasFalta.length) {
    try {
      canjesDia = await cargarCanjesDia(ctx.db, diasFalta, { cabs: cabMap, cancelados: [...canc].map((id) => ({ ticket_id: id, revertido: false })), anulados: anulIds });
    } catch { /* si falla la lectura, quedan los avisos anteriores */ }
  }
  const canjeAlerta = new Map<number, string[]>();
  for (const r of conLB) {
    const al = alertaCanjeDelDia(r, facLin.get(claveDe(r, leerSerie(r, "so_num"))) || [], paqsDeTicket(r), !!parseGcCanje(r.gift_card) && !/^\s*SI\b/i.test(s(r.paquete)), canjesDia);
    if (al.length) canjeAlerta.set(n(r.id), al);
  }
  const faltaTodo = (r: Row, d: Row) => [...faltaDe(r, d), ...(canjeAlerta.get(n(r.id)) || [])];
  if (seg === "faltadoc") L = L.filter((r) => faltaTodo(r, datosDe(r)).length > 0);
  if (seg === "corregir") L = L.filter((r) => faltaFacDe(r) || flags.some((x) => n(x.ticket_id) === n(r.id) || s(x.ticket_clave) === claveDeR(r)));
  let envB: Set<string> | null = null;
  const envClaves = async (filas: Row[]) => {
    envB ||= new Set((await todas(ctx, "beta_ticket_envios")).map((e) => s(e.ticket_clave)));
    const ceds = [...new Set(filas.map((r) => s(r.id_3).split(".")[0]).filter(Boolean))];
    const out = new Set<string>();
    for (let i = 0; i < ceds.length; i += 150) {
      const e = await consultar(ctx.db, "envios_tarjetas", { cols: ["clave", "cedula", "fecha_del_ticket"], filtros: [{ col: "cedula", op: "in", val: ceds.slice(i, i + 150) }] });
      for (const x of e.rows) { out.add(s(x.clave)); out.add(s(x.cedula).split(".")[0] + "|" + ymdUtc(x.fecha_del_ticket)); }
    }
    return out;
  };
  // TK155: el respaldo «misma cédula + misma fecha» solo vale para tickets viejos de la hoja (sheet_row).
  // Un ticket nuevo de Supabase (sheet_row null) se marca enviado solo por SU clave (no por otro ticket de la clienta ese día).
  const enviado = (r: Row, env: Set<string>) => {
    const ced = s(r.id_3).split(".")[0], f = ymdUtc(r.timestamp), clave = claveDe(r, leerSerie(r, "so_num"));
    if (envB!.has(clave) || (!!clave && env.has(clave))) return true;
    if (r.sheet_row == null || s(r.sheet_row) === "") return false;
    return env.has("tk_" + f + "_" + hhmm(r.timestamp) + "_" + ced) || (!!ced && env.has(ced + "|" + f));
  };
  if (seg === "rep_no") { const env = await envClaves(L); L = L.filter((r) => !enviado(r, env)); }
  // Cancelados no suman al total de la lista (ni con el filtro «Cancelados»).
  const total = L.length, suma = round2(L.reduce((a, r) => a + (esCancelado(r) ? 0 : totalDe(r)), 0));
  const desde = Math.max(0, n(p.offset)), lim = Math.min(200, Math.max(1, n(p.limit) || 50));
  const pagIds = L.slice(desde, desde + lim).map((r) => n(r.id));
  // 2) página completa
  const pag = pagIds.length ? (await consultar(ctx.db, "tickets", { filtros: [{ col: "id", op: "in", val: pagIds }] })).rows : [];
  const porId = new Map(pag.map((r) => [s(r.id), r]));
  const filas = pagIds.map((id) => porId.get(s(id))).filter(Boolean) as Row[];
  // 3) en lote: catálogo, teléfonos, envíos, datos beta, marcas
  const telOk = conTelefono(ses);
  const ceds = [...new Set(filas.map((r) => normCedula(r.id_3)).filter(Boolean))];
  const cedCrudas = [...new Set(filas.map((r) => s(r.id_3)).filter(Boolean))];
  const [regs, betaCli, env] = await Promise.all([
    ceds.length ? consultar(ctx.db, "clientas_registro", { cols: ["cedula", "telefono", "timestamp"], filtros: [{ col: "cedula", op: "in", val: cedCrudas }] }).then((x) => x.rows).catch(() => []) : Promise.resolve([] as Row[]),
    ceds.length ? consultar(ctx.db, "beta_clientes", { cols: ["cedula", "telefono", "datos"], limite: 4000 }).then((x) => x.rows).catch(() => []) : Promise.resolve([] as Row[]),
    envClaves(filas),
  ]);
  const porCed = new Map<string, string>();
  for (const r of (betaCli || [])) {
    const k = normCedula(r.cedula) || normCedula((r.datos as Row | undefined)?.cedula);
    const tel = s(r.telefono) || s((r.datos as Row | undefined)?.telefono);
    if (k && tel) porCed.set(k, tel);
  }
  for (const r of regs.sort((a, b) => s(a.timestamp).localeCompare(s(b.timestamp)))) if (s(r.telefono)) porCed.set(normCedula(r.cedula), s(r.telefono));
  const clavesPag = filas.map((r) => claveDe(r, leerSerie(r, "so_num")));
  let pagosPag: Row[] = [];
  try {
    pagosPag = clavesPag.length
      ? (await consultar(ctx.db, "beta_pagos", { filtros: [{ col: "ticket_clave", op: "in", val: clavesPag }] })).rows.filter((x) => x.anulado !== true)
      : [];
  } catch { pagosPag = []; }
  const pagosPorClave = new Map<string, Row[]>();
  for (const x of pagosPag) {
    const k = s(x.ticket_clave);
    const L0 = pagosPorClave.get(k) || [];
    L0.push(x);
    pagosPorClave.set(k, L0);
  }
  // TK154 (Emilia t672u): ticket con solicitud de edición/eliminación pendiente → violeta en la lista desde la carga.
  const solPend = pendientesPorClave(await todas(ctx, "solicitudes_cambio"));
  // DEV-149: una factura Migo puede cubrir varios tickets (y el mismo voucher estar en cada uno). La lista recalculaba el
  // cruce sin los otros tickets de la factura y marcaba «Descuadre voucher» en todos. Se suman los OTROS tickets de la factura.
  const idsPorFac = new Map<string, Set<number>>();
  for (const Lk of linkByTk.values()) {
    const f = s(Lk.factura);
    if (!f) continue;
    const set = idsPorFac.get(f) || new Set<number>();
    set.add(n(Lk.ticket_id));
    idsPorFac.set(f, set);
  }
  const filaPorId = new Map<number, Row>(filas.map((r) => [n(r.id), r]));
  const faltanIds = new Set<number>();
  for (const r of filas) {
    const d0 = datosDe(r);
    if (!(Array.isArray(d0.comprobantes) && (d0.comprobantes as Row[]).length)) continue;
    const f = s(linkByTk.get(n(r.id))?.factura) || s((d0.pago_migo as Row | undefined)?.factura) || s(d0.factura);
    for (const id of idsPorFac.get(f) || []) if (id !== n(r.id) && !filaPorId.has(id)) faltanIds.add(id);
  }
  if (faltanIds.size) {
    try {
      for (const r of (await consultar(ctx.db, "tickets", { filtros: [{ col: "id", op: "in", val: [...faltanIds] }] })).rows) filaPorId.set(n(r.id), r);
    } catch { /* sin hermanos: se compara solo este ticket */ }
  }
  const hermanosDe = (r: Row, d: Row): { hermanosTotal: number; hermanos: string[] } | null => {
    const f = s(linkByTk.get(n(r.id))?.factura) || s((d.pago_migo as Row | undefined)?.factura) || s(d.factura);
    const ids = idsPorFac.get(f);
    if (!f || !ids || ids.size < 2) return null;
    let tot = 0;
    const claves: string[] = [];
    for (const id of ids) {
      if (id === n(r.id)) continue;
      const h = filaPorId.get(id);
      if (!h || h.borrado_at || anulIds.has(id) || canc.has(id)) continue;
      const oh = h.orig && typeof h.orig === "object" ? h.orig as Row : {};
      if (oh.anulado === true) continue;
      const v = valorDe(h);
      if (!(v > 0)) continue;
      tot = round2(tot + v);
      claves.push(claveDe(h, leerSerie(h, "so_num")));
    }
    return tot > 0 ? { hermanosTotal: tot, hermanos: claves } : null;
  };
  const items = filas.map((r) => {
    const it = itemHistorial(r, map, hoy, telOk, porCed);
    if (esCancelado(r)) { it.anulado = true; it.cancelado = true; it.estado_doc = "cerrado"; it.saldo = 0; }
    if (tardeIds.has(n(r.id))) it.subido_tarde = true;
    const clave = claveDe(r, leerSerie(r, "so_num")), d = ((cabMap.get(clave)?.datos || {}) as Row);
    if (s(d.nombre)) it.nombre = s(d.nombre);
    if (s(d.apellido)) it.apellido = s(d.apellido);
    if (s(d.cedula)) it.cedula = s(d.cedula);
    if (s(d.notas)) it.notas = s(d.notas);
    if (s(d.recomendaciones)) it.recomendaciones = s(d.recomendaciones);
    const sp = solPend.get(clave) || solPend.get(s(r.so_num));
    if (sp) { it.solicitud_pendiente = true; it.solicitud_edicion_pendiente = { id: sp.id, tipo: sp.tipo, solicitante: sp.solicitante, creado: sp.creado }; }
    const g = r.agendado === true || s(r.agendado).toLowerCase() === "true";
    const ret = s(d.retorno || s(r.fecha_retorno).slice(0, 10));
    const fl = flags.filter((x) => n(x.ticket_id) === n(r.id) || s(x.ticket_clave) === clave);
    const cob = r.cob === true || s(r.cob).toLowerCase() === "true";
    const Lnk = linkByTk.get(n(r.id));
    const inv = Lnk ? factByFac.get(s(Lnk.factura)) : undefined;
    const facTxt = s(d.factura) || (Number(s(r.fac_7)) > 0 ? s(r.fac_7) : "") || s(Lnk?.factura);
    const formaMigo = s(inv?.forma) || (d.pago_migo && typeof d.pago_migo === "object" ? s((d.pago_migo as Row).forma) : "");
    const cobrado = estaPagado(r, { factura: d.factura, linkFac: Lnk?.factura, pagadoBeta: sumaPagosBeta(pagosPorClave.get(clave) || pagosPorClaveAll.get(clave)), total: totalDe(r), cab: cabMap.get(clave) });
    const facReal = hayFactura(r.fac_7, d.factura, Lnk?.factura);
    it.cob = cobrado;
    it.factura = facReal ? (facturaCompleta(facTxt) || facTxt) : "";
    const sinCobro = tipoSinCobro(r, cabMap.get(clave));
    if (sinCobro) it.sin_cobro = sinCobro;
    if (!facReal && d.pre_asociada && typeof d.pre_asociada === "object" && Array.isArray((d.pre_asociada as Row).facturas) && ((d.pre_asociada as Row).facturas as unknown[]).length) it.pre_asociada = true; // DEV-83 (d)
    const pagoDir = esPagoDirecto(r, { datos: d });
    if (pagoDir) it.pago_directo = true;
    // TK156 (Emilia t691u): resumen de pagos en el item → el detalle pinta «Pagos · saldo $0.00» al instante (sin flash falso).
    {
      const pagosT = (pagosPorClave.get(clave) || []) as Row[];
      const pagadoB = sumaPagosBeta(pagosT);
      const totalT = totalDe(r);
      const pmT = d.pago_migo && typeof d.pago_migo === "object" ? d.pago_migo as Row : null;
      const formaT = s(pmT?.forma) || s(d.forma_pago) || formaMigo;
      it.pagos_resumen = {
        total: round2(totalT), pagadoBeta: round2(pagadoB), legado: cobrado ? round2(Math.max(0, totalT - pagadoB)) : 0,
        saldo: cobrado || it.anulado === true ? 0 : round2(Math.max(0, totalT - pagadoB)),
        forma: formaT, ...(pmT ? { factura_migo: s(pmT.factura) || s(d.factura), migo_sin_forma: !formaT } : {}),
        pagos: pagosT.map((x) => ({ id: s(x.id), fecha: s(x.fecha), metodo: s(x.metodo), monto: n(x.monto), ref: s(x.ref), registrado_por: s(x.registrado_por) })),
      };
    }
    it.estado_doc = (it.anulado === true || pagoDir || (cobrado && (facReal || !!sinCobro || r.fac === true || s(r.fac).toLowerCase() === "true"))) ? "cerrado" : "abierto";
    it.led = {
      a: faseA(r) ? 1 : 0, p: cobrado ? 1 : 0, r: enviado(r, env) ? 1 : 0, g: g ? 1 : 0, ret,
      pr: !g && it.anulado !== true && YMD.test(ret) && ret <= addD(hoy, 7) && ret >= addD(hoy, -60) ? 1 : 0,
      ...(fl.length ? { flag: fl.map((x) => s(x.motivo) + (x.factura ? " · factura " + s(x.factura) : "")).join(" / ") } : {}),
      factura: facReal ? facturaCompleta(facTxt) : "",
      ...((formaDeTicket(r, d, formaMigo) || (cobrado ? "no_registrado" : "")) ? { forma: formaDeTicket(r, d, formaMigo) || "no_registrado" } : {}),
      ...(!cobrado && (d.pago_migo || (Lnk && d.factura_sin_cobro !== true)) ? { pagoMigo: 1 } : {}),
      ...(faltaFacDe(r) ? { faltaFactura: 1 } : {}),
      ...(pagoDir ? { pagoDirecto: 1 } : {}),
      ...(!facTxt && cob && !exentoCuadre(r) && esperandoFacturaLunes(fechaGye(r.timestamp), hoy) ? { pendienteLunes: 1 } : {}),
      ...((d.factura_pdf && typeof d.factura_pdf === "object" && (d.factura_pdf as Row).url) ? { facturaPdf: s((d.factura_pdf as Row).url) } : {}),
      // TK156 (Emilia t687u): factura Migo ligada sin forma de pago → aviso amarillo para recepción.
      ...((() => {
        const pmL = d.pago_migo && typeof d.pago_migo === "object" ? d.pago_migo as Row : null;
        const sinForma = !!pmL && !s(pmL.forma) && !s(d.forma_pago);
        const fa = [...faltaTodo(r, d), ...(sinForma ? ["Forma de pago (factura Migo sin forma)"] : [])];
        return { ...(fa.length ? { falta: fa } : {}), ...(sinForma ? { migoSinForma: 1 } : {}) };
      })()),
      ...((() => {
        const comps = (Array.isArray(d.comprobantes) ? d.comprobantes as Row[] : []).filter((x) => x && x.borrado !== true);
        const beta = pagosPorClave.get(clave) || [];
        const pf = pagosFaltanFoto({ beta, legado: metodosPago(r.comp), comps, comprobanteTicket: colTicket(r, "comprobante"), fecha: s(r.timestamp) });
        const fotoPago = comps.length > 0 || beta.some((p) => !!s((p as Row).comprobante_id)) || !!s(colTicket(r, "comprobante"));
        // Cruce del ticket: suma de refs únicas + abonos recibidos, no un chip viejo por foto.
        const pmV = d.pago_migo && typeof d.pago_migo === "object" ? d.pago_migo as Row : null;
        const recV = Array.isArray(d.abonos_recibidos) ? d.abonos_recibidos as Row[] : [];
        const herm = hermanosDe(r, d);
        const tkCruce = cruzarTicketVouchers(comps, {
          totalTicket: totalDe(r),
          totalFacturaMigo: pmV && n(pmV.total) > 0 ? n(pmV.total) : null,
          facturaMigo: s(pmV?.factura) || s(d.factura) || null,
          abonosRecibidos: recV,
          ...(herm ? herm : {}),
        });
        const ocrs = comps.map((x) => resumenOcr(x)).filter(Boolean) as Row[];
        // DEV-149: diferencia ya revisada/aprobada (p. ej. TK-SO-2002) no vuelve a salir como descuadre.
        const ctG = d.cruce_ticket && typeof d.cruce_ticket === "object" ? d.cruce_ticket as Row : null;
        const revisado = !!ctG && !!s(ctG.corregido_por) && s(ctG.estado) === "diferencia";
        const desc = s(tkCruce.estado) === "descuadre" && !revisado ? tkCruce : null;
        const vo = desc ? { estado: tkCruce.estado, monto: tkCruce.suma_vouchers ?? tkCruce.monto, referencia: null, mensaje: tkCruce.mensaje } : ocrs[ocrs.length - 1];
        return { ...(pf.length ? { pagosFaltan: pf } : {}), ...(fotoPago ? { fotoPago: 1 } : {}), ...(vo ? { voucher_ocr: vo } : {}), ...(desc ? { voucher_descuadre: s(desc.mensaje) || 1 } : {}) };
      })()),
    };
    return it;
  });
  const qn = q.toLowerCase();
  const cosmF = s(p.cosm);
  let borr = await listarBorradoresVisibles(ctx, ses);
  if (YMD.test(s(p.desde))) borr = borr.filter((b0) => s(b0.fecha).slice(0, 10) >= s(p.desde));
  if (YMD.test(s(p.hasta))) borr = borr.filter((b0) => s(b0.fecha).slice(0, 10) <= s(p.hasta));
  if (qn) borr = borr.filter((b0) => (s(b0.cliente) + " " + s(b0.factura)).toLowerCase().includes(qn));
  if (todos && cosmF && !qn) {
    const cf = cosmF.toLowerCase();
    borr = borr.filter((b0) => asigDe(b0).toLowerCase().includes(cf) || cf.includes(asigDe(b0).toLowerCase()));
  }
  if (est && est !== "abierto" && est !== "pagado") borr = [];
  // TK94 (Emilia 18/11): los borradores Migo NO van en Tickets; viven en Ventas › Facturas borrador.
  await enriquecerItemsLista(ctx.db, filas, items, cabMap, { map, canje: canjeFacial, facturas: facturasVivo });
  const avisos = avisosDuplicado(L, {
    claveDe: (r) => claveDe(r, leerSerie(r, "so_num")),
    datosPorClave: cabMap,
  });
  for (const it of items) {
    const k = s(it.so_num) || s(it.beta_num);
    const av = (k && avisos.get(k)) || null;
    if (av) it.posible_duplicado = av;
  }
  // TK207: si el enriquecido trajo líneas, su suma manda (más fiel que el sintético). Nunca lo cobrado.
  for (const it of items) {
    let tot = n(it.total) > 0 || (Array.isArray(it.lineas) && (it.lineas as Row[]).length) ? n(it.total) : n(it.estimado);
    if (it.pago_directo === true) tot = 0;
    it.total = tot;
    it.estimado = tot;
    const pr = it.pagos_resumen && typeof it.pagos_resumen === "object" ? it.pagos_resumen as Row : null;
    if (pr) {
      const pagadoB = n(pr.pagadoBeta);
      pr.total = tot;
      pr.legado = it.cob ? round2(Math.max(0, tot - pagadoB)) : 0;
      pr.saldo = it.cob || it.anulado === true ? 0 : round2(Math.max(0, tot - pagadoB));
    }
    if (it.anulado === true || it.estado_doc === "cerrado") it.saldo = 0;
    else it.saldo = pr ? pr.saldo : tot;
  }
  const itemsOut = items;
  return { ok: true, items: itemsOut, total, suma, offset: desde, limit: lim, hayMas: desde + items.length < total, ms: Date.now() - t0, borradores: borr.length };
});

/** Reagendada por Acuity (próxima cita después del ticket) para las filas que se ven; caché de 10 min. */
extend("tk_reagendadas", "any", async (p, ctx, ses) => {
  const rows = (Array.isArray(p.rows) ? p.rows : []).map((x) => n(x)).filter(Boolean).slice(0, 200);
  if (!rows.length) return { ok: true, items: {} };
  const todos = await verTodos(ctx, ses);
  const hoy = ecuadorParts(ctx.now).ymd;
  const tk = (await consultar(ctx.db, "tickets", { cols: ["sheet_row", "timestamp", "nombre", "apellido", "atendido_por", "agendado"], filtros: [{ col: "sheet_row", op: "in", val: rows }] })).rows
    .filter((r) => todos || esPropio(s(r.atendido_por), ses));
  const citas = await citasRango(ctx, addD(hoy, -30), addD(hoy, 90), { ms: 600000 });
  if (!Array.isArray(citas)) return { ok: true, items: {}, acuity: false };
  const items: Record<string, Row> = {};
  for (const r of tk) {
    const f = ymdUtc(r.timestamp);
    const c = f >= addD(hoy, -120) ? citaDeNombre(citas.filter((a) => fechaCita(a) > f), s(r.nombre), s(r.apellido)) : null;
    items[String(r.sheet_row)] = { g: c ? 1 : 0, cita: c ? s(c.datetime) : "" };
  }
  return { ok: true, items, acuity: true };
});
export { normNombre };
