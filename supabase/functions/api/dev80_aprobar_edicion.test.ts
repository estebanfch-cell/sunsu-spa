// DEV-80 (Emilia 07/12/2026): «Aprobar y aplicar» de la propuesta de edición del TK-SO-2106 respondía
// «Nada que cambiar» y no quitaba las 2 cremas. El detalle inline manda siempre datos: { justificacion_descuento }
// (aunque esté vacío) y guardarDatos, que solo conoce los campos de la cabecera, abortaba antes de las líneas.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { MemoryDb } from "./db.ts";
import { handle } from "./handlers.ts";
import "./tickets_beta_api.ts";
import "./ticket_edicion_api.ts";
import "./inline_api.ts";
import "./aprobaciones_api.ts";
import "./tickets_lista_api.ts";
import { skuCode, type Row } from "./domain.ts";

const CED = "1720859378";

function semilla(extra: Record<string, Row[]> = {}) {
  const db = new MemoryDb({
    sesiones: [
      { token: "dan", uid: "u-daniela", rol: "cosmetologa", name: "Daniela Mora", exp: "2099-01-01T00:00:00.000Z" },
      { token: "eve", uid: "u-evelyn", rol: "cosmetologa", name: "Evelyn Anabel Toapanta Quishpe", exp: "2099-01-01T00:00:00.000Z" },
      { token: "emi", uid: "u-emi", rol: "admin", name: "EFCH", exp: "2099-01-01T00:00:00.000Z" },
    ],
    usuarios: [
      { id: "u-daniela", nombre: "Daniela Mora", short: "Daniela", rol: "cosmetologa", bloqueado: false },
      { id: "u-evelyn", nombre: "Evelyn Anabel Toapanta Quishpe", short: "Evelyn", rol: "cosmetologa", bloqueado: false },
      { id: "u-emi", nombre: "EFCH", short: "EFCH", rol: "admin", bloqueado: false },
    ],
    cosmetologas: [{ id: "daniela", nombre: "Daniela Mora", patron: "daniela%", es_cosmetologa: true, activa: true, comision_faciales: true }],
    catalogo: [
      { sku: "SUNSU-02", producto_servicio: "Facial Reparación", tipo: "FACIAL", total_con_iva: 65, subtotal: 56.52, activo: true, orig: {} },
      { sku: "SUNSU-37", producto_servicio: "DEPILACIÓN CON HILO CEJAS Y BIGOTE", tipo: "EXTRA", total_con_iva: 15, subtotal: 13.04, activo: true, orig: {} },
      { sku: "SUNSU-15", producto_servicio: "Ampolla Especial", tipo: "EXTRA", total_con_iva: 15, subtotal: 13.04, activo: true, orig: {} },
      { sku: "SUNSU-29", producto_servicio: "PAQUETE (3) FACIALES MIXTOS", tipo: "PAQUETE", total_con_iva: 184.49, subtotal: 160.43, activo: true, orig: {} },
      { sku: "SUNSU-VK-012", producto_servicio: "DR. ALTHEA 345 Relief Cream", tipo: "PRODUCTO", total_con_iva: 45, subtotal: 39.13, activo: true, orig: {} },
      { sku: "SUNSU-AS-009", producto_servicio: "AC CLEAR Clensing foam - eyenlip", tipo: "PRODUCTO", total_con_iva: 28.17, subtotal: 24.5, activo: true, orig: {} },
    ],
    tickets: [{
      id: 2106, sheet_row: 2106, so_num: "TK-SO-2106", beta_num: "TK-20261205-1751", timestamp: "2026-12-05T15:23:34Z",
      atendido_por: "Daniela Mora", nombre: "Jazmin", apellido: "Jurado Benavides", id_3: CED,
      facial_hecho: "SUNSU-02 Facial Reparación", servicios_adicionales: "SUNSU-15 Ampolla Especial | SUNSU-37 Depilación con Hilo Cejas y Bigote",
      estimado: 214.49, paquete: "SI, 1/3", fac: true, fac_7: "3104", orig: {},
    }],
    beta_tickets: [{ id: 1, ticket_id: 2106, clave: "TK-SO-2106", lineas_beta: true, datos: { factura: "001-001-000003104" }, subtotal: 250.15, iva: 37.52, total: 287.67 }],
    beta_ticket_lineas: [
      { id: "l1", ticket_id: 2106, ticket_clave: "TK-SO-2106", tipo: "facial", sku: "02", nombre: "SUNSU-02 Facial Reparación · Canje paquete PQ-0068 · sesión 1/3", cantidad: 1, precio_unit: 0, total_linea: 0, orden: 1 },
      { id: "l2", ticket_id: 2106, ticket_clave: "TK-SO-2106", tipo: "extra", sku: "37", nombre: "DEPILACIÓN CON HILO CEJAS Y BIGOTE", cantidad: 1, precio_unit: 15, total_linea: 15, orden: 2 },
      { id: "l3", ticket_id: 2106, ticket_clave: "TK-SO-2106", tipo: "extra", sku: "15", nombre: "Ampolla Especial", cantidad: 1, precio_unit: 15, total_linea: 15, orden: 3 },
      { id: "l4", ticket_id: 2106, ticket_clave: "TK-SO-2106", tipo: "paquete", sku: "29", nombre: "PAQUETE (3) FACIALES MIXTOS", cantidad: 1, precio_unit: 184.49, total_linea: 184.5, orden: 4 },
      { id: "l5", ticket_id: 2106, ticket_clave: "TK-SO-2106", tipo: "producto", sku: "VK-012", nombre: "DR. ALTHEA 345 Relief Cream", cantidad: 1, precio_unit: 45, total_linea: 45, orden: 5 },
      { id: "l6", ticket_id: 2106, ticket_clave: "TK-SO-2106", tipo: "producto", sku: "AS-009", nombre: "AC CLEAR Clensing foam - eyenlip", cantidad: 1, precio_unit: 28.17, total_linea: 28.17, orden: 6 },
    ],
    paquetes: [], erp_bodegas: [], erp_stock: [], erp_movimientos: [], app_modulos: [], cabina_inventario: [],
    inventario_base: [], promos: [], solicitudes_cambio: [], clientas_registro: [],
    beta_stock_movimientos: [], beta_ticket_snaps: [], beta_cuadre_link: [], beta_pagos: [], beta_ticket_flags: [],
    beta_migo_facturas_vivo: [], beta_sku_alias: [], log_acciones: [], beta_notificaciones: [], beta_clientes: [],
    erp_productos: [
      { id: "p-vk", sku: "VK-012", nombre: "DR. ALTHEA 345 Relief Cream", clase: "producto", uso: "venta", activo: true },
      { id: "p-as", sku: "AS-009", nombre: "AC CLEAR Clensing foam - eyenlip", clase: "producto", uso: "venta", activo: true },
    ],
    app_archivos: [],
    ...extra,
  });
  const c = { db, now: new Date("2026-12-08T01:30:00Z"), env: {} as Record<string, string | undefined>, fetchImpl: fetch, legacyLogin: async () => ({ ok: false }) };
  const h = (a: string, tok: string, p: Row = {}) => handle(a, { token: tok, ...p }, { ...c, token: tok } as never) as Promise<Row>;
  return { db, h };
}
const lineasDe = (db: MemoryDb) => (db.tables.get("beta_ticket_lineas") || []).filter((l) => l.ticket_clave === "TK-SO-2106");
const skus = (db: MemoryDb) => lineasDe(db).map((l) => skuCode(String(l.sku))).sort();
const sols = (db: MemoryDb) => db.tables.get("solicitudes_cambio") || [];

// Payload EXACTO que mandó el detalle inline (Daniela, 05/12/2026): quita VK-012 y AS-009.
const quedan = [
  { sku: "02", tipo: "facial", promo: "", nombre: "SUNSU-02 Facial Reparación · Canje paquete PQ-0068 · sesión 1/3", cantidad: 1, estimado: false, precio_unit: 0, descuento_tipo: "", descuento_valor: 0, excluir_comision: false },
  { sku: "37", tipo: "extra", promo: "", nombre: "DEPILACIÓN CON HILO CEJAS Y BIGOTE", cantidad: 1, estimado: false, precio_unit: 15, descuento_tipo: "", descuento_valor: 0, excluir_comision: false },
  { sku: "15", tipo: "extra", promo: "", nombre: "Ampolla Especial", cantidad: 1, estimado: false, precio_unit: 15, descuento_tipo: "", descuento_valor: 0, excluir_comision: false },
  { sku: "29", tipo: "paquete", promo: "", nombre: "PAQUETE (3) FACIALES MIXTOS", cantidad: 1, estimado: false, precio_unit: 184.49, descuento_tipo: "", descuento_valor: 0, excluir_comision: false },
];
const propuestaInline = {
  lineas: quedan,
  descuento: { tipo: "", valor: 0 },
  promo: "",
  excluir_cosmetologa: false,
  excluir_nota: "",
  justificacion_descuento: "",
  datos: { justificacion_descuento: "" },
};

describe("DEV-80 «Aprobar y aplicar» con propuesta inline que trae datos.justificacion_descuento", () => {
  it("TK-SO-2106: aprobar quita las 2 cremas y recalcula el total (287.66 → 214.49)", async () => {
    const { db, h } = semilla();
    const r = await h("solicitud_crear", "dan", { tabla: "ticket_detalle", fila: "TK-SO-2106", tipo: "cambio", motivo: "Se colocó por error productos que no eran de la señora sino de su hijo", propuestos: propuestaInline });
    assert.equal(r.ok, true, String(r.error));
    const apr = await h("solicitud_resolver", "emi", { id: r.id, aprobar: true });
    assert.equal(apr.error, undefined, "antes: «Nada que cambiar»");
    assert.equal(apr.ok, true);
    assert.equal(apr.estado, "aprobado");
    assert.deepEqual(skus(db), ["02", "15", "29", "37"]);
    const v = await h("tk_get", "emi", { clave: "TK-SO-2106" });
    assert.equal(Number((v.totales as Row).total), 214.49);
    assert.equal(sols(db)[0].estado, "aprobado");
  });

  it("la propuesta no toca el ticket hasta que se aprueba", async () => {
    const { db, h } = semilla();
    await h("solicitud_crear", "dan", { tabla: "ticket_detalle", fila: "TK-SO-2106", tipo: "cambio", motivo: "productos del hijo", propuestos: propuestaInline });
    assert.equal(lineasDe(db).length, 6);
  });

  it("propuesta inline que agrega/modifica líneas (no solo quita) también se aplica", async () => {
    const { db, h } = semilla();
    const prop = { ...propuestaInline, lineas: [...quedan, { sku: "VK-012", tipo: "producto", nombre: "DR. ALTHEA 345 Relief Cream", cantidad: 2, precio_unit: 45 }] };
    const r = await h("solicitud_crear", "dan", { tabla: "ticket_detalle", fila: "TK-SO-2106", tipo: "cambio", motivo: "eran dos cremas", propuestos: prop });
    const apr = await h("solicitud_resolver", "emi", { id: r.id, aprobar: true });
    assert.equal(apr.error, undefined);
    const vk = lineasDe(db).find((l) => skuCode(String(l.sku)) === "VK-012");
    assert.equal(Number(vk?.cantidad), 2);
    assert.ok(!lineasDe(db).some((l) => skuCode(String(l.sku)) === "AS-009"));
  });

  it("tras aprobar, el personal sigue sin poder editar directo (lockdown)", async () => {
    const { h } = semilla();
    const r = await h("solicitud_crear", "dan", { tabla: "ticket_detalle", fila: "TK-SO-2106", tipo: "cambio", motivo: "productos del hijo", propuestos: propuestaInline });
    await h("solicitud_resolver", "emi", { id: r.id, aprobar: true });
    const vs = await h("tk_get", "dan", { clave: "TK-SO-2106" });
    assert.equal(vs.puedeEditar, false);
    const libre = await h("tk_guardar", "dan", { clave: "TK-SO-2106", lineas: [] });
    assert.match(String(libre.error), /Solicitar cambio|admin/i);
  });

  it("datos solo con campos que no son de cabecera y sin líneas: sigue diciendo «Nada que cambiar»", async () => {
    const { h } = semilla();
    const r = await h("tk_guardar", "emi", { clave: "TK-SO-2106", datos: { justificacion_descuento: "" } });
    assert.equal(r.error, "Nada que cambiar");
  });

  it("datos de cabecera + líneas juntos: se guardan los dos", async () => {
    const { db, h } = semilla();
    const r = await h("solicitud_crear", "dan", { tabla: "ticket_detalle", fila: "TK-SO-2106", tipo: "cambio", motivo: "notas y productos", propuestos: { ...propuestaInline, datos: { justificacion_descuento: "", notas: "Nota nueva" } } });
    const apr = await h("solicitud_resolver", "emi", { id: r.id, aprobar: true });
    assert.equal(apr.error, undefined);
    assert.deepEqual(skus(db), ["02", "15", "29", "37"]);
    const cab = (db.tables.get("beta_tickets") || []).find((b) => b.clave === "TK-SO-2106");
    assert.equal((cab?.datos as Row).notas, "Nota nueva");
  });
});
