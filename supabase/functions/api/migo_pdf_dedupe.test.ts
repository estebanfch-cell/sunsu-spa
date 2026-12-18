// 18/12/2026: adjuntar el mismo PDF de Migo dos veces no puede duplicar app_archivos
// ni reescribir el ticket si el enlace ya apunta al mismo archivo.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { MemoryDb } from "./db.ts";
import { handle } from "./handlers.ts";
import "./tickets_beta_api.ts";
import "./migo_cuadre_api.ts";
import type { Row } from "./domain.ts";

const FAC = "001-001-000002951";
const DATA = "data:application/pdf;base64,JVBERi0xLjE="; // %PDF-1.1
const root = new URL("../../../", import.meta.url);
const file = (p: string) => readFileSync(new URL(p, root), "utf8");

function semilla(extra: Record<string, Row[]> = {}) {
  const db = new MemoryDb();
  db.tables.set("sesiones", [{ token: "adm", uid: "admin", rol: "admin", name: "Emilia", exp: "2099-01-01T00:00:00.000Z" }]);
  db.tables.set("usuarios", [{ id: "admin", nombre: "Emilia", rol: "admin" }]);
  db.tables.set("tickets", extra.tickets || [
    { id: 1886, sheet_row: 1887, so_num: "TK-SO-1893", timestamp: "2026-11-17T11:55:00Z", nombre: "Camila", apellido: "Cadena", estimado: 65, fac: true, fac_7: "2951.0", cob: true, comp: "Trans:1", orig: {} },
  ]);
  db.tables.set("beta_tickets", extra.beta_tickets || []);
  db.tables.set("beta_ticket_flags", []);
  db.tables.set("beta_migo_facturas_vivo", extra.beta_migo_facturas_vivo || [{ factura: FAC, seq: 2951, fecha: "2026-11-17", cliente: "CAMILA CADENA", total: 65 }]);
  db.tables.set("beta_cuadre_link", extra.beta_cuadre_link || [{ ticket_id: 1886, factura: FAC, tipo: "numero", confianza: "alta", estado: "cuadra" }]);
  db.tables.set("app_archivos", extra.app_archivos || []);
  db.tables.set("log_acciones", []);
  const ctx = { db, now: new Date("2026-12-18T12:00:00Z"), env: {} as Record<string, string | undefined>, fetchImpl: fetch, token: "adm", legacyLogin: async () => ({}) };
  return { db, ctx };
}

function escriturasTicket(db: MemoryDb): number {
  return db.writes.filter((w) => w.table === "beta_tickets").length;
}

describe("PDF Migo: no duplicar app_archivos", () => {
  it("la segunda llamada con el mismo PDF reutiliza el id y no reescribe el ticket", async () => {
    const { db, ctx } = semilla();
    const r1 = await handle("migo_adjuntar_pdfs", { token: "adm", pdfs: [{ factura: FAC, data: DATA }] }, ctx) as Row;
    assert.equal(r1.ok, true, String(r1.error));
    assert.equal(r1.adjuntos, 1);
    assert.equal((db.tables.get("app_archivos") || []).length, 1);
    const id1 = String((db.tables.get("app_archivos") || [])[0].id);
    const cab1 = (db.tables.get("beta_tickets") || []).find((c) => String(c.clave).includes("1893"))!;
    const url1 = String(((cab1.datos as Row).factura_pdf as Row).url);
    assert.equal(url1, "archivo:" + id1);
    const writesTrasPrimera = escriturasTicket(db);
    assert.ok(writesTrasPrimera >= 1);

    const r2 = await handle("migo_adjuntar_pdfs", { token: "adm", pdfs: [{ factura: FAC, data: DATA }] }, ctx) as Row;
    assert.equal(r2.ok, true, String(r2.error));
    assert.equal((db.tables.get("app_archivos") || []).length, 1, "no crea una segunda fila");
    assert.equal(String((db.tables.get("app_archivos") || [])[0].id), id1, "reutiliza el id existente");
    const cab2 = (db.tables.get("beta_tickets") || []).find((c) => String(c.clave).includes("1893"))!;
    assert.equal(String(((cab2.datos as Row).factura_pdf as Row).url), url1);
    assert.equal(escriturasTicket(db), writesTrasPrimera, "no reescribe el ticket");
    assert.equal(r2.tickets, 0);
    assert.equal(r2.reutilizados, 1);
  });

  it("si el PDF ya está en app_archivos, no inserta otra fila aunque el ticket aún no lo tenga", async () => {
    const { db, ctx } = semilla({
      app_archivos: [{ id: "pdfexistente01", kind: "factura_migo", nombre: "Factura " + FAC, mime: "application/pdf", data_b64: "JVBERi0xLjE=", created_at: "2026-12-01T00:00:00Z" }],
    });
    const r = await handle("migo_adjuntar_pdfs", { token: "adm", pdfs: [{ factura: FAC, data: DATA }] }, ctx) as Row;
    assert.equal(r.ok, true, String(r.error));
    const arch = db.tables.get("app_archivos") || [];
    assert.equal(arch.length, 1);
    assert.equal(arch[0].id, "pdfexistente01");
    const cab = (db.tables.get("beta_tickets") || []).find((c) => String(c.clave).includes("1893"))!;
    assert.equal(String(((cab.datos as Row).factura_pdf as Row).url), "archivo:pdfexistente01");
  });

  it("dos tickets de la misma factura comparten un solo PDF", async () => {
    const { db, ctx } = semilla({
      tickets: [
        { id: 1886, sheet_row: 1887, so_num: "TK-SO-1893", timestamp: "2026-11-17T11:55:00Z", nombre: "Camila", apellido: "Cadena", estimado: 40, fac: true, fac_7: "2951.0", cob: true, orig: {} },
        { id: 1887, sheet_row: 1888, so_num: "TK-SO-1894", timestamp: "2026-11-17T12:10:00Z", nombre: "Camila", apellido: "Cadena", estimado: 25, fac: true, fac_7: "2951.0", cob: true, orig: {} },
      ],
      beta_cuadre_link: [
        { ticket_id: 1886, factura: FAC, tipo: "numero", confianza: "alta", estado: "cuadra" },
        { ticket_id: 1887, factura: FAC, tipo: "numero", confianza: "alta", estado: "cuadra" },
      ],
    });
    const r = await handle("migo_adjuntar_pdfs", { token: "adm", pdfs: [{ factura: FAC, data: DATA }] }, ctx) as Row;
    assert.equal(r.ok, true, String(r.error));
    assert.equal((db.tables.get("app_archivos") || []).length, 1);
    const id = String((db.tables.get("app_archivos") || [])[0].id);
    const urls = (db.tables.get("beta_tickets") || []).map((c) => String((((c.datos as Row).factura_pdf) as Row).url));
    assert.deepEqual(urls.sort(), ["archivo:" + id, "archivo:" + id]);
  });

  it("migo_pdfs_adjuntos lista las facturas que ya tienen PDF", async () => {
    const { db, ctx } = semilla();
    await handle("migo_adjuntar_pdfs", { token: "adm", pdfs: [{ factura: FAC, data: DATA }] }, ctx);
    const r = await handle("migo_pdfs_adjuntos", { token: "adm" }, ctx) as Row;
    assert.equal(r.ok, true, String(r.error));
    assert.ok((r.facturas as string[]).includes(FAC));
    assert.equal((db.tables.get("app_archivos") || []).length, 1);
  });
});

describe("vouchers nuevos más livianos; fotos de facial iguales", () => {
  it("mc-caja y mc-tickets comprimen vouchers a 1280 px y JPEG 0.75", () => {
    const caja = file("mc-caja.js");
    const tk = file("mc-tickets.js");
    const screens = file("beta-screens.js");
    assert.match(caja, /1280 \/ Math\.max/);
    assert.match(caja, /toDataURL\("image\/jpeg", 0\.75\)/);
    assert.doesNotMatch(caja, /1600 \/ Math\.max/);
    assert.match(tk, /comprimirCon\(file, 1280, 0\.75\)/);
    assert.match(screens, /1280 \/ Math\.max/);
    assert.match(screens, /toDataURL\("image\/jpeg", 0\.75\)/);
  });

  it("las fotos de antes/después siguen en 1600 px y calidad 0.85", () => {
    const tk = file("mc-tickets.js");
    assert.match(tk, /max: 1600, calidad: 0\.85/);
    assert.match(tk, /comprimirCon\(file, 1600, 0\.85\)/);
    assert.match(tk, /comprimirFacial/);
  });
});

describe("SQL 0104 de limpieza segura", () => {
  it("es idempotente, no se aplica solo y no borra audit_log", () => {
    const sql = file("docs/supabase/pending/0104_limpiar_duplicados_migo_y_audit.sql");
    assert.match(sql, /NO se ejecuta desde el despliegue/);
    assert.match(sql, /kind = 'factura_migo'/);
    assert.match(sql, /001-001-000002984/);
    assert.match(sql, /tmp_migo_keep/);
    assert.match(sql, /omitido', 'base64'/);
    assert.match(sql, /tabla = 'app_archivos'/);
    assert.match(sql, /VACUUM FULL/);
    assert.doesNotMatch(sql, /delete from public\.audit_log/i);
    assert.doesNotMatch(sql, /truncate/i);
  });
});
