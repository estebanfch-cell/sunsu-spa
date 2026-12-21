// ➕ DEV-136 (Emilia 21/12/2026): «+ Nuevo cliente» desde Clientes con aviso de duplicados, y registro_publico que no
// vuelve a crear a alguien que ya tiene ficha antigua (cédula de relleno «xxxxxN») con el mismo nombre y celular.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { MemoryDb } from "./db.ts";
import { handle } from "./handlers.ts";
import "./clientes_crear_api.ts";
import { nombreCompatible } from "./clientes_crear_api.ts";
import type { Row } from "./domain.ts";

const CTX = { now: new Date("2026-12-21T20:00:00Z"), env: {} as Record<string, string | undefined>, fetchImpl: fetch, legacyLogin: async () => ({}) };

function semilla() {
  const db = new MemoryDb();
  db.tables.set("sesiones", [
    { token: "adm", uid: "admin", rol: "admin", name: "Emilia", exp: "2099-01-01T00:00:00.000Z" },
    { token: "cos", uid: "eve", rol: "cosmetologa", name: "Evelyn", exp: "2099-01-01T00:00:00.000Z" },
    { token: "vis", uid: "vis", rol: "visor", name: "Visor", exp: "2099-01-01T00:00:00.000Z" },
  ]);
  db.tables.set("usuarios", [
    { id: "admin", nombre: "Emilia", rol: "admin" }, { id: "eve", nombre: "Evelyn", rol: "cosmetologa" }, { id: "vis", nombre: "Visor", rol: "visor" },
  ]);
  db.tables.set("clientas_registro", [
    { id: 1, sheet_row: 10, timestamp: "2026-05-10T15:00:00Z", cedula: "1716768062", nombre: "Ana", apellido: "Previa", telefono: "0991234567" },
    // Ficha antigua del lote importado, con cédula de relleno y sin formulario.
    { id: 2, sheet_row: 1757, cedula: "xxxxx13", nombre: "Dorotea", apellido: "Bustamante", column_18: 126 },
    { id: 3, sheet_row: 30, timestamp: "2026-06-01T15:00:00Z", cedula: "1712345675", nombre: "Luis", apellido: "Hermano", telefono: "0987654321" },
  ]);
  db.tables.set("beta_clientes", [
    { key: "c:XXXXX13", datos: { telefono: "0996002570", email: "dorotea@example.com" }, origen: "relleno-contacto" },
    { key: "c:1716768062", datos: { email: "ana@example.com" } },
  ]);
  for (const t of ["beta_cliente_alias", "log_acciones", "paquetes", "gift_cards", "catalogo", "erp_productos", "tickets", "app_modulos", "beta_tickets"]) db.tables.set(t, []);
  const ctx = { ...CTX, db };
  const h = (a: string, p: Row = {}, token = "adm") => handle(a, { token, ...p }, ctx) as Promise<Row>;
  return { db, h };
}
const regs = (db: MemoryDb) => db.tables.get("clientas_registro") as Row[];

describe("➕ cl_crear", () => {
  it("crea una clienta nueva y aparece al instante en cl_list con código C-", async () => {
    const { db, h } = semilla();
    const antes = ((await h("cl_list")).clientes as Row[]).length;
    const r = await h("cl_crear", { nombres: "María José", apellido: "Nueva", cedula: "1738765435", telefono: "0991112233", email: "MJ@Example.com", notas: "vino por Instagram" });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.clave, "c:1738765435");
    assert.match(String(r.codigo), /^C-\d{5}$/);
    const fila = regs(db).find((x) => String(x.cedula) === "1738765435");
    assert.ok(fila); assert.equal((fila!.orig as Row).fuente, "cl_crear");
    const L = (await h("cl_list")).clientes as Row[];
    assert.equal(L.length, antes + 1);
    const c = L.find((x) => x.key === "c:1738765435");
    assert.ok(c, "la nueva clienta sale en cl_list");
    assert.equal(c!.codigo, r.codigo);
    const f = await h("cl_get", { key: r.clave });
    assert.equal((f.datos as Row).email, "mj@example.com");
    assert.equal((f.datos as Row).notas, "vino por Instagram");
  });

  it("sin cédula también se crea (clave por nombre) y sale en cl_list", async () => {
    const { h } = semilla();
    const r = await h("cl_crear", { nombres: "Pedro", apellido: "SinDocumento" }, "cos");
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.clave, "n:pedro sindocumento");
    assert.ok(((await h("cl_list")).clientes as Row[]).some((x) => x.key === "n:pedro sindocumento"));
  });

  it("nunca duplica por cédula, aunque se fuerce", async () => {
    const { db, h } = semilla();
    const n0 = regs(db).length;
    const r = await h("cl_crear", { nombres: "Otra", apellido: "Persona", cedula: "1716768062", forzar: true });
    assert.equal(r.ok, false);
    assert.equal(r.duplicadoCedula, true);
    assert.equal((r.existente as Row).key, "c:1716768062");
    assert.equal(regs(db).length, n0);
  });

  it("avisa por mismo nombre, celular o correo; con forzar crea", async () => {
    const { db, h } = semilla();
    const porNombre = await h("cl_crear", { nombres: "dorotea", apellido: "bustamante" });
    assert.equal(porNombre.posibleDuplicado, true, JSON.stringify(porNombre));
    assert.ok((porNombre.coincidencias as Row[]).some((c) => c.key === "c:XXXXX13" && (c.motivos as string[]).includes("mismo nombre")));
    const porTel = await h("cl_crear", { nombres: "Doro", apellido: "Busta", telefono: "+593 99 600 2570" });
    assert.equal(porTel.posibleDuplicado, true);
    assert.ok((porTel.coincidencias as Row[]).some((c) => (c.motivos as string[]).includes("mismo celular")));
    const porMail = await h("cl_crear", { nombres: "Anita", apellido: "Distinta", email: "ANA@example.com" });
    assert.equal(porMail.posibleDuplicado, true);
    assert.ok((porMail.coincidencias as Row[]).some((c) => c.key === "c:1716768062" && (c.motivos as string[]).includes("mismo correo")));
    const n0 = regs(db).length;
    const f = await h("cl_crear", { nombres: "dorotea", apellido: "bustamante", forzar: true });
    assert.equal(f.ok, true, JSON.stringify(f));
    assert.equal(regs(db).length, n0 + 1);
  });

  it("no repite un código C- que ya usa otra ficha", async () => {
    const { db, h } = semilla();
    // La siguiente fila sería 1758 → C-01757; si otra ficha ya guardó ese código, se salta.
    (db.tables.get("beta_clientes") as Row[]).push({ key: "c:999", codigo: "C-01757", datos: {} });
    const r = await h("cl_crear", { nombres: "Codigo", apellido: "Libre" });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.notEqual(r.codigo, "C-01757");
    const cods = ((await h("cl_list")).clientes as Row[]).map((c) => String(c.codigo || "")).filter(Boolean);
    assert.equal(cods.filter((c) => c === r.codigo).length, 1);
  });

  it("valida datos y permisos", async () => {
    const { h } = semilla();
    assert.match(String((await h("cl_crear", { nombres: "", apellido: "X" })).error), /nombre/);
    assert.match(String((await h("cl_crear", { nombres: "Solo", apellido: "", cedula: "123" })).error), /apellido|válid/);
    assert.match(String((await h("cl_crear", { nombres: "Correo", apellido: "Malo", email: "no-es-correo" })).error), /Email/);
    assert.ok((await h("cl_crear", { nombres: "Visor", apellido: "No" }, "vis")).error);
  });
});

describe("📝 registro_publico sin duplicados por contacto", () => {
  const ALTA: Row = { nombre: "Dorotea", apellido: "Bustamante", nacimiento: "1990-01-15", sector: "Cumbayá", telefono: "0996002570", autorizaFotos: "SI", consentimiento: "SI", firma: "Dorotea Bustamante" };
  it("misma persona con ficha antigua xxxxx y mismo celular: completa esa fila, no crea otra", async () => {
    const { db, h } = semilla();
    const n0 = regs(db).length;
    const r = await h("registro_publico", { ...ALTA, cedula: "0943456780" });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.actualizada, true);
    assert.equal(regs(db).length, n0);
    const f = regs(db).find((x) => String(x.sheet_row) === "1757")!;
    assert.equal(String(f.cedula).replace(/^0+/, ""), "943456780");
    assert.ok(f.timestamp);
    const L = (await h("cl_list")).clientes as Row[];
    assert.equal(L.filter((c) => /dorotea/i.test(String(c.nombre))).length, 1);
  });
  it("familiar con el mismo celular pero otro nombre sí se registra aparte", async () => {
    const { db, h } = semilla();
    const n0 = regs(db).length;
    const r = await h("registro_publico", { ...ALTA, nombre: "Pedro", apellido: "Bustamante", firma: "Pedro Bustamante", cedula: "1755512348" });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(regs(db).length, n0 + 1);
  });
  it("nombre compatible: igual o contenido con 2+ palabras", () => {
    assert.equal(nombreCompatible("Dorotéa Bustamante", "dorotea  bustamante"), true);
    assert.equal(nombreCompatible("Joselin Baez", "Joselin Gabriela Báez Torres"), true);
    assert.equal(nombreCompatible("Pedro Bustamante", "Dorotea Bustamante"), false);
  });
});

describe("🖥️ botón + Nuevo cliente", () => {
  it("está en la barra de Clientes y usa cl_crear", () => {
    const js = readFileSync(new URL("../../../mc-clientes.js", import.meta.url), "utf8");
    assert.match(js, /id="mccl-nuevo"/);
    assert.match(js, /\+ Nuevo cliente/);
    assert.match(js, /api\("cl_crear"/);
    assert.match(js, /Crear de todos modos/);
    assert.match(js, /Abrir ficha existente/);
  });
});
