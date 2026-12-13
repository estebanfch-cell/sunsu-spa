// DEV-101: corre el api REAL (código viejo o nuevo) contra la copia LOCAL de producción (Postgres 17 + PostgREST 12, solo en esta
// caja) con la latencia medida en producción (60 ms + 9 MB/s por viaje). Sesiones FALSAS solo en la copia local (h-admin, h-andrea…).
// Uso: node --experimental-strip-types harness.ts <raíz> <casos.json> <salida.json> [reps]
import { readFileSync, writeFileSync, existsSync } from "node:fs";
const ROOT = process.argv[2], CASOS = JSON.parse(readFileSync(process.argv[3], "utf8")), OUT = process.argv[4], REP = Number(process.argv[5] || 2);
const api = ROOT + "/supabase/functions/api/";
const { SupabaseDb } = await import(api + "db.ts");
const { handle } = await import(api + "handlers.ts");
for (const f of readFileSync(api + "index.ts", "utf8").matchAll(/^import "\.\/([\w]+\.ts)";/gm)) await import(api + f[1]);
if (process.env.MISS) { const o = SupabaseDb.prototype.consultarRed; SupabaseDb.prototype.consultarRed = function (t: string, q: any) { console.error("MISS " + t + " " + JSON.stringify(q).slice(0, 600)); return o.call(this, t, q); }; }
const LOTES = existsSync(api + "lote.ts") ? (await import(api + "lote.ts")).LOTES : {};
const KEY = readFileSync((process.env.COPIA_DIR || "/workspace/dev101-rpc") + "/jwt_local.txt", "utf8").trim();
const L0 = Number(process.env.L0 ?? 60), BW = 9 * 1024 * 1024 / 1000;
const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));
const fetchLocal = (async (u: string, init: any) => {
  const url = String(u).replace(/^https:\/\/local\/rest\/v1/, "http://localhost:3009");
  if (!/^http:\/\/localhost:3009\//.test(url)) throw new Error("sin red externa: " + u);
  const t0 = Date.now();
  const res = await fetch(url, init);
  const txt = await res.text();
  const falta = L0 + txt.length / BW - (Date.now() - t0);
  if (falta > 0) await dormir(falta);
  return new Response(res.status === 204 ? null : txt, { status: res.status, headers: res.headers });
}) as unknown as typeof fetch;
const NOW = new Date(process.env.NOW || "2026-12-13T00:10:00Z");
const out: Record<string, any> = {};
for (const c of CASOS) {
  const [accion, body, token] = c;
  const key = accion + " " + token + " " + JSON.stringify(body);
  const ms: number[] = []; let res: any = null, db = 0, serv = 0, err = "", seq = "";
  for (let i = 0; i < REP; i++) {
    const dbReal: any = new SupabaseDb("https://local", KEY, fetchLocal).activarMemo();
    const ctx: any = { db: dbReal, now: NOW, env: {}, fetchImpl: (async () => { throw new Error("sin red"); }), legacyLogin: async () => ({}) };
    ctx.raiz = { ...ctx };
    const b = { ...body, token };
    const t0 = Date.now();
    const lote = LOTES[accion];
    if (lote && typeof dbReal.iniciarLote === "function") dbReal.iniciarLote(lote, { ...lote.args(b, NOW), token, accion });
    if (typeof dbReal.precargar === "function") dbReal.precargar(accion);
    try { res = await handle(accion, b, ctx); } catch (e) { res = { excepcion: String(e).slice(0, 200) }; }
    ms.push(Date.now() - t0); db = dbReal.llamadas; serv = dbReal.servidas || 0;
    if (typeof dbReal.aprender === "function") dbReal.aprender(accion);
    if (dbReal.traza) seq = dbReal.traza.map((x: any) => x[3] + "+" + x[1] + ":" + x[0].replace(/^all:/, "*") + "/" + x[2]).join(" ");
  }
  out[key] = { ms, db, serv, res, seq: process.env.SEQ ? seq : undefined };
}
writeFileSync(OUT, JSON.stringify(out));
console.log("casos", CASOS.length);
