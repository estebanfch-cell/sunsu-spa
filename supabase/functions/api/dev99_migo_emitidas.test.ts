import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MemoryDb } from "./db.ts";
import { handle } from "./handlers.ts";
import "./tickets_beta_api.ts";
import "./migo_cuadre_api.ts";
import type { Row } from "./domain.ts";

// DEV-99 (Emilia 15/12): el import de Migo trae TODA factura emitida, cobrada o no. Sin cobro queda con el pago pendiente.
function ctxCon(db: MemoryDb) {
  db.tables.set("sesiones", [{ token: "adm", uid: "admin", rol: "admin", name: "Emilia", exp: "2099-01-01T00:00:00.000Z" }]);
  db.tables.set("usuarios", [{ id: "admin", nombre: "Emilia", rol: "admin" }]);
  for (const t of ["tickets", "beta_migo_facturas_vivo", "beta_migo_importes", "beta_cuadre_link", "beta_ticket_flags", "log_acciones", "beta_migo_borradores"]) if (!db.tables.has(t)) db.tables.set(t, []);
  return { db, now: new Date("2026-12-15T22:00:00Z"), env: {} as Record<string, string | undefined>, fetchImpl: fetch, token: "adm", legacyLogin: async () => ({}) };
}

describe("DEV-99 migo_importar con facturas emitidas sin cobro", () => {
  it("una factura sin cobro (pendiente_pago) se guarda sin forma ni pagos, con sus ítems", async () => {
    const db = new MemoryDb();
    const ctx = ctxCon(db);
    const r = await handle("migo_importar", { token: "adm", fuente: "xls", facturas: [
      { factura: "001-001-000003169", fecha: "2026-12-15", cliente: "PLAYTIME CIA. LTDA.", total: 448.5, subtotal: 390, forma: "", formas_pago: [], pendiente_pago: true,
        lineas: [{ codigo: "SUNSU-35", sku: "SUNSU-35", producto: 'GIFT CARD "PLAYTIME"', cantidad: 13, precio_unit: 30, subtotal: 390, iva: 58.5, total: 448.5 }] },
    ] }, ctx) as Row;
    assert.equal(r.ok, true, String(r.error));
    const v = (db.tables.get("beta_migo_facturas_vivo") || []).find((x) => x.factura === "001-001-000003169")!;
    assert.ok(v, "la factura sin cobro debe existir en la tabla viva");
    assert.equal(Number(v.total), 448.5);
    assert.equal(v.forma, null);
    assert.equal(((v.lineas as Row[]) || []).length, 1);
    assert.equal(((v.lineas as Row[])[0]).cantidad, 13);
  });

  it("si la factura ya estaba cobrada, la corrida sin cobro NO le borra la forma de pago", async () => {
    const db = new MemoryDb();
    const ctx = ctxCon(db);
    await handle("migo_importar", { token: "adm", facturas: [
      { factura: "001-001-000003115", fecha: "2026-12-10", cliente: "JORGE RIPALDA", total: 15, forma: "tarjeta", formas_pago: [{ forma: "tarjeta", valor: 15 }] },
    ] }, ctx);
    await handle("migo_importar", { token: "adm", facturas: [
      { factura: "001-001-000003115", fecha: "2026-12-10", cliente: "JORGE RIPALDA", total: 15, forma: "", formas_pago: [], pendiente_pago: true },
    ] }, ctx);
    const v = (db.tables.get("beta_migo_facturas_vivo") || []).find((x) => x.factura === "001-001-000003115")!;
    assert.equal(v.forma, "tarjeta");
    assert.deepEqual(v.formas_pago, [{ forma: "tarjeta", valor: 15 }]);
  });

  it("cuando llega el cobro, la factura pendiente recibe su forma de pago", async () => {
    const db = new MemoryDb();
    const ctx = ctxCon(db);
    await handle("migo_importar", { token: "adm", facturas: [
      { factura: "001-001-000003167", fecha: "2026-12-15", cliente: "ADRIANA ORTIZ", total: 15, forma: "", formas_pago: [], pendiente_pago: true },
    ] }, ctx);
    await handle("migo_importar", { token: "adm", facturas: [
      { factura: "001-001-000003167", fecha: "2026-12-15", cliente: "ADRIANA ORTIZ", total: 15, forma: "transferencia", formas_pago: [{ forma: "transferencia", valor: 15 }] },
    ] }, ctx);
    const v = (db.tables.get("beta_migo_facturas_vivo") || []).find((x) => x.factura === "001-001-000003167")!;
    assert.equal(v.forma, "transferencia");
  });
});
