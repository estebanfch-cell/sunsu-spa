// DEV-74 (Emilia 07/12/2026, «arreglo definitivo»): UN solo camino para que cada venta de un ticket
// descuente stock en el momento, de la bodega correcta y sin descontar dos veces.
//
// Antes había tres caminos y cada uno tenía un hueco:
//  · Alta de ticket (descontarVentaTicket): siempre a Bodega Venta (consignación quedaba en Venta sin dueño
//    → VK-007), y se saltaba los productos de uso cabina (INV).
//  · Líneas de la factura Migo (lineasDeFacturaATicket): escribía las líneas y NO movía stock (TK-SO-2106:
//    AS-009 y VK-012 nunca bajaron).
//  · Edición (ajustarStockLineas): «agregar línea» también siempre a Venta, y también saltaba uso cabina.
//
// Ahora todos llaman a sincronizarStockTicket():
//  · Destino: consignación (proveedor con Consignación ON y producto no «propio») → bodega Venta con dueño consignación (DEV-74b: una sola bodega);
//    productos que se venden desde Cabina (uso cabina o ML-009…014) → CABINA; lo demás → VENTA.
//  · Tickets con fecha de atención desde el corte del conteo físico (04/12/2026 18:45): se compara lo que el
//    ticket DEBE haber sacado (sus líneas de producto) con lo que YA sacó en el kardex (movimientos con su
//    ticket_ref) y solo se mueve la diferencia. Repetir la llamada no mueve nada (idempotente); una edición
//    mueve solo el delta; si una llamada anterior falló, la siguiente lo completa.
//  · Tickets anteriores al conteo: el conteo ya absorbió lo que pasó antes, así que solo se mueve el cambio de
//    esta edición (antes → después), como hasta ahora; nunca se re-descuenta un hueco viejo.
//  · Quitar/bajar un producto devuelve solo lo que ese ticket sacó, a la misma bodega de donde salió.
import type { Db } from "./db.ts";
import { n, productQtys, s, skuCode, type Row } from "./domain.ts";
import { consultar } from "./query.ts";
import { BODEGA_CABINA, BODEGA_CONSIGNACION, BODEGA_VENTA, runErp } from "./erp.ts";
import { consigEfectiva, famsConsigDb } from "./consig_config.ts";
import { vendeDesdeCabina } from "./ventas.ts";
import { PROP_CONSIG, PROP_SUNSU } from "./inventario_modelo.ts";
import { esSinControlStock } from "./alias_migo.ts";

/** Conteo físico de Emilia registrado el 04/12/2026 a las 18:45 (hora de Ecuador, reloj de pared como tickets.timestamp). */
export const CORTE_STOCK_TICKETS = "2026-12-04T18:45:00";

export type LineaQty = { tipo?: string; sku: string; cantidad: number | string };
export type Destino = "CONSIGNACION" | "CABINA" | "VENTA";
const r4 = (x: number) => Math.round((x + Number.EPSILON) * 10000) / 10000;

/** Referencias con las que el kardex anota las salidas del ticket (beta_num primero, como el alta). */
export function refsStockTicket(r: Row): string[] {
  const o = r.orig && typeof r.orig === "object" ? r.orig as Row : {};
  return [...new Set([s(r.beta_num), s(o.beta_num), s(r.so_num), s(o.so_num), s(o.ticket_ref)].filter(Boolean))];
}

/** Reloj de pared de la atención: «2026-12-05 15:23:34+00» / «2026-12-05T15:23:34Z» → «2026-12-05T15:23:34». */
export function fechaAtencionWall(r: Row): string {
  return s(r.timestamp).trim().replace(" ", "T").slice(0, 19);
}
export function despuesDelCorte(r: Row, corte = CORTE_STOCK_TICKETS): boolean {
  const f = fechaAtencionWall(r);
  return !f || f >= corte; // sin fecha = ticket nuevo
}

/** Cantidad por SKU de las líneas de producto. */
export function qtyProductos(L: LineaQty[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const l of L) {
    if (l.tipo != null && s(l.tipo) !== "producto") continue;
    const k = skuCode(s(l.sku)); const q = n(l.cantidad);
    // DEV-74c (Emilia 07/12/2026): INV-123 (caja de gift card) queda en el ticket solo por el precio.
    if (esSinControlStock(k)) continue;
    if (!k || !(q > 0)) continue;
    m.set(k, r4((m.get(k) || 0) + q));
  }
  return m;
}
/** DEV-99: productos guardados del ticket. Si tiene líneas beta, esas; si no, las columnas/orig de la fila. */
export async function qtyGuardada(db: Db, r: Row, refs: string[]): Promise<Map<string, number>> {
  if (refs.length) {
    let lin: Row[] = [];
    try { lin = (await consultar(db, "beta_ticket_lineas", { cols: ["ticket_clave", "tipo", "sku", "cantidad"], filtros: [{ col: "ticket_clave", op: "in", val: refs }], limite: 500 })).rows; }
    catch { try { lin = (await db.all("beta_ticket_lineas")).filter((l) => refs.includes(s(l.ticket_clave))); } catch { lin = []; } }
    if (lin.length) return qtyProductos(lin.map((l) => ({ tipo: s(l.tipo), sku: s(l.sku), cantidad: n(l.cantidad) || 1 })));
  }
  return qtyDeFila(r);
}

/** Productos del ticket según sus columnas/orig (tickets sin líneas beta). */
export function qtyDeFila(r: Row): Map<string, number> {
  return qtyProductos(productQtys(r).map((x) => ({ tipo: "producto", sku: x.sku, cantidad: x.qty })));
}

export function destinoVenta(p: Row, famsOn: Set<string>): Destino {
  if (vendeDesdeCabina(p) || s(p.uso) === "cabina") return "CABINA";
  if (consigEfectiva(p, famsOn)) return "CONSIGNACION";
  return "VENTA";
}
// DEV-74b: consignación y propio salen de la MISMA bodega de Venta; cambia solo el dueño del movimiento.
export const BODEGA_DE: Record<Destino, string> = { CONSIGNACION: BODEGA_VENTA, CABINA: BODEGA_CABINA, VENTA: BODEGA_VENTA };

/** Neto que el ticket sacó por bodega (positivo = unidades fuera). Solo ventas/anulaciones (la receta de cabina no). */
export function sacadoPorBodega(movs: Row[], productoId: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const m of movs) {
    if (s(m.producto_id) !== productoId) continue;
    const t = s(m.tipo);
    if (t !== "venta" && t !== "anulacion") continue;
    const b = s(m.bodega_id);
    out.set(b, r4((out.get(b) || 0) - n(m.delta)));
  }
  return out;
}

export interface PlanIn {
  ref: string;
  quiere: Map<string, number>;
  /** Base contra la que se compara: lo ya sacado (modo conciliar) o las líneas de antes (modo delta). */
  base: "kardex" | Map<string, number>;
  movs: Row[];
  prods: Map<string, Row>;
  famsOn: Set<string>;
  nota?: string;
}

/** Movimientos que faltan para que el kardex refleje el ticket. Puro (testeable). */
export function planStockTicket(x: PlanIn): Row[] {
  const out: Row[] = [];
  const skus = new Set<string>([...x.quiere.keys(), ...(x.base === "kardex" ? [] : [...x.base.keys()])]);
  if (x.base === "kardex") {
    for (const m of x.movs) {
      const p = [...x.prods.values()].find((pp) => s(pp.id) === s(m.producto_id));
      if (p) skus.add(skuCode(s(p.sku)));
    }
  }
  for (const sku of [...skus].sort()) {
    const p = x.prods.get(sku);
    if (!p || (s(p.clase) || "producto") !== "producto") continue;
    if (esSinControlStock(sku)) continue;
    const pid = s(p.id);
    const sacado = sacadoPorBodega(x.movs, pid);
    const yaFuera = r4([...sacado.values()].reduce((a, v) => a + v, 0));
    const antes = x.base === "kardex" ? yaFuera : (x.base.get(sku) || 0);
    const dif = r4((x.quiere.get(sku) || 0) - antes);
    if (Math.abs(dif) < 1e-9) continue;
    const nMovs = x.movs.filter((m) => s(m.producto_id) === pid).length;
    const nota = (x.nota || "venta") + " " + x.ref;
    if (dif > 0) {
      const dest = destinoVenta(p, x.famsOn);
      out.push({
        producto_id: pid, bodega_id: BODEGA_DE[dest], delta: -dif, tipo: "venta", doc_tipo: "ticket", ticket_ref: x.ref,
        propietario: dest === "CONSIGNACION" ? PROP_CONSIG : PROP_SUNSU, nota,
        legacy_ref: `tk-sync:${x.ref}:${sku}:${nMovs}:${r4(antes)}>${r4(antes + dif)}`,
      });
    } else {
      // Devolver solo lo que este ticket sacó, a la bodega de donde salió.
      let falta = -dif, i = 0;
      for (const [bod, q] of sacado) {
        if (falta <= 1e-9 || q <= 0) continue;
        const dev = r4(Math.min(falta, q));
        out.push({
          // DEV-74b: lo que salió de la antigua bodega Consignación vuelve a Venta (una sola bodega), dueño consignación.
          producto_id: pid, bodega_id: bod === BODEGA_CONSIGNACION ? BODEGA_VENTA : bod, delta: dev, tipo: "anulacion", doc_tipo: "ticket", ticket_ref: x.ref,
          propietario: bod === BODEGA_CONSIGNACION || (bod === BODEGA_VENTA && destinoVenta(p, x.famsOn) === "CONSIGNACION") ? PROP_CONSIG : undefined, nota: "quitar línea " + x.ref,
          legacy_ref: `tk-sync:${x.ref}:${sku}:${nMovs}:dev${i++}:${r4(antes)}>${r4(antes + dif)}`,
        });
        falta = r4(falta - dev);
      }
    }
  }
  return out.map((m) => { const o = { ...m }; if (o.propietario === undefined) delete o.propietario; return o; });
}

export interface SyncOpts {
  /** Líneas de producto que el ticket tiene ahora. Sin esto se leen las columnas/orig de la fila. */
  despues?: LineaQty[] | null;
  /** Líneas antes de esta edición (solo se usan en tickets anteriores al conteo). Sin esto = alta (vacío). */
  antes?: LineaQty[] | null;
  nota?: string;
}

/**
 * Deja el kardex igual a lo que el ticket vendió (ver cabecera). Devuelve los movimientos aplicados.
 * Lanza si el kardex rechaza el movimiento, para que el llamador lo muestre o lo anote.
 */
export async function sincronizarStockTicket(db: Db, actor: string, r: Row, now: Date, opts: SyncOpts = {}): Promise<Row[]> {
  const refs = refsStockTicket(r);
  const ref = refs[0] || (r.id != null ? "TK-ID-" + String(r.id) : "");
  if (!ref) return [];
  const o = r.orig && typeof r.orig === "object" ? r.orig as Row : {};
  const anulado = o.anulado === true || o.cancelado === true;
  // DEV-99 (12/12/2026): sin «despues», las líneas guardadas del ticket (beta_ticket_lineas) mandan sobre las columnas de la fila.
  // TK-SO-2108/2109: los productos venían de la factura Migo y solo vivían en las líneas; con qtyDeFila un re-guardado o
  // una anulación habría devuelto al stock unidades que sí se vendieron.
  const quiere = anulado ? new Map<string, number>() : (opts.despues ? qtyProductos(opts.despues) : await qtyGuardada(db, r, refs));
  const post = despuesDelCorte(r);
  const base: PlanIn["base"] = post ? "kardex" : qtyProductos(opts.antes || []);
  let movs: Row[] = [];
  try {
    movs = (await consultar(db, "erp_movimientos", { cols: ["id", "producto_id", "bodega_id", "delta", "tipo", "ticket_ref", "legacy_ref"], filtros: [{ col: "ticket_ref", op: "in", val: refs }], limite: 1000 })).rows;
  } catch { movs = (await db.all("erp_movimientos")).filter((m) => refs.includes(s(m.ticket_ref))); }
  if (!quiere.size && !movs.length && (base === "kardex" || !base.size)) return [];
  const prodRows = (await consultar(db, "erp_productos", { cols: ["id", "sku", "clase", "uso", "beta_origen", "bodega_origen_venta"] })).rows;
  const prods = new Map<string, Row>();
  for (const p of prodRows) { const k = skuCode(s(p.sku)); if (k && !prods.has(k)) prods.set(k, p); }
  const famsOn = await famsConsigDb(db);
  const plan = planStockTicket({ ref, quiere, base, movs, prods, famsOn, nota: opts.nota });
  if (!plan.length) return [];
  // Bodega que no existe en esta base (instalaciones viejas / pruebas sin Consignación o Cabina): cae en Venta.
  let bods: Set<string>;
  try { bods = new Set((await db.all("erp_bodegas")).map((b) => s(b.id))); } catch { bods = new Set(); }
  const moves = plan.map((m) => (bods.has(s(m.bodega_id)) ? m : { ...m, bodega_id: BODEGA_VENTA })).filter((m) => bods.has(s(m.bodega_id)));
  if (!moves.length) return [];
  const out = await runErp("stock_delta", { moves, aprobar_negativo: true }, db, actor, now);
  if (out && (out as Row).error) throw new Error(s((out as Row).error));
  return moves;
}
