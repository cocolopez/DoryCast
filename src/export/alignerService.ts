// Arma alineadores en Web Workers (la interfaz no se congela y se pueden armar varias etapas a la vez).
// Sin Worker (pruebas en Node) se arma en el mismo hilo.
import { buildAligner } from "./aligner";
import type { AlignerOptions, AlignerResult, AlignerSolid, Progress } from "./aligner";
import type { Vec3 } from "../analysis/vec";

export function runAligner(solids: AlignerSolid[], occlusal: Vec3, opt: AlignerOptions, onProgress?: (f: number, m: string) => void, signal?: Progress): Promise<AlignerResult | null> {
  if (typeof Worker === "undefined") return buildAligner(solids, occlusal, opt, onProgress, signal);
  return new Promise<AlignerResult | null>((resolve, reject) => {
    let worker: Worker;
    try {
      worker = new Worker(new URL("./aligner.worker.ts", import.meta.url), { type: "module" });
    } catch {
      buildAligner(solids, occlusal, opt, onProgress, signal).then(resolve, reject);
      return;
    }
    let finished = false;
    const finish = (fn: () => void): void => {
      if (finished) return;
      finished = true;
      clearInterval(poll);
      worker.terminate();
      fn();
    };
    // la cancelación corta el worker de inmediato
    const poll = setInterval(() => {
      if (signal?.cancelled) finish(() => resolve(null));
    }, 150);
    worker.onmessage = (e: MessageEvent<{ type: "progress" | "done" | "error"; f?: number; m?: string; result?: AlignerResult | null; error?: string }>) => {
      const d = e.data;
      if (d.type === "progress") onProgress?.(d.f ?? 0, d.m ?? "");
      else if (d.type === "done") finish(() => resolve(d.result ?? null));
      else finish(() => reject(new Error(d.error ?? "Error desconocido al armar el alineador")));
    };
    worker.onerror = (e) => finish(() => reject(new Error(e.message || "Falló el proceso del alineador")));
    worker.postMessage({ solids, occlusal, opt });
  });
}

/** Cantidad de alineadores que conviene armar a la vez (cada uno usa ~100 MB de grilla). */
export function suggestedConcurrency(isAndroid: boolean, cores = typeof navigator !== "undefined" ? navigator.hardwareConcurrency || 2 : 2): number {
  if (typeof Worker === "undefined") return 1;
  return Math.max(1, Math.min(isAndroid ? 2 : 3, cores - 1));
}

/** Corre `fn` sobre cada elemento con hasta `limit` tareas a la vez; devuelve los resultados en el mismo orden. Corta al primer error. */
export async function mapPool<T, R>(items: readonly T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  let failed: unknown = null;
  const lane = async (): Promise<void> => {
    while (failed === null) {
      const i = next++;
      if (i >= items.length) return;
      try {
        out[i] = await fn(items[i], i);
      } catch (e) {
        failed = e ?? new Error("error");
        throw e;
      }
    }
  };
  const lanes = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, lane);
  await Promise.all(lanes);
  return out;
}
