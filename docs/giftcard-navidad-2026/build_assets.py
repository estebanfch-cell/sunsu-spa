#!/usr/bin/env python3
"""Genera los fondos de la Gift Card digital «Navidad 2026» (1348x896, igual que la normal)
a partir del arte azul «SUNSU – A SEOUL WINTER RITUAL».

Uso:  python3 docs/giftcard-navidad-2026/build_assets.py <arte-1.jpg> [carpeta-salida]
Salida: giftcard_navidad2026_portada.jpg / _tarjeta_base.jpg / _pag3_fondo.jpg
El logo (순수 SUNSU), el subtítulo y el pie de la tarjeta salen de giftcard_tarjeta_base.jpg
(mismo logo oficial que la gift card normal); todo lo demás es el arte nuevo.
"""
import sys, os
import cv2, numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter

W, H = 1348, 896
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
ART = sys.argv[1]
OUT = sys.argv[2] if len(sys.argv) > 2 else ROOT
FONT = "/usr/share/fonts/truetype/sand-box/google/Marcellus/Marcellus-Regular.ttf"

art = cv2.imread(ART)
h, w = art.shape[:2]
rng = np.random.default_rng(7)


def limpiar(im, rect, sigma_noise=5.0):
    """Borra una zona del disco central rellenando con el azul del contorno + grano."""
    x0, y0, x1, y1 = rect
    mask = np.zeros(im.shape[:2], np.uint8)
    cv2.rectangle(mask, (x0, y0), (x1, y1), 255, -1)
    circ = np.zeros_like(mask)
    cv2.circle(circ, (im.shape[1] // 2, im.shape[0] // 2), int(250 * im.shape[1] / 1254.0), 255, -1)  # solo dentro del anillo punteado
    mask = cv2.bitwise_and(mask, circ)
    s = 3
    small = cv2.resize(im, (im.shape[1] // s, im.shape[0] // s), interpolation=cv2.INTER_AREA)
    ms = cv2.resize(mask, (im.shape[1] // s, im.shape[0] // s), interpolation=cv2.INTER_NEAREST)
    out = cv2.inpaint(small, ms, 9, cv2.INPAINT_TELEA)
    out = cv2.GaussianBlur(out, (0, 0), 6)
    up = cv2.resize(out, (im.shape[1], im.shape[0]), interpolation=cv2.INTER_CUBIC).astype(np.float32)
    noise = rng.normal(0, sigma_noise, im.shape).astype(np.float32)
    noise = cv2.GaussianBlur(noise, (0, 0), 0.8)
    m = cv2.GaussianBlur(mask, (0, 0), 8).astype(np.float32)[..., None] / 255
    res = im.astype(np.float32) * (1 - m) + (up + noise) * m
    return np.clip(res, 0, 255).astype(np.uint8)


def a_landscape(im_bgr):
    """Cuadrado -> 1348x896: el arte se ajusta al ancho y se recorta la franja central (sin inventar nada)."""
    big = cv2.resize(im_bgr, (W, W), interpolation=cv2.INTER_AREA)
    y0 = (W - H) // 2
    out = big[y0:y0 + H]
    return Image.fromarray(cv2.cvtColor(out, cv2.COLOR_BGR2RGB))


def scrim(img, y0, y1, a0, a1, color=(66, 98, 146)):
    """Degradado suave de azul acero (a0 -> a1) para que el texto blanco se lea sobre el arte."""
    g = np.zeros((H, W), np.float32)
    ys = np.arange(y0, y1)
    g[y0:y1, :] = (a0 + (a1 - a0) * (ys - y0) / max(1, (y1 - y0)))[:, None]
    base = img.convert("RGBA")
    layer = Image.new("RGBA", img.size, color + (255,))
    layer.putalpha(Image.fromarray((np.clip(g, 0, 1) * 255).astype(np.uint8)))
    return Image.alpha_composite(base, layer).convert("RGB")


def alfa_blanco(src_path, regiones, lo=165, hi=235):
    """Máscara (alfa) del texto/logo blanco de la plantilla vieja, solo en las regiones dadas."""
    g = cv2.cvtColor(cv2.imread(src_path), cv2.COLOR_BGR2GRAY).astype(np.float32)
    a = np.clip((g - lo) / (hi - lo), 0, 1)
    m = np.zeros_like(a)
    for (x0, y0, x1, y1) in regiones:
        m[y0:y1, x0:x1] = 1
    return Image.fromarray((a * m * 255).astype(np.uint8))


def pegar_blanco(base, alfa, color=(255, 255, 255), sombra=(60, 88, 130), halo=True):
    base = base.convert("RGBA")
    if halo:  # sombra azul suave detrás para que se lea sobre el arte
        sh = alfa.filter(ImageFilter.GaussianBlur(3)).point(lambda v: min(255, int(v * 2.4)))
        base.paste(Image.new("RGBA", base.size, sombra + (255,)), (0, 0), sh)
    base.paste(Image.new("RGBA", base.size, color + (255,)), (0, 0), alfa)
    return base.convert("RGB")


def pegar_oscuro(base, alfa, color=(34, 62, 106), halo=(235, 244, 255)):
    """Texto azul oscuro con un halo claro muy suave: se lee sobre el arte azul."""
    base = base.convert("RGBA")
    sh = alfa.filter(ImageFilter.GaussianBlur(3)).point(lambda v: min(255, int(v * 1.6)))
    base.paste(Image.new("RGBA", base.size, halo + (255,)), (0, 0), sh)
    # trazo un poco más grueso para que el texto fino pese más
    thick = alfa.filter(ImageFilter.MaxFilter(3))
    base.paste(Image.new("RGBA", base.size, color + (255,)), (0, 0), thick)
    return base.convert("RGB")


def txt_oro(img, texto, cx, cy, size, track=0.0, grad=((255, 250, 233), (222, 186, 132))):
    """Texto estilo del arte (crema-dorado con relieve), centrado, con espaciado entre letras."""
    f = ImageFont.truetype(FONT, size)
    ws = [f.getlength(c) for c in texto]
    total = sum(ws) + track * size * (len(texto) - 1)
    layer = Image.new("L", img.size, 0)
    d = ImageDraw.Draw(layer)
    x = cx - total / 2
    for c, wc in zip(texto, ws):
        d.text((x, cy), c, font=f, fill=255, anchor="lm")
        x += wc + track * size
    bbox = layer.getbbox()
    if not bbox:
        return img
    gr = Image.new("RGB", img.size)
    gp = gr.load()
    y0, y1 = bbox[1], bbox[3]
    for yy in range(max(0, y0 - 2), min(img.size[1], y1 + 2)):
        t = min(1, max(0, (yy - y0) / max(1, y1 - y0)))
        col = tuple(int(grad[0][i] * (1 - t) + grad[1][i] * t) for i in range(3))
        for xx in range(bbox[0], bbox[2]):
            gp[xx, yy] = col
    sh = layer.filter(ImageFilter.GaussianBlur(3)).point(lambda v: int(v * 0.55))
    sh = ImageChops_offset(sh, 2, 3)
    base = img.convert("RGBA")
    base.paste(Image.new("RGBA", img.size, (92, 120, 160, 255)), (0, 0), sh)
    base.paste(gr.convert("RGBA"), (0, 0), layer)
    return base.convert("RGB")


def ImageChops_offset(im, dx, dy):
    from PIL import ImageChops
    return ImageChops.offset(im, dx, dy)


k = w / 1254.0
# ---------- 1) PORTADA: el arte ORIGINAL tal cual (SUNSU / A SEOUL WINTER RITUAL), solo recortado a 1348x896 ----------
a_landscape(art).save(os.path.join(OUT, "giftcard_navidad2026_portada.jpg"), quality=93)

# ---------- 2) Fondo limpio (sin el SUNSU central) ----------
limpio = limpiar(art, (int(415 * k), int(440 * k), int(840 * k), int(790 * k)))
bg = a_landscape(limpio)

old_base = os.path.join(ROOT, "giftcard_tarjeta_base.jpg")
# logo + subtítulo (arriba) y dirección (abajo) de la plantilla oficial; sin las píldoras
a_logo = alfa_blanco(old_base, [(380, 20, 970, 205)])          # 순수 SUNSU: blanco con sombra azul
a_sub = alfa_blanco(old_base, [(380, 205, 970, 300)])          # GLASS SKIN / FACIALES COREANOS: azul oscuro
a_pie = alfa_blanco(old_base, [(120, 815, 1230, 890)])         # dirección: azul oscuro
from PIL import ImageChops
a_top = ImageChops.lighter(a_logo, a_sub)
bg_s = scrim(bg, 0, 330, 0.18, 0.0)
tarjeta = pegar_blanco(bg_s, a_logo)
tarjeta = pegar_oscuro(tarjeta, ImageChops.lighter(a_sub, a_pie))
tarjeta.save(os.path.join(OUT, "giftcard_navidad2026_tarjeta_base.jpg"), quality=93)

# ---------- 3) Página 3: mismo fondo + logo arriba + panel esmerilado para el mensaje ----------
p3 = pegar_oscuro(pegar_blanco(scrim(bg, 0, 330, 0.18, 0.0), a_logo), a_sub).convert("RGBA")
panel = Image.new("RGBA", p3.size, (0, 0, 0, 0))
dp = ImageDraw.Draw(panel)
dp.rounded_rectangle((150, 322, W - 150, 872), radius=46, fill=(255, 255, 255, 214), outline=(201, 169, 106, 255), width=3)
sh = Image.new("RGBA", p3.size, (0, 0, 0, 0))
ImageDraw.Draw(sh).rounded_rectangle((150, 332, W - 150, 884), radius=46, fill=(60, 88, 130, 70))
sh = sh.filter(ImageFilter.GaussianBlur(14))
p3 = Image.alpha_composite(Image.alpha_composite(p3, sh), panel).convert("RGB")
p3.save(os.path.join(OUT, "giftcard_navidad2026_pag3_fondo.jpg"), quality=93)
print("ok", OUT)
