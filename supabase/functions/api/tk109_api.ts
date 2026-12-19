// TK109: ping para mantener tibia la función y un bootstrap con datos comunes (lugares).
import { extend } from "./handlers.ts";
import type { Ctx, Ses } from "./lib.ts";
import { actorOf } from "./lib.ts";
import type { Row } from "./domain.ts";
import { s } from "./domain.ts";
import { runErp } from "./erp.ts";

extend("ping", "any", async (_p: Row, ctx: Ctx) => {
  return { ok: true, t: ctx.now.toISOString() };
});

/* DEV-100 (Emilia 12/12/2026, «todo tiene que estar ya»): al abrir la app, UNA sola llamada trae todo lo que la app precarga.
   Cada lectura corre por handle() con el MISMO token, exactamente como si se pidiera sola: mismos permisos por rol y por
   usuario, staff solo lo suyo, sin sumas de dinero ni comisiones para staff. Cada sub-respuesta ya sale redactada con el
   nombre de SU acción (cl_list no se recorta por tickets=propio). El handle() exterior vuelve a redactar el contenedor
   «bootstrap»: permisos.ts filtra cada `d` con su sub-acción, nunca como si fuera una lista de tickets.
   Solo lecturas de esta lista (nada que guarde), nunca en «Ver como». Todas comparten la memoria del pedido, así sesión
   y tablas comunes se leen una sola vez. */
export const BOOTSTRAP_LECTURAS = new Set([
  "tk_historial", "tk_ediciones_pendientes", "tk_preasociadas", "migo_borradores_lista", "mb_facturas_borrador", "getSolicitudes", "notif_mias",
  "staff_home", "cl_list", "mcprod_list", "prod_list", "rcp_lista", "cmpb_lista", "cns_meta", "gcb_lista", "pq_lista", "cj_resumen", "pg_lista",
  "getDashboard", "aprobaciones_pendientes", "voucher_alertas", "cf_list", "getProveedoresTabla", "lugares_list", "ag_meta", "ag_citas",
  "tk_catalogo", "getInventario", "getCatalogo", "whoami", "asis_calendario", "personal_personas",
]);
/** Tope por llamada: 6–8 lecturas pesadas en UN isolate disparaban 546 (CPU). El front manda olas de 1–2. */
export const BOOT_MAX = 4, BOOT_ESPERA_MS = 9000;
/** Lecturas caras: como máximo UNA por bootstrap (el resto espera la siguiente ola). */
export const BOOT_PESADAS = new Set([
  "getDashboard", "tk_historial", "voucher_alertas", "getInventario", "getSolicitudes",
  "aprobaciones_pendientes", "asis_hoy", "migo_borradores_lista",
]);
extend("bootstrap", "any", async (p: Row, ctx: Ctx, ses: Ses) => {
  const local_id = s(p.local_id);
  let lugares: Row = {};
  const enVista = !!s(p.preview_uid) || p.preview === true || p.preview === "true" || p.preview === 1;
  const crudos = Array.isArray(p.pedidos) && !enVista ? (p.pedidos as unknown[]) : null;
  let pedidos: unknown[] | null = null;
  if (crudos) {
    const out: unknown[] = [];
    let pesadas = 0;
    for (const x of crudos) {
      if (out.length >= BOOT_MAX) break;
      const par = Array.isArray(x) ? x : [];
      const accion = s(par[0]);
      if (BOOT_PESADAS.has(accion)) {
        if (pesadas >= 1) { out.push({ pendiente: true, a: accion }); continue; }
        pesadas++;
      }
      out.push(x);
    }
    pedidos = out;
  }
  const lug = (async () => {
    try {
      const r = await runErp("lugares_list", { local_id }, ctx.db, actorOf(ses), ctx.now) as Row;
      if (r && typeof r === "object") lugares = r;
    } catch { /* sin lugares el front usa el cache o el default */ }
  })();
  if (!pedidos) { await lug; return { ok: true, t: ctx.now.toISOString(), lugares }; }
  const { handle } = await import("./handlers.ts");
  const base = ctx.raiz || ctx;
  const r = await Promise.all(pedidos.map(async (x, i) => {
    const par = Array.isArray(x) ? x : [];
    const accion = s(par[0]);
    if (x && typeof x === "object" && !Array.isArray(x) && (x as Row).pendiente) return { i, a: accion || s((x as Row).a), pendiente: true };
    const cuerpo = par[1] && typeof par[1] === "object" && !Array.isArray(par[1]) ? par[1] as Row : {};
    if (!BOOTSTRAP_LECTURAS.has(accion)) return { i, a: accion, error: "No va en bootstrap" };
    const limpio: Row = {};
    for (const [k, v] of Object.entries(cuerpo)) if (!/^(token|preview_uid|preview|accion|action|op)$/.test(k)) limpio[k] = v;
    try {
      let t: ReturnType<typeof setTimeout> | undefined;
      const d = await Promise.race([
        handle(accion, { ...limpio, token: p.token, ip: p.ip }, base),
        new Promise((res) => { t = setTimeout(() => res("__tarde__"), BOOT_ESPERA_MS); }),
      ]);
      if (t) clearTimeout(t);
      return d === "__tarde__" ? { i, a: accion, pendiente: true } : { i, a: accion, d };
    } catch (e) {
      return { i, a: accion, error: e instanceof Error ? e.message : String(e) };
    }
  }));
  await lug;
  return { ok: true, t: ctx.now.toISOString(), lugares, r };
});
