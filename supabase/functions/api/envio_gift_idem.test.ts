// 28/11 (TK-SO-2037): envío de gift card que se colgó. Llave idem, reintento que no deja gifts colgadas y la app que abre la tarjeta.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { MemoryDb } from "./db.ts";
import { handle } from "./handlers.ts";
import type { Row } from "./domain.ts";
import type { Ctx } from "./lib.ts";

const root = new URL("../../../", import.meta.url);
const file = (p: string) => readFileSync(new URL(p, root), "utf8");

function base(): MemoryDb {
  const db = new MemoryDb();
  db.tables.set("sesiones", [{ token: "adm", uid: "admin", rol: "admin", name: "Emilia", exp: "2099-01-01T00:00:00.000Z" }]);
  db.tables.set("usuarios", [{ id: "admin", nombre: "Emilia", short: "Emilia", rol: "admin" }]);
  for (const t of ["tickets", "beta_tickets", "beta_migo_borradores", "log_acciones", "app_modulos", "beta_gift_ajustes", "catalogo"]) db.tables.set(t, []);
  db.tables.set("gift_cards", [
    { id: 439, sheet_row: 441, codigo_gc: "26-187", origin: "sheet", orig: { "CÓDIGO GC": "26-187" } },
    { id: 440, sheet_row: 442, codigo_gc: "26-188", origin: "sheet", orig: { "CÓDIGO GC": "26-188" } },
  ]);
  return db;
}
const alta: Row = { cedula: "1712218344", nombre: "Ana", apellido: "Prueba", estimado: 65, cosmetologa: "Emilia", ignorar_borrador: true };
const h = (db: MemoryDb, now: string, p: Row) => {
  const ctx = { db, now: new Date(now), env: {}, fetchImpl: fetch, legacyLogin: async () => ({}), token: "adm" } as unknown as Ctx;
  return handle("crearTicket", { token: "adm", ...alta, ...p }, ctx as never) as Promise<Row>;
};

describe("Envío de gift card sin colgarse ni duplicar (28/11)", () => {
  it("la misma llave idem devuelve el mismo ticket (repetido) con su gift, sin crear otro", async () => {
    const db = base();
    const a = await h(db, "2026-11-28T18:57:11Z", { colS: "SI, 26-187, Prueba", idem: "tk-abc" });
    assert.equal(a.ok, true);
    const b = await h(db, "2026-11-28T18:57:40Z", { colS: "SI, 26-187, Prueba", idem: "tk-abc" });
    assert.equal(b.ok, true);
    assert.equal(b.repetido, true);
    assert.equal(b.so_num, a.so_num);
    assert.deepEqual((b.gc_venta as Row[]).map((x) => x.codigo), ["26-187"]);
    assert.equal((await db.all("tickets")).length, 1);
  });
  it("DEV-137: segundo ticket de la misma clienta con OTRA gift card (26-224 tras 26-223) sí se crea; no se libera nada", async () => {
    const db = base();
    const a = await h(db, "2026-11-28T18:57:11Z", { colS: "SI, 26-187, Prueba", idem: "tk-uno" });
    db.tables.get("tickets")![0].created_at = "2026-11-28T18:57:12Z";
    const gcs = db.tables.get("gift_cards")!;
    Object.assign(gcs[1], { dia: 28, mes: 11, ano: 2026, cedula_comprador: "1712218344", nombre_comprador: "Ana", apellido_comprador: "Prueba", sku: "SUNSU-35" });
    const b = await h(db, "2026-11-28T18:58:53Z", { colS: "SI, 26-188", idem: "tk-dos" });
    assert.equal(b.duplicado, undefined);
    assert.equal(b.ok, true);
    assert.notEqual(b.so_num, a.so_num);
    assert.equal((await db.all("tickets")).length, 2);
    const g188 = (await db.all("gift_cards")).find((g) => g.codigo_gc === "26-188")!;
    assert.equal(g188.cedula_comprador, "1712218344");
    assert.equal((g188.orig as Row).ticket_venta, b.so_num);
  });
  it("reenvío exacto (misma llave idem) con otro código: devuelve el ticket y libera la gift nueva que quedó sin ticket", async () => {
    const db = base();
    const a = await h(db, "2026-11-28T18:57:11Z", { colS: "SI, 26-187, Prueba", idem: "tk-abc" });
    db.tables.get("tickets")![0].created_at = "2026-11-28T18:57:12Z";
    const gcs = db.tables.get("gift_cards")!;
    Object.assign(gcs[1], { dia: 28, mes: 11, ano: 2026, cedula_comprador: "1712218344", nombre_comprador: "Ana", apellido_comprador: "Prueba", sku: "SUNSU-35" });
    const b = await h(db, "2026-11-28T18:58:53Z", { colS: "SI, 26-188", idem: "tk-abc" });
    assert.equal(b.repetido, true);
    assert.equal(b.so_num, a.so_num);
    assert.deepEqual(b.gc_liberadas, ["26-188"]);
    const g188 = (await db.all("gift_cards")).find((g) => g.codigo_gc === "26-188")!;
    assert.equal(g188.cedula_comprador, null);
    assert.equal((await db.all("tickets")).length, 1);
  });
  it("mismo envío sin llave y MISMA gift card: sigue siendo duplicado y no libera la gift del ticket original", async () => {
    const db = base();
    const a = await h(db, "2026-11-28T18:57:11Z", { colS: "SI, 26-187, Prueba" });
    db.tables.get("tickets")![0].created_at = "2026-11-28T18:57:12Z";
    const b = await h(db, "2026-11-28T18:58:53Z", { colS: "SI, 26-187, Prueba" });
    assert.equal(b.duplicado, true);
    assert.equal(b.so_num, a.so_num);
    assert.equal(b.gc_liberadas, undefined);
    assert.match(String(b.mensaje), /No se creó el ticket/);
    const g187 = (await db.all("gift_cards")).find((g) => g.codigo_gc === "26-187")!;
    assert.equal(g187.cedula_comprador, "1712218344");
    assert.equal((await db.all("tickets")).length, 1);
  });
  it("la app manda la llave, reintenta sola, corta con tiempo límite y abre la tarjeta en un duplicado", () => {
    const js = file("beta-screens.js");
    assert.match(js, /payload\.idem=T\._idem/);
    assert.match(js, /Reintentando envío/);
    // DEV-137: un duplicado ya no se muestra como éxito; avisa que NO se creó y ofrece «Crear de todos modos».
    assert.match(js, /_avisoTicketNoCreado\(d, payload, btn\)/);
    assert.match(js, /Crear de todos modos/);
    assert.doesNotMatch(js, /toast\('✅ '\+\(d\.mensaje\|\|\('Este ticket ya se envió/);
    const html = file("index.html");
    assert.match(html, /API_LIMITE_MS = \{ crearTicket: 25000/);
    assert.match(html, /La conexión tardó demasiado/);
  });
});
