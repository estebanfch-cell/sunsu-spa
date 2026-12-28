// 28/12/2026 (Andrea Robles): al enviar un ticket salía «❌ Error: _gcV is not defined».
// Causa: el arreglo de gift cards huérfanas (DEV-154, PR #822, commit 669e7df) quitó «const _gcV=T.gcVenta;» junto con el
// pre-registro registrarGC, pero la respuesta del envío seguía usando _gcV. El ticket SÍ se guardaba en el servidor, y
// después la pantalla mostraba el error, no limpiaba el formulario y volvía a habilitar «Enviar Ticket».
// Esta prueba ejecuta enviarTicket() de verdad (con DOM y red simulados) y revisa que termine sin error.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, it } from "node:test";

const root = new URL("../../../", import.meta.url);
const file = (p: string) => readFileSync(new URL(p, root), "utf8");

type Any = Record<string, any>;

function elemento(id: string, valor = ""): Any {
  return { id, value: valor, textContent: "", disabled: false, style: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, dataset: {}, getContext: () => new Proxy({}, { get: (t: Any, k: string) => (k in t ? t[k] : (k === "measureText" ? () => ({ width: 10 }) : () => undefined)), set: (t: Any, k: string, v: unknown) => { t[k] = v; return true; } }), getAttribute: () => null, hasAttribute: () => false, removeAttribute() {}, closest: () => null, contains: () => false, insertAdjacentHTML() {}, children: [], childNodes: [], parentNode: null, appendChild() {}, setAttribute() {}, querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, scrollIntoView() {}, focus() {}, remove() {} };
}

async function enviar(Tin: Any, respuesta: Any) {
  const T = Tin;
  const els: Any = {
    "inp-ced": elemento("inp-ced", "1712345678"),
    "inp-nom": elemento("inp-nom", "Andrea"),
    "inp-ape": elemento("inp-ape", "Prueba"),
    "inp-fac": elemento("inp-fac", ""),
    "inp-ret": elemento("inp-ret", ""),
    "inp-recom": elemento("inp-recom", ""),
    "inp-notas": elemento("inp-notas", ""),
    "btn-env-tk": elemento("btn-env-tk"),
  };
  const toasts: string[] = [];
  const historialToast: string[] = [];
  const posts: Any[] = [];
  const estado = { reseteos: 0 };
  const ctx: Any = {
Image: class { constructor(){ this.src = ""; } addEventListener() {} }, Response, Request, Headers, AbortController, Blob, FormData, TextEncoder, TextDecoder, structuredClone, queueMicrotask, performance, crypto, URL, URLSearchParams, console, Promise, JSON, Date, Math, Object, Array, String, Number, Boolean, RegExp, Error, Map, Set, Intl, isNaN, parseInt, parseFloat,
    encodeURIComponent, decodeURIComponent, setTimeout, clearTimeout,
    document: {
      getElementById: (id: string) => els[id] || (els[id] = elemento(id)),
      querySelector: () => elemento("submit-btn"),
      createElement: () => elemento("nuevo"),
      body: { appendChild() {} },
      addEventListener() {}, removeEventListener() {},
      querySelectorAll: () => [], getElementsByClassName: () => [],
      createElementNS: () => elemento("ns"),
      documentElement: elemento("html"), head: { appendChild() {} },
    },
    addEventListener() {}, removeEventListener() {},
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    navigator: { userAgent: "node" },
    location: { hash: "", href: "https://ejemplo.test/" },
    matchMedia: () => ({ matches: false, addEventListener() {}, addListener() {} }),
    requestAnimationFrame: (f: () => void) => setTimeout(f, 0),
    MutationObserver: class { observe() {} disconnect() {} },
    getComputedStyle: () => ({}),
    alert() {}, confirm: () => true, prompt: () => "",
    fetch: async () => ({ json: async () => ({}) }),
    api: async (accion: string, body: Any) => {
      if (accion === "crearTicket") posts.push(body);
      return accion === "crearTicket" ? respuesta : { ok: true };
    },
    toast: (m: string) => { toasts.push(String(m)); },
    APPS_SCRIPT_URL: "https://ejemplo.test/api",
    CU: { name: "Andrea Robles", role: "staff" },
    FACIALES: [], EXTRAS: [], PROD_COL_MAP: {},
    T,
    newT: () => ({ gcVenta: null }),
    _ticketNuevoEnBlanco: () => { estado.reseteos++; ctx.T = { gcVenta: null }; },
    renderTicket: () => {},
    showTab: () => {},
    procesarColaGCD: () => {},
    _ofrecerPrimeraSesion: () => {},
  };
  const toastEl = els["toast"] || (els["toast"] = elemento("toast"));
  let _tt = "";
  Object.defineProperty(toastEl, "textContent", { get: () => _tt, set: (v: string) => { _tt = String(v); historialToast.push(String(v)); } });
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(file("beta-screens.js"), ctx, { filename: "beta-screens.js" });
  ctx.__T = T;
  vm.runInContext("T = Object.assign(newT(), __T); T.gcVenta = Object.assign(newT().gcVenta, __T.gcVenta || {});", ctx);
  try { vm.runInContext("CU = { name: 'Andrea Robles', role: 'staff' };", ctx); } catch (e) {}
  ctx._envArmado = true; // segundo toque: el primero solo arma el candado anti-tap
  vm.runInContext("enviarTicket()", ctx);
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 5));
  const avisos = toasts.concat(historialToast);
  return { toasts: avisos, posts, estado, ctx };
}

const base = (): Any => ({
  esSunsu: false, cedula: "1712345678", tipoIdentificacion: "cedula",
  facial: "", pack3: "", pack6: "", extras: {}, productos: {}, cobro: "",
  fotosAntes: [], fotosDespues: [], paq2gcSlots3: [], paq2gcSlots6: [], lineDesc: {},
});

const errores = (toasts: string[]) => toasts.filter((t) => /_gcV|is not defined|❌ Error/.test(t));

describe("DEV-159 · enviar ticket ya no falla con «_gcV is not defined»", () => {
  it("ticket sin gift card (caso Andrea: facial canje + ampolla cortesía + serum)", async () => {
    const T = { ...base(), facial: "FAC-RESET", cobro: "paquete", canjeOtro: true, productos: { "HT-SERUM": 1 } };
    const r = await enviar(T, { ok: true, ticket: "TK-SO-9001", beta_num: "TK-SO-9001" });
    assert.equal(r.posts.length, 1, "el ticket se envía una vez");
    assert.deepEqual(errores(r.toasts), []);
    assert.ok(r.toasts.some((t) => t.includes("TK-SO-9001 registrado")), JSON.stringify(r.toasts));
    assert.equal(vm.runInContext("T.facial", r.ctx), null, "el formulario se limpia después de guardar");
  });

  it("ticket con una gift card vendida: avisa «GC 26-260» y arma la cola de la tarjeta", async () => {
    const T = { ...base(), productos: { "HT-SERUM": 1 }, gcVenta: { activo: true, codigo: "26-260", gcFila: 514, tipo: "digital", valor: 65, cantidad: 1 } };
    const r = await enviar(T, { ok: true, ticket: "TK-SO-9002" });
    assert.deepEqual(errores(r.toasts), []);
    assert.ok(r.toasts.some((t) => t.includes("TK-SO-9002 registrado · GC 26-260")), JSON.stringify(r.toasts));
    // La cola se procesa enseguida (abre el generador de la tarjeta); basta con que no haya error después de guardar.
    assert.equal(r.posts.length, 1);
    assert.equal(vm.runInContext("T.gcVenta.activo", r.ctx), false, "el formulario se limpia después de guardar");
  });

  it("ticket con 2 gift cards (cantidad X): la cola usa los códigos finales del servidor", async () => {
    const T = { ...base(), gcVenta: { activo: true, codigo: "26-256", gcFila: 510, tipo: "digital", valor: 65, cantidad: 2, codigos: ["26-256", "26-257"] } };
    const r = await enviar(T, { ok: true, ticket: "TK-SO-9003", gc_venta: [{ codigo: "26-256" }, { codigo: "26-257" }] });
    assert.deepEqual(errores(r.toasts), []);
    assert.equal(r.posts[0].gc_cantidad, 2);
    assert.ok(r.toasts.some((t) => t.includes("TK-SO-9003 registrado · GC 26-256")), JSON.stringify(r.toasts));
    assert.equal(vm.runInContext("T.gcVenta.activo", r.ctx), false, "el formulario se limpia después de guardar");
  });

  it("el envío sigue sin registrar la gift card antes del ticket (DEV-154)", () => {
    const js = file("beta-screens.js");
    const envio = js.slice(js.indexOf("function enviarTicket("), js.indexOf("\nfunction ", js.indexOf("function enviarTicket(") + 10));
    assert.doesNotMatch(envio, /action=registrarGC/);
    assert.match(envio, /const _gcV=T\.gcVenta;/);
  });
});
