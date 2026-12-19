// Campana de Avisos: acuses internos fuera, pendientes vivos, categorías y notif_leer.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { MemoryDb } from "./db.ts";
import { handle } from "./handlers.ts";
import "./conteo_fisico_api.ts";
import "./asistencia_api.ts";
import "./inline_api.ts";
import "./ticket_edicion_api.ts";
import { categoriaDeAviso } from "./avisos_auto.ts";
import type { Row } from "./domain.ts";
import type { Ctx } from "./lib.ts";

const root = new URL("../../../", import.meta.url);
const file = (p: string) => readFileSync(new URL(p, root), "utf8");

function ctxDe(db: MemoryDb, now = "2026-12-19T12:00:00-05:00"): Ctx {
  return { db, now: new Date(now), env: {}, fetchImpl: fetch, legacyLogin: async () => ({}) } as unknown as Ctx;
}

function semilla() {
  const db = new MemoryDb();
  db.tables.set("sesiones", [
    { token: "adm", uid: "emi", rol: "admin", exp: "2099-01-01T00:00:00.000Z" },
    { token: "sa", uid: "efch", rol: "super_admin", exp: "2099-01-01T00:00:00.000Z" },
    { token: "cos", uid: "u-ana", rol: "cosmetologa", exp: "2099-01-01T00:00:00.000Z" },
  ]);
  db.tables.set("usuarios", [
    { id: "emi", nombre: "Emilia", short: "Emilia", rol: "admin", bloqueado: false },
    { id: "efch", nombre: "EFCH", short: "EFCH", rol: "super_admin", bloqueado: false },
    { id: "u-ana", nombre: "Ana", short: "Ana", rol: "cosmetologa", bloqueado: false },
  ]);
  db.tables.set("app_usuarios", []);
  db.tables.set("beta_notificaciones", []);
  db.tables.set("solicitudes_cambio", []);
  db.tables.set("permisos", []);
  db.tables.set("beta_conteos", []);
  db.tables.set("beta_ajustes", []);
  db.tables.set("log_acciones", []);
  db.tables.set("beta_ticket_cancelados", []);
  db.tables.set("tickets", []);
  db.tables.set("beta_tickets", []);
  const c = ctxDe(db);
  const h = (a: string, tok: string, p: Row = {}) => handle(a, { token: tok, ...p }, { ...c, token: tok } as never) as Promise<Row>;
  return { db, h, c };
}

function s(v: unknown): string { return v == null ? "" : String(v); }

describe("campana · notif_mias y notif_leer", () => {
  it("nunca devuelve filas con título «Aviso descartado»", async () => {
    const { db, h } = semilla();
    db.tables.set("beta_notificaciones", [
      { id: "n-ok", usuario: "emi", tipo: "solicitud_aprobada", titulo: "Solicitud aprobada", cuerpo: "Listo.", created_at: "2026-12-19T10:00:00Z" },
      { id: "n-ack", usuario: "emi", tipo: "edicion_ticket", titulo: "Aviso descartado", cuerpo: "", ref_id: "sol-x", leida_at: "2026-12-19T11:00:00Z", created_at: "2026-12-19T11:00:00Z" },
    ]);
    const r = await h("notif_mias", "adm");
    const items = (r.items || []) as Row[];
    assert.ok(!items.some((x) => s(x.titulo) === "Aviso descartado"));
    assert.ok(items.some((x) => x.id === "n-ok"));
  });

  it("un aviso cuya solicitud ya fue aprobada o rechazada desaparece de notif_mias", async () => {
    const { db, h } = semilla();
    db.tables.set("solicitudes_cambio", [
      { id: "sol-ok", tabla: "ticket_detalle", fila: "TK-SO-1934", tipo: "cambio", estado: "aprobado", creado: "2026-12-18T10:00:00Z" },
      { id: "sol-no", tabla: "ticket_detalle", fila: "TK-SO-1935", tipo: "eliminacion", estado: "rechazado", creado: "2026-12-18T11:00:00Z" },
    ]);
    db.tables.set("beta_notificaciones", [
      { id: "n-edit", usuario: "emi", tipo: "edicion_ticket", titulo: "Solicitud de edición de ticket", cuerpo: "Ana pidió editar TK-SO-1934", link: "#/m/tickets/t/TK-SO-1934", ref_id: "sol-ok", created_at: "2026-12-18T10:00:00Z" },
      { id: "n-del", usuario: "emi", tipo: "anulacion_ticket", titulo: "Solicitud para eliminar ticket", cuerpo: "Ana pidió eliminar TK-SO-1935", link: "#/m/tickets/t/TK-SO-1935", ref_id: "sol-no", created_at: "2026-12-18T11:00:00Z" },
    ]);
    const r = await h("notif_mias", "adm");
    const items = (r.items || []) as Row[];
    assert.ok(!items.some((x) => x.id === "n-edit" || x.id === "n-del" || s(x.ref_id) === "sol-ok" || s(x.ref_id) === "sol-no"));
  });

  it("un permiso o solicitud pendiente mantiene pendiente, no leída y sinLeer >= 1 aunque se abra la campana", async () => {
    const { db, h } = semilla();
    db.tables.set("solicitudes_cambio", [
      { id: "sol-pend", tabla: "ticket_detalle", fila: "TK-SO-2001", tipo: "cambio", estado: "pendiente", creado: "2026-12-19T09:00:00Z", solicitante: "Ana", enlace: "#/m/tickets/t/TK-SO-2001" },
    ]);
    db.tables.set("permisos", [
      { id_1: "p-pend", empleada: "Ana", tipo: "VACACIONES", estado: "PENDIENTE", fecha_inicio: "2026-12-22", fecha_fin: "2026-12-24" },
    ]);
    db.tables.set("beta_notificaciones", [
      { id: "n-edit", usuario: "emi", tipo: "edicion_ticket", titulo: "Solicitud de edición de ticket", cuerpo: "Ana pidió editar TK-SO-2001", link: "#/m/tickets/t/TK-SO-2001", ref_id: "sol-pend", created_at: "2026-12-19T09:00:00Z" },
      { id: "n-perm", usuario: "emi", tipo: "permiso", titulo: "Solicitud de permiso", cuerpo: "Ana pidió vacaciones del 2026-12-22 al 2026-12-24.", link: "#/m/personal/permisos", ref_id: "p-pend", created_at: "2026-12-19T09:05:00Z" },
    ]);
    await h("notif_leer", "adm", { ids: ["n-edit", "n-perm"], todas: false });
    const r = await h("notif_mias", "adm");
    const items = (r.items || []) as Row[];
    const edit = items.find((x) => s(x.ref_id) === "sol-pend" || x.id === "n-edit");
    const perm = items.find((x) => s(x.ref_id) === "p-pend" || x.id === "n-perm");
    assert.ok(edit, "la edición pendiente sigue en la campana");
    assert.ok(perm, "el permiso pendiente sigue en la campana");
    assert.equal(edit!.pendiente, true);
    assert.equal(edit!.leida, false);
    assert.equal(perm!.pendiente, true);
    assert.equal(perm!.leida, false);
    assert.ok(((r.sinLeer as number) || 0) >= 1);
    const rows = db.tables.get("beta_notificaciones") || [];
    assert.ok(!rows.find((x) => x.id === "n-edit")?.leida_at, "notif_leer no marca leído un pendiente vivo");
    assert.ok(!rows.find((x) => x.id === "n-perm")?.leida_at);
  });

  it("categoria distingue edicion, cancelacion y permiso", async () => {
    assert.equal(categoriaDeAviso({ tipo: "edicion_ticket", titulo: "Solicitud de edición de ticket" }), "edicion");
    assert.equal(categoriaDeAviso({ tipo: "anulacion_ticket", titulo: "Solicitud para eliminar ticket" }), "cancelacion");
    assert.equal(categoriaDeAviso({ tipo: "edicion_ticket", titulo: "Solicitud para eliminar ticket" }, { tipo: "eliminacion", tabla: "ticket_detalle" }), "cancelacion");
    assert.equal(categoriaDeAviso({ tipo: "permiso", titulo: "Solicitud de permiso" }), "permiso");
    const { db, h } = semilla();
    db.tables.set("solicitudes_cambio", [
      { id: "sol-e", tabla: "ticket_detalle", fila: "TK-SO-2002", tipo: "cambio", estado: "pendiente", creado: "2026-12-19T09:00:00Z", solicitante: "Ana" },
      { id: "sol-c", tabla: "ticket_detalle", fila: "TK-SO-2003", tipo: "eliminacion", estado: "pendiente", creado: "2026-12-19T09:10:00Z", solicitante: "Ana" },
    ]);
    db.tables.set("permisos", [
      { id_1: "p-2", empleada: "Ana", tipo: "PERSONAL", estado: "PENDIENTE", fecha_inicio: "2026-12-21", fecha_fin: "2026-12-21" },
    ]);
    const r = await h("notif_mias", "adm");
    const items = (r.items || []) as Row[];
    assert.equal(items.find((x) => s(x.ref_id) === "sol-e")?.categoria, "edicion");
    assert.equal(items.find((x) => s(x.ref_id) === "sol-c")?.categoria, "cancelacion");
    assert.equal(items.find((x) => s(x.ref_id) === "p-2")?.categoria, "permiso");
  });

  it("un admin ve el pendiente aunque no exista fila previa en beta_notificaciones", async () => {
    const { db, h } = semilla();
    db.tables.set("solicitudes_cambio", [
      { id: "sol-nueva", tabla: "ticket_detalle", fila: "TK-SO-2010", tipo: "cambio", estado: "pendiente", creado: "2026-12-19T11:00:00Z", solicitante: "Ana", enlace: "#/m/tickets/t/TK-SO-2010" },
    ]);
    const r = await h("notif_mias", "sa");
    const items = (r.items || []) as Row[];
    const hit = items.find((x) => s(x.ref_id) === "sol-nueva" || x.id === "sol:sol-nueva");
    assert.ok(hit, "el super_admin ve la solicitud pendiente sin aviso previo");
    assert.equal(hit!.pendiente, true);
    assert.equal(hit!.leida, false);
    assert.ok(((r.sinLeer as number) || 0) >= 1);
  });

  it("al resolver la solicitud el aviso desaparece al refrescar notif_mias", async () => {
    const { db, h } = semilla();
    db.tables.set("solicitudes_cambio", [
      { id: "sol-r", tabla: "cliente_beta", fila: "c:1", tipo: "cambio", estado: "pendiente", creado: "2026-12-19T11:00:00Z", solicitante: "Ana", solicitante_uid: "u-ana", etiqueta: "Ficha" },
    ]);
    db.tables.set("beta_notificaciones", [
      { id: "n-sol", usuario: "emi", tipo: "solicitud", titulo: "Solicitud de cambio", cuerpo: "Ana pidió un cambio", ref_id: "sol-r", created_at: "2026-12-19T11:00:00Z" },
    ]);
    const antes = await h("notif_mias", "adm");
    assert.ok(((antes.items || []) as Row[]).some((x) => s(x.ref_id) === "sol-r" || x.id === "n-sol"));
    const ok = await h("solicitud_resolver", "adm", { id: "sol-r", aprobar: false, comentario: "no" });
    assert.equal(ok.ok, true, String(ok.error || ""));
    const despues = await h("notif_mias", "adm");
    assert.ok(!((despues.items || []) as Row[]).some((x) => s(x.ref_id) === "sol-r" || x.id === "n-sol"));
  });
});

describe("campana · UI", () => {
  it("pinta colores por tipo, Leyenda, badge persistente y un solo Reintentar en Permisos", () => {
    const html = file("index.html");
    assert.match(html, /#FEF3C7/);
    assert.match(html, /#D97706/);
    assert.match(html, /#FEE2E2/);
    assert.match(html, /#DC2626/);
    assert.match(html, /#DBEAFE/);
    assert.match(html, /#2563EB/);
    assert.match(html, /id="notif-leyenda"/);
    assert.match(html, /Leyenda ▾/);
    assert.match(html, /Edición de ticket/);
    assert.match(html, /Cancelación de ticket/);
    assert.match(html, /Permiso \/ vacaciones/);
    assert.match(html, /function marcarNotifLeidas/);
    assert.match(html, /!it\.pendiente/);
    assert.match(html, /setInterval\(\(\) => \{\s*if \(document\.visibilityState === "visible"/);
    assert.match(html, /visibilitychange/);
    assert.match(html, /invalidarNotifMias/);
    const cascaron = html.slice(html.indexOf("function htmlPermisosCascaron"), html.indexOf("function applySession"));
    assert.doesNotMatch(cascaron, /Reintentar/);
    const failPerm = html.slice(html.indexOf("async function renderPersonalPermisos"), html.indexOf("async function renderPersonalMultas"));
    assert.match(failPerm, /htmlPermisosCascaron\(\) \+ fail/);
  });
});
