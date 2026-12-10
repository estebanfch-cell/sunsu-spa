// DEV-83 (d) (Emilia 09/12): «Pre-asociada». Cuando el cruce automático no está seguro (varias facturas iguales para un ticket,
// varios tickets iguales para una factura — p. ej. tres Faciales de Geisha del mismo día —, o un solo candidato de otra clienta),
// NO asocia: deja el ticket «Pre-asociada» con sus facturas candidatas en beta_tickets.datos.pre_asociada (sin migración).
// Recepción y administración las ven lado a lado (en el ticket y en la lista de pendientes) y eligen con «Es esta» o «Ninguna».
import { extend } from "./handlers.ts";
import { n, s, type Row } from "./domain.ts";
import { actorOf, logAccion, type Ctx, type Ses } from "./lib.ts";
import { esAdmin, normalizarRol } from "./permisos.ts";
import { facturaNorm, fechaGye } from "./migo_cuadre.ts";
import { consultar } from "./query.ts";

type Pre = { facturas: string[]; at?: string };

function obj(x: unknown): Row { return x && typeof x === "object" && !Array.isArray(x) ? { ...(x as Row) } : {}; }
function money(v: number): number { return Math.round((Number(v) || 0) * 100) / 100; }
export function preDe(datos: unknown): Pre | null {
  const p = obj(obj(datos).pre_asociada);
  const facturas = (Array.isArray(p.facturas) ? p.facturas as unknown[] : []).map((x) => facturaNorm(x) || "").filter(Boolean);
  return facturas.length ? { facturas, at: s(p.at) } : null;
}
/** Recepción y administración eligen (el visor y las cosmetólogas solo ven). */
export function puedeElegir(ses: Ses): boolean {
  const r = normalizarRol(s(ses.rol));
  return esAdmin(s(ses.rol)) || r === "recepcion" || r === "gerente";
}

/** Tarjeta de cada factura candidata: número, clienta de la factura, monto, ítems, fecha y hora, forma de pago. Sin contacto. */
export async function detalleFacturas(ctx: Ctx, facs: string[]): Promise<Row[]> {
  const want = [...new Set(facs.map((f) => facturaNorm(f) || "").filter(Boolean))];
  if (!want.length) return [];
  let rows: Row[] = [];
  try { rows = (await consultar(ctx.db, "beta_migo_facturas_vivo", { filtros: [{ col: "factura", op: "in", val: want }], limite: 50 })).rows as Row[]; }
  catch { try { rows = (await ctx.db.all("beta_migo_facturas_vivo")).filter((x) => want.includes(facturaNorm(x.factura) || "")); } catch { rows = []; } }
  return want.map((f) => rows.find((x) => facturaNorm(x.factura) === f)).filter((x): x is Row => !!x).map((x) => {
    const lin = (Array.isArray(x.lineas) ? x.lineas as Row[] : []).map((l) => ({
      sku: s(l.sku || l.codigo), nombre: s(l.producto || l.nombre), cantidad: n(l.cantidad) || 1, total: money(n(l.total)),
    }));
    const fp = Array.isArray(x.formas_pago) ? (x.formas_pago as Row[]).map((y) => s(y.forma)).filter(Boolean) : [];
    const num = facturaNorm(x.factura) || s(x.factura);
    return {
      factura: num, corto: String(Number((/(\d+)$/.exec(num) || ["", "0"])[1])),
      cliente: s(x.cliente), total: money(n(x.total)), lineas: lin,
      fecha: s(x.fecha).slice(0, 10), hora: s(x.hora).slice(0, 5), forma: s(x.forma) || fp.join(" + "),
    };
  });
}

/** Lo llama el cuadre: deja/actualiza/limpia la marca en las cabeceras. Solo escribe lo que cambió. */
export async function syncPreAsociadas(ctx: Ctx, actor: string, tickets: Row[], want: Map<number, string[]>): Promise<number> {
  const cambios: { t: Row; facs: string[] }[] = [];
  for (const t of tickets) {
    const tid = n(t.id);
    const nuevo = want.get(tid) || [];
    const viejo = preDe({ pre_asociada: t.preAsociada })?.facturas || [];
    if (nuevo.join("|") !== [...viejo].sort().join("|")) cambios.push({ t, facs: nuevo });
  }
  if (!cambios.length) return want.size;
  const claves = cambios.map((c) => s(c.t.clave)).filter(Boolean);
  let cabs: Row[] = [];
  try { cabs = (await consultar(ctx.db, "beta_tickets", { filtros: [{ col: "clave", op: "in", val: claves }], limite: claves.length + 5 })).rows as Row[]; }
  catch { cabs = (await ctx.db.all("beta_tickets")).filter((c) => claves.includes(s(c.clave))); }
  const now = ctx.now.toISOString();
  for (const c of cambios) {
    const clave = s(c.t.clave);
    if (!clave) continue;
    const cab = cabs.find((x) => s(x.clave) === clave);
    const d = obj(cab?.datos);
    if (c.facs.length) d.pre_asociada = { facturas: c.facs, at: now };
    else delete d.pre_asociada;
    if (cab) await ctx.db.write(actor, "beta_tickets", "update", { clave }, { datos: d, updated_at: now, actualizado_por: actor });
    else if (c.facs.length) await ctx.db.write(actor, "beta_tickets", "insert", {}, { clave, sheet_row: c.t.sheet_row ?? null, datos: d, historial: [], actualizado_por: actor, updated_at: now });
  }
  return want.size;
}

/** Al asociar una factura a un ticket, sale de las candidatas de los demás tickets. */
export async function quitarDePreAsociadas(ctx: Ctx, actor: string, fac: string, menosClave: string): Promise<string[]> {
  const f = facturaNorm(fac);
  if (!f) return [];
  const out: string[] = [];
  const now = ctx.now.toISOString();
  for (const c of await ctx.db.all("beta_tickets")) {
    if (s(c.clave) === menosClave) continue;
    const p = preDe(c.datos);
    if (!p || !p.facturas.includes(f)) continue;
    const d = obj(c.datos);
    const resto = p.facturas.filter((x) => x !== f);
    if (resto.length) d.pre_asociada = { ...obj(d.pre_asociada), facturas: resto };
    else delete d.pre_asociada;
    await ctx.db.write(actor, "beta_tickets", "update", { clave: s(c.clave) }, { datos: d, updated_at: now, actualizado_por: actor });
    out.push(s(c.clave));
  }
  return out;
}

async function elegir(ctx: Ctx, ses: Ses, p: Row): Promise<Row> {
  if (!puedeElegir(ses)) return { error: "Solo recepción o administración eligen la factura" };
  const { cargarTicket, claveTicket, ligarFactura } = await import("./tk_ligar_factura_api.ts");
  const loaded = await cargarTicket(ctx, s(p.clave || p.ticket_clave));
  if ("error" in loaded) return loaded;
  const { t, cab } = loaded;
  const clave = claveTicket(t);
  const actor = actorOf(ses);
  if (p.ninguna === true) {
    // «Ninguna»: esas facturas no son de este ticket → marca de exclusión (el cruce no las vuelve a ofrecer) y sale de Pre-asociada.
    const pre = preDe(cab?.datos)?.facturas || [];
    const extra = (Array.isArray(p.facturas) ? p.facturas as unknown[] : []).map((x) => facturaNorm(x) || "").filter(Boolean);
    const facs = [...new Set([...pre, ...extra])];
    const now = ctx.now.toISOString();
    const d = obj(cab?.datos);
    delete d.pre_asociada;
    const prevEx = Array.isArray(d.facturas_excluidas) ? d.facturas_excluidas as Row[] : [];
    const ya = new Set(prevEx.map((x) => facturaNorm(x && typeof x === "object" ? x.factura : x)));
    d.facturas_excluidas = [...prevEx, ...facs.filter((f) => !ya.has(f)).map((f) => ({ factura: f, por: actor, at: now, motivo: "Ninguna (pre-asociada)" }))].slice(-30);
    const hist = [...(Array.isArray(cab?.historial) ? cab!.historial as Row[] : []), { fecha: now, accion: "pre-asociada: ninguna", detalle: facs.join(" + "), actor }].slice(-100);
    if (cab) await ctx.db.write(actor, "beta_tickets", "update", { clave }, { datos: d, historial: hist, updated_at: now, actualizado_por: actor });
    else await ctx.db.write(actor, "beta_tickets", "insert", {}, { clave, sheet_row: t.sheet_row ?? null, datos: d, historial: hist, actualizado_por: actor, updated_at: now });
    try { await logAccion(ctx.db, actor, "PRE-ASOCIADA NINGUNA", clave + " · " + facs.join(" + ")); } catch { /* opcional */ }
    return { ok: true, ninguna: true, ticket_clave: clave, facturas: facs };
  }
  const fac = facturaNorm(p.factura);
  if (!fac) return { error: "Elige una factura" };
  // «Es esta»: se asocia igual que con «Asociar factura» (mismas revisiones; si ya está en otro ticket pide mover/compartir).
  const r = await ligarFactura(ctx, ses, { clave, factura: fac, confirmar: true, ...(s(p.modo) ? { modo: s(p.modo) } : {}) });
  return r.error ? r : { ...r, elegida: true };
}

async function lista(ctx: Ctx, ses: Ses): Promise<Row> {
  if (!puedeElegir(ses)) return { error: "Solo recepción o administración" };
  const cabs = (await ctx.db.all("beta_tickets")).filter((c) => preDe(c.datos));
  if (!cabs.length) return { ok: true, items: [], n: 0 };
  const claves = cabs.map((c) => s(c.clave));
  let tks: Row[] = [];
  try { tks = (await consultar(ctx.db, "tickets", { filtros: [{ col: "so_num", op: "in", val: claves }], limite: claves.length + 10 })).rows as Row[]; }
  catch { tks = (await ctx.db.all("tickets")).filter((x) => claves.includes(s(x.so_num))); }
  const facs = [...new Set(cabs.flatMap((c) => preDe(c.datos)!.facturas))];
  const det = await detalleFacturas(ctx, facs);
  const items = cabs.map((c) => {
    const t = tks.find((x) => s(x.so_num) === s(c.clave)) || {};
    const pf = preDe(c.datos)!.facturas;
    return {
      clave: s(c.clave), nombre: (s(t.nombre) + " " + s(t.apellido)).trim(), fecha: fechaGye(t.timestamp),
      cosmetologa: s(t.atendido_por), total: money(n(c.total) || n(t.estimado)),
      candidatas: pf.map((f) => det.find((x) => x.factura === f)).filter(Boolean),
    };
  }).filter((x) => (x.candidatas as Row[]).length).sort((a, b) => s(b.fecha).localeCompare(s(a.fecha)));
  return { ok: true, items, n: items.length };
}

extend("tk_preasociadas", "any", async (_p, ctx, ses) => lista(ctx, ses));
extend("tk_factura_elegir", "any", async (p, ctx, ses) => elegir(ctx, ses, p));
