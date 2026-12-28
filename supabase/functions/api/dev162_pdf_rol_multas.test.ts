import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

// DEV-162 (Emilia 2026-12-28): en el PDF de roles el descuento salía como «Descuento: <motivo largo>»
// en una sola línea, montado sobre el monto y fuera del margen. EGRESOS usa etiqueta corta y pareja,
// y las filas del PDF hacen wrap antes de la columna del monto.
const root = new URL("../../../", import.meta.url);
const screens = readFileSync(new URL("beta-screens.js", root), "utf8");
const mcrol = readFileSync(new URL("mc-rol.js", root), "utf8");
const html = readFileSync(new URL("index.html", root), "utf8");

function pick(src: string, name: string) {
  const i = src.indexOf("function " + name + "(");
  assert.ok(i >= 0, "no está " + name);
  let depth = 0, j = src.indexOf("{", i);
  for (; j < src.length; j++) { if (src[j] === "{") depth++; else if (src[j] === "}" && --depth === 0) break; }
  return src.slice(i, j + 1);
}

const lineas = new Function(`${pick(screens, "_rolNum")}\n${pick(screens, "_rolHrs")}\n${pick(screens, "_rolDiasLinea")}\n${pick(screens, "_lineasRol")}\nreturn _lineasRol;`)() as (d: unknown) => { egresos: [string, number][]; multas: unknown[] };

const alejandra = {
  iess: 65.31, anticipo: 0, multas: 24.67,
  multasDetalle: [
    { tipo: "MULTA", fecha: "2026-12-23", monto: 4.67, motivo: "Error facturación Migo 3271 (TK-SO-2344)" },
    { tipo: "DESCUENTO", fecha: "2026-12-24", monto: 20, motivo: "Falta de protocolo en recepción de clientes. No pasa oshiboris. Usó de instalaciones y recursos del local sin previa autorización." },
  ],
};

describe("DEV-162 PDF de roles: multas y descuentos cuadrados", () => {
  it("EGRESOS usa etiqueta corta y pareja para multa y descuento", () => {
    const out = lineas(alejandra);
    assert.deepEqual(out.egresos.map((x) => x[0]), ["Aporte IESS personal (9,45%)", "MULTA - 2026-12-23", "DESCUENTO - 2026-12-24"]);
    assert.deepEqual(out.egresos.map((x) => x[1]), [65.31, 4.67, 20]);
    assert.equal(out.multas.length, 2, "el detalle conserva los motivos");
  });

  it("los préstamos conservan su etiqueta (no tienen cuadro de detalle)", () => {
    const out = lineas({ iess: 10, anticipo: 20, descuentosInternos: [{ tipo: "prestamo", etiqueta: "Préstamo — Tratamiento Peeling ($101.50) — cuota 3/5", monto: 20 }] });
    assert.ok(out.egresos.some((x) => x[0] === "Préstamo — Tratamiento Peeling ($101.50) — cuota 3/5"));
  });

  it("si el detalle no cuadra con el total, sigue la línea única «Multas y descuentos»", () => {
    const out = lineas({ ...alejandra, multas: 40 });
    assert.ok(out.egresos.some((x) => x[0] === "Multas y descuentos"));
  });

  it("las filas del PDF parten el concepto antes del monto y ajustan el alto de la fila", () => {
    const pag = pick(screens, "_pdfRolPagina");
    assert.match(pag, /var partirConcepto=function/);
    assert.match(pag, /xMontoIzq-holgura-xTexto/);
    assert.match(pag, /var lines=partirConcepto\(concepto, maxW\)/);
    assert.match(pag, /var alto=Math\.max\(FILA, 6\+\(lines\.length\*LH\)\)/);
    assert.match(pag, /doc\.rect\(xI,y,ANCHO,alto,'F'\)/);
    assert.doesNotMatch(pag, /doc\.text\(concepto,xI\+10,y\+12\)/);
  });

  it("el cuadro DETALLE DE MULTAS Y DESCUENTOS parte palabras largas y calcula su alto por líneas reales", () => {
    const pag = pick(screens, "_pdfRolPagina");
    assert.match(pag, /var cabLin=partirConcepto\(cabM, anchoDet\)/);
    assert.match(pag, /var linM=partirConcepto\(/);
    assert.match(pag, /altoCont\+=cabLin\.length\*11\+linM\.length\*10\+5/);
  });

  it("la vista del rol en pantalla muestra el mismo cuadro de detalle para no perder el motivo", () => {
    assert.match(mcrol, /detalleMultas\(r\)/);
    assert.match(mcrol, /DETALLE DE MULTAS Y DESCUENTOS/);
    assert.match(html, /detalleMultasRol\(rol\)/);
  });

  it("caché PWA actualizada", () => {
    const sw = readFileSync(new URL("sw.js", root), "utf8");
    assert.match(sw, /const CACHE = "sunsu-2026-12-28-PDF-ROL-MULTAS"/);
    assert.match(html, /window\.SUNSU_CACHE = "sunsu-2026-12-28-PDF-ROL-MULTAS"/);
    assert.match(html, /beta-screens\.js\?v=20261228rolmultas/);
    assert.match(html, /mc-rol\.js\?v=20261228rolmultas/);
  });
});
