// TK112 (Emilia 18/11, «pon como regla para que no vuelva a pasar»): si el ticket usa una sesión de paquete,
// su línea de canje en $0 ligada a ese uso siempre existe, aunque las demás líneas vengan de la factura.
// Y el cuadre marca en amarillo un uso de paquete sin línea de canje, o una línea de canje sin uso.
import { n, s, skuCode, type Row } from "./domain.ts";
import { paqueteDeCanje, sesionPaquete, textoCanje } from "./sin_cobro.ts";

const ymd = (ts: unknown) => s(ts).replace(" ", "T").slice(0, 10);

/** Línea de canje: facial en $0 (o con «Canje paquete» en el nombre). */
export function esLineaCanje(l: Row): boolean {
  if (/canje paquete/i.test(s(l.nombre))) return true;
  return s(l.tipo) === "facial" && !(n(l.precio_unit) > 0) && !(n(l.total_linea) > 0);
}

/** Usos del paquete para el cuadre, conservando el ticket que marcó cada sesión (cuando quedó guardado). */
export function usosParaCanje(r0: Row, aj: Row | null | undefined, v: Row): Row[] {
  const o = r0.orig && typeof r0.orig === "object" ? r0.orig as Row : {};
  const meta = aj && aj.usos && typeof aj.usos === "object" ? aj.usos as Row : {};
  const ms = o.marcas_slot && typeof o.marcas_slot === "object" ? o.marcas_slot as Row : {};
  return ((v.sesiones as Row[]) || []).map((u) => {
    const slot = n(u.slot);
    const m = meta[String(slot)] && typeof meta[String(slot)] === "object" ? meta[String(slot)] as Row : {};
    let tickets = s(m.ticket).trim() ? [s(m.ticket).trim()] : [];
    tickets = tickets.filter((k) => /^TK-/.test(k));
    if (!tickets.length) tickets = Object.keys(ms).filter((k) => Array.isArray(ms[k]) && (ms[k] as unknown[]).some((x) => n(x) === slot));
    if (!tickets.length && n(o.ultima_marca_slot) === slot && /^TK-/.test(s(o.ultima_marca_ticket))) tickets = [s(o.ultima_marca_ticket)];
    return { slot: u.slot, usado: u.usado, fecha: u.fecha || (u.texto ? s(u.texto) : ""), cosmetologa: u.cosmetologa, ...(tickets.length ? { tickets } : {}) };
  });
}

/** Uso de paquete del ticket: la hoja («Paquete: SI, n/x») o un uso marcado ese día en un paquete de la clienta. */
export function usoPaqueteDe(t: Row, paqs: Row[] = []): { n: number; total: number; paquete: Row | null } | null {
  const dia = ymd(t.timestamp);
  const conUso = paqs.find((p) => ((p.usos as Row[]) || []).some((u) => u.usado && s(u.fecha).slice(0, 10) === dia)) || null;
  const ses = sesionPaquete(t);
  if (ses) {
    const p = conUso || (paqs.length ? paqueteDeCanje(paqs, dia, ses) : null);
    if (!ses.total && p) { ses.total = n(p.total); }
    if (!ses.n && p) { const u = ((p.usos as Row[]) || []).find((x) => x.usado && s(x.fecha).slice(0, 10) === dia); if (u) ses.n = n(u.slot); }
    return { ...ses, paquete: p };
  }
  if (conUso) {
    const u = ((conUso.usos as Row[]) || []).find((x) => x.usado && s(x.fecha).slice(0, 10) === dia);
    return { n: n(u?.slot), total: n(conUso.total), paquete: conUso };
  }
  return null;
}

/** Facial del canje: el de la hoja (facial_hecho) o el del paquete. */
function facialDe(t: Row, p: Row | null): { sku: string; nombre: string } {
  const f = s(t.facial_hecho).trim();
  const m = /SUNSU-?(\d+)\s*(.*)$/i.exec(f);
  if (m) return { sku: skuCode("SUNSU-" + m[1]), nombre: ("SUNSU-" + m[1] + " " + m[2]).trim() };
  if (f && f !== "-") return { sku: skuCode(f) || "PAQ", nombre: f };
  const pn = s(p?.nombre).replace(/^SUNSU-\d+\s*x\d+\s*/i, "");
  return { sku: skuCode(s(p?.sku)) || "PAQ", nombre: pn || "Sesión de paquete" };
}

/** Emilia 2026-12-19 (TK-SO-2078): si la factura Migo ya cobra ese facial, la línea de canje $0 del mismo SKU no se queda. */
export function canjeDuplicadoPorFactura(canje: Row | null | undefined, lineasFactura: Row[]): boolean {
  if (!canje) return false;
  const sku = skuCode(s(canje.sku));
  if (!sku) return false;
  return (lineasFactura || []).some((l) => {
    if (esLineaCanje(l)) return false;
    if (skuCode(s(l.sku)) !== sku) return false;
    const tipo = s(l.tipo);
    if (tipo && tipo !== "facial") return false;
    return n(l.total_linea ?? l.total ?? l.precio_unit) > 0.004;
  });
}

/** La línea de canje que falta (o null si no hay uso de paquete o ya está). */
export function lineaCanjeFaltante(t: Row, lineas: Row[], paqs: Row[] = []): Row | null {
  const uso = usoPaqueteDe(t, paqs);
  if (!uso) return null;
  if (lineas.some(esLineaCanje)) return null;
  const f = facialDe(t, uso.paquete);
  return {
    tipo: "facial", sku: f.sku, nombre: f.nombre + " · " + textoCanje(uso.paquete, uso), cantidad: 1, precio_unit: 0,
    descuento_tipo: null, descuento_valor: 0, descuento_monto: 0, total_linea: 0, excluir_comision: false, estimado: false, promo: null,
  };
}

/** Amarillo del cuadre: uso sin línea de canje, o línea de canje sin uso. Solo para tickets con líneas beta. */
export function alertaCanje(t: Row, lineas: Row[], paqs: Row[] = [], gcCanje = false): string[] {
  let uso = usoPaqueteDe(t, paqs);
  // DEV-149 (TK-SO-2078): el ticket que VENDE el paquete puede decir «Paquete: SI, 1/3» aunque la sesión 1 se use otro día.
  // Si ningún uso está fechado el día del ticket y el paquete salió de este ticket, no es un uso: no falta línea de canje.
  if (uso && sesionPaquete(t) && paqs.length) {
    const dia = ymd(t.timestamp);
    const usoEseDia = paqs.some((p) => ((p.usos as Row[]) || []).some((u) => u.usado && s(u.fecha).slice(0, 10) === dia));
    const claves = [s(t.so_num), s(t.beta_num), s(t.clave)].filter(Boolean);
    const vendidoAqui = paqs.some((p) => claves.includes(s(p.ticketOrigen)) || s(p.fechaCompra).slice(0, 10) === dia);
    if (!usoEseDia && vendidoAqui) uso = null;
  }
  const hay = lineas.some(esLineaCanje);
  if (uso && !hay) return ["Uso de paquete sin línea de canje en $0" + (uso.paquete && s(uso.paquete.codigo) ? " (" + s(uso.paquete.codigo) + ")" : "")];
  if (!uso && hay && !gcCanje && lineas.some((l) => /canje paquete/i.test(s(l.nombre)))) return ["Línea de canje de paquete sin uso de paquete ese día"];
  return [];
}

/**
 * DEV-77 (Emilia 2026-12-07): una mejora de paquete (p. ej. Porcelana → Reset) NO se hace cerrando el paquete anterior y vendiendo otro
 * (cuenta dos ventas y paga doble comisión). Aviso en el ticket cuando se marcan 2 o más sesiones del MISMO paquete (comprado otro día)
 * el día del ticket y ese ticket vende un paquete nuevo. No bloquea: una admin decide si es un cierre legítimo.
 */
export function alertaMejoraMalHecha(t: Row, lineas: Row[], paqs: Row[] = []): string[] {
  const dia = ymd(t.timestamp);
  const vendePaquete = lineas.some((l) => s(l.tipo) === "paquete" && l.excluir_comision !== true && n(l.precio_unit) > 0);
  if (!vendePaquete) return [];
  const cerrado = paqs.find((p) => s(p.fechaCompra).slice(0, 10) !== dia && ((p.usos as Row[]) || []).filter((u) => u.usado && s(u.fecha).slice(0, 10) === dia).length >= 2);
  if (!cerrado) return [];
  return ["Posible mejora de paquete mal hecha: se marcaron varias sesiones" + (s(cerrado.codigo) ? " de " + s(cerrado.codigo) : "") + " hoy y se vende un paquete nuevo. Pide a una admin que cambie el MISMO paquete al nuevo y cobra solo la diferencia («Diferencia por mejora de paquete»)."];
}
