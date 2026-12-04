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
      ".hint{font:14px/1.4 Arial,sans-serif;padding:12px 16px;max-width:420px}.hint b{display:block;margin-bottom:4px}" +
      "@media print{.hint{display:none}}" +
      ".l{position:relative;width:" + W + ";height:" + H + ";box-sizing:border-box;padding:0.35mm 0.4mm 0.25mm;font-family:Arial,Helvetica,sans-serif;display:flex;flex-direction:column;overflow:hidden;page-break-after:always;break-after:page}" +
      ".l:last-child{page-break-after:auto;break-after:auto}" +
      ".star{position:absolute;top:0.15mm;right:0.4mm;font:700 7pt Arial,sans-serif;line-height:1}" +
      ".meta{text-align:center;font-weight:700;font-size:6pt;line-height:1.05;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}" +
      ".nm{text-align:center;font-weight:700;font-size:6.5pt;line-height:1.1;white-space:normal}" +
      ".l.con .meta,.l.con .nm{padding:0 2.4mm;box-sizing:border-box}" +
      ".bars{flex:1;min-height:6mm;margin:0.15mm 0 0}.bars svg{width:100%;height:100%;display:block}" +
      ".cod{text-align:center;font:700 11pt ui-monospace,Menlo,Consolas,monospace;letter-spacing:.03em;line-height:1}";
  }
  function una(o) {
    var n = o.n || 1, i = o.i || 1, partes = [];
    if (o.orden) partes.push("Orden " + o.orden);
    if (o.orden || n > 1) partes.push(i + " de " + n);
    var meta = partes.join(" · ");
    return "<div class='l" + (o.consig ? " con" : "") + "'>" +
      (o.consig ? "<div class='star'>\u2605</div>" : "") +
      (meta ? "<div class='meta'>" + esc(meta) + "</div>" : "") +
      "<div class='nm'>" + esc(o.nombre || "") + "</div>" +
      "<div class='bars'>" + (o.svg || "") + "</div>" +
      "<div class='cod'>" + esc(o.codigo) + "</div></div>";
  }
  function pagina(html, titulo) {
    return "<!doctype html><html><head><meta charset='utf-8'><title>" + esc(titulo) + "</title><style>" + css() +
      "</style></head><body>" + html + "</body></html>";
  }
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
    var P = window.MCProductos;
    if (!P || !P.code128) { toast2("No se pudo armar el código de barras", true); return false; }
    var svg = P.code128(cod);
    var cuerpo = "";
    for (var i = 1; i <= n; i++) {
      cuerpo += una({ codigo: cod, nombre: opts.nombre, consig: !!opts.consig, orden: opts.orden || "", i: i, n: n, svg: svg });
    }
    var w = window.open("", "_blank");
    if (!w) { alert("Permite ventanas emergentes para imprimir"); return false; }
    w.document.write(pagina(
      "<div class='hint'><b>Imprimir etiqueta</b>Elige la impresora DYMO LabelWriter. Papel: 51 mm × 19 mm (2 in × 3/4 in, White Return Address). En la computadora tiene que estar instalado DYMO Connect para que la impresora aparezca. Son " + n + " etiqueta(s).</div>" + cuerpo +
      "<script>window.onload=function(){setTimeout(function(){window.print()},300)}<\/script>",
      "Etiquetas " + cod
    ));
    w.document.close();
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
