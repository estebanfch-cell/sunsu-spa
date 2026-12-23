// DEV-145: Gift card usada como forma de pago (tickets.gift_card = "SI, ..., aplica 65.00")
// no debe bajar la comisión del paquete aunque beta_tickets.lineas_beta = false (caso TK-SO-2299).
// Ciclos cerrados (< 2026-11-26) y descuentos comerciales reales (TK-SO-2302) no cambian.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  CICLO_GIFT_NO_BAJA_PAQ,
  comisionPaqueteMonto,
  giftNetoDeTicket,
  notaPaqueteComision,
  type TicketIn,
} from "./domain.ts";
import { aplicarNetosRealesPaquete, mapaMigoPaquetesDet } from "./ticket_beta.ts";

const CICLO_ABIERTO = CICLO_GIFT_NO_BAJA_PAQ; // 2026-11-26
const CICLO_CERRADO = "2026-10-26";

describe("giftNetoDeTicket: parsing de tickets.gift_card", () => {
  it("extrae el neto sin IVA para formatos reales de canje (SI, ..., aplica ...)", () => {
    assert.equal(giftNetoDeTicket({ gift_card: "SI, 26-189-B, aplica 65.00" }), 56.52);
    assert.equal(giftNetoDeTicket({ gift_card: "SI, ANTIGUA 42, aplica 65.00" }), 56.52);
    assert.equal(giftNetoDeTicket({ gift_card: "SI, 26-157, aplica $95,00" }), 82.61);
    assert.equal(giftNetoDeTicket({ gift_card: "SI, Antigua 55 / (la gifcard es de un valor de $50) la cliente cancela la diferencia." }), 43.48);
    assert.equal(giftNetoDeTicket({ orig: { "Gift Card?": "SI, 26-189-B, aplica 65.00" } }), 56.52);
  });

  it("ignora ventas de gift card (GC, ...), NO, vacíos y textos sin monto", () => {
    assert.equal(giftNetoDeTicket({ gift_card: "GC, 26-228" }), 0);
    assert.equal(giftNetoDeTicket({ gift_card: "GC, 26-188[F], 26-189-B[F]" }), 0);
    assert.equal(giftNetoDeTicket({ gift_card: "NO" }), 0);
    assert.equal(giftNetoDeTicket({ gift_card: "" }), 0);
    assert.equal(giftNetoDeTicket({ gift_card: "SI, 26-023" }), 0);
    assert.equal(giftNetoDeTicket({ gift_card: "SI, Celda 239" }), 0);
    assert.equal(giftNetoDeTicket(undefined), 0);
  });
});

describe("aplicarNetosRealesPaquete con gift_card en ticket (lineas_beta = false y true)", () => {
  it("TK-SO-2299 (lineas_beta=false, gift_card aplica 65.00): recupera $55.25 de Migo y devuelve +$4.42 al 8%", () => {
    const mapa = mapaMigoPaquetesDet([{
      factura: "001-001-000003250",
      lineas: [
        { codigo: "SUNSU-18", producto: "PAQUETE (3) FACIAL REPARACIÓN", subtotal: 97.36, descuento: 55.25, total: 111.96 },
      ],
    }]);
    const base: TicketIn = {
      fecha: "2026-12-21", cosm: "Andrea Robles", cedula: "0101", facial: "",
      pack3: "SUNSU-18 x3 Facial Reparación", pack6: "", extras: "",
      exclFacial: false, exclPaquete: false, exclProducto: false, exclExtras: false,
      productos: [], netoPack: 152.61,
    };
    const r = { gift_card: "SI, 26-189-B, aplica 65.00", orig: {} };
    const cab = { lineas_beta: false, datos: { factura: "001-001-000003250" } };
    const out = aplicarNetosRealesPaquete(base, r, mapa, cab);
    assert.equal(out.netoPack, 152.61);
    assert.equal(out.paquetes?.[0]?.neto, 152.61);
    assert.deepEqual(out.paquetes?.[0]?.motivos, []);
    assert.equal(comisionPaqueteMonto(out.netoPack!, 0.08, CICLO_ABIERTO), 12.21);
    assert.equal(notaPaqueteComision(8, out.netoPack!, out.paquetes?.[0]?.motivos), "8% de $152.61");
  });

  it("TK-SO-2302 (descuento comercial real sin gift card): mantiene $251.58 y comisión $20.13 al 8%", () => {
    const mapa = mapaMigoPaquetesDet([{
      factura: "001-001-000003251",
      lineas: [
        { codigo: "SUNSU-55", producto: "PAQUETE (3) GLAS SKIN + FACIAL ADVANCE", subtotal: 251.58, descuento: 49.72, total: 289.32 },
      ],
    }]);
    const base: TicketIn = {
      fecha: "2026-12-21", cosm: "Andrea Robles", cedula: "0102", facial: "",
      pack3: "SUNSU-55 x3 Glass Skin + Facial Advance", pack6: "", extras: "",
      exclFacial: false, exclPaquete: false, exclProducto: false, exclExtras: false,
      productos: [], netoPack: 301.30,
    };
    const r = { gift_card: "", orig: {} };
    const cab = { lineas_beta: false, datos: { factura: "001-001-000003251" } };
    const out = aplicarNetosRealesPaquete(base, r, mapa, cab);
    assert.equal(out.netoPack, 251.58);
    assert.equal(comisionPaqueteMonto(out.netoPack!, 0.08, CICLO_ABIERTO), 20.13);
  });

  it("TK-SO-2002 (lineas_beta=true con giftNeto ya en línea): no duplica el gift card", () => {
    const mapa = mapaMigoPaquetesDet([{
      factura: "001-001-000003023",
      lineas: [
        { codigo: "SUNSU-27", producto: "PAQUETE (6) FACIAL PORCELANA", subtotal: 233.01, descuento: 55.25, total: 267.96 },
      ],
    }]);
    const base: TicketIn = {
      fecha: "2026-11-26", cosm: "Andrea Robles", cedula: "0103", facial: "",
      pack3: "", pack6: "SUNSU-27 x6 Facial Porcelana", extras: "",
      exclFacial: false, exclPaquete: false, exclProducto: false, exclExtras: false,
      productos: [], netoPack6: 231.74,
      paquetes: [{ tipo: "pack6", texto: "SUNSU-27 x6 Facial Porcelana", neto: 231.74, giftNeto: 56.52, promo: "Gift card 26-160" }],
    };
    const r = { gift_card: "SI, 26-160, aplica 65.00", orig: {} };
    const cab = { lineas_beta: true, datos: { factura: "001-001-000003023" } };
    const out = aplicarNetosRealesPaquete(base, r, mapa, cab);
    assert.equal(out.netoPack6, 288.26);
    assert.equal(out.paquetes?.[0]?.neto, 288.26);
  });

  it("ciclo cerrado (< 2026-11-26): no altera el neto ni la comisión", () => {
    const mapa = mapaMigoPaquetesDet([{
      factura: "001-001-000002972",
      lineas: [
        { codigo: "SUNSU-18", producto: "PAQUETE (3) FACIAL REPARACIÓN", subtotal: 97.36, descuento: 55.25, total: 111.96 },
      ],
    }]);
    const base: TicketIn = {
      fecha: "2026-11-18", cosm: "Andrea Robles", cedula: "0104", facial: "",
      pack3: "SUNSU-18 x3 Facial Reparación", pack6: "", extras: "",
      exclFacial: false, exclPaquete: false, exclProducto: false, exclExtras: false,
      productos: [], netoPack: 152.61,
    };
    const r = { gift_card: "SI, 26-117, aplica 65.00", orig: {} };
    const cab = { lineas_beta: false, datos: { factura: "001-001-000002972" } };
    const out = aplicarNetosRealesPaquete(base, r, mapa, cab);
    assert.equal(out.netoPack, 97.36);
    assert.equal(comisionPaqueteMonto(out.netoPack!, 0.08, CICLO_CERRADO), 7);
  });

  it("no infla si Migo no descontó el paquete, si no hay Migo, o si gift_card es venta (GC, ...)", () => {
    const mapaSinDesc = mapaMigoPaquetesDet([{
      factura: "001-001-000003260",
      lineas: [
        { codigo: "SUNSU-18", producto: "PAQUETE (3) FACIAL REPARACIÓN", subtotal: 152.61, descuento: 0, total: 175.50 },
      ],
    }]);
    const base: TicketIn = {
      fecha: "2026-12-21", cosm: "Andrea Robles", cedula: "0105", facial: "",
      pack3: "SUNSU-18 x3 Facial Reparación", pack6: "", extras: "",
      exclFacial: false, exclPaquete: false, exclProducto: false, exclExtras: false,
      productos: [], netoPack: 152.61,
    };
    // Migo con descuento 0 (el GC se aplicó a otro ítem, no al paquete)
    const outSinDesc = aplicarNetosRealesPaquete(base, { gift_card: "SI, 26-189-B, aplica 65.00", orig: {} }, mapaSinDesc, { datos: { factura: "001-001-000003260" } });
    assert.equal(outSinDesc.netoPack, 152.61);

    // Sin factura Migo aún
    const outSinMigo = aplicarNetosRealesPaquete(base, { gift_card: "SI, 26-189-B, aplica 65.00", orig: {} }, new Map(), {});
    assert.equal(outSinMigo.netoPack, 152.61);

    // Venta de gift card (GC, 26-228) con descuento comercial real
    const mapaDesc = mapaMigoPaquetesDet([{
      factura: "001-001-000003236",
      lineas: [
        { codigo: "SUNSU-18", producto: "PAQUETE (3) FACIAL REPARACIÓN", subtotal: 137.35, descuento: 15.26, total: 157.95 },
      ],
    }]);
    const outVentaGc = aplicarNetosRealesPaquete(base, { gift_card: "GC, 26-228", orig: {} }, mapaDesc, { datos: { factura: "001-001-000003236" } });
    assert.equal(outVentaGc.netoPack, 137.35);
  });

  it("con 2 paquetes en un mismo ticket y 1 gift card de $65, no duplica el cupo del gift card", () => {
    const mapa = mapaMigoPaquetesDet([{
      factura: "001-001-000003299",
      lineas: [
        { codigo: "SUNSU-18", producto: "PAQUETE (3) FACIAL REPARACIÓN", subtotal: 97.36, descuento: 55.25, total: 111.96 },
        { codigo: "SUNSU-27", producto: "PAQUETE (6) FACIAL PORCELANA", subtotal: 259.43, descuento: 28.83, total: 298.34 },
      ],
    }]);
    const base: TicketIn = {
      fecha: "2026-12-21", cosm: "Andrea Robles", cedula: "0106", facial: "",
      pack3: "SUNSU-18 x3 Facial Reparación", pack6: "SUNSU-27 x6 Facial Porcelana", extras: "",
      exclFacial: false, exclPaquete: false, exclProducto: false, exclExtras: false,
      productos: [], netoPack: 152.61, netoPack6: 288.26,
    };
    const out = aplicarNetosRealesPaquete(base, { gift_card: "SI, 26-189-B, aplica 65.00", orig: {} }, mapa, { datos: { factura: "001-001-000003299" } });
    assert.equal(out.netoPack, 152.61); // recuperó el gift card completo ($55.25)
    assert.equal(out.netoPack6, 259.43); // el segundo paquete conserva su descuento comercial ($28.83)
  });
});
