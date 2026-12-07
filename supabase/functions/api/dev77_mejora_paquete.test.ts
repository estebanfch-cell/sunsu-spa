// DEV-77 (Emilia 2026-12-07): mejora de paquete = se cambia el MISMO paquete y se cobra solo la diferencia.
// La comisión es proporcional a la diferencia (% del tramo × diferencia sin IVA); NO es un paquete vendido (no suma al tramo ni al nivel).
// Caso real: Diana Emanuele, Porcelana x3 → Reset x3, diferencia $90.33 con IVA = $78.55 sin IVA, vendedora Andrea.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  MEJORA_PROPORCIONAL_DESDE,
  TRAMOS_PAQUETE_121520,
  calcularCiclo,
  comisionMejoraLinea,
  mejorasDePersona,
  paquetesDeTicket,
  toCosmMark,
  CFG_DEF,
  type TicketIn,
} from "./domain.ts";
import { mejorasDeLineas, overlayComision } from "./ticket_beta.ts";
import { alertaMejoraMalHecha } from "./canje_linea.ts";

const CICLO = "2026-11-26";
const MARKS = [toCosmMark({ id: "andrea", nombre: "Andrea Robles", patron: "andrea%", es_cosmetologa: true, activa: true })];

function tk(fecha: string, extra: Partial<TicketIn> = {}): TicketIn {
  return {
    fecha, cosm: "Andrea Robles", cedula: "0900000001", facial: "", pack3: "", pack6: "", extras: "",
    exclFacial: false, exclPaquete: false, exclProducto: false, exclExtras: false, productos: [], ...extra,
  };
}
/** n paquetes x3 de $152.61 sin IVA, uno por ticket, desde el 26-nov. */
function ventas(n: number): TicketIn[] {
  return Array.from({ length: n }, (_, i) => tk("2026-11-" + String(26 + (i % 4)).padStart(2, "0"), { pack3: "SUNSU-21 x3 Facial Porcelana", netoPack: 152.61 }));
}
const MEJORA_DIANA = tk("2026-12-07", { cedula: "0913557245", facial: "SUNSU-40", paquete: "SI, 1/3", mejoras: [{ neto: 78.55 }] });
const calc = (t: TicketIn[]) => calcularCiclo(t, MARKS, CFG_DEF, CICLO, null, [], TRAMOS_PAQUETE_121520).personas.find((p) => p.cosm === "Andrea Robles")!;

describe("DEV-77 · comisión proporcional de la mejora de paquete", () => {
  it("rige desde el 2026-12-07", () => {
    assert.equal(MEJORA_PROPORCIONAL_DESDE, "2026-12-07");
  });

  it("Diana: Andrea con 10 paquetes (tramo 5%) gana 5% × $78.55 = $3.93 por la mejora y NO sube el conteo", () => {
    const sin = calc(ventas(10));
    const con = calc([...ventas(10), MEJORA_DIANA]);
    assert.equal(con.paquetes, sin.paquetes, "la mejora no es un paquete vendido");
    assert.equal(con.nMejoras, 1);
    assert.equal(con.comMejoras, 3.93);
    assert.equal(Math.round((con.comPaquetes - sin.comPaquetes) * 100) / 100, 3.93);
  });

  it("con 12 paquetes ya vendidos la mejora cae en el tramo del siguiente paquete (13 → 8%): $6.28", () => {
    const con = calc([...ventas(12), MEJORA_DIANA]);
    assert.equal(con.paquetes, 12);
    assert.equal(con.comMejoras, 6.28);
  });

  it("es igual a «comisión del paquete nuevo × (diferencia ÷ precio del paquete nuevo)»", () => {
    const neto = 223.04, dif = 78.55, pct = 0.05;
    assert.equal(Math.round(neto * pct * (dif / neto) * 100) / 100, Math.round(dif * pct * 100) / 100);
  });

  it("vender el paquete completo SÍ cuenta (la mejora no): la diferencia paga mucho menos que un paquete nuevo", () => {
    const completo = calc([...ventas(10), tk("2026-12-07", { pack3: "SUNSU-44 x3 Facial Reset 3x1", netoPack: 223.04 })]);
    const mejora = calc([...ventas(10), MEJORA_DIANA]);
    assert.equal(completo.paquetes, 11);
    assert.ok(completo.comPaquetes - mejora.comPaquetes > 7);
  });

  it("una mejora anterior al 2026-12-07 sigue pagando $0 (no se toca lo cerrado)", () => {
    const vieja = tk("2026-12-06", { mejoras: [{ neto: 34.88 }] });
    assert.equal(calc([...ventas(10), vieja]).nMejoras, 0);
    assert.equal(calc([...ventas(10), vieja]).comMejoras, 0);
  });

  it("ticket subido tarde paga el 50% de la mejora y lo que no se pagó queda en «tarde»", () => {
    const tarde = { ...MEJORA_DIANA, factor: 0.5 };
    const p = calc([...ventas(10), tarde]);
    assert.equal(p.comMejoras, 1.97);
    assert.ok(p.tardePaquetes >= 1.96);
  });

  it("una mejora con comisión excluida o de una admin no paga", () => {
    assert.equal(calc([...ventas(10), { ...MEJORA_DIANA, exclPaquete: true }]).comMejoras, 0);
    const admin = calcularCiclo([{ ...MEJORA_DIANA, cosm: "EFCH" }], MARKS, CFG_DEF, CICLO, null, [{ nombre: "EFCH" }], TRAMOS_PAQUETE_121520);
    assert.equal(admin.personas.find((p) => p.cosm === "EFCH")?.comMejoras ?? 0, 0);
  });

  it("la posición del tramo sale de los paquetes ya vendidos ese día (misma fuente para Comisiones, hoy y ticket)", () => {
    const m = mejorasDePersona([...ventas(12), MEJORA_DIANA], "Andrea Robles", CICLO, "2026-12-25");
    assert.equal(m.length, 1);
    assert.equal(m[0].pos, 13);
    assert.equal(comisionMejoraLinea(m[0], MARKS[0], CICLO, TRAMOS_PAQUETE_121520), 6.28);
    assert.equal(paquetesDeTicket(MEJORA_DIANA).length, 0, "la mejora no crea ni cuenta un paquete");
  });
});

describe("DEV-77 · la línea «Diferencia por mejora de paquete» del ticket", () => {
  const cab = { lineas_beta: true, clave: "TK-SO-9001" };
  const canje = { tipo: "facial", sku: "40", nombre: "SUNSU-40 Facial Reset 3x1 · Canje paquete PQ-0041 · sesión 1/3", cantidad: 1, precio_unit: 0, total_linea: 0, venta_neta: 0, snapshot_at: "2026-12-07T15:00:00Z" };
  const dif = { tipo: "servicio", sku: "40", nombre: "Diferencia por mejora de paquete", cantidad: 1, precio_unit: 90.33, total_linea: 90.33, venta_neta: 78.55, snapshot_at: "2026-12-07T15:00:00Z" };

  it("usa la venta neta sin IVA del snapshot ($78.55), no el precio con IVA", () => {
    assert.deepEqual(mejorasDeLineas([canje, dif]), [{ neto: 78.55 }]);
  });

  it("sin snapshot, total de línea ÷ 1.15", () => {
    assert.deepEqual(mejorasDeLineas([{ ...dif, venta_neta: null, snapshot_at: null }]), [{ neto: 78.55 }]);
  });

  it("el canje en $0 y las líneas con comisión excluida no cuentan", () => {
    assert.deepEqual(mejorasDeLineas([canje, { ...dif, excluir_comision: true }]), []);
    assert.deepEqual(mejorasDeLineas([{ ...dif, canje: true }]), []);
  });

  it("overlayComision: el ticket trae la mejora y NINGÚN paquete vendido", () => {
    const base = { fecha: "2026-12-07", cosm: "Andrea Robles", productos: [], exclFacial: false, exclPaquete: false, exclProducto: false, exclExtras: false };
    const out = overlayComision(base, cab, [canje, dif]);
    assert.deepEqual(out.mejoras, [{ neto: 78.55 }]);
    assert.ok(!out.paquetes || out.paquetes.length === 0);
    assert.ok(!out.pack3 && !out.pack6);
  });
});

describe("DEV-77 · aviso cuando se «cierra» un paquete y se vende otro el mismo día", () => {
  const t = { timestamp: "2026-12-07T15:00:00Z" };
  const lineaPaquete = [{ tipo: "paquete", sku: "44", nombre: "PAQUETE (3) FACIALES RESET", precio_unit: 256.5, excluir_comision: false }];
  const cerrado = { codigo: "PACK-579", fechaCompra: "2026-09-04", usos: [{ usado: true, fecha: "2026-12-07" }, { usado: true, fecha: "2026-12-07" }, { usado: true, fecha: "2026-12-07" }] };

  it("avisa: 3 sesiones del mismo paquete hoy + paquete nuevo en el ticket", () => {
    const a = alertaMejoraMalHecha(t, lineaPaquete, [cerrado]);
    assert.equal(a.length, 1);
    assert.match(a[0], /PACK-579/);
    assert.match(a[0], /Diferencia por mejora de paquete/);
  });

  it("no avisa con una sola sesión, sin paquete nuevo, ni si el paquete se compró hoy", () => {
    assert.deepEqual(alertaMejoraMalHecha(t, lineaPaquete, [{ ...cerrado, usos: [{ usado: true, fecha: "2026-12-07" }] }]), []);
    assert.deepEqual(alertaMejoraMalHecha(t, [], [cerrado]), []);
    assert.deepEqual(alertaMejoraMalHecha(t, lineaPaquete, [{ ...cerrado, fechaCompra: "2026-12-07" }]), []);
  });
});
