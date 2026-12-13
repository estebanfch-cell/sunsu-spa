// DEV-101: un viaje a la base por pantalla pesada (lote) sin cambiar NINGÚN resultado.
// La equivalencia completa contra la copia de producción (124 casos: admin, cosmetólogas, recepción, tickets ajenos) corre con
// tools/dev101-equivalencia (Postgres + PostgREST locales); aquí van las garantías que la sostienen.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { armarLote, cubrir, LOTES, servir } from "./lote.ts";
import { SupabaseDb } from "./db.ts";

const T = { id: "bigint", n: "integer", ts: "timestamp with time zone", f: "date", txt: "text", u: "uuid", b: "boolean", orig: "jsonb", origin: "text" };
const filas = [
  { id: 1000, n: 2, ts: "2026-12-12T05:00:00+00:00", f: "2026-12-12", txt: "B", u: "aaaaaaaa-0000-4000-8000-000000000001", b: true, orig: { anulado: true }, origin: null },
  { id: 999, n: null, ts: "2026-12-11T23:00:00+00:00", f: "2026-12-11", txt: "a", u: "aaaaaaaa-0000-4000-8000-000000000002", b: false, orig: {}, origin: "test" },
  { id: 1001, n: 1, ts: null, f: null, txt: "", u: null, b: null, orig: null, origin: "" },
];

describe("DEV-101 servir = mismo resultado que PostgREST", () => {
  it("ordena números como números (no como texto) y nulls como Postgres", () => {
    assert.deepEqual(servir(filas, { cols: ["id"], orden: [{ col: "id", desc: true }] }, T)!.rows.map((r) => r.id), [1001, 1000, 999]);
    assert.deepEqual(servir(filas, { cols: ["id"], orden: [{ col: "n" }] }, T)!.rows.map((r) => r.id), [1001, 1000, 999]); // NULLS LAST
    assert.deepEqual(servir(filas, { cols: ["id"], orden: [{ col: "n", desc: true }] }, T)!.rows.map((r) => r.id), [999, 1000, 1001]); // NULLS FIRST
  });
  it("fechas con y sin zona, eq numérico, uuid sin importar mayúsculas, ->>, is_null estricto, not_true", () => {
    const ids = (q: object) => servir(filas, { cols: ["id"], ...q }, T)!.rows.map((r) => r.id);
    assert.deepEqual(ids({ filtros: [{ col: "ts", op: "gte", val: "2026-12-12T00:00:00" }] }), [1000]);
    assert.deepEqual(ids({ filtros: [{ col: "ts", op: "lt", val: "2026-12-12" }] }), [999]);
    assert.deepEqual(ids({ filtros: [{ col: "id", op: "eq", val: "1000" }] }), [1000]);
    assert.deepEqual(ids({ filtros: [{ col: "u", op: "eq", val: "AAAAAAAA-0000-4000-8000-000000000002" }] }), [999]);
    assert.deepEqual(ids({ filtros: [{ col: "orig->>anulado", op: "eq", val: "true" }] }), [1000]);
    assert.deepEqual(ids({ filtros: [{ col: "txt", op: "is_null" }] }), []); // "" no es null en Postgres
    assert.deepEqual(ids({ filtros: [{ col: "b", op: "not_true" }] }), [999, 1001]);
    assert.deepEqual(ids({ filtros: [{ op: "or", de: [{ col: "origin", op: "is_null" }, { col: "origin", op: "neq", val: "test" }] }] }), [1000, 1001]);
    assert.equal(servir(filas, { filtros: [{ col: "id", op: "gte", val: 0 }], limite: 1, contar: true }, T)!.total, 3);
  });
  it("si no puede garantizar el mismo resultado, NO responde (va por la red)", () => {
    assert.equal(servir(filas, { orden: [{ col: "txt" }] }, T), null); // orden de texto = collation de Postgres
    assert.equal(servir(filas, { filtros: [{ op: "palabras", cols: ["txt"], val: ["a"] }] }, T), null); // ilike ≠ JS
    assert.equal(servir(filas, { filtros: [{ col: "txt", op: "gte", val: "a" }] }, T), null);
    assert.equal(servir(filas, { filtros: [{ col: "id", op: "eq", val: "abc" }] }, T), null);
    assert.equal(servir(filas, {}, undefined), null);
  });
  it("una columna que no existe da el mismo error que PostgREST (400), sin viajar", () => {
    assert.throws(() => servir(filas, { filtros: [{ col: "no_existe", op: "eq", val: 1 }] }, T), /no_existe/);
  });
});

describe("DEV-101 cobertura: solo se responde si el lote trae TODO lo que la consulta puede devolver", () => {
  const ent = (o: object) => ({ t: "x", rows: filas, cols: null, ...o }) as never;
  it("eq/in dentro de los valores traídos sí; un valor de más, no", () => {
    const e = [ent({ tipo: "en", col: "id", vals: ["1000", "999"] })];
    assert.ok(cubrir(e, { filtros: [{ col: "id", op: "in", val: [1000, 999] }] }, T));
    assert.equal(cubrir(e, { filtros: [{ col: "id", op: "in", val: [1000, 5] }] }, T), null);
    assert.equal(cubrir(e, { filtros: [{ col: "n", op: "eq", val: 1 }] }, T), null);
  });
  it("or de dos claves cubiertas une filas; rango solo si la consulta queda dentro", () => {
    const e = [ent({ tipo: "en", col: "txt", vals: ["B"] }), ent({ tipo: "en", col: "id", vals: ["999"] }), ent({ tipo: "rango", col: "ts", gte: "2026-12-10", lt: null })];
    assert.ok(cubrir(e, { filtros: [{ op: "or", de: [{ col: "txt", op: "eq", val: "B" }, { col: "id", op: "eq", val: 999 }] }] }, T));
    assert.ok(cubrir(e, { filtros: [{ col: "ts", op: "gte", val: "2026-12-11" }] }, T));
    assert.equal(cubrir(e, { filtros: [{ col: "ts", op: "gte", val: "2026-12-01" }] }, T), null);
  });
  it("entrada con algunas columnas solo sirve si la consulta no pide otras", () => {
    const e = [ent({ tipo: "en", col: "id", vals: ["1000"], cols: ["id", "origin"] })];
    assert.ok(cubrir(e, { cols: ["id"], filtros: [{ col: "id", op: "eq", val: 1000 }] }, T));
    assert.equal(cubrir(e, { filtros: [{ col: "id", op: "eq", val: 1000 }] }, T), null);
    assert.equal(cubrir(e, { cols: ["id", "txt"], filtros: [{ col: "id", op: "eq", val: 1000 }] }, T), null);
  });
});

describe("DEV-101 base de datos: un viaje, y nunca datos viejos", () => {
  const fake = (rpcOk: boolean) => {
    const pedidos: string[] = [];
    const f = (async (url: string, init: { method?: string; body?: string }) => {
      pedidos.push((init?.method || "GET") + " " + String(url).replace("https://x.supabase.co/rest/v1/", "").split("?")[0]);
      if (String(url).includes("/rpc/api_lote_")) {
        if (!rpcOk) return new Response("x", { status: 404 });
        return new Response(JSON.stringify({ ok: true, tipos: { sesiones: { token: "text" }, tickets: T }, e: [{ t: "sesiones", tipo: "todo", rows: [{ token: "a" }] }, { t: "tickets", tipo: "en", col: "id", vals: ["1000"], cols: null, rows: [filas[0]] }] }), { status: 200 });
      }
      if (String(url).includes("/rpc/")) return new Response("null", { status: 200 });
      return new Response(JSON.stringify([filas[0]]), { status: 200, headers: { "content-range": "0-0/1" } });
    }) as unknown as typeof fetch;
    return { f, pedidos };
  };
  const def = { rpc: "api_lote_prueba", todo: ["sesiones"], grandes: [], parciales: ["tickets"], args: () => ({}) };
  it("con lote: la sesión y el ticket salen de la única llamada", async () => {
    const { f, pedidos } = fake(true);
    const db = new SupabaseDb("https://x.supabase.co", "k", f).activarMemo();
    db.iniciarLote(def, { token: "t".repeat(32) });
    assert.deepEqual(await db.all("sesiones"), [{ token: "a" }]);
    assert.equal((await db.consultar("tickets", { cols: ["id"], filtros: [{ col: "id", op: "eq", val: 1000 }] })).rows[0].id, 1000);
    assert.deepEqual(pedidos, ["POST rpc/api_lote_prueba"]);
    assert.equal(db.servidas, 2); // la tabla de sesión y la consulta del ticket
  });
  it("después de guardar algo, todo vuelve a leerse de la base (el lote se descarta)", async () => {
    const { f, pedidos } = fake(true);
    const db = new SupabaseDb("https://x.supabase.co", "k", f).activarMemo();
    db.iniciarLote(def, { token: "t".repeat(32) });
    await db.all("sesiones");
    await db.write("yo", "tickets", "update", { id: 1000 }, { txt: "C" });
    await db.consultar("tickets", { cols: ["id"], filtros: [{ col: "id", op: "eq", val: 1000 }] });
    await db.all("sesiones");
    assert.deepEqual(pedidos, ["POST rpc/api_lote_prueba", "POST rpc/app_write", "GET tickets", "GET sesiones"]);
  });
  it("si la función no está (o falla), el api hace las consultas de siempre", async () => {
    const { f, pedidos } = fake(false);
    const db = new SupabaseDb("https://x.supabase.co", "k", f).activarMemo();
    db.iniciarLote(def, { token: "t".repeat(32) });
    assert.equal((await db.consultar("tickets", { cols: ["id"], filtros: [{ col: "id", op: "eq", val: 1000 }] })).rows.length, 1);
    assert.deepEqual(pedidos, ["POST rpc/api_lote_prueba", "GET tickets"]);
  });
});

describe("DEV-101 reglas que no cambian", () => {
  const sql = readFileSync(new URL("../../../docs/supabase/pending/0101_dev101_lotes.sql", import.meta.url), "utf8");
  it("las funciones son solo del servidor y exigen sesión válida de la app", () => {
    assert.match(sql, /revoke all on function %s from public, anon, authenticated/);
    assert.match(sql, /grant execute on function %s to service_role/);
    for (const f of ["api_lote_tk_get", "api_lote_tk_historial", "api_lote_pg_lista", "api_lote_dashboard"]) {
      const cuerpo = sql.slice(sql.indexOf("function public." + f));
      assert.match(cuerpo.slice(0, 600), /if not public\.api__sesion_ok\(p->>'token'\) then return jsonb_build_object\('ok', false\)/, f);
    }
  });
  it("nunca archivos ni auditoría por aquí (app_archivos / audit_log esperan la decisión de Emi)", () => {
    assert.match(sql, /app_archivos\|audit_log\|log_acciones\|asistencia_auditoria/);
    for (const d of Object.values(LOTES)) for (const t of [...d.todo, ...d.grandes, ...d.parciales]) assert.ok(!/^(app_archivos|audit_log|log_acciones|asistencia_auditoria)$/.test(t), t);
  });
  it("los permisos siguen en el api: el lote no decide qué ve cada quien", () => {
    assert.doesNotMatch(sql, /comision|esPropio|atendido_por = .*uid/i);
    const lote = readFileSync(new URL("./lote.ts", import.meta.url), "utf8");
    assert.doesNotMatch(lote, /esAdmin|veTicket|comision/);
    assert.equal(armarLote({ ok: false }), null);
  });
});
