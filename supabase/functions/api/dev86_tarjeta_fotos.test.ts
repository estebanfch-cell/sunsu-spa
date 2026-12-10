import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const bs = readFileSync(new URL("../../../beta-screens.js", import.meta.url), "utf8");
const ini = bs.indexOf("// ══════ TARJETA DE TRATAMIENTO POR TICKET");
const fin = bs.indexOf("// ══════ PROVEEDORES", ini);
const tarjeta = bs.slice(ini, fin);

describe("DEV-86 · tarjeta de tratamiento: «TU ANTES Y DESPUES» nunca se separa de sus fotos", () => {
  it("decide ANTES de dibujar el título si el bloque completo pasa a la hoja siguiente", () => {
    const iPrev = tarjeta.indexOf("if(ySim+(20+maxFotos*(altoSim+8))>H-64)");
    const iTit = tarjeta.indexOf("seccion('TU ANTES Y DESPUES');");
    assert.ok(iPrev > 0, "falta la simulación previa del salto");
    assert.ok(iTit > iPrev, "la simulación debe ir antes de dibujar el título");
    // En hoja nueva los iconos del pie vuelven a su tamaño normal (360 pt).
    assert.match(tarjeta, /doc\.addPage\(\); if\(fondo\) doc\.addImage\(_fondoA4Sunsu\(fondo\),'JPEG',0,0,W,H\); y=140;\s*dwS=360;/);
  });
  it("ya no hay un salto de página entre el título y las fotos", () => {
    const iTit = tarjeta.indexOf("seccion('TU ANTES Y DESPUES');");
    const iFotos = tarjeta.indexOf("colFotos(fotosA,xI,'ANTES')");
    assert.ok(iTit > 0 && iFotos > iTit);
    assert.doesNotMatch(tarjeta.slice(iTit, iFotos), /salto\(20\+maxFotos\*\(altoFoto\+8\)\)/);
  });
  it("las fotos conservan su proporción (escala única por ancho y alto)", () => {
    assert.match(tarjeta, /var esc=Math\.min\(fw\/img\.w, altoFoto\/img\.h\);\s*var iw=img\.w\*esc, ih=img\.h\*esc;/);
  });
});
