// Forma de la raíz medida en el CBCT (prototipo): en cada punto del recorrido de la raíz se mide hasta dónde llega la dentina en
// varias direcciones (el borde es donde el HU cae a la mitad entre el interior del diente y el hueso que lo rodea).
// Da un modelo 3D por diente (exportable), su volumen y el grosor real en lugar de la cápsula de radio fijo.
//
// Limitaciones: los HU del CBCT no están calibrados y la dentina radicular y el hueso alveolar se parecen; en dientes apiñados, con
// conductos muy anchos o metal, el borde se confunde. Por eso devuelve null cuando el contraste es bajo y marca los anillos dudosos.

import type { V3 } from "./volume";
import { segmentDistance, type ToothRoot } from "./roots";

export const SHAPE_STEP = 0.75;
export const SHAPE_SIDES = 16;

export interface RootRing {
  c: V3;
  /** eje del tubo en este punto */
  ax: V3;
  /** radio en SHAPE_SIDES direcciones (mm) */
  radii: number[];
  /** fracción de direcciones donde se halló un borde claro */
  found: number;
}

export interface RootShape {
  fdi: number;
  rings: RootRing[];
  volumeMm3: number;
  meanRadius: number;
  maxRadius: number;
  /** fracción de las mediciones con borde claro (0–1) */
  reliability: number;
}

export interface ShapeOptions {
  /** contraste mínimo (HU) interior − entorno para aceptar */
  minContrast?: number;
  /** radio máximo a buscar (mm) */
  maxRadiusMm?: number;
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V3, b: V3, k = 1): V3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V3): V3 => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/** Puntos del recorrido cada ~SHAPE_STEP mm (la poligonal de la raíz, o el segmento recto). */
function resamplePath(r: ToothRoot): V3[] {
  const pts = r.path && r.path.length >= 2 ? r.path : [r.start, r.end];
  const out: V3[] = [pts[0]];
  let carry = 0;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1];
    const len = Math.hypot(...sub(b, a));
    let d = SHAPE_STEP - carry;
    while (d <= len) { out.push(add(a, sub(b, a), d / len)); d += SHAPE_STEP; }
    carry = len - (d - SHAPE_STEP);
  }
  const last = pts[pts.length - 1];
  if (Math.hypot(...sub(last, out[out.length - 1])) > 0.3) out.push(last);
  return out;
}

export function shapeRoot(root: ToothRoot, sample: (p: V3) => number, opt: ShapeOptions = {}): RootShape | null {
  const minContrast = opt.minContrast ?? 150;
  const rMax = opt.maxRadiusMm ?? Math.min(6, Math.max(3, 3 * root.radius));
  const clampHU = (v: number): number => Math.max(-200, Math.min(2500, v));
  const pts = resamplePath(root);
  if (pts.length < 3) return null;
  const tang = pts.map((_, i) => unit(sub(pts[Math.min(pts.length - 1, i + 1)], pts[Math.max(0, i - 1)])));
  // marco transportado sin torcerse
  let nrm = unit(cross(tang[0], Math.abs(tang[0][2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]));
  const rings: RootRing[] = [];
  let contrastSum = 0, contrastN = 0, foundSum = 0;
  const dirsOf = (a1: V3, a2: V3): V3[] => Array.from({ length: SHAPE_SIDES }, (_, k) => {
    const t = (2 * Math.PI * k) / SHAPE_SIDES;
    return add(add([0, 0, 0], a1, Math.cos(t)), a2, Math.sin(t));
  });
  for (let i = 0; i < pts.length; i++) {
    if (i > 0) { const d = dot(nrm, tang[i]); nrm = unit(add(nrm, tang[i], -d)); }
    const a1 = nrm, a2 = cross(tang[i], nrm);
    const c = pts[i];
    const dirs = dirsOf(a1, a2);
    // interior: el centro y un anillo chico; entorno: anillo a ~1,6× el radio estimado (o 2,5 mm como mínimo)
    const ringAvg = (rad: number): number => dirs.reduce((s, d) => s + clampHU(sample(add(c, d, rad))), 0) / dirs.length;
    const inner = (clampHU(sample(c)) + ringAvg(0.4 * root.radius)) / 2;
    const outer = ringAvg(Math.max(2.5, 1.9 * root.radius));
    contrastSum += inner - outer; contrastN++;
    const thr = (inner + outer) / 2;
    const radii: number[] = [];
    let found = 0;
    for (const d of dirs) {
      let rad = NaN;
      let prev = clampHU(sample(c));
      for (let s = 0.25; s <= rMax; s += 0.25) {
        const v = clampHU(sample(add(c, d, s)));
        if (v < thr) { rad = s - 0.25 + (0.25 * (prev - thr)) / Math.max(1e-6, prev - v); break; }
        prev = v;
      }
      if (Number.isFinite(rad)) found++; else rad = Math.min(rMax, 1.6 * root.radius);
      radii.push(rad);
    }
    rings.push({ c, ax: tang[i], radii, found: found / SHAPE_SIDES });
    foundSum += found / SHAPE_SIDES;
  }
  if (contrastSum / contrastN < minContrast) return null;
  // suavizado: mediana angular de 3 y promedio axial de 3 (un borde falso en una dirección o un corte no deforma el modelo)
  const lo = 0.35 * root.radius, hi = 1.8 * root.radius + 0.5;
  const ang = rings.map((g) => g.radii.map((_, k) => {
    const t = [g.radii[(k + SHAPE_SIDES - 1) % SHAPE_SIDES], g.radii[k], g.radii[(k + 1) % SHAPE_SIDES]].sort((a, b) => a - b);
    return t[1];
  }));
  for (let i = 0; i < rings.length; i++) {
    const a = ang[Math.max(0, i - 1)], b = ang[i], c = ang[Math.min(rings.length - 1, i + 1)];
    rings[i].radii = b.map((_, k) => Math.max(lo, Math.min(hi, (a[k] + 2 * b[k] + c[k]) / 4)));
  }
  let vol = 0, rsum = 0, rmax = 0, n = 0;
  const areaOf = (r: number[]): number => { let s = 0; for (let k = 0; k < SHAPE_SIDES; k++) s += r[k] * r[(k + 1) % SHAPE_SIDES]; return 0.5 * Math.sin((2 * Math.PI) / SHAPE_SIDES) * s; };
  for (let i = 0; i < rings.length; i++) {
    for (const x of rings[i].radii) { rsum += x; n++; if (x > rmax) rmax = x; }
    if (i > 0) vol += ((areaOf(rings[i - 1].radii) + areaOf(rings[i].radii)) / 2) * Math.hypot(...sub(rings[i].c, rings[i - 1].c));
  }
  return { fdi: root.fdi, rings, volumeMm3: vol, meanRadius: rsum / n, maxRadius: rmax, reliability: foundSum / rings.length };
}

/** Malla cerrada de la raíz (tubo de radio variable con tapas planas). */
export function rootMesh(shape: RootShape): { positions: Float32Array; index: Uint32Array } {
  const R = shape.rings, N = SHAPE_SIDES;
  const pos: number[] = [];
  const frame = (g: RootRing, prev: V3 | null): V3 => prev ? unit(add(prev, g.ax, -dot(prev, g.ax))) : unit(cross(g.ax, Math.abs(g.ax[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]));
  let nrm: V3 | null = null;
  for (const g of R) {
    nrm = frame(g, nrm);
    const a2 = cross(g.ax, nrm);
    for (let k = 0; k < N; k++) {
      const t = (2 * Math.PI * k) / N, r = g.radii[k];
      pos.push(g.c[0] + (nrm[0] * Math.cos(t) + a2[0] * Math.sin(t)) * r, g.c[1] + (nrm[1] * Math.cos(t) + a2[1] * Math.sin(t)) * r, g.c[2] + (nrm[2] * Math.cos(t) + a2[2] * Math.sin(t)) * r);
    }
  }
  const idx: number[] = [];
  for (let i = 0; i + 1 < R.length; i++) for (let k = 0; k < N; k++) {
    const a = i * N + k, b = i * N + ((k + 1) % N), c = (i + 1) * N + k, d = (i + 1) * N + ((k + 1) % N);
    idx.push(a, b, c, b, d, c);
  }
  const cs = pos.length / 3;
  pos.push(...R[0].c, ...R[R.length - 1].c);
  const last = (R.length - 1) * N;
  for (let k = 0; k < N; k++) {
    idx.push(cs, k === N - 1 ? 0 : k + 1, k);                              // tapa de inicio (hacia −eje)
    idx.push(cs + 1, last + k, last + (k === N - 1 ? 0 : k + 1));          // tapa final (hacia +eje)
  }
  return { positions: Float32Array.from(pos), index: Uint32Array.from(idx) };
}

/**
 * Separación (mm) entre la superficie del tornillo (entrada → punta) y la raíz medida; negativa si se cruzan.
 * Usa, en cada tramo, el mayor de los radios medios de sus dos anillos (lado seguro).
 */
export function shapeClearance(entry: V3, tip: V3, screwRadius: number, shape: RootShape): number {
  const mean = (r: RootRing): number => r.radii.reduce((a, b) => a + b, 0) / r.radii.length;
  let best = Infinity;
  for (let i = 0; i + 1 < shape.rings.length; i++) {
    const a = shape.rings[i], b = shape.rings[i + 1];
    best = Math.min(best, segmentDistance(entry, tip, a.c, b.c) - screwRadius - Math.max(mean(a), mean(b)));
  }
  return best;
}
