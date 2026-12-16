// Cajas de gift card: cada física de una conversión cobra una INV-123 ($3 con IVA).
// La pantalla concatenaba T.paq2gcSlots, que es la misma lista activa, y cobraba el doble
// (3 físicas → 6 cajas, $18 en vez de $9; el total del ticket $193.50 en vez de $184.50).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import vm from "node:vm";
import { corregirCajasGiftPayload, cajasFisicasDeSlots, PRECIO_CAJA_CON_IVA } from "./caja_gift_ticket.ts";
import { productQtys, type Row } from "./domain.ts";
import { esSinControlStock } from "./alias_migo.ts";
import { MemoryDb } from "./db.ts";
import { handle } from "./handlers.ts";
import type { Ctx } from "./lib.ts";

const root = new URL("../../../", import.meta.url);
const js = readFileSync(new URL("beta-screens.js", root), "utf8");
const handlers = readFileSync(new URL("handlers.ts", import.meta.url), "utf8");

type Slot = { codigo: string; gcFila: unknown; tipo: string };

function bloquePantalla(): string {
  const a = js.indexOf("function _allReservedFilas(");
  const b = js.indexOf("function notasConvPaqueteGC(");
  const c = js.indexOf("function selPaqGCTipo(");
  const d = js.indexOf("/* TK188:");
  const e = js.indexOf("function _cajaGiftKeys(");
  const f = js.indexOf("function toggleCajaGift(");
  assert.ok(a > 0 && b > a && c > b && d > c && e > d && f > e, "bloques de conversión y de cajas");
  return js.slice(a, b) + "\n" + js.slice(c, d) + "\n" + js.slice(e, f);
}

/** Misma cuenta que el desglose del ticket: unitario sin IVA, subtotal, IVA y total con IVA. */
function desglose(cant: number, pvp = 3) {
  const unit = Math.round((pvp / 1.15) * 100) / 100;
  const sub = Math.round(unit * cant * 100) / 100;
  const iva = Math.round(sub * 0.15 * 100) / 100;
  const tot = Math.round((sub + iva) * 100) / 100;
  return { unit, sub, iva, tot };
}

function montar(pack: 3 | 6) {
  const els: Record<string, { style: Record<string, string>; innerHTML: string }> = {};
  let siguiente = 207;
  const ctx: Record<string, any> = {
    T: {
      pack3: pack === 3 ? "SUNSU-18 x3 Facial Reparación" : null,
      pack6: pack === 6 ? "SUNSU-24 Pack" : null,
      paq2gc: false,
      paq2gcSlots: [],
      paq2gcSlots3: [],
      paq2gcSlots6: [],
      paq2gcN: 0,
      productos: {},
      gcVenta: { activo: false, tipo: "digital", valor: 65, caja: false, codigo: "" },
    },
    PROVS: [{ id: "inv", prods: [{ sku: "SUNSU-INV-123", n: "Caja de gift card", p: 3, _activo: true }] }],
    document: { getElementById: (id: string) => (els[id] ||= { style: {}, innerHTML: "" }) },
    APPS_SCRIPT_URL: "https://api.test/",
    toast: () => {},
    updatePreview: () => {},
    fetch: (url: string) => {
      const u = new URL(url);
      const nPed = Number(u.searchParams.get("n") || 1);
      const codigos = Array.from({ length: nPed }, () => ({ codigo: "26-" + siguiente++, fila: null }));
      return Promise.resolve({ json: () => Promise.resolve({ codigos }) });
    },
  };
  vm.createContext(ctx);
  vm.runInContext(bloquePantalla(), ctx);
  const slots = (): Slot[] => ctx.T[pack === 3 ? "paq2gcSlots3" : "paq2gcSlots6"];
  const html = (): string => (els["p2gc-slots-" + pack] || { innerHTML: "" }).innerHTML;
  const cajas = (): number => Object.keys(ctx.T.productos).reduce((a, k) => a + (Number(ctx.T.productos[k]) || 0), 0);
  return { ctx, slots, html, cajas };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

async function fisicasDeAUna(pack: 3 | 6, n: number) {
  const m = montar(pack);
  m.ctx.toggleP2GC(true, pack);
  await tick();
  m.ctx.selPaqGCTipo(0, "fisica", pack);
  for (let i = 1; i < n; i++) {
    m.ctx.agregarPaqGC(pack);
    await tick();
    m.ctx.selPaqGCTipo(i, "fisica", pack);
  }
  return m;
}

describe("pantalla · una caja por gift card física", () => {
  it("no vuelve a contar el alias paq2gcSlots y el alta manda si la venta lleva caja", () => {
    const fn = js.slice(js.indexOf("function _cajasPaq2gc("), js.indexOf("function _syncCajaGiftQty("));
    assert.match(fn, /paq2gcSlots3/);
    assert.match(fn, /paq2gcSlots6/);
    assert.doesNotMatch(fn, /paq2gcSlots\|\|\[\]/);
    assert.match(js, /gcCaja:\s*!!\(T\.gcVenta && T\.gcVenta\.caja\)/);
    const iInfo = js.indexOf("var _allGCSlots=(T.paq2gcSlots3||[])");
    const info = js.slice(iInfo, iInfo + 1400);
    assert.match(info, /Caja\(s\) física\(s\)/);
    assert.doesNotMatch(info, /paq2gcSlots\|\|/);
  });

  it("3 físicas, de a una: 3 cajas y $9.00 con IVA (no 6 / $18)", async () => {
    const m = await fisicasDeAUna(3, 3);
    assert.equal(m.slots().length, 3);
    assert.deepEqual([...m.slots().map((s) => s.codigo)], ["26-207", "26-208", "26-209"]);
    assert.ok(m.slots().every((s) => s.tipo === "fisica"));
    assert.equal(m.ctx.T.paq2gcSlots, m.ctx.T.paq2gcSlots3, "el alias sigue siendo la lista activa");
    assert.equal(m.cajas(), 3);
    assert.match(m.html(), /Cajas INV-123: 3/);
    assert.doesNotMatch(m.html(), /Cajas INV-123: 6/);
    const d = desglose(3);
    assert.equal(d.unit, 2.61);
    assert.equal(d.sub, 7.83);
    assert.equal(d.iva, 1.17);
    assert.equal(d.tot, 9);
    assert.equal(m.cajas() * 3, 9);
  });

  it("1 física + 1 digital, de a una: 1 caja", async () => {
    const m = montar(3);
    m.ctx.toggleP2GC(true, 3);
    await tick();
    m.ctx.selPaqGCTipo(0, "fisica", 3);
    m.ctx.agregarPaqGC(3);
    await tick();
    assert.equal(m.slots().filter((s) => s.tipo === "fisica").length, 1);
    assert.equal(m.slots().filter((s) => s.tipo !== "fisica").length, 1);
    assert.equal(m.cajas(), 1);
    assert.equal(m.cajas() * 3, 3);
  });

  it("3 físicas + una gift vendida con caja: 4 cajas", async () => {
    const m = await fisicasDeAUna(3, 3);
    m.ctx.T.gcVenta.caja = true;
    m.ctx.T.gcVenta.activo = true;
    m.ctx._syncCajaGiftQty();
    assert.equal(m.cajas(), 4);
    assert.equal(m.cajas() * 3, 12);
  });

  it("solo digitales: 0 cajas", async () => {
    const m = montar(3);
    m.ctx.toggleP2GC(true, 3);
    await tick();
    m.ctx.agregarPaqGC(3);
    await tick();
    m.ctx.agregarPaqGC(3);
    await tick();
    assert.equal(m.slots().length, 3);
    assert.ok(m.slots().every((s) => s.tipo !== "fisica"));
    assert.equal(m.cajas(), 0);
  });

  it("quitar una física baja una caja; un pack de 6 no se duplica", async () => {
    const m = await fisicasDeAUna(3, 2);
    assert.equal(m.cajas(), 2);
    m.ctx.quitarPaqGC(1, 3);
    assert.equal(m.slots().length, 1);
    assert.equal(m.cajas(), 1);
    const seis = await fisicasDeAUna(6, 2);
    assert.equal(seis.ctx.T.paq2gcSlots, seis.ctx.T.paq2gcSlots6);
    assert.equal(seis.cajas(), 2);
  });
});

describe("servidor · INV-123 al crear el ticket", () => {
  const fis = (cod: string, tipo = "fisica") => ({ codigo: cod, tipo });

  it("3 físicas con cantidad 6 bajan a 3 y el total pierde $9.00", () => {
    const p: Row = {
      estimado: 193.5,
      productos: { "SUNSU-INV-123": 6, "VK-012": 1 },
      paq2gcSlots3: [fis("26-207"), fis("26-208"), fis("26-209")],
      gcCaja: false,
    };
    const r = corregirCajasGiftPayload(p);
    assert.deepEqual(r, { corregido: true, antes: 6, despues: 3 });
    assert.equal((p.productos as Row)["INV-123"], 3);
    assert.equal((p.productos as Row)["SUNSU-INV-123"], undefined);
    assert.equal((p.productos as Row)["VK-012"], 1);
    assert.equal(p.estimado, 184.5);
  });

  it("1 física + 1 digital guardadas como 2 cajas (pantalla vieja, sin gcCaja) quedan en 1", () => {
    const p: Row = {
      estimado: "80.00",
      productos: { "INV-123": 2 },
      paq2gcSlots3: [fis("26-210"), { codigo: "26-211", tipo: "digital" }],
    };
    assert.equal(cajasFisicasDeSlots(p.paq2gcSlots3, []), 1);
    const r = corregirCajasGiftPayload(p);
    assert.equal(r.despues, 1);
    assert.equal((p.productos as Row)["INV-123"], 1);
    assert.equal(p.estimado, 77);
  });

  it("3 físicas + gift vendida con caja: 4, aunque la pantalla haya mandado 7", () => {
    const p: Row = {
      estimado: 200,
      gcCaja: true,
      productos: { "SUNSU-INV-123": 7 },
      paq2gcSlots3: [fis("26-207"), fis("26-208"), fis("26-209")],
    };
    const r = corregirCajasGiftPayload(p);
    assert.equal(r.despues, 4);
    assert.equal(p.estimado, 191);
    assert.equal(4 * PRECIO_CAJA_CON_IVA, 12);
  });

  it("3 físicas + caja, cantidad ya correcta: no toca el total", () => {
    const p: Row = {
      estimado: 184.5,
      gcCaja: true,
      productos: { "INV-123": 4 },
      paq2gcSlots3: [fis("26-207"), fis("26-208"), fis("26-209")],
    };
    const r = corregirCajasGiftPayload(p);
    assert.equal(r.corregido, false);
    assert.equal(p.estimado, 184.5);
    assert.equal((p.productos as Row)["INV-123"], 4);
  });

  it("solo digitales no cobran caja y no borran cajas cargadas a mano", () => {
    const p: Row = {
      estimado: 50,
      gcCaja: false,
      productos: { "INV-123": 2 },
      paq2gcSlots3: [{ codigo: "26-212", tipo: "digital" }, { codigo: "26-213", tipo: "digital" }],
    };
    const r = corregirCajasGiftPayload(p);
    assert.equal(r.corregido, false);
    assert.equal((p.productos as Row)["INV-123"], 2);
    assert.equal(p.estimado, 50);
    const suelta: Row = { estimado: 6, productos: { "INV-123": 2 } };
    assert.equal(corregirCajasGiftPayload(suelta).corregido, false);
    assert.equal((suelta.productos as Row)["INV-123"], 2);
  });

  it("el mismo código en las dos listas cuenta una caja; un extra que no es el doble no se baja", () => {
    assert.equal(cajasFisicasDeSlots([fis("26-207"), fis("26-207")], [fis("26-207")]), 1);
    const extra: Row = {
      estimado: 30,
      gcCaja: false,
      productos: { "INV-123": 5 },
      paq2gcSlots3: [fis("26-207"), fis("26-208"), fis("26-209")],
    };
    assert.equal(corregirCajasGiftPayload(extra).corregido, false);
    assert.equal((extra.productos as Row)["INV-123"], 5);
  });

  it("pago directo deja el total en 0; un % sobre el total descuenta solo la parte de las cajas de más", () => {
    const dir: Row = { estimado: 0, descuento: "Directo", gcCaja: false, productos: { "INV-123": 6 }, paq2gcSlots3: [fis("26-207"), fis("26-208"), fis("26-209")] };
    corregirCajasGiftPayload(dir);
    assert.equal((dir.productos as Row)["INV-123"], 3);
    assert.equal(dir.estimado, 0);
    const pct: Row = { estimado: 100, descuento: "Total−10%", gcCaja: false, productos: { "INV-123": 2 }, paq2gcSlots3: [fis("26-207")] };
    corregirCajasGiftPayload(pct);
    assert.equal((pct.productos as Row)["INV-123"], 1);
    assert.equal(pct.estimado, 97.3);
  });

  it("la corrección vive solo en el alta: editarTicket no la llama, y el stock de INV-123 sigue apagado", () => {
    const altas = handlers.split("corregirCajasGiftPayload").length - 1;
    assert.equal(altas, 2, "import + una llamada");
    const ed = handlers.slice(handlers.indexOf('reg("editarTicket"'), handlers.indexOf('reg("eliminarTicket"'));
    assert.doesNotMatch(ed, /corregirCajasGiftPayload/);
    assert.equal(esSinControlStock("INV-123"), true);
    assert.equal(esSinControlStock("SUNSU-INV-123"), true);
  });
});

function base(): MemoryDb {
  const db = new MemoryDb();
  db.tables.set("sesiones", [{ token: "adm", uid: "admin", rol: "admin", name: "Emilia", exp: "2099-01-01T00:00:00.000Z" }]);
  db.tables.set("usuarios", [{ id: "admin", nombre: "Emilia", short: "Emilia", rol: "admin" }]);
  for (const t of ["tickets", "beta_tickets", "beta_migo_borradores", "log_acciones", "app_modulos", "beta_gift_ajustes", "catalogo", "gift_cards", "paquetes", "erp_movimientos", "erp_stock", "erp_productos"]) {
    if (!db.tables.has(t)) db.tables.set(t, []);
  }
  db.tables.set("tickets", [{
    id: 2126, so_num: "TK-SO-2126", estimado: 100, nombre: "Otra", apellido: "Clienta", id_3: "1799999999",
    timestamp: "2026-11-01T15:00:00Z", orig: { beta: true, "INV-123": 6 },
  }]);
  return db;
}

const alta = (p: Row) => {
  const db = base();
  const ctx = { db, now: new Date("2026-12-16T18:00:00Z"), env: {}, fetchImpl: fetch, legacyLogin: async () => ({}), token: "adm" } as unknown as Ctx;
  const run = (extra: Row = {}) => handle("crearTicket", {
    token: "adm", cedula: "1712218344", nombre: "Ana", apellido: "Prueba", cosmetologa: "Emilia",
    ignorar_borrador: true, forzar_duplicado: true, pack3: "SUNSU-18 x3 Facial Reparación", ...p, ...extra,
  }, ctx as never) as Promise<Row>;
  return { db, run };
};

describe("crearTicket guarda la cantidad corregida y no toca lo ya cobrado", () => {
  it("3 físicas a $193.50 quedan en 3 cajas y $184.50; TK-SO-2126 sigue en 6 y el stock no se mueve", async () => {
    const { db, run } = alta({
      estimado: 193.5,
      idem: "tk-cajas-3",
      productos: { "SUNSU-INV-123": 6 },
      gcCaja: false,
      paq2gcSlots3: [
        { codigo: "26-207", tipo: "fisica" },
        { codigo: "26-208", tipo: "fisica" },
        { codigo: "26-209", tipo: "fisica" },
      ],
    });
    const a = await run();
    assert.equal(a.ok, true, String(a.error || a.mensaje || ""));
    const b = await run();
    assert.equal(b.ok, true);
    assert.equal(b.repetido || b.so_num === a.so_num, true);
    const tks = await db.all("tickets");
    const nuevo = tks.find((t) => t.so_num === a.so_num)!;
    const viejo = tks.find((t) => t.so_num === "TK-SO-2126")!;
    assert.equal(nuevo.estimado, 184.5);
    assert.equal(productQtys(nuevo).find((x) => x.sku === "INV-123")!.qty, 3);
    assert.equal(viejo.estimado, 100);
    assert.equal((viejo.orig as Row)["INV-123"], 6);
    assert.equal((await db.all("erp_movimientos")).length, 0);
    assert.equal((await db.all("erp_stock")).length, 0);
    assert.equal(tks.filter((t) => t.so_num !== "TK-SO-2126").length, 1);
  });

  it("1 física + 1 digital que la pantalla vieja manda con 2 cajas se guarda con 1", async () => {
    const { db, run } = alta({
      estimado: 100,
      productos: { "INV-123": 2 },
      paq2gcSlots3: [
        { codigo: "26-220", tipo: "fisica" },
        { codigo: "26-221", tipo: "digital" },
      ],
    });
    const a = await run();
    assert.equal(a.ok, true, String(a.error || ""));
    const tk = (await db.all("tickets")).find((t) => t.so_num === a.so_num)!;
    assert.equal(productQtys(tk).find((x) => x.sku === "INV-123")!.qty, 1);
    assert.equal(tk.estimado, 97);
  });

  it("3 físicas + caja marcada, cantidad 4, se guardan tal cual", async () => {
    const { db, run } = alta({
      estimado: 196.5,
      gcCaja: true,
      productos: { "INV-123": 4 },
      paq2gcSlots3: [
        { codigo: "26-230", tipo: "fisica" },
        { codigo: "26-231", tipo: "fisica" },
        { codigo: "26-232", tipo: "fisica" },
      ],
    });
    const a = await run();
    assert.equal(a.ok, true, String(a.error || ""));
    const tk = (await db.all("tickets")).find((t) => t.so_num === a.so_num)!;
    assert.equal(productQtys(tk).find((x) => x.sku === "INV-123")!.qty, 4);
    assert.equal(tk.estimado, 196.5);
  });
});
