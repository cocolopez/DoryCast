// Ejecuta la segmentación en un Web Worker; si no hay Worker (pruebas en Node o
// entornos limitados) la corre en el mismo hilo.
import { segmentTeeth } from "./segmentation";
import type { SegInput, SegResult } from "./segmentation";

export function runSegmentation(input: SegInput): Promise<SegResult> {
  if (typeof Worker === "undefined") return Promise.resolve(segmentTeeth(input));
  return new Promise<SegResult>((resolve, reject) => {
    let worker: Worker;
    try {
      worker = new Worker(new URL("./segmentation.worker.ts", import.meta.url), { type: "module" });
    } catch {
      // Sin Worker disponible: se calcula en el hilo principal.
      try {
        resolve(segmentTeeth(input));
      } catch (err) {
        reject(err);
      }
      return;
    }
    worker.onmessage = (e: MessageEvent<{ ok: boolean; result?: SegResult; error?: string }>) => {
      worker.terminate();
      if (e.data.ok && e.data.result) resolve(e.data.result);
      else reject(new Error(e.data.error ?? "Error desconocido al segmentar"));
    };
    worker.onerror = (e) => {
      worker.terminate();
      reject(new Error(e.message || "Falló el proceso de segmentación"));
    };
    worker.postMessage(input);
  });
}
