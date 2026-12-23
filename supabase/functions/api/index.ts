import { handle } from "./handlers.ts";
import { LOTES } from "./lote.ts";
import { formatearRespuesta } from "./domain.ts";
import "./handlers_extra.ts";
import "./roles_api.ts";
import "./roles_crear_api.ts";
import "./rol_descuentos_api.ts";
import "./rol_config_api.ts";
import "./rol_admin_api.ts";
import "./rol_iess_api.ts";
import "./jibble_importar.ts";
import "./empleados_api.ts";
import "./erp_api.ts";
import "./ventas_api.ts";
import "./asistencia_api.ts";
import "./horarios_api.ts";
import "./inline_api.ts";
import "./personal_api.ts";
import "./compras_api.ts";
import "./conteo_api.ts";
import "./dashboard_api.ts";
import "./productos_api.ts";
import "./productos_paridad_api.ts";
import "./protocolos_api.ts";
import "./conteo_fisico_api.ts";
import "./conteo_secciones_api.ts";
import "./transferencias_beta_api.ts";
import "./ajustes_beta_api.ts";
import "./tickets_beta_api.ts";
import "./wa_api.ts";
import "./clientes_beta_api.ts";
import "./clientes_contacto_api.ts";
import "./agenda_api.ts";
import "./staff_home_api.ts";
import "./tk109_api.ts";
import "./tickets_lista_api.ts";
import "./usuario_permisos_api.ts";
import "./priv_permisos_api.ts";
import "./colores_api.ts";
import "./tickets_cancelar_api.ts";
import "./paquetes_beta_api.ts";
import "./paquete_gift_api.ts";
import "./multas_beta_api.ts";
import "./aperturas_api.ts";
import "./credenciales_api.ts";
import "./barras_api.ts";
import "./pagos_caja_api.ts";
import "./gift_beta_api.ts";
import "./clientes_dup_api.ts";
import "./clientes_crear_api.ts";
import "./compras_beta_api.ts";
import "./recepciones_api.ts";
import "./consignacion_beta_api.ts";
import "./actas_api.ts";
import "./promos_beta_api.ts";
import "./proveedores_beta_api.ts";
import "./migo_cuadre_api.ts";
import "./tk_ligar_factura_api.ts";
import "./tk_quitar_factura_api.ts";
import "./tk_pago_directo_api.ts";
import "./tk_preasociada_api.ts";
import "./tk_dup_api.ts";
import "./cliente_factura.ts";
import "./legacy_solicitudes_api.ts";
import "./aprobaciones_api.ts";
import "./ticket_edicion_api.ts";
import "./voucher_ocr_api.ts";
import "./fecha_atencion_api.ts";
import "./portal_api.ts";
import "./etiquetas_cola_api.ts";
import { activarCacheProceso } from "./cache_proceso.ts";
import { SupabaseDb } from "./db.ts";
import { LEGACY_APPS_SCRIPT_URL } from "./domain.ts";
import type { Row } from "./domain.ts";
import { ENGINE_HEADER, SUNSU_ENGINE } from "./sunsu_version.ts";
import { empaquetarRespuesta, MSG_DATOS, respuestaErrorApi } from "./upstream.ts";

declare const Deno: {
  serve: (h: (req: Request) => Promise<Response> | Response) => void;
  env: { get(k: string): string | undefined };
};

activarCacheProceso();

const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, authorization, apikey, x-client-info",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Expose-Headers": ENGINE_HEADER,
  [ENGINE_HEADER]: SUNSU_ENGINE,
};

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", ...CORS } });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  const url = new URL(req.url);
  let body: Row = {};
  if (req.method === "POST") {
    const text = await req.text();
    try { body = text ? JSON.parse(text) as Row : {}; } catch { body = {}; }
  }
  for (const [k, v] of url.searchParams) if (body[k] === undefined) body[k] = v;
  let action = String(body.accion ?? body.action ?? body.op ?? "");
  if (!action && body.cajaAction) {
    const map: Record<string, string> = { gasto: "cajaGasto", deposito: "cajaDeposito", sync: "cajaSync", saldo: "getCajaV2" };
    action = map[String(body.cajaAction)] || "";
  }
  if (!body.ip) body.ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "";
  const t0 = Date.now();
  const dbReal = new SupabaseDb(Deno.env.get("SUPABASE_URL") || "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "").activarMemo();
  const ctx = {
    db: dbReal,
    now: new Date(),
    env: {
      ACUITY_UID: Deno.env.get("ACUITY_UID"),
      ACUITY_KEY: Deno.env.get("ACUITY_KEY"),
      JIBBLE_CLIENT_ID: Deno.env.get("JIBBLE_CLIENT_ID"),
      JIBBLE_CLIENT_SECRET: Deno.env.get("JIBBLE_CLIENT_SECRET"),
      JIBBLE_CLIENT_ID_NEW: Deno.env.get("JIBBLE_CLIENT_ID_NEW"),
      JIBBLE_CLIENT_SECRET_NEW: Deno.env.get("JIBBLE_CLIENT_SECRET_NEW"),
      JIBBLE_API_KEY: Deno.env.get("JIBBLE_API_KEY"),
      JIBBLE_API_SECRET: Deno.env.get("JIBBLE_API_SECRET"),
      SUPABASE_URL: Deno.env.get("SUPABASE_URL"),
      SUPABASE_SERVICE_ROLE_KEY: Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),
      MIGO_CRON_KEY: Deno.env.get("MIGO_CRON_KEY"),
      RESEND_API_KEY: Deno.env.get("RESEND_API_KEY"),
      RESEND_FROM: Deno.env.get("RESEND_FROM"),
      SUNSU_APP_URL: Deno.env.get("SUNSU_APP_URL"),
      ANTHROPIC_API_KEY: Deno.env.get("ANTHROPIC_API_KEY"),
      ANTHROPIC_MODEL: Deno.env.get("ANTHROPIC_MODEL"),
    },
    fetchImpl: fetch,
    legacyLogin: async (pin: string) => {
      const r = await fetch(LEGACY_APPS_SCRIPT_URL, {
        method: "POST",
        headers: { "Content-Type": "text/plain" },
        body: JSON.stringify({ accion: "login", pin }),
      });
      return r.json();
    },
  };
  (ctx as { raiz?: unknown }).raiz = { ...ctx };
  let pre = 0;
  // DEV-101: tk_get / tk_historial / pg_lista / getDashboard: sus datos en UNA llamada a la base (más las tablas grandes en paralelo).
  const lote = LOTES[action];
  if (lote && typeof body.token === "string" && body.token) { try { dbReal.iniciarLote(lote, { ...lote.args(body, ctx.now), token: body.token, accion: action }); } catch { /* sin lote: consultas de siempre */ } }
  try { pre = dbReal.precargar(action); } catch { pre = 0; }
  try {
    const data0 = await handle(action, body, ctx);
    // Solo se aprende de pedidos válidos: un token falso/vencido lee menos tablas y enseñaría una lista recortada.
    const errAuth = !!data0 && typeof data0 === "object" && (data0 as { ok?: unknown }).ok === false && /sesi[oó]n|token|autoriz|permiso/i.test(String((data0 as { error?: unknown }).error || ""));
    if (!errAuth) { try { dbReal.aprender(action); } catch { /* solo optimización */ } }
    // 28/11: registro de pedidos lentos (acción, ms y llamadas a la base) para ver qué frena la app. Sin datos personales.
    const ms = Date.now() - t0;
    if (ms > 2500) console.log(JSON.stringify({ lento: action, ms, db: dbReal.llamadas }));
    // DEV-100: medición de TODAS las acciones (ms, llamadas y las 6 lecturas más lentas). Sin datos personales.
    try {
      const top = [...dbReal.traza].sort((a, b) => b[1] - a[1]).slice(0, 6).map((x) => x[0] + "=" + x[1] + "/" + x[2]).join(" ");
      const seq = ms > 2500 ? dbReal.traza.map((x) => x[3] + "+" + x[1] + ":" + x[0].replace(/^all:/, "*") + "/" + x[2]).join(" ").slice(0, 3000) : undefined;
      console.log(JSON.stringify({ m: action, ms, db: dbReal.llamadas, pre, lote: lote ? dbReal.servidas : undefined, top, seq }));
    } catch { /* la medición nunca tumba el pedido */ }
    // Beta (_fmt): cédulas/RUC/pasaportes y celulares limpios en toda respuesta (solo lectura; la hoja no cambia).
    const data = body && (body as Record<string, unknown>)._fmt ? formatearRespuesta(data0) : data0;
    // 17/12/2026: un 522/5xx o un HTML de Cloudflare no sale con HTTP 200 ni con el cuerpo crudo.
    const packed = empaquetarRespuesta(data);
    const cb = url.searchParams.get("callback");
    if (cb && /^[$A-Z_a-z][0-9A-Z_$a-z]*$/.test(cb)) {
      return new Response(`${cb}(${JSON.stringify(packed.data)})`, { headers: { "content-type": "application/javascript", ...CORS } });
    }
    return json(packed.data, packed.status);
  } catch (e) {
    const pub = respuestaErrorApi(e);
    if (pub.status >= 500) {
      const detalle = e instanceof Error ? e.message : String(e);
      if (detalle && detalle !== MSG_DATOS) console.error(JSON.stringify({ upstream: action, detalle: detalle.slice(0, 500) }));
    }
    return json(pub.body, pub.status);
  }
});
