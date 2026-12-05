import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MemoryDb } from "./db.ts";
import { handle } from "./handlers.ts";
import { lineasEditadasAMano, overlayComision } from "./ticket_beta.ts";
import type { Row } from "./domain.ts";

// DEV-69: lineas_beta=true SIN filas en beta_ticket_lineas (la escritura murió por CPU) no puede borrar extras/productos de las comisiones.
function ctx(db: MemoryDb) {
  db.tables.set("sesiones", [{ token: "t-emi", uid: "emi", rol: "admin", exp: "2099-01-01T00:00:00.000Z" }]);
  return { db, now: new Date("2026-12-05T16:00:00Z"), env: {} as Record<string, string | undefined>, fetchImpl: fetch, legacyLogin: async () => ({ ok: false }), token: "t-emi" };
}
const EXTRAS = "SUNSU-15 Ampolla Especial · Brillo, Elasticidad | SUNSU-31 PDRN Serum | SUNSU-36 Yoga Facial Drenante";
function seed(lineas: Row[], historial: Row[] = [{ accion: "factura Migo" }]) {
  return new MemoryDb({
    usuarios: [
      { id: "emi", nombre: "Emi", short: "Emi", rol: "super_admin", bloqueado: false },
      { id: "andrea", nombre: "Andrea Robles", short: "Andrea", rol: "cosmetologa", bloqueado: false },
    ],
    cosmetologas: [{ id: "andrea", nombre: "Andrea Robles", patron: "andrea%", es_cosmetologa: true, activa: true }],
    tickets: [{ id: 1, sheet_row: 1, so_num: "TK-SO-2097", timestamp: "2026-12-04T13:54:52Z", atendido_por: "Andrea Robles", id_3: "1204627960", facial_hecho: "SUNSU-05 Facial Porcelana", paquete: "SI, 6/6", servicios_adicionales: EXTRAS, estimado: 88.15, orig: {} }],
    catalogo: [
      { sku: "SUNSU-31", producto_servicio: "PDRN SERUM", subtotal: 13.04, tipo: "SERVICIO ADD-ON", orig: {} },
      { sku: "SUNSU-15", producto_servicio: "Ampolla Especial", subtotal: 13.04, tipo: "SERVICIO ADD-ON", orig: {} },
      { sku: "SUNSU-36", producto_servicio: "YOGA FACIAL DRENANTE", subtotal: 13.04, tipo: "SERVICIO ADD-ON", orig: {} },
    ],
    beta_tickets: [{ clave: "TK-SO-2097", lineas_beta: true, total: 88.17, subtotal: 76.67, historial, datos: {} }],
    beta_ticket_lineas: lineas,
  });
}
const extrasDe = async (db: MemoryDb) => {
  const c = ctx(db);
  const tabla = await handle("getComisionesTabla", { token: c.token, desde: "2026-11-26", hasta: "2026-12-25", persona: "Andrea" }, c) as Row;
  return { total: (tabla.filas as Row[]).find((f) => f.concepto === "Extras")?.total, det: (tabla.detalle as Row).extras as Row[] };
};
const base = (fecha = "2026-12-04") => ({ fecha, productos: [], exclFacial: false, exclPaquete: false, exclProducto: false, exclExtras: false, extras: EXTRAS } as never);

describe("DEV-69 lineas_beta sin líneas", () => {
  it("Comisiones: sin filas de línea, los extras del ticket pagan igual (4 extras = $4)", async () => {
    const { total, det } = await extrasDe(seed([]));
    assert.equal(total, 4);
    assert.equal(det.reduce((a, l) => a + Number(l.qty), 0), 4);
    assert.ok(det.some((l) => l.sku === "SUNSU-36"));
  });

  it("con las líneas repuestas el total es el mismo", async () => {
    const L = (i: number, sku: string, nombre: string, cantidad: number) => ({ id: "l" + i, ticket_clave: "TK-SO-2097", orden: i, tipo: "extra", sku, nombre, cantidad, precio_unit: 15, total_linea: 15 * cantidad, excluir_comision: false });
    const { total } = await extrasDe(seed([L(1, "15", "Ampolla Especial", 2), L(2, "31", "PDRN SERUM", 1), L(3, "36", "YOGA FACIAL DRENANTE", 1)]));
    assert.equal(total, 4);
  });

  it("overlayComision: líneas vacías caen a servicios_adicionales; con líneas manda lo de las líneas", () => {
    const cab = { clave: "X", lineas_beta: true, historial: [{ accion: "factura Migo" }] };
    assert.match(String(overlayComision(base(), cab, []).extras), /SUNSU-36/);
    const solo = [{ tipo: "extra", sku: "31", nombre: "PDRN SERUM", cantidad: 1, excluir_comision: false }];
    assert.equal(overlayComision(base(), cab, solo).extras, "31 PDRN SERUM");
  });

  it("líneas sin extras: se respalda con lo guardado salvo que alguien editó las líneas a mano", () => {
    const soloFacial = [{ tipo: "facial", sku: "05", nombre: "Facial Porcelana", cantidad: 1, precio_unit: 0 }];
    const cab = { clave: "X", lineas_beta: true, historial: [{ accion: "factura Migo" }] };
    assert.match(String(overlayComision(base(), cab, soloFacial).extras), /SUNSU-31/);
    const cabEd = { clave: "X", lineas_beta: true, historial: [{ accion: "factura Migo" }, { accion: "edición" }] };
    assert.equal(overlayComision(base(), cabEd, soloFacial).extras, "");
    // Un ciclo ya cerrado no se mueve.
    assert.equal(overlayComision(base("2026-11-19"), cab, soloFacial).extras, "");
    assert.equal(lineasEditadasAMano(cab), false);
    assert.equal(lineasEditadasAMano(cabEd), true);
  });
});
