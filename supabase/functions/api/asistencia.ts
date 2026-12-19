// Asistencia propia. Sustituye las horas que antes venían de Jibble.
// La nómina sigue el mes calendario. Suplementarias +50% (tope 4 h/día y 12 h/semana),
// extraordinarias 00:00–06:00 +100%, sábado/domingo/feriado como descanso +100%.
// Un día sin marcas y sin fila en jibble_historial no recorta el sueldo: si nadie
// ha marcado en el mes, el rol paga el mes completo, igual que cuando Jibble no respondía.

import { ecuadorParts, n, pad, round2 } from "./domain.ts";

export type TipoMarca = "entrada" | "salida" | "almuerzo_inicio" | "almuerzo_fin";

export interface AsistenciaConfig {
  lat: number | null;
  lng: number | null;
  radio_m: number;
  hora_entrada: string;
  hora_salida: string;
  jornada_horas: number;
  gracia_min: number;
  cuenta_antes: boolean;
  lugar_nombre: string;
}

export const CONFIG_DEF: AsistenciaConfig = {
  lat: null, lng: null, radio_m: 20,
  hora_entrada: "09:00", hora_salida: "18:00", jornada_horas: 8, gracia_min: 10, cuenta_antes: false,
  lugar_nombre: "C.C. La Esquina",
};

export interface JornadaDia {
  trabaja: boolean;
  desde: string | null;
  hasta: string | null;
}

export interface MarcajeIn {
  id?: string;
  nombre: string;
  tipo: string;
  ts: string;
  anulado?: boolean;
}

export interface PermisoIn {
  tipo: string;
  estado: string;
  desde: string;
  hasta: string;
  horas: number;
}

export interface JibbleIn {
  fecha: string;
  payrollMin: number;
  suplMin: number;
  extrMin: number;
  descMin: number;
}

export interface DiaAsistencia {
  fecha: string;
  fuente: "marcaje" | "jibble" | "permiso" | "vacio";
  workedMin: number;
  ordinaryMin: number;
  suplMin: number;
  extrMin: number;
  descMin: number;
  atrasoMin: number;
  almuerzoMin: number;
  abierto: boolean;
  almuerzoPendiente: boolean;
  falta: boolean;
  diaContado: boolean;
  /** Alias de ley para la vista: no cambian el cálculo del rol (hrsSupl / hrsExtr / hrsDesc). */
  supl50Min: number;
  supl100Min: number;
  extraordinariasMin: number;
  extrFueraHorarioMin: number;
  esFeriado: boolean;
  esDescanso: boolean;
}

export interface NominaHoras {
  hayDatos: boolean;
  diasLaborados: number | null;
  hrsSupl: number;
  hrsExtr: number;
  hrsDesc: number;
  atrasoMin: number;
  faltas: number;
  suplExcesoMin: number;
  hrsTrabajadas: number;
  hrsOrdinarias: number;
  hrsAlmuerzo: number;
  diasJibble: number;
  diasPropios: number;
  dias: DiaAsistencia[];
}

export function distanciaMetros(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const r1 = lat1 * Math.PI / 180;
  const r2 = lat2 * Math.PI / 180;
  const dlat = (lat2 - lat1) * Math.PI / 180;
  const dlng = (lng2 - lng1) * Math.PI / 180;
  const a = Math.sin(dlat / 2) ** 2 + Math.cos(r1) * Math.cos(r2) * Math.sin(dlng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function instanteEcuador(ymd: string, hm: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const [hh, mm] = hm.split(":").map(Number);
  return new Date(Date.UTC(y, m - 1, d, hh + 5, mm || 0, 0)).toISOString();
}

export function hmToMin(hm: string): number {
  const [h, m] = hm.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

function ymdDe(v: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  if (v.includes("T")) {
    const d = new Date(v);
    if (!Number.isNaN(d.getTime())) return ecuadorParts(d).ymd;
  }
  if (/^\d{4}-\d{2}-\d{2}/.test(v)) return v.slice(0, 10);
  return "";
}

function aprobado(estado: string): boolean {
  return /aprob/i.test(estado);
}

function esVacacion(tipo: string): boolean {
  return /vacac/i.test(tipo);
}

function permisoEn(permisos: PermisoIn[], fecha: string, jornada: number): { full: boolean; horas: number } {
  let full = false;
  let horas = 0;
  for (const p of permisos) {
    if (!aprobado(p.estado)) continue;
    const a = ymdDe(p.desde);
    const b = ymdDe(p.hasta || p.desde);
    if (!a || fecha < a || fecha > (b || a)) continue;
    horas += n(p.horas);
    if (esVacacion(p.tipo) || n(p.horas) >= jornada || (b && b > a)) full = true;
  }
  if (horas >= jornada) full = true;
  return { full, horas };
}

function esFinDeSemana(fecha: string): boolean {
  const [y, m, d] = fecha.split("-").map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return dow === 0 || dow === 6;
}

export function esDescansoDia(fecha: string, feriados: Set<string>, jornada?: JornadaDia | null): boolean {
  if (feriados.has(fecha)) return true;
  if (jornada) return !jornada.trabaja;
  return esFinDeSemana(fecha);
}

function laboral(fecha: string, feriados: Set<string>, jornada?: JornadaDia | null): boolean {
  return !esDescansoDia(fecha, feriados, jornada);
}

interface ClaseMin { dentro: number; supl: number; extr: number; desc: number }

function clasificarIntervalo(inicio: string, fin: string, config: AsistenciaConfig, feriados: Set<string>, jornada?: JornadaDia | null, fechaDia?: string): ClaseMin {
  const out = { dentro: 0, supl: 0, extr: 0, desc: 0 };
  let t = new Date(inicio).getTime();
  const end = new Date(fin).getTime();
  if (!(end > t)) return out;
  const entrada = hmToMin((jornada && jornada.desde) || config.hora_entrada);
  const salida = hmToMin((jornada && jornada.hasta) || config.hora_salida);
  while (t < end) {
    const p = ecuadorParts(new Date(t));
    const hh = p.hh === 24 ? 0 : p.hh;
    const cur = hh * 60 + p.mm;
    const jHoy = !fechaDia || p.ymd === fechaDia ? jornada : undefined;
    // TK199 (Emilia t835u): feriado y descanso por separado, como el rol: una fecha de la tabla de feriados es
    // feriado (100 %, va en «extr») aunque caiga en día de descanso; el descanso del horario va en «desc».
    if (feriados.has(p.ymd)) out.extr++;
    else if (esDescansoDia(p.ymd, feriados, jHoy)) out.desc++;
    else if (hh < 6) out.extr++;
    else if (!config.cuenta_antes && cur < entrada) { /* llegada temprana no se paga */ }
    else if (cur >= entrada && cur < salida) out.dentro++;
    else out.supl++;
    t += 60000;
  }
  return out;
}

function sumarClase(a: ClaseMin, b: ClaseMin): ClaseMin {
  return { dentro: a.dentro + b.dentro, supl: a.supl + b.supl, extr: a.extr + b.extr, desc: a.desc + b.desc };
}

export function validarSecuencia(marcajes: MarcajeIn[], tipo: string): string | null {
  const vivos = marcajes.filter((m) => !m.anulado).slice().sort((a, b) => a.ts.localeCompare(b.ts));
  const lastEntrada = vivos.map((m) => m.tipo).lastIndexOf("entrada");
  const lastSalida = vivos.map((m) => m.tipo).lastIndexOf("salida");
  const abierto = lastEntrada > lastSalida;
  if (!abierto) return tipo === "entrada" ? null : "Primero marca la entrada.";
  if (tipo === "entrada") return "Ya tienes una entrada abierta. Marca la salida antes de otra entrada.";
  const despues = vivos.slice(lastEntrada + 1);
  const lunchIn = despues.some((m) => m.tipo === "almuerzo_inicio");
  const lunchOut = despues.some((m) => m.tipo === "almuerzo_fin");
  if (tipo === "almuerzo_inicio") return lunchIn ? "El almuerzo ya empezó." : null;
  if (tipo === "almuerzo_fin") {
    if (!lunchIn) return "Primero marca el inicio del almuerzo.";
    if (lunchOut) return "El almuerzo ya terminó.";
    return null;
  }
  // TK198 (Emilia): el almuerzo ya no se marca; la salida siempre se puede registrar.
  if (tipo === "salida") return null;
  return "Tipo de marca desconocido.";
}

export interface RelojHoy {
  accion: "entrada" | "salida";
  etiqueta: string;
  almuerzo: "inicio" | "fin" | null;
  abierto: boolean;
  transcurridoMin: number;
  recuerda: string;
}

/** Botón grande: entrada si no hay jornada abierta; si no, salida, con almuerzo al lado. */
export function estadoReloj(marcajes: MarcajeIn[], ahoraIso: string): RelojHoy {
  const vivos = marcajes.filter((m) => !m.anulado).slice().sort((a, b) => a.ts.localeCompare(b.ts));
  const lastEntrada = vivos.map((m) => m.tipo).lastIndexOf("entrada");
  const lastSalida = vivos.map((m) => m.tipo).lastIndexOf("salida");
  const abierto = lastEntrada > lastSalida;
  if (!abierto) {
    return { accion: "entrada", etiqueta: "Marcar entrada", almuerzo: null, abierto: false, transcurridoMin: 0, recuerda: "Recuerda marcar tu entrada." };
  }
  const entrada = vivos[lastEntrada];
  // TK198: sin botones de almuerzo; el reloj solo ofrece entrada y salida y no descuenta almuerzo.
  const almuerzo = null;
  const ms = new Date(ahoraIso).getTime() - new Date(entrada.ts).getTime();
  return {
    accion: "salida", etiqueta: "Marcar salida", almuerzo, abierto: true,
    transcurridoMin: Math.max(0, Math.round(ms / 60000)),
    recuerda: "Recuerda marcar tu salida.",
  };
}

export function evaluarUbicacion(config: AsistenciaConfig, lat: number | null, lng: number | null, accuracy: number | null): { ok: true; distancia: number | null } | { ok: false; error: string; distancia?: number } {
  const local = config.lugar_nombre || "C.C. La Esquina";
  if (config.lat == null || config.lng == null) return { ok: false, error: "Falta la ubicación del local. Un admin la guarda en Configuración general." };
  if (lat == null || lng == null || Number.isNaN(lat) || Number.isNaN(lng)) return { ok: false, error: "Activa la ubicación del teléfono. Sin eso no se puede marcar." };
  if (accuracy != null && accuracy > config.radio_m * 2) return { ok: false, error: "La ubicación es muy imprecisa. Acércate a una ventana o marca desde el local." };
  const distancia = distanciaMetros(lat, lng, config.lat, config.lng);
  if (distancia > config.radio_m) return { ok: false, error: `Estás a ${Math.round(distancia)} m de ${local}.`, distancia };
  return { ok: true, distancia };
}

function marcasDelDia(marcajes: MarcajeIn[], fecha: string): MarcajeIn[] {
  return marcajes.filter((m) => !m.anulado && ymdDe(m.ts) === fecha).sort((a, b) => a.ts.localeCompare(b.ts));
}

function aliases(d: DiaAsistencia): DiaAsistencia {
  return {
    ...d,
    supl50Min: d.suplMin,
    supl100Min: d.extrMin,
    extraordinariasMin: d.descMin,
    extrFueraHorarioMin: d.extrFueraHorarioMin || 0,
  };
}

/** Desde esta fecha la asistencia marcada en la app tiene prioridad sobre Jibble (TK166). */
export const APP_PRIORIDAD_DESDE = "2026-11-20";

export function calcularDia(fecha: string, marcajes: MarcajeIn[], config: AsistenciaConfig, feriados: string[], permisos: PermisoIn[], jibble?: JibbleIn | null, jornada?: JornadaDia | null, legadoAlmuerzo = false): DiaAsistencia {
  const fer = new Set(feriados);
  const perm = permisoEn(permisos, fecha, config.jornada_horas);
  const delDia = marcasDelDia(marcajes, fecha);
  const descanso = esDescansoDia(fecha, fer, jornada);
  const vacio: DiaAsistencia = {
    fecha, fuente: "vacio", workedMin: 0, ordinaryMin: 0, suplMin: 0, extrMin: 0, descMin: 0,
    atrasoMin: 0, almuerzoMin: 0, abierto: false, almuerzoPendiente: false, falta: false, diaContado: false,
    supl50Min: 0, supl100Min: 0, extraordinariasMin: 0, extrFueraHorarioMin: 0,
    esFeriado: fer.has(fecha), esDescanso: descanso,
  };
  const conJibble = !!(jibble && (jibble.payrollMin || jibble.suplMin || jibble.extrMin || jibble.descMin));
  // TK166 (Emilia t763u): desde el 20/11/2026 manda la marca de la app; Jibble queda de respaldo para los días
  // sin marcas. Antes de esa fecha, el día que tiene Jibble se queda con Jibble (fue lo que se pagó).
  if (!delDia.length || (conJibble && fecha < APP_PRIORIDAD_DESDE)) {
    if (jibble && conJibble) {
      return {
        ...vacio, fuente: "jibble", workedMin: jibble.payrollMin, ordinaryMin: jibble.payrollMin,
        // TK199: en un feriado, lo que Jibble guardó como descanso se muestra como feriado (mismo 100 %).
        suplMin: jibble.suplMin,
        extrMin: jibble.extrMin + (fer.has(fecha) ? jibble.descMin : 0),
        descMin: fer.has(fecha) ? 0 : jibble.descMin, diaContado: true,
      };
    }
    if (perm.full) return aliases({ ...vacio, fuente: "permiso", diaContado: true });
    if (laboral(fecha, fer, jornada)) return aliases({ ...vacio, falta: true });
    return aliases(vacio);
  }
  const entrada = delDia.find((m) => m.tipo === "entrada");
  const salida = [...delDia].reverse().find((m) => m.tipo === "salida" && entrada && m.ts > entrada.ts);
  const lunchIn = delDia.find((m) => m.tipo === "almuerzo_inicio" && entrada && m.ts > entrada.ts && (!salida || m.ts < salida.ts));
  const lunchOut = delDia.find((m) => m.tipo === "almuerzo_fin" && lunchIn && m.ts > lunchIn.ts && (!salida || m.ts <= salida.ts));
  const pEnt = entrada ? ecuadorParts(new Date(entrada.ts)) : null;
  const horaEnt = (jornada && jornada.desde) || config.hora_entrada;
  const atraso = !entrada || !pEnt || !laboral(fecha, fer, jornada) || perm.full ? 0 : Math.max(0, (pEnt.hh === 24 ? 0 : pEnt.hh) * 60 + pEnt.mm - hmToMin(horaEnt) - config.gracia_min);
  if (!entrada || !salida) {
    return aliases({ ...vacio, fuente: "marcaje", atrasoMin: atraso, abierto: !!entrada && !salida, diaContado: !!entrada, falta: false });
  }
  // TK198 (Emilia t830u): las horas extra se cuentan SOLO fuera del horario asignado (antes de la entrada o
  // después de la salida del horario), nunca por pasar de 8 h. El almuerzo va dentro del horario y no se marca:
  // las marcas de almuerzo (si quedaron) no cambian el cálculo.
  // legadoAlmuerzo: solo la comparación histórica de Jibble (TK170) conserva la regla vieja de pausas.
  const tramos: [string, string][] = legadoAlmuerzo && lunchIn && lunchOut
    ? [[entrada.ts, lunchIn.ts], [lunchOut.ts, salida.ts]]
    : [[entrada.ts, salida.ts]];
  let clase = { dentro: 0, supl: 0, extr: 0, desc: 0 };
  for (const [a, b] of tramos) clase = sumarClase(clase, clasificarIntervalo(a, b, config, fer, jornada, fecha));
  const tope = Math.round(config.jornada_horas * 60);
  const ordinaryMin = Math.min(clase.dentro, tope);
  const suplMin = clase.supl + (legadoAlmuerzo ? Math.max(0, clase.dentro - tope) : 0);
  const workedMin = ordinaryMin + suplMin + clase.extr + clase.desc;
  const almuerzoMin = lunchIn && lunchOut ? Math.max(0, Math.round((new Date(lunchOut.ts).getTime() - new Date(lunchIn.ts).getTime()) / 60000)) : 0;
  const extrFueraHorarioMin = descanso ? Math.max(0, workedMin - tope) : 0;
  return aliases({
    fecha, fuente: "marcaje", workedMin, ordinaryMin, suplMin, extrMin: clase.extr, descMin: clase.desc,
    atrasoMin: atraso, almuerzoMin, abierto: false, almuerzoPendiente: false, falta: false, diaContado: true,
    supl50Min: 0, supl100Min: 0, extraordinariasMin: 0, extrFueraHorarioMin,
    esFeriado: fer.has(fecha), esDescanso: descanso,
  });
}

function cadaFecha(desde: string, hasta: string): string[] {
  const out: string[] = [];
  const [y, m, d] = desde.split("-").map(Number);
  const cur = new Date(Date.UTC(y, m - 1, d));
  const end = hasta;
  while (true) {
    const ymd = `${cur.getUTCFullYear()}-${pad(cur.getUTCMonth() + 1)}-${pad(cur.getUTCDate())}`;
    if (ymd > end) break;
    out.push(ymd);
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return out;
}

function lunesDe(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dow = dt.getUTCDay();
  dt.setUTCDate(dt.getUTCDate() + (dow === 0 ? -6 : 1 - dow));
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

export function calcularNomina(opts: {
  anio: number; mes: number;
  desde?: string; hasta?: string;
  marcajes: MarcajeIn[];
  jibble: JibbleIn[];
  permisos: PermisoIn[];
  config: AsistenciaConfig;
  feriados: string[];
  hoy?: string;
  jornadaDe?: (fecha: string) => JornadaDia | null;
}): NominaHoras {
  const last = new Date(Date.UTC(opts.anio, opts.mes, 0)).getUTCDate();
  const desde = opts.desde || `${opts.anio}-${pad(opts.mes)}-01`;
  const hasta = opts.hasta || `${opts.anio}-${pad(opts.mes)}-${pad(last)}`;
  const dias = cadaFecha(desde, hasta);
  const jibblePorFecha = new Map(opts.jibble.map((j) => [j.fecha, j]));
  const crudos = dias.map((f) => calcularDia(f, opts.marcajes, opts.config, opts.feriados, opts.permisos, jibblePorFecha.get(f) || null, opts.jornadaDe ? opts.jornadaDe(f) : null));
  const primera = crudos.find((d) => d.fuente !== "vacio" && (d.diaContado || d.abierto || d.fuente === "permiso"));
  if (!primera) {
    return {
      hayDatos: false, diasLaborados: null, hrsSupl: 0, hrsExtr: 0, hrsDesc: 0, atrasoMin: 0, faltas: 0, suplExcesoMin: 0,
      hrsTrabajadas: 0, hrsOrdinarias: 0, hrsAlmuerzo: 0, diasJibble: 0, diasPropios: 0, dias: crudos,
    };
  }
  let suplPag = 0;
  let extr = 0;
  let desc = 0;
  let atraso = 0;
  let faltas = 0;
  let exceso = 0;
  let ordin = 0;
  let almuerzo = 0;
  let dJ = 0;
  let dP = 0;
  let semana = "";
  let usadoSemana = 0;
  const ajustados: DiaAsistencia[] = [];
  for (const d of crudos) {
    if (d.fecha < primera.fecha) { ajustados.push(d); continue; }
    const lunes = lunesDe(d.fecha);
    if (lunes !== semana) { semana = lunes; usadoSemana = 0; }
    const cupo = Math.min(d.suplMin, 4 * 60, Math.max(0, 12 * 60 - usadoSemana));
    const sobra = d.suplMin - cupo;
    usadoSemana += cupo;
    suplPag += cupo;
    exceso += sobra;
    extr += d.extrMin;
    desc += d.descMin;
    ordin += d.ordinaryMin;
    almuerzo += d.almuerzoMin;
    if (d.fuente === "jibble") dJ++;
    if (d.fuente === "marcaje" && d.diaContado) dP++;
    atraso += d.atrasoMin;
    const falta = d.falta && (!opts.hoy || d.fecha <= opts.hoy);
    if (falta) faltas++;
    ajustados.push({ ...d, suplMin: cupo, falta });
  }
  const diasPeriodo = dias.length;
  return {
    hayDatos: true,
    diasLaborados: diasPeriodo - faltas,
    diasPeriodo,
    hrsSupl: round2(suplPag / 60),
    hrsExtr: round2(extr / 60),
    hrsDesc: round2(desc / 60),
    atrasoMin: atraso,
    faltas,
    suplExcesoMin: exceso,
    hrsTrabajadas: round2((ordin + suplPag + extr + desc) / 60),
    hrsOrdinarias: round2(ordin / 60),
    hrsAlmuerzo: round2(almuerzo / 60),
    diasJibble: dJ,
    diasPropios: dP,
    dias: ajustados,
  };
}

/** Faltas del rol: solo días de trabajo del horario de esa persona, hasta el último día con datos.
 *  Un día con ticket y sin marca es marcaje faltante, no una falta. */
export function faltasDeRol(dias: DiaAsistencia[], opts: {
  trabaja: (fecha: string) => boolean;
  feriados: string[];
  permisos: PermisoIn[];
  corte: string;
  conTicket?: (fecha: string) => boolean;
}): { faltas: number; marcajesFaltantes: string[] } {
  const fer = new Set(opts.feriados);
  const primera = dias.find((d) => d.fuente !== "vacio" && (d.diaContado || d.abierto || d.fuente === "permiso" || d.fuente === "jibble"));
  if (!primera || !opts.corte) return { faltas: 0, marcajesFaltantes: [] };
  let nF = 0;
  const marcajesFaltantes: string[] = [];
  for (const d of dias) {
    if (d.fecha < primera.fecha || d.fecha > opts.corte) continue;
    if (d.fuente === "jibble" || d.fuente === "marcaje" || d.fuente === "permiso" || d.diaContado || d.abierto) continue;
    if (fer.has(d.fecha) || permisoCubre(opts.permisos, d.fecha)) continue;
    if (!opts.trabaja(d.fecha)) continue;
    if (opts.conTicket && opts.conTicket(d.fecha)) marcajesFaltantes.push(d.fecha);
    else nF++;
  }
  return { faltas: nF, marcajesFaltantes };
}

function permisoCubre(permisos: PermisoIn[], fecha: string): boolean {
  return permisos.some((p) => {
    if (!aprobado(p.estado)) return false;
    const a = ymdDe(p.desde);
    const b = ymdDe(p.hasta || p.desde);
    return !!a && fecha >= a && fecha <= (b || a);
  });
}

export function configDesde(row: Record<string, unknown> | undefined): AsistenciaConfig {
  if (!row) return { ...CONFIG_DEF };
  return {
    lat: row.lat == null || row.lat === "" ? null : n(row.lat),
    lng: row.lng == null || row.lng === "" ? null : n(row.lng),
    radio_m: n(row.radio_m) || CONFIG_DEF.radio_m,
    hora_entrada: String(row.hora_entrada || CONFIG_DEF.hora_entrada),
    hora_salida: String(row.hora_salida || CONFIG_DEF.hora_salida),
    jornada_horas: n(row.jornada_horas) || CONFIG_DEF.jornada_horas,
    gracia_min: row.gracia_min == null ? CONFIG_DEF.gracia_min : n(row.gracia_min),
    cuenta_antes: row.cuenta_antes === true,
    lugar_nombre: String(row.lugar_nombre || CONFIG_DEF.lugar_nombre),
  };
}

// ---- Vacaciones (Código del Trabajo art. 69 y 71) ----
// 15 días por año completo; desde el 6.º año, +1 día por año (máximo 15 adicionales).
// Se pagan con la veinticuatroava parte de lo ganado en el año: sueldo/24 por mes, sueldo/2 por año.
// Regla Sunsu: no se toman ni se pagan antes del primer año completo.

export interface SaldoVacaciones {
  fechaIngreso: string | null;
  aniosCompletos: number;
  habilitada: boolean;
  diasGanados: number;
  diasTomados: number;
  diasPendientes: number;
  diasDisponibles: number;
  provisionMensual: number;
  valorDia: number;
  valorDisponible: number;
  proximoAniversario: string | null;
}

function diasEntre(desde: string, hasta: string): number {
  const a = ymdDe(desde); const b = ymdDe(hasta || desde) || a;
  if (!a) return 0;
  return Math.max(1, cadaFecha(a, b < a ? a : b).length);
}

export function aniosCompletos(ingreso: string, hoy: string): number {
  const [y1, m1, d1] = ingreso.split("-").map(Number);
  const [y2, m2, d2] = hoy.split("-").map(Number);
  let a = y2 - y1;
  if (m2 < m1 || (m2 === m1 && d2 < d1)) a--;
  return Math.max(0, a);
}

export function diasDeVacacion(p: { desde: string; hasta: string }): number {
  return diasEntre(p.desde, p.hasta);
}

export function saldoVacaciones(opts: { fechaIngreso: string | null; hoy: string; sueldo: number; permisos: PermisoIn[] }): SaldoVacaciones {
  const ingreso = opts.fechaIngreso ? ymdDe(opts.fechaIngreso) : "";
  const sueldo = n(opts.sueldo);
  const anios = ingreso ? aniosCompletos(ingreso, opts.hoy) : 0;
  let ganados = 0;
  for (let k = 1; k <= anios; k++) ganados += 15 + Math.min(15, Math.max(0, k - 5));
  const vac = opts.permisos.filter((p) => esVacacion(p.tipo));
  const tomados = vac.filter((p) => aprobado(p.estado)).reduce((s2, p) => s2 + diasEntre(p.desde, p.hasta), 0);
  const pendientes = vac.filter((p) => /pend/i.test(p.estado)).reduce((s2, p) => s2 + diasEntre(p.desde, p.hasta), 0);
  const disp = Math.max(0, ganados - tomados);
  let prox: string | null = null;
  if (ingreso) {
    const [y, m, d] = ingreso.split("-").map(Number);
    prox = `${y + anios + 1}-${pad(m)}-${pad(d)}`;
  }
  const valorDia = round2(sueldo / 30);
  return {
    fechaIngreso: ingreso || null, aniosCompletos: anios, habilitada: anios >= 1,
    diasGanados: ganados, diasTomados: tomados, diasPendientes: pendientes, diasDisponibles: disp,
    provisionMensual: round2(sueldo / 24), valorDia, valorDisponible: round2(valorDia * disp),
    proximoAniversario: prox,
  };
}

/** null si se puede pedir; si no, el motivo. */
export function validarSolicitudVacacion(saldo: SaldoVacaciones, dias: number): string | null {
  if (!saldo.fechaIngreso) return "Falta tu fecha de ingreso en RR.HH. Pídele a un admin que la cargue.";
  if (!saldo.habilitada) return `Las vacaciones se toman después del primer año completo (desde ${saldo.proximoAniversario}).`;
  const libre = saldo.diasDisponibles - saldo.diasPendientes;
  if (dias > libre) return `Pides ${dias} días y te quedan ${Math.max(0, libre)} disponibles.`;
  return null;
}

/** Hora (America/Guayaquil) a partir de la cual se cierra sola una salida olvidada. Nadie se queda más tarde. */
export const CIERRE_AUTO_HORA = "21:00";

/** Entradas sin una salida posterior, en orden. Si alguien marcó al día siguiente sin cerrar el anterior, quedan las dos. */
export function turnosSinSalida<T extends { tipo: string; ts: string; anulado?: boolean }>(filas: T[]): { entrada: T; ymd: string }[] {
  const vivos = filas.filter((r) => r.anulado !== true).slice().sort((a, b) => String(a.ts).localeCompare(String(b.ts)));
  const abiertos: { entrada: T; ymd: string }[] = [];
  let abierto: T | null = null;
  for (const r of vivos) {
    const t = String(r.tipo);
    if (t === "entrada") {
      if (abierto) {
        // DEV-100 (bug real, 12/12/2026): un doble toque guarda 2–4 «entrada» en el mismo segundo. Antes la primera quedaba
        // como turno abierto PARA SIEMPRE y la salida automática se volvía a insertar en cada corrida (8 150 salidas repetidas
        // desde el 03/12). Otra entrada el mismo día a ≤ 10 min de la abierta es la misma entrada.
        const dif = Math.abs(new Date(r.ts).getTime() - new Date(abierto.ts).getTime());
        if (dif <= 10 * 60000 && ecuadorParts(new Date(r.ts)).ymd === ecuadorParts(new Date(abierto.ts)).ymd) continue;
        abiertos.push({ entrada: abierto, ymd: ecuadorParts(new Date(abierto.ts)).ymd });
      }
      abierto = r;
    } else if (t === "salida" && abierto && String(r.ts) >= String(abierto.ts)) {
      abierto = null;
    }
  }
  if (abierto) abiertos.push({ entrada: abierto, ymd: ecuadorParts(new Date(abierto.ts)).ymd });
  return abiertos;
}

/**
 * Se aplica después de las 21:00 America/Guayaquil del día de la entrada, o en cuanto corre
 * (cron o la siguiente marca) si la entrada es de un día anterior.
 * La salida registrada es la hora de fin del horario de ese día, nunca más tarde de las 21:00.
 * Si no hay horario se usa `horaSalida` (p. ej. la de asistencia_config, 18:00).
 * Nunca genera una salida en el futuro ni al día siguiente: si la entrada fue después
 * del horario, se cierra a las 21:00 del mismo día (o a la hora de entrada si ya eran las 21:00).
 */
export function debeCerrarAutomaticamente(opts: {
  entradaTs: string;
  horaSalida: string;
  ahoraIso: string;
  /** Ignorado: el cierre ya no espera 2 h después del fin del horario, sino las 21:00. */
  graciaHoras?: number;
}): { aplicar: boolean; tsSalida: string; ymd: string } {
  const ymd = ecuadorParts(new Date(opts.entradaTs)).ymd;
  let hora = opts.horaSalida || "18:00";
  if (hmToMin(hora) > hmToMin(CIERRE_AUTO_HORA)) hora = CIERRE_AUTO_HORA;
  let tsSalida = instanteEcuador(ymd, hora);
  const entradaMs = new Date(opts.entradaTs).getTime();
  const ahoraMs = new Date(opts.ahoraIso).getTime();
  // Entrada tarde (después de la hora de salida): no empujar la salida al día siguiente.
  if (new Date(tsSalida).getTime() <= entradaMs) {
    const tope = instanteEcuador(ymd, CIERRE_AUTO_HORA);
    tsSalida = new Date(tope).getTime() > entradaMs ? tope : opts.entradaTs;
  }
  const ahora = ecuadorParts(new Date(opts.ahoraIso));
  const horaYaPaso = ahora.ymd > ymd || (ahora.ymd === ymd && ahora.hh >= 21);
  const salidaMs = new Date(tsSalida).getTime();
  const aplicar = horaYaPaso && Number.isFinite(salidaMs) && Number.isFinite(ahoraMs)
    && salidaMs <= ahoraMs && salidaMs >= entradaMs;
  return { aplicar, tsSalida, ymd };
}

/** Ventana para tratar dos marcas iguales (misma persona y tipo) como un reintento o un doble toque. */
export const VENTANA_MARCA_DUP_MS = 60_000;

export function marcaDuplicadaReciente<T extends { tipo: string; ts: string; anulado?: boolean }>(
  marcajes: T[], tipo: string, ahoraIso: string, ventanaMs = VENTANA_MARCA_DUP_MS,
): T | null {
  const ahora = new Date(ahoraIso).getTime();
  if (!Number.isFinite(ahora)) return null;
  const vivos = marcajes.filter((m) => m.anulado !== true && String(m.tipo) === tipo);
  let hit: T | null = null;
  for (const m of vivos) {
    const t = new Date(m.ts).getTime();
    if (!Number.isFinite(t) || Math.abs(ahora - t) > ventanaMs) continue;
    if (!hit || t < new Date(hit.ts).getTime()) hit = m;
  }
  return hit;
}
