// Emilia 04/12: el total de la tarjeta de la lista = total del ticket abierto, en todos los casos.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Row } from "./domain.ts";
import { lineasSinteticas, totalValorTicket } from "./ticket_lista_card.ts";

const map = new Map<string, Row>([
  ["02", { sku: "SUNSU-02", total_con_iva: 65, producto_servicio: "FACIAL REPARACIÓN" }],
  ["15", { sku: "SUNSU-15", total_con_iva: 15, producto_servicio: "AMPOLLA ESPECIAL" }],
  ["31", { sku: "SUNSU-31", total_con_iva: 15, producto_servicio: "PDRN SERUM" }],
]);

describe("Lista = detalle (cortesías, gift cards, canjes, consumo interno)", () => {
  it("TK-SO-2103: ampolla de cortesía va en $0 → $65, no $80", () => {
    const r: Row = { estimado: "65", facial_hecho: "SUNSU-02 Facial Reparación", servicios_adicionales: "SUNSU-15 Ampolla Especial · Purificación [CORTESIA: Cumpleaños]", paquete: "", orig: { beta: true } };
    assert.equal(totalValorTicket(r, { map, canje: false }), 65);
    const amp = lineasSinteticas(r, map, false).find((l) => l.tipo === "extra")!;
    assert.equal(amp.total_linea, 0);
    assert.equal(amp.cortesia, true);
  });
  it("venta de gift card: vale lo cobrado ($68), no $0 ni $3 de la caja", () => {
    const r: Row = { estimado: "68", venta_gift: "SI, 26-192, PREMIUM. De: Faby. Para: Pame.", orig: {} };
    assert.equal(totalValorTicket(r, { map, canje: false }), 68);
  });
  it("gift card aplicada como pago: facial + extra a precio de lista (igual que el detalle)", () => {
    const r: Row = { estimado: "15", facial_hecho: "SUNSU-02 Facial Reparación", servicios_adicionales: "SUNSU-31 PDRN Serum", gift_card: "SI, 26-167, aplica 65.00", orig: {} };
    assert.equal(totalValorTicket(r, { map, canje: false }), 80);
  });
  it("canje de paquete en $0: todo en $0", () => {
    const r: Row = { estimado: "0", facial_hecho: "SUNSU-02 Facial Reparación", servicios_adicionales: "SUNSU-15 Ampolla", paquete: "SI, 2/3", orig: {} };
    assert.equal(totalValorTicket(r, { map, canje: true }), 0);
  });
  it("consumo interno Sunsu Spa: todo en $0", () => {
    const r: Row = { estimado: "0", nombre: "Sunsu", apellido: "Spa", servicios_adicionales: "SUNSU-31 PDRN Serum", orig: {} };
    assert.equal(totalValorTicket(r, { map, canje: false }), 0);
  });
});
