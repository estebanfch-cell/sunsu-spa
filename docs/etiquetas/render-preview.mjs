// PNG de la etiqueta 50 mm × 20 mm, con el mismo HTML que mc-etiquetas.js.
// Uso: node docs/etiquetas/render-preview.mjs
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const outDir = join(root, "docs/etiquetas");
const prod = readFileSync(join(root, "mc-productos.js"), "utf8");
const i = prod.indexOf("function code128(s)");
const j = prod.indexOf("async function renderFicha", i);
const code128 = new Function(prod.slice(i, j) + "\nreturn code128;")();

const ctx = {
  document: {
    getElementById: () => null,
    createElement: () => ({ style: {}, textContent: "" }),
    head: { appendChild() {} },
    addEventListener() {},
  },
};
ctx.window = ctx;
ctx.globalThis = ctx;
vm.runInNewContext(readFileSync(join(root, "mc-etiquetas.js"), "utf8"), ctx);
const E = ctx.MCEtiquetas;

function pagina(o) {
  const svg = code128(o.codigo);
  const cuerpo = E.una({ ...o, svg, i: o.i, n: o.n });
  return E.pagina(cuerpo, o.codigo);
}

const ejemplos = [
  {
    file: "preview-consignacion.html", png: "preview-consignacion.png",
    o: { orden: "OC-2026-089", i: 1, n: 5, consig: true, nombre: "Heartleaf Cleansing Oil 200ml - ANUA", codigo: "SUNSU-HT-001" },
  },
  {
    file: "preview-propio.html", png: "preview-propio.png",
    o: { orden: "OC-2026-102", i: 2, n: 4, consig: false, nombre: "MIXSOON Bean Essence [50ml]", codigo: "SUNSU-VK-005" },
  },
];

mkdirSync(outDir, { recursive: true });
const pxW = Math.round(51 / 25.4 * 96);
const pxH = Math.round(19 / 25.4 * 96);
for (const ex of ejemplos) {
  const htmlPath = join(outDir, ex.file);
  const pngPath = join(outDir, ex.png);
  writeFileSync(htmlPath, pagina(ex.o));
  try {
    execFileSync("timeout", ["12", "google-chrome",
      "--headless", "--disable-gpu", "--no-sandbox", "--hide-scrollbars", "--force-device-scale-factor=4",
      `--user-data-dir=/tmp/chrome-etq-${ex.png}`,
      `--window-size=${pxW},${pxH}`, `--screenshot=${pngPath}`, `file://${htmlPath}`,
    ], { stdio: "inherit" });
  } catch (err) {
    if (!err || err.status !== 124) throw err;
  }
  console.log(pngPath, pxW, pxH);
}
