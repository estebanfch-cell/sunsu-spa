import asyncio, json, sys
from urllib.parse import urlencode
from playwright.async_api import async_playwright
ROOT = sys.argv[1]
MSG_262 = "Muchas gracias Vero por todo tu apoyo este 2026. Vamos con todo el 2027."
MSG_LARGO = "Gracias por acompañarnos durante todo este año tan especial, te deseamos un 2027 lleno de luz, salud y momentos lindos junto a ti."
CASOS = [
  ("corto", dict(para="Vero", de="Esteban y Emi", facial="Facial Premium", msg="Feliz aniversario")),
  ("262", dict(para="Vero", de="Esteban y Emi", facial="Facial Premium", msg=MSG_262)),
  ("largo", dict(para="Vero", de="Esteban y Emi", facial="Facial Premium", msg=MSG_LARGO)),
  ("campos", dict(para="María Fernanda Villacís de la Torre", de="Esteban Orazio Ferlito y María Emilia Gallegos", facial="Facial Glass Skin Coreano Premium", msg="Feliz cumpleaños")),
  ("campos_xl", dict(para="María Fernanda Villacís de la Torre y familia", de="Esteban Orazio Ferlito Chiriboga y María Emilia Gallegos Bustamante", facial="Facial Glass Skin Coreano Premium con radiofrecuencia", msg=MSG_262)),
]
HTML = '''<!doctype html><html><body>
<input type="hidden" id="gcd-para"><input type="hidden" id="gcd-de"><input type="hidden" id="gcd-facial"><input type="hidden" id="gcd-msg"><input type="hidden" id="gcd-cod"><input type="hidden" id="gcd-val">
<canvas id="gcd-canvas"></canvas><div id="toast"></div>
<script src="beta-screens.js"></script>
<script>
window.api = function(){ return Promise.resolve({error:'x'}); };
const q = new URLSearchParams(location.search);
for (const k of ['para','de','facial','msg','cod','val']) document.getElementById('gcd-'+k).value = q.get(k)||'';
if (q.get('tema')) localStorage.setItem('sunsu_gcd_tema:'+(q.get('cod')||'_'), q.get('tema'));
window.onload = function(){ setTimeout(function(){ dibujarGiftCard(); setTimeout(function(){ dibujarGiftCard(); document.body.setAttribute('data-done','1'); }, 1200); }, 200); };
</script></body></html>'''
import tempfile, os
TMP = os.path.join(ROOT, "_dev164_test.html")
open(TMP, "w").write(HTML)

async def main():
    out = []
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=sys.argv[2], args=['--no-sandbox', '--allow-file-access-from-files'])
        pg = await b.new_page(viewport={'width': 1400, 'height': 1000})
        for tema in ["normal", "navidad2026"]:
            for nombre, c in CASOS:
                q = dict(c); q.update(cod="26-262", val="Junio 2027", tema=tema)
                await pg.goto("file://" + TMP + "?" + urlencode(q))
                await pg.wait_for_selector('body[data-done="1"]', timeout=20000)
                lay = await pg.evaluate("window._gcdUltimoLayout")
                out.append(dict(tema=tema, caso=nombre, lay=lay))
        # Botón WhatsApp: simula iPhone y captura lo que se comparte
        wa = await pg.evaluate('''async () => {
          window._gcMsgTpl = '{para}, un facial & un momento especial solo para ti ❤️ Te esperamos en Sunsu Spa ✨ ';
          document.getElementById('gcd-para').value = 'Vero';
          document.getElementById('gcd-cod').value = '26-262';
          let compartido = null, copiado = null;
          const origCopiar = window._copiarTexto_;
          window._copiarTexto_ = (t) => { copiado = t; };
          navigator.share = (d) => { compartido = { texto: d.text || '', archivos: (d.files || []).map(f => f.type) }; return Promise.resolve(); };
          navigator.canShare = () => true;
          window._gcdPDF = (cb) => cb(new Blob(['%PDF'], { type: 'application/pdf' }), 'gc.pdf');
          window._gcdGuardarRegistro = () => {};
          const ua = navigator.userAgent;
          Object.defineProperty(navigator, 'userAgent', { value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', configurable: true });
          _compartirGiftCardOk();
          await new Promise(r => setTimeout(r, 300));
          window._copiarTexto_ = origCopiar;
          return { compartido, copiado, ua: !!ua };
        }''')
        out.append(dict(tema="wa", caso="iphone", lay=wa))
        await b.close()
    try:
        os.remove(TMP)
    except OSError:
        pass
    print(json.dumps(out, ensure_ascii=False))
asyncio.run(main())
