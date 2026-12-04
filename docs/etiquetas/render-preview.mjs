// Genera PNG de la etiqueta de recepción (mismo Code 128 y mismo tamaño que mc-recepciones.js).
// No toca la base. Uso: node docs/etiquetas/render-preview.mjs
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const outDir = join(root, "docs/etiquetas");
const src = readFileSync(join(root, "mc-productos.js"), "utf8");
const i = src.indexOf("function code128(s)");
const j = src.indexOf("async function renderFicha", i);
const code128 = new Function(src.slice(i, j) + "\nreturn code128;")();

const W = "89mm", H = "28mm";
function esc(v) {
  return String(v).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
}
function label({ orden, i: n, de, consig, nombre, codigo }) {
  const svg = code128(codigo);
  return `<div class="l"><div class="top"><span>Orden ${esc(orden)}</span><b>${n} de ${de}</b></div>` +
    (consig ? `<div class="tag">CONSIGNACIÓN</div>` : "") +
    `<div class="nm">${esc(nombre)}</div><div class="bars">${svg}</div><div class="cod">${esc(codigo)}</div></div>`;
}
function page(inner, title) {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>
    @page{size:${W} ${H};margin:0}html,body{margin:0;padding:0;background:#fff}
    .l{width:${W};height:${H};box-sizing:border-box;padding:1.1mm 2.4mm;font-family:Arial,Helvetica,sans-serif;display:flex;flex-direction:column;overflow:hidden}
    .top{display:flex;justify-content:space-between;font-size:7pt;font-weight:700;line-height:1.1}
    .tag{font-size:7pt;font-weight:800;letter-spacing:.04em}
    .nm{font-size:7.5pt;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .bars{flex:1;min-height:0}.bars svg{width:100%;height:100%;display:block}
    .cod{font:700 8pt ui-monospace,Menlo,Consolas,monospace;text-align:center;letter-spacing:.02em}
  </style></head><body>${inner}</body></html>`;
}

const ejemplos = [
  {
    file: "preview-consignacion.html", png: "preview-consignacion.png",
    html: label({ orden: "OC-2026-089", i: 1, de: 5, consig: true, nombre: "Heartleaf Cleansing Oil 200ml - ANUA", codigo: "SUNSU-HT-001" }),
  },
  {
    file: "preview-propio.html", png: "preview-propio.png",
    html: label({ orden: "OC-2026-102", i: 2, de: 4, consig: false, nombre: "MIXSOON Bean Essence [50ml]", codigo: "SUNSU-VK-005" }),
  },
];

mkdirSync(outDir, { recursive: true });
const pxW = Math.round(89 / 25.4 * 96);
const pxH = Math.round(28 / 25.4 * 96);
for (const ex of ejemplos) {
  const htmlPath = join(outDir, ex.file);
  const pngPath = join(outDir, ex.png);
  writeFileSync(htmlPath, page(ex.html, ex.png));
  execFileSync("timeout", ["20", "google-chrome",
    "--headless", "--disable-gpu", "--no-sandbox", "--hide-scrollbars", "--force-device-scale-factor=3",
    `--window-size=${pxW},${pxH}`, `--screenshot=${pngPath}`, `file://${htmlPath}`,
  ], { stdio: "inherit" });
  console.log(pngPath, pxW, pxH);
}
