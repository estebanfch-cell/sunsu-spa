// DEV-102 (Emilia 16/12/2026): la liquidación de consignación cobra cada venta en la quincena de la
// fecha real del ticket, una sola vez, y el cruce con Migo cuenta unidades (vínculo manual primero,
// sin recontar una factura de una quincena ya cerrada). Vale para todos los proveedores.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MemoryDb } from "./db.ts";
import { acotarVentaTicket, borradorConsig, fechaLiqConsig, refsMovConsig } from "./ventas.ts";
import { cobradoPorSku, controlConsig, cruceMigo, evaluarLinea, periodosCerradosConsig, quincenaDeEtiqueta, recibidoPorSku } from "./consig_tope.ts";
import { handle } from "./handlers.ts";
import "./compras_api.ts";
import "./compras_beta_api.ts";
import "./consignacion_beta_api.ts";

const VENTA = "11111111-1111-4111-8111-111111111111";

function base(familia: "AS" | "VK" | "HT", provNombre: string) {
  const db = new MemoryDb();
  db.tables.set("erp_proveedores", [{ id: "p1", nombre: provNombre, activo: true, legacy_sheet_row: 3 }]);
  db.tables.set("proveedores", [{ sheet_row: 3, nombre: provNombre, familia }]);
  db.tables.set("erp_bodegas", [{ id: VENTA, codigo: "VENTA", nombre: "Venta", tipo: "venta" }]);
  db.tables.set("erp_stock", []);
  db.tables.set("erp_consignacion_consumo", []);
  db.tables.set("beta_consig_precios", []);
  db.tables.set("ordenes_compra", []);
  return db;
}

describe("DEV-102 · la venta cae en la quincena del ticket", () => {
  it("la fecha de liquidación es la del ticket, no la del registro", () => {
    const tk = { timestamp: "2026-11-18T18:00:00Z" };
    const mov = { tipo: "venta", fecha: "2026-12-04T15:00:00Z", ticket_ref: "TK-SO-1901" };
    assert.equal(fechaLiqConsig(mov, tk), "2026-11-18");
    assert.equal(fechaLiqConsig({ tipo: "venta", fecha: "2026-12-04" }, null), "2026-12-04");
    assert.deepEqual(refsMovConsig({ ticket_ref: "", nota: "Registro conciliación 04/12/2026 · b) venta del ticket TK-SO-1714" }), ["TK-SO-1714"]);
    assert.equal(acotarVentaTicket(2, 1), 1);
    assert.equal(acotarVentaTicket(1, 1), 1);
  });

  it("un kardex del 04/12 de un ticket de noviembre no entra en 1–15 dic y no se cobra dos veces en noviembre (AS y HT)", async () => {
    const db = base("AS", "Allskin Company S.A.S");
    db.tables.get("erp_proveedores")!.push({ id: "ph", nombre: "Hebetronic S.A", activo: true, legacy_sheet_row: 4 });
    db.tables.get("proveedores")!.push({ sheet_row: 4, nombre: "Hebetronic S.A", familia: "HT" });
    db.tables.set("erp_productos", [
      { id: "a2", sku: "AS-002", nombre: "Jabón", costo_promedio: 11.26, activo: true, uso: "venta" },
      { id: "h7", sku: "HT-007", nombre: "HT 7", costo_promedio: 26.78, activo: true, uso: "venta" },
    ]);
    db.tables.set("beta_consig_precios", [
      { familia: "AS", sku: "AS-002", precio: 11.26, fuente: "oc" },
      { familia: "HT", sku: "HT-007", precio: 26.78, fuente: "oc" },
    ]);
    db.tables.set("tickets", [
      { id: 1, so_num: "TK-SO-1901", timestamp: "2026-11-18T18:00:00Z", as_002: 1, origin: "sheet", orig: { "AS-002": 1 } },
      { id: 2, so_num: "TK-SO-2058", beta_num: "TK-20261202-2058", timestamp: "2026-12-02T18:00:00Z", as_002: 1, origin: "beta", orig: { beta: true, "AS-002": 1 } },
      { id: 3, so_num: "TK-SO-1714", timestamp: "2026-10-29T18:00:00Z", ht_007: 1, origin: "sheet", orig: { "HT-007": 1 } },
      { id: 4, so_num: "TK-SO-2102", beta_num: "TK-20261205-2102", timestamp: "2026-12-05T18:00:00Z", ht_007: 1, origin: "beta", orig: { beta: true, "HT-007": 1 } },
    ]);
    db.tables.set("erp_movimientos", [
      // Conciliación 04/12: el mismo ticket viejo, dos veces, con fecha de registro 04/12.
      { id: 1, fecha: "2026-12-04T16:00:00Z", producto_id: "a2", bodega_id: VENTA, delta: -1, tipo: "venta", ticket_ref: "TK-SO-1901", propietario: "consignacion", nota: "Registro conciliación 04/12/2026 · b) venta del ticket TK-SO-1901" },
      { id: 2, fecha: "2026-12-04T16:05:00Z", producto_id: "a2", bodega_id: VENTA, delta: -1, tipo: "venta", ticket_ref: "TK-SO-1901", propietario: "consignacion", nota: "Registro conciliación 04/12/2026 · b) venta del ticket TK-SO-1901" },
      { id: 3, fecha: "2026-12-02T18:00:00Z", producto_id: "a2", bodega_id: VENTA, delta: -1, tipo: "venta", ticket_ref: "TK-20261202-2058", propietario: "consignacion" },
      { id: 4, fecha: "2026-12-04T16:00:00Z", producto_id: "h7", bodega_id: VENTA, delta: -1, tipo: "venta", nota: "Registro conciliación 04/12/2026 · b) venta del ticket TK-SO-1714", propietario: "consignacion" },
      { id: 5, fecha: "2026-12-05T18:00:00Z", producto_id: "h7", bodega_id: VENTA, delta: -1, tipo: "venta", ticket_ref: "TK-20261205-2102", propietario: "consignacion" },
    ]);
    const now = new Date("2026-12-16T15:00:00Z");
    const asDic = await borradorConsig(db, now, { proveedor_id: "p1", familia: "AS", anio: 2026, mes: 12, quincena: 1, soloConsig: true });
    const asNov = await borradorConsig(db, now, { proveedor_id: "p1", familia: "AS", anio: 2026, mes: 11, quincena: 2, soloConsig: true });
    const htDic = await borradorConsig(db, now, { proveedor_id: "ph", familia: "HT", anio: 2026, mes: 12, quincena: 1, soloConsig: true });
    const htOct = await borradorConsig(db, now, { proveedor_id: "ph", familia: "HT", anio: 2026, mes: 10, quincena: 2, soloConsig: true });
    const u = (r: Record<string, unknown>, sku: string) => (r.fact as { sku: string; vendido: number }[]).find((x) => x.sku === sku)?.vendido || 0;
    assert.equal(u(asDic, "AS-002"), 1, "diciembre solo la venta real");
    assert.equal(u(asNov, "AS-002"), 1, "noviembre: el ticket viejo, una sola vez");
    assert.equal((asNov.totales as { subtotal: number }).subtotal, 11.26);
    assert.equal(u(htDic, "HT-007"), 1);
    assert.equal(u(htOct, "HT-007"), 1, "el registro tardío vuelve a octubre y no se duplica");
    assert.equal((htDic.totales as { total: number }).total, 30.8); // 26.78 + IVA 4.017 → 4.02; 30.80
  });

  it("el kardex con el SKU corrido no crea una venta fantasma: manda el ticket", async () => {
    const db = base("VK", "Maira Fernanda Moya Rojas");
    db.tables.set("erp_productos", [
      { id: "v13", sku: "VK-013", nombre: "Trece", costo_promedio: 17.48, activo: true, uso: "venta" },
      { id: "v15", sku: "VK-015", nombre: "Quince", costo_promedio: 19.83, activo: true, uso: "venta" },
    ]);
    db.tables.set("beta_consig_precios", [{ familia: "VK", sku: "VK-013", precio: 17.48, fuente: "oc" }, { familia: "VK", sku: "VK-015", precio: 19.83, fuente: "oc" }]);
    db.tables.set("tickets", [
      { id: 9, so_num: "TK-SO-1918", timestamp: "2026-11-18T18:00:00Z", origin: "sheet", vk_015: 1, orig: { "VK-013": 1 } },
    ]);
    db.tables.set("erp_movimientos", [
      { id: 1, fecha: "2026-12-04T16:00:00Z", producto_id: "v15", bodega_id: VENTA, delta: -1, tipo: "venta", ticket_ref: "TK-SO-1918", propietario: "consignacion", nota: "Registro conciliación 04/12/2026 · b) venta del ticket TK-SO-1918" },
    ]);
    const now = new Date("2026-12-16T15:00:00Z");
    const dic = await borradorConsig(db, now, { proveedor_id: "p1", familia: "VK", anio: 2026, mes: 12, quincena: 1, soloConsig: true });
    const nov = await borradorConsig(db, now, { proveedor_id: "p1", familia: "VK", anio: 2026, mes: 11, quincena: 2, soloConsig: true });
    const skus = (r: Record<string, unknown>) => (r.fact as { sku: string; vendido: number }[]).map((x) => x.sku + ":" + x.vendido);
    assert.deepEqual(skus(dic), []);
    assert.deepEqual(skus(nov), ["VK-013:1"]);
  });
});

describe("DEV-102 · Migo en unidades, vínculo manual y quincena cerrada", () => {
  it("el vínculo manual cubre el SKU del ticket aunque Migo traiga otro código, y no lo duplica si el código sí coincide", () => {
    const fac = [
      { factura: "001-001-000003147", fecha: "2026-12-10", lineas: [{ codigo: "SUNSU-HT-014", cantidad: 1, total: 40 }, { codigo: "SUNSU-VK-007", cantidad: 1, total: 20 }] },
    ];
    const tickets = [
      { fecha: "2026-12-10", skus: [{ sku: "VK-010", qty: 1 }], exento: false, factura: "001-001-000003147", manual: true },
      { fecha: "2026-12-10", skus: [{ sku: "VK-007", qty: 1 }], exento: false, factura: "001-001-000003147", manual: true },
    ];
    const m = cruceMigo(fac, tickets, "2026-12-01", "2026-12-15", (c) => c, new Map());
    assert.equal(m.qty.get("VK-010"), 1);
    assert.equal(m.qty.get("VK-007"), 1, "la línea que sí dice VK-007 no se suma otra vez");
    assert.equal(m.qty.get("HT-014"), 1);
    const r = evaluarLinea("VK-010", 1, 10, 0, m.qty.get("VK-010") || 0, 0);
    assert.equal(r.rojo, false);
    const falta = evaluarLinea("VK-009", 2, 10, 0, 0, 0);
    assert.match(falta.motivo, /Sin unidades/);
    assert.equal(/factura\(s\)/.test(falta.motivo), false);
  });

  it("una factura de una quincena ya cerrada no entra por la ventana de ±3 días", () => {
    const cerradas = periodosCerradosConsig(
      [{ numorden: "OC-2026-091", json: JSON.stringify({ prov: { familia: "VK" }, qLabel: "16-fin Nov 2026", fact: [{ sku: "VK-014", vendido: 1 }] }) }],
      [],
    );
    assert.equal(quincenaDeEtiqueta("16-fin Nov 2026")?.ini, "2026-11-16");
    assert.equal(cerradas.get("VK")?.has("2026-11-16|2026-11-30"), true);
    const fac = [
      { factura: "001-001-000003051", fecha: "2026-11-28", lineas: [{ codigo: "SUNSU-VK-014", cantidad: 1, total: 25 }] },
      { factura: "001-001-000003149", fecha: "2026-12-11", lineas: [{ codigo: "SUNSU-VK-014", cantidad: 1, total: 25 }] },
    ];
    const m = cruceMigo(fac, [], "2026-12-01", "2026-12-15", (c) => c, cerradas);
    assert.equal(m.qty.get("VK-014"), 1);
    assert.deepEqual(m.facturas.get("VK-014"), ["003149"]);
  });

  it("el consumo interno (RUC de Sunsu) se debe y no pone la línea en rojo; la dueña sin factura sí", () => {
    const m = cruceMigo([], [
      { fecha: "2026-12-09", skus: [{ sku: "ML-001", qty: 1 }], exento: true, factura: "", manual: false },
    ], "2026-12-01", "2026-12-15", (c) => c, new Map());
    assert.equal(m.exento.get("ML-001"), 1);
    const interno = evaluarLinea("ML-001", 7, 20, 0, 6, 0, m.exento.get("ML-001") || 0);
    assert.equal(interno.faltaMigo, 0);
    assert.equal(interno.rojo, false);
    const duena = evaluarLinea("ML-007", 2, 20, 0, 1, 0, 0);
    assert.equal(duena.rojo, true);
    assert.match(duena.motivo, /1 unidad\(es\)/);
  });
});

describe("DEV-102 · tope recibido − ya cobrado", () => {
  it("las OC viejas de la misma quincena cuentan una sola vez (la de número más alto)", () => {
    const ordenes = [
      { numorden: "OC-2026-048", json: JSON.stringify({ prov: { familia: "HT" }, qLabel: "16-fin Jul 2026", fact: [{ sku: "HT-007", vendido: 50 }] }) },
      { numorden: "OC-2026-049", json: JSON.stringify({ prov: { familia: "HT" }, qLabel: "16-fin Jul 2026", fact: [{ sku: "HT-007", vendido: 50 }] }) },
      { numorden: "OC-2026-041", json: JSON.stringify({ prov: { familia: "AS" }, qLabel: "1-15 Jul 2026", fact: [{ sku: "AS-002", vendido: 3 }] }) },
      { numorden: "OC-2026-042", json: JSON.stringify({ prov: { familia: "AS" }, qLabel: "1-15 Jul 2026", fact: [{ sku: "AS-002", vendido: 4 }] }) },
      { numorden: "OC-2026-044", json: JSON.stringify({ prov: { familia: "AS" }, qLabel: "1-15 Jul 2026", fact: [{ sku: "AS-002", vendido: 8 }] }) },
      { numorden: "OC-2026-080", json: JSON.stringify({ prov: { familia: "HT" }, qLabel: "16-fin Oct 2026", fact: [{ sku: "HT-007", vendido: 8 }] }) },
    ];
    const de = (id: string) => id;
    const ht = cobradoPorSku(ordenes, [], [], de);
    assert.equal(ht.total.get("HT-007"), 58, "049 (no 048) + 080");
    assert.equal(ht.total.get("AS-002"), 8, "solo 044");
    assert.deepEqual(ht.detalle.get("HT-007")?.map((x) => x.oc).sort(), ["OC-2026-049", "OC-2026-080"]);
  });

  it("la OC vieja no cuenta si su gemela en erp_oc está cancelada; abierta o sin gemela sí", () => {
    const ordenes = [
      { numorden: "OC-2026-046", json: JSON.stringify({ prov: { familia: "PH" }, qLabel: "1-15 Jun 2026", fact: [{ sku: "PH-001", vendido: 5 }] }) },
      { numorden: "OC-2026-053", json: JSON.stringify({ prov: { familia: "PH" }, qLabel: "16-fin Jun 2026", fact: [{ sku: "PH-001", vendido: 2 }] }) },
      { numorden: "OC-2026-054", json: JSON.stringify({ prov: { familia: "PH" }, qLabel: "1-15 Jul 2026", fact: [{ sku: "SUNSU-PH-001", vendido: 3 }] }) },
    ];
    // Las de Aphlora existen otra vez en erp_oc sin líneas, total 0 y tipo null. Cancelar solo marca esa fila.
    const ocs = [
      { id: "e46", numero: "OC-2026-046", tipo: null, estado: "cancelada", total: 0 },
      { id: "e53", numero: "OC-2026-053", tipo: null, estado: "abierta", total: 0 },
    ];
    const cob = cobradoPorSku(ordenes, ocs, [], (id) => id);
    assert.equal(cob.total.get("PH-001"), 5, "053 abierta (2) + 054 sin gemela (3); 046 cancelada no");
    assert.deepEqual(cob.detalle.get("PH-001")?.map((x) => x.oc).sort(), ["OC-2026-053", "OC-2026-054"]);
  });

  it("cancelar la gemela no revive el borrador más bajo de la misma quincena", () => {
    const ordenes = [
      { numorden: "OC-2026-048", json: JSON.stringify({ prov: { familia: "HT" }, qLabel: "16-fin Jul 2026", fact: [{ sku: "HT-007", vendido: 50 }] }) },
      { numorden: "OC-2026-049", json: JSON.stringify({ prov: { familia: "HT" }, qLabel: "16-fin Jul 2026", fact: [{ sku: "HT-007", vendido: 9 }] }) },
    ];
    const ocs = [{ id: "e49", numero: "OC-2026-049", tipo: null, estado: "cancelada", total: 0 }];
    const cob = cobradoPorSku(ordenes, ocs, [], (id) => id);
    assert.equal(cob.total.get("HT-007") || 0, 0);
    assert.equal(cob.detalle.has("HT-007"), false);
  });

  it("un conteo físico suma a recibido; un ajuste suelto no", () => {
    const sku = (m: Record<string, unknown>) => String(m.sku);
    const movs = [
      { sku: "AS-009", tipo: "recepcion", doc_tipo: "recepcion", delta: 10 },
      { sku: "AS-009", tipo: "ajuste", doc_tipo: "ajuste", delta: 7, nota: "AJ-002 · Conteo físico" },
      { sku: "AS-009", tipo: "ajuste", doc_tipo: "ajuste", delta: 1 },
      { sku: "VK-015", tipo: "ajuste", doc_tipo: "ajuste", delta: 1 },
    ];
    assert.equal(recibidoPorSku(movs, sku).get("AS-009"), 17);
    assert.equal(recibidoPorSku(movs, sku).get("VK-015"), undefined);
  });

  it("AJ-002 cuenta como recibido aunque la nota del kardex ya no diga conteo, y no se suma dos veces", () => {
    const sku = (m: Record<string, unknown>) => String(m.sku || "");
    const nota = "Registro conciliación 04/12/2026 · d) AJ-002 (02/12, +7 AS-009 en Consignación) pasado del overlay beta_stock_movimientos al kardex";
    const movs = [
      { sku: "AS-009", tipo: "recepcion", doc_tipo: "recepcion", delta: 25 },
      { sku: "AS-009", tipo: "ajuste", doc_tipo: "ajuste", delta: 7, legacy_ref: "reg1204:aj002:AS-009", nota },
      { sku: "AS-009", tipo: "ajuste", doc_tipo: "ajuste", delta: 1, nota: "corrección de kardex" },
      { sku: "HT-007", tipo: "ajuste", doc_tipo: "ajuste", delta: 4, nota: "merma" },
    ];
    const ajustes = [{ id: "aj", numero: "AJ-002", bodega: "CONSIGNACION", motivo: "Conteo físico", origen: "manual", estado: "aplicado", aplicado_at: "2026-12-02T12:00:00Z" }];
    const lineas = [{ ajuste_id: "aj", sku: "AS-009", diferencia: 7 }];
    assert.equal(recibidoPorSku(movs, sku).get("AS-009"), 25, "sin el ajuste, la copia de conciliación no dice conteo");
    const rec = recibidoPorSku(movs, sku, ajustes, lineas);
    assert.equal(rec.get("AS-009"), 32, "25 recibidos + 7 del conteo, una sola vez");
    assert.equal(rec.get("HT-007"), undefined, "una merma no es mercadería recibida");
    const verde = evaluarLinea("AS-009", 8, rec.get("AS-009") || 0, 24, 8, 1);
    assert.equal(verde.tope, 8);
    assert.equal(verde.exceso, 0);
    assert.equal(verde.bloquea, false);
    assert.equal(verde.rojo, false);
    assert.equal(verde.motivo, "");
    const rojo = evaluarLinea("AS-009", 8, 25, 24, 8, 1);
    assert.equal(rojo.tope, 1);
    assert.equal(rojo.bloquea, true);
    assert.match(rojo.motivo, /Se cobrarían 8 y solo quedan 1/);
    const deMas = evaluarLinea("AS-009", 10, 32, 24, 10, 1);
    assert.equal(deMas.bloquea, true, "el tope sigue: 10 sería más que recibido 32 − ya cobrado 24");
  });

  it("un conteo negativo baja lo recibido; cabina, pendiente y corrección no", () => {
    const sku = (m: Record<string, unknown>) => String(m.sku || "");
    const movs = [
      { sku: "AS-009", tipo: "recepcion", doc_tipo: "recepcion", delta: 10 },
      { sku: "AS-009", tipo: "conteo", doc_tipo: "conteo_fisico", delta: -2, nota: "Conteo físico" },
      { sku: "AS-009", tipo: "ajuste", doc_tipo: "ajuste", delta: -3, nota: "Daño" },
    ];
    assert.equal(recibidoPorSku(movs, sku).get("AS-009"), 8);
    const rec = recibidoPorSku(
      [{ sku: "VK-015", tipo: "recepcion", doc_tipo: "recepcion", delta: 4 }],
      sku,
      [
        { id: "c1", numero: "AJ-010", bodega: "CONSIGNACION", motivo: "Conteo físico", origen: "manual", estado: "aplicado" },
        { id: "c2", numero: "AJ-011", bodega: "CABINA", motivo: "Conteo físico", origen: "conteo", estado: "aplicado" },
        { id: "c3", numero: "AJ-012", bodega: "VENTA", motivo: "Conteo físico", origen: "manual", estado: "pendiente" },
        { id: "c4", numero: "AJ-013", bodega: "CONSIGNACION", motivo: "Corrección", origen: "manual", estado: "aplicado" },
      ],
      [
        { ajuste_id: "c1", sku: "VK-015", diferencia: 2 },
        { ajuste_id: "c1", sku: "VK-015", diferencia: -1 },
        { ajuste_id: "c2", sku: "VK-015", diferencia: 9 },
        { ajuste_id: "c3", sku: "VK-015", diferencia: 5 },
        { ajuste_id: "c4", sku: "VK-015", diferencia: 3 },
      ],
    );
    assert.equal(rec.get("VK-015"), 5);
    const corto = evaluarLinea("VK-015", 1, 2, 6, 1, 0);
    assert.equal(corto.bloquea, false);
    assert.equal(corto.historialOk, false);
  });

  it("el subtotal del pie es la suma de las líneas (AS 1–15 dic: 456.84, no 456.94)", async () => {
    const db = new MemoryDb();
    const precios = [
      ["AS-001", 17.51, 1], ["AS-002", 11.26, 11], ["AS-004", 16.91, 5], ["AS-005", 18.41, 3],
      ["AS-007", 20.29, 1], ["AS-009", 14.35, 8], ["AS-010", 20.3, 2],
    ] as const;
    db.tables.set("erp_proveedores", [{ id: "as", nombre: "Allskin Company S.A.S", activo: true }]);
    db.tables.set("erp_productos", precios.map(([sku], i) => ({ id: "p" + i, sku, nombre: sku, activo: true, uso: "venta", costo_promedio: 99 })));
    db.tables.set("erp_bodegas", [{ id: VENTA, codigo: "VENTA", nombre: "Venta", tipo: "venta" }]);
    db.tables.set("erp_stock", []);
    db.tables.set("erp_movimientos", []);
    db.tables.set("erp_consignacion_consumo", []);
    db.tables.set("ordenes_compra", []);
    db.tables.set("beta_consig_precios", precios.map(([sku, precio]) => ({ familia: "AS", sku, precio, fuente: "manual" })));
    const ticket: Record<string, unknown> = { id: 1, timestamp: "2026-12-10T15:00:00Z", origin: "beta" };
    for (const [sku, , qty] of precios) ticket[sku.toLowerCase().replace("-", "_")] = qty;
    db.tables.set("tickets", [ticket]);
    const r = await borradorConsig(db, new Date("2026-12-16T15:00:00Z"), { proveedor_id: "as", familia: "AS", anio: 2026, mes: 12, quincena: 1 });
    assert.equal(r.ok, true, JSON.stringify(r));
    const fact = (r.fact as { sku: string; vendido: number; subtotal: number }[]).filter((it) => it.vendido > 0);
    const suma = Math.round(fact.reduce((a, it) => a + it.subtotal, 0) * 100) / 100;
    assert.deepEqual(fact.map((it) => [it.sku, it.subtotal]), [
      ["AS-001", 17.51], ["AS-002", 123.86], ["AS-004", 84.55], ["AS-005", 55.23],
      ["AS-007", 20.29], ["AS-009", 114.8], ["AS-010", 40.6],
    ]);
    assert.equal(suma, 456.84);
    const tot = r.totales as { subtotal: number; iva: number; total: number };
    assert.equal(tot.subtotal, suma);
    assert.equal(tot.iva, 68.53);
    assert.equal(tot.total, 525.37);
  });

  it("cns_calc marca en rojo solo la falta real de unidades y no bloquea por el duplicado de julio", async () => {
    const db = new MemoryDb();
    db.tables.set("sesiones", [{ token: "adm", uid: "admin", rol: "super_admin", name: "Emilia", exp: "2099-01-01T00:00:00.000Z" }]);
    db.tables.set("usuarios", [{ id: "admin", nombre: "Emilia", rol: "super_admin" }]);
    db.tables.set("erp_bodegas", [{ id: VENTA, codigo: "VENTA", nombre: "Venta", tipo: "venta", activa: true }]);
    db.tables.set("erp_proveedores", [{ id: "p1", nombre: "Maira Fernanda Moya Rojas", activo: true, legacy_sheet_row: 9 }]);
    db.tables.set("proveedores", [{ sheet_row: 9, nombre: "Maira Fernanda Moya Rojas", familia: "VK" }]);
    db.tables.set("erp_productos", [{ id: "v10", sku: "VK-010", nombre: "Diez", costo_promedio: 24.52, activo: true, uso: "venta" }]);
    db.tables.set("erp_stock", [{ producto_id: "v10", bodega_id: VENTA, cantidad: 3 }]);
    db.tables.set("beta_proveedores_ficha", [{ familia: "VK", consignacion: true }]);
    db.tables.set("erp_movimientos", [
      { id: 1, producto_id: "v10", bodega_id: VENTA, tipo: "recepcion", doc_tipo: "entrada", delta: 4, fecha: "2026-10-21T19:00:00Z" },
      { id: 2, producto_id: "v10", bodega_id: VENTA, tipo: "venta", delta: -1, fecha: "2026-12-10T18:00:00Z", ticket_ref: "TK-20261210-1813", propietario: "consignacion" },
    ]);
    db.tables.set("tickets", [{ id: 81, so_num: "TK-SO-2160", beta_num: "TK-20261210-1813", timestamp: "2026-12-10T18:00:00Z", origin: "beta", vk_010: 1, orig: { beta: true, "VK-010": 1 }, nombre: "Flor", apellido: "Núñez", estimado: 40 }]);
    db.tables.set("beta_cuadre_link", [{ ticket_id: 81, factura: "001-001-000003147", tipo: "manual", estado: "diferencia" }]);
    db.tables.set("beta_migo_facturas_vivo", [{ factura: "001-001-000003147", fecha: "2026-12-10", lineas: [{ codigo: "SUNSU-HT-014", cantidad: 1, total: 40 }] }]);
    db.tables.set("ordenes_compra", [
      { numorden: "OC-2026-070", json: JSON.stringify({ prov: { familia: "VK" }, qLabel: "1-15 Nov 2026", fact: [{ sku: "VK-010", vendido: 1 }] }) },
    ]);
    for (const t of ["erp_oc", "erp_oc_lineas", "beta_consig_precios", "erp_consignacion_consumo"]) db.tables.set(t, []);
    const c = await handle("cns_calc", { token: "adm", proveedor_id: "p1", anio: 2026, mes: 12, quincena: 1 }, { db, now: new Date("2026-12-16T15:00:00Z"), env: {}, fetchImpl: fetch, legacyLogin: async () => ({}), token: "adm" } as never) as Record<string, unknown>;
    assert.equal(c.ok, true, JSON.stringify(c));
    const it = (c.items as { sku: string; vendido: number; control?: { rojo: boolean; migo: number; motivo: string } }[]).find((x) => x.sku === "VK-010");
    assert.equal(it?.vendido, 1);
    assert.equal(it?.control?.migo, 1);
    assert.equal(it?.control?.rojo, false, it?.control?.motivo);
  });
});

describe("DEV-102 · ticket blanco solo si el proveedor tiene consignación ON", () => {
  it("JN (ficha OFF) no suma los tickets blancos sunsu; VK (ficha ON) sí, y deja afuera rojo, propio, cabina y SU", async () => {
    const db = base("VK", "Maira Fernanda Moya Rojas");
    db.tables.get("erp_proveedores")!.push({ id: "jn", nombre: "Judith Ayala", activo: true, legacy_sheet_row: 8 });
    db.tables.get("proveedores")!.push({ sheet_row: 8, nombre: "Judith Ayala", familia: "JN" });
    db.tables.set("beta_proveedores_ficha", [
      { familia: "AS", consignacion: true }, { familia: "HT", consignacion: true }, { familia: "ML", consignacion: true },
      { familia: "PH", consignacion: true }, { familia: "VK", consignacion: true },
      { familia: "JN", consignacion: false }, { familia: "SU", consignacion: false },
    ]);
    db.tables.set("erp_productos", [
      { id: "j1", sku: "JN-001", nombre: "Uno", costo_promedio: 15, activo: true, uso: "venta" },
      { id: "j8", sku: "JN-008", nombre: "Ocho", costo_promedio: 30, activo: true, uso: "venta" },
      { id: "v7", sku: "VK-007", nombre: "Siete", costo_promedio: 10, activo: true, uso: "venta" },
      { id: "v8", sku: "VK-008", nombre: "Propio vk", costo_promedio: 10, activo: true, uso: "venta", beta_origen: "propio" },
      { id: "su", sku: "SU-009", nombre: "Propio", costo_promedio: 5, activo: true, uso: "venta" },
      { id: "m11", sku: "ML-011", nombre: "Cabina", costo_promedio: 5, activo: true, uso: "venta", bodega_origen_venta: "22222222-2222-4222-8222-222222222222" },
    ]);
    db.tables.set("beta_consig_precios", [
      { familia: "JN", sku: "JN-001", precio: 15, fuente: "oc" },
      { familia: "JN", sku: "JN-008", precio: 30, fuente: "oc" },
      { familia: "VK", sku: "VK-007", precio: 10, fuente: "oc" },
      { familia: "VK", sku: "VK-008", precio: 10, fuente: "oc" },
    ]);
    db.tables.set("tickets", [
      { id: 1, so_num: "TK-SO-2147", timestamp: "2026-12-09T18:00:00Z", origin: "beta", jn_001: 1, orig: { beta: true, "JN-001": 1 }, estimado: 20 },
      { id: 2, so_num: "TK-SO-2158", timestamp: "2026-12-10T18:00:00Z", origin: "beta", jn_001: 1, orig: { beta: true, "JN-001": 1 }, estimado: 20 },
      { id: 3, so_num: "TK-SO-2167", timestamp: "2026-12-10T19:00:00Z", origin: "beta", jn_001: 1, orig: { beta: true, "JN-001": 1 }, estimado: 20 },
      { id: 4, so_num: "TK-SO-2173", timestamp: "2026-12-11T18:00:00Z", origin: "beta", jn_008: 2, orig: { beta: true, "JN-008": 2 }, estimado: 60 },
      { id: 5, so_num: "TK-SO-2059", timestamp: "2026-12-01T18:00:00Z", origin: "beta", jn_008: 1, orig: { beta: true, "JN-008": 1 }, nombre: "Sunsu", apellido: "Spa", estimado: 0 },
      { id: 9, so_num: "TK-SO-2200", timestamp: "2026-12-11T18:00:00Z", origin: "beta", vk_007: 1, orig: { beta: true, "VK-007": 1 }, nombre: "Sunsu", apellido: "Spa", estimado: 0 },
      { id: 10, so_num: "TK-SO-2201", timestamp: "2026-12-12T18:00:00Z", origin: "beta", vk_007: 1, orig: { beta: true, "VK-007": 1 }, estimado: 40 },
      { id: 11, so_num: "TK-SO-2202", timestamp: "2026-12-12T18:00:00Z", origin: "beta", vk_008: 1, orig: { beta: true, "VK-008": 1 }, estimado: 0 },
    ]);
    db.tables.set("beta_cuadre_link", [1, 2, 3, 4].map((id) => ({ ticket_id: id, factura: "001-001-00000320" + id, estado: "ok" })));
    const venta = (id: number, pid: string, delta: number, ref: string, ticket: string, fecha: string, prop: string) =>
      ({ id, producto_id: pid, bodega_id: VENTA, delta, tipo: "venta", propietario: prop, legacy_ref: ref, ticket_ref: ticket, fecha });
    db.tables.set("erp_movimientos", [
      venta(1, "j1", -1, "tk-sync:2147", "TK-SO-2147", "2026-12-09T18:00:00Z", "sunsu"),
      venta(2, "j1", -1, "tk-sync:2158", "TK-SO-2158", "2026-12-10T18:00:00Z", "sunsu"),
      venta(3, "j1", -1, "tk-sync:2167", "TK-SO-2167", "2026-12-10T19:00:00Z", "sunsu"),
      venta(4, "j8", -2, "tk-sync:2173", "TK-SO-2173", "2026-12-11T18:00:00Z", "sunsu"),
      venta(5, "j8", -1, "vta-beta:2059", "TK-SO-2059", "2026-12-01T18:00:00Z", "consignacion"),
      venta(9, "v7", -1, "tk-sync:2200", "TK-SO-2200", "2026-12-11T18:00:00Z", "sunsu"),
      venta(10, "v7", -1, "tk-sync:2201", "TK-SO-2201", "2026-12-12T18:00:00Z", "sunsu"),
      venta(11, "v8", -1, "tk-sync:2202", "TK-SO-2202", "2026-12-12T18:00:00Z", "sunsu"),
    ]);
    const now = new Date("2026-12-16T15:00:00Z");
    const jn = await borradorConsig(db, now, { proveedor_id: "jn", familia: "JN", anio: 2026, mes: 12, quincena: 1, soloConsig: true });
    const uj = (sku: string) => (jn.fact as { sku: string; vendido: number }[]).find((x) => x.sku === sku)?.vendido || 0;
    assert.equal(uj("JN-001"), 0, "los 3 tickets blancos sunsu de JN-001 no se le pagan a nadie");
    assert.equal(uj("JN-008"), 1, "no se suman las 2 de TK-SO-2173; queda solo lo que el kardex de consignación ya cobraba");
    const vk = await borradorConsig(db, now, { proveedor_id: "p1", familia: "VK", anio: 2026, mes: 12, quincena: 1, soloConsig: true });
    const uv = (sku: string) => (vk.fact as { sku: string; vendido: number }[]).find((x) => x.sku === sku)?.vendido || 0;
    assert.equal(uv("VK-007"), 1, "autoconsumo en ticket blanco, kardex sunsu, proveedor ON");
    assert.equal(uv("VK-008"), 0, "producto propio no se paga");
    assert.equal((vk.fact as { sku: string }[]).some((x) => x.sku.startsWith("JN-") || x.sku.startsWith("SU-")), false);
  });

  it("el tope del conteo resta la venta sunsu y no cuenta el cuadre ni el asiento del registro", async () => {
    const db = new MemoryDb();
    db.tables.set("erp_productos", [{ id: "a9", sku: "AS-009", nombre: "Nueve", activo: true }]);
    db.tables.set("erp_bodegas", [{ id: VENTA, codigo: "VENTA", tipo: "venta" }]);
    db.tables.set("tickets", [
      { id: 1, so_num: "TK-SO-A", timestamp: "2026-12-02T15:00:00Z", as_009: 3 },
      { id: 2, so_num: "TK-SO-B", timestamp: "2026-12-10T15:00:00Z", as_009: 5 },
      { id: 3, so_num: "TK-SO-NOV", timestamp: "2026-11-20T15:00:00Z", as_009: 1 },
    ]);
    db.tables.set("erp_movimientos", [
      { producto_id: "a9", sku: "AS-009", bodega_id: VENTA, tipo: "venta", delta: -3, fecha: "2026-12-02T15:00:00Z", ticket_ref: "TK-SO-A", propietario: "sunsu", legacy_ref: "tk-sync:a" },
      { producto_id: "a9", sku: "AS-009", bodega_id: VENTA, tipo: "venta", delta: -5, fecha: "2026-12-10T15:00:00Z", ticket_ref: "TK-SO-B", propietario: "consignacion", legacy_ref: "vta-beta:b" },
      { producto_id: "a9", sku: "AS-009", bodega_id: VENTA, tipo: "venta", delta: -1, fecha: "2026-12-06T15:00:00Z", ticket_ref: "TK-SO-NOV", propietario: "sunsu", legacy_ref: "tk-sync:nov" },
      { producto_id: "a9", sku: "AS-009", bodega_id: VENTA, tipo: "conteo", doc_tipo: "cuadre", delta: 9, fecha: "2026-12-12T12:00:00Z", nota: "DEV-99 no cambia el stock", legacy_ref: "dev99-cuadre:as009" },
      { producto_id: "a9", sku: "AS-009", bodega_id: VENTA, tipo: "ajuste", delta: 4, fecha: "2026-12-04T23:00:00Z", nota: "Registro conciliación 04/12/2026 · h) residuo", legacy_ref: "reg1204:h:AS-009" },
    ]);
    for (const t of ["ordenes_compra", "erp_oc", "erp_oc_lineas", "beta_migo_facturas_vivo", "erp_stock", "beta_cuadre_link", "beta_ajustes", "beta_ajuste_lineas", "beta_conteos", "beta_conteo_lineas"]) db.tables.set(t, []);
    const ocho = await controlConsig(db, [{ sku: "AS-009", cantidad: 8 }], "2026-12-01", "2026-12-15");
    const l = ocho.lineas[0];
    assert.equal(l.tope, 7, "conteo 5 + 3 vendidas antes del corte − 1 de noviembre registrada después");
    assert.equal(ocho.bloqueos.length, 1);
    const siete = await controlConsig(db, [{ sku: "AS-009", cantidad: 7 }], "2026-12-01", "2026-12-15");
    assert.equal(siete.bloqueos.length, 0);
    const deMas = await controlConsig(db, [{ sku: "AS-009", cantidad: 9 }], "2026-12-01", "2026-12-15");
    assert.equal(deMas.bloqueos.length, 1);
    assert.match(deMas.error || "", /AS-009/);
  });

  it("una conciliación posterior, registrada como la del 04/12, deja el stock de después del conteo", async () => {
    const db = new MemoryDb();
    const CONS = "66666666-6666-4666-8666-666666666666";
    const CAB = "22222222-2222-4222-8222-222222222222";
    db.tables.set("erp_productos", [
      { id: "a9", sku: "AS-009", activo: true },
      { id: "v7", sku: "VK-007", activo: true },
      { id: "v5", sku: "VK-005", activo: true },
      { id: "m1", sku: "ML-001", activo: true },
      { id: "m2", sku: "ML-002", activo: true },
    ]);
    db.tables.set("erp_bodegas", [
      { id: VENTA, codigo: "VENTA", tipo: "venta" },
      { id: CONS, codigo: "CONSIGNACION", tipo: "consignacion" },
      { id: CAB, codigo: "CABINA", tipo: "cabina" },
    ]);
    // «23:10:00+00» ordena después que «23:10:00.001+00» como texto, y es un milisegundo antes en hora real.
    const antesTxt = "2026-12-20T23:10:00+00";
    const ajusteTxt = "2026-12-20T23:10:00.001+00";
    assert.equal(antesTxt.localeCompare(ajusteTxt) > 0, true);
    db.tables.set("erp_movimientos", [
      // AS-009: ancla 5, vendido 5 en la quincena anterior (stock 0) y el conteo encuentra 2.
      { id: 1, producto_id: "a9", bodega_id: VENTA, tipo: "venta", delta: -5, fecha: "2026-12-10T15:00:00Z", propietario: "sunsu" },
      { id: 2, producto_id: "a9", bodega_id: VENTA, tipo: "transferencia_out", delta: -0, fecha: antesTxt, nota: "Registro conciliación 20/12/2026 · consolida", legacy_ref: "reg1220:a9:out", saldo: 0 },
      { id: 3, producto_id: "a9", bodega_id: CONS, tipo: "conteo", doc_tipo: "conteo_fisico", delta: 2, fecha: ajusteTxt, nota: "Registro conciliación 20/12/2026 · conteo", legacy_ref: "reg1220:a9:aj", saldo: 2 },
      // VK-007: ancla 3, venta 2 (quedaría 1) y el conteo lo deja en 3.
      { id: 4, producto_id: "v7", bodega_id: VENTA, tipo: "venta", delta: -2, fecha: "2026-12-11T15:00:00Z", propietario: "sunsu" },
      { id: 5, producto_id: "v7", bodega_id: CONS, tipo: "ajuste", delta: 0, fecha: antesTxt, nota: "Registro conciliación 20/12/2026 · consolida", legacy_ref: "reg1220:v7:c", saldo: 1 },
      { id: 6, producto_id: "v7", bodega_id: CONS, tipo: "conteo", doc_tipo: "conteo_fisico", delta: 2, fecha: ajusteTxt, nota: "Registro conciliación 20/12/2026 · conteo", legacy_ref: "reg1220:v7:aj", saldo: 3 },
    ]);
    for (const t of ["tickets", "ordenes_compra", "erp_oc", "erp_oc_lineas", "beta_migo_facturas_vivo", "erp_stock", "beta_cuadre_link", "beta_ajustes", "beta_ajuste_lineas", "beta_conteos", "beta_conteo_lineas"]) db.tables.set(t, []);
    const q1 = await controlConsig(db, [{ sku: "AS-009", cantidad: 1 }, { sku: "VK-007", cantidad: 1 }], "2026-12-01", "2026-12-15");
    assert.equal(q1.lineas.find((x) => x.sku === "AS-009")?.tope, 5, "el conteo del 20/12 no entra en 1–15");
    assert.equal(q1.lineas.find((x) => x.sku === "VK-007")?.tope, 3);
    assert.equal(q1.bloqueos.length, 0);
    const q2 = await controlConsig(db, [{ sku: "AS-009", cantidad: 2 }, { sku: "VK-007", cantidad: 3 }], "2026-12-16", "2026-12-31");
    assert.equal(q2.lineas.find((x) => x.sku === "AS-009")?.tope, 2, "stock después de todo el registro, no el saldo de antes");
    assert.equal(q2.lineas.find((x) => x.sku === "VK-007")?.tope, 3);
    assert.equal(q2.bloqueos.length, 0);
    assert.equal((await controlConsig(db, [{ sku: "AS-009", cantidad: 3 }], "2026-12-16", "2026-12-31")).bloqueos.length, 1);
  });

  it("un conteo parcial no mueve al resto de la familia, y uno mezclado o sin ser de Venta no es base", async () => {
    const { baseConteoVenta, CORTE_CONTEO_VENTA_20261204 } = await import("./consig_conteo_venta.ts");
    const CONS = "66666666-6666-4666-8666-666666666666";
    const CAB = "22222222-2222-4222-8222-222222222222";
    const bodegas = new Set([VENTA, CONS]);
    const skuDe = (id: string) => ({ a9: "AS-009", v5: "VK-005", v7: "VK-007", m1: "ML-001", m2: "ML-002" }[id] || "");
    const deMov = (m: { producto_id?: string; sku?: string }) => skuDe(String(m.producto_id || "")) || String(m.sku || "");
    const movs = [
      { id: 1, producto_id: "v7", bodega_id: VENTA, tipo: "venta", delta: -2, fecha: "2026-12-11T15:00:00Z" },
      { id: 2, producto_id: "v5", bodega_id: VENTA, tipo: "conteo", doc_tipo: "conteo_fisico", delta: -1, fecha: "2026-12-20T18:00:00Z", nota: "Registro conciliación 20/12/2026 · solo VK-005", legacy_ref: "reg1220:v5" },
      { id: 3, producto_id: "m1", bodega_id: VENTA, tipo: "conteo", doc_tipo: "conteo_fisico", delta: -7, fecha: "2026-12-21T18:00:00Z", doc_id: "mixto", nota: "conteo" },
      { id: 4, producto_id: "m2", bodega_id: CAB, tipo: "conteo", doc_tipo: "conteo_fisico", delta: -3, fecha: "2026-12-21T18:00:00Z", doc_id: "mixto", nota: "conteo" },
      { id: 6, producto_id: "a9", bodega_id: VENTA, tipo: "conteo", doc_tipo: "conteo_fisico", delta: 4, fecha: "2026-12-05T00:40:00Z", nota: "Registro conciliación 04/12/2026 · h", legacy_ref: "reg1204:a9" },
      { id: 7, producto_id: "m1", bodega_id: CAB, tipo: "conteo", doc_tipo: "conteo_fisico", delta: -5, fecha: "2026-12-22T18:00:00Z" },
    ];
    const b = baseConteoVenta([], [], (id) => skuDe(id), "2026-12-31T23:59:59.999Z", ["AS-009", "VK-005", "VK-007", "ML-001", "ML-002"], movs, bodegas);
    assert.equal(b.get("VK-005")?.contado, 7, "ancla 8 + el ajuste −1 del conteo que sí lo trae");
    assert.equal(b.get("VK-007")?.contado, 3, "no estaba en el conteo: sigue el ancla, no el stock de hoy");
    assert.equal(b.get("VK-007")?.corte, CORTE_CONTEO_VENTA_20261204);
    assert.equal(b.get("VK-007")?.conteo, "reg1204");
    const soloSuelto = baseConteoVenta([], [], (id) => skuDe(id), "2026-12-31T23:59:59.999Z", [], [
      { id: 1, producto_id: "v7", bodega_id: VENTA, tipo: "conteo", doc_tipo: "conteo_fisico", delta: -1, fecha: "2026-12-06T18:00:00Z" },
    ], bodegas);
    assert.equal(soloSuelto.get("VK-007")?.contado, 2, "conteo_fisico de Venta sin doc_id");
    assert.equal(b.get("ML-001")?.contado, 11, "el documento con una fila de Cabina no es conteo de Venta");
    assert.equal(b.get("ML-002")?.contado, 10);
    assert.equal(b.get("AS-009")?.contado, 5, "el conteo_fisico del propio 04/12 no se suma otra vez");
    const hoja = baseConteoVenta(
      [{ id: "cf", numero: "CF-9", estado: "aprobado", bodega: "VENTA", stock_aplicado_at: "2026-12-20T18:00:00Z" }],
      [{ conteo_id: "cf", producto_id: "v5", contado: 9 }],
      (id) => skuDe(id),
      "2026-12-31T23:59:59.999Z",
      ["VK-005", "VK-007"],
      [],
      bodegas,
    );
    assert.equal(hoja.get("VK-005")?.contado, 9);
    assert.equal(hoja.get("VK-007")?.contado, 3, "un conteo aprobado parcial no pone en 0 al SKU que no trajo");
  });
});

describe("DEV-102 · topes de quincena y Migo que no se tapan", () => {
  it("1–15 dic: AS-009 tope 8 y VK-007 tope 4; cobrar de más bloquea, y en 16–31 una unidad de AS-009, HT-007 o ML-007 bloquea", async () => {
    const db = new MemoryDb();
    db.tables.set("erp_productos", [
      { id: "a9", sku: "AS-009", activo: true },
      { id: "v7", sku: "VK-007", activo: true },
      { id: "h7", sku: "HT-007", activo: true },
      { id: "m7", sku: "ML-007", activo: true },
    ]);
    db.tables.set("erp_bodegas", [{ id: VENTA, codigo: "VENTA", tipo: "venta" }]);
    const venta = (id: number, pid: string, delta: number, fecha: string) => ({ id, producto_id: pid, bodega_id: VENTA, tipo: "venta", delta, fecha, propietario: "sunsu" });
    db.tables.set("erp_movimientos", [
      venta(1, "a9", -3, "2026-12-02T15:00:00Z"), venta(2, "a9", -5, "2026-12-10T15:00:00Z"),
      venta(3, "v7", -1, "2026-12-02T15:00:00Z"), venta(4, "v7", -2, "2026-12-10T15:00:00Z"),
      venta(5, "h7", -6, "2026-12-10T15:00:00Z"),
      venta(6, "m7", -2, "2026-12-10T15:00:00Z"),
    ]);
    for (const t of ["tickets", "ordenes_compra", "erp_oc", "erp_oc_lineas", "beta_migo_facturas_vivo", "erp_stock", "beta_cuadre_link", "beta_ajustes", "beta_ajuste_lineas", "beta_conteos", "beta_conteo_lineas"]) db.tables.set(t, []);
    const as = await controlConsig(db, [{ sku: "AS-009", cantidad: 8 }], "2026-12-01", "2026-12-15");
    assert.equal(as.lineas[0].tope, 8);
    assert.equal(as.bloqueos.length, 0);
    assert.equal((await controlConsig(db, [{ sku: "AS-009", cantidad: 9 }], "2026-12-01", "2026-12-15")).bloqueos.length, 1);
    const vk = await controlConsig(db, [{ sku: "VK-007", cantidad: 3 }], "2026-12-01", "2026-12-15");
    assert.equal(vk.lineas[0].tope, 4);
    assert.equal((await controlConsig(db, [{ sku: "VK-007", cantidad: 5 }], "2026-12-01", "2026-12-15")).bloqueos.length, 1);
    for (const sku of ["AS-009", "HT-007", "ML-007"]) {
      const r = await controlConsig(db, [{ sku, cantidad: 1 }], "2026-12-16", "2026-12-31");
      assert.equal(r.bloqueos.length, 1, sku + " en 16–31");
    }
  });

  it("el ticket blanco no tapa el Migo que falta en un ticket rojo del mismo SKU, y las líneas beta se cobran", async () => {
    const db = base("ML", "Atencio");
    db.tables.set("beta_proveedores_ficha", [{ familia: "ML", consignacion: true }]);
    db.tables.set("erp_productos", [{ id: "m1", sku: "ML-001", nombre: "Uno", costo_promedio: 10, activo: true, uso: "venta" }]);
    db.tables.set("beta_consig_precios", [{ familia: "ML", sku: "ML-001", precio: 10, fuente: "oc" }]);
    db.tables.set("tickets", [
      { id: 1784, so_num: "TK-SO-1784", timestamp: "2026-12-09T18:00:00Z", origin: "beta", nombre: "Sunsu", apellido: "Spa", estimado: 0 },
      { id: 99, so_num: "TK-SO-ROJO", timestamp: "2026-12-10T18:00:00Z", origin: "beta", ml_001: 1, orig: { beta: true, "ML-001": 1 }, estimado: 40 },
      { id: 2108, so_num: "TK-SO-2108", timestamp: "2026-12-11T18:00:00Z", origin: "beta", nombre: "Sunsu", apellido: "Spa", estimado: 0 },
    ]);
    db.tables.set("beta_ticket_lineas", [
      { id: "l1", ticket_clave: "TK-SO-1784", tipo: "producto", sku: "ML-001", cantidad: 1 },
      { id: "l2", ticket_clave: "TK-SO-2108", tipo: "producto", sku: "ML-001", cantidad: 1 },
      { id: "l3", ticket_clave: "TK-SO-2108", tipo: "facial", sku: "01", cantidad: 1 },
    ]);
    db.tables.set("beta_migo_facturas_vivo", [{ factura: "001-001-000009999", fecha: "2026-12-10", lineas: [{ codigo: "SUNSU-HT-014", cantidad: 1, total: 10 }] }]);
    db.tables.set("erp_movimientos", [
      { id: 1, producto_id: "m1", bodega_id: VENTA, tipo: "venta", delta: -1, fecha: "2026-12-09T18:00:00Z", ticket_ref: "TK-SO-1784", propietario: "consignacion" },
      { id: 2, producto_id: "m1", bodega_id: VENTA, tipo: "venta", delta: -1, fecha: "2026-12-10T18:00:00Z", ticket_ref: "TK-SO-ROJO", propietario: "consignacion" },
      { id: 3, producto_id: "m1", bodega_id: VENTA, tipo: "venta", delta: -1, fecha: "2026-12-11T18:00:00Z", ticket_ref: "TK-SO-2108", propietario: "sunsu", legacy_ref: "tk-sync:2108" },
    ]);
    const r = await borradorConsig(db, new Date("2026-12-16T15:00:00Z"), { proveedor_id: "p1", familia: "ML", anio: 2026, mes: 12, quincena: 1, soloConsig: true });
    const vendido = (r.fact as { sku: string; vendido: number }[]).find((x) => x.sku === "ML-001")?.vendido;
    assert.equal(vendido, 3, "1784 y el rojo por kardex consignación, más 2108 que solo está en líneas beta");
    const ctl = await controlConsig(db, [{ sku: "ML-001", cantidad: 3 }], "2026-12-01", "2026-12-15");
    assert.equal(ctl.lineas[0].faltaMigo, 1, "el rojo sigue pidiendo la unidad que no cubre el ticket blanco");
    assert.equal(ctl.lineas[0].rojo, true);
  });
});
