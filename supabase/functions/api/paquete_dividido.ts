// DEV-165 (Emilia 29/12): «Paquete dividido». Un paquete de 6 vendido en UN ticket (una sola línea con el SKU del x6,
// para cuadrar 1:1 con Migo) se reparte en dos partes, cada una con su facial, sus sesiones (por defecto 3 + 3) y su
// clienta (la misma u otra). Se crean dos paquetes en Spa › Paquetes, cada uno a nombre de su clienta.
// El reparto queda en tickets.orig.paquete_dividido.
import { n, normCedula, normNombre, s, siguienteCodigoPaq, skuCode, type Row } from "./domain.ts";
import { nextSheet } from "./lib.ts";

type DbLike = { all: (t: string) => Promise<Row[]>; write: (a: string, t: string, op: string, w: Row, v: Row | null) => Promise<Row | null> };

/** Facial → paquete de 3 de ese facial (el paquete de cada parte lleva el SKU x3 de su facial real). */
export const FACIAL_A_PACK3: Record<string, { sku: string; n: string }> = {
  "1": { sku: "SUNSU-17", n: "x3 Facial S.O.S" },
  "2": { sku: "SUNSU-18", n: "x3 Facial Reparación" },
  "3": { sku: "SUNSU-19", n: "x3 7 Pieles" },
  "4": { sku: "SUNSU-20", n: "x3 Facial Gold-Aging" },
  "5": { sku: "SUNSU-21", n: "x3 Facial Porcelana" },
  "6": { sku: "SUNSU-22", n: "x3 Facial Rice Flow" },
  "40": { sku: "SUNSU-44", n: "x3 Facial Reset 3x1" },
  "41": { sku: "SUNSU-45", n: "x3 Facial Domo de Oxígeno" },
  "42": { sku: "SUNSU-46", n: "x3 Facial Peeling Marino" },
  "43": { sku: "SUNSU-47", n: "x3 Facial de Geisha" },
  "52": { sku: "SUNSU-53", n: "x3 Facial de Ginseng" },
  "57": { sku: "SUNSU-58", n: "x3 Facial K-Lift" },
};
/** Paquete de 6 → facial del paquete (para proponer la parte A). Mixtos / Glass Skin no tienen un facial único. */
export const PACK6_A_FACIAL: Record<string, string> = {
  "23": "1", "24": "2", "25": "3", "26": "4", "27": "5", "28": "6", "48": "40", "49": "41", "50": "42", "51": "43", "54": "52", "59": "57",
};
const PACK6 = new Set(["23", "24", "25", "26", "27", "28", "30", "48", "49", "50", "51", "54", "56", "59"]);

export interface ParteDividida {
  facial_sku: string; facial: string; sesiones: number; pack3_sku: string; pack3: string;
  nombre: string; apellido: string; cedula: string; cliente_codigo: string; misma: boolean;
  valor: number; codigo?: string; fila?: number | null; id?: unknown;
}
export interface PaqueteDividido { sku6: string; nombre6: string; precio6: number; partes: ParteDividida[]; }

const cod = (v: unknown) => skuCode(s(v).match(/SUNSU-?\d+/i)?.[0] || s(v));

export function esPack6(sku: unknown): boolean { return PACK6.has(cod(sku)); }

/** Lee y valida el reparto que manda el formulario. null = no hay reparto; { error } = reparto inválido. */
export function leerDividido(p: Row, pack6: unknown, precio6 = 0): PaqueteDividido | { error: string } | null {
  const raw = p.paquete_dividido;
  if (!raw || typeof raw !== "object") return null;
  const d = raw as Row;
  if (d.activo === false) return null;
  const sku6 = cod(d.sku6 || pack6);
  if (!sku6 || !PACK6.has(sku6)) return { error: "El paquete dividido tiene que ser un paquete de 6" };
  if (pack6 && cod(pack6) && cod(pack6) !== sku6) return { error: "El paquete dividido no coincide con el paquete de 6 del ticket" };
  const partes = Array.isArray(d.partes) ? d.partes as Row[] : [];
  if (partes.length !== 2) return { error: "El paquete dividido tiene dos partes" };
  const out: ParteDividida[] = [];
  for (const [i, x] of partes.entries()) {
    const f = cod(x.facial_sku || x.facial);
    const m = FACIAL_A_PACK3[f];
    if (!m) return { error: "Elige el facial de la parte " + (i ? "B" : "A") };
    const ses = Math.round(n(x.sesiones));
    if (!(ses >= 1 && ses <= 5)) return { error: "Las sesiones de cada parte van de 1 a 5" };
    const misma = x.misma === true || !(s(x.nombre).trim() || s(x.cedula).trim());
    out.push({
      facial_sku: "SUNSU-" + f, facial: s(x.facial_nombre || x.facial).trim() || m.n.replace(/^x3\s*/, ""),
      sesiones: ses, pack3_sku: m.sku, pack3: m.n,
      nombre: misma ? s(p.nombre).trim() : s(x.nombre).trim(), apellido: misma ? s(p.apellido).trim() : s(x.apellido).trim(),
      cedula: misma ? s(p.cedula).trim() : s(x.cedula).trim(), cliente_codigo: misma ? s(p.clienteCodigo).trim() : s(x.cliente_codigo).trim(),
      misma, valor: 0,
    });
  }
  if (out[0].sesiones + out[1].sesiones !== 6) return { error: "Las sesiones de las dos partes tienen que sumar 6" };
  for (const x of out) if (!x.nombre && !x.cedula) return { error: "Falta la clienta de una de las partes" };
  const precio = n(d.precio6) > 0 ? n(d.precio6) : n(precio6);
  const v0 = Math.round(precio * out[0].sesiones / 6 * 100) / 100;
  out[0].valor = v0; out[1].valor = Math.round((precio - v0) * 100) / 100;
  return { sku6: "SUNSU-" + sku6, nombre6: s(d.nombre6).trim(), precio6: precio, partes: out };
}

export function divididoDeTicket(t: Row): PaqueteDividido | null {
  const o = t.orig && typeof t.orig === "object" ? t.orig as Row : {};
  const d = o.paquete_dividido;
  return d && typeof d === "object" && Array.isArray((d as Row).partes) ? d as unknown as PaqueteDividido : null;
}

function textoParte(x: ParteDividida): string {
  // x3 → el SKU x3 ya dice 3 sesiones. Otro reparto: se escribe «xN sesiones» y el total exacto va en beta_paquete_ajustes.
  return x.sesiones === 3 ? (x.pack3_sku + " " + x.pack3) : (x.pack3_sku + " x" + x.sesiones + " sesiones " + x.pack3.replace(/^x3\s*/, ""));
}

async function fijarSesiones(db: DbLike, actor: string, id: unknown, sesiones: number) {
  if (id == null) return;
  const AJ = await db.all("beta_paquete_ajustes").catch(() => [] as Row[]);
  const aj = AJ.find((a) => String(a.paquete_id) === String(id));
  if (sesiones === 3) {
    if (aj && aj.datos && typeof aj.datos === "object" && (aj.datos as Row).sesiones != null) {
      const d = { ...(aj.datos as Row) }; delete d.sesiones;
      await db.write(actor, "beta_paquete_ajustes", "update", { paquete_id: n(id) }, { datos: d });
    }
    return;
  }
  if (aj) await db.write(actor, "beta_paquete_ajustes", "update", { paquete_id: n(id) }, { datos: { ...((aj.datos && typeof aj.datos === "object") ? aj.datos as Row : {}), sesiones } });
  else await db.write(actor, "beta_paquete_ajustes", "insert", {}, { paquete_id: n(id), datos: { sesiones }, usos: {}, borrado: false });
}

/** Si la segunda clienta no tiene ficha (ni registro, ni ticket), se le crea una en clientas_registro para que aparezca en Clientes. */
async function asegurarFicha(db: DbLike, actor: string, x: ParteDividida, now: Date): Promise<boolean> {
  if (x.misma) return false;
  const ced = normCedula(x.cedula), nom = normNombre((x.nombre + " " + x.apellido).trim());
  const igual = (c: unknown, no: unknown, ap: unknown) => (ced && normCedula(c) === ced) || (!ced && nom && normNombre(s(no) + " " + s(ap)) === nom);
  const regs = await db.all("clientas_registro").catch(() => [] as Row[]);
  if (regs.some((r) => !r.borrado_at && igual(r.cedula, r.nombre, r.apellido))) return false;
  const tks = await db.all("tickets").catch(() => [] as Row[]);
  if (tks.some((r) => igual(r.id_3, r.nombre, r.apellido))) return false;
  const beta = await db.all("beta_clientes").catch(() => [] as Row[]);
  if (beta.some((r) => !r.borrado && (ced ? normCedula(r.cedula) === ced || s(r.key) === "c:" + ced : s(r.key) === "n:" + nom))) return false;
  const partes = (x.nombre + " " + x.apellido).trim().split(/\s+/);
  const apellido = x.apellido || (partes.length > 1 ? partes.slice(-1)[0] : "");
  const nombre = x.apellido ? x.nombre : (partes.length > 1 ? partes.slice(0, -1).join(" ") : x.nombre);
  await db.write(actor, "clientas_registro", "insert", {}, {
    sheet_row: await nextSheet(db as never, "clientas_registro"), timestamp: new Date(now.getTime() - 5 * 3600000).toISOString(),
    cedula: x.cedula || "", nombre, apellido, orig: { cedula: x.cedula || "", nombre, fuente: "paquete dividido (DEV-165)" },
  });
  return true;
}

/**
 * Crea o actualiza los dos paquetes del reparto (idempotente). Si `previos` trae paquetes de un reparto anterior,
 * se reutilizan esas filas (no se duplican). Devuelve el reparto con código/fila/id de cada paquete.
 */
export async function sincronizarPaquetesDivididos(db: DbLike, actor: string, t: Row, div: PaqueteDividido, opts: { betaNum: string; soNum: string; fecha?: { d: number; m: number; y: number }; now: Date; previos?: PaqueteDividido | null }): Promise<PaqueteDividido> {
  const P = await db.all("paquetes").catch(() => [] as Row[]);
  const refs = [opts.soNum, opts.betaNum].filter(Boolean);
  const ymd = opts.fecha;
  const partes: ParteDividida[] = [];
  for (const [i, x] of div.partes.entries()) {
    const prevCod = opts.previos?.partes?.[i]?.codigo || x.codigo;
    const prevId = opts.previos?.partes?.[i]?.id ?? x.id;
    let row = P.find((p) => !p.borrado_at && ((prevId != null && String(p.id) === String(prevId)) || (prevCod && (s(p.beta_codigo) === prevCod || s((p.orig as Row | undefined)?.codigo) === prevCod)))) || null;
    if (!row) {
      // Reintento: paquete de este ticket marcado como parte i del reparto.
      row = P.find((p) => !p.borrado_at && refs.includes(s((p.orig as Row | undefined)?.ticket)) && n((p.orig as Row | undefined)?.parte_dividida) === i + 1) || null;
    }
    const base: Row = {
      cedula: x.cedula || null, nombres: x.nombre, apellidos: x.apellido, sku: x.pack3_sku, paquete: textoParte(x),
      notas: "Paquete dividido: parte " + (i ? "B" : "A") + " · " + x.sesiones + " sesiones " + x.facial + " · valor $" + x.valor.toFixed(2) + " de " + div.sku6 + (div.precio6 ? " $" + div.precio6.toFixed(2) : ""),
    };
    if (row) {
      const o = row.orig && typeof row.orig === "object" ? row.orig as Row : {};
      const saved = await db.write(actor, "paquetes", "update", row.id != null ? { id: row.id } : { sheet_row: row.sheet_row }, { ...base, orig: { ...o, dividido: true, parte_dividida: i + 1, valor_proporcional: x.valor, facial_sku: x.facial_sku, sesiones: x.sesiones } });
      row = saved || { ...row, ...base };
    } else {
      const codigo = siguienteCodigoPaq(P, (db as { prueba?: boolean }).prueba === true);
      const fecha = ymd ? { dia: ymd.d, mes: ymd.m, ano: ymd.y } : {};
      const saved = await db.write(actor, "paquetes", "insert", {}, {
        sheet_row: await nextSheet(db as never, "paquetes"), ...fecha, ...base, vendido_por: s(t.atendido_por), factura: s(t.fac_7) || null,
        orig: { ticket: opts.betaNum || opts.soNum, so_num: opts.soNum, codigo, dividido: true, parte_dividida: i + 1, valor_proporcional: x.valor, facial_sku: x.facial_sku, sesiones: x.sesiones, desde: "paquete dividido (DEV-165)" },
        ...(codigo.startsWith("PQ-") || codigo.startsWith("TEST-PQ-") ? { beta_codigo: codigo } : {}),
      });
      row = saved;
      if (saved) P.push(saved);
    }
    if (row) await fijarSesiones(db, actor, row.id, x.sesiones);
    try { await asegurarFicha(db, actor, x, opts.now); } catch { /* la ficha no frena el paquete */ }
    partes.push({ ...x, codigo: row ? (s(row.beta_codigo) || s((row.orig as Row | undefined)?.codigo)) : "", fila: row && row.sheet_row != null ? n(row.sheet_row) : null, id: row?.id ?? null });
  }
  return { ...div, partes };
}

/** Paquete del reparto donde se descarga la sesión de hoy: el de la clienta del ticket cuyo facial coincide con el facial hecho; si no, el primero de esa clienta. */
export function parteSesionHoy(div: PaqueteDividido, t: Row, facial: string): ParteDividida | null {
  const ced = normCedula(t.id_3), nom = normNombre(s(t.nombre) + " " + s(t.apellido));
  const dela = div.partes.filter((x) => (ced && normCedula(x.cedula) === ced) || (nom && normNombre(x.nombre + " " + x.apellido) === nom));
  const cand = dela.length ? dela : div.partes;
  const f = cod(facial);
  return cand.find((x) => cod(x.facial_sku) === f) || cand[0] || null;
}

/** Editar ticket: aplica el reparto del formulario (o lo quita). Devuelve { error } si el reparto es inválido. */
export async function aplicarDivididoEdicion(ctx: { db: DbLike; now: Date }, actor: string, clave: string, form: Row): Promise<Row> {
  const { ticketPorClave } = await import("./tickets_beta_api.ts");
  const r = await ticketPorClave(ctx as never, clave);
  if (!r) return { error: "Ticket no encontrado" };
  const orig = r.orig && typeof r.orig === "object" ? { ...(r.orig as Row) } : {};
  const previo = divididoDeTicket(r);
  const pack6 = s(form.pack6_sku || form.pack6) || s(r.compra_pack_6);
  const leido = form.paquete_dividido ? leerDividido({ ...form, nombre: s(form.nombre) || s(r.nombre), apellido: s(form.apellido) || s(r.apellido), cedula: s(form.cedula) || s(r.id_3) }, pack6) : null;
  if (leido && "error" in leido) return leido;
  const match = r.id != null ? { id: r.id } : { sheet_row: r.sheet_row };
  const refs = [s(r.so_num), s(r.beta_num), clave].filter(Boolean);
  const P = await ctx.db.all("paquetes").catch(() => [] as Row[]);
  const delTicket = (p: Row) => { const o = p.orig && typeof p.orig === "object" ? p.orig as Row : {}; return refs.includes(s(o.ticket)) || refs.includes(s(o.so_num)); };
  if (!leido) {
    if (!previo) return { ok: true, sin_cambio: true };
    // Se quitó el reparto: los dos paquetes del reparto quedan anulados (visibles, sin sesiones usables) y vuelve el paquete de 6.
    for (const x of previo.partes) {
      const row = P.find((p) => (x.id != null && String(p.id) === String(x.id)) || (x.codigo && s(p.beta_codigo) === x.codigo));
      if (row) { const o = row.orig && typeof row.orig === "object" ? row.orig as Row : {}; await ctx.db.write(actor, "paquetes", "update", { id: row.id }, { orig: { ...o, anulado: true, anulado_motivo: "se quitó el paquete dividido", anulado_ts: ctx.now.toISOString() } }); }
    }
    delete orig.paquete_dividido;
    await ctx.db.write(actor, "tickets", "update", match, { orig });
    const { asegurarPaquetesVenta } = await import("./paquete_venta.ts");
    await asegurarPaquetesVenta(ctx, actor, { ...r, orig }, undefined, s(r.fac_7));
    return { ok: true, quitado: true };
  }
  // Si el ticket ya tenía el paquete de 6 entero (sin uso), se anula: lo reemplazan las dos partes.
  if (!previo) {
    for (const p of P.filter((p) => !p.borrado_at && delTicket(p) && PACK6.has(skuCode(s(p.sku))))) {
      const usado = ["uso_1", "uso_2", "uso_3", "uso4", "uso_5", "uso_6"].some((u) => p[u] === true || p[u] === "true") || ["fecha_1", "fecha_2", "fecha_3", "fecha_4", "fecha_5", "fecha_6"].some((f) => !!s(p[f]));
      const o = p.orig && typeof p.orig === "object" ? p.orig as Row : {};
      if (!usado && o.anulado !== true) await ctx.db.write(actor, "paquetes", "update", { id: p.id }, { orig: { ...o, anulado: true, anulado_motivo: "paquete de 6 dividido en dos partes", anulado_ts: ctx.now.toISOString() } });
    }
  }
  const cats = await ctx.db.all("catalogo").catch(() => [] as Row[]);
  if (!(leido.precio6 > 0)) {
    const pvp = n(cats.find((c) => skuCode(s(c.sku)) === skuCode(leido.sku6))?.pvp);
    if (pvp > 0) { leido.precio6 = pvp; const v0 = Math.round(pvp * leido.partes[0].sesiones / 6 * 100) / 100; leido.partes[0].valor = v0; leido.partes[1].valor = Math.round((pvp - v0) * 100) / 100; }
  }
  const ymd = s(r.timestamp).slice(0, 10);
  const fecha = /^\d{4}-\d{2}-\d{2}$/.test(ymd) ? { y: Number(ymd.slice(0, 4)), m: Number(ymd.slice(5, 7)), d: Number(ymd.slice(8, 10)) } : undefined;
  const divOk = await sincronizarPaquetesDivididos(ctx.db, actor, r, leido, { betaNum: s(r.beta_num), soNum: s(r.so_num) || clave, fecha, now: ctx.now, previos: previo });
  orig.paquete_dividido = divOk;
  const patch: Row = { orig };
  if (!s(r.compra_pack_6)) patch.compra_pack_6 = (leido.sku6 + " " + leido.nombre6).trim();
  await ctx.db.write(actor, "tickets", "update", match, patch);
  return { ok: true, paquete_dividido: divOk };
}
