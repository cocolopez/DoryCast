// Lazo inteligente: el usuario marca una zona sobre un diente y el programa la completa hasta
// los surcos que lo separan de la encía y de los vecinos.
//
// Lógica pura. Arma semillas para `segmentTeeth` (la misma segmentación por surcos de siempre):
// el diente elegido nace en el centro de lo marcado, los demás dientes ya segmentados compiten
// desde su centro y la encía desde puntos lejanos. Después solo se repinta lo que era encía
// (o ya era de ese diente) más lo que el usuario encerró: no se le roba nada a otro diente.

import type { SegSeed } from "./segmentation";
import type { Vec3 } from "./vec";

/** Distancia mínima (mm) entre el centro de lo marcado y una semilla de encía. */
const GUM_MIN_DIST = 7;
const MAX_GUM_SEEDS = 12;

function nearestOf(positions: ArrayLike<number>, ids: readonly number[], p: Vec3): number {
  let best = ids[0];
  let bd = Infinity;
  for (const v of ids) {
    const dx = positions[3 * v] - p[0], dy = positions[3 * v + 1] - p[1], dz = positions[3 * v + 2] - p[2];
    const d = dx * dx + dy * dy + dz * dz;
    if (d < bd) {
      bd = d;
      best = v;
    }
  }
  return best;
}

function centroid(positions: ArrayLike<number>, ids: readonly number[]): Vec3 {
  let x = 0, y = 0, z = 0;
  for (const v of ids) {
    x += positions[3 * v];
    y += positions[3 * v + 1];
    z += positions[3 * v + 2];
  }
  const n = ids.length || 1;
  return [x / n, y / n, z / n];
}

const pt = (positions: ArrayLike<number>, v: number): Vec3 => [positions[3 * v], positions[3 * v + 1], positions[3 * v + 2]];

/**
 * Semillas para completar el diente `tooth` a partir de los vértices `selected` que marcó el usuario.
 * Devuelve null si no hay con qué (lo marcado está vacío, es encía o no hay encía lejos para comparar).
 */
export function snapSeeds(positions: ArrayLike<number>, labels: ArrayLike<number>, selected: readonly number[], tooth: number): SegSeed[] | null {
  if (tooth <= 0 || selected.length === 0) return null;
  const center = pt(positions, nearestOf(positions, selected, centroid(positions, selected)));
  const seeds: SegSeed[] = [{ label: tooth, point: center }];

  // Otros dientes ya segmentados: un punto de su propia superficie, el más cercano a su centro.
  const byLabel = new Map<number, number[]>();
  for (let v = 0; v < labels.length; v++) {
    const l = labels[v];
    if (l > 0 && l !== tooth) {
      let a = byLabel.get(l);
      if (!a) byLabel.set(l, (a = []));
      a.push(v);
    }
  }
  for (const [l, ids] of byLabel) seeds.push({ label: l, point: pt(positions, nearestOf(positions, ids, centroid(positions, ids))) });

  // Encía: muestreo del punto más alejado entre los vértices lejos de lo marcado.
  const far: number[] = [];
  const stride = Math.max(1, Math.floor(labels.length / 20000));
  for (let v = 0; v < labels.length; v += stride) {
    if (labels[v] !== 0) continue;
    const dx = positions[3 * v] - center[0], dy = positions[3 * v + 1] - center[1], dz = positions[3 * v + 2] - center[2];
    if (dx * dx + dy * dy + dz * dz >= GUM_MIN_DIST * GUM_MIN_DIST) far.push(v);
  }
  if (far.length === 0) return null;
  const chosen: number[] = [far[0]];
  const dmin = new Float64Array(far.length).fill(Infinity);
  while (chosen.length < Math.min(MAX_GUM_SEEDS, far.length)) {
    const last = chosen[chosen.length - 1];
    let bi = -1, bd = -1;
    for (let i = 0; i < far.length; i++) {
      const v = far[i];
      const dx = positions[3 * v] - positions[3 * last], dy = positions[3 * v + 1] - positions[3 * last + 1], dz = positions[3 * v + 2] - positions[3 * last + 2];
      const d = dx * dx + dy * dy + dz * dz;
      if (d < dmin[i]) dmin[i] = d;
      if (dmin[i] > bd) {
        bd = dmin[i];
        bi = i;
      }
    }
    if (bi < 0 || bd <= 0) break;
    chosen.push(far[bi]);
  }
  for (const v of chosen) seeds.push({ label: 0, point: pt(positions, v) });
  return seeds;
}

/**
 * Vértices que hay que pintar con `tooth`: los que la segmentación asignó a ese diente y eran
 * encía o ya eran suyos, más todo lo que el usuario encerró. `stealable`: dientes mal segmentados (los que el
 * programa marcó como dudosos) a los que sí se les puede quitar superficie.
 */
export function snapResult(newLabels: ArrayLike<number>, oldLabels: ArrayLike<number>, selected: readonly number[], tooth: number, stealable: ReadonlySet<number> = new Set()): number[] {
  const out = new Set<number>(selected);
  for (let v = 0; v < newLabels.length; v++) {
    if (newLabels[v] === tooth && (oldLabels[v] === 0 || oldLabels[v] === tooth || stealable.has(oldLabels[v]))) out.add(v);
  }
  return [...out];
}
