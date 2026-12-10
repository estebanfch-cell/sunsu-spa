// Emilia 04/12 y 10/12: el total de la tarjeta de la lista = el del ticket abierto, en todos los casos
// (cortesía, venta de gift card con caja de $3, gift card como pago, canje, consumo interno, pago directo,
// diferencia por mejora de paquete y ticket con factura Migo). Los tests comparan la lista (totalValorTicket,
// como tickets_lista_api) contra el detalle (lineasDe + calcularTicket, como vistaTicket) con los MISMOS datos.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import type { Row } from "./domain.ts";
import { enriquecerItemsLista, totalValorTicket } from "./ticket_lista_card.ts";
import { MemoryDb } from "./db.ts";
import { canjeFacial, esPagoDirecto, lineasDe } from "./tickets_beta_api.ts";
import { calcularTicket } from "./ticket_beta.ts";

const CAT: Row[] = [
  { sku: "SUNSU-02", producto_servicio: "FACIAL REPARACIÓN", total_con_iva: 65, pvp: 65, nombre: "FACIAL REPARACIÓN" },
  { sku: "SUNSU-15", producto_servicio: "AMPOLLA ESPECIAL", total_con_iva: 15, pvp: 15, nombre: "AMPOLLA ESPECIAL" },
  { sku: "SUNSU-31", producto_servicio: "PDRN SERUM", total_con_iva: 15, pvp: 15, nombre: "PDRN SERUM" },
  { sku: "SUNSU-40", producto_servicio: "FACIAL RESET 3x1", total_con_iva: 95, pvp: 95, nombre: "FACIAL RESET 3x1" },
];
const MAP = new Map<string, Row>(CAT.map((c) => [String(c.sku).replace("SUNSU-", ""), c]));

type Caso = { r: Row; cab?: Row; facturas?: Row[]; lineasBeta?: Row[] };
function ctxDe(c: Caso): any {
  const T: Record<string, Row[]> = { beta_migo_facturas_vivo: c.facturas || [], beta_migo_lineas: [], beta_ticket_lineas: c.lineasBeta || [] };
  return { db: { all: async (t: string) => T[t] || [] }, now: new Date() };
}
async function lista(c: Caso): Promise<number> {
  if (esPagoDirecto(c.r, { datos: (c.cab?.datos as Row) || {} })) return 0;
  const v = totalValorTicket(c.r, { cab: c.cab, map: MAP, canje: canjeFacial(c.r), facturas: c.facturas });
  return v > 0 ? v : Number(c.r.estimado) || 0;
}
async function detalle(c: Caso): Promise<number> {
  const L = await lineasDe(ctxDe(c), c.r, c.cab, CAT);
  const calc = calcularTicket(L, { tipo: null, valor: 0 }, null);
  return esPagoDirecto(c.r) ? 0 : calc.total;
}
async function igual(c: Caso, esperado: number) {
  const a = await lista(c), b = await detalle(c);
  assert.equal(Math.round(b * 100) / 100, esperado, "detalle");
  assert.equal(Math.round(a * 100) / 100, esperado, "lista");
}

describe("Lista = detalle", () => {
  it("TK-SO-2103: ampolla de cortesía en $0 → $65, no $80", async () => {
    await igual({ r: { estimado: "65", facial_hecho: "SUNSU-02 Facial Reparación", servicios_adicionales: "SUNSU-15 Ampolla Especial · Purificación [CORTESIA: Cumpleaños]", paquete: "", orig: { beta: true } } }, 65);
  });
  it("TK-SO-2163 (10/12): venta de gift card PREMIUM con caja de $3 → $68, no $3", async () => {
    await igual({ r: { estimado: "68", venta_gift: "SI, 26-198, PREMIUM. De: Andrea y Ana Paula. Para: Mamita", orig: { beta: true, "INV-123": 1 } } }, 68);
  });
  it("TK-SO-2157: gift card de $148 con caja → $148", async () => {
    await igual({ r: { estimado: "148", venta_gift: "SI, 26-197, 1 Peeling Marino. De: Álvaro. Para: Andy.", orig: { beta: true, "INV-123": 1 } } }, 148);
  });
  it("gift card + otra compra en el mismo ticket: gift = lo cobrado que no explican las otras líneas", async () => {
    await igual({ r: { estimado: "80", facial_hecho: "SUNSU-02 Facial Reparación", venta_gift: "SI, 26-199, PREMIUM", orig: { beta: true, "INV-123": 1 } } }, 80);
  });
  it("canje de paquete en $0", async () => {
    await igual({ r: { estimado: "0", facial_hecho: "SUNSU-02 Facial Reparación", paquete: "SI, 2/3", orig: {} } }, 0);
  });
  it("canje de paquete + extra cobrado: sólo el extra", async () => {
    await igual({ r: { estimado: "15", facial_hecho: "SUNSU-02 Facial Reparación", servicios_adicionales: "SUNSU-31 PDRN Serum", paquete: "SI, 2/3", orig: {} } }, 15);
  });
  it("consumo interno (Sunsu Spa): $0", async () => {
    await igual({ r: { estimado: "0", nombre: "Sunsu", apellido: "Spa", servicios_adicionales: "SUNSU-31 PDRN Serum", orig: {} } }, 0);
  });
  it("pago directo EGB: $0 en lista y dentro", async () => {
    await igual({ r: { estimado: "80", facial_hecho: "SUNSU-02 Facial Reparación", servicios_adicionales: "SUNSU-31 PDRN Serum", notas_generales: "Pago directo EGB", orig: {} } }, 0);
  });
  it("gift card usada como pago con factura Migo que cuadra (TK-SO-2127): lista = líneas de la factura", async () => {
    const facturas: Row[] = [{ factura: "001-001-000003110", fecha: "2026-12-08", cliente: "Roxana Zambrano", total: 15, lineas: [{ codigo: "SUNSU-31", producto: "PDRN SERUM", cantidad: 1, subtotal: 13.04, iva: 1.96, total: 15 }] }];
    const r: Row = { estimado: "15", nombre: "Roxana", apellido: "Zambrano", timestamp: "2026-12-08 11:59:40+00", facial_hecho: "SUNSU-02 Facial Reparación", servicios_adicionales: "SUNSU-31 PDRN Serum", gift_card: "SI, 26-115, aplica 65.00", fac_7: "3110", orig: {} };
    await igual({ r, facturas }, 15);
  });
  it("diferencia por mejora de paquete (líneas beta): lista = suma de las líneas guardadas", () => {
    const cab: Row = { clave: "TK-SO-9001", lineas_beta: true, total: 40.25 };
    assert.equal(totalValorTicket({ estimado: "40.25" }, { cab, map: MAP, canje: false }), 40.25);
  });
});

describe("La tarjeta que ve recepción (enriquecerItemsLista) = detalle", () => {
  const tarjeta = async (r: Row, facturas?: Row[]) => {
    const db = new MemoryDb({ beta_ticket_lineas: [], erp_productos: [], beta_clientes: [] });
    const items: Row[] = [{ so_num: r.so_num }];
    await enriquecerItemsLista(db, [r], items, new Map(), { map: MAP, canje: canjeFacial, facturas });
    return Number(items[0].total);
  };
  it("TK-SO-2163: la tarjeta dice $68, no $3", async () => {
    const r: Row = { id: 1, so_num: "TK-SO-2163", estimado: "68", venta_gift: "SI, 26-198, PREMIUM. De: Andrea. Para: Mamita", orig: { beta: true, "INV-123": 1 } };
    assert.equal(await tarjeta(r), 68);
  });
  it("TK-SO-2103: la tarjeta dice $65, no $80", async () => {
    const r: Row = { id: 2, so_num: "TK-SO-2103", estimado: "65", facial_hecho: "SUNSU-02 Facial Reparación", servicios_adicionales: "SUNSU-15 Ampolla Especial [CORTESIA: Cumpleaños]", orig: {} };
    assert.equal(await tarjeta(r), 65);
  });
  it("con factura Migo que cuadra, la tarjeta usa la factura (como el detalle)", async () => {
    const facturas: Row[] = [{ factura: "001-001-000003110", fecha: "2026-12-08", cliente: "Roxana Zambrano", total: 15, lineas: [{ codigo: "SUNSU-31", producto: "PDRN SERUM", cantidad: 1, subtotal: 13.04, iva: 1.96, total: 15 }] }];
    const r: Row = { id: 3, so_num: "TK-SO-2127", estimado: "15", nombre: "Roxana", apellido: "Zambrano", timestamp: "2026-12-08 11:59:40+00", facial_hecho: "SUNSU-02 Facial Reparación", servicios_adicionales: "SUNSU-31 PDRN Serum", gift_card: "SI, 26-115, aplica 65.00", fac_7: "3110", orig: {} };
    assert.equal(await tarjeta(r, facturas), 15);
  });
});

describe("Los demás cálculos usan el mismo total", () => {
  it("voucher OCR / Asociar factura / lista llaman a totalValorTicket y la lista le pasa las facturas", () => {
    const lista = readFileSync(new URL("tickets_lista_api.ts", import.meta.url), "utf8");
    const ocr = readFileSync(new URL("voucher_ocr_api.ts", import.meta.url), "utf8");
    const lig = readFileSync(new URL("tk_ligar_factura_api.ts", import.meta.url), "utf8");
    assert.match(lista, /totalValorTicket\(r, \{[^}]*facturas: facturasVivo/);
    assert.equal((ocr.match(/totalValorTicket\(.*facturas:/g) || []).length, 3);
    assert.match(lig, /totalValorTicket\(t, \{ cab, map: cat/);
  });
});
