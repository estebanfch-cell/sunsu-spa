// Emilia t1010u: el gift card no baja la comisión del paquete; desde el ciclo
// 26-nov-2026 el % se paga al centavo (half-up). Ciclos cerrados no cambian.
// Comisión estimada, Comisiones y el rol usan la misma netoPaqueteReal + comisionPaquetesTramo.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  CICLO_GIFT_NO_BAJA_PAQ,
  CICLO_PAQ_CENTAVOS_DESDE,
  TRAMOS_PAQUETE,
  TRAMOS_PAQUETE_121520,
  comisionPaqueteMonto,
  comisionPaquetesTramo,
  desglosePaquetesTramo,
  motivosPaqueteComision,
  netoPaqueteReal,
  notaPaqueteComision,
  type TicketIn,
} from "./domain.ts";
import { aplicarNetosRealesPaquete, mapaMigoPaquetesDet } from "./ticket_beta.ts";

const TRAMOS_DIC = TRAMOS_PAQUETE_121520;
const CICLO_ABIERTO = "2026-11-26";
const CICLO_CERRADO = "2026-10-26";

/** Mismo cálculo que usan Comisiones, Comisión estimada y el rol. */
function comisionComoPantalla(netos: number[], ciclo: string) {
  return comisionPaquetesTramo(netos.length, TRAMOS_DIC, netos, ciclo);
}

describe("gift card no baja la base y el % se paga al centavo (ciclo abierto)", () => {
  it("constantes del ciclo abierto 26-nov-2026", () => {
    assert.equal(CICLO_GIFT_NO_BAJA_PAQ, "2026-11-26");
    assert.equal(CICLO_PAQ_CENTAVOS_DESDE, "2026-11-26");
  });

  it("Fac. 3023: Migo descuento $55.25 del gift card se suma de vuelta (Porcelana $288.26)", () => {
    const neto = netoPaqueteReal({
      migoSubtotal: 233.01,
      catalogoSubtotal: 288.26,
      giftNeto: 56.52,
      migoDescuento: 55.25,
      fecha: "2026-11-26",
    });
    assert.equal(neto, 288.26);
    assert.equal(comisionPaqueteMonto(neto, 0.05, CICLO_ABIERTO), 14.41);
  });

  it("en un ciclo cerrado el mismo cruce Migo no suma el gift card y sigue el piso al dólar", () => {
    const neto = netoPaqueteReal({
      migoSubtotal: 233.01,
      catalogoSubtotal: 288.26,
      giftNeto: 56.52,
      migoDescuento: 55.25,
      fecha: "2026-11-09",
    });
    assert.equal(neto, 233.01);
    assert.equal(comisionPaqueteMonto(neto, 0.05, CICLO_CERRADO), 11);
    assert.equal(comisionPaquetesTramo(1, TRAMOS_PAQUETE, [neto]).monto, 11);
  });

  it("Black Friday 10% sí baja la base; el gift no entra (Ginseng $379.17)", () => {
    const neto = netoPaqueteReal({
      migoSubtotal: 379.17,
      catalogoSubtotal: 421.30,
      migoDescuento: 42.13,
      fecha: "2026-11-27",
    });
    assert.equal(neto, 379.17);
    assert.equal(comisionPaqueteMonto(neto, 0.05, CICLO_ABIERTO), 18.96);
  });

  it("sin Migo, la venta neta recupera el gift card (65 / 1.15) y no el descuento comercial", () => {
    const neto = netoPaqueteReal({
      ventaNeta: 231.74,
      catalogoSubtotal: 288.26,
      giftNeto: 56.52,
      fecha: "2026-11-26",
    });
    assert.equal(neto, 288.26);
  });

  it("si Migo no descontó el paquete, no se suma el gift (evitar doble conteo)", () => {
    const neto = netoPaqueteReal({
      migoSubtotal: 288.26,
      catalogoSubtotal: 288.26,
      giftNeto: 56.52,
      migoDescuento: 0,
      fecha: "2026-11-26",
    });
    assert.equal(neto, 288.26);
  });

  it("el catálogo no se infla con el gift cuando es la única base", () => {
    assert.equal(netoPaqueteReal({ catalogoSubtotal: 288.26, giftNeto: 56.52, fecha: "2026-11-26" }), 288.26);
  });

  it("Andrea: Reset $11.15, Porcelana $14.41, Ginseng $18.96, total $44.52", () => {
    const netos = [288.26, 223.04, 379.17]; // orden de venta: Porcelana, Reset, Ginseng
    const total = comisionPaquetesTramo(3, TRAMOS_DIC, netos, CICLO_ABIERTO).monto;
    assert.equal(comisionPaqueteMonto(223.04, 0.05, CICLO_ABIERTO), 11.15);
    assert.equal(comisionPaqueteMonto(288.26, 0.05, CICLO_ABIERTO), 14.41);
    assert.equal(comisionPaqueteMonto(379.17, 0.05, CICLO_ABIERTO), 18.96);
    assert.equal(total, 44.52);
    // El mismo ciclo sin la fecha (o un ciclo cerrado) sigue redondeando hacia abajo.
    assert.equal(comisionPaquetesTramo(3, TRAMOS_DIC, netos).monto, 43);
    assert.equal(comisionPaquetesTramo(3, TRAMOS_DIC, netos, CICLO_CERRADO).monto, 43);
  });

  it("paridad: Comisiones = Comisión estimada = rol, misma función", () => {
    const netos = [288.26, 223.04, 379.17];
    const pantalla = comisionComoPantalla(netos, CICLO_ABIERTO).monto;
    const estimada = comisionPaquetesTramo(netos.length, TRAMOS_DIC, netos, CICLO_ABIERTO).monto;
    const rol = comisionPaquetesTramo(netos.length, TRAMOS_DIC, netos, CICLO_ABIERTO).monto;
    assert.equal(pantalla, 44.52);
    assert.equal(estimada, pantalla);
    assert.equal(rol, pantalla);
  });

  it("aplicarNetosRealesPaquete suma el descuento Migo del gift (Fac. 3023) y no inventa motivo", () => {
    const mapa = mapaMigoPaquetesDet([{
      factura: "001-001-000003023",
      lineas: [
        { codigo: "SUNSU-27", producto: "Facial Porcelana x6", subtotal: 233.01, descuento: 55.25, total: 267.96 },
      ],
    }]);
    const base: TicketIn = {
      fecha: "2026-11-26", cosm: "Andrea", cedula: "0101", facial: "",
      pack3: "", pack6: "SUNSU-27 Facial Porcelana x6", extras: "",
      exclFacial: false, exclPaquete: false, exclProducto: false, exclExtras: false,
      productos: [], netoPack6: 231.74,
      paquetes: [{ tipo: "pack6", texto: "SUNSU-27 Facial Porcelana x6", neto: 231.74, giftNeto: 56.52, promo: "Gift card 26-160" }],
    };
    const out = aplicarNetosRealesPaquete(base, { fac_7: "3023", orig: {} }, mapa);
    assert.equal(out.netoPack6, 288.26);
    assert.equal(out.paquetes?.[0]?.neto, 288.26);
    assert.deepEqual(out.paquetes?.[0]?.motivos, []);
    assert.equal(notaPaqueteComision(5, out.paquetes![0].neto!, out.paquetes![0].motivos), "5% de $288.26");
  });

  it("aplicarNetosRealesPaquete deja el Black Friday y arma la nota compacta", () => {
    const mapa = mapaMigoPaquetesDet([{
      factura: "001-001-000003046",
      lineas: [
        { codigo: "SUNSU-54", producto: "Facial Ginseng x6", subtotal: 379.17, descuento: 42.13, total: 436.05 },
      ],
    }]);
    const promos = [{
      nombre: "Ginseng x6 · 10% adicional",
      tipo: "%",
      valor: 10,
      codigos: "SUNSU-54",
      desde: "2026-11-17",
      hasta: "2026-12-15",
      activa: "SI",
      orig: { GRUPO: "Black Friday", NOMBRE: "Ginseng x6 · 10% adicional" },
    }];
    const base: TicketIn = {
      fecha: "2026-11-27", cosm: "Andrea", cedula: "0101", facial: "",
      pack3: "", pack6: "SUNSU-54 Facial Ginseng x6", extras: "",
      exclFacial: false, exclPaquete: false, exclProducto: false, exclExtras: false,
      productos: [], netoPack6: 421.30,
    };
    const out = aplicarNetosRealesPaquete(base, { fac_7: "3046", orig: {} }, mapa, undefined, { promos });
    assert.equal(out.netoPack6, 379.17);
    assert.deepEqual(out.paquetes?.[0]?.motivos, ["Black Friday 10%"]);
    assert.equal(notaPaqueteComision(5, 379.17, out.paquetes![0].motivos), "5% de $379.17 · Black Friday 10%");
  });

  it("motivosPaqueteComision no menciona el gift card como descuento", () => {
    const mot = motivosPaqueteComision({
      sku: "SUNSU-27",
      fecha: "2026-11-26",
      promoLinea: "Gift card 26-160",
      migoDescuento: 55.25,
      giftAdd: 55.25,
    });
    assert.deepEqual(mot, []);
  });

  it("el desglose del ciclo abierto suma los centavos, no el piso", () => {
    const partes = desglosePaquetesTramo(3, TRAMOS_DIC, [288.26, 223.04, 379.17], [], CICLO_ABIERTO);
    assert.equal(partes.reduce((a, t) => a + t.monto, 0), 44.52);
    assert.equal(partes.find((t) => t.desde === 1)?.n, 3);
  });
});
