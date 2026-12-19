// 19/12/2026: cl_get 2.6–3.0 s y HTTP 546 al abrir fichas; getDashCosm / comisiones /
// consignación / ag_citas lentos por bajar tablas enteras y filtrar en JS.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it, beforeEach } from "node:test";
import { MemoryDb, SupabaseDb } from "./db.ts";
import { handle } from "./handlers.ts";
import { ticketsDeClave, registrosDeClave, filtrosIdentidad } from "./ventas.ts";
import {
  activarCacheProceso, desactivarCacheProceso, tablaEnCacheProceso, _relojCache,
} from "./cache_proceso.ts";
import "./erp_api.ts";
import "./inline_api.ts";
import "./ventas_api.ts";
import "./tickets_beta_api.ts";
import "./clientes_beta_api.ts";
import "./agenda_api.ts";
import "./consignacion_beta_api.ts";
import "./compras_api.ts";
import "./compras_beta_api.ts";
import { consultarEnJs, type Consulta, type Resultado } from "./query.ts";
import type { Row } from "./domain.ts";

const root = new URL("../../../", import.meta.url);
const file = (f: string) => readFileSync(new URL(f, root), "utf8");

class SpyDb extends MemoryDb {
  alls: string[] = [];
  consultas: { table: string; q: Consulta }[] = [];
  async all(table: string): Promise<Row[]> {
    this.alls.push(table);
    return super.all(table);
  }
  async consultar(table: string, q: Consulta): Promise<Resultado> {
    this.consultas.push({ table, q });
    return consultarEnJs(await MemoryDb.prototype.all.call(this, table), q);
  }
}

function semillaClienta() {
  const db = new SpyDb();
  db.tables.set("sesiones", [{ token: "adm", uid: "emi", rol: "admin", name: "Emi", exp: "2099-01-01T00:00:00.000Z" }]);
  db.tables.set("usuarios", [{ id: "emi", nombre: "Emi", short: "Emi", rol: "admin" }]);
  db.tables.set("clientas_registro", [
    { id: 1, sheet_row: 5, timestamp: "2026-01-10T15:00:00Z", cedula: "1700000001", nombre: "María", apellido: "Banda", telefono: "0991111111" },
    { id: 2, sheet_row: 6, timestamp: "2026-01-11T15:00:00Z", cedula: "1700000099", nombre: "Otra", apellido: "Persona" },
  ]);
  const tickets: Row[] = [
    { id: 1, sheet_row: 10, so_num: "TK-SO-1", timestamp: "2026-11-01T15:00:00Z", atendido_por: "Ana", nombre: "María", apellido: "Banda", id_3: "1700000001", facial_hecho: "SUNSU-40 Facial Reset", estimado: 46 },
  ];
  for (let i = 0; i < 80; i++) {
    tickets.push({ id: 100 + i, sheet_row: 100 + i, timestamp: "2026-11-02T15:00:00Z", nombre: "Ajena" + i, apellido: "X", id_3: "1799999" + String(i).padStart(3, "0"), estimado: 10 });
  }
  db.tables.set("tickets", tickets);
  db.tables.set("gift_cards", [
    { id: 3, codigo_gc: "GC-1", valor: "65", saldo: 40, cedula_comprador: "1700000001", nombre_comprador: "María", apellido_comprador: "Banda" },
    { id: 4, codigo_gc: "GC-2", valor: "65", saldo: 65, cedula_comprador: "1700000099", nombre_comprador: "Otra", apellido_comprador: "Persona" },
  ]);
  db.tables.set("paquetes", [
    { id: 8, sheet_row: 4, cedula: "1700000001", nombres: "María", apellidos: "Banda", sku: "SUNSU-58", paquete: "x3 Facial K-Lift", uso_1: true, fecha_1: "2026-11-01" },
    { id: 9, sheet_row: 5, cedula: "1700000099", nombres: "Otra", apellidos: "Persona", sku: "SUNSU-58", paquete: "x3" },
  ]);
  for (const t of ["catalogo", "erp_productos", "beta_clientes", "beta_tickets", "beta_ticket_lineas", "beta_paquete_ajustes", "app_modulos", "cosmetologas", "beta_cliente_documentos"]) {
    if (!db.tables.has(t)) db.tables.set(t, []);
  }
  const ctx = { db, now: new Date("2026-11-17T18:30:00Z"), env: {} as Record<string, string | undefined>, fetchImpl: fetch, legacyLogin: async () => ({}) };
  const h = (a: string, p: Row = {}) => handle(a, { token: "adm", ...p }, { ...ctx, token: "adm" }) as Promise<Row>;
  return { db, h };
}

describe("cl_get no baja tablas enteras", () => {
  it("ticketsDeClave / registrosDeClave filtran por cédula y no devuelven ajenas", async () => {
    const { db } = semillaClienta();
    const tks = await ticketsDeClave(db, "c:1700000001");
    assert.equal(tks.length, 1);
    assert.equal(tks[0].id_3, "1700000001");
    const regs = await registrosDeClave(db, "c:1700000001");
    assert.equal(regs.length, 1);
    const qTk = db.consultas.filter((c) => c.table === "tickets");
    assert.ok(qTk.length >= 1, "tickets se pide con consultar");
    assert.ok(qTk.every((c) => (c.q.filtros || []).length > 0), "cada consulta de tickets lleva filtro");
    assert.equal(db.alls.includes("tickets"), false, "cl_get no hace all(tickets)");
  });

  it("abrir la ficha no lee tickets, gift_cards, registro ni beta_clientes con all()", async () => {
    const { db, h } = semillaClienta();
    db.alls = [];
    db.consultas = [];
    const f = await h("cl_get", { key: "c:1700000001" });
    assert.equal(f.ok, true, String(f.error));
    assert.equal((f.resumen as Row).tickets, 1);
    assert.equal((f.giftcards as Row[])[0].codigo, "GC-1");
    assert.equal((f.paquetes as Row[]).length, 1);
    for (const t of ["tickets", "gift_cards", "clientas_registro", "beta_clientes", "beta_tickets"]) {
      assert.equal(db.alls.includes(t), false, "all(" + t + ") en cl_get: " + db.alls.join(","));
    }
    const ticketsQ = db.consultas.filter((c) => c.table === "tickets");
    assert.ok(ticketsQ.every((c) => (c.q.filtros || []).length > 0));
  });

  it("cinco cl_get seguidos devuelven la misma ficha (sin re-escanear ajenas)", async () => {
    const { h } = semillaClienta();
    const a = await h("cl_get", { key: "c:1700000001" });
    for (let i = 0; i < 4; i++) {
      const b = await h("cl_get", { key: "c:1700000001" });
      assert.equal(b.ok, true);
      assert.equal((b.resumen as Row).tickets, (a.resumen as Row).tickets);
      assert.equal((b.historial as Row[]).length, (a.historial as Row[]).length);
    }
  });

  it("el código de ticketsDeClave ya no pide el índice completo de tickets", () => {
    const src = file("supabase/functions/api/ventas.ts");
    const bloque = src.slice(src.indexOf("export async function ticketsDeClave"), src.indexOf("export async function registrosDeClave"));
    assert.match(bloque, /filtrosIdentidad/);
    assert.doesNotMatch(bloque, /cols: \["id", "sheet_row", "beta_num", "nombre", "apellido", "id_3"\]/);
    const ficha = file("supabase/functions/api/clientes_beta_api.ts");
    const fichaFn = ficha.slice(ficha.indexOf("export async function ficha"), ficha.indexOf("async function docPorId"));
    assert.match(fichaFn, /overlayDeClave/);
    assert.match(fichaFn, /Promise\.all/);
    assert.match(fichaFn, /consultar\(ctx\.db, \"beta_tickets\"/);
    assert.match(fichaFn, /consultar\(ctx\.db, \"gift_cards\"/);
    assert.doesNotMatch(fichaFn, /overlays\(ctx\)/);
  });

  it("filtrosIdentidad arma eq/in por cédula", () => {
    const f = filtrosIdentidad(["c:1700000001"], { ced: "id_3", nom: ["nombre"], ape: "apellido" });
    assert.equal(f[0].op, "or");
  });

  it("cliente_detalle junta cédulas 1711 y 01711", async () => {
    const db = new MemoryDb();
    db.tables.set("sesiones", [{ token: "adm", uid: "emi", rol: "admin", name: "Emi", exp: "2099-01-01T00:00:00.000Z" }]);
    db.tables.set("usuarios", [{ id: "emi", nombre: "Emi", rol: "admin" }]);
    db.tables.set("clientas_registro", [{ sheet_row: 1, cedula: "1711", nombre: "María", apellido: "Paz" }]);
    db.tables.set("tickets", [
      { id: 1, nombre: "María", apellido: "Paz", id_3: "1711", estimado: 80, timestamp: "2026-10-18T15:00:00Z", atendido_por: "Andrea" },
      { id: 2, nombre: "María", apellido: "Paz", id_3: "01711", estimado: 10.1, timestamp: "2026-10-21T15:00:00Z", atendido_por: "Andrea" },
      { id: 3, nombre: "María", apellido: "Paz", id_3: "1711", estimado: 10.2, timestamp: "2026-10-20T15:00:00Z", atendido_por: "Daniela" },
    ]);
    for (const t of ["catalogo", "erp_productos", "paquetes", "beta_paquete_ajustes", "gift_cards"]) db.tables.set(t, []);
    const ctx = { db, now: new Date("2026-10-21T15:00:00Z"), env: {}, fetchImpl: fetch, legacyLogin: async () => ({}) };
    const det = await handle("cliente_detalle", { token: "adm", key: "c:1711" }, ctx) as Row;
    assert.equal((det.cliente as Row).total, 100.3);
    assert.equal((det.tickets as Row[]).length, 3);
  });
});

describe("caché de proceso: tablas de cl_get / comisiones / agenda", () => {
  beforeEach(() => { desactivarCacheProceso(); _relojCache(null); });

  it("tickets, paquetes, catalogo y gift_cards entran en TTL con coalescing", async () => {
    for (const t of ["tickets", "paquetes", "catalogo", "gift_cards", "clientas_registro", "beta_ticket_snaps", "erp_productos"]) {
      assert.equal(tablaEnCacheProceso(t), true, t);
    }
    activarCacheProceso();
    let n = 0;
    const f = (async (url: string) => {
      const tabla = decodeURIComponent(new URL(url).pathname.split("/").pop() || "");
      if (tabla === "catalogo") n++;
      const rows = tabla === "catalogo" ? [{ sku: "SUNSU-40", subtotal: 40 }] : [];
      return new Response(JSON.stringify(rows), { status: 200, headers: { "content-range": `0-0/${rows.length}` } });
    }) as unknown as typeof fetch;
    const dbs = [0, 1, 2, 3, 4].map(() => new SupabaseDb("https://x.supabase.co", "k", f).activarMemo());
    await Promise.all(dbs.map((db) => db.all("catalogo")));
    assert.equal(n, 1, "cinco lecturas concurrentes de catalogo = un viaje");
  });
});

describe("comisiones y dashboard: cicloDe paralelo + tickets del ciclo", () => {
  it("cicloDe pide tickets por rango y las lecturas van en Promise.all", () => {
    const src = file("supabase/functions/api/handlers.ts");
    const bloque = src.slice(src.indexOf("async function cicloDeSinMemo"), src.indexOf("type LineaCom"));
    assert.match(bloque, /Promise\.all/);
    assert.match(bloque, /tickets\(ctx, ciclo, finCiclo0\)/);
    assert.match(src, /cicloMemo/);
    assert.match(src, /Promise\.all\(ciclosEntre/);
    const tk = src.slice(src.indexOf("async function tickets("), src.indexOf("const MESES_ES"));
    assert.match(tk, /timestamp/);
    assert.match(tk, /consultar/);
  });

  it("getDashCosm, getComisionesTabla, getPeriodoComision y getComisionesRol siguen cuadrando", async () => {
    const db = new MemoryDb();
    db.tables.set("sesiones", [{ token: "adm", uid: "emi", rol: "admin", name: "Emi", exp: "2099-01-01T00:00:00.000Z" }]);
    db.tables.set("usuarios", [
      { id: "emi", nombre: "Emi", short: "Emi", rol: "admin" },
      { id: "andrea", nombre: "Andrea Robles", short: "Andrea", rol: "cosmetologa" },
    ]);
    db.tables.set("cosmetologas", [{ id: "andrea", nombre: "Andrea Robles", patron: "andrea%", es_cosmetologa: true, activa: true }]);
    db.tables.set("tickets", [{
      id: 1, sheet_row: 10, so_num: "TK-SO-1", timestamp: "2026-10-26T15:00:00Z", atendido_por: "Andrea Robles",
      nombre: "Ana", apellido: "Paz", id_3: "1711111111", facial_hecho: "SUNSU-40 Facial Reset", estimado: 46, orig: {},
    }]);
    for (const t of ["catalogo", "beta_tickets", "beta_ticket_lineas", "beta_ticket_snaps", "beta_migo_facturas_vivo", "promos", "ciclo_override", "multas_descuentos", "app_kv", "inventario_base"]) db.tables.set(t, db.tables.get(t) || []);
    db.tables.set("catalogo", [{ sku: "SUNSU-40", producto_servicio: "Facial Reset", tipo: "FACIAL", subtotal: 40, total_con_iva: 46, activo: true }]);
    const ctx = { db, now: new Date("2026-11-05T15:00:00Z"), env: {}, fetchImpl: fetch, legacyLogin: async () => ({}) };
    const dash = await handle("getDashCosm", { token: "adm", cosmetologa: "Andrea Robles" }, ctx) as Row;
    const tabla = await handle("getComisionesTabla", { token: "adm", desde: "2026-10-26", hasta: "2026-10-26", persona: "Andrea Robles" }, ctx) as Row;
    const per = await handle("getPeriodoComision", { token: "adm", nombre: "Andrea" }, ctx) as Row;
    const rol = await handle("getComisionesRol", { token: "adm", cosmetologa: "Andrea Robles" }, ctx) as Row;
    assert.equal(dash.faciales, 1);
    assert.equal(rol.faciales, dash.faciales);
    const filas = (tabla.filas || []) as Row[];
    const fac = filas.find((f) => f.concepto === "Faciales");
    assert.ok(fac);
    assert.equal(Number(fac!.total), Number(dash.comFaciales));
    assert.equal(per.ok, true);
  });
});

describe("consignación y agenda: lecturas en paralelo y columnas livianas", () => {
  it("cns_calc y borradorConsig piden tablas independientes juntas", () => {
    const cns = file("supabase/functions/api/consignacion_beta_api.ts");
    const bloque = cns.slice(cns.indexOf('extend("cns_calc"'), cns.indexOf('extend("cns_crear_oc"'));
    assert.match(bloque, /Promise\.all/);
    const ven = file("supabase/functions/api/ventas.ts");
    const bor = ven.slice(ven.indexOf("export async function borradorConsig"), ven.indexOf("export async function borradorConsig") + 1800);
    assert.match(bor, /Promise\.all/);
  });

  it("cns_calc de la quincena sigue sumando solo las ventas del periodo", async () => {
    const db = new MemoryDb();
    db.tables.set("sesiones", [{ token: "adm", uid: "admin", rol: "super_admin", name: "Emilia", exp: "2099-01-01T00:00:00.000Z" }]);
    db.tables.set("usuarios", [{ id: "admin", nombre: "Emilia", rol: "super_admin" }]);
    db.tables.set("erp_bodegas", [{ id: "11111111-1111-4111-8111-111111111111", codigo: "VENTA", nombre: "Venta", tipo: "venta", activa: true }]);
    db.tables.set("erp_proveedores", [{ id: "p1", nombre: "Hebetronic S.A", activo: true, legacy_sheet_row: 3 }]);
    db.tables.set("proveedores", [{ sheet_row: 3, nombre: "Hebetronic S.A", familia: "HT" }]);
    db.tables.set("erp_productos", [{ id: "a", sku: "HT-001", nombre: "Sérum", costo_promedio: 10, activo: true, uso: "venta" }]);
    db.tables.set("erp_stock", [{ id: 1, producto_id: "a", bodega_id: "11111111-1111-4111-8111-111111111111", cantidad: 7 }]);
    db.tables.set("tickets", [
      { id: 1, sheet_row: 10, timestamp: "2026-11-05T15:00:00Z", orig: { "HT-001 Sérum": 2 }, estimado: 20 },
      { id: 2, sheet_row: 11, timestamp: "2026-11-20T15:00:00Z", orig: { "HT-001 Sérum": 1 }, estimado: 10 },
    ]);
    for (const t of ["erp_oc", "erp_oc_lineas", "erp_movimientos", "beta_consig_restock", "erp_consignacion_consumo", "beta_ticket_lineas", "beta_sku_alias", "ordenes_compra", "beta_proveedores_ficha"]) db.tables.set(t, []);
    const ctx = { db, now: new Date("2026-11-17T20:00:00Z"), env: {}, fetchImpl: fetch, legacyLogin: async () => ({}) };
    const c = await handle("cns_calc", { token: "adm", proveedor_id: "p1", anio: 2026, mes: 11, quincena: 1 }, ctx) as Row;
    assert.equal(c.ok, true, JSON.stringify(c));
    const item = ((c.items || []) as Row[]).find((x) => x.sku === "HT-001");
    assert.equal(Number(item?.vendido), 2);
  });

  it("ag_citas pide tickets/registro livianos, en paralelo, y no rellena contactos en cada lista", () => {
    const src = file("supabase/functions/api/agenda_api.ts");
    const bloque = src.slice(src.indexOf('extend("ag_citas"'), src.indexOf("export function fichaDeCita"));
    assert.match(bloque, /Promise\.all/);
    assert.match(bloque, /ticketsAgenda/);
    assert.match(bloque, /regsAgenda/);
    assert.match(bloque, /visitasPreviasIdx/);
    assert.match(bloque, /ultimoRellenoAgenda/);
    assert.match(src, /TK_AGENDA/);
    const contacto = file("supabase/functions/api/clientes_contacto_api.ts");
    const fill = contacto.slice(contacto.indexOf("export async function rellenarContactosDeFuentes"));
    assert.match(fill, /COLS_BETA_CONTACTO/);
    assert.doesNotMatch(fill.slice(0, 800), /fuentesContacto/);
    assert.doesNotMatch(contacto, /cols: \[[^\]]*["']email["']/);
  });
});
