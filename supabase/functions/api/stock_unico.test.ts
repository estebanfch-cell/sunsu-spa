// 04/12/2026 (Emilia t1087): una sola fuente de stock y Recepciones que siempre guardan.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { overlayCuenta } from "./productos.ts";
import { KARDEX_GRUPO, refStock, vaAlKardex } from "./stock_unico.ts";

const root = new URL("../../../", import.meta.url);
const file = (f: string) => readFileSync(new URL(f, root), "utf8");

describe("fuente única de stock", () => {
  it("el overlay solo cuenta para Cabina/Oficina; Venta y Consignación van al kardex", () => {
    assert.equal(overlayCuenta({ bodega: "CONSIGNACION" }), false);
    assert.equal(overlayCuenta({ bodega: "BCONSIG" }), false);
    assert.equal(overlayCuenta({ bodega: "CABINA" }), true);
    assert.equal(overlayCuenta({ bodega: "OFICINA" }), true);
    assert.equal(vaAlKardex("CONSIGNACION"), true); assert.equal(vaAlKardex("BCONSIG"), true); assert.equal(vaAlKardex("CABINA"), false);
    assert.equal(KARDEX_GRUPO.CONSIGNACION, "11111111-1111-4111-8111-111111111111");
    assert.equal(KARDEX_GRUPO.BCONSIG, "11111111-1111-4111-8111-111111111111", "DEV-74b: una sola bodega Venta");
    assert.equal(refStock({ producto_id: "p", sku: "X", bodega: "consignacion", delta: -1, tipo: "ajuste", doc_id: "d", doc_numero: "AJ-1", nota: "" }), "stk:d:p:CONSIGNACION");
  });
  it("la ficha ya no lee Venta del cálculo viejo (ventaLegacy) ni suma el overlay de Venta", () => {
    const api = file("supabase/functions/api/productos_api.ts");
    assert.doesNotMatch(api, /ventaLegacy\.set\(/);
    assert.match(api, /if \(!overlayCuenta\(m\)\) continue;/);
    for (const f of ["conteo_fisico_api.ts", "conteo_secciones_api.ts"]) assert.match(file("supabase/functions/api/" + f), /overlayCuenta\(m\)/);
    for (const f of ["ajustes_beta_api.ts", "conteo_aplica_stock.ts", "transferencias_beta_api.ts"]) {
      const t = file("supabase/functions/api/" + f);
      assert.match(t, /escribirStock\(ctx, actor, movs\)/, f);
      assert.doesNotMatch(t, /"beta_stock_movimientos", "insert"/, f);
    }
  });
  it("erp_tx (0071) hace atómicos stock_delta y rst_recibir y guarda el propietario", () => {
    const sql = file("docs/supabase/pending/0071_erp_tx_stock_delta.sql");
    assert.match(sql, /'stock_delta', 'rst_recibir'/);
    assert.match(sql, /'beta_consig_restock'/);
    assert.match(sql, /propietario = coalesce\(v_prop, propietario\)/);
    assert.match(file("supabase/functions/api/erp.ts"), /"stock_delta", "rst_recibir"\]\);/);
  });
});

describe("Recepciones: lo que se recibe siempre entra", () => {
  const js = file("mc-recepciones.js");
  it("«Etiquetas pegadas» marca Recibido y lo guarda en el servidor con clave idempotente", () => {
    const peg = js.slice(js.indexOf('querySelectorAll("[data-peg]")'), js.indexOf('querySelectorAll("[data-undo]")'));
    assert.match(peg, /x\.accion = "recibido"/);
    assert.match(peg, /A\("rcp_recibir", \{ oc_id: d\.oc\.id, idem: x\.idem/);
    assert.match(js, /Confirmar recepción/);
    assert.match(js, /idem: K\.idemOk/);
  });
  it("avisa antes de recargar con líneas sin guardar y el error queda en pantalla", () => {
    assert.match(js, /addEventListener\("beforeunload"/);
    assert.match(js, /sinGuardar\(\)/);
    assert.match(js, /K\.err = x\.message/);
    assert.match(js, /id="rc-err" role="alert"/);
  });
  it("una respuesta 546 {code, message} es error, no éxito", () => {
    const m = js.match(/function errDe\(r\) \{[\s\S]*?\n  \}/);
    assert.ok(m);
    const errDe = new Function(m![0] + "; return errDe;")();
    assert.match(errDe({ code: 546, message: "WORKER_LIMIT" }), /546/);
    assert.match(errDe(null), /No se guardó/);
    assert.equal(errDe({ ok: true, recepcion: "REC-1" }), "");
    assert.equal(errDe({ error: "x" }), "x");
  });
  it("la ficha de producto no se rompe con un 546", () => {
    const p = file("mc-productos.js");
    assert.match(p, /if \(!d \|\| d\.error \|\| (?:!d\.ok|d\.ok !== true) \|\| !d\.producto\)/);
  });
  it("versión del SW y de la página iguales", () => {
    const sw = (file("sw.js").match(/const CACHE = "([^"]+)"/) || [])[1];
    const html = (file("index.html").match(/window\.SUNSU_CACHE = "([^"]+)"/) || [])[1];
    assert.equal(html, sw);
    assert.match(file("index.html"), /mc-recepciones\.js\?v=20261212dev93/);
  });
});
