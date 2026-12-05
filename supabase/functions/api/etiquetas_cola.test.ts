import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { MemoryDb } from "./db.ts";
import { handle } from "./handlers.ts";
import "./etiquetas_cola_api.ts";
import { codigoEtiqueta } from "./etiquetas_cola_api.ts";
import { lineasNombreEtiqueta, recortarNombreEtiqueta } from "./etiquetas.ts";
import { gateAccion } from "./permisos.ts";

const ID = "6f1d0c52-2f0b-4a53-9a58-0a1b2c3d4e5f";
function mk() {
  const db = new MemoryDb();
  db.tables.set("sesiones", [
    { token: "adm", uid: "u-adm", rol: "admin", name: "Emi", exp: "2099-01-01T00:00:00.000Z" },
    { token: "cos", uid: "u-cos", rol: "cosmetologa", name: "Ana", exp: "2099-01-01T00:00:00.000Z" },
    { token: "vis", uid: "u-vis", rol: "visor", name: "Visor", exp: "2099-01-01T00:00:00.000Z" },
  ]);
  db.tables.set("usuarios", [
    { id: "u-adm", nombre: "Emi", rol: "admin" }, { id: "u-cos", nombre: "Ana", rol: "cosmetologa" }, { id: "u-vis", nombre: "Visor", rol: "visor" },
  ]);
  db.tables.set("dymo_print_jobs", [{ id: ID, status: "error", error: "sin papel" }]);
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  db.rpcImpl = async (name, args) => { calls.push({ name, args }); return ID; };
  return { db, calls };
}
const h = (db: MemoryDb, accion: string, body: Record<string, unknown>) =>
  handle(accion, body, { db, now: new Date("2026-12-04T22:00:00Z"), env: {}, fetchImpl: fetch, legacyLogin: async () => ({}), token: String(body.token || "") } as never) as Promise<Record<string, any>>;

test("codigoEtiqueta solo acepta productos físicos", () => {
  assert.equal(codigoEtiqueta("ht-001"), "SUNSU-HT-001");
  assert.equal(codigoEtiqueta("SUNSU-HT-001"), "SUNSU-HT-001");
  assert.equal(codigoEtiqueta("SUNSU-INV-001"), "");
  assert.equal(codigoEtiqueta("hola"), "");
});

test("etiqueta_imprimir: encola un solo trabajo con la cantidad", async () => {
  const { db, calls } = mk();
  const r = await h(db, "etiqueta_imprimir", { token: "cos", codigo: "ht-001", nombre: "Crema", consig: true, orden: "OC-5", cantidad: 7 });
  assert.equal(r.ok, true);
  assert.equal(r.id, ID);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], { name: "dymo_print_encolar", args: { p_codigo: "SUNSU-HT-001", p_nombre: "Crema", p_consig: true, p_orden: "OC-5", p_cantidad: 7 } });
  const tope = await h(db, "etiqueta_imprimir", { token: "adm", codigo: "SUNSU-HT-001", cantidad: 999 });
  assert.equal(calls[1].args.p_cantidad, 300);
  assert.equal(tope.cantidad, 300);
});

test("etiqueta_imprimir: rechaza código inválido, cantidad inválida, sin sesión y visor", async () => {
  const { db, calls } = mk();
  assert.match(String((await h(db, "etiqueta_imprimir", { token: "adm", codigo: "SUNSU-INV-001", cantidad: 1 })).error), /código Sunsu/);
  assert.match(String((await h(db, "etiqueta_imprimir", { token: "adm", codigo: "HT-001", cantidad: 0 })).error), /1 o más/);
  assert.match(String((await h(db, "etiqueta_imprimir", { codigo: "HT-001", cantidad: 1 })).error), /Inicia sesión/);
  assert.ok((await h(db, "etiqueta_imprimir", { token: "vis", codigo: "HT-001", cantidad: 1 })).error);
  assert.equal(calls.length, 0);
  assert.ok(gateAccion("etiqueta_imprimir", { rol: "visor" } as never, {}));
  assert.equal(gateAccion("etiqueta_imprimir", { rol: "cosmetologa" } as never, {}), null);
});

test("etiqueta_estado devuelve estado y error del trabajo", async () => {
  const { db } = mk();
  const r = await h(db, "etiqueta_estado", { token: "cos", id: ID });
  assert.equal(r.status, "error");
  assert.equal(r.error, "sin papel");
  assert.ok((await h(db, "etiqueta_estado", { token: "cos", id: "no-es-uuid" })).error);
  assert.ok((await h(db, "etiqueta_estado", { token: "vis", id: ID })).error);
});

test("mc-etiquetas.js usa la cola y no la ventana de impresión", () => {
  const js = readFileSync(new URL("../../../mc-etiquetas.js", import.meta.url), "utf8");
  assert.match(js, /etiqueta_imprimir/);
  assert.match(js, /etiqueta_estado/);
  assert.match(js, /La impresora de recepción no respondió/);
  assert.doesNotMatch(js, /DYMO Connect/);
  assert.doesNotMatch(js, /window\.open|window\.print/);
  assert.match(js, /-webkit-line-clamp:2/);
  assert.match(js, /recortarNombreEtiqueta/);
  assert.match(js, /flex-shrink:0/);
});


const VK013 = "HARUHARU wonder Black Rice Moisture Airyfit Daily Sunscreen SPF50+/PA++++";
const VK007 = "[ANUA] Heartleaf Quercetinol Pore Deep Cleansing Foam 150ml";
const VK014 = "HARUHARU wonder Centella 5% Niacinamide Radiance Gel Cream (90g)";

test("el nombre de la etiqueta cabe en 2 líneas y si no, se corta con …", () => {
  assert.equal(recortarNombreEtiqueta("Crema"), "Crema");
  assert.equal(recortarNombreEtiqueta("  Aceite   Limpiador - Eyenlip "), "Aceite Limpiador - Eyenlip");
  assert.ok(lineasNombreEtiqueta(VK007).length <= 2);
  assert.equal(recortarNombreEtiqueta(VK007), VK007);

  assert.ok(lineasNombreEtiqueta(VK013).length > 2, "VK-013 se pasaba de 2 líneas y tapaba el código de barras");
  const c13 = recortarNombreEtiqueta(VK013);
  assert.ok(c13.endsWith("…"));
  assert.ok(lineasNombreEtiqueta(c13).length <= 2);
  assert.ok(!c13.includes("SPF50+/PA++++"));
  assert.ok(c13.startsWith("HARUHARU wonder Black Rice"));

  assert.ok(lineasNombreEtiqueta(VK014).length > 2);
  const c14 = recortarNombreEtiqueta(VK014);
  assert.ok(c14.endsWith("…"));
  assert.ok(lineasNombreEtiqueta(c14).length <= 2);
  assert.ok(!c14.includes("(90g)"));
});

test("etiqueta_imprimir envía el nombre recortado a 2 líneas", async () => {
  const { db, calls } = mk();
  const r = await h(db, "etiqueta_imprimir", {
    token: "cos", codigo: "VK-013", nombre: VK013, consig: false, orden: "Conteo 04-dic", cantidad: 1,
  });
  assert.equal(r.ok, true);
  const envio = calls.find((c) => c.name === "dymo_print_encolar");
  assert.ok(envio);
  const nom = String(envio!.args.p_nombre);
  assert.ok(nom.endsWith("…"));
  assert.ok(lineasNombreEtiqueta(nom).length <= 2);
  assert.ok(!nom.includes("SPF50+/PA++++"));
  assert.equal(envio!.args.p_codigo, "SUNSU-VK-013");
});
