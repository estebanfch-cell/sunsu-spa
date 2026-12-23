// 19/12/2026: Dashboard «Día» pintaba ayer (caché de otro día / PWA abierta)
// y getDashboard disparaba HTTP 546 al leer Migo + snapshots en cada lectura.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, it } from "node:test";
import { MemoryDb } from "./db.ts";
import { handle } from "./handlers.ts";
import {
  calcularDashboard, calcularDashboardCached, CORTE_MIGO, necesitaMigo, rangos, ventanaDashboard,
} from "./dashboard_api.ts";
import "./erp_api.ts";
import type { Row } from "./domain.ts";
import type { Consulta, Resultado } from "./query.ts";
import { consultarEnJs } from "./query.ts";

const root = new URL("../../../", import.meta.url);
const file = (f: string) => readFileSync(new URL(f, root), "utf8");

class SpyDb extends MemoryDb {
  alls: string[] = [];
  async all(table: string): Promise<Row[]> {
    this.alls.push(table);
    return super.all(table);
  }
  async consultar(table: string, q: Consulta): Promise<Resultado> {
    this.alls.push(table);
    return consultarEnJs(await MemoryDb.prototype.all.call(this, table), q);
  }
}

function extraerFn(src: string, nombre: string): string {
  const i = src.indexOf("function " + nombre + "(");
  assert.ok(i >= 0, nombre);
  let d = 0, j = src.indexOf("{", i);
  for (; j < src.length; j++) {
    if (src[j] === "{") d++;
    else if (src[j] === "}" && --d === 0) break;
  }
  return src.slice(i, j + 1);
}

function memStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => (m.has(k) ? m.get(k)! : null),
    setItem: (k: string, v: string) => void m.set(k, String(v)),
    removeItem: (k: string) => void m.delete(k),
    key: (i: number) => [...m.keys()][i] ?? null,
    get length() { return m.size; },
    _m: m,
  };
}

function hoyEcReal(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Guayaquil", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

describe("Dashboard Día usa la fecha Ecuador de hoy", () => {
  it("el código fija hoyEc, mete la fecha en la clave y descarta copias de otro día", () => {
    const screens = file("beta-screens.js");
    assert.match(screens, /function _dashHoyEc\(/);
    assert.match(screens, /Intl\.DateTimeFormat\('en-CA',\{timeZone:'America\/Guayaquil'/);
    assert.match(screens, /sunsu\.dash\.getDashboard\.'\+cu\+'\.'\+per\+'\.'\+_dashHoyEc\(\)/);
    assert.match(screens, /function _dashCopiaVigente\(/);
    assert.match(screens, /d\.hoy\|\|''\)!==hoyEc/);
    assert.match(screens, /if\(p==='hoy'\)\{ var hoyEc=_dashHoyEc\(\); _dashSt\.desde=hoyEc; _dashSt\.hasta=hoyEc; \}/);
    assert.match(screens, /if\(st\.periodo==='hoy'\)\{ var hoyEc=_dashHoyEc\(\); st\.desde=hoyEc; st\.hasta=hoyEc; \}/);
    assert.match(screens, /if\(st\.periodo!=='rango'\)\{ st\.desde=d\.desde; st\.hasta=d\.hasta; \}/);
    assert.doesNotMatch(screens, /if\(!st\.desde\) st\.desde=d\.desde; if\(!st\.hasta\) st\.hasta=d\.hasta;\n    var a=d\.actual/);
    const datos = file("mc-datos.js");
    assert.match(datos, /function dashCopiaObsoleta\(/);
    assert.match(datos, /getDashboardHoy/);
    assert.match(datos, /ymdEc/);
    assert.match(file("sw.js"), /sunsu-2026-12-23-PAGO-DIRECTO-SALDO/);
    assert.match(file("index.html"), /sunsu-2026-12-23-PAGO-DIRECTO-SALDO/);
  });

  it("una copia de ayer no se pinta: hoy siempre devuelve la fecha Ecuador de hoy", () => {
    const src = file("beta-screens.js");
    const ls = memStorage();
    const hoy = hoyEcReal();
    const ayerDate = new Date(hoy + "T12:00:00-05:00");
    ayerDate.setDate(ayerDate.getDate() - 1);
    const ayer = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Guayaquil", year: "numeric", month: "2-digit", day: "2-digit" }).format(ayerDate);
    const ctx: Record<string, unknown> = {
      console, Date, Intl, JSON, String, localStorage: ls,
      window: {} as Record<string, unknown>,
    };
    (ctx.window as Record<string, unknown>).sunsuCuentaCache = () => "emi";
    vm.createContext(ctx);
    vm.runInContext(
      [
        extraerFn(src, "_dashHoyEc"),
        extraerFn(src, "_dashCuenta"),
        extraerFn(src, "_dashBody"),
        extraerFn(src, "_dashCacheKey"),
        extraerFn(src, "_dashCopiaVigente"),
        extraerFn(src, "_dashCacheGet"),
        "var _dashSt={periodo:'hoy',desde:'" + ayer + "',hasta:'" + ayer + "'};",
      ].join("\n"),
      ctx,
    );
    const fns = ctx as unknown as {
      _dashHoyEc: () => string;
      _dashCacheKey: (st: { periodo: string; desde: string; hasta: string }) => string;
      _dashCopiaVigente: (d: Row, st: { periodo: string }) => boolean;
      _dashCacheGet: (st: { periodo: string; desde: string; hasta: string }) => Row | null;
    };
    assert.equal(fns._dashHoyEc(), hoy);
    const st = { periodo: "hoy", desde: ayer, hasta: ayer };
    assert.match(fns._dashCacheKey(st), new RegExp("\\." + hoy + "$"));
    const copiaAyer = { ok: true, hoy: ayer, desde: ayer, hasta: ayer, periodo: "hoy", actual: { ventaSinIva: 99 } };
    assert.equal(fns._dashCopiaVigente(copiaAyer, st), false);
    ls.setItem("sunsu.dash.getDashboard.emi.hoy", JSON.stringify({ t: Date.now(), d: copiaAyer }));
    ls.setItem("sunsu.dash.getDashboard.hoy:" + ayer + ":" + ayer, JSON.stringify({ t: Date.now(), d: copiaAyer }));
    ls.setItem(fns._dashCacheKey(st), JSON.stringify({ t: Date.now(), d: copiaAyer }));
    assert.equal(fns._dashCacheGet(st), null, "ayer no se pinta aunque esté en localStorage");
    const copiaHoy = { ok: true, hoy, desde: hoy, hasta: hoy, periodo: "hoy", actual: { ventaSinIva: 10 } };
    ls.setItem(fns._dashCacheKey(st), JSON.stringify({ t: Date.now(), d: copiaHoy }));
    const hit = fns._dashCacheGet(st);
    assert.ok(hit);
    assert.equal(hit!.hoy, hoy);
    assert.equal(hit!.desde, hoy);
    assert.equal(hit!.hasta, hoy);
  });

  it("SunsuDatos no entrega getDashboard ni getDashboardHoy de un día anterior, ni como fallback de red", async () => {
    const datosSrc = file("mc-datos.js");
    const ctx: Record<string, unknown> = {
      console, setTimeout, clearTimeout, Promise, JSON, Date, Math, Object, Array, String, Number, Map, Set, Error, Intl, isNaN,
    };
    ctx.window = ctx;
    ctx.sunsuCuentaCache = () => "emi";
    ctx.sunsuEsLectura = (a: string) => a === "getDashboard" || a === "getDashboardHoy";
    vm.createContext(ctx);
    vm.runInContext(datosSrc, ctx);
    const D = (ctx as { SunsuDatos: {
      hidratar: () => Promise<void>;
      leerOPedir: (a: string, b: unknown, red: (a: string, b: unknown) => Promise<unknown>) => Promise<Record<string, unknown>>;
      poner: (a: string, b: unknown, d: unknown) => void;
      limpiar: () => void;
    }; __asisAhora?: () => Date }).SunsuDatos;
    (ctx as { __asisAhora?: () => Date }).__asisAhora = () => new Date("2026-12-19T15:00:00-05:00");
    await D.hidratar();
    const ayer = { ok: true, hoy: "2026-12-18", desde: "2026-12-18", hasta: "2026-12-18", periodo: "hoy", actual: { ventaSinIva: 50 } };
    D.poner("getDashboard", { periodo: "hoy" }, ayer);
    let viajes = 0;
    const redFalla = async () => { viajes++; return { error: "El servidor de datos no responde", red: true, transitorio: true }; };
    const caido = await D.leerOPedir("getDashboard", { periodo: "hoy" }, redFalla);
    assert.ok(viajes >= 1);
    assert.notEqual(caido.hoy, "2026-12-18", "ni el fallback de red pinta ayer");
    assert.ok(caido.error);
    const hoy = { ok: true, hoy: "2026-12-19", desde: "2026-12-19", hasta: "2026-12-19", periodo: "hoy", actual: { ventaSinIva: 12 } };
    const fresco = await D.leerOPedir("getDashboard", { periodo: "hoy" }, async () => hoy);
    assert.equal(fresco.hoy, "2026-12-19");
    assert.equal(fresco.desde, "2026-12-19");
    D.poner("getDashboardHoy", {}, { hoy: { tickets: 3 }, fecha: "2026-12-18", semana: { dias: [] } });
    const hoyViejo = await D.leerOPedir("getDashboardHoy", {}, async () => ({ error: "sin red", red: true, transitorio: true }));
    assert.ok(hoyViejo.error);
    assert.equal((hoyViejo as { fecha?: string }).fecha, undefined);
  });
});

function semillaMigo(db: MemoryDb) {
  db.tables.set("catalogo", [
    { sku: "SUNSU-HT-002", subtotal: 20, precio_compra: 8, producto_servicio: "Serum" },
    { sku: "SUNSU-01", subtotal: 56.52, producto_servicio: "Facial S.O.S" },
    { sku: "SUNSU-ML-001", subtotal: 100, total_con_iva: 115, precio_compra: 80, producto_servicio: "PDRN" },
  ]);
  db.tables.set("erp_productos", []);
  db.tables.set("beta_migo_facturas", [
    { factura: "001-001-1", fecha: "2026-04-10", cliente: "Ana Paz", subtotal: 76.52, total: 88, formas_pago: [{ forma: "Tarjeta", valor: 88 }] },
    { factura: "001-001-2", fecha: "2026-04-11", cliente: "CONSUMIDOR FINAL", subtotal: 40, total: 46, formas_pago: [{ forma: "Efectivo", valor: 46 }] },
  ]);
  db.tables.set("beta_migo_lineas", [
    { factura: "001-001-1", codigo: "SUNSU-01", producto: "FACIAL SUNSU S.O.S", tipo: "facial", cantidad: 1, subtotal: 56.52 },
    { factura: "001-001-1", codigo: "SUNSU-HT-002", producto: "Serum", tipo: "producto", cantidad: 1, subtotal: 20 },
    { factura: "001-001-2", codigo: "SUNSU-HT-002", producto: "Serum", tipo: "producto", cantidad: 2, subtotal: 40 },
  ]);
  db.tables.set("tickets", [
    { id: 1, sheet_row: 2, timestamp: "2026-04-10T15:00:00Z", estimado: 88, facial_hecho: "SUNSU-01 Facial", atendido_por: "Andrea", nombre: "Ana", apellido: "Paz", id_3: "1711" },
    { id: 2, sheet_row: 3, timestamp: "2026-05-02T15:00:00Z", estimado: 23, atendido_por: "Andrea", nombre: "Luz", apellido: "Vera", id_3: "1722", productos: "SUNSU-HT-002 x1" },
    { id: 3, sheet_row: 4, timestamp: "2026-12-19T15:00:00Z", estimado: 230, atendido_por: "Andrea", nombre: "Luz", apellido: "Vera", id_3: "1722", ml_001: 2 },
    { id: 4, sheet_row: 5, timestamp: "2026-12-18T15:00:00Z", estimado: 115, facial_hecho: "SUNSU-01 Facial", atendido_por: "Andrea", nombre: "Mia", apellido: "Sol", id_3: "1733" },
  ]);
}

describe("getDashboard no lee Migo fuera del corte y no cambia los números", () => {
  it("hoy/semana/mes de diciembre 2026 no tocan beta_migo_facturas ni beta_migo_lineas", async () => {
    const ahora = new Date("2026-12-19T16:00:00Z");
    for (const periodo of ["hoy", "semana", "mes"] as const) {
      const db = new SpyDb();
      semillaMigo(db);
      const R = rangos(periodo, "2026-12-19");
      const ven = ventanaDashboard(periodo, R);
      assert.equal(necesitaMigo(ven.desde), false, periodo + " ventana " + ven.desde);
      assert.ok(ven.desde >= CORTE_MIGO);
      db.alls = [];
      const d = await calcularDashboard(db, ahora, { periodo }) as Row;
      assert.equal(d.hoy, "2026-12-19");
      assert.equal(db.alls.includes("beta_migo_facturas"), false, periodo + " leyó facturas Migo");
      assert.equal(db.alls.includes("beta_migo_lineas"), false, periodo + " leyó líneas Migo");
    }
  });

  it("saltar Migo en un periodo posterior al corte deja exactamente los mismos números", async () => {
    const ahora = new Date("2026-12-19T16:00:00Z");
    const conMigo = new MemoryDb();
    semillaMigo(conMigo);
    const sinTablas = new MemoryDb();
    semillaMigo(sinTablas);
    sinTablas.tables.set("beta_migo_facturas", []);
    sinTablas.tables.set("beta_migo_lineas", []);
    const a = await calcularDashboard(conMigo, ahora, { periodo: "hoy" }) as Row;
    const b = await calcularDashboard(sinTablas, ahora, { periodo: "hoy" }) as Row;
    const nums = (d: Row) => {
      const act = d.actual as Row, ant = d.anterior as Row, cp = d.compras as Row;
      return {
        tickets: act.tickets, ventaSinIva: act.ventaSinIva, ventaConIva: act.ventaConIva,
        faciales: act.faciales, productosN: act.productosN, valProd: act.valProd,
        prevVenta: ant.ventaSinIva, prevTickets: ant.tickets,
        compras: cp.actual, historia: (d.historia as Row[]).map((h) => h.venta),
        vc: (d.ventasCompras as Row[]).map((x) => x.ventas),
      };
    };
    assert.deepEqual(nums(a), nums(b));
    assert.equal((a.actual as Row).tickets, 1);
    assert.equal((a.actual as Row).ventaSinIva, 200);
    assert.equal((a.fuentes as Row).conMigo, false);
  });

  it("un rango que cruza abril 2026 sí lee Migo y conserva tickets/venta", async () => {
    const db = new SpyDb();
    semillaMigo(db);
    db.alls = [];
    const d = await calcularDashboard(db, new Date("2026-05-10T15:00:00Z"), { periodo: "rango", desde: "2026-04-01", hasta: "2026-05-31" }) as Row;
    assert.equal(db.alls.includes("beta_migo_facturas"), true);
    assert.equal(db.alls.includes("beta_migo_lineas"), true);
    assert.equal((d.fuentes as Row).conMigo, true);
    assert.equal((d.actual as Row).tickets, 3);
    assert.equal((d.actual as Row).ventaConIva, 157);
  });

  it("dos getDashboard simultáneos del mismo isolate reusan una sola ejecución", async () => {
    const db = new SpyDb();
    semillaMigo(db);
    db.tables.set("sesiones", [{ token: "adm", uid: "emi", rol: "super_admin", exp: "2099-01-01T00:00:00.000Z" }]);
    db.tables.set("usuarios", [{ id: "emi", nombre: "Emi", short: "Emi", rol: "super_admin", bloqueado: false }]);
    const ctx = { db, now: new Date("2026-12-19T16:00:00Z"), env: {} as Record<string, string | undefined>, fetchImpl: fetch, legacyLogin: async () => ({}) };
    db.alls = [];
    const [a, b] = await Promise.all([
      handle("getDashboard", { token: "adm", periodo: "hoy" }, ctx) as Promise<Row>,
      handle("getDashboard", { token: "adm", periodo: "hoy" }, ctx) as Promise<Row>,
    ]);
    assert.equal(a.ok, true);
    assert.equal(b.ok, true);
    assert.equal((a.actual as Row).ventaSinIva, (b.actual as Row).ventaSinIva);
    const lecturasTickets = db.alls.filter((t) => t === "tickets").length;
    assert.ok(lecturasTickets <= 2, "no debe recalcular el dashboard dos veces en paralelo: " + lecturasTickets);
    const c = await calcularDashboardCached(db, ctx.now, { periodo: "hoy" }) as Row;
    assert.equal((c.actual as Row).tickets, (a.actual as Row).tickets);
  });
});
