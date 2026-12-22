// DEV-137: gift card 26-224 perdida por «duplicado» + cantidad X de gift cards en un mismo ticket.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { MemoryDb } from "./db.ts";
import { handle } from "./handlers.ts";
import { armarVentaGift, parseVentaGift } from "./gift_beta.ts";
import { huellaAltaTicket, ticketRecienCreado } from "./ticket_idempotencia.ts";
import { lineasTicket } from "./productos.ts";
import type { Row } from "./domain.ts";
import type { Ctx } from "./lib.ts";

const root = new URL("../../../", import.meta.url);
const file = (p: string) => readFileSync(new URL(p, root), "utf8");

describe("DEV-137 · parseo de venta_gift con varias gift cards", () => {
  it("separa códigos y nota sin confundirlos", () => {
    assert.deepEqual(parseVentaGift("SI, 26-223, 26-224, Facial premium"), { tipo: "SI", codigos: ["26-223", "26-224"], nota: "Facial premium" });
    assert.deepEqual(parseVentaGift("SI, 26-221, PREMIUM. De: Duda. Para: La mejor mami del mundo"), { tipo: "SI", codigos: ["26-221"], nota: "PREMIUM. De: Duda. Para: La mejor mami del mundo" });
    const play = parseVentaGift("SI, " + Array.from({ length: 13 }, (_, k) => "26-204-" + (k + 1)).join(", "));
    assert.equal(play.codigos.length, 13);
    assert.equal(play.nota, "");
    assert.deepEqual(parseVentaGift("SI, 26-197, 1 Peeling Marino. De: Álvaro. Para: Andy.").codigos, ["26-197"]);
    assert.equal(parseVentaGift("NO").tipo, "");
    assert.equal(armarVentaGift("SI", ["26-225", "26-226"], "Facial Premium"), "SI, 26-225, 26-226, Facial Premium");
  });
  it("la línea de gift card cuenta los códigos vendidos", () => {
    const uno = lineasTicket({ venta_gift: "SI, 26-223, Facial premium" } as Row, () => 0).find((l) => l.tipo === "gift")!;
    assert.equal(uno.qty, 1);
    const dos = lineasTicket({ venta_gift: "SI, 26-223, 26-224, Facial premium" } as Row, () => 0).find((l) => l.tipo === "gift")!;
    assert.equal(dos.qty, 2);
  });
});

describe("DEV-137 · huella de duplicado incluye las gift cards vendidas", () => {
  const base = { cedula: "1792523036", nombre: "E-Channel", apellido: "S.A", estimado: 57.5, cosmetologa: "EFCH" };
  it("misma clienta y total pero otra gift card → no es gemelo", () => {
    assert.notEqual(huellaAltaTicket({ ...base, colS: "SI, 26-223, Facial premium" }), huellaAltaTicket({ ...base, colS: "SI, 26-224, Facial premium" }));
    const previo = { id_3: "1792523036", nombre: "E-Channel", apellido: "S.A", estimado: 57.5, atendido_por: "EFCH", venta_gift: "SI, 26-223, Facial premium", created_at: "2026-12-22T00:45:13Z" };
    const now = new Date("2026-12-22T00:47:58Z");
    assert.equal(ticketRecienCreado([previo], { ...base, colS: "SI, 26-224, Facial premium" }, now), null);
    assert.ok(ticketRecienCreado([previo], { ...base, colS: "SI, 26-223, Facial premium" }, now));
  });
});

function db0(): MemoryDb {
  const db = new MemoryDb();
  db.tables.set("sesiones", [{ token: "adm", uid: "admin", rol: "admin", name: "Emilia", exp: "2099-01-01T00:00:00.000Z" }]);
  db.tables.set("usuarios", [{ id: "admin", nombre: "Emilia", short: "Emilia", rol: "admin" }]);
  for (const t of ["tickets", "beta_tickets", "beta_migo_borradores", "log_acciones", "app_modulos", "beta_gift_ajustes", "catalogo", "app_kv"]) db.tables.set(t, []);
  db.tables.set("gift_cards", [225, 226, 227, 228, 229, 230].map((n, i) => ({ id: 477 + i, sheet_row: 479 + i, codigo_gc: "26-" + n, origin: "sheet", orig: { "CÓDIGO GC": "26-" + n } })));
  return db;
}
const h = (db: MemoryDb, accion: string, p: Row) => {
  const ctx = { db, now: new Date("2026-12-22T01:00:00Z"), env: {}, fetchImpl: fetch, legacyLogin: async () => ({}), token: "adm" } as unknown as Ctx;
  return handle(accion, { token: "adm", ...p }, ctx as never) as Promise<Row>;
};

describe("DEV-137 · cantidad X de gift cards en un ticket", () => {
  it("digitales: 3 gift cards en un ticket → 3 códigos seguidos vendidos y ligados al ticket", async () => {
    const db = db0();
    const r = await h(db, "crearTicket", { cedula: "1712218344", nombre: "Ana", apellido: "Prueba", estimado: 195, cosmetologa: "Emilia", ignorar_borrador: true, colS: "SI, 26-225, Facial Premium", gc_cantidad: 3, gc_tipo: "digital", gc_codigos: ["26-225"], gc_nota: "Facial Premium", idem: "m1" });
    assert.equal(r.ok, true, JSON.stringify(r));
    const tk = (await db.all("tickets"))[0];
    assert.equal(tk.venta_gift, "SI, 26-225, 26-226, 26-227, Facial Premium");
    const vendidas = (await db.all("gift_cards")).filter((g) => g.nombre_comprador === "Ana");
    assert.deepEqual(vendidas.map((g) => g.codigo_gc).sort(), ["26-225", "26-226", "26-227"]);
    assert.ok(vendidas.every((g) => (g.orig as Row).ticket_venta === tk.so_num));
    assert.deepEqual((r.gc_venta as Row[]).map((x) => x.codigo), ["26-225", "26-226", "26-227"]);
  });
  it("digitales: si el código previsto ya se vendió a otra persona, el servidor asigna otros libres", async () => {
    const db = db0();
    Object.assign(db.tables.get("gift_cards")![0], { dia: 20, mes: 12, ano: 2026, nombre_comprador: "Otra", cedula_comprador: "0999999999" });
    const r = await h(db, "crearTicket", { cedula: "1712218344", nombre: "Ana", apellido: "Prueba", estimado: 130, cosmetologa: "Emilia", ignorar_borrador: true, colS: "SI, 26-225", gc_cantidad: 2, gc_tipo: "digital", gc_codigos: ["26-225"], idem: "m2" });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal((await db.all("tickets"))[0].venta_gift, "SI, 26-226, 26-227");
  });
  it("físicas: faltan códigos → error claro y no se crea el ticket", async () => {
    const db = db0();
    const r = await h(db, "crearTicket", { cedula: "1712218344", nombre: "Ana", apellido: "Prueba", estimado: 130, cosmetologa: "Emilia", ignorar_borrador: true, colS: "SI, 26-225", gc_cantidad: 2, gc_tipo: "fisica", gc_codigos: ["26-225"], idem: "m3" });
    assert.match(String(r.error), /2 códigos/);
    assert.equal((await db.all("tickets")).length, 0);
  });
  it("físicas: los códigos escritos quedan en el ticket", async () => {
    const db = db0();
    const r = await h(db, "crearTicket", { cedula: "1712218344", nombre: "Ana", apellido: "Prueba", estimado: 130, cosmetologa: "Emilia", ignorar_borrador: true, colS: "SI, 26-230, 26-228", gc_cantidad: 2, gc_tipo: "fisica", gc_codigos: ["26-230", "26-228"], idem: "m4" });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal((await db.all("tickets"))[0].venta_gift, "SI, 26-230, 26-228");
  });
  it("caso real 26-223 / 26-224: dos tickets seguidos de E-Channel, cada uno con su gift", async () => {
    const db = db0();
    const a = await h(db, "crearTicket", { cedula: "1792523036", nombre: "E-Channel", apellido: "S.A", estimado: 57.5, cosmetologa: "EFCH", ignorar_borrador: true, tipo_identificacion: "pasaporte", colS: "SI, 26-225, Facial premium", idem: "e1" });
    assert.equal(a.ok, true, JSON.stringify(a));
    (await db.all("tickets"))[0].created_at = "2026-12-22T00:45:13Z";
    const b = await h(db, "crearTicket", { cedula: "1792523036", nombre: "E-Channel", apellido: "S.A", estimado: 57.5, cosmetologa: "EFCH", ignorar_borrador: true, tipo_identificacion: "pasaporte", colS: "SI, 26-226, Facial premium", idem: "e2" });
    assert.equal(a.ok, true); assert.equal(b.ok, true, JSON.stringify(b));
    assert.equal(b.duplicado, undefined);
    assert.equal((await db.all("tickets")).length, 2);
    const g = (await db.all("gift_cards")).find((x) => x.codigo_gc === "26-226")!;
    assert.equal(g.nombre_comprador, "E-Channel");
  });
});

describe("DEV-137 · PDF solo de gift cards vendidas", () => {
  it("guardarGCDigital rechaza una gift disponible y acepta una vendida", async () => {
    const db = db0();
    const mal = await h(db, "guardarGCDigital", { codigo: "26-225", facial: "Facial Premium" });
    assert.equal(mal.gc_no_vendida, true);
    Object.assign(db.tables.get("gift_cards")![0], { dia: 21, mes: 12, ano: 2026, nombre_comprador: "E-Channel" });
    const bien = await h(db, "guardarGCDigital", { codigo: "26-225", facial: "Facial Premium" });
    assert.equal(bien.ok, true);
  });
  it("la pantalla valida antes de descargar o enviar por WhatsApp", () => {
    const js = file("beta-screens.js");
    assert.match(js, /function _gcdVerificarVendida/);
    assert.match(js, /Cantidad de gift cards/);
    assert.match(file("mc-tickets.js"), /pdfGiftDelTicket/);
  });
});
