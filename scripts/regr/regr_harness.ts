// Corre acciones de LECTURA contra producción con escrituras bloqueadas y guarda el JSON. Uso: node regr_harness.ts <dir_api> <salida.json> <uid> <rol>
const [dir, outFile, uid, rol] = process.argv.slice(2);
const { handle } = await import(dir + "/handlers.ts");
const mods = (await import("node:fs")).readFileSync(dir + "/index.ts", "utf8").split("\n").filter((l) => /^import "/.test(l)).map((l) => l.match(/"(.*)"/)![1]);
for (const m of mods) await import(dir + "/" + m.replace("./", ""));
const { SupabaseDb } = await import(dir + "/db.ts");
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!, URL0 = "https://heuolwxyxoezkewyufrl.supabase.co";
const blocked: string[] = [];
const f: typeof fetch = async (u, init) => {
  const m = (init?.method || "GET").toUpperCase();
  if (m !== "GET") { blocked.push(m + " " + String(u).split("/rest/v1/")[1]); return new Response("null", { status: 200 }); }
  for (let i = 0; ; i++) { const r = await fetch(u, init); if (r.status < 500 || i >= 5) return r; await new Promise((ok) => setTimeout(ok, 1500 * (i + 1))); }
};
class RO extends SupabaseDb {
  async write(): Promise<null> { blocked.push("write"); return null; }
  async all(t: string) { const rows = await super.all(t); if (t === "sesiones") return [...rows, { token: "prof-ro", uid, rol, name: "Prof", exp: "2099-01-01T00:00:00Z" }]; return rows; }
}
const NOW = new Date("2026-12-04T23:30:00Z");
const jobs: [string, Record<string, unknown>][] = JSON.parse((await import("node:fs")).readFileSync(process.env.JOBS!, "utf8"));
const out: Record<string, unknown> = {};
for (const [a, p] of jobs) {
  const db = new RO(URL0, KEY, f).activarMemo();
  const ctx = { db, now: NOW, env: {}, fetchImpl: f, legacyLogin: async () => ({}), token: "prof-ro" } as never;
  try { out[a + " " + JSON.stringify(p)] = JSON.parse(JSON.stringify(await handle(a, { token: "prof-ro", ...p }, ctx) ?? null)); }
  catch (e) { out[a + " " + JSON.stringify(p)] = { __throw: String(e).slice(0, 300) }; }
}
(await import("node:fs")).writeFileSync(outFile, JSON.stringify(out));
console.log("listo", Object.keys(out).length, "bloqueadas:", blocked.length);
process.exit(0);
