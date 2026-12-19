// DEV-95 (Emi 12-dic-2026): cualquier cosmetóloga/recepción puede ABRIR (solo lectura) un ticket ajeno cuando lo abre
// desde el historial de una clienta. La lista general de Tickets sigue mostrando solo los propios.
// El servidor autoriza así: staff activo (no visor) con acceso total a Clientas (el mismo que le muestra el historial
// completo) + el ticket pertenece a ESA clienta. Y devuelve una vista recortada: sin comisiones, sin costos, sin
// cuadre con Migo ni sumas agregadas, y sin ninguna acción (editar / cancelar / pedir aprobación / subir).
import type { Ctx, Ses } from "./lib.ts";
import { acceso, esAdmin, esVisor, matrizDe } from "./permisos.ts";
import { s, type Row } from "./domain.ts";
import { claveCliente } from "./ventas.ts";
import { canonDeClave, cargarAlias } from "./clientes_alias.ts";

/** ¿Puede este usuario ver (solo lectura) el ticket `r` porque lo abre desde el historial de la clienta `clienteKey`? */
export async function puedeVerDesdeHistorial(ctx: Ctx, ses: Ses | undefined, r: Row, clienteKey: unknown): Promise<boolean> {
  const k = s(clienteKey).trim();
  if (!k || !ses || !r || r.borrado_at) return false;
  if (esVisor(ses.rol)) return false;
  // Staff activo: una cuenta bloqueada no abre nada.
  try {
    const u = (await ctx.db.all("usuarios")).find((x) => s(x.id) === s(ses.uid) || (!s(ses.uid) && s(x.nombre) === s(ses.name)));
    if (u && u.bloqueado === true) return false;
  } catch { /* sin tabla de usuarios: la sesión ya es válida */ }
  // Mismo permiso que le muestra el historial completo de la clienta.
  if (!esAdmin(ses.rol) && acceso(ses.rol, "clientes", await matrizDe(ctx.db)) !== "todos") return false;
  try { await cargarAlias(ctx.db); } catch { /* sin alias */ }
  const canon = canonDeClave(k), delTicket = claveCliente(r);
  return delTicket === canon || canonDeClave(delTicket) === canon;
}

const PROHIBIDAS = /comision|costo|utilidad|margen/i;
function limpiar(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(limpiar);
  if (v && typeof v === "object") {
    const o: Row = {};
    for (const [k, x] of Object.entries(v as Row)) if (!PROHIBIDAS.test(k)) o[k] = limpiar(x);
    return o;
  }
  return v;
}

/** Vista de solo lectura de un ticket ajeno: lo que ve el staff de un ticket, sin comisiones, costos ni cuadre. */
export function vistaAjena(v: Row): Row {
  const o = limpiar(v) as Row;
  for (const k of ["cuadre", "cuadre_lineas", "facturas_cuadre", "cuadre_hermanos", "justificacion_descuento", "historial", "staff", "edicion",
    "facturas_sugeridas", "puede_elegir_factura", "exclSistema", "excluirCosmetologa", "excluirNota", "envios", "faltan", "pagosFaltan",
    "falta_factura", "posible_duplicado", "cruce_ticket", "abonos_recibidos", "promos", "campos", "corregidos"]) delete o[k];
  o.faltan = []; o.flags = []; o.pagosFaltan = []; o.promos = [];
  // Sin el detalle de cobros (lo ve quien cobra): solo el ticket, sus líneas y su total.
  o.pagos = {};
  if (Array.isArray(o.documentos)) o.documentos = (o.documentos as Row[]).filter((d) => !["comprobante", "factura", "voucher"].includes(s(d.tipo)));
  const t = o.ticket as Row | undefined;
  if (t && Array.isArray(t.leds)) t.leds = (t.leds as Row[]).filter((l) => s(l.k) !== "com" && s(l.k) !== "fac" && s(l.k) !== "cob");
  if (Array.isArray(o.chips)) o.chips = (o.chips as Row[]).filter((c) => !/com|fac|cobr|pago/i.test(s(c.k)));
  Object.assign(o, { ajeno: true, admin: false, soloLectura: true, puedeEditar: false, puedePedir: false, puedeCancelar: false, costosVisibles: false });
  return o;
}
