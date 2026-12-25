import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { MemoryDb } from "./db.ts";
import { handle, registrarVentaGiftTicket } from "./handlers.ts";
import "./gift_beta_api.ts";
import { extraerCodigosGc, parseCodigoGc, coincideBusquedaGc, textoTieneCodigoGc, siguientesGift, siguienteGift, ordenCodigo, proponerCodigoFisico } from "./gift_beta.ts";
import type { Row } from "./domain.ts";

const root = new URL("../../../", import.meta.url);
const file = (rel: string) => readFileSync(new URL(rel, root), "utf8");
const LETRAS = "ABCDEFGHIJKLM";

function semilla() {
  const db = new MemoryDb();
  db.tables.set("sesiones", [
    { token: "adm", uid: "admin", rol: "admin", name: "Emilia", exp: "2099-01-01T00:00:00.000Z" },
  ]);
  db.tables.set("usuarios", [{ id: "admin", nombre: "Emilia", rol: "admin" }]);
  const cards: Row[] = [
    { id: 1, sheet_row: 3, codigo_gc: "26-203", origin: "beta" },
    { id: 2, sheet_row: 4, codigo_gc: "26-204", origin: "beta" },
    { id: 3, sheet_row: 5, codigo_gc: "26-205", origin: "beta" },
  ];
  for (let i = 1; i <= 13; i++) {
    cards.push({ id: 100 + i, sheet_row: 100 + i, codigo_gc: "26-206-" + i, dia: 15, mes: 12, ano: 2026, nombre_comprador: "Playtime", sku: "SUNSU-35", valor: "Facial Express", notas: "FACIAL EXPRESS. Playtime – evento Navidad, n.º " + i + " de 13", usado: false, origin: "beta" });
  }
  db.tables.set("gift_cards", cards);
  db.tables.set("beta_gift_ajustes", Array.from({ length: 13 }, (_, k) => ({ gift_id: 101 + k, codigo: "26-206-" + (k + 1), ticket_venta: "TK-SO-9999", valido_hasta: "2027-06-15" })));
  db.tables.set("tickets", [{ id: 900, so_num: "TK-SO-9999", venta_gift: "SI, " + Array.from({ length: 13 }, (_, k) => "26-206-" + (k + 1)).join(", "), gift_card: "", timestamp: "2026-12-15T10:00:00Z" },
    { id: 901, so_num: "TK-SO-9000", venta_gift: "SI, 26-203", gift_card: "SI, 26-206-10, aplica $30", timestamp: "2026-12-14T10:00:00Z" }]);
  for (const t of ["gift_cards_digitales", "catalogo", "paquetes", "log_acciones"]) db.tables.set(t, []);
  const env = { SUPABASE_URL: "https://x.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "sk-test" };
  const ctx = { db, now: new Date("2026-12-15T15:00:00Z"), env, fetchImpl: fetch, legacyLogin: async () => ({}), token: "adm" } as never;
  const h = (a: string, p: Row = {}) => handle(a, { token: "adm", ...p }, ctx) as Promise<Row>;
  return { db, h, cards, ctx };
}

describe("DEV-97 · gift cards con sufijo numérico (26-206-1 … 26-206-13)", () => {
  it("parsea y extrae sufijos numéricos de 1 a 99 sin tragarse el vecino", () => {
    assert.deepEqual(parseCodigoGc("26-206-7"), { codigo: "26-206-7", base: "26-206", sufijo: "7", yy: "26", num: 206 });
    assert.deepEqual(parseCodigoGc("26-206-13"), { codigo: "26-206-13", base: "26-206", sufijo: "13", yy: "26", num: 206 });
    assert.deepEqual(parseCodigoGc("26-189-B"), { codigo: "26-189-B", base: "26-189", sufijo: "B", yy: "26", num: 189 });
    assert.equal(parseCodigoGc("26-206-100"), null);
    assert.deepEqual(extraerCodigosGc("SI, 26-206-1, 26-206-2, 26-206-13"), ["26-206-1", "26-206-2", "26-206-13"]);
    assert.deepEqual(extraerCodigosGc("SI, 26-206-10"), ["26-206-10"]);
    assert.deepEqual(extraerCodigosGc("GC, 26-188, 26-189-B"), ["26-188", "26-189-B"]); // lo de antes sigue igual
    assert.deepEqual(extraerCodigosGc("2026-12-15 y 26-203"), ["26-203"]);
  });
  it("coincideBusquedaGc: código con sufijo numérico = exacto; sin sufijo o con letra = familia (como antes)", () => {
    assert.equal(coincideBusquedaGc("26-206-1", "26-206-1"), true);
    assert.equal(coincideBusquedaGc("26-206-10", "26-206-1"), false);
    assert.equal(coincideBusquedaGc("26-206-13", "26-206-1"), false);
    assert.equal(coincideBusquedaGc("26-206-10", "26-206"), true);
    assert.equal(coincideBusquedaGc("26-189-A", "26-189-B"), true);
  });
  it("textoTieneCodigoGc compara el código completo, no un pedazo", () => {
    assert.equal(textoTieneCodigoGc("SI, 26-206-10, 26-206-2", "26-206-1"), false);
    assert.equal(textoTieneCodigoGc("SI, 26-206-1, 26-206-2", "26-206-1"), true);
    assert.equal(textoTieneCodigoGc("SI, 26-206-1", "26-206"), false);
    assert.equal(textoTieneCodigoGc("SI, 26-203", "26-203"), true);
  });
  it("el siguiente código normal no reutiliza la base 26-206 de la familia", () => {
    const { cards } = semilla();
    const sig = siguientesGift(cards, "26", 3);
    // 26-203…205 siguen en blanco: se reparten primero; luego 26-207 (no 26-206)
    assert.deepEqual(sig.map((x) => x.codigo), ["26-203", "26-204", "26-205"]);
    const soloFamilia = cards.filter((c) => !/^26-20[345]$/.test(String(c.codigo_gc)));
    assert.equal(siguienteGift(soloFamilia, "26").codigo, "26-207");
    assert.equal(proponerCodigoFisico(cards, "26-206-7").codigo, "26-206-7");
  });
  it("las listas ordenan 13 antes que 1 y las letras por encima", () => {
    const { cards } = semilla();
    const orden = cards.filter((c) => String(c.codigo_gc).startsWith("26-206")).sort(ordenCodigo).map((c) => c.codigo_gc);
    assert.equal(orden[0], "26-206-13");
    assert.equal(orden[12], "26-206-1");
  });
  it("buscarGiftCards con «26-206-7» devuelve SOLO esa; «26-206-1» no trae -10…-13", async () => {
    const { h } = semilla();
    const r7 = await h("buscarGiftCards", { q: "26-206-7" });
    assert.deepEqual((r7.resultados as Row[]).map((x) => x.codigo), ["26-206-7"]);
    const r1 = await h("buscarGiftCards", { q: "26-206-1" });
    assert.deepEqual((r1.resultados as Row[]).map((x) => x.codigo), ["26-206-1"]);
    assert.equal(r1.conflicto, false);
    const r13 = await h("buscarGiftCards", { q: "26-206-13" });
    assert.deepEqual((r13.resultados as Row[]).map((x) => x.codigo), ["26-206-13"]);
    const rb = await h("buscarGiftCards", { q: "26-206" });
    assert.equal((rb.resultados as Row[]).length, 13);
    assert.equal(rb.conflicto, true);
    assert.equal(((await h("buscarGiftCards", { q: "26-203" })).resultados as Row[]).length, 1);
  });
  it("gcb_lista con «26-206-1» es exacta y gcb_get muestra el ticket de venta de cada tarjeta", async () => {
    const { h } = semilla();
    const l = await h("gcb_lista", { estado: "todas", q: "26-206-1" });
    assert.deepEqual((l.items as Row[]).map((x) => x.codigo), ["26-206-1"]);
    for (let i = 1; i <= 13; i++) {
      const g = await h("gcb_get", { id: "26-206-" + i });
      const it = g.item as Row;
      assert.equal(it.codigo, "26-206-" + i);
      assert.equal(it.ticketVenta, "TK-SO-9999", "ticket de venta de " + i);
      assert.equal(it.estado, "vigente");
    }
    // el canje de 26-206-10 en el ticket 9000 aparece como uso de la 10 y NO de la 1
    assert.equal(((await h("gcb_get", { id: "26-206-10" })).item as Row).ticketUso, "TK-SO-9000");
    assert.equal(((await h("gcb_get", { id: "26-206-1" })).item as Row).ticketUso, "");
  });
  it("registrarVentaGiftTicket vende los 13 códigos numéricos y no los confunde", async () => {
    const { db, ctx } = semilla();
    db.tables.set("gift_cards", [{ id: 1, sheet_row: 3, codigo_gc: "26-203", origin: "beta" }]);
    db.tables.set("beta_gift_ajustes", []);
    const cods = Array.from({ length: 13 }, (_, k) => "26-206-" + (k + 1));
    const ses = { uid: "admin", rol: "admin", name: "Emilia" } as never;
    const out = await registrarVentaGiftTicket(ctx as never, ses, { colS: "SI, " + cods.join(", "), nombre: "Playtime", apellido: "", cedula: "", gc_nota: "Playtime – evento Navidad" }, "TK-SO-9998");
    assert.deepEqual(out.errores, []);
    assert.deepEqual(out.hechos.map((x) => x.codigo), cods);
    const filas = await db.all("gift_cards");
    assert.equal(filas.filter((f) => /^26-206-\d+$/.test(String(f.codigo_gc))).length, 13);
    assert.equal(new Set(filas.map((f) => f.codigo_gc)).size, filas.length);
  });
  it("la pantalla acepta el sufijo numérico y el caché está subido", () => {
    assert.match(file("beta-screens.js"), /\(\?:-\(\?:\[A-Za-z\]\+\|\\d\{1,2\}\)\)\?\$/);
    assert.match(file("sw.js"), /const CACHE = "sunsu-2026-12-23-PAGO-DIRECTO-SALDO"/);
    assert.match(file("index.html"), /window\.SUNSU_CACHE = "sunsu-2026-12-23-PAGO-DIRECTO-SALDO"/);
    assert.match(file("index.html"), /beta-screens\.js\?v=20261224dashfresco/);
    void LETRAS;
  });
});
