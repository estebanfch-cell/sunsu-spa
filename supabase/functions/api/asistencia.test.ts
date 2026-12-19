import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MemoryDb } from "./db.ts";
import { rolCalcular } from "./domain.ts";
import { handle } from "./handlers.ts";
import { lecturaEnVista } from "./permisos.ts";
import "./handlers_extra.ts";
import "./erp_api.ts";
import "./asistencia_api.ts";
import {
  saldoVacaciones, validarSolicitudVacacion,
  CONFIG_DEF, calcularDia, calcularNomina, distanciaMetros, estadoReloj, evaluarUbicacion, instanteEcuador, validarSecuencia,
  debeCerrarAutomaticamente, turnosSinSalida, marcaDuplicadaReciente,
  type MarcajeIn,
} from "./asistencia.ts";

const cfg = { ...CONFIG_DEF };
const feriados: string[] = [];

function marca(tipo: MarcajeIn["tipo"], ymd: string, hm: string): MarcajeIn {
  return { nombre: "Andrea", tipo, ts: instanteEcuador(ymd, hm) };
}

describe("asistencia", () => {
  it("el reloj pide entrada, luego salida, y el almuerzo no cuenta en el tiempo", () => {
    const vacio = estadoReloj([], "2026-10-21T15:00:00Z");
    assert.equal(vacio.accion, "entrada");
    assert.equal(vacio.almuerzo, null);
    assert.match(vacio.recuerda, /entrada/);
    const abierto = estadoReloj([marca("entrada", "2026-10-21", "09:00")], "2026-10-21T15:30:00Z");
    assert.equal(abierto.accion, "salida");
    assert.equal(abierto.almuerzo, null);
    assert.equal(abierto.transcurridoMin, 90);
    const lunch = estadoReloj([
      marca("entrada", "2026-10-21", "09:00"),
      marca("almuerzo_inicio", "2026-10-21", "13:00"),
    ], "2026-10-21T18:00:00Z");
    assert.equal(lunch.almuerzo, null);
    assert.equal(lunch.transcurridoMin, 240);
    const cerrado = estadoReloj([
      marca("entrada", "2026-10-21", "09:00"),
      marca("almuerzo_inicio", "2026-10-21", "13:00"),
      marca("almuerzo_fin", "2026-10-21", "14:00"),
    ], "2026-10-21T19:00:00Z");
    assert.equal(cerrado.almuerzo, null);
    assert.equal(validarSecuencia([
      marca("entrada", "2026-10-21", "09:00"),
      marca("almuerzo_inicio", "2026-10-21", "13:00"),
      marca("almuerzo_fin", "2026-10-21", "14:00"),
    ], "salida"), null);
    // TK198: la salida siempre se puede marcar, aunque haya quedado un almuerzo abierto.
    assert.equal(validarSecuencia([
      marca("entrada", "2026-10-21", "09:00"),
      marca("almuerzo_inicio", "2026-10-21", "13:00"),
    ], "salida"), null);
  });

  it("mide el radio del spa", () => {
    const spa = { lat: -0.18, lng: -78.47 };
    const cerca = distanciaMetros(spa.lat, spa.lng, spa.lat + 0.0009, spa.lng);
    const lejos = distanciaMetros(spa.lat, spa.lng, spa.lat + 0.002, spa.lng);
    assert.ok(cerca < 150 && cerca > 80);
    assert.ok(lejos > 200);
    const on = { ...cfg, lat: spa.lat, lng: spa.lng, radio_m: 150 };
    assert.equal(evaluarUbicacion(on, spa.lat + 0.0009, spa.lng, 20).ok, true);
    const no = evaluarUbicacion(on, spa.lat + 0.002, spa.lng, 20);
    assert.equal(no.ok, false);
    assert.equal(evaluarUbicacion({ ...on, lat: null }, spa.lat, spa.lng, 10).ok, false);
    assert.equal(evaluarUbicacion(on, null, null, null).ok, false);
    assert.equal(evaluarUbicacion(on, spa.lat, spa.lng, 400).ok, false);
  });

  it("TK198: un día de 9 a 18 es jornada con o sin marca de almuerzo; extra solo fuera del horario", () => {
    const con = calcularDia("2026-10-21", [
      marca("entrada", "2026-10-21", "09:00"),
      marca("almuerzo_inicio", "2026-10-21", "13:00"),
      marca("almuerzo_fin", "2026-10-21", "14:00"),
      marca("salida", "2026-10-21", "18:00"),
    ], cfg, feriados, []);
    assert.equal(con.ordinaryMin, 480);
    assert.equal(con.suplMin, 0);
    assert.equal(con.atrasoMin, 0);
    assert.equal(con.almuerzoPendiente, false);
    const sin = calcularDia("2026-10-21", [
      marca("entrada", "2026-10-21", "09:00"),
      marca("salida", "2026-10-21", "18:00"),
    ], cfg, feriados, []);
    assert.equal(sin.ordinaryMin, 480);
    assert.equal(sin.suplMin, 0);
    assert.equal(sin.almuerzoPendiente, false);
    const tarde = calcularDia("2026-10-21", [marca("entrada", "2026-10-21", "08:30"), marca("salida", "2026-10-21", "18:40")], cfg, feriados, []);
    assert.equal(tarde.ordinaryMin, 480);
    assert.equal(tarde.suplMin, 40);
  });

  it("la llegada tarde, el sábado y la madrugada caen en su bolsa", () => {
    const tarde = calcularDia("2026-10-21", [
      marca("entrada", "2026-10-21", "09:20"),
      marca("almuerzo_inicio", "2026-10-21", "13:00"),
      marca("almuerzo_fin", "2026-10-21", "14:00"),
      marca("salida", "2026-10-21", "18:00"),
    ], cfg, feriados, []);
    assert.equal(tarde.atrasoMin, 10);
    assert.equal(tarde.suplMin, 0);
    const sab = calcularDia("2026-10-24", [
      marca("entrada", "2026-10-24", "09:00"),
      marca("salida", "2026-10-24", "13:00"),
    ], cfg, feriados, []);
    assert.equal(sab.descMin, 240);
    assert.equal(sab.ordinaryMin, 0);
    assert.equal(sab.atrasoMin, 0);
    const noche = calcularDia("2026-10-20", [
      marca("entrada", "2026-10-20", "00:30"),
      marca("salida", "2026-10-20", "04:30"),
    ], cfg, feriados, []);
    assert.equal(noche.extrMin, 240);
    assert.equal(noche.suplMin, 0);
  });

  it("el tope semanal de suplementarias es 12 h y un mes vacío no recorta el sueldo", () => {
    const marcajes: MarcajeIn[] = [];
    for (const dia of ["19", "20", "21", "22", "23"]) {
      const ymd = "2026-10-" + dia;
      marcajes.push(marca("entrada", ymd, "09:00"), marca("almuerzo_inicio", ymd, "13:00"), marca("almuerzo_fin", ymd, "14:00"), marca("salida", ymd, "21:00"));
    }
    const mes = calcularNomina({ anio: 2026, mes: 10, marcajes, jibble: [], permisos: [], config: cfg, feriados });
    assert.equal(mes.hayDatos, true);
    assert.equal(mes.hrsSupl, 12);
    assert.ok(mes.suplExcesoMin >= 180);
    const aMitad = calcularNomina({
      anio: 2026, mes: 10, hoy: "2026-10-21", marcajes: [marca("entrada", "2026-10-21", "09:00")],
      jibble: [], permisos: [], config: cfg, feriados,
    });
    assert.equal(aMitad.faltas, 0);
    const vacio = calcularNomina({ anio: 2026, mes: 10, marcajes: [], jibble: [], permisos: [], config: cfg, feriados });
    assert.equal(vacio.hayDatos, false);
    assert.equal(vacio.diasLaborados, null);
    const pago = rolCalcular({
      sueldo: 480, bono: 0, fondoReserva: false, fechaIngreso: "2020-01-01", anio: 2026, mes: 10,
      hrsSupl: 1, hrsExtr: 0, hrsDesc: 0, comFaciales: 0, comExtras: 0, comRecepcion: 0, comProductos: 0, comPaquetes: 0, multas: 0,
    });
    assert.equal(pago.horasExtra, 3);
  });

  it("vacaciones aprobadas cuentan el día; desde el 20/11/2026 la marca de la app manda sobre Jibble", () => {
    const vac = calcularDia("2026-10-21", [], cfg, feriados, [{ tipo: "VACACIONES", estado: "APROBADO", desde: "2026-10-21", hasta: "2026-10-21", horas: 8 }]);
    assert.equal(vac.fuente, "permiso");
    assert.equal(vac.falta, false);
    const hist = calcularDia("2026-10-21", [], cfg, feriados, [], { fecha: "2026-10-21", payrollMin: 480, suplMin: 30, extrMin: 0, descMin: 0 });
    assert.equal(hist.fuente, "jibble");
    assert.equal(hist.suplMin, 30);
    const gana = calcularDia("2026-10-21", [
      marca("entrada", "2026-10-21", "09:00"), marca("salida", "2026-10-21", "13:00"),
    ], cfg, feriados, [], { fecha: "2026-10-21", payrollMin: 480, suplMin: 0, extrMin: 0, descMin: 0 });
    // TK166: antes del 20/11/2026 el día con Jibble se queda con Jibble (lo que se pagó)…
    assert.equal(gana.fuente, "jibble");
    // …y desde el 20/11/2026 manda la marca de la app; Jibble solo cubre los días sin marcas.
    const app = calcularDia("2026-11-23", [
      marca("entrada", "2026-11-23", "09:00"), marca("salida", "2026-11-23", "13:00"),
    ], cfg, feriados, [], { fecha: "2026-11-23", payrollMin: 480, suplMin: 0, extrMin: 0, descMin: 0 });
    assert.equal(app.fuente, "marcaje");
    assert.equal(app.ordinaryMin, 240);
    const respaldo = calcularDia("2026-11-24", [], cfg, feriados, [], { fecha: "2026-11-24", payrollMin: 480, suplMin: 0, extrMin: 0, descMin: 0 });
    assert.equal(respaldo.fuente, "jibble");
  });

  it("la secuencia de marcas y el candado de corrección", () => {
    assert.equal(validarSecuencia([], "salida"), "Primero marca la entrada.");
    const abierta = [marca("entrada", "2026-10-21", "09:00")];
    assert.equal(validarSecuencia(abierta, "entrada")?.includes("abierta"), true);
    assert.equal(validarSecuencia(abierta, "salida"), null);
  });

  it("marca, rechaza fuera del radio y deja auditoría de la corrección", async () => {
    const db = new MemoryDb();
    const token = "t-andrea";
    const selfie = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wCEAAg=";
    const uploads: string[] = [];
    db.tables.set("sesiones", [{ token, uid: "andrea", rol: "cosmetologa", exp: "2099-01-01T00:00:00.000Z" }]);
    db.tables.set("usuarios", [{ id: "andrea", nombre: "Andrea Robles", short: "Andrea", rol: "cosmetologa", bloqueado: false }]);
    db.tables.set("rrhh_empleadas", [{ sheet_row: 2, nombre_app: "Andrea", fecha_ingreso: "2025-05-01", sueldo_base: 480 }]);
    const ctx = {
      db, now: new Date(instanteEcuador("2026-10-21", "09:00")),
      env: { SUPABASE_URL: "https://heuolwxyxoezkewyufrl.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "service-test" },
      fetchImpl: (async (url: string, init?: { body?: unknown }) => {
        uploads.push(String(url));
        if (String(url).includes("/object/sign/")) {
          return new Response(JSON.stringify({ signedURL: "/object/sign/asistencia/andrea/x.jpg?token=corto" }), { status: 200 });
        }
        assert.equal(String(url).includes("/storage/v1/object/asistencia/"), true);
        assert.equal(String(url).includes("/object/public/"), false);
        assert.ok(init?.body instanceof Uint8Array);
        return new Response(JSON.stringify({ Key: "ok" }), { status: 200 });
      }) as typeof fetch,
      legacyLogin: async () => ({ ok: false }),
    };
    const sinFoto = await handle("asis_marcar", { token, tipo: "entrada", lat: -0.18, lng: -78.47, precision_m: 10 }, ctx);
    assert.match(String((sinFoto as { error?: string }).error), /selfie/);
    assert.equal(uploads.length, 0);
    const sinPunto = await handle("asis_marcar", { token, tipo: "entrada", lat: -0.18, lng: -78.47, precision_m: 10, foto: selfie }, ctx);
    assert.match(String((sinPunto as { error?: string }).error), /ubicación del local/);
    assert.equal(uploads.length, 0);
    db.tables.set("sesiones", [
      ...(db.tables.get("sesiones") || []),
      { token: "t-emi", uid: "emi", rol: "super_admin", exp: "2099-01-01T00:00:00.000Z" },
      { token: "t-dani", uid: "dani", rol: "cosmetologa", exp: "2099-01-01T00:00:00.000Z" },
    ]);
    db.tables.get("usuarios")!.push(
      { id: "emi", nombre: "Emi", short: "Emi", rol: "super_admin", bloqueado: false },
      { id: "dani", nombre: "Daniela Mora", short: "Daniela", rol: "cosmetologa", bloqueado: false },
    );
    const conf = await handle("asis_config_guardar", {
      token: "t-emi", lat: -0.18, lng: -78.47, radio_m: 20, motivo: "punto del spa",
    }, ctx);
    assert.equal((conf as { ok?: boolean }).ok, true);
    const lejos = await handle("asis_marcar", { token, tipo: "entrada", lat: 0, lng: 0, precision_m: 10, foto: selfie }, ctx);
    assert.match(String((lejos as { error?: string }).error), /Estás a .* m de/);
    assert.equal(uploads.length, 0);
    const ok = await handle("asis_marcar", { token, tipo: "entrada", origen: "telefono", lat: -0.18, lng: -78.47, precision_m: 20, foto: selfie }, ctx);
    assert.equal((ok as { ok?: boolean }).ok, true);
    assert.equal(uploads.length, 1);
    const guardada = (await db.all("asistencia_marcajes"))[0];
    assert.equal(String(guardada.foto).startsWith("asistencia/andrea/"), true);
    assert.equal(String(guardada.dentro_radio), "true");
    const otra = await handle("asis_marcar", { token, tipo: "entrada", lat: -0.18, lng: -78.47, precision_m: 10, foto: selfie }, ctx);
    assert.equal((otra as { ok?: boolean; duplicado?: boolean }).ok, true);
    assert.equal((otra as { duplicado?: boolean }).duplicado, true);
    assert.equal((await db.all("asistencia_marcajes")).filter((m) => m.anulado !== true).length, 1);
    ctx.now = new Date(instanteEcuador("2026-10-21", "09:02"));
    const tarde = await handle("asis_marcar", { token, tipo: "entrada", lat: -0.18, lng: -78.47, precision_m: 10, foto: selfie }, ctx);
    assert.match(String((tarde as { error?: string }).error), /abierta/);
    const audTxt = JSON.stringify(db.tables.get("asistencia_auditoria"));
    assert.equal(audTxt.includes("base64"), false);
    assert.equal(audTxt.includes("service-test"), false);
    assert.equal(db.tables.get("asistencia_auditoria")!.some((r) => r.accion === "rechazo"), true);
    const fotoMia = await handle("asis_foto", { token, id: guardada.id }, ctx) as { url?: string };
    assert.equal(String(fotoMia.url).includes("/storage/v1/object/sign/asistencia/"), true);
    const fotoAjena = await handle("asis_foto", { token: "t-dani", id: guardada.id }, ctx);
    assert.match(String((fotoAjena as { error?: string }).error), /permiso/);
    const hoyAdmin = await handle("asis_hoy", { token: "t-emi" }, ctx) as { equipo?: { nombre?: string }[] };
    assert.equal(hoyAdmin.equipo?.some((m) => m.nombre === "Andrea Robles"), true);
    const hoyAndrea = await handle("asis_hoy", { token }, ctx) as { equipo?: unknown };
    assert.equal(hoyAndrea.equipo, undefined);
    const id = (await db.all("asistencia_marcajes"))[0].id;
    const no = await handle("asis_corregir", { token, id, ts: instanteEcuador("2026-10-21", "09:05"), motivo: "reloj mal" }, ctx);
    assert.match(String((no as { error?: string }).error), /admin/);
    // TK172: una corrección no puede quedar en el futuro (ahora son las 09:00).
    const si = await handle("asis_corregir", { token: "t-emi", id, ts: instanteEcuador("2026-10-21", "08:55"), motivo: "el reloj del teléfono iba adelantado" }, ctx);
    assert.equal((si as { ok?: boolean }).ok, true, String((si as { error?: string }).error));
    const aud = (await db.all("asistencia_auditoria")).find((r) => r.accion === "correccion");
    assert.equal((aud?.antes as { ts?: string }).ts?.includes("14:00"), true);
    assert.equal(aud?.actor?.toString().includes("Emi"), true);
    const ped = await handle("asis_permiso_solicitar", { token, tipo: "VACACIONES", desde: "2026-11-02", hasta: "2026-11-03", motivo: "viaje" }, ctx);
    assert.equal((ped as { ok?: boolean }).ok, true);
    const ajena = (await db.all("permisos"))[0];
    assert.equal(ajena.empleada, "Andrea Robles");
    const res = await handle("asis_permiso_resolver", { token: "t-emi", id: ajena.id_1, estado: "APROBADO" }, ctx);
    assert.equal((res as { estado?: string }).estado, "APROBADO");
    const fer = await handle("asis_feriado", { token: "t-emi", fecha: "2026-12-25", nombre: "Navidad" }, ctx);
    assert.equal((fer as { ok?: boolean }).ok, true);
    const hoyFer = await handle("asis_hoy", { token: "t-emi" }, ctx) as { feriados?: { fecha?: string; nombre?: string }[] };
    assert.equal(hoyFer.feriados?.some((f) => f.fecha === "2026-12-25" && f.nombre === "Navidad"), true);
  });

  it("vacaciones: 15 días por año completo, nada antes del primer año, sueldo/24", () => {
    const base = { sueldo: 480, permisos: [] };
    const nueva = saldoVacaciones({ ...base, fechaIngreso: "2026-01-14", hoy: "2026-10-21" });
    assert.equal(nueva.habilitada, false);
    assert.match(String(validarSolicitudVacacion(nueva, 2)), /primer año/);
    const vieja = saldoVacaciones({ ...base, fechaIngreso: "2025-05-01", hoy: "2026-10-21", permisos: [
      { tipo: "VACACIONES", estado: "APROBADO", desde: "2026-06-01", hasta: "2026-06-05", horas: 0 },
      { tipo: "VACACIONES", estado: "PENDIENTE", desde: "2026-11-02", hasta: "2026-11-03", horas: 0 },
      { tipo: "VACACIONES", estado: "RECHAZADO", desde: "2026-07-01", hasta: "2026-07-10", horas: 0 },
    ] });
    assert.equal(vieja.diasGanados, 15);
    assert.equal(vieja.diasTomados, 5);
    assert.equal(vieja.diasDisponibles, 10);
    assert.equal(vieja.provisionMensual, 20);
    assert.equal(validarSolicitudVacacion(vieja, 8), null);
    assert.match(String(validarSolicitudVacacion(vieja, 9)), /quedan 8/);
    const seis = saldoVacaciones({ ...base, fechaIngreso: "2020-01-01", hoy: "2026-10-21" });
    assert.equal(seis.diasGanados, 15 * 6 + 1);
  });

  it("solo admin aprueba; gerente no ve ni aprueba ajenas; rechazo pide motivo; marca manual y cancelación quedan en auditoría", async () => {
    const db = new MemoryDb();
    db.tables.set("sesiones", [
      { token: "t-ger", uid: "ger", rol: "gerente", exp: "2099-01-01T00:00:00.000Z" },
      { token: "t-ale", uid: "ale", rol: "cosmetologa", exp: "2099-01-01T00:00:00.000Z" },
      { token: "t-and", uid: "and", rol: "cosmetologa", exp: "2099-01-01T00:00:00.000Z" },
      { token: "t-adm", uid: "adm", rol: "admin", exp: "2099-01-01T00:00:00.000Z" },
    ]);
    db.tables.set("usuarios", [
      { id: "ger", nombre: "Gina", short: "Gina", rol: "gerente", bloqueado: false },
      { id: "ale", nombre: "Alejandra", short: "Alejandra", rol: "cosmetologa", bloqueado: false },
      { id: "and", nombre: "Andrea", short: "Andrea", rol: "cosmetologa", bloqueado: false },
      { id: "adm", nombre: "Emi", short: "Emi", rol: "admin", bloqueado: false },
    ]);
    db.tables.set("rrhh_empleadas", [
      { sheet_row: 2, nombre_app: "Alejandra", fecha_ingreso: "2026-01-14", sueldo_base: 480 },
      { sheet_row: 3, nombre_app: "Andrea", fecha_ingreso: "2025-05-01", sueldo_base: 480 },
      { sheet_row: 4, nombre_app: "Gina", fecha_ingreso: "2024-01-01", sueldo_base: 900 },
    ]);
    const ctx = { db, now: new Date(instanteEcuador("2026-10-21", "12:00")), env: {}, fetchImpl: fetch, legacyLogin: async () => ({ ok: false }) };
    type Res = { ok?: boolean; error?: string; id?: string; estado?: string };
    const h = (a: string, p: Record<string, unknown>) => handle(a, p, ctx) as Promise<Res>;
    assert.match(String((await h("asis_permiso_solicitar", { token: "t-ale", tipo: "VACACIONES", desde: "2026-11-02", hasta: "2026-11-03" })).error), /primer año/);
    const pa = await h("asis_permiso_solicitar", { token: "t-and", tipo: "VACACIONES", desde: "2026-11-02", hasta: "2026-11-04" });
    assert.equal(pa.ok, true);
    const pg = await h("asis_permiso_solicitar", { token: "t-ger", tipo: "PERMISO", desde: "2026-10-22", horas: 2, motivo: "médico" });
    assert.match(String((await h("asis_permiso_resolver", { token: "t-ger", id: pg.id, estado: "APROBADO" })).error), /Solo admin/);
    assert.match(String((await h("asis_permiso_resolver", { token: "t-ger", id: pa.id, estado: "APROBADO" })).error), /Solo admin/);
    assert.match(String((await h("asis_permiso_resolver", { token: "t-and", id: pg.id, estado: "APROBADO" })).error), /Solo admin/);
    const hoyGer = await handle("asis_hoy", { token: "t-ger" }, ctx) as { permisos: { empleada: string }[]; pendientes: number; puedeAprobar: boolean };
    assert.equal(hoyGer.permisos.every((r) => r.empleada === "Gina"), true);
    assert.equal(hoyGer.pendientes, 0);
    assert.equal(hoyGer.puedeAprobar, false);
    const vacGer = await handle("asis_vacaciones", { token: "t-ger", nombre: "Andrea" }, ctx) as { personas: { nombre: string }[] };
    assert.deepEqual(vacGer.personas.map((x) => x.nombre), ["Gina"]);
    assert.match(String((await h("asis_permiso_resolver", { token: "t-adm", id: pa.id, estado: "RECHAZADO" })).error), /motivo/);
    assert.equal((await h("asis_permiso_resolver", { token: "t-adm", id: pa.id, estado: "APROBADO" })).estado, "APROBADO");
    assert.match(String((await h("asis_permiso_resolver", { token: "t-adm", id: pa.id, estado: "RECHAZADO", motivo: "x" })).error), /ya está/);
    const hoyAnd = await handle("asis_hoy", { token: "t-and" }, ctx) as { permisos: { empleada: string }[]; vacaciones: { diasTomados: number } };
    assert.equal(hoyAnd.permisos.every((r) => r.empleada === "Andrea"), true);
    assert.equal(hoyAnd.vacaciones.diasTomados, 3);
    const vacAnd = await handle("asis_vacaciones", { token: "t-and", nombre: "Gina" }, ctx) as { personas: { nombre: string }[] };
    assert.deepEqual(vacAnd.personas.map((x) => x.nombre), ["Andrea"]);
    assert.match(String((await h("asis_permiso_cancelar", { token: "t-and", id: pg.id })).error), /permiso/);
    assert.equal((await h("asis_permiso_cancelar", { token: "t-ger", id: pg.id })).ok, true); // la suya
    assert.match(String((await h("asis_marca_manual", { token: "t-ger", nombre: "Andrea", tipo: "entrada", ts: "2026-10-21T09:00:00-05:00", motivo: "olvidó" })).error), /admin/);
    assert.match(String((await h("asis_marca_manual", { token: "t-adm", nombre: "Andrea", tipo: "entrada", ts: "2026-10-21T09:00:00-05:00" })).error), /motivo/);
    assert.equal((await h("asis_marca_manual", { token: "t-adm", nombre: "Andrea", tipo: "entrada", ts: "2026-10-21T09:00:00-05:00", motivo: "olvidó marcar" })).ok, true);
    assert.equal((await h("asis_marca_manual", { token: "t-adm", nombre: "Andrea", tipo: "almuerzo_inicio", ts: "2026-10-21T10:00:00-05:00", motivo: "olvidó marcar" })).ok, true);
    assert.equal((await h("asis_marca_manual", { token: "t-adm", nombre: "Andrea", tipo: "almuerzo_fin", ts: "2026-10-21T10:45:00-05:00", motivo: "olvidó marcar" })).ok, true);
    assert.equal((await h("asis_marca_manual", { token: "t-adm", nombre: "Andrea", tipo: "salida", ts: "2026-10-21T11:30:00-05:00", motivo: "olvidó marcar" })).ok, true);
    const dia = await handle("asis_dia", { token: "t-adm", fecha: "2026-10-21" }, ctx) as { filas: { nombre: string; dia: { almuerzoMin: number } }[] };
    assert.equal(dia.filas.find((f) => f.nombre === "Andrea")?.dia.almuerzoMin, 45);
    assert.match(String((await h("asis_dia", { token: "t-ger" })).error), /admin/);
    const acc = (await db.all("asistencia_auditoria")).map((r) => `${r.accion}:${r.actor}`);
    for (const a of ["solicitud", "permiso", "permiso_cancelado", "marca_manual"]) assert.ok(acc.some((x) => x.startsWith(a + ":")), a);
  });

  it("en su día de descanso el trabajo es extraordinaria; la madrugada en día laboral es +100%", () => {
    const jueves = calcularDia("2026-11-19", [
      marca("entrada", "2026-11-19", "09:00"),
      marca("salida", "2026-11-19", "13:00"),
    ], cfg, [], [], null, { trabaja: false, desde: null, hasta: null });
    assert.equal(jueves.esDescanso, true);
    assert.ok(jueves.extraordinariasMin >= 240);
    assert.equal(jueves.ordinaryMin, 0);
    const madrugada = calcularDia("2026-11-20", [
      marca("entrada", "2026-11-20", "04:00"),
      marca("salida", "2026-11-20", "09:00"),
    ], cfg, [], [], null, { trabaja: true, desde: "09:00", hasta: "18:00" });
    assert.ok(madrugada.supl100Min >= 120);
  });

  it("cierra sola después de las 21:00, a la hora de salida del horario (sin foto)", () => {
    const entra = instanteEcuador("2026-11-18", "09:00");
    const a2000 = debeCerrarAutomaticamente({ entradaTs: entra, horaSalida: "18:00", ahoraIso: instanteEcuador("2026-11-18", "20:00") });
    assert.equal(a2000.aplicar, false, "antes de las 21:00 no cierra, aunque ya pasaron 2 h del fin");
    const a2059 = debeCerrarAutomaticamente({ entradaTs: entra, horaSalida: "19:00", ahoraIso: instanteEcuador("2026-11-18", "20:59") });
    assert.equal(a2059.aplicar, false);
    const a2100 = debeCerrarAutomaticamente({ entradaTs: entra, horaSalida: "19:00", ahoraIso: instanteEcuador("2026-11-18", "21:00") });
    assert.equal(a2100.aplicar, true);
    assert.equal(a2100.tsSalida, instanteEcuador("2026-11-18", "19:00"));
    const tope = debeCerrarAutomaticamente({ entradaTs: entra, horaSalida: "21:30", ahoraIso: instanteEcuador("2026-11-18", "21:05") });
    assert.equal(tope.aplicar, true);
    assert.equal(tope.tsSalida, instanteEcuador("2026-11-18", "21:00"), "nunca registra una salida más tarde de las 21:00");
    const manana = debeCerrarAutomaticamente({ entradaTs: entra, horaSalida: "19:00", ahoraIso: instanteEcuador("2026-11-19", "09:30") });
    assert.equal(manana.aplicar, true, "una entrada de un día anterior se cierra en cuanto corre");
    assert.equal(manana.tsSalida, instanteEcuador("2026-11-18", "19:00"));
    const sinHorario = debeCerrarAutomaticamente({ entradaTs: entra, horaSalida: "", ahoraIso: instanteEcuador("2026-11-18", "21:05") });
    assert.equal(sinHorario.aplicar, true);
    assert.equal(sinHorario.tsSalida, instanteEcuador("2026-11-18", "18:00"), "sin horario usa 18:00");
  });

  it("entrada tarde después de la hora de salida: nunca cierra en el futuro ni al día siguiente", () => {
    const entra = instanteEcuador("2026-12-18", "19:16");
    const a2100 = debeCerrarAutomaticamente({ entradaTs: entra, horaSalida: "18:30", ahoraIso: instanteEcuador("2026-12-18", "21:00") });
    assert.equal(a2100.aplicar, true);
    assert.equal(a2100.tsSalida, instanteEcuador("2026-12-18", "21:00"), "cierra a las 21:00 del mismo día");
    assert.ok(new Date(a2100.tsSalida).getTime() <= new Date(instanteEcuador("2026-12-18", "21:00")).getTime());
    const a2000 = debeCerrarAutomaticamente({ entradaTs: entra, horaSalida: "18:30", ahoraIso: instanteEcuador("2026-12-18", "20:00") });
    assert.equal(a2000.aplicar, false, "antes de las 21:00 no cierra");
    const manana = debeCerrarAutomaticamente({ entradaTs: entra, horaSalida: "18:30", ahoraIso: instanteEcuador("2026-12-19", "09:30") });
    assert.equal(manana.aplicar, true);
    assert.equal(manana.tsSalida, instanteEcuador("2026-12-18", "21:00"));
    assert.notEqual(manana.tsSalida, instanteEcuador("2026-12-19", "18:30"));
    const despuesCierre = debeCerrarAutomaticamente({ entradaTs: instanteEcuador("2026-12-18", "21:05"), horaSalida: "18:30", ahoraIso: instanteEcuador("2026-12-18", "21:10") });
    assert.equal(despuesCierre.aplicar, false, "si ni las 21:00 quedan después de la entrada, no inventa una salida");
    const dup = marcaDuplicadaReciente([
      { nombre: "Evelyn", tipo: "salida", ts: instanteEcuador("2026-12-18", "18:00") },
    ], "salida", instanteEcuador("2026-12-18", "18:00"));
    assert.ok(dup);
    assert.equal(marcaDuplicadaReciente([
      { nombre: "Evelyn", tipo: "salida", ts: instanteEcuador("2026-12-18", "18:00") },
    ], "salida", new Date(new Date(instanteEcuador("2026-12-18", "18:00")).getTime() + 61_000).toISOString()), null);
  });

  it("detecta cada entrada sin salida, aunque después hayan marcado otro día", () => {
    const a = turnosSinSalida([
      marca("entrada", "2026-12-01", "09:49"),
      marca("entrada", "2026-12-02", "09:50"),
    ]);
    assert.equal(a.length, 2);
    assert.equal(a[0].ymd, "2026-12-01");
    assert.equal(a[1].ymd, "2026-12-02");
    const b = turnosSinSalida([
      marca("entrada", "2026-12-01", "09:49"),
      marca("salida", "2026-12-01", "19:00"),
      marca("entrada", "2026-12-02", "09:50"),
    ]);
    assert.equal(b.length, 1);
    assert.equal(b[0].ymd, "2026-12-02");
  });

  it("Ver como no escribe marcas ni permisos; modo prueba solo deja origin=test", async () => {
    const db = new MemoryDb();
    const selfie = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wCEAAg=";
    const uploads: string[] = [];
    db.tables.set("sesiones", [
      { token: "t-emi", uid: "emi", rol: "super_admin", exp: "2099-01-01T00:00:00.000Z" },
      { token: "t-andrea", uid: "andrea", rol: "cosmetologa", exp: "2099-01-01T00:00:00.000Z" },
      { token: "t-prueba", uid: "emi", rol: "super_admin", exp: "2099-01-01T00:00:00.000Z", modo_prueba: true },
    ]);
    db.tables.set("usuarios", [
      { id: "emi", nombre: "Emi", short: "Emi", rol: "super_admin", bloqueado: false },
      { id: "andrea", nombre: "Andrea Robles", short: "Andrea", rol: "cosmetologa", bloqueado: false },
    ]);
    db.tables.set("rrhh_empleadas", [{ sheet_row: 2, nombre_app: "Andrea Robles", fecha_ingreso: "2025-05-01", sueldo_base: 480 }]);
    const ctx = {
      db, now: new Date(instanteEcuador("2026-11-18", "09:00")),
      env: { SUPABASE_URL: "https://heuolwxyxoezkewyufrl.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "service-test" },
      fetchImpl: (async (url: string) => {
        uploads.push(String(url));
        return new Response(JSON.stringify({ Key: "ok" }), { status: 200 });
      }) as typeof fetch,
      legacyLogin: async () => ({ ok: false }),
    };
    const conf = await handle("asis_config_guardar", { token: "t-emi", lat: -0.18, lng: -78.47, radio_m: 20, motivo: "punto del spa" }, ctx);
    assert.equal((conf as { ok?: boolean }).ok, true);

    assert.equal(lecturaEnVista("asis_marcar"), false);
    assert.equal(lecturaEnVista("asis_permiso_solicitar"), false);
    assert.equal(lecturaEnVista("asis_calendario"), true);

    const vistaMarca = await handle("asis_marcar", {
      token: "t-emi", preview: true, preview_uid: "andrea", tipo: "entrada",
      lat: -0.18, lng: -78.47, precision_m: 10, foto: selfie,
    }, ctx);
    assert.match(String((vistaMarca as { error?: string }).error), /Sal de la vista para guardar/);
    assert.equal((await db.all("asistencia_marcajes")).length, 0);
    assert.equal(uploads.length, 0);

    const vistaPerm = await handle("asis_permiso_solicitar", {
      token: "t-emi", preview: true, preview_uid: "andrea",
      tipo: "PERSONAL", desde: "2026-11-19", hasta: "2026-11-19", motivo: "trámite",
    }, ctx);
    assert.match(String((vistaPerm as { error?: string }).error), /Sal de la vista para guardar/);
    assert.equal((await db.all("permisos")).length, 0);

    const ambos = await handle("asis_marcar", {
      token: "t-prueba", preview: true, preview_uid: "andrea", tipo: "entrada",
      lat: -0.18, lng: -78.47, precision_m: 10, foto: selfie,
    }, ctx);
    assert.match(String((ambos as { error?: string }).error), /Sal de la vista para guardar/);
    assert.equal((await db.all("asistencia_marcajes")).length, 0);
    assert.equal(uploads.length, 0);

    const cal = await handle("asis_calendario", { token: "t-emi", preview: true, preview_uid: "andrea" }, ctx) as { ok?: boolean; error?: string };
    assert.equal(cal.ok, true, String(cal.error || ""));

    const prueba = await handle("asis_marcar", {
      token: "t-prueba", tipo: "entrada", origen: "telefono",
      lat: -0.18, lng: -78.47, precision_m: 10, foto: selfie,
    }, ctx);
    assert.equal((prueba as { ok?: boolean }).ok, true);
    const marcas = await db.all("asistencia_marcajes");
    assert.equal(marcas.length, 1);
    assert.equal(marcas[0].origin, "test");
    assert.equal(uploads.length, 0);
    const hoyReal = await handle("asis_hoy", { token: "t-emi" }, ctx) as { marcajes?: unknown[] };
    assert.equal((hoyReal.marcajes || []).length, 0);

    const ped = await handle("asis_permiso_solicitar", {
      token: "t-prueba", tipo: "PERSONAL", desde: "2026-11-19", hasta: "2026-11-19", motivo: "trámite de prueba",
    }, ctx);
    assert.equal((ped as { ok?: boolean }).ok, true);
    const pers = await db.all("permisos");
    assert.equal(pers.length, 1);
    assert.equal(pers[0].origin, "test");
    const perReal = await handle("getPermisos", { token: "t-emi" }, ctx) as { data?: unknown[]; items?: unknown[] };
    const visibles = (perReal.data || perReal.items || []) as unknown[];
    assert.equal(visibles.length, 0);
  });

  it("asis_hoy devuelve ámbito y fuente del feriado que carga el admin", async () => {
    const db = new MemoryDb();
    db.tables.set("sesiones", [{ token: "t-emi", uid: "emi", rol: "super_admin", exp: "2099-01-01T00:00:00.000Z" }]);
    db.tables.set("usuarios", [{ id: "emi", nombre: "Emi", short: "Emi", rol: "super_admin", bloqueado: false }]);
    const ctx = { db, now: new Date(instanteEcuador("2026-11-18", "14:30")), env: {}, fetchImpl: fetch, legacyLogin: async () => ({ ok: false }) };
    const fer = await handle("asis_feriado", {
      token: "t-emi", fecha: "2026-11-20",
      nombre: "Suspensión de jornada (Festival de Artes Vivas de Loja)",
      ambito: "nacional",
      fuente: "Decreto Ejecutivo 507, R.O. 8vo Supl. 380 (30 sep 2026)",
    }, ctx);
    assert.equal((fer as { ok?: boolean }).ok, true);
    const quito = await handle("asis_feriado", {
      token: "t-emi", fecha: "2026-12-07",
      nombre: "Fundación de Quito (traslado)",
      ambito: "quito",
      fuente: "Traslado del 6 dic al lunes 7; solo DMQ",
    }, ctx);
    assert.equal((quito as { ok?: boolean }).ok, true);
    const hoy = await handle("asis_hoy", { token: "t-emi" }, ctx) as {
      feriados?: { fecha?: string; nombre?: string; ambito?: string; fuente?: string }[];
    };
    const vie = hoy.feriados?.find((f) => f.fecha === "2026-11-20");
    assert.equal(vie?.ambito, "nacional");
    assert.match(String(vie?.fuente), /Decreto Ejecutivo 507/);
    const lun = hoy.feriados?.find((f) => f.fecha === "2026-12-07");
    assert.equal(lun?.ambito, "quito");
    assert.match(String(lun?.nombre), /Fundación de Quito/);
  });

  it("cierre automático de una entrada tarde no deja una salida al día siguiente", async () => {
    const db = new MemoryDb();
    db.tables.set("sesiones", [
      { token: "t-emi", uid: "emi", rol: "super_admin", exp: "2099-01-01T00:00:00.000Z" },
    ]);
    db.tables.set("usuarios", [{ id: "emi", nombre: "Emi", short: "Emi", rol: "super_admin", bloqueado: false }]);
    db.tables.set("asistencia_marcajes", [{
      id: 1, usuario_id: "dani", nombre: "Daniela", tipo: "entrada",
      ts: instanteEcuador("2026-12-18", "19:16"), anulado: false,
    }]);
    db.tables.set("asistencia_config", [{ id: 1, hora_entrada: "09:00", hora_salida: "18:30", jornada_horas: 8, gracia_min: 10, radio_m: 20 }]);
    const ctx = { db, now: new Date(instanteEcuador("2026-12-18", "21:05")), env: {}, fetchImpl: fetch, legacyLogin: async () => ({ ok: false }) };
    const r = await handle("asis_cierre_automatico", { token: "t-emi" }, ctx) as { ok?: boolean; detalle?: { ts: string; nombre: string }[] };
    assert.equal(r.ok, true);
    const salidas = (await db.all("asistencia_marcajes")).filter((m) => m.tipo === "salida" && m.anulado !== true);
    assert.equal(salidas.length, 1);
    assert.equal(salidas[0].ts, instanteEcuador("2026-12-18", "21:00"));
    assert.ok(String(salidas[0].ts) < instanteEcuador("2026-12-19", "00:00"));
    assert.ok(new Date(String(salidas[0].ts)).getTime() <= ctx.now.getTime());
  });

  it("un reintento de salida en menos de 60 s devuelve la marca ya guardada y no inserta otra", async () => {
    const db = new MemoryDb();
    const selfie = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wCEAAg=";
    db.tables.set("sesiones", [
      { token: "t-emi", uid: "emi", rol: "super_admin", exp: "2099-01-01T00:00:00.000Z" },
      { token: "t-eve", uid: "evelyn", rol: "cosmetologa", exp: "2099-01-01T00:00:00.000Z" },
    ]);
    db.tables.set("usuarios", [
      { id: "emi", nombre: "Emi", short: "Emi", rol: "super_admin", bloqueado: false },
      { id: "evelyn", nombre: "Evelyn", short: "Evelyn", rol: "cosmetologa", bloqueado: false },
    ]);
    db.tables.set("rrhh_empleadas", [{ sheet_row: 2, nombre_app: "Evelyn", fecha_ingreso: "2025-05-01", sueldo_base: 480 }]);
    const ctx = {
      db, now: new Date(instanteEcuador("2026-12-18", "09:00")),
      env: { SUPABASE_URL: "https://heuolwxyxoezkewyufrl.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "service-test" },
      fetchImpl: (async () => new Response(JSON.stringify({ Key: "ok" }), { status: 200 })) as typeof fetch,
      legacyLogin: async () => ({ ok: false }),
    };
    assert.equal((await handle("asis_config_guardar", { token: "t-emi", lat: -0.18, lng: -78.47, radio_m: 20, motivo: "punto" }, ctx) as { ok?: boolean }).ok, true);
    const marca = { token: "t-eve", lat: -0.18, lng: -78.47, precision_m: 10, foto: selfie };
    assert.equal((await handle("asis_marcar", { ...marca, tipo: "entrada" }, ctx) as { ok?: boolean }).ok, true);
    ctx.now = new Date(instanteEcuador("2026-12-18", "18:00"));
    const s1 = await handle("asis_marcar", { ...marca, tipo: "salida" }, ctx) as { ok?: boolean; id?: unknown };
    assert.equal(s1.ok, true);
    const s2 = await handle("asis_marcar", { ...marca, tipo: "salida" }, ctx) as { ok?: boolean; duplicado?: boolean; id?: unknown };
    assert.equal(s2.ok, true);
    assert.equal(s2.duplicado, true);
    assert.equal(String(s2.id), String(s1.id));
    const vivas = (await db.all("asistencia_marcajes")).filter((m) => m.anulado !== true);
    assert.equal(vivas.filter((m) => m.tipo === "salida").length, 1);
    assert.equal(vivas.length, 2);
  });

});
