// 04/12/2026 (Emilia t1087): UNA sola fuente de stock. Ajustes y conteos de Venta y de la bodega
// Consignación se escriben en erp_stock + erp_movimientos (stock_delta → applyPlan/erp_tx), igual que
// tickets y Recepciones, para que Inventario, la ficha, los conteos y Recepciones muestren el mismo número.
// Solo Cabina y Oficina (que aún se muestran desde la hoja cabina_inventario) siguen en beta_stock_movimientos.
import type { Ctx } from "./lib.ts";
import { s, type Row } from "./domain.ts";
import { runErp } from "./erp.ts";
import { BOD_VENTA } from "./productos.ts";

/** Grupo de Productos → bodega del kardex. CONSIGNACION = bodega VENTA (nombre histórico del grupo). */
// DEV-74b: BCONSIG ya no es otra bodega física; todo es Venta (el dueño consignación va en el movimiento).
export const KARDEX_GRUPO: Record<string, string> = { CONSIGNACION: BOD_VENTA, BCONSIG: BOD_VENTA };

export interface MovStock {
  producto_id: string; sku: string; bodega: string; sub?: string; delta: number;
  tipo: "ajuste" | "conteo" | "transferencia"; doc_id: string; doc_numero: string; nota: string; propietario?: string;
}

export function vaAlKardex(grupo: string): boolean { return !!KARDEX_GRUPO[s(grupo).toUpperCase()]; }

/** Clave idempotente: el mismo ajuste/conteo aplicado dos veces no mueve el stock dos veces. */
export function refStock(m: MovStock): string {
  return `stk:${m.doc_id || m.doc_numero}:${m.producto_id}:${s(m.bodega).toUpperCase()}${m.tipo === "transferencia" ? (m.delta < 0 ? ":out" : ":in") : ""}`;
}

export async function escribirStock(ctx: Ctx, actor: string, movs: MovStock[]): Promise<Row> {
  const reales = movs.filter((m) => Number.isFinite(m.delta) && Math.abs(m.delta) > 1e-9);
  const kardex = reales.filter((m) => vaAlKardex(m.bodega));
  if (kardex.length) {
    const out = await runErp("stock_delta", {
      aprobar_negativo: true,
      moves: kardex.map((m) => ({
        producto_id: m.producto_id, bodega_id: KARDEX_GRUPO[s(m.bodega).toUpperCase()], delta: m.delta,
        tipo: m.tipo === "transferencia" ? (m.delta < 0 ? "transferencia_out" : "transferencia_in") : m.tipo,
        doc_tipo: m.tipo === "conteo" ? "conteo_fisico" : m.tipo === "transferencia" ? "transferencia_beta" : "ajuste", doc_id: m.doc_id || undefined,
        nota: m.nota && m.nota.includes(m.doc_numero) ? m.nota : [m.doc_numero, m.nota].filter(Boolean).join(" · "), legacy_ref: refStock(m), ...(m.propietario ? { propietario: m.propietario } : {}),
      })),
    }, ctx.db, actor, ctx.now) as Row;
    if (out && out.error) return out;
  }
  for (const m of reales.filter((x) => !vaAlKardex(x.bodega))) {
    await ctx.db.write(actor, "beta_stock_movimientos", "insert", {}, {
      id: crypto.randomUUID(), fecha: ctx.now.toISOString(), producto_id: m.producto_id, sku: m.sku,
      bodega: s(m.bodega).toUpperCase(), sububicacion: s(m.sub) || null, delta: m.delta, tipo: m.tipo,
      doc_id: m.doc_id || null, doc_numero: m.doc_numero, actor, nota: m.nota,
      ...(m.propietario ? { propietario: m.propietario } : {}),
    });
  }
  return { ok: true, kardex: kardex.length, overlay: reales.length - kardex.length };
}
