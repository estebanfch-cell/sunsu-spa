// 🖨 Cola de impresión de etiquetas (Emilia 04/12): el botón 🖨 ya no abre una ventana ni usa DYMO Connect.
// Deja UN trabajo en public.dymo_print_jobs (rpc dymo_print_encolar) y el puente oculto de la computadora de
// recepción lo imprime en silencio en la DYMO. El puente dibuja la etiqueta; aquí solo se validan los datos.
// La tabla tiene RLS sin políticas: solo se toca con el cliente de servicio (ctx.db), nunca desde el navegador.
import { extend } from "./handlers.ts";
import { esVisor } from "./permisos.ts";
import { s, type Row } from "./domain.ts";
import { consultar } from "./query.ts";
import { recortarNombreEtiqueta } from "./etiquetas.ts";

const MAX_ETIQUETAS = 300;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** SKU de Migo de un producto físico: SUNSU-XX-### (mismo criterio que MCEtiquetas.codigoDe en el navegador). */
export function codigoEtiqueta(v: unknown): string {
  const raw = s(v).trim().toUpperCase().replace(/\s+/g, "");
  const corto = raw.replace(/^SUNSU-/, "");
  if (/^(INV|AC|PQ|GC)-/.test(corto)) return "";
  return /^[A-Z]{2,3}-\d{3}$/.test(corto) ? "SUNSU-" + corto : "";
}

extend("etiqueta_imprimir", "any", async (p, ctx, ses) => {
  if (esVisor(ses.rol)) return { error: "Esta cuenta no puede imprimir etiquetas" };
  const codigo = codigoEtiqueta(p.codigo);
  if (!codigo) return { error: "Este producto no tiene código Sunsu para la etiqueta" };
  const cantidad = Math.round(Number(String(p.cantidad ?? "").replace(",", ".")));
  if (!(cantidad >= 1)) return { error: "La cantidad tiene que ser 1 o más" };
  const n = Math.min(MAX_ETIQUETAS, cantidad);
  const nombre = recortarNombreEtiqueta(s(p.nombre).replace(/[\u0000-\u001f]+/g, " ").trim().slice(0, 120));
  const orden = s(p.orden).replace(/[\u0000-\u001f]+/g, " ").trim().slice(0, 40);
  const consig = p.consig === true || p.consig === 1 || p.consig === "1" || p.consig === "true";
  const id = await ctx.db.rpc("dymo_print_encolar", { p_codigo: codigo, p_nombre: nombre, p_consig: consig, p_orden: orden, p_cantidad: n });
  if (!id || typeof id !== "string") return { error: "No se pudo enviar a la impresora" };
  return { ok: true, id, cantidad: n };
});

extend("etiqueta_estado", "any", async (p, ctx, ses) => {
  if (esVisor(ses.rol)) return { error: "Esta cuenta no puede imprimir etiquetas" };
  const id = s(p.id).trim();
  if (!UUID.test(id)) return { error: "Falta el trabajo de impresión" };
  const r = (await consultar(ctx.db, "dymo_print_jobs", { cols: ["id", "status", "error"], filtros: [{ col: "id", op: "eq", val: id }], limite: 1 })).rows[0] as Row | undefined;
  if (!r) return { error: "No encontré ese trabajo de impresión" };
  return { ok: true, id, status: s(r.status), error: s(r.error) || null };
});
