// DEV-142 (Emilia 23/12/2026): dentro de la ficha de un paquete, «⋯» → «🎁 Convertir en gift card».
// Convierte N sesiones LIBRES de un paquete ya comprado (p. ej. PQ-0048 de Cristina Suárez) en UNA gift card:
//   · toma el siguiente código correlativo con la MISMA regla que «Siguiente código» (siguientesGift);
//   · la gift card nace vinculada al paquete (orig.pack = PQ-xxxx, notas «Conv. paquete PQ-xxxx→GC»), con el facial del
//     paquete y el valor ya pagado: NO crea ticket, NO suma ventas ni comisiones;
//   · marca esas N sesiones con la fecha de hoy (Ecuador), quién convirtió y «Gift Card, <código>» (el mismo texto que
//     usa la conversión desde el ticket, así la gift queda ligada al paquete y el código se ve en la sesión);
//   · deja la conversión en el historial del paquete y de la gift card.
// Sin migración: todo vive en gift_cards / beta_gift_ajustes / paquetes / beta_paquete_ajustes.
import { extend } from "./handlers.ts";
import type { Ctx, Ses } from "./lib.ts";
import { actorOf, logAccion, nextSheet } from "./lib.ts";
import { acceso, esAdmin, matrizDe } from "./permisos.ts";
import { codigoPaquete, ecuadorParts, n, s, USO_FIELDS, type Row } from "./domain.ts";
import { consultar } from "./query.ts";
import { textoUso, vistaPaquete } from "./paquetes_beta.ts";
import { extraerCodigosGc, normCod, siguientesGift, validoPorDefecto, vendidaGift } from "./gift_beta.ts";
import { datosGiftConvPaquete } from "./ventas.ts";

async function todas(ctx: Ctx, t: string): Promise<Row[]> { try { return await ctx.db.all(t); } catch { return []; } }
const viva = (r: Row) => !r.borrado_at;

async function filaPaq(ctx: Ctx, p: Row): Promise<Row | null> {
  if (n(p.id) > 0) return (await consultar(ctx.db, "paquetes", { filtros: [{ col: "id", op: "eq", val: n(p.id) }], limite: 1 })).rows[0] || null;
  const c = s(p.codigo).trim();
  if (!c) return null;
  return (await consultar(ctx.db, "paquetes", { filtros: [{ op: "or", de: [{ col: "beta_codigo", op: "eq", val: c }, { col: "codigo", op: "eq", val: c }] }], limite: 1 })).rows[0] || null;
}
async function ajustePaq(ctx: Ctx, id: unknown): Promise<Row | null> {
  try { return (await consultar(ctx.db, "beta_paquete_ajustes", { filtros: [{ col: "paquete_id", op: "eq", val: n(id) }] })).rows[0] || null; } catch { return null; }
}
async function permisoPaquetes(ctx: Ctx, ses: Ses): Promise<boolean> {
  return esAdmin(ses.rol) || acceso(ses.rol, "paquetes", await matrizDe(ctx.db)) !== "no";
}
async function permisoGift(ctx: Ctx, ses: Ses): Promise<boolean> {
  return esAdmin(ses.rol) || acceso(ses.rol, "gift_cards", await matrizDe(ctx.db)) !== "no";
}

/** Sesiones libres (sin marca ni texto) dentro del tamaño del paquete, en orden. */
function libresDe(v: Row): number[] {
  return ((v.sesiones as Row[]) || []).filter((x) => !x.usado).map((x) => n(x.slot));
}
const marcaGc = (codigo: string) => "Gift Card, " + codigo;

async function historialPaquete(ctx: Ctx, ses: Ses, r: Row, usos: Row, detalle: string): Promise<void> {
  const actor = actorOf(ses), now = ctx.now.toISOString();
  const aj = await ajustePaq(ctx, r.id);
  const hist = [...(aj && Array.isArray(aj.historial) ? aj.historial as Row[] : []), { fecha: now, actor: ses.name || actor, accion: "convertir a gift card", detalle }].slice(-100);
  const fila: Row = { sheet_row: r.sheet_row ?? null, usos, historial: hist, actualizado_por: actor, updated_at: now };
  if (aj) await ctx.db.write(actor, "beta_paquete_ajustes", "update", { paquete_id: n(r.id) }, fila);
  else await ctx.db.write(actor, "beta_paquete_ajustes", "insert", {}, { paquete_id: n(r.id), datos: {}, borrado: false, ...fila });
}

async function ajusteGift(ctx: Ctx, ses: Ses, g: Row, patch: Row, detalle: string): Promise<void> {
  const prev = (await consultar(ctx.db, "beta_gift_ajustes", { filtros: [{ col: "gift_id", op: "eq", val: Number(g.id) }] }).catch(() => ({ rows: [] as Row[] }))).rows[0];
  const hist = Array.isArray(prev?.historial) ? (prev!.historial as Row[]).slice(-60) : [];
  hist.push({ fecha: ecuadorParts(ctx.now).isoWall, actor: ses.name, accion: "CONV. PAQUETE", detalle });
  const row = { ...patch, codigo: s(g.codigo_gc).trim(), historial: hist, updated_at: ctx.now.toISOString() };
  if (prev) await ctx.db.write(actorOf(ses), "beta_gift_ajustes", "update", { gift_id: Number(g.id) }, row);
  else await ctx.db.write(actorOf(ses), "beta_gift_ajustes", "insert", {}, { gift_id: Number(g.id), ...row });
}

/** Filas vivas con este código (para detectar que otra persona tomó el mismo código a la vez). */
async function vivasConCodigo(ctx: Ctx, codigo: string): Promise<Row[]> {
  return (await todas(ctx, "gift_cards")).filter((r) => viva(r) && normCod(r.codigo_gc) === normCod(codigo));
}

extend("pq_a_gift", "any", async (p, ctx, ses) => {
  if (!(await permisoPaquetes(ctx, ses))) return { error: "No tienes permiso" };
  if (!(await permisoGift(ctx, ses))) return { error: "No tienes permiso para crear gift cards" };
  if (ses.prueba || (ctx.db as { prueba?: boolean }).prueba) return { error: "En simulación no se convierten sesiones en gift card" };
  const actor = actorOf(ses), ec = ecuadorParts(ctx.now);
  const quien = s(ses.name) || actor;

  let r = await filaPaq(ctx, p);
  if (!r || r.borrado_at) return { error: "Paquete no encontrado" };
  let aj = await ajustePaq(ctx, r.id);
  let v = vistaPaquete(r, aj);
  if (v.borrado) return { error: "El paquete está dado de baja" };
  if (v.anulado) return { error: "Este paquete está anulado" + (v.anuladoPor ? " (ticket " + v.anuladoPor + " cancelado)" : "") + ": no se pueden convertir sus sesiones" };
  const codPq = s(v.codigo) || codigoPaquete(r);

  const idem = s(p.idem).trim().slice(0, 80);
  const N = p.sesiones == null || s(p.sesiones) === "" ? 1 : Math.round(n(p.sesiones));

  // Reintento del mismo envío (doble toque / red): devuelve la gift card ya creada, sin crear otra.
  const yaHecha = async (): Promise<Row | null> => {
    if (!idem) return null;
    return (await todas(ctx, "gift_cards")).find((g) => viva(g) && g.orig && typeof g.orig === "object" && s((g.orig as Row).idem) === idem && s((g.orig as Row).pack_id) === String(r!.id)) || null;
  };
  const respuestaPrevia = async (g: Row): Promise<Row> => {
    const fresca = await filaPaq(ctx, { id: r!.id });
    const vf = vistaPaquete(fresca || r!, await ajustePaq(ctx, r!.id));
    return { ok: true, ya: true, id: g.id, codigo: s(g.codigo_gc).trim(), sesiones: [], pendientes: n(vf.pendientes), paquete: codPq };
  };
  const prev = await yaHecha();
  if (prev) return respuestaPrevia(prev);

  const pend = n(v.pendientes);
  if (pend <= 0) return { error: "Este paquete ya no tiene sesiones libres" };
  if (!(N >= 1 && N <= pend)) return { error: "Elige entre 1 y " + pend + " sesiones (quedan " + pend + " libres)" };

  const cats = await todas(ctx, "catalogo");
  const d = datosGiftConvPaquete({ ...r, beta_codigo: codPq, sku: s(v.sku) || r.sku, paquete: s(v.paquete) || r.paquete }, cats, "digital");
  const facial = s(d.facialNombre) || s(v.paquete).replace(/\s*\[.*\]\s*$/, "");
  const cli = (s(v.nombre) + " " + s(v.apellido)).trim();
  const para = s(p.para).trim().slice(0, 120), nota = s(p.nota).trim().slice(0, 300);
  const servicio = facial + (N > 1 ? " · " + N + " sesiones" : "");
  const precioTot = d.precio > 0 ? Math.round(d.precio * N * 100) / 100 : 0;
  const notas = [d.notas, N > 1 ? N + " sesiones" : "", "De: " + (cli || "—"), para ? "Para: " + para : "", nota].filter(Boolean).join(" · ");
  const valor = facial ? facial + (precioTot ? " $" + precioTot : "") + (N > 1 ? " (" + N + " sesiones)" : "") : d.valor;

  // 1) Siguiente código correlativo (misma regla que Gift Cards / ticket). Si otra persona lo toma a la vez, se reintenta.
  let gift: Row | null = null, codigo = "";
  const excluir: string[] = [];
  for (let intento = 0; intento < 6 && !gift; intento++) {
    const rows = await todas(ctx, "gift_cards");
    const sig = siguientesGift(rows.filter((x) => s(x.origin) !== "test"), String(ec.y).slice(-2), 1, {}, excluir)[0];
    if (!sig) return { error: "No se pudo calcular el siguiente código de gift card" };
    codigo = sig.codigo;
    const venta: Row = {
      dia: ec.d, mes: ec.m, ano: ec.y, nombre_comprador: s(v.nombre), apellido_comprador: s(v.apellido), cedula_comprador: s(v.cedula).split(".")[0],
      factura: "", sku: "SUNSU-35", valor, notas,
    };
    const origExtra: Row = { ...d.orig, pack: codPq, pack_id: String(r.id), conv_sesiones: N, conv_desde: "paquete", idem: idem || null, por: quien, ts: ec.isoWall };
    let escrita: Row | null = null, blancoAntes: Row | null = null;
    if (sig.id != null) {
      blancoAntes = rows.find((x) => String(x.id) === String(sig.id)) || null;
      if (!blancoAntes || vendidaGift(blancoAntes)) { excluir.push(codigo); continue; }
      const o0 = blancoAntes.orig && typeof blancoAntes.orig === "object" ? blancoAntes.orig as Row : {};
      escrita = await ctx.db.write(actor, "gift_cards", "update", { id: sig.id }, { ...venta, usado: false, orig: { ...o0, ...origExtra, codigo } });
    } else {
      const sheet_row = await nextSheet(ctx.db, "gift_cards");
      escrita = await ctx.db.write(actor, "gift_cards", "insert", {}, { sheet_row, codigo_gc: codigo, ...venta, usado: false, origin: "beta", orig: { codigo, beta: true, ...origExtra } });
    }
    if (!escrita) return { error: "No se pudo guardar la gift card" };
    // ¿Quedó duplicado el código o alguien pisó el blanco?
    const mismas = await vivasConCodigo(ctx, codigo);
    const mia = mismas.find((x) => String(x.id) === String(escrita!.id));
    const miaOk = !!mia && mia.orig && typeof mia.orig === "object" && s((mia.orig as Row).idem ?? "") === (idem || "") && s((mia.orig as Row).pack_id) === String(r.id) && s((mia.orig as Row).por) === quien;
    if (mismas.length === 1 && miaOk) { gift = mia!; break; }
    if (mismas.length > 1 && mia) {
      // Carrera: se queda la fila más antigua; si no es la nuestra, se deshace la nuestra y se toma el siguiente código.
      const orden = mismas.slice().sort((a, b) => n(a.id) - n(b.id));
      if (String(orden[0].id) === String(mia.id)) { gift = mia; break; }
      if (sig.id != null && blancoAntes) await ctx.db.write(actor, "gift_cards", "update", { id: sig.id }, blancoAntes);
      else await ctx.db.write(actor, "gift_cards", "update", { id: mia.id }, { borrado_at: ctx.now.toISOString(), borrado_por: "sistema · código tomado a la vez" });
    }
    excluir.push(codigo);
  }
  if (!gift) {
    const otra = await yaHecha();
    if (otra) return respuestaPrevia(otra);
    return { error: "Otra persona está creando gift cards en este momento. Vuelve a intentar." };
  }
  const deshacerGift = async () => {
    const o = gift!.orig && typeof gift!.orig === "object" ? gift!.orig as Row : {};
    if (s(gift!.origin) === "beta" && o.conv_desde === "paquete" && o.beta === true) await ctx.db.write(actor, "gift_cards", "update", { id: gift!.id }, { borrado_at: ctx.now.toISOString(), borrado_por: "sistema · conversión no completada" });
    else await ctx.db.write(actor, "gift_cards", "update", { id: gift!.id }, { dia: null, mes: null, ano: null, nombre_comprador: "", apellido_comprador: "", cedula_comprador: "", factura: "", valor: "", notas: "", orig: {} });
  };

  // 2) Marcar las siguientes N sesiones libres (releyendo el paquete justo antes de escribir).
  r = (await filaPaq(ctx, { id: r.id })) || r;
  aj = await ajustePaq(ctx, r.id);
  v = vistaPaquete(r, aj);
  const libres = libresDe(v);
  if (v.anulado || libres.length < N) {
    await deshacerGift();
    return { error: v.anulado ? "Este paquete está anulado" : "Ya no quedan " + N + " sesiones libres en este paquete (quedan " + libres.length + "). Vuelve a intentar." };
  }
  const slots = libres.slice(0, N);
  const patch: Row = {};
  const meta: Row = { ...(aj && aj.usos && typeof aj.usos === "object" ? aj.usos as Row : {}) };
  for (const slot of slots) {
    const [u, f] = USO_FIELDS[slot - 1];
    patch[u] = true;
    patch[f] = textoUso(ec.ymd, marcaGc(codigo), quien);
    meta[String(slot)] = { cosmetologa: quien, ticket: "GC " + codigo, por: quien, ts: ctx.now.toISOString(), gc: codigo, fecha: ec.ymd, texto: textoUso(ec.ymd, facial, quien) };
  }
  if (libres.length === N) patch.completo = true;
  await ctx.db.write(actor, "paquetes", "update", { id: r.id }, patch);

  // Verificación: si otra conversión simultánea pisó alguna de estas sesiones, se deshace la gift y se avisa.
  const desp = (await filaPaq(ctx, { id: r.id })) || r;
  const perdidas = slots.filter((slot) => !extraerCodigosGc(desp[USO_FIELDS[slot - 1][1]]).includes(normCod(codigo)));
  if (perdidas.length) {
    await deshacerGift();
    return { error: "Otra persona usó sesiones de este paquete al mismo tiempo. Revisa el paquete y vuelve a intentar." };
  }
  const rango = slots.length > 1 ? "sesiones " + slots.join(", ") : "sesión " + slots[0];
  await historialPaquete(ctx, ses, r, meta, rango + " → gift card " + codigo + (para ? " · para " + para : "") + (nota ? " · " + nota : ""));
  try {
    await ajusteGift(ctx, ses, gift, { para: para || null, de: cli || null, servicio, valido_hasta: validoPorDefecto(ec.ymd) || null }, codigo + " · desde " + codPq + " · " + rango + (para ? " · para " + para : ""));
  } catch { /* la gift ya existe; el ajuste es solo presentación */ }
  await logAccion(ctx.db, actor, "PAQUETE A GIFT CARD", codPq + " · " + rango + " → " + codigo);

  const fin = vistaPaquete(desp, { ...(aj || {}), usos: meta });
  return { ok: true, id: gift.id, codigo, sesiones: slots, pendientes: n(fin.pendientes), paquete: codPq, servicio };
});

/** Datos para el modal: sesiones libres y siguiente código (solo lectura). */
extend("pq_a_gift_info", "any", async (p, ctx, ses) => {
  if (!(await permisoPaquetes(ctx, ses))) return { error: "No tienes permiso" };
  const r = await filaPaq(ctx, p);
  if (!r || r.borrado_at) return { error: "Paquete no encontrado" };
  const v = vistaPaquete(r, await ajustePaq(ctx, r.id));
  const yy = String(ecuadorParts(ctx.now).y).slice(-2);
  const sig = siguientesGift((await todas(ctx, "gift_cards")).filter((x) => s(x.origin) !== "test"), yy, 1)[0];
  return { ok: true, pendientes: n(v.pendientes), libres: libresDe(v), anulado: !!v.anulado, siguiente: sig ? sig.codigo : "", puedeGift: await permisoGift(ctx, ses) };
});
