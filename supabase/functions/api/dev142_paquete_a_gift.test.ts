// DEV-142 (Emilia 23/12/2026): ficha del paquete → «⋯» → «🎁 Convertir en gift card» (pq_a_gift).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { MemoryDb } from "./db.ts";
import { handle } from "./handlers.ts";
import "./paquetes_beta_api.ts";
import "./paquete_gift_api.ts";
import "./gift_beta_api.ts";
import type { Row } from "./domain.ts";

const root = new URL("../../../", import.meta.url);

function semilla() {
  const db = new MemoryDb();
  db.tables.set("sesiones", [
    { token: "adm", uid: "admin", rol: "admin", name: "Emilia", exp: "2099-01-01T00:00:00.000Z" },
    { token: "cos", uid: "u-e", rol: "cosmetologa", name: "Evelyn Toapanta", exp: "2099-01-01T00:00:00.000Z" },
    { token: "vis", uid: "u-vis", rol: "visor", name: "Skin Visor", exp: "2099-01-01T00:00:00.000Z" },
  ]);
  db.tables.set("usuarios", [{ id: "admin", nombre: "Emilia", rol: "admin" }, { id: "u-e", nombre: "Evelyn Toapanta", rol: "cosmetologa" }, { id: "u-vis", nombre: "Skin Visor", rol: "visor" }]);
  db.tables.set("paquetes", [
    // Como PQ-0048: 6 sesiones, 2 usadas, quedan 4.
    { id: 48, sheet_row: 48, beta_codigo: "PQ-0048", cedula: "1700000048", nombres: "Cristina", apellidos: "Suárez", sku: "SUNSU-05", paquete: "PAQUETE (6) FACIAL SUNSU PORCELANA", vendido_por: "Andrea Robles", dia: 26, mes: 11, ano: 2026,
      uso_1: true, fecha_1: "26/11/26 Facial Porcelana · Andrea Robles", uso_2: true, fecha_2: "03/12/26 Facial Porcelana · Daniela Mora", orig: { ticket: "TK-20261126-1647" } },
    { id: 60, sheet_row: 60, beta_codigo: "PQ-0060", cedula: "1700000060", nombres: "Ana", apellidos: "Pérez", sku: "SUNSU-02", paquete: "Reparación x3", dia: 1, mes: 12, ano: 2026, orig: { anulado: true, cancelado_por_ticket: "TK-SO-2000" } },
    { id: 61, sheet_row: 61, beta_codigo: "PQ-0061", cedula: "1700000061", nombres: "Luz", apellidos: "Mora", sku: "SUNSU-02", paquete: "Reparación x3", dia: 1, mes: 12, ano: 2026,
      uso_1: true, fecha_1: "01/12/26", uso_2: true, fecha_2: "02/12/26", uso_3: true, fecha_3: "03/12/26", completo: true },
  ]);
  db.tables.set("gift_cards", [
    { id: 1, sheet_row: 1, codigo_gc: "26-227", dia: 20, mes: 12, ano: 2026, nombre_comprador: "Otra", usado: false },
    { id: 2, sheet_row: 2, codigo_gc: "26-228", dia: 21, mes: 12, ano: 2026, nombre_comprador: "Otra", usado: false },
    { id: 3, sheet_row: 3, codigo_gc: "26-229", dia: null, mes: null, ano: null, nombre_comprador: "", usado: false }, // blanco precargado
  ]);
  db.tables.set("catalogo", [{ sku: "SUNSU-05", producto_servicio: "Facial Porcelana", total_con_iva: 85 }]);
  db.tables.set("tickets", []);
  for (const tb of ["beta_paquete_ajustes", "beta_gift_ajustes", "gift_cards_digitales", "beta_gift_documentos", "beta_clientes", "log_acciones", "app_modulos", "permisos"]) db.tables.set(tb, []);
  const c = { db, now: new Date("2026-12-23T15:00:00Z"), env: {} as Record<string, string | undefined>, fetchImpl: fetch, legacyLogin: async () => ({}) };
  const h = (a: string, tok: string, p: Row = {}) => handle(a, { token: tok, ...p }, { ...c, token: tok }) as Promise<Row>;
  return { db, h };
}
const pq = (db: MemoryDb, id: number) => db.tables.get("paquetes")!.find((x) => x.id === id)!;
const gcs = (db: MemoryDb) => db.tables.get("gift_cards")!;

describe("DEV-142 · paquete → gift card desde la ficha del paquete", () => {
  it("convierte 1 sesión: siguiente código correlativo (blanco 26-229), gift vinculada al paquete y sesión marcada", async () => {
    const { db, h } = semilla();
    const sig = await h("gcb_siguiente", "adm");
    assert.equal(sig.codigo, "26-229");
    const r = await h("pq_a_gift", "adm", { id: 48, sesiones: 1, para: "Hija de Cristina Suárez" });
    assert.equal(r.ok, true, String(r.error));
    assert.equal(r.codigo, "26-229");
    assert.deepEqual(r.sesiones, [3]);
    assert.equal(r.pendientes, 3);
    assert.equal(gcs(db).length, 3, "usa el blanco, no crea otra fila");
    const g = gcs(db).find((x) => x.codigo_gc === "26-229")!;
    assert.equal(g.nombre_comprador, "Cristina");
    assert.equal((g.orig as Row).pack, "PQ-0048");
    assert.match(String(g.notas), /Conv\. paquete PQ-0048→GC/);
    assert.match(String(g.notas), /Para: Hija de Cristina Suárez/);
    const aj = db.tables.get("beta_gift_ajustes")!.find((x) => Number(x.gift_id) === Number(g.id))!;
    assert.equal(aj.servicio, "Facial Porcelana");
    assert.equal(aj.para, "Hija de Cristina Suárez");
    assert.equal(aj.ticket_venta ?? null, null, "no crea ticket");
    assert.equal(db.tables.get("tickets")!.length, 0, "no crea ticket nuevo");
    const p = pq(db, 48);
    assert.equal(p.uso_3, true);
    assert.equal(p.fecha_3, "23/12/26 Gift Card, 26-229 · Emilia");
    assert.ok(!p.uso4, "la sesión 4 sigue libre");
    const det = await h("pq_get", "adm", { id: 48 });
    const s3 = ((det.item as Row).sesiones as Row[])[2];
    assert.equal(s3.usado, true);
    assert.equal(s3.fecha, "2026-12-23");
    assert.equal(s3.ticket, "GC 26-229");
    assert.equal(s3.cosmetologa, "Emilia");
    assert.equal((det.item as Row).pendientes, 3);
    assert.ok(((det.item as Row).historial as Row[]).some((x) => x.accion === "convertir a gift card" && /26-229/.test(String(x.detalle))));
    assert.equal((await h("gcb_siguiente", "adm")).codigo, "26-230", "el siguiente código avanza");
  });

  it("convierte 2 sesiones juntas (PQ-0048) en UNA gift card y marca las dos sesiones siguientes libres", async () => {
    const { db, h } = semilla();
    const r = await h("pq_a_gift", "cos", { codigo: "PQ-0048", sesiones: 2, nota: "Para sus hijas" });
    assert.equal(r.ok, true, String(r.error));
    assert.equal(r.codigo, "26-229");
    assert.deepEqual(r.sesiones, [3, 4]);
    assert.equal(r.pendientes, 2);
    const nuevas = gcs(db).filter((x) => /Conv\. paquete/.test(String(x.notas)));
    assert.equal(nuevas.length, 1, "una sola gift card");
    assert.match(String(nuevas[0].notas), /2 sesiones/);
    const aj = db.tables.get("beta_gift_ajustes")!.find((x) => Number(x.gift_id) === Number(nuevas[0].id))!;
    assert.equal(aj.servicio, "Facial Porcelana · 2 sesiones");
    const p = pq(db, 48);
    assert.equal(p.fecha_3, "23/12/26 Gift Card, 26-229 · Evelyn Toapanta");
    assert.equal(p.uso4, true);
    assert.equal(p.fecha_4, "23/12/26 Gift Card, 26-229 · Evelyn Toapanta");
    assert.ok(!p.uso_5);
    // «Convertir otra»: la siguiente toma el código siguiente y las sesiones 5.
    const r2 = await h("pq_a_gift", "cos", { id: 48 });
    assert.equal(r2.codigo, "26-230");
    assert.deepEqual(r2.sesiones, [5]);
    assert.equal(gcs(db).filter((x) => x.codigo_gc === "26-230").length, 1);
  });

  it("rechaza si no quedan suficientes sesiones libres, si el paquete está anulado o completo, o N inválido", async () => {
    const { db, h } = semilla();
    assert.match(String((await h("pq_a_gift", "adm", { id: 48, sesiones: 5 })).error), /entre 1 y 4/);
    assert.match(String((await h("pq_a_gift", "adm", { id: 48, sesiones: 0 })).error), /entre 1 y 4/);
    assert.match(String((await h("pq_a_gift", "adm", { id: 60, sesiones: 1 })).error), /anulado/);
    assert.match(String((await h("pq_a_gift", "adm", { id: 61, sesiones: 1 })).error), /no tiene sesiones libres/);
    assert.match(String((await h("pq_a_gift", "adm", { id: 999 })).error), /no encontrado/);
    assert.match(String((await h("pq_a_gift", "vis", { id: 48 })).error), /permiso|consultar/);
    assert.equal(gcs(db).filter((x) => /Conv\. paquete/.test(String(x.notas))).length, 0, "no se creó ninguna gift");
    assert.ok(!pq(db, 48).uso_3);
  });

  it("doble envío con la misma llave no crea otra gift ni marca otra sesión", async () => {
    const { db, h } = semilla();
    const a = await h("pq_a_gift", "adm", { id: 48, sesiones: 1, idem: "abc-1" });
    const b = await h("pq_a_gift", "adm", { id: 48, sesiones: 1, idem: "abc-1" });
    assert.equal(a.codigo, "26-229");
    assert.equal(b.codigo, "26-229");
    assert.equal(b.ya, true);
    assert.equal(gcs(db).filter((x) => /Conv\. paquete/.test(String(x.notas))).length, 1);
    assert.ok(!pq(db, 48).uso4);
  });

  it("sin blancos: inserta el siguiente número (máximo + 1) y nunca repite un código", async () => {
    const { db, h } = semilla();
    db.tables.set("gift_cards", gcs(db).filter((x) => x.codigo_gc !== "26-229"));
    const r = await h("pq_a_gift", "adm", { id: 48, sesiones: 4 });
    assert.equal(r.ok, true, String(r.error));
    assert.equal(r.codigo, "26-229");
    assert.equal(r.pendientes, 0);
    assert.equal(pq(db, 48).completo, true);
    const cods = gcs(db).map((x) => x.codigo_gc);
    assert.equal(new Set(cods).size, cods.length);
  });

  it("info del modal y permiso de gift cards en la ficha", async () => {
    const { h } = semilla();
    const i = await h("pq_a_gift_info", "adm", { id: 48 });
    assert.equal(i.pendientes, 4);
    assert.deepEqual(i.libres, [3, 4, 5, 6]);
    assert.equal(i.siguiente, "26-229");
    assert.equal((await h("pq_get", "adm", { id: 48 })).puedeGift, true);
  });

  it("UI: «⋯» junto a Descargar ficha / Eliminar con «🎁 Convertir en gift card», modal y resultado", () => {
    const js = readFileSync(new URL("mc-paquetes.js", root), "utf8");
    assert.match(js, /id="mcpq-ficha">📄 Descargar ficha<\/button> ' \+ window\.MCEdit\.botonBorrar\(st, "mcpq-del"\) \+ menuMas\(v, d\)/);
    assert.match(js, /aria-label="Más acciones">⋯<\/summary>/);
    assert.match(js, /id="mcpq-a-gc">🎁 Convertir en gift card/);
    assert.match(js, /!v\.anulado && Number\(v\.pendientes\) > 0/);
    assert.match(js, /Sesiones a convertir/);
    assert.match(js, /Para \/ destinataria \(opcional\)/);
    assert.match(js, /api\("pq_a_gift"/);
    assert.match(js, /🎁 Convertir otra/);
    assert.match(js, /"#\/m\/gift\/cards\/" \+ encodeURIComponent/);
  });
});
