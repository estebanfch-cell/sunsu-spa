// Marcar (o quitar) «Pago Directo» en un ticket ya guardado. Solo admin.
// Usa los mismos campos que esPagoDirecto ya lee (notas_generales «Pago Directo EGB»,
// justificacion_descuento «Pago directo», estimado 0 y la cabecera beta_tickets).
// No toca líneas, gift cards, cajas, paquetes, stock ni el snapshot de costos.
import { extend } from "./handlers.ts";
import { ADMIN, esCancelado, n, s, type Row } from "./domain.ts";
import { redactarAuditoria } from "./audit_redact.ts";
import { actorOf, logAccion, type Ctx, type Ses } from "./lib.ts";
import { esAdmin } from "./permisos.ts";
import { esPagoDirecto, ticketPorClave } from "./tickets_beta_api.ts";
import { tipoSinCobro } from "./sin_cobro.ts";
import { claveDe } from "./ticket_beta.ts";
import { leerSerie } from "./series.ts";

const MARCA_NOTA = "Pago Directo EGB";
const MARCA_JUST = "Pago directo";

function obj(x: unknown): Row {
  return x && typeof x === "object" && !Array.isArray(x) ? { ...(x as Row) } : {};
}

function conMarcaNota(notas: string): string {
  if (/pago\s*directo(\s+egb)?/i.test(notas) || /descuento:\s*directo/i.test(notas)) return notas.trim();
  const base = notas.trim();
  return (base ? base + "\n" : "") + MARCA_NOTA;
}

/** La marca queda al final: si hay que recortar, se conserva el cierre. */
function recortar(t: string, max = 2000): string {
  const x = t.trim();
  return x.length <= max ? x : x.slice(x.length - max);
}

export async function marcarPagoDirecto(ctx: Ctx, ses: Ses, p: Row): Promise<Row> {
  if (!esAdmin(ses.rol)) return { error: "Solo administración puede marcar pago directo" };
  const t = await ticketPorClave(ctx, s(p.clave || p.ticket_clave || p.so_num));
  if (!t) return { error: "Ticket no encontrado" };
  if (esCancelado(t)) return { error: "El ticket está cancelado" };
  const clave = claveDe(t, leerSerie(t, "so_num")) || s(t.so_num) || s(t.beta_num);
  if (!clave) return { error: "Ticket no encontrado" };
  const actor = actorOf(ses);
  const now = ctx.now.toISOString();
  const motivo = s(p.nota || p.motivo).trim().slice(0, 300);
  const quitar = p.quitar === true || p.quitar === "true";

  let cabs: Row[] = [];
  try { cabs = await ctx.db.all("beta_tickets"); } catch { cabs = []; }
  const cab = cabs.find((c) => s(c.clave) === clave);
  const datos0 = obj(cab?.datos);
  const marca = obj(datos0.pago_directo_marca);
  const ya = esPagoDirecto(t, { datos: datos0 });

  if (!quitar && ya) {
    return { ok: true, ya: true, pago_directo: true, ticket_clave: clave, reversible: marca.activo === true };
  }
  if (quitar && !ya) return { error: "Este ticket no está marcado como pago directo" };
  if (quitar && marca.activo !== true) {
    return { error: "Este pago directo viene del ticket original: no se puede quitar sin tocar sus líneas" };
  }

  const orig0 = obj(t.orig);
  const notasAntes = s(t.notas_generales);
  const estAntes = n(t.estimado);
  const justAntes = s(orig0.justificacion_descuento);
  const teniaNotas = Object.prototype.hasOwnProperty.call(datos0, "notas");
  const teniaJust = Object.prototype.hasOwnProperty.call(datos0, "justificacion_descuento");

  let notas = notasAntes;
  let estimado = estAntes;
  let just = justAntes;
  const datos: Row = { ...datos0 };
  let accionAud = "MARCAR_PAGO_DIRECTO";
  let accionHist = "pago directo";

  if (quitar) {
    notas = s(marca.notas);
    estimado = n(marca.estimado);
    just = s(marca.justificacion);
    if (marca.tenia_datos_notas === true) datos.notas = marca.datos_notas ?? "";
    else delete datos.notas;
    if (marca.tenia_datos_just === true) datos.justificacion_descuento = marca.datos_justificacion ?? "";
    else delete datos.justificacion_descuento;
    delete datos.pago_directo_marca;
    accionAud = "QUITAR_PAGO_DIRECTO";
    accionHist = "quitar pago directo";
  } else {
    notas = conMarcaNota(notasAntes);
    if (!/pago\s*directo/i.test(justAntes)) just = MARCA_JUST;
    datos.notas = recortar(notas);
    datos.justificacion_descuento = just;
    // $0 en la fila, igual que un pago directo creado en el formulario. Si bajar el estimado
    // reclasificara el ticket como canje/cortesía, las líneas se pintarían en $0: se deja el estimado
    // y el total igual queda en $0 porque esPagoDirecto manda en la lista y en el detalle.
    const origTmp: Row = { ...orig0 };
    if (just) origTmp.justificacion_descuento = just;
    const cabTmp = cab ? { ...cab, datos } : null;
    const reclasifica = !!tipoSinCobro({ ...t, estimado: 0, notas_generales: notas, orig: origTmp }, cabTmp) && !tipoSinCobro(t, cab);
    estimado = reclasifica ? estAntes : 0;
    datos.pago_directo_marca = {
      activo: true,
      estimado: estAntes,
      notas: notasAntes,
      justificacion: justAntes,
      tenia_datos_notas: teniaNotas,
      datos_notas: teniaNotas ? datos0.notas : null,
      tenia_datos_just: teniaJust,
      datos_justificacion: teniaJust ? datos0.justificacion_descuento : null,
      por: actor,
      at: now,
      ...(motivo ? { nota: motivo } : {}),
    };
  }

  const orig: Row = { ...orig0 };
  if (just) orig.justificacion_descuento = just;
  else delete orig.justificacion_descuento;

  const match = t.id != null && t.id !== "" ? { id: t.id } : (t.sheet_row != null && t.sheet_row !== "" ? { sheet_row: t.sheet_row } : { so_num: clave });
  const saved = await ctx.db.write(actor, "tickets", "update", match, {
    notas_generales: recortar(notas),
    estimado,
    orig,
  });
  if (!saved) return { error: "No se pudo guardar el ticket" };

  const hist = [...(Array.isArray(cab?.historial) ? cab!.historial as Row[] : []), {
    fecha: now, accion: accionHist, detalle: (quitar ? "Se quitó la marca" : "Marcado como pago directo") + (motivo ? " · " + motivo : ""), actor,
  }].slice(-100);
  const cabPatch = { datos, historial: hist, updated_at: now, actualizado_por: actor };
  if (cab) await ctx.db.write(actor, "beta_tickets", "update", { clave }, cabPatch);
  else await ctx.db.write(actor, "beta_tickets", "insert", {}, { clave, sheet_row: t.sheet_row ?? null, ...cabPatch });

  const antes = { notas_generales: notasAntes, estimado: estAntes, justificacion_descuento: justAntes };
  const despues = { notas_generales: recortar(notas), estimado, justificacion_descuento: just, ...(motivo ? { nota: motivo } : {}) };
  try {
    await ctx.db.write(actor, "audit_log", "insert", {}, {
      actor, actor_fuente: "app.user", tabla: "tickets", fila_id: clave, accion: accionAud,
      antes: redactarAuditoria(antes), despues: redactarAuditoria(despues),
    });
  } catch { /* el trigger de audit_log también anota */ }
  try {
    await logAccion(ctx.db, actor, quitar ? "QUITAR PAGO DIRECTO" : "PAGO DIRECTO", clave + (motivo ? " · " + motivo : ""));
  } catch { /* log opcional */ }

  const pago = esPagoDirecto({ ...t, notas_generales: recortar(notas), estimado, orig }, { datos });
  // Emilia 2026-12-19: Comisiones y el rol leen la marca y dejan el ticket en $0; no se reescriben líneas ni snapshots.
  return { ok: true, pago_directo: pago, quitado: quitar || undefined, ticket_clave: clave, estimado, reversible: !quitar };
}

extend("tk_marcar_pago_directo", ADMIN, async (p, ctx, ses) => marcarPagoDirecto(ctx, ses, p));
