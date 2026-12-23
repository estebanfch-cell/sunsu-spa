// DEV-95/96 (Emi 12-dic-2026), parte del navegador: abrir un ticket desde el historial de la clienta al instante,
// «Volver» que siempre responde, solo lectura para tickets ajenos y miniaturas que no se quedan en «?».
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const root = new URL("../../../", import.meta.url);
const tk = readFileSync(new URL("mc-tickets.js", root), "utf8");
const cl = readFileSync(new URL("mc-clientes.js", root), "utf8");

function slice(src: string, a: string, b: string): string {
  const i = src.indexOf(a), j = src.indexOf(b, i + a.length);
  assert.ok(i >= 0 && j > i, "no encuentro " + a);
  return src.slice(i, j);
}

// ---------- miniaturas ----------
class Img {
  attrs: Record<string, string>; src = ""; onerror: unknown = null;
  constructor(url: string) { this.attrs = { "data-mini": url }; }
  getAttribute(k: string) { return this.attrs[k] ?? null; }
}
function montarMinis(api: (a: string, p: Record<string, unknown>) => Promise<unknown>, urls: string[]) {
  const code = slice(cl, "  var VACIA = ", "  window.MCPrevia = {");
  const calls: [string, Record<string, unknown>][] = [];
  const imgs = urls.map((u) => new Img(u));
  const win: Record<string, unknown> = {};
  const f = new Function("api", "driveId", "window", code + "; return { cargarMinis: cargarMinis, VACIA: VACIA };")(
    (a: string, p: Record<string, unknown>) => { calls.push([a, p]); return api(a, p); },
    (u: string) => { const m = String(u || "").match(/drive\.google\.com\/(?:file\/d\/|open\?id=)([-\w]{20,})/); return m ? m[1] : ""; },
    win,
  ) as { cargarMinis: (root: unknown) => void; VACIA: string };
  f.cargarMinis({ querySelectorAll: () => imgs });
  return { imgs, calls, VACIA: f.VACIA };
}
const espera = () => new Promise((r) => setTimeout(r, 20));
const B = (id: string) => ({ mime: "image/jpeg", b64: "QUJD" + id });

describe("DEV-96 miniaturas del historial: nunca «?»", () => {
  it("el marcador ya no es el GIF cortado (imagen rota «?»): es un SVG válido", () => {
    assert.doesNotMatch(cl, /R0lGODlhAQABAAAAACw=/);
    const { VACIA } = montarMinis(async () => ({}), []);
    assert.match(VACIA, /^data:image\/svg\+xml,/);
    assert.match(decodeURIComponent(VACIA.split(",")[1]), /^<svg [^>]*><rect /);
  });
  it("6 fotos de un ticket (y más de 12 en total) se cargan TODAS, en un solo lote", async () => {
    const ids = Array.from({ length: 14 }, (_, i) => "ftk" + String(i).padStart(2, "0"));
    const { imgs, calls } = montarMinis(async (a, p) => {
      assert.equal(a, "fotos_batch");
      return { ok: true, items: Object.fromEntries((p.ids as string[]).map((id) => [id, B(id)])), faltan: [] };
    }, ids.map((i) => "archivo:" + i));
    await espera();
    assert.equal(calls.length, 1, "un solo pedido, no uno por foto");
    for (const im of imgs) assert.match(im.src, /^data:image\/jpeg;base64,QUJD/, "foto sin cargar");
  });
  it("lo que no cupo en el lote (faltan) se pide otra vez", async () => {
    let n = 0;
    const { imgs, calls } = montarMinis(async (_a, p) => {
      n++;
      const ids = p.ids as string[];
      return n === 1 ? { ok: true, items: { [ids[0]]: B(ids[0]) }, faltan: ids.slice(1) } : { ok: true, items: Object.fromEntries(ids.map((id) => [id, B(id)])), faltan: [] };
    }, ["archivo:a1", "archivo:a2", "archivo:a3"]);
    await espera();
    assert.equal(calls.length, 2);
    assert.ok(imgs.every((im) => /^data:image\/jpeg/.test(im.src)));
  });
  it("si el lote falla se intenta foto por foto; si una no existe queda el cuadro gris, no «?»", async () => {
    const { imgs, calls, VACIA } = montarMinis(async (a, p) => {
      if (a === "fotos_batch") throw new Error("red");
      return p.id === "buena" ? { ok: true, ...B("buena") } : { error: "Foto no encontrada" };
    }, ["archivo:buena", "archivo:mala"]);
    await espera(); await espera();
    assert.deepEqual(calls.map((c) => c[0]), ["fotos_batch", "fotoB64", "fotoB64"]);
    assert.match(imgs[0].src, /^data:image\/jpeg/);
    assert.equal(imgs[1].src, VACIA);
  });
  it("una foto que no carga (onerror) vuelve al cuadro gris", async () => {
    const { imgs, VACIA } = montarMinis(async () => ({}), ["https://ejemplo.com/foto.jpg"]);
    assert.equal(imgs[0].src, "https://ejemplo.com/foto.jpg");
    (imgs[0].onerror as () => void)();
    assert.equal(imgs[0].src, VACIA);
  });
  it("las fotos NO se giran: se muestran como vienen de la cámara (boca abajo)", () => {
    const t = slice(cl, "  var VACIA = ", "  window.MCPrevia = {");
    assert.doesNotMatch(t, /rotate|transform|canvas|girar/i);
  });
});

// ---------- abrir ticket / volver ----------
function montarTk() {
  const store: Record<string, string> = {};
  const ss = { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { store[k] = v; }, removeItem: (k: string) => { delete store[k]; } };
  const gone: string[] = [], calls: [string, Record<string, unknown>][] = [];
  const win: Record<string, unknown> = {};
  const code = slice(tk, "  function tkGet(", "  function filaDeLista(") + "\n" + slice(tk, "  function previaHistorial(", "  function guardarVista(");
  const f = new Function("sessionStorage", "go", "api", "window", code + "; return { tkGet: tkGet, volverTk: volverTk, previaHistorial: previaHistorial };")(
    ss, (h: string) => gone.push(h), async (a: string, p: Record<string, unknown>) => { calls.push([a, p]); return { ok: true }; }, win,
  ) as { tkGet: (c: string, cli?: string) => Promise<unknown>; volverTk: () => void; previaHistorial: (h: unknown, c: unknown) => Record<string, unknown> };
  return { store, gone, calls, win, ...f };
}

describe("DEV-96 abrir ticket desde el historial", () => {
  it("tk_get lleva la clienta de donde viene el toque; sin historial no manda nada extra", async () => {
    const m = montarTk();
    await m.tkGet("TK-1");
    assert.deepEqual(m.calls.at(-1), ["tk_get", { clave: "TK-1" }]);
    m.store["mctk.cliente"] = "c:1700000001";
    await m.tkGet("TK-1");
    assert.deepEqual(m.calls.at(-1), ["tk_get", { clave: "TK-1", cliente: "c:1700000001" }]);
    await m.tkGet("TK-2", "c:999");
    assert.deepEqual(m.calls.at(-1), ["tk_get", { clave: "TK-2", cliente: "c:999" }]);
  });
  it("«Volver» regresa a la ficha de la clienta y limpia; sin origen, a la lista", () => {
    const m = montarTk();
    m.store["mctk.volver"] = "#/m/clientes/c/c%3A1700000001"; m.store["mctk.cliente"] = "c:1700000001";
    m.volverTk();
    assert.deepEqual(m.gone, ["#/m/clientes/c/c%3A1700000001"]);
    assert.equal(m.store["mctk.volver"], undefined);
    assert.equal(m.store["mctk.cliente"], undefined);
    m.volverTk();
    assert.equal(m.gone.at(-1), "#/m/tickets");
  });
  it("en ERROR (no tienes permiso, red…) el botón Volver tiene su propio onclick (antes era data-go sin nadie que lo escuchara)", () => {
    const err = slice(tk, "if (!d || d.error) {", "d.hidratando = false;");
    assert.match(err, /id="mctk-volver-err"/);
    assert.match(err, /bErr\.onclick = volverTk/);
    assert.doesNotMatch(err, /data-go/);
    assert.match(err, /Volver a la clienta/);
  });
  it("la previa del historial arma el ticket al instante: sin red, sin «Cargando», solo lectura y sin comisiones", () => {
    const m = montarTk();
    const d = m.previaHistorial({ clave: "TK-20260904-1258", ref: "TK-20260904-1258", fecha: "2026-09-04", hora: "10:11", cosmetologa: "Dejaneira Espinoza", notas: "Piel sensible", recomendaciones: "SPF",
      detalle: [{ nombre: "FACIAL RESET 3x1", cantidad: 1 }, { nombre: "PDRN SERUM", cantidad: 2 }], fotos: [{ nombre: "Foto antes 1", url: "archivo:abc" }] },
      { key: "c:1700000001", nombres: "María", apellido: "Banda", cedula: "1700000001" });
    assert.equal(m.calls.length, 0);
    assert.equal(d.hidratando, true);
    assert.equal(d.ajeno, true);
    assert.equal(d.puedeEditar, false); assert.equal(d.puedePedir, false); assert.equal(d.puedeCancelar, false);
    assert.equal((d.lineas as unknown[]).length, 2);
    assert.equal(((d.ticket as Record<string, unknown>).cosmetologa), "Dejaneira Espinoza");
    assert.equal(((d.documentos as unknown[]).length), 1);
    assert.equal(((m.win._tkPrevHist as Record<string, unknown>)["TK-20260904-1258"]), d);
    assert.doesNotMatch(JSON.stringify(d), /comision/i);
  });
  it("el historial abre el ticket con la previa y manda la clienta; la fila precarga el detalle al abrirse", () => {
    const h = slice(cl, 'var tr = ev.target.closest("[data-tk]")', "    };\n    wireReg(main)");
    assert.match(h, /mctk\.cliente/);
    assert.match(h, /previaHistorial/);
    assert.match(cl, /MCTickets\.precargar\(hxi\.clave, d\.key\)/);
  });
  it("montos de la previa pendientes («…»), nunca $0.00 que luego cambie", () => {
    assert.match(tk, /K\.d\.previaHist && K\.d\.hidratando\) return '<div class="mctk-tot">/);
    assert.match(tk, /var precio = l\.pend \? "…"/);
    assert.ok(tk.includes('(l.pend ? "…" : e($m(m.tot)))'));
  });
  it("tocar una fila pide el detalle ya y la apertura espera esa respuesta (no se pide dos veces)", () => {
    assert.match(tk, /addEventListener\("pointerdown", calentar, true\)/);
    assert.match(tk, /window\._tkEnVuelo\[clave\]\) \|\| tkGet\(clave\)/);
  });
});

describe("DEV-96 ticket ajeno: solo lectura", () => {
  it("sin botones de acción (solo volver) y sin comisión ni cuadre ni costos en las líneas", () => {
    assert.match(tk, /if \(d\.ajeno\) return '<div class="mctk-bar">' \+ back \+ "<\/div>";/);
    assert.match(tk, /\(ajeno \? "" : '<div class="mctk-dr"><span>Comisión/);
    assert.match(tk, /\(d\.excluirCosmetologa && !d\.ajeno/);
  });
  it("sin Pagado/Saldo/forma de pago ni panel de pagos ni agregar fotos", () => {
    assert.match(tk, /\(d\.ajeno \? "" : "<span>Pagado<\/span>/);
    assert.match(tk, /K\.d\.clave && !K\.d\.ajeno\) window\.MCPagos\.montar/);
    assert.match(tk, /var add = \(d\.clave && !vista && !d\.ajeno\)/);
  });
  it("la marca ajeno viaja en la caché para abrir de inmediato la próxima vez", () => {
    assert.match(tk, /ajeno: d\.ajeno, pago_directo: !!d\.pago_directo, puede_quitar_pago_directo: !!d\.puede_quitar_pago_directo \}/);
  });
});

describe("DEV-96 caché PWA", () => {
  it("sw, index y ?v= de los archivos cambiados", () => {
    assert.match(readFileSync(new URL("sw.js", root), "utf8"), /const CACHE = "sunsu-2026-12-23-PAGO-DIRECTO-SALDO"/);
    const html = readFileSync(new URL("index.html", root), "utf8");
    assert.match(html, /window\.SUNSU_CACHE = "sunsu-2026-12-23-PAGO-DIRECTO-SALDO"/);
    assert.match(html, /mc-tickets\.js\?v=20261221gcmulti/);
    assert.match(html, /mc-clientes\.js\?v=20261221clcrear/);
  });
});
