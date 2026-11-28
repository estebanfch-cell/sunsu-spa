import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const bs = readFileSync(join(root, "beta-screens.js"), "utf8");
const mc = readFileSync(join(root, "mc-giftcards.js"), "utf8");

describe("gift card digital: arte «Navidad 2026» (solo cambia el arte)", () => {
  it("hay dos artes y el normal conserva sus URLs y colores de siempre", () => {
    assert.match(bs, /var GCD_TEMAS=\{/);
    assert.match(bs, /normal:\{nombre:'Gift card digital normal', portada:GCD_PORTADA_URL, base:GCD_BASE_URL, pag3:GCD_PAG3_URL,\s*azul:'#90A7CA', txt:'#5C7494', pill:'#FFFFFF'/);
    assert.match(bs, /navidad2026:\{nombre:'Gift card Navidad 2026'/);
    assert.match(bs, /GCD_BASE_URL='https:\/\/app\.sunsuspa\.com\/giftcard_tarjeta_base\.jpg'/);
  });
  it("los 3 fondos de Navidad existen y son de 1348x896", () => {
    for (const f of ["portada", "tarjeta_base", "pag3_fondo"]) {
      const p = join(root, `giftcard_navidad2026_${f}.jpg`);
      assert.ok(existsSync(p), p);
      const b = readFileSync(p);
      let i = 2, w = 0, h = 0;
      while (i < b.length) { if (b[i] !== 0xff) { i++; continue; } const m = b[i + 1]; if (m >= 0xc0 && m <= 0xc3) { h = b.readUInt16BE(i + 5); w = b.readUInt16BE(i + 7); break; } i += 2 + b.readUInt16BE(i + 2); }
      assert.deepEqual([w, h], [1348, 896], f);
      assert.match(bs, new RegExp(`giftcard_navidad2026_${f}\\.jpg`));
    }
  });
  it("el generador, el PDF de 3 páginas, los 5 links y el código/nombres son el mismo código para ambos artes", () => {
    assert.match(bs, /function _gcdImgsTema\(tema\)/);
    assert.equal((bs.match(/function dibujarGiftCard\(/g) || []).length, 1);
    assert.equal((bs.match(/function _gcdPaginaMensaje\(/g) || []).length, 1);
    assert.equal((bs.match(/function _gcdPDF\(/g) || []).length, 1);
    for (const u of ["wa.me/593990665112", "www.sunsuspa.com", "instagram.com/sunsuspa", "maps.app.goo.gl/ztHyuXZ1NyL3dFBB6"]) assert.ok(bs.includes(u), u);
    assert.match(bs, /pag3\.links\.forEach\(function\(lk\)\{ pdf\.link\(/);
    assert.match(bs, /x\.fillText\('# '\+\(cod\|\|'—'\),0,10\)/);
  });
  it("el selector aparece al vender, en el detalle y en la pantalla del generador; el PDF en caché depende del arte", () => {
    assert.match(mc, /selectorArte\(\) \+ htmlLienzo\(\{ para: ""/);
    assert.match(mc, /selectorArte\(\) \+ htmlLienzo\(camposDe\(v\)\)/);
    assert.match(bs, /\+_gcdSelectorTema\(\)/);
    assert.match(mc, /function kPdf\(v\)/);
    assert.match(bs, /Gift card Navidad 2026/);
  });
  it("el arte elegido se guarda en la base (gcb_arte / venta) y el localStorage es solo respaldo", () => {
    assert.match(bs, /api\('gcb_arte',\{id:cod,arte:k\}\)/);
    assert.match(bs, /function _gcdArteListo\(cod, cb\)/);
    assert.match(bs, /api\('gcb_get',\{id:cod\}\)/);
    assert.match(bs, /if\(cod && _gcdArteSrv\[cod\]\) return _gcdArteSrv\[cod\];/);
    assert.match(mc, /p\.arte = _gcdTemaDe\(K\.siguiente\)/);
    assert.match(mc, /arteDe\(r\.items\)/);
    const sql = readFileSync(join(root, "docs/supabase/20261128_gift_arte.sql"), "utf8");
    assert.match(sql, /add column if not exists arte text not null default 'normal'/);
    assert.doesNotMatch(sql, /drop |delete |truncate /i);
  });
  it("textos claros sobre el azul se oscurecen en Navidad y el normal no cambia", () => {
    assert.match(bs, /valido:'#223E6A', validoSombra:'rgba\(235,244,255,0\.95\)'/);
    assert.match(bs, /valido:'rgba\(255,255,255,0\.85\)', validoSombra:'', pag3Txt:'#5C7494'/);
  });
  it("no toca el backend ni escribe en Sheets", () => {
    assert.doesNotMatch(bs.slice(bs.indexOf("var GCD_TEMAS"), bs.indexOf("function dibujarGiftCard")), /APPS_SCRIPT_URL/);
    assert.doesNotThrow(() => new Function(bs));
    assert.doesNotThrow(() => new Function(mc));
  });
});
