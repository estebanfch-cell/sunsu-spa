// DEV-152 (TK-SO-2307, 23/12/2026): aprobar una solicitud de cambio de clienta (Marisa Batallas → Paulina Romero)
// solo escribía en beta_tickets.datos, sin actualizar tickets (nombre/apellido/id_3/notas/recomendaciones) y
// corrompiendo además la ficha beta_clientes de la clienta ANTERIOR con los datos de la nueva.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { MemoryDb } from "./db.ts";
import { handle } from "./handlers.ts";
import "./tickets_beta_api.ts";
import "./ticket_edicion_api.ts";
import "./inline_api.ts";
import "./aprobaciones_api.ts";
import "./tickets_lista_api.ts";
import "./clientes_beta_api.ts";
import type { Row } from "./domain.ts";

function semilla(extra: Record<string, Row[]> = {}) {
  const db = new MemoryDb({
    sesiones: [
      { token: "dan", uid: "daniela", rol: "cosmetologa", name: "Daniela Mora", exp: "2099-01-01T00:00:00.000Z" },
      { token: "efch", uid: "efch", rol: "admin", name: "EFCH", exp: "2099-01-01T00:00:00.000Z" },
    ],
    usuarios: [
      { id: "daniela", nombre: "Daniela Mora", short: "Daniela", rol: "cosmetologa", bloqueado: false },
      { id: "efch", nombre: "EFCH", short: "EFCH", rol: "admin", bloqueado: false },
    ],
    cosmetologas: [
      { id: "daniela", nombre: "Daniela Mora", patron: "daniela%", es_cosmetologa: true, activa: true, comision_faciales: true },
    ],
    catalogo: [
      { sku: "SUNSU-40", producto_servicio: "Facial Reset 3x1", tipo: "FACIAL", total_con_iva: 95, subtotal: 82.61, activo: true, orig: {} },
      { sku: "SUNSU-31", producto_servicio: "PDRN Serum", tipo: "EXTRA", total_con_iva: 15, subtotal: 13.04, activo: true, orig: {} },
      { sku: "SUNSU-AS-004", producto_servicio: "Tónico Centella", tipo: "PRODUCTO", total_con_iva: 27.99, subtotal: 24.34, activo: true, orig: {} },
    ],
    tickets: [{
      id: 646650, sheet_row: null, so_num: "TK-SO-2307", beta_num: "TK-20261222-2001", timestamp: "2026-12-22T12:26:39Z",
      atendido_por: "Daniela Mora", nombre: "Marisa", apellido: "Batallas", id_3: "1707301741",
      facial_hecho: "SUNSU-40 Facial Reset 3x1", servicios_adicionales: "SUNSU-31 PDRN Serum",
      notas_generales: "Notas viejas de Marisa", recomendaciones: "Recomendaciones viejas",
      estimado: 137.99, paquete: "", fac: false, cob: false, orig: { beta: true, so_num: "TK-SO-2307" },
    }],
    beta_tickets: [],
    beta_ticket_lineas: [],
    beta_clientes: [
      {
        key: "c:1707301741", codigo: null, nombre: "Maria Isabel Batallas", cedula: "1707301741",
        datos: { telefono: "+593 98 458 8322" }, historial: [], borrado: false,
      },
      {
        key: "c:1703565091", codigo: "C-B00077", nombre: "Paulina Romero", cedula: "1703565091",
        datos: { email: "zuka21@gmail.com" }, historial: [], borrado: false,
      },
    ],
    clientas_registro: [
      { id: 1, cedula: "1707301741", nombre: "Maria Isabel", apellido: "Batallas", telefono: "+593 98 458 8322", timestamp: "2026-11-18T15:56:44Z" },
      { id: 2, cedula: "1703565091", nombre: "Paulina", apellido: "Romero", email: "zuka21@gmail.com", timestamp: "2026-12-22T14:50:00Z" },
    ],
    clientas_antiguas: [],
    paquetes: [], erp_bodegas: [], erp_stock: [], erp_movimientos: [], erp_productos: [],
    app_modulos: [], cabina_inventario: [], inventario_base: [], promos: [],
    solicitudes_cambio: [], beta_stock_movimientos: [], beta_ticket_snaps: [],
    beta_cuadre_link: [], beta_pagos: [], beta_ticket_flags: [],
    beta_migo_facturas_vivo: [], beta_sku_alias: [], log_acciones: [],
    beta_notificaciones: [], app_archivos: [], beta_ticket_envios: [], envios_tarjetas: [],
    beta_ticket_borradores: [],
    ...extra,
  });
  const c = {
    db,
    now: new Date("2026-12-23T02:35:51.626Z"),
    env: {} as Record<string, string | undefined>,
    fetchImpl: fetch,
    legacyLogin: async () => ({ ok: false }),
  };
  const h = (a: string, tok: string, p: Row = {}) => handle(a, { token: tok, ...p }, { ...c, token: tok } as never) as Promise<Row>;
  return { db, h };
}

describe("DEV-152: aprobar solicitud de cambio de clienta actualiza tickets, lista y detalle sin corromper fichas", () => {
  it("TK-SO-2307: aprobar cambio Marisa Batallas → Paulina Romero actualiza tickets, tk_get y tk_historial, y deja intacta la ficha de Marisa", async () => {
    const { db, h } = semilla({
      solicitudes_cambio: [{
        id: "sol-2307",
        solicitante: "Daniela Mora",
        solicitante_uid: "daniela",
        creado: "2026-12-22T20:45:01.556Z",
        tabla: "ticket_detalle",
        fila: "TK-SO-2307",
        tipo: "cambio",
        motivo: "Por error se hizo el ticket en el nombre de otra cliente",
        estado: "pendiente",
        etiqueta: "Edición de TK-SO-2307",
        propuestos: {
          edicion_form: true,
          _via: "edición de ticket",
          form: {
            nombre: "Paulina",
            apellido: "Romero",
            cedula: "1703565091",
            facial: "SUNSU-40 Facial Reset 3x1",
            extras: "SUNSU-31 PDRN Serum",
            notas: "Notas nuevas de Paulina",
            recomendaciones: "Recomendaciones nuevas de Paulina",
          },
          datos: {
            nombre: "Paulina",
            apellido: "Romero",
            cedula: "1703565091",
            notas: "Notas nuevas de Paulina",
            recomendaciones: "Recomendaciones nuevas de Paulina",
          },
        },
      }],
    });

    const apr = await h("solicitud_resolver", "efch", { id: "sol-2307", aprobar: true });
    assert.equal(apr.error, undefined, String(apr.error));
    assert.equal(apr.ok, true);
    assert.equal(apr.estado, "aprobado");

    // 1. La fila real en tickets se actualizó
    const tkRow = (db.tables.get("tickets") || []).find((t) => t.so_num === "TK-SO-2307")!;
    assert.equal(tkRow.nombre, "Paulina");
    assert.equal(tkRow.apellido, "Romero");
    assert.equal(tkRow.id_3, "1703565091");
    assert.equal(tkRow.notas_generales, "Notas nuevas de Paulina");
    assert.equal(tkRow.recomendaciones, "Recomendaciones nuevas de Paulina");

    // 2. El detalle (tk_get) muestra Paulina Romero y apunta a su ficha C-B00077
    const det = await h("tk_get", "efch", { clave: "TK-SO-2307" });
    assert.equal((det.ticket as Row).nombre, "Paulina");
    assert.equal((det.ticket as Row).apellido, "Romero");
    assert.equal((det.ticket as Row).cedula, "1703565091");
    assert.equal((det.info as Row).nombre, "Paulina");
    assert.equal((det.info as Row).apellido, "Romero");
    assert.equal((det.info as Row).cedula, "1703565091");
    assert.equal((det.info as Row).clienteCodigo, "C-B00077");
    assert.equal(det.clienteKey, "c:1703565091");

    // 3. La lista (tk_historial) muestra Paulina Romero y también la encuentra buscando "Paulina"
    const lista = await h("tk_historial", "efch", { limite: 20, q: "Paulina" });
    const item = (lista.items as Row[]).find((x) => x.so_num === "TK-SO-2307")!;
    assert.ok(item, "TK-SO-2307 debe aparecer al buscar Paulina");
    assert.equal(item.nombre, "Paulina");
    assert.equal(item.apellido, "Romero");
    assert.equal(item.cedula, "1703565091");

    // 4. La ficha de Marisa Batallas (clienta anterior) NO fue sobrescrita
    const marisa = (db.tables.get("beta_clientes") || []).find((c) => c.key === "c:1707301741")!;
    assert.equal(marisa.nombre, "Maria Isabel Batallas");
    assert.equal(marisa.cedula, "1707301741");
    assert.equal((marisa.datos as Row).nombres, undefined);
    assert.equal((marisa.datos as Row).apellido, undefined);
    assert.equal((marisa.datos as Row).cedula, undefined);
  });

  it("misma clienta (misma cédula, rellenar nombre/email): actualiza tickets y sí propaga a su ficha", async () => {
    const { db, h } = semilla({
      tickets: [{
        id: 646583, sheet_row: null, so_num: "TK-SO-2266", timestamp: "2026-12-19T15:00:00Z",
        atendido_por: "Daniela Mora", nombre: "", apellido: "", id_3: "310295132",
        facial_hecho: "SUNSU-40 Facial Reset 3x1", estimado: 95, orig: { beta: true, so_num: "TK-SO-2266" },
      }],
      beta_clientes: [{
        key: "c:310295132", codigo: "C-B00068", nombre: "Cathy Cox", cedula: "310295132",
        datos: {}, historial: [], borrado: false,
      }],
      clientas_registro: [{
        id: 3, cedula: "310295132", nombre: "Cathy", apellido: "Cox", timestamp: "2026-12-17T22:07:55Z",
      }],
      solicitudes_cambio: [{
        id: "sol-2266", solicitante: "Daniela Mora", solicitante_uid: "daniela",
        creado: "2026-12-19T15:30:00Z", tabla: "ticket_detalle", fila: "TK-SO-2266",
        tipo: "cambio", motivo: "completar nombre", estado: "pendiente",
        propuestos: {
          edicion_form: true,
          form: { nombre: "Catherine", apellido: "Cox", facial: "SUNSU-40 Facial Reset 3x1" },
          datos: { nombre: "Catherine", apellido: "Cox" },
        },
      }],
    });

    const apr = await h("solicitud_resolver", "efch", { id: "sol-2266", aprobar: true });
    assert.equal(apr.ok, true);
    const tkRow = (db.tables.get("tickets") || []).find((t) => t.so_num === "TK-SO-2266")!;
    assert.equal(tkRow.nombre, "Catherine");
    assert.equal(tkRow.apellido, "Cox");
    const cli = (db.tables.get("beta_clientes") || []).find((c) => c.key === "c:310295132")!;
    assert.equal((cli.datos as Row).nombres, "Catherine");
  });

  it("defensa en profundidad: si beta_tickets.datos ya tiene otra clienta aunque tickets esté desfasado, lista y detalle muestran la de datos", async () => {
    const { h } = semilla({
      beta_tickets: [{
        clave: "TK-SO-2307",
        lineas_beta: false,
        datos: { nombre: "Paulina", apellido: "Romero", cedula: "1703565091" },
        historial: [],
      }],
    });

    const det = await h("tk_get", "efch", { clave: "TK-SO-2307" });
    assert.equal((det.ticket as Row).nombre, "Paulina");
    assert.equal((det.ticket as Row).apellido, "Romero");
    assert.equal((det.ticket as Row).cedula, "1703565091");
    assert.equal((det.info as Row).clienteCodigo, "C-B00077");
    assert.equal(det.clienteKey, "c:1703565091");

    const lista = await h("tk_historial", "efch", { limite: 20 });
    const item = (lista.items as Row[]).find((x) => x.so_num === "TK-SO-2307")!;
    assert.equal(item.nombre, "Paulina");
    assert.equal(item.apellido, "Romero");
    assert.equal(item.cedula, "1703565091");
  });
});
