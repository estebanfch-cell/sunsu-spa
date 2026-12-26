// DEV-99 (Emilia 12/12/2026, «no tiene que cargar nada, todo tiene que estar ya, como MineCore»): almacén local de datos POR USUARIO.
// Igual que MineCore (mcIdb + MCWarm): todo lo que la app LEE del servidor se guarda en IndexedDB del teléfono; al abrir la app se hidrata a
// memoria ANTES de pintar, cada pantalla se pinta al instante desde ahí (incluso la primera vez que se abre en esa sesión) y se revalida en
// silencio. Si llega algo distinto, la pantalla se vuelve a pintar sola (sin «»), salvo que la persona esté escribiendo o tenga un
// diálogo abierto. Al abrir la app y al volver al foco se precalientan las lecturas que esa persona usa.
// Reglas: (1) la clave lleva la cuenta (y «Ver como»); se borra todo al cerrar sesión o cambiar de usuario. (2) Comisiones, rol de pagos,
// costos, usuarios, permisos y accesos SOLO en memoria (nunca en el disco del teléfono). (3) Tras cualquier guardado, todo se revalida YA
// y el stock nunca se muestra viejo: después de un guardado, una lectura de stock espera el dato fresco del servidor.
(function () {
  "use strict";
  var DBN = "sunsu-datos", ST = "kv", MAX_ENTRADA = 4000000, MAX_USADAS = 80, EDAD_REVALIDAR = 4000;
  var dbp = null, mem = new Map(), usadas = new Map(), inflight = new Map(), inflightEsc = new Map(), rutaKeys = new Set(), rutaT = 0;
  var cuentaHid = null, hidP = null, escT = 0, escN = 0, oyentes = [], tGuardar = 0, pendientes = new Map(), tUsadas = 0, calentando = null, ultCalentar = 0;
  var RX_NO = /foto|pdf|b64|archivo|ocr|imagen|^ping$|^whoami$|version|ver_como|disponibilidad|^ag_|descargar|_url$|export|xlsx/i;
  var RX_MEMORIA = /comision|rol_|^rol|roles|nomina|costo|utilidad|sueldo|prestamo|anticipo|cred_|usuario|permiso|acceso|iess|empleado|^emp_|multa|liquid|bitacora|audit/i;
  var RX_STOCK = /stock|rcp|cmpb|mb_|migo|tk_historial|inv|prod|kardex|conteo|recep|lugares|bodega|transfer|ajuste|consig|compra|^oc_|^cns_|catalogo|cf_|etiq|barras/i;
  /* Lecturas que el servidor acepta dentro de «bootstrap» (misma lista que BOOTSTRAP_LECTURAS en tk109_api.ts). */
  var BOOT = /^(tk_historial|tk_ediciones_pendientes|tk_preasociadas|migo_borradores_lista|mb_facturas_borrador|getSolicitudes|notif_mias|staff_home|cl_list|mcprod_list|prod_list|rcp_lista|cmpb_lista|cns_meta|gcb_lista|pq_lista|cj_resumen|pg_lista|getDashboard|aprobaciones_pendientes|voucher_alertas|cf_list|getProveedoresTabla|lugares_list|ag_meta|ag_citas|tk_catalogo|getInventario|getCatalogo|whoami|asis_calendario|personal_personas)$/;
  var RX_SIN_REDIBUJO = /notif|aviso|solicitudes|reloj|ping|pendientes|alertas|voucher/i;
  /* 19/12/2026: bootstrap recortaba cl_list a las clientas de la última cosmetóloga. Al actualizar la PWA se tira esa copia. */
  var DATOS_GEN = "cllist-todas-20261219";
  function genDatos() {
    try { return window.localStorage ? String(localStorage.getItem("sunsu.datos.gen") || "") : DATOS_GEN; } catch (e) { return DATOS_GEN; }
  }
  function marcarGenDatos() {
    try { if (window.localStorage) localStorage.setItem("sunsu.datos.gen", DATOS_GEN); } catch (e) {}
  }
  function cuenta() { try { return typeof window.sunsuCuentaCache === "function" ? String(window.sunsuCuentaCache() || "") : ""; } catch (e) { return ""; } }
  function clon(d) {
    if (d == null || typeof d !== "object") return d;
    try { return typeof structuredClone === "function" ? structuredClone(d) : JSON.parse(JSON.stringify(d)); } catch (e) { return JSON.parse(JSON.stringify(d)); }
  }
  function idb() {
    if (dbp) return dbp;
    dbp = new Promise(function (res) {
      try {
        if (!window.indexedDB) return res(null);
        var r = indexedDB.open(DBN, 1);
        r.onupgradeneeded = function () { r.result.createObjectStore(ST); };
        r.onsuccess = function () { res(r.result); };
        r.onerror = function () { res(null); };
        r.onblocked = function () { res(null); };
      } catch (e) { res(null); }
    });
    return dbp;
  }
  function tx(modo, f) {
    return idb().then(function (d) {
      if (!d) return null;
      return new Promise(function (res) {
        try {
          var t = d.transaction(ST, modo), q = f(t.objectStore(ST));
          t.oncomplete = function () { res(q && q.result); };
          t.onerror = t.onabort = function () { res(null); };
        } catch (e) { res(null); }
      });
    }).catch(function () { return null; });
  }
  function rango(prefijo) { try { return IDBKeyRange.bound(prefijo, prefijo + "\uffff"); } catch (e) { return null; } }
  function clave(cu, accion, body) {
    var b = {};
    Object.keys(body || {}).forEach(function (k) { if (k !== "token" && k !== "_fmt") b[k] = body[k]; });
    return cu + "|" + accion + "|" + JSON.stringify(b);
  }
  function cacheable(accion, body) {
    if (!accion || RX_NO.test(accion)) return false;
    var lee = typeof window.sunsuEsLectura === "function" ? window.sunsuEsLectura : window.lecturaEnVista;
    if (typeof lee !== "function" || !lee(accion)) return false;
    if (typeof window.previewOn === "function" && window.previewOn()) return false;
    if (body && (body.force || body.fresco || body.sin_cache)) return false;
    return !!cuenta();
  }
  /** Carga a memoria TODO lo guardado de esta cuenta (antes de pintar la primera pantalla). Máx. 1,5 s; si IndexedDB no responde se sigue sin caché. */
  function hidratar() {
    var cu = cuenta();
    if (!cu) return Promise.resolve();
    if (cuentaHid === cu && hidP) return hidP;
    cuentaHid = cu; mem.clear(); usadas.clear(); rutaKeys.clear();
    var tirarCl = genDatos() !== DATOS_GEN;
    var p = tx("readonly", function (s) { var r = rango(cu + "|"); return r && s.getAll ? s.getAll(r) : null; }).then(function (rows) {
      if (cuentaHid !== cu) return;
      (rows || []).forEach(function (x) {
        if (!x || !x.k) return;
        if (x.k === cu + "|__usadas") { (x.l || []).forEach(function (u) { usadas.set(u.k, u); }); return; }
        if (tirarCl && x.k.indexOf(cu + "|cl_list|") === 0) return;
        if (!mem.has(x.k)) mem.set(x.k, { t: x.t || 0, d: x.d, j: "" });
      });
      if (cuentaHid !== cu) return;
      if (tirarCl) {
        olvidar("cl_list");
        marcarGenDatos();
      }
    });
    hidP = Promise.race([p, new Promise(function (r) { setTimeout(r, 1500); })]);
    return hidP;
  }
  function persistir(k, e) {
    pendientes.set(k, e);
    if (tGuardar) return;
    tGuardar = setTimeout(function () {
      tGuardar = 0;
      var lote = Array.from(pendientes.entries()); pendientes.clear();
      tx("readwrite", function (s) { lote.forEach(function (x) { try { s.put({ k: x[0], t: x[1].t, d: x[1].d }, x[0]); } catch (er) {} }); return null; });
    }, 400);
  }
  function guardarUsadas() {
    if (tUsadas) return;
    tUsadas = setTimeout(function () {
      tUsadas = 0;
      var cu = cuenta(); if (!cu) return;
      var l = Array.from(usadas.values()).filter(function (u) { return u.k.indexOf(cu + "|") === 0; }).sort(function (a, b) { return b.t - a.t; }).slice(0, MAX_USADAS);
      tx("readwrite", function (s) { s.put({ k: cu + "|__usadas", t: Date.now(), l: l }, cu + "|__usadas"); return null; });
    }, 1500);
  }
  function guardar(k, accion, d) {
    var j = ""; try { j = JSON.stringify(d); } catch (e) { return false; }
    var prev = mem.get(k), cambio = !prev || (prev.j || safeJson(prev.d)) !== j;
    var e = { t: Date.now(), d: d, j: j, g: escN };
    mem.set(k, e);
    if (!RX_MEMORIA.test(accion) && j.length <= MAX_ENTRADA) persistir(k, e);
    return cambio;
  }
  function safeJson(d) { try { return JSON.stringify(d); } catch (e) { return ""; } }
  function avisar(k, accion) {
    if (RX_SIN_REDIBUJO.test(accion) || !rutaKeys.has(k)) return;
    oyentes.forEach(function (f) { try { f(k, accion); } catch (e) {} });
  }
  function esFalloRed(d) {
    if (!d || typeof d !== "object") return false;
    if (d.transitorio || d.red || d.timeout) return true;
    var s = String(d.error || "");
    return /<!doctype|<html[\s>]/i.test(s) || /\b(502|503|504|52\d)\b/.test(s);
  }
  function esRcp(accion) { return accion === "rcp_lista" || accion === "rcp_get"; }
  /** Una lectura solo entra al almacén si es éxito real. Recepciones exige ok:true: un {ok:true, items:[]}
      de un fallo de BD no puede pisar la copia buena, y un error nunca se guarda. */
  function respuestaGuardable(accion, d) {
    if (!d || typeof d !== "object" || Array.isArray(d)) return false;
    if (d.error || d.transitorio || d.red || d.timeout) return false;
    if (d.ok === false) return false;
    if (esRcp(accion) && d.ok !== true) return false;
    if (d.ok !== true && (d.code != null || d.message)) return false;
    return true;
  }
  var AVISO_CACHE = "Mostrando la última copia guardada. El servidor de datos no responde.";
  var AVISO_SIN = "El servidor de datos no responde. Inténtalo de nuevo.";
  function hayCopiaPintada() {
    try { if (typeof window.sunsuHayCopiaPintada === "function") return !!window.sunsuHayCopiaPintada(); } catch (e) {}
    return false;
  }
  function mostrarAviso() {
    try { window.__sunsuAvisoRed = hayCopiaPintada() ? AVISO_CACHE : AVISO_SIN; } catch (e) {}
    try { if (typeof window.sunsuPintarAvisoRed === "function") window.sunsuPintarAvisoRed(); } catch (e) {}
  }
  function quitarAviso() {
    try { window.__sunsuAvisoRed = ""; } catch (e) {}
    try {
      var n = document.getElementById("sunsu-aviso-cache");
      if (n && n.parentNode) n.parentNode.removeChild(n);
    } catch (e) {}
  }
  function partesClave(k) {
    var i = String(k || "").indexOf("|");
    var rest = i >= 0 ? String(k).slice(i + 1) : String(k || "");
    var j = rest.indexOf("|");
    var accion = j >= 0 ? rest.slice(0, j) : rest;
    var body = {};
    try { body = JSON.parse(j >= 0 ? rest.slice(j + 1) : "{}") || {}; } catch (eB) { body = {}; }
    return { accion: accion, body: body };
  }
  function dashFechaDe(d) {
    if (!d || typeof d !== "object") return "";
    if (typeof d.hoy === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d.hoy)) return d.hoy;
    if (typeof d.fecha === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d.fecha)) return d.fecha;
    return "";
  }
  /* 19/12/2026: el Dashboard «Día» pintaba AYER desde la copia local (PWA abierta desde el día anterior). */
  function dashCopiaObsoleta(accion, body, d, tCache) {
    if (accion !== "getDashboard" && accion !== "getDashboardHoy") return false;
    if (!d || typeof d !== "object") return false;
    var hoy = ymdEc(asisMomento());
    if (!hoy) return false;
    if (accion === "getDashboardHoy") {
      var fh = dashFechaDe(d);
      if (fh && fh < hoy) return true;
      if (!fh && tCache && ymdEc(new Date(tCache)) && ymdEc(new Date(tCache)) < hoy) return true;
      return false;
    }
    var per = String((body && body.periodo) || d.periodo || "hoy");
    if (per === "rango") return false;
    var f = dashFechaDe(d);
    if (f && f < hoy) return true;
    if (f && f !== hoy) return true;
    if (per === "hoy" && ((d.desde && String(d.desde) !== hoy) || (d.hasta && String(d.hasta) !== hoy))) return true;
    return false;
  }
  function copiaSiCayo(k) {
    if (!mem.has(k) || cuenta() !== k.slice(0, k.indexOf("|"))) return null;
    var d = mem.get(k).d;
    var p = partesClave(k);
    if (dashCopiaObsoleta(p.accion, p.body, d, mem.get(k).t)) return null;
    mostrarAviso();
    return clon(d);
  }
  /** Si Recepciones no pudo leer el servidor, no devolver una lista vacía fingida. */
  function copiaRcpSiCayo(k, accion) {
    if (!mem.has(k) || cuenta() !== k.slice(0, k.indexOf("|"))) return null;
    var d = mem.get(k).d;
    if (!d || d.ok !== true || d.error) return null;
    if (accion === "rcp_lista" && Array.isArray(d.items) && !d.items.length) return null;
    mostrarAviso();
    return clon(d);
  }
  function errorRcp(d) {
    if (d && typeof d === "object" && d.error) return d;
    return { error: "No se pudo cargar Recepciones. Inténtalo de nuevo.", red: true, transitorio: true };
  }
  /* 18/12/2026: Daniela abrió la app en una ráfaga 546 y vio la asistencia de AYER (entrada 09:34,
     botón «Registrar salida» y un contador de 23 h). La copia local no miraba el día. America/Guayaquil. */
  function ymdEc(d) {
    try {
      var p = new Intl.DateTimeFormat("en-US", { timeZone: "America/Guayaquil", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(d);
      var g = function (t) { for (var i = 0; i < p.length; i++) if (p[i].type === t) return p[i].value; return ""; };
      var y = g("year"), m = g("month"), da = g("day");
      return y && m && da ? y + "-" + m + "-" + da : "";
    } catch (e) { return ""; }
  }
  function asisMomento() {
    try { if (typeof window.__asisAhora === "function") return new Date(window.__asisAhora()); } catch (e) {}
    return new Date();
  }
  function fechaAsis(d) {
    if (!d || typeof d !== "object") return "";
    var f = String(d.fecha || "").slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(f)) return f;
    var ms = d.marcajes || [];
    for (var i = 0; i < ms.length; i++) {
      var t = new Date((ms[i] && ms[i].ts) || "");
      if (!isNaN(t.getTime())) { var y = ymdEc(t); if (y) return y; }
    }
    return "";
  }
  function asisDeOtroDia(d) {
    var f = fechaAsis(d);
    if (!f) return false;
    var hoy = ymdEc(asisMomento());
    return !!hoy && f < hoy;
  }
  function sanearAsis(d) {
    if (!d || typeof d !== "object" || d.error || !asisDeOtroDia(d)) return d;
    var dia = {};
    var src = d.dia || {};
    Object.keys(src).forEach(function (k) { dia[k] = src[k]; });
    dia.abierto = false; dia.diaContado = false; dia.ordinaryMin = 0; dia.workedMin = 0;
    var out = {};
    Object.keys(d).forEach(function (k) { out[k] = d[k]; });
    out.fecha = ymdEc(asisMomento());
    out.marcajes = [];
    if (Array.isArray(d.equipo)) out.equipo = [];
    out.dia = dia;
    out.reloj = { accion: "entrada", etiqueta: "Marcar entrada", almuerzo: null, abierto: false, transcurridoMin: 0, recuerda: "Recuerda marcar tu entrada." };
    out.horarioHoy = null;
    out._asisDiaLimpio = true;
    return out;
  }
  function entregar(accion, d) { return accion === "asis_hoy" ? sanearAsis(d) : d; }
  function refrescar(k, accion, body, red) {
    // DEV-157: una lectura que salió ANTES del último guardado puede traer lo viejo. No se reutiliza ni se guarda;
    // se vuelve a pedir al servidor después del guardado.
    if (inflight.has(k) && inflightEsc.get(k) === escN) return inflight.get(k);
    var esc0 = escN;
    var p = Promise.resolve(red(accion, body)).then(function (d) {
      if (inflight.get(k) === p) { inflight.delete(k); inflightEsc.delete(k); }
      if (esc0 !== escN) return refrescar(k, accion, body, red);
      if (cuenta() !== k.slice(0, k.indexOf("|"))) return d;
      if (respuestaGuardable(accion, d)) {
        quitarAviso();
        var habia = mem.has(k);
        if (guardar(k, accion, d) && habia) avisar(k, accion);
        return d;
      }
      if (esRcp(accion)) {
        var copiaR = copiaRcpSiCayo(k, accion);
        if (copiaR) return entregar(accion, copiaR);
        return errorRcp(d);
      }
      if (esFalloRed(d)) { var copia = copiaSiCayo(k); if (copia) return entregar(accion, copia); }
      return d;
    }, function () {
      if (inflight.get(k) === p) { inflight.delete(k); inflightEsc.delete(k); }
      if (esc0 !== escN) return refrescar(k, accion, body, red);
      if (esRcp(accion)) {
        var copiaR2 = copiaRcpSiCayo(k, accion);
        if (copiaR2) return entregar(accion, copiaR2);
        return errorRcp(null);
      }
      var copia = copiaSiCayo(k);
      if (copia) return entregar(accion, copia);
      return { error: "No hay conexión con el servidor. Inténtalo de nuevo.", red: true, transitorio: true };
    });
    inflight.set(k, p);
    inflightEsc.set(k, esc0);
    return p;
  }
  /** Lectura: al instante desde el almacén local (y revalida por detrás); si no hay nada, va a la red. */
  function leerOPedir(accion, body, red) {
    var cu = cuenta();
    if (!cu) return red(accion, body);
    var k = clave(cu, accion, body), ahora = Date.now();
    usadas.set(k, { k: k, a: accion, b: body || {}, t: ahora }); guardarUsadas();
    if (ahora - rutaT < 10000) rutaKeys.add(k);
    var e = mem.get(k);
    // 18/12/2026: Recepciones siempre espera el dato vivo. Otra usuaria pudo recibir sin que esta sesión escribiera,
    // y una copia vacía de un corte de Postgres no puede quedarse pintada como «No hay nada por recibir».
    if (esRcp(accion)) {
      return refrescar(k, accion, body, red).then(function (d) {
        if (d && d.ok === true && !d.error) return entregar(accion, clon(d));
        if (d && d.error) return d;
        var copia = copiaRcpSiCayo(k, accion);
        return copia ? entregar(accion, copia) : errorRcp(d);
      });
    }
    if (e) {
      // DEV-157: por número de guardado, no por hora: un guardado en el mismo milisegundo que la copia no la marcaba vieja.
      var vieja = (e.g || 0) < escN;
      if (vieja) {
        // Tras un guardado NINGUNA copia anterior al guardado se entrega: se espera el dato del servidor (si falla la red, el último conocido).
        // DEV-157 (Emilia 25/12/2026, gift card 26-259): al guardar Para/De/Facial/Valor, «recargar» volvía a pedir gcb_get y api()
        // devolvía al instante la copia de antes del guardado; si el detalle se abrió >10 s después de abrir la app, la revalidación
        // de fondo no repintaba y la ficha y el certificado seguían con lo viejo. Antes esto solo aplicaba al stock.
        return refrescar(k, accion, body, red).then(function (d) { return d && !d.error ? clon(d) : entregar(accion, clon(e.d)); }, function () { return entregar(accion, clon(e.d)); });
      }
      var inmediato = clon(e.d);
      // Asistencia de un día anterior: no se pinta (el contador seguiría desde la entrada de ayer). Se pide el día de hoy.
      if (accion === "asis_hoy" && asisDeOtroDia(inmediato)) {
        refrescar(k, accion, body, red).catch(function () {});
        return Promise.resolve(sanearAsis(inmediato));
      }
      if (dashCopiaObsoleta(accion, body, inmediato, e.t)) {
        return refrescar(k, accion, body, red).then(function (d) {
          if (d && !d.error && !dashCopiaObsoleta(accion, body, d)) return entregar(accion, clon(d));
          return d;
        });
      }
      if (vieja || ahora - e.t > EDAD_REVALIDAR) refrescar(k, accion, body, red).catch(function () {});
      return Promise.resolve(entregar(accion, inmediato));
    }
    return refrescar(k, accion, body, red).then(function (d) {
      if (d && !d.error && dashCopiaObsoleta(accion, body, d)) return { error: "El Dashboard no trajo la fecha de hoy. Inténtalo de nuevo.", red: true, transitorio: true };
      return d && !d.error ? entregar(accion, clon(d)) : d;
    });
  }
  /** Tras cualquier guardado: todo lo guardado pasa a «viejo» y lo de la pantalla actual se revalida YA. */
  function trasEscritura(red) {
    escT = Date.now(); escN++;
    if (typeof red !== "function") return;
    rutaKeys.forEach(function (k) {
      var u = usadas.get(k); if (!u) return;
      refrescar(k, u.a, u.b, red).catch(function () {});
    });
  }
  /** Al abrir o volver al foco: solo revalida las lecturas de la pantalla actual (rutaKeys). Nunca dispara SUNSU_SEMILLAS ni pantallas ya visitadas. */
  function calentar(red, _semillas) {
    var cu = cuenta();
    if (!cu || typeof red !== "function") return Promise.resolve();
    if (calentando) return calentando;
    if (Date.now() - ultCalentar < 60000) return Promise.resolve();
    ultCalentar = Date.now();
    var lista = [];
    rutaKeys.forEach(function (k) {
      var u = usadas.get(k);
      if (!u || String(u.k || "").indexOf(cu + "|") !== 0) return;
      lista.push(u);
    });
    lista.sort(function (a, b) { return b.t - a.t; });
    lista = lista.filter(function (u) { var e = mem.get(u.k); return !e || Date.now() - e.t > 20000 || e.t < escT; }).slice(0, 8);
    var i = 0;
    function siguiente() {
      if (i >= lista.length || cuenta() !== cu) return Promise.resolve();
      var u = lista[i++];
      return refrescar(u.k, u.a, u.b, red).catch(function () {}).then(siguiente);
    }
    function uno_a_uno() { return Promise.all([siguiente(), siguiente()]); }
    /* DEV-100: UNA sola llamada («bootstrap») trae todas las lecturas de la lista; el servidor corre cada una con los mismos
       permisos que sola. Lo que no venga (error, tarde, servidor viejo) se pide una por una como antes. */
    var enBoot = lista.filter(function (u) { return BOOT.test(u.a); });
    var fuera = lista.filter(function (u) { return !BOOT.test(u.a); });
    var hash = "";
    try { hash = String((typeof location !== "undefined" && location.hash) || ""); } catch (eH) { hash = ""; }
    function prioPantalla(a) {
      if (/inicio|citas/.test(hash) && /^(staff_home|getDashboard|notif_mias|aprobaciones_pendientes|voucher_alertas|whoami)$/.test(a)) return 0;
      if (/tickets/.test(hash) && /^(tk_historial|tk_catalogo|tk_preasociadas|migo_borradores_lista|mb_facturas_borrador)$/.test(a)) return 0;
      if (/clientes/.test(hash) && /^(cl_list)$/.test(a)) return 0;
      if (/recepcion/.test(hash) && /^(rcp_lista)$/.test(a)) return 0;
      if (/caja/.test(hash) && /^(cj_resumen|pg_lista)$/.test(a)) return 0;
      if (/personal\/permisos|asistencia/.test(hash) && /^(asis_hoy|personal_personas|asis_calendario)$/.test(a)) return 0;
      return 1;
    }
    enBoot.sort(function (a, b) { return prioPantalla(a.a) - prioPantalla(b.a); });
    var OLA = 2;
    var PESADA = /^(getDashboard|tk_historial|voucher_alertas|getInventario|getSolicitudes|aprobaciones_pendientes|asis_hoy|migo_borradores_lista)$/;
    function armarOlas(lista) {
      var out = [], light = [];
      lista.forEach(function (u) {
        if (PESADA.test(u.a)) {
          if (light.length) { out.push(light); light = []; }
          out.push([u]);
        } else {
          light.push(u);
          if (light.length >= OLA) { out.push(light); light = []; }
        }
      });
      if (light.length) out.push(light);
      return out;
    }
    function unaOla(lote) {
      if (!lote.length) return Promise.resolve([]);
      return Promise.resolve(red("bootstrap", { pedidos: lote.map(function (u) { return [u.a, u.b]; }) })).then(function (res) {
        var faltan = lote.slice();
        if (res && !res.error && Array.isArray(res.r) && cuenta() === cu) {
          var hechos = {};
          res.r.forEach(function (x) {
            var u = x && lote[x.i];
            if (!u || x.pendiente || !respuestaGuardable(u.a, x.d)) return;
            hechos[x.i] = 1;
            var habia = mem.has(u.k);
            if (guardar(u.k, u.a, x.d) && habia) avisar(u.k, u.a);
            try { quitarAviso(); } catch (eQ) {}
          });
          faltan = lote.filter(function (_u, j) { return !hechos[j]; });
        }
        return faltan;
      }, function () { return lote; });
    }
    var tandas = armarOlas(enBoot);
    function olas(ix, faltanAcc) {
      if (ix >= tandas.length || cuenta() !== cu) return Promise.resolve(faltanAcc);
      return unaOla(tandas[ix]).then(function (f) {
        return new Promise(function (r) { setTimeout(r, 120); }).then(function () { return olas(ix + 1, faltanAcc.concat(f)); });
      });
    }
    var trabajo;
    if (enBoot.length >= 2) {
      trabajo = olas(0, []).then(function (faltan) {
        lista = faltan.concat(fuera); i = 0;
        return uno_a_uno();
      }, function () { lista = enBoot.concat(fuera); i = 0; return uno_a_uno(); });
    } else trabajo = uno_a_uno();
    calentando = trabajo.then(function () { calentando = null; }, function () { calentando = null; });
    return calentando;
  }
  function poner(accion, body, d) {
    var cu = cuenta();
    if (!cu || !accion || !respuestaGuardable(accion, d)) return;
    guardar(clave(cu, accion, body), accion, d);
  }
  function olvidar(accion) {
    var cu = cuenta();
    if (!cu || !accion) return;
    var pref = cu + "|" + accion + "|";
    Array.from(mem.keys()).forEach(function (k) { if (k.indexOf(pref) === 0) { mem.delete(k); pendientes.delete(k); } });
    var rg = rango(pref);
    if (rg) tx("readwrite", function (s) { try { s.delete(rg); } catch (e) {} return null; });
  }
  function limpiar() {
    mem.clear(); usadas.clear(); inflight.clear(); rutaKeys.clear(); pendientes.clear(); cuentaHid = null; hidP = null; ultCalentar = 0;
    tx("readwrite", function (s) { return s.clear(); });
  }
  window.SunsuDatos = {
    cacheable: cacheable, hidratar: hidratar, leerOPedir: leerOPedir, trasEscritura: trasEscritura, calentar: calentar, limpiar: limpiar, poner: poner, olvidar: olvidar,
    nuevaRuta: function () { rutaKeys.clear(); rutaT = Date.now(); },
    alCambiar: function (f) { oyentes.push(f); },
    esStock: function (a) { return RX_STOCK.test(a); },
    esRcp: esRcp,
    _mem: mem, _usadas: usadas, _clave: clave,
  };
})();
