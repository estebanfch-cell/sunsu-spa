// DEV-139 (Emilia 2026-12-23): desde el ciclo que abre el 2026-11-26, recepción (Alejandra, es_cosmetologa = false)
// sí comisiona los paquetes normales que vende, con la misma escala por tramos. Ciclos anteriores: sigue en $0.
// Regla maestra: todo lo que sea pago directo genera $0 y no cuenta para la escala.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MemoryDb } from "./db.ts";
import { handle } from "./handlers.ts";
import "./handlers_extra.ts";
import { calcularCiclo, comisionaPaquetes, CFG_DEF, TRAMOS_PAQUETE_121520, type CosmMark, type Row, type TicketIn } from "./domain.ts";

const CICLO = "2026-11-26";
const CERRADO = "2026-10-26";

function ctx(db: MemoryDb, now = "2026-12-23T16:00:00Z") {
  db.tables.set("sesiones", [{ token: "t-emi", uid: "emi", rol: "super_admin", exp: "2099-01-01T00:00:00.000Z" }]);
  return { db, now: new Date(now), env: {} as Record<string, string | undefined>, fetchImpl: fetch, legacyLogin: async () => ({ ok: false }), token: "t-emi" };
}

function seed(tickets: Row[]) {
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
      { sku: "SUNSU-01", producto_servicio: "Facial S.O.S", subtotal: 30, tipo: "FACIAL", orig: {} },
      { sku: "SUNSU-18", producto_servicio: "Facial Reparación x3", subtotal: 152.61, tipo: "PAQUETE", orig: {} },
      { sku: "SUNSU-31", producto_servicio: "PDRN SERUM", subtotal: 13.04, tipo: "SERVICIO ADD-ON", orig: {} },
    ],
    tickets,
  });
}

const pack = (id: number, ts: string, quien: string, extra: Row = {}): Row => ({
  id, so_num: "TK-SO-" + id, timestamp: ts, atendido_por: quien, id_3: "01" + id,
  compra_pack_3: "SUNSU-18 x3 Facial Reparación", estimado: 175.5, orig: {}, ...extra,
});
const PD = { estimado: 0, notas_generales: "Pago Directo EGB · 🏷 Descuento: Directo", orig: { justificacion_descuento: "Pago directo" } };

async function tabla(db: MemoryDb, ciclo: string, persona: string) {
  const c = ctx(db);
  return await handle("getComisionesTabla", { token: c.token, desde: ciclo, hasta: ciclo, persona }, c) as Row;
}
const fila = (t: Row, concepto: string) => Number((t.filas as Row[]).find((f) => f.concepto === concepto)?.total ?? 0);

describe("DEV-139 · comisión de paquetes para recepción", () => {
  it("comisionaPaquetes: cosmetóloga siempre; recepción solo desde 2026-11-26; sin marca nunca", () => {
    const cosm = { id: "andrea", nombre: "Andrea Robles", patron: "andrea%", es: true, activa: true } as CosmMark;
    const recep = { id: "alejandra", nombre: "Alejandra Rodriguez", patron: "alejandra%", es: false, activa: true } as CosmMark;
    assert.equal(comisionaPaquetes(cosm, CERRADO), true);
    assert.equal(comisionaPaquetes(recep, CERRADO), false);
    assert.equal(comisionaPaquetes(recep, "2026-11-25"), false);
    assert.equal(comisionaPaquetes(recep, CICLO), true);
    assert.equal(comisionaPaquetes(undefined, CICLO), false);
  });

  it("desde 2026-11-26 un paquete normal de Alejandra paga 5% del subtotal sin IVA y lo muestra como la cosmetóloga", async () => {
    const db = seed([pack(1, "2026-12-08T15:00:00Z", "Alejandra Rodriguez")]);
    const t = await tabla(db, CICLO, "Alejandra Rodriguez");
    assert.equal(fila(t, "Paquetes"), 7.63); // 5% de 152.61
    const det = (t.detalle as Row).paquetesDet as Row[];
    assert.ok(det.length >= 1);
    assert.match(String(det[0].nota || ""), /5%\s*de\s*\$152\.61/);
    assert.doesNotMatch(String(det[0].nota || ""), /No comisiona paquetes/);
    assert.ok(((t.detalle as Row).tramos as Row[]).length >= 1, "muestra el tramo 1–10");
  });

  it("en el ciclo cerrado (26-oct → 25-nov) Alejandra sigue en $0 con «No comisiona paquetes (recepción)»", async () => {
    const db = seed([pack(1, "2026-11-08T15:00:00Z", "Alejandra Rodriguez")]);
    const t = await tabla(db, CERRADO, "Alejandra Rodriguez");
    assert.equal(fila(t, "Paquetes"), 0);
    for (const l of (t.detalle as Row).paquetesDet as Row[]) assert.match(String(l.nota || ""), /No comisiona paquetes \(recepción\)/);
  });

  it("pago directo de Alejandra sigue en $0 en paquetes, faciales, extras y productos, y no suma a la escala", async () => {
    const db = seed([
      pack(2244, "2026-12-17T16:42:26Z", "Alejandra Rodriguez", { ...PD, facial_hecho: "SUNSU-01", servicios_adicionales: "SUNSU-31 PDRN Serum" }),
      pack(2, "2026-12-18T15:00:00Z", "Alejandra Rodriguez"),
    ]);
    const t = await tabla(db, CICLO, "Alejandra Rodriguez");
    assert.equal(fila(t, "Paquetes"), 7.63); // solo el paquete normal
    assert.equal(fila(t, "Extras"), 0);
    const det = t.detalle as Row;
    assert.equal(Number(det.paquetes), 1, "el pago directo no cuenta para la escala");
    const soloPd = calcularCiclo([{
      fecha: "2026-12-17", cosm: "Alejandra Rodriguez", cedula: "0101", facial: "SUNSU-01",
      pack3: "SUNSU-18", pack6: "", extras: "SUNSU-31 PDRN Serum",
      exclFacial: false, exclPaquete: false, exclProducto: false, exclExtras: false,
      productos: [], pagoDirecto: true,
      faciales: [{ sku: "SUNSU-01", cantidad: 1 }],
      paquetes: [{ tipo: "pack3", texto: "SUNSU-18", neto: 152.61 }],
    } as TicketIn], [{ id: "alejandra", nombre: "Alejandra Rodriguez", patron: "alejandra%", es: false, activa: true } as CosmMark], CFG_DEF, CICLO, null, [], TRAMOS_PAQUETE_121520);
    const a = soloPd.personas.find((p) => p.cosm.startsWith("Alejandra"))!;
    assert.equal(a.comPaquetes, 0);
    assert.equal(a.paquetes, 0);
    assert.equal(a.comFaciales, 0);
    assert.equal(a.comExtras, 0);
  });

  it("Alejandra sigue siendo recepción (es = false) y Andrea no cambia", async () => {
    const tickets = [pack(1, "2026-12-08T15:00:00Z", "Alejandra Rodriguez"), pack(2, "2026-12-08T16:00:00Z", "Andrea Robles")];
    const ta = await tabla(seed(tickets), CICLO, "Andrea Robles");
    assert.equal(fila(ta, "Paquetes"), 7.63);
    const r = calcularCiclo([{
      fecha: "2026-12-08", cosm: "Alejandra Rodriguez", cedula: "0101", facial: "", pack3: "SUNSU-18", pack6: "", extras: "",
      exclFacial: false, exclPaquete: false, exclProducto: false, exclExtras: false, productos: [],
      paquetes: [{ tipo: "pack3", texto: "SUNSU-18", neto: 152.61 }],
    } as TicketIn], [{ id: "alejandra", nombre: "Alejandra Rodriguez", patron: "alejandra%", es: false, activa: true } as CosmMark], CFG_DEF, CICLO, null, [], TRAMOS_PAQUETE_121520);
    const a = r.personas.find((p) => p.cosm.startsWith("Alejandra"))! as Row;
    assert.equal(a.es, false);
    assert.equal(a.esPaq, true);
    assert.equal(a.comPaquetes, 7.63);
  });
});
