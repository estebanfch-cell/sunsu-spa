// Descuento de proveedor con vigencia (Emilia 16/12/2026): un % que se aplica solo a la
// liquidación de consignación cuya quincena cae entera dentro de las fechas. No pisa el
// precio normal guardado. Fuera del periodo se usa ese precio normal, sin tocar nada.
//
// Allskin: el 16/12/2026 17:42 UTC «EFCH» dejó en beta_consig_precios el valor YA con 5%
// (AS-001 16.63, …). Si el % se aplicara sobre eso, diciembre quedaría con doble descuento.
// precios_base es el precio normal y precios_aplicados es ese valor ya descontado. Si lo
// guardado sigue siendo uno de los dos, la base es el normal. Un precio distinto (puesto
// después a propósito) manda tal cual.
import { n, round2, s, skuCode, type Row } from "./domain.ts";
import type { Db } from "./lib.ts";

export type DescConsig = {
  id: string;
  familia: string;
  porcentaje: number;
  desde: string;
  hasta: string;
  activo: boolean;
  preciosBase: Record<string, number>;
  preciosAplicados: Record<string, number>;
  nota: string;
  updatedAt: string;
};

export type PrecioLiquidacion = {
  precioNormal: number;
  compra: number;
  descuentoPct: number;
  etiqueta: string;
};

export function etiquetaDescuento(porcentaje: number): string {
  const t = round2(porcentaje);
  const txt = Number.isInteger(t) ? String(t) : String(t);
  return `${txt}% descuento`;
}

function ymd(v: unknown): string {
  return s(v).slice(0, 10);
}

function mapaPrecios(v: unknown): Record<string, number> {
  let o: Row = {};
  if (typeof v === "string") {
    try { o = JSON.parse(v) as Row; } catch { o = {}; }
  } else if (v && typeof v === "object") o = v as Row;
  const out: Record<string, number> = {};
  for (const [k, val] of Object.entries(o)) {
    const sku = skuCode(k);
    const p = n(val);
    if (sku && p > 0) out[sku] = p;
  }
  return out;
}

export function parseDescuento(r: Row): DescConsig {
  return {
    id: s(r.id),
    familia: s(r.familia).toUpperCase(),
    porcentaje: n(r.porcentaje),
    desde: ymd(r.desde),
    hasta: ymd(r.hasta),
    activo: r.activo !== false,
    preciosBase: mapaPrecios(r.precios_base),
    preciosAplicados: mapaPrecios(r.precios_aplicados),
    nota: s(r.nota),
    updatedAt: s(r.updated_at),
  };
}

export function cubreQuincena(d: DescConsig, ini: string, fin: string): boolean {
  return d.activo && !!d.desde && !!d.hasta && ini >= d.desde && fin <= d.hasta && d.porcentaje > 0 && d.porcentaje < 100;
}

/** El que cubre la quincena. Si hay varios, el de updated_at más nuevo. */
export function descuentoVigente(rows: DescConsig[], ini: string, fin: string): DescConsig | null {
  const hits = rows.filter((d) => cubreQuincena(d, ini, fin));
  hits.sort((a, b) => s(b.updatedAt).localeCompare(s(a.updatedAt)) || s(b.desde).localeCompare(s(a.desde)));
  return hits[0] || null;
}

/**
 * Precio normal de esta línea. Si lo guardado es el normal o el valor ya descontado que
 * quedó anotado (el tipeo del 16/12), la base es el normal. Si no, lo guardado es un
 * precio nuevo y se respeta.
 */
export function baseDeSku(stored: number, row: DescConsig, sku: string): number {
  const code = skuCode(sku);
  const normal = row.preciosBase[code];
  if (!(normal > 0)) return n(stored);
  const st = round2(stored);
  if (st === round2(normal)) return normal;
  const aplicado = row.preciosAplicados[code];
  if (aplicado > 0 && st === round2(aplicado)) return normal;
  if (!(aplicado > 0) && st === round2(normal * (1 - row.porcentaje / 100))) return normal;
  return n(stored);
}

function baseFueraDePeriodo(stored: number, rows: DescConsig[], sku: string): number {
  for (const row of rows) {
    if (!row.activo) continue;
    const b = baseDeSku(stored, row, sku);
    if (round2(b) !== round2(stored)) return b;
  }
  return n(stored);
}

/** Precio de la liquidación: con % si la quincena cae dentro; si no, el normal. */
export function precioLiquidacionConsig(stored: number, rows: DescConsig[], sku: string, ini: string, fin: string): PrecioLiquidacion {
  const vigente = descuentoVigente(rows, ini, fin);
  if (vigente) {
    const base = baseDeSku(n(stored), vigente, sku);
    return {
      precioNormal: base,
      compra: round2(base * (1 - vigente.porcentaje / 100)),
      descuentoPct: vigente.porcentaje,
      etiqueta: etiquetaDescuento(vigente.porcentaje),
    };
  }
  const base = baseFueraDePeriodo(n(stored), rows, sku);
  return { precioNormal: base, compra: base, descuentoPct: 0, etiqueta: "" };
}

export async function cargarDescuentosConsig(db: Db, familia: string): Promise<DescConsig[]> {
  let rows: Row[] = [];
  try { rows = await db.all("beta_consig_descuentos"); } catch { rows = []; }
  const fam = s(familia).toUpperCase();
  return rows.filter((r) => s(r.familia).toUpperCase() === fam).map(parseDescuento);
}

export function descuentoPublico(d: DescConsig): Row {
  return {
    id: d.id, familia: d.familia, porcentaje: d.porcentaje, desde: d.desde, hasta: d.hasta,
    etiqueta: etiquetaDescuento(d.porcentaje), nota: d.nota, activo: d.activo,
  };
}
