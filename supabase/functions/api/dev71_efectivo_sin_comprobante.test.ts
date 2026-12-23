// DEV-71 (Emilia 2026-12-05): pago en efectivo no pide foto de comprobante;
// la cámara de la lista no queda roja. Tarjeta, transferencia y DeUna sí la piden.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { pagosFaltanFoto, tipoFotoPago, faltaDe } from "./tickets_beta_api.ts";
import type { Row } from "./domain.ts";

const root = new URL("../../../", import.meta.url);
const screens = readFileSync(new URL("beta-screens.js", root), "utf8");
const html = readFileSync(new URL("index.html", root), "utf8");
const sw = readFileSync(new URL("sw.js", root), "utf8");
const CACHE = "sunsu-2026-12-23-PAGO-DIRECTO-SALDO";

function sliceFn(src: string, name: string, next: string): string {
  const a = src.indexOf("function " + name);
  const b = src.indexOf("function " + next);
  if (a < 0 || b < 0 || b <= a) throw new Error("no encontré " + name + " … " + next);
  return src.slice(a, b);
}

function camDe(t: Row, led: Row = {}) {
  const src = [
    sliceFn(screens, "_tkFotoTipo", "_tkFotoEtiqueta"),
    sliceFn(screens, "_tkPagosFaltanCard", "_tkVoucherCardBtns"),
    sliceFn(screens, "_tkFaltaVoucher", "_tkDescuadreVoucher"),
    sliceFn(screens, "_tkFormaPago", "_histWaHTML"),
  ].join("\n");
  const fn = new Function(
    "led",
    "t",
    `function _histPuedeCamara(){ return true; }
     function _histVistaLectura(){ return false; }
     function _histEsc(s){ return String(s||''); }
     function _tkLedOf(){ return led || {}; }
     ${src}
     return { html: _histCamHTML(t, 0), pide: _tkPideFotoVoucher(t) };`,
  );
  return fn(led, t) as { html: string; pide: boolean };
}

describe("DEV-71 efectivo no pide comprobante", () => {
  it("caché PWA " + CACHE, () => {
    const enHtml = (html.match(/window\.SUNSU_CACHE = "([^"]+)"/) || [])[1];
    const enSw = (sw.match(/const CACHE = "([^"]+)"/) || [])[1];
    assert.equal(enHtml, CACHE);
    assert.equal(enSw, CACHE);
  });

  it("pagosFaltanFoto: efectivo no pide; mixto solo si hay tarjeta o transferencia", () => {
    assert.equal(pagosFaltanFoto({ beta: [{ id: "1", metodo: "efectivo", monto: 125 }], comps: [] }).length, 0);
    const mixto = pagosFaltanFoto({
      beta: [
        { id: "e", metodo: "efectivo", monto: 50 },
        { id: "t", metodo: "tarjeta", monto: 75 },
      ],
      comps: [],
      fecha: "2026-12-05T15:00:00",
    });
    assert.deepEqual(mixto.map((x) => x.etiqueta), ["Tarjeta"]);
    const soloEf = pagosFaltanFoto({
      beta: [{ id: "e", metodo: "efectivo", monto: 50 }, { id: "g", metodo: "gift_card", monto: 75 }],
      comps: [],
    });
    assert.equal(soloEf.length, 0);
    assert.equal(tipoFotoPago("efectivo"), "");
    assert.equal(tipoFotoPago("deuna"), "transferencia");
  });

  it("faltaDe no marca efectivo; sí marca transferencia", () => {
    assert.deepEqual(faltaDe({ timestamp: "2026-12-05T15:00:00Z", comp: "Efect:125", cob: true }, {}), []);
    assert.equal(faltaDe({ timestamp: "2026-12-05T15:00:00Z", comp: "Trans:999", cob: true }, {}).length, 1);
  });

  it("ticket de $125 en efectivo, pagado, sin foto: sin cámara roja", () => {
    const r = camDe({ estimado: 125, pagos_resumen: { forma: "efectivo", pagos: [{ metodo: "efectivo", monto: 125 }] } }, { forma: "efectivo", p: 1 });
    assert.equal(r.pide, false);
    assert.equal(r.html, "");
  });

  it("canje $0 y pago directo tampoco muestran cámara roja", () => {
    assert.equal(camDe({ estimado: 0, sin_cobro: true }, {}).html, "");
    assert.equal(camDe({ estimado: 80, pago_directo: true }, { pagoDirecto: 1 }).html, "");
  });

  it("tarjeta o transferencia sin foto siguen con cámara roja", () => {
    const tar = camDe({ estimado: 125 }, { forma: "tarjeta", pagosFaltan: [{ id: "p1", metodo: "tarjeta", tipo: "tarjeta", etiqueta: "Tarjeta" }] });
    assert.equal(tar.pide, true);
    assert.match(tar.html, /class="mob-cam"/);
    assert.doesNotMatch(tar.html, /mob-cam ok/);
    const tr = camDe({ estimado: 40, pagos_resumen: { forma: "transferencia", pagos: [{ metodo: "transferencia", monto: 40 }] } }, { forma: "transferencia" });
    assert.equal(tr.pide, true);
    assert.match(tr.html, /class="mob-cam"/);
  });

  it("mixto efectivo+tarjeta sin foto pide cámara; solo efectivo+gift no", () => {
    const mix = camDe({
      estimado: 125,
      pagos_resumen: { forma: "mixto", pagos: [{ metodo: "efectivo", monto: 50 }, { metodo: "tarjeta", monto: 75 }] },
    }, { forma: "mixto" });
    assert.equal(mix.pide, true);
    assert.match(mix.html, /class="mob-cam"/);
    const gift = camDe({
      estimado: 125,
      pagos_resumen: { forma: "mixto", pagos: [{ metodo: "efectivo", monto: 50 }, { metodo: "gift_card", monto: 75 }] },
    }, { forma: "mixto" });
    assert.equal(gift.pide, false);
    assert.equal(gift.html, "");
  });

  it("si ya hay foto, la cámara se ve verde", () => {
    const r = camDe({ estimado: 125, fotoPago: 1 }, { fotoPago: 1, forma: "tarjeta" });
    assert.match(r.html, /class="mob-cam ok"/);
    const ef = camDe({ estimado: 125, fotoPago: 1, pagos_resumen: { forma: "efectivo" } }, { fotoPago: 1, forma: "efectivo" });
    assert.match(ef.html, /class="mob-cam ok"/);
  });

  it("la lista oculta la cámara cuando no hace falta (no el canje-only anterior)", () => {
    const cam = screens.slice(screens.indexOf("function _histCamHTML"), screens.indexOf("var CAM_ICON_SVG"));
    assert.match(cam, /if\(!ok&&!pide\) return '';/);
    assert.doesNotMatch(cam, /if\(!ok&&!falta&&_histSinCobro\(t\)\) return '';/);
    assert.match(screens, /function _tkPideFotoVoucher\(t\)/);
  });
});
