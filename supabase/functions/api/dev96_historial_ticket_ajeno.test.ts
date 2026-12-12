// DEV-95/96 (Emi 12-dic-2026): desde el historial de una clienta, cualquier cosmetóloga/recepción abre (solo lectura)
// un ticket que no es suyo. Fuera del historial o de otra clienta sigue denegado. Sin comisiones ni acciones.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MemoryDb } from "./db.ts";
import { handle } from "./handlers.ts";
import "./erp_api.ts";
import "./inline_api.ts";
import "./productos_api.ts";
import "./tickets_beta_api.ts";
import { claveCliente } from "./ventas.ts";
import type { Row } from "./domain.ts";

const tk1: Row = { id: 1, sheet_row: 10, so_num: "TK-SO-1", timestamp: "2026-11-17T15:00:00Z", atendido_por: "Ana Pérez", nombre: "María", apellido: "Banda", id_3: "1700000001", facial_hecho: "SUNSU-40 Facial Reset", estimado: 69, orig: { "ML-002": 1 } };
const tk2: Row = { id: 2, sheet_row: 11, so_num: "TK-SO-2", timestamp: "2026-11-17T16:00:00Z", atendido_por: "Ana Pérez", nombre: "Lucía", apellido: "Pérez", id_3: "1700000002", facial_hecho: "SUNSU-40 Facial Reset", estimado: 46, orig: {} };
const CLI_MARIA = claveCliente(tk1), CLI_LUCIA = claveCliente(tk2);

function semilla(extra: { visor?: boolean } = {}) {
  const db = new MemoryDb();
  const far = "2099-01-01T00:00:00.000Z";
  db.tables.set("sesiones", [
    { token: "adm", uid: "admin", rol: "admin", name: "Emilia", exp: far },
    { token: "ana", uid: "u-ana", rol: "cosmetologa", name: "Ana Pérez", exp: far },
    { token: "dan", uid: "u-dan", rol: "cosmetologa", name: "Daniela Mora", exp: far },
    { token: "rec", uid: "u-rec", rol: "recepcion", name: "Recepción Sunsu", exp: far },
    { token: "blq", uid: "u-blq", rol: "cosmetologa", name: "Bloqueada Gómez", exp: far },
    ...(extra.visor ? [{ token: "vis", uid: "u-vis", rol: "visor", name: "Visor Uno", exp: far }] : []),
  ]);
  db.tables.set("usuarios", [
    { id: "admin", nombre: "Emilia", short: "Emilia", rol: "admin", bloqueado: false },
    { id: "u-ana", nombre: "Ana Pérez", short: "Ana", rol: "cosmetologa", bloqueado: false },
    { id: "u-dan", nombre: "Daniela Mora", short: "Daniela", rol: "cosmetologa", bloqueado: false },
    { id: "u-rec", nombre: "Recepción Sunsu", short: "Recepción", rol: "recepcion", bloqueado: false },
    { id: "u-blq", nombre: "Bloqueada Gómez", short: "Bloqueada", rol: "cosmetologa", bloqueado: true },
  ]);
  db.tables.set("catalogo", [
    { sku: "SUNSU-ML-002", producto_servicio: "Cream", tipo: "PRODUCTO", total_con_iva: 23, subtotal: 20, activo: true },
    { sku: "SUNSU-40", producto_servicio: "Facial Reset", tipo: "FACIAL", total_con_iva: 46, subtotal: 40, activo: true },
  ]);
  db.tables.set("erp_productos", [{ id: "p2", sku: "ML-002", nombre: "Cream", clase: "producto", uso: "venta", activo: true }]);
  db.tables.set("tickets", [structuredClone(tk1), structuredClone(tk2)]);
  for (const t of ["erp_bodegas", "erp_stock", "erp_movimientos", "app_modulos", "cabina_inventario", "inventario_base", "promos", "beta_tickets", "beta_ticket_lineas", "solicitudes_cambio", "clientas_registro", "beta_stock_movimientos"]) db.tables.set(t, []);
  const c = { db, now: new Date("2026-11-17T18:30:00Z"), env: {} as Record<string, string | undefined>, fetchImpl: fetch, legacyLogin: async () => ({}) };
  const h = (a: string, tok: string, p: Row = {}) => handle(a, { token: tok, ...p }, { ...c, token: tok }) as Promise<Row>;
  return { db, h };
}

describe("DEV-96 historial de la clienta: abrir un ticket ajeno (solo lectura)", () => {
  it("cosmetóloga NO dueña abre el ticket desde el historial de ESA clienta: ok, solo lectura", async () => {
    const { h } = semilla();
    const g = await h("tk_get", "dan", { clave: "TK-SO-1", cliente: CLI_MARIA });
    assert.equal(g.ok, true, String(g.error));
    assert.equal(g.ajeno, true);
    assert.equal(g.soloLectura, true);
    assert.equal(g.puedeEditar, false);
    assert.equal(g.puedePedir, false);
    assert.equal(g.puedeCancelar, false);
    assert.equal(g.admin, false);
    assert.equal((g.lineas as Row[]).length > 0, true);
    assert.equal((g.totales as Row).total, 69, "el total dentro del ticket es el de siempre");
  });
  it("recepción también (aplica a todo el staff)", async () => {
    const { h } = semilla();
    assert.equal((await h("tk_get", "rec", { clave: "TK-SO-1", cliente: CLI_MARIA })).ok, true);
  });
  it("sin comisiones, costos ni cuadre en la vista ajena", async () => {
    const { h } = semilla();
    const g = await h("tk_get", "dan", { clave: "TK-SO-1", cliente: CLI_MARIA });
    const json = JSON.stringify(g);
    const full = JSON.stringify(await h("tk_get", "ana", { clave: "TK-SO-1" }));
    assert.match(full, /\"[a-z_]*comision[a-z_]*\":/i, "la vista propia sí trae comision (el recorte es real)");
    assert.doesNotMatch(json, /\"[a-z_]*comision[a-z_]*\":/i);
    assert.doesNotMatch(json, /\"[a-z_]*costo[a-z_]*\":/i);
    for (const k of ["cuadre", "cuadre_lineas", "historial", "staff", "edicion", "facturas_sugeridas", "excluirCosmetologa"]) assert.equal(k in g, false, k);
  });
  it("fuera del historial (sin clienta) sigue denegado", async () => {
    const { h } = semilla();
    assert.match(String((await h("tk_get", "dan", { clave: "TK-SO-1" })).error), /No tienes permiso/);
    assert.match(String((await h("tk_get", "dan", { clave: "TK-SO-1", cliente: "" })).error), /No tienes permiso/);
  });
  it("desde el historial de OTRA clienta: denegado", async () => {
    const { h } = semilla();
    assert.match(String((await h("tk_get", "dan", { clave: "TK-SO-1", cliente: CLI_LUCIA })).error), /No tienes permiso/);
    assert.match(String((await h("tk_get", "dan", { clave: "TK-SO-1", cliente: "c:9999999999" })).error), /No tienes permiso/);
  });
  it("usuario bloqueado: denegado", async () => {
    const { h } = semilla();
    assert.match(String((await h("tk_get", "blq", { clave: "TK-SO-1", cliente: CLI_MARIA })).error), /No tienes permiso|Sesión|sistema|actualización/i);
  });
  it("visor: no abre tickets", async () => {
    const { h } = semilla({ visor: true });
    const g = await h("tk_get", "vis", { clave: "TK-SO-1", cliente: CLI_MARIA });
    assert.equal(g.ok, undefined);
    assert.ok(g.error);
  });
  it("la dueña del ticket y la admin: sin cambios (vista completa, no ajena)", async () => {
    const { h } = semilla();
    const own = await h("tk_get", "ana", { clave: "TK-SO-1", cliente: CLI_MARIA });
    assert.equal(own.ok, true);
    assert.equal(own.ajeno, undefined);
    assert.equal(own.puedePedir, true);
    const adm = await h("tk_get", "adm", { clave: "TK-SO-1" });
    assert.equal(adm.ok, true);
    assert.equal(adm.ajeno, undefined);
    assert.equal(adm.puedeEditar, true);
    assert.equal(adm.admin, true);
    assert.ok("cuadre_lineas" in adm || "historial" in adm, "la admin conserva el detalle completo");
  });
  it("abrirlo en lectura NO abre acciones de escritura: editar, fotos, comprobante, aprobar siguen denegadas", async () => {
    const { h, db } = semilla();
    const antes = JSON.stringify(db.tables.get("tickets"));
    for (const [a, p] of [
      ["tk_guardar", { clave: "TK-SO-1", lineas: [] }],
      ["tk_subir_doc", { clave: "TK-SO-1", imagen: "data:image/png;base64,AAAA", cliente: CLI_MARIA }],
      ["tk_agregar_fotos", { clave: "TK-SO-1", momento: "antes", imagenes: ["data:image/png;base64,AAAA"], cliente: CLI_MARIA }],
    ] as [string, Row][]) {
      const r = await h(a, "dan", p);
      assert.ok(r.error, a + " debe fallar para un ticket ajeno");
      assert.equal(r.ok, undefined, a);
    }
    assert.equal(JSON.stringify(db.tables.get("tickets")), antes);
  });
});
