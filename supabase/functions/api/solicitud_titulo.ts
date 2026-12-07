// Título corto y claro de una solicitud de cambio/eliminación.
// Evita mezclas como «Eliminación · Edición de TK-SO-2047».
import { s, type Row } from "./domain.ts";
import { extraerCodigosGc } from "./gift_beta.ts";

function ticketDe(fila: string, etq: string): string {
  const m = (fila || etq).match(/TK-SO-\d+/i);
  if (m) return m[0].toUpperCase();
  const limpio = etq.replace(/^edici[oó]n de\s+/i, "").replace(/^eliminar(\s+ticket)?\s+/i, "").trim();
  return (fila || limpio).trim();
}

function giftDe(fila: string, etq: string): string {
  if (/^eliminar\s+gift card\b/i.test(etq)) return etq.replace(/^eliminar\s+/i, "").trim();
  if (/^gift card\b/i.test(etq)) return etq;
  const m = extraerCodigosGc(etq || fila);
  if (m.length) {
    const rest = etq.includes("·") ? " " + etq.slice(etq.indexOf("·")).trim() : "";
    return "Gift card " + m[0] + rest;
  }
  return etq || (fila ? "Gift card " + fila : "gift card");
}

/** Título para listas y detalle, p. ej. «Eliminar ticket TK-SO-2047». */
export function tituloSolicitud(row: Row | Record<string, unknown> | null | undefined): string {
  if (!row) return "Solicitud";
  const tipo = s((row as Row).tipo);
  const tabla = s((row as Row).tabla);
  const fila = s((row as Row).fila).trim();
  const etq = s((row as Row).etiqueta).trim();
  if (tipo === "eliminacion") {
    if (tabla === "ticket_detalle" || tabla === "tickets") {
      const tk = ticketDe(fila, etq);
      return "Eliminar ticket" + (tk ? " " + tk : "");
    }
    if (tabla === "gift_beta" || tabla === "gift_cards") {
      if (/^eliminar\b/i.test(etq)) return etq.charAt(0).toUpperCase() + etq.slice(1);
      const g = giftDe(fila, etq);
      return /^Gift card\b/i.test(g) ? "Eliminar gift card" + g.slice("Gift card".length) : "Eliminar " + g;
    }
    if (tabla === "cliente_beta" || tabla === "clientes") return etq && /^eliminar\b/i.test(etq) ? etq : "Eliminar ficha" + (etq ? " · " + etq : "");
    if (tabla === "paquete_beta" || tabla === "paquetes") return etq && /^eliminar\b/i.test(etq) ? etq : "Eliminar paquete" + (etq ? " · " + etq : fila ? " " + fila : "");
    if (tabla === "producto_beta" || tabla === "catalogo" || tabla === "inventario") {
      return etq && /^eliminar\b/i.test(etq) ? etq : "Eliminar producto" + (etq ? " · " + etq : fila ? " " + fila : "");
    }
    if (etq) return /^eliminar\b/i.test(etq) ? etq : "Eliminar · " + etq;
    return "Eliminar" + (fila ? " " + fila : "");
  }
  if (etq) return etq;
  if (tabla === "ticket_detalle" || tabla === "tickets") return "Edición de " + (ticketDe(fila, etq) || "ticket");
  if (tabla === "gift_beta" || tabla === "gift_cards") return giftDe(fila, etq);
  if (tabla === "cliente_beta" || tabla === "clientes") return "Cambio de ficha" + (fila ? " · " + fila : "");
  if (tabla === "paquete_beta" || tabla === "paquetes") return "Cambio de paquete" + (etq || fila ? " · " + (etq || fila) : "");
  return fila || "Cambio";
}

/** Título de la fila en Aprobaciones / alertas del Dashboard. */
export function tituloAprobacion(row: Row | Record<string, unknown> | null | undefined): string {
  if (!row) return "Solicitud";
  const quien = s((row as Row).solicitante) || "Alguien";
  const t = tituloSolicitud(row);
  const prueba = (row as Row).prueba === true ? " · PRUEBA" : "";
  return quien + " · " + t + prueba;
}
