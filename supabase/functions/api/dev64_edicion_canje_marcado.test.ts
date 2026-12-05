// DEV-64 (Emilia 2026-12-04): editar un ticket que ya es canje de paquete no pide marcar otra vez la sesión ni la consume de nuevo.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { MemoryDb } from "./db.ts";
import { handle } from "./handlers.ts";
import "./tickets_beta_api.ts";
import "./ticket_edicion_api.ts";
import "./inline_api.ts";
import "./aprobaciones_api.ts";
import { formALineas } from "./ticket_edicion_api.ts";
import { cedulasCompatibles } from "./domain.ts";
import type { Row } from "./domain.ts";

const CED10 = "1712345678";
const CED11 = "17123456789"; // typo/RUC-like: primeros 10 iguales. No se "corrige" el dato.

function semilla() {
  const db = new MemoryDb({
    sesiones: [
      { token: "and", uid: "u-andrea", rol: "cosmetologa", name: "Andrea Robles", exp: "2099-01-01T00:00:00.000Z" },
      { token: "emi", uid: "u-emi", rol: "admin", name: "Emilia", exp: "2099-01-01T00:00:00.000Z" },
      { token: "ana", uid: "u-ana", rol: "recepcion", name: "Ana Pérez", exp: "2099-01-01T00:00:00.000Z" },
    ],
    usuarios: [
      { id: "u-andrea", nombre: "Andrea Robles", short: "Andrea", rol: "cosmetologa", bloqueado: false },
      { id: "u-emi", nombre: "Emilia", short: "Emilia", rol: "admin", bloqueado: false },
      { id: "u-ana", nombre: "Ana Pérez", short: "Ana", rol: "recepcion", bloqueado: false },
    ],
    cosmetologas: [
      { id: "andrea", nombre: "Andrea Robles", patron: "andrea%", es_cosmetologa: true, activa: true, comision_faciales: true },
    ],
    catalogo: [
      { sku: "SUNSU-40", producto_servicio: "Facial Reset 3x1", tipo: "FACIAL", total_con_iva: 95, subtotal: 82.61, activo: true, orig: {} },
      { sku: "SUNSU-31", producto_servicio: "Hollywood Peel", tipo: "EXTRA", total_con_iva: 15, subtotal: 13.04, activo: true, orig: {} },
      { sku: "SUNSU-AS-002", producto_servicio: "Ampoule", tipo: "PRODUCTO", total_con_iva: 1.58, subtotal: 1.37, activo: true, precio_compra: 0.4, orig: {} },
      { sku: "SUNSU-18", producto_servicio: "Facial Reparación x3", tipo: "PAQUETE", total_con_iva: 223, subtotal: 193.91, activo: true, orig: {} },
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
    paquetes: [{
      id: 559, sheet_row: 559, codigo: "PACK-559", sku: "SUNSU-18",
      nombre: "SUNSU-18 x3 Facial Reparación", paquete: "SUNSU-18 x3 Facial Reparación",
      cedula: CED11, total: 3, completo: false, anulado: false,
      uso_1: true, fecha_1: "21/08/26", uso_2: true, fecha_2: "01/10/26", uso_3: false, fecha_3: "",
      orig: { codigo: "PACK-559", marcas_slot: {}, marcas_ticket: [] },
    }],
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

const formCanje = {
  nombre: "Andrés", apellido: "T", cedula: CED10,
  facial: "SUNSU-40 Facial Reset 3x1", cobro: "paquete",
  extras: "SUNSU-31 Hollywood Peel",
  productos: { "SUNSU-AS-002": 1 },
  precios_extra: { "SUNSU-31": 15 },
  precios_producto: { "SUNSU-AS-002": 1.58, "AS-002": 1.58 },
  paqPick: { fila: 559, idx: 2, total: 3, codigo: "PACK-559", nombre: "PACK-559 · SUNSU-18 x3 Facial Reparación", sku: "SUNSU-18" },
  estimado: 16.58,
};
// Lo que manda el formulario al EDITAR un canje ya marcado: sin paqPick (el front no vuelve a pedir la sesión).
const formEdicionSinPick = { ...formCanje, paqPick: null, colQ: "SI, 3/3", notas: "Nota corregida" };

const tk = (db: MemoryDb) => (db.tables.get("tickets") || []).find((x) => x.so_num === "TK-SO-1925")!;
const paq = (db: MemoryDb) => (db.tables.get("paquetes") || []).find((x) => x.sheet_row === 559)!;
const slots = (db: MemoryDb) => ((paq(db).orig as Row).marcas_slot as Row)["TK-SO-1925"];

async function conCanjeMarcado() {
  const s = semilla();
  const ped = await s.h("tk_edicion_pedir", "and", { clave: "TK-SO-1925", form: formCanje });
  assert.equal(ped.ok, true, String(ped.error));
  const apr = await s.h("solicitud_resolver", "emi", { id: ped.id, aprobar: true });
  assert.equal(apr.ok, true, String(apr.error));
  assert.match(String(tk(s.db).paquete), /SI,\s*3\/3/);
  assert.deepEqual(slots(s.db), [3]);
  return s;
}

describe("DEV-64 editar un canje de paquete ya marcado", () => {
  it("la chica envía la edición SIN volver a elegir el paquete y la propuesta se crea", async () => {
    const { db, h } = await conCanjeMarcado();
    const ped = await h("tk_edicion_pedir", "and", { clave: "TK-SO-1925", form: formEdicionSinPick, motivo: "Corregir nota" });
    assert.equal(ped.ok, true, String(ped.error));
    assert.equal(paq(db).uso_3 === true || paq(db).uso_3 === "true", true, "pedir no toca la sesión");
    const cab = ((ped.diff as Row).cabecera as Row[]) || [];
    assert.equal(cab.some((c) => c.campo === "Paquete"), false, "no aparece un cambio falso de paquete");
    const lin = ((ped.diff as Row).lineas as Row[]) || [];
    assert.equal(lin.some((l) => l.tipo === "facial" && l.estado !== "igual"), false, "el facial del canje no figura como modificado");
  });

  it("al aprobar: el canje queda igual, no se revierte ni se marca otra sesión", async () => {
    const { db, h } = await conCanjeMarcado();
    const antesPaquete = String(tk(db).paquete);
    const ped = await h("tk_edicion_pedir", "and", { clave: "TK-SO-1925", form: formEdicionSinPick, motivo: "Corregir nota" });
    const apr = await h("solicitud_resolver", "emi", { id: ped.id, aprobar: true });
    assert.equal(apr.ok, true, String(apr.error));
    assert.equal(String(tk(db).paquete), antesPaquete, "col Paquete intacta");
    assert.equal(paq(db).uso_3 === true || paq(db).uso_3 === "true", true, "la sesión 3 sigue marcada");
    assert.equal(paq(db).uso_1 === true || paq(db).uso_1 === "true", true);
    assert.equal(paq(db).uso_2 === true || paq(db).uso_2 === "true", true);
    assert.deepEqual(slots(db), [3], "sin doble marca");
    assert.equal(((paq(db).orig as Row).marcas_ticket as unknown[]).filter((x) => x === "TK-SO-1925").length <= 1, true);
    const fac = [...(db.tables.get("beta_ticket_lineas") || [])].reverse().find((l) => (l.ticket_id === 1925 || l.ticket_clave === "TK-SO-1925") && l.tipo === "facial")!;
    assert.match(String(fac.nombre), /Canje paquete PACK-559 · sesión 3\/3/i, "el facial conserva su sesión");
    assert.equal(Number(fac.precio_unit), 0);
  });

  it("si el ticket NO era canje y el formulario dice paquete sin elegir sesión, sigue pidiéndola", async () => {
    const { h } = semilla();
    const r = await h("tk_edicion_pedir", "and", { clave: "TK-SO-1925", form: formEdicionSinPick, motivo: "x" });
    assert.match(String(r.error), /Elige el paquete y la sesión/);
  });

  it("elegir otra sesión explícitamente en la edición sigue funcionando (idempotente si es la misma)", async () => {
    const { db, h } = await conCanjeMarcado();
    const ped = await h("tk_edicion_pedir", "and", { clave: "TK-SO-1925", form: formCanje, motivo: "Misma sesión" });
    assert.equal(ped.ok, true, String(ped.error));
    const apr = await h("solicitud_resolver", "emi", { id: ped.id, aprobar: true });
    assert.equal(apr.ok, true, String(apr.error));
    assert.deepEqual(slots(db), [3]);
    assert.match(String(tk(db).paquete), /SI,\s*3\/3/);
  });

  it("front: al abrir la edición de un canje, ya marcado satisface la validación y no se pide otra vez", () => {
    const root = new URL("../../../", import.meta.url);
    const bs = readFileSync(new URL("beta-screens.js", root), "utf8");
    assert.match(bs, /T\._canjeYaMarcado=/, "el formulario de edición recuerda que el canje ya está marcado");
    assert.match(bs, /!\(T\.paqPick&&T\.paqConfirmado\)&&!\(window\._tkEdicion&&T\._canjeYaMarcado\)/, "la validación lo acepta");
    assert.match(bs, /Ya marcado en este ticket/, "se avisa en verde, no en rojo");
  });

  it("caché PWA: sw.js e index.html llevan el mismo nombre (si no, el aviso «Nueva actualización» no se quita)", () => {
    const root = new URL("../../../", import.meta.url);
    const sw = /const CACHE = "([^"]+)"/.exec(readFileSync(new URL("sw.js", root), "utf8"))![1];
    const ix = /window\.SUNSU_CACHE = "([^"]+)"/.exec(readFileSync(new URL("index.html", root), "utf8"))![1];
    assert.equal(sw, ix);
  });
});
