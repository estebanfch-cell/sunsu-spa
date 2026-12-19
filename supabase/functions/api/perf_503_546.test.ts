// 19/12/2026: causas de HTTP 503/546 (app_archivos completo, alias en cada pedido, bootstrap enorme)
// y lentitud de avisos / asociar factura / dashboard.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it, beforeEach } from "node:test";
import { MemoryDb, SupabaseDb, archivoPorId } from "./db.ts";
import { consultar, exigirConsultaArchivos } from "./query.ts";
import {
  activarCacheProceso, desactivarCacheProceso, _relojCache, tablaEnCacheProceso,
} from "./cache_proceso.ts";
import { handle } from "./handlers.ts";
import "./migo_cuadre_api.ts";
import "./tk_ligar_factura_api.ts";
import "./tk109_api.ts";
import type { Row } from "./domain.ts";
import type { Ctx } from "./lib.ts";

const root = new URL("../../../", import.meta.url);
const file = (f: string) => readFileSync(new URL(f, root), "utf8");

describe("app_archivos: nunca un SELECT * de toda la tabla", () => {
  it("SupabaseDb.all(app_archivos) se niega y no pega a PostgREST", async () => {
    const urls: string[] = [];
    const f = (async (url: string) => {
      urls.push(String(url));
      return new Response("[]", { status: 200, headers: { "content-range": "0-0/0" } });
    }) as unknown as typeof fetch;
    const db = new SupabaseDb("https://x.supabase.co", "k", f);
    await assert.rejects(() => db.all("app_archivos"), /no se lee completa/);
    assert.equal(urls.length, 0);
  });

  it("consultar sin filtro id/kind o con blob sin id se rechaza", async () => {
    assert.throws(() => exigirConsultaArchivos({}), /filtro por id o kind/);
    assert.throws(() => exigirConsultaArchivos({ cols: ["id", "kind", "data_b64"], filtros: [{ col: "kind", op: "eq", val: "factura_migo" }] }), /data_b64 solo se lee filtrando por id/);
    assert.throws(() => exigirConsultaArchivos({ filtros: [{ col: "kind", op: "eq", val: "factura_migo" }] }), /data_b64 solo se lee filtrando por id/);
    exigirConsultaArchivos({ cols: ["id", "kind", "nombre", "created_at"], filtros: [{ col: "kind", op: "eq", val: "factura_migo" }] });
    exigirConsultaArchivos({ filtros: [{ col: "id", op: "eq", val: "abc" }], limite: 1 });
    const db = new MemoryDb({ app_archivos: [{ id: "a1", kind: "factura_migo", nombre: "Factura X", data_b64: "QQ==" }] });
    const meta = await consultar(db, "app_archivos", { cols: ["id", "kind", "nombre"], filtros: [{ col: "kind", op: "eq", val: "factura_migo" }] });
    assert.equal(meta.rows.length, 1);
    assert.equal(meta.rows[0].data_b64, undefined);
    await assert.rejects(() => consultar(db, "app_archivos", {}), /filtro por id o kind/);
  });

  it("archivoPorId en SupabaseDb pide UNA fila por id; migo_cuadre solo metadatos", async () => {
    const urls: string[] = [];
    const f = (async (url: string) => {
      urls.push(String(url));
      return new Response(JSON.stringify([{ id: "A1", mime: "image/jpeg", data_b64: "QQ==" }]), { status: 200 });
    }) as unknown as typeof fetch;
    const db = new SupabaseDb("https://x.supabase.co", "k", f);
    const row = await archivoPorId(db, "A1");
    assert.equal(row && row.id, "A1");
    assert.ok(urls.some((u) => u.includes("app_archivos") && u.includes("id=eq.A1")));
    assert.ok(!urls.some((u) => /app_archivos\?select=\*$/.test(u) && !u.includes("id=eq.")));
    const migo = file("supabase/functions/api/migo_cuadre_api.ts");
    assert.match(migo, /cols: \["id", "kind", "nombre", "created_at"\]/);
    assert.match(migo, /kind", op: "eq", val: "factura_migo"/);
    assert.doesNotMatch(file("supabase/functions/api/db.ts").split("archivoPorId")[1] || "", /await db\.all\("app_archivos"\)[\s\S]{0,80}SupabaseDb/);
  });
});

describe("caché de proceso: beta_cliente_alias + coalescing", () => {
  beforeEach(() => { desactivarCacheProceso(); _relojCache(null); });

  it("beta_cliente_alias entra en TTL 60 s y no se relee en el pedido siguiente", async () => {
    assert.equal(tablaEnCacheProceso("beta_cliente_alias"), true);
    const t = 1_700_000_000_000;
    _relojCache(() => t);
    activarCacheProceso();
    let n = 0;
    const f = (async (url: string) => {
      const tabla = decodeURIComponent(new URL(url).pathname.split("/").pop() || "");
      if (tabla === "beta_cliente_alias") n++;
      const rows = tabla === "beta_cliente_alias" ? [{ id: 1, tipo: "alias", clave: "a", destino: "b" }] : [];
      return new Response(JSON.stringify(rows), { status: 200, headers: { "content-range": `0-0/${rows.length}` } });
    }) as unknown as typeof fetch;
    const a = new SupabaseDb("https://x.supabase.co", "k", f).activarMemo();
    await a.all("beta_cliente_alias");
    const b = new SupabaseDb("https://x.supabase.co", "k", f).activarMemo();
    await b.all("beta_cliente_alias");
    assert.equal(n, 1, "el segundo pedido reutiliza el alias dentro del TTL");
    _relojCache(() => t + 100_000);
    const c = new SupabaseDb("https://x.supabase.co", "k", f).activarMemo();
    await c.all("beta_cliente_alias");
    assert.equal(n, 2, "a los 100 s el alias vence");
  });

  it("pedidos concurrentes en isolate frío comparten UNA lectura", async () => {
    activarCacheProceso();
    let n = 0;
    const f = (async (url: string) => {
      const tabla = decodeURIComponent(new URL(url).pathname.split("/").pop() || "");
      if (tabla === "app_usuarios") {
        n++;
        await new Promise((r) => setTimeout(r, 40));
      }
      const rows = tabla === "app_usuarios" ? [{ id: "u1", nombre: "Ana" }] : [];
      return new Response(JSON.stringify(rows), { status: 200, headers: { "content-range": `0-0/${rows.length}` } });
    }) as unknown as typeof fetch;
    const dbs = [0, 1, 2, 3, 4].map(() => new SupabaseDb("https://x.supabase.co", "k", f).activarMemo());
    const rows = await Promise.all(dbs.map((db) => db.all("app_usuarios")));
    assert.equal(n, 1, "cinco pedidos concurrentes = un viaje");
    for (const r of rows) assert.equal(r[0].nombre, "Ana");
  });
});

function semillaLigar() {
  const db = new MemoryDb();
  db.tables.set("sesiones", [
    { token: "rec", uid: "alejandra", rol: "recepcion", name: "Alejandra Rodriguez", short: "Alejandra", exp: "2099-01-01T00:00:00.000Z" },
  ]);
  db.tables.set("usuarios", [
    { id: "alejandra", nombre: "Alejandra Rodriguez", short: "Alejandra", rol: "recepcion" },
  ]);
  db.tables.set("catalogo", [
    { sku: "SUNSU-21", producto_servicio: "PAQUETE (3) FACIAL PORCELANA", tipo: "PAQUETE", total_con_iva: 175.5, subtotal: 152.61, activo: true },
  ]);
  db.tables.set("tickets", [
    { id: 646275, so_num: "TK-SO-1975", beta_num: "TK-20261123-1620", timestamp: "2026-11-23T18:01:11Z", nombre: "Diana", apellido: "Emanuele", estimado: 175.5, compra_pack_3: "SUNSU-21 x3 Facial Porcelana", atendido_por: "Andrea Robles", orig: {} },
  ]);
  db.tables.set("beta_tickets", [{ clave: "TK-SO-1975", lineas_beta: false, datos: {}, historial: [] }]);
  db.tables.set("beta_migo_facturas_vivo", [
    { factura: "001-001-000003007", seq: 3007, fecha: "2026-11-23", cliente: "DIANA EMANUELE", total: 175.5, forma: "Transferencia", lineas: [] },
  ]);
  db.tables.set("beta_migo_borradores", []);
  db.tables.set("beta_cuadre_link", []);
  db.tables.set("beta_ticket_lineas", []);
  db.tables.set("app_modulos", []);
  db.tables.set("log_acciones", []);
  return db;
}

describe("tk_factura_ligar no espera el cuadre completo", () => {
  it("el código usa cuadreEnFondo y el front parchea la tarjeta", () => {
    const api = file("supabase/functions/api/tk_ligar_factura_api.ts");
    assert.match(api, /cuadreEnFondo/);
    assert.doesNotMatch(api, /await cuadreTrasTicket/);
    assert.match(api, /factura", op: "eq"/);
    const tk = file("mc-tickets.js");
    assert.match(tk, /parcharFactura/);
    assert.match(tk, /parcharFactura\(clave, r\.factura\)/);
  });

  it("asociar responde ok y deja el vínculo aunque el cuadre vaya aparte", async () => {
    const db = semillaLigar();
    const ctx = { db, now: new Date("2026-11-23T20:00:00Z"), env: {}, fetchImpl: fetch, legacyLogin: async () => ({}) } as Ctx;
    const r = await handle("tk_factura_ligar", { token: "rec", clave: "TK-SO-1975", factura: "3007", confirmar: true }, ctx) as Row;
    assert.equal(r.ok, true);
    assert.equal(r.ligado, true);
    const cab = (db.tables.get("beta_tickets") || [])[0];
    assert.equal((cab.datos as Row).factura, "001-001-000003007");
  });
});

describe("avisos: la hoja abre con caché y revalida detrás", () => {
  it("abrirNotificaciones no espera notif_mias para pintar", () => {
    const html = file("index.html");
    const i = html.indexOf("async function abrirNotificaciones");
    const j = html.indexOf("function tituloSolicitud", i);
    const src = html.slice(i, j);
    assert.match(src, /notifCacheadas/);
    assert.match(src, /document\.body\.appendChild\(overlay\)/);
    const openAt = src.indexOf("appendChild(overlay)");
    const awaitAt = src.indexOf('await api("notif_mias"');
    assert.ok(openAt >= 0 && awaitAt > openAt, "primero se abre la hoja, después se pide notif_mias");
    assert.match(src, /data-notif-lista/);
  });

  it("el Dashboard pinta caché y no bloquea en voucher_alertas", () => {
    const html = file("index.html");
    const i = html.indexOf("async function renderInicioBeta");
    const j = html.indexOf("function codigoCat", i);
    const src = html.slice(i, j);
    assert.match(src, /swrDato\("home"/);
    assert.match(src, /swrDato\("getDashboardHoy"/);
    assert.match(src, /refrescarInicioFondo/);
    assert.doesNotMatch(src, /Promise\.all\(\[api\("getDashboardHoy"/);
    assert.match(html, /api\("voucher_alertas"/);
    assert.match(html, /api\("notif_mias"/);
  });
});

describe("bootstrap en olas y SQL pendiente", () => {
  it("el front parte bootstrap y el servidor topea BOOT_MAX", () => {
    const datos = file("mc-datos.js");
    assert.match(datos, /OLA = 2/);
    assert.match(datos, /prioPantalla/);
    assert.match(datos, /PESADA/);
    assert.match(file("supabase/functions/api/tk109_api.ts"), /BOOT_MAX = 4/);
    const html = file("index.html");
    assert.match(html, /Math\.random\(\)/);
    assert.match(html, /_reintento\) \|\| 0\) >= 1/);
    assert.match(html, /1500 \+ Math\.round\(Math\.random\(\) \* 1000\)/);
    assert.match(html, /lecturasInflight/);
  });

  it("migración 0105 es idempotente y cubre las tablas pedidas", () => {
    const sql = file("docs/supabase/pending/0105_indices_rendimiento.sql");
    assert.match(sql, /create index concurrently if not exists app_archivos_kind_idx/);
    assert.match(sql, /solicitudes_cambio_estado_solo_idx/);
    assert.match(sql, /dymo_print_jobs_pendientes_idx/);
    assert.match(sql, /dymo_bridge_reclamar/);
    for (const t of ["tickets", "beta_migo_lineas", "asistencia_marcajes", "paquetes", "clientas_registro", "erp_productos", "solicitudes_cambio", "dymo_print_jobs", "app_archivos", "beta_clientes"]) {
      assert.match(sql, new RegExp("analyze public\\." + t));
    }
    assert.match(sql, /NO se ejecuta desde el despliegue/);
  });
});
