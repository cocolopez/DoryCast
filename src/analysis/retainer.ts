// Retenedor fijo lingual de canino a canino: recorrido del alambre sobre la cara lingual de los dientes segmentados.
//
// Por cada diente se toman 3 puntos (mesial, centro y distal) de la cara lingual, a `dropMm` del borde incisal hacia la encía,
// y se los separa de la superficie `offsetMm` (el eje del alambre queda sobre el esmalte, a la altura del composite).
// Es una guía de trabajo: da el largo de alambre y una forma para doblarlo; la colocación final es clínica.

import type { ToothMetric } from "./toothMetrics";
import { MIN_TOOTH_VERTICES } from "./toothMetrics";
import type { Vec3 } from "./vec";

export const RETAINER_TEETH = { upper: [13, 12, 11, 21, 22, 23], lower: [43, 42, 41, 31, 32, 33] } as const;

export interface RetainerOptions {
  /** mm desde el borde incisal hacia la encía, sobre la cara lingual. */
  dropMm?: number;
  /** mm entre la superficie del diente y el eje del alambre. */
  offsetMm?: number;
  /** Dientes en orden (por defecto de canino a canino). */
  teeth?: readonly number[];
  /** Cara por la que pasa el alambre: lingual (retenedor fijo, por defecto) o labial (arco vestibular del removible). */
  side?: "lingual" | "labial";
}

export interface RetainerPath {
  /** Todos los puntos del alambre, en orden. */
  points: Vec3[];
  /** Puntos por diente. */
  perTooth: { fdi: number; points: Vec3[] }[];
  /** Largo total (mm) del recorrido. */
  lengthMm: number;
  /** Dientes que no se pudieron usar (no están o no tienen superficie lingual en esa altura). */
  missing: number[];
}

const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
const unit = (a: Vec3): Vec3 => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/**
 * @param crownDir  hacia dónde apuntan los bordes incisales (superior: hacia abajo; inferior: hacia arriba)
 * @param centerOf  centro de la arcada (se calcula con todos los dientes si no se da)
 */
export function planRetainer(
  positions: ArrayLike<number>,
  labels: ArrayLike<number>,
  metrics: readonly ToothMetric[],
  upper: boolean,
  crownDir: Vec3,
  opts: RetainerOptions = {},
): RetainerPath {
  const drop = opts.dropMm ?? 3, off = opts.offsetMm ?? 0.35, labial = opts.side === "labial";
  const want = opts.teeth ?? (upper ? RETAINER_TEETH.upper : RETAINER_TEETH.lower);
  const up = unit(crownDir);
  const byFdi = new Map(metrics.filter((m) => m.vertexCount >= MIN_TOOTH_VERTICES).map((m) => [m.fdi, m]));
  const missing: number[] = [];
  const chain = want.filter((f) => { if (byFdi.has(f)) return true; missing.push(f); return false; });
  // centro de la arcada en el plano oclusal (todos los dientes medidos)
  const cs = [...byFdi.values()].map((m) => m.centroid);
  if (!chain.length || !cs.length) return { points: [], perTooth: [], lengthMm: 0, missing: [...want] };
  const mean = cs.reduce<Vec3>((a, c) => [a[0] + c[0] / cs.length, a[1] + c[1] / cs.length, a[2] + c[2] / cs.length], [0, 0, 0]);
  const flat = (v: Vec3): Vec3 => { const h = dot(v, up); return [v[0] - up[0] * h, v[1] - up[1] * h, v[2] - up[2] * h]; };
  const center = flat(mean);

  // vértices por diente
  const verts = new Map<number, number[]>();
  for (const f of chain) verts.set(f, []);
  for (let v = 0; v < labels.length; v++) verts.get(labels[v])?.push(v);

  const perTooth: { fdi: number; points: Vec3[] }[] = [];
  chain.forEach((fdi, ci) => {
    const m = byFdi.get(fdi)!, vs = verts.get(fdi)!;
    const P = (v: number): Vec3 => [positions[3 * v], positions[3 * v + 1], positions[3 * v + 2]];
    const hs = vs.map((v) => dot(P(v), up)).sort((a, b) => a - b);
    const top = hs[Math.min(hs.length - 1, Math.floor(hs.length * 0.98))];
    const target = top - drop;
    // tangente del arco en este diente: del vecino anterior al posterior de la cadena
    const a = byFdi.get(chain[Math.max(0, ci - 1)])!.centroid, b = byFdi.get(chain[Math.min(chain.length - 1, ci + 1)])!.centroid;
    let tan = unit(flat(sub(b, a)));
    if (len(tan) < 1e-6) tan = [1, 0, 0];
    const half = Math.max(0.5, 0.3 * m.width);
    const pts: Vec3[] = [];
    for (const s of [-half, 0, half]) {
      let best = -1;
      for (const tol of [0.6, 1.2]) {
        const cand: { v: number; d: number }[] = [];
        for (const v of vs) {
          const p = P(v);
          if (Math.abs(dot(p, up) - target) > tol) continue;
          if (Math.abs(dot(sub(p, m.centroid), tan) - s) > tol) continue;
          cand.push({ v, d: len(sub(flat(p), center)) });
        }
        if (cand.length) {
          // no el más lingual (o labial) de todos (puede ser una espiga del escaneo): el del 10 % más extremo
          cand.sort((a, b) => (labial ? b.d - a.d : a.d - b.d));
          best = cand[Math.floor(cand.length * 0.1)].v;
          break;
        }
      }
      if (best < 0) continue;
      const p = P(best);
      const inward = unit(sub(labial ? flat(p) : center, labial ? center : flat(p))); // hacia afuera de la cara (el alambre no toca el esmalte)
      pts.push([p[0] + inward[0] * off, p[1] + inward[1] * off, p[2] + inward[2] * off]);
    }
    if (pts.length < 2) { missing.push(fdi); return; }
    perTooth.push({ fdi, points: pts });
  });
  const points = perTooth.flatMap((t) => t.points);
  let lengthMm = 0;
  for (let i = 1; i < points.length; i++) lengthMm += len(sub(points[i], points[i - 1]));
  return { points, perTooth, lengthMm, missing: [...new Set(missing)].sort((x, y) => x - y) };
}

/** Largo de alambre sugerido para cortar: el recorrido más 2 × `margenMm` para las puntas. */
export const alambreSugerido = (lengthMm: number, margenMm = 5): number => lengthMm + 2 * margenMm;
