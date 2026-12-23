import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { MemoryDb } from "./db.ts";
import { handle } from "./handlers.ts";
import "./gift_beta_api.ts";
import {
  extraerCodigosGc,
  parseCodigoGc,
  coincideBusquedaGc,
  blancosGift,
  siguientesGift,
  proponerCodigoFisico,
  codigoTomado,
} from "./gift_beta.ts";
import type { Row } from "./domain.ts";

const root = new URL("../../../", import.meta.url);
const file = (rel: string) => readFileSync(new URL(rel, root), "utf8");
const CACHE = "sunsu-2026-12-23-PAGO-DIRECTO-SALDO";

function semilla() {
  const db = new MemoryDb();
  db.tables.set("sesiones", [
    { token: "adm", uid: "admin", rol: "admin", name: "Emilia", exp: "2099-01-01T00:00:00.000Z" },
    { token: "rec", uid: "u-and", rol: "recepcion", name: "Andrea", exp: "2099-01-01T00:00:00.000Z" },
  ]);
  db.tables.set("usuarios", [
    { id: "admin", nombre: "Emilia", rol: "admin" },
    { id: "u-and", nombre: "Andrea", rol: "recepcion" },
  ]);
  const cards: Row[] = [
    { id: 440, sheet_row: 442, codigo_gc: "26-188", origin: "beta" },
    { id: 441, sheet_row: 443, codigo_gc: "26-189-A", dia: 2, mes: 12, ano: 2026, nombre_comprador: "Rommy", apellido_comprador: "Miño", cedula_comprador: "1712342318001", notas: "Abono de $40. De: Rommy Miño. Para: Mi amigo secreto", origin: "beta", usado: false },
    { id: 442, sheet_row: 444, codigo_gc: "26-190-A", dia: 3, mes: 12, ano: 2026, nombre_comprador: "María", apellido_comprador: "Correa", cedula_comprador: "1702788603", notas: "Para: María Elena Proaño", origin: "beta", usado: false },
    { id: 443, sheet_row: 445, codigo_gc: "26-191", dia: 4, mes: 12, ano: 2026, nombre_comprador: "Stephania", apellido_comprador: "Correa", origin: "beta" },
    { id: 444, sheet_row: 446, codigo_gc: "26-192", dia: 4, mes: 12, ano: 2026, nombre_comprador: "Olga", apellido_comprador: "Sierra", origin: "beta" },
    { id: 445, sheet_row: 447, codigo_gc: "26-193", origin: "beta" },
    { id: 446, sheet_row: 448, codigo_gc: "26-194", origin: "beta" },
  ];
  db.tables.set("gift_cards", cards);
  db.tables.set("beta_gift_ajustes", [
    { gift_id: 441, codigo: "26-189-A", para: "Mi amigo secreto", de: "Rommy Miño", ticket_venta: "TK-SO-2073" },
    { gift_id: 442, codigo: "26-190-A", para: "María Elena Proaño", ticket_venta: "TK-SO-2081" },
  ]);
  for (const t of ["gift_cards_digitales", "catalogo", "paquetes", "tickets", "log_acciones"]) db.tables.set(t, []);
  const env = { SUPABASE_URL: "https://x.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "sk-test" };
  const h = (a: string, tok: string, p: Row = {}) =>
    handle(a, { token: tok, ...p }, { db, now: new Date("2026-12-07T18:49:00Z"), env, fetchImpl: fetch, legacyLogin: async () => ({}), token: tok } as never) as Promise<Row>;
  return { db, h, cards };
}

describe("DEV-78 · sufijos de gift card (-A, -B)", () => {
  it("parsea y extrae el código completo, no el base suelto", () => {
    assert.deepEqual(parseCodigoGc("26-189-B"), { codigo: "26-189-B", base: "26-189", sufijo: "B", yy: "26", num: 189 });
    assert.deepEqual(parseCodigoGc("26-189"), { codigo: "26-189", base: "26-189", sufijo: "", yy: "26", num: 189 });
    assert.equal(parseCodigoGc("xx"), null);
    assert.deepEqual(extraerCodigosGc("GC, 26-188, 26-189-B, 26-190-B[F]"), ["26-188", "26-189-B", "26-190-B"]);
    assert.deepEqual(extraerCodigosGc("Gift Card, 26-189-B"), ["26-189-B"]);
    assert.ok(!extraerCodigosGc("Gift Card, 26-189-B").includes("26-189"));
    assert.equal(coincideBusquedaGc("26-189-A", "26-189"), true);
    assert.equal(coincideBusquedaGc("26-189-B", "26-189"), true);
    assert.equal(coincideBusquedaGc("26-190-A", "26-189"), false);
  });

  it("el pool sigue ofreciendo 188, 193 y 194 cuando 189-A y 190-A están vendidas", () => {
    const { cards } = semilla();
    assert.deepEqual(blancosGift(cards, "26").map((r) => r.codigo_gc), ["26-188", "26-193", "26-194"]);
    assert.deepEqual(siguientesGift(cards, "26", 3).map((x) => x.codigo), ["26-188", "26-193", "26-194"]);
  });

  it("propone 26-189-B si el base ya está vendido, y deja 26-188 libre del pool", () => {
    const { cards } = semilla();
    const b = proponerCodigoFisico(cards, "26-189");
    assert.equal(b.codigo, "26-189-B");
    assert.match(String(b.aviso), /26-189-B/);
    const exacto = proponerCodigoFisico(cards, "26-189-B");
    assert.equal(exacto.codigo, "26-189-B");
    assert.equal(exacto.error, undefined);
    const pool = proponerCodigoFisico(cards, "26-188");
    assert.equal(pool.codigo, "26-188");
    assert.equal(pool.error, undefined);
    assert.equal(pool.aviso, undefined);
    const tomado = proponerCodigoFisico(cards, "26-189-A");
    assert.equal(tomado.error, "26-189-A ya está vendido.");
    assert.equal(codigoTomado(cards, "26-189-A"), true);
    assert.equal(codigoTomado(cards, "26-189-B"), false);
    assert.equal(codigoTomado(cards, "26-189"), false);
  });

  it("buscar 26-189 lista la familia con titular, Para, saldo y ticket, y marca conflicto", async () => {
    const { db, h } = semilla();
    (db.tables.get("gift_cards") as Row[]).push({
      id: 500, sheet_row: 500, codigo_gc: "26-189-B", dia: 7, mes: 12, ano: 2026,
      nombre_comprador: "Cliente", apellido_comprador: "Hoy", notas: "Para: Destinataria", origin: "beta", usado: false,
    });
    (db.tables.get("beta_gift_ajustes") as Row[]).push({ gift_id: 500, codigo: "26-189-B", para: "Destinataria", ticket_venta: "TK-SO-9999" });
    const d = await h("buscarGiftCards", "rec", { q: "26-189" }) as Row;
    const lista = (d.resultados as Row[]) || [];
    const fam = lista.filter((x) => x.familia);
    assert.equal(d.conflicto, true);
    assert.equal(fam.length, 2);
    const a = fam.find((x) => x.codigo === "26-189-A");
    const b = fam.find((x) => x.codigo === "26-189-B");
    assert.ok(a && b);
    assert.equal(a.titular, "Rommy Miño");
    assert.equal(a.para, "Mi amigo secreto");
    assert.equal(a.ticket, "TK-SO-2073");
    assert.equal(b.titular, "Cliente Hoy");
    assert.equal(b.para, "Destinataria");
    assert.equal(b.ticket, "TK-SO-9999");
    assert.equal(a.conflicto, true);
    assert.equal(b.conflicto, true);
  });

  it("proponerCodigoGC está permitido al personal (no solo admin)", async () => {
    const { h } = semilla();
    const d = await h("proponerCodigoGC", "rec", { codigo: "26-189" }) as Row;
    assert.equal(d.error, undefined);
    assert.equal(d.codigo, "26-189-B");
    assert.match(String(d.aviso), /26-189-B/);
  });

  it("la UI deja escribir el código físico, avisa si hay más de una y muestra el sufijo", () => {
    const js = file("beta-screens.js");
    assert.match(js, /function aplicarCodigoFisicoPaqGC\(/);
    assert.match(js, /Código de la tarjeta física/);
    assert.match(js, /proponerCodigoGC/);
    assert.match(js, /function _gcBuscarLista\(/);
    assert.match(js, /Hay más de una gift card con este número/);
    assert.match(js, /Elige por el nombre/);
    assert.match(js, /_gcLineaPersona/);
    assert.match(js, /Para: /);
    assert.match(js, /26-189-B/);
    assert.ok(js.includes("filter(function(s){return s&&s.codigo;})"));
    const html = file("index.html");
    const sw = file("sw.js");
    assert.match(html, new RegExp('window\\.SUNSU_CACHE = "' + CACHE + '"'));
    assert.match(sw, new RegExp('const CACHE = "' + CACHE + '"'));
  });

  it("el nombre del PDF conserva el sufijo", () => {
    const api = file("supabase/functions/api/gift_beta_api.ts");
    assert.ok(api.includes('+ cod + ".pdf"'));
  });
});
