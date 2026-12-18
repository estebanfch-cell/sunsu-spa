/* 17/12/2026: un 522 de Cloudflare (Connection timed out) llegaba con cuerpo HTML.
   PostgREST lo metía en el mensaje (`sesiones 522 <!DOCTYPE html>…`) y el catch del api
   lo devolvía tal cual, con HTTP 200. La ficha de la clienta lo pintaba en rojo.
   Estos errores son transitorios: mensaje corto en español, sin HTML ni detalle interno,
   y HTTP 503 para que el cliente los reintente. El detalle queda solo en el log. */

export const MSG_DATOS = "El servidor de datos no responde en este momento. Inténtalo de nuevo.";
/** Tope de cada llamada interna a PostgREST. Cloudflare esperaba ~20 s; aquí se corta antes. */
export const UPSTREAM_TIMEOUT_MS = 9000;

const RX_HTML = /<!doctype|<html[\s>]/i;
const RX_STATUS = /\b(502|503|504|520|521|522|523|524|525|526|527|530)\b/;
const RX_PISTA = /cloudflare|timed out|timeout|bad gateway|origin error|connection timed/i;

export class ErrorTransitorio extends Error {
  readonly transitorio = true;
  readonly red = true;
  constructor() {
    super(MSG_DATOS);
    this.name = "ErrorTransitorio";
  }
}

export function cuerpoEsHtml(text: string): boolean {
  const t = String(text || "").trim().slice(0, 800).toLowerCase();
  if (!t) return false;
  return t.startsWith("<!doctype") || t.startsWith("<html") || RX_HTML.test(t);
}

export function statusEsPasajero(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

/** True si el texto es un volcado de gateway (HTML o 52x/5xx con pista de caída). */
export function esMensajeUpstream(msg: string): boolean {
  const s = String(msg || "");
  if (!s) return false;
  if (RX_HTML.test(s) || cuerpoEsHtml(s)) return true;
  if (RX_STATUS.test(s) && (RX_PISTA.test(s) || s.length > 180)) return true;
  return false;
}

export function esErrorTransitorio(e: unknown): boolean {
  if (e && typeof e === "object") {
    const o = e as { transitorio?: boolean; name?: string; message?: string };
    if (o.transitorio === true || o.name === "ErrorTransitorio") return true;
    return esMensajeUpstream(String(o.message || ""));
  }
  return esMensajeUpstream(String(e ?? ""));
}

export function respuestaErrorApi(e: unknown): { status: number; body: { error: string; transitorio?: true; red?: true } } {
  const msg = e instanceof Error ? e.message : String(e ?? "");
  if (esErrorTransitorio(e)) return { status: 503, body: { error: MSG_DATOS, transitorio: true, red: true } };
  return { status: 200, body: { error: msg } };
}

/** Lo que el api devuelve al navegador. Un upstream caído nunca sale con HTTP 200 ni con HTML. */
export function empaquetarRespuesta(data: unknown): { data: unknown; status: number } {
  if (!data || typeof data !== "object" || Array.isArray(data)) return { data, status: 200 };
  const d = data as { auth_error?: boolean; error?: unknown; transitorio?: boolean };
  if (d.auth_error === true || d.error === "Inicia sesión") return { data, status: 401 };
  const raw = typeof d.error === "string" ? d.error : "";
  const sucio = esMensajeUpstream(raw) || raw === MSG_DATOS;
  if (d.transitorio === true || sucio) {
    if (raw && raw !== MSG_DATOS && (esMensajeUpstream(raw) || raw.length > 180)) {
      console.error(JSON.stringify({ upstream: "respuesta", detalle: raw.slice(0, 500) }));
    }
    const limpio = !raw || esMensajeUpstream(raw) || raw === MSG_DATOS ? MSG_DATOS : raw;
    return { data: { error: limpio, transitorio: true, red: true }, status: 503 };
  }
  return { data, status: 200 };
}
