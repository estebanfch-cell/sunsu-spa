/**
 * Trabajo de segundo plano (Emilia 28/11: «envío un ticket y tiene que enviar enseguida»).
 * En producción (Edge Runtime) la respuesta sale de una y el trabajo sigue con EdgeRuntime.waitUntil.
 * En los tests (sin EdgeRuntime) se espera aquí mismo, así los casos siguen viendo el resultado.
 */
type ER = { waitUntil?: (p: Promise<unknown>) => void };

export function hayFondo(): boolean {
  try {
    const er = (globalThis as { EdgeRuntime?: ER }).EdgeRuntime;
    return !!(er && typeof er.waitUntil === "function");
  } catch { return false; }
}

/** Corre `fn` sin frenar la respuesta. Devuelve el resultado solo cuando no hay segundo plano (tests). */
export async function enFondo<T>(nombre: string, fn: () => Promise<T>): Promise<T | undefined> {
  if (!hayFondo()) return await fn();
  const t0 = Date.now();
  const run = fn().then(
    (r) => { const ms = Date.now() - t0; if (ms > 3000) console.log(JSON.stringify({ fondo: nombre, ms })); return r; },
    (e) => { console.error("fondo", nombre, String(e).slice(0, 300)); return undefined; },
  );
  (globalThis as { EdgeRuntime?: ER }).EdgeRuntime!.waitUntil!(run);
  return undefined;
}

/** Un solo trabajo de cada tipo a la vez por isolate: si llega otro mientras corre, se repite una vez al final. */
const corriendo = new Map<string, { otra: boolean }>();
export function enFondoUnico(nombre: string, fn: () => Promise<unknown>): Promise<unknown> {
  if (!hayFondo()) return fn();
  const st = corriendo.get(nombre);
  if (st) { st.otra = true; return Promise.resolve(undefined); }
  const estado = { otra: false };
  corriendo.set(nombre, estado);
  const ciclo = async () => {
    try {
      do { estado.otra = false; await fn(); } while (estado.otra);
    } finally { corriendo.delete(nombre); }
  };
  return enFondo(nombre, ciclo);
}
