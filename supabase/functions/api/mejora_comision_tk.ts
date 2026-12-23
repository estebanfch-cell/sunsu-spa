// DEV-80 (rendimiento): comisión de la «Diferencia por mejora de paquete» de UN ticket, con la MISMA regla que
// Comisiones (cicloDe → mejorasTk), pero sin bajar todos los tickets, snapshots, costos ni recepción.
// La posición de la mejora en el tramo solo depende de los paquetes vendidos por esa cosmetóloga en el ciclo,
// así que basta con los tickets del ciclo (rango de fechas) + sus líneas beta.
import { consultar } from "./query.ts";
import {
  b, cicloFin, cicloInicio, comisionMejoraLinea, notaPaqueteComision, usaNivelesPaquete, pctTramoDe, esCancelado, esInterno, marcaDePersona, mejorasDePersona, comisionaPaquetes, n, s, toCosmMark, ymdUtc,
  type CosmMark, type Row, type TicketIn, esPagoDirectoMarca,
} from "./domain.ts";
import { leerSerie } from "./series.ts";
import { claveDe, overlayComision } from "./ticket_beta.ts";
import { factorComisionTicket } from "./fecha_atencion.ts";
import { cfgAplicada } from "./comision_cfg.ts";

export type MejoraTkInfo = { monto: number; pct: number; neto: number; nota: string };

const addD = (ymd: string, d: number) => { const t = new Date(ymd + "T12:00:00Z"); t.setUTCDate(t.getUTCDate() + d); return t.toISOString().slice(0, 10); };

/** Mismo armado que toIn() en handlers.ts (solo lo que usa mejorasDePersona / paquetesDeTicket). */
function toInLigero(r: Row): TicketIn {
  return {
    fecha: ymdUtc(r.timestamp), cosm: s(r.atendido_por), cedula: s(r.id_3), facial: s(r.facial_hecho),
    pack3: s(r.compra_pack_3), pack6: s(r.compra_pack_6), extras: s(r.servicios_adicionales),
    paquete: s(r.paquete), gift_card: s(r.gift_card), comp: s(r.comp), total: n(r.estimado),
    exclFacial: b(r.excluir_facial),
    exclPaquete: b(r.excluir_paquete),
    exclProducto: b(r.excluir_producto),
    exclExtras: b(r.excluir_extras),
    productos: [],
    ...(factorComisionTicket(r) < 1 ? { factor: factorComisionTicket(r) } : {}),
    ...(esPagoDirectoMarca(r) ? { pagoDirecto: true } : {}),
  } as TicketIn;
}

export async function mejoraComisionTicket(ctx: { db: unknown }, r: Row, clave: string): Promise<MejoraTkInfo | null> {
  const fecha = ymdUtc(r.timestamp);
  const ciclo = cicloInicio(fecha), fin = cicloFin(ciclo);
  if (usaNivelesPaquete(ciclo)) return null; // ciclos viejos por niveles: Comisiones no paga mejora proporcional
  const db = ctx.db as Parameters<typeof consultar>[0];
  // Tickets del ciclo (pocos cientos de KB frente a toda la tabla).
  const rows = (await consultar(db, "tickets", {
    filtros: [{ col: "timestamp", op: "gte", val: ciclo + "T00:00:00" }, { col: "timestamp", op: "lt", val: addD(fin, 1) + "T00:00:00" }],
  })).rows.filter((x) => x.timestamp && !esCancelado(x));
  const claves = rows.map((x) => claveDe(x, leerSerie(x, "so_num"))).filter(Boolean);
  const cabs: Row[] = [], lins: Row[] = [];
  for (let i = 0; i < claves.length; i += 150) {
    const lote = claves.slice(i, i + 150);
    const [c, l] = await Promise.all([
      consultar(db, "beta_tickets", { filtros: [{ col: "clave", op: "in", val: lote }] }).then((x) => x.rows).catch(() => [] as Row[]),
      consultar(db, "beta_ticket_lineas", { filtros: [{ col: "ticket_clave", op: "in", val: lote }] }).then((x) => x.rows).catch(() => [] as Row[]),
    ]);
    cabs.push(...c); lins.push(...l);
  }
  const C = new Map(cabs.map((c) => [s(c.clave), c]));
  const P = new Map<string, Row[]>();
  for (const l of lins) { const k = s(l.ticket_clave); P.set(k, [...(P.get(k) || []), l]); }
  const claveTk = (x: Row) => claveDe(x, leerSerie(x, "so_num"));
  const tks = rows.map((x) => {
    const k = claveTk(x);
    const cab = C.get(k);
    const t = overlayComision(toInLigero(x) as never, cab, P.get(k)) as TicketIn;
    if (t.pagoDirecto || esPagoDirectoMarca(x, { datos: cab?.datos && typeof cab.datos === "object" ? cab.datos as Row : undefined })) t.pagoDirecto = true;
    return t;
  });
  const clavePorTk = new Map<TicketIn, string>(tks.map((t, i) => [t, claveTk(rows[i])]));
  const aplicado = await cfgAplicada(db as never, ciclo);
  let marcas: CosmMark[] = [];
  try { marcas = ((await (db as { all: (t: string) => Promise<Row[]> }).all("cosmetologas")) as Row[]).map(toCosmMark); } catch { marcas = []; }
  const cosm = s(r.atendido_por);
  const mark = marcaDePersona(marcas, cosm);
  const cabActual = C.get(clave);
  if (esPagoDirectoMarca(r, { datos: cabActual?.datos && typeof cabActual.datos === "object" ? cabActual.datos as Row : undefined })) {
    return { monto: 0, pct: 0, neto: 0, nota: "Pago directo · $0" };
  }
  let out = null as MejoraTkInfo | null;
  for (const m of mejorasDePersona(tks, cosm, ciclo, fin)) {
    const k = clavePorTk.get(m.t);
    if (k !== clave) continue;
    const monto = comisionMejoraLinea(m, mark, ciclo, aplicado.tramos);
    const pct = pctTramoDe(m.pos, aplicado.tramos);
    const notaMj = comisionaPaquetes(mark, ciclo) ? notaPaqueteComision(pct, Math.round(((out?.neto || 0) + m.neto) * 100) / 100, ["mejora de paquete · solo la diferencia"]) : "No comisiona paquetes (recepción)";
    out = { monto: Math.round(((out?.monto || 0) + monto) * 100) / 100, pct, neto: Math.round(((out?.neto || 0) + m.neto) * 100) / 100, nota: notaMj };
  }
  return out;
}
