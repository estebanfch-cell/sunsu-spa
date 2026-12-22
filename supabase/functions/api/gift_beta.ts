// Gift cards estilo MineCore (TK20): reglas puras. Las filas viven en gift_cards (la hoja);
// lo nuevo (para/de/servicio/validez/tickets/historial) en beta_gift_ajustes.
import { n, normCedula, normNombre, s, type Row } from "./domain.ts";

export const normCod = (c: unknown) => s(c).trim().toUpperCase();

/** Código YY-NNN con sufijo opcional: letras (-A, -B, …) o número de 1 a 99 (-1 … -13, DEV-97: lotes numerados como
 *  «Playtime 1 a 13»). El número de la serie no cambia; «26-206-1» y «26-206-10» son tarjetas distintas. */
export const RE_CODIGO_GC = /\b(\d{2}-\d{3,})(?:-([A-Za-z]+|\d{1,2}(?!\d)))?\b/g;
export const RE_CODIGO_GC_FULL = /^(\d{2})-(\d{3,})(?:-([A-Za-z]+|\d{1,2}))?$/i;
export type CodigoGc = { codigo: string; base: string; sufijo: string; yy: string; num: number };

export function parseCodigoGc(c: unknown): CodigoGc | null {
  const m = RE_CODIGO_GC_FULL.exec(normCod(c));
  if (!m) return null;
  const sufijo = m[3] ? m[3].toUpperCase() : "";
  const base = m[1] + "-" + m[2];
  return { codigo: sufijo ? base + "-" + sufijo : base, base, sufijo, yy: m[1], num: Number(m[2]) };
}

/** Extrae códigos completos (26-189-B, no 26-189) de un texto. */
export function extraerCodigosGc(texto: unknown): string[] {
  const t = s(texto);
  const out: string[] = [];
  const re = new RegExp(RE_CODIGO_GC.source, "gi");
  let m: RegExpExecArray | null;
  while ((m = re.exec(t))) {
    const p = parseCodigoGc(m[0]);
    if (p && !out.includes(p.codigo)) out.push(p.codigo);
  }
  return out;
}

/** DEV-97: ¿el sufijo es numérico (-1 … -99)? */
export const sufijoNumerico = (sufijo: unknown): boolean => /^\d{1,2}$/.test(s(sufijo));

/**
 * DEV-137: venta_gift / colS con varias gift cards: «SI, 26-225, 26-226, nota».
 * Los códigos son los tramos (separados por coma) que SON un código completo; el resto es la nota.
 * Así una nota nunca se confunde con un código ni un segundo código con la nota.
 */
export type VentaGiftTexto = { tipo: "" | "SI" | "CORTESIA"; codigos: string[]; nota: string };
export function parseVentaGift(texto: unknown): VentaGiftTexto {
  const t = s(texto).trim();
  const m = /^(SI|CORTESIA)\b/i.exec(t);
  if (!m) return { tipo: "", codigos: [], nota: "" };
  const tipo = m[1].toUpperCase() as "SI" | "CORTESIA";
  const partes = t.slice(m[0].length).replace(/^\s*,?\s*/, "").split(",");
  const codigos: string[] = [];
  const nota: string[] = [];
  let enNota = false;
  for (const raw of partes) {
    const x = raw.trim();
    if (!enNota && x && RE_CODIGO_GC_FULL.test(x)) {
      const c = parseCodigoGc(x)!.codigo;
      if (!codigos.includes(c)) codigos.push(c);
      continue;
    }
    enNota = true;
    if (x || nota.length) nota.push(x);
  }
  return { tipo, codigos, nota: nota.join(", ").replace(/,\s*$/, "").trim() };
}
/** Arma «SI, c1, c2, …, nota» (o CORTESIA). */
export function armarVentaGift(tipo: "SI" | "CORTESIA", codigos: string[], nota: string): string {
  return [tipo, ...codigos.map((c) => s(c).trim()).filter(Boolean), ...(s(nota).trim() ? [s(nota).trim()] : [])].join(", ");
}

/** DEV-97: el texto (columna venta_gift / gift_card, notas…) nombra EXACTAMENTE este código.
 *  «26-206-1» no está en «SI, 26-206-10»; «26-206» no está en «SI, 26-206-B». Si el código no es un YY-NNN, cae a texto. */
export function textoTieneCodigoGc(texto: unknown, codigo: unknown): boolean {
  const c = parseCodigoGc(codigo);
  if (!c) return !!s(codigo).trim() && s(texto).includes(s(codigo).trim());
  return extraerCodigosGc(texto).includes(c.codigo);
}

export function baseCodigoGc(c: unknown): string {
  return parseCodigoGc(c)?.base || normCod(c);
}

/** Buscar «26-189» o «26-189-B» encuentra toda la familia (base y sufijos). */
export function coincideBusquedaGc(codigo: unknown, q: unknown): boolean {
  const p = parseCodigoGc(codigo);
  const query = normCod(q);
  if (!p || !query) return false;
  const pq = parseCodigoGc(query);
  if (pq && sufijoNumerico(pq.sufijo)) return p.codigo === pq.codigo; // DEV-97: «26-206-1» no trae -10…-13
  if (pq) return p.base === pq.base;
  return p.codigo.includes(query);
}

function letrasOcupadas(rows: Row[], base: string, exclude: Iterable<string> = []): Set<string> {
  const b = parseCodigoGc(base)?.base || normCod(base);
  const ocupados = new Set<string>();
  const marca = (c: unknown) => {
    const p = parseCodigoGc(c);
    if (!p || p.base !== b) return;
    ocupados.add(p.sufijo || "A");
    if (p.sufijo) ocupados.add(p.sufijo);
  };
  for (const r of rows) {
    if (r.borrado_at) continue;
    marca(r.codigo_gc);
  }
  for (const e of exclude) marca(e);
  return ocupados;
}

/** Siguiente sufijo libre. Si el base sin letra ya está vendido, A se considera ocupada y el siguiente es B. */
export function siguienteSufijoLibre(rows: Row[], base: string, exclude: Iterable<string> = []): string {
  const b = parseCodigoGc(base)?.base || normCod(base);
  const ocupados = letrasOcupadas(rows, b, exclude);
  for (let i = 0; i < 26; i++) {
    const L = String.fromCharCode(65 + i);
    if (!ocupados.has(L)) return b + "-" + L;
  }
  return b + "-Z";
}

export type PropuestaCodigoGc = { codigo: string; aviso?: string; error?: string };

/** Compradora del ticket, para no tratar como colisión la fila que ella misma acaba de ocupar. */
export type CompradorGc = { cedula?: unknown; nombre?: unknown; apellido?: unknown };

/** Misma persona por cédula o por nombre. Una fila sin titular no cuenta como coincidencia. */
export function mismoTitularGift(row: Row, c?: CompradorGc | null): boolean {
  if (!c) return false;
  const c1 = normCedula(s(row.cedula_comprador)), c2 = normCedula(c.cedula);
  if (c1 && c2 && c1 === c2) return true;
  const n1 = normNombre(s(row.nombre_comprador) + " " + s(row.apellido_comprador));
  const n2 = normNombre(s(c.nombre) + " " + s(c.apellido));
  return !!(n1 && n2 && n1 === n2);
}

/**
 * La fila viva de este código ya es de esta compradora y no está usada: es el mismo alta
 * (el navegador la registró antes, o es un reintento), no otra tarjeta. No reutilizar si
 * otro slot de este ticket ya se quedó el código.
 */
export function giftReutilizable(rows: Row[], codigo: unknown, comprador?: CompradorGc | null, exclude: Iterable<string> = []): boolean {
  if (!comprador) return false;
  const p = parseCodigoGc(codigo);
  if (!p) return false;
  const excl = [...exclude].map((c) => normCod(c));
  if (excl.includes(p.codigo)) return false;
  const row = rows.find((r) => !r.borrado_at && normCod(r.codigo_gc) === p.codigo);
  if (!row || usadaGift(row) || !vendidaGift(row)) return false;
  return mismoTitularGift(row, comprador);
}

/**
 * Código físico que el staff puede escribir al convertir un paquete.
 * Si el exacto está libre y no hay familia vendida, se usa tal cual.
 * Si el exacto ya está vendido a la misma compradora, se reutiliza esa fila (sin -B).
 * Si el base ya está tomado por otra persona o por otra tarjeta física, se propone el siguiente sufijo (p. ej. 26-189-B).
 */
export function proponerCodigoFisico(rows: Row[], deseado: unknown, exclude: Iterable<string> = [], comprador?: CompradorGc | null): PropuestaCodigoGc {
  const p = parseCodigoGc(deseado);
  if (!p) return { codigo: "", error: "Código inválido. Usa el formato 26-189 o 26-189-B." };
  const excl = [...exclude].map((c) => normCod(c));
  if (giftReutilizable(rows, p.codigo, comprador, exclude)) return { codigo: p.codigo };
  const exactoVendido = rows.some((r) => !r.borrado_at && normCod(r.codigo_gc) === p.codigo && (vendidaGift(r) || usadaGift(r))) || excl.includes(p.codigo);
  const familiaVendida = rows.some((r) => !r.borrado_at && parseCodigoGc(r.codigo_gc)?.base === p.base && (vendidaGift(r) || usadaGift(r)));
  const familiaEnTicket = excl.some((c) => parseCodigoGc(c)?.base === p.base && parseCodigoGc(c)!.codigo !== p.codigo);
  if (!exactoVendido && (p.sufijo || (!familiaVendida && !familiaEnTicket))) {
    return { codigo: p.codigo };
  }
  if (p.sufijo && exactoVendido) return { codigo: p.codigo, error: p.codigo + " ya está vendido." };
  const sig = siguienteSufijoLibre(rows, p.base, exclude);
  if (excl.includes(sig) || rows.some((r) => !r.borrado_at && normCod(r.codigo_gc) === sig && (vendidaGift(r) || usadaGift(r)))) {
    return { codigo: sig, error: sig + " ya está vendido." };
  }
  return { codigo: sig, aviso: p.base + " ya está usado. Se usará " + sig + "." };
}

export function sinDia(v: unknown): boolean { return v == null || s(v) === "" || s(v) === "0"; }
export function vendidaGift(r: Row): boolean { return !sinDia(r.dia) || !!s(r.nombre_comprador) || !!s(r.cedula_comprador); }
export const usadaGift = (r: Row) => r.usado === true || r.usado === "true" || s(r.usado).toUpperCase() === "SI";

export type EstadoGift = "disponible" | "vigente" | "usada" | "vencida" | "eliminada";
export function estadoGift(r: Row, aj: Row | null | undefined, hoy: string): EstadoGift {
  if (r.borrado_at) return "eliminada";
  if (usadaGift(r)) return "usada";
  if (!vendidaGift(r)) return "disponible";
  const v = s(aj?.valido_hasta).slice(0, 10);
  if (v && hoy && v < hoy) return "vencida";
  return "vigente";
}
export const ETQ_ESTADO: Record<EstadoGift, string> = { disponible: "Disponible", vigente: "Vigente", usada: "Usada", vencida: "Vencida", eliminada: "Eliminada" };

/** «PREMIUM. De: Camila. Para: Carolina Espinosa» → servicio / de / para. */
export function leerNotas(notas: unknown): { servicio: string; de: string; para: string } {
  const t = s(notas).trim();
  const de = (t.match(/\bDe:\s*(.+?)(?=\s*(?:\.|,)?\s*(?:y\s+)?Para:|\.\s*$|$)/i)?.[1] || "").trim().replace(/[.,]+$/, "");
  const para = (t.match(/\bPara:\s*(.+?)(?:\.\s*$|$)/i)?.[1] || "").trim().replace(/[.,]+$/, "");
  const prim = t.split(/[.]/)[0].trim();
  const servicio = prim && !/^(De|Para):/i.test(prim) && prim.length <= 40 ? prim : "";
  return { servicio, de, para };
}

/** Códigos repetidos (los viejos se quedan como están; no se crean nuevos repetidos). */
export function repetidos(rows: Row[]): Set<string> {
  const c = new Map<string, number>();
  for (const r of rows) { if (r.borrado_at) continue; const k = normCod(r.codigo_gc); if (k) c.set(k, (c.get(k) || 0) + 1); }
  return new Set([...c].filter(([, v]) => v > 1).map(([k]) => k));
}
/** El código ya existe en otra fila (incluye las eliminadas: un código no se reutiliza). */
export function codigoTomado(rows: Row[], codigo: string, propioId?: unknown): boolean {
  const k = normCod(codigo);
  return !!k && rows.some((r) => normCod(r.codigo_gc) === k && (propioId == null || String(r.id) !== String(propioId)));
}
/** TK188: códigos en blanco (sin vender) del año, en el MISMO orden en que se reparten (número de código, sin repetidos).
 *  Lo usan «Siguiente código» (Gift Cards y ticket), gcb_vender y el «Generar» del ticket: siempre el mismo código. */
export function blancosGift(rows: Row[], yy: string): Row[] {
  const rep = repetidos(rows);
  return rows.filter((r) => !r.borrado_at && s(r.origin) !== "test" && !vendidaGift(r) && !usadaGift(r) && s(r.codigo_gc).trim().startsWith(yy + "-") && !parseCodigoGc(r.codigo_gc)?.sufijo && !rep.has(normCod(r.codigo_gc)))
    .sort((a, b) => numDe(a.codigo_gc) - numDe(b.codigo_gc));
}
/** TK189: la gift card quedó eliminada SOLO porque se canceló el ticket que la vendió (TK155): su código se puede reactivar. */
export function anuladaPorCancelacion(r: Row): boolean {
  const o = r.orig && typeof r.orig === "object" ? r.orig as Row : {};
  return !!r.borrado_at && o.anulado_por_ticket != null && s(o.anulado_por_ticket) !== "";
}
/** TK189: fila a reactivar para un código: no hay fila viva con ese código y hay una anulada por cancelación. */
export function giftReactivable(rows: Row[], codigo: string): Row | null {
  const k = normCod(codigo);
  if (!k) return null;
  const mismas = rows.filter((r) => normCod(r.codigo_gc) === k && s(r.origin) !== "test");
  if (mismas.some((r) => !r.borrado_at)) return null;
  return mismas.filter(anuladaPorCancelacion).sort((a, b) => s(b.borrado_at).localeCompare(s(a.borrado_at)))[0] || null;
}
/** N siguientes códigos para vender, en el mismo orden que «Siguiente código».
 *  Primero los blancos del año (p. ej. 26-188 libre, 189-192 vendidos → 193, 194);
 *  si no alcanzan, YY-(máximo+1), +2, … Solo calcula: no reserva ni escribe filas.
 *  excludeFilas / excludeCodigos evitan devolver códigos ya mostrados en el mismo ticket. */
export type CodigoGiftSig = { codigo: string; id: unknown | null; fila: unknown };
export function siguientesGift(
  rows: Row[],
  yy: string,
  nNeed = 1,
  excludeFilas: Record<string, boolean> = {},
  excludeCodigos: Iterable<string> = [],
): CodigoGiftSig[] {
  const nWant = Math.max(0, nNeed);
  const skipCod = new Set([...excludeCodigos].map((c) => normCod(c)).filter(Boolean));
  const out: CodigoGiftSig[] = [];
  for (const r of blancosGift(rows, yy)) {
    if (out.length >= nWant) break;
    const fila = r.sheet_row;
    if (fila != null && excludeFilas[String(fila)]) continue;
    const codigo = s(r.codigo_gc).trim();
    if (skipCod.has(normCod(codigo))) continue;
    skipCod.add(normCod(codigo));
    out.push({ codigo, id: r.id ?? null, fila: fila ?? null });
  }
  if (out.length >= nWant) return out;
  let max = 0;
  for (const r of rows) {
    const p = parseCodigoGc(r.codigo_gc);
    if (p && p.yy === yy) max = Math.max(max, p.num);
  }
  while (out.length < nWant) {
    max++;
    let cand = yy + "-" + String(max).padStart(3, "0");
    while (codigoTomado(rows, cand) || skipCod.has(normCod(cand))) {
      max++;
      cand = yy + "-" + String(max).padStart(3, "0");
    }
    skipCod.add(normCod(cand));
    out.push({ codigo: cand, id: null, fila: null });
  }
  return out;
}
/** Siguiente código para vender: el primero de siguientesGift. */
export function siguienteGift(rows: Row[], yy: string): { codigo: string; id: unknown | null } {
  const x = siguientesGift(rows, yy, 1)[0];
  return x ? { codigo: x.codigo, id: x.id } : { codigo: yy + "-001", id: null };
}
function numDe(c: unknown): number { return parseCodigoGc(c)?.num ?? 1e9; }
function rangoSufijo(c: unknown): number {
  const p = parseCodigoGc(c);
  if (!p) return -1;
  if (!p.sufijo) return 0;
  if (sufijoNumerico(p.sufijo)) return Number(p.sufijo); // 1…99 por debajo de las letras (65+)
  return p.sufijo.charCodeAt(0);
}
export function ordenCodigo(a: Row, b: Row): number {
  const pa = parseCodigoGc(a.codigo_gc), pb = parseCodigoGc(b.codigo_gc);
  if (pa && pb) return pb.yy.localeCompare(pa.yy) || pb.num - pa.num || rangoSufijo(b.codigo_gc) - rangoSufijo(a.codigo_gc) || n(b.sheet_row) - n(a.sheet_row);
  if (pa) return -1; if (pb) return 1;
  return n(b.sheet_row) - n(a.sheet_row);
}
export function fechaVenta(r: Row): string {
  if ([r.dia, r.mes, r.ano].some((x) => sinDia(x))) return "";
  let y = Number(s(r.ano).split(".")[0]); if (y > 0 && y < 100) y += 2000;
  return `${y}-${String(n(r.mes)).padStart(2, "0")}-${String(n(r.dia)).padStart(2, "0")}`;
}
/** Válido hasta por defecto: 6 meses después de la venta (como la gift card digital). */
export function validoPorDefecto(ymd: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd); if (!m) return "";
  const d = new Date(Date.UTC(+m[1], +m[2] - 1 + 6, +m[3]));
  return d.toISOString().slice(0, 10);
}

/** Arte de la gift card digital: «normal» (por defecto, también para las que ya existían) o «navidad2026». */
export type ArteGift = "normal" | "navidad2026";
export const ARTE_PDF: Record<ArteGift, { etq: string; sufijo: string }> = {
  normal: { etq: "Gift card digital normal", sufijo: "" },
  navidad2026: { etq: "Gift card Navidad 2026", sufijo: "NAVIDAD 2026 " },
};
export function arteDe(v: unknown): ArteGift { return s(v).trim() === "navidad2026" ? "navidad2026" : "normal"; }
