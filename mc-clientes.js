// Clientes de la beta estilo MineCore (Emilia 17/11): lista larga con código, búsqueda y filtros (sin papelera en
// las filas) y ficha con registro único, resumen y pestañas. Admin edita/elimina; los demás piden el cambio.
(function () {
  var K = { L: null, q: "", f: { cosm: "", sector: "", paq: false, gift: false, visita: "" }, sort: "nombre", dir: 1, max: 300, tab: "historial", d: null, edit: false };
  function e(v) { return typeof esc === "function" ? esc(v) : String(v == null ? "" : v); }
  function msgErr(v, fallback) {
    var raw = v && typeof v === "object" ? (v.error || v.message || "") : (v || "");
    raw = raw || fallback || "No se pudo cargar";
    if (typeof window.sunsuMsgError === "function") return window.sunsuMsgError(raw);
    if (/<!doctype|<html[\s>]/i.test(String(raw)) || /\b(502|503|504|52\d)\b/.test(String(raw))) return "El servidor de datos no responde en este momento. Inténtalo de nuevo.";
    return String(raw);
  }
  function htmlErr(d, extra) {
    if (typeof window.sunsuErrorHtml === "function") return window.sunsuErrorHtml(d || { error: "No se pudo cargar" }) + (extra || "");
    return '<p class="err">' + e(msgErr(d)) + "</p>" + (extra || "");
  }
  function $m(v) { return "$" + (Math.round((Number(v) || 0) * 100) / 100).toFixed(2); }
  function f(v) { return v ? String(v).slice(0, 10).split("-").reverse().join("/") : "—"; }
  function fCorta(v) { var p = String(v || "").slice(0, 10).split("-"); return p.length === 3 && p[0] ? p[2] + "/" + p[1] + "/" + p[0].slice(2) : f(v); }
  function nFiltros() { var F = K.f, n = 0; if (F.cosm) n++; if (F.sector) n++; if (F.visita) n++; if (F.paq) n++; if (F.gift) n++; return n; }
  function filtrosOn() { return nFiltros() > 0; }
  function toast2(m, mal) { if (typeof toast === "function") { try { toast(m, mal ? "#B86B6B" : undefined); return; } catch (x) {} } alert(m); }
  function norm(v) { return String(v || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim(); }
  function css() {
    if (window.MCConteo && window.MCConteo._css) window.MCConteo._css();
    var s = document.getElementById("mccl-css");
    if (!s) { s = document.createElement("style"); s.id = "mccl-css"; document.head.appendChild(s); }
    s.textContent = [
      ".mccl-t tr[data-k]{cursor:pointer}.mccl-t tr[data-k]:hover td{background:var(--cream)}.mccl-cod{font-family:ui-monospace,monospace;font-size:.74rem;color:var(--navy)}",
      ".mccl-h{display:flex;gap:12px;justify-content:space-between;align-items:flex-start;flex-wrap:wrap}.mccl-h h2{margin:0;font-size:1.3rem}.mccl-meta{color:var(--gray);font-size:.8rem;margin-top:3px}",
      ".mccl-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px;margin:12px 0}.mccl-kpi{background:var(--white,#fff);border:1px solid var(--cream-d);border-radius:12px;padding:10px 12px}.mccl-kpi b{display:block;font-size:1.15rem;color:var(--navy-d)}.mccl-kpi span{font-size:.7rem;color:var(--gray);text-transform:uppercase}",
      ".mccl-reg{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:6px 18px;font-size:.84rem}.mccl-reg div b{color:var(--navy-d);font-weight:700}.mccl-reg input{width:100%;box-sizing:border-box;padding:6px 8px;border:1.5px solid var(--cream-d);border-radius:8px;font:inherit;font-size:.82rem}",
      ".mccl-tabs{display:flex;gap:4px;border-bottom:1.5px solid var(--cream-d);margin:14px 0 10px;flex-wrap:wrap}.mccl-tabs button{border:none;background:none;padding:8px 14px;font:inherit;font-size:.84rem;font-weight:700;color:var(--gray);cursor:pointer;border-bottom:3px solid transparent;margin-bottom:-1.5px}.mccl-tabs button.on{color:var(--navy-d);border-bottom-color:var(--navy)}",
      ".mccl-acts{display:flex;gap:8px;flex-wrap:wrap}.mccl-del{color:#b2452a!important;border-color:#e4b4a8!important}.mccl-pend{font-size:.66rem;background:#e3f0e6;color:#226b38;border-radius:6px;padding:1px 6px;margin-left:4px}",
      ".mccl-hx td{background:var(--cream)!important;cursor:default}.mccl-hx ul{margin:4px 0 6px 18px;padding:0;font-size:.82rem}.mccl-car{display:inline-block;width:12px;color:var(--gray);transition:transform .15s}tr.open .mccl-car{transform:rotate(90deg)}",
      ".mccl-ph{display:flex;gap:6px;flex-wrap:wrap;margin:6px 0}.mccl-ph img{width:72px;height:72px;object-fit:cover;border-radius:8px;cursor:zoom-in;border:1px solid var(--cream-d)}",
      ".mccl-reg .mccl-v{cursor:text;border-radius:5px;padding:1px 4px;display:inline-block;min-width:30px}.mccl-reg .mccl-v:hover{background:var(--cream);outline:1px dashed var(--cream-d)}.mccl-reg .mccl-v.mod{background:#fff3d6}.mccl-reg .ro{color:var(--gray)}",
      ".mcpv-b.pdf{flex-direction:column;align-items:stretch;justify-content:flex-start}.mcpv-acc{display:flex;gap:8px;justify-content:flex-end;padding:8px 12px;background:#fff;border-bottom:1px solid var(--cream-d)}.mcpv-b.pdf iframe{flex:1;min-height:0}.mcpv-h .mctk-x{background:none;border:0;font-size:1.5rem;line-height:1;color:var(--navy);cursor:pointer;padding:0 4px}",
      ".mcpv{position:fixed;inset:0;background:rgba(20,30,50,.6);display:flex;align-items:center;justify-content:center;z-index:10000}.mcpv-box{background:#fff;border-radius:12px;width:min(980px,96vw);height:min(90vh,900px);display:flex;flex-direction:column;overflow:hidden}.mcpv-h{display:flex;justify-content:space-between;align-items:center;padding:8px 12px;border-bottom:1px solid var(--cream-d);font-size:.86rem;font-weight:700}.mcpv-b{flex:1;display:flex;align-items:center;justify-content:center;background:#f4f4f6;overflow:auto}.mcpv-b img{max-width:100%;max-height:100%;object-fit:contain}.mcpv-b iframe{width:100%;height:100%;border:0}",
      ".mccl-ses{display:inline-block;width:14px;height:14px;border-radius:50%;border:2px solid var(--navy);margin-right:3px;vertical-align:middle}.mccl-ses.u{background:var(--navy)}",
      ".mcd-g{border:1px solid var(--cream-d);border-radius:12px;padding:10px 12px;margin:0 0 10px;background:var(--white,#fff)}.mcd-gh{display:flex;gap:8px;align-items:baseline;flex-wrap:wrap;margin-bottom:8px}.mcd-gh b{color:var(--navy-d)}.mcd-rep{display:flex;gap:8px;align-items:center;justify-content:space-between;flex-wrap:wrap;padding:6px 0;border-top:1px solid var(--cream-d)}.mcd-g>.mcd-rep:first-of-type{border-top:0}",
      ".mcd-fotos,.mcd-fold{margin:6px 0 0;border:1px solid var(--cream-d);border-radius:10px;background:#fafaf8}.mcd-fotos>summary,.mcd-fold>summary{cursor:pointer;list-style:none;padding:8px 12px;font-weight:700;font-size:.84rem;color:var(--navy-d)}.mcd-fotos>summary::-webkit-details-marker,.mcd-fold>summary::-webkit-details-marker{display:none}.mcd-fotos>summary:before,.mcd-fold>summary:before{content:'▸ ';display:inline-block;transition:transform .15s}.mcd-fotos[open]>summary:before,.mcd-fold[open]>summary:before{transform:rotate(90deg)}.mcd-fold{margin:6px 10px 8px;background:#fff}.mcd-fold .mccl-ph{padding:0 10px 10px}",
      ".mccl-filt{position:relative;flex:0 0 auto}.mccl-filt-btn{appearance:none;border:1px solid var(--cream-d,#EDE6D8);background:#fff;color:var(--navy-d,#3D5A7A);font:inherit;font-size:.72rem;font-weight:650;padding:5px 9px;border-radius:8px;cursor:pointer;opacity:.88}",
      ".mccl-filt-btn:hover,.mccl-filt-btn.on{opacity:1;border-color:var(--navy,#5B7FA6);background:var(--blue-l,#EEF3FA)}",
      ".mccl-filt-menu{display:none;position:absolute;right:0;top:calc(100% + 4px);z-index:20;min-width:220px;max-width:calc(100vw - 24px);background:#fff;border:1px solid var(--cream-d,#EDE6D8);border-radius:10px;box-shadow:0 6px 18px rgba(20,30,50,.12);padding:10px;flex-direction:column;gap:8px}",
      ".mccl-filt-menu.open{display:grid}.mccl-filt-menu select,.mccl-filt-menu label{width:100%;font-size:.8rem}",
      ".mccl-cards{display:none;flex-direction:column;gap:6px}.mccl-t.mob-table{display:table}.mcd-empty-sum{display:flex;align-items:center;gap:8px;padding:6px 10px;font-weight:650;font-size:12px;color:var(--navy-d,#2b3f5c)}",
      "@media(max-width:640px){.mccl-cards{display:flex}.mccl-t.mob-table,.mccl-sheet{display:none!important}.mccl-h h2{font-size:1.1rem}.mccl-kpis{grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;margin:8px 0}.mccl-kpi{padding:7px 8px;border-radius:10px}.mccl-kpi b{font-size:.95rem}.mccl-tabs button{padding:6px 10px;font-size:.78rem}}",
    ].join("");
  }

  // ---------- Documentos: una entrada por día / ticket; informe PDF primero; fotos del ticket en Antes / Después; zips K-Lift ocultos ----------
  function esZipOculto(d) { return !!(d && (d.zip === true || d.tipo === "zip" || /\.zip$/i.test(d.storage_path || ""))); }
  function visibleDoc(d) { return !!(d && !esZipOculto(d) && d.tipo !== "analisis"); }
  function carpetaFoto(d) {
    var n = norm(d && d.nombre);
    if (/(^|[^a-z])(despues|after|post)([^a-z]|$)/.test(n)) return "despues";
    if (/(^|[^a-z])(antes|before|pre)([^a-z]|$)/.test(n)) return "antes";
    return "fotos";
  }
  function esInforme(d) {
    if (!visibleDoc(d) || d.tipo === "foto") return false;
    if (d.sub === "skin_analisis" || d.sub === "klift") return d.tipo === "pdf";
    return d.tipo === "pdf" && /acta|informe|focus\s*skin|k-?lift/.test(norm([d.nombre, d.sub, d.tipo].join(" ")));
  }
  function minsH(h) { var m = String(h || "").match(/(\d{1,2}):(\d{2})/); return m ? (+m[1] * 60 + +m[2]) : NaN; }
  function armaGrupo(b) {
    var fotos = { antes: [], despues: [], fotos: [] }, informes = [], otros = [];
    (b.items || []).forEach(function (d) {
      if (d.tipo === "foto") fotos[carpetaFoto(d)].push(d);
      else if (esInforme(d)) informes.push(d);
      else otros.push(d);
    });
    var nFotos = fotos.antes.length + fotos.despues.length + fotos.fotos.length;
    var tipos = [];
    informes.forEach(function (d) {
      var lab = d.sub === "klift" ? "K-Lift" : d.sub === "skin_analisis" ? "Focus Skin" : /acta/i.test(d.nombre || "") ? "Acta" : "Informe";
      if (tipos.indexOf(lab) < 0) tipos.push(lab);
    });
    var titulo = [b.clave, tipos.join(" · ")].filter(Boolean).join(" · ") || (nFotos ? "Fotos del ticket" : "Documentos");
    return { fecha: b.fecha, hora: b.hora || "", clave: b.clave || "", titulo: titulo, informes: informes, otros: otros, fotos: fotos, nFotos: nFotos, ids: (b.items || []).map(function (d) { return d.docId; }).filter(Boolean) };
  }
  function agruparDocs(docs) {
    var raw = {}, i, d, k, b, dia, L, con, sin, merged = [];
    (docs || []).filter(visibleDoc).forEach(function (d) {
      var fecha = String(d.fecha || "").slice(0, 10), clave = d.clave ? String(d.clave) : "";
      k = clave ? fecha + "|" + clave : fecha;
      b = raw[k] || { fecha: fecha, clave: clave, hora: d.hora || "", items: [] };
      b.items.push(d);
      if (!b.hora && d.hora) b.hora = d.hora;
      raw[k] = b;
    });
    var porDia = {};
    Object.keys(raw).forEach(function (k) { b = raw[k]; (porDia[b.fecha] = porDia[b.fecha] || []).push(b); });
    function cerca(grupos, hora) {
      var t = minsH(hora), best = null, bestD = Infinity, u, dist;
      if (!isFinite(t)) return null;
      grupos.forEach(function (g) { u = minsH(g.hora); if (!isFinite(u)) return; dist = Math.abs(u - t); if (dist < bestD) { bestD = dist; best = g; } });
      return best;
    }
    Object.keys(porDia).forEach(function (dia) {
      L = porDia[dia]; con = L.filter(function (x) { return x.clave; }); sin = L.filter(function (x) { return !x.clave; });
      if (con.length === 1 && sin.length) { con[0].items = con[0].items.concat(sin.reduce(function (a, x) { return a.concat(x.items); }, [])); if (!con[0].hora) con[0].hora = sin[0].hora; merged.push(con[0]); }
      else if (con.length > 1 && sin.length) {
        sin.forEach(function (x) { x.items.forEach(function (d) { (cerca(con, d.hora || x.hora) || con[0]).items.push(d); }); });
        merged = merged.concat(con);
      } else merged = merged.concat(L);
    });
    return merged.map(armaGrupo).sort(function (a, b) { return (b.fecha + (b.hora || "")).localeCompare(a.fecha + (a.hora || "")); });
  }
  function agruparSinAsignarJs(items) {
    var cubos = {};
    (items || []).forEach(function (d) {
      var dia = String(d.fecha || "").slice(0, 10), nom = norm(d.archivo || d.nombre || "");
      var k = dia + "|" + nom; (cubos[k] = cubos[k] || []).push(d);
    });
    return Object.keys(cubos).map(function (k) {
      var L = cubos[k], vis = L.filter(function (d) { return !esZipOculto(d); });
      if (!vis.length) return null;
      var informes = vis.filter(esInforme), otros = vis.filter(function (d) { return !esInforme(d) && d.tipo !== "foto"; }), first = informes[0] || vis[0];
      return { fecha: first.fecha, hora: first.hora, archivo: first.archivo, confianza: first.confianza, sub: first.sub,
        titulo: (first.sub === "klift" ? "K-Lift" : "Focus Skin") + (first.archivo ? " · " + first.archivo : ""),
        informes: informes, otros: otros, fotos: { antes: [], despues: [], fotos: [] }, nFotos: 0,
        ids: L.map(function (d) { return d.docId; }).filter(Boolean), sugerencias: first.sugerencias, docId: first.docId, zip: false };
    }).filter(Boolean).sort(function (a, b) { return (String(b.fecha) + (b.hora || "")).localeCompare(String(a.fecha) + (a.hora || "")); });
  }
  function accDoc(x) {
    if (x.docId) return (x.zip ? "" : '<button class="btn ghost small" type="button" data-pvd="' + e(x.docId) + '" data-pvn="' + e(x.nombre) + '">Ver</button> ') + (K.admin || (K.d && K.d.puedeDescargar) ? '<button class="btn ghost small" type="button" data-dzip="' + e(x.docId) + '" title="Descargar">⬇️</button>' : "");
    if (x.url) return '<button class="btn ghost small" type="button" data-pv="' + e(x.url) + '" data-pvn="' + e(x.nombre) + '">Ver</button>';
    if (x.tipo === "tarjeta" && x.sheetRow) return '<button class="btn ghost small" type="button" data-pvt="' + e(x.sheetRow) + '" data-pvn="' + e(x.nombre) + '">Ver</button>';
    return "";
  }
  function carpetaHtml(titulo, fotos) {
    if (!fotos || !fotos.length) return "";
    return '<details class="mcd-fold"><summary>' + e(titulo) + " (" + fotos.length + ")</summary><div class=\"mccl-ph\">" +
      fotos.map(function (x) { return '<img data-mini="' + e(x.url) + '" src="' + e(VACIA) + '" alt="' + e(x.nombre) + '" data-pv="' + e(x.url) + '" data-pvn="' + e(x.nombre) + (x.clave && /^archivo:/.test(String(x.url || "")) ? '" data-girar-tk="' + e(x.clave) : '') + '">'; }).join("") + "</div></details>";
  }
  function fotosBlock(g) {
    var fo = g.fotos || {}, n = g.nFotos || ((fo.antes || []).length + (fo.despues || []).length + (fo.fotos || []).length);
    if (!n) return "";
    return '<details class="mcd-fotos"><summary>Fotos' + (n ? " (" + n + ")" : "") + "</summary>" +
      carpetaHtml("Antes", fo.antes) + carpetaHtml("Después", fo.despues) + carpetaHtml("Fotos", fo.fotos) + "</details>";
  }
  function grupoHtml(g) {
    var ico = { pdf: "📑", tarjeta: "📄", comprobante: "🧾", consentimiento: "✍️", foto: "🖼️" };
    var informes = (g.informes || []).map(function (x) { return '<div class="mcd-rep"><span>📑 ' + e(x.nombre) + "</span><span>" + accDoc(x) + "</span></div>"; }).join("");
    var otros = (g.otros || []).map(function (x) { return '<div class="mcd-rep"><span>' + (ico[x.tipo] || "📄") + " " + e(x.nombre) + "</span><span>" + accDoc(x) + "</span></div>"; }).join("");
    var tk = g.clave ? '<button class="btn ghost small" type="button" data-tk="' + e(g.clave) + '">Abrir ticket</button>' : "";
    return '<div class="mcd-g"><div class="mcd-gh"><b>' + e(f(g.fecha)) + (g.hora ? " " + e(g.hora) : "") + "</b>" +
      (g.titulo ? '<span class="mccf-sub"> · ' + e(g.titulo) + "</span>" : "") + tk + "</div>" + informes + otros + fotosBlock(g) + "</div>";
  }

  // ---------- lista ----------
  function filtrados() {
    var q = norm(K.q), F = K.f, hoy = Date.now();
    var rows = (K.L || []).filter(function (c) {
      if (F.cosm && c.cosmetologa !== F.cosm) return false;
      if (F.sector && c.sector !== F.sector) return false;
      if (F.paq && !(c.paquetesActivos > 0)) return false;
      if (F.gift && !(c.giftSaldo > 0)) return false;
      if (F.visita) {
        var d = c.ultima ? (hoy - new Date(c.ultima + "T12:00:00").getTime()) / 864e5 : 1e9;
        if (F.visita === "30" && d > 30) return false; if (F.visita === "90" && d > 90) return false; if (F.visita === "365" && d > 365) return false;
        if (F.visita === "180+" && !(d > 180 && d < 1e9)) return false; if (F.visita === "nunca" && c.visitas > 0) return false;
      }
      if (!q) return true;
      var blob = norm((K.admin ? [c.codigo, c.nombre, c.cedula, c.telefono, c.sector] : [c.codigo, c.nombre, c.cedula]).join(" "));
      return q.split(/\s+/).every(function (w) { return blob.indexOf(w) >= 0 || blob.replace(/\D/g, "").indexOf(w.replace(/\D/g, "") || "~") >= 0; });
    });
    var k = K.sort || "nombre", dir = K.dir || 1;
    var nombreCmp = function (a, b) { return String((a && a.nombre) || "").localeCompare(String((b && b.nombre) || ""), "es", { sensitivity: "base" }); };
    var val = function (c) { if (k === "visitas" || k === "total" || k === "paquetesActivos") return Number(c[k]) || 0; if (k === "codigo") { var m = /(\d+)$/.exec(c.codigo || ""); return m ? Number(m[1]) + (String(c.codigo).indexOf("C-B") === 0 ? 1e6 : 0) : 1e9; } return norm(c[k]); };
    return rows.slice().sort(function (a, b) {
      if (k === "nombre") return nombreCmp(a, b) * dir;
      var x = val(a), y = val(b);
      if (x < y) return -dir;
      if (x > y) return dir;
      return nombreCmp(a, b);
    });
  }
  function cols() {
    if (K.soloLectura) return [["nombre", "Clienta"], ["codigo", "Código"], ["cedula", "Identificación"]];
    var c = [["nombre", "Clienta"], ["codigo", "Código"], ["cedula", "Identificación"], ["visitas", "Visitas", 1], ["ultima", "Última visita"]];
    if (K.admin) c.push(["total", "Total gastado", 1]);
    if (K.admin && (K.L || []).some(function (x) { return "telefono" in x; })) c.push(["telefono", "Teléfono"]);
    c.push(["paquetesActivos", "Paquetes", 1]);
    if (K.admin) c.push(["sector", "Sector"]);
    c.push(["cosmetologa", "Última cosmetóloga"]);
    return c;
  }
  function cosmPill(nom) {
    if (!nom) return "";
    return window.MCColor && window.MCColor.pill ? window.MCColor.pill(nom) : e(nom);
  }
  function cardHtml(c) {
    var l2 = [];
    if (c.cedula) l2.push(e(c.cedula));
    if (K.admin && c.telefono) l2.push(e(c.telefono));
    if (!K.soloLectura) l2.push((Number(c.visitas) || 0) + " vis." + (c.ultima ? " · " + e(fCorta(c.ultima)) : ""));
    var l3 = [];
    if (!K.soloLectura && c.cosmetologa) l3.push('<span class="ss-ult">Últ.: ' + cosmPill(c.cosmetologa) + "</span>");
    if (!K.soloLectura && c.paquetesActivos > 0) l3.push('<span class="ss-pill">Paq. ' + e(c.paquetesActivos) + "</span>");
    if (K.admin && c.giftSaldo > 0) l3.push('<span class="ss-pill">GC ' + e($m(c.giftSaldo)) + "</span>");
    return '<div class="mob-card ss-card mccl-card" role="button" tabindex="0" data-k="' + e(c.key) + '">' +
      '<div class="mob-l1"><span class="mob-num">' + e(c.nombre || "Sin nombre") + (c.codigo ? ' <span class="ss-code">' + e(c.codigo) + "</span>" : "") + "</span>" +
      (K.admin ? '<span class="ss-amt">' + e($m(c.total)) + "</span>" : "") + "</div>" +
      '<div class="mob-l2 ss-meta">' + l2.join(" · ") + "</div>" +
      (l3.length ? '<div class="mob-l3">' + l3.join(" ") + "</div>" : "") + "</div>";
  }
  function cuerpo() {
    var R = filtrados(), C = cols();
    var head = "<tr>" + C.map(function (c) { return '<th' + (c[2] ? ' class="num"' : "") + '><button class="link" type="button" data-sort="' + c[0] + '">' + e(c[1]) + (K.sort === c[0] ? (K.dir > 0 ? " ▲" : " ▼") : "") + "</button></th>"; }).join("") + "</tr>";
    var body = R.slice(0, K.max).map(function (c) {
      return '<tr data-k="' + e(c.key) + '">' + C.map(function (col) {
        var k = col[0], v = c[k];
        if (k === "codigo") return '<td class="mccl-cod">' + e(v || "—") + "</td>";
        if (k === "nombre") return "<td><b>" + e(v || "Sin nombre") + "</b></td>";
        if (k === "ultima") return "<td>" + e(f(v)) + "</td>";
        if (k === "total") return '<td class="num">' + e($m(v)) + "</td>";
        if (k === "telefono") return K.admin ? "<td>" + e(v == null ? "" : v) + "</td>" : "";
        if (k === "paquetesActivos") return '<td class="num">' + (v ? '<span class="mccl-pend">' + e(v) + " activo" + (v > 1 ? "s" : "") + "</span>" : "") + "</td>";
        if (k === "cosmetologa") return "<td>" + (v ? cosmPill(v) : "") + "</td>";
        return "<td" + (col[2] ? ' class="num"' : "") + ">" + e(v == null ? "" : v) + "</td>";
      }).join("") + "</tr>";
    }).join("") || '<tr><td colspan="' + C.length + '" class="mccf-sub">' + (K.q ? "Nada coincide con la búsqueda." : "Sin clientas con esos filtros.") + "</td></tr>";
    var cards = R.slice(0, K.max).map(cardHtml).join("") || '<p class="mccf-sub">' + (K.q ? "Nada coincide con la búsqueda." : "Sin clientas con esos filtros.") + "</p>";
    return { head: head, body: body, cards: cards, n: R.length };
  }
  function htmlLista() {
    var F = K.f, o = function (v, t, sel) { return '<option value="' + e(v) + '"' + (v === sel ? " selected" : "") + ">" + e(t) + "</option>"; };
    var c = cuerpo();
    var extra = K.soloLectura ? "" : ('<select id="mccl-vis">' + o("", "Cualquier visita", F.visita) + o("30", "Vino en 30 días", F.visita) + o("90", "Vino en 90 días", F.visita) + o("365", "Vino en el año", F.visita) + o("180+", "No viene hace 6 meses", F.visita) + o("nunca", "Nunca vino", F.visita) + "</select>" +
      '<label class="ss-chk ss-span2"><input type="checkbox" id="mccl-paq"' + (F.paq ? " checked" : "") + "> Con paquete activo</label>" +
      (K.admin ? '<label class="ss-chk ss-span2"><input type="checkbox" id="mccl-gift"' + (F.gift ? " checked" : "") + "> Con gift card con saldo</label>" : "") +
      '<button class="btn ghost small ss-span2" type="button" id="mccl-limpiar">Limpiar</button>');
    var nF = K.soloLectura ? 0 : nFiltros();
    var qph = K.admin ? "Buscar por código, nombre, cédula o teléfono" : "Buscar por nombre o cédula";
    var menu = (K.admin ? '<select id="mccl-cosm">' + o("", "Todas las cosmetólogas", F.cosm) + (K.cosms || []).map(function (x) { return o(x, x, F.cosm); }).join("") + "</select>" +
      '<select id="mccl-sec">' + o("", "Todos los sectores", F.sector) + (K.secs || []).map(function (x) { return o(x, x, F.sector); }).join("") + "</select>" : "") + extra;
    var filtros = K.soloLectura ? "" : ('<div class="ss-filt mccl-filt"><button type="button" class="ss-filt-btn mccl-filt-btn' + (nF ? " on" : "") + '" id="mccl-filt-btn" aria-haspopup="true" aria-expanded="false">Filtros' + (nF ? '<span class="ss-badge" id="mccl-filt-n">' + nF + "</span>" : '<span class="ss-badge" id="mccl-filt-n" hidden></span>') + " ▾</button>" +
      '<div class="ss-filt-menu mccl-filt-menu" id="mccl-filt-menu">' + menu + "</div></div>");
    var micro = '<div class="ss-micro"><p class="mccf-sub" id="mccl-n">' + c.n + " clienta" + (c.n === 1 ? "" : "s") + (c.n > K.max ? " · mostrando " + K.max : "") + "</p>" +
      (K.soloLectura ? "" : '<button class="btn small" type="button" id="mccl-nuevo">+ Nuevo cliente</button> ') +
      (K.admin ? '<button class="btn ghost small" type="button" data-go="#/m/clientes/docs">Docs sin asignar</button> <button class="btn ghost small" type="button" data-go="#/m/clientes/duplicados">Duplicados</button>' : "") + "</div>";
    return '<div id="mccl-root"><div class="ss-bar mccf-bar"><input type="search" id="mccl-q" placeholder="' + qph + '" value="' + e(K.q) + '" autocomplete="off">' + filtros + "</div>" +
      micro +
      '<div class="mob-cards ss-cards mccl-cards" id="mccl-cards">' + c.cards + "</div>" +
      '<div class="sheet-scroll mccl-sheet"><table class="mccf-t mccl-t mob-table"><thead id="mccl-head">' + c.head + '</thead><tbody id="mccl-body">' + c.body + "</tbody></table></div>" +
      (c.n > K.max ? '<p><button class="btn ghost small" type="button" id="mccl-mas">Mostrar más</button></p>' : "") + "</div>";
  }
  async function renderLista() {
    css();
    var poner = function (d) { K.L = d.clientes || []; K.admin = !!d.admin; K.soloLectura = !!d.soloLectura; K.puedeDescargar = !!d.puedeDescargar; K.cosms = d.cosmetologas || []; K.secs = d.sectores || []; if (!K.admin) { K.f.cosm = ""; K.f.sector = ""; } K.t = Date.now(); };
    if (!K.L) {
      var d = await api("cl_list", {});
      if (!d || d.error) return htmlErr(d);
      poner(d);
    } else if (Date.now() - (K.t || 0) > 60000 && !K.cargando) {
      // Se muestra la lista que ya estaba y se actualiza por detrás (sin esperar a la base).
      K.cargando = true;
      api("cl_list", {}).then(function (d2) {
        K.cargando = false; if (!d2 || d2.error) return; poner(d2);
        var main = document.querySelector("#mccl-body") && document.querySelector("#mccl-body").closest("main, .main, #main, body");
        if (main) repintarLista(main);
      }, function () { K.cargando = false; });
    }
    return htmlLista();
  }
  function repintarLista(main) {
    var c = cuerpo();
    var head = main.querySelector("#mccl-head"), body = main.querySelector("#mccl-body"), cards = main.querySelector("#mccl-cards");
    if (window.SunsuListaPos) window.SunsuListaPos.save("clientes");
    if (head) head.innerHTML = c.head; if (body) body.innerHTML = c.body; if (cards) cards.innerHTML = c.cards;
    if (window.SunsuListaPos) window.SunsuListaPos.restore("clientes", { inplace: true });
    var nEl = main.querySelector("#mccl-n");
    if (nEl) nEl.textContent = c.n + " clienta" + (c.n === 1 ? "" : "s") + (c.n > K.max ? " · mostrando " + K.max : "");
    var m = main.querySelector("#mccl-mas"); if (m) m.hidden = c.n <= K.max;
    var nF = nFiltros(), badge = main.querySelector("#mccl-filt-n"), fb = main.querySelector("#mccl-filt-btn"), fm = main.querySelector("#mccl-filt-menu");
    if (badge) { badge.hidden = !nF; badge.textContent = nF ? String(nF) : ""; }
    if (fb) fb.classList.toggle("on", !!(nF || (fm && fm.classList.contains("open"))));
  }
  function wireLista(main) {
    var q = main.querySelector("#mccl-q"); if (!q) return;
    var tmr; q.oninput = function () { clearTimeout(tmr); tmr = setTimeout(function () { K.q = q.value; K.max = 300; repintarLista(main); }, 120); };
    var set = function (id, k, chk) { var x = main.querySelector(id); if (x) x.onchange = function () { K.f[k] = chk ? x.checked : x.value; K.max = 300; repintarLista(main); }; };
    set("#mccl-cosm", "cosm"); set("#mccl-sec", "sector"); set("#mccl-vis", "visita"); set("#mccl-paq", "paq", 1); set("#mccl-gift", "gift", 1);
    var fb = main.querySelector("#mccl-filt-btn"), fm = main.querySelector("#mccl-filt-menu");
    if (fb && fm) {
      fb.onclick = function (ev) {
        ev.preventDefault(); ev.stopPropagation();
        var open = !fm.classList.contains("open");
        fm.classList.toggle("open", open);
        fb.setAttribute("aria-expanded", open ? "true" : "false");
        fb.classList.toggle("on", open || filtrosOn());
      };
      if (!window._mcclFiltDoc) {
        window._mcclFiltDoc = true;
        document.addEventListener("click", function (ev) {
          var btn = document.querySelector("#mccl-filt-btn"), menu = document.querySelector("#mccl-filt-menu");
          if (!btn || !menu || !menu.classList.contains("open")) return;
          if (menu.contains(ev.target) || btn.contains(ev.target)) return;
          menu.classList.remove("open"); btn.setAttribute("aria-expanded", "false");
          if (!filtrosOn()) btn.classList.remove("on");
        });
      }
    }
    var limp = main.querySelector("#mccl-limpiar");
    if (limp) limp.onclick = function (ev) {
      ev.preventDefault(); ev.stopPropagation();
      K.f = { cosm: "", sector: "", paq: false, gift: false, visita: "" }; K.max = 300;
      var ids = { "#mccl-cosm": "", "#mccl-sec": "", "#mccl-vis": "", "#mccl-paq": false, "#mccl-gift": false };
      Object.keys(ids).forEach(function (id) {
        var x = main.querySelector(id); if (!x) return;
        if (x.type === "checkbox") x.checked = false; else x.value = "";
      });
      repintarLista(main);
    };
    var _el = main.querySelector("#mccl-head"); if (_el) _el.onclick = function (ev) { var b = ev.target.closest("[data-sort]"); if (!b) return; var k = b.getAttribute("data-sort"); K.dir = K.sort === k ? -K.dir : (/ultima|total|visitas|paquetes/.test(k) ? -1 : 1); K.sort = k; repintarLista(main); };
    var ir = function (ev) { var el = ev.target.closest("[data-k]"); if (el) go("#/m/clientes/c/" + encodeURIComponent(el.getAttribute("data-k"))); };
    var body = main.querySelector("#mccl-body"); if (body) body.onclick = ir;
    var cards = main.querySelector("#mccl-cards"); if (cards) { cards.onclick = ir; cards.onkeydown = function (ev) { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); ir(ev); } }; }
    var m = main.querySelector("#mccl-mas"); if (m) m.onclick = function () { K.max += 500; repintarLista(main); };
    var nv = main.querySelector("#mccl-nuevo"); if (nv) nv.onclick = function () { abrirNuevo(); };
    if (typeof bindDataGo === "function") bindDataGo(main);
    if (!K.q) q.focus();
  }

  // ---------- vista previa de documentos (solo el documento, sin salir de la página) ----------
  function driveId(u) { var m = String(u || "").match(/drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?(?:export=\w+&)?id=|thumbnail\?id=)([-\w]{20,})/); return m ? m[1] : ""; }
  function miniatura(u) { var id = driveId(u); return id ? "https://drive.google.com/thumbnail?id=" + id + "&sz=w400" : /^archivo:/.test(String(u)) ? "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='72' height='72'><text x='36' y='44' font-size='28' text-anchor='middle'>🖼️</text></svg>" : u; }
  function lblE(x) { return window.MCEmojiCampo ? window.MCEmojiCampo(x) : x; }
  function cerrarPrevia() { var x = document.getElementById("mcpv"); if (x) { var fr = x.querySelector("[data-blob]"); if (fr) URL.revokeObjectURL(fr.getAttribute("data-blob")); x.remove(); } }
  function marcoPrevia(titulo, cuerpo) {
    cerrarPrevia(); css();
    var box = document.createElement("div"); box.className = "mcpv"; box.id = "mcpv";
    box.innerHTML = '<div class="mcpv-box"><div class="mcpv-h"><span>' + e(titulo || "Documento") + '</span><button type="button" class="mctk-x" data-x title="Cerrar">×</button></div><div class="mcpv-b">' + cuerpo + "</div></div>";
    box.onclick = function (ev) { if (ev.target === box || ev.target.closest("[data-x]")) cerrarPrevia(); };
    document.addEventListener("keydown", function esc1(ev) { if (ev.key === "Escape") { cerrarPrevia(); document.removeEventListener("keydown", esc1); } });
    document.body.appendChild(box); return box;
  }
  async function previaArchivo(u, titulo) {
    var box = marcoPrevia(titulo, '<p class="mccf-sub"></p>');
    var r = await api("fotoB64", { id: u.slice(8) });
    if (!document.getElementById("mcpv")) return;
    if (!r || !r.ok) { box.querySelector(".mcpv-b").innerHTML = '<p class="err">' + e(msgErr(r, "No se pudo abrir")) + "</p>"; return; }
    if (/pdf/i.test(r.mime || "")) {
      var bin = atob(r.b64), arr = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      var nom = /\.pdf$/i.test(titulo || "") ? titulo : (titulo || "Factura") + ".pdf";
      mostrarPdf(box, { output: function () { return new Blob([arr], { type: "application/pdf" }); } }, nom);
      return;
    }
    var src = "data:" + (r.mime || "image/jpeg") + ";base64," + r.b64;
    box.querySelector(".mcpv-b").innerHTML = '<img src="' + src + '" alt="">';
    /* DEV-86b: girar una foto ya guardada (antes/después) desde el visor. */
    if (window.SunsuGirar && window.SunsuGirar.visorHerramientas && /^archivo:/.test(u) && window._sgfGirarTk) {
      try { window.SunsuGirar.visorHerramientas(box, { src: src, archivo: u.slice(8), clave: window._sgfGirarTk, titulo: titulo }); } catch (eG) {}
    }
  }
  function previa(url, titulo) {
    var id = driveId(url), u = String(url || "");
    if (/^archivo:/.test(u)) return previaArchivo(u, titulo);
    var img = /\.(jpe?g|png|gif|webp|heic)(\?|$)/i.test(u) || /^data:image\//.test(u) || (id && /foto/i.test(titulo || ""));
    if (id && img) return previaArchivo("archivo:" + id, titulo);
    if (id) return marcoPrevia(titulo, '<iframe src="https://drive.google.com/file/d/' + id + '/preview" allow="autoplay"></iframe>');
    if (img) return marcoPrevia(titulo, '<img src="' + e(u) + '" alt="">');
    return marcoPrevia(titulo, '<iframe src="' + e(u) + '"></iframe>');
  }
  async function previaTarjeta(sheetRow, titulo) {
    var box = marcoPrevia(titulo, '<p class="mccf-sub">Generando la tarjeta…</p>');
    var cards = window._tkCards = window._tkCards || {};
    /* TK184: tarjeta con los datos actuales del ticket (correcciones aprobadas, líneas, fotos), no la fila guardada. */
    if (window.MCTickets && typeof window.MCTickets.tarjetaFresca === "function") {
      var kf = await window.MCTickets.tarjetaFresca(/^\d+$/.test(String(sheetRow)) ? "r" + sheetRow : String(sheetRow));
      if (kf && typeof tarjetaTicket === "function") { tarjetaTicket(kf, function (doc, nom) { mostrarPdf(box, doc, nom || "Tarjeta.pdf"); }); return; }
    }
    if (!cards[sheetRow]) { try { var r = await api("tk_historial", { rows: [sheetRow], limit: 1 }); if (r && r.items && r.items[0]) cards[sheetRow] = r.items[0]; } catch (x) {} }
    if (!cards[sheetRow] || typeof tarjetaTicket !== "function") { box.querySelector(".mcpv-b").innerHTML = '<p class="err">No encontré la tarjeta de este ticket</p>'; return; }
    tarjetaTicket(sheetRow, function (doc, nom) { mostrarPdf(box, doc, nom || "Tarjeta.pdf"); });
  }
  /** Muestra un PDF de jsPDF en la ventana con «Descargar» y «Abrir»: en el iPhone el visor dentro de la página a veces sale en blanco. */
  function mostrarPdf(box, doc, nom) {
    if (!document.getElementById("mcpv")) return;
    try {
      var u = URL.createObjectURL(doc.output("blob"));
      box.querySelector(".mcpv-b").classList.add("pdf"); box.querySelector(".mcpv-b").innerHTML = '<div class="mcpv-acc">' + (K.admin || (K.d && K.d.puedeDescargar) ? '<a class="btn small" href="' + u + '" download="' + e(nom) + '">⬇️ Descargar PDF</a> ' : "") + '<a class="btn ghost small" href="' + u + '" target="_blank" rel="noopener">↗ Abrir en otra pestaña</a></div><iframe data-blob="' + u + '" src="' + u + '"></iframe>';
    } catch (x) { box.querySelector(".mcpv-b").innerHTML = '<p class="err">No se pudo generar el PDF</p>'; }
  }
  /** PDF guardado en el bucket (K-Lift / Focus Skin): link firmado → se muestra dentro de la página. */
  async function previaBucket(id, titulo) {
    var box = marcoPrevia(titulo, '<p class="mccf-sub">Abriendo el PDF…</p>');
    var r = await api("cl_doc_url", { id: id, key: (K.d && K.d.key) || "" });
    if (!document.getElementById("mcpv")) return;
    if (!r || !r.ok) { box.querySelector(".mcpv-b").innerHTML = '<p class="err">' + e(msgErr(r, "No se pudo abrir el PDF")) + "</p>"; return; }
    var nom = /\.pdf$/i.test(r.nombre || "") ? r.nombre : (r.nombre || "documento") + ".pdf";
    try {
      var bl = await (await fetch(r.url)).blob();
      mostrarPdf(box, { output: function () { return new Blob([bl], { type: "application/pdf" }); } }, nom);
    } catch (x) {
      box.querySelector(".mcpv-b").classList.add("pdf");
      box.querySelector(".mcpv-b").innerHTML = '<div class="mcpv-acc"><a class="btn ghost small" href="' + e(r.url) + '" target="_blank" rel="noopener">↗ Abrir en otra pestaña</a></div><iframe src="' + e(r.url) + '"></iframe>';
    }
  }
  /** ZIP de fotos K-Lift (o cualquier documento): link firmado de descarga. */
  async function descargarDoc(id, key) {
    if (!(K.admin || (K.d && K.d.puedeDescargar))) { alert("El personal no puede descargar archivos"); return; }
    var r = await api("cl_doc_url", { id: id, key: key || (K.d && K.d.key), descargar: "1" });
    if (!r || !r.ok) { alert(msgErr(r, "No se pudo descargar")); return; }
    var a = document.createElement("a"); a.href = r.url; a.download = r.nombre || ""; a.rel = "noopener"; document.body.appendChild(a); a.click(); a.remove();
  }
  // ---------- Documentos sin asignar (admin) ----------
  var SA = { q: "", items: null, total: 0, busca: {} };
  function saFila(x) {
    var id = x.docId || (x.ids && x.ids[0]) || "";
    var ids = (x.ids && x.ids.length) ? x.ids : (id ? [id] : []);
    var b = SA.busca[id] || "";
    var cands = b.length >= 2 ? (K.L || []).filter(function (c) { var t = norm(c.nombre + " " + (c.cedula || "") + " " + (c.codigo || "")); return norm(b).split(/\s+/).every(function (w) { return t.indexOf(w) >= 0; }); }).slice(0, 8) : [];
    var opt = function (c) { return '<button class="btn ghost small" type="button" data-sa-as="' + e(id) + '" data-sa-ids="' + e(ids.join(",")) + '" data-sa-k="' + e(c.key) + '" data-sa-n="' + e(c.nombre) + '">' + e(c.nombre) + (c.codigo ? " · " + e(c.codigo) : "") + (c.cedula ? " · " + e(c.cedula) : "") + "</button>"; };
    var informes = (x.informes && x.informes.length) ? x.informes : (id && !x.zip ? [x] : []);
    var ver = informes.map(function (d) { return '<button class="btn ghost small" type="button" data-sa-ver="' + e(d.docId) + '" data-sa-z="0" data-pvn="' + e(d.nombre || x.titulo || "") + '">Ver</button>'; }).join(" ");
    var det = informes.map(function (d) { return e(d.nombre); }).join(" · ");
    return '<tr data-sa="' + e(id) + '" data-sa-ids="' + e(ids.join(",")) + '"><td>' + e(f(x.fecha)) + (x.hora ? " " + e(x.hora) : "") + "</td><td>📑 " + e(x.sub === "klift" ? "K-Lift" : "Focus Skin") + "</td><td><b>" + e(x.archivo || "—") + '</b><div class="mccf-sub">' + e(det || x.titulo || "") + (x.confianza === "ambiguous" ? " · Nombre ambiguo (varias clientas)" : " · Sin coincidencia") + "</div></td>" +
      "<td>" + (ver || "—") + "</td>" +
      '<td style="min-width:240px">' + (x.sugerencias && x.sugerencias.length ? '<div class="mccf-sub">Sugeridas:</div>' + x.sugerencias.map(opt).join(" ") : "") +
      '<div style="margin-top:4px"><input type="search" placeholder="Buscar clienta (nombre, cédula, código)" data-sa-q="' + e(id) + '" value="' + e(b) + '" style="width:100%"></div><div data-sa-c="' + e(id) + '">' + cands.map(opt).join(" ") + "</div></td></tr>";
  }
  function norm(x) { return String(x || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, ""); }
  async function renderSinAsignar() {
    css();
    if (!K.L) { var d = await api("cl_list", {}); if (d && !d.error) { K.L = d.clientes || []; K.admin = !!d.admin; K.soloLectura = !!d.soloLectura; K.puedeDescargar = !!d.puedeDescargar; K.cosms = d.cosmetologas || []; K.secs = d.sectores || []; if (!K.admin) { K.f.cosm = ""; K.f.sector = ""; } K.t = Date.now(); } }
    var r = await api("doc_sin_asignar", { q: SA.q, limit: 300 });
    if (!r || r.error) return htmlErr(r, '<button class="btn ghost small" type="button" data-go="#/m/clientes">← Volver</button>');
    SA.items = r.items || [];
    SA.grupos = r.grupos || agruparSinAsignarJs(SA.items);
    SA.total = r.gruposTotal != null ? r.gruposTotal : SA.grupos.length;
    return '<div class="mccf"><p><button class="btn ghost small" type="button" data-go="#/m/clientes">← Volver a la lista</button></p><h2>📑 Documentos sin asignar</h2>' +
      '<p class="mccf-sub">Análisis Focus Skin y K-Lift (PDF final) que no se pudieron emparejar solos. Los zips de fotos no se listan. Elige la clienta y queda en su pestaña Documentos; al asignar también se ata el zip oculto del mismo día.</p>' +
      '<div class="mccf-bar"><input type="search" id="sa-q" placeholder="Filtrar por nombre del archivo" value="' + e(SA.q) + '"></div>' +
      '<p class="mccf-sub" id="sa-n">' + SA.total + " documento" + (SA.total === 1 ? "" : "s") + " sin asignar" + "</p>" +
      '<div class="sheet-scroll"><table class="mccf-t"><thead><tr><th>Fecha</th><th>Tipo</th><th>Nombre en el archivo</th><th></th><th>Asignar a</th></tr></thead><tbody id="sa-body">' + SA.grupos.map(saFila).join("") + "</tbody></table></div></div>";
  }
  function wireSinAsignar(main) {
    if (typeof bindDataGo === "function") bindDataGo(main);
    var q = main.querySelector("#sa-q"), tmr;
    if (q) q.onchange = function () { SA.q = q.value; renderSinAsignar().then(function (h) { main.innerHTML = h; wireSinAsignar(main); }); };
    var body = main.querySelector("#sa-body"); if (!body) return;
    body.oninput = function (ev) {
      var i = ev.target.closest("[data-sa-q]"); if (!i) return;
      var id = i.getAttribute("data-sa-q"); SA.busca[id] = i.value; clearTimeout(tmr);
      tmr = setTimeout(function () { var x = (SA.grupos || SA.items || []).filter(function (y) { return y.docId === id || (y.ids || []).indexOf(id) >= 0; })[0]; var box = body.querySelector('[data-sa-c="' + id + '"]'); if (x && box) { var tmp = document.createElement("tbody"); tmp.innerHTML = saFila(x); var nb = tmp.querySelector('[data-sa-c="' + id + '"]'); box.innerHTML = nb ? nb.innerHTML : ""; } }, 150);
    };
    body.onclick = async function (ev) {
      var v = ev.target.closest("[data-sa-ver]");
      if (v) { var id0 = v.getAttribute("data-sa-ver"); if (v.getAttribute("data-sa-z") === "1") descargarDoc(id0, ""); else { previaBucket(id0, v.getAttribute("data-pvn")); } return; }
      var a = ev.target.closest("[data-sa-as]"); if (!a) return;
      var id = a.getAttribute("data-sa-as"), key = a.getAttribute("data-sa-k"), nom = a.getAttribute("data-sa-n");
      var ids = (a.getAttribute("data-sa-ids") || id).split(",").map(function (s) { return s.trim(); }).filter(Boolean);
      if (!confirm("¿Asignar este documento a " + nom + "?")) return;
      a.disabled = true;
      var r = await api("doc_asignar", { id: ids[0] || id, ids: ids, key: key });
      if (!r || !r.ok) { a.disabled = false; alert(msgErr(r, "No se pudo asignar")); return; }
      var toma = function (y) { return y.docId === id || (y.ids || []).some(function (z) { return ids.indexOf(z) >= 0; }); };
      SA.items = (SA.items || []).filter(function (y) { return !toma(y); });
      SA.grupos = (SA.grupos || []).filter(function (y) { return !toma(y); });
      SA.total = Math.max(0, (SA.grupos || []).length);
      var tr = body.querySelector('tr[data-sa="' + id + '"]'); if (tr) tr.remove();
      var n = main.querySelector("#sa-n"); if (n) n.textContent = SA.total + " documento" + (SA.total === 1 ? "" : "s") + " sin asignar · ✓ asignado a " + nom;
    };
  }
  /** Igual que la tarjeta, para cualquier PDF que se arma en el navegador (reporte del paquete). */
  function previaPdf(titulo, hacer) {
    var box = marcoPrevia(titulo, '<p class="mccf-sub">Generando…</p>');
    Promise.resolve().then(hacer).then(function (x) { if (!x || !x.doc) { box.querySelector(".mcpv-b").innerHTML = '<p class="err">No se pudo generar el PDF</p>'; return; } mostrarPdf(box, x.doc, x.nom || "Documento.pdf"); })
      .catch(function (x) { box.querySelector(".mcpv-b").innerHTML = '<p class="err">' + e((x && x.message) || "No se pudo generar el PDF") + "</p>"; });
  }
  /* DEV-95: el marcador anterior era un GIF incompleto (base64 cortado): el navegador lo dibuja como imagen rota «?» mientras
     la foto llega y, si la carga fallaba, se quedaba así para siempre. Ahora es un cuadro gris válido, y las fotos van por lote. */
  var VACIA = "data:image/svg+xml," + encodeURIComponent("<svg xmlns='http://www.w3.org/2000/svg' width='72' height='72'><rect width='72' height='72' fill='#EFE9DF'/></svg>");
  var MINIS = {};
  function miniGuardada(id) {
    if (MINIS[id]) return MINIS[id];
    try { if (typeof _fotoThumbGet === "function") { var c = _fotoThumbGet(id); if (c) return (MINIS[id] = c); } } catch (x) {}
    return "";
  }
  function miniPonerEn(ims, src) { (ims || []).forEach(function (im) { im.onerror = function () { im.onerror = null; im.src = VACIA; }; im.src = src; }); }
  /** Miniaturas: las del sistema (archivo:) en UN lote (fotos_batch, sin tope de 12); las de Drive por el servidor; ninguna se queda «?». */
  function cargarMinis(root) {
    var porId = {}, ids = [], drive = [];
    [].slice.call(root.querySelectorAll("img[data-mini]")).forEach(function (im) {
      var u = im.getAttribute("data-mini"), id = driveId(u) || (/^archivo:/.test(u) ? u.slice(8) : "");
      if (!id) { im.onerror = function () { im.onerror = null; im.src = VACIA; }; im.src = u || VACIA; return; }
      var ya = miniGuardada(id);
      if (ya) { miniPonerEn([im], ya); return; }
      if (!porId[id]) { porId[id] = []; (/^archivo:/.test(u) ? ids : drive).push(id); }
      porId[id].push(im);
    });
    function listo(id, mime, b64) { var src = "data:" + (mime || "image/jpeg") + ";base64," + b64; MINIS[id] = src; try { if (typeof _fotoThumbPut === "function") _fotoThumbPut(id, src); } catch (x) {} miniPonerEn(porId[id], src); }
    function uno(id) {
      return Promise.resolve(api("fotoB64", { id: id, sz: 240 })).then(function (r) { if (r && r.ok && r.b64) listo(id, r.mime, r.b64); else miniPonerEn(porId[id], VACIA); }).catch(function () { miniPonerEn(porId[id], VACIA); });
    }
    function lote(L) {
      if (!L.length) return;
      Promise.resolve(api("fotos_batch", { ids: L.slice(0, 60) })).then(function (r) {
        if (!r || !r.ok || !r.items) { L.forEach(uno); return; }
        var falt = (r.faltan || []);
        L.slice(0, 60).forEach(function (id) { var x = r.items[id]; if (x && x.b64) listo(id, x.mime, x.b64); else if (falt.indexOf(id) < 0) uno(id); });
        var resto = falt.concat(L.slice(60));
        if (resto.length) lote(resto);
      }).catch(function () {
        var i = 0;
        function paso() {
          if (i >= L.length) return;
          var trozo = L.slice(i, i + 3); i += 3;
          Promise.all(trozo.map(uno)).then(paso);
        }
        paso();
      });
    }
    lote(ids);
    drive.forEach(uno);
  }
  window.MCPrevia = { abrir: previa, tarjeta: previaTarjeta, pdf: previaPdf, miniatura: miniatura };

  function sortDocsFecha(a, b) {
    return (String(b.fecha || "") + (b.hora || "")).localeCompare(String(a.fecha || "") + (a.hora || ""));
  }
  function esSkin(d) { return !!(d && visibleDoc(d) && (d.sub === "skin_analisis" || (d.tipo === "pdf" && /focus\s*skin|skin\s*an[aá]lisis/.test(norm([d.nombre, d.sub].join(" ")))))); }
  function esKlift(d) { return !!(d && visibleDoc(d) && (d.sub === "klift" || (d.tipo === "pdf" && /k-?lift|simetr[ií]a/.test(norm([d.nombre, d.sub].join(" "))) && !esSkin(d)))); }
  function esTrat(d) {
    if (!d || !visibleDoc(d) || esSkin(d) || esKlift(d) || d.tipo === "foto") return false;
    if (d.tipo === "tarjeta" || d.sub === "gift_card") return true;
    return d.tipo === "pdf" && /paquete|control|gift\s*card|certificado|tratamiento/.test(norm([d.nombre, d.sub].join(" ")));
  }
  function esFotoDoc(d) { return !!(d && visibleDoc(d) && d.tipo === "foto"); }
  function docsPlanos(d) {
    var L = (d.documentos || []).filter(visibleDoc).slice();
    var seen = {};
    L.forEach(function (x) { var k = x.docId || x.url || (x.tipo + "|" + x.nombre + "|" + x.fecha); seen[k] = 1; });
    (d.historial || []).forEach(function (h) {
      (h.fotos || []).forEach(function (f) {
        var item = { tipo: "foto", nombre: f.nombre, url: f.url, fecha: h.fecha, hora: h.hora || "", clave: h.clave || "" };
        var k = item.url || (item.nombre + "|" + item.fecha);
        if (!seen[k]) { L.push(item); seen[k] = 1; }
      });
    });
    return L;
  }
  function groupsPorFecha(items) {
    var m = {};
    (items || []).forEach(function (x) {
      var k = String(x.fecha || "").slice(0, 10) || "—";
      (m[k] = m[k] || []).push(x);
    });
    return Object.keys(m).sort().reverse().map(function (fecha) {
      return { fecha: fecha, items: m[fecha].slice().sort(sortDocsFecha) };
    });
  }
  function fileRow(x) {
    return '<div class="mcd-file"><span>' + e(x.nombre || "Documento") + (x.hora ? ' <span class="mccf-sub">' + e(x.hora) + "</span>" : "") + "</span><span>" + accDoc(x) + "</span></div>";
  }
  function fotosFechaHtml(items) {
    var fo = { antes: [], despues: [], fotos: [] };
    (items || []).forEach(function (d) { fo[carpetaFoto(d)].push(d); });
    function bloco(titulo, arr) {
      if (!arr.length) return "";
      return (titulo ? '<div class="mcd-subtag">' + e(titulo) + "</div>" : "") + '<div class="mcd-ph">' +
        arr.map(function (x) { return '<img data-mini="' + e(x.url) + '" src="' + e(VACIA) + '" alt="' + e(x.nombre || "") + '" data-pv="' + e(x.url) + '" data-pvn="' + e(x.nombre || "Foto") + (x.clave && /^archivo:/.test(String(x.url || "")) ? ' data-girar-tk="' + e(x.clave) + '"' : "") + '">'; }).join("") + "</div>";
    }
    var hasAD = fo.antes.length || fo.despues.length;
    return bloco(hasAD ? "Antes" : "", fo.antes) + bloco(hasAD ? "Después" : "", fo.despues) + bloco(hasAD && fo.fotos.length ? "Otras" : "", fo.fotos);
  }
  function folderHtml(spec) {
    var n = (spec.items || []).length, empty = !n;
    if (spec.hideIfEmpty && empty) return "";
    var ult = "";
    if (n) {
      var top = spec.items.slice().sort(sortDocsFecha)[0];
      if (top && top.fecha) ult = fCorta(top.fecha);
    }
    var sum = '<summary><span class="mcd-ico">📁</span><span class="mcd-fn">' + e(spec.titulo) + '</span><span class="mcd-fn-n">(' + n + ")</span>" +
      (ult ? '<span class="mcd-fn-d">' + e(ult) + "</span>" : "") + "</summary>";
    if (empty) return '<div class="mcd-folder is-empty">' + sum.replace("<summary>", "<div class=\"mcd-empty-sum\">").replace("</summary>", "</div>") + "</div>";
    var inner = groupsPorFecha(spec.items).map(function (g) {
      var body = spec.fotos ? fotosFechaHtml(g.items) : g.items.map(fileRow).join("");
      return '<div class="mcd-day">' + e(fCorta(g.fecha)) + "</div>" + body;
    }).join("");
    return '<details class="mcd-folder"' + (spec.open ? " open" : "") + ">" + sum + '<div class="mcd-files">' + inner + "</div></details>";
  }
  function carpetasHtml(d) {
    var L = docsPlanos(d);
    var skin = [], kl = [], tr = [], fotos = [], otros = [];
    L.forEach(function (x) {
      if (esSkin(x)) skin.push(x);
      else if (esKlift(x)) kl.push(x);
      else if (esFotoDoc(x)) fotos.push(x);
      else if (esTrat(x)) tr.push(x);
      else otros.push(x);
    });
    var first = [skin, kl, tr, fotos, otros].find(function (a) { return a.length; });
    var html = folderHtml({ titulo: "Skin Analysis", items: skin, open: first === skin }) +
      folderHtml({ titulo: "K-Lift", items: kl, open: first === kl }) +
      folderHtml({ titulo: "Tratamientos", items: tr, open: first === tr }) +
      folderHtml({ titulo: "Fotos", items: fotos, fotos: 1, open: first === fotos }) +
      folderHtml({ titulo: "Otros", items: otros, hideIfEmpty: 1, open: first === otros });
    return html ? '<div class="mcd-folders">' + html + "</div>" : '<p class="mccf-sub">Sin documentos.</p>';
  }

  // ---------- ficha ----------
  function tabHtml() {
    var d = K.d, t = K.tab;
    if (t === "historial") {
      if (!d.historial.length) return '<p class="mccf-sub">Sin tickets.</p>';
      var nc = d.admin ? 4 : 3;
      return '<table class="mccf-t mccl-t"><thead><tr><th>Fecha</th><th>Ticket</th><th>Cosmetóloga</th>' + (d.admin ? '<th class="num">Total</th>' : "") + "</tr></thead><tbody>" +
        d.historial.map(function (h, i) {
          var open = K.abiertos && K.abiertos[i];
          var det = (h.detalle || []).length ? "<ul>" + h.detalle.map(function (l) { return "<li>" + e(l.nombre) + (l.cantidad > 1 ? " ×" + e(l.cantidad) : "") + "</li>"; }).join("") + "</ul>" : (h.facial && h.facial !== "-" ? "<ul><li>" + e(h.facial) + "</li></ul>" : '<div class="mccf-sub">Sin detalle.</div>');
          var fotos = (h.fotos || []).length ? '<div class="mccl-ph">' + h.fotos.map(function (x) { return '<img data-mini="' + e(x.url) + '" src="' + e(VACIA) + '" alt="' + e(x.nombre) + '" data-pv="' + e(x.url) + '" data-pvn="' + e(x.nombre + " · " + h.ref) + '">'; }).join("") + "</div>" : "";
          var nota = h.notas ? '<div class="mccf-sub"><b>Notas:</b> ' + e(h.notas) + "</div>" : "";
          return '<tr data-hx="' + i + '"' + (open ? ' class="open"' : "") + '><td><span class="mccl-car">▸</span> ' + e(f(h.fecha)) + " " + e(h.hora || "") + '</td><td class="mccl-cod">' + e(h.ref) + (h.editadoBeta ? ' <span class="mccl-pend">editado</span>' : "") + "</td><td>" + (window.MCColor ? window.MCColor.pill(h.cosmetologa) : e(h.cosmetologa)) + "</td>" + (d.admin ? '<td class="num">' + e($m(h.total)) + "</td>" : "") + "</tr>" +
            (open ? '<tr class="mccl-hx"><td colspan="' + nc + '">' + det + nota + fotos + (h.clave ? '<button class="btn ghost small" type="button" data-tk="' + e(h.clave) + '">Abrir ticket</button>' : "") + "</td></tr>" : "");
        }).join("") + "</tbody></table>";
    }
    if (t === "paquetes") {
      if (!d.paquetes.length) return '<p class="mccf-sub">Sin paquetes.</p>';
      K._paqs = d.paquetes;
      return '<table class="mccf-t"><thead><tr><th>Código</th><th>Paquete</th><th>Sesiones</th><th class="num">Quedan</th><th></th></tr></thead><tbody>' +
        d.paquetes.map(function (p, i) { return '<tr><td class="mccl-cod">' + (p.id ? '<a href="#/m/gift/paquetes/' + encodeURIComponent(p.id) + '">' + e(p.codigo || "—") + "</a>" : e(p.codigo || "—")) + "</td><td>" + e(p.nombre) + "</td><td>" + (p.usos || []).map(function (u) { return '<span class="mccl-ses' + (u.usado ? " u" : "") + '" title="Sesión ' + u.slot + (u.fecha ? " · " + e(u.fecha) : "") + '"></span>'; }).join("") + " " + e(p.usados) + "/" + e(p.total) + '</td><td class="num"><b>' + e(p.pendientes) + '</b></td><td style="text-align:right">' + (p.id && p.pendientes > 0 && window.MCPaquetes ? '<button class="btn small" type="button" data-pqm="' + i + '">✓ Marcar sesión</button>' : "") + "</td></tr>"; }).join("") + "</tbody></table>";
    }
    if (t === "gift") {
      if (!d.giftcards.length) return '<p class="mccf-sub">Sin gift cards.</p>';
      return '<table class="mccf-t"><thead><tr><th>Código</th><th>Fecha</th><th>Compró</th><th>Valor</th>' + (d.admin ? '<th class="num">Saldo</th>' : "") + "<th>Estado</th></tr></thead><tbody>" +
        d.giftcards.map(function (g) { return '<tr><td class="mccl-cod">' + e(g.codigo) + "</td><td>" + e(f(g.fecha)) + "</td><td>" + e(g.comprador) + "</td><td>" + e(g.valor) + "</td>" + (d.admin ? '<td class="num">' + e($m(g.saldo)) + "</td>" : "") + "<td>" + (g.usado ? "Usada " + e(f(g.fechaUso)) + (g.usadoPor ? " · " + e(g.usadoPor) : "") : "Disponible") + "</td></tr>"; }).join("") + "</tbody></table>";
    }
    if (t === "docs") return carpetasHtml(d);
    if (t === "bitacora") return d.bitacora.length ? '<ul class="mc-hist">' + d.bitacora.slice().reverse().map(function (h) { return "<li>" + e(new Date(h.fecha).toLocaleString("es-EC", { timeZone: "America/Guayaquil" })) + " · <b>" + e(h.accion) + "</b> · " + e(h.por) + (h.motivo ? " · " + e(h.motivo) : "") + (h.cambios ? " · " + e(Object.keys(h.cambios).map(function (k) { return k + ": " + h.cambios[k].antes + " → " + h.cambios[k].despues; }).join("; ")) : "") + "</li>"; }).join("") + "</ul>" : '<p class="mccf-sub">Sin cambios registrados.</p>';
    return "";
  }
  /* TK183 (Emilia t797u–t800u): el personal guarda directo lo no sensible (queda en la bitácora: quién, cuándo, antes →
     después). Contacto/identidad (teléfono, email, cédula, dirección, nombre) y autorizaciones (Autoriza fotos,
     consentimiento) llevan 🔒 y van como solicitud con motivo OBLIGATORIO; Emilia la ve en Alertas y Aprobaciones. */
  function conSol(k) { var d = K.d; return !d.puedeEditar && (d.conSolicitud || []).indexOf(k) >= 0; }
  function partesPend() {
    var P = K.pend || {}, dir = {}, sol = {};
    Object.keys(P).forEach(function (k) { if (conSol(k)) sol[k] = P[k]; else dir[k] = P[k]; });
    return { dir: dir, sol: sol, nDir: Object.keys(dir).length, nSol: Object.keys(sol).length };
  }
  function regHtml() {
    var d = K.d, P = K.pend || {}, ed = !d.borrado && (d.puedeEditar || d.puedePedir), n = Object.keys(P).length, pp = partesPend();
    var val = function (k) { return P[k] != null ? P[k] : d.datos[k] || ""; };
    var lab = d.puedeEditar ? "Guardar (" + n + ")" : pp.nDir && pp.nSol ? "Guardar " + pp.nDir + " y pedir " + pp.nSol : pp.nSol ? "Enviar solicitud (" + pp.nSol + ")" : "Guardar (" + pp.nDir + ")";
    return '<div class="mccl-reg">' + d.campos.map(function (c) {
      var v = val(c[0]), sh = c[0] === "nacimiento" && v ? f(v) : v, lk = conSol(c[0]);
      return "<div><b>" + e(lblE(c[1])) + (lk ? ' <span class="mccl-lock" title="Requiere aprobación de administración">🔒</span>' : "") + ':</b> <span class="mccl-v' + (P[c[0]] != null ? " mod" : "") + '"' + (ed ? ' data-rc="' + e(c[0]) + '" tabindex="0" title="' + (lk ? "Clic para pedir el cambio (aprobación de administración)" : "Clic para editar") + '"' : "") + ">" + (sh ? e(sh) : '<span class="mccf-sub">—</span>') + "</span>" + (d.corregidos.indexOf(c[0]) >= 0 ? ' <span class="mccl-pend" title="Corregido">corregido</span>' : "") + "</div>";
    }).join("") + (d.lectura || []).filter(function (c) { return d.datos[c[0]]; }).map(function (c) { return '<div class="ro"><b>' + e(lblE(c[1])) + ":</b> " + e(f(d.datos[c[0]])) + "</div>"; }).join("") + "</div>" +
      (!d.puedeEditar && d.puedePedir ? '<p class="mccf-sub" style="margin:6px 0 0">🔒 = cambio con aprobación de administración. Lo demás se guarda directo y queda registrado.</p>' : "") +
      (n ? (pp.nSol ? '<p style="margin:10px 0 4px;font-size:.8rem;font-weight:700">Motivo de la solicitud (obligatorio)</p><input type="text" id="mccl-mot" style="width:100%;padding:8px;border:1.5px solid var(--cream-d);border-radius:9px" placeholder="Ej. la clienta ahora sí autoriza fotos">' : "") +
        '<p class="err" id="mccl-err"></p><div class="mccl-acts" style="margin-top:8px"><button class="btn small" type="button" id="mccl-ok">' + e(lab) + '</button><button class="btn ghost small" type="button" id="mccl-no">Descartar</button></div>' : "");
  }
  function regHtmlViejo() {
    var d = K.d;
    if (K.edit) return '<div class="mccl-reg">' + d.campos.map(function (c) {
      if (c[0] === "tipoIdentificacion") {
        var cur = d.datos.tipoIdentificacion || "cedula";
        var opts = (window.SunsuIdent ? window.SunsuIdent.tipos() : [{id:"cedula",etq:"Cédula"},{id:"ruc",etq:"RUC"},{id:"pasaporte",etq:"Pasaporte"},{id:"otro",etq:"Otro (documento de identidad extranjero)"}]);
        return "<div><b>" + e(lblE(c[1])) + '</b><select data-c="' + e(c[0]) + '">' + opts.map(function (o) { return '<option value="' + o.id + '"' + (o.id === cur ? " selected" : "") + ">" + o.etq + "</option>"; }).join("") + "</select></div>";
      }
      return "<div><b>" + e(lblE(c[1])) + '</b><input data-c="' + e(c[0]) + '" value="' + e(d.datos[c[0]] || "") + '"' + (c[0] === "nacimiento" ? ' type="date"' : "") + "></div>";
    }).join("") + "</div>" +
      (d.puedeEditar ? "" : '<p style="margin:10px 0 4px;font-size:.8rem;font-weight:700">Motivo del cambio</p><input type="text" id="mccl-mot" style="width:100%;padding:8px;border:1.5px solid var(--cream-d);border-radius:9px" placeholder="Ej. cambió de teléfono">') +
      '<p class="err" id="mccl-err"></p><div class="mccl-acts"><button class="btn small" type="button" id="mccl-ok">' + (d.puedeEditar ? "Guardar" : "Enviar solicitud") + '</button><button class="btn ghost small" type="button" id="mccl-no">Cancelar</button></div>';
    var v = d.campos.filter(function (c) { return d.datos[c[0]]; });
    return v.length ? '<div class="mccl-reg">' + v.map(function (c) { return "<div><b>" + e(lblE(c[1])) + ":</b> " + e(c[0] === "nacimiento" ? f(d.datos[c[0]]) : (c[0]==="tipoIdentificacion"&&window.SunsuIdent?window.SunsuIdent.etq(d.datos[c[0]]):d.datos[c[0]])) + (d.corregidos.indexOf(c[0]) >= 0 ? ' <span class="mccl-pend" title="Corregido">corregido</span>' : "") + "</div>"; }).join("") + "</div>" : '<p class="mccf-sub">Sin datos de registro.</p>';
  }
  function badgeReg(d) {
    var ok = d.registroEstado === "completo" || !!(d.datos && d.datos.registrada) || (d.resumen && d.resumen.registros > 0);
    var fecha = d.fechaRegistro || (d.datos && d.datos.registrada) || "";
    var etq = ok ? "Registro completo" : "Falta registro";
    return '<div class="card-title" style="margin-top:4px;display:flex;align-items:center;gap:8px;flex-wrap:wrap">Datos de registro'
      + ' <span class="mccl-regestado" style="display:inline-block;padding:2px 8px;border-radius:999px;font-size:.68rem;font-weight:800;letter-spacing:.02em;'
      + (ok ? "background:#e8f6ee;color:#0b6b38" : "background:#fde8e8;color:#a11") + '">' + e(etq) + "</span>"
      + (fecha ? '<span class="mccf-sub">Fecha de registro: ' + e(f(fecha)) + "</span>" : "")
      + "</div>";
  }
  function htmlFicha() {
    var d = K.d, r = d.resumen || {}, nombre = ((d.datos.nombres || "") + " " + (d.datos.apellido || "")).trim() || "Sin nombre";
    var solo = !!(d.soloLectura || (!d.puedeEditar && !d.puedePedir));
    var nDocs = docsPlanos(d).length;
    var tabs = solo ? [] : [["historial", "Historial (" + (d.historial || []).length + ")"], ["paquetes", "Paquetes (" + (d.paquetes || []).length + ")"], ["gift", "Gift cards (" + (d.giftcards || []).length + ")"], ["docs", "Documentos (" + nDocs + ")"]];
    if (!solo && d.bitacora && d.bitacora.length) tabs.push(["bitacora", "Cambios"]);
    return '<div id="mccl-root"><p><button class="btn ghost small" type="button" id="mccl-volver" data-go="#/m/clientes">← Volver a la lista</button></p>' +
      (d.borrado ? '<p class="err">Clienta eliminada' + (d.borradoMotivo ? ": " + e(d.borradoMotivo) : "") + "</p>" : "") +
      '<div class="card"><div class="mccl-h"><div><h2>' + e(nombre) + '</h2><div class="mccl-meta"><span class="mccl-cod">' + e(d.codigo || "sin código") + "</span> · " + e((window.SunsuIdent&&d.datos.tipoIdentificacion)?window.SunsuIdent.etq(d.datos.tipoIdentificacion)+" ":"") + e(d.datos.cedula || "—") + (!solo && d.datos.telefono ? " · ☎ " + e(d.datos.telefono) : "") + (r.registros > 1 ? " · registrada " + r.registros + " veces (se muestra una vez)" : "") + "</div></div>" +
      (solo ? "" : '<div class="mccl-acts"><button class="btn small" type="button" data-go="#/doc/ov">Nuevo ticket</button>' +
      (d.borrado ? (d.puedeEditar ? '<button class="btn ghost small" type="button" id="mccl-rest">Restaurar</button>' : "") :
        '<button class="btn ghost small mccl-del" type="button" id="mccl-del">' + (d.puedeEditar ? "Eliminar clienta" : "Solicitar eliminación") + "</button>") + "</div>") + "</div>" +
      (solo ? "" : '<div class="mccl-kpis">' + (d.admin ? '<div class="mccl-kpi"><span>Total gastado</span><b>' + e($m(r.total)) + '</b></div><div class="mccl-kpi"><span>Ticket promedio</span><b>' + e($m(r.promedio)) + "</b></div>" : "") +
      '<div class="mccl-kpi"><span>Tickets</span><b>' + e(r.tickets) + '</b></div><div class="mccl-kpi"><span>Última visita</span><b>' + e(f(r.ultima)) + '</b></div><div class="mccl-kpi"><span>Primera visita</span><b>' + e(f(r.primera)) + '</b></div><div class="mccl-kpi"><span>Sesiones por usar</span><b>' + e(r.sesionesPendientes) + "</b></div></div>") +
      badgeReg(d) + '<div id="mccl-regbox">' + regHtml() + "</div></div>" +
      (tabs.length ? '<div class="card"><div class="mccl-tabs">' + tabs.map(function (t) { return '<button type="button" data-tab="' + t[0] + '" class="' + (K.tab === t[0] ? "on" : "") + '">' + e(t[1]) + "</button>"; }).join("") + '</div><div id="mccl-tab">' + tabHtml() + "</div></div>" : "") + "</div>";
  }
  async function renderFicha(key) {
    css();
    var d = await api("cl_get", { key: key });
    if (!d || d.error) return htmlErr(d, '<button class="btn ghost small" type="button" data-go="#/m/clientes">← Volver a la lista</button>');
    if (K.d && K.d.key !== d.key) K.tab = "historial";
    if (!K.d || K.d.key !== d.key) K.abiertos = {};
    K.d = d; K.edit = false; K.pend = {};
    return htmlFicha();
  }
  function repintarFicha(main) { var root = main.querySelector("#mccl-root"); if (root) { root.outerHTML = htmlFicha(); wireFicha(main); } }
  function bindGoCl(root) {
    if (typeof bindDataGo === "function") bindDataGo(root);
    else if (root) root.querySelectorAll("[data-go]").forEach(function (b) {
      b.onclick = function (ev) { if (ev && ev.preventDefault) ev.preventDefault(); if (typeof go === "function") go(b.getAttribute("data-go")); };
    });
  }
  function wireFicha(main) {
    bindGoCl(main);
    var d = K.d; if (!d || !main.querySelector("#mccl-root")) return;
    main.querySelectorAll("[data-tab]").forEach(function (b) { b.onclick = function () { K.tab = b.getAttribute("data-tab"); repintarFicha(main); }; });
    var _el = main.querySelector("#mccl-tab"); if (_el) _el.onclick = function (ev) {
      var pm = ev.target.closest("[data-pqm]");
      if (pm && window.MCPaquetes) {
        var pq = (K._paqs || [])[+pm.getAttribute("data-pqm")];
        if (pq) window.MCPaquetes.marcarSesion(pq, 0, async function () { var nd = await api("cl_get", { key: d.key }); if (nd && !nd.error) { K.d = nd; repintarFicha(main); } });
        return;
      }
      var pv = ev.target.closest("[data-pv]"); if (pv) { window._sgfGirarTk = pv.getAttribute("data-girar-tk") || ""; previa(pv.getAttribute("data-pv"), pv.getAttribute("data-pvn")); return; }
      var dz = ev.target.closest("[data-dzip]"); if (dz) { descargarDoc(dz.getAttribute("data-dzip")); return; }
      var pd = ev.target.closest("[data-pvd]"); if (pd) { previaBucket(pd.getAttribute("data-pvd"), pd.getAttribute("data-pvn")); return; }
      var pt = ev.target.closest("[data-pvt]"); if (pt) { previaTarjeta(pt.getAttribute("data-pvt"), pt.getAttribute("data-pvn")); return; }
      var hx = ev.target.closest("tr[data-hx]"); if (hx) { var i = +hx.getAttribute("data-hx"); K.abiertos[i] = !K.abiertos[i]; main.querySelector("#mccl-tab").innerHTML = tabHtml(); cargarMinis(main.querySelector("#mccl-tab")); var hxi = (d.historial || [])[i]; if (K.abiertos[i] && hxi && hxi.clave && window.MCTickets && window.MCTickets.precargar) { try { window.MCTickets.precargar(hxi.clave, d.key); } catch (x) {} } return; }
      var tr = ev.target.closest("[data-tk]"); if (!tr || ev.target.closest("a")) return;
      // DEV-95: el ticket abre AL INSTANTE con lo que el historial ya trae; el detalle completo llega en segundo plano.
      var ck = tr.getAttribute("data-tk");
      try {
        sessionStorage.setItem("mctk.volver", location.hash); sessionStorage.setItem("mctk.cliente", d.key || "");
        var hh = (d.historial || []).filter(function (x) { return x && x.clave === ck; })[0];
        if (hh && window.MCTickets && window.MCTickets.previaHistorial) window.MCTickets.previaHistorial(hh, { key: d.key, nombres: (d.datos && d.datos.nombres) || "", apellido: (d.datos && d.datos.apellido) || "", cedula: (d.datos && d.datos.cedula) || "", codigo: d.codigo || "" });
      } catch (x) {}
      go("#/m/tickets/t/" + encodeURIComponent(ck));
    };
    wireReg(main); wireAcciones(main);
    if (K.tab === "docs") cargarMinis(main.querySelector("#mccl-tab") || main);
  }
  function wireReg(main) {
    var d = K.d, box = main.querySelector("#mccl-regbox"); if (!box) return;
    var pintar = function () { box.innerHTML = regHtml(); wireReg(main); };
    box.querySelectorAll("[data-rc]").forEach(function (sp) {
      var abrir = function () {
        if (sp.querySelector("input")) return;
        var k = sp.getAttribute("data-rc"), v = K.pend[k] != null ? K.pend[k] : d.datos[k] || "", hecho = false;
        var vSN = String(v || "").trim().toUpperCase().replace("Í", "I");
        sp.innerHTML = k === "autorizaFotos"
          ? '<select class="mctk-in"><option value=""' + (!/^(SI|NO)/.test(vSN) ? " selected" : "") + '>—</option><option value="SI"' + (/^SI/.test(vSN) ? " selected" : "") + '>SI</option><option value="NO"' + (/^NO/.test(vSN) ? " selected" : "") + ">NO</option></select>"
          : '<input class="mctk-in" ' + (k === "nacimiento" ? 'type="date"' : 'type="text"') + ' value="' + e(v) + '">';
        var inp = sp.querySelector("input,select"); inp.focus();
        if (inp.tagName === "SELECT") inp.onchange = function () { inp.blur(); };
        var fin = function (guardar) {
          if (hecho) return; hecho = true;
          var nv = inp.value.trim();
          if (guardar && nv !== (d.datos[k] || "")) K.pend[k] = nv; else if (guardar) delete K.pend[k];
          pintar();
        };
        inp.onblur = function () { fin(true); };
        inp.onkeydown = function (ev) { if (ev.key === "Enter") { ev.preventDefault(); fin(true); } if (ev.key === "Escape") fin(false); };
      };
      sp.onclick = abrir; sp.onkeydown = function (ev) { if (ev.key === "Enter") { ev.preventDefault(); abrir(); } };
    });
    var no = box.querySelector("#mccl-no"); if (no) no.onclick = function () { K.pend = {}; pintar(); };
    var ok = box.querySelector("#mccl-ok");
    if (ok) ok.onmousedown = function (ev) { ev.preventDefault(); };
    if (ok) ok.onclick = async function () {
      var abierto = box.querySelector("[data-rc] input,[data-rc] select");
      if (abierto) { var kk = abierto.closest("[data-rc]").getAttribute("data-rc"), vv = abierto.value.trim(); if (vv !== (d.datos[kk] || "")) K.pend[kk] = vv; }
      var cambios = Object.assign({}, K.pend);
      var err = box.querySelector("#mccl-err");
      if (!Object.keys(cambios).length) { err.textContent = "No cambiaste nada"; return; }
      if (d.puedeEditar) {
        ok.disabled = true;
        var ra = await api("cl_guardar", { key: d.key, cambios: cambios });
        ok.disabled = false;
        if (!ra || ra.error) { err.textContent = msgErr(ra, "No se pudo"); return; }
        toast2("✓ Datos guardados"); K.t = 0; K.pend = {}; draw(); return;
      }
      var pp = partesPend(), mot = String((main.querySelector("#mccl-mot") || {}).value || "").trim();
      if (pp.nSol && !mot) { err.textContent = "Escribe el motivo: es obligatorio para la solicitud"; var mi = main.querySelector("#mccl-mot"); if (mi) mi.focus(); return; }
      ok.disabled = true;
      var msgs = [];
      if (pp.nDir) {
        var r1 = await api("cl_guardar", { key: d.key, cambios: pp.dir });
        if (!r1 || r1.error) { ok.disabled = false; err.textContent = msgErr(r1, "No se pudo"); return; }
        msgs.push("✓ Guardado"); pp.dir && Object.keys(pp.dir).forEach(function (k) { delete K.pend[k]; });
      }
      if (pp.nSol) {
        var r2 = await api("solicitud_crear", { tabla: "cliente_beta", fila: d.key, tipo: "cambio", motivo: mot, propuestos: pp.sol });
        if (!r2 || r2.error) { ok.disabled = false; err.textContent = msgErr(r2, "No se pudo enviar la solicitud"); if (pp.nDir) { K.t = 0; } return; }
        msgs.push("✓ Solicitud enviada a administración");
      }
      ok.disabled = false;
      toast2(msgs.join(" · "));
      K.t = 0; K.pend = {}; draw();
    };
  }
  function wireAcciones(main) {
    var d = K.d;
    var del = main.querySelector("#mccl-del");
    if (del) del.onclick = async function () {
      var mot = prompt(d.puedeEditar ? "¿Eliminar a esta clienta? Escribe el motivo (queda en el registro; sus tickets no se borran):" : "Motivo para pedir la eliminación:");
      if (!mot || !mot.trim()) return;
      var r = d.puedeEditar ? await api("cl_borrar", { key: d.key, motivo: mot }) : await api("solicitud_crear", { tabla: "cliente_beta", fila: d.key, tipo: "eliminacion", motivo: mot });
      if (!r || r.error) { toast2(msgErr(r, "No se pudo"), true); return; }
      toast2(d.puedeEditar ? "Clienta eliminada" : "✓ Solicitud enviada"); K.t = 0;
      if (d.puedeEditar) go("#/m/clientes"); else draw();
    };
    var rest = main.querySelector("#mccl-rest");
    if (rest) rest.onclick = async function () { var r = await api("cl_restaurar", { key: d.key }); if (!r || r.error) { toast2(msgErr(r, "No se pudo"), true); return; } K.t = 0; draw(); };
  }

  async function ensureList() {
    if (K.L && K.L.length) return true;
    var d = await api("cl_list", {});
    if (!d || d.error) return false;
    K.L = d.clientes || []; K.admin = !!d.admin; K.puedeDescargar = !!d.puedeDescargar; K.cosms = d.cosmetologas || []; K.secs = d.sectores || []; if (!K.admin) { K.f.cosm = ""; K.f.sector = ""; } K.t = Date.now();
    return true;
  }

  // ---------- ➕ Nuevo cliente (Emilia 21/12/2026): alta rápida desde Clientes, con aviso si ya existe ----------
  function cerrarNuevo() { var b = document.getElementById("mccl-nuevo-bg"); if (b) b.remove(); }
  function abrirNuevo() {
    cerrarNuevo();
    var bg = document.createElement("div");
    bg.id = "mccl-nuevo-bg";
    bg.setAttribute("style", "position:fixed;inset:0;background:rgba(20,30,50,.55);display:flex;align-items:center;justify-content:center;z-index:10000;padding:12px");
    var campo = function (id, lbl, tipo, ph) {
      return '<label style="display:block;margin:0 0 9px"><span style="display:block;font-size:.72rem;font-weight:700;color:var(--navy-d,#3D5A7A);margin-bottom:3px">' + lbl + '</span>' +
        '<input id="' + id + '" type="' + (tipo || "text") + '" placeholder="' + (ph || "") + '" autocomplete="off" style="width:100%;box-sizing:border-box;padding:9px 10px;border:1.5px solid var(--cream-d,#EDE6D8);border-radius:9px;font:inherit;font-size:.86rem"></label>';
    };
    bg.innerHTML = '<div role="dialog" aria-modal="true" aria-labelledby="mccl-nuevo-t" style="background:#fff;border-radius:14px;width:min(460px,100%);max-height:92vh;overflow:auto;padding:16px 16px 14px;box-shadow:0 10px 30px rgba(0,0,0,.2)">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px"><b id="mccl-nuevo-t" style="font-size:1rem;color:var(--navy-d,#3D5A7A)">➕ Nuevo cliente</b>' +
      '<button type="button" class="btn ghost small" data-nc-cerrar aria-label="Cerrar">✕</button></div>' +
      '<div style="display:grid;grid-template-columns:1fr 1fr;gap:0 10px">' + campo("nc-nombres", "Nombres *", "text", "María José") + campo("nc-apellido", "Apellidos *", "text", "Torres") + "</div>" +
      campo("nc-cedula", "Cédula / Pasaporte (opcional)", "text", "") +
      '<div style="display:grid;grid-template-columns:1fr 1fr;gap:0 10px">' + campo("nc-telefono", "Teléfono", "tel", "0991234567") + campo("nc-email", "Email", "email", "") + "</div>" +
      '<div id="nc-aviso"></div>' +
      '<div style="display:flex;gap:8px;justify-content:flex-end;margin-top:6px"><button type="button" class="btn ghost small" data-nc-cerrar>Cancelar</button>' +
      '<button type="button" class="btn small" id="nc-crear">Crear cliente</button></div></div>';
    document.body.appendChild(bg);
    var val = function (id) { var x = bg.querySelector("#" + id); return x ? String(x.value || "").trim() : ""; };
    var aviso = bg.querySelector("#nc-aviso");
    var irA = function (key) { cerrarNuevo(); K.L = null; K.t = 0; if (typeof go === "function") go("#/m/clientes/c/" + encodeURIComponent(key)); };
    bg.onclick = function (ev) {
      if (ev.target === bg || ev.target.closest("[data-nc-cerrar]")) { cerrarNuevo(); return; }
      var ab = ev.target.closest("[data-nc-abrir]");
      if (ab) { irA(ab.getAttribute("data-nc-abrir")); return; }
      if (ev.target.closest("[data-nc-forzar]")) { enviar(true); }
    };
    async function enviar(forzar) {
      var datos = { nombres: val("nc-nombres"), apellido: val("nc-apellido"), cedula: val("nc-cedula"), telefono: val("nc-telefono"), email: val("nc-email"), forzar: !!forzar };
      if (!datos.nombres || !datos.apellido) { aviso.innerHTML = '<p class="err" style="color:#B86B6B;font-size:.8rem">Escribe nombres y apellidos.</p>'; return; }
      var btn = bg.querySelector("#nc-crear"); if (btn) btn.disabled = true;
      bg.querySelectorAll("[data-nc-forzar]").forEach(function (x) { x.disabled = true; });
      var r;
      try { r = await api("cl_crear", datos); } catch (x) { r = { error: "Sin conexión" }; }
      if (btn) btn.disabled = false;
      if (r && r.ok && r.clave) {
        toast2("✓ Cliente creado" + (r.codigo ? " · " + r.codigo : ""));
        irA(r.clave);
        return;
      }
      if (r && r.posibleDuplicado) {
        var L = r.coincidencias || [];
        aviso.innerHTML = '<div style="background:#fff6e0;border:1px solid #f0d28a;border-radius:10px;padding:10px;margin:4px 0 8px;font-size:.8rem">' +
          '<b style="color:#8a5a00">⚠️ Puede que esta clienta ya esté registrada</b>' +
          L.map(function (c) {
            return '<div style="display:flex;justify-content:space-between;gap:8px;align-items:center;border-top:1px solid #f0d28a;padding:6px 0;margin-top:6px"><div><b>' + e(c.nombre) + "</b>" +
              (c.codigo ? ' <span class="mccl-cod">' + e(c.codigo) + "</span>" : "") +
              '<div style="color:var(--gray);font-size:.74rem">' + [c.cedula ? "CI " + e(c.cedula) : "sin cédula", c.telefono ? "📱 " + e(c.telefono) : "", e((c.motivos || []).join(", "))].filter(Boolean).join(" · ") + "</div></div>" +
              '<button type="button" class="btn ghost small" data-nc-abrir="' + e(c.key) + '">Abrir ficha existente</button></div>';
          }).join("") +
          '<div style="text-align:right;margin-top:6px"><button type="button" class="btn small" data-nc-forzar>Crear de todos modos</button></div></div>';
        return;
      }
      if (r && r.duplicadoCedula && r.existente) {
        var c = r.existente;
        aviso.innerHTML = '<div style="background:#fdecea;border:1px solid #e4b4a8;border-radius:10px;padding:10px;margin:4px 0 8px;font-size:.8rem"><b style="color:#b2452a">' + e(r.error) + "</b>" +
          '<div style="text-align:right;margin-top:6px"><button type="button" class="btn ghost small" data-nc-abrir="' + e(c.key) + '">Abrir ficha existente</button></div></div>';
        return;
      }
      aviso.innerHTML = '<p class="err" style="color:#B86B6B;font-size:.8rem">' + e(msgErr(r, "No se pudo crear el cliente")) + "</p>";
    }
    bg.querySelector("#nc-crear").onclick = function () { enviar(false); };
    bg.onkeydown = function (ev) { if (ev.key === "Escape") cerrarNuevo(); if (ev.key === "Enter" && ev.target && ev.target.tagName === "INPUT") { ev.preventDefault(); enviar(false); } };
    var n = bg.querySelector("#nc-nombres"); if (n) n.focus();
  }
  window.MCClientes = {
    render: function (route) { return route.sub === "duplicados" && window.MCClientesDup ? window.MCClientesDup.render() : route.sub === "c" && route.id ? renderFicha(String(route.id)) : route.sub === "docs" ? renderSinAsignar() : renderLista(); },
    wire: function (main, route) { if (route.sub === "duplicados" && window.MCClientesDup) window.MCClientesDup.wire(main); else if (route.sub === "c") wireFicha(main); else if (route.sub === "docs") wireSinAsignar(main); else wireLista(main); },
    items: function () { return filtrados().slice(0, K.max); },
    ensureList: ensureList,
    isDirty: function () { return !!(K.pend && Object.keys(K.pend).length); },
    _k: K,
  };
})();
