// Agenda de la beta (Emilia 17/11 y 18/11): réplica de Acuity por la edge «api» (la llave nunca llega al navegador).
// Cosmetóloga: su calendario, ficha al tocar la clienta, «Crear ticket» desde la cita (la cita pasa a COMPLETADO).
// Vistas: Lista (Hoy / Mañana / Pasado mañana, TK181), Día (‹ › y «Por confirmar» con WhatsApp) y Semana en grilla de horas (como Acuity), Mes con conteo.
// Las horas se muestran en formato 12 h con AM/PM. La vista queda en localStorage.
(function () {
  var LS = "sunsu.agenda.vista";
  var K = { meta: null, vista: "lista", fecha: "", cal: "", col: "", citas: [], porDia: {}, err: "", aviso: "", cargando: false, seq: 0, main: null };
  var COL = { green: "#2E8B57", yellow: "#C9A227", pink: "#C2577E", blue: "#3E7CB1", black: "#333", orange: "#D2603A", purple: "#7C6BB0", red: "#C0392B" };
  function e(v) { return typeof esc === "function" ? esc(v) : String(v == null ? "" : v); }
  function toast2(m, mal) { if (typeof toast === "function") { try { toast(m, mal ? "#B86B6B" : undefined); return; } catch (x) {} } alert(m); }
  function ymd(d) { return d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2) + "-" + ("0" + d.getDate()).slice(-2); }
  function dt(s) { var p = String(s).split("-"); return new Date(+p[0], +p[1] - 1, +p[2], 12); }
  function add(s, n) { var d = dt(s); d.setDate(d.getDate() + n); return ymd(d); }
  var DIAS = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"], MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
  var DIASL = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];
  var WA_SVG = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" style="vertical-align:-2px;margin-right:4px;fill:currentColor"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm0 18.2c-1.5 0-3-.4-4.3-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.3-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2c0 1.3.9 2.5 1.1 2.7.1.2 1.8 2.8 4.4 3.9 1.6.7 2.3.8 3.1.6.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.2-1.2-.1-.1-.3-.2-.5-.3z"/></svg>';
  function hm24(iso) { var m = /T(\d{2}):(\d{2})/.exec(String(iso || "")); return m ? m[1] + ":" + m[2] : ""; }
  function minutos(iso) { var x = hm24(iso), m = /^(\d{1,2}):(\d{2})/.exec(x); return m ? (+m[1]) * 60 + (+m[2]) : 0; }
  function hora12(hm) {
    var m = /^(\d{1,2}):(\d{2})/.exec(String(hm || "").trim());
    if (!m) return String(hm || "");
    var h = +m[1], min = m[2], ap = h >= 12 ? "PM" : "AM";
    h = h % 12; if (!h) h = 12;
    return h + ":" + min + " " + ap;
  }
  function hora(iso) { return hora12(hm24(iso)); }
  function tipoVisible(t) { t = String(t || ""); return /primera\s*vez|gracias por regresar/i.test(t) ? "" : t; }
  function etqCerrada(nom) { return /CONFIRMADA|COMPLETADO|INGRESADO|NO LLEGO/i.test(String(nom || "")); }
  function subCita(c) {
    var cal = window.MCColor ? window.MCColor.pill(calNom(c.calendarID) || c.calendario) : e(calNom(c.calendarID) || c.calendario);
    var tip = tipoVisible(c.tipo_visible != null ? c.tipo_visible : c.tipo);
    return cal + (tip ? " · " + e(tip) : "");
  }
  function reservarWa() {
    if (window.SunsuWa && typeof window.SunsuWa.reservarVentana === "function") return window.SunsuWa.reservarVentana();
    if (window.MCWa && typeof window.MCWa.reservarVentana === "function") return window.MCWa.reservarVentana();
    try { return window.open("about:blank", "_blank"); } catch (eR) { return null; }
  }
  function abrirWaUrl(prep, vent) {
    var fn = (window.SunsuWa && window.SunsuWa.abrirUrl) || (window.MCWa && window.MCWa.abrirUrl);
    if (typeof fn === "function") { fn(prep, vent); return; }
    var mov = !!(window.matchMedia && window.matchMedia("(max-width: 860px)").matches) || /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
    var u = mov ? (prep.wa_url || "") : (prep.wa_url_web || prep.wa_url || "");
    if (!u) { if (vent) try { vent.close(); } catch (e0) {} return; }
    if (window.SunsuWa && typeof window.SunsuWa.abrirEnlace === "function") { window.SunsuWa.abrirEnlace(u, vent); return; }
    if (vent) {
      try { vent.opener = null; } catch (e1) {}
      try { vent.location = u; } catch (e2) { try { vent.location.href = u; } catch (e3) {} }
      if (/^https:\/\/wa\.me\//.test(u)) setTimeout(function () { try { vent.close(); } catch (e4) {} }, 2800);
      return;
    }
    var v = null;
    try { v = window.open(u, "_blank"); } catch (e5) { v = null; }
    if (v) {
      try { v.opener = null; } catch (e6) {}
      if (/^https:\/\/wa\.me\//.test(u)) setTimeout(function () { try { v.close(); } catch (e7) {} }, 2800);
      return;
    }
    try {
      var a = document.createElement("a");
      a.href = u; a.target = "_blank"; a.rel = "noopener";
      document.body.appendChild(a); a.click(); a.remove();
    } catch (e8) {}
  }
  function horaEje(h) { var ap = h >= 12 ? "PM" : "AM", x = h % 12; if (!x) x = 12; return x + " " + ap; }
  function leerVista() {
    try {
      var v = localStorage.getItem(LS);
      if (v === "lista" || v === "dia" || v === "semana" || v === "mes") return v;
    } catch (er) {}
    return "lista";
  }
  function guardarVista() { try { localStorage.setItem(LS, K.vista); } catch (er) {} }
  function lunes(s) { var d = dt(s), w = (d.getDay() + 6) % 7; return add(s, -w); }
  function rango() {
    if (K.vista === "semana") { var l = lunes(K.fecha); return [l, add(l, 6)]; }
    if (K.vista === "mes") { var d = dt(K.fecha), a = ymd(new Date(d.getFullYear(), d.getMonth(), 1)), b = ymd(new Date(d.getFullYear(), d.getMonth() + 1, 0)); return [a, b]; }
    return [K.fecha, K.fecha];
  }
  function titulo() {
    var r = rango(), d = dt(K.fecha);
    if (K.vista === "mes") return MESES[d.getMonth()] + " " + d.getFullYear();
    if (K.vista === "semana") { var a = dt(r[0]), b = dt(r[1]); return a.getDate() + " " + MESES[a.getMonth()].slice(0, 3) + " – " + b.getDate() + " " + MESES[b.getMonth()].slice(0, 3) + " " + b.getFullYear(); }
    var hoy = (K.meta && K.meta.hoy) || ymd(new Date()), rel = K.fecha === hoy ? "Hoy · " : K.fecha === add(hoy, 1) ? "Mañana · " : K.fecha === add(hoy, 2) ? "Pasado mañana · " : "";
    return rel + DIASL[d.getDay()] + " " + d.getDate() + " de " + MESES[d.getMonth()];
  }
  function calNom(id) { var c = ((K.meta && K.meta.calendarios) || []).find(function (x) { return String(x.id) === String(id); }); return c ? (c.persona || c.nombre) : ""; }
  function etqPill(nom) {
    if (!nom) return "";
    var l = ((K.meta && K.meta.etiquetas) || []).find(function (x) { return x.nombre === nom; }), col = COL[(l && l.color) || ""] || "#8A93A6";
    return '<span class="mcag-pill" style="color:' + col + ";border-color:" + col + '">' + e(nom) + "</span>";
  }
  function css() {
    if (window.MCConteo && window.MCConteo._css) window.MCConteo._css();
    if (document.getElementById("mcag-css")) return;
    var s = document.createElement("style"); s.id = "mcag-css";
    s.textContent = [
      ".mcag-bar{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:10px}.mcag-bar h2{margin:0 8px 0 0;font-size:1.15rem}.mcag-seg{display:inline-flex;border:1.5px solid var(--cream-d);border-radius:10px;overflow:hidden}.mcag-seg button{border:none;background:#fff;padding:6px 12px;font:inherit;font-size:.8rem;cursor:pointer;color:var(--navy-d)}.mcag-seg button.on{background:var(--navy);color:#fff}",
      ".mcag-tit{font-weight:800;color:var(--navy-d);min-width:180px;text-transform:capitalize}.mcag-pill{display:inline-block;border:1.5px solid;border-radius:999px;padding:1px 8px;font-size:.66rem;font-weight:700;white-space:nowrap}",
      ".mcag-list{display:flex;flex-direction:column;gap:6px}.mcag-c{display:grid;grid-template-columns:96px 1fr auto;gap:8px;align-items:start;background:#fff;border:1px solid var(--cream-d);border-left:4px solid var(--navy);border-radius:10px;padding:7px 10px}.mcag-acts .btn{padding:4px 9px;font-size:.74rem}.mcag-c.ok{opacity:.62}.mcag-h{font-weight:800;color:var(--navy-d)}.mcag-h small{display:block;color:var(--gray);font-weight:500}",
      ".mcag-n{font-weight:700;color:var(--navy-d);cursor:pointer;text-decoration:underline dotted}.mcag-sub{color:var(--gray);font-size:.74rem;margin-top:2px}.mcag-acts{display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end}.mcag-tag{font-size:.62rem;font-weight:800;border-radius:6px;padding:1px 6px;background:#efe9fb;color:#5d4a9c;margin-left:4px}.mcag-tag.ant{background:#e8f1f8;color:#2f5f86}.mcag-wa{background:#25D366!important;color:#fff!important;border-color:#1da851!important;font-weight:800!important}.mcag-wa.ok{background:#fff!important;color:#1a8f47!important;border-color:#25D366!important}.mcag-wa.re{background:#e9f9ef!important;color:#1a8f47!important;border-color:#25D366!important}.mcag-dias{display:inline-flex;gap:4px;flex-wrap:wrap}.mcag-dias button{border:1.5px solid var(--cream-d);background:#fff;border-radius:999px;padding:5px 11px;font:inherit;font-size:.78rem;font-weight:700;cursor:pointer;color:var(--navy-d)}.mcag-dias button.on{background:var(--navy);color:#fff;border-color:var(--navy)}.mcag-nav .mcag-tit{text-transform:none;flex:1 1 100%;font-size:.95rem}.mcag-nav{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin:0 0 8px}.mcag-pend{margin-top:10px}.mcag-pend h4{margin:0 0 6px;font-size:.82rem;color:var(--navy-d)}.mcag-wab{position:absolute;right:2px;top:2px;width:18px;height:18px;border-radius:50%;background:#25D366;color:#fff;display:flex;align-items:center;justify-content:center;box-shadow:0 0 0 1.5px #fff}.mcag-wab svg{margin:0!important}",
      ".mcag-grid{display:grid;grid-template-columns:repeat(7,1fr);gap:4px}.mcag-dh{font-size:.68rem;color:var(--gray);text-align:center;font-weight:700;text-transform:uppercase}.mcag-d{background:#fff;border:1px solid var(--cream-d);border-radius:10px;min-height:76px;padding:6px;cursor:pointer;font-size:.72rem}.mcag-d:hover{border-color:var(--navy)}.mcag-d.fuera{opacity:.4}.mcag-d.hoy{border:2px solid var(--pink,#d88aa3)}",
      ".mcag-d b{font-size:.8rem;color:var(--navy-d)}.mcag-cnt{float:right;background:var(--navy);color:#fff;border-radius:999px;padding:0 7px;font-weight:800;font-size:.7rem}.mcag-pc{display:block;color:var(--gray);font-size:.64rem;margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
      ".mcag-wk{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:6px;overflow-x:auto;max-width:100%}.mcag-wd{background:#fff;border:1px solid var(--cream-d);border-radius:10px;padding:6px;min-height:120px}.mcag-wd h4{margin:0 0 6px;font-size:.74rem;color:var(--navy-d);cursor:pointer;display:flex;justify-content:space-between}.mcag-wi{font-size:.7rem;padding:4px 5px;border-radius:7px;background:var(--cream);margin-bottom:4px;cursor:pointer;border-left:3px solid var(--navy)}.mcag-wi.ok{opacity:.55}",
      ".mcag-dlg{position:fixed;inset:0;background:rgba(20,30,50,.35);display:flex;align-items:center;justify-content:center;z-index:9999}.mcag-box{background:#fff;border-radius:14px;padding:16px;width:min(560px,94vw);max-height:90vh;overflow:auto}.mcag-box label{display:block;font-size:.78rem;color:var(--gray);margin:8px 0 3px}.mcag-box input,.mcag-box select,.mcag-box textarea{width:100%;box-sizing:border-box;padding:7px 9px;border:1.5px solid var(--cream-d);border-radius:9px;font:inherit;font-size:.84rem}",
      ".mcag-hrs{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px}.mcag-hrs button{border:1.5px solid var(--cream-d);background:#fff;border-radius:8px;padding:5px 9px;font:inherit;font-size:.78rem;cursor:pointer}.mcag-hrs button.on{background:var(--navy);color:#fff;border-color:var(--navy)}.mcag-kv{display:grid;grid-template-columns:140px 1fr;gap:4px 10px;font-size:.82rem;margin:8px 0}.mcag-kv dt{color:var(--gray)}.mcag-kv dd{margin:0}",
      ".mcag-wait{height:3px;border-radius:3px;margin:6px 0;background:linear-gradient(90deg,#EDE6D8 0%,#cfe0ef 50%,#EDE6D8 100%);background-size:200% 100%;animation:sk-shimmer 1.2s ease-in-out infinite}",
      "#mcag-root{max-width:100%;overflow-x:hidden}.mcag-seg{flex-wrap:wrap}.mcag-csel{display:flex;gap:6px;overflow-x:auto;max-width:100%;padding:0 0 8px;-webkit-overflow-scrolling:touch}.mcag-csel button{flex:0 0 auto;border:1.5px solid var(--cream-d);background:#fff;border-radius:999px;padding:5px 10px;font:inherit;font-size:.74rem;cursor:pointer;color:var(--navy-d)}.mcag-csel button.on{background:var(--navy);color:#fff;border-color:var(--navy)}",
      ".mcag-tg{display:flex;max-width:100%;overflow-x:auto;overflow-y:auto;border:1px solid var(--cream-d);border-radius:12px;background:#fff;-webkit-overflow-scrolling:touch}.mcag-gutter{flex:0 0 44px;min-width:44px;background:var(--blue-ll,#f4f1ea)}.mcag-gutter .mcag-ch{height:28px;border-bottom:1px solid var(--cream-d)}.mcag-hh{box-sizing:border-box;border-bottom:1px solid var(--cream-d);font-size:.64rem;font-weight:700;color:var(--gray);padding:2px 4px;line-height:1.2}",
      ".mcag-col{flex:1 1 0;min-width:96px;border-left:1px solid var(--cream-d);position:relative}.mcag-ch{height:28px;display:flex;align-items:center;justify-content:center;padding:0 4px;font-size:.68rem;font-weight:700;color:var(--navy-d);border-bottom:1px solid var(--cream-d);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.mcag-track{position:relative;background:repeating-linear-gradient(to bottom,#fff 0,#fff calc(var(--mcag-px,52px) - 1px),var(--cream-d) calc(var(--mcag-px,52px) - 1px),var(--cream-d) var(--mcag-px,52px))}",
      ".mcag-bl{position:absolute;left:3px;right:3px;box-sizing:border-box;border:0;border-radius:7px;padding:2px 5px;text-align:left;color:#fff;font:inherit;font-size:.66rem;line-height:1.2;cursor:pointer;overflow:hidden;box-shadow:0 1px 2px rgba(20,30,50,.18)}.mcag-bl b{display:block;font-size:.66rem;font-weight:800}.mcag-bl span{display:block;opacity:.92;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.mcag-bl.ok{opacity:.55}.mcag-now{position:absolute;left:0;right:0;height:2px;background:#d35a6a;z-index:2;pointer-events:none}",
      ".mcag-wkg{display:flex;max-width:100%;overflow-x:auto;overflow-y:auto;border:1px solid var(--cream-d);border-radius:12px;background:#fff;-webkit-overflow-scrolling:touch}.mcag-wkg .mcag-col{min-width:72px}.mcag-dot{display:inline-block;width:7px;height:7px;border-radius:50%;margin:1px 1px 0 0;vertical-align:middle}.mcag-dots{margin-top:3px;line-height:1;clear:both}.mcag-more{font-size:.58rem;color:var(--gray);font-weight:700}",
      "@media (max-width:860px){.mcag-c{grid-template-columns:72px 1fr;gap:6px;padding:6px 8px}.mcag-dias button{padding:5px 9px;font-size:.74rem}.mcag-acts{grid-column:1/-1;justify-content:flex-start}.mcag-seg button{padding:6px 8px;font-size:.72rem}.mcag-tit{min-width:0;flex:1 1 140px}.mcag-grid{gap:2px}.mcag-d{min-height:54px;padding:4px;border-radius:8px}.mcag-pc{display:none}.mcag-tg .mcag-col{min-width:0;flex:1 1 100%}.mcag-wkg .mcag-col{min-width:46px}.mcag-wkg .mcag-bl b{font-size:.58rem}.mcag-wkg .mcag-ch{font-size:.6rem;padding:0 2px}.mcag-gutter{flex:0 0 36px;min-width:36px}.mcag-hh{font-size:.58rem;padding:1px 2px}}",
    ].join("");
    document.head.appendChild(s);
  }
  /* DEV-96 (Emilia 12/12/2026, «Agenda con esqueleto gris»): la Agenda abre al instante con los últimos datos conocidos
     (memoria + localStorage, UNA caché por usuario) y se actualiza por detrás sin parpadeo (stale-while-revalidate).
     La caché la borra index.html al cerrar sesión o cambiar de usuario (sunsuCacheLimpiar) y además la clave lleva la cuenta. */
  var LSP = "sunsu.rc.agenda.", MAX_EDAD = 24 * 3600 * 1000, MAX_ENT = 12, MAX_CHARS = 450000;
  var MEM = { c: "", meta: null, ent: {}, cargado: false }, PRE = { t: 0, p: null }, tPersist = 0;
  function cuenta() { try { return typeof window.sunsuCuentaCache === "function" ? String(window.sunsuCuentaCache() || "") : ""; } catch (x) { return ""; } }
  function limpiarMem() {
    MEM = { c: "", meta: null, ent: {}, cargado: false };
    K.meta = null; K.citas = []; K.porDia = {}; K.err = ""; K.aviso = ""; K.cal = ""; K.col = ""; K.fecha = ""; K.cargando = false; K.seq++;
  }
  function ensureCuenta() {
    var c = cuenta();
    if (MEM.c !== c) { limpiarMem(); MEM.c = c; }
    if (c && !MEM.cargado) {
      MEM.cargado = true;
      try {
        var j = JSON.parse(localStorage.getItem(LSP + c) || "null");
        if (j && typeof j === "object") { MEM.meta = j.meta || null; MEM.ent = j.ent || {}; }
      } catch (x) {}
    }
    return c;
  }
  function persistir() {
    if (!MEM.c || tPersist) return;
    tPersist = setTimeout(function () {
      tPersist = 0;
      if (!MEM.c) return;
      try {
        var ks = Object.keys(MEM.ent).sort(function (a, b) { return MEM.ent[b].t - MEM.ent[a].t; }).slice(0, MAX_ENT), ent = {}, n = 0;
        ks.forEach(function (k) { var sz = JSON.stringify(MEM.ent[k]).length; if (n + sz <= MAX_CHARS) { ent[k] = MEM.ent[k]; n += sz; } });
        localStorage.setItem(LSP + MEM.c, JSON.stringify({ meta: MEM.meta, ent: ent }));
      } catch (x) {}
    }, 250);
  }
  function kEnt(cal, d, h) { return String(cal || "") + "|" + d + "|" + h; }
  function guardarEnt(cal, d, h, resp) {
    if (!MEM.c || !resp || resp.error) return;
    MEM.ent[kEnt(cal, d, h)] = { t: Date.now(), d: { citas: resp.citas || [], porDia: resp.porDia || {}, aviso: resp.aviso || "" } };
    persistir();
  }
  function leerEnt(cal, d, h) {
    var x = MEM.c ? MEM.ent[kEnt(cal, d, h)] : null;
    return x && x.d && Date.now() - x.t < MAX_EDAD ? x : null;
  }
  function guardarMeta(m) { if (!MEM.c || !m || m.error) return; m._t = Date.now(); MEM.meta = m; persistir(); }
  function invalidar() { MEM.ent = {}; persistir(); }
  function metaVigente(m) {
    // El «hoy» de una meta guardada ayer ya no sirve: si no es de este día, se usa el de este dispositivo hasta que llegue la fresca.
    if (!m) return null;
    var h = ymd(new Date());
    if (m._t && ymd(new Date(m._t)) !== h) m = Object.assign({}, m, { hoy: h });
    return m;
  }
  function firma(o) { try { return JSON.stringify([o.citas || [], o.porDia || {}, o.aviso || ""]); } catch (x) { return String(Math.random()); } }
  function aplicarResp(d) { K.err = d && d.error ? d.error : ""; K.aviso = (d && d.aviso) || ""; K.citas = (d && d.citas) || []; K.porDia = (d && d.porDia) || {}; }
  async function traer() {
    var r = rango(), cal = K.cal || "";
    var d = await api("ag_citas", { desde: r[0], hasta: r[1], calendarID: cal });
    if (d && !d.error) guardarEnt(cal, r[0], r[1], d);
    return d;
  }
  async function cargar() { aplicarResp(await traer()); K.cargando = false; }
  function repintar() {
    var root = document.getElementById("mcag-root"); if (!root) return;
    var m = K.main && K.main.contains && K.main.contains(root) ? K.main : root.parentNode;
    root.outerHTML = html(); wire(m);
  }
  // Pide los datos por detrás y repinta SOLO si cambiaron (sin parpadeo). seq: si la persona ya cambió de día/vista, la respuesta vieja se ignora.
  function revalidar() {
    var seq = ++K.seq;
    return traer().then(function (d) {
      if (seq !== K.seq) return;
      var tenia = !K.cargando;
      if (!d || d.error) { if (K.cargando) { aplicarResp(d); K.cargando = false; repintar(); } return; }
      var igual = tenia && firma(d) === firma({ citas: K.citas, porDia: K.porDia, aviso: K.aviso }) && !K.err;
      K.cargando = false;
      if (igual) return;
      aplicarResp(d); repintar();
    }).catch(function () {});
  }
  function revalidarMeta() {
    return api("ag_meta", {}).then(function (m) {
      if (!m || m.error || cuenta() !== MEM.c) return;
      var antes = JSON.stringify(K.meta && Object.assign({}, K.meta, { _t: 0, hoy: 0 })), ahora = Object.assign({}, m, { _t: 0, hoy: 0 });
      guardarMeta(m);
      if (K.meta && JSON.stringify(ahora) !== antes) { var hoyAnt = K.meta.hoy; K.meta = m; if (hoyAnt !== m.hoy && K.fecha === hoyAnt) K.fecha = m.hoy; repintar(); }
      else if (K.meta) K.meta._t = m._t;
    }).catch(function () {});
  }
  async function render(route) {
    css();
    var c = ensureCuenta();
    if (!K.fecha) K.fecha = ymd(new Date());
    if (!K._vistaIni) { K.vista = leerVista(); K._vistaIni = true; }
    if (!K.meta && MEM.meta) { K.meta = metaVigente(MEM.meta); K.fecha = K.meta.hoy || K.fecha; }
    if (!K.meta) {
      // Primera vez sin caché: meta y citas EN PARALELO (antes iban una detrás de la otra).
      var rg0 = rango(), cal0 = K.cal || "";
      var pm = api("ag_meta", {}), pc = api("ag_citas", { desde: rg0[0], hasta: rg0[1], calendarID: cal0 });
      var m = await pm;
      if (!m || m.error) { pc.catch(function () {}); return '<p class="err">' + e((m && m.error) || "No se pudo cargar la Agenda") + "</p>"; }
      guardarMeta(m); K.meta = m; K.fecha = m.hoy || K.fecha;
      var rg1 = rango(), d0 = (rg1[0] === rg0[0] && rg1[1] === rg0[1]) ? await pc : null;
      if (!d0) { pc.catch(function () {}); d0 = await traer(); } else if (!d0.error) guardarEnt(cal0, rg0[0], rg0[1], d0);
      aplicarResp(d0); K.cargando = false;
      return html();
    }
    var r = rango(), hit = leerEnt(K.cal || "", r[0], r[1]);
    if (hit) { aplicarResp(hit.d); K.cargando = false; }
    else { aplicarResp(null); K.cargando = true; }
    revalidar();
    if (!K.meta._t || Date.now() - K.meta._t > 600000) revalidarMeta();
    return html();
  }
  // Precarga en segundo plano (al abrir la app y al volver al foco): meta + hoy / mañana / pasado mañana en UNA llamada.
  function precargar() {
    var c = ensureCuenta(); if (!c) return Promise.resolve();
    if (PRE.p) return PRE.p;
    if (Date.now() - PRE.t < 30000) return Promise.resolve();
    PRE.t = Date.now();
    var mv = metaVigente(MEM.meta);
    var hoy = (mv && mv.hoy) || ymd(new Date());
    var necesitaMeta = !MEM.meta || !MEM.meta._t || Date.now() - MEM.meta._t > 600000;
    PRE.p = Promise.all([
      necesitaMeta ? api("ag_meta", {}) : null,
      api("ag_citas", { desde: hoy, hasta: add(hoy, 2), calendarID: "" })
    ]).then(function (res) {
      if (cuenta() !== c) return;
      if (res[0] && !res[0].error) guardarMeta(res[0]);
      var d = res[1];
      if (!d || d.error) return;
      for (var i = 0; i < 3; i++) {
        var dia = add(hoy, i), pd = {};
        if (d.porDia && d.porDia[dia]) pd[dia] = d.porDia[dia];
        guardarEnt("", dia, dia, { citas: (d.citas || []).filter(function (x) { return x.fecha === dia; }), porDia: pd, aviso: d.aviso || "" });
      }
    }).catch(function () {}).then(function () { PRE.p = null; });
    return PRE.p;
  }
  function citaCard(c) {
    var M = K.meta, hoy = M.hoy, puedeTk = !c.ticket && !c.atendida && c.fecha <= hoy && c.fecha >= add(hoy, -2);
    var acts = [];
    if (c.ticket) acts.push('<button class="btn ghost small" type="button" data-tk="' + e(c.ticket) + '">Ver ticket</button>');
    else if (puedeTk) acts.push('<button class="btn small" type="button" data-crear="' + e(c.id) + '">Crear ticket</button>');
    if (!c.atendida && c.fecha <= hoy && c.etiqueta !== "NO LLEGO") acts.push('<button class="btn ghost small" type="button" data-etq="NO LLEGO" data-id="' + e(c.id) + '">No llegó</button>');
    if (M.puede.mover && !c.atendida && c.fecha >= hoy) {
      var conf = c.etiqueta === "CONFIRMADA", cerrada = etqCerrada(c.etiqueta) && !conf;
      if ((M.puede.whatsapp !== false) && !cerrada) {
        if (conf) acts.push('<button class="btn small mcag-wa re" type="button" data-wa="' + e(c.id) + '" data-re="1">' + WA_SVG + "Reconfirmar</button>");
        else acts.push('<button class="btn small mcag-wa' + (c.wa_enviado ? " ok" : "") + '" type="button" data-wa="' + e(c.id) + '">' + WA_SVG + (c.wa_enviado ? "Enviado ✓" : "WhatsApp") + "</button>");
      }
      if (!conf && !cerrada) acts.push('<button class="btn ghost small" type="button" data-etq="CONFIRMADA" data-id="' + e(c.id) + '">Confirmó</button>');
      acts.push('<button class="btn ghost small" type="button" data-mover="' + e(c.id) + '">Mover</button>');
      acts.push('<button class="btn ghost small" type="button" data-cancel="' + e(c.id) + '" style="color:#b2452a">Cancelar</button>');
    }
    return '<div class="mcag-c' + (c.atendida ? " ok" : "") + '" style="border-left-color:' + (c.nueva ? "#7C6BB0" : "#3E7CB1") + '"><div class="mcag-h">' + e(hora(c.datetime)) + "<small>" + e(c.duracion ? c.duracion + " min" : "") + "</small></div>" +
      '<div><span class="mcag-n" data-ver="' + e(c.id) + '">' + e((c.nombre + " " + c.apellido).trim() || "Sin nombre") + "</span>" + (c.nueva ? '<span class="mcag-tag">Nueva</span> ' : "") + etqPill(c.etiqueta) +
      '<div class="mcag-sub">' + subCita(c) + "</div>" + (c.notas ? '<div class="mcag-sub">📝 ' + e(c.notas) + "</div>" : "") + "</div>" +
      '<div class="mcag-acts">' + acts.join("") + "</div></div>";
  }
  function vistaLista() {
    if (K.cargando) return '<div class="mcag-wait" aria-hidden="true"></div>';
    if (!K.citas.length) return '<div class="mccf-card mccf-sub" style="text-align:center;padding:24px">Sin citas para ' + e(titulo().replace(/^(Hoy|Mañana|Pasado mañana) · /, "")) + '.</div>';
    return '<div class="mcag-list">' + K.citas.map(citaCard).join("") + "</div>";
  }
  function esMovil() { return !!(window.matchMedia && window.matchMedia("(max-width: 860px)").matches); }
  function calsVisibles() {
    var L = ((K.meta && K.meta.calendarios) || []).slice();
    if (K.cal) L = L.filter(function (c) { return String(c.id) === String(K.cal); });
    if (!L.length) {
      var seen = {};
      (K.citas || []).forEach(function (c) {
        var id = String(c.calendarID || "");
        if (id && !seen[id]) { seen[id] = 1; L.push({ id: c.calendarID, nombre: c.calendario || calNom(c.calendarID), persona: calNom(c.calendarID) }); }
      });
    }
    return L;
  }
  function colorCal(id) {
    var nom = calNom(id);
    if (window.MCColor && window.MCColor.color) { var c = window.MCColor.color(nom); if (c) return c; }
    if (typeof colorCosm === "function") return colorCosm(nom) || "#3E7CB1";
    return "#3E7CB1";
  }
  function inkDe(hex) {
    var n = parseInt(String(hex || "").replace("#", "").slice(0, 6), 16);
    if (isNaN(n)) return "#fff";
    var r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    return (0.299 * r + 0.587 * g + 0.114 * b) > 160 ? "#1f2d3d" : "#fff";
  }
  function arcoHoras(citas) {
    var a = 8, b = 20;
    (citas || []).forEach(function (c) {
      var s = minutos(c.datetime), e2 = s + (Number(c.duracion) || 60);
      if (s / 60 < a) a = Math.max(6, Math.floor(s / 60));
      if (e2 / 60 > b) b = Math.min(22, Math.ceil(e2 / 60));
    });
    if (b <= a) b = a + 1;
    return [a, b];
  }
  function bloqueHtml(c, h0, px, extra) {
    var s = minutos(c.datetime), dur = Number(c.duracion) || 60;
    var top = ((s - h0 * 60) / 60) * px, ht = Math.max(16, (dur / 60) * px - 2);
    var col = colorCal(c.calendarID), ink = inkDe(col);
    var nom = (c.nombre + " " + ((c.apellido || "").split(" ")[0] || "")).trim() || "Sin nombre";
    var wab = puedeWa(c) && !c.wa_enviado ? '<span class="mcag-wab" role="button" title="WhatsApp de confirmación" data-wa="' + e(c.id) + '">' + WA_SVG.replace('width="14" height="14"', 'width="11" height="11"') + "</span>" : "";
    return '<button type="button" class="mcag-bl' + (c.atendida ? " ok" : "") + '" data-ver="' + e(c.id) + '" style="top:' + top + "px;height:" + ht + "px;background:" + col + ";color:" + ink + ";" + (extra || "") + '" title="' + e(hora(c.datetime) + " · " + nom + " · " + (tipoVisible(c.tipo_visible != null ? c.tipo_visible : c.tipo) || "") + (c.duracion ? " · " + c.duracion + " min" : "")) + '"><b>' + e(hora(c.datetime)) + "</b>" + (ht >= 28 ? "<span>" + e(nom) + "</span>" : "") + (ht >= 42 && tipoVisible(c.tipo_visible != null ? c.tipo_visible : c.tipo) ? "<span>" + e(tipoVisible(c.tipo_visible != null ? c.tipo_visible : c.tipo)) + "</span>" : "") + wab + "</button>";
  }
  function lineaAhora(h0, h1, px, fecha) {
    var hoy = (K.meta && K.meta.hoy) || ymd(new Date());
    if (fecha !== hoy) return "";
    var n = new Date(), m = n.getHours() * 60 + n.getMinutes();
    if (m < h0 * 60 || m > h1 * 60) return "";
    return '<div class="mcag-now" style="top:' + (((m - h0 * 60) / 60) * px) + 'px"></div>';
  }
  function selectorCals(cals, actual) {
    if (!esMovil() || cals.length <= 1) return "";
    return '<div class="mcag-csel" role="tablist" aria-label="Cosmetóloga">' + cals.map(function (c) {
      var id = String(c.id);
      return '<button type="button" data-col="' + e(id) + '" class="' + (id === String(actual) ? "on" : "") + '">' + e(c.persona || c.nombre) + "</button>";
    }).join("") + "</div>";
  }
  function vistaDia() {
    var todas = calsVisibles(), cals = todas.slice(), citas = (K.citas || []).filter(function (c) { return !c.fecha || c.fecha === K.fecha; });
    if (esMovil() && todas.length > 1) {
      if (!K.col || !todas.some(function (c) { return String(c.id) === String(K.col); })) K.col = String(todas[0].id);
      cals = todas.filter(function (c) { return String(c.id) === String(K.col); });
    }
    var span = arcoHoras(citas), h0 = span[0], h1 = span[1], px = 52, alto = (h1 - h0) * px;
    var ejes = "";
    for (var h = h0; h < h1; h++) ejes += '<div class="mcag-hh" style="height:' + px + 'px">' + e(horaEje(h)) + "</div>";
    var cols = (cals.length ? cals : [{ id: "", nombre: "Agenda" }]).map(function (cal) {
      var items = cals.length ? citas.filter(function (c) { return String(c.calendarID) === String(cal.id); }) : citas;
      var bl = items.map(function (c) { return bloqueHtml(c, h0, px); }).join("");
      return '<div class="mcag-col"><div class="mcag-ch">' + (window.MCColor ? window.MCColor.pill(cal.persona || cal.nombre || "") : e(cal.persona || cal.nombre || "—")) + "</div>" +
        '<div class="mcag-track" style="height:' + alto + "px;--mcag-px:" + px + 'px">' + bl + lineaAhora(h0, h1, px, K.fecha) + "</div></div>";
    }).join("");
    var pend = porConfirmar(citas);
    return selectorCals(todas, K.col) + '<div class="mcag-tg" style="--mcag-px:' + px + 'px"><div class="mcag-gutter"><div class="mcag-ch"></div>' + ejes + "</div>" + cols + "</div>" +
      (pend.length ? '<div class="mcag-pend"><h4>Por confirmar · ' + pend.length + '</h4><div class="mcag-list">' + pend.map(citaCard).join("") + "</div></div>" : "");
  }

  function puedeWa(c) {
    var M = K.meta || {};
    return !!(M.puede && M.puede.mover && M.puede.whatsapp !== false && !c.atendida && c.fecha >= M.hoy && !etqCerrada(c.etiqueta));
  }
  function porConfirmar(citas) { return (citas || []).filter(puedeWa).sort(function (a, b) { return minutos(a.datetime) - minutos(b.datetime); }); }
  function porCal(d) {
    var cnt = K.porDia[d] || {}, cals = (K.meta.calendarios || []).filter(function (c) { return cnt[String(c.id)]; });
    return cals.map(function (c) { return '<span class="mcag-pc">' + e(c.nombre) + ": " + cnt[String(c.id)] + "</span>"; }).join("");
  }
  function vistaSemana() {
    var todas = calsVisibles(), cals = todas.slice(), l = rango()[0];
    if (esMovil() && todas.length > 1) {
      if (!K.col || !todas.some(function (c) { return String(c.id) === String(K.col); })) K.col = String(todas[0].id);
      cals = todas.filter(function (c) { return String(c.id) === String(K.col); });
    }
    var citas = K.citas || [], span = arcoHoras(citas), h0 = span[0], h1 = span[1], px = esMovil() ? 36 : 44, alto = (h1 - h0) * px;
    var ejes = "";
    for (var h = h0; h < h1; h++) ejes += '<div class="mcag-hh" style="height:' + px + 'px">' + e(horaEje(h)) + "</div>";
    var cols = "";
    for (var i = 0; i < 7; i++) {
      var d = add(l, i), x = dt(d);
      var items = citas.filter(function (c) { return c.fecha === d && (!cals.length || cals.some(function (cal) { return String(cal.id) === String(c.calendarID); })); });
      items.sort(function (a, b) { return minutos(a.datetime) - minutos(b.datetime); });
      var used = [];
      var bl = items.map(function (c) {
        var s = minutos(c.datetime), e2 = s + (Number(c.duracion) || 60), lane = 0;
        for (; lane < 6; lane++) {
          if (!used[lane] || used[lane] <= s) { used[lane] = e2; break; }
        }
        var lanes = Math.max(1, used.length);
        var left = (lane * (100 / Math.max(lanes, lane + 1)));
        var width = (100 / Math.max(lanes, lane + 1)) - 1;
        return bloqueHtml(c, h0, px, "left:" + left + "%;width:" + width + "%;right:auto");
      }).join("");
      cols += '<div class="mcag-col"><div class="mcag-ch" data-dia="' + d + '">' + DIAS[x.getDay()] + " " + x.getDate() + (items.length ? " · " + items.length : "") + "</div>" +
        '<div class="mcag-track" style="height:' + alto + "px;--mcag-px:" + px + 'px">' + bl + lineaAhora(h0, h1, px, d) + "</div></div>";
    }
    return selectorCals(todas, K.col) + '<div class="mcag-wkg" style="--mcag-px:' + px + 'px"><div class="mcag-gutter"><div class="mcag-ch"></div>' + ejes + "</div>" + cols + "</div>";
  }
  function vistaMes() {
    var r = rango(), ini = lunes(r[0]), h = DIAS.slice(1).concat(DIAS[0]).map(function (d) { return '<div class="mcag-dh">' + d + "</div>"; }).join(""), hoy = K.meta.hoy, mes = r[0].slice(0, 7);
    for (var d = ini, i = 0; i < 42; i++, d = add(d, 1)) {
      if (i >= 35 && d.slice(0, 7) !== mes) break;
      var n = (K.porDia[d] || {}).total || 0;
      var dots = (K.citas || []).filter(function (c) { return c.fecha === d; }).slice(0, 4).map(function (c) {
        return '<i class="mcag-dot" style="background:' + colorCal(c.calendarID) + '" title="' + e(hora(c.datetime) + " · " + ((c.nombre || "") + " " + (c.apellido || "")).trim()) + '"></i>';
      }).join("");
      var extra = n > 4 ? '<span class="mcag-more">+' + (n - 4) + "</span>" : "";
      h += '<div class="mcag-d' + (d.slice(0, 7) !== mes ? " fuera" : "") + (d === hoy ? " hoy" : "") + '" data-dia="' + d + '"><b>' + dt(d).getDate() + "</b>" + (n ? '<span class="mcag-cnt">' + n + "</span>" : "") + (dots ? '<div class="mcag-dots">' + dots + extra + "</div>" : "") + (esMovil() ? "" : porCal(d)) + "</div>";
    }
    return '<div class="mcag-grid">' + h + "</div>";
  }
  function navDias() {
    if (K.vista !== "lista" && K.vista !== "dia") return "";
    var hoy = K.meta.hoy;
    return '<div class="mcag-nav"><button class="btn ghost small" type="button" data-mov="-1" aria-label="Día anterior">‹</button>' +
      '<div class="mcag-dias">' + [[0, "Hoy"], [1, "Mañana"], [2, "Pasado mañana"]].map(function (x) { return '<button type="button" data-rel="' + x[0] + '" class="' + (K.fecha === add(hoy, x[0]) ? "on" : "") + '">' + x[1] + "</button>"; }).join("") + "</div>" +
      '<button class="btn ghost small" type="button" data-mov="1" aria-label="Día siguiente">›</button>' +
      '<span class="mcag-tit">' + e(titulo().replace(/^(Hoy|Mañana|Pasado mañana) · /, "")) + "</span></div>";
  }
  function html() {
    var M = K.meta, todos = M.nivel === "todos", tot = K.citas.length;
    return '<div id="mcag-root"><div class="mcag-bar"><h2>Agenda</h2>' +
      '<div class="mcag-seg">' + [["lista", "Lista"], ["dia", "Día"], ["semana", "Semana"], ["mes", "Mes"]].map(function (v) { return '<button type="button" data-vista="' + v[0] + '" class="' + (K.vista === v[0] ? "on" : "") + '">' + v[1] + "</button>"; }).join("") + "</div>" +
      (K.vista === "lista" || K.vista === "dia" ? "" : '<button class="btn ghost small" type="button" data-mov="-1">‹</button><button class="btn ghost small" type="button" data-mov="0">Hoy</button><button class="btn ghost small" type="button" data-mov="1">›</button><span class="mcag-tit">' + e(titulo()) + "</span>") +
      '<span class="mccf-sub">' + (K.cargando ? "" : tot + " cita" + (tot !== 1 ? "s" : "")) + "</span><span style=\"flex:1\"></span>" +
      (todos && (M.calendarios || []).length > 1 ? '<select id="mcag-cal" style="padding:6px 8px;border:1.5px solid var(--cream-d);border-radius:9px;font:inherit;font-size:.8rem"><option value="">Todas las cosmetólogas</option>' + M.calendarios.map(function (c) { return '<option value="' + e(c.id) + '"' + (String(K.cal) === String(c.id) ? " selected" : "") + ">" + e(c.persona || c.nombre) + (c.activo ? "" : " (inactivo)") + "</option>"; }).join("") + "</select>" : "") +
      (M.puede.agendar ? '<button class="btn small" type="button" id="mcag-nueva">+ Agendar</button>' : "") +
      (M.admin ? '<button class="btn ghost small" type="button" id="mcag-ing" title="Pone INGRESADO Y COMP en las citas de tickets conciliados (como la conciliación vieja)">Marcar ingresados</button><button class="btn ghost small" type="button" id="mcag-cals">Calendarios</button>' : "") + "</div>" +
      navDias() +
      (K.err ? '<p class="err">' + e(K.err) + "</p>" : "") + (K.aviso ? '<p class="mccf-note">' + e(K.aviso) + "</p>" : "") +
      (K.vista === "mes" ? vistaMes() : K.vista === "semana" ? vistaSemana() : K.vista === "dia" ? vistaDia() : vistaLista()) + "</div>";
  }
  function dlg(inner) { var b = document.createElement("div"); b.className = "mcag-dlg"; b.innerHTML = '<div class="mcag-box">' + inner + "</div>"; document.body.appendChild(b); b.addEventListener("click", function (ev) { if (ev.target === b || ev.target.closest("[data-x]")) b.remove(); }); return b; }
  // fresco=true tras guardar algo (mover, cancelar, etiquetar...): se piden datos nuevos y se invalida la caché.
  // fresco=false al navegar (día, vista, cosmetóloga): se pinta YA con la caché y se actualiza por detrás.
  async function refrescar(main, fresco) {
    K.main = main;
    if (fresco) { invalidar(); K.seq++; await cargar(); repintar(); return; }
    var r = rango(), hit = leerEnt(K.cal || "", r[0], r[1]);
    if (hit) { aplicarResp(hit.d); K.cargando = false; } else { aplicarResp(null); K.cargando = true; }
    repintar();
    revalidar();
  }
  function crearTicket(c, ficha) {
    sessionStorage.setItem("ag.tk", JSON.stringify({ id: c.id, nombre: c.nombre, apellido: c.apellido, cedula: (ficha && ficha.cedula) || "", fecha: String(c.datetime || "").slice(0, 10) }));
    go("#/doc/ov");
  }
  async function verCita(main, id) {
    // DEV-96: el diálogo abre YA con lo que la lista ya trae; el detalle (teléfono, ficha) entra por detrás.
    var base0 = (K.citas || []).find(function (x) { return String(x.id) === String(id); });
    var b = dlg(base0 ? '<p class="mccf-sub">' + e(((base0.nombre || "") + " " + (base0.apellido || "")).trim()) + " · " + e(hora(base0.datetime)) + "</p>" : '<p class="mccf-sub"></p>');
    var r = await api("ag_cita", { id: id });
    if (!r || r.error) { b.querySelector(".mcag-box").innerHTML = '<p class="err">' + e((r && r.error) || "No se pudo") + '</p><button class="btn ghost small" data-x>Cerrar</button>'; return; }
    var c = r.cita, f = c.ficha;
    var kv = function (k, v) { return v ? "<dt>" + e(k) + "</dt><dd>" + e(v) + "</dd>" : ""; };
    b.querySelector(".mcag-box").innerHTML = '<div style="display:flex;justify-content:space-between;gap:8px"><h3 style="margin:0">' + e(c.nombre + " " + c.apellido) + '</h3><button class="btn ghost small" data-x>×</button></div>' +
      '<div class="mcag-sub">' + e(hora(c.datetime)) + " · " + e(c.duracion + " min") + " · " + subCita(c) + " " + etqPill(c.etiqueta) + "</div>" +
      '<dl class="mcag-kv">' + kv("Teléfono", c.telefono) + kv("Email", c.email) + kv("Notas", c.notas) + (c.forms || []).map(function (x) { return kv(x.campo, x.valor); }).join("") + "</dl>" +
      (f ? '<b style="font-size:.84rem">Ficha de registro</b><dl class="mcag-kv">' + kv("CI", f.cedula) + kv("Tipo de piel", f.tipoPiel) + kv("Alergias", f.alergias) + kv("Medicación", f.medicacion) + kv("Autoriza fotos", f.autorizaFotos) + "</dl>" : '<p class="mccf-note">No encontré una ficha de registro única para este nombre (no se usa el teléfono como cédula).</p>') +
      '<div class="mccf-acts" style="display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end;margin-top:10px">' + (f ? '<button class="btn ghost small" type="button" data-ficha="' + e(f.clienteKey) + '">Abrir ficha</button>' : "") +
      (c.ticket ? '<button class="btn ghost small" type="button" data-tk="' + e(c.ticket) + '">Ver ticket</button>' : '<button class="btn small" type="button" data-crear2>Crear ticket</button>') + "</div>";
    var fb = b.querySelector("[data-ficha]"); if (fb) fb.onclick = function () { b.remove(); go("#/m/clientes/c/" + encodeURIComponent(fb.getAttribute("data-ficha"))); };
    var tb = b.querySelector("[data-tk]"); if (tb) tb.onclick = function () { b.remove(); sessionStorage.setItem("mctk.volver", "#/m/agenda"); go("#/m/tickets/t/" + encodeURIComponent(tb.getAttribute("data-tk"))); };
    var cb = b.querySelector("[data-crear2]"); if (cb) cb.onclick = function () { b.remove(); crearTicket(c, f); };
  }
  function horasUI(box, sel) {
    var tipo = box.querySelector("#ag-tipo").value, fecha = box.querySelector("#ag-fecha").value, cal = box.querySelector("#ag-calsel").value, out = box.querySelector("#ag-hrs");
    if (!tipo || !fecha) { out.innerHTML = '<span class="mccf-sub">Elige tipo y fecha</span>'; return; }
    out.innerHTML = '<span class="mccf-sub">Buscando horarios…</span>';
    api("ag_disponibilidad", { tipoID: tipo, fecha: fecha, calendarID: cal }).then(function (r) {
      if (!r || r.error) { out.innerHTML = '<span class="err">' + e((r && r.error) || "Sin horarios") + "</span>"; return; }
      out.innerHTML = r.horas.length ? r.horas.map(function (h) { return '<button type="button" data-h="' + e(h.time) + '">' + e(hora(h.time)) + "</button>"; }).join("") : '<span class="mccf-sub">No hay horarios libres ese día. Puedes escribir la hora a mano abajo.</span>';
      out.onclick = function (ev) { var x = ev.target.closest("[data-h]"); if (!x) return; out.querySelectorAll("button").forEach(function (y) { y.classList.toggle("on", y === x); }); sel.v = x.getAttribute("data-h"); box.querySelector("#ag-hman").value = hm24(sel.v); };
    });
  }
  function horaFinal(box, sel) {
    var man = box.querySelector("#ag-hman").value, f = box.querySelector("#ag-fecha").value;
    if (sel.v && hm24(sel.v) === man) return sel.v;
    return man && f ? f + "T" + man + ":00-0500" : "";
  }
  function dlgAgendar(main, base) {
    var M = K.meta, sel = { v: "" }, editar = !!base;
    var b = dlg('<div style="display:flex;justify-content:space-between"><h3 style="margin:0">' + (editar ? "Mover cita de " + e(base.nombre) : "Agendar cita") + '</h3><button class="btn ghost small" data-x>×</button></div>' +
      '<label>Tipo de cita</label><select id="ag-tipo"' + (editar ? " disabled" : "") + ">" + (M.tipos || []).map(function (t) { return '<option value="' + e(t.id) + '"' + (editar && String(base.tipoID) === String(t.id) ? " selected" : "") + ">" + e(t.nombre) + " · " + e(t.duracion) + " min</option>"; }).join("") + "</select>" +
      '<label>Cosmetóloga</label><select id="ag-calsel">' + (M.calendarios || []).filter(function (c) { return c.activo; }).map(function (c) { return '<option value="' + e(c.id) + '"' + ((editar ? String(base.calendarID) : String(K.cal)) === String(c.id) ? " selected" : "") + ">" + e(c.persona || c.nombre) + "</option>"; }).join("") + "</select>" +
      '<label>Fecha</label><input type="date" id="ag-fecha" value="' + e(editar ? base.fecha : K.fecha) + '"><div class="mcag-hrs" id="ag-hrs"></div><label>Hora</label><input type="time" id="ag-hman">' +
      (editar ? "" : '<label>Nombre</label><input id="ag-nom"><label>Apellido</label><input id="ag-ape"><label>Teléfono (opcional)</label><input id="ag-tel" inputmode="tel"><label>Email (opcional)</label><input id="ag-mail" type="email"><label>Notas</label><textarea id="ag-notas" rows="2"></textarea>' +
        ((M.addons || []).length ? '<label>Extras</label><div>' + M.addons.map(function (a) { return '<label style="display:inline-flex;gap:4px;margin:2px 10px 2px 0;color:var(--navy-d)"><input type="checkbox" value="' + e(a.id) + '" style="width:auto"> ' + e(a.nombre) + "</label>"; }).join("") + "</div>" : "")) +
      '<label style="display:flex;gap:6px;align-items:center;color:var(--navy-d)"><input type="checkbox" id="ag-avisar" style="width:auto"> Enviar correo de Acuity a la clienta</label>' +
      '<p class="err" id="ag-err"></p><div style="display:flex;gap:8px;justify-content:flex-end"><button class="btn ghost small" data-x>Cancelar</button><button class="btn small" type="button" id="ag-ok">' + (editar ? "Mover" : "Agendar") + "</button></div>");
    var box = b.querySelector(".mcag-box");
    ["#ag-tipo", "#ag-fecha", "#ag-calsel"].forEach(function (q) { var _el = box.querySelector(q); if (_el) _el.onchange = function () { sel.v = ""; horasUI(box, sel); }; });
    horasUI(box, sel);
    var _el = box.querySelector("#ag-ok"); if (_el) _el.onclick = async function () {
      var err = box.querySelector("#ag-err"), when = horaFinal(box, sel); err.textContent = "";
      if (!when) { err.textContent = "Elige la hora"; return; }
      var r;
      if (editar) r = await api("ag_reagendar", { id: base.id, datetime: when, calendarID: box.querySelector("#ag-calsel").value, avisar: box.querySelector("#ag-avisar").checked });
      else r = await api("ag_crear", { tipoID: box.querySelector("#ag-tipo").value, calendarID: box.querySelector("#ag-calsel").value, datetime: when, nombre: box.querySelector("#ag-nom").value, apellido: box.querySelector("#ag-ape").value, telefono: box.querySelector("#ag-tel").value, email: box.querySelector("#ag-mail").value, notas: box.querySelector("#ag-notas").value, avisar: box.querySelector("#ag-avisar").checked, addonIDs: [].slice.call(box.querySelectorAll("input[type=checkbox][value]")).filter(function (x) { return x.checked; }).map(function (x) { return x.value; }) });
      if (!r || r.error) { err.textContent = (r && r.error) || "No se pudo"; return; }
      b.remove(); toast2(editar ? "Cita movida" : "Cita agendada"); K.fecha = box.querySelector("#ag-fecha").value || K.fecha; refrescar(main, true);
    };
  }
  function dlgCalendarios(main) {
    var M = K.meta;
    var b = dlg('<div style="display:flex;justify-content:space-between"><h3 style="margin:0">Calendarios de Acuity</h3><button class="btn ghost small" data-x>×</button></div><p class="mccf-sub">Enlaza cada calendario con la persona del spa (nombre completo como en Usuarios). La cosmetóloga ve solo el suyo.</p>' +
      (M.calendarios || []).map(function (c) { return '<div class="mccf-card" style="padding:8px;margin:6px 0" data-cal="' + e(c.id) + '"><b>' + e(c.nombre) + '</b> <span class="mccf-sub">#' + e(c.id) + (c.enAcuity ? "" : " · ya no está en Acuity") + '</span><label>Persona</label><input data-f="persona" value="' + e(c.persona) + '"><label style="display:flex;gap:6px;align-items:center;color:var(--navy-d)"><input type="checkbox" data-f="activo" style="width:auto"' + (c.activo ? " checked" : "") + "> Activo para agendar</label></div>"; }).join("") +
      '<p class="err" id="ag-cerr"></p><div style="display:flex;gap:8px;justify-content:flex-end"><button class="btn ghost small" data-x>Cerrar</button><button class="btn small" type="button" id="ag-cok">Guardar</button></div>');
    var _el = b.querySelector("#ag-cok"); if (_el) _el.onclick = async function () {
      var cards = b.querySelectorAll("[data-cal]");
      for (var i = 0; i < cards.length; i++) {
        var x = cards[i], r = await api("ag_calendario_guardar", { calendarID: x.getAttribute("data-cal"), nombre: (M.calendarios.find(function (c) { return String(c.id) === x.getAttribute("data-cal"); }) || {}).nombre, persona: x.querySelector('[data-f="persona"]').value, activo: x.querySelector('[data-f="activo"]').checked });
        if (!r || r.error) { b.querySelector("#ag-cerr").textContent = (r && r.error) || "No se pudo"; return; }
      }
      b.remove(); K.meta = null; MEM.meta = null; invalidar(); toast2("Calendarios guardados"); draw();
    };
  }
  function wire(main) {
    var root = main.querySelector("#mcag-root"); if (!root) return;
    K.main = main;
    root.querySelectorAll("[data-vista]").forEach(function (x) { x.onclick = function () { K.vista = x.getAttribute("data-vista"); guardarVista(); refrescar(main); }; });
    root.querySelectorAll("[data-col]").forEach(function (x) { x.onclick = function () { K.col = x.getAttribute("data-col"); var r = main.querySelector("#mcag-root"); if (r) { r.outerHTML = html(); wire(main); } }; });
    root.querySelectorAll("[data-mov]").forEach(function (x) {
      x.onclick = function () {
        var m = +x.getAttribute("data-mov");
        if (!m) K.fecha = K.meta.hoy; else if (K.vista === "mes") { var d = dt(K.fecha); K.fecha = ymd(new Date(d.getFullYear(), d.getMonth() + m, 1)); } else K.fecha = add(K.fecha, m * (K.vista === "semana" ? 7 : 1));
        refrescar(main);
      };
    });
    root.querySelectorAll("[data-rel]").forEach(function (x) { x.onclick = function () { K.fecha = add(K.meta.hoy, +x.getAttribute("data-rel")); refrescar(main); }; });
    var cs = root.querySelector("#mcag-cal"); if (cs) cs.onchange = function () { K.cal = this.value; refrescar(main); };
    var nv = root.querySelector("#mcag-nueva"); if (nv) nv.onclick = function () { dlgAgendar(main, null); };
    var cl = root.querySelector("#mcag-cals"); if (cl) cl.onclick = function () { dlgCalendarios(main); };
    var ing = root.querySelector("#mcag-ing"); if (ing) ing.onclick = async function () {
      var r0 = rango(), hasta = K.meta.hoy, desde = add(hasta, -30);
      var s = await api("ag_ingresado", { desde: desde, hasta: hasta, simular: true });
      if (!s || s.error) { toast2((s && s.error) || "No se pudo", true); return; }
      if (!confirm("Últimos 30 días: " + s.revisados + " tickets conciliados.\n" + s.marcadas + " citas por marcar INGRESADO Y COMP, " + s.yaTenian + " ya lo tenían, " + s.sinCita + " sin cita encontrada.\n\n¿Marcar ahora?")) return;
      var r = await api("ag_ingresado", { desde: desde, hasta: hasta });
      if (!r || r.error) { toast2((r && r.error) || "No se pudo", true); return; }
      toast2(r.marcadas + " citas marcadas INGRESADO Y COMP" + (r.errores && r.errores.length ? " · errores: " + r.errores.join("; ") : "")); refrescar(main, true);
    };
    root.onclick = async function (ev) {
      var t;
      if ((t = ev.target.closest("[data-dia]"))) { K.fecha = t.getAttribute("data-dia"); K.vista = "dia"; guardarVista(); refrescar(main); return; }
      var cita = function (id) { return K.citas.find(function (c) { return String(c.id) === String(id); }); };
      if ((t = ev.target.closest("[data-wa]"))) {
        ev.preventDefault(); ev.stopPropagation();
        var idWa = t.getAttribute("data-wa"), re = t.getAttribute("data-re") === "1"; if (t.disabled) return; t.disabled = true;
        var vent = reservarWa();
        var rwa = await api("ag_wa", re ? { id: idWa, reconfirmar: true } : { id: idWa });
        t.disabled = false;
        if (!rwa || rwa.error) { if (vent) try { vent.close(); } catch (eW) {} toast2((rwa && rwa.error) || "No se pudo armar el WhatsApp", true); return; }
        if (!rwa.tiene_tel) { if (vent) try { vent.close(); } catch (eT) {} toast2("Esta cita no tiene teléfono registrado", true); return; }
        abrirWaUrl(rwa, vent);
        var cwa = cita(idWa); if (cwa) cwa.wa_enviado = true;
        toast2(re ? "WhatsApp de reconfirmación abierto" : "WhatsApp abierto. Cuando la clienta responda, toca «Confirmó».");
        var r9 = main.querySelector("#mcag-root"); if (r9) { r9.outerHTML = html(); wire(main); }
        return;
      }
      if ((t = ev.target.closest("[data-ver]"))) { verCita(main, t.getAttribute("data-ver")); return; }
      if ((t = ev.target.closest("[data-tk]"))) { sessionStorage.setItem("mctk.volver", "#/m/agenda"); go("#/m/tickets/t/" + encodeURIComponent(t.getAttribute("data-tk"))); return; }
      if ((t = ev.target.closest("[data-crear]"))) { var c0 = cita(t.getAttribute("data-crear")), fi = await api("ag_cita", { id: c0.id }); crearTicket(c0, fi && fi.cita && fi.cita.ficha); return; }
      if ((t = ev.target.closest("[data-mover]"))) { dlgAgendar(main, cita(t.getAttribute("data-mover"))); return; }
      if ((t = ev.target.closest("[data-cancel]"))) {
        var c1 = cita(t.getAttribute("data-cancel")), mot = prompt("¿Cancelar la cita de " + c1.nombre + " (" + hora(c1.datetime) + ")? Se libera el horario.\nMotivo:"); if (mot === null) return;
        var r = await api("ag_cancelar", { id: c1.id, motivo: mot }); if (!r || r.error) { toast2((r && r.error) || "No se pudo", true); return; }
        toast2("Cita cancelada"); refrescar(main, true); return;
      }
      if ((t = ev.target.closest("[data-etq]"))) {
        var r2 = await api("ag_etiqueta", { id: t.getAttribute("data-id"), etiqueta: t.getAttribute("data-etq") });
        if (!r2 || r2.error) { toast2((r2 && r2.error) || "No se pudo", true); return; }
        toast2("Marcada: " + r2.etiqueta); refrescar(main, true);
      }
    };
  }
  // «Crear ticket» desde la cita: precarga la pantalla de Nuevo ticket y, al enviarlo, enlaza la cita (COMPLETADO).
  function precargarTicket() {
    var raw = sessionStorage.getItem("ag.tk"); if (!raw || !/^#\/doc\/ov/.test(location.hash)) return;
    var x; try { x = JSON.parse(raw); } catch (er) { sessionStorage.removeItem("ag.tk"); return; }
    var intentos = 0;
    (function poner() {
      var n = document.getElementById("inp-nom"), a = document.getElementById("inp-ape");
      if (!n || !a) { if (intentos++ < 50) setTimeout(poner, 150); return; }
      sessionStorage.removeItem("ag.tk");
      try { T.nombre = x.nombre || ""; T.apellido = x.apellido || ""; if (x.fecha) T._fechaSugerida = x.fecha; } catch (er) {}
      n.value = x.nombre || ""; a.value = x.apellido || "";
      var ced = document.getElementById("inp-ced"); if (ced && x.cedula) { ced.value = x.cedula; try { T.cedula = x.cedula; } catch (er) {} }
      window._cedAutofill = true;
      if (typeof buscarEnRegistroSheet === "function") buscarEnRegistroSheet("q", ((x.nombre || "") + " " + (x.apellido || "")).trim(), true);
      window._agCitaTk = { id: x.id, nombre: x.nombre };
      toast2("Ticket para " + (x.nombre || "la clienta") + " (cita de la Agenda). Elige los servicios.");
    })();
  }
  window._onTicketGuardado = function (d) {
    var c = window._agCitaTk; if (!c) return; window._agCitaTk = null;
    var clave = d && (d.ticket || d.beta_num); if (!clave) return;
    api("ag_vincular", { id: c.id, ticket: clave }).then(function (r) { if (r && r.ok) toast2("Cita de " + (c.nombre || "la clienta") + " marcada " + ((r.etiqueta && r.etiqueta.etiqueta) || "COMPLETADO")); });
  };
  window.addEventListener("hashchange", function () { setTimeout(precargarTicket, 50); });
  setTimeout(precargarTicket, 300);
  window.MCAgenda = { render: render, wire: wire, precargar: precargar, limpiar: limpiarMem, _mem: function () { return MEM; }, hora: hora, hora12: hora12, horaEje: horaEje, hm24: hm24, _k: K };
})();
