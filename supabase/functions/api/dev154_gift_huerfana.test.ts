// DEV-154: gift card 26-256 vendida a Diego sin ticket (TK-SO-2374) y 26-258 sobrante.
// Causa: el navegador registraba la gift (registrarGC) ANTES de crear el ticket. Con cantidad 2, el servidor veía
// ese código ya vendido y asignaba los siguientes libres: el ticket quedaba con 26-257 y 26-258 y la 26-256 huérfana.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { MemoryDb } from "./db.ts";
import { handle } from "./handlers.ts";
import type { Row } from "./domain.ts";
import type { Ctx } from "./lib.ts";

const root = new URL("../../../", import.meta.url);
const file = (p: string) => readFileSync(new URL(p, root), "utf8");

function db0(): MemoryDb {
  const db = new MemoryDb();
  db.tables.set("sesiones", [{ token: "adm", uid: "admin", rol: "admin", name: "Emilia", exp: "2099-01-01T00:00:00.000Z" }]);
  db.tables.set("usuarios", [{ id: "admin", nombre: "Emilia", short: "Emilia", rol: "admin" }]);
  for (const t of ["tickets", "beta_tickets", "beta_migo_borradores", "log_acciones", "app_modulos", "beta_gift_ajustes", "catalogo", "app_kv"]) db.tables.set(t, []);
  db.tables.set("gift_cards", [256, 257, 258, 259, 260].map((n, i) => ({ id: 508 + i, sheet_row: 510 + i, codigo_gc: "26-" + n, origin: "sheet", orig: { "CÓDIGO GC": "26-" + n } })));
  return db;
}
const AHORA = new Date("2026-12-24T19:48:19Z"); // 14:48 ECT
const h = (db: MemoryDb, accion: string, p: Row, now = AHORA) => {
  const ctx = { db, now, env: {}, fetchImpl: fetch, legacyLogin: async () => ({}), token: "adm" } as unknown as Ctx;
  return handle(accion, { token: "adm", ...p }, ctx as never) as Promise<Row>;
};
const DIEGO = { cedula: "1716929383", nombre: "Diego", apellido: "Jimenez Paz" };
const NOTA = "De: Diego Jiménez Paz\n1. Para: Amelita \ud83e\udef6\ud83c\udffc\n2. Para: Sofia ❤️";
const vendidas = async (db: MemoryDb) => (await db.all("gift_cards")).filter((g) => !g.borrado_at && g.nombre_comprador);

describe("DEV-154 · el navegador ya no registra la gift antes del ticket", () => {
  const js = file("beta-screens.js");
  it("el ticket no llama registrarGC antes de crearTicket", () => {
    const envio = js.slice(js.indexOf("function enviarTicket("), js.indexOf("var _packsNuevos", js.indexOf("function enviarTicket(")));
    assert.doesNotMatch(envio, /action=registrarGC/);
    assert.match(envio, /const _gcPromise=Promise\.resolve\(null\)/);
  });
  it("la venta suelta de gift card tampoco llama registrarGC antes de crearTicket", () => {
    const suelta = js.slice(js.indexOf("function enviarGC("), js.indexOf("function enviarGC(") + 3000);
    assert.doesNotMatch(suelta, /action=registrarGC/);
  });
  it("en todo beta-screens.js no queda ninguna llamada a registrarGC", () => {
    assert.equal((js.match(/action=registrarGC/g) || []).length, 0);
  });
});

describe("DEV-154 · caso TK-SO-2374 reproducido en el servidor", () => {
  it("app sin actualizar: registrarGC previo de 26-256 + cantidad 2 → el ticket reutiliza 26-256 y suma 26-257", async () => {
    const db = db0();
    const pre = await h(db, "registrarGC", { fila: 510, codigo: "26-256", ...DIEGO, notas: NOTA }, new Date("2026-12-24T19:48:17Z"));
    assert.equal(pre.ok, true, JSON.stringify(pre));
    const r = await h(db, "crearTicket", { ...DIEGO, estimado: 130, cosmetologa: "Alejandra Rodriguez", ignorar_borrador: true, colS: "SI, 26-256, " + NOTA, gc_cantidad: 2, gc_tipo: "digital", gc_codigos: ["26-256"], gc_nota: NOTA, idem: "d1" });
    assert.equal(r.ok, true, JSON.stringify(r));
    const tk = (await db.all("tickets"))[0];
    assert.equal(tk.venta_gift, "SI, 26-256, 26-257, " + NOTA);
    const v = await vendidas(db);
    assert.deepEqual(v.map((g) => g.codigo_gc).sort(), ["26-256", "26-257"], "solo 2 gift cards vendidas, ninguna sobrante");
    assert.ok(v.every((g) => (g.orig as Row).ticket_venta === tk.so_num), "las dos quedan ligadas al ticket");
  });
  it("app nueva: sin pre-registro, cantidad 2 con 26-256 generado → 26-256 y 26-257 ligadas al ticket", async () => {
    const db = db0();
    const r = await h(db, "crearTicket", { ...DIEGO, estimado: 130, cosmetologa: "Alejandra Rodriguez", ignorar_borrador: true, colS: "SI, 26-256, " + NOTA, gc_cantidad: 2, gc_tipo: "digital", gc_codigos: ["26-256"], gc_nota: NOTA, idem: "d2" });
    assert.equal(r.ok, true, JSON.stringify(r));
    const tk = (await db.all("tickets"))[0];
    assert.equal(tk.venta_gift, "SI, 26-256, 26-257, " + NOTA);
    const v = await vendidas(db);
    assert.deepEqual(v.map((g) => g.codigo_gc).sort(), ["26-256", "26-257"]);
    assert.ok(v.every((g) => (g.orig as Row).ticket_venta === tk.so_num));
  });
  it("venta de una sola gift sin pre-registro: el servidor la vende y la liga al ticket", async () => {
    const db = db0();
    const r = await h(db, "crearTicket", { ...DIEGO, estimado: 65, cosmetologa: "Alejandra Rodriguez", ignorar_borrador: true, colS: "SI, 26-256, Facial Premium", idem: "d3" });
    assert.equal(r.ok, true, JSON.stringify(r));
    const tk = (await db.all("tickets"))[0];
    const g = (await db.all("gift_cards")).find((x) => x.codigo_gc === "26-256")!;
    assert.equal(g.nombre_comprador, "Diego");
    assert.equal((g.orig as Row).ticket_venta, tk.so_num);
  });
  it("no reutiliza un código vendido hoy a OTRA persona", async () => {
    const db = db0();
    await h(db, "registrarGC", { fila: 510, codigo: "26-256", cedula: "0999999999", nombre: "Otra", apellido: "Persona" });
    const r = await h(db, "crearTicket", { ...DIEGO, estimado: 130, cosmetologa: "Alejandra Rodriguez", ignorar_borrador: true, colS: "SI, 26-256", gc_cantidad: 2, gc_tipo: "digital", gc_codigos: ["26-256"], idem: "d4" });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal((await db.all("tickets"))[0].venta_gift, "SI, 26-257, 26-258");
    assert.equal((await db.all("gift_cards")).find((x) => x.codigo_gc === "26-256")!.nombre_comprador, "Otra");
  });
  it("no reutiliza un código del mismo comprador que ya está en otro ticket", async () => {
    const db = db0();
    const a = await h(db, "crearTicket", { ...DIEGO, estimado: 65, cosmetologa: "Alejandra Rodriguez", ignorar_borrador: true, colS: "SI, 26-256, Facial Premium", idem: "d5a" });
    assert.equal(a.ok, true, JSON.stringify(a));
    const r = await h(db, "crearTicket", { ...DIEGO, estimado: 130, cosmetologa: "Alejandra Rodriguez", ignorar_borrador: true, forzar_duplicado: true, colS: "SI, 26-256", gc_cantidad: 2, gc_tipo: "digital", gc_codigos: ["26-256"], idem: "d5b" });
    assert.equal(r.ok, true, JSON.stringify(r));
    const tks = await db.all("tickets");
    assert.equal(tks.length, 2);
    assert.equal(tks[1].venta_gift, "SI, 26-257, 26-258");
  });
  it("no reutiliza un código del mismo comprador vendido otro día sin ticket (hoja vieja)", async () => {
    const db = db0();
    Object.assign(db.tables.get("gift_cards")![0], { dia: 20, mes: 12, ano: 2026, ...{ cedula_comprador: DIEGO.cedula, nombre_comprador: DIEGO.nombre, apellido_comprador: DIEGO.apellido } });
    const r = await h(db, "crearTicket", { ...DIEGO, estimado: 130, cosmetologa: "Alejandra Rodriguez", ignorar_borrador: true, colS: "SI, 26-256", gc_cantidad: 2, gc_tipo: "digital", gc_codigos: ["26-256"], idem: "d6" });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal((await db.all("tickets"))[0].venta_gift, "SI, 26-257, 26-258");
  });
});
