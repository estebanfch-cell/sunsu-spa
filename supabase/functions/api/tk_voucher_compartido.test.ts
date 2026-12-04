// Emilia 04/12 (TK-SO-2093/2094): mismo voucher en dos tickets de la misma factura → se suma el grupo.
import { assert, assertEquals } from "jsr:@std/assert@1";
import { clavesMismoVoucher, cruzarVoucherConTicket } from "./voucher_ocr.ts";

const ocr = { estado: "ok", tipo: "transferencia", monto: 388.49, referencia: "26727006", fecha: "2026-12-04" } as const;
const vivos = (d: Record<string, unknown>) => (Array.isArray(d.comprobantes) ? d.comprobantes : []) as Record<string, unknown>[];

Deno.test("detecta otro ticket con el mismo voucher (ref + monto, ±3 días)", () => {
  const cabs = [
    { clave: "TK-SO-2093", datos: { comprobantes: [{ ocr }] } },
    { clave: "TK-SO-2094", datos: { comprobantes: [{ ocr: { ...ocr, fecha: "2026-12-05" } }] } },
    { clave: "TK-SO-1", datos: { comprobantes: [{ ocr: { ...ocr, monto: 10 } }] } },
    { clave: "TK-SO-2", datos: { comprobantes: [{ ocr: { ...ocr, fecha: "2026-11-20" } }] } },
  ];
  assertEquals(clavesMismoVoucher(cabs, "TK-SO-2093", { ocr }, vivos), ["TK-SO-2094"]);
});

Deno.test("suma de tickets = voucher = factura → cuadra en ambos con 'Voucher compartido con'", () => {
  const a = cruzarVoucherConTicket(ocr, { totalTicket: 68, totalFacturaMigo: 388.49, hermanosTotal: 320.49, hermanos: ["TK-SO-2094"], compartidoCon: ["TK-SO-2094"] });
  assertEquals(a.estado, "cuadra");
  assert(a.mensaje.startsWith("Voucher compartido con TK-SO-2094"));
  const b = cruzarVoucherConTicket(ocr, { totalTicket: 320.49, hermanosTotal: 68, hermanos: ["TK-SO-2093"], compartidoCon: ["TK-SO-2093"] });
  assertEquals(b.estado, "cuadra");
});

Deno.test("grupo no cuadra → descuadre contra la SUMA (no contra cada ticket)", () => {
  const a = cruzarVoucherConTicket(ocr, { totalTicket: 305.49, totalFacturaMigo: 388.49, hermanosTotal: 68, hermanos: ["TK-SO-2093"], compartidoCon: ["TK-SO-2093"] });
  assertEquals(a.estado, "descuadre");
  assertEquals(a.diff_ticket, 15);
  assert(a.mensaje.includes("tickets $373.49"), a.mensaje);
});

Deno.test("sin voucher compartido sigue igual (pago parcial)", () => {
  const a = cruzarVoucherConTicket({ ...ocr, monto: 100 }, { totalTicket: 300 });
  assertEquals(a.estado, "parcial");
});
