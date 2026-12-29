// TK2033 (Emilia 28/11, ticket de Ana Sofía Taco): un canje de paquete con diferencia nunca quedó guardado en la beta
// (sin beta_tickets, sin línea de canje, sin lugar para la diferencia ni para el voucher).
//  1) Alta de un canje sin cobro → se guarda ya la cabecera beta y la línea de canje $0 (aunque el total sea $0).
//  2) Al pasar la factura al ticket, la línea del MISMO facial del canje con monto parcial es la «Diferencia por mejora
//     de paquete» (servicio, comisión $0), no un segundo facial cobrado.
//  3) Un admin puede agregar esa diferencia desde la factura asociada (tk_factura_ligar → aplicar_diferencia).
import { n, round2, s, skuCode, type Row } from "./domain.ts";
import type { Ctx, Ses } from "./lib.ts";
import { NOMBRE_DIFERENCIA_MEJORA } from "./migo_lineas.ts";
import { esLineaCanje } from "./canje_linea.ts";

/** Alta de un canje $0: una sola línea facial en $0 con «Canje paquete». Con factura de un borrador las líneas vienen de la factura. */
export function debeGuardarCanjeBeta(p: Row, lineas: Row[]): boolean {
  if (s(p.vincular_borrador)) return false;
  if (n(p.estimado) > 0.004) return false;
  if (lineas.length !== 1) return false;
  const l = lineas[0];
  return s(l.tipo) === "facial" && !(n(l.precio_unit) > 0) && /canje paquete/i.test(s(l.nombre));
}

/** Guarda cabecera beta + línea de canje de un ticket recién creado. Nunca frena la creación del ticket. */
export async function persistirCanjeBeta(ctx: Ctx, ses: Ses, soNum: string, p: Row): Promise<Row | null> {
  try {
    if (!soNum) return null;
    const { formALineas } = await import("./ticket_edicion_api.ts");
    const lineas = formALineas(p) as unknown as Row[];
    if (!debeGuardarCanjeBeta(p, lineas)) return null;
    const { ticketPorClave, guardarTodo } = await import("./tickets_beta_api.ts");
    const r = await ticketPorClave(ctx, soNum);
    if (!r) return null;
    return await guardarTodo(ctx, ses, r, { lineas, _via: "alta de canje de paquete" });
  } catch { return null; }
}

/** Las líneas de la factura de un ticket con canje: la del mismo facial con monto parcial pasa a «Diferencia por mejora de paquete». */
export function aDiferenciaMejora(lineas: Row[], canje: Row | null): Row[] {
  const sku = canje ? skuCode(s(canje.sku)) : "";
  if (!sku) return lineas;
  let hecho = false;
  return lineas.map((l) => {
    if (hecho) return l;
    const tipo = s(l.tipo);
    const total = n(l.total_linea ?? l.total);
    const lista = n(l.cantidad || 1) * n(l.precio_unit);
    if (tipo && tipo !== "facial" && tipo !== "servicio") return l;
    if (skuCode(s(l.sku)) !== sku || !(total > 0.004) || !(total < lista - 0.01) || esLineaCanje(l)) return l;
    hecho = true;
    return {
      ...l, tipo: "servicio", nombre: NOMBRE_DIFERENCIA_MEJORA, cantidad: 1, precio_unit: round2(total),
      descuento_tipo: null, descuento_valor: 0, descuento_monto: 0, total_linea: round2(total), excluir_comision: false, estimado: false,
    };
  });
}

/** Lo que se agregaría al ticket: monto = factura − lo que ya suma el ticket, solo si el ticket es un canje y la factura trae ese facial. */
export function diferenciaPosible(opts: { canjeSku: string; totalTicket: number; totalFactura: number; lineasFactura: Row[] }): Row | null {
  const sku = skuCode(opts.canjeSku);
  const monto = round2(opts.totalFactura - opts.totalTicket);
  if (!sku || !(monto > 0.05)) return null;
  const hay = (opts.lineasFactura || []).some((l) => skuCode(s(l.sku || l.codigo)) === sku && n(l.total) > 0.004);
  if (!hay) return null;
  return { sku, nombre: NOMBRE_DIFERENCIA_MEJORA, monto };
}

/** La línea de canje del ticket: la guardada en la beta o, si aún no hay líneas, la que correspondería al uso de paquete de ese día. */
export async function canjeDelTicket(ctx: Ctx, r: Row, clave: string, lineasBeta?: Row[]): Promise<Row | null> {
  const act = lineasBeta || (await ctx.db.all("beta_ticket_lineas").catch(() => [] as Row[])).filter((l) => s(l.ticket_clave) === clave);
  const hit = act.find((l) => esLineaCanje(l));
  if (hit) return hit;
  if (act.length) return null;
  try {
    const { lineaCanjeFaltante } = await import("./canje_linea.ts");
    const { paquetesDe } = await import("./ventas.ts");
    const { normCedula, normNombre } = await import("./domain.ts");
    const paqs = await paquetesDe(ctx.db, normCedula(s(r.id_3 || r.cedula)), normNombre(s(r.nombre) + " " + s(r.apellido)));
    const cj = lineaCanjeFaltante(r, [], paqs);
    if (cj) {
      const { cargarCanjesDia, canjeYaEnOtroTicket } = await import("./canje_atribucion.ts");
      if (canjeYaEnOtroTicket(r, paqs, await cargarCanjesDia(ctx.db, [s(r.timestamp).replace(" ", "T").slice(0, 10)]))) return null;
    }
    return cj;
  } catch { return null; }
}

/** Agrega la «Diferencia por mejora» a un ticket de canje usando el mismo guardado de líneas del admin (snapshot y comisión incluidos). */
export async function aplicarDiferenciaMejora(ctx: Ctx, ses: Ses, r: Row, dif: { sku: string; monto: number; factura?: string }): Promise<Row> {
  const { guardarTodo } = await import("./tickets_beta_api.ts");
  const { claveDe } = await import("./ticket_beta.ts");
  const { leerSerie } = await import("./series.ts");
  const clave = claveDe(r, leerSerie(r, "so_num"));
  const act = (await ctx.db.all("beta_ticket_lineas").catch(() => [] as Row[])).filter((l) => s(l.ticket_clave) === clave).sort((a, b) => n(a.orden) - n(b.orden));
  let base: Row[] = act.map((l) => ({
    tipo: s(l.tipo), sku: s(l.sku), nombre: s(l.nombre), cantidad: n(l.cantidad), precio_unit: n(l.precio_unit),
    descuento_tipo: s(l.descuento_tipo) || null, descuento_valor: n(l.descuento_valor), excluir_comision: l.excluir_comision === true,
  }));
  if (base.some((l) => s(l.nombre) === NOMBRE_DIFERENCIA_MEJORA)) return { error: "El ticket ya tiene la diferencia por mejora" };
  if (!base.length) {
    const { lineaCanjeFaltante } = await import("./canje_linea.ts");
    const { paquetesDe } = await import("./ventas.ts");
    const { normCedula, normNombre } = await import("./domain.ts");
    const paqs = await paquetesDe(ctx.db, normCedula(s(r.id_3 || r.cedula)), normNombre(s(r.nombre) + " " + s(r.apellido)));
    const cj = lineaCanjeFaltante(r, [], paqs);
    if (cj) {
      const { cargarCanjesDia, canjeYaEnOtroTicket } = await import("./canje_atribucion.ts");
      if (canjeYaEnOtroTicket(r, paqs, await cargarCanjesDia(ctx.db, [s(r.timestamp).replace(" ", "T").slice(0, 10)]))) return { error: "Este ticket no usa una sesión de paquete" };
    }
    if (!cj) return { error: "Este ticket no usa una sesión de paquete" };
    base = [{ tipo: s(cj.tipo), sku: s(cj.sku), nombre: s(cj.nombre), cantidad: 1, precio_unit: 0, descuento_tipo: null, descuento_valor: 0, excluir_comision: false }];
  }
  const lineas = [...base, { tipo: "servicio", sku: skuCode(dif.sku), nombre: NOMBRE_DIFERENCIA_MEJORA, cantidad: 1, precio_unit: round2(dif.monto), descuento_tipo: null, descuento_valor: 0 }];
  return await guardarTodo(ctx, ses, r, { lineas, _via: "diferencia por mejora" + (dif.factura ? " (factura " + dif.factura + ")" : "") });
}
