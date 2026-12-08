// DEV-80 (Emilia 07/12/2026): abrir un ticket tardaba ~6 s (hasta 13 s) y mostraba «Cargando líneas…».
// Causa: tk_get bajaba tablas ENTERAS (solicitudes_cambio 2,3 MB, paquetes, envios_tarjetas, clientas_antiguas, beta_tickets, tickets 7 MB)
// y las lecturas iban una tras otra; en el cliente las líneas de la lista no se guardaban hasta abrir la pestaña Tickets.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { MemoryDb } from "./db.ts";
import { handle } from "./handlers.ts";
import "./erp_api.ts";
import "./inline_api.ts";
import "./productos_api.ts";
import "./tickets_beta_api.ts";
import type { Row } from "./domain.ts";

const TENDIDAS = ["solicitudes_cambio", "clientas_antiguas", "envios_tarjetas"];

function semilla() {
  const db = new MemoryDb();
  db.tables.set("sesiones", [
    { token: "adm", uid: "admin", rol: "admin", name: "Emilia", exp: "2099-01-01T00:00:00.000Z" },
    { token: "cos", uid: "u-ana", rol: "cosmetologa", name: "Ana Pérez", exp: "2099-01-01T00:00:00.000Z" },
  ]);
  db.tables.set("usuarios", [
    { id: "admin", nombre: "Emilia", short: "Emilia", rol: "admin", bloqueado: false },
    { id: "u-ana", nombre: "Ana Pérez", short: "Ana", rol: "cosmetologa", bloqueado: false },
  ]);
  db.tables.set("catalogo", [
    { sku: "SUNSU-ML-001", producto_servicio: "Ampoule", tipo: "PRODUCTO", total_con_iva: 115, subtotal: 100, activo: true },
    { sku: "SUNSU-ML-002", producto_servicio: "Cream", tipo: "PRODUCTO", total_con_iva: 23, subtotal: 20, activo: true },
    { sku: "SUNSU-ML-009", producto_servicio: "Vieja", tipo: "PRODUCTO", total_con_iva: 10, subtotal: 8.7, activo: false },
    { sku: "SUNSU-40", producto_servicio: "Facial Reset", tipo: "FACIAL", total_con_iva: 46, subtotal: 40, activo: true },
  ]);
  db.tables.set("erp_productos", [
    { id: "p1", sku: "ML-001", nombre: "Ampoule", clase: "producto", uso: "venta", activo: true, codigo_barras: "8809937360834.0" },
    { id: "p2", sku: "ML-002", nombre: "Cream", clase: "producto", uso: "venta", activo: true },
  ]);
  db.tables.set("tickets", [
    { id: 1, sheet_row: 10, so_num: "TK-SO-1", timestamp: "2026-11-17T15:00:00Z", atendido_por: "Ana Pérez", nombre: "María", apellido: "Banda", id_3: "1700000001", facial_hecho: "SUNSU-40 Facial Reset", estimado: 69, orig: { "ML-002": 1 } },
  ]);
  for (const t of ["erp_bodegas", "erp_stock", "erp_movimientos", "app_modulos", "cabina_inventario", "inventario_base", "promos", "beta_tickets", "beta_ticket_lineas", "solicitudes_cambio", "clientas_registro", "beta_stock_movimientos"]) db.tables.set(t, []);
  const c = { db, now: new Date("2026-11-17T18:30:00Z"), env: {} as Record<string, string | undefined>, fetchImpl: fetch, legacyLogin: async () => ({}) };
  const h = (a: string, tok: string, p: Row = {}) => handle(a, { token: tok, ...p }, { ...c, token: tok }) as Promise<Row>;
  return { db, h };
}

describe("DEV-80 · tk_get no baja tablas enteras", () => {
  it("el detalle sale igual y no pide solicitudes_cambio / clientas_antiguas / envios_tarjetas completas", async () => {
    const { db, h } = semilla();
    const bajadas: string[] = [];
    const all0 = db.all.bind(db);
    // MemoryDb resuelve consultar() con all(): solo cuenta las lecturas completas que NO vienen de una consulta filtrada.
    db.all = (async (t: string) => { if (!/\/query\.ts|consultar/.test(new Error().stack || "")) bajadas.push(t); return await all0(t); }) as typeof db.all;
    const g = await h("tk_get", "adm", { clave: "TK-SO-1" });
    assert.equal(g.ok, true);
    assert.equal((g.totales as Row).total, 69);
    assert.equal((g.lineas as Row[]).length, 2);
    for (const t of TENDIDAS) assert.ok(!bajadas.includes(t), "tk_get bajó la tabla entera " + t);
  });
  it("una solicitud pendiente del ticket sigue apareciendo (consulta filtrada)", async () => {
    const { db, h } = semilla();
    db.tables.set("solicitudes_cambio", [
      { id: "s1", tabla: "ticket_detalle", fila: "TK-SO-1", estado: "pendiente", tipo: "edicion", solicitante: "Ana", propuestos: { lineas: [] }, antes: {}, motivo: "x", creado: "2026-11-17T16:00:00Z" },
      { id: "s2", tabla: "ticket_detalle", fila: "TK-SO-9", estado: "pendiente", tipo: "edicion", solicitante: "Ana", propuestos: {}, antes: {}, motivo: "y", creado: "2026-11-17T16:00:00Z" },
    ]);
    const g = await h("tk_get", "adm", { clave: "TK-SO-1" });
    assert.equal((g.edicion as Row | null)?.id, "s1");
    const g2 = await h("tk_get", "adm", { clave: "TK-SO-9" }).catch(() => ({ ok: false } as Row));
    assert.notEqual((g2.edicion as Row | null)?.id, "s1");
  });
  it("sin cabecera beta no se cae a bajar beta_tickets entera", () => {
    const f = readFileSync(new URL("./tickets_beta_api.ts", import.meta.url), "utf8");
    const i = f.indexOf("async function cabDe");
    const cuerpo = f.slice(i, f.indexOf("\n}\n", i));
    assert.match(cuerpo, /return \(await consultar\(ctx\.db, "beta_tickets"/);
  });
});

describe("DEV-80 · el cliente abre el ticket con las líneas ya cargadas", () => {
  const mc = readFileSync(new URL("../../../mc-tickets.js", import.meta.url), "utf8");
  const bs = readFileSync(new URL("../../../beta-screens.js", import.meta.url), "utf8");
  it("las líneas se guardan en el teléfono (localStorage) y previewDe/render las usan aunque la lista no esté en memoria", () => {
    assert.match(mc, /sunsu\.tklineas\.v1/);
    assert.match(mc, /var g = lsLeer\(\)\[k\]/);
    assert.match(mc, /var lcache = lineasCacheDe\(clave\) \|\| \[\]/);
    assert.match(mc, /lineas: lcache/);
  });
  it("las líneas «previa» de la lista no pisan las reales del detalle", () => {
    assert.match(mc, /nuevaPrevia && prev && prev\.length/);
  });
  it("la precarga en segundo plano indexa las líneas de la lista y precalienta los primeros detalles", () => {
    assert.match(bs, /function _tkIndexarLineas/);
    assert.match(bs, /function _tkPrecalentarDetalles/);
    assert.match(bs, /if\(hit\)\{ _tkIndexarLineas\(hit\.items\); return; \}/);
  });
  it("las precargas van de una en una y esperan mientras se abre un ticket", () => {
    assert.match(mc, /function sigPre\(\)/);
    assert.match(mc, /window\._tkHidN > 0/);
    assert.match(mc, /hidratar0/);
  });
  it("al cerrar sesión se borra también la caché de líneas", () => {
    assert.match(bs, /limpiarLineasCache/);
  });
});
