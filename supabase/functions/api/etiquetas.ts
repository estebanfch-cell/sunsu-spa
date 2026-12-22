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

/** Rollo DYMO White Return Address: 2 in × 3/4 in. */
export const ETIQUETA_DYMO = {
  rollo: "return-address",
  nombre: "DYMO White Return Address",
  ancho: "51mm",
  alto: "19mm",
  pulgadas: "2 × 3/4 in",
};


/** El nombre en la etiqueta DYMO 51×19 mm: a lo sumo 2 líneas. Si no cabe, se corta con … .
 *  El código de barras y el texto SUNSU-XX-### no se tapan (son lo más importante).
 *  Medida: Arial Bold 6.5 pt en los 42 mm útiles del rollo (1.5–43.5 mm), en décimas de píxel a 300 dpi.
 *  Es un poco más justa que el puente (Arial 6 pt en el mismo ancho), para no pasarnos en el papel. */
export const ETIQUETA_NOMBRE_MAX_LINEAS = 2;
export const ETIQUETA_NOMBRE_ANCHO = 4961;
const PARES_ANCHO: [string, number][] = [
  ["'", 64],
  [" ,./I\\ijlÍí", 75],
  ["|", 76],
  ["!()-:;[]`ft¡·", 90],
  ["•", 95],
  ["*r{}", 105],
  ["°", 108],
  ['"', 128],
  ["z", 135],
  ["#$0123456789J_aceksvxyáé–", 151],
  ["+<=>^~×", 158],
  ["?FLTZbdghnopqu¿óúüñ", 165],
  ["EPSVXYÉ", 181],
  ["&ABCDHKNRUÁÚÜÑ", 196],
  ["GOQwÓ", 211],
  ["M", 226],
  ["%m", 241],
  ["W", 256],
  ["@", 264],
  ["—…", 271],
];
const ANCHO_NOMBRE = new Map<string, number>();
for (const [chs, w] of PARES_ANCHO) for (const ch of chs) ANCHO_NOMBRE.set(ch, w);
const ANCHO_DEF = 226;

export function anchoNombreEtiqueta(texto: string): number {
  let n = 0;
  for (const ch of texto) n += ANCHO_NOMBRE.get(ch) ?? ANCHO_DEF;
  return n;
}

function partirNombre(texto: string, tope = ETIQUETA_NOMBRE_ANCHO): string[] {
  const words = texto.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = "";
  const cabe = (t: string) => anchoNombreEtiqueta(t) <= tope;
  const partirPalabra = (word: string) => {
    let buf = "";
    for (const ch of word) {
      if (buf && !cabe(buf + ch)) {
        lines.push(buf);
        buf = ch;
      } else buf += ch;
    }
    return buf;
  };
  for (const word of words) {
    if (!cur) {
      cur = cabe(word) ? word : partirPalabra(word);
      continue;
    }
    const trial = cur + " " + word;
    if (cabe(trial)) cur = trial;
    else {
      lines.push(cur);
      cur = cabe(word) ? word : partirPalabra(word);
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

/** Parte el nombre en líneas del ancho de la etiqueta, sin recortar. */
export function lineasNombreEtiqueta(nombre: unknown): string[] {
  const raw = s(nombre).replace(/\s+/g, " ").trim();
  return raw ? partirNombre(raw) : [];
}

/** Nombre listo para imprimir: máximo 2 líneas, con … si no cabe. */
export function recortarNombreEtiqueta(nombre: unknown, maxLineas = ETIQUETA_NOMBRE_MAX_LINEAS): string {
  const raw = s(nombre).replace(/\s+/g, " ").trim();
  if (!raw) return "";
  const max = Math.max(1, maxLineas);
  const lines = partirNombre(raw);
  if (lines.length <= max) return raw;
  const kept = lines.slice(0, max - 1);
  const resto = lines.slice(max - 1).join(" ");
  const ell = "…";
  let last = "";
  const cabe = (t: string) => anchoNombreEtiqueta(t) <= ETIQUETA_NOMBRE_ANCHO;
  for (const word of resto.split(/\s+/).filter(Boolean)) {
    const trial = last ? last + " " + word : word;
    if (cabe(trial + ell)) last = trial;
    else {
      if (!last) {
        let buf = "";
        for (const ch of word) {
          if (cabe(buf + ch + ell)) buf += ch;
          else break;
        }
        last = buf;
      }
      break;
    }
  }
  return [...kept, last + ell].filter(Boolean).join(" ");
}
