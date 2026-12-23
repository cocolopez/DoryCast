import type { SetupSession } from "../setup/session";
import { PrintBuilder, type PrintModel, type PrintOptions } from "./printModel";

type Mat = ArrayLike<number>;

/** Matrices de todos los dientes de la sesión en una etapa. */
function stageMatrices(s: SetupSession, stage: number): Map<number, Mat> {
  const m = new Map<number, Mat>();
  for (const f of s.teethPresent) m.set(f, s.matrixAt(f, stage).elements);
  return m;
}

/**
 * Arma un modelo imprimible por etapa. La base se calcula con el casco de las
 * etapas inicial, intermedia y final, así que mide lo mismo en todas.
 * `labelOf(stage)` da el texto en relieve de cada etapa.
 */
export function buildPrintModels(
  s: SetupSession,
  opt: PrintOptions,
  stages: number[],
  labelOf: (stage: number) => string,
  onProgress?: (done: number, total: number) => void,
): { stage: number; model: PrintModel }[] {
  const src = s.printSource();
  if (!opt.attachments) src.features = [];
  if (opt.pontics === false) src.pontics = [];
  const hull = [0, Math.round(s.total / 2), s.total].map((st) => stageMatrices(s, st));
  const builder = new PrintBuilder(src, opt, hull);
  const out: { stage: number; model: PrintModel }[] = [];
  stages.forEach((st, i) => {
    out.push({ stage: st, model: builder.build(stageMatrices(s, st), labelOf(st)) });
    onProgress?.(i + 1, stages.length);
  });
  return out;
}
