// 19/12/2026: bootstrap + redactar("bootstrap") recortaba cl_list a las clientas cuya última atención
// era de esa cosmetóloga. El personal con clientes=todos debe ver TODAS, sin teléfonos; tickets sigue en propio.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { MemoryDb } from "./db.ts";
import { handle } from "./handlers.ts";
import { redactar, type SesLite } from "./permisos.ts";
import "./tk109_api.ts";
import "./clientes_beta_api.ts";
import "./tickets_lista_api.ts";
import "./paquetes_beta_api.ts";
import "./erp_api.ts";
import "./inline_api.ts";
import "./ventas_api.ts";
import type { Row } from "./domain.ts";

const HIST = { desde: "", hasta: "", cosm: "", q: "", est: "", seg: "", offset: 0, limit: 50 };
const now = new Date("2026-12-19T18:00:00Z");

const andrea: SesLite = { rol: "cosmetologa", name: "Andrea Robles", short: "Andrea", uid: "u-and" };
const evelyn: SesLite = { rol: "cosmetologa", name: "Evelyn Pérez", short: "Evelyn", uid: "u-eve" };
const recep: SesLite = { rol: "recepcion", name: "Alejandra Rodriguez", short: "Alejandra", uid: "u-ale" };
const admin: SesLite = { rol: "admin", name: "Emilia Gallegos", short: "Emi", uid: "u-adm" };

function semilla() {
  const db = new MemoryDb();
  db.tables.set("sesiones", [
    { token: "eve", uid: "u-eve", rol: "cosmetologa", name: "Evelyn Pérez", short: "Evelyn", exp: "2099-01-01T00:00:00.000Z" },
    { token: "and", uid: "u-and", rol: "cosmetologa", name: "Andrea Robles", short: "Andrea", exp: "2099-01-01T00:00:00.000Z" },
    { token: "dan", uid: "u-dan", rol: "cosmetologa", name: "Daniela Mora", short: "Daniela", exp: "2099-01-01T00:00:00.000Z" },
    { token: "rec", uid: "u-ale", rol: "recepcion", name: "Alejandra Rodriguez", short: "Alejandra", exp: "2099-01-01T00:00:00.000Z" },
    { token: "adm", uid: "u-adm", rol: "admin", name: "Emilia Gallegos", short: "Emi", exp: "2099-01-01T00:00:00.000Z" },
  ]);
  db.tables.set("usuarios", [
    { id: "u-eve", nombre: "Evelyn Pérez", short: "Evelyn", rol: "cosmetologa" },
    { id: "u-and", nombre: "Andrea Robles", short: "Andrea", rol: "cosmetologa" },
    { id: "u-dan", nombre: "Daniela Mora", short: "Daniela", rol: "cosmetologa" },
    { id: "u-ale", nombre: "Alejandra Rodriguez", short: "Alejandra", rol: "recepcion" },
    { id: "u-adm", nombre: "Emilia Gallegos", short: "Emi", rol: "admin" },
  ]);
  db.tables.set("clientas_registro", [
    { id: 1, sheet_row: 10, timestamp: "2026-03-02T15:00:00Z", cedula: "1700000001", nombre: "María", apellido: "Banda", telefono: "0991111111", email: "maria@test.com", sector_donde_vive: "Cumbayá" },
    { id: 2, sheet_row: 11, timestamp: "2026-03-02T15:00:00Z", cedula: "1700000002", nombre: "Lucía", apellido: "Mora", telefono: "0992222222", email: "lucia@test.com", sector_donde_vive: "Quito" },
    { id: 3, sheet_row: 12, timestamp: "2026-03-02T15:00:00Z", cedula: "1700000003", nombre: "Paula", apellido: "Vega", telefono: "0993333333", email: "paula@test.com", sector_donde_vive: "Tumbaco" },
  ]);
  db.tables.set("tickets", [
    { id: 1, sheet_row: 20, so_num: "TK-SO-1", timestamp: "2026-12-10T15:00:00Z", atendido_por: "Evelyn Pérez", nombre: "María", apellido: "Banda", id_3: "1700000001", facial_hecho: "SUNSU-57 Facial K-Lift", estimado: 95, borrado_at: null },
    { id: 2, sheet_row: 21, so_num: "TK-SO-2", timestamp: "2026-12-11T15:00:00Z", atendido_por: "Andrea Robles", nombre: "Lucía", apellido: "Mora", id_3: "1700000002", facial_hecho: "SUNSU-40 Facial Reset", estimado: 46, borrado_at: null },
    { id: 3, sheet_row: 22, so_num: "TK-SO-3", timestamp: "2026-12-12T15:00:00Z", atendido_por: "Daniela Mora", nombre: "Paula", apellido: "Vega", id_3: "1700000003", facial_hecho: "SUNSU-18 Facial", estimado: 50, borrado_at: null },
  ]);
  db.tables.set("paquetes", [
    { id: 1, sheet_row: 4, cedula: "1700000001", nombres: "María", apellidos: "Banda", sku: "SUNSU-58", paquete: "x3 Facial K-Lift", fecha_1: "2026-11-01", uso_1: "01/11/26 Facial K-Lift · Daniela Mora", orig: { codigo: "PQ-001" } },
  ]);
  for (const t of ["catalogo", "erp_productos", "erp_bodegas", "erp_locales", "beta_clientes", "beta_tickets", "beta_ticket_lineas", "solicitudes_cambio", "app_modulos", "cosmetologas", "gift_cards", "beta_paquete_ajustes", "beta_ticket_flags", "beta_ticket_cancelados", "beta_cuadre_link", "beta_migo_facturas_vivo", "beta_pagos", "beta_ticket_envios"]) {
    if (!db.tables.has(t)) db.tables.set(t, []);
  }
  const ctx = { db, now, env: {} as Record<string, string | undefined>, fetchImpl: fetch, legacyLogin: async () => ({}) };
  const h = (a: string, tok: string, p: Row = {}) => handle(a, { token: tok, ...p }, { ...ctx, token: tok }) as Promise<Row>;
  return { db, h };
}

function clientesDe(boot: Row): Row[] {
  const sub = ((boot.r || []) as Row[]).find((x) => x.a === "cl_list");
  assert.ok(sub && sub.d, "bootstrap trajo cl_list: " + JSON.stringify(boot));
  return (((sub!.d as Row).clientes || []) as Row[]);
}

function ticketsDe(boot: Row): Row[] {
  const sub = ((boot.r || []) as Row[]).find((x) => x.a === "tk_historial");
  assert.ok(sub && sub.d, "bootstrap trajo tk_historial: " + JSON.stringify(boot));
  return (((sub!.d as Row).items || []) as Row[]);
}

describe("bootstrap cl_list: cosmetóloga ve todas las clientas", () => {
  it("redactar(bootstrap) no recorta cl_list por la última cosmetóloga y sí oculta teléfonos", () => {
    const payload = {
      ok: true,
      r: [{
        i: 0, a: "cl_list", d: {
          ok: true,
          clientes: [
            { key: "c:1700000001", visitas: 2, ultima: "2026-12-10", cosmetologa: "Evelyn Pérez", nombre: "María Banda", telefono: "0991111111", email: "maria@test.com" },
            { key: "c:1700000002", visitas: 1, ultima: "2026-12-11", cosmetologa: "Andrea Robles", nombre: "Lucía Mora", telefono: "0992222222", email: "lucia@test.com" },
            { key: "c:1700000003", visitas: 1, ultima: "2026-12-12", cosmetologa: "Daniela Mora", nombre: "Paula Vega", telefono: "0993333333", email: "paula@test.com" },
          ],
        },
      }, {
        i: 1, a: "tk_historial", d: {
          ok: true,
          items: [
            { so_num: "TK-SO-1", facial: "K-Lift", tkRow: 20, cosmetologa: "Evelyn Pérez", nombre: "María" },
            { so_num: "TK-SO-2", facial: "Reset", tkRow: 21, cosmetologa: "Andrea Robles", nombre: "Lucía" },
          ],
        },
      }, {
        i: 2, a: "pq_lista", d: {
          ok: true,
          items: [{ codigo: "PQ-001", sesiones: [{ slot: 1, usado: true, cosmetologa: "Daniela Mora" }, { slot: 2, usado: true, cosmetologa: "Andrea Robles" }] }],
        },
      }],
    };
    const and = redactar("bootstrap", structuredClone(payload), andrea) as Row;
    const cls = (((and.r as Row[])[0].d as Row).clientes as Row[]);
    assert.equal(cls.length, 3, "Andrea ve las 3 clientas, no solo las de su última atención");
    assert.deepEqual(cls.map((c) => c.cosmetologa).sort(), ["Andrea Robles", "Daniela Mora", "Evelyn Pérez"]);
    for (const c of cls) {
      assert.equal(c.telefono, undefined);
      assert.equal(c.email, undefined);
    }
    const tks = (((and.r as Row[])[1].d as Row).items as Row[]);
    assert.equal(tks.length, 1);
    assert.equal(tks[0].cosmetologa, "Andrea Robles");
    const ses = (((((and.r as Row[])[2].d as Row).items as Row[])[0].sesiones) as Row[]);
    assert.equal(ses.length, 2, "las sesiones del paquete se ven todas");

    const eve = redactar("bootstrap", structuredClone(payload), evelyn) as Row;
    assert.equal(((((eve.r as Row[])[0].d as Row).clientes) as Row[]).length, 3);
    assert.equal(((((eve.r as Row[])[1].d as Row).items) as Row[]).every((t) => t.cosmetologa === "Evelyn Pérez"), true);

    const rec = redactar("bootstrap", structuredClone(payload), recep) as Row;
    assert.equal(((((rec.r as Row[])[0].d as Row).clientes) as Row[]).length, 3);
    assert.equal(((((rec.r as Row[])[1].d as Row).items) as Row[]).length, 2);
    assert.equal(((((rec.r as Row[])[0].d as Row).clientes) as Row[])[0].telefono, undefined);

    const adm = redactar("bootstrap", structuredClone(payload), admin) as Row;
    assert.equal(((((adm.r as Row[])[0].d as Row).clientes) as Row[]).length, 3);
    assert.equal(((((adm.r as Row[])[0].d as Row).clientes) as Row[])[0].telefono, "0991111111");
    assert.equal(((((adm.r as Row[])[1].d as Row).items) as Row[]).length, 2);
  });

  it("Evelyn y Andrea: bootstrap cl_list trae TODAS las clientas, igual que cl_list sola, sin teléfono", async () => {
    const { h } = semilla();
    for (const tok of ["eve", "and", "dan"]) {
      const sola = await h("cl_list", tok);
      assert.equal(sola.ok, true, String(sola.error));
      const keysSola = ((sola.clientes || []) as Row[]).map((c) => c.key).sort();
      assert.deepEqual(keysSola, ["c:1700000001", "c:1700000002", "c:1700000003"], tok + " cl_list sola");
      const boot = await h("bootstrap", tok, { pedidos: [["cl_list", {}]] });
      assert.equal(boot.ok, true, String(boot.error));
      const cls = clientesDe(boot);
      assert.deepEqual(cls.map((c) => c.key).sort(), keysSola, tok + " bootstrap cl_list");
      for (const c of cls) {
        assert.equal("telefono" in c, false, tok);
        assert.equal("email" in c, false, tok);
        assert.equal("sector" in c, false, tok);
      }
      assert.doesNotMatch(JSON.stringify(cls), /0991111111|0992222222|0993333333|maria@test|lucia@test|paula@test|Cumbayá|Tumbaco/);
    }
  });

  it("tickets dentro de bootstrap para cosmetóloga siguen en tickets=propio", async () => {
    const { h } = semilla();
    const sola = await h("tk_historial", "and", HIST);
    const boot = await h("bootstrap", "and", { pedidos: [["tk_historial", HIST]] });
    const items = ticketsDe(boot);
    assert.equal(items.length, ((sola.items || []) as Row[]).length);
    assert.ok(items.length >= 1);
    assert.ok(items.every((t) => /Andrea/i.test(String(t.cosmetologa || t.cosm || ""))), JSON.stringify(items.map((t) => t.cosmetologa)));
    assert.ok(!JSON.stringify(items).includes("Daniela Mora"));
    assert.ok(!JSON.stringify(items).includes("Evelyn"));
    const eve = ticketsDe(await h("bootstrap", "eve", { pedidos: [["tk_historial", HIST]] }));
    assert.ok(eve.every((t) => /Evelyn/i.test(String(t.cosmetologa || ""))));
    assert.ok(!JSON.stringify(eve).includes("Andrea Robles"));
  });

  it("recepción y admin siguen viendo todas las clientas; admin conserva teléfonos; recepción ve todos los tickets", async () => {
    const { h } = semilla();
    const recCl = clientesDe(await h("bootstrap", "rec", { pedidos: [["cl_list", {}]] }));
    assert.deepEqual(recCl.map((c) => c.key).sort(), ["c:1700000001", "c:1700000002", "c:1700000003"]);
    assert.equal("telefono" in recCl[0], false);
    const recTk = ticketsDe(await h("bootstrap", "rec", { pedidos: [["tk_historial", HIST]] }));
    assert.equal(recTk.length, 3);
    const admCl = clientesDe(await h("bootstrap", "adm", { pedidos: [["cl_list", {}]] }));
    assert.equal(admCl.length, 3);
    assert.ok(admCl.some((c) => String(c.telefono || "").includes("99")));
    const admTk = ticketsDe(await h("bootstrap", "adm", { pedidos: [["tk_historial", HIST]] }));
    assert.equal(admTk.length, 3);
    const solaAdm = await h("cl_list", "adm");
    assert.equal(((solaAdm.clientes || []) as Row[]).length, 3);
  });

  it("al actualizar la PWA se tira la copia recortada de cl_list", () => {
    const datos = readFileSync(new URL("../../../mc-datos.js", import.meta.url), "utf8");
    const sw = readFileSync(new URL("../../../sw.js", import.meta.url), "utf8");
    const html = readFileSync(new URL("../../../index.html", import.meta.url), "utf8");
    assert.match(datos, /DATOS_GEN = "cllist-todas-20261219"/);
    assert.match(datos, /olvidar\("cl_list"\)/);
    assert.match(sw, /const CACHE = "sunsu-2026-12-23-PAGO-DIRECTO-SALDO"/);
    assert.match(html, /window\.SUNSU_CACHE = "sunsu-2026-12-23-PAGO-DIRECTO-SALDO"/);
    assert.match(html, /mc-datos\.js\?v=20261219fastapi/);
  });
});
