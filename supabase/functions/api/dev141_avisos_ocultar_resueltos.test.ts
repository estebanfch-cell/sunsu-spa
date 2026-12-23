// Avisos de raíz (Emilia 2026-12-23):
// 1) Solicitudes pendientes siguen saliendo hasta resolverse (no se ocultan con notif_leer).
// 2) Al aprobar/rechazar desaparecen inmediatamente de notif_mias y getSolicitudes.
// 3) Al editar directamente un paquete (pq_guardar) o ticket (tk_guardar) como admin se auto-cierran
//    las solicitudes pendientes de ese mismo registro (y cerrarSolicitudesYaAplicadas cubre paquete_beta).
// 4) Avisos informativos/aprobados ya leídos (como «Conteo aprobado: CF-001») desaparecen de notif_mias.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { MemoryDb } from "./db.ts";
import { handle } from "./handlers.ts";
import "./conteo_fisico_api.ts";
import "./inline_api.ts";
import "./paquetes_beta_api.ts";
import "./tickets_beta_api.ts";
import type { Row } from "./domain.ts";
import type { Ctx } from "./lib.ts";

const root = new URL("../../../", import.meta.url);
const file = (p: string) => readFileSync(new URL(p, root), "utf8");
const s = (v: unknown) => (v == null ? "" : String(v));

function semilla() {
  const db = new MemoryDb();
  db.tables.set("sesiones", [
    { token: "adm", uid: "emi", rol: "admin", exp: "2099-01-01T00:00:00.000Z" },
    { token: "efch", uid: "efch", rol: "admin", exp: "2099-01-01T00:00:00.000Z" },
    { token: "rec", uid: "alejandra", rol: "recepcion", exp: "2099-01-01T00:00:00.000Z" },
  ]);
  db.tables.set("usuarios", [
    { id: "emi", nombre: "Emilia", short: "Emilia", rol: "admin", bloqueado: false },
    { id: "efch", nombre: "EFCH", short: "EFCH", rol: "admin", bloqueado: false },
    { id: "alejandra", nombre: "Alejandra Rodriguez", short: "Alejandra", rol: "recepcion", bloqueado: false },
  ]);
  db.tables.set("app_usuarios", []);
  db.tables.set("beta_notificaciones", []);
  db.tables.set("solicitudes_cambio", []);
  db.tables.set("permisos", []);
  db.tables.set("beta_conteos", []);
  db.tables.set("log_acciones", []);
  db.tables.set("paquetes", []);
  db.tables.set("beta_paquete_ajustes", []);
  db.tables.set("tickets", []);
  db.tables.set("beta_tickets", []);
  db.tables.set("beta_ticket_lineas", []);
  db.tables.set("beta_clientes", []);
  const c = { db, now: new Date("2026-12-23T14:30:00.000Z"), env: {}, fetchImpl: fetch, legacyLogin: async () => ({}) } as unknown as Ctx;
  const h = (a: string, tok: string, p: Row = {}) => handle(a, { token: tok, ...p }, { ...c, token: tok } as never) as Promise<Row>;
  return { db, h, c };
}

describe("Avisos de raíz · pendientes, resolución, edición directa y FYI leídos", () => {
  it("mantiene visibles las solicitudes pendientes incluso tras notif_leer, y desaparecen al aprobar o rechazar", async () => {
    const { db, h } = semilla();
    db.tables.set("solicitudes_cambio", [
      {
        id: "sol-1",
        solicitante: "Alejandra Rodriguez",
        solicitante_uid: "alejandra",
        creado: "2026-12-22T18:34:00Z",
        tabla: "paquete_beta",
        fila: "396623",
        tipo: "cambio",
        propuestos: { vendido_por: "Andrea Robles" },
        motivo: "Vendió Andre.",
        estado: "pendiente",
        etiqueta: "Paquete PQ-0099 · Juan Pablo Gonzalez",
        enlace: "#/m/gift/paquetes/396623",
      },
      {
        id: "sol-2",
        solicitante: "Alejandra Rodriguez",
        solicitante_uid: "alejandra",
        creado: "2026-12-22T19:00:00Z",
        tabla: "paquete_beta",
        fila: "396624",
        tipo: "cambio",
        propuestos: { vendido_por: "Daniela Mora" },
        motivo: "Corregir vendedora",
        estado: "pendiente",
        etiqueta: "Paquete PQ-0100 · Test",
        enlace: "#/m/gift/paquetes/396624",
      },
    ]);
    db.tables.set("paquetes", [
      { id: 396623, sheet_row: 6786, codigo: "PACK-6786", beta_codigo: "PQ-0099", nombres: "Juan Pablo", apellidos: "Gonzalez", vendido_por: "Alejandra Rodriguez", sku: "SUNSU-18", paquete: "SUNSU-18 x3", dia: 22, mes: 12, ano: 2026 },
      { id: 396624, sheet_row: 6787, codigo: "PACK-6787", beta_codigo: "PQ-0100", nombres: "Test", apellidos: "Uno", vendido_por: "Alejandra Rodriguez", sku: "SUNSU-18", paquete: "SUNSU-18 x3", dia: 22, mes: 12, ano: 2026 },
    ]);

    const antes = await h("notif_mias", "adm");
    assert.equal(antes.sinLeer, 2);
    assert.ok((antes.items as Row[]).some((x) => s(x.ref_id) === "sol-1" && x.pendiente === true));
    assert.ok((antes.items as Row[]).some((x) => s(x.ref_id) === "sol-2" && x.pendiente === true));

    // Abrir campana / notif_leer NO silencia pendientes vivos
    await h("notif_leer", "adm", { todas: true });
    const trasLeer = await h("notif_mias", "adm");
    assert.equal(trasLeer.sinLeer, 2);

    // Aprobar sol-1 -> desaparece de inmediato
    const okApr = await h("solicitud_resolver", "adm", { id: "sol-1", aprobar: true });
    assert.equal(okApr.ok, true, s(okApr.error));
    const trasApr = await h("notif_mias", "adm");
    assert.equal(trasApr.sinLeer, 1);
    assert.ok(!(trasApr.items as Row[]).some((x) => s(x.ref_id) === "sol-1"));

    // Rechazar sol-2 -> desaparece de inmediato
    const okRech = await h("solicitud_resolver", "adm", { id: "sol-2", aprobar: false, comentario: "No aplica" });
    assert.equal(okRech.ok, true, s(okRech.error));
    const trasRech = await h("notif_mias", "adm");
    assert.equal(trasRech.sinLeer, 0);
    assert.equal((trasRech.items as Row[]).length, 0);
  });

  it("al editar directamente un paquete como admin (pq_guardar) se auto-cierran sus solicitudes pendientes", async () => {
    const { db, h } = semilla();
    db.tables.set("paquetes", [
      { id: 396623, sheet_row: 6786, codigo: "PACK-6786", beta_codigo: "PQ-0099", nombres: "Juan Pablo", apellidos: "Gonzalez", vendido_por: "Alejandra Rodriguez", sku: "SUNSU-18", paquete: "SUNSU-18 x3", dia: 22, mes: 12, ano: 2026 },
    ]);
    db.tables.set("solicitudes_cambio", [
      {
        id: "sol-pq",
        solicitante: "Alejandra Rodriguez",
        solicitante_uid: "alejandra",
        creado: "2026-12-22T18:34:00Z",
        tabla: "paquete_beta",
        fila: "396623",
        tipo: "cambio",
        propuestos: { vendido_por: "Andrea Robles" },
        motivo: "Vendió Andre.",
        estado: "pendiente",
        etiqueta: "Paquete PQ-0099 · Juan Pablo Gonzalez",
        enlace: "#/m/gift/paquetes/396623",
      },
    ]);

    const antes = await h("notif_mias", "adm");
    assert.equal(antes.sinLeer, 1);

    const g = await h("pq_guardar", "adm", { id: 396623, datos: { vendido_por: "Andrea Robles" } });
    assert.equal(g.ok, true, s(g.error));

    const sol = db.tables.get("solicitudes_cambio")!.find((r) => r.id === "sol-pq")!;
    assert.equal(sol.estado, "aprobado");
    const despues = await h("notif_mias", "adm");
    assert.equal(despues.sinLeer, 0);
    assert.equal((despues.items as Row[]).length, 0);
  });

  it("cerrarSolicitudesYaAplicadas también detecta cambios ya aplicados en paquete_beta vía beta_paquete_ajustes", async () => {
    const { db, h } = semilla();
    db.tables.set("paquetes", [
      { id: 396623, sheet_row: 6786, codigo: "PACK-6786", beta_codigo: "PQ-0099", nombres: "Juan Pablo", apellidos: "Gonzalez", vendido_por: "Alejandra Rodriguez", sku: "SUNSU-18", paquete: "SUNSU-18 x3", dia: 22, mes: 12, ano: 2026 },
    ]);
    db.tables.set("beta_paquete_ajustes", [
      { paquete_id: 396623, datos: { vendido_por: "Andrea Robles" }, usos: {}, borrado: false },
    ]);
    db.tables.set("solicitudes_cambio", [
      {
        id: "sol-pq-ya",
        solicitante: "Alejandra Rodriguez",
        solicitante_uid: "alejandra",
        creado: "2026-12-22T18:34:00Z",
        tabla: "paquete_beta",
        fila: "396623",
        tipo: "cambio",
        propuestos: { vendido_por: "Andrea Robles" },
        motivo: "Vendió Andre.",
        estado: "pendiente",
        etiqueta: "Paquete PQ-0099 · Juan Pablo Gonzalez",
      },
    ]);

    const r = await h("notif_mias", "adm");
    assert.equal(r.sinLeer, 0);
    assert.equal((r.items as Row[]).length, 0);
    assert.equal(db.tables.get("solicitudes_cambio")!.find((x) => x.id === "sol-pq-ya")?.estado, "aprobado");
  });

  it("al editar directamente un ticket como admin (tk_guardar) se auto-cierran sus solicitudes pendientes", async () => {
    const { db, h } = semilla();
    db.tables.set("tickets", [
      {
        sheet_row: 100,
        so_num: "TK-SO-2313",
        clave: "TK-SO-2313",
        dia: 22,
        mes: 12,
        ano: 2026,
        nombre: "Juan Pablo",
        apellido: "Gonzalez",
        atendido_por: "Alejandra Rodriguez",
        orig: { so_num: "TK-SO-2313" },
      },
    ]);
    db.tables.set("beta_tickets", [
      {
        clave: "TK-SO-2313",
        so_num: "TK-SO-2313",
        atendido_por: "Alejandra Rodriguez",
        datos: { atendido_por: "Alejandra Rodriguez", notas: "antes" },
      },
    ]);
    db.tables.set("solicitudes_cambio", [
      {
        id: "sol-tk",
        solicitante: "Alejandra Rodriguez",
        solicitante_uid: "alejandra",
        creado: "2026-12-22T18:34:00Z",
        tabla: "ticket_detalle",
        fila: "TK-SO-2313",
        tipo: "cambio",
        propuestos: { notas: "corregido" },
        motivo: "Cambiar nota",
        estado: "pendiente",
        etiqueta: "Edición de TK-SO-2313",
      },
    ]);
    db.tables.set("beta_notificaciones", [
      {
        id: "n-tk",
        usuario: "emi",
        tipo: "edicion_ticket",
        titulo: "Solicitud de edición de ticket",
        cuerpo: "Alejandra pidió editar TK-SO-2313",
        link: "#/m/tickets/t/TK-SO-2313",
        ref_id: "sol-tk",
        created_at: "2026-12-22T18:34:00Z",
      },
    ]);

    const g = await h("tk_guardar", "adm", { clave: "TK-SO-2313", datos: { notas: "corregido" } });
    assert.equal(g.ok, true, s(g.error));
    assert.equal(db.tables.get("solicitudes_cambio")!.find((x) => x.id === "sol-tk")?.estado, "aprobado");
    assert.ok(db.tables.get("beta_notificaciones")!.find((x) => x.id === "n-tk")?.leida_at);
    const despues = await h("notif_mias", "adm");
    assert.equal(despues.sinLeer, 0);
    assert.equal((despues.items as Row[]).length, 0);
  });

  it("oculta avisos informativos/aprobados viejos ya leídos como «Conteo aprobado: CF-001» y desaparecen tras notif_leer", async () => {
    const { db, h } = semilla();
    db.tables.set("beta_notificaciones", [
      {
        id: "n-cf-viejo",
        usuario: "efch",
        tipo: "conteo_aprobado",
        titulo: "Conteo aprobado: CF-001",
        cuerpo: "Gracias. El conteo quedó aprobado.",
        link: "#/m/conteos/cf/5cf84247-f69b-4505-bfb0-5812b780e0e7",
        ref_id: "5cf84247-f69b-4505-bfb0-5812b780e0e7",
        leida_at: "2026-11-19T18:05:44.375Z",
        created_at: "2026-11-19T18:05:38.896Z",
      },
      {
        id: "n-fyi-nuevo",
        usuario: "efch",
        tipo: "solicitud_aprobada",
        titulo: "Solicitud aprobada",
        cuerpo: "Aprobaron tu solicitud.",
        link: "#/m/solicitudes",
        ref_id: "sol-x",
        leida_at: null,
        created_at: "2026-12-23T14:00:00Z",
      },
    ]);

    const r1 = await h("notif_mias", "efch");
    const items1 = (r1.items || []) as Row[];
    assert.ok(!items1.some((x) => x.id === "n-cf-viejo"), "Conteo aprobado ya leído no debe volver a salir");
    assert.ok(items1.some((x) => x.id === "n-fyi-nuevo" && !x.leida), "FYI no leído sí sale una vez");
    assert.equal(r1.sinLeer, 1);

    await h("notif_leer", "efch", { id: "n-fyi-nuevo" });
    const r2 = await h("notif_mias", "efch");
    assert.equal(r2.sinLeer, 0);
    assert.equal((r2.items as Row[]).length, 0, "tras leerlo desaparece por completo de Avisos");
  });

  it("UI invalida caché de avisos al leer o editar y mantiene caché PWA al día", () => {
    const html = file("index.html");
    const sw = file("sw.js");
    assert.match(html, /pq_guardar|pq_borrar|tk_guardar|tk_cancelar|eliminarTicket|cf_revisar|notif_leer/);
    assert.match(html, /window.SUNSU_CACHE = "sunsu-2026-12-23-PAGO-DIRECTO-SALDO"/);
    assert.match(sw, /const CACHE = "sunsu-2026-12-23-PAGO-DIRECTO-SALDO"/);
  });
});
