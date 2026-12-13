// DEV-101: salidas del código anterior y del nuevo (lote) idénticas sobre la copia local de producción.
// Necesita la copia (tools/dev101-equivalencia) y los resultados de harness.ts; sin ellos se salta (la suite normal no la tiene).
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";

const VIEJO = process.env.DEV101_VIEJO || "", NUEVO = process.env.DEV101_NUEVO || "";
const hay = !!VIEJO && !!NUEVO && existsSync(VIEJO) && existsSync(NUEVO);
const sinMs = (x: unknown): unknown => (Array.isArray(x) ? x.map(sinMs) : x && typeof x === "object" ? Object.fromEntries(Object.entries(x as Record<string, unknown>).filter(([k]) => k !== "ms").map(([k, v]) => [k, sinMs(v)])) : x);

describe("DEV-101 equivalencia en la copia de producción", { skip: !hay && "sin copia local (DEV101_VIEJO / DEV101_NUEVO)" }, () => {
  it("cada caso (admin, cosmetólogas, recepción, ticket ajeno desde el historial) devuelve exactamente lo mismo", () => {
    const a = JSON.parse(readFileSync(VIEJO, "utf8")), b = JSON.parse(readFileSync(NUEVO, "utf8"));
    assert.ok(Object.keys(a).length >= 100);
    for (const k of Object.keys(a)) assert.deepStrictEqual(sinMs(b[k].res), sinMs(a[k].res), k);
  });
  it("el lote se usó de verdad (si la función fallara, todo iría por la red y la prueba no diría nada)", () => {
    const b = JSON.parse(readFileSync(NUEVO, "utf8"));
    for (const acc of ["tk_get", "tk_historial", "pg_lista"]) {
      const ks = Object.keys(b).filter((k) => k.startsWith(acc + " "));
      assert.ok(ks.filter((k) => b[k].serv > 0).length >= ks.length * 0.8, acc);
    }
  });
});
