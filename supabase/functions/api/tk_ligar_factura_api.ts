// TK219 (Emilia): en cada ticket, el personal (p. ej. Alejandra) puede escribir un
// número de factura Migo, ver si cuadra (clienta, monto, ±3 días, ya ligada a otros)
// y confirmar el vínculo o cambiar una factura equivocada. Queda en bitácora.
// El visor no puede usarlo. Nunca se devuelven teléfonos, correos, dirección ni RUC.
import { extend } from "./handlers.ts";
import { n, s, skuCode, type Row } from "./domain.ts";
import { actorOf, logAccion, type Ctx, type Ses } from "./lib.ts";
import { acceso, esAdmin, esVisor, esPropio, matrizDe } from "./permisos.ts";
import { clienteCoincide, facturaExcluida, facSeq, facturaNorm, fechaGye, namesMatch, skuCoincide, ticketCubiertoPorCanje, type LinkCuadre } from "./migo_cuadre.ts";
import { diasEntre, VENTANA_DIAS } from "./cuadre_ventana.ts";
import { cuadreEnFondo } from "./migo_cuadre_api.ts";
import { totalValorTicket } from "./ticket_lista_card.ts";
import { canjeFacial } from "./tickets_beta_api.ts";
import { consultar } from "./query.ts";
import { diferenciaPosible, aplicarDiferenciaMejora, canjeDelTicket } from "./canje_beta.ts";
import { NOMBRE_DIFERENCIA_MEJORA } from "./migo_lineas.ts";

const TOL = 0.05;
const CONTACTO = /^(tel|fono|phone|correo|email|mail|direccion|dirección|address|ruc|cliente_ruc|cliente_email|cliente_telefono|cliente_direccion|docs_cliente|emails_cliente)$/i;

function cents(v: number): number { return Math.round((Number(v) || 0) * 100); }
function cerca(a: number, b: number, tol = TOL): boolean {
  return Math.abs(cents(a) - cents(b)) <= Math.round(tol * 100);
}
/** «CHIRIBOGA CALISTO VANESSA DIANA» → «Chiriboga Calisto Vanessa Diana» (solo para el texto de la sugerencia). */
function nombreBonito(v: string): string {
  return v.toLowerCase().replace(/\s+/g, " ").trim().replace(/(^|\s)(\S)/g, (_m, a, c) => a + c.toUpperCase());
}
function money(v: number): number { return Math.round((Number(v) || 0) * 100) / 100; }

function sinContacto<T>(x: T): T {
  if (x == null || typeof x !== "object") return x;
  if (Array.isArray(x)) return x.map(sinContacto) as T;
  const out: Row = {};
  for (const [k, v] of Object.entries(x as Row)) {
    if (CONTACTO.test(k)) continue;
    out[k] = sinContacto(v);
  }
  return out as T;
}

export async function catalogoMap(ctx: Ctx): Promise<Map<string, Row>> {
  const m = new Map<string, Row>();
  try {
    for (const r of await ctx.db.all("catalogo")) {
      const k = skuCode(r.sku);
      if (k) m.set(k, r);
    }
  } catch { /* catalogo opcional en tests */ }
  return m;
}

export function claveTicket(t: Row): string {
  return s(t.so_num) || s(t.clave) || s(t.beta_num) || (t.sheet_row != null && t.sheet_row !== "" ? "r" + s(t.sheet_row) : s(t.id));
}

function fechaTicket(t: Row): string {
  return s(t.fecha).slice(0, 10) || fechaGye(t.timestamp) || fechaGye(t.ts) || "";
}

function nombreTicket(t: Row): string {
  return (s(t.nombre) + " " + s(t.apellido)).trim();
}

export function totalTicket(t: Row, cab: Row | undefined, cat: Map<string, Row>): number {
  const tot = totalValorTicket(t, { cab, map: cat, canje: canjeFacial(t) });
  if (tot > 0.004) return money(tot);
  return money(n(t.estimado));
}

export function facturaDe(t: Row, cab: Row | undefined, link: Row | undefined): string {
  return facturaNorm(cab?.datos && typeof cab.datos === "object" ? (cab.datos as Row).factura : "")
    || facturaNorm(t.fac_7) || facturaNorm(link?.factura);
}

export async function todas(ctx: Ctx, table: string): Promise<Row[]> {
  try { return await ctx.db.all(table); } catch { return []; }
}

async function puedeLigar(ctx: Ctx, ses: Ses, t: Row): Promise<{ error: string } | null> {
  if (esVisor(ses.rol)) return { error: "Esta cuenta solo puede consultar clientas y citas" };
  const matriz = await matrizDe(ctx.db);
  const acc = acceso(ses.rol, "tickets", matriz);
  if (acc === "no") return { error: "No tienes permiso" };
  if (acc === "propio" && !esAdmin(ses.rol) && !esPropio(s(t.atendido_por) || s(t.cosmetologa), ses)) {
    return { error: "Solo puedes asociar facturas de tus propios tickets" };
  }
  return null;
}

function lineasPub(raw: unknown): Row[] {
  const arr = Array.isArray(raw) ? raw as Row[] : [];
  return arr.map((l) => ({
    sku: s(l.sku || l.codigo),
    nombre: s(l.producto || l.nombre || l.producto_servicio),
    cantidad: n(l.cantidad) || 1,
    total: money(n(l.total)),
  })).filter((l) => l.sku || l.nombre);
}

function buscarFactura(vivo: Row[], borradores: Row[], fac: string): { vivo?: Row; borrador?: Row } {
  const v = vivo.find((x) => facturaNorm(x.factura) === fac);
  const b = borradores.find((x) => facturaNorm(x.factura) === fac);
  return { vivo: v, borrador: b };
}

function seqDe(fac: string): number {
  const m = /(\d+)$/.exec(fac);
  return m ? Number(m[1]) : 0;
}

function horaGye(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  const g = new Date(d.getTime() - 5 * 3600 * 1000);
  const dd = String(g.getUTCDate()).padStart(2, "0");
  const mm = String(g.getUTCMonth() + 1).padStart(2, "0");
  const hh = String(g.getUTCHours()).padStart(2, "0");
  const mi = String(g.getUTCMinutes()).padStart(2, "0");
  return dd + "/" + mm + " " + hh + ":" + mi;
}

// Si la factura es más nueva que la última sincronizada, decirlo claro: no es que
// el ticket esté mal, es que Migo todavía no la mandó a la app.
async function noEncontrada(ctx: Ctx, vivo: Row[], fac: string): Promise<Row> {
  const base = "No encontré la factura " + fac + " en Migo";
  let maxSeq = 0;
  for (const r of vivo) maxSeq = Math.max(maxSeq, n(r.seq) || seqDe(facturaNorm(r.factura) || ""));
  if (!maxSeq) {
    try {
      const ults = (await consultar(ctx.db, "beta_migo_facturas_vivo", { cols: ["factura", "seq"], orden: [{ col: "seq", desc: true }], limite: 1 })).rows;
      for (const r of ults) maxSeq = Math.max(maxSeq, n(r.seq) || seqDe(facturaNorm(r.factura) || ""));
    } catch { /* sin seq: se informa solo que no está */ }
  }
  const want = seqDe(fac);
  if (!maxSeq || !want || want <= maxSeq) return { error: base, factura: fac };
  let ult = "";
  try {
    const imps = await ctx.db.all("beta_migo_importes");
    for (const i of imps) if (s(i.imported_at) > ult) ult = s(i.imported_at);
  } catch { /* opcional */ }
  const hace = ult ? (ctx.now.getTime() - new Date(ult).getTime()) / 60000 : 0;
  const ultima = "001-001-" + String(maxSeq).padStart(9, "0");
  let msg = base + ". Todavía no llega a la app: la última factura sincronizada es la " + ultima + ".";
  if (ult && hace > 90) msg += " La sincronización con Migo no corre desde el " + horaGye(ult) + " (hora Ecuador); apenas vuelva, la factura aparece sola.";
  else msg += " La sincronización corre cada hora; intenta de nuevo en un rato.";
  return { error: msg, factura: fac, pendiente_sync: true, ultima_sincronizada: ultima, ultima_sync_at: ult || null };
}

async function filasDe(ctx: Ctx, table: string, q: { filtros?: { col: string; op: "eq" | "in"; val: string | number | (string | number)[] }[]; limite?: number }): Promise<Row[]> {
  try {
    return (await consultar(ctx.db, table, q as Parameters<typeof consultar>[2])).rows;
  } catch {
    return await todas(ctx, table);
  }
}

export async function cargarTicket(ctx: Ctx, want: string): Promise<{ t: Row; cab?: Row; link?: Row } | { error: string }> {
  const q = s(want).trim();
  if (!q) return { error: "Indica el ticket" };
  const de: { col: string; op: "eq"; val: string | number }[] = [
    { col: "so_num", op: "eq", val: q },
    { col: "beta_num", op: "eq", val: q },
  ];
  if (/^\d{1,12}$/.test(q)) de.push({ col: "id", op: "eq", val: Number(q) }, { col: "sheet_row", op: "eq", val: Number(q) });
  let tickets: Row[] = [];
  try {
    tickets = (await consultar(ctx.db, "tickets", { filtros: [{ op: "or", de }], limite: 8 })).rows;
  } catch {
    tickets = await todas(ctx, "tickets");
  }
  const t = tickets.find((x) =>
    !x.borrado_at && (claveTicket(x) === q || s(x.id) === q || s(x.beta_num) === q || s(x.sheet_row) === q)
  ) || (await todas(ctx, "tickets")).find((x) =>
    !x.borrado_at && (claveTicket(x) === q || s(x.id) === q || s(x.beta_num) === q || s(x.sheet_row) === q)
  );
  if (!t) return { error: "No encontré ese ticket" };
  const anul = t.anulado === true || (t.orig && typeof t.orig === "object" && (t.orig as Row).anulado === true);
  if (anul) return { error: "Ese ticket está cancelado" };
  const clave = claveTicket(t);
  const cab = (await filasDe(ctx, "beta_tickets", { filtros: [{ col: "clave", op: "eq", val: clave }], limite: 2 })).find((c) => s(c.clave) === clave)
    || (await todas(ctx, "beta_tickets")).find((c) => s(c.clave) === clave);
  const link = (await filasDe(ctx, "beta_cuadre_link", { filtros: [{ col: "ticket_id", op: "eq", val: n(t.id) }], limite: 2 })).find((L) => n(L.ticket_id) === n(t.id))
    || (await todas(ctx, "beta_cuadre_link")).find((L) => n(L.ticket_id) === n(t.id));
  return { t, cab, link };
}

function ymdMas(ymd: string, d: number): string {
  const x = new Date(ymd + "T12:00:00Z");
  x.setUTCDate(x.getUTCDate() + d);
  return x.toISOString().slice(0, 10);
}

/** TK2033: facturas Migo de la MISMA clienta, ±3 días del ticket, que aún no están asociadas a otro ticket. Solo si el ticket no tiene factura. Sin datos de contacto. */
export async function facturasSugeridas(ctx: Ctx, t: Row, cab: Row | undefined): Promise<Row[]> {
  try {
    if (facturaDe(t, cab, undefined)) return [];
    if (t.anulado === true || (t.orig && typeof t.orig === "object" && (t.orig as Row).anulado === true)) return [];
    // DEV-83 (d): «Pre-asociada» (lo marcó el cruce): sus candidatas van primero, como tarjetas para elegir.
    const { preDe, detalleFacturas } = await import("./tk_preasociada_api.ts");
    const preF = preDe(cab?.datos)?.facturas || [];
    const preRows: Row[] = preF.length ? (await detalleFacturas(ctx, preF)).map((x) => ({ ...x, pre: true, posible: true, texto: "Posible factura: " + s(x.corto) + " de " + nombreBonito(s(x.cliente)) + " — ¿es de este ticket?" })) : [];
    const f0 = fechaTicket(t), nom = nombreTicket(t);
    if (!f0 || !nom) return preRows;
    const r = await consultar(ctx.db, "beta_migo_facturas_vivo", {
      filtros: [{ col: "fecha", op: "gte", val: ymdMas(f0, -VENTANA_DIAS) }, { col: "fecha", op: "lte", val: ymdMas(f0, VENTANA_DIAS) }],
      limite: 400,
    });
    const cand = (r.rows || []) as Row[];
    // DEV-83: una factura que un admin quitó de este ticket no se vuelve a sugerir.
    const excl = { facturasExcluidas: cab?.datos && typeof cab.datos === "object" ? (cab.datos as Row).facturas_excluidas : [] } as Row;
    const mias = cand.filter((x) => namesMatch(nom, x.cliente) >= 2 && Math.abs(diasEntre(f0, s(x.fecha).slice(0, 10))) <= VENTANA_DIAS && !facturaExcluida(excl, facSeq(x.factura)));
    // DEV-83 (a): facturas del MISMO DÍA con los mismos ítems (SKU) pero de otra clienta: el cruce automático ya no las asocia solo;
    // se ofrecen como «Posible factura» para que el personal confirme. No aplica a tickets cubiertos por un canje en $0.
    let posibles: Row[] = [];
    if (!ticketCubiertoPorCanje(t)) {
      let lineasDetalle: Row[] = [];
      try {
        const ls = await consultar(ctx.db, "beta_ticket_lineas", { filtros: [{ col: "ticket_clave", op: "eq", val: claveTicket(t) }], limite: 60 });
        lineasDetalle = ((ls.rows || []) as Row[]).slice().sort((a, b0) => n(a.orden) - n(b0.orden)).map((l) => ({
          sku: s(l.sku), codigo: s(l.sku), producto: s(l.nombre), tipo: s(l.tipo), cantidad: n(l.cantidad) || 1, precio_unit: n(l.precio_unit),
          descuento: n(l.descuento_monto), subtotal: n(l.total_linea) ? Math.round((n(l.total_linea) / 1.15) * 100) / 100 : 0, total: n(l.total_linea),
        }));
      } catch { lineasDetalle = []; }
      const tk = { ...t, lineasDetalle } as Row;
      const ya = new Set(mias.map((x) => facturaNorm(x.factura)));
      posibles = cand.filter((x) => s(x.fecha).slice(0, 10) === f0 && !ya.has(facturaNorm(x.factura)) && !facturaExcluida(excl, facSeq(x.factura))
        && !clienteCoincide(tk, { cliente: s(x.cliente), ruc: s(x.cliente_ruc), email: s(x.cliente_email) })
        && skuCoincide(tk, { lineas: Array.isArray(x.lineas) ? x.lineas as Row[] : [] }));
    }
    if (!mias.length && !posibles.length) return preRows;
    const facs = [...mias, ...posibles].map((x) => facturaNorm(x.factura)).filter(Boolean) as string[];
    const tomadas = new Set<string>();
    try {
      const bs = await consultar(ctx.db, "beta_migo_borradores", { filtros: [{ col: "factura", op: "in", val: facs }], limite: 400 });
      for (const b of (bs.rows || []) as Row[]) if (s(b.ticket_clave) || n(b.ticket_id) || s(b.estado) === "vinculado") tomadas.add(facturaNorm(b.factura) || "");
    } catch { /* sin borradores */ }
    try {
      const ls = await consultar(ctx.db, "beta_cuadre_link", { filtros: [{ col: "factura", op: "in", val: facs }], limite: 400 });
      for (const L of (ls.rows || []) as Row[]) if (n(L.ticket_id) !== n(t.id)) tomadas.add(facturaNorm(L.factura) || "");
    } catch { /* sin vínculos */ }
    const pub = (x: Row, posible: boolean) => sinContacto({
      factura: facturaNorm(x.factura), fecha: s(x.fecha).slice(0, 10), cliente: s(x.cliente), total: money(n(x.total)),
      forma: s(x.forma || (Array.isArray(x.formas_pago) && x.formas_pago[0] ? (x.formas_pago[0] as Row).forma : "")),
      dias: diasEntre(f0, s(x.fecha).slice(0, 10)),
      hora: s(x.hora).slice(0, 5),
      corto: String(Number((/(\d+)$/.exec(facturaNorm(x.factura) || "") || ["", "0"])[1])),
      lineas: (Array.isArray(x.lineas) ? x.lineas as Row[] : []).map((l) => ({ sku: s(l.sku || l.codigo), nombre: s(l.producto || l.nombre), cantidad: n(l.cantidad) || 1, total: money(n(l.total)) })),
      ...(posible ? { posible: true, texto: "Posible factura: " + (/(\d+)$/.exec(facturaNorm(x.factura) || "") ? String(Number(/(\d+)$/.exec(facturaNorm(x.factura) || "")![1])) : s(x.factura)) + " de " + nombreBonito(s(x.cliente)) + " — ¿es de este ticket?" } : {}),
    });
    const lib = (L: Row[]) => L.filter((x) => !tomadas.has(facturaNorm(x.factura) || ""));
    const enPre = new Set(preRows.map((x) => s(x.factura)));
    return [
      ...preRows,
      ...lib(mias).filter((x) => !enPre.has(facturaNorm(x.factura) || "")).sort((a, b) => Math.abs(diasEntre(f0, s(a.fecha).slice(0, 10))) - Math.abs(diasEntre(f0, s(b.fecha).slice(0, 10)))).slice(0, 5).map((x) => pub(x, false)),
      ...lib(posibles).filter((x) => !enPre.has(facturaNorm(x.factura) || "")).slice(0, 3).map((x) => pub(x, true)),
    ];
  } catch { return []; }
}

async function preview(ctx: Ctx, ses: Ses, p: Row): Promise<Row> {
  const gate0 = esVisor(ses.rol) ? { error: "Esta cuenta solo puede consultar clientas y citas" } : null;
  if (gate0) return gate0;
  const loaded = await cargarTicket(ctx, s(p.clave || p.ticket_clave || p.ticket_id));
  if ("error" in loaded) return loaded;
  const { t, cab, link } = loaded;
  const no = await puedeLigar(ctx, ses, t);
  if (no) return no;
  const fac = facturaNorm(p.factura);
  if (!fac) return { error: "Escribe el número de factura (ej. 3007 o 001-001-000003007)" };
  // Con número de factura: no se bajan las tablas enteras de Migo / tickets / vínculos.
  let vivo: Row[] = [];
  let borradores: Row[] = [];
  const padFac = String(seqDe(fac) || "").padStart(9, "0");
  try {
    vivo = (await consultar(ctx.db, "beta_migo_facturas_vivo", { filtros: [{ col: "factura", op: "eq", val: fac }], limite: 4 })).rows;
    if (!vivo.length && seqDe(fac)) {
      vivo = (await consultar(ctx.db, "beta_migo_facturas_vivo", { filtros: [{ col: "seq", op: "eq", val: seqDe(fac) }], limite: 4 })).rows;
    }
    if (!vivo.length && padFac !== "000000000") {
      vivo = (await consultar(ctx.db, "beta_migo_facturas_vivo", { filtros: [{ op: "palabras", cols: ["factura"], val: [padFac] }], limite: 8 })).rows;
    }
  } catch { vivo = await todas(ctx, "beta_migo_facturas_vivo"); }
  try {
    borradores = (await consultar(ctx.db, "beta_migo_borradores", { filtros: [{ col: "factura", op: "eq", val: fac }], limite: 4 })).rows;
    if (!borradores.length && padFac !== "000000000") {
      borradores = (await consultar(ctx.db, "beta_migo_borradores", { filtros: [{ op: "palabras", cols: ["factura"], val: [padFac] }], limite: 8 })).rows;
    }
  } catch { borradores = await todas(ctx, "beta_migo_borradores"); }
  const hit = buscarFactura(vivo, borradores, fac);
  const src = hit.vivo || hit.borrador;
  if (!src) return await noEncontrada(ctx, vivo, fac);
  const cat = await catalogoMap(ctx);
  let links: Row[] = [];
  try {
    links = (await consultar(ctx.db, "beta_cuadre_link", { filtros: [{ col: "factura", op: "eq", val: fac }], limite: 40 })).rows;
  } catch { links = (await todas(ctx, "beta_cuadre_link")).filter((L) => facturaNorm(L.factura) === fac); }
  const idsLink = [...new Set(links.map((L) => n(L.ticket_id)).filter((x) => x > 0))];
  let tickets: Row[] = [];
  try {
    const deFac: { col: string; op: "eq" | "in"; val: string | number | (string | number)[] }[] = [{ col: "fac_7", op: "eq", val: fac }];
    if (idsLink.length) deFac.push({ col: "id", op: "in", val: idsLink });
    tickets = (await consultar(ctx.db, "tickets", { filtros: [{ op: "or", de: deFac }] })).rows;
    if (padFac !== "000000000") {
      const porFac7 = (await consultar(ctx.db, "tickets", { filtros: [{ op: "palabras", cols: ["fac_7"], val: [padFac] }], limite: 40 })).rows;
      for (const x of porFac7) if (!tickets.some((y) => n(y.id) === n(x.id))) tickets.push(x);
    }
  } catch { tickets = await todas(ctx, "tickets"); }
  if (!tickets.some((x) => n(x.id) === n(t.id))) tickets = tickets.concat([t]);
  const clavesTk = [...new Set(tickets.map((x) => claveTicket(x)).filter(Boolean))];
  let cabRows: Row[] = [];
  try {
    cabRows = clavesTk.length ? (await consultar(ctx.db, "beta_tickets", { filtros: [{ col: "clave", op: "in", val: clavesTk }], limite: clavesTk.length + 4 })).rows : [];
  } catch { cabRows = []; }
  // Cabeceras cuya factura vive solo en datos.factura (sin link todavía).
  try {
    const extra = (await consultar(ctx.db, "beta_tickets", { filtros: [{ col: "datos->>factura", op: "eq", val: fac }], limite: 40 })).rows;
    for (const c of extra) if (!cabRows.some((x) => s(x.clave) === s(c.clave))) cabRows.push(c);
    const extraClaves = extra.map((c) => s(c.clave)).filter((k) => k && !tickets.some((x) => claveTicket(x) === k));
    if (extraClaves.length) {
      const mas = (await consultar(ctx.db, "tickets", { filtros: [{ col: "so_num", op: "in", val: extraClaves }] })).rows;
      tickets = tickets.concat(mas);
    }
  } catch {
    // Sin filtro JSON: solo las cabeceras de ESTE ticket y de los ya ligados, nunca la tabla tickets entera.
    if (cab && !cabRows.some((c) => s(c.clave) === claveTicket(t))) cabRows.push(cab);
  }
  if (cab && !cabRows.some((c) => s(c.clave) === claveTicket(t))) cabRows.push(cab);
  const cabs = new Map(cabRows.map((c) => [s(c.clave), c]));
  const linkById = new Map(links.map((L) => [n(L.ticket_id), L]));
  if (link && n(link.ticket_id)) linkById.set(n(link.ticket_id), link);
  const totTk = totalTicket(t, cab, cat);
  const fechaTk = fechaTicket(t);
  const fechaFac = s(src.fecha).slice(0, 10);
  const totFac = money(n(src.total));
  const dias = (fechaTk && fechaFac) ? diasEntre(fechaTk, fechaFac) : 99;
  const nom = namesMatch(nombreTicket(t), src.cliente);
  const actual = facturaDe(t, cab, link);
  const ligados: Row[] = [];
  for (const other of tickets) {
    if (other.borrado_at) continue;
    const oc = cabs.get(claveTicket(other));
    const ol = linkById.get(n(other.id));
    const of = facturaDe(other, oc, ol);
    if (of !== fac) continue;
    ligados.push({
      clave: claveTicket(other),
      nombre: nombreTicket(other),
      fecha: fechaTicket(other),
      total: totalTicket(other, oc, cat),
      es_este: n(other.id) === n(t.id),
    });
  }
  const otros = ligados.filter((x) => !x.es_este);
  const suma = money(totTk + otros.reduce((a, x) => a + n(x.total), 0));
  const avisos: string[] = [];
  if (Math.abs(dias) > VENTANA_DIAS) avisos.push("La fecha está fuera de la ventana de ±" + VENTANA_DIAS + " días (ticket " + (fechaTk || "s/f") + ", factura " + (fechaFac || "s/f") + ")");
  if (nom < 2) avisos.push("El nombre de la factura (" + s(src.cliente) + ") no coincide del todo con la clienta del ticket (" + (nombreTicket(t) || "s/n") + ")");
  if (!cerca(totTk, totFac)) avisos.push("El monto del ticket ($" + totTk.toFixed(2) + ") no es igual al de la factura ($" + totFac.toFixed(2) + ")");
  if (otros.length && !cerca(suma, totFac)) avisos.push("La suma de este ticket y los ya asociados ($" + suma.toFixed(2) + ") no cuadra con la factura ($" + totFac.toFixed(2) + ")");
  if (otros.length && actual !== fac) avisos.unshift("Esta factura ya está en " + otros.map((x) => s(x.clave)).join(" + ") + ". Elige «Moverla a este ticket» (se quita del otro) o «Compartida entre los dos» (solo si de verdad cubre los dos)");
  if (otros.length && cerca(suma, totFac)) avisos.push("La suma de " + [...otros.map((x) => s(x.clave)), claveTicket(t)].join(" + ") + " cuadra con la factura (total $" + suma.toFixed(2) + ")");
  if (actual && actual !== fac) avisos.push("Este ticket hoy está asociado a " + actual + ". Si confirmas, se cambia por " + fac);
  if (actual === fac) avisos.push("Este ticket ya está asociado a " + fac);
  // TK2033: ticket de canje de paquete + factura con el mismo facial cobrado: el admin puede agregar la «Diferencia por mejora».
  let diferencia: Row | null = null;
  if (esAdmin(ses.rol) && actual !== fac) {
    const lin = (await todas(ctx, "beta_ticket_lineas")).filter((l) => s(l.ticket_clave) === claveTicket(t));
    const cj = await canjeDelTicket(ctx, t, claveTicket(t), lin);
    if (cj && !lin.some((l) => s(l.nombre) === NOMBRE_DIFERENCIA_MEJORA)) {
      diferencia = diferenciaPosible({ canjeSku: s(cj.sku), totalTicket: totTk, totalFactura: totFac, lineasFactura: lineasPub(hit.vivo?.lineas || hit.borrador?.lineas) });
    }
  }
  const coinciden = {
    clienta: nom >= 2,
    monto_ticket: cerca(totTk, totFac),
    monto_suma: cerca(suma, totFac),
    fecha: Math.abs(dias) <= VENTANA_DIAS,
    ya_ligada_aqui: actual === fac,
  };
  return sinContacto({
    ok: true,
    factura: fac,
    factura_fecha: fechaFac,
    factura_cliente: s(src.cliente),
    factura_total: totFac,
    factura_forma: s(src.forma || (Array.isArray(src.formas_pago) && src.formas_pago[0] ? (src.formas_pago[0] as Row).forma : "")),
    lineas: lineasPub(hit.vivo?.lineas || hit.borrador?.lineas),
    ticket: { clave: claveTicket(t), nombre: nombreTicket(t), fecha: fechaTk, total: totTk, factura_actual: actual || "" },
    ligados,
    suma,
    dias,
    ventana_dias: VENTANA_DIAS,
    coinciden,
    avisos,
    ya_ligada: actual === fac,
    puede_confirmar: actual !== fac,
    // DEV-83 (b): la factura ya está en otro ticket → hay que elegir «mover» (solo admin) o «compartir».
    ya_en: otros.map((x) => ({ clave: s(x.clave), nombre: s(x.nombre), total: n(x.total) })),
    requiere_modo: actual !== fac && otros.length > 0,
    puede_mover: esAdmin(ses.rol),
    ...(diferencia ? { diferencia } : {}),
  });
}

export function estadoLink(diff: number): LinkCuadre["estado"] {
  if (Math.abs(diff) <= TOL) return "cuadra";
  if (Math.abs(diff) <= 0.02) return "redondeo";
  return "diferencia";
}

export async function ligarFactura(ctx: Ctx, ses: Ses, p: Row): Promise<Row> { return await confirmar(ctx, ses, p); }
async function confirmar(ctx: Ctx, ses: Ses, p: Row): Promise<Row> {
  let prevw = await preview(ctx, ses, p);
  if (prevw.error) return prevw;
  if (prevw.ya_ligada) return { ok: true, ya_ligada: true, factura: prevw.factura, ticket_clave: (prevw.ticket as Row).clave, mensaje: "Este ticket ya está asociado a " + prevw.factura };
  if (!p.confirmar) return { error: "Confirma para asociar la factura" };
  // DEV-83 (b): factura que ya está en otro ticket: hay que elegir. «mover» la quita del otro (solo admin); «compartir» (varios tickets legítimos, p. ej. 2093/2094) la deja en los dos.
  let movidaDe: string[] = [];
  if (prevw.requiere_modo) {
    const ya = (prevw.ya_en as Row[]).map((x) => s(x.clave));
    const modo = s(p.modo);
    if (modo !== "mover" && modo !== "compartir") {
      return { error: "Esta factura ya está en " + ya.join(" + ") + ". Elige «Moverla a este ticket» o «Compartida entre los dos»", requiere_modo: true, ya_en: prevw.ya_en, puede_mover: prevw.puede_mover };
    }
    if (modo === "mover") {
      if (!esAdmin(ses.rol)) return { error: "Solo administración puede mover una factura de " + ya.join(" + ") + " a este ticket. Pide a administración, o usa «Compartida entre los dos» si de verdad cubre ambos", requiere_modo: true, ya_en: prevw.ya_en, puede_mover: false };
      const { quitarFactura } = await import("./tk_quitar_factura_api.ts");
      const claveEste = s((prevw.ticket as Row).clave);
      for (const c of ya) {
        const q = await quitarFactura(ctx, ses, { clave: c, factura: s(prevw.factura), confirmar: true, motivo: "Movida a " + claveEste });
        if (q.error) return { error: "No pude quitarla de " + c + ": " + s(q.error) };
        movidaDe.push(c);
      }
      prevw = await preview(ctx, ses, p);
      if (prevw.error) return prevw;
    }
  }
  let difAplicada: Row | null = null;
  if (p.aplicar_diferencia) {
    if (!esAdmin(ses.rol)) return { error: "Solo administración agrega la diferencia por mejora (el personal usa «Solicitar cambio»)" };
    const dif = prevw.diferencia as Row | undefined;
    if (!dif) return { error: "No hay una diferencia por mejora que agregar a este ticket con esa factura" };
    const { ticketPorClave } = await import("./tickets_beta_api.ts");
    const r0 = await ticketPorClave(ctx, s((prevw.ticket as Row).clave));
    if (!r0) return { error: "No encontré ese ticket" };
    const x = await aplicarDiferenciaMejora(ctx, ses, r0, { sku: s(dif.sku), monto: n(dif.monto), factura: s(prevw.factura) });
    if (x.error) return x;
    difAplicada = { monto: n(dif.monto) };
    prevw = await preview(ctx, ses, p);
    if (prevw.error) return prevw;
  }
  const loaded = await cargarTicket(ctx, s(p.clave || p.ticket_clave || p.ticket_id));
  if ("error" in loaded) return loaded;
  const { t, cab } = loaded;
  const fac = s(prevw.factura);
  const clave = claveTicket(t);
  const actor = actorOf(ses);
  const now = ctx.now.toISOString();
  const anterior = s((prevw.ticket as Row).factura_actual) || "";
  const totTk = n((prevw.ticket as Row).total);
  const totFac = n(prevw.factura_total);
  const suma = n(prevw.suma);
  const diff = money(suma - totFac);
  const dias = n(prevw.dias) || 0;
  const hist0 = Array.isArray(cab?.historial) ? [...(cab!.historial as Row[])] : [];
  hist0.push({
    fecha: now, accion: anterior ? "cambiar factura" : "asociar factura",
    detalle: (anterior ? anterior + " → " : "") + fac, actor, total: totTk,
  });
  const prevDatos = { ...((cab?.datos && typeof cab.datos === "object" ? cab.datos : {}) as Row) };
  const datos: Row = sinContacto({
    ...prevDatos,
    factura: fac,
    forma_pago: prevDatos.forma_pago || s(prevw.factura_forma) || prevDatos.forma_pago,
    factura_ligar: { por: actor, at: now, anterior: anterior || null, nueva: fac },
  });
  // DEV-83: asociarla a mano otra vez es una decisión explícita: se limpia la marca «Quitar factura» de esa factura.
  delete datos.pre_asociada; // DEV-83 (d): ya tiene factura elegida
  if (Array.isArray(datos.facturas_excluidas)) {
    const ex = (datos.facturas_excluidas as Row[]).filter((x) => facturaNorm(x && typeof x === "object" ? x.factura : x) !== fac);
    if (ex.length) datos.facturas_excluidas = ex; else delete datos.facturas_excluidas;
  }
  if (cab) {
    await ctx.db.write(actor, "beta_tickets", "update", { clave }, {
      datos, historial: hist0, updated_at: now, actualizado_por: actor,
    });
  } else {
    await ctx.db.write(actor, "beta_tickets", "insert", {}, {
      clave, sheet_row: t.sheet_row ?? null, datos, historial: hist0, actualizado_por: actor, updated_at: now,
    });
  }
  const row: LinkCuadre = {
    ticket_id: n(t.id), factura: fac, tipo: "manual", confianza: "alta",
    diferencia_monto: diff, diferencia_fecha: dias,
    estado: estadoLink(diff),
    motivo: "Asociado a mano por " + actor + (anterior ? " (antes " + anterior + ")" : ""),
    cliente_migo: s(prevw.factura_cliente), total_factura: totFac, total_tickets: suma,
  };
  const prevLink = (await todas(ctx, "beta_cuadre_link")).find((L) => n(L.ticket_id) === n(t.id));
  const packed: Row = { ...row, updated_at: now };
  if (prevLink) await ctx.db.write(actor, "beta_cuadre_link", "update", { ticket_id: n(t.id) }, packed);
  else await ctx.db.write(actor, "beta_cuadre_link", "insert", {}, packed);

  // DEV-83 (d): la factura elegida sale de las candidatas de los demás tickets «Pre-asociada».
  try { const { quitarDePreAsociadas } = await import("./tk_preasociada_api.ts"); await quitarDePreAsociadas(ctx, actor, fac, clave); } catch { /* opcional */ }
  // Si la factura anterior queda sin tickets, el cuadre reabre el borrador.
  // En producción corre en segundo plano (cuadreEnFondo); en tests sigue en línea.
  await cuadreEnFondo(ctx, actor);
  const detalle = clave + " · " + (anterior || "(sin factura)") + " → " + fac
    + " · " + s(prevw.factura_cliente) + " · $" + totFac.toFixed(2)
    + (n(prevw.suma) && !cerca(totTk, totFac) ? " · suma tickets $" + suma.toFixed(2) : "")
    + (movidaDe.length ? " · movida desde " + movidaDe.join(" + ") : "");
  try { await logAccion(ctx.db, actor, "ASOCIAR FACTURA", detalle); } catch { /* log opcional */ }
  return sinContacto({
    ok: true, ligado: true, factura: fac, ticket_clave: clave,
    anterior: anterior || null, avisos: prevw.avisos, coinciden: prevw.coinciden,
    ...(difAplicada ? { diferencia_aplicada: difAplicada } : {}),
    ...(movidaDe.length ? { movida_de: movidaDe } : {}),
    ...(p.modo === "compartir" && Array.isArray(prevw.ya_en) && (prevw.ya_en as Row[]).length ? { compartida_con: (prevw.ya_en as Row[]).map((x) => s(x.clave)) } : {}),
  });
}

extend("tk_factura_buscar", "any", async (p, ctx, ses) => preview(ctx, ses, p));
extend("tk_factura_ligar", "any", async (p, ctx, ses) => confirmar(ctx, ses, p));
