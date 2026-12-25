// DEV-98 (Emilia 12/12/2026): el selector de productos del Ticket decía «Sin stock» en AS-002/AS-006/AS-010 con 6/2/2 en la base
// (RST-2026-0009, kardex 1951-1953). Causa: getInventario recalculaba Venta con la hoja del 24/10 (corte + tickets + entradas viejas)
// y el teléfono pedía ese mapa UNA sola vez por sesión. Regla: una sola fuente de stock (erp_stock) en todas partes.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { MemoryDb } from "./db.ts";
import { handle } from "./handlers.ts";
import "./erp_api.ts";
import "./productos_api.ts";
import { runErp } from "./erp.ts";
import { BODEGA_VENTA, BODEGA_CONSIGNACION } from "./erp.ts";
import { ventaErpPorCodigo } from "./stock_venta.ts";
import type { Row } from "./domain.ts";

const file = (f: string) => readFileSync(new URL("../../../" + f, import.meta.url), "utf8");
const NOW = new Date("2026-12-12T23:30:00Z");

const PRODS: Row[] = [
  { id: "p2", sku: "AS-002", nombre: "Jabón Limpiador Ceramide Foam", clase: "producto", uso: "venta", activo: true },
  { id: "p3", sku: "AS-003", nombre: "Crema Centella", clase: "producto", uso: "venta", activo: true },
  { id: "p4", sku: "AS-004", nombre: "Tónico Centella", clase: "producto", uso: "venta", activo: true },
  { id: "p6", sku: "AS-006", nombre: "Spot Patch", clase: "producto", uso: "venta", activo: true },
  { id: "p10", sku: "AS-010", nombre: "CICA BLEMISH", clase: "producto", uso: "venta", activo: true },
  { id: "h7", sku: "HT-007", nombre: "Rice Serum", clase: "producto", uso: "venta", activo: true },
];
function semilla() {
  const db = new MemoryDb();
  db.tables.set("erp_productos", PRODS.map((p) => ({ ...p })));
  db.tables.set("erp_bodegas", [
    { id: BODEGA_VENTA, codigo: "VENTA", nombre: "Venta", tipo: "venta", activo: true },
    { id: BODEGA_CONSIGNACION, codigo: "CONSIGNACION", nombre: "Consignación", tipo: "consignacion", activo: true },
  ]);
  // kardex real del 12/12: RST-2026-0009 dejó AS-002=6, AS-006=2, AS-010=2; AS-003 = 0; AS-004 = 11; HT-007 = 1
  db.tables.set("erp_stock", [
    { producto_id: "p2", bodega_id: BODEGA_VENTA, cantidad: 6 }, { producto_id: "p2", bodega_id: BODEGA_CONSIGNACION, cantidad: 0 },
    { producto_id: "p3", bodega_id: BODEGA_VENTA, cantidad: 0 },
    { producto_id: "p4", bodega_id: BODEGA_VENTA, cantidad: 11 },
    { producto_id: "p6", bodega_id: BODEGA_VENTA, cantidad: 2 },
    { producto_id: "p10", bodega_id: BODEGA_VENTA, cantidad: 2 },
    { producto_id: "h7", bodega_id: BODEGA_VENTA, cantidad: 1 },
  ]);
  db.tables.set("erp_movimientos", [
    // movimientos viejos con fecha posterior al corte: la cuenta vieja (corte − ventas, con piso en 0) daba otro número
    { id: "m1", producto_id: "h7", bodega_id: BODEGA_VENTA, delta: -17, tipo: "ajuste", fecha: "2026-11-26T20:35:53Z" },
    { id: "m2", producto_id: "h7", bodega_id: BODEGA_VENTA, delta: 17, tipo: "ajuste", fecha: "2026-12-04T23:45:00Z" },
  ]);
  // la hoja vieja: corte del 24/10 y ventas posteriores que dejaban AS-002/AS-006/AS-010 en 0 («Sin stock»)
  db.tables.set("inventario_corte", [
    { sku: "SUNSU-AS-002", lugar: "VENTA", fecha: "2026-10-24", cantidad: 11 },
    { sku: "SUNSU-AS-003", lugar: "VENTA", fecha: "2026-10-24", cantidad: 4 },
    { sku: "SUNSU-AS-004", lugar: "VENTA", fecha: "2026-10-24", cantidad: 22 },
    { sku: "SUNSU-AS-006", lugar: "VENTA", fecha: "2026-10-24", cantidad: 0 },
    { sku: "SUNSU-AS-010", lugar: "VENTA", fecha: "2026-10-24", cantidad: 3 },
    { sku: "SUNSU-HT-007", lugar: "VENTA", fecha: "2026-10-24", cantidad: 19 },
  ]);
  db.tables.set("catalogo", PRODS.map((p) => ({ sku: "SUNSU-" + p.sku, producto_servicio: p.nombre, tipo: "PRODUCTO", activo: true, subtotal: 10, total_con_iva: 11.5 })));
  db.tables.set("tickets", [
    { id: 1, sheet_row: 1, timestamp: "2026-11-20T15:00:00Z", orig: { beta: true, "SUNSU-AS-002": 13 }, as_002: 13 },
  ]);
  db.tables.set("inventario_entradas", []);
  for (const t of ["inventario_base", "cabina_inventario", "beta_stock_movimientos", "beta_proveedores_ficha"]) db.tables.set(t, []);
  db.tables.set("sesiones", [{ token: "t-admin", uid: "admin", rol: "admin", exp: "2099-01-01T00:00:00.000Z" }]);
  db.tables.set("usuarios", [{ id: "admin", nombre: "admin", short: "admin", rol: "admin", bloqueado: false }]);
  return db;
}
const ctx = (db: MemoryDb) => ({ db, now: NOW, env: {} as Record<string, string | undefined>, fetchImpl: fetch, legacyLogin: async () => ({}), token: "t-admin" });
const call = (db: MemoryDb, a: string, p: Row = {}) => handle(a, { token: "t-admin", ...p }, ctx(db)) as Promise<Row>;
const stockDeInv = (inv: Row, code: string) => ((inv.items as Row[]) || []).find((i) => String(i.sku).replace(/^SUNSU-/, "") === code)?.stock;

describe("DEV-98 el selector del Ticket usa erp_stock", () => {
  it("getInventario devuelve lo que dice el kardex: AS-002=6, AS-006=2, AS-010=2, AS-003=0 (no la hoja vieja)", async () => {
    const db = semilla();
    const inv = await call(db, "getInventario");
    assert.equal(stockDeInv(inv, "AS-002"), 6);
    assert.equal(stockDeInv(inv, "AS-006"), 2);
    assert.equal(stockDeInv(inv, "AS-010"), 2);
    assert.equal(stockDeInv(inv, "AS-003"), 0, "AS-003 no estaba en el acta: 0 en el kardex");
    assert.equal(stockDeInv(inv, "AS-004"), 11, "antes la hoja decía 12");
    assert.equal(stockDeInv(inv, "HT-007"), 1);
  });
  it("una recepción nueva (RST sin OC, kardex) se ve en el siguiente getInventario, sin tocar nada más", async () => {
    const db = semilla();
    const antes = await call(db, "getInventario");
    assert.equal(stockDeInv(antes, "AS-003"), 0);
    const out = await runErp("stock_delta", { moves: [{ producto_id: "p3", bodega_id: BODEGA_VENTA, delta: 5, tipo: "recepcion", doc_tipo: "restock" }] }, db, "t", NOW) as Row;
    assert.ok(!out.error, String(out.error));
    const despues = await call(db, "getInventario");
    assert.equal(stockDeInv(despues, "AS-003"), 5);
  });
  it("Ticket, Catálogo (lugares.venta), Inventario (stk_saldo) y erp_stock dan el MISMO número para cada producto", async () => {
    const db = semilla();
    const [inv, tab, sal] = [await call(db, "getInventario"), await call(db, "getCatalogoTabla"), await call(db, "stk_saldo", { bodega_id: BODEGA_VENTA })];
    const base = (await ventaErpPorCodigo(db))!;
    for (const p of PRODS) {
      const code = String(p.sku);
      const esperado = base.get(code);
      assert.equal(stockDeInv(inv, code), esperado, "getInventario " + code);
      const t = ((tab.items as Row[]) || []).find((i) => String(i.sku).replace(/^SUNSU-/, "") === code);
      assert.equal(t?.stock, esperado, "getCatalogoTabla.stock " + code);
      assert.equal((t?.lugares as Row)?.venta, esperado, "getCatalogoTabla.lugares.venta " + code);
      const s = ((sal.items as Row[]) || []).find((i) => String(i.sku) === code);
      assert.equal(s?.cantidad, esperado, "stk_saldo " + code);
    }
  });
  it("sin ERP (instalación vieja) getInventario sigue con el cálculo de la hoja", async () => {
    const db = semilla();
    db.tables.set("erp_productos", []);
    const inv = await call(db, "getInventario");
    assert.equal(stockDeInv(inv, "AS-002"), 0, "11 del corte − 13 vendidos, con piso en 0");
  });
  it("una venta de ticket baja el mismo número que ve el selector", async () => {
    const db = semilla();
    const out = await runErp("stock_delta", { moves: [{ producto_id: "p2", bodega_id: BODEGA_VENTA, delta: -1, tipo: "venta", doc_tipo: "ticket" }] }, db, "t", NOW) as Row;
    assert.ok(!out.error, String(out.error));
    assert.equal(stockDeInv(await call(db, "getInventario"), "AS-002"), 5);
  });
});

describe("DEV-98 el teléfono no se queda con un stock viejo", () => {
  const html = file("index.html");
  const bs = file("beta-screens.js");
  it("el mapa de stock del ticket se vuelve a pedir al abrir el Ticket y al volver a la app (ya no una sola vez por sesión)", () => {
    assert.match(html, /function refrescarStockTicket\(force\)/);
    assert.match(html, /if \(catalogoTicketListo\) \{ void refrescarStockTicket\(false\); return; \}/);
    assert.match(html, /visibilitychange", \(\) => \{ if \(document\.visibilityState === "visible"\) void refrescarStockTicket\(false\)/);
  });
  it("recibir, contar, ajustar, transferir o vender invalida las cachés de stock y de pantallas (DEV-96) y refresca", () => {
    const m = html.match(/var STOCK_MUEVE = new Set\(\[([^\]]+)\]\)/);
    assert.ok(m, "lista de acciones que mueven stock");
    for (const a of ["rcp_recibir", "oc_recibir", "cns_acta_crear", "conteo_aplicar", "ajuste_save", "trf_enviar", "crearTicket"]) assert.ok(m![1].includes('"' + a + '"'), a);
    assert.match(html, /STOCK_MUEVE\.has\(String\(accion\)\)\) \{ try \{ setTimeout\(invalidarStock, 0\)/);
    const inv = html.slice(html.indexOf("function invalidarStock()"), html.indexOf("window.sunsuInvalidarStock"));
    assert.match(inv, /window\.__escrituraT = Date\.now\(\)/);
    assert.match(inv, /sunsu\.swr\./);
    assert.match(inv, /refrescarStockTicket\(true\)/);
  });
  it("el chip de stock se pinta con UNA función, al dibujar y al refrescar, sin pantalla de carga", () => {
    assert.match(bs, /function _stockInfo\(sku\)/);
    assert.match(bs, /const stkI=_stockInfo\(p\.sku\), sinStk=stkI\.sinStk, stkBadge=stkI\.html;/);
    assert.match(bs, /function _repintarStockTicket\(\)/);
    assert.match(html, /window\._repintarStockTicket\(\)/);
  });
  it("_stockInfo: ≤0 → «Sin stock» en rojo; 1-3 → ámbar; más → gris; venta de cabina sin chip", () => {
    const f = bs.slice(bs.indexOf("var SKUS_VENTA_CABINA="), bs.indexOf("function _sinStock(sku){"));
    const info = bs.slice(bs.indexOf("function _stockInfo(sku){"), bs.indexOf("// Repinta los chips"));
    const mk = new Function("window", f + info + "; return _stockInfo;");
    const w = { _stockMap: { "SUNSU-AS-002": 6, "SUNSU-AS-003": 0, "SUNSU-AS-006": 2, "SUNSU-ML-012": 0 } as Record<string, number> };
    const si = mk(w);
    assert.equal(si("SUNSU-AS-002").sinStk, false);
    assert.match(si("SUNSU-AS-002").html, /6 uds/);
    assert.equal(si("SUNSU-AS-003").sinStk, true);
    assert.match(si("SUNSU-AS-003").html, /Sin stock/);
    assert.match(si("SUNSU-AS-006").html, /2 uds/);
    assert.equal(si("SUNSU-ML-012").html, "", "ML-012 se vende en cabina: sin chip");
    assert.equal(si("SUNSU-ZZ-001").html, "");
  });
  it("caché de la app y del service worker iguales y nuevas (para que el teléfono baje el JS corregido)", () => {
    const sw = (file("sw.js").match(/const CACHE = "([^"]+)"/) || [])[1];
    const pg = (html.match(/window\.SUNSU_CACHE = "([^"]+)"/) || [])[1];
    assert.equal(sw, "sunsu-2026-12-23-PAGO-DIRECTO-SALDO");
    assert.equal(pg, sw);
    assert.match(html, /beta-screens\.js\?v=20261224dashfresco/);
  });
});

import "./aperturas_api.ts";
describe("DEV-98 Abrir producto (cabina) lee el mismo stock", () => {
  it("el stock por destino sale de erp_stock, no de la suma del kardex (que ya no coincide)", async () => {
    const db = new MemoryDb();
    db.tables.set("sesiones", [{ token: "adm", uid: "admin", rol: "admin", name: "Emilia", exp: "2099-01-01T00:00:00.000Z" }]);
    db.tables.set("usuarios", [{ id: "admin", nombre: "Emilia", rol: "admin" }]);
    db.tables.set("erp_productos", [{ id: "p1", sku: "SUNSU-HT-002", nombre: "Serum 30ml", clase: "producto", uso: "cabina", activo: true, beta_contenido: 30, beta_contenido_unidad: "ml" }]);
    db.tables.set("erp_bodegas", [{ id: "b1", codigo: "CABINA", nombre: "Cabina 1", tipo: "cabina" }]);
    db.tables.set("erp_stock", [{ producto_id: "p1", bodega_id: "b1", cantidad: 7 }]);
    db.tables.set("erp_movimientos", [{ id: "m0", producto_id: "p1", bodega_id: "b1", delta: -2, tipo: "ajuste" }]);
    for (const t of ["beta_aperturas", "log_acciones", "tickets", "catalogo"]) db.tables.set(t, []);
    const c = { db, now: new Date("2026-12-12T23:00:00Z"), env: {} as Record<string, string | undefined>, fetchImpl: fetch, legacyLogin: async () => ({}), token: "adm" };
    const r = await handle("ap_producto", { token: "adm", producto_id: "p1" }, c) as Row;
    assert.equal(((r.destinos as Row[])[0]).stock, 7);
  });
});

