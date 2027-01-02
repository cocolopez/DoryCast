// Trazado semiautomático del conducto dentario inferior. Portado de NerveTracer de Blewsky (MIT, Andrés Londero).
//
// Entre los puntos que marca el usuario, en cada corte perpendicular al recorrido se busca el centro de un tubo menos denso
// (el conducto) rodeado de hueso más denso, y se elige el recorrido más continuo con programación dinámica. Es una ayuda:
// el resultado siempre hay que revisarlo en los cortes. Los HU del CBCT no están calibrados, así que el criterio es el
// contraste local (anillo menos disco), no un valor absoluto.

import { sampleHU, type V3, type Volume } from "./volume";
import { upAxis } from "./special";

export interface NerveResult {
  /** Puntos del recorrido (mm del paciente), incluidos los marcados. */
  points: V3[];
  /** Contraste medio (HU) entre el hueso que rodea y el interior del tubo, en los cortes no marcados. */
  meanContrast: number;
  steps: number;
  /** Cortes con poco contraste (< 30 HU): ahí el trazado es una suposición. */
  weakSteps: number;
}

const WIN = 6.0, GRID = 0.5, HALF = 12, M = 2 * HALF + 1;
/** Distancia entre cortes (mm). */
export const NERVE_STEP = 2;
/** Radio típico (mm) del conducto, para dibujarlo. */
export const NERVE_RADIUS = 1.2;

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: V3): number => Math.hypot(a[0], a[1], a[2]);
const unit = (a: V3): V3 => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/** Largo de una poligonal (mm). */
export function pathLength(pts: readonly V3[]): number {
  let s = 0;
  for (let i = 1; i < pts.length; i++) s += len(sub(pts[i], pts[i - 1]));
  return s;
}

/** Distancia mínima de un punto a una poligonal (mm). */
export function distanceToPath(p: V3, pts: readonly V3[]): number {
  let best = Infinity;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], ab = sub(pts[i], a), l2 = dot(ab, ab);
    const t = l2 < 1e-12 ? 0 : Math.max(0, Math.min(1, dot(sub(p, a), ab) / l2));
    best = Math.min(best, len(sub(p, add(a, mul(ab, t)))));
  }
  return pts.length === 1 ? len(sub(p, pts[0])) : best;
}

/** Distancia mínima entre un segmento (eje de un tornillo) y una poligonal (mm), muestreando el segmento. */
export function segmentToPathDistance(a: V3, b: V3, pts: readonly V3[]): number {
  const n = Math.max(2, Math.ceil(len(sub(b, a)) / 0.25));
  let best = Infinity;
  for (let i = 0; i <= n; i++) best = Math.min(best, distanceToPath(add(a, mul(sub(b, a), i / n)), pts));
  return best;
}

/** Promedio del anillo (r 2,6–3,6 mm) menos promedio del disco central (r ≤ 0,8 mm) en el plano del corte. */
function contrastAt(vol: Volume, c: V3, u: V3, v: V3, ou: number, ov: number): number {
  const S = (a: number, b: number): number => sampleHU(vol, [c[0] + u[0] * a + v[0] * b, c[1] + u[1] * a + v[1] * b, c[2] + u[2] * a + v[2] * b]);
  let disc = S(ou, ov);
  for (let k = 0; k < 8; k++) { const ang = (k * Math.PI) / 4; disc += S(ou + 0.8 * Math.cos(ang), ov + 0.8 * Math.sin(ang)); }
  disc /= 9;
  let ring = 0;
  for (let k = 0; k < 8; k++) {
    const ang = (k * Math.PI) / 4;
    ring += S(ou + 2.6 * Math.cos(ang), ov + 2.6 * Math.sin(ang));
    ring += S(ou + 3.6 * Math.cos(ang + Math.PI / 8), ov + 3.6 * Math.sin(ang + Math.PI / 8));
  }
  ring /= 16;
  return ring - disc;
}

/** Puntos de la poligonal de los puntos marcados, cada `NERVE_STEP` mm, y cuáles son los marcados. */
function sections(seeds: readonly V3[]): { pos: V3[]; hard: boolean[]; tan: V3[] } {
  const pos: V3[] = [], hard: boolean[] = [];
  for (let k = 0; k < seeds.length - 1; k++) {
    const a = seeds[k], b = seeds[k + 1], l = len(sub(b, a));
    const n = Math.max(1, Math.round(l / NERVE_STEP));
    for (let i = 0; i < n; i++) { pos.push(add(a, mul(sub(b, a), i / n))); hard.push(i === 0); }
  }
  pos.push(seeds[seeds.length - 1]); hard.push(true);
  // tangente suavizada en cada corte
  const tan = pos.map((_, i) => unit(sub(pos[Math.min(pos.length - 1, i + 2)], pos[Math.max(0, i - 2)])));
  return { pos, hard, tan };
}

export function traceNerve(vol: Volume, seeds: readonly V3[]): NerveResult {
  if (seeds.length < 2) throw new Error("Marcá al menos 2 puntos del conducto (uno en cada extremo del tramo).");
  if (pathLength(seeds) < 8) throw new Error("Los puntos están muy juntos: marcá los extremos del tramo a trazar.");
  const up = upAxis(vol);
  const { pos, hard, tan } = sections(seeds);
  const S = pos.length;
  // ejes de cada corte: u = horizontal perpendicular al recorrido, v = «arriba» proyectado
  const U: V3[] = [], Vv: V3[] = [];
  for (let s = 0; s < S; s++) {
    let u = cross(tan[s], up);
    if (len(u) < 0.2) u = cross(tan[s], Math.abs(tan[s][0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]);
    u = unit(u);
    U.push(u);
    Vv.push(unit(cross(u, tan[s])));
  }
  const contrast = new Float32Array(S * M * M), node = new Float32Array(S * M * M);
  for (let s = 0; s < S; s++)
    for (let a = 0; a < M; a++)
      for (let b = 0; b < M; b++) {
        const da = (a - HALF) * GRID, db = (b - HALF) * GRID;
        const c = contrastAt(vol, pos[s], U[s], Vv[s], da, db);
        const i = (s * M + a) * M + b;
        contrast[i] = c;
        const cc = Math.max(0, Math.min(500, c));
        node[i] = -cc / 150 + (0.35 * (da * da + db * db)) / (WIN * WIN);
      }
  // programación dinámica: costo acumulado mínimo, con saltos de hasta 2 celdas entre cortes vecinos
  const INF = 1e18, center = HALF * M + HALF;
  const best = new Float64Array(S * M * M).fill(INF), back = new Int32Array(S * M * M);
  best[center] = node[center];
  for (let s = 1; s < S; s++)
    for (let a = 0; a < M; a++)
      for (let b = 0; b < M; b++) {
        const c = a * M + b;
        if (hard[s] && c !== center) continue;
        let bv = INF, bi = -1;
        for (let pa = Math.max(0, a - 2); pa <= Math.min(M - 1, a + 2); pa++)
          for (let pb = Math.max(0, b - 2); pb <= Math.min(M - 1, b + 2); pb++) {
            const pv = best[(s - 1) * M * M + pa * M + pb];
            if (pv >= INF) continue;
            const v = pv + 0.3 * ((pa - a) * (pa - a) + (pb - b) * (pb - b));
            if (v < bv) { bv = v; bi = pa * M + pb; }
          }
        if (bi >= 0) { best[s * M * M + c] = bv + node[s * M * M + c]; back[s * M * M + c] = bi; }
      }
  if (best[(S - 1) * M * M + center] >= INF) throw new Error("No se pudo encontrar un recorrido continuo entre los puntos.");
  const path = new Int32Array(S);
  let cur = center;
  for (let s = S - 1; s >= 0; s--) { path[s] = cur; if (s > 0) cur = back[s * M * M + cur]; }
  const points: V3[] = [];
  let sum = 0, cnt = 0, weak = 0;
  for (let s = 0; s < S; s++) {
    const a = Math.floor(path[s] / M), b = path[s] % M;
    const ou = (a - HALF) * GRID, ov = (b - HALF) * GRID;
    points.push(add(pos[s], add(mul(U[s], ou), mul(Vv[s], ov))));
    if (!hard[s]) { const c = contrast[s * M * M + path[s]]; sum += c; cnt++; if (c < 30) weak++; }
  }
  // un pasito de suavizado (los marcados no se mueven)
  const sm = points.map((p, i) => (i === 0 || i === S - 1 || hard[i] ? p : mul(add(add(points[i - 1], points[i + 1]), mul(p, 2)), 0.25)));
  return { points: sm, meanContrast: cnt ? sum / cnt : 0, steps: S, weakSteps: weak };
}
