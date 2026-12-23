// DEV-149: cuadre de vouchers de raíz (facturas compartidas en la lista, propina, foto repetida, diferencias revisadas, paquetes).
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cruzarTicketVouchers, parsearRespuestaOcr, sumaVouchersTicket, montoAtribuibleDe, PROMPT_OCR } from "./voucher_ocr.ts";
import { alertaCanje } from "./canje_linea.ts";
import { normNombrePaquete } from "./tickets_lista_api.ts";

const comp = (monto: number, referencia: string, extra: Record<string, unknown> = {}) => ({ url: "archivo:" + referencia + monto, ocr: { estado: "ok", tipo: "voucher_tarjeta", monto, referencia, ...extra } });

describe("DEV-149 vouchers", () => {
  it("propina: el voucher de $25 con $10 de propina cuenta $15", () => {
    const c = comp(25, "002613", { propina: 10 });
    assert.equal(montoAtribuibleDe(c), 15);
    const r = cruzarTicketVouchers([c], { totalTicket: 15, totalFacturaMigo: 15, facturaMigo: "001-001-000003164" });
    assert.equal(r.estado, "cuadra");
  });
  it("foto repetida: misma autorización + monto con Ref distinta suma una sola vez", () => {
    const a = comp(190.5, "001171", { autorizacion: "404001" });
    const b = comp(190.5, "001193", { autorizacion: "404001" });
    assert.equal(sumaVouchersTicket([a, b]).suma, 190.5);
    const c = comp(65, "001123", { autorizacion: "111111" });
    assert.equal(sumaVouchersTicket([a, b, c]).suma, 255.5);
  });
  it("factura compartida: el voucher de $210 cuadra con los dos tickets ($65 + $145)", () => {
    const v = [comp(210, "001078")];
    assert.equal(cruzarTicketVouchers(v, { totalTicket: 65, totalFacturaMigo: 210, facturaMigo: "001-001-000003109" }).estado, "descuadre");
    assert.equal(cruzarTicketVouchers(v, { totalTicket: 65, totalFacturaMigo: 210, facturaMigo: "001-001-000003109", hermanosTotal: 145, hermanos: ["TK-SO-2112"] }).estado, "cuadra");
  });
  it("OCR: lee propina y autorización, y el prompt pide ignorar la factura de debajo", () => {
    const o = parsearRespuestaOcr('{"tipo":"voucher_tarjeta","monto":25,"propina":10,"autorizacion":"857690","referencia":"002613","confianza":"alta"}');
    assert.equal(o.propina, 10); assert.equal(o.autorizacion, "857690");
    assert.match(PROMPT_OCR, /primer plano/);
  });
});

describe("DEV-149 paquetes", () => {
  it("Godínez y Godines son la misma clienta", () => {
    assert.equal(normNombrePaquete("Elizabeth Godínez"), normNombrePaquete("Elizabeth  Godines"));
  });
  it("TK-SO-2078: el ticket que vende el paquete no exige canje si la sesión 1 se usó otro día", () => {
    const t = { so_num: "TK-SO-2078", beta_num: "TK-20261202-1723", timestamp: "2026-12-02T19:29:00Z", paquete: "SI, 1/3" };
    const p = { codigo: "PQ-0063", fechaCompra: "2026-12-02", ticketOrigen: "TK-20261202-1723", total: 3, usos: [{ slot: 1, usado: true, fecha: "2026-12-07" }] };
    const lineas = [{ tipo: "facial", sku: "52", nombre: "FACIAL DE GINSENG", precio_unit: 65, total_linea: 65 }];
    assert.deepEqual(alertaCanje(t, lineas, [p]), []);
    // Si la sesión sí se usó ese día, sigue avisando cuando falta la línea de canje.
    const p2 = { ...p, usos: [{ slot: 1, usado: true, fecha: "2026-12-02" }] };
    assert.equal(alertaCanje(t, lineas, [p2]).length, 1);
  });
});
