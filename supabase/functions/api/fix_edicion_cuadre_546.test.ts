// Hang de 82 s y HTTP 546 al editar un ticket o correr el cuadre Migo:
// el cuadre ya no bloquea la respuesta, y el cruce no reescribe filas idénticas.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { MemoryDb } from "./db.ts";
import { handle } from "./handlers.ts";
import "./tickets_beta_api.ts";
import "./ticket_edicion_api.ts";
import "./inline_api.ts";
import "./aprobaciones_api.ts";
import "./migo_cuadre_api.ts";
import { aplicarDatosMigo, deepEqual, guardarLinks } from "./migo_cuadre_api.ts";
import type { FacturaVivo, LinkCuadre } from "./migo_cuadre.ts";
import type { Ctx } from "./lib.ts";
import type { Row } from "./domain.ts";

const root = new URL("../../../", import.meta.url);
const CED10 = "1712345678";

function ctxDe(db: MemoryDb): Ctx {
  return { db, now: new Date("2026-11-19T20:30:00Z"), env: {}, fetchImpl: fetch, legacyLogin: async () => ({}) };
}

function semillaEdicion() {
  const db = new MemoryDb({
    sesiones: [
      { token: "emi", uid: "u-emi", rol: "admin", name: "Emi", exp: "2099-01-01T00:00:00.000Z" },
    ],
    usuarios: [{ id: "u-emi", nombre: "Emi", short: "Emi", rol: "admin", bloqueado: false }],
    cosmetologas: [{ id: "andrea", nombre: "Andrea Robles", patron: "andrea%", es_cosmetologa: true, activa: true, comision_faciales: true }],
    catalogo: [
      { sku: "SUNSU-31", producto_servicio: "Hollywood Peel", tipo: "EXTRA", total_con_iva: 15, subtotal: 13.04, activo: true, orig: {} },
      { sku: "SUNSU-AS-002", producto_servicio: "Ampoule", tipo: "PRODUCTO", total_con_iva: 1.58, subtotal: 1.37, activo: true, precio_compra: 0.4, orig: {} },
    ],
    tickets: [{
      id: 1925, sheet_row: 1925, so_num: "TK-SO-1925", timestamp: "2026-11-19T16:00:00Z",
      atendido_por: "Andrea Robles", nombre: "Andrés", apellido: "T", id_3: CED10,
      facial_hecho: "", servicios_adicionales: "SUNSU-31 Hollywood Peel",
      estimado: 16.58, paquete: "", orig: { "AS-002": 1 },
    }],
    beta_tickets: [{ id: 1, ticket_id: 1925, clave: "TK-SO-1925", lineas_beta: true, datos: {} }],
    beta_ticket_lineas: [
      { id: 1, ticket_id: 1925, ticket_clave: "TK-SO-1925", tipo: "extra", sku: "31", nombre: "Hollywood Peel", cantidad: 1, precio_unit: 15, total_linea: 15, descuento_tipo: null, descuento_valor: 0 },
      { id: 2, ticket_id: 1925, ticket_clave: "TK-SO-1925", tipo: "producto", sku: "AS-002", nombre: "Ampoule", cantidad: 1, precio_unit: 1.58, total_linea: 1.58, descuento_tipo: null, descuento_valor: 0, comision: 0.35 },
    ],
    paquetes: [], erp_bodegas: [], erp_stock: [], erp_movimientos: [], app_modulos: [], cabina_inventario: [],
    inventario_base: [], promos: [], solicitudes_cambio: [], clientas_registro: [],
    beta_stock_movimientos: [], beta_ticket_snaps: [], beta_cuadre_link: [],
    beta_migo_facturas_vivo: [], beta_sku_alias: [], log_acciones: [], beta_notificaciones: [],
    erp_productos: [{ id: "p1", sku: "AS-002", nombre: "Ampoule", clase: "producto", uso: "venta", activo: true }],
  });
  const h = (a: string, tok: string, p: Row = {}) => handle(a, { token: tok, ...p }, { ...ctxDe(db), token: tok } as never) as Promise<Row>;
  return { db, h };
}

const formNota = {
  nombre: "Andrés", apellido: "T", cedula: CED10,
  extras: "SUNSU-31 Hollywood Peel",
  productos: { "SUNSU-AS-002": 1 },
  precios_extra: { "SUNSU-31": 15 },
  precios_producto: { "SUNSU-AS-002": 1.58, "AS-002": 1.58 },
  notas: "Nota corregida por admin",
  estimado: 16.58,
};

const FAC = "001-001-000002951";

function linkBase(over: Partial<LinkCuadre> = {}): LinkCuadre {
  return {
    ticket_id: 1886, factura: FAC, tipo: "numero", confianza: "alta",
    diferencia_monto: 0, diferencia_fecha: 0, estado: "cuadra",
    motivo: "", cliente_migo: "CAMILA CADENA", total_factura: 65, total_tickets: 65,
    ...over,
  };
}

describe("deepEqual ignora el orden de claves de jsonb", () => {
  it("pago_migo y factura_pdf con claves en otro orden son iguales", () => {
    const jsonb = {
      factura: FAC,
      factura_pdf: { factura: FAC, fuente: "migo", url: "archivo:pdf1" },
      forma_pago: "transferencia",
      pago_migo: { factura: FAC, fecha: "2026-11-17", forma: "Transferencia", fuente: "migo", total: 65 },
    };
    const js = {
      forma_pago: "transferencia",
      factura: FAC,
      pago_migo: { factura: FAC, forma: "Transferencia", fecha: "2026-11-17", total: 65, fuente: "migo" },
      factura_pdf: { url: "archivo:pdf1", factura: FAC, fuente: "migo" },
    };
    assert.equal(JSON.stringify(jsonb) === JSON.stringify(js), false, "JSON.stringify sí depende del orden");
    assert.equal(deepEqual(jsonb, js), true);
    assert.equal(deepEqual({ a: 1 }, { a: 1, b: 2 }), false);
    assert.equal(deepEqual([1, { x: 2 }], [1, { x: 2 }]), true);
    assert.equal(deepEqual(null, undefined), true);
  });
});

describe("aplicarDatosMigo no reescribe beta_tickets si solo cambia el orden de claves", () => {
  it("prev con claves jsonb ordenadas y next con el mismo contenido no emite UPDATE", async () => {
    const db = new MemoryDb();
    db.tables.set("beta_tickets", [{
      clave: "TK-SO-1893",
      datos: {
        factura: FAC,
        factura_pdf: { factura: FAC, fuente: "migo", url: "archivo:pdf1" },
        forma_pago: "transferencia",
        pago_migo: { factura: FAC, fecha: "2026-11-17", forma: "Transferencia", fuente: "migo", total: 65 },
      },
    }]);
    db.tables.set("beta_migo_facturas_vivo", [{ factura: FAC, pdf_archivo: "pdf1" }]);
    const tickets: Row[] = [{
      id: 1886, clave: "TK-SO-1893", so_num: "TK-SO-1893", sheet_row: 1887,
      cob: true, comp: "Trans:1", estimado: 65,
    }];
    const facturas: FacturaVivo[] = [{
      factura: FAC, seq: 2951, fecha: "2026-11-17", cliente: "CAMILA CADENA", total: 65, forma: "Transferencia",
    }];
    const nAct = await aplicarDatosMigo(ctxDe(db), "test", tickets, [linkBase()], facturas);
    assert.equal(nAct, 0);
    assert.equal(db.writes.filter((w) => w.table === "beta_tickets" && w.op === "update").length, 0);
  });

  it("sí actualiza cuando el total de la factura cambió", async () => {
    const db = new MemoryDb();
    db.tables.set("beta_tickets", [{
      clave: "TK-SO-1893",
      datos: {
        factura: FAC,
        forma_pago: "transferencia",
        pago_migo: { factura: FAC, fecha: "2026-11-17", forma: "Transferencia", fuente: "migo", total: 50 },
      },
    }]);
    db.tables.set("beta_migo_facturas_vivo", []);
    const tickets: Row[] = [{ id: 1886, clave: "TK-SO-1893", so_num: "TK-SO-1893", cob: true, comp: "Trans:1", estimado: 65 }];
    const facturas: FacturaVivo[] = [{ factura: FAC, seq: 2951, fecha: "2026-11-17", cliente: "CAMILA CADENA", total: 65, forma: "Transferencia" }];
    const nAct = await aplicarDatosMigo(ctxDe(db), "test", tickets, [linkBase()], facturas);
    assert.equal(nAct, 1);
    assert.equal(db.writes.filter((w) => w.table === "beta_tickets" && w.op === "update").length, 1);
  });
});

describe("guardarLinks omite vínculos que no cambiaron", () => {
  it("no actualiza un link igual y sí actualiza el que cambió de motivo", async () => {
    const db = new MemoryDb();
    db.tables.set("beta_cuadre_link", [
      { ticket_id: 1886, factura: FAC, tipo: "numero", confianza: "alta", estado: "cuadra", motivo: "", total_factura: 65, total_tickets: 65, diferencia_monto: 0, diferencia_fecha: 0, cliente_migo: "CAMILA CADENA" },
      { ticket_id: 1902, factura: "001-001-000002960", tipo: "numero", confianza: "alta", estado: "cuadra", motivo: "viejo", total_factura: 224.99, total_tickets: 224.99, diferencia_monto: 0, diferencia_fecha: 0, cliente_migo: "PAOLA URVANO" },
    ]);
    await guardarLinks(ctxDe(db), "test", [
      linkBase(),
      linkBase({ ticket_id: 1902, factura: "001-001-000002960", motivo: "nuevo", total_factura: 224.99, total_tickets: 224.99, cliente_migo: "PAOLA URVANO" }),
    ]);
    const updates = db.writes.filter((w) => w.table === "beta_cuadre_link" && w.op === "update");
    assert.equal(updates.length, 1);
    assert.equal(updates[0].match.ticket_id, 1902);
    assert.equal((updates[0].row || {}).motivo, "nuevo");
  });
});

describe("aplicarEdicionTicket agenda el cuadre en fondo y registra EDITAR TICKET", () => {
  it("el código usa cuadreEnFondo y ya no espera cuadreTrasTicket", () => {
    const api = readFileSync(new URL("supabase/functions/api/ticket_edicion_api.ts", root), "utf8");
    assert.match(api, /cuadreEnFondo/);
    assert.doesNotMatch(api, /await cuadreTrasTicket/);
    assert.doesNotMatch(api, /reevaluarFlags/);
    const guardar = readFileSync(new URL("supabase/functions/api/tickets_beta_api.ts", root), "utf8");
    assert.match(guardar, /enFondoUnico\("flags"/);
  });

  it("con EdgeRuntime la edición responde sin esperar el cuadre y deja EDITAR TICKET", async () => {
    const { db, h } = semillaEdicion();
    const pendientes: Promise<unknown>[] = [];
    const g = globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } };
    const prev = g.EdgeRuntime;
    g.EdgeRuntime = { waitUntil: (p) => { pendientes.push(p); } };
    try {
      const ped = await h("tk_edicion_pedir", "emi", { clave: "TK-SO-1925", form: formNota });
      assert.equal(ped.ok, true, String(ped.error));
      assert.equal(ped.directo, true);
      assert.ok((db.tables.get("log_acciones") || []).some((x) => x.accion === "EDITAR TICKET"), "EDITAR TICKET queda antes de responder");
      assert.ok(pendientes.length >= 1, "el cuadre quedó en waitUntil");
      await Promise.all(pendientes);
    } finally {
      if (prev) g.EdgeRuntime = prev;
      else delete g.EdgeRuntime;
    }
  });
});
