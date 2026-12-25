// Puente entre una sesión de Setup y el alineador: piezas de cada etapa (dientes movidos, ataches y pónticos).

import { Matrix4 } from "three";
import type { SetupSession } from "../setup/session";
import { orientOpen, outward } from "./aligner";
import { runAligner } from "./alignerService";
import type { AlignerOptions, AlignerResult, AlignerSolid, Progress } from "./aligner";

function transform(positions: ArrayLike<number>, m: Matrix4): number[] {
  const e = m.elements;
  const out = new Array<number>(positions.length);
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i], y = positions[i + 1], z = positions[i + 2];
    out[i] = e[0] * x + e[4] * y + e[8] * z + e[12];
    out[i + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
    out[i + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
  }
  return out;
}

/** Piezas sólidas de una etapa. */
export function alignerSolids(s: SetupSession, stage: number, o: { attachments: boolean; pontics: boolean }): AlignerSolid[] {
  const src = s.printSource();
  const out: AlignerSolid[] = [];
  for (const t of src.teeth) {
    const tp = transform(t.positions, s.matrixAt(t.fdi, stage));
    out.push({ fdi: t.fdi, tooth: true, positions: tp, index: orientOpen(tp, t.index) });
  }
  if (o.attachments) {
    for (const f of src.features) {
      const m = s.matrixAt(f.fdi, stage).multiply(new Matrix4().fromArray(Array.from(f.local)));
      out.push({ fdi: f.fdi, tooth: false, positions: transform(f.positions, m), index: outward(transform(f.positions, m), f.index) });
    }
  }
  if (o.pontics) for (const p of src.pontics ?? []) out.push({ fdi: 0, tooth: false, positions: p.positions, index: outward(p.positions, p.index) });
  return out;
}

export function buildAlignerStage(s: SetupSession, stage: number, opt: AlignerOptions, inc: { attachments: boolean; pontics: boolean }, onProgress?: (f: number, m: string) => void, signal?: Progress): Promise<AlignerResult | null> {
  return runAligner(alignerSolids(s, stage, inc), s.occlusal, opt, onProgress, signal);
}
