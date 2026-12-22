// Etiqueta de producto 51 mm × 19 mm (rollo DYMO White Return Address: 2 in × 3/4 in).
// El código de barras y el texto SUNSU-HT-001 ocupan casi toda la etiqueta.
// Orden, secuencia y nombre van centrados. Consignación: una estrella en la esquina, no la palabra.
(function () {
  "use strict";
  var W = "51mm", H = "19mm";
  function esc(v) {
    return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  /** Máximo 2 líneas en el ancho útil de 42 mm (Arial Bold 6.5 pt). Si no cabe, corta con … . */
  var ETIQ_NOM_ANCHO = 4961, ETIQ_NOM_DEF = 226, ETIQ_NOM_MAP = null;
  function mapaAnchoNombre() {
    if (ETIQ_NOM_MAP) return ETIQ_NOM_MAP;
    var pares = [
      ["'", 64], [" ,./I\\ijlÍí", 75], ["|", 76], ["!()-:;[]`ft¡·", 90], ["•", 95],
      ["*r{}", 105], ["°", 108], ['"', 128], ["z", 135],
      ["#$0123456789J_aceksvxyáé–", 151], ["+<=>^~×", 158],
      ["?FLTZbdghnopqu¿óúüñ", 165], ["EPSVXYÉ", 181], ["&ABCDHKNRUÁÚÜÑ", 196],
      ["GOQwÓ", 211], ["M", 226], ["%m", 241], ["W", 256], ["@", 264], ["—…", 271]
    ];
    var m = Object.create(null);
    pares.forEach(function (p) { for (var i = 0; i < p[0].length; i++) m[p[0].charAt(i)] = p[1]; });
    ETIQ_NOM_MAP = m;
    return m;
  }
  function anchoNombreEtiqueta(texto) {
    var m = mapaAnchoNombre(), n = 0, i;
    for (i = 0; i < texto.length; i++) n += m[texto.charAt(i)] || ETIQ_NOM_DEF;
    return n;
  }
  function recortarNombreEtiqueta(nombre) {
    var raw = String(nombre == null ? "" : nombre).replace(/\s+/g, " ").trim();
    if (!raw) return "";
    var words = raw.split(" ").filter(Boolean), lines = [], cur = "";
    function cabe(t) { return anchoNombreEtiqueta(t) <= ETIQ_NOM_ANCHO; }
    function partirPalabra(word) {
      var buf = "", i, ch;
      for (i = 0; i < word.length; i++) {
        ch = word.charAt(i);
        if (buf && !cabe(buf + ch)) { lines.push(buf); buf = ch; }
        else buf += ch;
      }
      return buf;
    }
    words.forEach(function (word) {
      if (!cur) { cur = cabe(word) ? word : partirPalabra(word); return; }
      var trial = cur + " " + word;
      if (cabe(trial)) cur = trial;
      else { lines.push(cur); cur = cabe(word) ? word : partirPalabra(word); }
    });
    if (cur) lines.push(cur);
    if (lines.length <= 2) return raw;
    var kept = lines.slice(0, 1), resto = lines.slice(1).join(" "), ell = "…", last = "", i, word, trial, buf, ch;
    var wr = resto.split(" ").filter(Boolean);
    for (i = 0; i < wr.length; i++) {
      word = wr[i];
      trial = last ? last + " " + word : word;
      if (cabe(trial + ell)) last = trial;
      else {
        if (!last) {
          buf = "";
          for (var j = 0; j < word.length; j++) {
            ch = word.charAt(j);
            if (cabe(buf + ch + ell)) buf += ch;
            else break;
          }
          last = buf;
        }
        break;
      }
    }
    return kept.concat([last + ell]).filter(Boolean).join(" ");
  }
  function toast2(msg, bad) {
    if (typeof toast === "function") toast(msg, bad ? "var(--red, #c0392b)" : "var(--green)");
  }
  /** SKU de Migo. Vacío si no es un producto físico SUNSU-XX-###. */
  function codigoDe(v) {
    var raw = String(v || "").trim().toUpperCase().replace(/\s+/g, "");
    if (/^SUNSU-(INV|AC|PQ|GC)-/.test(raw)) return "";
    if (/^SUNSU-[A-Z]{2,3}-\d{3}$/.test(raw)) return raw;
    var corto = raw.replace(/^SUNSU-/, "");
    if (/^(INV|AC|PQ|GC)-/.test(corto)) return "";
    if (/^[A-Z]{2,3}-\d{3}$/.test(corto)) return "SUNSU-" + corto;
    return "";
  }
  /** Misma regla corta que Recepciones: familia HT/AS/ML/PH/JN, salvo las máscaras que se venden desde Cabina. */
  function esConsig(p) {
    if (!p) return false;
    var o = String(p.origen || p.beta_origen || "").toLowerCase();
    if (o === "consignacion") return true;
    if (o === "propio") return false;
    var sku = String(p.codigoSunsu || p.skuVisible || p.sku || "").toUpperCase().replace(/^SUNSU-/, "");
    if (/^ML-009$|^ML-01[0-4]$/.test(sku)) return false;
    return /^(HT|AS|ML|PH|JN)-/.test(sku);
  }
  function css() {
    return "@page{size:" + W + " " + H + ";margin:0}html,body{margin:0;padding:0}" +
      ".l{position:relative;width:" + W + ";height:" + H + ";box-sizing:border-box;padding:0.35mm 0.4mm 0.25mm;font-family:Arial,Helvetica,sans-serif;display:flex;flex-direction:column;overflow:hidden;page-break-after:always;break-after:page}" +
      ".l:last-child{page-break-after:auto;break-after:auto}" +
      ".star{position:absolute;top:0.15mm;right:0.4mm;font:700 7pt Arial,sans-serif;line-height:1}" +
      ".meta{text-align:center;font-weight:700;font-size:6pt;line-height:1.05;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}" +
      ".nm{text-align:center;font-weight:700;font-size:6.5pt;line-height:1.1;white-space:normal;overflow:hidden;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;max-height:calc(6.5pt * 1.1 * 2);flex:0 0 auto}" +
      ".l.con .meta,.l.con .nm{padding:0 2.4mm;box-sizing:border-box}" +
      ".bars{flex:1 0 6mm;min-height:6mm;margin:0.15mm 0 0;flex-shrink:0}.bars svg{width:100%;height:100%;display:block}" +
      ".cod{text-align:center;font:700 11pt ui-monospace,Menlo,Consolas,monospace;letter-spacing:.03em;line-height:1;flex-shrink:0}";
  }
  function una(o) {
    var n = o.n || 1, i = o.i || 1, partes = [];
    if (o.orden) partes.push("Orden " + o.orden);
    if (o.orden || n > 1) partes.push(i + " de " + n);
    var meta = partes.join(" · ");
    return "<div class='l" + (o.consig ? " con" : "") + "'>" +
      (o.consig ? "<div class='star'>\u2605</div>" : "") +
      (meta ? "<div class='meta'>" + esc(meta) + "</div>" : "") +
      "<div class='nm'>" + esc(recortarNombreEtiqueta(o.nombre || "")) + "</div>" +
      "<div class='bars'>" + (o.svg || "") + "</div>" +
      "<div class='cod'>" + esc(o.codigo) + "</div></div>";
  }
  function pagina(html, titulo) {
    return "<!doctype html><html><head><meta charset='utf-8'><title>" + esc(titulo) + "</title><style>" + css() +
      "</style></head><body>" + html + "</body></html>";
  }
  var ESPERA_MS = 30000, CADA_MS = 1500;
  function apiFn() {
    if (typeof api === "function") return api;
    if (typeof window !== "undefined" && typeof window.api === "function") return window.api;
    return null;
  }
  function pausa(ms) { return new Promise(function (ok) { setTimeout(ok, ms); }); }
  /** Espera a que el puente de recepción marque el trabajo. Devuelve "printed", "error" o "timeout". */
  async function esperar(llamar, id) {
    var fin = Date.now() + ESPERA_MS, ultimo = null;
    while (Date.now() < fin) {
      await pausa(CADA_MS);
      var r = await llamar("etiqueta_estado", { id: id });
      if (r && r.status === "printed") return { estado: "printed" };
      if (r && r.status === "error") return { estado: "error", error: r.error || "" };
      ultimo = r;
    }
    return { estado: "timeout", ultimo: ultimo };
  }
  /** Manda UN trabajo (cantidad = n) a la cola de impresión; el puente de recepción imprime en la DYMO. */
  function imprimir(opts) {
    opts = opts || {};
    var cod = codigoDe(opts.codigo || opts.sku || opts.codigoSunsu);
    if (!cod) { toast2("Este producto no tiene código Sunsu para la etiqueta", true); return false; }
    var n = opts.n;
    if (n == null || n === "") {
      var r = window.prompt("¿Cuántas etiquetas?", "1");
      if (r == null) return false;
      n = Math.round(Number(String(r).replace(",", ".")));
    } else n = Math.round(Number(n));
    if (!(n >= 1)) { toast2("La cantidad tiene que ser 1 o más", true); return false; }
    n = Math.min(300, n);
    var llamar = apiFn();
    if (!llamar) { toast2("No se pudo conectar con la impresora", true); return false; }
    toast2("Imprimiendo " + n + " etiqueta(s)…");
    (async function () {
      var env = await llamar("etiqueta_imprimir", { codigo: cod, nombre: opts.nombre || "", consig: !!opts.consig, orden: opts.orden || "", cantidad: n });
      if (!env || env.error || !env.id) { toast2((env && env.error) || "No se pudo enviar a la impresora", true); return; }
      var fin = await esperar(llamar, env.id);
      if (fin.estado === "printed") toast2("Etiquetas impresas");
      else if (fin.estado === "error") toast2("No se imprimió" + (fin.error ? ": " + fin.error : ""), true);
      else toast2("La impresora de recepción no respondió", true);
    })().catch(function () { toast2("No se pudo enviar a la impresora", true); });
    return true;
  }
  function boton(p) {
    var cod = codigoDe(p && (p.codigoSunsu || p.skuVisible || p.sku));
    if (!cod || (p && p.tipo === "servicio")) return "";
    return '<button type="button" class="etq-btn" data-etq="1" data-sunsu="' + esc(cod) + '" data-nombre="' + esc(p.nombre || "") + '" data-consig="' + (esConsig(p) ? "1" : "0") + '" title="Imprimir etiqueta" aria-label="Imprimir etiqueta">🖨</button>';
  }
  function ponerCss() {
    if (document.getElementById("etq-btn-css")) return;
    var s = document.createElement("style");
    s.id = "etq-btn-css";
    s.textContent = ".etq-btn{border:1.5px solid var(--navy,#3d5a7a);background:#eef3fb;border-radius:8px;min-width:36px;min-height:36px;padding:2px 8px;font-size:16px;line-height:1;cursor:pointer;color:var(--navy-d,#2b3f5c)}";
    document.head.appendChild(s);
  }
  if (typeof document !== "undefined" && document.addEventListener) {
    if (document.head) ponerCss();
    else document.addEventListener("DOMContentLoaded", ponerCss);
    document.addEventListener("click", function (ev) {
      var b = ev.target && ev.target.closest && ev.target.closest("[data-etq]");
      if (!b) return;
      ev.preventDefault();
      ev.stopPropagation();
      imprimir({
        codigo: b.getAttribute("data-sunsu") || b.getAttribute("data-sku"),
        nombre: b.getAttribute("data-nombre"),
        consig: b.getAttribute("data-consig") === "1",
        orden: b.getAttribute("data-orden") || "",
        n: b.hasAttribute("data-n") ? b.getAttribute("data-n") : null,
      });
    }, true);
  }
  var api = {
    w: W, h: H, css: css, una: una, pagina: pagina, imprimir: imprimir, boton: boton,
    codigoDe: codigoDe, esConsig: esConsig,
  };
  if (typeof window !== "undefined") window.MCEtiquetas = api;
  if (typeof globalThis !== "undefined") globalThis.MCEtiquetas = api;
})();
