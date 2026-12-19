// 17/12/2026: un 522 de Cloudflare no puede volver a pintar <!DOCTYPE en la ficha de una clienta,
// ni dejar la petición colgada ~20 s sin reintento.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import vm from "node:vm";
import { SupabaseDb } from "./db.ts";
import {
  ErrorTransitorio,
  MSG_DATOS,
  UPSTREAM_TIMEOUT_MS,
  empaquetarRespuesta,
  esMensajeUpstream,
  respuestaErrorApi,
} from "./upstream.ts";

const root = new URL("../../../", import.meta.url);
const file = (f: string) => readFileSync(new URL(f, root), "utf8");
const HTML522 = "<!DOCTYPE html><html lang=\"en\"><head><title>sunsu-spa.supabase.co | 522: Connection timed out</title></head><body>Cloudflare</body></html>";
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));

function silencio<T>(fn: () => Promise<T> | T): Promise<T> {
  const orig = console.error;
  console.error = () => {};
  return Promise.resolve()
    .then(fn)
    .finally(() => { console.error = orig; });
}

function http(status: number, body: string, headers: Record<string, string> = {}) {
  return new Response(body, { status, headers });
}

describe("backend: 522 / 5xx / HTML de Supabase", () => {
  it("el tope de PostgREST cabe entre 8 y 10 segundos", () => {
    assert.ok(UPSTREAM_TIMEOUT_MS >= 8000 && UPSTREAM_TIMEOUT_MS <= 10000);
  });

  it("all() con HTTP 522 y HTML lanza un error corto, y el HTML solo va al log", async () => {
    const logs: string[] = [];
    const orig = console.error;
    console.error = (...a: unknown[]) => { logs.push(a.map(String).join(" ")); };
    const db = new SupabaseDb("https://x.supabase.co", "k", async () => http(522, HTML522));
    try {
      await assert.rejects(() => db.all("sesiones"), (e: unknown) => {
        assert.ok(e instanceof ErrorTransitorio);
        assert.equal((e as Error).message, MSG_DATOS);
        assert.equal((e as { transitorio?: boolean }).transitorio, true);
        assert.equal((e as { red?: boolean }).red, true);
        assert.doesNotMatch((e as Error).message, /<!DOCTYPE|<html|Cloudflare|522/i);
        return true;
      });
    } finally { console.error = orig; }
    const log = logs.join("\n");
    assert.match(log, /522/);
    assert.match(log, /DOCTYPE|html/i);
    assert.doesNotMatch(MSG_DATOS, /<!DOCTYPE|<html/i);
  });

  it("consultar, write, rpc y un 200 con cuerpo HTML tampoco devuelven el HTML", async () => {
    await silencio(async () => {
      const db = new SupabaseDb("https://x.supabase.co", "k", async () => http(503, HTML522));
      await assert.rejects(() => db.consultar("sesiones", { limite: 10 }), (e: unknown) => e instanceof ErrorTransitorio && (e as Error).message === MSG_DATOS);
      await assert.rejects(() => db.write("ana", "tickets", "update", { id: 1 }, { v: 2 }), (e: unknown) => e instanceof ErrorTransitorio);
      await assert.rejects(() => db.rpc("app_write", {}), (e: unknown) => e instanceof ErrorTransitorio);
      const html200 = new SupabaseDb("https://x.supabase.co", "k", async () => http(200, HTML522, { "content-range": "*/0" }));
      await assert.rejects(() => html200.archivo("A1"), (e: unknown) => {
        assert.doesNotMatch((e as Error).message, /<!DOCTYPE|<html/i);
        return e instanceof ErrorTransitorio;
      });
    });
  });

  it("un 502/504 y un corte de red son transitorios; un 400 JSON se conserva", async () => {
    await silencio(async () => {
      const caido = new SupabaseDb("https://x.supabase.co", "k", async () => http(504, "gateway timeout"));
      await assert.rejects(() => caido.all("clientes"), (e: unknown) => e instanceof ErrorTransitorio && !(e as Error).message.includes("gateway"));
      const red = new SupabaseDb("https://x.supabase.co", "k", async () => { throw new Error("connect ETIMEDOUT"); });
      await assert.rejects(() => red.all("clientes"), (e: unknown) => e instanceof ErrorTransitorio && (e as Error).message === MSG_DATOS);
      const malo = new SupabaseDb("https://x.supabase.co", "k", async () => http(400, '{"message":"column x"}'));
      await assert.rejects(() => malo.all("tickets"), (e: unknown) => {
        assert.equal(e instanceof ErrorTransitorio, false);
        assert.match((e as Error).message, /tickets 400/);
        assert.match((e as Error).message, /column x/);
        return true;
      });
    });
  });

  it("el timeout corta la llamada muy por debajo de los ~20 s de Cloudflare", async () => {
    const db = new SupabaseDb("https://x.supabase.co", "k", (_url, init) => new Promise((_res, rej) => {
      const sig = init?.signal;
      if (!sig) { rej(new Error("sin signal")); return; }
      sig.addEventListener("abort", () => {
        const e = new Error("The operation was aborted");
        e.name = "AbortError";
        rej(e);
      });
    }), 80);
    const t0 = Date.now();
    await silencio(() => assert.rejects(() => db.all("sesiones"), (e: unknown) => e instanceof ErrorTransitorio));
    const ms = Date.now() - t0;
    assert.ok(ms < 1500, "tardó " + ms + " ms");
    assert.ok(ms >= 40, "cortó demasiado pronto: " + ms);
  });

  it("el api responde 503 con el mensaje corto, nunca el HTML, y un error de negocio sigue en 200", () => {
    const pub = respuestaErrorApi(new Error("sesiones 522 " + HTML522));
    assert.equal(pub.status, 503);
    assert.equal(pub.body.error, MSG_DATOS);
    assert.equal(pub.body.transitorio, true);
    assert.equal(pub.body.red, true);
    assert.doesNotMatch(JSON.stringify(pub.body), /<!DOCTYPE|<html|Cloudflare/i);

    const negocio = respuestaErrorApi(new Error("actor requerido"));
    assert.equal(negocio.status, 200);
    assert.equal(negocio.body.error, "actor requerido");
    assert.equal(negocio.body.transitorio, undefined);

    const logs: string[] = [];
    const orig = console.error;
    console.error = (...a: unknown[]) => { logs.push(a.map(String).join(" ")); };
    let packed: ReturnType<typeof empaquetarRespuesta>;
    try { packed = empaquetarRespuesta({ ok: false, error: "sesiones 522 " + HTML522 }); }
    finally { console.error = orig; }
    assert.equal(packed!.status, 503);
    assert.equal((packed!.data as { error: string }).error, MSG_DATOS);
    assert.equal((packed!.data as { transitorio: boolean }).transitorio, true);
    assert.doesNotMatch(JSON.stringify(packed!.data), /DOCTYPE/);
    assert.match(logs.join("\n"), /DOCTYPE|522/);

    assert.equal(empaquetarRespuesta({ error: "Inicia sesión", auth_error: true }).status, 401);
    assert.equal(empaquetarRespuesta({ ok: true, clientes: [] }).status, 200);
    assert.equal(esMensajeUpstream("No se encontró la clienta"), false);
  });

  it("index.ts usa el empaquetado 503 y ya no reenvía e.message crudo", () => {
    const src = file("supabase/functions/api/index.ts");
    assert.match(src, /empaquetarRespuesta\(data\)/);
    assert.match(src, /respuestaErrorApi\(e\)/);
    assert.match(src, /json\(pub\.body, pub\.status\)/);
    assert.doesNotMatch(src, /return json\(\{ error: e instanceof Error \? e\.message : String\(e\) \}\)/);
    const db = file("supabase/functions/api/db.ts");
    assert.doesNotMatch(db, /\$\{table\} \$\{res\.status\} \$\{await res\.text\(\)\}/);
    assert.match(db, /UPSTREAM_TIMEOUT_MS|timeoutMs/);
  });
});

function helpersFront() {
  const html = file("index.html");
  const i = html.indexOf('const MSG_DATOS = "El servidor de datos no responde');
  const j = html.indexOf("function sunsuHayCopiaPintada");
  assert.ok(i > 0 && j > i);
  const src = html.slice(i, j);
  const prelude = `
    function sunsuEsLectura(a) { return /(_get|_list|_lista)$/.test(String(a)) || a === "cl_get" || a === "cl_list"; }
    var API_ESCRIBE = /(guardar|crear|borrar)/i;
    var STOCK_MUEVE = new Set();
  `;
  const esc = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] || c));
  return new Function("esc", prelude + src + "\nreturn { sunsuMsgError, sunsuEsTransitorio, sunsuErrorHtml, sunsuDebeReintentar, MSG_DATOS };")(esc) as {
    sunsuMsgError: (s: unknown) => string;
    sunsuEsTransitorio: (d: unknown) => boolean;
    sunsuErrorHtml: (d: unknown) => string;
    sunsuDebeReintentar: (status: number, data: unknown, accion: string, body: Record<string, unknown>) => boolean;
    MSG_DATOS: string;
  };
}

describe("frontend: no mostrar HTML y reintentar lecturas", () => {
  const H = helpersFront();

  it("traduce HTML y códigos 52x/502/503/504 a un mensaje corto, con botón Reintentar", () => {
    const sucio = "sesiones 522 " + HTML522;
    assert.equal(H.sunsuMsgError(sucio), MSG_DATOS);
    assert.equal(H.sunsuMsgError("bad gateway 502"), MSG_DATOS);
    assert.equal(H.sunsuMsgError("504"), MSG_DATOS);
    assert.equal(H.sunsuMsgError("No se encontró la clienta"), "No se encontró la clienta");
    const html = H.sunsuErrorHtml({ error: sucio, transitorio: true, red: true });
    assert.match(html, /Reintentar/);
    assert.match(html, /data-sunsu-reintentar/);
    assert.match(html, new RegExp(MSG_DATOS.replace(/[.]/g, "\\.")));
    assert.doesNotMatch(html, /<!DOCTYPE|<html|Cloudflare/i);
    const negocio = H.sunsuErrorHtml({ error: "No se encontró la clienta" });
    assert.doesNotMatch(negocio, /Reintentar/);
    assert.match(negocio, /No se encontró la clienta/);
  });

  it("reintenta lecturas con 5xx, marca transitoria o HTML, y no reintenta escrituras ni el 4.º intento", () => {
    const body = {};
    assert.equal(H.sunsuDebeReintentar(200, { error: "sesiones 522 " + HTML522 }, "cl_get", body), true);
    assert.equal(H.sunsuDebeReintentar(200, { error: MSG_DATOS, transitorio: true, red: true }, "cl_get", body), true);
    assert.equal(H.sunsuDebeReintentar(503, { error: MSG_DATOS }, "cl_list", body), true);
    assert.equal(H.sunsuDebeReintentar(522, { error: HTML522 }, "cl_get", body), true);
    assert.equal(H.sunsuDebeReintentar(200, { error: "No se encontró" }, "cl_get", body), false);
    assert.equal(H.sunsuDebeReintentar(503, { error: MSG_DATOS, transitorio: true }, "cl_guardar", body), false);
    assert.equal(H.sunsuDebeReintentar(503, { transitorio: true }, "cl_get", { _reintento: 1 }), false);
    assert.equal(H.sunsuDebeReintentar(503, { transitorio: true }, "cl_get", { _reintento: 3 }), false);
    assert.equal(H.sunsuDebeReintentar(503, { transitorio: true }, "cl_get", { _sinReintento: true }), false);
    assert.match(file("index.html"), /red: true, transitorio: true/);
    assert.match(file("index.html"), /Tu sesión se conserva/);
  });

  it("la ficha de la clienta no pinta el HTML y deja Reintentar y Volver", async () => {
    const sandbox: Record<string, unknown> = {
      console,
      esc: (s: unknown) => String(s ?? ""),
      api: async () => ({ error: "sesiones 522 " + HTML522, transitorio: true, red: true }),
      document: {
        getElementById: () => null,
        createElement: () => ({ id: "", textContent: "" }),
        head: { appendChild() {} },
      },
    };
    sandbox.window = sandbox;
    sandbox.sunsuErrorHtml = H.sunsuErrorHtml;
    sandbox.sunsuMsgError = H.sunsuMsgError;
    vm.runInNewContext(file("mc-clientes.js"), sandbox);
    const MC = sandbox.MCClientes as { render: (r: { sub: string; id: string }) => Promise<string> };
    const out = await MC.render({ sub: "c", id: "C-B00064" });
    assert.match(out, /Reintentar/);
    assert.match(out, /Volver a la lista/);
    assert.match(out, /El servidor de datos no responde/);
    assert.doesNotMatch(out, /<!DOCTYPE|<html|Cloudflare|sesiones 522/i);
    const maestro = file("mc-maestro.js");
    assert.match(maestro, /function errPane/);
    assert.match(maestro, /sunsuErrorHtml/);
  });
});

describe("mc-datos: copia local si el servidor no responde", () => {
  const datosSrc = file("mc-datos.js");
  function montar(cuentaIni = "ana") {
    let cuenta = cuentaIni;
    const ctx: Record<string, unknown> = {
      console, setTimeout, clearTimeout, Promise, JSON, Date, Math, Object, Array, String, Number, Map, Set, Error,
    };
    ctx.window = ctx;
    ctx.sunsuCuentaCache = () => cuenta;
    ctx.sunsuEsLectura = (a: string) => /(_lista|_list|_historial|_get)$/.test(a);
    vm.createContext(ctx);
    vm.runInContext(datosSrc, ctx);
    return {
      D: ctx.SunsuDatos as {
        hidratar: () => Promise<void>;
        nuevaRuta: () => void;
        leerOPedir: (a: string, b: Record<string, unknown>, red: (a: string, b: Record<string, unknown>) => Promise<unknown>) => Promise<Record<string, unknown>>;
        trasEscritura: (red: (a: string, b: Record<string, unknown>) => Promise<unknown>) => void;
        _mem: Map<string, { t: number; d: unknown }>;
      },
      ctx,
    };
  }

  it("con copia guardada, un 522 muestra esa copia y un aviso, no la pantalla de error", async () => {
    const m = montar();
    await m.D.hidratar();
    m.D.nuevaRuta();
    await m.D.leerOPedir("cl_get", { key: "C-B00064" }, async () => ({ ok: true, key: "C-B00064", codigo: "C-B00064", datos: { nombres: "Pedro" } }));
    m.D._mem.forEach((e) => { e.t = 0; });
    let n = 0;
    const d = await m.D.leerOPedir("cl_get", { key: "C-B00064" }, async () => {
      n++;
      return { error: "sesiones 522 " + HTML522, transitorio: true, red: true };
    });
    await tick(30);
    assert.equal(d.codigo, "C-B00064");
    assert.equal(d.error, undefined);
    assert.ok(n >= 1);
    assert.match(String(m.ctx.__sunsuAvisoRed || ""), /última copia guardada/);
    assert.doesNotMatch(JSON.stringify(d), /DOCTYPE/);
  });

  it("sin copia, el error sigue llegando a la pantalla (para el botón Reintentar)", async () => {
    const m = montar();
    await m.D.hidratar();
    const d = await m.D.leerOPedir("cl_get", { key: "C-B00064" }, async () => ({ error: "sesiones 522 " + HTML522, transitorio: true, red: true }));
    assert.match(String(d.error), /522/);
    assert.equal(m.ctx.__sunsuAvisoRed || "", "");
  });

  it("después de guardar, el stock que no puede revalidarse vuelve a la última copia", async () => {
    const m = montar();
    await m.D.hidratar();
    m.D.nuevaRuta();
    await m.D.leerOPedir("rcp_lista", {}, async () => ({ ok: true, stock: 5 }));
    m.D.trasEscritura(async () => ({ error: HTML522, transitorio: true, red: true }));
    const d = await m.D.leerOPedir("rcp_lista", {}, async () => ({ error: "504 gateway", transitorio: true, red: true }));
    assert.equal(d.stock, 5);
    assert.equal(d.error, undefined);
    assert.match(String(m.ctx.__sunsuAvisoRed || ""), /última copia/);
  });
});
