// Admin EFCH / emi: al editar un ticket en el formulario guarda directo.
// No ve «Enviar solicitud/propuesta» ni el toast «Un admin guarda el cambio directo».
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { MemoryDb } from "./db.ts";
import { handle } from "./handlers.ts";
import "./tickets_beta_api.ts";
import "./ticket_edicion_api.ts";
import "./inline_api.ts";
import "./aprobaciones_api.ts";
import type { Row } from "./domain.ts";

const root = new URL("../../../", import.meta.url);
const screens = readFileSync(new URL("beta-screens.js", root), "utf8");
const mc = readFileSync(new URL("mc-tickets.js", root), "utf8");
const html = readFileSync(new URL("index.html", root), "utf8");
const apiSrc = readFileSync(new URL("supabase/functions/api/ticket_edicion_api.ts", root), "utf8");

const CED10 = "1712345678";

function semilla() {
  const db = new MemoryDb({
    sesiones: [
      { token: "and", uid: "u-andrea", rol: "cosmetologa", name: "Andrea Robles", exp: "2099-01-01T00:00:00.000Z" },
      { token: "emi", uid: "u-emi", rol: "admin", name: "Emi", exp: "2099-01-01T00:00:00.000Z" },
      { token: "efch", uid: "u-efch", rol: "super_admin", name: "EFCH", exp: "2099-01-01T00:00:00.000Z" },
      { token: "ana", uid: "u-ana", rol: "recepcion", name: "Ana Pérez", exp: "2099-01-01T00:00:00.000Z" },
    ],
    usuarios: [
      { id: "u-andrea", nombre: "Andrea Robles", short: "Andrea", rol: "cosmetologa", bloqueado: false },
      { id: "u-emi", nombre: "Emi", short: "Emi", rol: "admin", bloqueado: false },
      { id: "u-efch", nombre: "EFCH", short: "EFCH", rol: "super_admin", bloqueado: false },
      { id: "u-ana", nombre: "Ana Pérez", short: "Ana", rol: "recepcion", bloqueado: false },
    ],
    cosmetologas: [
      { id: "andrea", nombre: "Andrea Robles", patron: "andrea%", es_cosmetologa: true, activa: true, comision_faciales: true },
    ],
    catalogo: [
      { sku: "SUNSU-40", producto_servicio: "Facial Reset 3x1", tipo: "FACIAL", total_con_iva: 95, subtotal: 82.61, activo: true, orig: {} },
      { sku: "SUNSU-31", producto_servicio: "Hollywood Peel", tipo: "EXTRA", total_con_iva: 15, subtotal: 13.04, activo: true, orig: {} },
      { sku: "SUNSU-AS-002", producto_servicio: "Ampoule", tipo: "PRODUCTO", total_con_iva: 1.58, subtotal: 1.37, activo: true, precio_compra: 0.4, orig: {} },
    ],
    tickets: [{
      id: 1925, sheet_row: 1925, so_num: "TK-SO-1925", timestamp: "2026-11-19T16:00:00Z",
      atendido_por: "Andrea Robles", nombre: "Andrés", apellido: "T", id_3: CED10,
      facial_hecho: "", servicios_adicionales: "SUNSU-31 Hollywood Peel",
      estimado: 16.58, paquete: "", orig: { "AS-002": 1 },
    }],
    beta_tickets: [{ id: 1, ticket_id: 1925, lineas_beta: true, datos: {} }],
    beta_ticket_lineas: [
      { id: 1, ticket_id: 1925, tipo: "extra", sku: "31", nombre: "Hollywood Peel", cantidad: 1, precio_unit: 15, total_linea: 15, descuento_tipo: null, descuento_valor: 0 },
      { id: 2, ticket_id: 1925, tipo: "producto", sku: "AS-002", nombre: "Ampoule", cantidad: 1, precio_unit: 1.58, total_linea: 1.58, descuento_tipo: null, descuento_valor: 0, comision: 0.35 },
    ],
    paquetes: [],
    erp_bodegas: [], erp_stock: [], erp_movimientos: [], app_modulos: [], cabina_inventario: [],
    inventario_base: [], promos: [], solicitudes_cambio: [], clientas_registro: [],
    beta_stock_movimientos: [], beta_ticket_snaps: [], beta_cuadre_link: [],
    beta_migo_facturas_vivo: [], beta_sku_alias: [], log_acciones: [], beta_notificaciones: [],
    erp_productos: [{ id: "p1", sku: "AS-002", nombre: "Ampoule", clase: "producto", uso: "venta", activo: true }],
  });
  const c = { db, now: new Date("2026-11-19T20:30:00Z"), env: {} as Record<string, string | undefined>, fetchImpl: fetch, legacyLogin: async () => ({ ok: false }) };
  const h = (a: string, tok: string, p: Row = {}) => handle(a, { token: tok, ...p }, { ...c, token: tok } as never) as Promise<Row>;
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

function extraerFn(src: string, name: string): string {
  const i = src.indexOf("function " + name + "(");
  assert.ok(i >= 0, "falta " + name);
  let d = 0, k = src.indexOf("{", i);
  for (; k < src.length; k++) {
    const c = src[k];
    if (c === "{") d++;
    else if (c === "}") { d--; if (d === 0) break; }
  }
  return src.slice(i, k + 1);
}

describe("Admin edita ticket y guarda directo", () => {
  it("EFCH (super_admin) guarda el formulario directo y no crea solicitud", async () => {
    const { db, h } = semilla();
    const ped = await h("tk_edicion_pedir", "efch", { clave: "TK-SO-1925", form: formNota });
    assert.equal(ped.ok, true, String(ped.error));
    assert.equal(ped.directo, true);
    assert.equal(String(ped.error || ""), "");
    assert.doesNotMatch(JSON.stringify(ped), /Un admin guarda el cambio directo/);
    const vista = await h("tk_get", "efch", { clave: "TK-SO-1925" });
    assert.equal(vista.ok, true, String(vista.error));
    assert.equal((vista.info as Row).notas, "Nota corregida por admin");
    assert.equal((vista.edicion as Row | null) == null || !(vista.edicion as Row).id, true);
    assert.equal((db.tables.get("solicitudes_cambio") || []).filter((x) => x.estado === "pendiente").length, 0);
  });

  it("emi (admin) también guarda directo, sin motivo", async () => {
    const { db, h } = semilla();
    const ped = await h("tk_edicion_pedir", "emi", { clave: "TK-SO-1925", form: formNota });
    assert.equal(ped.ok, true, String(ped.error));
    assert.equal(ped.directo, true);
    assert.doesNotMatch(String(ped.error || ""), /Un admin guarda el cambio directo/);
    assert.equal((db.tables.get("solicitudes_cambio") || []).length, 0);
    const vista = await h("tk_get", "emi", { clave: "TK-SO-1925" });
    assert.equal((vista.info as Row).notas, "Nota corregida por admin");
  });

  it("recepción y cosmetóloga siguen pidiendo aprobación", async () => {
    const { db, h } = semilla();
    const rec = await h("tk_edicion_pedir", "ana", { clave: "TK-SO-1925", form: formNota, motivo: "Nota mal escrita" });
    assert.equal(rec.ok, true, String(rec.error));
    assert.equal(rec.directo, undefined);
    const cos = await h("tk_edicion_pedir", "and", { clave: "TK-SO-1925", form: { ...formNota, notas: "Otra nota" }, motivo: "Ajuste de Andrea" });
    assert.match(String(cos.error), /pendiente/i);
    const t = (db.tables.get("tickets") || []).find((x) => x.so_num === "TK-SO-1925")!;
    assert.equal(String(t.notas_generales || ""), "");
    assert.equal((db.tables.get("solicitudes_cambio") || []).filter((x) => x.estado === "pendiente").length, 1);
  });

  it("el backend ya no rechaza al admin con el toast de guardar directo", () => {
    assert.doesNotMatch(apiSrc, /Un admin guarda el cambio directo o lo aprueba en Aprobaciones/);
    assert.match(apiSrc, /edición directa de administración/);
    assert.match(apiSrc, /directo: true/);
  });

  it("el formulario muestra Guardar cambios al admin EFCH/emi y deja la propuesta al personal", () => {
    assert.match(screens, /function _tkAdminEditaDirecto\(/);
    assert.match(screens, /_adminEdita\?'💾 Guardar cambios':'📨 Enviar propuesta para aprobación'/);
    assert.match(screens, /if\(window\._tkEdicion&&window\._tkEdicion\.clave&&!_adminGuarda\)/);
    assert.match(screens, /Motivo del cambio \(obligatorio\)/);
    assert.match(mc, /function esAdminTk\(/);
    assert.match(mc, /Guardar cambios/);
    assert.match(html, /function esAdminRol\(\)/);
    assert.match(html, /r === "admin" \|\| r === "super_admin"/);

    const src = extraerFn(screens, "_tkRolEsAdmin") + ";" + extraerFn(screens, "_tkAdminEditaDirecto");
    const casos: Array<{ nombre: string; ctx: Record<string, unknown>; espera: boolean }> = [
      { nombre: "EFCH super_admin", ctx: { state: { admin: true, user: { role: "super_admin", short: "EFCH" } }, CU: { role: "admin_master" }, window: {} }, espera: true },
      { nombre: "emi admin", ctx: { state: { admin: true, user: { role: "admin", short: "emi" } }, CU: { role: "admin" }, window: {} }, espera: true },
      { nombre: "recepción", ctx: { state: { admin: false, user: { role: "recepcion" } }, CU: { role: "reception" }, window: {} }, espera: false },
      { nombre: "cosmetóloga", ctx: { state: { admin: false, user: { role: "cosmetologa" } }, CU: { role: "staff" }, window: {} }, espera: false },
      { nombre: "admin viendo como recepción", ctx: { state: { vista: { role: "recepcion" }, admin: false, user: { role: "recepcion" } }, CU: { role: "reception" }, window: {} }, espera: false },
    ];
    for (const c of casos) {
      const sb = { ...c.ctx, esAdminRol: () => !!(c.ctx.state as { admin?: boolean; vista?: unknown }).admin && !(c.ctx.state as { vista?: unknown }).vista };
      vm.createContext(sb);
      const got = vm.runInContext(src + "; _tkAdminEditaDirecto();", sb);
      assert.equal(got, c.espera, c.nombre);
    }
  });
});
