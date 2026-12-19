// DEV-100 (Emilia 12/12/2026, «arregla de profundo»): el api pedía las tablas una detrás de otra. Ahora aprende qué tablas lee
// cada acción y las pide en paralelo al empezar el pedido; los datos son siempre del pedido y una escritura vacía la memoria.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SupabaseDb, tablasAprendidas, _olvidarAprendido } from "./db.ts";

function fakeFetch(log: string[], datos: Record<string, unknown[]>, retraso = 20) {
  let enVuelo = 0, maxVuelo = 0;
  const f = async (url: string, init?: RequestInit) => {
    const u = new URL(url);
    const t = decodeURIComponent(u.pathname.split("/").pop() || "");
    log.push((init?.method || "GET") + " " + t);
    enVuelo++; maxVuelo = Math.max(maxVuelo, enVuelo);
    await new Promise((r) => setTimeout(r, retraso));
    enVuelo--;
    if (init?.method === "POST") return new Response("{}", { status: 200 });
    const rows = datos[t] || [];
    return new Response(JSON.stringify(rows), { status: 200, headers: { "content-range": "0-" + Math.max(0, rows.length - 1) + "/" + rows.length } });
  };
  return { f: f as unknown as typeof fetch, max: () => maxVuelo };
}

describe("DEV-100 precarga en paralelo del api", () => {
  it("la segunda vez, las tablas de la acción se piden en paralelo al empezar y no se repiten", async () => {
    _olvidarAprendido();
    const datos = { sesiones: [{ token: "t" }], app_usuarios: [{ id: 1 }], tickets: [{ id: 1 }], beta_tickets: [{ clave: "a" }] };
    const log1: string[] = [];
    const a = fakeFetch(log1, datos);
    const db1 = new SupabaseDb("https://x.supabase.co", "k", a.f).activarMemo();
    db1.precargar("tk_get");
    for (const t of ["sesiones", "app_usuarios", "tickets", "beta_tickets"]) await db1.all(t);
    db1.aprender("tk_get");
    assert.deepEqual(new Set(tablasAprendidas("tk_get")), new Set(["sesiones", "app_usuarios", "tickets", "beta_tickets"]));
    const log2: string[] = [];
    const b = fakeFetch(log2, datos, 30);
    const db2 = new SupabaseDb("https://x.supabase.co", "k", b.f).activarMemo();
    const t0 = Date.now();
    assert.equal(db2.precargar("tk_get"), 4);
    for (const t of ["sesiones", "app_usuarios", "tickets", "beta_tickets"]) await db2.all(t);
    assert.ok(Date.now() - t0 < 100, "en paralelo, no 4×30 ms");
    assert.equal(log2.filter((x) => x === "GET tickets").length, 1);
    assert.ok(b.max() >= 4);
  });
  it("una escritura vacía la memoria: lo leído después es nuevo", async () => {
    _olvidarAprendido();
    const datos: Record<string, unknown[]> = { tickets: [{ id: 1, v: 1 }] };
    const log: string[] = [];
    const a = fakeFetch(log, datos);
    const db = new SupabaseDb("https://x.supabase.co", "k", a.f).activarMemo();
    db.all("tickets"); db.aprender("x"); db.precargar("x");
    assert.equal((await db.all("tickets"))[0].v, 1);
    datos.tickets = [{ id: 1, v: 2 }];
    await db.write("yo", "tickets", "update", { id: 1 }, { v: 2 });
    assert.equal((await db.all("tickets"))[0].v, 2);
  });
  it("nunca precarga app_archivos ni audit_log, y nada para login/version/portal", async () => {
    _olvidarAprendido();
    const log: string[] = [];
    const a = fakeFetch(log, {});
    const db = new SupabaseDb("https://x.supabase.co", "k", a.f).activarMemo();
    await assert.rejects(() => db.all("app_archivos"), /app_archivos no se lee completa/);
    await db.all("audit_log"); await db.all("tickets");
    db.aprender("acc");
    assert.deepEqual(tablasAprendidas("acc"), ["tickets"]);
    assert.deepEqual(tablasAprendidas("login"), []);
    assert.deepEqual(tablasAprendidas("portal_x"), []);
    assert.deepEqual(new Set(tablasAprendidas("nueva")), new Set(["sesiones", "app_usuarios", "app_modulos", "app_usuario_permisos", "beta_cliente_alias"]));
  });
  it("como máximo 10 pedidos a la vez", async () => {
    _olvidarAprendido();
    const log: string[] = [];
    const a = fakeFetch(log, {}, 15);
    const db = new SupabaseDb("https://x.supabase.co", "k", a.f).activarMemo();
    for (let i = 0; i < 25; i++) await db.all("t" + i);
    db.aprender("muchas");
    const db2 = new SupabaseDb("https://x.supabase.co", "k", fakeFetch([], {}, 15).f).activarMemo();
    const c = fakeFetch([], {}, 15);
    const db3 = new SupabaseDb("https://x.supabase.co", "k", c.f).activarMemo();
    db3.precargar("muchas");
    for (let i = 0; i < 25; i++) await db3.all("t" + i);
    assert.ok(c.max() <= 10 && c.max() >= 5, "max " + c.max());
    void db2;
  });
});
