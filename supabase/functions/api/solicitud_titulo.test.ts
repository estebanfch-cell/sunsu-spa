import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { tituloSolicitud, tituloAprobacion } from "./solicitud_titulo.ts";
import { MemoryDb } from "./db.ts";
import { handle } from "./handlers.ts";
import "./inline_api.ts";
import "./aprobaciones_api.ts";
import type { Row } from "./domain.ts";
import type { Ctx } from "./lib.ts";

const root = new URL("../../../", import.meta.url);
const file = (p: string) => readFileSync(new URL(p, root), "utf8");

describe("tituloSolicitud", () => {
  it("la eliminación de un ticket no dice «Edición de»", () => {
    assert.equal(tituloSolicitud({
      tipo: "eliminacion", tabla: "ticket_detalle", fila: "TK-SO-2047",
      etiqueta: "Edición de TK-SO-2047", motivo: "Ticket repetido",
    }), "Eliminar ticket TK-SO-2047");
  });
  it("la eliminación de una gift card queda clara", () => {
    assert.equal(tituloSolicitud({
      tipo: "eliminacion", tabla: "gift_beta", fila: "439",
      etiqueta: "Gift card 26-187 · Cristina Ordoñez",
    }), "Eliminar gift card 26-187 · Cristina Ordoñez");
  });
  it("una edición de ticket sigue diciendo Edición de", () => {
    assert.equal(tituloSolicitud({
      tipo: "cambio", tabla: "ticket_detalle", fila: "TK-SO-1934",
      etiqueta: "Edición de TK-SO-1934",
    }), "Edición de TK-SO-1934");
  });
  it("el título de aprobaciones antepone quién lo pidió", () => {
    assert.equal(tituloAprobacion({
      tipo: "eliminacion", tabla: "ticket_detalle", fila: "TK-SO-2047",
      etiqueta: "Edición de TK-SO-2047", solicitante: "Alejandra Rodriguez",
    }), "Alejandra Rodriguez · Eliminar ticket TK-SO-2047");
  });
});

describe("Mis solicitudes · toque abre el detalle", () => {
  it("las tarjetas son botones con id y el detalle trae Aprobar/Rechazar para admin", () => {
    const html = file("index.html");
    assert.match(html, /function renderMisSolicitudes\(/);
    assert.match(html, /data-sol-id=/);
    assert.match(html, /function abrirDetalleSolicitud\(/);
    assert.match(html, /function bindMisSolicitudes\(/);
    assert.match(html, /bindMisSolicitudes\(main\)/);
    assert.match(html, /Eliminar ticket/);
    assert.match(html, /solicitud_resolver/);
    assert.match(html, /data-sol-ok/);
    assert.match(html, /data-sol-no/);
    assert.match(html, /Aprobar/);
    assert.match(html, /Rechazar/);
    assert.doesNotMatch(html, /tipo === "eliminacion" \? "Eliminación" : "Cambio"/);
    // No hay cancelar: el backend no lo soporta.
    assert.doesNotMatch(html, /Cancelar solicitud/);
  });
  it("el panel de solicitudes usa el mismo título claro", () => {
    const js = file("beta-inline.js");
    assert.match(js, /tituloSolicitud/);
    assert.match(js, /typeof window.tituloSolicitud === "function"/);
  });
});

describe("getSolicitudes y Aprobaciones exponen el título", () => {
  function ctxDe(db: MemoryDb, now = "2026-12-02T19:30:00-05:00"): Ctx {
    return { db, now: new Date(now), env: {}, fetchImpl: fetch, legacyLogin: async () => ({}) } as unknown as Ctx;
  }
  it("getSolicitudes agrega titulo y las aprobaciones no dicen solo el nombre", async () => {
    const db = new MemoryDb();
    db.tables.set("sesiones", [
      { token: "adm", uid: "efch", rol: "admin", exp: "2099-01-01T00:00:00.000Z" },
    ]);
    db.tables.set("usuarios", [
      { id: "efch", nombre: "Esteban", short: "EFCH", rol: "admin", bloqueado: false },
    ]);
    db.tables.set("app_usuarios", []);
    db.tables.set("beta_notificaciones", []);
    db.tables.set("solicitudes_cambio", [
      {
        id: "1fd6f9b6-f097-4e0f-b0fd-07bc99e6138b",
        solicitante: "Alejandra Rodriguez", solicitante_uid: "alejandra",
        creado: "2026-12-01T19:47:39.55+00:00",
        tabla: "ticket_detalle", fila: "TK-SO-2047", tipo: "eliminacion",
        etiqueta: "Edición de TK-SO-2047", motivo: "Ticket repetido",
        estado: "pendiente", enlace: "#/m/tickets/t/TK-SO-2047", prueba: false,
      },
      {
        id: "234ed43a-9bfb-47b8-9a1e-fcb3d4340f3b",
        solicitante: "Alejandra Rodriguez", solicitante_uid: "alejandra",
        creado: "2026-11-30T18:13:37.523+00:00",
        tabla: "gift_beta", fila: "439", tipo: "eliminacion",
        etiqueta: "Gift card 26-187 · Cristina Ordoñez", motivo: "Se duplico , la 188 esta bien",
        estado: "pendiente", enlace: "#/m/gift/cards/439", prueba: false,
      },
    ]);
    db.tables.set("permisos", []);
    db.tables.set("beta_ajustes", []);
    db.tables.set("log_acciones", []);
    const c = ctxDe(db);
    const h = (a: string, p: Row = {}) => handle(a, { token: "adm", ...p }, { ...c, token: "adm" } as never) as Promise<Row>;
    const r = await h("getSolicitudes");
    const items = (r.items || []) as Row[];
    assert.equal(items.length, 2);
    const tk = items.find((x) => x.fila === "TK-SO-2047")!;
    const gc = items.find((x) => x.fila === "439")!;
    assert.equal(tk.titulo, "Eliminar ticket TK-SO-2047");
    assert.equal(gc.titulo, "Eliminar gift card 26-187 · Cristina Ordoñez");
    const apr = await h("aprobaciones_pendientes");
    const grupo = ((apr.grupos || []) as Row[]).find((g) => g.id === "solicitudes") as Row;
    const aprItems = (grupo.items || []) as Row[];
    assert.ok(aprItems.some((it) => String(it.titulo).includes("Eliminar ticket TK-SO-2047")));
    assert.ok(aprItems.some((it) => String(it.titulo).includes("Eliminar gift card 26-187")));
    assert.ok(aprItems.every((it) => String(it.titulo) !== "Alejandra Rodriguez"));
  });
});
