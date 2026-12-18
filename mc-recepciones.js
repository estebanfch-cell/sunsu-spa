// 📥 Recepciones (TK25, Emilia 17/11): para quien solo recibe. Lista de OC por recibir y, por producto,
// pedido · recibido (cantidad) · Recibido / No recibido. Recibido mete el stock a su bodega (consignación y
// pedidos de restock RST → bodega Consignación, TK27); No recibido
// anula lo pendiente (se puede deshacer por 1 hora). Las líneas repetidas del mismo producto van juntas.
(function () {
  "use strict";
  function e(v) { return typeof esc === "function" ? esc(v) : String(v == null ? "" : v).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function f(ymd) { var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(ymd || ""); return m ? m[3] + "/" + m[2] + "/" + m[1] : (ymd || ""); }
  function hm(iso) { try { return new Date(iso).toLocaleTimeString("es-EC", { hour: "2-digit", minute: "2-digit", timeZone: "America/Guayaquil" }); } catch (x) { return ""; } }
  function fh(iso) { try { return new Date(iso).toLocaleString("es-EC", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "America/Guayaquil" }); } catch (x) { return String(iso || ""); } }
  function toast2(msg, bad) { if (typeof toast === "function") toast(msg, bad ? "var(--red, #c0392b)" : "var(--green)"); }
  function num(v) { var x = Number(String(v == null ? "" : v).replace(",", ".")); return isFinite(x) ? x : 0; }
  // Rollo confirmado: DYMO White Return Address, 51 mm × 19 mm. El dibujo vive en mc-etiquetas.js.
  function esPistola(v) {
    var t = String(v || "").trim();
    if (/^SUNSU-/i.test(t)) return true;
    if (/^[A-Z]{2,3}-\d{3}$/i.test(t)) return true;
    if (/^\d{8,}(\.0+)?$/.test(t)) return true;
    return false;
  }
  function unidades(g, s) {
    var raw = s && s.cantidad != null ? s.cantidad : g.pendiente;
    var x = num(raw);
    if (!(x >= 1)) return 0;
    return Math.max(1, Math.min(300, Math.round(x)));
  }
  var K = { items: [], d: null, sel: {} };
  var COL = { "Por recibir": "#3E7CB1", "Recibida parcial": "#C98A00", "Recibida": "#2E8B57", "Cancelada": "#C0392B", consignacion: "#7C6BB0", propio: "#56627A", vendible: "#2E8B57", insumo: "#3E7CB1" };
  var TXT = { consignacion: "Consignación", propio: "Propio", vendible: "Vendible", insumo: "Insumo cabina" };
  function pill(t, c) { var col = COL[c || t] || "#8A93A6"; return '<span class="tk-pill" style="color:' + col + ";border-color:" + col + '">' + e(TXT[t] || t) + "</span>"; }
  function css() {
    if (window.MCConteo && window.MCConteo._css) window.MCConteo._css();
    if (document.getElementById("mcrc-css")) return;
    var s = document.createElement("style"); s.id = "mcrc-css";
    s.textContent = [
      "@media(max-width:640px){.mcrc-sheet{display:none!important}}",
      ".mcrc-t{width:100%;border-collapse:collapse;font-size:.85rem}.mcrc-t th{font-size:.64rem;text-transform:uppercase;letter-spacing:.04em;color:var(--gray,#8a93a6);text-align:left;padding:7px 8px;border-bottom:1px solid var(--cream-d,#e6dccb)}.mcrc-t td{padding:9px 8px;border-bottom:1px solid #f0ece4;vertical-align:middle}.mcrc-t .num{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}",
      ".mcrc-t tr.ok td{background:#eef8f1}.mcrc-t tr.no td{background:#fdf0ee}.mcrc-t tr.listo td{opacity:.6}",
      ".mcrc-pn{font-weight:700;color:var(--navy-d,#2b3f5c)}.mcrc-sku{color:var(--gray,#8a93a6);font-size:.7rem}.mcrc-chips{display:flex;gap:4px;flex-wrap:wrap;margin-top:3px}.mcrc-chips select{width:auto!important;min-width:0!important;font:inherit;font-size:.68rem;padding:1px 4px;border:1.5px solid var(--cream-d,#e6dccb);border-radius:999px;color:var(--navy-d,#2b3f5c);background:#fff}",
      ".mcrc-q{width:76px;padding:7px 8px;text-align:center;border:1.5px solid var(--cream-d,#e6dccb);border-radius:8px;font:inherit;font-weight:700;-moz-appearance:textfield;appearance:textfield}.mcrc-q::-webkit-outer-spin-button,.mcrc-q::-webkit-inner-spin-button{-webkit-appearance:none;margin:0}.mcrc-b{padding:6px 6px;border:1.5px solid var(--cream-d,#e6dccb);border-radius:8px;font:inherit;font-size:.78rem;max-width:130px}",
      ".mcrc-ac{display:flex;gap:4px;flex-wrap:wrap;align-items:center}.mcrc-ac button{border:1.5px solid var(--cream-d,#e6dccb);background:#fff;border-radius:8px;padding:6px 9px;font:inherit;font-size:.74rem;font-weight:800;cursor:pointer;white-space:nowrap;color:var(--navy-d,#2b3f5c)}.mcrc-ac button.on.r{background:#2E8B57;border-color:#2E8B57;color:#fff}.mcrc-ac button.on.n{background:#C0392B;border-color:#C0392B;color:#fff}",
      ".mcrc-print{min-width:44px;min-height:40px;border-color:var(--navy,#3d5a7a)!important;background:#eef3fb!important}.mcrc-peg{min-height:40px;background:#2E8B57!important;border-color:#2E8B57!important;color:#fff!important}.mcrc-ok{font-size:.74rem;font-weight:800;color:#2E8B57}",
      "@media(max-width:720px){.mcrc-t thead{display:none}.mcrc-t,.mcrc-t tbody,.mcrc-t tr,.mcrc-t td{display:block;width:100%}.mcrc-t tr{border:1px solid #eee;border-radius:12px;margin:0 0 10px;padding:8px 10px}.mcrc-t td{border:0;padding:4px 0}.mcrc-t .num{text-align:left}.mcrc-ac button{font-size:.9rem;padding:10px 12px}}",
      ".mcrc-nota{font-size:.7rem;color:#7C6BB0;margin-top:3px}.mcrc-undo{border:none;background:none;color:var(--navy,#3d5a7a);font:inherit;font-size:.72rem;font-weight:700;text-decoration:underline;cursor:pointer;padding:0;margin-top:3px}",
      ".mcrc-top{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:flex-start}.mcrc-top h1{margin:0;font-size:1.5rem;color:var(--navy-d,#2b3f5c)}.mcrc-prov{font-weight:700;color:var(--navy-d,#2b3f5c)}",
      ".mcrc-acts{display:flex;gap:8px;justify-content:flex-end;align-items:center;margin-top:12px;flex-wrap:wrap}.mcrc-log{list-style:none;margin:6px 0 0;padding:0;font-size:.82rem}.mcrc-log li{padding:5px 0;border-top:1px solid #f0ece4}",
    ].join("\n");
    document.head.appendChild(s);
  }
  // 04/12/2026: también cuenta como error la respuesta 546 / caída del servidor ({code, message}) — antes se tomaba como éxito.
  function errDe(r) {
    if (!r) return "Sin respuesta del servidor. No se guardó nada: vuelve a intentar.";
    if (r.error) return String(r.error);
    if (r.ok !== true && (r.code != null || r.message)) return "El servidor no respondió bien (" + (r.code != null ? r.code : "error") + (r.message ? ": " + r.message : "") + "). No se guardó nada: vuelve a intentar.";
    return "";
  }
  async function A(act, p) {
    var body = p || {};
    // Lectura en vivo: no quedarse con la copia de IndexedDB si otra persona ya recibió.
    if (act === "rcp_lista" || act === "rcp_get") body = Object.assign({ fresco: true }, body);
    var r = await api(act, body);
    var m = errDe(r);
    if (m) throw new Error(m);
    if ((act === "rcp_lista" || act === "rcp_get") && (!r || r.ok !== true)) throw new Error((r && r.error) || "No se pudo cargar Recepciones. Inténtalo de nuevo.");
    try { if ((act === "rcp_lista" || act === "rcp_get") && window.SunsuDatos && window.SunsuDatos.poner) window.SunsuDatos.poner(act, p || {}, r); } catch (e2) {}
    return r;
  }
  function invalidarRcp() {
    try {
      if (window.SunsuDatos && window.SunsuDatos.olvidar) {
        window.SunsuDatos.olvidar("rcp_lista");
        window.SunsuDatos.olvidar("rcp_get");
      }
    } catch (e) {}
  }
  function avisoFallo(msg) {
    return '<p class="err">' + e(msg || "No se pudo cargar Recepciones. Inténtalo de nuevo.") + '</p>' +
      '<button class="btn small" type="button" data-sunsu-reintentar>Reintentar</button> ' +
      '<button class="btn ghost small" type="button" data-go="#/m/recepciones">← Recepciones</button>';
  }
  function idem() { return "w" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  // Líneas marcadas «Recibido» o con etiquetas impresas que todavía no se guardaron en el servidor.
  function sinGuardar() { return Object.keys(K.sel || {}).filter(function (k) { var x = K.sel[k]; return x && !x.guardado && (x.accion === "recibido" || x.impresa || x.pegadas); }).length; }
  if (!window.__mcrcUnload) {
    window.__mcrcUnload = true;
    window.addEventListener("beforeunload", function (ev) {
      if (!K.d || !sinGuardar()) return;
      ev.preventDefault(); ev.returnValue = "Hay productos recibidos sin guardar. Si recargas se pierden.";
      return ev.returnValue;
    });
  }

  function listaHtml() {
    var rows = K.items.map(function (o) {
      return '<tr class="tk-row" data-oc="' + e(o.id) + '"><td class="mcoc-num" style="font-weight:800">' + e(o.numero) + (o.tipo === "restock" ? " " + pill("Restock", "consignacion") : "") + "</td><td>" + e(o.proveedor || "—") + "</td><td>" + e(f(o.fecha)) + "</td><td>" + e(f(o.fecha_esperada) || "—") + '</td><td class="num">' + e(o.productos) + '</td><td class="num">' + e(o.pendiente) + "</td><td>" + pill(o.estado) + "</td></tr>";
    }).join("") || (K.listaOk ? '<tr><td colspan="7" class="mccf-sub">No hay nada por recibir 🎉</td></tr>' : '<tr><td colspan="7" class="err">No se pudo cargar Recepciones. Inténtalo de nuevo.</td></tr>');
    var cards = K.items.map(function (o) {
      var l2 = [e(o.proveedor || "—"), e(o.productos) + " prod.", (o.pendiente ? e(o.pendiente) + " pend." : "")].filter(Boolean);
      return '<div class="mob-card ss-card" role="button" tabindex="0" data-oc="' + e(o.id) + '"><div class="mob-l1"><span class="mob-num">' + e(o.numero) + (o.fecha ? ' <span class="ss-code">' + e(f(o.fecha)) + "</span>" : "") + "</span>" + pill(o.estado) + '</div><div class="mob-l2 ss-meta">' + l2.join(" · ") + "</div></div>";
    }).join("") || (K.listaOk ? '<p class="mccf-sub">No hay nada por recibir 🎉</p>' : '<p class="err">No se pudo cargar Recepciones. Inténtalo de nuevo.</p>');
    return '<div class="mob-cards ss-cards" id="mcrc-cards">' + cards + "</div>" +
      '<div id="mcrc-lista" class="sheet-scroll mcrc-sheet"><table class="tk-table nowrap-table"><thead><tr><th>Orden</th><th>Proveedor</th><th>Fecha</th><th>Esperada</th><th class="num">Productos</th><th class="num">Unid. pendientes</th><th>Estado</th></tr></thead><tbody>' + rows + "</tbody></table></div>" +
      recibidasHtml() +
      '<p class="note">Elige la orden que llegó. Por cada producto anota cuántas llegaron, imprime las etiquetas y márcalas Recibido o No recibido.</p>';
  }
  // DEV-92: RST ya recibidos (últimos 14 días) para volver a abrir el acta y compartirla.
  function recibidasHtml() {
    var R = K.recibidas || []; if (!R.length) return "";
    return '<details class="mccf-card" style="margin-top:10px"><summary style="cursor:pointer;font-weight:700">📝 Recibidas recientes · ver / enviar acta (' + R.length + ')</summary><ul class="mcoc-log" style="margin-top:6px">' +
      R.map(function (o) { return '<li class="tk-row" data-oc="' + e(o.id) + '" style="cursor:pointer"><b>' + e(o.numero) + '</b> · ' + e(o.proveedor || "—") + " · " + e(f(o.fecha)) + ' · <span class="mccf-sub">ver actas →</span></li>'; }).join("") + "</ul></details>";
  }
  function fh(iso) { try { return new Date(iso).toLocaleString("es-EC", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "America/Guayaquil" }); } catch (x) { return String(iso || ""); } }
  // DEV-92: mismo formato que el acta de la OC (Compras), con el número del RST como orden.
  function specActaRst(d, a, lineas, numero) {
    var o = d.oc, todas = lineas || a.lineas || [];
    return { nombre: (numero || a.numero) + " " + o.numero, paginas: [{
      titulo: "Acta de entrega-recepción", numero: numero || a.numero, subt: "Orden " + o.numero,
      info: [["Proveedor", o.proveedor || ""], ["Orden", o.numero], ["Fecha", fh(a.fecha)], ["Recibió", a.por || ""]].concat(a.agrupadas && a.agrupadas.length > 1 ? [["Agrupa", a.agrupadas.join(", ")]] : []),
      tabla: { cols: [{ t: "SKU", w: 1.1 }, { t: "Producto", w: 3.4 }, { t: "Pedido", w: 0.9, al: "r" }, { t: "Recibido", w: 0.9, al: "r" }, { t: "No recibido", w: 1, al: "r" }, { t: "Bodega", w: 1.1 }, { t: "Fecha / hora", w: 1.4 }, { t: "Recibió", w: 1.3 }], filas: todas.map(function (l) { return [l.sku, l.nombre, l.pedido, l.recibido, l.no_recibido || "", l.bodega || "", l.fecha ? fh(l.fecha) : fh(a.fecha), l.por || a.por || ""]; }) },
      notas: ["Sunsu Spa deja constancia de lo recibido en esta entrega. Lo marcado como «No recibido» no llegó y no se paga."],
      firmas: [{ label: "Recibe · Sunsu Spa", nombre: a.firmadoPor, img: a.firmaSunsu, fecha: a.firmadoAt ? fh(a.firmadoAt) : "" }, { label: "Entrega · " + (o.proveedor || "Proveedor"), nombre: a.firmaProveedorNombre, img: a.firmaProveedor, fecha: a.firmaProveedorAt ? fh(a.firmaProveedorAt) : "" }],
    }] };
  }
  function actasDe(d) { return (d.recepciones || []).filter(function (r) { return Array.isArray(r.lineas); }); }
  function lineasJuntas(A_) {
    // una fila por producto: suma lo recibido de cada acta (cada «Etiquetas pegadas · Recibir» genera su acta)
    var M = {}, orden = [];
    A_.forEach(function (a) { (a.lineas || []).forEach(function (l) {
      var k = String(l.sku || l.nombre);
      if (!M[k]) { M[k] = { sku: l.sku, nombre: l.nombre, pedido: l.pedido, recibido: 0, no_recibido: 0, bodega: l.bodega }; orden.push(k); }
      M[k].recibido += Number(l.recibido || 0); M[k].no_recibido += Number(l.no_recibido || 0);
      M[k].pedido = Math.max(Number(M[k].pedido || 0), Number(l.pedido || 0));
    }); });
    return orden.map(function (k) { return M[k]; });
  }
  async function compartirPdf(titulo, spec) {
    try {
      var x = await window.MCDocPdf.generar(spec);
      var blob = x.doc.output("blob");
      var file = typeof File === "function" ? new File([blob], x.nom, { type: "application/pdf" }) : null;
      if (file && navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: titulo }); return; }
      window.MCDocPdf.ver(titulo, spec);
    } catch (e2) { if (!e2 || e2.name !== "AbortError") toast2((e2 && e2.message) || "No se pudo armar el PDF", true); }
  }
  function bodSel(g) {
    var B = K.d.bodegas || [];
    var ok = B.filter(function (b) { return g.uso === "insumo" ? b.tipo !== "venta" : (b.tipo === "venta" || b.tipo === "casa" || b.tipo === "consignacion"); });
    return '<select class="mcrc-b" data-b="' + e(g.producto_id) + '">' + ok.map(function (b) { return '<option value="' + e(b.id) + '"' + (b.id === g.bodega_id ? " selected" : "") + ">" + e(b.nombre) + "</option>"; }).join("") + "</select>";
  }
  function detHtml() {
    var d = K.d, o = d.oc;
    var filas = d.grupos.map(function (g) {
      var s = K.sel[g.producto_id] || {}, listo = g.pendiente <= 0, bloq = !!d.bloqueado;
      var chips = d.admin
        ? '<div class="mcrc-chips"><select data-origen="' + e(g.producto_id) + '" title="Origen"><option value="consignacion"' + (g.origen === "consignacion" ? " selected" : "") + '>Consignación</option><option value="propio"' + (g.origen === "propio" ? " selected" : "") + '>Propio</option></select><select data-uso="' + e(g.producto_id) + '" title="Uso"><option value="vendible"' + (g.uso === "vendible" ? " selected" : "") + '>Vendible</option><option value="insumo"' + (g.uso === "insumo" ? " selected" : "") + ">Insumo cabina</option></select></div>"
        : '<div class="mcrc-chips">' + pill(g.origen) + pill(g.uso) + "</div>";
      var contada = s.cantidad != null && String(s.cantidad) !== "";
      var nEtiq = (!bloq && !listo && s.accion !== "no_recibido" && contada) ? unidades(g, s) : 0;
      var print = nEtiq && g.codigoSunsu
        ? '<button type="button" class="mcrc-print" data-print="' + e(g.producto_id) + '" title="Imprimir ' + nEtiq + ' etiquetas">🖨 ' + nEtiq + "</button>" +
          (s.guardando ? '<span class="mcrc-ok">Guardando…</span>' : (s.impresa ? '<button type="button" class="mcrc-peg" data-peg="' + e(g.producto_id) + '" title="Marca Recibido y guarda el ingreso al stock">Etiquetas pegadas · Recibir</button>' : "")) +
          (s.errorLinea ? '<div class="err" style="font-size:.72rem;font-weight:700">⚠️ ' + e(s.errorLinea) + "</div>" : "")
        : "";
      return '<tr class="' + (listo ? "listo" : s.accion === "recibido" ? "ok" : s.accion === "no_recibido" ? "no" : "") + '" data-g="' + e(g.producto_id) + '"><td><div class="mcrc-pn">' + e(g.nombre || g.sku) + '</div><div class="mcrc-sku">' + e(g.codigoSunsu || g.sku) + (g.lineas.length > 1 ? " · " + g.lineas.length + " líneas juntas" : "") + "</div>" + chips +
        (g.deshacer > 0 ? '<button type="button" class="mcrc-undo" data-undo="' + e(g.producto_id) + '">↶ Deshacer «No recibido» (' + e(g.deshacer) + ") — hasta las " + e(hm(g.deshacerHasta)) + "</button>" : "") + "</td>" +
        '<td class="num">' + e(g.pedido) + '</td><td class="num">' + e(g.recibido) + (g.no_recibido ? '<div class="mcrc-sku">no recibido ' + e(g.no_recibido) + "</div>" : "") + '</td><td class="num"><b>' + e(g.pendiente) + "</b></td>" +
        (bloq ? '<td colspan="3" class="mccf-sub">En espera</td>' : listo ? '<td colspan="3" class="mccf-sub">Listo</td>' :
          '<td><input class="mcrc-q" data-q="' + e(g.producto_id) + '" type="text" inputmode="decimal" value="' + e(s.cantidad != null ? s.cantidad : g.pendiente) + '"' + (s.accion === "no_recibido" ? " disabled" : "") + "></td><td>" + bodSel(g) + '</td><td><div class="mcrc-ac">' + print + '<button type="button" class="r' + (s.accion === "recibido" ? " on" : "") + '" data-ac="recibido" data-p="' + e(g.producto_id) + '">✓ Recibido</button><button type="button" class="n' + (s.accion === "no_recibido" ? " on" : "") + '" data-ac="no_recibido" data-p="' + e(g.producto_id) + '">✗ No recibido</button></div></td>') + "</tr>";
    }).join("");
    var conActas = d.oc.tipo === "restock" && actasDe(d).length > 0;
    var recs = (d.recepciones || []).map(function (r) { return "<li><b>" + e(r.numero) + "</b> · " + e(fh(r.fecha)) + (r.por ? " · " + e(r.por) : "") + (r.anulada ? " · deshecha" : "") +
      (r.agrupadas && r.agrupadas.length > 1 ? ' <span class="mccf-sub">(agrupa ' + e(r.agrupadas.join(", ")) + ')</span>' : "") + (conActas && Array.isArray(r.lineas) ? ' · <button type="button" class="btn ghost small" data-acta-pdf="' + e(r.id) + '">📄 PDF</button> <button type="button" class="btn ghost small" data-acta-share="' + e(r.id) + '">📤 Enviar</button>' : "") + "</li>"; }).join("");
    var actaTodo = conActas ? '<div class="mcoc-acts" style="margin-top:8px"><button type="button" class="btn small" id="rc-acta-todo">📄 Ver acta (PDF)</button> <button type="button" class="btn small" id="rc-acta-enviar">📤 Enviar acta</button></div><p class="mcoc-sub" style="margin-top:4px">Cada orden tiene una sola acta. Si recibes producto por producto, cada parte se suma a esa misma acta.</p>' : "";
    var marcados = Object.keys(K.sel).filter(function (k) { return K.sel[k].accion; }).length;
    return '<div class="mcoc-bar" style="display:flex;gap:6px;margin-bottom:10px"><button class="btn ghost small" type="button" data-go="#/m/recepciones">← Por recibir</button></div>' +
      '<div class="mccf-card"><div class="mcrc-top"><div><h1>' + e(o.numero) + '</h1><div class="mcrc-prov">' + e(o.proveedor || "—") + '</div><div class="mccf-sub">Fecha ' + e(f(o.fecha)) + (o.fecha_esperada ? " · esperada " + e(f(o.fecha_esperada)) : "") + "</div></div><div>" + pill(o.estado) + "</div></div></div>" +
      (d.bloqueado ? '<div class="mcoc-aviso" style="background:#f1edf8;border-radius:10px;padding:10px 12px;margin:0 0 10px;color:#4b3f72;font-size:.84rem">⏸️ ' + e(d.bloqueado) + "</div>" : "") +
      '<div class="mccf-card"><div class="sheet-scroll"><table class="mcrc-t"><thead><tr><th>Producto</th><th class="num">Pedido</th><th class="num">Ya recibido</th><th class="num">Pendiente</th><th>Llegó</th><th>Bodega</th><th></th></tr></thead><tbody>' + filas + "</tbody></table></div>" +
      '<p class="note">Anota cuántas llegaron y pulsa Enter: aparece 🖨 con esa cantidad. Imprime, pega una etiqueta en cada unidad y toca «Etiquetas pegadas · Recibir»: ese producto entra al stock en ese momento.</p>' +
      '<p class="err" id="rc-err" role="alert"' + (K.err ? ' style="background:#fdf0ee;border:1.5px solid #C0392B;border-radius:10px;padding:10px 12px;font-weight:700"' : "") + ">" + (K.err ? "⚠️ " + e(K.err) : "") + "</p>" + '<div class="mcrc-acts"><span class="mccf-sub" id="rc-cuenta">' + (marcados ? marcados + " producto(s) marcados" : "Marca cada producto") + '</span>' + (d.bloqueado ? "" : '<button class="btn small" type="button" id="rc-ok"' + (marcados ? "" : " disabled") + ">Confirmar recepción</button>") + "</div></div>" +
      '<div class="mccf-card"><b>Recepciones de esta orden</b>' + (recs ? '<ul class="mcrc-log">' + recs + "</ul>" : '<p class="mccf-sub">Todavía ninguna</p>') + actaTodo + "</div>";
  }
  function mismoCodigo(a, b) {
    if (window.MCBuscar && window.MCBuscar.mismo) return window.MCBuscar.mismo(a, b);
    return String(a || "").trim().toUpperCase() === String(b || "").trim().toUpperCase();
  }
  function enfocarProducto(main, code) {
    main.querySelectorAll(".mcrc-q").forEach(function (q) {
      if (!esPistola(q.value)) return;
      var id = q.getAttribute("data-q");
      var g0 = (K.d.grupos || []).filter(function (x) { return x.producto_id === id; })[0];
      q.value = K.sel[id] && K.sel[id].cantidad != null ? K.sel[id].cantidad : (g0 ? g0.pendiente : "");
    });
    var g = (K.d.grupos || []).filter(function (x) {
      return mismoCodigo(x.codigoSunsu, code) || mismoCodigo(x.sku, code) || (x.barras || []).some(function (b) { return mismoCodigo(b, code); });
    })[0];
    if (!g) { toast2("No está en esta orden: " + code, true); return; }
    var q = main.querySelector('[data-q="' + g.producto_id + '"]');
    if (q) { q.value = K.sel[g.producto_id] && K.sel[g.producto_id].cantidad != null ? K.sel[g.producto_id].cantidad : g.pendiente; q.focus(); try { q.select(); } catch (x) {} }
    toast2((g.codigoSunsu || g.sku) + " · " + (g.nombre || ""));
  }
  // n es la cantidad de ESE producto en ESTA orden (lo contado en la línea), no el total de la orden.
  function imprimirEtiquetas(g, n, orden) {
    var E = window.MCEtiquetas;
    if (!E) { toast2("No se pudo armar la etiqueta", true); return false; }
    return E.imprimir({ codigo: g.codigoSunsu, nombre: g.nombre, consig: g.origen === "consignacion", orden: orden || "", n: n });
  }
  function pintar(main) { main.innerHTML = detHtml(); wireDet(main); }
  function wireDet(main) {
    if (typeof bindDataGo === "function") bindDataGo(main);
    var d = K.d;
    main.querySelectorAll("[data-q]").forEach(function (i) { i.addEventListener("input", function () {
      var k = i.getAttribute("data-q"), t = String(i.value || "").trim();
      if (esPistola(t)) { enfocarProducto(main, t); return; }
      if (/[A-Za-z]/.test(t) || /^\d{6,}/.test(t)) return;
      K.sel[k] = K.sel[k] || {};
      K.sel[k].cantidad = i.value;
      var g = (d.grupos || []).filter(function (x) { return x.producto_id === k; })[0];
      var n = g ? unidades(g, K.sel[k]) : 0;
      if (n && !K.sel[k].accion) K.sel[k].accion = "recibido";
      var btn = main.querySelector('[data-print="' + k + '"]');
      if (btn) { btn.hidden = !n; btn.textContent = n ? "🖨 " + n : "🖨"; btn.title = n ? "Imprimir " + n + " etiquetas" : ""; return; }
      if (n) { pintar(main); var j = main.querySelector('[data-q="' + k + '"]'); if (j) { j.focus(); try { j.setSelectionRange(j.value.length, j.value.length); } catch (x) {} } }
    });
    i.addEventListener("keydown", function (ev) {
      if (ev.key !== "Enter") return;
      ev.preventDefault();
      var k = i.getAttribute("data-q"), t = String(i.value || "").trim();
      if (esPistola(t)) { enfocarProducto(main, t); return; }
      K.sel[k] = K.sel[k] || {};
      K.sel[k].cantidad = i.value;
      if (num(i.value) > 0 && !K.sel[k].accion) K.sel[k].accion = "recibido";
      pintar(main);
    });
    });
    main.querySelectorAll("[data-b]").forEach(function (b) { b.onchange = function () { var k = b.getAttribute("data-b"); K.sel[k] = K.sel[k] || {}; K.sel[k].bodega_id = b.value; }; });
    main.querySelectorAll("[data-ac]").forEach(function (b) { b.onclick = function () { var k = b.getAttribute("data-p"), a = b.getAttribute("data-ac"); K.sel[k] = K.sel[k] || {}; var q = main.querySelector('[data-q="' + k + '"]'); if (q && !esPistola(q.value)) K.sel[k].cantidad = q.value; K.sel[k].accion = K.sel[k].accion === a ? "" : a; pintar(main); }; });
    main.querySelectorAll("[data-print]").forEach(function (b) { b.onclick = function () {
      var id = b.getAttribute("data-print"), g = (d.grupos || []).filter(function (x) { return x.producto_id === id; })[0];
      if (!g) return;
      K.sel[id] = K.sel[id] || {};
      var q = main.querySelector('[data-q="' + id + '"]');
      if (q && !esPistola(q.value)) K.sel[id].cantidad = q.value;
      var n = unidades(g, K.sel[id]);
      if (!n || !g.codigoSunsu) { toast2("Este producto no tiene código Sunsu para la etiqueta", true); return; }
      if (!imprimirEtiquetas(g, n, d.oc.numero)) return;
      K.sel[id].impresa = true;
      pintar(main);
    }; });
    // 04/12/2026 (Emilia t1087): «Etiquetas pegadas» = Recibido + se guarda YA en el servidor (stock, kardex y acta).
    // Antes solo cambiaba la pantalla y, si nadie tocaba «Confirmar recepción», el ingreso nunca entraba.
    main.querySelectorAll("[data-peg]").forEach(function (b) { b.onclick = async function () {
      var id = b.getAttribute("data-peg");
      var g = (d.grupos || []).filter(function (x) { return x.producto_id === id; })[0];
      if (!g) return;
      var x = K.sel[id] = K.sel[id] || {};
      var q = main.querySelector('[data-q="' + id + '"]');
      if (q && !esPistola(q.value)) x.cantidad = q.value;
      var cant = num(x.cantidad != null ? x.cantidad : g.pendiente);
      if (!(cant > 0)) { x.errorLinea = "Anota cuántas llegaron"; pintar(main); return; }
      var bsel = main.querySelector('[data-b="' + id + '"]');
      x.accion = "recibido"; x.pegadas = true; x.guardando = true; x.errorLinea = ""; x.idem = x.idem || idem();
      pintar(main);
      try {
        var r = await A("rcp_recibir", { oc_id: d.oc.id, idem: x.idem, grupos: [{ producto_id: id, accion: "recibido", cantidad: cant, bodega_id: (bsel && bsel.value) || g.bodega_id }] });
        delete K.sel[id]; K.err = "";
        toast2((g.codigoSunsu || g.sku) + " +" + cant + " recibido" + (r.duplicado ? " (ya estaba guardado)" : r.recepcion ? " · " + r.recepcion : ""));
        invalidarRcp();
        await cargar(d.oc.id); pintar(main);
      } catch (err) {
        x.guardando = false; x.errorLinea = err.message || String(err);
        K.err = (g.codigoSunsu || g.sku) + ": " + x.errorLinea;
        pintar(main);
      }
    }; });
    main.querySelectorAll("[data-undo]").forEach(function (b) { b.onclick = async function () { try { await A("rcp_no_recibido_undo", { oc_id: d.oc.id, producto_id: b.getAttribute("data-undo") }); invalidarRcp(); toast2("Deshecho: vuelve a quedar pendiente"); await cargar(d.oc.id); pintar(main); } catch (x) { toast2(x.message || x, true); } }; });
    main.querySelectorAll("[data-origen],[data-uso]").forEach(function (s) { s.onchange = async function () { var p = {}; if (s.hasAttribute("data-origen")) { p.producto_id = s.getAttribute("data-origen"); p.origen = s.value; } else { p.producto_id = s.getAttribute("data-uso"); p.uso = s.value; } try { await A("rcp_producto_attr", p); toast2("Producto actualizado"); await cargar(d.oc.id); pintar(main); } catch (x) { toast2(x.message || x, true); } }; });
    var ok = main.querySelector("#rc-ok"); if (ok) ok.onclick = async function () {
      var G = [];
      d.grupos.forEach(function (g) {
        var s = K.sel[g.producto_id]; if (!s || !s.accion) return;
        var bsel = main.querySelector('[data-b="' + g.producto_id + '"]');
        G.push({ producto_id: g.producto_id, accion: s.accion, cantidad: s.accion === "recibido" ? num(s.cantidad != null ? s.cantidad : g.pendiente) : 0, bodega_id: (bsel && bsel.value) || g.bodega_id });
      });
      var no = G.filter(function (x) { return x.accion === "no_recibido"; }).length;
      var rst = d.oc.tipo === "restock";
      if (no && !confirm(no + " producto(s) quedarán como No recibido (lo pendiente se anula)." + (rst ? "" : " Se puede deshacer durante 1 hora.") + " ¿Seguir?")) return;
      ok.disabled = true;
      K.idemOk = K.idemOk || idem();
      try { var r = await A("rcp_recibir", { oc_id: d.oc.id, idem: K.idemOk, grupos: G }); K.idemOk = ""; K.err = ""; toast2((r.recepcion ? "Recepción " + r.recepcion + " registrada" : "Listo") + (r.acta ? " · acta " + r.acta + (rst ? " (se ve en la OC de consignación del periodo)" : " en la OC") : "")); K.sel = {}; invalidarRcp(); await cargar(d.oc.id); pintar(main); if (window.MCRecepciones && window.MCRecepciones.trasRecibir) window.MCRecepciones.trasRecibir(main, d, r); }
      catch (x) { ok.disabled = false; K.err = x.message || String(x); pintar(main); }
    };
  }
  async function cargar(id) { K.d = await A("rcp_get", { id: id }); }
  function wireActasRst(main) {
    var d = K.d; if (!d || d.oc.tipo !== "restock") return;
    var A_ = actasDe(d);
    function una(id) { return A_.filter(function (a) { return a.id === id; })[0]; }
    main.querySelectorAll("[data-acta-pdf]").forEach(function (b) { b.onclick = function () { var a = una(b.getAttribute("data-acta-pdf")); if (a && window.MCDocPdf) window.MCDocPdf.ver(a.numero, specActaRst(d, a)); }; });
    main.querySelectorAll("[data-acta-share]").forEach(function (b) { b.onclick = function () { var a = una(b.getAttribute("data-acta-share")); if (a && window.MCDocPdf) compartirPdf(a.numero, specActaRst(d, a)); }; });
    // DEV-93: una sola acta por orden. Si el servidor todavía devuelve varias (versión anterior), se muestran juntas con el número de la primera.
    function completa() { var pri = A_[0]; var nums = []; A_.forEach(function (a) { (a.agrupadas && a.agrupadas.length ? a.agrupadas : [a.numero]).forEach(function (n) { if (nums.indexOf(n) < 0) nums.push(n); }); });
      var todas = []; A_.forEach(function (a) { (a.lineas || []).forEach(function (l) { todas.push(l); }); });
      return specActaRst(d, Object.assign({}, pri, { agrupadas: nums }), todas, pri.numero); }
    var bt = main.querySelector("#rc-acta-todo"); if (bt) bt.onclick = function () { if (window.MCDocPdf) window.MCDocPdf.ver("Acta " + d.oc.numero, completa()); };
    var be = main.querySelector("#rc-acta-enviar"); if (be) be.onclick = function () { if (window.MCDocPdf) compartirPdf("Acta " + d.oc.numero, completa()); };
  }
  async function render(route) {
    css();
    try {
      var sub = route.sub ? decodeURIComponent(route.sub) : "";
      if (sub) { if (!K.d || K.d.oc.id !== sub) { K.sel = {}; K.err = ""; K.idemOk = ""; } await cargar(sub); return detHtml(); }
      var L_ = await A("rcp_lista"); K.items = L_.items || []; K.recibidas = L_.recibidas || []; K.listaOk = true; return listaHtml();
    } catch (x) { K.listaOk = false; return avisoFallo(x.message || x); }
  }
  function enPantalla() { return /^#\/m\/recepciones(?:\/|$|\?)/.test(String(location.hash || "").split("?")[0]); }
  function refrescarEnVivo() {
    if (document.visibilityState === "hidden") return;
    if (!enPantalla()) return;
    if (typeof hayEdicionAbierta === "function" && hayEdicionAbierta()) return;
    if (sinGuardar()) return;
    if (typeof draw === "function") void draw();
  }
  if (!window.__mcrcVivo) {
    window.__mcrcVivo = true;
    document.addEventListener("visibilitychange", function () { if (document.visibilityState === "visible") refrescarEnVivo(); });
    window.addEventListener("focus", refrescarEnVivo);
    setInterval(refrescarEnVivo, 4000);
  }
  function cablearPistola() {
    if (K.wedge) return;
    K.wedge = true;
    var buf = "", last = 0;
    document.addEventListener("keydown", function (ev) {
      if (!document.querySelector(".mcrc-t")) { buf = ""; return; }
      var tg = ev.target;
      if (tg && tg.classList && tg.classList.contains("mcrc-q")) return;
      if (tg && (tg.tagName === "INPUT" || tg.tagName === "TEXTAREA" || tg.tagName === "SELECT" || tg.isContentEditable)) return;
      var now = Date.now();
      if (now - last > 80) buf = "";
      last = now;
      if (ev.key === "Enter" && buf.length >= 4) {
        var code = buf; buf = "";
        ev.preventDefault();
        enfocarProducto(document.getElementById("main") || document.body, code);
        return;
      }
      if (ev.key.length === 1) buf += ev.key;
    });
  }
  function wire(main, route) {
    if (route.sub && K.d) { wireDet(main); wireActasRst(main); cablearPistola(); return; }
    main.addEventListener("click", function (ev) { var tr = ev.target.closest && ev.target.closest("[data-oc]"); if (tr) go("#/m/recepciones/" + encodeURIComponent(tr.getAttribute("data-oc"))); });
  }
  window.MCRecepciones = { render: render, wire: wire, ensureList: async function () { var L_ = await A("rcp_lista"); K.items = L_.items || []; K.recibidas = L_.recibidas || []; K.listaOk = true; return true; }, refrescarEnVivo: refrescarEnVivo, _k: K };
})();
