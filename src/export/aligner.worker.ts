// Web Worker: arma un alineador fuera del hilo de la interfaz (la grilla de voxels es pesada).
import { buildAligner } from "./aligner";
import type { AlignerOptions, AlignerSolid } from "./aligner";
import type { Vec3 } from "../analysis/vec";

const ctx = self as unknown as Worker;

ctx.onmessage = async (e: MessageEvent<{ solids: AlignerSolid[]; occlusal: Vec3; opt: AlignerOptions }>) => {
  try {
    const res = await buildAligner(e.data.solids, e.data.occlusal, e.data.opt, (f, m) => ctx.postMessage({ type: "progress", f, m }));
    ctx.postMessage({ type: "done", result: res });
  } catch (err) {
    ctx.postMessage({ type: "error", error: (err as Error).message });
  }
};
