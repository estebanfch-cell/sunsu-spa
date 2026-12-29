// DEV-165 (Emilia 29/12): «Paquete dividido» — un paquete de 6 en UN ticket repartido en dos partes, cada una con su
// facial, sus sesiones y su clienta (la misma u otra). Una línea de venta con el SKU del x6; dos paquetes en Paquetes.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { MemoryDb } from "./db.ts";
import { handle } from "./handlers.ts";
import "./tickets_beta_api.ts";
import "./ticket_edicion_api.ts";
import { leerDividido, parteSesionHoy } from "./paquete_dividido.ts";
import { asegurarPaquetesVenta } from "./paquete_venta.ts";
import { paquetesDe } from "./ventas.ts";
import type { Row } from "./domain.ts";
import type { Ctx } from "./lib.ts";

const CAT: Row[] = [
  { sku: "SUNSU-48", producto_servicio: "x6 Facial Reset 3x1", pvp: 484.5, tipo: "paquete", activo: true },
  { sku: "SUNSU-44", producto_servicio: "x3 Facial Reset 3x1", pvp: 256.5, tipo: "paquete", activo: true },
  { sku: "SUNSU-58", producto_servicio: "x3 Facial K-Lift", pvp: 256.5, tipo: "paquete", activo: true },
  { sku: "SUNSU-40", producto_servicio: "Facial Reset 3x1", pvp: 95, tipo: "facial", activo: true },
  { sku: "SUNSU-57", producto_servicio: "Facial K-Lift", pvp: 95, tipo: "facial", activo: true },
];
function db0(): MemoryDb {
  const db = new MemoryDb();
  db.tables.set("sesiones", [
    { token: "adm", uid: "admin", rol: "admin", name: "Emilia", exp: "2099-01-01T00:00:00.000Z" },
    { token: "cos", uid: "cos", rol: "cosmetologa", name: "Evelyn Toapanta", exp: "2099-01-01T00:00:00.000Z" },
  ]);
  db.tables.set("usuarios", [{ id: "admin", nombre: "Emilia", short: "Emilia", rol: "admin" }, { id: "cos", nombre: "Evelyn Toapanta", short: "Evelyn", rol: "cosmetologa" }]);
  for (const t of ["tickets", "beta_tickets", "beta_ticket_lineas", "beta_migo_borradores", "log_acciones", "app_modulos", "beta_gift_ajustes", "app_kv", "paquetes", "beta_paquete_ajustes", "clientas_registro", "beta_clientes", "gift_cards", "cosmetologas"]) db.tables.set(t, []);
  db.tables.set("catalogo", CAT.map((c) => ({ ...c })));
  db.tables.set("clientas_registro", [{ sheet_row: 5, cedula: "1712345675", nombre: "María Lorena", apellido: "Pasquel" }]);
  return db;
}
const h = (db: MemoryDb, accion: string, p: Row, token = "adm") => {
  const ctx = { db, now: new Date("2026-12-29T20:00:00Z"), env: {}, fetchImpl: fetch, legacyLogin: async () => ({}), token } as unknown as Ctx;
  return handle(accion, { token, ...p }, ctx as never) as Promise<Row>;
};
const DIV_DOS_CLIENTAS = {
  activo: true, sku6: "SUNSU-48", nombre6: "x6 Facial Reset 3x1", precio6: 484.5,
  partes: [
    { facial_sku: "SUNSU-40", facial_nombre: "Facial Reset 3x1", sesiones: 3, misma: true },
    { facial_sku: "SUNSU-57", facial_nombre: "Facial K-Lift", sesiones: 3, misma: false, nombre: "Verónica", apellido: "Salas Mora", cedula: "1798765432", crear_clienta: true },
  ],
};
const BASE = { cedula: "1712345675", nombre: "María Lorena", apellido: "Pasquel", estimado: 484.5, cosmetologa: "Evelyn Toapanta", ignorar_borrador: true, pack6: "SUNSU-48 x6 Facial Reset 3x1", pack6_sku: "SUNSU-48", cobrado: true };

describe("DEV-165 · leer el reparto", () => {
  it("por defecto válido 3 + 3; rechaza sumas distintas de 6 y faciales desconocidos", () => {
    const ok = leerDividido({ paquete_dividido: DIV_DOS_CLIENTAS, nombre: "María Lorena", apellido: "Pasquel", cedula: "1712345675" }, "SUNSU-48");
    assert.ok(ok && !("error" in ok));
    if (ok && !("error" in ok)) {
      assert.deepEqual(ok.partes.map((x) => [x.pack3_sku, x.sesiones, x.nombre, x.valor]), [["SUNSU-44", 3, "María Lorena", 242.25], ["SUNSU-58", 3, "Verónica", 242.25]]);
    }
    const mal = leerDividido({ paquete_dividido: { ...DIV_DOS_CLIENTAS, partes: [{ facial_sku: "SUNSU-40", sesiones: 2 }, { facial_sku: "SUNSU-57", sesiones: 3 }] } }, "SUNSU-48");
    assert.match(String((mal as Row).error), /sumar 6/);
    const f = leerDividido({ paquete_dividido: { ...DIV_DOS_CLIENTAS, partes: [{ facial_sku: "SUNSU-99", sesiones: 3 }, { facial_sku: "SUNSU-57", sesiones: 3 }] } }, "SUNSU-48");
    assert.match(String((f as Row).error), /facial/);
    assert.equal(leerDividido({}, "SUNSU-48"), null);
  });
  it("2 + 4 reparte el valor proporcional", () => {
    const ok = leerDividido({ paquete_dividido: { ...DIV_DOS_CLIENTAS, partes: [{ facial_sku: "SUNSU-40", sesiones: 2, misma: true }, { facial_sku: "SUNSU-57", sesiones: 4, misma: true }] }, nombre: "Ana" }, "SUNSU-48");
    assert.ok(ok && !("error" in ok));
    if (ok && !("error" in ok)) assert.deepEqual(ok.partes.map((x) => x.valor), [161.5, 323]);
  });
});

describe("DEV-165 · crear ticket con paquete de 6 dividido entre dos clientas", () => {
  it("una sola venta del x6 y dos paquetes de 3, cada uno a nombre de su clienta", async () => {
    const db = db0();
    const r = await h(db, "crearTicket", { ...BASE, paquete_dividido: DIV_DOS_CLIENTAS, idem: "d1" });
    assert.equal(r.ok, true, JSON.stringify(r));
    const tk = (await db.all("tickets"))[0];
    assert.equal(tk.compra_pack_6, "SUNSU-48 x6 Facial Reset 3x1");
    assert.equal(s0(tk.compra_pack_3), "");
    assert.equal(Number(tk.estimado), 484.5);
    const P = (await db.all("paquetes")).filter((p) => !p.borrado_at);
    assert.equal(P.length, 2, JSON.stringify(P));
    const a = P.find((p) => p.sku === "SUNSU-44")!, b = P.find((p) => p.sku === "SUNSU-58")!;
    assert.equal((a.nombres + " " + a.apellidos).trim(), "María Lorena Pasquel");
    assert.equal((b.nombres + " " + b.apellidos).trim(), "Verónica Salas Mora");
    assert.equal(b.cedula, "1798765432");
    assert.equal((a.orig as Row).ticket, tk.beta_num);
    assert.equal((b.orig as Row).so_num, tk.so_num);
    assert.equal((a.orig as Row).valor_proporcional, 242.25);
    const div = (tk.orig as Row).paquete_dividido as Row;
    assert.equal((div.partes as Row[]).length, 2);
    assert.ok((div.partes as Row[]).every((x) => x.codigo));
    assert.equal((r.paquetes_divididos as Row[]).length, 2);
    // La segunda clienta, que no existía, ya tiene ficha en Clientes.
    assert.ok((await db.all("clientas_registro")).some((c) => c.cedula === "1798765432"));
    // Cada paquete aparece en la ficha de su clienta.
    const pa = await paquetesDe(db as never, "1712345675", "maria lorena pasquel");
    const pb = await paquetesDe(db as never, "1798765432", "veronica salas mora");
    assert.deepEqual(pa.map((p) => p.sku), ["SUNSU-44"]);
    assert.deepEqual(pb.map((p) => p.sku), ["SUNSU-58"]);
    assert.equal(pa[0].total, 3); assert.equal(pb[0].total, 3);
    // El detalle del ticket muestra la venta del x6 y los dos paquetes.
    const v = await h(db, "tk_get", { clave: tk.so_num });
    assert.equal(v.ok, true, JSON.stringify(v));
    const lp = (v.lineas as Row[]).filter((l) => l.tipo === "paquete");
    assert.equal(lp.length, 1); assert.equal(String(lp[0].sku).replace("SUNSU-", ""), "48");
    assert.equal(((v.paquete as Row).delTicket as Row[]).length, 2, JSON.stringify(v.paquete));
    assert.ok(v.paquete_dividido);
    // Volver a asegurar paquetes (edición / cuadre) no crea además el paquete de 6.
    await asegurarPaquetesVenta({ db } as never, "test", tk, [{ tipo: "paquete", sku: "48", nombre: "x6 Facial Reset 3x1", cantidad: 1, precio_unit: 484.5 }]);
    assert.equal((await db.all("paquetes")).filter((p) => !p.borrado_at).length, 2);
  });
  it("sesión de hoy: se descarga en el paquete de la clienta del ticket", async () => {
    const db = db0();
    const r = await h(db, "crearTicket", { ...BASE, facial: "SUNSU-40 Facial Reset 3x1", paqPick: { fila: "nuevo", idx: 0, total: 6 }, colQ: "SI, 1/6", paquete_dividido: DIV_DOS_CLIENTAS, idem: "d2" });
    assert.equal(r.ok, true, JSON.stringify(r));
    const P = await db.all("paquetes");
    const a = P.find((p) => p.sku === "SUNSU-44")!, b = P.find((p) => p.sku === "SUNSU-58")!;
    assert.equal(a.uso_1 === true || !!a.fecha_1, true, JSON.stringify(a));
    assert.equal(b.uso_1 === true || !!b.fecha_1, false);
  });
  it("reparto inválido: no se crea el ticket", async () => {
    const db = db0();
    const r = await h(db, "crearTicket", { ...BASE, paquete_dividido: { ...DIV_DOS_CLIENTAS, partes: [{ facial_sku: "SUNSU-40", sesiones: 4, misma: true }, { facial_sku: "SUNSU-57", sesiones: 4, misma: true }] }, idem: "d3" });
    assert.match(String(r.error), /sumar 6/);
    assert.equal((await db.all("tickets")).length, 0);
  });
  it("sin dividir sigue creando un solo paquete de 6", async () => {
    const db = db0();
    const r = await h(db, "crearTicket", { ...BASE, idem: "d4" });
    assert.equal(r.ok, true, JSON.stringify(r));
    const P = await db.all("paquetes");
    assert.equal(P.length, 1); assert.equal(P[0].sku, "SUNSU-48");
  });
  it("parteSesionHoy elige la parte de la clienta del ticket con su facial", () => {
    const div = { sku6: "SUNSU-48", nombre6: "", precio6: 484.5, partes: [
      { facial_sku: "SUNSU-57", fila: 1, nombre: "Verónica", apellido: "Salas", cedula: "1798765432" },
      { facial_sku: "SUNSU-40", fila: 2, nombre: "María Lorena", apellido: "Pasquel", cedula: "1712345675" },
    ] } as never;
    assert.equal(parteSesionHoy(div, { id_3: "1712345675", nombre: "María Lorena", apellido: "Pasquel" }, "SUNSU-40 Facial Reset")!.fila, 2);
  });
});

describe("DEV-165 · editar ticket: dividir un paquete de 6 ya vendido", () => {
  it("la admin divide desde el formulario: se crean las dos partes y el paquete de 6 sin uso queda anulado", async () => {
    const db = db0();
    const c = await h(db, "crearTicket", { ...BASE, idem: "e1" });
    assert.equal(c.ok, true, JSON.stringify(c));
    const tk = (await db.all("tickets"))[0];
    assert.equal((await db.all("paquetes")).length, 1);
    const e = await h(db, "tk_edicion_pedir", { clave: tk.so_num, form: { ...BASE, paquete_dividido: DIV_DOS_CLIENTAS }, motivo: "" });
    assert.equal(e.ok, true, JSON.stringify(e));
    const P = await db.all("paquetes");
    const vivos = P.filter((p) => !p.borrado_at && ((p.orig as Row) || {}).anulado !== true);
    assert.deepEqual(vivos.map((p) => p.sku).sort(), ["SUNSU-44", "SUNSU-58"], JSON.stringify(P));
    const tk2 = (await db.all("tickets"))[0];
    assert.equal(((tk2.orig as Row).paquete_dividido as Row).sku6, "SUNSU-48");
    // Segunda edición cambiando la parte B: reutiliza los mismos dos paquetes.
    const e2 = await h(db, "tk_edicion_pedir", { clave: tk.so_num, form: { ...BASE, paquete_dividido: { ...DIV_DOS_CLIENTAS, partes: [DIV_DOS_CLIENTAS.partes[0], { ...DIV_DOS_CLIENTAS.partes[1], facial_sku: "SUNSU-52", facial_nombre: "Facial de Ginseng" }] } } });
    assert.equal(e2.ok, true, JSON.stringify(e2));
    const vivos2 = (await db.all("paquetes")).filter((p) => !p.borrado_at && ((p.orig as Row) || {}).anulado !== true);
    assert.equal(vivos2.length, 2, JSON.stringify(await db.all("paquetes")));
  });
});

async function comisionPaquetes(div: boolean, pd = false) {
  const db = db0();
  db.tables.set("cosmetologas", [{ id: "andrea", nombre: "Andrea Robles", patron: "andrea%", es_cosmetologa: true, activa: true }]);
  db.tables.set("catalogo", [{ sku: "SUNSU-48", producto_servicio: "x6 Facial Reset 3x1", pvp: 484.5, subtotal: 421.30, tipo: "PAQUETE", activo: true, orig: {} }]);
  const r = await h(db, "crearTicket", { ...BASE, cosmetologa: "Andrea Robles", ...(div ? { paquete_dividido: DIV_DOS_CLIENTAS } : {}), ...(pd ? { notas: "Pago Directo EGB" } : {}), idem: "k" + div + pd });
  assert.equal(r.ok, true, JSON.stringify(r));
  const c = await h(db, "getComisionesTabla", { desde: "2026-12-26", hasta: "2026-12-29", persona: "Andrea Robles" });
  const f = (c.filas as Row[]).find((x) => x.concepto === "Paquetes")!;
  return { total: Number(f.total), paquetes: Number((c.detalle as Row).paquetes), det: (c.detalle as Row).paquetesDet as Row[] };
}

describe("DEV-165 · comisión del paquete dividido", () => {
  it("cuenta como UN paquete de 6 sobre su subtotal sin IVA, igual que un x6 sin dividir", async () => {
    const normal = await comisionPaquetes(false), div = await comisionPaquetes(true);
    assert.equal(normal.paquetes, 1);
    assert.equal(div.paquetes, 1, "un solo paquete vendido, no dos");
    assert.equal(div.total, normal.total);
    assert.equal(div.total, 21.07, "5 % de $421.30");
    assert.equal(div.det.length, 1);
    assert.match(String(div.det[0].nota), /5% de \$421\.30/);
  });
  it("pago directo: $0 y no cuenta", async () => {
    const pd = await comisionPaquetes(true, true);
    assert.equal(pd.total, 0); assert.equal(pd.paquetes, 0);
  });
  it("2 + 4: los paquetes quedan con 2 y 4 sesiones", async () => {
    const db = db0();
    const r = await h(db, "crearTicket", { ...BASE, idem: "s24", paquete_dividido: { ...DIV_DOS_CLIENTAS, partes: [{ facial_sku: "SUNSU-40", sesiones: 2, misma: true }, { ...DIV_DOS_CLIENTAS.partes[1], sesiones: 4 }] } });
    assert.equal(r.ok, true, JSON.stringify(r));
    const { paquetesDe } = await import("./ventas.ts");
    const pa = await paquetesDe(db as never, "1712345675", "maria lorena pasquel");
    const pb = await paquetesDe(db as never, "1798765432", "veronica salas mora");
    assert.equal(pa[0].total, 2); assert.equal(pb[0].total, 4);
  });
});

describe("DEV-165 · pantalla", () => {
  const root = new URL("../../../", import.meta.url);
  it("el formulario tiene «Paquete dividido» y manda el reparto; caché PWA subida", () => {
    const bs = readFileSync(new URL("beta-screens.js", root), "utf8");
    assert.match(bs, /Paquete dividido/);
    assert.match(bs, /paquete_dividido: \(typeof window\._pdvPayload/);
    assert.match(bs, /cl_buscar/);
    const idx = readFileSync(new URL("index.html", root), "utf8");
    const sw = readFileSync(new URL("sw.js", root), "utf8");
    assert.match(idx, /beta-screens\.js\?v=20261229paqdiv/);
    const c = /window\.SUNSU_CACHE = "([^"]+)"/.exec(idx)![1];
    assert.match(sw, new RegExp('const CACHE = "' + c + '"'));
    assert.equal(c, "sunsu-2026-12-29-PAQDIV");
  });
});
function s0(v: unknown) { return v == null ? "" : String(v); }
