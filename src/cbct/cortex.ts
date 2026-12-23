// Espesor de la cortical vestibular a partir de muestras del CBCT. Puro: recibe una función que da el HU en un punto.

import type { V3 } from "./volume";

export interface CortexResult {
  /** Distancia (mm) desde el punto de partida hasta el hueso (primer valor ≥ umbral de hueso); null = no se encontró hueso. */
  surface: number | null;
  /** Espesor (mm) de la cortical (valores seguidos ≥ umbral de cortical desde la superficie del hueso); 0 = sin cortical detectable. */
  thickness: number | null;
}

/**
 * Recorre desde `start` en la dirección `dir` (unitaria, hacia adentro del hueso) hasta `maxMm`.
 * @param th  bone: HU mínimo de hueso; cortical: HU mínimo de cortical
 */
export function corticalThickness(sample: (p: V3) => number, start: V3, dir: V3, th: { bone: number; cortical: number }, maxMm = 8, step = 0.2): CortexResult {
  const at = (s: number): number => sample([start[0] + dir[0] * s, start[1] + dir[1] * s, start[2] + dir[2] * s]);
  let s0: number | null = null;
  for (let s = 0; s <= maxMm + 1e-9; s += step) {
    if (at(s) >= th.bone) { s0 = s; break; }
  }
  if (s0 === null) return { surface: null, thickness: null };
  let end = s0;
  let gap = 0;
  // tolera una muestra suelta por debajo del umbral (ruido)
  for (let s = s0; s <= maxMm + 1e-9; s += step) {
    if (at(s) >= th.cortical) { end = s + step; gap = 0; }
    else if (++gap > 1) break;
  }
  const t = end > s0 ? end - s0 : 0;
  return { surface: s0, thickness: t };
}

/** Resumen de varias medidas a lo largo de una línea de corte (mm). */
export function summarizeCortex(rs: CortexResult[]): { mean: number; min: number; found: number; total: number } | null {
  const ok = rs.filter((r) => r.thickness !== null) as { surface: number; thickness: number }[];
  if (ok.length === 0) return null;
  const ts = ok.map((r) => r.thickness);
  return { mean: ts.reduce((s, x) => s + x, 0) / ts.length, min: Math.min(...ts), found: ok.length, total: rs.length };
}
