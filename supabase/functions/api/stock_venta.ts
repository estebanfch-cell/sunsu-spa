// DEV-98 (Emilia 12/12/2026): UNA sola fuente para el stock de Venta que ven los tickets, el Catálogo y Compras.
// Es erp_stock (el kardex), la misma que usan Inventario, la ficha del producto, Recepciones y el conteo.
// Antes getInventario recalculaba Venta con la hoja del 24/10 (corte + tickets + entradas viejas): una recepción
// nueva (RST sin OC, kardex) no se veía y el ticket decía «Sin stock» con 6 unidades en la base.
import type { Db } from "./db.ts";
import { s, n, skuCode, type Row } from "./domain.ts";

function round4(x: number): number { return Math.round(x * 10000) / 10000; }

/** Bodega de Venta (la única donde se vende; DEV-74b). */
export function bodegaVenta(bodegas: Row[]): Row | undefined {
  return bodegas.find((b) => s(b.codigo) === "VENTA") || bodegas.find((b) => s(b.tipo) === "venta");
}

/** código (AS-002) → unidades en la bodega Venta según erp_stock. null si el ERP no está (tests viejos / sin tablas). */
export async function ventaErpPorCodigo(db: Db): Promise<Map<string, number> | null> {
  let prods: Row[] = [], bodegas: Row[] = [], stock: Row[] = [];
  try {
    prods = await db.all("erp_productos");
    bodegas = await db.all("erp_bodegas");
    stock = await db.all("erp_stock");
  } catch { return null; }
  const venta = bodegaVenta(bodegas);
  if (!venta || !prods.length) return null;
  const vid = String(venta.id);
  const porId = new Map<string, string>();
  const out = new Map<string, number>();
  for (const p of prods) {
    const c = skuCode(s(p.sku));
    if (!c) continue;
    porId.set(String(p.id), c);
    if (!out.has(c)) out.set(c, 0);
  }
  for (const r of stock) {
    if (String(r.bodega_id) !== vid) continue;
    const c = porId.get(String(r.producto_id));
    if (!c) continue;
    out.set(c, round4((out.get(c) || 0) + n(r.cantidad)));
  }
  return out;
}
