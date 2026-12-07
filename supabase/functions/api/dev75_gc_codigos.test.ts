// DEV-75: al convertir un paquete a gift cards, los códigos del ticket se muestran
// todos de una vez (aunque no sean correlativos) y generar/regenerar no escribe filas.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { MemoryDb } from "./db.ts";
import { handle } from "./handlers.ts";
import "./gift_beta_api.ts";
import { s, type Row } from "./domain.ts";
import { siguientesGift } from "./gift_beta.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const file = (f: string) => readFileSync(join(root, f), "utf8");
const TABLAS = [
  "app_modulos", "tickets", "beta_tickets", "beta_ticket_flags", "beta_ticket_cancelados", "beta_cuadre_link", "beta_migo_importes",
  "beta_ticket_envios", "beta_citas_ticket", "log_acciones", "clientas_registro", "beta_clientes", "beta_ticket_lineas", "beta_ticket_snaps",
  "catalogo", "erp_productos", "erp_bodegas", "erp_stock", "erp_movimientos", "beta_sku_alias", "beta_migo_sku_alias", "gift_cards", "paquetes",
  "solicitudes_cambio", "beta_stock_movimientos", "promos", "cabina_inventario", "inventario_base", "beta_migo_borradores", "beta_migo_facturas_vivo",
  "cosmetologas", "cfg_comisiones", "beta_gift_ajustes", "beta_pagos", "envios_tarjetas", "beta_gift_documentos", "beta_gift_digitales",
];
function semilla(gifts: Row[] = []) {
  const db = new MemoryDb();
  db.tables.set("sesiones", [
    { token: "ale", uid: "u-ale", rol: "recepcion", name: "Alejandra Rodriguez", exp: "2099-01-01T00:00:00.000Z" },
  ]);
  const users = [{ id: "u-ale", nombre: "Alejandra Rodriguez", short: "Alejandra", rol: "recepcion" }];
  db.tables.set("app_usuarios", users); db.tables.set("usuarios", users);
  for (const t of TABLAS) if (!db.tables.has(t)) db.tables.set(t, []);
  db.tables.set("gift_cards", gifts);
  const c = { db, now: new Date("2026-12-07T16:24:00Z"), env: {} as Record<string, string | undefined>, fetchImpl: fetch, legacyLogin: async () => ({}) };
  const h = (a: string, p: Row = {}) => handle(a, { token: "ale", ...p }, { ...c, token: "ale" } as never) as Promise<Row>;
  return { db, h };
}
const blank = (id: number, cod: string): Row => ({ id, sheet_row: id + 2, codigo_gc: cod, dia: null, origin: "sheet", orig: {} });
const vendida = (id: number, cod: string, nom = "Otra"): Row => ({ id, sheet_row: id + 2, codigo_gc: cod, dia: 4, mes: 12, ano: 2026, nombre_comprador: nom, origin: "sheet", orig: {} });

/** El caso de recepción el 7-dic-2026: 26-188 quedó libre al anular un ticket; 189-192 ya estaban vendidos. */
function caso188() {
  return [
    vendida(187, "26-187", "Cristina"),
    blank(188, "26-188"),
    vendida(189, "26-189", "Rommy"),
    vendida(190, "26-190", "Maria"),
    vendida(191, "26-191", "Stephania"),
    vendida(192, "26-192", "Olga"),
    blank(193, "26-193"),
    blank(194, "26-194"),
    blank(195, "26-195"),
  ];
}

describe("DEV-75 códigos de gift card en un paquete (huecos y sin quemar números)", () => {
  it("siguientesGift devuelve 26-188, 26-193, 26-194 cuando 189-192 ya están vendidos", () => {
    const got = siguientesGift(caso188(), "26", 3);
    assert.deepEqual(got.map((x) => x.codigo), ["26-188", "26-193", "26-194"]);
    assert.equal(got[0].id, 188);
    assert.equal(got[1].fila, 195);
  });

  it("getCodigosGC n=3 devuelve esos tres códigos y no escribe filas", async () => {
    const { db, h } = semilla(caso188());
    const antes = JSON.stringify(db.tables.get("gift_cards"));
    const r = await h("getCodigosGC", { n: 3 });
    assert.equal(r.error, undefined, String(r.error));
    assert.deepEqual((r.codigos as Row[]).map((x) => x.codigo), ["26-188", "26-193", "26-194"]);
    assert.equal(JSON.stringify(db.tables.get("gift_cards")), antes, "generar no reserva ni inserta");
    const sig = await h("gcb_siguiente");
    assert.equal(sig.codigo, "26-188");
  });

  it("Regenerar el 2.º slot (exclude 188) da 26-193, no 26-189, y no inserta", async () => {
    const { db, h } = semilla(caso188());
    const antes = JSON.stringify(db.tables.get("gift_cards"));
    const r = await h("getCodigoGC", { excludeFilas: "190", excludeCodigos: "26-188" });
    assert.equal(r.codigo, "26-193");
    assert.equal(JSON.stringify(db.tables.get("gift_cards")), antes);
  });

  it("sin blancos: getCodigoGC calcula el siguiente y no inserta la fila", async () => {
    const { db, h } = semilla([vendida(300, "26-300", "Ana")]);
    const antes = db.tables.get("gift_cards")!.length;
    const r = await h("getCodigoGC");
    assert.equal(r.codigo, "26-301");
    assert.equal(r.fila, null);
    assert.equal(db.tables.get("gift_cards")!.length, antes);
    const tres = await h("getCodigosGC", { n: 3 });
    assert.deepEqual((tres.codigos as Row[]).map((x) => x.codigo), ["26-301", "26-302", "26-303"]);
    assert.equal(db.tables.get("gift_cards")!.length, antes, "regenerar o pedir varios no quema números");
  });

  it("UI: al marcar la conversión se piden los N códigos de una vez y se avisa si no son correlativos", () => {
    const bs = file("beta-screens.js");
    assert.match(bs, /function _asignarCodigosPaqGC\(/);
    assert.match(bs, /action=getCodigosGC&n=/);
    assert.match(bs, /_renderP2GCSlots\(n\); _asignarCodigosPaqGC\(n\)/);
    assert.match(bs, /function _p2gcBannerHtml\(/);
    assert.match(bs, /Códigos a guardar — puedes cambiarlos al de la tarjeta física/);
    assert.match(bs, /function aplicarCodigoFisicoPaqGC\(/);
    assert.match(bs, /No son correlativos: algunos números intermedios ya están vendidos/);
    assert.match(bs, /si el primero es 26-188, el siguiente puede ser 26-193, no 26-189/);
    assert.match(bs, /excludeCodigos=/);
    assert.doesNotMatch(bs, /pendiente generar códigos/);
  });
});
