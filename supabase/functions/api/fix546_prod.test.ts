// 19/12/2026: regresiones de producción — tickets.anulado 400, bootstrap 546,
// asis_hoy 21 s / Permisos en blanco, Dashboard admin sin caché SWR.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { MemoryDb } from "./db.ts";
import { handle } from "./handlers.ts";
import "./voucher_ocr_api.ts";
import "./tk109_api.ts";
import "./asistencia_api.ts";
import "./dashboard_api.ts";
import "./tickets_lista_api.ts";
import "./erp_api.ts";
import "./tickets_beta_api.ts";
import type { Row } from "./domain.ts";

const root = new URL("../../../", import.meta.url);
const file = (f: string) => readFileSync(new URL(f, root), "utf8");

describe("voucher_ocr_api nunca pide tickets.anulado", () => {
  it("cols de tickets no incluyen anulado; se deriva de orig", () => {
    const src = file("supabase/functions/api/voucher_ocr_api.ts");
    const bloque = src.slice(src.indexOf('extend("voucher_alertas"'), src.indexOf("export { resumenOcr }"));
    assert.doesNotMatch(bloque, /cols:\s*\[[^\]]*["']anulado["']/);
    assert.doesNotMatch(src, /colsTk\s*=\s*\[[^\]]*anulado/);
    assert.match(bloque, /orig/);
    assert.match(bloque, /console\.error\("voucher_alertas tickets/);
    assert.match(bloque, /TOPE_FALLBACK/);
    assert.match(bloque, /Promise\.all/);
    assert.doesNotMatch(bloque, /catch \{ filas = \[\]; \}/);
  });

  it("voucher_alertas omite tickets anulados vía orig.anulado", async () => {
    const db = new MemoryDb();
    db.tables.set("sesiones", [{ token: "adm", uid: "emi", rol: "admin", name: "Emi", exp: "2099-01-01T00:00:00.000Z" }]);
    db.tables.set("usuarios", [{ id: "emi", nombre: "Emi", short: "Emi", rol: "admin" }]);
    db.tables.set("tickets", [
      { id: 1, so_num: "TK-SO-1", timestamp: "2026-12-19T12:00:00Z", nombre: "A", estimado: 15, orig: {} },
      { id: 2, so_num: "TK-SO-2", timestamp: "2026-12-19T12:00:00Z", nombre: "B", estimado: 20, orig: { anulado: true } },
    ]);
    const comp = (c: string) => ({ comprobantes: [{ url: "archivo:a" + c, fecha: "2026-12-19T12:05:00Z", ocr: { estado: "ok", monto: 30 }, cruce: { estado: "descuadre", descuadre_ticket: true, objetivo_ticket: 15, mensaje: "Descuadre" } }] });
    db.tables.set("beta_tickets", [
      { clave: "TK-SO-1", datos: comp("1") },
      { clave: "TK-SO-2", datos: comp("2") },
    ]);
    const ctx = { db, now: new Date("2026-12-19T15:00:00Z"), env: {}, fetchImpl: fetch, legacyLogin: async () => ({}) };
    const r = await handle("voucher_alertas", { token: "adm" }, ctx) as Row;
    const items = (r.items || []) as Row[];
    assert.ok(items.some((x) => String(x.clave) === "TK-SO-1" || String(x.key || "").includes("TK-SO-1")));
    assert.ok(!items.some((x) => String(x.clave) === "TK-SO-2" || String(x.key || "").includes("TK-SO-2")));
  });
});

describe("bootstrap: olas chicas y lecturas pesadas aisladas", () => {
  it("front OLA=2, aísla pesadas y servidor BOOT_MAX=4", () => {
    const datos = file("mc-datos.js");
    assert.match(datos, /var OLA = 2/);
    assert.match(datos, /PESADA/);
    assert.match(datos, /getDashboard\|tk_historial\|voucher_alertas\|getInventario\|getSolicitudes\|aprobaciones_pendientes\|asis_hoy\|migo_borradores_lista/);
    assert.match(datos, /setTimeout\(r, 120\)/);
    assert.match(file("supabase/functions/api/tk109_api.ts"), /BOOT_MAX = 4/);
    assert.match(file("supabase/functions/api/tk109_api.ts"), /BOOT_PESADAS/);
  });

  it("un bootstrap no corre dos lecturas pesadas a la vez", async () => {
    const db = new MemoryDb();
    db.tables.set("sesiones", [{ token: "adm", uid: "u-adm", rol: "admin", name: "Emi", short: "Emi", exp: "2099-01-01T00:00:00.000Z" }]);
    db.tables.set("usuarios", [{ id: "u-adm", nombre: "Emi", short: "Emi", rol: "admin" }]);
    db.tables.set("erp_bodegas", []); db.tables.set("erp_productos", []); db.tables.set("erp_locales", []);
    db.tables.set("tickets", []);
    const ctx = { db, now: new Date("2026-12-19T15:00:00Z"), env: {}, fetchImpl: fetch, legacyLogin: async () => ({}) };
    const boot = await handle("bootstrap", {
      token: "adm",
      pedidos: [["getDashboard", { periodo: "hoy" }], ["tk_historial", { desde: "", hasta: "", cosm: "", q: "", est: "", seg: "", offset: 0, limit: 50 }], ["whoami", {}]],
    }, ctx) as Row;
    const r = boot.r as Row[];
    assert.equal(r[0].a, "getDashboard");
    assert.ok(r[0].d, "la primera pesada sí corre");
    assert.equal(r[1].pendiente, true);
    assert.equal(r[1].a, "tk_historial");
  });
});

describe("asis_hoy paralelo, sin dump de 1500 y Permisos liviano", () => {
  it("el código paraleliza, no pide 1500 de auditoría y Permisos usa soloPermisos", () => {
    const a = file("supabase/functions/api/asistencia_api.ts");
    const hoy = a.slice(a.indexOf('extend("asis_hoy"'), a.indexOf('extend("asis_periodo"'));
    assert.match(hoy, /Promise\.all/);
    assert.match(hoy, /soloPermisos/);
    assert.doesNotMatch(hoy, /limite: 1500/);
    assert.match(hoy, /limite: 24/);
    assert.match(hoy, /if \(!soloPermisos\) await aplicarCierresAutomaticos/);
    const html = file("index.html");
    assert.match(html, /soloPermisos: 1/);
    assert.match(html, /htmlPermisosCascaron/);
    assert.match(html, /swrDato\("asis_hoy"/);
    assert.match(html, /function htmlPersonalPermisos/);
  });

  it("soloPermisos devuelve permisos y vacaciones sin equipo ni auditoría", async () => {
    const db = new MemoryDb();
    db.tables.set("sesiones", [{ token: "adm", uid: "emi", rol: "admin", name: "Emi", short: "Emi", exp: "2099-01-01T00:00:00.000Z" }]);
    db.tables.set("usuarios", [{ id: "emi", nombre: "Emi", short: "Emi", rol: "admin" }]);
    db.tables.set("permisos", [{ id_1: "p1", empleada: "Andrea Robles", tipo: "PERSONAL", fecha_inicio: "2026-12-20", fecha_fin: "2026-12-20", estado: "PENDIENTE", motivo: "x" }]);
    db.tables.set("asistencia_auditoria", Array.from({ length: 40 }, (_, i) => ({ ts: "2026-12-19T10:00:00Z", actor: "Emi", accion: "x", nombre: "Andrea", motivo: String(i) })));
    db.tables.set("rrhh_empleadas", [{ nombre_app: "Andrea Robles", fecha_ingreso: "2024-01-01", sueldo_base: 480 }]);
    const ctx = { db, now: new Date("2026-12-19T15:00:00Z"), env: {}, fetchImpl: fetch, legacyLogin: async () => ({}) };
    const r = await handle("asis_hoy", { token: "adm", nombre: "Andrea Robles", soloPermisos: 1 }, ctx) as Row;
    assert.equal(r.ok, true);
    assert.ok(Array.isArray(r.permisos));
    assert.equal((r.auditoria as unknown[]).length, 0);
    assert.equal(r.equipo, undefined);
  });
});

describe("Dashboard admin pinta caché SWR y el aviso no miente", () => {
  it("showTab inicio lee getDashboard de SWR/localStorage antes del esqueleto", () => {
    const screens = file("beta-screens.js");
    assert.match(screens, /sunsuSwrGet\('getDashboard'/);
    assert.match(screens, /SunsuDatos/);
    assert.match(screens, /_dashCacheGet\(st\)/);
    assert.match(screens, /if\(cached\)\{ _pintaDashboard\(c, cached, st\); \}/);
    const html = file("index.html");
    assert.match(html, /function sunsuHayCopiaPintada/);
    assert.match(html, /data-sunsu-reintentar/);
    const datos = file("mc-datos.js");
    assert.match(datos, /hayCopiaPintada/);
    assert.match(datos, /AVISO_SIN/);
    assert.match(file("sw.js"), /sunsu-2026-12-23-PAGO-DIRECTO-SALDO/);
    assert.match(html, /sunsu-2026-12-23-PAGO-DIRECTO-SALDO/);
  });
});
