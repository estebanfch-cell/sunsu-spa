import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { MemoryDb } from "./db.ts";
import { handle } from "./handlers.ts";
import "./handlers_extra.ts";
import "./wa_api.ts";
import { gateAccion, DEFAULT_MATRIZ, redactar, type SesLite } from "./permisos.ts";
import type { Row } from "./domain.ts";

const root = new URL("../../../", import.meta.url);
const js = (name: string) => readFileSync(new URL(name, root), "utf8");
const recep = (): SesLite => ({ rol: "recepcion", name: "Alejandra", short: "Ale", uid: "u-ale" });
const visor = (): SesLite => ({ rol: "visor", name: "Visor", short: "Visor", uid: "u-visor" });

function semilla() {
  const db = new MemoryDb();
  db.tables.set("sesiones", [
    { token: "adm", uid: "admin", rol: "admin", name: "Emilia", exp: "2099-01-01T00:00:00.000Z" },
    { token: "ale", uid: "u-ale", rol: "recepcion", name: "Alejandra Rodriguez", exp: "2099-01-01T00:00:00.000Z" },
    { token: "vis", uid: "u-visor", rol: "visor", name: "Visor", exp: "2099-01-01T00:00:00.000Z" },
  ]);
  db.tables.set("usuarios", [
    { id: "admin", nombre: "Emilia", short: "Emilia", rol: "admin" },
    { id: "u-ale", nombre: "Alejandra Rodriguez", short: "Alejandra", rol: "recepcion" },
    { id: "u-visor", nombre: "Visor", short: "Visor", rol: "visor" },
  ]);
  db.tables.set("app_modulos", []);
  db.tables.set("app_kv", []);
  db.tables.set("configuracion", [
    { col_1: "MENSAJE ATRASADAS", col_2: "Hola {nombre} 🌸 te extrañamos en Sunsu Spa. Ya pasó tu fecha ({fecha}). ¿Agendamos tu facial?" },
    { col_1: "MENSAJE PRÓXIMAS", col_2: "Hola {nombre}, se acerca tu facial ({fecha}). ¿Agendamos?" },
  ]);
  db.tables.set("clientas_registro", [
    { cedula: "1700000001", nombre: "María", apellido: "Banda", telefono: "0991234567", fecha_de_nacimiento: "1990-12-10" },
    { cedula: "1700000002", nombre: "Lucía", apellido: "Pérez", telefono: "", fecha_de_nacimiento: "1988-01-01" },
  ]);
  db.tables.set("tickets", [
    { id: 1, sheet_row: 88, so_num: "TK-SO-1888", timestamp: "2026-11-10T15:00:00Z", nombre: "María", apellido: "Banda", id_3: "1700000001", atendido_por: "Andrea", fecha_retorno: "2026-11-20", estimado: 40 },
    { id: 2, sheet_row: 89, so_num: "TK-SO-1889", timestamp: "2026-11-12T15:00:00Z", nombre: "Lucía", apellido: "Pérez", id_3: "1700000002", atendido_por: "Daniela", fecha_retorno: "2026-11-18", estimado: 40 },
  ]);
  db.tables.set("beta_tickets", []);
  db.tables.set("beta_clientes", []);
  db.tables.set("wa_enviados", []);
  db.tables.set("seguimiento_memoria", []);
  const c = { db, now: new Date("2026-12-02T16:00:00-05:00"), env: {} as Record<string, string | undefined>, fetchImpl: fetch, legacyLogin: async () => ({}) };
  const h = (a: string, tok: string, p: Row = {}) => handle(a, { token: tok, ...p }, { ...c, token: tok }) as Promise<Row>;
  return { db, h };
}

describe("Seguimiento WhatsApp: botón sin exponer teléfono", () => {
  it("recepción ve tiene_tel y nunca el número en getSeguimiento", async () => {
    const { h } = semilla();
    const out = await h("getSeguimiento", "ale") as { items: Row[]; cumples?: Row[] };
    assert.ok(!("error" in out) || !out.error, String((out as Row).error));
    const maria = (out.items || []).find((x) => x.cedula === "1700000001" || String(x.nombre).includes("María"));
    const lucia = (out.items || []).find((x) => String(x.nombre).includes("Lucía") || x.cedula === "1700000002");
    assert.ok(maria, "debe listar a María atrasada");
    assert.equal(maria!.tiene_tel, true);
    assert.equal(maria!.telefono, undefined);
    assert.ok(!("telefono" in maria!));
    assert.equal(lucia?.tiene_tel, false);
    for (const it of out.items || []) {
      assert.ok(!("telefono" in it) || it.telefono === undefined, "ningún ítem de recepción lleva teléfono");
    }
    for (const cu of out.cumples || []) {
      assert.ok(!("telefono" in cu) || cu.telefono === undefined);
    }
  });

  it("admin sí puede ver el teléfono, y tiene_tel coincide", async () => {
    const { h } = semilla();
    const out = await h("getSeguimiento", "adm") as { items: Row[] };
    const maria = (out.items || []).find((x) => x.cedula === "1700000001");
    assert.ok(maria);
    assert.equal(maria!.tiene_tel, true);
    assert.ok(String(maria!.telefono || "").replace(/\D/g, "").length >= 9);
  });

  it("redactar deja tiene_tel y quita telefono a recepción", () => {
    const out = redactar("getSeguimiento", {
      items: [{ nombre: "Ana", telefono: "0991234567", tiene_tel: true }],
      cumples: [{ nombre: "Ana", telefono: "0991234567", tiene_tel: true }],
    }, recep(), DEFAULT_MATRIZ) as { items: Row[]; cumples: Row[] };
    assert.equal(out.items[0].tiene_tel, true);
    assert.equal(out.items[0].telefono, undefined);
    assert.equal(out.cumples[0].tiene_tel, true);
    assert.equal(out.cumples[0].telefono, undefined);
  });

  it("wa_preparar con tkRow arma wa.me y no devuelve el número a recepción", async () => {
    const { h } = semilla();
    const out = await h("wa_preparar", "ale", { tkRow: 88, tipo: "recordatorio", atrasada: "1", cedula: "1700000001", nombre: "María", apellido: "Banda" });
    assert.equal(out.tiene_tel, true, String(out.error));
    assert.equal(out.telefono, undefined);
    assert.match(String(out.wa_url || ""), /^https:\/\/wa\.me\/593991234567/);
    assert.match(String(out.texto || ""), /María|Maria/i);
    assert.match(String(out.texto || ""), /20\/11\/2026/);
    assert.ok(!JSON.stringify(out).includes("0991234567"), "el JSON de recepción no debe traer el número local");
  });

  it("sin teléfono: tiene_tel false y no hay wa_url", async () => {
    const { h } = semilla();
    const out = await h("wa_preparar", "ale", { tkRow: 89, tipo: "recordatorio", atrasada: "1", cedula: "1700000002", nombre: "Lucía" });
    assert.equal(out.tiene_tel, false);
    assert.ok(!out.wa_url);
  });

  it("seguimientoWaEnviado deja la clienta como enviada", async () => {
    const { h } = semilla();
    const r = await h("seguimientoWaEnviado", "ale", { tkRow: 88, cedula: "1700000001", nombre: "María", apellido: "Banda" });
    assert.equal(r.ok, true, String(r.error));
    const out = await h("getSeguimiento", "ale") as { items: Row[] };
    const maria = (out.items || []).find((x) => x.cedula === "1700000001");
    assert.equal(maria!.waEnviado, true);
  });

  it("el visor no puede pedir seguimiento ni wa_preparar", () => {
    assert.ok(gateAccion("getSeguimiento", visor(), DEFAULT_MATRIZ));
    assert.ok(gateAccion("wa_preparar", visor(), DEFAULT_MATRIZ));
    assert.ok(gateAccion("seguimientoWaEnviado", visor(), DEFAULT_MATRIZ));
  });

  it("la lista de seguimiento usa el icono oficial, wa_preparar y no pinta el teléfono", () => {
    const src = js("beta-screens.js");
    assert.match(src, /function _segWaEnviar\(tkRow, cedula, nombre, apellido, atrasada\)/);
    assert.match(src, /api\('wa_preparar'/);
    assert.match(src, /api\('seguimientoWaEnviado'/);
    assert.match(src, /title="Sin teléfono"/);
    assert.match(src, /WA_ICON_SVG/);
    assert.match(src, /role==='visor'/);
    assert.doesNotMatch(src, /it\.telefono\s*\?\s*' · 📱 '/);
    assert.doesNotMatch(src, /function _segWaEnviar\(tkRow, tel, waMsg/);
    assert.doesNotMatch(src, /_segWaEnviar\([^)]*telD/);
  });
});
