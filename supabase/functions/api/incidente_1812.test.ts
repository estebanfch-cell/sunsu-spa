// 18/12/2026: ráfagas HTTP 546 (CPU de sesión/permisos), asistencia cacheada de ayer y audit_log con base64.
import assert from "node:assert/strict";
import { describe, it, beforeEach } from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { SupabaseDb } from "./db.ts";
import { loadSes, type Ctx } from "./lib.ts";
import { LOTES } from "./lote.ts";
import { esBlobAuditoria, redactarAuditoria } from "./audit_redact.ts";
import {
  _relojCache, _sesionEnCache, activarCacheProceso, desactivarCacheProceso, olvidarCacheProceso, sesionVigente,
} from "./cache_proceso.ts";

const root = new URL("../../../", import.meta.url);
const file = (f: string) => readFileSync(new URL(f, root), "utf8");
const DIA = 24 * 3600 * 1000;

function mundo(datos: Record<string, unknown[]>) {
  const gets: string[] = [];
  const f = (async (url: string, init?: RequestInit) => {
    const u = new URL(url);
    const t = decodeURIComponent(u.pathname.split("/").pop() || "");
    if ((init?.method || "GET") === "POST") return new Response("{}", { status: 200 });
    gets.push(t);
    const rows = datos[t] || [];
    const last = Math.max(0, rows.length - 1);
    return new Response(JSON.stringify(rows), { status: 200, headers: { "content-range": `0-${last}/${rows.length}` } });
  }) as unknown as typeof fetch;
  const db = new SupabaseDb("https://x.supabase.co", "k", f).activarMemo();
  return { db, fetch: f, n: (tabla: string) => gets.filter((x) => x === tabla).length };
}
function ctxDe(db: SupabaseDb, now: Date): Ctx {
  return { db, now, env: {}, fetchImpl: fetch, legacyLogin: async () => ({}) } as Ctx;
}
function semilla(exp: string, extra: Record<string, unknown> = {}) {
  return {
    sesiones: [{ token: "tok", uid: "dani", rol: "cosmetologa", exp, modo_prueba: false, ...extra }],
    app_usuarios: [{ id: "dani", nombre: "Daniela Mora", short: "Daniela", rol: "cosmetologa", color: "#C4943A", bloqueado: false }],
    app_modulos: [{ rol: "cosmetologa", modulo: "asistencia", acceso: "propio" }],
    app_usuario_permisos: [{ uid: "dani", niveles: {}, alcance: {}, flags: {} }],
  };
}

describe("caché de proceso de sesión y permisos (HTTP 546)", () => {
  beforeEach(() => { desactivarCacheProceso(); _relojCache(null); });

  it("reutiliza sesiones y permisos dentro del TTL y no cachea si está apagada", async () => {
    const t = 1_700_000_000_000;
    _relojCache(() => t);
    const exp = new Date(t + 200 * DIA).toISOString();
    const off1 = mundo(semilla(exp));
    const off2 = mundo(semilla(exp));
    await off1.db.all("app_modulos");
    await off2.db.all("app_modulos");
    assert.equal(off1.n("app_modulos") + off2.n("app_modulos"), 2, "sin activar, cada pedido va a la base");

    activarCacheProceso();
    const a = mundo(semilla(exp));
    const c1 = ctxDe(a.db, new Date(t));
    const s1 = await loadSes(c1, "tok");
    assert.equal(s1 && s1.name, "Daniela Mora");
    assert.equal(a.n("sesiones"), 1);
    assert.equal(a.n("app_usuarios"), 1);
    const s2 = await loadSes(c1, "tok");
    assert.equal(s2 && s2.uid, "dani");
    assert.equal(a.n("sesiones"), 1, "en el mismo pedido no se vuelve a leer");
    const pedido2 = new SupabaseDb("https://x.supabase.co", "k", a.fetch).activarMemo();
    assert.equal((await loadSes(ctxDe(pedido2, new Date(t)), "tok"))!.uid, "dani");
    assert.equal(a.n("sesiones"), 1, "el pedido siguiente reutiliza la sesión dentro del TTL");
    assert.equal(a.n("app_usuarios"), 1);
    await a.db.all("app_modulos");
    await a.db.all("app_usuario_permisos");
    const pedidoMods = new SupabaseDb("https://x.supabase.co", "k", a.fetch).activarMemo();
    await pedidoMods.all("app_modulos");
    await pedidoMods.all("app_usuario_permisos");
    assert.equal(a.n("app_modulos"), 1);
    assert.equal(a.n("app_usuario_permisos"), 1);

    _relojCache(() => t + 50_000);
    const pedido3 = new SupabaseDb("https://x.supabase.co", "k", a.fetch).activarMemo();
    await loadSes(ctxDe(pedido3, new Date(t)), "tok");
    assert.equal(a.n("sesiones"), 2, "a los 50 s la sesión (TTL 45 s) se vuelve a leer");
    assert.equal(a.n("app_usuarios"), 2, "al vencer la sesión se relee solo la fila del usuario");
    const pedido4 = new SupabaseDb("https://x.supabase.co", "k", a.fetch).activarMemo();
    await pedido4.all("app_modulos");
    assert.equal(a.n("app_modulos"), 1);
    _relojCache(() => t + 100_000);
    const pedido5 = new SupabaseDb("https://x.supabase.co", "k", a.fetch).activarMemo();
    await pedido5.all("app_modulos");
    assert.equal(a.n("app_modulos"), 2, "a los 100 s los permisos vencen");
  });

  it("una sesión vencida no se acepta desde la caché (exp / expires_at)", async () => {
    const t = 1_700_000_000_000;
    _relojCache(() => t);
    activarCacheProceso();
    assert.equal(sesionVigente({ exp: new Date(t - 1000).toISOString() }, t), false);
    assert.equal(sesionVigente({ expires_at: new Date(t + 1000).toISOString(), exp: new Date(t - 1000).toISOString() }, t), true);
    assert.equal(sesionVigente({ exp: "" }, t), false);

    const exp = new Date(t + 46 * DIA).toISOString();
    const a = mundo(semilla(exp));
    const viva = await loadSes(ctxDe(a.db, new Date(t)), "tok");
    assert.equal(viva && viva.name, "Daniela Mora");
    assert.equal(_sesionEnCache("tok"), true);
    const vencida = await loadSes(ctxDe(a.db, new Date(t + 47 * DIA)), "tok");
    assert.equal(vencida, null, "el exp guardado ya pasó: no se devuelve la sesión cacheada");
    assert.equal(_sesionEnCache("tok"), false);
    assert.equal(a.n("sesiones"), 1, "se revalida contra la copia de la tabla, sin tratarla como sesión buena");
  });

  it("cerrar sesión, cambiar PIN/usuario y editar permisos invalidan en el acto", async () => {
    const t = 1_700_000_000_000;
    _relojCache(() => t);
    activarCacheProceso();
    const datos = semilla(new Date(t + 200 * DIA).toISOString());
    const a = mundo(datos);
    assert.ok(await loadSes(ctxDe(a.db, new Date(t)), "tok"));
    await a.db.write("logout", "sesiones", "delete", { token: "tok" }, null);
    assert.equal(_sesionEnCache("tok"), false);
    (datos.sesiones as unknown[]).length = 0;
    assert.equal(await loadSes(ctxDe(a.db, new Date(t)), "tok"), null);
    assert.ok(a.n("sesiones") >= 1, "tras logout se relee la fila del token, no la tabla entera");

    olvidarCacheProceso();
    const datosB = semilla(new Date(t + 200 * DIA).toISOString());
    const cGets = { nSes: 0, nUsr: 0 };
    const fc = (async (url: string, init?: RequestInit) => {
      const u = new URL(url);
      const tabla = decodeURIComponent(u.pathname.split("/").pop() || "");
      if ((init?.method || "GET") === "POST") return new Response("{}", { status: 200 });
      if (tabla === "sesiones") cGets.nSes++;
      if (tabla === "app_usuarios") cGets.nUsr++;
      const rows = tabla === "app_usuarios" ? datosB.app_usuarios : tabla === "sesiones" ? datosB.sesiones : [];
      return new Response(JSON.stringify(rows), { status: 200, headers: { "content-range": `0-0/${rows.length}` } });
    }) as unknown as typeof fetch;
    const dbC = new SupabaseDb("https://x.supabase.co", "k", fc).activarMemo();
    assert.equal((await loadSes(ctxDe(dbC, new Date(t)), "tok"))!.name, "Daniela Mora");
    datosB.app_usuarios[0].bloqueado = true;
    await dbC.write("dani", "app_usuarios", "update", { id: "dani" }, { bloqueado: true, pin_hash: "$2a$nuevo" });
    assert.equal(await loadSes(ctxDe(dbC, new Date(t)), "tok"), null, "PIN/usuario cambiado: no sigue la ficha vieja");
    assert.equal(cGets.nUsr, 2);

    olvidarCacheProceso();
    const d = mundo(semilla(new Date(t + 200 * DIA).toISOString()));
    await d.db.all("app_usuario_permisos");
    await d.db.all("app_modulos");
    await d.db.write("admin", "app_usuario_permisos", "update", { uid: "dani" }, { niveles: { asistencia: 1 } });
    await d.db.all("app_usuario_permisos");
    assert.equal(d.n("app_usuario_permisos"), 2, "editar permisos tira la caché de esa tabla");
    assert.equal(d.n("app_modulos"), 1, "los módulos no se releen si no cambiaron");
    await d.db.rpc("app_usuario_permiso_guardar", { p_uid: "dani" });
    await d.db.all("app_usuario_permisos");
    await d.db.all("app_modulos");
    assert.equal(d.n("app_usuario_permisos"), 3);
    assert.equal(d.n("app_modulos"), 2);

    const e = mundo(semilla(new Date(t + 200 * DIA).toISOString()));
    await loadSes(ctxDe(e.db, new Date(t)), "tok");
    await e.db.write("dani", "beta_credenciales", "update", { usuario_id: "dani" }, { pass_hash: "otra" });
    assert.equal(_sesionEnCache("tok"), false, "cambiar la contraseña invalida la sesión resuelta");

    olvidarCacheProceso();
    const f = mundo(semilla(new Date(t + 200 * DIA).toISOString()));
    await f.db.all("app_usuarios");
    await f.db.write("yo", "tickets", "update", { id: 1 }, { total: 2 });
    await f.db.all("app_usuarios");
    assert.equal(f.n("app_usuarios"), 1, "un ticket no tira la caché de usuarios");
  });

  it("el lote ya no mete las tablas de auth en el JSON y el proceso las activa al arrancar", () => {
    for (const d of Object.values(LOTES)) {
      for (const t of d.todo) assert.ok(!/^(sesiones|app_usuarios|app_modulos|app_usuario_permisos)$/.test(t), t);
    }
    assert.match(file("supabase/functions/api/index.ts"), /activarCacheProceso\(\)/);
  });
});

describe("asistencia de ayer no pinta Registrar salida", () => {
  const html = file("index.html");
  const pick = (name: string) => {
    const i = html.indexOf("function " + name + "(");
    assert.ok(i >= 0, name);
    let d = 0, j = html.indexOf("{", i);
    for (; j < html.length; j++) { if (html[j] === "{") d++; else if (html[j] === "}" && --d === 0) break; }
    return html.slice(i, j + 1);
  };
  const nombres = ["estadoAsisHoy", "fmtCrono", "asisMomento", "asisYmdEc", "asisFechaDe", "asisCacheEsDeHoy", "asisParaPintar", "asisErrorDesfase", "htmlBotonesAsis"];
  const fns = new Function(nombres.map(pick).join("\n") + ";return { estadoAsisHoy, fmtCrono, asisParaPintar, asisErrorDesfase, htmlBotonesAsis, asisYmdEc };")() as {
    asisParaPintar: (d: unknown, ahora?: Date) => { marcajes: { tipo: string; ts: string }[]; fecha: string; reloj: { abierto: boolean }; permisos?: unknown[] };
    asisErrorDesfase: (m: string) => boolean;
    htmlBotonesAsis: (m: unknown[]) => string;
    asisYmdEc: (d: Date) => string;
  };
  const datosSrc = file("mc-datos.js");

  function montar() {
    const ctx: Record<string, unknown> = {
      console, setTimeout, clearTimeout, Promise, JSON, Date, Math, Object, Array, String, Number, Map, Set, Error, Intl, isNaN,
    };
    ctx.window = ctx;
    ctx.sunsuCuentaCache = () => "dani";
    ctx.sunsuEsLectura = (a: string) => a === "asis_hoy";
    vm.createContext(ctx);
    vm.runInContext(datosSrc, ctx);
    return ctx as { SunsuDatos: { hidratar: () => Promise<void>; leerOPedir: (a: string, b: unknown, red: (a: string, b: unknown) => Promise<unknown>) => Promise<Record<string, unknown>>; limpiar: () => void }; __asisAhora?: () => Date };
  }

  it("la copia de ayer no muestra Registrar salida ni un contador de más de 23 h", () => {
    const entrada = "2026-12-17T09:34:00-05:00";
    const ahora = new Date("2026-12-18T09:22:00-05:00");
    const crudo = [{ tipo: "entrada", ts: entrada }];
    const horas = (ahora.getTime() - Date.parse(entrada)) / 3600000;
    assert.ok(horas > 23, "el caso de Daniela: más de 23 h entre la entrada de ayer y hoy");
    const ayer = {
      ok: true, fecha: "2026-12-17",
      marcajes: crudo,
      reloj: { abierto: true, accion: "salida", transcurridoMin: 1400 },
      dia: { abierto: true },
      permisos: [{ id: "p1" }],
      config: { radio_m: 20 },
    };
    const pintado = fns.asisParaPintar(ayer, ahora);
    assert.equal(pintado.fecha, "2026-12-18");
    assert.deepEqual(pintado.marcajes, []);
    assert.equal(pintado.reloj.abierto, false);
    assert.deepEqual(pintado.permisos, [{ id: "p1" }], "los permisos del payload no se tiran");
    const htmlLimpio = fns.htmlBotonesAsis(pintado.marcajes);
    assert.match(htmlLimpio, /Registrar entrada/);
    assert.doesNotMatch(htmlLimpio, /Registrar salida/);
    assert.doesNotMatch(htmlLimpio, /data-crono/);
    const hoy = fns.asisParaPintar({ ok: true, fecha: "2026-12-18", marcajes: [{ tipo: "entrada", ts: "2026-12-18T09:34:00-05:00" }] }, ahora);
    assert.equal(hoy.marcajes.length, 1);
    assert.match(fns.htmlBotonesAsis(hoy.marcajes), /Registrar salida/);
    assert.equal(fns.asisErrorDesfase("Primero marca la entrada."), true);
    assert.equal(fns.asisErrorDesfase("La jornada ya cerró."), true);
    assert.equal(fns.asisErrorDesfase("Ya tienes una entrada abierta. Marca la salida antes de otra entrada."), true);
    assert.equal(fns.asisErrorDesfase("La marca pide una selfie."), false);
    assert.match(html, /asisErrorDesfase\(data && data\.error\)\) await refrescarWidgetAsis/);
    assert.match(html, /cargarReloj\.f = 1; await cargarReloj\(\)/);
    assert.match(file("sw.js"), /const CACHE = "sunsu-2026-12-23-PAGO-DIRECTO-SALDO"/);
    assert.match(html, /window\.SUNSU_CACHE = "sunsu-2026-12-23-PAGO-DIRECTO-SALDO"/);
    assert.match(html, /mc-datos\.js\?v=20261219fastapi/);
  });

  it("la lectura de la caché local ignora la asistencia de un día anterior en Guayaquil", async () => {
    const m = montar();
    m.__asisAhora = () => new Date("2026-12-18T09:22:00-05:00");
    await m.SunsuDatos.hidratar();
    const ayer = {
      ok: true, fecha: "2026-12-17",
      marcajes: [{ tipo: "entrada", ts: "2026-12-17T09:34:00-05:00" }],
      reloj: { abierto: true, accion: "salida" },
      dia: { abierto: true },
    };
    let viajes = 0;
    const red = async () => { viajes++; return ayer; };
    const primero = await m.SunsuDatos.leerOPedir("asis_hoy", {}, red);
    assert.equal(primero.fecha, "2026-12-18", "aunque la copia diga ayer, lo que se pinta es hoy");
    assert.equal((primero.marcajes as unknown[]).length, 0);
    const segundo = await m.SunsuDatos.leerOPedir("asis_hoy", {}, red);
    assert.equal(segundo.fecha, "2026-12-18");
    assert.equal((segundo.marcajes as unknown[]).length, 0);
    assert.equal((segundo.reloj as { abierto: boolean }).abierto, false);
    const boton = fns.htmlBotonesAsis(segundo.marcajes as unknown[]);
    assert.match(boton, /Registrar entrada/);
    assert.doesNotMatch(boton, /Registrar salida/);
    assert.doesNotMatch(boton, /data-crono/);
    assert.ok(viajes >= 1);
    m.__asisAhora = () => new Date("2026-12-18T11:00:00-05:00");
    m.SunsuDatos.limpiar();
    await m.SunsuDatos.hidratar();
    const deHoy = { ok: true, fecha: "2026-12-18", marcajes: [{ tipo: "entrada", ts: "2026-12-18T09:10:00-05:00" }], reloj: { abierto: true } };
    await m.SunsuDatos.leerOPedir("asis_hoy", {}, async () => deHoy);
    const sigue = await m.SunsuDatos.leerOPedir("asis_hoy", {}, async () => deHoy);
    assert.equal((sigue.marcajes as unknown[]).length, 1);
    assert.match(fns.htmlBotonesAsis(sigue.marcajes as unknown[]), /Registrar salida/);
  });
});

describe("audit_log no copia el base64 de app_archivos", () => {
  const blob = "A".repeat(4000);
  const dataUri = "data:image/jpeg;base64," + "QUJD".repeat(80);

  it("deja id, nombre, mime y el tamaño, y omite el contenido", () => {
    assert.equal(esBlobAuditoria("data_b64", blob), true);
    assert.equal(esBlobAuditoria("pin_hash", "$2a$10$abcdefghijklmnopqrstuv"), false);
    assert.equal(esBlobAuditoria("token", "abc123"), false);
    const fila = redactarAuditoria({
      id: "arch-1", nombre: "foto.jpg", mime: "image/jpeg", kind: "foto-producto",
      created_by: "Daniela Mora", data_b64: blob,
      anidado: { foto: dataUri, nota: "ok" },
    });
    const json = JSON.stringify(fila);
    assert.equal(json.includes(blob), false);
    assert.equal(json.includes(dataUri), false);
    assert.equal(json.includes("QUJDQUJD"), false);
    assert.equal(fila.id, "arch-1");
    assert.equal(fila.nombre, "foto.jpg");
    assert.equal(fila.mime, "image/jpeg");
    assert.equal(fila.kind, "foto-producto");
    assert.equal(fila.created_by, "Daniela Mora");
    assert.equal(fila.anidado.nota, "ok");
    assert.equal(fila.data_b64.omitido, "base64");
    assert.equal(fila.data_b64.chars, blob.length);
    assert.equal(fila.data_b64.bytes, 3000);
    assert.equal(fila.anidado.foto.omitido, "base64");
    assert.ok(fila.anidado.foto.bytes > 0);
    const aud = { tabla: "app_archivos", accion: "INSERT", antes: null, despues: fila };
    assert.equal(JSON.stringify(aud).includes(blob), false);
  });

  it("la migración reemplaza audit_trigger y no se aplica sola a producción", () => {
    const sql = file("docs/supabase/pending/0103_audit_sin_blob.sql");
    assert.match(sql, /NO se ejecuta desde el despliegue/);
    assert.match(sql, /create or replace function public\.audit_es_blob/i);
    assert.match(sql, /create or replace function public\.audit_redactar/i);
    assert.match(sql, /create or replace function public\.audit_trigger\(\)/i);
    assert.match(sql, /security definer/i);
    assert.match(sql, /set search_path to 'public'/i);
    assert.match(sql, /o := public\.audit_redactar\(to_jsonb\(old\) - 'pin_hash' - 'pin'\)/);
    assert.match(sql, /n := public\.audit_redactar\(to_jsonb\(new\) - 'pin_hash' - 'pin'\)/);
    assert.match(sql, /to_jsonb\(old\)->>'pin_hash' is not distinct from to_jsonb\(new\)->>'pin_hash'/);
    assert.match(sql, /\{"pin_hash":"\(cambiado\)"\}/);
    assert.match(sql, /insert into public\.audit_log\(actor, actor_fuente, tabla, fila_id, accion, antes, despues, cambios\)/);
    assert.match(file("supabase/functions/api/inline_api.ts"), /redactarAuditoria\(antes\)/);
    assert.equal(sql.includes("to_jsonb(new)"), true);
    assert.ok(sql.indexOf("audit_redactar(to_jsonb(new) - 'pin_hash' - 'pin')") > 0);
  });
});
