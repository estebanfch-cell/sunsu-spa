import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";

const root = new URL("../../../", import.meta.url);
const js = readFileSync(new URL("beta-screens.js", root), "utf8");
const html = readFileSync(new URL("index.html", root), "utf8");
const sw = readFileSync(new URL("sw.js", root), "utf8");

describe("Descuadre voucher en la tarjeta (Emilia t1003u)", () => {
  it("la etiqueta roja va en su propia línea, no en la línea 1 con el estado y la cosmetóloga", () => {
    assert.match(js, /function _histVouchTag\(/);
    assert.match(js, /class="mob-vouch-line"/);
    assert.match(js, /📷 Descuadre voucher/);
    assert.match(js, /_histEsc\(l1\)\+_histFacTag\(t,facn,anul,true\)\+'<\/span>/);
    assert.doesNotMatch(js, /_histFacTag\(t,facn,anul,true\)\+_histVouchTag\(t\)/);
    // la línea 1 sigue siendo Nº + Fac. + pill de estado + nombre + menú
    assert.match(js, /class="mob-l1"><span class="mob-num">'\+_histEsc\(l1\)\+_histFacTag\(t,facn,anul,true\)\+'<\/span><span class="mob-l1r">'\+est/);
    assert.match(js, /\+_histVouchTag\(t\)\s*\+'<div class="mob-l2"/);
  });

  it("el aviso se ve rojo y compacto en móvil y escritorio", () => {
    assert.match(html, /\.mob-fac-falta, \.mob-vouch-desc \{ color: #B91C1C; font-weight: 800; \}/);
    assert.match(html, /\.mob-vouch-line \{ margin-top: 2px;/);
    assert.match(html, /#tk-cards \.mob-vouch-line \{ margin-top: 1px; \}/);
    assert.match(html, /\.mob-l1 \{ display: flex;[^}]*flex-wrap: wrap;/);
    assert.match(html, /#tk-cards \.mob-num \{[^}]*min-width: min-content;/);
    // en la tabla de escritorio sigue en la columna Alertas, no sobre la factura ni el total
    assert.match(js, /if\(_tkDescuadreVoucher\(t\)\) bits\.push\(_tkPill\('descuadrevoucher','Descuadre voucher'/);
    assert.match(html, /Falta factura y Descuadre voucher van en Alertas, nunca encima de la factura ni del total/);
  });

  it("el cache del service worker coincide y beta-screens está versionado", () => {
    const enSw = (sw.match(/const CACHE = "([^"]+)"/) || [])[1];
    const enHtml = (html.match(/window\.SUNSU_CACHE = "([^"]+)"/) || [])[1];
    assert.equal(enSw, "sunsu-2026-12-23-PAGO-DIRECTO-SALDO");
    assert.equal(enHtml, enSw);
    assert.match(html, /beta-screens\.js\?v=20261224dashfresco/);
  });
});
