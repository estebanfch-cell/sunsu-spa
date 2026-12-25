// Subtotal (Emi 12-dic-2026): en «Tickets» el staff (cosmetólogas y recepción) ve solo «N tickets»;
// el «· subtotal $…» de la lista queda solo para admins.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const root = new URL("../../../", import.meta.url);
const screens = readFileSync(new URL("beta-screens.js", root), "utf8");

function slice(a: string, b: string): string {
  const i = screens.indexOf(a), j = screens.indexOf(b, i);
  assert.ok(i >= 0 && j > i, "no encuentro " + a);
  return screens.slice(i, j);
}

// Funciones reales de la línea de resumen + resultados staff/admin, con dependencias mínimas.
const code = slice("function _tkResumenLinea(", "// Actualiza SOLO el contenedor de resultados");

function render(role: string | null, vista: "staff" | "admin"): string {
  const win: Record<string, unknown> = { _tkServer: true, _tkTot: { total: 2163, suma: 205842.4445, hayMas: false } };
  const CU = role ? { role } : null;
  const f = new Function(
    "window", "CU", "_tkF", "_tkFiltroTxt", "_histMontos", "_tkFiltrar", "_histMasterHTML", "_tkMasHTML",
    code + "; return { staff: _histResStaffHTML, admin: _histResAdminHTML, linea: _tkResumenLinea };",
  )(win, CU, () => ({ est: "", seg: "" }), () => "", () => ({ sub: 0 }), (t: unknown[]) => t, () => "<lista>", () => "") as Record<string, (t: unknown[], b: string) => string>;
  return vista === "staff" ? f.staff([], "") : f.admin([], "", "", "", "");
}

describe("Subtotal de la lista de tickets", () => {
  for (const role of ["cosmetologa", "recepcion", "staff", null]) {
    it(`staff (${role ?? "sin sesión"}) ve solo «2163 tickets», sin subtotal`, () => {
      const h = render(role, "staff");
      assert.match(h, /<b>2163<\/b> tickets/);
      assert.doesNotMatch(h, /subtotal/i);
      assert.doesNotMatch(h, /\$/);
    });
  }
  it("aunque se pida con precio, un rol no admin nunca ve el subtotal", () => {
    assert.doesNotMatch(render("recepcion", "admin"), /subtotal/i);
  });
  for (const role of ["admin", "admin_master", "super_admin"]) {
    it(`admin (${role}) sigue viendo el subtotal`, () => {
      const h = render(role, "admin");
      assert.match(h, /<b>2163<\/b> tickets · subtotal <b>\$178,993\.43<\/b>/);
    });
  }
  it("caché PWA nuevo", () => {
    assert.match(readFileSync(new URL("sw.js", root), "utf8"), /const CACHE = "sunsu-2026-12-23-PAGO-DIRECTO-SALDO"/);
    const html = readFileSync(new URL("index.html", root), "utf8");
    assert.match(html, /window\.SUNSU_CACHE = "sunsu-2026-12-23-PAGO-DIRECTO-SALDO"/);
    assert.match(html, /beta-screens\.js\?v=20261224dashfresco/);
  });
});
