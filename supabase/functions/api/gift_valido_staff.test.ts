import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MemoryDb } from "./db.ts";
import { handle } from "./handlers.ts";
import "./gift_beta_api.ts";
import { validoPorDefecto } from "./gift_beta.ts";
import type { Row } from "./domain.ts";

function semilla() {
  const db = new MemoryDb();
  db.tables.set("sesiones", [
    { token: "adm", uid: "admin", rol: "admin", name: "Emilia", exp: "2099-01-01T00:00:00.000Z" },
    { token: "rec", uid: "u-ale", rol: "recepcion", name: "Alejandra", exp: "2099-01-01T00:00:00.000Z" },
  ]);
  db.tables.set("usuarios", [{ id: "admin", nombre: "Emilia", rol: "admin" }, { id: "u-ale", nombre: "Alejandra", rol: "recepcion" }]);
  db.tables.set("gift_cards", [
    { id: 500, sheet_row: 500, codigo_gc: "26-200", origin: "sheet" },
    { id: 501, sheet_row: 501, codigo_gc: "26-201", origin: "sheet" },
  ]);
  for (const t of ["beta_gift_ajustes", "beta_gift_documentos", "log_acciones", "tickets", "gift_cards_digitales", "catalogo", "paquetes"]) db.tables.set(t, []);
  const ctxBase = { now: new Date("2026-11-28T17:00:00Z"), env: {}, fetchImpl: fetch, legacyLogin: async () => ({}) };
  const h = (a: string, tok: string, p: Row = {}) => handle(a, { token: tok, ...p }, { ...ctxBase, db, token: tok } as never) as Promise<Row>;
  return { db, h };
}

describe("🎁 Válido hasta automático y edición del personal", () => {
  it("registrarGC pone fecha de venta + 6 meses si estaba vacío", async () => {
    const { db, h } = semilla();
    const r = await h("registrarGC", "rec", { codigo: "26-200", nombre: "Olga", apellido: "Paez", cedula: "1714113683", facial: "Facial Reparación", precio: 65 });
    assert.equal(r.ok, true, JSON.stringify(r));
    const aj = db.tables.get("beta_gift_ajustes")!.find((a) => a.gift_id === 500);
    assert.ok(aj, "debe crear ajuste");
    assert.equal(aj!.valido_hasta, "2027-05-28");
    assert.equal(validoPorDefecto("2026-11-28"), "2027-05-28");
    const hist = (aj!.historial as Row[]) || [];
    assert.ok(hist.some((x) => x.accion === "VÁLIDO HASTA" && String(x.detalle).includes("2027-05-28")));
  });

  it("venta por ticket también rellena válido hasta vacío y no pisa uno que ya existe", async () => {
    const { db, h } = semilla();
    const r = await h("crearTicket", "rec", { nombre: "Esteban", apellido: "Ferlito", cedula: "1700000001", estimado: 65, cosmetologa: "Alejandra Rodriguez", colS: "SI, 26-201" });
    assert.ok(r && (r.ok === true || r.so_num || r.ticket || r.id), JSON.stringify(r));
    const aj = db.tables.get("beta_gift_ajustes")!.find((a) => a.gift_id === 501);
    assert.ok(aj, "ajuste de la venta por ticket");
    assert.equal(aj!.valido_hasta, "2027-05-28");
    assert.equal(aj!.ticket_venta, r.so_num || r.ticket || aj!.ticket_venta);
    // segunda vinculación no pisa la fecha
    aj!.valido_hasta = "2027-12-31";
    const g = db.tables.get("gift_cards")!.find((x) => x.id === 501)!;
    // re-run registrarGC-equivalent: already sold should not change
    const r2 = await h("registrarGC", "rec", { codigo: "26-201", nombre: "Esteban", apellido: "Ferlito" });
    assert.match(String(r2.error || ""), /ya está vendido/);
    assert.equal(db.tables.get("beta_gift_ajustes")!.find((a) => a.gift_id === 501)!.valido_hasta, "2027-12-31");
  });

  it("el personal guarda Para/De/Facial/mensaje/válido hasta y queda en el historial", async () => {
    const { db, h } = semilla();
    await h("registrarGC", "rec", { codigo: "26-200", nombre: "Olga", apellido: "Paez" });
    const ok = await h("gcb_guardar", "rec", { id: 500, datos: { para: "Jorge Cevallos", de: "Olga Páez", servicio: "1 Facial Premium + Topping.", mensaje: "¡Feliz!", validoHasta: "2027-05-28" } });
    assert.equal(ok.ok, true, JSON.stringify(ok));
    const d = await h("gcb_get", "rec", { id: 500 });
    const item = d.item as Row;
    assert.equal(item.para, "Jorge Cevallos");
    assert.equal(item.de, "Olga Páez");
    assert.equal(item.servicio, "1 Facial Premium + Topping.");
    assert.equal(item.validoHasta, "2027-05-28");
    const acc = ((item.historial as Row[]) || []).map((x) => x.accion);
    assert.ok(acc.includes("EDITAR"));
    assert.equal(d.puedeEditar, true);
    assert.equal(d.admin, false);
  });
});
