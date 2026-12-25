// DEV-95 (Emi 12-dic-2026): Evelyn (Samsung) no podía subir fotos de la galería en «Fotos de la clienta»
// («❌ No se pudo leer una imagen»), pero las capturas de pantalla sí. Causa: fotos HEIC/HEIF («Fotos de alta
// eficiencia»), que Chrome / Samsung Internet en Android no decodifican.
// Las pruebas abren el beta-screens.js real en Chrome (si está instalado) con fotos de ejemplo guardadas en
// supabase/functions/api/fixtures/dev95_fotos (HEIC generado con pillow-heif).
import assert from "node:assert/strict";
import { describe, it, before, after } from "node:test";
import { readFileSync, existsSync } from "node:fs";
import { spawnSync, spawn } from "node:child_process";
import { createServer, type Server } from "node:http";
import { fileURLToPath } from "node:url";

const root = new URL("../../../", import.meta.url);
const fx = fileURLToPath(new URL("./fixtures/dev95_fotos/", import.meta.url));
const bs = readFileSync(new URL("beta-screens.js", root), "utf8");

describe("DEV-95 · código", () => {
  it("mantiene el camino de lectura de siempre (createImageBitmap from-image → <img>) como primer intento", () => {
    assert.ok(bs.includes("createImageBitmap(file,{imageOrientation:'from-image'}).then(function(b){res(b);}).catch(clasico);"));
    assert.match(bs, /function leerOrientado\(file\)\{\s*return leerClasico\(file\)\.catch/);
  });
  it("convierte HEIC solo cuando hace falta, con heic2any local", () => {
    assert.match(bs, /s\.src='vendor-heic2any\.js\?v=20261212hfa'/);
    assert.ok(existsSync(new URL("vendor-heic2any.js", root)));
    assert.ok(existsSync(new URL("vendor-heic2any.LICENSE.txt", root)));
    assert.doesNotMatch(readFileSync(new URL("index.html", root), "utf8"), /vendor-heic2any/, "no se carga al abrir la app");
  });
  it("el aviso de error usa el motivo específico", () => {
    assert.match(bs, /aviso\(\(e&&e\.mensajeFoto\)\|\|'❌ No se pudo leer una imagen'/);
  });
  it("caché del sw y ?v= actualizados", () => {
    assert.match(readFileSync(new URL("sw.js", root), "utf8"), /const CACHE = "sunsu-2026-12-23-PAGO-DIRECTO-SALDO"/);
    assert.match(readFileSync(new URL("index.html", root), "utf8"), /beta-screens\.js\?v=20261224dashfresco/);
  });
});

const chrome = ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"].find((p) => existsSync(p));
const pyOk = spawnSync("python3", ["-c", "import playwright, PIL"], { encoding: "utf8" }).status === 0;

const RUN = String.raw`
import sys, json, asyncio, base64, io, os
from playwright.async_api import async_playwright
from PIL import Image
d, url, chrome = sys.argv[1], sys.argv[2], sys.argv[3]
def pix(durl):
    im = Image.open(io.BytesIO(base64.b64decode(durl.split(',')[1]))).convert('RGB')
    W, H = im.size
    red = lambda p: p[0] > 200 and p[1] < 60 and p[2] < 60
    pos = [n for n, p in (('top', im.getpixel((W//2, 8))), ('bottom', im.getpixel((W//2, H-8))), ('left', im.getpixel((8, H//2))), ('right', im.getpixel((W-8, H//2)))) if red(p)]
    return {'size': [W, H], 'rojo': pos, 'jpeg': durl.startswith('data:image/jpeg')}
async def main():
    res = {}
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=chrome, args=['--no-sandbox'])
        pg = await b.new_page()
        reqs = []
        pg.on('request', lambda r: reqs.append(r.url) if 'vendor-heic2any' in r.url else None)
        await pg.goto(url + '/index.html')
        await pg.evaluate("() => { window.__toasts=[]; window.toast=(m,c)=>window.__toasts.push(m); }")
        casos = [('captura', 'captura_pantalla.png', 'image/png', None), ('jpeg_grande', 'foto_grande.jpg', 'image/jpeg', None),
                 ('mime_vacio', 'foto_grande.jpg', '', None), ('octet', 'foto_grande.jpg', 'application/octet-stream', None),
                 ('exif3', 'foto_exif3.jpg', 'image/jpeg', None), ('enorme', 'foto_enorme.jpg', 'image/jpeg', None),
                 ('heic', 'foto.heic', 'image/heic', None), ('heic_mime_vacio', 'foto.heic', '', None),
                 ('heic_nombre_jpg', 'foto.heic', '', 'IMG_2026.jpg'), ('heif', 'foto_exif6.heic', 'image/heif', None),
                 ('vacio', 'vacio.jpg', 'image/jpeg', None)]
        for k, n, t, nm in casos:
            r = await pg.evaluate('''async ([n,t,nm]) => {
              const buf = await (await fetch('/files/'+n)).arrayBuffer();
              const f = new File([buf], nm||n, {type:t});
              window.__toasts=[];
              try { const d = await SunsuGirar.archivoADataUrl(f,1100,0.74); return {d, toasts: window.__toasts}; }
              catch(e){ return {err: e.mensajeFoto || e.message}; }
            }''', [n, t, nm])
            res[k] = {'err': r['err']} if 'err' in r else dict(pix(r['d']), toasts=r['toasts'])
        res['vendor_cargas'] = len(reqs)
        flujo = await pg.evaluate('''async () => {
          const buf = await (await fetch('/files/foto.heic')).arrayBuffer();
          const f = new File([buf], 'foto.heic', {type:'image/heic'});
          const dt = new DataTransfer(); dt.items.add(f);
          const inp = document.createElement('input'); inp.type = 'file'; inp.files = dt.files;
          window.__toasts = [];
          cargarFotoClienta(inp, 'antes');
          for (let i=0;i<150 && !document.querySelector('.sgf-ov'); i++) await new Promise(r=>setTimeout(r,100));
          const ov = !!document.querySelector('.sgf-ov');
          if (ov) document.querySelector('[data-sgf="ok"]').click();
          await new Promise(r=>setTimeout(r,300));
          return {preview: ov, toasts: window.__toasts};
        }''')
        res['flujo_ticket'] = flujo
        pg2 = await b.new_page()
        await pg2.route('**/vendor-heic2any.js*', lambda route: route.abort())
        await pg2.goto(url + '/index.html')
        res['heic_sin_conversor'] = await pg2.evaluate('''async () => {
          const buf = await (await fetch('/files/foto.heic')).arrayBuffer();
          const f = new File([buf], 'foto.heic', {type:'image/heic'});
          try { await SunsuGirar.archivoADataUrl(f,1100,0.74); return 'ok'; } catch(e){ return e.mensajeFoto || e.message; }
        }''')
        await b.close()
    print(json.dumps(res))
asyncio.run(main())
`;

describe("DEV-95 · fotos de galería en Chrome", { skip: !(chrome && pyOk) && "sin Chrome o Playwright" }, () => {
  let server: Server;
  let base = "";
  before(async () => {
    const files: Record<string, string> = { "/beta-screens.js": "beta-screens.js", "/vendor-heic2any.js": "vendor-heic2any.js" };
    server = createServer((req, rsp) => {
      const u = (req.url || "/").split("?")[0];
      if (u === "/index.html") { rsp.setHeader("content-type", "text/html; charset=utf-8"); rsp.end('<!doctype html><meta charset="utf-8"><script src="/beta-screens.js"></script>'); return; }
      if (files[u]) { rsp.setHeader("content-type", "application/javascript"); rsp.end(readFileSync(new URL(files[u], root))); return; }
      if (u.startsWith("/files/") && !u.includes("..")) { const f = fx + u.slice(7); if (existsSync(f)) { rsp.end(readFileSync(f)); return; } }
      rsp.statusCode = 404; rsp.end();
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    const a = server.address();
    base = "http://127.0.0.1:" + (typeof a === "object" && a ? a.port : 0);
  });
  after(() => { server?.close(); });

  let R: Record<string, any> = {};
  it("lee las fotos de ejemplo", async () => {
    // spawn (no spawnSync): el servidor de prueba vive en este proceso y debe poder responder mientras corre Chrome.
    const r = await new Promise<{ status: number | null; stdout: string; stderr: string }>((res) => {
      const c = spawn("python3", ["-c", RUN, fx, base, chrome!]);
      let stdout = "", stderr = "";
      c.stdout.on("data", (d) => (stdout += d)); c.stderr.on("data", (d) => (stderr += d));
      const to = setTimeout(() => c.kill(), 180000);
      c.on("close", (status) => { clearTimeout(to); res({ status, stdout, stderr }); });
    });
    assert.equal(r.status, 0, r.stderr);
    R = JSON.parse(r.stdout.trim().split("\n").pop()!);
  });
  it("captura PNG, JPEG grande (12 MP), JPEG enorme (108 MP), MIME vacío y octet-stream funcionan", () => {
    for (const k of ["captura", "jpeg_grande", "mime_vacio", "octet", "enorme"]) {
      assert.ok(R[k] && !R[k].err, k + " " + JSON.stringify(R[k]));
      assert.equal(R[k].jpeg, true, k);
      assert.deepEqual(R[k].rojo, ["top"], k + " conserva la orientación");
      assert.equal(Math.max(...R[k].size), 1100, k + " reducido a 1100");
    }
  });
  it("la orientación EXIF se sigue aplicando igual que antes (sin cambios para fotos que ya funcionaban)", () => {
    assert.deepEqual(R.exif3.rojo, ["bottom"]);
  });
  it("HEIC / HEIF de la galería (con tipo, sin tipo o con nombre .jpg) ahora se leen", () => {
    for (const k of ["heic", "heic_mime_vacio", "heic_nombre_jpg", "heif"]) {
      assert.ok(R[k] && !R[k].err, k + " " + JSON.stringify(R[k]));
      assert.equal(R[k].jpeg, true, k);
      assert.equal(Math.max(...R[k].size), 1100, k);
    }
    assert.deepEqual(R.heic.rojo, ["bottom"], "el HEIC de ejemplo trae EXIF 3: se aplica igual que en JPEG");
    assert.deepEqual(R.heif.rojo, ["right"], "el HEIF de ejemplo trae EXIF 6: se aplica igual que en JPEG");
    assert.equal(R.vendor_cargas, 1, "heic2any se carga una sola vez");
  });
  it("en el nuevo ticket, una foto HEIC de la galería llega a la vista previa", () => {
    assert.equal(R.flujo_ticket.preview, true, JSON.stringify(R.flujo_ticket));
    assert.ok(!R.flujo_ticket.toasts.some((t: string) => /No se pudo leer/.test(t)), JSON.stringify(R.flujo_ticket.toasts));
  });
  it("archivo vacío o HEIC sin conversor: mensaje específico", () => {
    assert.match(String(R.vacio.err), /vacía/);
    assert.match(String(R.heic_sin_conversor), /HEIC[\s\S]*Fotos de alta eficiencia/);
  });
});
