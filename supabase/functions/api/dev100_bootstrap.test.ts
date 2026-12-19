// DEV-100: «bootstrap» trae en UNA llamada todo lo que la app precarga, con los MISMOS permisos que cada lectura sola.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MemoryDb } from "./db.ts";
import { handle } from "./handlers.ts";
import "./tk109_api.ts";
import "./tickets_lista_api.ts";
import "./dashboard_api.ts";
import "./staff_home_api.ts";
import type { Row } from "./domain.ts";

function dbBase() {
  const db = new MemoryDb();
  db.tables.set("sesiones", [
    { token: "and", uid: "u-and", rol: "cosmetologa", name: "Andrea Robles", short: "Andrea", exp: "2099-01-01T00:00:00.000Z" },
    { token: "adm", uid: "u-adm", rol: "admin", name: "Emilia Gallegos", short: "Emi", exp: "2099-01-01T00:00:00.000Z" },
  ]);
  db.tables.set("usuarios", [
    { id: "u-and", nombre: "Andrea Robles", short: "Andrea", rol: "cosmetologa" },
    { id: "u-adm", nombre: "Emilia Gallegos", short: "Emi", rol: "admin" },
  ]);
  db.tables.set("erp_bodegas", []); db.tables.set("erp_productos", []); db.tables.set("erp_locales", []);
  db.tables.set("tickets", [
    { id: 1, sheet_row: 1, so_num: "SO-1", timestamp: "2026-12-12T15:00:00Z", atendido_por: "Andrea Robles", nombre: "Ana", apellido: "A", estimado: 50, borrado_at: null },
    { id: 2, sheet_row: 2, so_num: "SO-2", timestamp: "2026-12-12T16:00:00Z", atendido_por: "Daniela Mora", nombre: "Bea", apellido: "B", estimado: 90, borrado_at: null },
  ]);
  return db;
}
const now = new Date("2026-12-12T20:00:00Z");
const ctxDe = (db: MemoryDb) => ({ db, now, env: {}, fetchImpl: fetch, legacyLogin: async () => ({}) });
const HIST = { desde: "", hasta: "", cosm: "", q: "", est: "", seg: "", offset: 0, limit: 50 };

describe("DEV-100 bootstrap", () => {
  it("staff: cada lectura sale IGUAL que pedida sola (solo sus tickets) y nada que guarde o de comisiones entra", async () => {
    const db = dbBase();
    const solo = await handle("tk_historial", { ...HIST, token: "and" }, ctxDe(db)) as Row;
    const dashSolo = await handle("getDashboard", { periodo: "hoy", token: "and" }, ctxDe(db)) as Row;
    const boot = await handle("bootstrap", { token: "and", pedidos: [["tk_historial", HIST], ["getDashboard", { periodo: "hoy" }], ["getComisionesTabla", {}], ["tk_guardar", {}], ["tk_historial", { ...HIST, token: "adm" }]] }, ctxDe(db)) as Row;
    const r = boot.r as Row[];
    assert.equal(r.length, 4, "BOOT_MAX=4");
    const quitarT = (x: unknown) => JSON.parse(JSON.stringify(x, (k, v) => (k === "ms" || k === "t" ? undefined : v)));
    assert.deepEqual(quitarT(r[0].d), quitarT(solo));
    assert.ok(!JSON.stringify(r[0].d).includes("Daniela Mora"), "staff nunca ve tickets ajenos");
    assert.equal(r[1].pendiente, true, "segunda lectura pesada no corre en el mismo isolate");
    assert.match(String(r[2].error), /No va en bootstrap/);
    assert.match(String(r[3].error), /No va en bootstrap/);
    const dashBoot = await handle("bootstrap", { token: "and", pedidos: [["getDashboard", { periodo: "hoy" }]] }, ctxDe(db)) as Row;
    assert.deepEqual(quitarT((dashBoot.r as Row[])[0].d), quitarT(dashSolo));
  });
  it("admin ve lo mismo que pidiendo cada cosa; en «Ver como» no corre nada", async () => {
    const db = dbBase();
    const solo = await handle("tk_historial", { ...HIST, token: "adm" }, ctxDe(db)) as Row;
    const boot = await handle("bootstrap", { token: "adm", pedidos: [["tk_historial", HIST]] }, ctxDe(db)) as Row;
    assert.equal(JSON.stringify((boot.r as Row[])[0].d).includes("Daniela Mora"), JSON.stringify(solo).includes("Daniela Mora"));
    const vista = await handle("bootstrap", { token: "adm", preview_uid: "u-and", pedidos: [["tk_historial", HIST]] }, ctxDe(db)) as Row;
    assert.equal(vista.r, undefined);
  });
  it("sin sesión no entrega nada", async () => {
    const boot = await handle("bootstrap", { token: "nadie", pedidos: [["tk_historial", HIST]] }, ctxDe(dbBase())) as Row;
    assert.ok(boot.error || !boot.r || (boot.r as Row[]).every((x) => !x.d || (x.d as Row).error));
  });
});
