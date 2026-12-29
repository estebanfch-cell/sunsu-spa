import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MemoryDb } from "./db.ts";
import { handle } from "./handlers.ts";
import "./erp_api.ts";
import "./inline_api.ts";
import "./tickets_beta_api.ts";
import "./tickets_lista_api.ts";
import "./voucher_ocr_api.ts";
import type { Row } from "./domain.ts";
import type { Ctx } from "./lib.ts";
import { canjeDelTicket } from "./canje_beta.ts";
import { esLineaCanje } from "./canje_linea.ts";
import { lineasDeFacturaATicket } from "./migo_cuadre_api.ts";

const AVISO = "Uso de paquete sin línea de canje en $0 (PACK-636)";
const CED = "0999999999";
const DIA = "2026-12-28";

function semilla() {
  const db = new MemoryDb();
  db.tables.set("sesiones", [{ token: "adm", uid: "admin", rol: "admin", name: "Emilia", exp: "2099-01-01T00:00:00.000Z" }]);
  db.tables.set("usuarios", [{ id: "admin", nombre: "Emilia", short: "Emilia", rol: "admin", bloqueado: false }]);
  db.tables.set("tickets", [
    { id: 646733, so_num: "TK-SO-2395", beta_num: "TK-20261228-2135", timestamp: "2026-12-28T18:33:23+00:00", nombre: "María Lorena", apellido: "Prueba", id_3: CED, paquete: "SI, 3/3", facial_hecho: "SUNSU-57 Facial K-Lift", estimado: 257.25, atendido_por: "Andrea Robles", orig: {}, borrado_at: null },
    { id: 646734, so_num: "TK-SO-2396", beta_num: "TK-20261228-2136", timestamp: "2026-12-28T18:36:54+00:00", nombre: "Maria", apellido: "Lorena Prueba", id_3: CED, paquete: "", facial_hecho: "", estimado: 242.25, atendido_por: "Andrea Robles", orig: {}, borrado_at: null },
  ]);
  db.tables.set("beta_tickets", [
    { clave: "TK-SO-2395", lineas_beta: true, total: 257.25, datos: {} },
    { clave: "TK-SO-2396", lineas_beta: true, total: 242.25, datos: {} },
  ]);
  db.tables.set("beta_ticket_lineas", [
    { id: "l1", ticket_clave: "TK-SO-2395", orden: 1, tipo: "facial", sku: "SUNSU-57", nombre: "Facial K-Lift", cantidad: 1, precio_unit: 0, total_linea: 0 },
    { id: "l2", ticket_clave: "TK-SO-2395", orden: 2, tipo: "paquete", sku: "SUNSU-44", nombre: "PAQUETE (3) FACIALES RESET 3x1", cantidad: 1, precio_unit: 242.25, total_linea: 242.25 },
    { id: "l3", ticket_clave: "TK-SO-2396", orden: 1, tipo: "paquete", sku: "SUNSU-58", nombre: "PAQUETE (3) FACIAL K-LIFT", cantidad: 1, precio_unit: 242.25, total_linea: 242.25 },
  ]);
  db.tables.set("paquetes", [
    { id: 636, sheet_row: 638, codigo: "PACK-636", dia: 2, mes: 10, ano: 2026, cedula: CED + ".0", nombres: "Maria Lorena", apellidos: "Prueba", sku: "SUNSU-58", paquete: "SUNSU-58 x3 Facial K-Lift",
      uso_1: true, fecha_1: "16/11/26 Facial Reset 3x1 · Andrea Robles", uso_2: true, fecha_2: "09/12/26 SUNSU-57 Facial K-Lift · Andrea Robles",
      uso_3: true, fecha_3: "28/12/26 SUNSU-57 Facial K-Lift · Andrea Robles",
      orig: { marcas_slot: { "TK-SO-2395": [3] }, ultima_marca_slot: 3, ultima_marca_ticket: "TK-SO-2395" }, borrado_at: null },
  ]);
  const ctx = { db, now: new Date("2026-12-29T18:00:00-05:00"), env: {}, fetchImpl: async () => { throw new Error("sin red"); }, legacyLogin: async () => ({}) , token: "adm" } as unknown as Ctx;
  const h = (a: string, p: Row = {}) => handle(a, { token: "adm", ...p }, ctx) as Promise<Row>;
  const tabla = (k: string) => (db.tables.get(k) || []) as Row[];
  const quitarCanje = () => db.tables.set("beta_ticket_lineas", tabla("beta_ticket_lineas").filter((l) => l.id !== "l1"));
  return { db, ctx, h, tabla, quitarCanje };
}
type Fx = ReturnType<typeof semilla>;
const avisos = (v: unknown): string[] => {
  const out: string[] = [];
  const walk = (x: unknown) => {
    if (typeof x === "string") { if (/Uso de paquete sin línea de canje|Línea de canje de paquete sin uso/.test(x)) out.push(x); }
    else if (Array.isArray(x)) x.forEach(walk);
    else if (x && typeof x === "object") Object.values(x).forEach(walk);
  };
  walk(v);
  return [...new Set(out)];
};
async function leer(f: Fx) {
  const lista = await f.h("tk_historial", { desde: DIA, hasta: DIA, offset: 0, limit: 50 });
  assert.ok(Array.isArray(lista.items), JSON.stringify(lista));
  const out: Record<string, { lista: string[]; detalle: string[] }> = {};
  for (const t of f.tabla("tickets")) {
    const k = String(t.so_num);
    const item = (lista.items as Row[]).find((x) => x.so_num === k);
    const det = await f.h("tk_get", { clave: k });
    assert.ok(Array.isArray(det.faltan), JSON.stringify(det).slice(0, 1000));
    out[k] = { lista: avisos(item || []), detalle: avisos(det.faltan) };
  }
  return out;
}
const ninguno = { lista: [], detalle: [] };
const falta = { lista: [AVISO], detalle: [AVISO] };

describe("DEV-165: el uso de paquete se atribuye a un solo ticket del día", () => {
  it("TK-SO-2395 tiene el canje y TK-SO-2396, de la misma clienta y día, no muestra aviso", async () => {
    const f = semilla();
    const antes = JSON.stringify([...f.db.tables]);
    assert.deepEqual(await leer(f), { "TK-SO-2395": ninguno, "TK-SO-2396": ninguno });
    // Buscar solo el segundo ticket también encuentra el canje del primero.
    const solo = await f.h("tk_historial", { q: "TK-SO-2396", offset: 0, limit: 50 });
    assert.equal((solo.items as Row[]).length, 1);
    assert.deepEqual(avisos(solo.items), []);
    const filtro = await f.h("tk_historial", { desde: DIA, hasta: DIA, seg: "faltadoc" });
    assert.deepEqual(avisos(filtro.items), []);
    assert.equal(JSON.stringify([...f.db.tables]), antes, "la lectura no modifica datos");
  });

  it("funciona con usos antiguos que no guardaron el ticket", async () => {
    const f = semilla();
    f.tabla("paquetes")[0].orig = {};
    assert.deepEqual(await leer(f), { "TK-SO-2395": ninguno, "TK-SO-2396": ninguno });
  });

  it("si ningún ticket tiene la línea, el aviso sale solo en el ticket que marcó el uso", async () => {
    const f = semilla();
    f.quitarCanje();
    assert.deepEqual(await leer(f), { "TK-SO-2395": falta, "TK-SO-2396": ninguno });
  });

  it("sin línea y sin ticket guardado, el aviso sale en un solo ticket aunque se busque por separado", async () => {
    const f = semilla();
    f.quitarCanje();
    f.tabla("paquetes")[0].orig = {};
    f.tabla("tickets")[0].paquete = "";
    f.db.tables.get("tickets")!.reverse();
    assert.deepEqual(await leer(f), { "TK-SO-2395": falta, "TK-SO-2396": ninguno });
    for (const [k, esperado] of [["TK-SO-2395", [AVISO]], ["TK-SO-2396", []]] as const) {
      const r = await f.h("tk_historial", { q: k, offset: 0, limit: 50 });
      assert.deepEqual(avisos(r.items), esperado);
    }
  });

  it("tiene prioridad la línea de canje aunque el paquete haya guardado otro ticket", async () => {
    const f = semilla();
    f.tabla("beta_ticket_lineas")[0].ticket_clave = "TK-SO-2396";
    assert.deepEqual(await leer(f), { "TK-SO-2395": ninguno, "TK-SO-2396": ninguno });
  });

  it("un canje de otra clienta o de otro día no oculta el aviso", async () => {
    for (const cambio of [{ id_3: "0888888888", nombre: "Otra", apellido: "Clienta" }, { timestamp: "2026-12-27T18:33:23+00:00" }]) {
      const f = semilla();
      Object.assign(f.tabla("tickets")[0], cambio);
      const r = await f.h("tk_get", { clave: "TK-SO-2396" });
      assert.deepEqual(avisos(r.faltan), [AVISO]);
      const lista = await f.h("tk_historial", { desde: DIA, hasta: DIA, offset: 0, limit: 50 });
      const item = (lista.items as Row[]).find((x) => x.so_num === "TK-SO-2396");
      assert.deepEqual(avisos(item), [AVISO]);
    }
  });

  it("un ticket cancelado o borrado no oculta un canje que falta", async () => {
    for (const modo of ["cancelado", "anulado", "borrado"]) {
      const f = semilla();
      if (modo === "cancelado") f.db.tables.set("beta_ticket_cancelados", [{ ticket_id: 646733, revertido: false }]);
      if (modo === "anulado") f.tabla("tickets")[0].orig = { anulado: true };
      if (modo === "borrado") f.tabla("tickets")[0].borrado_at = "2026-12-28T20:00:00Z";
      const r = await f.h("tk_get", { clave: "TK-SO-2396" });
      assert.deepEqual(avisos(r.faltan), [AVISO], modo);
    }
  });

  it("dos paquetes usados el mismo día: avisa solo el paquete al que le falta su línea", async () => {
    const f = semilla();
    f.tabla("beta_ticket_lineas")[0].nombre = "Facial K-Lift · Canje paquete PACK-636 · sesión 3/3";
    f.tabla("paquetes").push({
      id: 637, codigo: "PACK-637", dia: 3, mes: 10, ano: 2026, cedula: CED, nombres: "Maria Lorena", apellidos: "Prueba",
      sku: "SUNSU-44", paquete: "SUNSU-44 x3 Facial Reset", uso_1: true, fecha_1: "28/12/26 Facial Reset · Andrea Robles",
      orig: { marcas_slot: { "TK-SO-2396": [1] } }, borrado_at: null,
    });
    const aviso2 = "Uso de paquete sin línea de canje en $0 (PACK-637)";
    assert.deepEqual(await leer(f), { "TK-SO-2395": ninguno, "TK-SO-2396": { lista: [aviso2], detalle: [aviso2] } });
  });

  it("usa también el ticket guardado en los ajustes beta y no pierde el aviso si ese ticket no lo muestra", async () => {
    const f = semilla();
    f.quitarCanje();
    f.tabla("paquetes")[0].orig = {};
    f.db.tables.set("beta_paquete_ajustes", [{ paquete_id: 636, datos: {}, usos: { "3": { ticket: "TK-SO-2396" } } }]);
    assert.deepEqual(await leer(f), { "TK-SO-2395": ninguno, "TK-SO-2396": falta });
    f.db.tables.set("beta_paquete_ajustes", [{ paquete_id: 636, datos: {}, usos: { "3": { ticket: "TK-SO-2395" } } }]);
    f.tabla("beta_tickets")[0].lineas_beta = false;
    const r = await f.h("tk_get", { clave: "TK-SO-2396" });
    assert.deepEqual(avisos(r.faltan), [AVISO]);
  });

  it("no propone ni agrega un canje duplicado al pasar la factura a TK-SO-2396", async () => {
    const f = semilla();
    const segundo = f.tabla("tickets")[1];
    assert.equal(await canjeDelTicket(f.ctx, segundo, "TK-SO-2396", []), null);
    f.db.tables.set("beta_migo_facturas_vivo", [{
      factura: "001-001-000003301", seq: 3301, fecha: DIA, total: 242.25,
      lineas: [{ codigo: "SUNSU-58", sku: "SUNSU-58", producto: "PAQUETE (3) FACIAL K-LIFT", cantidad: 1, precio_unit: 242.25, total: 242.25 }],
    }]);
    const r = await lineasDeFacturaATicket(f.ctx, "test", "001-001-000003301", { ...segundo, clave: "TK-SO-2396" });
    assert.equal(r.ok, true);
    const canjes = f.tabla("beta_ticket_lineas").filter(esLineaCanje);
    assert.deepEqual(canjes.map((l) => l.ticket_clave), ["TK-SO-2395"]);
  });

  it("conserva la línea de canje del ticket correcto al volver a pasar su factura", async () => {
    const f = semilla();
    f.db.tables.set("beta_migo_facturas_vivo", [{
      factura: "001-001-000003301", seq: 3301, fecha: DIA, total: 242.25,
      lineas: [{ codigo: "SUNSU-44", sku: "SUNSU-44", producto: "PAQUETE (3) FACIALES RESET 3x1", cantidad: 1, precio_unit: 242.25, total: 242.25 }],
    }]);
    const r = await lineasDeFacturaATicket(f.ctx, "test", "001-001-000003301", { ...f.tabla("tickets")[0], clave: "TK-SO-2395" });
    assert.equal(r.ok, true);
    assert.deepEqual(f.tabla("beta_ticket_lineas").filter(esLineaCanje).map((l) => l.ticket_clave), ["TK-SO-2395"]);
  });

  it("sigue avisando si hay una línea de canje sin uso de paquete ese día", async () => {
    const f = semilla();
    f.tabla("paquetes")[0].fecha_3 = "27/12/26 Facial K-Lift · Andrea Robles";
    f.tabla("tickets")[0].paquete = "";
    f.tabla("beta_ticket_lineas")[0].nombre = "Facial K-Lift · Canje paquete PACK-636 · sesión 3/3";
    const r = await leer(f);
    const huerfana = ["Línea de canje de paquete sin uso de paquete ese día"];
    assert.deepEqual(r["TK-SO-2395"], { lista: huerfana, detalle: huerfana });
    assert.deepEqual(r["TK-SO-2396"], ninguno);
  });
});
