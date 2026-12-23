// Emilia 2026-12-19: pago directo $0, Dejaneira fuera del selector, extras de aprendiz y nota de paquetes de recepción.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { MemoryDb } from "./db.ts";
import { handle } from "./handlers.ts";
import "./handlers_extra.ts";
import "./tk_pago_directo_api.ts";
import { calcularCiclo, CFG_DEF, type CosmMark, type Row, type TicketIn } from "./domain.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const CICLO = "2026-11-26";

function ctx(db: MemoryDb, now = "2026-12-10T16:00:00Z") {
  db.tables.set("sesiones", [{ token: "t-emi", uid: "emi", rol: "admin", exp: "2099-01-01T00:00:00.000Z" }]);
  return {
    db, now: new Date(now),
    env: {} as Record<string, string | undefined>,
    fetchImpl: fetch,
    legacyLogin: async () => ({ ok: false }),
    token: "t-emi",
  };
}

function seedBase(extra: Record<string, Row[]> = {}) {
  return new MemoryDb({
    usuarios: [
      { id: "emi", nombre: "Emi", short: "Emi", rol: "super_admin", bloqueado: false },
      { id: "andrea", nombre: "Andrea Robles", short: "Andrea", rol: "cosmetologa", bloqueado: false },
      { id: "evelyn", nombre: "Evelyn Toapanta", short: "Evelyn", rol: "cosmetologa", bloqueado: false },
      { id: "alejandra", nombre: "Alejandra Rodriguez", short: "Alejandra", rol: "recepcion", bloqueado: false },
      { id: "dejaneira", nombre: "Dejaneira Espinoza", short: "Dejaneira", rol: "asistente_cosmetologia", bloqueado: false },
    ],
    cosmetologas: [
      { id: "andrea", nombre: "Andrea Robles", patron: "andrea%", es_cosmetologa: true, activa: true },
      { id: "evelyn", nombre: "Evelyn Toapanta", patron: "evelyn%", es_cosmetologa: true, activa: true, comision_faciales: false, aprendiz: true, fecha_inicio_aprendiz: "2026-11-02" },
      { id: "alejandra", nombre: "Alejandra Rodriguez", patron: "alejandra%", es_cosmetologa: false, activa: true },
      { id: "dejaneira", nombre: "Dejaneira Espinoza", patron: "dejaneira%", es_cosmetologa: true, activa: false, hasta: "2026-09-25" },
    ],
    catalogo: [
      { sku: "SUNSU-01", producto_servicio: "Facial S.O.S", subtotal: 30, tipo: "FACIAL", orig: {} },
      { sku: "SUNSU-18", producto_servicio: "Facial Reparación x3", subtotal: 152.61, tipo: "PAQUETE", orig: {} },
      { sku: "SUNSU-31", producto_servicio: "PDRN SERUM", subtotal: 13.04, tipo: "SERVICIO ADD-ON", orig: {} },
      { sku: "SUNSU-15", producto_servicio: "Ampolla Especial", subtotal: 13.04, tipo: "SERVICIO ADD-ON", orig: {} },
      { sku: "ML-007", producto_servicio: "Sun Protection Mild", subtotal: 65.22, precio_compra: 40, compra_comision: 40, orig: {} },
      { sku: "HT-002", producto_servicio: "Serum niacinamide", subtotal: 20, precio_compra: 8, compra_comision: 8, orig: {} },
    ],
    tickets: [],
    ...extra,
  });
}

describe("COMFIX · pago directo no comisiona", () => {
  it("un ticket pago directo con producto, paquete, facial y extras da $0 y no suma al conteo de paquetes", async () => {
    const tickets: Row[] = [
      {
        id: 1, so_num: "TK-SO-2244", timestamp: "2026-12-08T16:00:00Z", atendido_por: "Andrea Robles", id_3: "0101",
        facial_hecho: "SUNSU-01", compra_pack_3: "SUNSU-18 x3 Facial Reparación",
        servicios_adicionales: "SUNSU-31 PDRN Serum", ht_002: 1, estimado: 0,
        notas_generales: "Pago Directo EGB · 🏷 Descuento: Directo",
        orig: { justificacion_descuento: "Pago directo", "HT-002": 1 },
      },
      {
        id: 2, so_num: "TK-SO-9000", timestamp: "2026-12-08T17:00:00Z", atendido_por: "Andrea Robles", id_3: "0102",
        facial_hecho: "SUNSU-01", compra_pack_3: "SUNSU-18 x3 Facial Reparación",
        servicios_adicionales: "SUNSU-31 PDRN Serum", ht_002: 1, estimado: 180,
        orig: { "HT-002": 1 },
      },
    ];
    const db = seedBase({ tickets });
    const c = ctx(db);
    const tabla = await handle("getComisionesTabla", { token: c.token, desde: CICLO, hasta: CICLO, persona: "Andrea" }, c) as Row;
    const filas = tabla.filas as Row[];
    const det = tabla.detalle as Row;
    assert.equal(filas.find((f) => f.concepto === "Paquetes")?.total, 7.63); // solo el ticket cobrado: 5% de 152.61
    assert.equal(det.paquetes, 1);
    assert.equal((det.paquetesDet as Row[]).reduce((a, l) => a + Number(l.qty), 0), 1);
    assert.equal((det.extras as Row[]).reduce((a, l) => a + Number(l.qty), 0), 1);
    assert.equal(filas.find((f) => f.concepto === "Extras")?.total, 1);
    assert.ok(Number(filas.find((f) => f.concepto === "Faciales")?.total) > 0);
    assert.equal((det.facialesDet as Row[]).reduce((a, l) => a + Number(l.qty), 0), 1);
    assert.equal((det.productos as Row[]).reduce((a, l) => a + Number(l.qty), 0), 1);

    const soloPd = calcularCiclo([{
      fecha: "2026-12-08", cosm: "Andrea Robles", cedula: "0101", facial: "SUNSU-01",
      pack3: "SUNSU-18", pack6: "", extras: "SUNSU-31 PDRN Serum",
      exclFacial: false, exclPaquete: false, exclProducto: false, exclExtras: false,
      productos: [{ sku: "HT-002", qty: 1, ventaNeta: 20, compraComision: 8 }],
      pagoDirecto: true,
      faciales: [{ sku: "SUNSU-01", cantidad: 1 }],
      paquetes: [{ tipo: "pack3", texto: "SUNSU-18", neto: 152.61 }],
    } as TicketIn], [{ id: "andrea", nombre: "Andrea Robles", patron: "andrea%", es: true, activa: true } as CosmMark], CFG_DEF, CICLO);
    const an = soloPd.personas.find((p) => p.cosm.startsWith("Andrea"))!;
    assert.equal(an.comFaciales, 0);
    assert.equal(an.comPaquetes, 0);
    assert.equal(an.comExtras, 0);
    assert.equal(an.paquetes, 0);
    assert.equal(an.faciales, 0);
    assert.equal(an.extras, 0);
  });

  it("los tickets de pago directo del ciclo actual (TK-SO-2130/2243/2244/2251) quedan en $0", async () => {
    const tickets: Row[] = [
      { id: 2130, so_num: "TK-SO-2130", timestamp: "2026-12-08T16:29:38Z", atendido_por: "Alejandra Rodriguez", id_3: "1713922092", ml_007: 1, estimado: 0, notas_generales: "Pago Directo EGB · 🏷 Descuento: Directo", orig: { justificacion_descuento: "Pago directo", "ML-007": 1 } },
      { id: 2243, so_num: "TK-SO-2243", timestamp: "2026-12-09T15:00:00Z", atendido_por: "Andrea Robles", id_3: "0103", facial_hecho: "SUNSU-01", servicios_adicionales: "SUNSU-31 PDRN Serum", estimado: 0, notas_generales: "Pago Directo EGB", orig: { justificacion_descuento: "Pago directo" } },
      { id: 2244, so_num: "TK-SO-2244", timestamp: "2026-12-09T16:00:00Z", atendido_por: "Andrea Robles", id_3: "0104", facial_hecho: "SUNSU-01", compra_pack_3: "SUNSU-18 x3 Facial Reparación", ht_002: 1, estimado: 0, notas_generales: "Pago Directo EGB", orig: { justificacion_descuento: "Pago directo", "HT-002": 1 } },
      { id: 2251, so_num: "TK-SO-2251", timestamp: "2026-12-10T15:00:00Z", atendido_por: "Andrea Robles", id_3: "0105", facial_hecho: "SUNSU-01", estimado: 0, orig: { justificacion_descuento: "Pago directo" } },
    ];
    const db = seedBase({ tickets });
    const c = ctx(db);
    const andrea = await handle("getComisionesTabla", { token: c.token, desde: CICLO, hasta: CICLO, persona: "Andrea" }, c) as Row;
    const ale = await handle("getComisionesTabla", { token: c.token, desde: CICLO, hasta: CICLO, persona: "Alejandra" }, c) as Row;
    for (const concepto of ["Faciales", "Paquetes", "Productos", "Extras"]) {
      const fa = (andrea.filas as Row[]).find((f) => f.concepto === concepto);
      if (fa) assert.equal(Number(fa.total), 0, "Andrea " + concepto);
      const fr = (ale.filas as Row[]).find((f) => f.concepto === concepto);
      if (fr) assert.equal(Number(fr.total), 0, "Alejandra " + concepto);
    }
    assert.equal((andrea.detalle as Row).paquetes, 0);
  });

  it("al marcar pago directo, Comisiones recalcula el ticket a $0 sin tocar las líneas", async () => {
    const db = seedBase({
      tickets: [{
        id: 2244, so_num: "TK-SO-2244", timestamp: "2026-12-09T16:00:00Z", atendido_por: "Andrea Robles", id_3: "0104",
        facial_hecho: "SUNSU-01", compra_pack_3: "SUNSU-18 x3 Facial Reparación",
        servicios_adicionales: "SUNSU-31 PDRN Serum", ht_002: 1, estimado: 180, orig: { "HT-002": 1 },
      }],
    });
    const c = ctx(db);
    const antes = await handle("getComisionesTabla", { token: c.token, desde: CICLO, hasta: CICLO, persona: "Andrea" }, c) as Row;
    assert.ok(Number((antes.filas as Row[]).find((f) => f.concepto === "Total")?.total) > 0);
    const marca = await handle("tk_marcar_pago_directo", { token: c.token, clave: "TK-SO-2244" }, c) as Row;
    assert.equal(marca.ok, true, JSON.stringify(marca));
    const despues = await handle("getComisionesTabla", { token: c.token, desde: CICLO, hasta: CICLO, persona: "Andrea" }, c) as Row;
    for (const concepto of ["Faciales", "Paquetes", "Productos", "Extras", "Total"]) {
      assert.equal(Number((despues.filas as Row[]).find((f) => f.concepto === concepto)?.total), 0, concepto);
    }
    assert.equal((despues.detalle as Row).paquetes, 0);
  });
});

describe("COMFIX · selector de Comisiones", () => {
  it("Dejaneira (activa = false) no aparece en el selector del ciclo actual", async () => {
    const db = seedBase({
      tickets: [
        { id: 1, timestamp: "2026-12-08T15:00:00Z", atendido_por: "Andrea Robles", id_3: "0101", facial_hecho: "SUNSU-01", orig: {} },
      ],
    });
    const c = ctx(db);
    const tabla = await handle("getComisionesTabla", { token: c.token, desde: CICLO, hasta: CICLO }, c) as Row;
    const nombres = (tabla.personas as string[]) || [];
    assert.equal(nombres.some((n) => /dejaneira/i.test(n)), false, "Dejaneira no debe salir: " + nombres.join(", "));
    assert.ok(nombres.some((n) => /andrea/i.test(n)));
    assert.ok(nombres.some((n) => /alejandra/i.test(n)));
  });

  it("las listas de respaldo ya no incluyen a Dejaneira", () => {
    const beta = readFileSync(join(root, "beta-screens.js"), "utf8");
    const html = readFileSync(join(root, "index.html"), "utf8");
    assert.doesNotMatch(beta, /id:'dejaneira'/);
    assert.doesNotMatch(beta, /fallback=\['Andrea Robles','Daniela Mora','Dejaneira Espinoza'/);
    assert.doesNotMatch(beta, /\{name:'Dejaneira Espinoza'\}/);
    assert.doesNotMatch(html, /id: "dejaneira"/);
  });
});

describe("COMFIX · extras de aprendiz", () => {
  it("cada línea de Extras aplica el 12.5% y la suma cuadra con el total, sin montos negativos", async () => {
    const extras = Array.from({ length: 20 }, (_, i) => i % 2 ? "SUNSU-31 PDRN Serum" : "SUNSU-15 Ampolla Especial · Hidratación").join(" | ");
    const db = seedBase({
      tickets: [{
        id: 1, timestamp: "2026-12-08T15:00:00Z", atendido_por: "Evelyn Toapanta", id_3: "0101",
        facial_hecho: "SUNSU-01", servicios_adicionales: extras, orig: {},
      }],
    });
    const c = ctx(db);
    const tabla = await handle("getComisionesTabla", { token: c.token, desde: CICLO, hasta: CICLO, persona: "Evelyn" }, c) as Row;
    const total = Number((tabla.filas as Row[]).find((f) => f.concepto === "Extras")?.total);
    const lineas = (tabla.detalle as Row).extras as Row[];
    assert.ok(lineas.length >= 2);
    for (const l of lineas) {
      assert.ok(Number(l.monto) >= 0, l.nombre + " no debe ser negativo: " + l.monto);
      assert.equal(Number(l.monto), Math.round(Number(l.qty) * 1 * 0.125 * 100) / 100);
    }
    const suma = Math.round(lineas.reduce((a, l) => a + Number(l.monto), 0) * 100) / 100;
    assert.equal(suma, total);
    assert.equal(total, 2.5); // 20 extras × $1 × 12.5%
  });
});

describe("COMFIX · recepción no comisiona paquetes", () => {
  // DEV-139 (Emilia 2026-12-23): desde el ciclo 2026-11-26 recepción sí comisiona paquetes normales; la regla anterior queda para ciclos cerrados.
  it("Alejandra (es_cosmetologa = false) tiene comisión $0 y no muestra «5% de $…»", async () => {
    const db = seedBase({
      tickets: [{
        id: 1, timestamp: "2026-11-08T15:00:00Z", atendido_por: "Alejandra Rodriguez", id_3: "0101",
        compra_pack_3: "SUNSU-18 x3 Facial Reparación", estimado: 175.5, orig: {},
      }],
    });
    const c = ctx(db);
    const tabla = await handle("getComisionesTabla", { token: c.token, desde: "2026-10-26", hasta: "2026-10-26", persona: "Alejandra Rodriguez" }, c) as Row;
    assert.equal(Number((tabla.filas as Row[]).find((f) => f.concepto === "Paquetes")?.total), 0);
    const det = (tabla.detalle as Row).paquetesDet as Row[];
    assert.ok(det.length >= 1);
    for (const l of det) {
      assert.equal(Number(l.monto), 0);
      assert.doesNotMatch(String(l.nota || ""), /5%\s*de\s*\$/);
      assert.match(String(l.nota || ""), /No comisiona paquetes \(recepción\)/);
    }
  });
});
