// DEV-83 (Emilia 09/12, TK-SO-2133): «Quitar factura». Solo admin. Deshace una asociación de factura Migo equivocada
// en UN ticket sin tocar los demás tickets de esa factura:
//   - borra el vínculo de cuadre de ese ticket (los de otros tickets quedan);
//   - limpia factura / pago Migo / PDF de la cabecera del ticket;
//   - anula (no borra) el pago que el cruce de Migo creó para esa factura en ese ticket;
//   - si el borrador Migo apuntaba a este ticket, lo pasa a otro ticket asociado a mano o lo deja sin asociar;
//   - deja una marca persistente (ticket + factura) que el cruce automático respeta (beta_tickets.datos.facturas_excluidas),
//     así que no vuelve a asociar esa factura a ese ticket; asociarla a mano otra vez la limpia;
//   - recalcula el cuadre y deja bitácora.
// No toca líneas, totales, stock ni comisiones: el total de la lista y el del ticket siguen iguales. No requiere migración.
import { extend } from "./handlers.ts";
import { ADMIN, n, s, type Row } from "./domain.ts";
import { actorOf, logAccion, type Ctx, type Ses } from "./lib.ts";
import { esAdmin } from "./permisos.ts";
import { clavesDeBorrador, estadoBorrador, facSeq, facturaNorm } from "./migo_cuadre.ts";
import { cuadreTrasTicket } from "./migo_cuadre_api.ts";
import { asigDe } from "./borradores_asig.ts";
import { cargarTicket, catalogoMap, claveTicket, estadoLink, todas, totalTicket } from "./tk_ligar_factura_api.ts";

function money(v: number): number { return Math.round((Number(v) || 0) * 100) / 100; }
function obj(x: unknown): Row { return x && typeof x === "object" && !Array.isArray(x) ? { ...(x as Row) } : {}; }
function lista(x: unknown): string[] { return Array.isArray(x) ? (x as unknown[]).map((v) => s(v)).filter(Boolean) : []; }
function marcaMigo(fac: string): string { return "Factura Migo " + fac + " ·"; }

/** Facturas que hoy tiene el ticket: cabecera, vínculo de cuadre (una o varias) y número del sistema anterior. */
function facturasDelTicket(t: Row, cab: Row | undefined, link: Row | undefined): string[] {
  const d = obj(cab?.datos);
  const out = [facturaNorm(d.factura), facturaNorm(link?.factura), ...lista(link?.facturas).map(facturaNorm), facturaNorm(t.fac_7)];
  return [...new Set(out.filter(Boolean))];
}

function apuntaAlTicket(b0: Row, clave: string, id: number): boolean {
  return clavesDeBorrador(b0).includes(clave) || s(b0.ticket_clave) === clave || (!!id && n(b0.ticket_id) === id);
}

export async function quitarFactura(ctx: Ctx, ses: Ses, p: Row): Promise<Row> {
  // Revisión de admin en el servidor (el botón solo se oculta en pantalla).
  if (!esAdmin(ses.rol)) return { error: "Solo administración puede quitar una factura" };
  const loaded = await cargarTicket(ctx, s(p.clave || p.ticket_clave || p.ticket_id));
  if ("error" in loaded) return loaded;
  const { t, cab, link } = loaded;
  const clave = claveTicket(t);
  const id = n(t.id);
  let facs = facturasDelTicket(t, cab, link);
  if (s(p.factura)) {
    const want = facturaNorm(p.factura);
    if (!want || !facs.includes(want)) return { error: "Ese ticket no tiene asociada la factura " + (want || s(p.factura)) };
    facs = [want];
  }
  if (!facs.length) return { error: "Este ticket no tiene factura asociada" };
  const motivo = s(p.motivo).trim().slice(0, 300);
  const actor = actorOf(ses);
  const quien = s(ses.name) || actor;
  const now = ctx.now.toISOString();

  const [links, borradores, pagos, tickets, cabs] = await Promise.all([
    todas(ctx, "beta_cuadre_link"), todas(ctx, "beta_migo_borradores"), todas(ctx, "beta_pagos"), todas(ctx, "tickets"), todas(ctx, "beta_tickets"),
  ]);
  const tieneFac = (L: Row, f: string) => facturaNorm(L.factura) === f || lista(L.facturas).some((x) => facturaNorm(x) === f);
  const otrosLinks = links.filter((L) => n(L.ticket_id) !== id && facs.some((f) => tieneFac(L, f)));
  const porId = new Map(tickets.map((x) => [n(x.id), x]));
  const otros = [...new Set(otrosLinks.map((L) => claveTicket(porId.get(n(L.ticket_id)) || { id: L.ticket_id })))];
  const pagosMigo = pagos.filter((pg) => pg.anulado !== true && s(pg.ticket_clave) === clave && facs.some((f) => s(pg.nota).startsWith(marcaMigo(f))));
  const borr = borradores.filter((b0) => facs.includes(s(b0.factura)) && apuntaAlTicket(b0, clave, id));

  if (p.confirmar !== true) {
    return {
      ok: true, preview: true, ticket_clave: clave, facturas: facs, otros_tickets: otros,
      pagos_migo: pagosMigo.map((pg) => ({ id: s(pg.id), metodo: s(pg.metodo), monto: money(n(pg.monto)) })),
      borrador: borr.map((b0) => ({ factura: s(b0.factura), estado: s(b0.estado) })),
    };
  }

  // 1) Cabecera: sin factura ni pago Migo, y la marca persistente (ticket + factura) en la misma escritura.
  const d0 = obj(cab?.datos);
  const datos: Row = { ...d0 };
  const pdf = obj(d0.factura_pdf);
  const pdfFac = facturaNorm(pdf.factura);
  const delFacturaCab = facs.includes(facturaNorm(d0.factura));
  delete datos.factura; delete datos.pago_migo; delete datos.factura_ligar; delete datos.factura_sin_cobro;
  if (d0.factura_pdf && ((pdfFac && facs.includes(pdfFac)) || (!pdfFac && delFacturaCab))) delete datos.factura_pdf;
  const prevEx = (Array.isArray(d0.facturas_excluidas) ? d0.facturas_excluidas as unknown[] : [])
    .filter((x) => !facs.includes(facturaNorm(x && typeof x === "object" ? (x as Row).factura : x)));
  datos.facturas_excluidas = [
    ...prevEx,
    ...facs.map((f) => ({
      factura: f, por: actor, at: now, ...(motivo ? { motivo } : {}),
      ...(d0.pago_migo && facturaNorm(obj(d0.pago_migo).factura) === f ? { pago_migo: d0.pago_migo } : {}),
    })),
  ].slice(-30);
  const hist = [...(Array.isArray(cab?.historial) ? cab!.historial as Row[] : []), {
    fecha: now, accion: "quitar factura", detalle: facs.join(" + ") + (motivo ? " · " + motivo : ""), actor,
  }].slice(-100);
  if (cab) {
    await ctx.db.write(actor, "beta_tickets", "update", { clave }, { datos, historial: hist, updated_at: now, actualizado_por: actor });
  } else {
    await ctx.db.write(actor, "beta_tickets", "insert", {}, { clave, sheet_row: t.sheet_row ?? null, datos, historial: hist, actualizado_por: actor, updated_at: now });
  }

  // 2) Vínculo de cuadre de ESTE ticket (los de otros tickets de la misma factura no se tocan).
  if (link && n(link.ticket_id)) await ctx.db.write(actor, "beta_cuadre_link", "delete", { ticket_id: n(link.ticket_id) }, null);

  // 3) Número de factura del sistema anterior: si es esta factura, se limpia (si no, el cruce la volvería a leer).
  const seqs = new Set(facs.map((f) => facSeq(f)));
  if (id && s(t.fac_7) && seqs.has(facSeq(t.fac_7))) {
    await ctx.db.write(actor, "tickets", "update", { id }, { fac: false, fac_7: "" });
  }

  // 4) Pagos que creó el cruce de Migo para esa factura en este ticket: se anulan, no se borran.
  const anulados: Row[] = [];
  for (const pg of pagosMigo) {
    await ctx.db.write(actor, "beta_pagos", "update", { id: s(pg.id) }, {
      anulado: true, anulado_por: quien, anulado_motivo: "Factura " + facs.join(" + ") + " quitada del ticket" + (motivo ? ": " + motivo : ""), anulado_at: now,
    });
    if (s(pg.caja_mov_id)) {
      await ctx.db.write(actor, "beta_caja_movimientos", "update", { id: s(pg.caja_mov_id) }, { anulado: true, anulado_por: quien, anulado_motivo: "Pago anulado: factura quitada del ticket", anulado_at: now });
    }
    anulados.push({ id: s(pg.id), metodo: s(pg.metodo), monto: money(n(pg.monto)) });
  }

  // 5) Borrador Migo: si apuntaba a este ticket pasa a otro ticket asociado a mano, o queda sin asociar (y el cuadre lo reabre).
  const borrador: Row[] = [];
  for (const b0 of borr) {
    const f = s(b0.factura);
    if (estadoBorrador(b0.estado) !== "vinculado") { borrador.push({ factura: f, estado: s(b0.estado), accion: "sin cambios" }); continue; }
    const restantes = clavesDeBorrador(b0).filter((k) => k !== clave);
    const manual = otrosLinks.find((L) => s(L.tipo) === "manual" && tieneFac(L, f) && porId.get(n(L.ticket_id)));
    const tm = manual ? porId.get(n(manual.ticket_id))! : null;
    const dB = obj(b0.datos);
    if (tm) {
      const cm = claveTicket(tm);
      const claves = [...new Set([cm, ...restantes])];
      await ctx.db.write(actor, "beta_migo_borradores", "update", { factura: f }, {
        ticket_id: n(tm.id) || null, ticket_clave: cm, tickets_vinculados: claves, datos: { ...dB, tickets_vinculados: claves },
        nota: "factura quitada de " + clave + " por " + quien + "; ahora en " + claves.join(" + "), updated_at: now,
      });
      borrador.push({ factura: f, accion: "repuntado", ticket_clave: cm });
    } else {
      const dN = { ...dB }; delete dN.tickets_vinculados;
      await ctx.db.write(actor, "beta_migo_borradores", "update", { factura: f }, {
        estado: asigDe(b0) ? "asignado" : "pendiente", ticket_id: null, ticket_clave: null, tickets_vinculados: [],
        aprobado_por: null, aprobado_at: null, datos: dN,
        nota: "factura quitada de " + clave + " por " + quien + "; sin ticket asociado", updated_at: now,
      });
      borrador.push({ factura: f, accion: "sin asociar" });
    }
  }

  // 6) Los vínculos manuales que quedan en la misma factura no se recalculan solos: se actualiza su suma y su estado.
  try {
    const cat = await catalogoMap(ctx);
    const cabPor = new Map(cabs.map((c) => [s(c.clave), c]));
    for (const f of facs) {
      const grupo = otrosLinks.filter((L) => tieneFac(L, f));
      if (!grupo.length) continue;
      const suma = money(grupo.reduce((a, L) => {
        const tk = porId.get(n(L.ticket_id));
        return a + (tk ? totalTicket(tk, cabPor.get(claveTicket(tk)), cat) : 0);
      }, 0));
      for (const L of grupo) {
        if (s(L.tipo) !== "manual" || lista(L.facturas).length > 1) continue;
        const diff = money(suma - n(L.total_factura));
        await ctx.db.write(actor, "beta_cuadre_link", "update", { ticket_id: n(L.ticket_id) }, {
          total_tickets: suma, diferencia_monto: diff, estado: estadoLink(diff), updated_at: now,
        });
      }
    }
  } catch { /* el cuadre completo de abajo lo corrige */ }

  // 7) Cuadre otra vez (respeta la marca), y bitácora.
  const cuadre = await cuadreTrasTicket(ctx, actor);
  const detalle = clave + " · " + facs.join(" + ")
    + (otros.length ? " · sigue en " + otros.join(" + ") : "")
    + (anulados.length ? " · pagos Migo anulados: " + anulados.map((x) => "$" + n(x.monto).toFixed(2)).join(", ") : "")
    + (borrador.length ? " · borrador: " + borrador.map((x) => s(x.accion)).join(", ") : "")
    + (motivo ? " · motivo: " + motivo : "");
  try { await logAccion(ctx.db, actor, "QUITAR FACTURA", detalle); } catch { /* log opcional */ }
  return {
    ok: true, quitada: true, ticket_clave: clave, facturas: facs, otros_tickets: otros,
    pagos_anulados: anulados, borrador, excluida: true, cuadre: cuadre && cuadre.ok !== false,
  };
}

extend("tk_factura_quitar", ADMIN, async (p, ctx, ses) => quitarFactura(ctx, ses, p));
