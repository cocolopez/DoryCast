// Medidas por diente a partir de la segmentación: centroide, ancho mesiodistal
// y largo de arco estimado.
//
// Ancho mesiodistal = distancia entre los bordes distal y mesial del diente en su
// línea central, medida a lo largo de la tangente del arco en ese diente (dirección
// que une los centroides de los vecinos). Es una APROXIMACIÓN: el valor es
// editable a mano en Bolton.

import { Vec3, dot, cross, normalize, scale, sub } from "./vec";

export interface ToothMetric {
  fdi: number;
  vertexCount: number;
  centroid: Vec3;
  /** Ancho mesiodistal en mm. */
  width: number;
}

/** Cantidad mínima de vértices para considerar que un diente existe. */
export const MIN_TOOTH_VERTICES = 20;

function percentile(sorted: Float32Array, q: number): number {
  const i = Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))));
  return sorted[i];
}

/** Base ortonormal (e1, e2) del plano perpendicular a n. */
function planeBasis(n: Vec3): [Vec3, Vec3] {
  const helper: Vec3 = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const e1 = normalize(cross(n, helper));
  const e2 = cross(n, e1);
  return [e1, e2];
}

/**
 * @param order  dientes FDI en el orden en que recorren la arcada
 * @param up     cualquier vector perpendicular al plano oclusal (el signo no importa)
 * @param spacing separación media entre vértices (mm). El borde real del diente cae entre el último
 *                vértice del diente y el primero del vecino, así que las medidas salen cortas; se
 *                suma media separación (los vértices del fondo del surco se reparten entre vecinos).
 */
export function measureTeeth(
  positions: Float32Array,
  labels: Int16Array,
  order: readonly number[],
  up: Vec3,
  spacing = 0,
): ToothMetric[] {
  const nv = labels.length;
  const sum = new Map<number, [number, number, number, number]>();
  for (let v = 0; v < nv; v++) {
    const l = labels[v];
    if (l <= 0) continue;
    let s = sum.get(l);
    if (!s) sum.set(l, (s = [0, 0, 0, 0]));
    s[0] += positions[3 * v];
    s[1] += positions[3 * v + 1];
    s[2] += positions[3 * v + 2];
    s[3]++;
  }
  const present = order.filter((t) => (sum.get(t)?.[3] ?? 0) >= MIN_TOOTH_VERTICES);
  if (present.length === 0) return [];

  const n = normalize(up);
  const [e1, e2] = planeBasis(n);
  const centroids = present.map((t) => {
    const s = sum.get(t)!;
    return [s[0] / s[3], s[1] / s[3], s[2] / s[3]] as Vec3;
  });
  const c2 = centroids.map((c) => [dot(c, e1), dot(c, e2)] as [number, number]);

  // Tangente del arco en cada diente (en el plano oclusal).
  const tangents = present.map((_, i) => {
    const a = c2[Math.max(0, i - 1)];
    const b = c2[Math.min(present.length - 1, i + 1)];
    let tx = b[0] - a[0], ty = b[1] - a[1];
    const l = Math.hypot(tx, ty);
    if (l < 1e-9) {
      tx = 1;
      ty = 0;
    } else {
      tx /= l;
      ty /= l;
    }
    return [tx, ty] as [number, number];
  });

  // Proyecciones de cada diente sobre su tangente (t) y su perpendicular (m).
  const index = new Map<number, number>();
  present.forEach((t, i) => index.set(t, i));
  const tArr = present.map((t) => new Float32Array(sum.get(t)![3]));
  const mArr = present.map((t) => new Float32Array(sum.get(t)![3]));
  const fill = new Int32Array(present.length);
  for (let v = 0; v < nv; v++) {
    const i = index.get(labels[v]);
    if (i === undefined) continue;
    const x = dot([positions[3 * v], positions[3 * v + 1], positions[3 * v + 2]], e1);
    const y = dot([positions[3 * v], positions[3 * v + 1], positions[3 * v + 2]], e2);
    const [tx, ty] = tangents[i];
    tArr[i][fill[i]] = x * tx + y * ty;
    mArr[i][fill[i]] = -x * ty + y * tx;
    fill[i]++;
  }

  return present.map((fdi, i) => ({
    fdi,
    vertexCount: sum.get(fdi)![3],
    centroid: centroids[i],
    width: mesiodistalWidth(tArr[i], mArr[i]) + Math.min(Math.max(spacing, 0) * SPACING_CORRECTION, MAX_SPACING_CORRECTION),
  }));
}

/** Fracción de la separación de malla que se suma al ancho medido. */
const SPACING_CORRECTION = 0.5;

/** Tope de la corrección por espaciado de malla (mm), por si la malla es muy irregular. */
const MAX_SPACING_CORRECTION = 0.8;

/** Cantidad de franjas vestíbulo-linguales usadas para ajustar los bordes mesial y distal. */
const SLICES = 7;

/**
 * Ancho mesiodistal = distancia entre el borde distal y el mesial EN LA LÍNEA CENTRAL del diente.
 * Se toman franjas a lo largo de la dirección vestíbulo-lingual (m), se halla el mínimo y el máximo
 * de t en cada una, y se ajusta una recta a cada borde. Así, en un arco curvo (donde los límites
 * entre dientes son radiales) el ancho no se infla por medir en línea recta.
 */
function mesiodistalWidth(t: Float32Array, m: Float32Array): number {
  const ms = m.slice().sort();
  const m0 = percentile(ms, 0.01);
  const m1 = percentile(ms, 0.99);
  const span = m1 - m0;
  const lo = m0 + 0.15 * span;
  const hi = m1 - 0.15 * span;
  const mid = (m0 + m1) / 2;
  const slice = (hi - lo) / SLICES;
  const mins = new Array<number>(SLICES).fill(Infinity);
  const maxs = new Array<number>(SLICES).fill(-Infinity);
  for (let k = 0; k < t.length; k++) {
    if (m[k] < lo || m[k] > hi || slice <= 0) continue;
    const s = Math.min(SLICES - 1, Math.floor((m[k] - lo) / slice));
    if (t[k] < mins[s]) mins[s] = t[k];
    if (t[k] > maxs[s]) maxs[s] = t[k];
  }
  const xs: number[] = [], ymin: number[] = [], ymax: number[] = [];
  for (let s = 0; s < SLICES; s++) {
    if (!Number.isFinite(mins[s]) || !Number.isFinite(maxs[s])) continue;
    xs.push(lo + (s + 0.5) * slice);
    ymin.push(mins[s]);
    ymax.push(maxs[s]);
  }
  if (xs.length < 3) {
    // Muy pocos datos: extensión simple de todo el diente.
    const ts = t.slice().sort();
    return percentile(ts, 0.995) - percentile(ts, 0.005);
  }
  return lineAt(xs, ymax, mid) - lineAt(xs, ymin, mid);
}

/** Valor en x0 de la recta de mínimos cuadrados que pasa por los puntos (xs, ys). */
function lineAt(xs: number[], ys: number[], x0: number): number {
  const n = xs.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let sxx = 0, sxy = 0;
  for (let i = 0; i < n; i++) {
    sxx += (xs[i] - mx) * (xs[i] - mx);
    sxy += (xs[i] - mx) * (ys[i] - my);
  }
  const slope = sxx > 1e-12 ? sxy / sxx : 0;
  return my + slope * (x0 - mx);
}

/**
 * Largo de arco estimado: poligonal por los centroides (proyectada al plano
 * oclusal) más media anchura de cada diente extremo. Si los dientes están
 * alineados coincide con la suma de sus anchos. Es una estimación orientativa.
 * @param metrics  en el orden en que recorren la arcada
 */
export function archLength(metrics: readonly ToothMetric[], up: Vec3): number {
  if (metrics.length === 0) return 0;
  const n = normalize(up);
  let total = metrics[0].width / 2 + metrics[metrics.length - 1].width / 2;
  for (let i = 1; i < metrics.length; i++) {
    const d = sub(metrics[i].centroid, metrics[i - 1].centroid);
    const flat = sub(d, scale(n, dot(d, n)));
    total += Math.hypot(flat[0], flat[1], flat[2]);
  }
  return total;
}
