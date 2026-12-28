import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { clasificarHorasRol, horarioRrhhDe } from "./horas_rol.ts";
import { rolCalcularOficial } from "./domain.ts";

// Alejandra: martes a sábado, jornada 9 h (540 min). Diciembre 2026; hoy = lunes 28.
const aleH = horarioRrhhDe("Alejandra Rodriguez");
function marca(fecha: string, nomMin = 540, suplMin = 0) {
  return { fecha, nomMin, suplMin, festMin: 0, descMin: 0, fuente: "marcaje" as const };
}
// Días laborables de diciembre hasta el 26 con marca, salvo el viernes 4.
const diasDic: Record<string, ReturnType<typeof marca>> = {};
for (const d of [1, 2, 3, 5, 8, 9, 10, 11, 12, 15, 16, 17, 18, 19, 22, 23, 24, 26]) {
  diasDic[`2026-12-${String(d).padStart(2, "0")}`] = marca(`2026-12-${String(d).padStart(2, "0")}`);
}
const base = { anio: 2026, mes: 12, hoy: "2026-12-28", horario: aleH, feriados: ["2026-12-25"], dias: diasDic };
const sueldo = (faltas: number) => rolCalcularOficial({ sueldoBase: 482, bono: 30, faltas, hrsSupl: 0, hrsExtr: 0, hrsDesc: 0, anio: 2026, mes: 12 } as never) as unknown as { sueldo: number };

describe("DEV-163 marcaje faltante en el rol", () => {
  it("(a) día laborable pasado sin marca y sin tickets → sí es falta y descuenta 1/30", () => {
    const h = clasificarHorasRol({ ...base, diasConActividad: ["2026-12-03", "2026-12-05"] });
    assert.equal(h.diasFalta, 1);
    assert.deepEqual(h.fechasFalta, ["04/12"]);
    assert.deepEqual(h.marcajesFaltantes, []);
    assert.equal(sueldo(h.diasFalta).sueldo, 465.93);
  });

  it("sin la lista de actividad se comporta como antes (falta)", () => {
    const h = clasificarHorasRol(base);
    assert.equal(h.diasFalta, 1);
    assert.deepEqual(h.fechasFalta, ["04/12"]);
  });

  it("(b) día sin marca pero con tickets de la empleada → marcaje faltante, sueldo base completo, sin horas extra", () => {
    const h = clasificarHorasRol({ ...base, diasConActividad: ["2026-12-04"] });
    assert.equal(h.diasFalta, 0);
    assert.deepEqual(h.fechasFalta, []);
    assert.deepEqual(h.marcajesFaltantes, ["04/12"]);
    assert.equal(h.diasTrabajados, 19);
    assert.equal(h.diasTrabajados + h.diasAsumidos, 22); // 28, 29, 30 y 31: 28 lun es descanso, quedan 29-31 = 3 asumidos
    assert.equal(h.hrsSupl, 0);
    assert.equal(h.hrsExtr, 0);
    assert.equal(h.hrsDesc, 0);
    assert.equal(sueldo(h.diasFalta).sueldo, 482);
  });

  it("la actividad en un día de descanso o feriado no inventa días ni horas extra", () => {
    const h = clasificarHorasRol({ ...base, diasConActividad: ["2024-12-04"] });
    const d = clasificarHorasRol({ ...base, feriados: ["2026-12-04", "2026-12-25"], diasConActividad: ["2026-12-04", "2026-12-06", "2026-12-07"] });
    assert.equal(h.diasFalta, 1);
    assert.equal(d.diasFalta, 0); // feriado sin marca no es falta
    assert.deepEqual(d.marcajesFaltantes, []);
    assert.equal(d.hrsExtr, 0);
    assert.equal(d.diasDesc, 0);
  });

  it("un permiso aprobado sigue mandando sobre la actividad", () => {
    const h = clasificarHorasRol({ ...base, permisos: ["2026-12-04"], diasConActividad: ["2026-12-04"] });
    assert.equal(h.diasPermiso, 1);
    assert.deepEqual(h.marcajesFaltantes, []);
    assert.equal(h.diasFalta, 0);
  });
});
