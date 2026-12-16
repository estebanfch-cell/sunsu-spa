// Fila blanca de Tickets (leyenda, 15/12/2026): sin alerta roja, amarilla ni violeta.
// Emilia, 16/12/2026: un ticket en blanco ya está revisado. El rojo (falta factura o no cuadra)
// no se paga. La barra verde de WhatsApp no saca al ticket del blanco.
import type { Db } from "./db.ts";
import { esCancelado, n, s, ymdUtc, type Row } from "./domain.ts";
import { esPagoDirecto, faltaDe, faltaFacturaTicket, hayFactura, pagosFaltanFoto } from "./tickets_beta_api.ts";
import { exentoFaltaFactura } from "./sin_cobro.ts";
import { totalValorTicket } from "./ticket_lista_card.ts";
import { claveDe } from "./ticket_beta.ts";
import { pendientesPorClave } from "./propuesta_edicion.ts";
import { metodosPago } from "./pagos_caja.ts";
import { leerSerie } from "./series.ts";

export function esFilaBlanca(p: { anulado?: boolean; borrador?: boolean; solicitud?: boolean; faltaFactura?: boolean; flag?: boolean; faltaVoucher?: boolean }): boolean {
  return !p.anulado && !p.borrador && !p.solicitud && !p.faltaFactura && !p.flag && !p.faltaVoucher;
}

async function todas(db: Db, t: string): Promise<Row[]> {
  try { return await db.all(t); } catch { return []; }
}

/** Ids de tickets que la lista pinta en blanco. */
export async function ticketsEnBlanco(db: Db, tickets: Row[]): Promise<Set<string>> {
  const [flags, sols, cabs, links, pagos] = await Promise.all([
    todas(db, "beta_ticket_flags"),
    todas(db, "solicitudes_cambio"),
    todas(db, "beta_tickets"),
    todas(db, "beta_cuadre_link"),
    todas(db, "beta_pagos"),
  ]);
  const solPend = pendientesPorClave(sols);
  const cabDe = new Map<string, Row>();
  for (const c of cabs) {
    const k = s(c.clave) || s(c.ticket_clave) || s(c.so_num);
    if (k) cabDe.set(k, c);
  }
  const linkDe = new Map<number, Row>();
  for (const L of links) if (s(L.factura) && s(L.estado) !== "rechazado") linkDe.set(n(L.ticket_id), L);
  const pagosDe = new Map<string, Row[]>();
  for (const p of pagos) {
    if (p.anulado === true) continue;
    const k = s(p.ticket_clave);
    const L = pagosDe.get(k) || [];
    L.push(p);
    pagosDe.set(k, L);
  }
  const flagDe = new Set<string>();
  for (const f of flags) {
    if (f.resuelto === true || s(f.estado) === "resuelto") continue;
    if (s(f.ticket_id)) flagDe.add("id:" + s(f.ticket_id));
    if (s(f.ticket_clave)) flagDe.add("k:" + s(f.ticket_clave));
  }
  const out = new Set<string>();
  for (const t of tickets) {
    if (t.borrado_at || esCancelado(t)) continue;
    if ((t.borrador || t.por_completar) && !s(t.so_num)) continue;
    const so = leerSerie(t, "so_num") || s(t.so_num);
    const clave = claveDe(t, so);
    const cab = cabDe.get(clave) || cabDe.get(s(t.beta_num)) || cabDe.get(so);
    const datos = (cab?.datos && typeof cab.datos === "object" ? cab.datos : {}) as Row;
    const link = linkDe.get(n(t.id));
    const facReal = hayFactura(t.fac_7, datos.factura, link?.factura);
    const pagoDir = esPagoDirecto(t, { datos });
    const totalLista = (() => {
      if (pagoDir) return 0;
      const v = totalValorTicket(t, { cab, canje: /^\s*SI\b/i.test(s(t.paquete)) });
      return v > 0 ? v : n(t.estimado);
    })();
    const faltaFac = faltaFacturaTicket({
      anulado: esCancelado(t), facReal, total: totalLista, fecha: ymdUtc(t.timestamp),
      pagoDirecto: pagoDir, exento: exentoFaltaFactura(t, cab),
    });
    const solicitud = solPend.has(clave) || solPend.has(so) || solPend.has(s(t.beta_num));
    const flag = flagDe.has("id:" + s(t.id)) || flagDe.has("k:" + clave) || flagDe.has("k:" + so);
    const comps = (Array.isArray(datos.comprobantes) ? datos.comprobantes as Row[] : []).filter((x) => x && x.borrado !== true);
    const pf = pagosFaltanFoto({
      beta: pagosDe.get(clave) || pagosDe.get(so) || [],
      legado: metodosPago(t.comp),
      comps, comprobanteTicket: t.comprobante, fecha: s(t.timestamp),
    });
    const faltaTxt = faltaDe(t, datos);
    const faltaVoucher = pf.length > 0 || faltaTxt.some((x) => /comprobante|voucher|transferencia/i.test(x));
    if (!esFilaBlanca({ anulado: false, borrador: false, solicitud, faltaFactura: faltaFac, flag, faltaVoucher })) continue;
    if (s(t.id)) out.add(s(t.id));
    for (const r of [so, s(t.beta_num), s(t.so_num)]) if (r) out.add(r);
  }
  return out;
}
