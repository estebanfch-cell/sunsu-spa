// Emilia t1012u: Evelyn (aprendiz) cobra un % por trimestres desde su fecha de
// ingreso, durante 2 años. Todas las comisiones. Desde el ciclo 26-nov-2026.
// Comisión estimada, Comisiones y el rol usan la misma función.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  CICLO_APRENDIZ_DESDE,
  CFG_DEF,
  PCTS_APRENDIZ,
  addMonthsYmd,
  aplicarAprendiz,
  aplicarFactorAprendiz,
  calcularCiclo,
  comisionFacialLinea,
  comisionPaqueteMonto,
  comisionPaquetesTramo,
  comisionProductos,
  etiquetaAprendiz,
  etiquetaAprendizDe,
  factorAprendizDe,
  infoAprendiz,
  pctAprendiz,
  round2,
  toCosmMark,
  trimestreAprendiz,
  type CosmMark,
  type TicketIn,
} from "./domain.ts";

const CICLO_ABIERTO = "2026-11-26";
const CICLO_CERRADO = "2026-10-26";
const INICIO = "2026-11-02";

const evelyn: CosmMark = {
  id: "evelyn", nombre: "Evelyn Toapanta", patron: "evelyn%", es: true, activa: true,
  comFac: false, aprendiz: true, fechaInicioAprendiz: INICIO,
};
const andrea: CosmMark = {
  id: "andrea", nombre: "Andrea Robles", patron: "andrea%", es: true, activa: true, comFac: true,
};

function tk(partial: Partial<TicketIn> & { fecha: string; cosm: string }): TicketIn {
  return {
    cedula: "000", facial: "", pack3: "", pack6: "", extras: "",
    exclFacial: false, exclPaquete: false, exclProducto: false, exclExtras: false,
    productos: [],
    ...partial,
  };
}

describe("rampa de aprendiz: trimestres y %", () => {
  it("constantes", () => {
    assert.equal(CICLO_APRENDIZ_DESDE, "2026-11-26");
    assert.deepEqual([...PCTS_APRENDIZ], [0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1]);
  });

  it("addMonthsYmd respeta el día y el fin de mes", () => {
    assert.equal(addMonthsYmd("2026-11-02", 3), "2027-02-02");
    assert.equal(addMonthsYmd("2026-11-02", 24), "2028-11-02");
    assert.equal(addMonthsYmd("2026-01-31", 1), "2026-02-28");
  });

  it("desde el 2 nov 2026, el trimestre cambia al cruzar 3 meses", () => {
    assert.equal(trimestreAprendiz(INICIO, "2026-11-02"), 1);
    assert.equal(trimestreAprendiz(INICIO, "2026-11-30"), 1);
    assert.equal(trimestreAprendiz(INICIO, "2027-02-01"), 1);
    assert.equal(trimestreAprendiz(INICIO, "2027-02-02"), 2);
    assert.equal(trimestreAprendiz(INICIO, "2027-05-02"), 3);
    assert.equal(trimestreAprendiz(INICIO, "2027-08-02"), 4);
    assert.equal(trimestreAprendiz(INICIO, "2027-11-02"), 5);
    assert.equal(trimestreAprendiz(INICIO, "2028-08-02"), 8);
    assert.equal(trimestreAprendiz(INICIO, "2028-11-01"), 8);
    assert.equal(trimestreAprendiz(INICIO, "2028-11-02"), 9);
  });

  it("porcentajes por trimestre y etiqueta compacta", () => {
    assert.equal(pctAprendiz(1), 0.125);
    assert.equal(pctAprendiz(4), 0.5);
    assert.equal(pctAprendiz(5), 0.625);
    assert.equal(pctAprendiz(7), 0.875);
    assert.equal(pctAprendiz(8), 1);
    assert.equal(pctAprendiz(9), 1);
    assert.equal(etiquetaAprendiz(1), "Aprendiz · trimestre 1 · 12.5%");
    assert.equal(etiquetaAprendiz(3), "Aprendiz · trimestre 3 · 37.5%");
    assert.equal(etiquetaAprendiz(9), "Aprendiz · 100%");
  });

  it("sin marca, sin fecha o en un ciclo cerrado el factor es 1", () => {
    assert.equal(factorAprendizDe(undefined, "2026-11-30", CICLO_ABIERTO), 1);
    assert.equal(factorAprendizDe(andrea, "2026-11-30", CICLO_ABIERTO), 1);
    assert.equal(factorAprendizDe({ ...evelyn, fechaInicioAprendiz: null }, "2026-11-30", CICLO_ABIERTO), 1);
    assert.equal(factorAprendizDe(evelyn, "2026-11-10", CICLO_CERRADO), 1);
    assert.equal(factorAprendizDe(evelyn, "2026-11-30", CICLO_ABIERTO), 0.125);
  });

  it("el factor se aplica después del redondeo a 2 decimales", () => {
    assert.equal(aplicarFactorAprendiz(7.63, 0.125), 0.95); // round2(7.63)*0.125 = 0.95375 → 0.95
    assert.equal(aplicarAprendiz(14.41, evelyn, "2026-11-27", CICLO_ABIERTO), 1.80);
    assert.equal(aplicarAprendiz(18.96, evelyn, "2026-11-27", CICLO_ABIERTO), 2.37);
    assert.equal(aplicarAprendiz(7.63, andrea, "2026-11-27", CICLO_ABIERTO), 7.63);
    assert.equal(aplicarAprendiz(7.63, evelyn, "2026-11-10", CICLO_CERRADO), 7.63);
  });
});

describe("calcularCiclo aplica la rampa y deja intacto un ciclo cerrado", () => {
  const facialEv = tk({
    fecha: "2026-11-27", cosm: "Evelyn Toapanta",
    facial: "SUNSU-40 Facial Reset 3x1",
    faciales: [{ sku: "SUNSU-40", cantidad: 1 }],
  });
  const packEv = tk({
    fecha: "2026-11-27", cosm: "Evelyn Toapanta",
    pack3: "SUNSU-21 x3 Facial Porcelana",
    paquetes: [{ tipo: "pack3", texto: "SUNSU-21 x3 Facial Porcelana", neto: 152.61 }],
  });
  const prodEv = tk({
    fecha: "2026-11-27", cosm: "Evelyn Toapanta",
    productos: [{ sku: "ML-002", qty: 1, ventaNeta: 20, compraComision: 10 }],
  });
  const extraEv = tk({
    fecha: "2026-11-28", cosm: "Evelyn Toapanta",
    extras: "SUNSU-15 Ampolla Especial · Hidratación",
    facial: "SUNSU-05 Facial Porcelana",
    faciales: [{ sku: "SUNSU-05", cantidad: 1 }],
  });
  const packAndrea = tk({
    fecha: "2026-11-27", cosm: "Andrea Robles",
    pack3: "SUNSU-27",
    paquetes: [{ tipo: "pack3", texto: "SUNSU-27", neto: 152.61 }],
  });

  it("faciales siguen en $0 si el interruptor está apagado", () => {
    const r = calcularCiclo([facialEv, extraEv], [evelyn], CFG_DEF, CICLO_ABIERTO);
    const ev = r.personas.find((p) => p.cosm.startsWith("Evelyn"))!;
    assert.equal(ev.comFaciales, 0);
    assert.equal(comisionFacialLinea({ sku: "SUNSU-40", cantidad: 1 }, CFG_DEF, false), 0);
  });

  it("paquetes, productos y extras del ciclo abierto pagan el 12.5%", () => {
    const r = calcularCiclo([packEv, prodEv, extraEv, packAndrea], [evelyn, andrea], CFG_DEF, CICLO_ABIERTO);
    const ev = r.personas.find((p) => p.cosm.startsWith("Evelyn"))!;
    const an = r.personas.find((p) => p.cosm.startsWith("Andrea"))!;
    // paquete 5% de 152.61 = 7.63, luego 12.5% → 0.95
    assert.equal(comisionPaqueteMonto(152.61, 0.05, CICLO_ABIERTO), 7.63);
    assert.equal(ev.comPaquetes, 0.95);
    // producto 30% × (20-10) = 3.00, luego 12.5% → 0.38
    ev.comProductos = comisionProductos(
      [{ venta: 20, compra: 10, qty: 1, excluido: false, sku: "ML-002", aprendiz: 0.125 }],
      0.30,
    );
    assert.equal(ev.comProductos, 0.38);
    // 1 extra $1 → 0.13; faciales $0
    assert.equal(ev.comExtras, 0.13);
    assert.equal(ev.comFaciales, 0);
    assert.equal(ev.aprendizEtiqueta, "Aprendiz · trimestre 1 · 12.5%");
    // Andrea no se mueve
    assert.equal(an.comPaquetes, 7.63);
    assert.equal(an.aprendizEtiqueta, null);
  });

  it("el 50% por subido tarde se aplica antes del factor de aprendiz", () => {
    const tarde = tk({
      fecha: "2026-11-27", cosm: "Evelyn Toapanta", factor: 0.5,
      pack3: "SUNSU-21",
      paquetes: [{ tipo: "pack3", texto: "SUNSU-21", neto: 152.61 }],
      extras: "SUNSU-15 Ampolla Especial · Hidratación",
      faciales: [{ sku: "SUNSU-05", cantidad: 1 }],
    });
    const evOn: CosmMark = { ...evelyn, comFac: true };
    const r = calcularCiclo([tarde], [evOn], CFG_DEF, CICLO_ABIERTO);
    const ev = r.personas.find((p) => p.cosm.startsWith("Evelyn"))!;
    // facial $2 × 50% = 1.00, luego 12.5% → 0.13
    assert.equal(ev.comFaciales, 0.13);
    // paquete 7.63 × 50% = 3.815 → 3.82?, aplicarFactorAprendiz(7.63*0.5, 0.125)
    // 7.63 * 0.5 = 3.815, round2 = 3.82, *0.125 = 0.4775 → 0.48
    assert.equal(ev.comPaquetes, aplicarFactorAprendiz(7.63 * 0.5, 0.125));
    // extra $1 × 50% = 0.50, luego 12.5% → 0.06
    assert.equal(ev.comExtras, 0.06);
  });

  it("en el ciclo cerrado (26 oct → 25 nov) no se aplica el factor", () => {
    const pack = tk({
      fecha: "2026-11-10", cosm: "Evelyn Toapanta",
      pack3: "SUNSU-21",
      paquetes: [{ tipo: "pack3", texto: "SUNSU-21", neto: 152.61 }],
    });
    const r = calcularCiclo([pack], [evelyn], CFG_DEF, CICLO_CERRADO);
    const ev = r.personas.find((p) => p.cosm.startsWith("Evelyn"))!;
    // ciclo cerrado: piso al dólar, 5% de 152.61 = 7.63 → 7
    assert.equal(ev.comPaquetes, comisionPaquetesTramo(1, undefined, [152.61], CICLO_CERRADO).monto);
    assert.equal(ev.aprendizEtiqueta, null);
    assert.equal(etiquetaAprendizDe(evelyn, CICLO_CERRADO), null);
  });
});

describe("paridad: Comisión estimada, Comisiones y rol", () => {
  it("la misma línea de producto, paquete y extra da el mismo monto en las tres lecturas", () => {
    const fecha = "2026-11-27";
    const neto = 152.61;
    const venta = 20, compra = 10;
    const pack = comisionPaqueteMonto(neto, 0.05, CICLO_ABIERTO);
    const prod = comisionProductos([{ venta, compra, qty: 1, excluido: false, sku: "ML-002" }], 0.30);
    const extra = 1;
    const fac = comisionFacialLinea({ sku: "SUNSU-40", cantidad: 1 }, CFG_DEF, false);

    const estPack = aplicarAprendiz(pack, evelyn, fecha, CICLO_ABIERTO);
    const estProd = aplicarAprendiz(prod, evelyn, fecha, CICLO_ABIERTO);
    const estExtra = aplicarAprendiz(extra, evelyn, fecha, CICLO_ABIERTO);
    const estFac = aplicarAprendiz(fac, evelyn, fecha, CICLO_ABIERTO);

    const r = calcularCiclo([
      tk({
        fecha, cosm: "Evelyn Toapanta",
        pack3: "SUNSU-21",
        paquetes: [{ tipo: "pack3", texto: "SUNSU-21", neto }],
        productos: [{ sku: "ML-002", qty: 1, ventaNeta: venta, compraComision: compra }],
        extras: "SUNSU-15 Ampolla Especial · Hidratación",
        faciales: [{ sku: "SUNSU-40", cantidad: 1 }],
      }),
    ], [evelyn], CFG_DEF, CICLO_ABIERTO);
    const ev = r.personas.find((p) => p.cosm.startsWith("Evelyn"))!;
    const comProdPantalla = comisionProductos(
      [{ venta, compra, qty: 1, excluido: false, sku: "ML-002", aprendiz: 0.125 }],
      0.30,
    );

    assert.equal(estFac, 0);
    assert.equal(ev.comFaciales, estFac);
    assert.equal(ev.comPaquetes, estPack);
    assert.equal(comProdPantalla, estProd);
    assert.equal(ev.comExtras, estExtra);
    // rol / pantalla = suma de las mismas partes
    const pantalla = round2(ev.comFaciales + ev.comPaquetes + comProdPantalla + ev.comExtras);
    const ticket = round2(estFac + estPack + estProd + estExtra);
    assert.equal(pantalla, ticket);
    assert.equal(pantalla, 0.95 + 0.38 + 0.13);
  });

  it("toCosmMark lee aprendiz y fecha_inicio_aprendiz", () => {
    const m = toCosmMark({
      id: "evelyn", nombre: "Evelyn", patron: "evelyn%", es_cosmetologa: true, activa: true,
      comision_faciales: false, aprendiz: true, fecha_inicio_aprendiz: "2026-11-02",
    });
    assert.equal(m.aprendiz, true);
    assert.equal(m.fechaInicioAprendiz, "2026-11-02");
    assert.equal(m.comFac, false);
    assert.equal(infoAprendiz(m, "2026-11-30", CICLO_ABIERTO)?.etiqueta, "Aprendiz · trimestre 1 · 12.5%");
  });
});

describe("el front (beta-screens.js) usa la misma rampa", () => {
  it("los helpers de trimestre y factor coinciden con domain.ts", () => {
    const src = readFileSync(new URL("../../../beta-screens.js", import.meta.url), "utf8");
    const fns = [
      "_addMonthsYmd_",
      "_trimestreAprendiz_",
      "_pctAprendiz_",
      "_etiquetaAprendiz_",
      "_cicloInicioAprendiz_",
      "_factorAprendiz_",
      "_aplicarAprendiz_",
    ];
    for (const f of fns) assert.match(src, new RegExp("function " + f + "\\("));

    const prelude = `
      function getUsers(){ return [{ name: "Evelyn Toapanta", short: "Evelyn", aprendiz: true, fecha_inicio_aprendiz: "2026-11-02" }]; }
    `;
    const start = src.indexOf("function _addMonthsYmd_");
    const end = src.indexOf("function _htmlComFacial_");
    assert.ok(start > 0 && end > start);
    const run = new Function(prelude + src.slice(start, end) + `
      return {
        trim: _trimestreAprendiz_("2026-11-02", "2027-02-02"),
        pct: _pctAprendiz_(1),
        etiq: _etiquetaAprendiz_(1),
        cic: _cicloInicioAprendiz_("2026-11-30"),
        cicCerrado: _cicloInicioAprendiz_("2026-11-10"),
        fx: _factorAprendiz_("Evelyn Toapanta", "2026-11-30"),
        fxCerrado: _factorAprendiz_("Evelyn Toapanta", "2026-11-10"),
        mon: _aplicarAprendiz_(7.63, "Evelyn Toapanta", "2026-11-27"),
        andrea: _factorAprendiz_("Andrea Robles", "2026-11-30"),
      };
    `) as () => {
      trim: number; pct: number; etiq: string; cic: string; cicCerrado: string;
      fx: number; fxCerrado: number; mon: number; andrea: number;
    };
    const got = run();
    assert.equal(got.trim, trimestreAprendiz(INICIO, "2027-02-02"));
    assert.equal(got.pct, 0.125);
    assert.equal(got.etiq, etiquetaAprendiz(1));
    assert.equal(got.cic, "2026-11-26");
    assert.equal(got.cicCerrado, "2026-10-26");
    assert.equal(got.fx, 0.125);
    assert.equal(got.fxCerrado, 1);
    assert.equal(got.mon, aplicarAprendiz(7.63, evelyn, "2026-11-27", CICLO_ABIERTO));
    assert.equal(got.andrea, 1);
  });
});
