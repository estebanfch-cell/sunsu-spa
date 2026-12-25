// DEV-100 Leyenda (Emi 15-dic-2026): botón «ⓘ Leyenda ▾» junto a Filtros en Tickets, con un menú que explica cada color/ícono.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";

const root = new URL("../../../", import.meta.url);
const file = (rel: string) => readFileSync(new URL(rel, root), "utf8");
const beta = file("beta-screens.js");
const html = file("index.html");
const ley = beta.slice(beta.indexOf("function _tkLeyendaHTML(){"), beta.indexOf("function _tkLeyendaCerrar(){"));

describe("DEV-100 · Leyenda de colores en Tickets", () => {
  it("el botón Leyenda está junto a Filtros en la lista de admin y de staff", () => {
    assert.equal((beta.match(/<\/div><\/details>'\+_tkLeyendaHTML\(\)/g) || []).length, 2);
    assert.match(ley, /ⓘ Leyenda/);
    assert.match(ley, /onclick="_tkLeyendaToggle\(event\)"/);
  });
  it("las muestras reutilizan las clases y funciones reales de la lista", () => {
    for (const c of ["tk-flagged", "tk-falta", "tk-solpend", "tk-wapend"]) assert.ok(ley.includes(c), c);
    for (const f of ["_tkPill('pagado'", "_tkPill('porcobrar'", "_tkPill('faltafactura'", "_tkPill('descuadrevoucher'", "_tkFormaPill('tarjeta'", "tk-pill-solpend", "mob-cam", "mob-wa"]) assert.ok(ley.includes(f), f);
  });
  it("explica el rojo, el amarillo, el violeta y la barra verde", () => {
    assert.match(ley, /Rojo: falta factura o no cuadra/);
    assert.match(ley, /Amarillo: falta foto del voucher/);
    assert.match(ley, /Violeta: solicitud de edición pendiente/);
    assert.match(ley, /Barra verde: reporte WhatsApp sin enviar/);
  });
  it("no muestra sumas de dinero y es igual para todos los roles", () => {
    assert.doesNotMatch(ley, /subtotal|\$\d/i);
    assert.doesNotMatch(ley, /CU\.role|_histEsAdmin/);
  });
  it("se cierra al tocar fuera o con Escape, sin llamadas al servidor", () => {
    assert.match(beta, /document\.addEventListener\('click'[\s\S]{0,300}_tkLeyendaCerrar\(\)/);
    assert.match(beta, /ev\.key==='Escape'\) _tkLeyendaCerrar\(\)/);
    assert.doesNotMatch(ley, /\bapi\(/);
    assert.match(html, /\.tk-ley-menu\[hidden\] \{ display: none; \}/);
  });
  it("versión: caché nueva y beta-screens.js con ?v= nuevo", () => {
    const sw = file("sw.js").match(/const CACHE = "([^"]+)"/)![1];
    assert.equal(html.match(/window\.SUNSU_CACHE = "([^"]+)"/)![1], sw);
    assert.notEqual(sw, "sunsu-2026-12-15-DEV102-CAJA-MIGO");
    assert.match(html, /beta-screens\.js\?v=20261224dashfresco/);
    assert.doesNotMatch(html, /beta-screens\.js\?v=20261216cajasgc/);
  });
});
