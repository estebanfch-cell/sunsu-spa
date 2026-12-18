// 18/12/2026: audit_log pesaba 2,1 GB porque el trigger (y cualquier insert explícito) copiaba
// el base64 completo de app_archivos. Aquí se deja el metadato (id, nombre, mime, tamaño) y se omite el blob.
// La misma regla vive en SQL: docs/supabase/pending/0103_audit_sin_blob.sql (hay que aplicarla en la base;
// este módulo cubre las escrituras que hace el api directamente).
import type { Row } from "./domain.ts";

const CLAVE_BLOB = /(^|_)(data_b64|base64|b64|blob)$/i;
const DATA_URI = /^data:[^;]{0,120};base64,/i;
const SOLO_B64 = /^[A-Za-z0-9+/=\r\n]+$/;

export interface BlobOmitido { omitido: "base64"; chars: number; bytes: number }

export function esBlobAuditoria(clave: string, texto: string): boolean {
  if (!texto) return false;
  const n = texto.length;
  if (DATA_URI.test(texto) && n > 120) return true;
  if (CLAVE_BLOB.test(clave) && n > 80) return true;
  if (n > 2000 && SOLO_B64.test(texto)) return true;
  return false;
}

function bytesDe(texto: string): number {
  const i = texto.indexOf(",");
  const cuerpo = DATA_URI.test(texto) && i >= 0 ? texto.slice(i + 1) : texto;
  const limpio = cuerpo.replace(/\s/g, "");
  const pad = limpio.endsWith("==") ? 2 : limpio.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor(limpio.length * 3 / 4) - pad);
}

export function omitirBlob(texto: string): BlobOmitido {
  return { omitido: "base64", chars: texto.length, bytes: bytesDe(texto) };
}

/** Copia el valor para audit_log sin el contenido base64. null pasa igual. No muta la entrada. */
export function redactarAuditoria<T>(v: T): T {
  return redactar(v, "") as T;
}

function redactar(v: unknown, clave: string): unknown {
  if (v == null) return v;
  if (typeof v === "string") return esBlobAuditoria(clave, v) ? omitirBlob(v) : v;
  if (Array.isArray(v)) return v.map((x) => redactar(x, clave));
  if (typeof v === "object") {
    const o: Row = {};
    for (const [k, x] of Object.entries(v as Row)) o[k] = redactar(x, k);
    return o;
  }
  return v;
}
