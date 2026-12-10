import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { MemoryDb } from "./db.ts";
import { handle } from "./handlers.ts";
import "./tickets_beta_api.ts";
import type { Row } from "./domain.ts";

const root = new URL("../../../", import.meta.url);
const IMG0 = "data:image/jpeg;base64," + "A".repeat(200);
const IMG1 = "data:image/jpeg;base64," + "B".repeat(240);

function semilla() {
  const db = new MemoryDb();
  db.tables.set("sesiones", [
    { token: "adm", uid: "admin", rol: "admin", name: "Emilia", exp: "2099-01-01T00:00:00.000Z" },
    { token: "rec", uid: "u-ale", rol: "recepcion", name: "Alejandra", exp: "2099-01-01T00:00:00.000Z" },
    { token: "cos", uid: "u-ana", rol: "cosmetologa", name: "Ana Pérez", exp: "2099-01-01T00:00:00.000Z" },
    { token: "otra", uid: "u-luz", rol: "cosmetologa", name: "Luz Mora", exp: "2099-01-01T00:00:00.000Z" },
  ]);
  db.tables.set("usuarios", [
    { id: "admin", nombre: "Emilia", short: "Emilia", rol: "admin", bloqueado: false },
    { id: "u-ale", nombre: "Alejandra", short: "Alejandra", rol: "recepcion", bloqueado: false },
    { id: "u-ana", nombre: "Ana Pérez", short: "Ana", rol: "cosmetologa", bloqueado: false },
    { id: "u-luz", nombre: "Luz Mora", short: "Luz", rol: "cosmetologa", bloqueado: false },
  ]);
  db.tables.set("tickets", [
    { id: 1, sheet_row: 10, so_num: "TK-SO-1", timestamp: "2026-11-01T15:00:00Z", atendido_por: "Ana Pérez", nombre: "María", apellido: "Banda", id_3: "1700000001", fotos_antes: "" },
  ]);
  for (const t of ["beta_clientes", "beta_tickets", "app_modulos", "app_archivos", "solicitudes_cambio"]) if (!db.tables.has(t)) db.tables.set(t, []);
  const c = { db, now: new Date("2026-12-10T16:30:00Z"), env: {} as Record<string, string | undefined>, fetchImpl: fetch, legacyLogin: async () => ({}) };
  const h = (a: string, tok: string, p: Row = {}) => handle(a, { token: tok, ...p }, { ...c, token: tok }) as Promise<Row>;
  return { db, h };
}

describe("DEV-86b · girar una foto ya guardada", () => {
  it("reemplaza los píxeles del mismo archivo y guarda respaldo del original", async () => {
    const { h, db } = semilla();
    assert.equal((await h("tk_agregar_fotos", "rec", { clave: "TK-SO-1", momento: "antes", imagenes: [IMG0] })).ok, true);
    const ref = String(db.tables.get("tickets")![0].fotos_antes);
    const id = ref.replace("archivo:", "");
    const r = await h("tk_foto_girar", "cos", { clave: "TK-SO-1", archivo: id, imagen: IMG1, grados: 180 });
    assert.equal(r.ok, true, String(r.error));
    const arch = db.tables.get("app_archivos")!;
    const mismo = arch.find((a) => a.id === id)!;
    assert.equal(mismo.data_b64, "B".repeat(240), "el mismo archivo ahora tiene la imagen girada");
    const bk = arch.find((a) => a.kind === "foto_backup_giro")!;
    assert.ok(bk, "hay respaldo");
    assert.equal(bk.data_b64, "A".repeat(200), "el respaldo es el original");
    assert.equal(String(db.tables.get("tickets")![0].fotos_antes), ref, "la referencia del ticket no cambia");
  });
  it("permisos: otra cosmetóloga (no dueña) no puede; recepción y admin sí; foto ajena al ticket se rechaza", async () => {
    const { h, db } = semilla();
    await h("tk_agregar_fotos", "rec", { clave: "TK-SO-1", momento: "antes", imagenes: [IMG0] });
    const id = String(db.tables.get("tickets")![0].fotos_antes).replace("archivo:", "");
    const no = await h("tk_foto_girar", "otra", { clave: "TK-SO-1", archivo: id, imagen: IMG1 });
    assert.match(String(no.error), /permiso/);
    assert.match(String((await h("tk_foto_girar", "rec", { clave: "TK-SO-1", archivo: "noexiste", imagen: IMG1 })).error), /no es de este ticket/);
    assert.match(String((await h("tk_foto_girar", "adm", { clave: "TK-SO-1", archivo: id, imagen: "hola" })).error), /inválida/);
    assert.equal((await h("tk_foto_girar", "rec", { clave: "TK-SO-1", archivo: "archivo:" + id, imagen: IMG1 })).ok, true);
  });
  it("UI: vista previa con ↺ ↻ 180° antes de guardar, EXIF con createImageBitmap, visor con Guardar giro", () => {
    const bs = readFileSync(new URL("beta-screens.js", root), "utf8");
    const tk = readFileSync(new URL("mc-tickets.js", root), "utf8");
    const cl = readFileSync(new URL("mc-clientes.js", root), "utf8");
    assert.match(bs, /window.SunsuGirar=/);
    assert.match(bs, /↺<br>Girar izquierda/);
    assert.match(bs, /↻<br>Girar derecha/);
    assert.match(bs, /⇅<br>Girar 180°/);
    assert.ok(bs.includes("createImageBitmap(file,{imageOrientation:'from-image'})"));
    assert.match(bs, /SunsuGirar\.revisarArchivos\(archivos/);
    assert.match(bs, /💾 Guardar giro/);
    assert.match(tk, /SunsuGirar\.revisarArchivos\(fs/);
    assert.match(tk, /data-girar-tk/);
    assert.match(cl, /visorHerramientas/);
  });
});
