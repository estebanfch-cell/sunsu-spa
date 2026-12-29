import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Row } from "./domain.ts";
import { compararLineasVisual, resumenCuadre } from "./cuadre_lineas.ts";

// DEV-165 (Emilia 29/12): factura Migo 3301 = 1 × SUNSU-48 PAQUETE (6) SKIN RESET $484.50 + ampolla $15.
// En la app se subió como 2 tickets con 1 paquete de 3 cada uno (TK-SO-2395 SUNSU-44 + ampolla, TK-SO-2396 SUNSU-58).
const CAT = new Map<string, { nombre?: string; pvpConIva?: number }>([
  ["SUNSU-15", { nombre: "Ampolla Especial", pvpConIva: 15 }], ["15", { nombre: "Ampolla Especial", pvpConIva: 15 }],
  ["SUNSU-44", { nombre: "x3 Facial Reset 3x1", pvpConIva: 256.5 }], ["44", { nombre: "x3 Facial Reset 3x1", pvpConIva: 256.5 }],
  ["SUNSU-58", { nombre: "x3 Facial K-Lift", pvpConIva: 256.5 }], ["58", { nombre: "x3 Facial K-Lift", pvpConIva: 256.5 }],
  ["SUNSU-57", { nombre: "Facial K-Lift", pvpConIva: 95 }], ["57", { nombre: "Facial K-Lift", pvpConIva: 95 }],
  ["SUNSU-48", { nombre: "PAQUETE (6) FACIALES SKIN RESET", pvpConIva: 484.5 }], ["48", { nombre: "PAQUETE (6) FACIALES SKIN RESET", pvpConIva: 484.5 }],
]);
const linea = (sku: string, nombre: string, total: number, tipo = "paquete", extra: Row = {}): Row => ({
  sku, codigo: sku, nombre, producto: nombre, tipo, cantidad: 1, precio_unit: total, total, total_linea: total, ...extra,
});
const tk = (clave: string, lineas: Row[]): Row => ({ id: clave, clave, so_num: clave, nombre: "María Lorena", apellido: "Pasquel", lineasDetalle: lineas, lineas });
const FAC_3301: Row[] = [
  { sku: "SUNSU-48", codigo: "SUNSU-48", producto: "PAQUETE (6) FACIALES SKIN RESET", cantidad: 1, precio_unit: 421.3, subtotal: 421.3, total: 484.5 },
  { sku: "SUNSU-15", codigo: "SUNSU-15", producto: "Ampolla Especial", cantidad: 1, precio_unit: 13.04, subtotal: 13.04, total: 15 },
];
const canje = linea("SUNSU-57", "Facial K-Lift", 0, "facial", { canje: true });

describe("DEV-165 paquete de 6 facturado y subido como 2 de 3", () => {
  it("con las mitades a precio de x3 ($256.50 c/u) reconoce la equivalencia y marca solo la diferencia de monto", () => {
    const a = tk("TK-SO-2395", [canje, linea("SUNSU-15", "Ampolla Especial · PDRN", 15, "extra"), linea("SUNSU-44", "x3 Facial Reset 3x1", 256.5)]);
    const b = tk("TK-SO-2396", [linea("SUNSU-58", "x3 Facial K-Lift", 256.5)]);
    const va = compararLineasVisual([a, b], FAC_3301, CAT, undefined, { focus: 0 });
    assert.equal(va.some((x) => x.estado === "sobra" || x.estado === "falta"), false);
    const p44 = va.find((x) => x.sku === "44")!;
    assert.equal(p44.estado, "diff");
    assert.match(p44.razon, /Paquete de 6 dividido en 2 de 3/);
    assert.match(p44.razon, /\$513\.00/);
    const vb = compararLineasVisual([b, a], FAC_3301, CAT, undefined, { focus: 0 });
    assert.equal(vb.some((x) => x.estado === "sobra" || x.estado === "falta"), false);
    assert.equal(vb.find((x) => x.sku === "58")!.estado, "diff");
  });

  it("con cada mitad ajustada a la mitad del x6 ($242.25) los dos tickets cuadran", () => {
    const a = tk("TK-SO-2395", [canje, linea("SUNSU-15", "Ampolla Especial · PDRN", 15, "extra"), linea("SUNSU-44", "x3 Facial Reset 3x1", 242.25)]);
    const b = tk("TK-SO-2396", [linea("SUNSU-58", "x3 Facial K-Lift", 242.25)]);
    for (const tks of [[a, b], [b, a]]) {
      const v = compararLineasVisual(tks, FAC_3301, CAT, undefined, { focus: 0 });
      const r = resumenCuadre(v, "001-001-000003301", { hermanos: [String(tks[1].clave)] });
      assert.equal(r.ok, true, JSON.stringify(v));
      assert.equal(r.nDiff, 0);
    }
  });

  it("un solo paquete de 3 contra un paquete de 6 sigue sin cuadrar", () => {
    const a = tk("TK-SO-1", [linea("SUNSU-44", "x3 Facial Reset 3x1", 256.5)]);
    const v = compararLineasVisual([a], [FAC_3301[0]], CAT, undefined, { focus: 0 });
    assert.equal(v.some((x) => x.estado === "sobra"), true);
    assert.equal(v.some((x) => x.estado === "falta"), true);
  });

  it("dos paquetes de 3 cuando la factura trae paquetes de 3 no se reinterpretan", () => {
    const a = tk("TK-SO-2", [linea("SUNSU-44", "x3 Facial Reset 3x1", 256.5)]);
    const b = tk("TK-SO-3", [linea("SUNSU-58", "x3 Facial K-Lift", 256.5)]);
    const fac: Row[] = [
      { sku: "SUNSU-44", codigo: "SUNSU-44", producto: "PAQUETE (3) FACIALES RESET 3x1", cantidad: 1, total: 256.5 },
      { sku: "SUNSU-48", codigo: "SUNSU-48", producto: "PAQUETE (6) FACIALES SKIN RESET", cantidad: 1, total: 484.5 },
    ];
    const v = compararLineasVisual([a, b], fac, CAT);
    assert.equal(v.find((x) => x.sku === "44")!.estado, "ok");
    assert.equal(v.find((x) => x.sku === "58")!.estado, "sobra");
    assert.equal(v.some((x) => x.sku === "48" && x.estado === "falta"), true);
  });
});
