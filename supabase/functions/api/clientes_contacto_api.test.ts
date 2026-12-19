// PR #795: rellenarContactosDeFuentes pedía la columna email en beta_clientes y
// clientas_registro. Esas tablas no la tienen (el correo vive en datos / orig),
// PostgREST respondía 400 (42703) y el catch bajaba las dos tablas enteras.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MemoryDb } from "./db.ts";
import { consultarEnJs, type Consulta, type Resultado } from "./query.ts";
import { rellenarContactosDeFuentes } from "./clientes_contacto_api.ts";
import type { Row } from "./domain.ts";
import type { Ctx } from "./lib.ts";

const COLS_BETA = new Set([
  "key", "datos", "borrado", "borrado_motivo", "borrado_por", "borrado_at",
  "historial", "actualizado_por", "updated_at", "codigo", "cedula", "telefono",
  "nombre", "origen", "created_at",
]);
const COLS_REG = new Set([
  "id", "sheet_row", "timestamp", "cedula", "nombre", "apellido", "fecha_de_nacimiento",
  "column_19", "column_18", "sector_donde_vive", "tipo_de_piel", "estado_actual",
  "alergias", "medicacion", "condiciones_medicas_o_dermatologicas_que_debamos_saber",
  "reacciones_previas_a_tratamientos", "uso_de_exfoliantes_retintines",
  "ciclo_mestrual_si_aplica", "deseas_extracciones_de_comedones_o_espinillas_si_es_nec",
  "cortesia_complementaria", "apruebo_consentimiento_individual", "telefono",
  "autoriza_fotos", "firma", "orig", "created_at", "updated_at", "borrado_at", "borrado_por",
]);

class SpyDb extends MemoryDb {
  alls: string[] = [];
  consultas: { table: string; q: Consulta }[] = [];
  async all(table: string): Promise<Row[]> {
    this.alls.push(table);
    return super.all(table);
  }
  async consultar(table: string, q: Consulta): Promise<Resultado> {
    this.consultas.push({ table, q });
    const permitidas = table === "beta_clientes" ? COLS_BETA : table === "clientas_registro" ? COLS_REG : null;
    if (permitidas) {
      for (const c of q.cols || []) {
        if (!permitidas.has(c)) throw new Error(table + " 400 42703 column " + c + " does not exist");
      }
    }
    return consultarEnJs(await MemoryDb.prototype.all.call(this, table), q);
  }
}

function ctxDe(db: SpyDb): Ctx {
  return { db, now: new Date("2026-12-19T15:00:00Z"), env: {}, fetchImpl: fetch, legacyLogin: async () => ({}) };
}

function colsDe(db: SpyDb, table: string): string[] {
  return db.consultas.filter((c) => c.table === table).flatMap((c) => c.q.cols || []);
}

describe("rellenarContactosDeFuentes no pide columna email", () => {
  it("consulta solo columnas reales de beta_clientes y clientas_registro, sin caer a all()", async () => {
    const db = new SpyDb();
    db.tables.set("beta_clientes", [{
      key: "c:0911111111", cedula: "0911111111", nombre: "Ana Perez", telefono: "+593991111111",
      datos: { email: "ana@ex.com", telefono: "+593991111111" }, borrado: false,
    }]);
    db.tables.set("clientas_registro", [{
      cedula: "0911111111", nombre: "Ana", apellido: "Perez", telefono: "0991111111",
      orig: { email: "ana@ex.com" },
    }]);
    const r = await rellenarContactosDeFuentes(ctxDe(db), "test", [
      { cedula: "0911111111", nombre: "Ana Perez", telefono: "0991111111", email: "ana@ex.com", fuente: "acuity" },
    ]);
    assert.ok(r && r.ok === true);
    const colsCli = colsDe(db, "beta_clientes");
    const colsReg = colsDe(db, "clientas_registro");
    assert.ok(colsCli.length > 0, "beta_clientes se pide con consultar");
    assert.ok(colsReg.length > 0, "clientas_registro se pide con consultar");
    assert.equal(colsCli.includes("email"), false, "beta_clientes no tiene columna email");
    assert.equal(colsReg.includes("email"), false, "clientas_registro no tiene columna email");
    assert.equal(db.alls.includes("beta_clientes"), false, "sin 400 no baja beta_clientes entera");
    assert.equal(db.alls.includes("clientas_registro"), false, "sin 400 no baja clientas_registro entera");
  });

  it("lee el email ya guardado en datos.email y orig.email/correo, sin pisarlo", async () => {
    const db = new SpyDb();
    db.tables.set("beta_clientes", [{
      key: "c:0922222222", cedula: "0922222222", nombre: "Bea Ruiz", telefono: "+593992222222",
      datos: { email: "bea@ex.com" }, borrado: false,
    }]);
    db.tables.set("clientas_registro", [{
      cedula: "0933333333", nombre: "Cata", apellido: "Lopez", telefono: "0993333333",
      orig: { correo: "cata@ex.com" },
    }]);
    const r = await rellenarContactosDeFuentes(ctxDe(db), "test", [
      { cedula: "0922222222", nombre: "Bea Ruiz", email: "otra@ex.com", fuente: "acuity" },
      { cedula: "0933333333", nombre: "Cata Lopez", email: "nueva@ex.com", fuente: "acuity" },
    ]);
    assert.ok(r);
    assert.equal(r!.email_rellenados, 0);
    assert.equal(colsDe(db, "beta_clientes").includes("email"), false);
    assert.equal(colsDe(db, "clientas_registro").includes("email"), false);
    assert.ok(colsDe(db, "beta_clientes").includes("datos"));
    assert.ok(colsDe(db, "clientas_registro").includes("orig"));
  });
});
