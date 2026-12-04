// Código Sunsu para la pistola y para Migo. El payload es el SKU canónico
// completo (SUNSU-HT-001). No se recorta el prefijo SUNSU- y no se usa EAN-13.
// INV / AC / PQ / GC no son productos de percha: no se etiquetan.
import { s, skuCode, type Row } from "./domain.ts";

export const PROVEEDORES_SUNSU = ["HT", "ML", "AS", "VK", "PH", "JN", "SU", "BV"] as const;
const RESERVADOS = new Set(["INV", "AC", "PQ", "GC"]);

/** SUNSU-HT-001. Vacío si no es un producto físico con SKU de proveedor. */
export const PATRON_CODIGO_SUNSU = /^SUNSU-(?!INV-|AC-|PQ-|GC-)[A-Z]{2,3}-\d{3}$/;

export function codigoSunsuDe(sku: unknown, catalogoSku?: unknown): string {
  const cat = s(catalogoSku).toUpperCase().replace(/\s+/g, "");
  if (PATRON_CODIGO_SUNSU.test(cat)) return cat;
  const raw = s(sku).toUpperCase().replace(/\s+/g, "");
  if (PATRON_CODIGO_SUNSU.test(raw)) return raw;
  const corto = skuCode(raw);
  const m = corto.match(/^([A-Z]{2,3})-(\d{3})$/);
  if (!m || RESERVADOS.has(m[1])) return "";
  return "SUNSU-" + m[1] + "-" + m[2];
}

/** Compara un escaneo con un código guardado. SUNSU-HT-001 y HT-001 son el mismo.
 *  El «.0» de la hoja se ignora solo al comparar: no se reescribe en la base. */
export function mismaBarra(a: unknown, b: unknown): boolean {
  const n = (v: unknown) => s(v).toUpperCase().replace(/\.0+$/, "").replace(/\s+/g, "");
  const x = n(a), y = n(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const sx = x.replace(/^SUNSU-/, ""), sy = y.replace(/^SUNSU-/, "");
  return sx.length >= 4 && sx === sy;
}

/** Códigos de fábrica para buscar. Copia normalizada: no modifica la fila. */
export function barrasFabrica(p: Row | undefined, cab?: Row | undefined): string[] {
  const out: string[] = [];
  const add = (v: unknown) => {
    const c = s(v).replace(/\.0+$/, "").replace(/\s+/g, "");
    if (c && !out.includes(c)) out.push(c);
  };
  add(p?.codigo_barras);
  const extra = Array.isArray(p?.beta_codigos) ? p!.beta_codigos as Row[] : [];
  for (const x of extra) add(x?.codigo);
  if (!s(p?.codigo_barras).replace(/\.0+$/, "") && !extra.length) add(cab?.codigo_barras);
  return out;
}

/** DYMO LabelWriter Wireless, rollo más común de dirección. Se cambia en un solo lugar. */
export const ETIQUETA_DYMO = {
  rollo: "30252",
  nombre: "DYMO 30252 Address",
  ancho: "89mm",
  alto: "28mm",
  pulgadas: "1-1/8 × 3-1/2 in",
};
