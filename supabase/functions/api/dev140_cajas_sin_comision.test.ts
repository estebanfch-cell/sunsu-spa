// DEV-140 (Emilia 2026-12-23): cajas de gift card (INV-123) y cualquier caja vendida nunca generan comisión ($0.00)
// para nadie (ni cosmetólogas ni recepción). Aplica desde el ciclo abierto 2026-11-26 para no alterar ciclos cerrados.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  CICLO_CAJAS_SIN_COMISION_DESDE,
  aplicaSinComisionCajas,
  comisionProductos,
  esProductoSinComision,
  type Row,
} from "./domain.ts";
import { preciosDe, snapProducto } from "./productos.ts";
import { recalcular } from "./ventas.ts";
import { MemoryDb } from "./db.ts";
import { handle } from "./handlers.ts";

const CICLO_ABIERTO = "2026-11-26";
const CICLO_CERRADO = "2026-10-26";

function mkCtx(db: MemoryDb) {
  db.tables.set("sesiones", [{ token: "t-emi", uid: "emi", name: "Emi", short: "Emi", rol: "super_admin", exp: "2099-01-01T00:00:00.000Z" }]);
  return { db, now: new Date("2026-12-23T15:00:00Z"), env: {} as Record<string, string | undefined>, fetchImpl: fetch, legacyLogin: async () => ({ ok: false }), token: "t-emi" };
}

function seed(tickets: Row[], lineas: Row[] = [], extraCatalogo: Row[] = []) {
  return new MemoryDb({
    usuarios: [
      { id: "emi", nombre: "Emi", short: "Emi", rol: "super_admin", bloqueado: false },
      { id: "andrea", nombre: "Andrea Robles", short: "Andrea", rol: "cosmetologa", bloqueado: false },
      { id: "alejandra", nombre: "Alejandra Rodriguez", short: "Alejandra", rol: "recepcion", bloqueado: false },
    ],
    cosmetologas: [
      { id: "andrea", nombre: "Andrea Robles", patron: "andrea%", es_cosmetologa: true, activa: true },
      { id: "alejandra", nombre: "Alejandra Rodriguez", patron: "alejandra%", es_cosmetologa: false, activa: true },
    ],
    catalogo: [
      { sku: "SUNSU-18", producto_servicio: "PAQUETE (3) FACIAL REPARACIÓN", tipo: "PAQUETE", subtotal: 152.61, total_con_iva: 175.5, activo: true },
      { sku: "SUNSU-AS-005", producto_servicio: "Serum Centella", tipo: "PRODUCTO", subtotal: 26.95, total_con_iva: 30.99, precio_compra: 18.48, compra_comision: 18.48, activo: true },
      ...extraCatalogo,
    ],
    erp_productos: [
      { sku: "INV-123", nombre: "Caja de gift card", categoria: "Gift card", clase: "producto", uso: "venta", precio_venta: 3, beta_pvp: 3, activo: true },
    ],
    tickets,
    beta_tickets: [],
    beta_ticket_lineas: lineas,
    beta_migo_facturas_vivo: [],
    promos: [],
    ciclo_override: [],
    multas_descuentos: [],
    app_kv: [],
    inventario_base: [],
  });
}

async function tabla(db: MemoryDb, ciclo: string, persona: string) {
  const c = mkCtx(db);
  return await handle("getComisionesTabla", { token: c.token, desde: ciclo, hasta: ciclo, persona }, c) as Row;
}

const fila = (t: Row, concepto: string) => Number((t.filas as Row[]).find((f) => f.concepto === concepto)?.total ?? 0);

describe("DEV-140 · Cajas de gift card y empaque sin comisión ($0.00)", () => {
  it("esProductoSinComision detecta INV-123 y variantes de caja de gift card/empaque, sin afectar productos reales", () => {
    assert.equal(esProductoSinComision("INV-123"), true);
    assert.equal(esProductoSinComision("SUNSU-INV-123"), true);
    assert.equal(esProductoSinComision("inv-123", "Caja de gift card"), true);
    assert.equal(esProductoSinComision("INV-999", "Caja de gift card grande"), true);
    assert.equal(esProductoSinComision("INV-998", "Caja de regalo"), true);
    assert.equal(esProductoSinComision("INV-997", "Caja de empaque"), true);
    assert.equal(esProductoSinComision("INV-996", "Cajas de gift card"), true);

    assert.equal(esProductoSinComision("AS-005", "Serum Centella"), false);
    assert.equal(esProductoSinComision("ML-005", "Whitening A Serum - Dr.esthe"), false);
    assert.equal(esProductoSinComision("VK-001", "Caja de mascarillas x5"), false);
  });

  it("comisionProductos da $0.00 para INV-123 desde 2026-11-26, pero protege ciclos cerrados (< 2026-11-26)", () => {
    assert.equal(CICLO_CAJAS_SIN_COMISION_DESDE, "2026-11-26");
    assert.equal(aplicaSinComisionCajas("2026-11-26"), true);
    assert.equal(aplicaSinComisionCajas("2026-10-26"), false);

    const items = [
      { sku: "INV-123", nombre: "Caja de gift card", venta: 2.61, compra: 0, qty: 1, excluido: false },
      { sku: "AS-005", nombre: "Serum Centella", venta: 26.95, compra: 18.48, qty: 1, excluido: false },
    ];
    // Ciclo abierto (y sin ciclo): solo comisiona AS-005 = 30% * (26.95 - 18.48) = 2.54
    assert.equal(comisionProductos(items, 0.3, undefined, CICLO_ABIERTO), 2.54);
    assert.equal(comisionProductos(items, 0.3, undefined), 2.54);
    // Ciclo cerrado: mantiene 0.78 + 2.54 = 3.32 para no alterar nóminas ya pagadas
    assert.equal(comisionProductos(items, 0.3, undefined, CICLO_CERRADO), 3.32);
  });

  it("snapProducto, preciosDe y ventas.recalcular dan $0.00 para INV-123 y variantes de caja", () => {
    const snapCaja = snapProducto({ tipo: "producto", sku: "INV-123", nombre: "Caja de gift card", ventaNeta: 2.61, qty: 1, costoRealUnit: 0, compraComisionUnit: 0 });
    assert.equal(snapCaja.comision, 0);

    const snapVar = snapProducto({ tipo: "producto", sku: "INV-555", nombre: "Caja de regalo", ventaNeta: 5, qty: 2, costoRealUnit: 0, compraComisionUnit: 0 });
    assert.equal(snapVar.comision, 0);

    const snapReal = snapProducto({ tipo: "producto", sku: "AS-005", nombre: "Serum Centella", ventaNeta: 26.95, qty: 1, costoRealUnit: 15, compraComisionUnit: 18.48 });
    assert.equal(snapReal.comision, 2.54);

    const prCaja = preciosDe(undefined, { sku: "INV-123", nombre: "Caja de gift card", precio_venta: 3, beta_pvp: 3 }, 0);
    assert.equal(prCaja.comision, 0);

    const rec = recalcular([
      { clase: "producto", sku: "INV-123", nombre: "Caja de gift card", cantidad: 2, precio: 2.61, costo: 0 },
      { clase: "producto", sku: "AS-005", nombre: "Serum Centella", cantidad: 1, precio: 26.95, costo: 18.48 },
    ], 0);
    assert.equal(rec.comProductos, 2.54);
  });

  it("getComisionesTabla (ciclo 2026-11-26): ni cosmetóloga (Andrea) ni recepción (Alejandra) ganan comisión por INV-123", async () => {
    const tickets: Row[] = [
      {
        id: 1, so_num: "TK-SO-2313", timestamp: "2026-12-22T13:20:00Z", atendido_por: "Andrea Robles",
        nombre: "Juan Pablo", apellido: "Gonzalez", id_3: "1700000001", compra_pack_3: "SUNSU-18",
        estimado: 178.5, orig: { beta: true, "INV-123": 1 },
      },
      {
        id: 2, so_num: "TK-SO-2319", timestamp: "2026-12-22T15:00:00Z", atendido_por: "Alejandra Rodriguez",
        nombre: "Cesar", apellido: "Encalada", id_3: "1700000002", estimado: 68,
        orig: { beta: true, "INV-123": 2 },
      },
    ];
    const lineas: Row[] = [
      { id: "l1", ticket_clave: "TK-SO-2313", tipo: "paquete", sku: "18", nombre: "PAQUETE (3) FACIAL REPARACIÓN", cantidad: 1, total_linea: 175.5, venta_neta: 152.61, compra_comision: 0, comision: 0, excluir_comision: false },
      { id: "l2", ticket_clave: "TK-SO-2313", tipo: "producto", sku: "INV-123", nombre: "Caja de gift card", cantidad: 1, total_linea: 3, venta_neta: 2.61, compra_comision: 0, comision: 0.78, excluir_comision: false },
      { id: "l3", ticket_clave: "TK-SO-2319", tipo: "producto", sku: "INV-123", nombre: "Caja de gift card", cantidad: 2, total_linea: 6, venta_neta: 5.22, compra_comision: 0, comision: 1.57, excluir_comision: false },
    ];
    const db = seed(tickets, lineas);

    const resAnd = await tabla(db, CICLO_ABIERTO, "Andrea Robles");
    assert.equal(fila(resAnd, "Productos"), 0);
    assert.equal(fila(resAnd, "Paquetes"), 7.63);
    assert.equal(Number((resAnd.detalle as Row).productosN), 0);

    const resAle = await tabla(db, CICLO_ABIERTO, "Alejandra Rodriguez");
    assert.equal(fila(resAle, "Productos"), 0);
    assert.equal(Number((resAle.detalle as Row).productosN), 0);
  });

  it("getComisionesTabla (ciclo cerrado 2026-10-26): mantiene el cálculo histórico sin alterar nóminas pagadas", async () => {
    const tickets: Row[] = [
      {
        id: 10, so_num: "TK-SO-1988", timestamp: "2026-11-24T15:00:00Z", atendido_por: "Andrea Robles",
        nombre: "Daniela", apellido: "Moncayo", id_3: "1700000010", estimado: 193.5,
        orig: { beta: true, "INV-123": 1 },
      },
    ];
    const lineas: Row[] = [
      { id: "l10", ticket_clave: "TK-SO-1988", tipo: "producto", sku: "INV-123", nombre: "Caja de gift card", cantidad: 1, total_linea: 3, venta_neta: 2.61, compra_comision: 0, comision: 0.78, excluir_comision: false },
    ];
    const db = seed(tickets, lineas);
    const res = await tabla(db, CICLO_CERRADO, "Andrea Robles");
    assert.equal(fila(res, "Productos"), 0.78);
  });

  it("getCatalogo devuelve comVta = 0 para INV-123 aunque esté en catalogo", async () => {
    const db = seed([], [], [
      { sku: "INV-123", producto_servicio: "Caja de gift card", tipo: "PRODUCTO", subtotal: 2.61, total_con_iva: 3, precio_compra: 0, compra_comision: 0, activo: true },
    ]);
    const c = mkCtx(db);
    const cat = await handle("getCatalogo", { token: c.token }, c) as Row[];
    const caja = cat.find((x) => x.sku === "INV-123");
    assert.ok(caja, "INV-123 debe aparecer en getCatalogo");
    assert.equal(caja.comVta, 0);
    assert.equal(caja.com, 0);
  });
});
