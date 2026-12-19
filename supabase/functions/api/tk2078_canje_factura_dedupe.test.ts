// TK-SO-2078 (Emilia 2026-12-19): al asociar la factura Migo, un facial cobrado del mismo SKU
// no puede quedar junto a la línea de canje $0. El canje parcial (diferencia por mejora) sí conserva el $0.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MemoryDb } from "./db.ts";
import { handle } from "./handlers.ts";
import "./migo_cuadre_api.ts";
import { canjeDuplicadoPorFactura } from "./canje_linea.ts";
import { lineasDeFacturaATicket } from "./migo_cuadre_api.ts";
import type { Row } from "./domain.ts";
import type { Ctx } from "./lib.ts";

const CLAVE = "TK-SO-2078";
const FAC = "001-001-000003070";
const CANJE = "SUNSU-52 Facial de Ginseng · Canje paquete PQ-0063 · sesión 1/3";

function semilla() {
  const db = new MemoryDb();
  db.tables.set("sesiones", [{ token: "adm", uid: "emi", rol: "admin", name: "Emilia", exp: "2099-01-01T00:00:00.000Z" }]);
  db.tables.set("usuarios", [
    { id: "emi", nombre: "Emilia", short: "Emilia", rol: "admin" },
    { id: "andrea", nombre: "Andrea Robles", short: "Andrea", rol: "cosmetologa" },
  ]);
  db.tables.set("cosmetologas", [
    { id: "andrea", nombre: "Andrea Robles", patron: "andrea%", es_cosmetologa: true, activa: true, comision_faciales: true },
  ]);
  db.tables.set("catalogo", [
    { sku: "SUNSU-52", producto_servicio: "Facial de Ginseng", tipo: "FACIAL", total_con_iva: 65, subtotal: 56.52, activo: true },
  ]);
  db.tables.set("tickets", [{
    id: 2078, so_num: CLAVE, timestamp: "2026-12-10T16:00:00Z", nombre: "Clienta", apellido: "Ginseng",
    id_3: "1700002078", estimado: 65, paquete: "SI, 1/3", facial_hecho: "SUNSU-52 Facial de Ginseng",
    atendido_por: "Andrea Robles", orig: {},
  }]);
  db.tables.set("paquetes", [{
    id: 63, sheet_row: 63, beta_codigo: "PQ-0063", dia: 1, mes: 12, ano: 2026,
    cedula: "1700002078", nombres: "Clienta", apellidos: "Ginseng",
    sku: "SUNSU-53", paquete: "SUNSU-53 x3 Facial de Ginseng", total: 3,
    usos: [{ slot: 1, usado: true, fecha: "2026-12-10" }],
    orig: {},
  }]);
  db.tables.set("beta_tickets", [{ clave: CLAVE, lineas_beta: true, datos: {}, historial: [] }]);
  db.tables.set("beta_ticket_lineas", [{
    id: "l0", ticket_clave: CLAVE, orden: 1, tipo: "facial", sku: "52", nombre: CANJE,
    cantidad: 1, precio_unit: 0, total_linea: 0, comision: 3,
  }]);
  db.tables.set("beta_migo_facturas_vivo", [{
    factura: FAC, fecha: "2026-12-10", cliente: "Clienta Ginseng", total: 65, forma: "tarjeta",
    lineas: [{ sku: "SUNSU-52", codigo: "SUNSU-52", producto: "SUNSU-52 FACIAL DE GINSENG", cantidad: 1, precio_unit: 56.52, total: 65 }],
  }]);
  for (const t of ["beta_migo_borradores", "beta_sku_alias", "erp_productos", "log_acciones", "beta_paquete_ajustes", "config_comisiones"]) {
    if (!db.tables.has(t)) db.tables.set(t, []);
  }
  const ctx = { db, now: new Date("2026-12-10T18:00:00Z"), env: {}, fetchImpl: fetch, legacyLogin: async () => ({}), token: "adm" } as unknown as Ctx;
  const h = (a: string, p: Row = {}) => handle(a, { token: "adm", ...p }, ctx as never) as Promise<Row>;
  return { db, ctx, h };
}

describe("TK-SO-2078 · factura Migo no duplica el facial de canje", () => {
  it("canjeDuplicadoPorFactura: el mismo SKU cobrado pisa el $0; la diferencia parcial no", () => {
    const canje = { tipo: "facial", sku: "52", nombre: CANJE, precio_unit: 0, total_linea: 0 };
    assert.equal(canjeDuplicadoPorFactura(canje, [{ tipo: "facial", sku: "52", total_linea: 65 }]), true);
    assert.equal(canjeDuplicadoPorFactura(canje, [{ tipo: "servicio", sku: "52", nombre: "Diferencia por mejora de paquete", total_linea: 30 }]), false);
    assert.equal(canjeDuplicadoPorFactura(canje, [{ tipo: "facial", sku: "40", total_linea: 65 }]), false);
  });

  it("ticket con canje $0 SKU 52 + factura Migo SKU 52 a $65 deja una sola línea facial y comisión $3", async () => {
    const { db, ctx, h } = semilla();
    const tk = (db.tables.get("tickets") as Row[])[0];
    const r = await lineasDeFacturaATicket(ctx, "test", FAC, { ...tk, clave: CLAVE });
    assert.equal(r.ok, true, JSON.stringify(r));
    const L = ((db.tables.get("beta_ticket_lineas") || []) as Row[]).filter((l) => l.ticket_clave === CLAVE);
    const faciales = L.filter((l) => String(l.tipo) === "facial" && (String(l.sku) === "52" || String(l.sku) === "SUNSU-52" || /ginseng/i.test(String(l.nombre))));
    assert.equal(faciales.length, 1, JSON.stringify(L));
    assert.equal(L.filter((l) => /Canje paquete/i.test(String(l.nombre))).length, 0);
    assert.equal(Number(faciales[0].total_linea ?? faciales[0].precio_unit), 65);
    assert.doesNotMatch(String(faciales[0].nombre), /Canje paquete/);

    const tabla = await h("getComisionesTabla", { desde: "2026-11-26", hasta: "2026-11-26", persona: "Andrea Robles" });
    assert.equal(tabla.ok, true, JSON.stringify(tabla.error || tabla));
    const fac = (tabla.filas as Row[]).find((f) => f.concepto === "Faciales");
    assert.equal(Number(fac?.total), 3);
    const det = ((tabla.detalle as Row).facialesDet || []) as Row[];
    assert.equal(det.reduce((a, l) => a + Number(l.qty), 0), 1);
  });
});
