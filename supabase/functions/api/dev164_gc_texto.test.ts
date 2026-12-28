import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

// DEV-164 (Emilia 2026-12-28):
// 1) Gift card #26-262: la dedicatoria se salía por izquierda y derecha de la píldora blanca.
//    dibujarGiftCard pintaba cada valor con fillText centrado, sin medir ni partir el texto.
// 2) El botón WhatsApp mandaba solo el PDF, sin el mensaje de CONFIGURACION → MENSAJE GIFT CARD,
//    y esa plantilla nunca se leía (el servidor responde {plantilla}; el código leía d.mensaje).
const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const bs = readFileSync(join(root, "beta-screens.js"), "utf8");
const mc = readFileSync(join(root, "mc-giftcards.js"), "utf8");
const html = readFileSync(join(root, "index.html"), "utf8");
const sw = readFileSync(join(root, "sw.js"), "utf8");
const waApi = readFileSync(join(root, "supabase/functions/api/wa_api.ts"), "utf8");
const handlers = readFileSync(join(root, "supabase/functions/api/handlers.ts"), "utf8");

function pick(src: string, name: string) {
  const i = src.indexOf("function " + name + "(");
  assert.ok(i >= 0, "no está " + name);
  let depth = 0, j = src.indexOf("{", i);
  for (; j < src.length; j++) {
    if (src[j] === "{") depth++;
    else if (src[j] === "}") { depth--; if (depth === 0) break; }
  }
  return src.slice(i, j + 1);
}

const MSG_262 = "Muchas gracias Vero por todo tu apoyo este 2026. Vamos con todo el 2027.";
const MSG_LARGO = "Gracias por acompañarnos durante todo este año tan especial, te deseamos un 2027 lleno de luz, salud y momentos lindos junto a ti.";

describe("DEV-164 código: plantilla de WhatsApp y texto de las píldoras", () => {
  it("getPlantillaGC responde {plantilla} y el generador lee plantilla (y mensaje por compatibilidad)", () => {
    assert.match(handlers, /reg\("getPlantillaGC"[\s\S]*?return \{ plantilla:/);
    assert.match(pick(bs, "_gcdPlantillaDe"), /d\.plantilla\|\|d\.mensaje/);
    assert.doesNotMatch(bs, /window\._gcMsgTpl=d\.mensaje\|\|'';/);
  });

  it("el botón WhatsApp manda el mensaje configurado junto con el PDF y lo copia para iPhone", () => {
    assert.match(pick(bs, "compartirGiftCard"), /_copiarTexto_\(txtYa\)/);
    const ok = pick(bs, "_compartirGiftCardOk");
    assert.match(ok, /datosShare=\{files:\[file\]\}/);
    assert.match(ok, /datosShare\.text=textoWa/);
    assert.match(ok, /navigator\.share\(datosShare\)/);
    assert.doesNotMatch(ok, /navigator\.share\(\{files:\[file\]\}\)/);
  });

  it("la ficha de gift cards (sin SunsuWa) también comparte el mensaje", () => {
    assert.match(mc, /datos\.text = texto/);
    assert.match(mc, /entregarSegunPlan\(plan, pdf, png, textoGc\)/);
  });

  it("wa_preparar de una gift card rellena {para}", () => {
    assert.match(waApi, /para: paraGc \|\| nombre/);
  });

  it("el PDF usa el mismo lienzo que la vista previa", () => {
    assert.match(pick(bs, "_gcdPDF"), /cv\.toDataURL\('image\/jpeg'/);
    assert.equal((bs.match(/function dibujarGiftCard\(/g) || []).length, 1);
  });

  it("caché PWA actualizada", () => {
    assert.match(sw, /const CACHE = "sunsu-2026-12-28-GC-TEXTO"/);
    assert.match(html, /window\.SUNSU_CACHE = "sunsu-2026-12-28-GC-TEXTO"/);
    assert.match(html, /beta-screens\.js\?v=20261228gctexto/);
    assert.match(html, /mc-giftcards\.js\?v=20261228gctexto/);
  });
});

describe("DEV-164 mensaje de WhatsApp con variables", () => {
  function armar(tpl: string, campos: Record<string, string>) {
    const els: Record<string, { value: string }> = {};
    for (const [k, v] of Object.entries(campos)) els["gcd-" + k] = { value: v };
    const doc = { getElementById: (id: string) => els[id] || null };
    const src = pick(bs, "_gcdVal") + "\n" + bs.slice(bs.indexOf("var GCD_MSG_DEF="), bs.indexOf("function _gcdPaginaMensaje")) + "\nreturn _gcdMensaje;";
    const factory = new Function("document", "window", src) as (d: unknown, w: unknown) => () => string;
    return factory(doc, tpl ? { _gcMsgTpl: tpl } : {})();
  }
  const campos = { para: "Vero", de: "Esteban y Emi", facial: "Facial Premium", msg: MSG_262, cod: "26-262", val: "Junio 2027" };

  it("usa la plantilla guardada «{para}, un facial & un momento especial…» con Para rellenado", () => {
    const t = armar("{para}, un facial & un momento especial solo para ti ❤️ Te esperamos en Sunsu Spa ✨ ", campos);
    assert.equal(t, "Vero, un facial & un momento especial solo para ti ❤️ Te esperamos en Sunsu Spa ✨");
  });
  it("rellena Para, De, Facial, Mensaje y Código", () => {
    const t = armar("{mensaje} Para {para}, de {de}. {facial} #{codigo} {giftcard}", campos);
    assert.equal(t, MSG_262 + " Para Vero, de Esteban y Emi. Facial Premium #26-262 26-262");
  });
  it("lee la respuesta {plantilla} del servidor", () => {
    const f = new Function(pick(bs, "_gcdPlantillaDe") + "\nreturn _gcdPlantillaDe;")() as (d: unknown) => string;
    assert.equal(f({ plantilla: "{para}, hola" }), "{para}, hola");
    assert.equal(f({ mensaje: "viejo" }), "viejo");
    assert.equal(f({}), "");
  });
});

const chrome = ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"].find((p) => existsSync(p));
const pyOk = spawnSync("python3", ["-c", "import playwright"], { encoding: "utf8" }).status === 0;

describe("DEV-164 lienzo real: el texto nunca sale de la píldora blanca", { skip: !chrome || !pyOk }, () => {
  it("normal y Navidad 2026: corto, #26-262, mensaje largo y Para/De/Facial largos quedan dentro; WhatsApp lleva el mensaje", () => {
    const r = spawnSync("python3", [join(root, "supabase/functions/api/dev164_gc_texto_render.py"), root, chrome!], { encoding: "utf8", timeout: 180000 });
    assert.equal(r.status, 0, r.stderr);
    const res = JSON.parse(r.stdout) as { tema: string; caso: string; lay: any }[];
    const wa = res.find((c) => c.tema === "wa")!;
    assert.equal(wa.lay.compartido.texto, "Vero, un facial & un momento especial solo para ti ❤️ Te esperamos en Sunsu Spa ✨");
    assert.deepEqual(wa.lay.compartido.archivos, ["application/pdf"]);
    assert.equal(wa.lay.copiado, "Vero, un facial & un momento especial solo para ti ❤️ Te esperamos en Sunsu Spa ✨");

    const cards = res.filter((c) => c.tema !== "wa");
    assert.equal(cards.length, 10);
    for (const c of cards) {
      const tag = c.tema + "/" + c.caso;
      assert.equal(c.lay.length, 4, tag);
      for (const f of c.lay) {
        const pillIzq = 232, pillDer = 232 + 866;
        for (const caja of f.cajas) {
          assert.ok(caja.izq >= pillIzq + 24, tag + " se sale por la izquierda: " + caja.txt + " " + caja.izq);
          assert.ok(caja.der <= pillDer - 24, tag + " se sale por la derecha: " + caja.txt + " " + caja.der);
          if (f.label) assert.ok(caja.izq >= f.labelDer + 8, tag + " tapa la etiqueta " + f.label + ": " + caja.txt);
        }
        assert.ok(f.y + f.h <= 812, tag + " la píldora baja hasta el pie");
      }
      const msg = c.lay[3];
      if (c.caso === "corto") {
        assert.equal(msg.lineas.length, 1, tag);
        assert.equal(msg.size, 31, tag);
        assert.equal(msg.h, 73, tag);
        assert.equal(msg.cx, 665, tag);
      }
      if (c.caso === "262" || c.caso === "largo") {
        assert.ok(msg.lineas.length >= 2 && msg.lineas.length <= 3, tag + " líneas " + msg.lineas.length);
        assert.equal(msg.lineas.join(" "), c.caso === "262" ? MSG_262 : MSG_LARGO, tag);
      }
      for (let i = 1; i < 4; i++) assert.ok(c.lay[i].y >= c.lay[i - 1].y + c.lay[i - 1].h + 4, tag + " píldoras chocan");
    }
  });
});
