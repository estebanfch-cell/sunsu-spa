// DEV-100: lecturas filtradas en el servidor + bug real de salidas automáticas repetidas (8 150 desde el 03/12).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { turnosSinSalida } from "./asistencia.ts";
import { SupabaseDb } from "./db.ts";

const src = (f: string) => readFileSync(new URL("./" + f, import.meta.url), "utf8");

describe("DEV-100 salidas automáticas", () => {
  it("un doble toque de «entrada» (mismo segundo) es UNA entrada: con su salida queda cerrada", () => {
    const filas = [
      { tipo: "entrada", ts: "2026-11-25T14:51:40.983Z" }, { tipo: "entrada", ts: "2026-11-25T14:51:41.098Z" },
      { tipo: "entrada", ts: "2026-11-25T14:51:41.120Z" }, { tipo: "salida", ts: "2026-11-26T00:02:41.070Z" },
    ];
    assert.deepEqual(turnosSinSalida(filas), []);
  });
  it("una entrada de otro día sin salida sigue contando como olvidada", () => {
    const filas = [{ tipo: "entrada", ts: "2026-11-25T14:00:00Z" }, { tipo: "entrada", ts: "2026-11-26T14:00:00Z" }, { tipo: "salida", ts: "2026-11-26T23:00:00Z" }];
    assert.equal(turnosSinSalida(filas).length, 1);
  });
  it("nunca inserta una salida automática que ya existe (misma persona y mismo instante)", () => {
    assert.match(src("asistencia_api.ts"), /new Date\(s\(r\.ts\)\)\.getTime\(\) === tSal\)\) continue;/);
  });
  it("Mi asistencia ya no baja la tabla entera de marcajes ni la auditoría completa", () => {
    const a = src("asistencia_api.ts");
    const hoy = a.slice(a.indexOf('extend("asis_hoy"'), a.indexOf('extend("asis_periodo"'));
    assert.doesNotMatch(hoy, /ctx\.db\.all\("asistencia_marcajes"\)/);
    assert.doesNotMatch(hoy, /ctx\.db\.all\("asistencia_auditoria"\)\)\s*\.filter/);
    assert.doesNotMatch(hoy, /limite: 1500/);
    assert.match(hoy, /marcajesDesde\(ctx, fecha\)/);
  });
});

describe("DEV-100 consultas del api", () => {
  it("consultas sin límite: el resto de páginas en paralelo y la misma consulta no se repite en el pedido", async () => {
    const filas = Array.from({ length: 3500 }, (_, i) => ({ id: i }));
    let n = 0, vuelo = 0, maxV = 0;
    const f = (async (url: string, init: any) => {
      n++; vuelo++; maxV = Math.max(maxV, vuelo);
      await new Promise((r) => setTimeout(r, 15));
      vuelo--;
      if (init?.method === "POST") return new Response("{}", { status: 200 });
      const [a, b] = String(init?.headers?.Range || "0-999").split("-").map(Number);
      const sl = filas.slice(a, b + 1);
      return new Response(JSON.stringify(sl), { status: 200, headers: { "content-range": a + "-" + (a + sl.length - 1) + "/" + filas.length } });
    }) as unknown as typeof fetch;
    const db = new SupabaseDb("https://x.supabase.co", "k", f).activarMemo();
    const r1 = await db.consultar("asistencia_marcajes", { filtros: [{ col: "ts", op: "gte", val: "2026-12-01" }] });
    assert.equal(r1.rows.length, 3500);
    assert.ok(maxV >= 3, "páginas en paralelo");
    const antes = n;
    await db.consultar("asistencia_marcajes", { filtros: [{ col: "ts", op: "gte", val: "2026-12-01" }] });
    assert.equal(n, antes, "misma consulta: de memoria");
    await db.write("yo", "asistencia_marcajes", "insert", {}, { id: 1 });
    await db.consultar("asistencia_marcajes", { filtros: [{ col: "ts", op: "gte", val: "2026-12-01" }] });
    assert.ok(n > antes + 1, "después de guardar se vuelve a leer");
  });
  it("tk_get / tk_historial / productos piden en paralelo y productos solo lee 90 días de tickets", () => {
    assert.match(src("tickets_beta_api.ts"), /const pColaExtras = Promise\.all\(/);
    assert.match(src("tickets_beta_api.ts"), /const pBetaPagos: Promise<Row\[\]>/);
    assert.match(src("tickets_lista_api.ts"), /const pAnul = consultar/);
    assert.match(src("productos_api.ts"), /filtros: \[\{ col: "borrado_at", op: "is_null" \}, \{ col: "timestamp", op: "gte", val: desde \}\]/);
  });
  it("el stock (erp_stock, stock_venta, invariante, erp_tx) no se toca", () => {
    for (const f of ["tickets_beta_api.ts", "tickets_lista_api.ts", "asistencia_api.ts", "tk109_api.ts"]) assert.doesNotMatch(src(f).split("DEV-100")[1] || "", /erp_stock|stk_invariante|stock_delta/);
  });
});
