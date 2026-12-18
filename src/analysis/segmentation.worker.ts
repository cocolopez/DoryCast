// Web Worker: corre la segmentación fuera del hilo de la interfaz para que la
// ventana no se congele con mallas de cientos de miles de triángulos.
import { segmentTeeth } from "./segmentation";
import type { SegInput } from "./segmentation";

const ctx = self as unknown as Worker;

ctx.onmessage = (e: MessageEvent<SegInput>) => {
  try {
    const result = segmentTeeth(e.data);
    ctx.postMessage({ ok: true, result }, [result.labels.buffer]);
  } catch (err) {
    ctx.postMessage({ ok: false, error: (err as Error).message });
  }
};
