// 18/12/2026: un reinicio de Postgres dejó a Alejandra viendo «No hay nada por recibir»
// mientras Emilia sí veía RST-2026-0010..0013. rcp_lista no puede tragar el error de BD,
// y el front no puede pintar esa lista vacía ni quedarse con una caché vieja.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import vm from "node:vm";
import { MemoryDb } from "./db.ts";
import { handle } from "./handlers.ts";
import "./compras_api.ts";
import "./compras_beta_api.ts";
import "./recepciones_api.ts";
import "./consignacion_beta_api.ts";
import "./actas_api.ts";
import { ErrorTransitorio, MSG_DATOS } from "./upstream.ts";
import { tablaAusente } from "./recepciones_api.ts";

const root = new URL("../../../", import.meta.url);
const file = (f: string) => readFileSync(new URL(f, root), "utf8");
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));

function semilla() {
  const db = new MemoryDb();
  db.tables.set("sesiones", [{ token: "adm", uid: "admin", rol: "admin", name: "Emilia", exp: "2099-01-01T00:00:00.000Z" }]);
  db.tables.set("usuarios", [{ id: "admin", nombre: "Emilia", rol: "admin" }]);
  db.tables.set("erp_bodegas", [{ id: "11111111-1111-4111-8111-111111111111", codigo: "VENTA", nombre: "Venta", tipo: "venta", activa: true }]);
  db.tables.set("erp_proveedores", [{ id: "p1", nombre: "Allskin Company", activo: true }]);
  db.tables.set("erp_productos", [{ id: "a2", sku: "AS-002", nombre: "Eyenlip 2", costo_promedio: 5, activo: true, uso: "venta" }]);
  db.tables.set("erp_oc", [{ id: "oc1", numero: "OC-1", fecha: "2026-12-18", tipo: "compra", estado: "enviada", proveedor_id: "p1" }]);
  db.tables.set("erp_oc_lineas", [{ id: "l1", oc_id: "oc1", producto_id: "a2", cantidad: 4, recibido: 0, no_recibido: 0, orden: 1 }]);
  db.tables.set("beta_consig_restock", [{
    id: "rst-10", numero: "RST-2026-0010", proveedor_id: "p1", estado: "abierta",
    created_at: "2026-12-18T12:00:00.000Z", lineas: [{ producto_id: "a2", sku: "AS-002", nombre: "Eyenlip 2", cantidad: 3, recibido: 0 }],
  }]);
  for (const t of ["erp_recepciones", "erp_recepcion_lineas", "beta_actas", "catalogo", "cabina_inventario", "proveedores", "log_acciones"]) db.tables.set(t, []);
  return db;
}

const h = (db: MemoryDb, action: string, p: Record<string, unknown> = {}) =>
  handle(action, { token: "adm", ...p }, { db, now: new Date("2026-12-18T15:00:00Z"), env: {}, fetchImpl: fetch, legacyLogin: async () => ({}), token: "adm" } as never) as Promise<Record<string, unknown>>;

function fallarTabla(db: MemoryDb, tabla: string, err: Error) {
  const orig = db.all.bind(db);
  db.all = async (t: string) => {
    if (t === tabla) throw err;
    return orig(t);
  };
}

describe("rcp_lista no traga errores de BD", () => {
  it("si beta_consig_restock falla por timeout, rcp_lista devuelve error y no items vacíos", async () => {
    const db = semilla();
    fallarTabla(db, "beta_consig_restock", new ErrorTransitorio());
    const r = await h(db, "rcp_lista");
    assert.equal(r.ok, undefined);
    assert.equal(r.error, MSG_DATOS);
    assert.equal(r.transitorio, true);
    assert.equal(r.items, undefined);
  });

  it("si erp_oc falla por corte de red, rcp_lista devuelve error y no { ok:true, items:[] }", async () => {
    const db = semilla();
    fallarTabla(db, "erp_oc", Object.assign(new Error("connect ETIMEDOUT"), { transitorio: true, red: true }));
    const r = await h(db, "rcp_lista");
    assert.notEqual(r.ok, true);
    assert.ok(r.error);
    assert.equal(Array.isArray(r.items) && (r.items as unknown[]).length === 0, false);
  });

  it("con la base sana lista la OC y el RST abiertos", async () => {
    const db = semilla();
    const r = await h(db, "rcp_lista");
    assert.equal(r.ok, true);
    const ids = ((r.items || []) as { id: string }[]).map((x) => x.id);
    assert.ok(ids.includes("oc1"));
    assert.ok(ids.includes("rst:rst-10"));
  });

  it("tabla inexistente (42P01) sí puede devolver [] en esa tabla; un 503 no", async () => {
    assert.equal(tablaAusente(Object.assign(new Error('relation "beta_consig_restock" does not exist'), { code: "42P01" })), true);
    assert.equal(tablaAusente(new ErrorTransitorio()), false);
    const db = semilla();
    fallarTabla(db, "beta_consig_restock", Object.assign(new Error('relation "beta_consig_restock" does not exist'), { code: "42P01" }));
    const r = await h(db, "rcp_lista");
    assert.equal(r.ok, true);
    const ids = ((r.items || []) as { id: string }[]).map((x) => x.id);
    assert.ok(ids.includes("oc1"));
    assert.ok(!ids.includes("rst:rst-10"));
  });
});

describe("mc-datos: Recepciones en vivo y sin caché envenenada", () => {
  const datosSrc = file("mc-datos.js");
  function montar(cuentaIni = "ale") {
    let cuenta = cuentaIni;
    const ctx: Record<string, unknown> = {
      console, setTimeout, clearTimeout, Promise, JSON, Date, Math, Object, Array, String, Number, Map, Set, Error,
    };
    ctx.window = ctx;
    ctx.sunsuCuentaCache = () => cuenta;
    ctx.sunsuEsLectura = (a: string) => /(_lista|_list|_historial|_get)$/.test(a);
    vm.createContext(ctx);
    vm.runInContext(datosSrc, ctx);
    return {
      D: ctx.SunsuDatos as {
        hidratar: () => Promise<void>;
        nuevaRuta: () => void;
        leerOPedir: (a: string, b: Record<string, unknown>, red: (a: string, b: Record<string, unknown>) => Promise<unknown>) => Promise<Record<string, unknown>>;
        poner: (a: string, b: Record<string, unknown>, d: unknown) => void;
        olvidar: (a: string) => void;
        _mem: Map<string, { t: number; d: Record<string, unknown> }>;
        _clave: (cu: string, a: string, b: Record<string, unknown>) => string;
      },
      ctx,
    };
  }

  it("aunque haya copia local, rcp_lista espera la respuesta fresca del servidor", async () => {
    const m = montar();
    await m.D.hidratar();
    m.D.nuevaRuta();
    await m.D.leerOPedir("rcp_lista", {}, async () => ({ ok: true, items: [{ id: "vieja" }], recibidas: [] }));
    let n = 0;
    const d = await m.D.leerOPedir("rcp_lista", {}, async () => {
      n++;
      await tick(15);
      return { ok: true, items: [{ id: "RST-2026-0010" }, { id: "RST-2026-0011" }], recibidas: [] };
    });
    assert.equal(n, 1);
    assert.equal((d.items as { id: string }[]).length, 2);
    assert.equal((d.items as { id: string }[])[0].id, "RST-2026-0010");
  });

  it("un error o una respuesta sin ok:true no pisa la copia previa", async () => {
    const m = montar();
    await m.D.hidratar();
    m.D.nuevaRuta();
    const buena = { ok: true, items: [{ id: "RST-2026-0010" }], recibidas: [] };
    await m.D.leerOPedir("rcp_lista", {}, async () => buena);
    const k = m.D._clave("ale", "rcp_lista", {});
    m.D.poner("rcp_lista", {}, { error: MSG_DATOS, transitorio: true, red: true });
    assert.equal((m.D._mem.get(k)!.d.items as { id: string }[])[0].id, "RST-2026-0010");
    m.D.poner("rcp_lista", {}, { items: [], recibidas: [] });
    assert.equal((m.D._mem.get(k)!.d.items as { id: string }[])[0].id, "RST-2026-0010");
    const d = await m.D.leerOPedir("rcp_lista", {}, async () => ({ ok: true, items: [], recibidas: [] }));
    // éxito real con lista vacía sí se acepta (no hay nada por recibir de verdad)
    assert.equal(d.ok, true);
    assert.equal((d.items as unknown[]).length, 0);
  });

  it("si el servidor falla y la copia previa está vacía, no finge «nada por recibir»", async () => {
    const m = montar();
    await m.D.hidratar();
    m.D.nuevaRuta();
    await m.D.leerOPedir("rcp_lista", {}, async () => ({ ok: true, items: [], recibidas: [] }));
    const d = await m.D.leerOPedir("rcp_lista", {}, async () => ({ error: MSG_DATOS, transitorio: true, red: true }));
    assert.ok(d.error);
    assert.notEqual(d.ok, true);
    assert.equal(d.items, undefined);
  });

  it("si el servidor falla y había órdenes, devuelve esa copia (no una lista vacía)", async () => {
    const m = montar();
    await m.D.hidratar();
    m.D.nuevaRuta();
    await m.D.leerOPedir("rcp_lista", {}, async () => ({ ok: true, items: [{ id: "RST-2026-0012" }], recibidas: [] }));
    const d = await m.D.leerOPedir("rcp_lista", {}, async () => ({ error: "504 gateway", transitorio: true, red: true }));
    assert.equal(d.error, undefined);
    assert.equal((d.items as { id: string }[])[0].id, "RST-2026-0012");
  });

  it("olvidar borra rcp_lista y rcp_get para recargar tras rcp_recibir", async () => {
    const m = montar();
    await m.D.hidratar();
    await m.D.leerOPedir("rcp_lista", {}, async () => ({ ok: true, items: [{ id: "x" }], recibidas: [] }));
    await m.D.leerOPedir("rcp_get", { id: "x" }, async () => ({ ok: true, oc: { id: "x" }, grupos: [] }));
    m.D.olvidar("rcp_lista");
    m.D.olvidar("rcp_get");
    assert.equal([...m.D._mem.keys()].some((k) => k.includes("|rcp_lista|") || k.includes("|rcp_get|")), false);
  });
});

describe("mc-recepciones: vivo, reintento y sin celebración falsa", () => {
  const js = file("mc-recepciones.js");
  it("pide rcp_lista / rcp_get en fresco, invalida tras recibir y reintenta si falla", () => {
    assert.match(js, /fresco:\s*true/);
    assert.match(js, /olvidar\("rcp_lista"\)/);
    assert.match(js, /olvidar\("rcp_get"\)/);
    assert.match(js, /data-sunsu-reintentar/);
    assert.match(js, /visibilitychange/);
    assert.match(js, /K\.listaOk/);
    assert.match(js, /No se pudo cargar Recepciones/);
  });
  it("«No hay nada por recibir» solo si la lista cargó bien", () => {
    assert.match(js, /K\.listaOk \? '<tr><td colspan="7" class="mccf-sub">No hay nada por recibir 🎉/);
    assert.match(js, /K\.listaOk \? '<p class="mccf-sub">No hay nada por recibir 🎉/);
  });
  it("versión de caché y scripts de Recepciones", () => {
    assert.match(file("sw.js"), /const CACHE = "sunsu-2026-12-23-PAGO-DIRECTO-SALDO"/);
    assert.match(file("index.html"), /window\.SUNSU_CACHE = "sunsu-2026-12-23-PAGO-DIRECTO-SALDO"/);
    assert.match(file("index.html"), /mc-datos\.js\?v=20261219fastapi/);
    assert.match(file("index.html"), /mc-recepciones\.js\?v=20261218rcp/);
  });
});
