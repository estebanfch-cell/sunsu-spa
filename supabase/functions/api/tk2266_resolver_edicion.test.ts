// TK-SO-2266 (prod 19/12/2026): al aprobar o rechazar una propuesta, solicitud_resolver
// responde {ok:true, estado} sin ticket; tk_get devolvía la copia cacheada con la
// edición todavía pendiente y la tarjeta volvía a pintarse con los botones activos.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, it } from "node:test";

const root = new URL("../../../", import.meta.url);
const tkSrc = readFileSync(new URL("mc-tickets.js", root), "utf8");
const datosSrc = readFileSync(new URL("mc-datos.js", root), "utf8");
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));

type Attrs = Record<string, string>;

class El {
  tagName: string;
  attrs: Attrs;
  childHTML: string;
  owner: FakeDoc;
  disabled = false;
  hidden = false;
  onclick: ((ev: unknown) => void) | null = null;
  oninput: ((ev: unknown) => void) | null = null;
  onchange: ((ev: unknown) => void) | null = null;
  onkeydown: ((ev: unknown) => void) | null = null;
  value = "";
  parentNode: El | FakeDoc | null = null;
  style: Record<string, string> = {};
  classList = { add() {}, remove() {}, toggle() {}, contains() { return false; } };
  private listeners: Record<string, Array<(ev: unknown) => void>> = {};
  constructor(tag: string, attrs: Attrs, childHTML: string, owner: FakeDoc) {
    this.tagName = tag.toUpperCase();
    this.attrs = attrs;
    this.childHTML = childHTML;
    this.owner = owner;
    this.disabled = Object.prototype.hasOwnProperty.call(attrs, "disabled");
    this.hidden = Object.prototype.hasOwnProperty.call(attrs, "hidden");
    if (attrs.value) this.value = attrs.value;
  }
  get id() { return this.attrs.id || ""; }
  get textContent() { return this.childHTML.replace(/<[^>]+>/g, ""); }
  set textContent(v: string) { this.childHTML = String(v ?? ""); }
  get innerHTML() { return this.childHTML; }
  set innerHTML(v: string) {
    this.childHTML = String(v ?? "");
    if (this.id === "main" || this === this.owner.main) this.owner.ingest(this.childHTML);
  }
  set outerHTML(v: string) { this.owner.replaceOuter(this, String(v ?? "")); }
  getAttribute(k: string) { return this.attrs[k] ?? null; }
  addEventListener(ev: string, fn: (ev: unknown) => void) { (this.listeners[ev] ||= []).push(fn); }
  click() {
    if (this.disabled) return;
    const ev = { target: this, preventDefault() {}, stopPropagation() {} };
    (this.listeners.click || []).forEach((f) => f(ev));
    if (this.onclick) this.onclick(ev);
  }
  querySelector(sel: string) { return this.owner.querySelector(sel); }
  querySelectorAll(sel: string) { return this.owner.querySelectorAll(sel); }
  closest() { return null; }
}

class FakeDoc {
  html = "";
  els: El[] = [];
  head = { appendChild() {} };
  body: El;
  documentElement = { clientWidth: 1200 };
  private listeners: Record<string, Array<(ev: unknown) => void>> = {};
  ingest(html: string) {
    this.html = html;
    this.els = parseEls(html, this);
  }
  replaceOuter(el: El, html: string) {
    const id = el.id;
    if (!id) { this.ingest(html); return; }
    const range = rangoPorId(this.html, id);
    if (!range) { this.ingest(html); return; }
    this.ingest(this.html.slice(0, range[0]) + html + this.html.slice(range[1]));
  }
  getElementById(id: string) { return this.els.find((e) => e.id === id) || (id === "main" ? this.main : null); }
  main: El;
  constructor() {
    this.main = new El("div", { id: "main" }, "", this);
    this.body = new El("body", {}, "", this);
    this.main.parentNode = this.body;
    this.body.parentNode = this;
  }
  querySelector(sel: string) { return this.querySelectorAll(sel)[0] || null; }
  querySelectorAll(sel: string) {
    const s = sel.trim();
    if (s === "#main") return [this.main];
    if (s.startsWith("#") && !s.includes(" ") && !s.includes(",")) return this.els.filter((e) => e.id === s.slice(1));
    if (s.includes(",")) return s.split(",").flatMap((p) => this.querySelectorAll(p.trim()));
    if (s.startsWith(".")) {
      const cls = s.slice(1);
      return this.els.filter((e) => (" " + (e.attrs.class || "") + " ").includes(" " + cls + " "));
    }
    const attr = /^\[([^=\]]+)(?:=["']([^"']*)["'])?\]$/.exec(s);
    if (attr) return this.els.filter((e) => attr[2] == null ? e.attrs[attr[1]] != null : e.attrs[attr[1]] === attr[2]);
    if (s.includes(" ")) {
      const last = s.split(/\s+/).pop() || s;
      return this.querySelectorAll(last);
    }
    return this.els.filter((e) => e.tagName === s.toUpperCase());
  }
  createElement(tag: string) { return new El(tag, {}, "", this); }
  addEventListener(ev: string, fn: (ev: unknown) => void) { (this.listeners[ev] ||= []).push(fn); }
}

function rangoPorId(html: string, id: string): [number, number] | null {
  const open = new RegExp("<([a-zA-Z][a-zA-Z0-9]*)\\b[^>]*\\sid=\"" + id + "\"[^>]*>", "i");
  const m = open.exec(html);
  if (!m) return null;
  const tag = m[1];
  const start = m.index;
  let i = m.index + m[0].length, depth = 1;
  const tok = new RegExp("</?" + tag + "\\b[^>]*>", "ig");
  tok.lastIndex = i;
  let t: RegExpExecArray | null;
  while ((t = tok.exec(html))) {
    if (t[0][1] === "/") depth--;
    else if (!t[0].endsWith("/>")) depth++;
    if (depth === 0) return [start, t.index + t[0].length];
  }
  return [start, html.length];
}

function parseEls(html: string, owner: FakeDoc): El[] {
  const out: El[] = [];
  const re = /<([a-zA-Z][a-zA-Z0-9]*)\b([^>]*)>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const tag = m[1], raw = m[2] || "";
    if (raw.endsWith("/")) continue;
    const attrs: Attrs = {};
    raw.replace(/([:@\w-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g, (_a, k, v1, v2, v3) => {
      attrs[k] = v1 ?? v2 ?? v3 ?? "";
      return "";
    });
    const close = html.indexOf("</" + tag, re.lastIndex);
    const child = close >= 0 ? html.slice(re.lastIndex, close) : "";
    const el = new El(tag, attrs, child, owner);
    el.parentNode = owner.main;
    out.push(el);
  }
  return out;
}

function ticketBase(edicion: Record<string, unknown> | null) {
  return {
    ok: true, clave: "TK-SO-2266", admin: true,
    ticket: { clave: "TK-SO-2266", soNum: "TK-SO-2266", sheetRow: 2266, cancelado: null, cobradoSistema: 65, nombre: "Ana" },
    info: { nombre: "Ana", apellido: "Pérez", fecha: "2026-12-19", hora: "10:59" },
    lineas: [{ tipo: "facial", sku: "02", nombre: "Facial", cantidad: 1, precio_unit: 65, total_linea: 65 }],
    totales: { total: 65, subtotal: 56.52, iva: 8.48 }, descuento: { tipo: null, valor: 0 },
    pagos: { pagado: 65, saldo: 0 }, chips: [], documentos: [], faltan: [], flags: [],
    reagendada: {}, puedeEditar: true, puedePedir: false, puedeCancelar: true, campos: [],
    edicion,
  };
}

const ED = { id: "sol-2266", tipo: "editar", solicitante: "Daniela", motivo: "Quitar extra", creado: "2026-12-19T15:00:00.000Z" };

async function montar(opts: { resolver: (p: Record<string, unknown>) => unknown; fresco?: Record<string, unknown> }) {
  const doc = new FakeDoc();
  const store: Record<string, string> = {};
  const ss = {
    getItem: (k: string) => store[k] ?? null,
    setItem: (k: string, v: string) => { store[k] = String(v); },
    removeItem: (k: string) => { delete store[k]; },
  };
  const calls: Array<[string, Record<string, unknown>]> = [];
  const toasts: string[] = [];
  let vivo = ticketBase(ED);
  const cacheVieja = ticketBase(ED);
  const ctx: Record<string, unknown> = {
    console, setTimeout, clearTimeout, Promise, JSON, Date, Math, Object, Array, String, Number, Map, Set, Error,
    document: doc, sessionStorage: ss, localStorage: ss,
    location: { hash: "#/m/tickets/t/TK-SO-2266" },
    navigator: {},
    matchMedia: () => ({ matches: true }),
    addEventListener() {},
    innerWidth: 1200, innerHeight: 800,
    sunsuCuentaCache: () => "emi",
    sunsuEsLectura: (a: string) => a === "tk_get" || a.endsWith("_get") || a.endsWith("_list"),
    esc: (v: unknown) => String(v ?? ""),
    toast: (msg: string) => { toasts.push(String(msg)); },
    prompt: () => "",
    confirm: () => true,
    go() {},
  };
  ctx.window = ctx;
  ctx.apiRed = async (accion: string, body: Record<string, unknown> = {}) => {
    calls.push([accion, { ...body }]);
    if (accion === "solicitud_resolver") return opts.resolver(body);
    if (accion === "tk_get") {
      if (body.fresco) return JSON.parse(JSON.stringify(opts.fresco || vivo));
      return JSON.parse(JSON.stringify(vivo));
    }
    if (accion === "tk_catalogo") return { items: [] };
    return { ok: true };
  };
  vm.createContext(ctx);
  vm.runInContext(datosSrc, ctx);
  const D = (ctx as { SunsuDatos: { hidratar: () => Promise<void>; poner: (a: string, b: unknown, d: unknown) => void; cacheable: (a: string, b: unknown) => boolean; leerOPedir: (a: string, b: unknown, red: unknown) => Promise<unknown>; trasEscritura: (red: unknown) => void } }).SunsuDatos;
  await D.hidratar();
  D.poner("tk_get", { clave: "TK-SO-2266" }, cacheVieja);
  ctx.api = async (accion: string, body: Record<string, unknown> = {}) => {
    if (D.cacheable(accion, body)) return D.leerOPedir(accion, body, ctx.apiRed);
    const r = await (ctx.apiRed as (a: string, b: Record<string, unknown>) => Promise<Record<string, unknown>>)(accion, body);
    if (accion === "solicitud_resolver" && r && !r.error) D.trasEscritura(ctx.apiRed);
    return r;
  };
  vm.runInContext(tkSrc, ctx);
  const MC = (ctx as { MCTickets: { render: (r: { id: string }) => string; wire: (m: unknown) => void; _k: Record<string, unknown> } }).MCTickets;
  const html = MC.render({ id: "TK-SO-2266" });
  doc.main.innerHTML = html;
  doc.ingest('<div id="main">' + html + "</div>");
  MC.wire(doc.main);
  await tick(40);
  return {
    doc, MC, calls, toasts, D,
    html: () => doc.html,
    click: (id: string) => { const b = doc.getElementById(id); assert.ok(b, "no está #" + id); b!.click(); },
    setVivo: (d: Record<string, unknown>) => { vivo = d as typeof vivo; },
  };
}

describe("TK-SO-2266 confirmar aprobar/rechazar propuesta", () => {
  it("node --check y el refresco pide tk_get fresco (salta la caché de mc-datos)", () => {
    assert.match(tkSrc, /body\.fresco = true/);
    assert.match(datosSrc, /body\.force \|\| body\.fresco \|\| body\.sin_cache/);
    assert.match(tkSrc, /Aprobando…/);
    assert.match(tkSrc, /Rechazando…/);
    assert.match(tkSrc, /✓ Cambios aprobados y aplicados/);
    assert.match(tkSrc, /✕ Propuesta rechazada/);
  });

  it("Aprobar: deshabilita ambos botones, quita la tarjeta aunque tk_get cacheado traiga la edición, deja el aviso y pide dato fresco", async () => {
    let liberar: (v: unknown) => void = () => {};
    const espera = new Promise((r) => { liberar = r; });
    const m = await montar({
      resolver: async () => { await espera; return { ok: true, estado: "aprobado" }; },
      fresco: ticketBase(null),
    });
    assert.match(m.html(), /id="mctk-edicion"/);
    assert.match(m.html(), /Aprobar y aplicar/);
    m.click("mctk-edicion-ok");
    await tick(10);
    const ok = m.doc.getElementById("mctk-edicion-ok");
    const no = m.doc.getElementById("mctk-edicion-no");
    assert.equal(ok?.disabled, true);
    assert.equal(no?.disabled, true);
    assert.equal(ok?.textContent, "Aprobando…");
    liberar({ ok: true, estado: "aprobado" });
    await tick(50);
    assert.doesNotMatch(m.html(), /id="mctk-edicion"/);
    assert.doesNotMatch(m.html(), /Aprobar y aplicar/);
    assert.match(m.html(), /id="mctk-edicion-aviso"/);
    assert.match(m.html(), /✓ Cambios aprobados y aplicados/);
    assert.ok(m.calls.some(([a, b]) => a === "tk_get" && b.fresco === true), "pide tk_get fresco");
    // Una copia vieja posterior no vuelve a pintar la tarjeta.
    m.MC._k.d = ticketBase(ED);
    const htmlViejo = m.MC.render({ id: "TK-SO-2266" });
    assert.doesNotMatch(htmlViejo, /id="mctk-edicion"/);
    assert.match(htmlViejo, /✓ Cambios aprobados y aplicados/);
  });

  it("Rechazar: misma confirmación visible y refresco fresco aunque la caché conserve la propuesta", async () => {
    const m = await montar({
      resolver: () => ({ ok: true, estado: "rechazado" }),
      fresco: ticketBase(null),
    });
    m.click("mctk-edicion-no");
    await tick(50);
    assert.doesNotMatch(m.html(), /id="mctk-edicion"/);
    assert.match(m.html(), /✕ Propuesta rechazada/);
    assert.ok(m.calls.some(([a, b]) => a === "tk_get" && b.fresco === true));
    assert.ok(m.toasts.some((t) => /rechazada/i.test(t)));
  });

  it("si el servidor dice que ya está cerrada, quita la tarjeta y muestra el estado real", async () => {
    const m = await montar({
      resolver: () => ({ error: "Esa solicitud ya está cerrada" }),
      fresco: ticketBase(null),
    });
    m.click("mctk-edicion-ok");
    await tick(50);
    assert.doesNotMatch(m.html(), /id="mctk-edicion"/);
    assert.match(m.html(), /ya estaba cerrada/);
    assert.ok(m.calls.some(([a, b]) => a === "tk_get" && b.fresco === true));
  });
});
