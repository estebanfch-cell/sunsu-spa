// 19/12/2026: el api ya no precarga 5 tablas enteras en cada pedido (HTTP 503/546).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it, beforeEach } from "node:test";
import { SupabaseDb, tablasAprendidas, _olvidarAprendido } from "./db.ts";
import { handle } from "./handlers.ts";
import { loadSes, type Ctx } from "./lib.ts";
import { activarCacheProceso, desactivarCacheProceso, olvidarCacheProceso } from "./cache_proceso.ts";
import "./erp_api.ts";
import "./tk109_api.ts";
import "./clientes_beta_api.ts";
import type { Row } from "./domain.ts";

const root = new URL("../../../", import.meta.url);
const file = (f: string) => readFileSync(new URL(f, root), "utf8");

function mundo(datos: Record<string, Row[]>) {
  const urls: string[] = [];
  const f = (async (url: string, init?: RequestInit) => {
    urls.push(String(url));
    if ((init?.method || "GET") === "POST") return new Response("{}", { status: 200 });
    const u = new URL(url);
    const tabla = decodeURIComponent(u.pathname.split("/").pop() || "");
    let rows = [...(datos[tabla] || [])];
    const and = u.searchParams.get("and") || "";
    const eqs = [...and.matchAll(/([a-z_]+)\.eq\.([^,)]+)/g)];
    for (const m of eqs) rows = rows.filter((r) => String(r[m[1]] ?? "") === decodeURIComponent(m[2].replace(/^"|"$/g, "")));
    const rango = (init?.headers && (init.headers as Record<string, string>).Range) || "";
    if (rango) {
      const [a, b] = rango.split("-").map(Number);
      if (Number.isFinite(a) && Number.isFinite(b)) rows = rows.slice(a, b + 1);
    }
    return new Response(JSON.stringify(rows), { status: 200, headers: { "content-range": `0-${Math.max(0, rows.length - 1)}/${rows.length}` } });
  }) as unknown as typeof fetch;
  const db = new SupabaseDb("https://x.supabase.co", "k", f).activarMemo();
  return { db, urls, fetch: f };
}

function ctxDe(db: SupabaseDb): Ctx {
  return { db, now: new Date("2026-12-19T16:00:00Z"), env: {}, fetchImpl: fetch, legacyLogin: async () => ({}) } as Ctx;
}

function semilla(): Record<string, Row[]> {
  return {
    sesiones: [
      { token: "tok-dani", uid: "dani", rol: "cosmetologa", name: "Daniela", exp: "2099-01-01T00:00:00.000Z" },
      { token: "tok-otra", uid: "emi", rol: "admin", name: "Emi", exp: "2099-01-01T00:00:00.000Z" },
    ],
    app_usuarios: [
      { id: "dani", nombre: "Daniela Mora", short: "Daniela", rol: "cosmetologa", color: "#C4943A", bloqueado: false },
      { id: "emi", nombre: "Emi", short: "Emi", rol: "admin", bloqueado: false },
    ],
    usuarios: [],
    app_modulos: [{ rol: "cosmetologa", modulo: "tickets", acceso: "propio" }, { rol: "cosmetologa", modulo: "clientes", acceso: "todos" }],
    app_usuario_permisos: [{ uid: "dani", niveles: {}, alcance: {}, flags: {} }],
    beta_cliente_alias: [{ id: 1, tipo: "alias", clave: "n:vieja", destino: "n:nueva" }],
    cosmetologas: [{ id: "dani", nombre: "Daniela Mora", es_cosmetologa: true }],
    beta_credenciales: [],
    catalogo: [],
    tickets: [],
    clientas_registro: [],
    beta_clientes: [],
    paquetes: [],
    gift_cards: [],
  };
}

function tablaDe(url: string): string {
  try { return decodeURIComponent(new URL(url).pathname.split("/").pop() || ""); } catch { return ""; }
}
function esAllSinFiltro(url: string, tabla: string): boolean {
  if (tablaDe(url) !== tabla) return false;
  const u = new URL(url);
  return !u.searchParams.get("and") && !u.search.includes(".eq.");
}

describe("preload puntual: ping y sesión por fila", () => {
  beforeEach(() => {
    desactivarCacheProceso();
    olvidarCacheProceso();
    _olvidarAprendido();
    activarCacheProceso();
  });

  it("ping no precarga tablas ni pega a la base", async () => {
    assert.deepEqual(tablasAprendidas("ping"), []);
    const a = mundo(semilla());
    assert.equal(a.db.precargar("ping"), 0);
    const t0 = Date.now();
    const r = await handle("ping", { token: "tok-dani" }, ctxDe(a.db)) as Row;
    assert.equal(r.ok, true);
    assert.ok(Date.now() - t0 < 100, "ping responde en <100 ms");
    assert.equal(a.urls.length, 0, "ping hace 0 consultas");
    assert.equal(a.db.llamadas, 0);
  });

  it("whoami lee sesión y usuario por fila, no baja alias ni tablas enteras de auth", async () => {
    const a = mundo(semilla());
    a.db.precargar("whoami");
    const r = await handle("whoami", { token: "tok-dani" }, ctxDe(a.db)) as Row;
    assert.equal(r.ok, true);
    assert.equal((r.user as Row).id, "dani");
    const ses = a.urls.filter((u) => tablaDe(u) === "sesiones");
    const usr = a.urls.filter((u) => tablaDe(u) === "app_usuarios");
    assert.ok(ses.length >= 1, "lee la sesión");
    assert.ok(ses.every((u) => /token\.eq\.tok-dani/.test(u) || /token=eq\.tok-dani/.test(u)), ses.join("\n"));
    assert.ok(!ses.some((u) => esAllSinFiltro(u, "sesiones")), "sesiones no se baja entera");
    assert.ok(usr.length >= 1, "lee el usuario");
    assert.ok(usr.every((u) => /id\.eq\.dani|usuario\.eq\.dani|id=eq\.dani/.test(u)), usr.join("\n"));
    assert.ok(!usr.some((u) => esAllSinFiltro(u, "app_usuarios")), "app_usuarios no se baja entera");
    assert.ok(!a.urls.some((u) => tablaDe(u) === "beta_cliente_alias"), "whoami no toca alias");
    const perm = a.urls.filter((u) => tablaDe(u) === "app_usuario_permisos");
    assert.ok(perm.every((u) => /uid\.eq\.dani|uid=eq\.dani/.test(u)), perm.join("\n"));
    assert.ok(!perm.some((u) => esAllSinFiltro(u, "app_usuario_permisos")));
  });

  it("loadSes no usa all:sesiones ni all:app_usuarios", async () => {
    const a = mundo(semilla());
    const ses = await loadSes(ctxDe(a.db), "tok-dani");
    assert.equal(ses && ses.uid, "dani");
    assert.ok(a.urls.some((u) => tablaDe(u) === "sesiones" && /token\.eq\.tok-dani/.test(u)));
    assert.ok(!a.db.traza.some((x) => x[0] === "all:sesiones" || x[0] === "all:app_usuarios"));
  });

  it("cl_list sí puede leer alias; ping/whoami no", async () => {
    const ping = mundo(semilla());
    await handle("ping", { token: "tok-dani" }, ctxDe(ping.db));
    assert.ok(!ping.urls.some((u) => tablaDe(u) === "beta_cliente_alias"));

    const who = mundo(semilla());
    await handle("whoami", { token: "tok-dani" }, ctxDe(who.db));
    assert.ok(!who.urls.some((u) => tablaDe(u) === "beta_cliente_alias"));

    const lista = mundo(semilla());
    await handle("cl_list", { token: "tok-dani" }, ctxDe(lista.db));
    assert.ok(lista.urls.some((u) => tablaDe(u) === "beta_cliente_alias"), "la lista de clientas sí resuelve alias");
  });

  it("el código ya no declara la precarga global de las 5 tablas", () => {
    const db = file("supabase/functions/api/db.ts");
    assert.doesNotMatch(db, /TABLAS_SESION/);
    assert.match(db, /"sesiones", "app_usuarios", "app_usuario_permisos", "beta_cliente_alias"/);
    assert.match(file("supabase/functions/api/handlers.ts"), /if \(action === "ping"\) return \{ ok: true/);
    assert.doesNotMatch(file("supabase/functions/api/handlers.ts"), /if \(real\) await cargarAlias/);
    assert.match(file("supabase/functions/api/lib.ts"), /token", op: "eq"/);
    assert.match(file("index.html"), /lecturasInflight/);
    assert.match(file("index.html"), /_reintento\) \|\| 0\) >= 1/);
  });
});
