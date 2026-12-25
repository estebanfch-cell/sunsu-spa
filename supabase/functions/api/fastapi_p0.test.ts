// 19/12/2026 P0: el reintento de apiRed se esperaba a sí mismo; calentar disparaba 24 pantallas;
// el Dashboard se quedaba en el esqueleto beige; el banner de actualización se podía cerrar con ×.
// 19/12/2026 P0 JSONFIX: sunsuCuerpoSucio sobre el cuerpo crudo tiraba JSON 200 con montos 520–530.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, it } from "node:test";

const root = new URL("../../../", import.meta.url);
const file = (f: string) => readFileSync(new URL(f, root), "utf8");
const html = file("index.html");
const datosSrc = file("mc-datos.js");
const screens = file("beta-screens.js");

function extraerFn(src: string, nombre: string): string {
  const iAsync = src.indexOf("async function " + nombre + "(");
  const i = iAsync >= 0 ? iAsync : src.indexOf("function " + nombre + "(");
  assert.ok(i >= 0, "falta " + nombre);
  const paren = src.indexOf("(", i);
  let pd = 0, k = paren;
  for (; k < src.length; k++) {
    if (src[k] === "(") pd++;
    else if (src[k] === ")" && --pd === 0) break;
  }
  let d = 0, j = src.indexOf("{", k);
  for (; j < src.length; j++) {
    if (src[j] === "{") d++;
    else if (src[j] === "}" && --d === 0) break;
  }
  return src.slice(i, j + 1);
}

function extraerConst(src: string, nombre: string): string {
  const i = src.indexOf("const " + nombre + " =");
  assert.ok(i >= 0, "falta const " + nombre);
  const j = src.indexOf(";", i);
  return src.slice(i, j + 1);
}

describe("P0 apiRed: un 503 y luego 200 no se queda esperándose a sí mismo", () => {
  it("el reintento llama apiRedSinDedupe y apiRed no reusa el pend si hay _reintento", () => {
    assert.match(html, /return apiRedSinDedupe\(accion, Object\.assign\(\{\}, body, \{ _reintento: intento \+ 1 \}\)\)/);
    assert.match(html, /const reintento = !!\(body && body\._reintento\)/);
    assert.match(html, /if \(!reintento && typeof sunsuEsLectura === "function"/);
    assert.doesNotMatch(html, /return apiRed\(accion, Object\.assign\(\{\}, body, \{ _reintento: intento \+ 1 \}\)\)/);
  });

  it("intento 1 HTTP 503 e intento 2 HTTP 200 resuelve con la respuesta buena", async () => {
    let viajes = 0;
    const sandbox: Record<string, unknown> = {
      console, Promise, JSON, Date, Math, Object, Array, String, Number, Map, Error,
      AbortController, setTimeout, clearTimeout,
      API: "https://api.test/",
      API_LIMITE_MS: {},
      STOCK_MUEVE: new Set(),
      state: { vista: null, token: "tok", vistaPrueba: false },
      previewOn: () => false,
      window: { SunsuUpdate: null, MCFmt: null },
      fetch: async () => {
        viajes++;
        if (viajes === 1) {
          return new Response(JSON.stringify({ error: "ocupado", transitorio: true, red: true }), { status: 503, headers: { "Content-Type": "application/json" } });
        }
        return new Response(JSON.stringify({ ok: true, intento: 2, items: [1] }), { status: 200, headers: { "Content-Type": "application/json" } });
      },
    };
    vm.createContext(sandbox);
    vm.runInContext(
      [
        extraerConst(html, "API_LEE_EXTRA"),
        extraerConst(html, "API_ESCRIBE"),
        extraerFn(html, "lecturaEnVista"),
        extraerFn(html, "sunsuEsLectura"),
        "const MSG_DATOS = " + JSON.stringify("El servidor de datos no responde en este momento. Inténtalo de nuevo.") + ";",
        extraerFn(html, "sunsuCuerpoSucio"),
        extraerFn(html, "sunsuDebeReintentar"),
        "const lecturasInflight = new Map(); const dashApiInflight = new Map();",
        extraerFn(html, "reintentarLectura").replace("1500 + Math.round(Math.random() * 1000)", "20"),
        extraerFn(html, "apiRed"),
        extraerFn(html, "apiRedSinDedupe"),
      ].join("\n"),
      sandbox,
    );
    const apiRed = (sandbox as { apiRed: (a: string, b: Record<string, unknown>) => Promise<Record<string, unknown>> }).apiRed;
    const t0 = Date.now();
    const r = await Promise.race([
      apiRed("getDashboard", { periodo: "hoy" }),
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error("deadlock: apiRed no resolvió tras el reintento")), 2500)),
    ]);
    assert.ok(Date.now() - t0 < 2000, "no puede quedarse colgado");
    assert.equal(viajes, 2);
    assert.equal(r.ok, true);
    assert.equal(r.intento, 2);
  });
});

describe("calentar solo refresca la pantalla actual", () => {
  function montar() {
    const ctx: Record<string, unknown> = { console, setTimeout, clearTimeout, Promise, JSON, Date, Math, Object, Array, String, Number, Map, Set, Error };
    ctx.window = ctx;
    ctx.sunsuCuentaCache = () => "emi";
    ctx.sunsuEsLectura = (a: string) => /^(getDashboard|cl_list|tk_historial|notif_mias)$/.test(a) || /_list$/.test(a);
    vm.createContext(ctx);
    vm.runInContext(datosSrc, ctx);
    return ctx as {
      SunsuDatos: {
        hidratar: () => Promise<void>;
        nuevaRuta: () => void;
        leerOPedir: (a: string, b: unknown, red: (a: string, b: unknown) => Promise<unknown>) => Promise<unknown>;
        calentar: (red: (a: string, b: unknown) => Promise<unknown>, semillas?: unknown) => Promise<void>;
        _mem: Map<string, { t: number }>;
      };
    };
  }

  it("no dispara SUNSU_SEMILLAS ni lecturas de otras pantallas", async () => {
    const m = montar();
    await m.SunsuDatos.hidratar();
    m.SunsuDatos.nuevaRuta();
    const vistos: string[] = [];
    const red = async (a: string) => { vistos.push(a); return { ok: true, a }; };
    await m.SunsuDatos.leerOPedir("getDashboard", { periodo: "hoy" }, red);
    vistos.length = 0;
    m.SunsuDatos._mem.forEach((e) => { e.t = 0; });
    await m.SunsuDatos.calentar(red, [
      ["tk_historial", {}], ["cl_list", {}], ["mcprod_list", {}], ["rcp_lista", {}], ["cmpb_lista", {}],
      ["gcb_lista", {}], ["pq_lista", {}], ["cj_resumen", {}], ["pg_lista", {}], ["getDashboard", { periodo: "hoy" }],
    ]);
    assert.deepEqual(vistos, ["getDashboard"]);
    assert.equal(vistos.includes("cl_list"), false);
    assert.equal(vistos.includes("tk_historial"), false);
  });

  it("el código de calentar usa rutaKeys, ignora semillas y espera 60 s", () => {
    assert.match(datosSrc, /function calentar\(red, _semillas\)/);
    assert.match(datosSrc, /rutaKeys\.forEach/);
    assert.match(datosSrc, /ultCalentar < 60000/);
    assert.doesNotMatch(datosSrc, /\(semillas \|\| \[\]\)\.forEach/);
    assert.match(html, /SunsuDatos\.calentar\(apiRed\)/);
    assert.doesNotMatch(html, /calentar\(apiRed, semillasPrecarga\(\)\)/);
  });
});

describe("Dashboard: ok:true pinta y el error deja Reintentar", () => {
  it("renderInicio pide getDashboard por api, exige ok y nunca se queda en el esqueleto", () => {
    assert.match(screens, /if\(typeof api==='function'\) p=Promise\.resolve\(api\('getDashboard', Object\.assign\(\{\}, body, \{fresco:1\}\)\)\)/, "DEV-156: el Dashboard pide el dato fresco");
    assert.match(screens, /function _dashRespuestaOk\(/);
    assert.match(screens, /d\.ok!==true/);
    assert.match(screens, /_pintaDashboard\(c,d,st\)/);
    assert.match(screens, /data-sunsu-reintentar/);
    assert.match(screens, /_dashSigueVivo/);
    assert.match(screens, /c\.innerHTML=_dashSkeleton\(\)/);
    assert.match(screens, /function dashCopiaDeOtroDia\(|function _dashCopiaVigente\(/);
    assert.match(html, /function dashCopiaDeOtroDia\(/);
  });

  it("si getDashboard responde ok:true se pinta; si falla se muestra Reintentar", async () => {
    const hoy = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Guayaquil", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    const box: { innerHTML: string; querySelector: (s: string) => unknown; isConnected: boolean } = {
      innerHTML: "",
      isConnected: true,
      querySelector: (s: string) => (box.innerHTML.includes("sk-kpi") && /sk/.test(s) ? {} : null),
    };
    const sandbox: Record<string, unknown> = {
      console, Date, Intl, JSON, String, Promise, setTimeout, clearTimeout,
      document: { getElementById: (id: string) => (id === "content" ? box : null) },
      window: { sunsuCuentaCache: () => "emi" },
      localStorage: { getItem: () => null, setItem() {} },
      _dashSt: { periodo: "hoy", desde: hoy, hasta: hoy, prodTab: "val" },
      _dE: (s: unknown) => String(s ?? ""),
      api: async () => ({ ok: true, hoy, desde: hoy, hasta: hoy, periodo: "hoy", actual: { ventaSinIva: 10 }, anterior: {}, historia: [] }),
    };
    vm.createContext(sandbox);
    vm.runInContext(
      [
        extraerFn(screens, "_dashHoyEc"),
        extraerFn(screens, "_dashCuenta"),
        extraerFn(screens, "_dashBody"),
        extraerFn(screens, "_dashCacheKey"),
        extraerFn(screens, "_dashCopiaVigente"),
        extraerFn(screens, "_dashCacheGet"),
        extraerFn(screens, "_dashCacheSet"),
        extraerFn(screens, "_dashSkeleton"),
        extraerFn(screens, "_dashPedir"),
        extraerFn(screens, "_dashErrorHtml"),
        extraerFn(screens, "_dashSigueVivo"),
        extraerFn(screens, "_dashRespuestaOk"),
        "var _dashGen=0; var _dashInflight={};",
        extraerFn(screens, "renderInicio"),
        "function _dashCss(){}",
        "function _pintaDashboard(c,d){ c.innerHTML='<div class=\"dsh-wrap\"><div class=\"dsh-kpi\">'+d.actual.ventaSinIva+'</div></div>'; }",
        "function renderInicioLegacy(){}",
      ].join("\n"),
      sandbox,
    );
    (sandbox as { renderInicio: (c: unknown) => void }).renderInicio(box);
    await new Promise((r) => setTimeout(r, 30));
    assert.match(box.innerHTML, /dsh-kpi/);
    assert.doesNotMatch(box.innerHTML, /sk-kpi/);

    (sandbox as { api: () => Promise<unknown> }).api = async () => ({ error: "sin red", red: true });
    box.innerHTML = "";
    (sandbox as { renderInicio: (c: unknown) => void }).renderInicio(box);
    await new Promise((r) => setTimeout(r, 30));
    assert.match(box.innerHTML, /Reintentar/);
    assert.doesNotMatch(box.innerHTML, /sk-kpi/);
  });
});

describe("banner de actualización obligatorio", () => {
  it("no hay × ni dismissed; Actualizar sigue; CACHE JSONFIX igual en SW e index", () => {
    const upd = html.slice(html.indexOf("window.SunsuUpdate ="), html.indexOf("function mostrarNuevaVersion"));
    assert.doesNotMatch(upd, /sunsu-nueva-ver-x/);
    assert.doesNotMatch(upd, /function dismissed\(/);
    assert.match(upd, /id=\\"sunsu-nueva-ver-btn\\">Actualizar/);
    assert.match(upd, /t\.n >= 2/);
    assert.match(upd, /sunsu\.upd\.try/);
    assert.match(file("sw.js"), /const CACHE = "sunsu-2026-12-23-PAGO-DIRECTO-SALDO"/);
    assert.match(html, /window\.SUNSU_CACHE = "sunsu-2026-12-23-PAGO-DIRECTO-SALDO"/);
    assert.match(html, /mc-datos\.js\?v=20261219fastapi/);
    assert.match(html, /beta-screens\.js\?v=20261224dashfresco/);
  });
});

const MSG_DATOS = "El servidor de datos no responde en este momento. Inténtalo de nuevo.";
const HTML522 = "<!DOCTYPE html> Error 522";

function montarApiRedSinDedupe(fetchImpl: () => Promise<Response>) {
  const sandbox: Record<string, unknown> = {
    console, Promise, JSON, Date, Math, Object, Array, String, Number, Map, Error,
    AbortController, setTimeout, clearTimeout,
    API: "https://api.test/",
    API_LIMITE_MS: {},
    STOCK_MUEVE: new Set(),
    state: { vista: null, token: "tok", vistaPrueba: false },
    previewOn: () => false,
    window: { SunsuUpdate: null, MCFmt: null },
    fetch: fetchImpl,
  };
  vm.createContext(sandbox);
  vm.runInContext(
    [
      extraerConst(html, "API_LEE_EXTRA"),
      extraerConst(html, "API_ESCRIBE"),
      extraerFn(html, "lecturaEnVista"),
      extraerFn(html, "sunsuEsLectura"),
      "const MSG_DATOS = " + JSON.stringify(MSG_DATOS) + ";",
      extraerFn(html, "sunsuCuerpoSucio"),
      extraerFn(html, "sunsuDebeReintentar"),
      extraerFn(html, "reintentarLectura").replace("1500 + Math.round(Math.random() * 1000)", "20"),
      extraerFn(html, "apiRedSinDedupe"),
    ].join("\n"),
    sandbox,
  );
  return sandbox as {
    apiRedSinDedupe: (a: string, b: Record<string, unknown>) => Promise<Record<string, unknown>>;
  };
}

describe("P0 JSONFIX: JSON 200 con montos 520–530 no se tira a la basura", () => {
  it("apiRedSinDedupe parsea JSON primero y solo mira sunsuCuerpoSucio si el parseo falla", () => {
    const src = extraerFn(html, "apiRedSinDedupe");
    const iParse = src.indexOf("JSON.parse(text)");
    const iSucio = src.indexOf("sunsuCuerpoSucio(text)");
    assert.ok(iParse >= 0, "falta JSON.parse(text)");
    assert.ok(iSucio > iParse, "sunsuCuerpoSucio(text) tiene que ir DESPUÉS de JSON.parse");
    assert.match(src, /catch \{\s*if \(sunsuCuerpoSucio\(text\)\)/);
    assert.doesNotMatch(src, /let data;\s*if \(sunsuCuerpoSucio\(text\)\)/);
    assert.match(src, /data\.ok !== true/);
    assert.match(src, /sunsuCuerpoSucio\(data\.error \|\| data\.message \|\| ""\)/);
  });

  it("HTTP 200 con JSON válido y montos 526.08 / 520 / 521.99 / 530.41 y codigo 503 se devuelve intacto", async () => {
    const payload = {
      ok: true,
      valFac: 526.08,
      giftSaldo: 520,
      total: 521.99,
      val: 530.41,
      codigo: "503",
      items: [{ giftSaldo: 520, total: 525.21 }],
    };
    let viajes = 0;
    const api = montarApiRedSinDedupe(async () => {
      viajes++;
      return new Response(JSON.stringify(payload), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const r = await api.apiRedSinDedupe("getDashboard", { periodo: "hoy" });
    assert.equal(viajes, 1, "un JSON 200 no puede reintentarse");
    assert.equal(r.ok, true);
    assert.equal(r.error, undefined);
    assert.equal(r.red, undefined);
    assert.equal(r.transitorio, undefined);
    assert.equal(r.valFac, 526.08);
    assert.equal(r.giftSaldo, 520);
    assert.equal(r.total, 521.99);
    assert.equal(r.val, 530.41);
    assert.equal(r.codigo, "503");
    assert.deepEqual(r.items, payload.items);
  });

  it("cl_list HTTP 200 con saldos 520–530 tampoco se descarta", async () => {
    const payload = {
      ok: true,
      items: [
        { codigo: "C-1", giftSaldo: 520, total: 521.99 },
        { codigo: "C-2", giftSaldo: 12, total: 525.21 },
      ],
    };
    let viajes = 0;
    const api = montarApiRedSinDedupe(async () => {
      viajes++;
      return new Response(JSON.stringify(payload), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const r = await api.apiRedSinDedupe("cl_list", { _sinReintento: true });
    assert.equal(viajes, 1);
    assert.equal(r.ok, true);
    assert.equal(r.error, undefined);
    assert.deepEqual(r.items, payload.items);
  });

  it("HTML no-JSON <!DOCTYPE html> Error 522 sigue devolviendo MSG_DATOS transitorio", async () => {
    const api = montarApiRedSinDedupe(async () => new Response(HTML522, { status: 200, headers: { "Content-Type": "text/html" } }));
    const r = await api.apiRedSinDedupe("getDashboard", { periodo: "hoy", _sinReintento: true });
    assert.equal(r.error, MSG_DATOS);
    assert.equal(r.red, true);
    assert.equal(r.transitorio, true);
    assert.equal(r.ok, undefined);
  });

  it("JSON de error { error: \"sesiones 522 <!DOCTYPE html>\" } se normaliza a MSG_DATOS", async () => {
    const api = montarApiRedSinDedupe(async () => new Response(
      JSON.stringify({ error: "sesiones 522 <!DOCTYPE html>" }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    ));
    const r = await api.apiRedSinDedupe("cl_get", { key: "C-1", _sinReintento: true });
    assert.equal(r.error, MSG_DATOS);
    assert.equal(r.red, true);
    assert.equal(r.transitorio, true);
    assert.doesNotMatch(String(r.error), /<!DOCTYPE|522|sesiones/i);
  });
});
