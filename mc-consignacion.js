// 🤝 Consignación dentro de Compras (TK26, Emilia 17/11): periodo 1–15 / 16–fin (por defecto el anterior),
// lo vendido → OC de consignación del periodo, pedido de restock (cantidad que pone el admin) y un solo PDF
// de 3 páginas: OC · Pedido de restock · Stock en la bodega Consignación (real, TK27). «Conteo inicial
// consignación» pasa a mano lo que todavía está en Venta / Cabinas / Casa (queda registrado).
(function () {
  "use strict";
  function e(v) { return typeof esc === "function" ? esc(v) : String(v == null ? "" : v).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function $m(v) { return "$" + (Math.round((Number(v) || 0) * 100) / 100).toFixed(2); }
  function f(ymd) { var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(ymd || ""); return m ? m[3] + "/" + m[2] + "/" + m[1] : (ymd || ""); }
  function num(v) { var x = Number(String(v == null ? "" : v).replace(",", ".")); return isFinite(x) ? x : 0; }
  function toast2(msg, bad) { if (typeof toast === "function") toast(msg, bad ? "var(--red, #c0392b)" : "var(--green)"); }
  var K = { meta: null, prov: "", per: "", c: null, rq: {}, ci: null, ac: null };
  async function A(act, p) { var r = await api(act, p || {}); if (!r || r.error) throw new Error((r && r.error) || "No se pudo completar"); return r; }
  function per() { return (K.meta.periodos || []).find(function (x) { return x.clave === K.per; }) || {}; }
  function sel() {
    var M = K.meta;
    return '<div class="mccf-card"><div class="mcoc-form"><div><label>Proveedor en consignación</label><select class="mcoc-in" id="cn-prov"><option value="">Elige…</option>' + M.proveedores.map(function (p) { return '<option value="' + e(p.id) + '"' + (p.id === K.prov ? " selected" : "") + ">" + e(p.nombre) + " (" + e(p.familia) + "-)</option>"; }).join("") + "</select></div>" +
      '<div><label>Periodo</label><select class="mcoc-in" id="cn-per">' + M.periodos.map(function (p) { return '<option value="' + e(p.clave) + '"' + (p.clave === K.per ? " selected" : "") + ">" + e(p.label) + (p.actual ? " (en curso)" : p.defecto ? " (anterior)" : "") + "</option>"; }).join("") + "</select></div></div></div>";
  }
  /** TK44: detalle del consumo interno del periodo (cada envase abierto de consignación), a costo. */
  function consumosHtml(c) {
    var L = c.consumos || []; if (!L.length) return "";
    var tot = L.reduce(function (a, x) { return a + Number(x.cantidad || 0) * Number(x.costo || 0); }, 0);
    return '<details style="margin-top:8px"><summary class="mccf-sub" style="cursor:pointer;font-weight:700">🤝 Consumo interno del periodo: ' + L.length + " registro" + (L.length === 1 ? "" : "s") + " · " + $m(tot) + " a costo (sin comisión)</summary>" +
      '<div class="sheet-scroll"><table class="mcoc-t"><thead><tr><th>Fecha</th><th>Producto</th><th>Origen</th><th>Quién</th><th class="num">Cant.</th><th class="num">Costo</th></tr></thead><tbody>' +
      L.map(function (x) { return "<tr><td>" + e(f(String(x.fecha).slice(0, 10))) + "</td><td>" + e(x.producto) + "</td><td>" + e(x.origen) + (x.detalle ? '<div class="mccf-sub">' + e(x.detalle) + "</div>" : "") + "</td><td>" + e(x.por) + '</td><td class="num">' + e(x.cantidad) + '</td><td class="num">' + $m(x.costo) + "</td></tr>"; }).join("") +
      "</tbody></table></div></details>";
  }
  /** TK-OC1630: restocks anteriores que todavía no llegan (siguen abiertos en 📥 Recepciones). */
  function pendHtml(c) {
    var P = c.pendientes || []; if (!P.length) return "";
    return '<div style="margin-top:10px"><b class="mccf-sub" style="color:#9a6a00">⏳ Pendiente de pedidos anteriores (no recibido)</b><div class="sheet-scroll"><table class="mcoc-t"><thead><tr><th>Pedido</th><th>SKU</th><th>Producto</th><th class="num">Pedido</th><th class="num">Recibido</th><th class="num">Pendiente</th></tr></thead><tbody>' +
      P.map(function (x) { return "<tr><td>" + e(x.rst) + '<div class="mccf-sub">' + e(f(x.fecha)) + "</div></td><td>" + e(x.sku) + "</td><td>" + e(x.nombre) + '</td><td class="num">' + e(x.pedido) + '</td><td class="num">' + e(x.recibido) + '</td><td class="num"><b>' + e(x.pendiente) + "</b></td></tr>"; }).join("") +
      '</tbody></table></div><p class="mcoc-sub">Va en la página 2 del PDF como pendiente; no se suma al pedido nuevo.</p></div>';
  }
  function descDe(c) {
    var rows = c.descuentos || [];
    var vig = rows.find(function (d) { return c.desde >= d.desde && c.hasta <= d.hasta; });
    return vig || rows[0] || null;
  }
  function descHtml(c) {
    var d = descDe(c) || {};
    var vig = d.desde && c.desde >= d.desde && c.hasta <= d.hasta;
    return '<div class="mccf-card"><div class="mcoc-top"><div><b>Descuento del proveedor</b><div class="mccf-sub">' + (vig ? e(d.etiqueta || (d.porcentaje + "% descuento")) + " en este periodo (" + e(f(d.desde)) + " → " + e(f(d.hasta)) + "). Después de esa fecha el precio vuelve al normal solo." : "Sin descuento en este periodo. Si guardas uno, aplica solo a las quincenas que caen entre las fechas.") + '</div></div></div>' +
      '<div class="mcoc-form" style="margin-top:8px"><div><label>%</label><input class="mcoc-in" id="cn-desc-pct" type="text" inputmode="decimal" value="' + e(d.porcentaje != null ? d.porcentaje : "") + '" style="max-width:80px"></div>' +
      '<div><label>Desde</label><input class="mcoc-in" id="cn-desc-desde" type="date" value="' + e(d.desde || "") + '"></div>' +
      '<div><label>Hasta</label><input class="mcoc-in" id="cn-desc-hasta" type="date" value="' + e(d.hasta || "") + '"></div></div>' +
      '<input type="hidden" id="cn-desc-id" value="' + e(d.id || "") + '"><div class="mcoc-acts"><button class="btn ghost small" type="button" id="cn-desc-save">Guardar descuento</button></div></div>';
  }
  function precioCelda(it) {
    var src = it.precioFuente === "manual" ? "editado" : it.ocNumero ? e(it.ocNumero) : (it.precioFuente === "costo" ? "costo ficha" : "");
    var normal = it.precioNormal != null ? it.precioNormal : it.compra;
    if (!(Number(it.descuentoPct) > 0)) {
      return '<input class="mcoc-in q" data-pc="' + e(it.sku) + '" data-orig="' + e(it.compra) + '" type="text" inputmode="decimal" value="' + e(it.compra) + '" style="max-width:88px;text-align:right">' + (src ? '<div class="mccf-sub">' + src + "</div>" : "");
    }
    return '<div><s>' + $m(normal) + "</s></div>" +
      '<div>' + e(it.descuentoEtiqueta || (it.descuentoPct + "% descuento")) + "</div>" +
      '<div><b>' + $m(it.compra) + '</b></div><div class="mccf-sub">valor unitario</div>' +
      '<input class="mcoc-in q" data-pc="' + e(it.sku) + '" data-orig="' + e(normal) + '" type="text" inputmode="decimal" value="' + e(normal) + '" title="Precio normal, sin el descuento" style="max-width:88px;text-align:right">' +
      (src ? '<div class="mccf-sub">precio normal' + (src ? " · " + src : "") + "</div>" : '<div class="mccf-sub">precio normal</div>');
  }
  function calcHtml() {
    var c = K.c; if (!c) return K.prov ? '<p class="mccf-sub">Calculando…</p>' : '<p class="note">Elige el proveedor y el periodo.</p>';
    var fact = c.fact || [];
    var hayDesc = fact.some(function (it) { return Number(it.descuentoPct) > 0; });
    var tf = fact.map(function (it) {
      // DEV-88 / DEV-102: rojo = se cobraría más que recibido − ya cobrado, o faltan unidades Migo del producto en el periodo (±3 días).
      var ct = it.control || null, rojo = !!(ct && ct.rojo), aviso = ct && !ct.rojo && ct.historialOk === false;
      var marca = ct && (rojo || aviso) ? '<div class="mccf-sub" style="color:' + (rojo ? "#c0392b" : "#9a6a00") + ';font-weight:700">' + (ct.bloquea ? "⛔ " : rojo ? "🔴 " : "⚠️ ") + e(ct.motivo) + "</div>" : "";
      var migoTxt = ct && ct.migo != null ? '<div class="mccf-sub">Migo: ' + e(ct.migo) + " unidad(es)" + (ct.facturasMigo && ct.facturasMigo.length ? " (" + e(ct.facturasMigo.join(", ")) + ")" : "") + "</div>" : "";
      return "<tr" + (rojo ? ' style="background:#fdecea"' : "") + "><td>" + e(it.sku) + "</td><td>" + e(it.nombre) + marca + '</td><td class="num"' + (rojo ? ' style="color:#c0392b;font-weight:700"' : "") + ">" + e(it.vendido) + migoTxt + '</td><td class="num">' + e(it.consumido || 0) + '</td><td class="num">' + precioCelda(it) + '</td><td class="num">' + $m(it.subtotal) + "</td></tr>";
    }).join("") || '<tr><td colspan="6" class="mccf-sub">Sin ventas de productos en consignación en este periodo</td></tr>';
    var stk = {}; (c.stock || []).forEach(function (s) { stk[s.producto_id] = s; });
    var rq = c.restock && c.restock.lineas ? c.restock.lineas.reduce(function (a, l) { a[l.producto_id] = l.cantidad; return a; }, {}) : null;
    var filasR = (c.items || []).filter(function (it) { return it.producto_id; }).map(function (it) {
      var v = K.rq[it.producto_id] != null ? K.rq[it.producto_id] : rq ? (rq[it.producto_id] || "") : (it.sugerido || "");
      var s = stk[it.producto_id] || {};
      var en = s.enSunsu != null ? s.enSunsu : (s.consignacion != null ? Number(s.consignacion) + Number(s.venta || 0) : it.stock);
      var det = [];
      if (s.consignacion > 0 && s.venta > 0) det.push(e(s.consignacion) + " en bodega · " + e(s.venta) + " en Venta");
      else if (s.consignacion === 0 && s.venta > 0) det.push("en Venta (sistema viejo)");
      if (s.fuera > 0) det.push("+" + e(s.fuera) + " cabina/casa");
      return "<tr><td>" + e(it.sku) + "</td><td>" + e(it.nombre) + '</td><td class="num">' + e(en) + (det.length ? '<div class="mccf-sub">' + det.join(" · ") + "</div>" : "") + '</td><td class="num">' + e(Number(it.vendido || 0) + Number(it.consumido || 0)) + '</td><td class="num">' + e(it.sugerido || 0) + '</td><td class="num"><input class="mcoc-in q" data-rq="' + e(it.producto_id) + '" type="text" inputmode="decimal" value="' + e(v) + '"></td></tr>';
    }).join("");
    var restAb = !c.restock || c.restock.estado === "abierta";
    return descHtml(c) + '<div class="mccf-card"><div class="mcoc-top"><div><b>1 · Vendido en consignación</b><div class="mccf-sub">' + e(c.proveedor.nombre) + " · " + e(c.label) + " (" + e(f(c.desde)) + " → " + e(f(c.hasta)) + ")" + (hayDesc && c.descuento ? " · " + e(c.descuento.etiqueta || (c.descuento.porcentaje + "% descuento")) : "") + '</div></div><div class="mcoc-pills">' + (c.oc ? '<a class="btn ghost small" href="#/m/compras/oc/' + encodeURIComponent(c.oc.id) + '">' + e(c.oc.numero) + " →</a>" : "") + "</div></div>" +
      '<div class="sheet-scroll" style="margin-top:8px"><table class="mcoc-t"><thead><tr><th>SKU</th><th>Producto</th><th class="num">Vendido</th><th class="num" title="📦 Abrir producto o pasado a cabina: se paga a costo como vendido">Consumo interno</th><th class="num">' + (hayDesc ? "Precio" : "Precio compra") + '</th><th class="num">' + (hayDesc ? "Valor" : "Subtotal") + '</th></tr></thead><tbody>' + tf + "</tbody></table></div>" + consumosHtml(c) +
      '<div class="mcoc-foot"><dl class="mcoc-tot"><dt>Subtotal</dt><dd>' + $m(c.totales.subtotal) + "</dd><dt>IVA</dt><dd>" + $m(c.totales.iva) + '</dd><dt class="big">Total</dt><dd class="big">' + $m(c.totales.total) + "</dd></dl></div>" +
      (c.control && c.control.error ? '<p class="err" style="margin-top:8px">⛔ ' + e(c.control.error) + ". Revisa los tickets de esas líneas antes de crear la OC.</p>" : "") + (c.control && c.control.rojas && !c.control.error ? '<p class="mccf-sub" style="color:#c0392b;margin-top:8px">🔴 ' + e(c.control.rojas) + " línea(s) en rojo: revisa contra Migo antes de pagar.</p>" : "") +
      '<div class="mcoc-acts">' + (c.oc ? '<span class="mccf-sub">OC del periodo: ' + e(c.oc.numero) + "</span>" : c.ocLegacy ? '<span class="mccf-sub">Ya enviada: ' + e(c.ocLegacy.numero) + (c.ocLegacy.fecha ? " · " + e(c.ocLegacy.fecha) : "") + " · " + $m(c.ocLegacy.total) + "</span>" : '<button class="btn small" type="button" id="cn-oc"' + (fact.length && !(c.control && c.control.error) ? "" : " disabled") + ">Crear OC de consignación</button>") + ' <button class="btn ghost small" type="button" id="cn-psave">Guardar precios de consignación</button></div></div>' +
      '<div class="mccf-card"><div class="mcoc-top"><div><b>2 · Pedido de restock</b><div class="mccf-sub">Pon cuánto pedir de cada producto. ' + (c.restock ? e(c.restock.numero) + " · " + e(c.restock.estado) : "Sin guardar") + "</div></div></div>" +
      '<div class="sheet-scroll" style="margin-top:8px"><table class="mcoc-t"><thead><tr><th>SKU</th><th>Producto</th><th class="num">En consignación</th><th class="num">Vendido</th><th class="num">Sugerido</th><th class="num">Restock</th></tr></thead><tbody>' + filasR + "</tbody></table></div>" +
      '<p class="err" id="cn-err"></p><div class="mcoc-acts">' + (c.restock && restAb ? '<button class="btn ghost small mcoc-cancel" type="button" id="cn-ranular">Anular pedido</button>' : "") + (restAb ? '<button class="btn small" type="button" id="cn-rsave">' + (c.restock ? "Actualizar pedido" : "Guardar pedido de restock") + "</button>" : "") + "</div>" +
      pendHtml(c) +
      '<p class="mcoc-sub" style="margin-top:6px">El pedido aparece en 📥 Recepciones; lo que se recibe entra a la bodega Consignación.</p></div>' +
      '<div class="mccf-card"><div class="mcoc-top"><div><b>3 · Stock en Sunsu (consignación)</b>' + (c.stockNota ? '<div class="mccf-sub" style="color:#9a6a00">⚠️ ' + e(c.stockNota) + "</div>" : "") + '</div><div class="mcoc-pills"><button class="btn small" type="button" id="cn-pdf">📄 PDF (3 páginas)</button></div></div>' +
      '<div class="sheet-scroll" style="margin-top:8px"><table class="mcoc-t"><thead><tr><th>SKU</th><th>Producto</th><th class="num">En Sunsu</th><th class="num" title="Bodega Consignación (kardex nuevo)">Bodega</th><th class="num" title="Stock de Venta del sistema viejo, todavía no pasado a la bodega Consignación">Venta</th><th class="num">Cabinas</th><th class="num">Casa</th></tr></thead><tbody>' +
      ((c.stock || []).map(function (s) { return "<tr><td>" + e(s.sku) + "</td><td>" + e(s.nombre) + '</td><td class="num"><b>' + e(s.enSunsu != null ? s.enSunsu : Number(s.consignacion || 0) + Number(s.venta || 0)) + '</b></td><td class="num mccf-sub">' + e(s.consignacion) + '</td><td class="num mccf-sub">' + e(s.venta) + '</td><td class="num mccf-sub">' + e(s.cabina) + '</td><td class="num mccf-sub">' + e(s.casa) + "</td></tr>"; }).join("") || '<tr><td colspan="7" class="mccf-sub">Sin productos</td></tr>') + "</tbody></table></div></div>" +
      conteoHtml() +
      (c.historial && c.historial.length ? '<div class="mccf-card"><b>OC de consignación anteriores</b><ul class="mcoc-log">' + c.historial.map(function (h) { return '<li><a href="#/m/compras/oc/' + encodeURIComponent(h.id) + '">' + e(h.numero) + "</a> · " + e(f(h.desde)) + " → " + e(f(h.hasta)) + " · " + $m(h.total) + "</li>"; }).join("") + "</ul></div>" : "");
  }
  // TK27: conteo inicial — pasa a la bodega Consignación lo que hoy está en Venta / Cabinas / Casa.
  var UNA_BODEGA_VENTA = true;
  function conteoHtml() {
    // DEV-74b (Emilia 07/12/2026): una sola bodega de Venta; ya no se pasa stock a una bodega «Consignación».
    if (UNA_BODEGA_VENTA) return '<div class="mccf-card"><b>4 · Bodega</b><div class="mccf-sub">Los productos de consignación están dentro de la bodega Venta junto con los propios. Consignación es solo el dueño: sirve para pagar al proveedor lo vendido. No hace falta pasar nada a otra bodega.</div></div>';
    var c = K.c, ci = K.ci;
    var head = '<div class="mccf-card" id="cn-ci"><div class="mcoc-top"><div><b>4 · Conteo inicial consignación</b><div class="mccf-sub">Pasa a la bodega Consignación el stock real de estos productos que hoy está en Venta, Cabinas o Casa. Nada se mueve solo: tú pones cuánto y queda registrado.</div></div>' +
      (ci ? "" : '<div class="mcoc-pills"><button class="btn ghost small" type="button" id="cn-ci-abrir"' + (c.bodegaConsig === false ? " disabled" : "") + ">Abrir propuesta</button></div>") + "</div>";
    if (!ci) return head + "</div>";
    var filas = (ci.items || []).map(function (s) {
      function inp(k, v) { return v > 0 ? '<input class="mcoc-in q" data-ci="' + e(s.producto_id) + '" data-de="' + k + '" type="text" inputmode="decimal" value="' + e(v) + '" style="max-width:70px">' : '<span class="mccf-sub">' + e(v) + "</span>"; }
      return "<tr><td>" + e(s.sku) + "</td><td>" + e(s.nombre) + '</td><td class="num"><b>' + e(s.consignacion) + '</b>' + (s.yaPasado ? '<div class="mccf-sub">ya pasado ' + e(s.yaPasado) + "</div>" : "") + '</td><td class="num">' + inp("VENTA", s.venta) + '</td><td class="num">' + inp("CABINA", s.cabina) + '</td><td class="num">' + inp("OFICINA", s.casa) + "</td></tr>";
    }).join("") || '<tr><td colspan="6" class="mccf-sub">Sin productos</td></tr>';
    return head + '<div class="sheet-scroll" style="margin-top:8px"><table class="mcoc-t"><thead><tr><th>SKU</th><th>Producto</th><th class="num">Ya en Consignación</th><th class="num">Pasar de Venta</th><th class="num">Pasar de Cabinas</th><th class="num">Pasar de Casa</th></tr></thead><tbody>' + filas + "</tbody></table></div>" +
      '<p class="mcoc-sub" style="margin-top:6px">La propuesta trae todo lo que hay en cada bodega; corrige o borra lo que no sea de consignación (por ejemplo lo que está abierto en cabina). Las ventas toman primero de Consignación y, si ahí no hay, de Venta.</p>' +
      '<p class="err" id="cn-ci-err"></p><div class="mcoc-acts"><button class="btn ghost small" type="button" id="cn-ci-cerrar">Cerrar</button><button class="btn small" type="button" id="cn-ci-ok">Pasar a Consignación</button></div></div>';
  }

  // DEV-90 (Emilia 12/12/2026): acta de recepción SIN orden de pago. Crea un RST que aparece en 📥 Recepciones como cualquier otro
  // (contar, confirmar, etiquetas); no crea OC ni pago. El stock sube solo cuando recepción confirma lo contado.
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  function actaPdfSpec(prov, numero, fecha, nota, lineas) {
    return { nombre: "Acta de recepción " + numero, paginas: [{ titulo: "Acta de recepción", numero: numero, subt: "Productos en consignación · sin orden de pago",
      info: [["Proveedor", prov.nombre], ["RUC", prov.ruc || ""], ["Email", prov.email || ""], ["Teléfono", prov.telefono || ""], ["Fecha", f(fecha)], ["Referencia", nota || ""]],
      tabla: { cols: [{ t: "#", w: 0.4 }, { t: "SKU", w: 1.2 }, { t: "Producto", w: 4 }, { t: "Cantidad", w: 1, al: "r" }], filas: (lineas || []).map(function (l, i) { return [i + 1, l.sku, l.nombre, l.cantidad]; }), vacio: "Sin productos" },
      notas: ["Productos entregados en modalidad de consignación. Esta acta no genera orden de compra ni pago: solo registra lo recibido en bodega."],
      firmas: [{ label: "Entrega" }, { label: "Recibe (Sunsu)" }] }] };
  }
  function actaHtml() {
    var a = K.ac; if (!a) return '<div class="mccf-card"><div class="mcoc-top"><div><b>📥 Acta de recepción sin orden de pago</b><div class="mccf-sub">Para registrar productos que llegaron y que no van en una orden de pago de consignación (por ejemplo, un pedido anterior que llegó tarde).</div></div><div class="mcoc-pills"><button class="btn small" type="button" id="cn-acta-abrir">Nueva acta de recepción (sin orden de pago)</button></div></div></div>';
    var M = K.meta, F = a.form;
    var h = '<div class="mccf-card" id="cn-acta-box"><div class="mcoc-top"><div><b>📥 Nueva acta de recepción (sin orden de pago)</b><div class="mccf-sub">No crea orden de compra ni pago. Aparece en 📥 Recepciones para que recepción cuente, confirme e imprima las etiquetas; el stock sube cuando recepción confirma.</div></div><div class="mcoc-pills"><button class="btn ghost small" type="button" id="cn-acta-cerrar">Cerrar</button></div></div>' +
      '<div class="mcoc-form" style="margin-top:8px"><div><label>Proveedor en consignación</label><select class="mcoc-in" id="cn-acta-prov"><option value="">Elige…</option>' + M.proveedores.map(function (p) { return '<option value="' + e(p.id) + '"' + (p.id === a.prov ? " selected" : "") + ">" + e(p.nombre) + " (" + e(p.familia) + "-)</option>"; }).join("") + "</select></div>" +
      '<div><label>Referencia / nota (opcional)</label><input class="mcoc-in" id="cn-acta-nota" type="text" maxlength="300" placeholder="Ej.: pedido de OC-079 que llegó tarde" value="' + e(a.nota || "") + '"></div></div>';
    if (a.res) {
      h += '<div class="mccf-card" style="background:#eef8f0;margin-top:10px"><b>✅ ' + e(a.res.numero) + ' creada</b><div class="mccf-sub">Ya aparece en 📥 Recepciones. Recepción debe contar y confirmar; ahí mismo imprime las etiquetas.</div>' +
        '<div class="mcoc-acts"><button class="btn small" type="button" id="cn-acta-pdf">📄 PDF / compartir</button> <a class="btn ghost small" href="#/m/recepciones">Ir a Recepciones →</a> <button class="btn ghost small" type="button" id="cn-acta-otra">Crear otra</button></div></div>';
    } else if (!a.prov) h += '<p class="mccf-sub" style="margin-top:8px">Elige el proveedor para ver sus productos.</p>';
    else if (!F) h += '<p class="mccf-sub" style="margin-top:8px"></p>';
    else {
      h += '<div style="margin-top:8px"><input class="mcoc-in" id="cn-acta-filtro" type="text" placeholder="Buscar por código (AS-002, SUNSU-AS-002) o nombre" value="' + e(a.filtro || "") + '"></div>' +
        '<div class="sheet-scroll" style="margin-top:8px;max-height:340px;overflow:auto"><table class="mcoc-t"><thead><tr><th>Código Sunsu</th><th>Producto</th><th class="num">Cantidad</th></tr></thead><tbody>' +
        (F.productos.map(function (p) { var q = a.q[p.producto_id] != null ? a.q[p.producto_id] : ""; return '<tr data-bus="' + e((p.codigoSunsu + " " + p.sku + " " + p.nombre).toLowerCase()) + '"><td>' + e(p.codigoSunsu || p.sku) + "</td><td>" + e(p.nombre) + (p.activo ? "" : ' <span class="mccf-sub">(inactivo)</span>') + '</td><td class="num"><input class="mcoc-in q" data-aq="' + e(p.producto_id) + '" type="text" inputmode="decimal" value="' + e(q) + '" style="max-width:80px;text-align:right"></td></tr>'; }).join("") || '<tr><td colspan="3" class="mccf-sub">Este proveedor no tiene productos</td></tr>') + "</tbody></table></div>" +
        '<p class="err" id="cn-acta-err"></p><div class="mcoc-acts"><button class="btn small" type="button" id="cn-acta-ok">Crear acta de recepción</button></div>';
    }
    if (F && F.actas && F.actas.length) {
      h += '<details style="margin-top:10px"' + (a.res ? "" : "") + '><summary class="mccf-sub" style="cursor:pointer;font-weight:700">Actas anteriores sin orden de pago (' + F.actas.length + ')</summary><ul class="mcoc-log">' + F.actas.map(function (x) {
        var tot = x.lineas.reduce(function (s0, l) { return s0 + Number(l.cantidad || 0); }, 0), rec = x.lineas.reduce(function (s0, l) { return s0 + Number(l.recibido || 0); }, 0);
        return "<li><b>" + e(x.numero) + "</b> · " + e(f(x.fecha)) + " · " + e(x.estado) + " · recibido " + e(rec) + " de " + e(tot) + (x.nota ? " · " + e(x.nota) : "") +
          ' <button class="btn ghost small" type="button" data-acta-pdf="' + e(x.id) + '">📄</button>' + (x.estado === "abierta" && rec === 0 ? ' <button class="btn ghost small" type="button" data-acta-anular="' + e(x.id) + '">Anular</button>' : "") + "</li>";
      }).join("") + "</ul></details>";
    }
    return h + "</div>";
  }
  async function cargarActaForm(main) {
    var a = K.ac; if (!a || !a.prov) return;
    var mine = a.prov;
    try { var r = await A("cns_acta_form", { proveedor_id: mine }); if (!K.ac || K.ac.prov !== mine) return; a.form = r; } catch (x) { a.form = { productos: [], actas: [] }; toast2(x.message || x, true); }
    pintarActa(main);
  }
  function pintarActa(main) { var box = main.querySelector("#cn-acta"); if (box) { box.innerHTML = actaHtml(); wireActa(main); } }
  function wireActa(main) {
    var a = K.ac;
    var ab = main.querySelector("#cn-acta-abrir"); if (ab) ab.onclick = function () { K.ac = { prov: K.prov || "", form: null, q: {}, nota: "", filtro: "", res: null, idem: uid() }; pintarActa(main); cargarActaForm(main); };
    if (!a) return;
    var ce = main.querySelector("#cn-acta-cerrar"); if (ce) ce.onclick = function () { K.ac = null; pintarActa(main); };
    var sp = main.querySelector("#cn-acta-prov"); if (sp) sp.onchange = function () { a.prov = sp.value; a.form = null; a.q = {}; a.res = null; pintarActa(main); cargarActaForm(main); };
    var no = main.querySelector("#cn-acta-nota"); if (no) no.oninput = function () { a.nota = no.value; };
    var fi = main.querySelector("#cn-acta-filtro"); if (fi) fi.oninput = function () {
      a.filtro = fi.value; var q = fi.value.trim().toLowerCase();
      main.querySelectorAll("#cn-acta-box tr[data-bus]").forEach(function (tr) { tr.style.display = !q || tr.getAttribute("data-bus").indexOf(q) >= 0 ? "" : "none"; });
    };
    if (fi && a.filtro) fi.oninput();
    main.querySelectorAll("[data-aq]").forEach(function (i) { i.addEventListener("input", function () { a.q[i.getAttribute("data-aq")] = i.value; }); });
    var ok = main.querySelector("#cn-acta-ok"); if (ok) ok.onclick = async function () {
      var er = main.querySelector("#cn-acta-err"), L = [];
      Object.keys(a.q).forEach(function (k) { var q = num(a.q[k]); if (q > 0) L.push({ producto_id: k, cantidad: q }); });
      if (!L.length) { er.textContent = "Pon la cantidad de al menos un producto"; return; }
      var nombre = a.form.proveedor.nombre, u = L.reduce(function (s0, x) { return s0 + x.cantidad; }, 0);
      if (!confirm("¿Crear el acta de recepción de " + nombre + " con " + u + " unidad(es) en " + L.length + " producto(s)? No crea orden de pago.")) return;
      ok.disabled = true; er.textContent = "";
      try {
        var r = await A("cns_acta_crear", { proveedor_id: a.prov, lineas: L, nota: a.nota || "", idem: a.idem });
        var det = (await A("cns_acta_form", { proveedor_id: a.prov }));
        a.form = det; a.res = { numero: r.numero, id: r.id, fecha: r.fecha || "", nota: r.nota || a.nota || "", lineas: r.lineas || [] };
        var ac = (det.actas || []).find(function (x) { return x.id === r.id; });
        if (ac) { a.res.fecha = ac.fecha; a.res.lineas = ac.lineas; }
        toast2(r.numero + " creada"); pintarActa(main);
      } catch (x) { ok.disabled = false; er.textContent = x.message || x; }
    };
    var pdf = main.querySelector("#cn-acta-pdf"); if (pdf) pdf.onclick = function () { window.MCDocPdf.ver(a.res.numero, actaPdfSpec(a.form.proveedor, a.res.numero, a.res.fecha, a.res.nota, a.res.lineas)); };
    var ot = main.querySelector("#cn-acta-otra"); if (ot) ot.onclick = function () { a.res = null; a.q = {}; a.nota = ""; a.filtro = ""; a.idem = uid(); pintarActa(main); };
    main.querySelectorAll("[data-acta-pdf]").forEach(function (b) { b.onclick = function () {
      var x = (a.form.actas || []).find(function (z) { return z.id === b.getAttribute("data-acta-pdf"); }); if (!x) return;
      window.MCDocPdf.ver(x.numero, actaPdfSpec(a.form.proveedor, x.numero, x.fecha, x.nota, x.lineas));
    }; });
    main.querySelectorAll("[data-acta-anular]").forEach(function (b) { b.onclick = async function () {
      var x = (a.form.actas || []).find(function (z) { return z.id === b.getAttribute("data-acta-anular"); }); if (!x || !confirm("¿Anular " + x.numero + "?")) return;
      try { await A("cns_restock_anular", { id: x.id }); toast2(x.numero + " anulada"); a.form = await A("cns_acta_form", { proveedor_id: a.prov }); pintarActa(main); } catch (e2) { toast2(e2.message || e2, true); }
    }; });
  }
  function html() { return sel() + '<div id="cn-acta">' + actaHtml() + "</div>" + '<div id="cn-res">' + calcHtml() + "</div>"; }
  function repintar(main) { var box = main.querySelector("#cn-res"); if (box) { box.innerHTML = calcHtml(); wireRes(main); } }
  async function calcular(main) {
    K.c = null; K.rq = {}; K.ci = null; var box = main.querySelector("#cn-res"); if (box) box.innerHTML = calcHtml();
    if (!K.prov) return;
    var p = per();
    try { K.c = await A("cns_calc", { proveedor_id: K.prov, anio: p.anio, mes: p.mes, quincena: p.quincena }); } catch (x) { if (box) box.innerHTML = '<p class="err">' + e(x.message || x) + "</p>"; return; }
    if (box) { box.innerHTML = calcHtml(); wireRes(main); }
  }
  function lineasRestock(main) {
    var L = [];
    main.querySelectorAll("[data-rq]").forEach(function (i) { var q = num(i.value); if (q > 0) L.push({ producto_id: i.getAttribute("data-rq"), cantidad: q }); });
    return L;
  }
  function pdfSpec(c, oc, lineasR) {
    var P = c.proveedor;
    var info = [["Proveedor", P.nombre], ["RUC", P.ruc || ""], ["Email", P.email || ""], ["Teléfono", P.telefono || ""], ["Periodo", c.label], ["Del", f(c.desde) + " al " + f(c.hasta)]];
    var nombres = {}; (c.items || []).forEach(function (it) { nombres[it.producto_id] = it; });
    var hayDesc = (c.fact || []).some(function (it) { return Number(it.descuentoPct) > 0 && it.precioNormal != null; });
    var p1 = oc ? window.MCCompras._specOc(oc).paginas[0] : {
      titulo: "Orden de compra", numero: "(sin crear)", info: info,
      tabla: hayDesc
        ? { cols: [{ t: "#", w: 0.35 }, { t: "SKU", w: 0.9 }, { t: "Producto", w: 2.4 }, { t: "Cant.", w: 0.65, al: "r" }, { t: "Precio", w: 0.95, al: "r" }, { t: "Descuento", w: 1.15 }, { t: "Valor unitario", w: 1.15, al: "r" }, { t: "Valor", w: 0.95, al: "r" }],
          filas: (c.fact || []).map(function (it, i) { return [i + 1, it.sku, it.nombre, Number(it.vendido || 0) + Number(it.consumido || 0), { v: $m(it.precioNormal), strike: true }, it.descuentoEtiqueta || (it.descuentoPct + "% descuento"), $m(it.compra), $m(it.subtotal)]; }) }
        : { cols: [{ t: "#", w: 0.4 }, { t: "SKU", w: 1.1 }, { t: "Producto", w: 3.4 }, { t: "Cant.", w: 0.8, al: "r" }, { t: "Precio", w: 1, al: "r" }, { t: "Subtotal", w: 1.1, al: "r" }], filas: (c.fact || []).map(function (it, i) { return [i + 1, it.sku, it.nombre, Number(it.vendido || 0) + Number(it.consumido || 0), $m(it.compra), $m(it.subtotal)]; }) },
      totales: [["Subtotal", c.totales.subtotal], ["IVA", c.totales.iva], ["Total", c.totales.total, true]],
    };
    p1.aviso = "Vendido en consignación — periodo " + c.label + " (" + f(c.desde) + " al " + f(c.hasta) + "). Factúrese lo vendido en el periodo.";
    var p2 = { titulo: "Pedido de restock", numero: (c.restock && c.restock.numero) || "(sin guardar)", subt: "Consignación · " + c.label, info: info,
      tabla: { cols: [{ t: "#", w: 0.4 }, { t: "SKU", w: 1.2 }, { t: "Producto", w: 4 }, { t: "Cantidad", w: 1, al: "r" }], filas: lineasR.map(function (l, i) { var it = nombres[l.producto_id] || {}; return [i + 1, it.sku || l.sku || "", it.nombre || l.nombre || "", l.cantidad]; })
        .concat((c.pendientes || []).map(function (x, j) { return [lineasR.length + j + 1, x.sku, x.nombre + " — PENDIENTE " + x.rst + " (" + f(x.fecha) + ")", x.pendiente]; })), vacio: "Sin productos para reponer" },
      notas: ["Productos entregados en modalidad de consignación."].concat((c.pendientes || []).length ? ["Las líneas «PENDIENTE» son de pedidos anteriores que todavía no se han recibido en Sunsu; no se suman a este pedido."] : []) };
    var p3 = { titulo: "Stock en Sunsu", numero: "al " + f(new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10)), subt: P.nombre, info: [["Proveedor", P.nombre], ["Periodo", c.label], ["Bodega", "Consignación + Venta"]],
      tabla: { cols: [{ t: "SKU", w: 1.2 }, { t: "Producto", w: 4 }, { t: "Unidades", w: 1, al: "r" }], filas: (c.stock || []).filter(function (s) { var n = Number(s.enSunsu != null ? s.enSunsu : Number(s.consignacion || 0) + Number(s.venta || 0)); return n !== 0; }).map(function (s) { return [s.sku, s.nombre, s.enSunsu != null ? s.enSunsu : Number(s.consignacion || 0) + Number(s.venta || 0)]; }), vacio: "Sin stock de consignación en Sunsu" } };
    return { nombre: "Consignación " + P.nombre + " " + c.label, paginas: [p1, p2, p3] };
  }
  function wireRes(main) {
    var c = K.c; if (!c) return;
    main.querySelectorAll("[data-rq]").forEach(function (i) { i.addEventListener("input", function () { K.rq[i.getAttribute("data-rq")] = i.value; }); });
    main.querySelectorAll("[data-pc]").forEach(function (i) { i.addEventListener("input", function () { i.setAttribute("data-dirty", "1"); }); });
    var err = main.querySelector("#cn-err");
    var bo = main.querySelector("#cn-oc"); if (bo) bo.onclick = async function () {
      var p = per(); if (!confirm("¿Crear la OC de consignación de " + c.label + " por " + $m(c.totales.total) + "?")) return; bo.disabled = true;
      try { var r = await A("cns_crear_oc", { proveedor_id: K.prov, anio: p.anio, mes: p.mes, quincena: p.quincena }); toast2(r.numero + " creada"); await calcular(main); } catch (x) { bo.disabled = false; toast2(x.message || x, true); }
    };
    var bd = main.querySelector("#cn-desc-save"); if (bd) bd.onclick = async function () {
      var pct = num(main.querySelector("#cn-desc-pct").value), desde = main.querySelector("#cn-desc-desde").value, hasta = main.querySelector("#cn-desc-hasta").value;
      if (!(pct > 0)) { toast2("Escribe el porcentaje de descuento", true); return; }
      bd.disabled = true;
      try {
        await A("cns_descuento_guardar", { proveedor_id: K.prov, id: main.querySelector("#cn-desc-id").value, porcentaje: pct, desde: desde, hasta: hasta });
        toast2("Descuento guardado"); await calcular(main);
      } catch (x) { bd.disabled = false; toast2(x.message || x, true); }
    };
    var bps = main.querySelector("#cn-psave"); if (bps) bps.onclick = async function () {
      var L = [];
      main.querySelectorAll("[data-pc]").forEach(function (i) {
        if (i.getAttribute("data-dirty") !== "1") return;
        var q = num(i.value);
        if (q > 0) L.push({ sku: i.getAttribute("data-pc"), precio: q });
      });
      if (!L.length) { toast2("Cambia al menos un precio para guardarlo", true); return; }
      bps.disabled = true;
      try { var r = await A("cns_precios_guardar", { proveedor_id: K.prov, precios: L }); toast2("Precios guardados (" + r.n + ")"); await calcular(main); } catch (x) { bps.disabled = false; toast2(x.message || x, true); }
    };
    var bs = main.querySelector("#cn-rsave"); if (bs) bs.onclick = async function () {
      bs.disabled = true;
      try { var r = await A("cns_restock_guardar", { id: c.restock ? c.restock.id : "", proveedor_id: K.prov, desde: c.desde, hasta: c.hasta, lineas: lineasRestock(main) }); toast2("Pedido " + r.numero + " guardado"); await calcular(main); } catch (x) { bs.disabled = false; err.textContent = x.message || x; }
    };
    var ba = main.querySelector("#cn-ranular"); if (ba) ba.onclick = async function () { if (!confirm("¿Anular " + c.restock.numero + "?")) return; try { await A("cns_restock_anular", { id: c.restock.id }); toast2("Pedido anulado"); await calcular(main); } catch (x) { err.textContent = x.message || x; } };
    var ca = main.querySelector("#cn-ci-abrir"); if (ca) ca.onclick = async function () {
      ca.disabled = true;
      try { K.ci = await A("cns_conteo_inicial", { proveedor_id: K.prov }); repintar(main); var box = main.querySelector("#cn-ci"); if (box && box.scrollIntoView) box.scrollIntoView({ block: "start" }); } catch (x) { ca.disabled = false; toast2(x.message || x, true); }
    };
    var cc = main.querySelector("#cn-ci-cerrar"); if (cc) cc.onclick = function () { K.ci = null; repintar(main); };
    var co = main.querySelector("#cn-ci-ok"); if (co) co.onclick = async function () {
      var I = [];
      main.querySelectorAll("[data-ci]").forEach(function (i) { var q = num(i.value); if (q > 0) I.push({ producto_id: i.getAttribute("data-ci"), desde: i.getAttribute("data-de"), cantidad: q }); });
      var ce = main.querySelector("#cn-ci-err");
      if (!I.length) { ce.textContent = "Pon cuánto pasar de al menos un producto"; return; }
      var u = I.reduce(function (a, x) { return a + x.cantidad; }, 0);
      if (!confirm("¿Pasar " + u + " unidad(es) de " + I.length + " línea(s) a la bodega Consignación? Queda registrado.")) return;
      co.disabled = true;
      try { var r = await A("cns_conteo_transferir", { proveedor_id: K.prov, items: I }); toast2("Conteo inicial " + r.numero + " registrado"); K.ci = null; await calcular(main); } catch (x) { co.disabled = false; ce.textContent = x.message || x; }
    };
    var bp = main.querySelector("#cn-pdf"); if (bp) bp.onclick = async function () {
      try {
        var oc = c.oc ? (await A("cmpb_get", { id: c.oc.id })).oc : null;
        if (oc) { oc.desde = c.desde; oc.hasta = c.hasta; oc.periodo = c.label; }
        var LR = lineasRestock(main);
        window.MCDocPdf.ver("Consignación " + c.label, pdfSpec(c, oc, LR));
      } catch (x) { toast2(x.message || x, true); }
    };
  }
  async function render() {
    try {
      if (!K.meta) K.meta = await A("cns_meta");
      if (!K.per) { var d = K.meta.periodos.find(function (p) { return p.defecto; }); K.per = d ? d.clave : ""; }
      return html();
    } catch (x) { return '<p class="err">' + e(x.message || x) + "</p>"; }
  }
  function wire(main) {
    var sp = main.querySelector("#cn-prov"), pp = main.querySelector("#cn-per");
    if (sp) sp.onchange = function () { K.prov = sp.value; calcular(main); };
    if (pp) pp.onchange = function () { K.per = pp.value; calcular(main); };
    wireActa(main);
    if (K.prov) calcular(main);
  }
  window.MCConsignacion = { render: render, wire: wire, _k: K, _spec: pdfSpec };
})();
