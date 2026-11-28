# Gift card digital · Navidad 2026 (PREVIEW, sin publicar)

- Selector «Gift card digital normal / Gift card Navidad 2026» sobre la vista previa (vender, detalle y pantalla del generador).
- Solo cambia el arte (fondos + colores de píldoras/texto); el generador, los campos (Para/De/Facial/Mensaje/Código/Válido hasta), el PDF de 3 páginas, los 5 links, WhatsApp y Descargar son el mismo código.
- La elección se guarda por código de gift card en este navegador (`localStorage`, clave `sunsu_gcd_tema:<código>`). Guardarla en la base requiere una columna nueva (no incluida en el preview).
- Fondos: `build_assets.py <arte-1> [salida]` → `giftcard_navidad2026_{portada,tarjeta_base,pag3_fondo}.jpg` (1348×896).
- Preview local: servir la raíz del repo (`python3 -m http.server`) y abrir `docs/giftcard-navidad-2026/preview.html?vista=detalle|nueva|antiguo&tema=normal|navidad2026` (API simulada, datos ficticios).
- Para publicar falta: subir versión de `beta-screens.js` / `mc-giftcards.js` en index.html, `CACHE` de sw.js y los tests que la fijan.
