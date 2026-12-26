// Cortes especiales del CBCT: panorámico (a lo largo de una curva dibujada en el corte axial) y rotativo
// (plano vertical que gira alrededor de un eje). Ambos promedian un espesor ajustable (suma tipo radiografía).
// Todo en mm del paciente. «Arriba» es el eje de los cortes del volumen (k).

import { Volume, V3, Window, applyM, toGray } from "./volume";

const add = (a: V3, b: V3, s = 1): V3 => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

export interface SpecialImage {
  w: number;
  h: number;
  rgba: Uint8ClampedArray;
  /** mm por píxel (igual en horizontal y vertical). */
  mmPerPx: number;
  /** Panorámico: largo de la curva en mm. */
  lengthMm?: number;
}

export interface SpecialOptions {
  /** Espesor del corte (mm), promediado a lo largo de la normal. */
  thickness: number;
  mmPerPx: number;
  win: Window;
}

export const MIN_THICKNESS = 1;
export const MAX_THICKNESS = 30;
export const DEFAULT_SPECIAL = { thickness: 10, angle: 0 };

/** Vector unitario «arriba» del volumen (eje de los cortes) en mm del paciente. */
export function upAxis(v: Volume): V3 {
  const o = applyM(v.toPatient, [0, 0, 0]);
  const k = applyM(v.toPatient, [0, 0, 1]);
  return norm([k[0] - o[0], k[1] - o[1], k[2] - o[2]]);
}

/** Rango del volumen proyectado sobre `up` (mm). */
export function upRange(v: Volume, up: V3 = upAxis(v)): [number, number] {
  let lo = Infinity, hi = -Infinity;
  for (const i of [0, v.nx - 1]) for (const j of [0, v.ny - 1]) for (const k of [0, v.nz - 1]) {
    const d = dot(applyM(v.toPatient, [i, j, k]), up);
    lo = Math.min(lo, d);
    hi = Math.max(hi, d);
  }
  return [lo, hi];
}

/** Largo de una poligonal (mm). */
export function curveLength(pts: V3[]): number {
  let s = 0;
  for (let i = 1; i < pts.length; i++) s += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1], pts[i][2] - pts[i - 1][2]);
  return s;
}

/** Curva suave (Catmull-Rom) que pasa por los puntos, remuestreada cada `step` mm. Con 2 puntos es un segmento. */
export function resampleCurve(pts: V3[], step: number): V3[] {
  if (pts.length < 2) return pts.slice();
  const P = [pts[0], ...pts, pts[pts.length - 1]];
  const dense: V3[] = [];
  for (let i = 1; i < P.length - 2; i++) {
    const [p0, p1, p2, p3] = [P[i - 1], P[i], P[i + 1], P[i + 2]];
    const n = Math.max(4, Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1], p2[2] - p1[2]) / (step / 4)));
    for (let s = 0; s < n; s++) {
      const t = s / n, t2 = t * t, t3 = t2 * t;
      const f = (a: number, b: number, c: number, d: number): number => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      dense.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1]), f(p0[2], p1[2], p2[2], p3[2])]);
    }
  }
  dense.push(pts[pts.length - 1]);
  const out: V3[] = [dense[0]];
  let acc = 0;
  for (let i = 1; i < dense.length; i++) {
    let a = dense[i - 1];
    const b = dense[i];
    let seg = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    while (acc + seg >= step && seg > 1e-9) {
      const f = (step - acc) / seg;
      a = [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
      out.push(a);
      seg = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
      acc = 0;
    }
    acc += seg;
  }
  return out;
}

/** Interpolador trilineal rápido en espacio de vóxel (devuelve −1000 fuera del volumen). */
function voxelSampler(v: Volume): (i: number, j: number, k: number) => number {
  const d = v.data, nx = v.nx, nxy = v.nx * v.ny;
  return (i, j, k) => {
    if (i < 0 || j < 0 || k < 0 || i > v.nx - 1 || j > v.ny - 1 || k > v.nz - 1) return -1000;
    const i0 = Math.min(v.nx - 2, Math.floor(i)), j0 = Math.min(v.ny - 2, Math.floor(j)), k0 = Math.min(v.nz - 2, Math.floor(k));
    const fx = i - i0, fy = j - j0, fz = k - k0;
    const b = i0 + nx * j0 + nxy * k0;
    const c00 = d[b] * (1 - fx) + d[b + 1] * fx;
    const c10 = d[b + nx] * (1 - fx) + d[b + nx + 1] * fx;
    const c01 = d[b + nxy] * (1 - fx) + d[b + nxy + 1] * fx;
    const c11 = d[b + nxy + nx] * (1 - fx) + d[b + nxy + nx + 1] * fx;
    return (c00 * (1 - fy) + c10 * fy) * (1 - fz) + (c01 * (1 - fy) + c11 * fy) * fz;
  };
}

const clampThick = (t: number): number => Math.min(MAX_THICKNESS, Math.max(MIN_THICKNESS, Number.isFinite(t) ? t : DEFAULT_SPECIAL.thickness));

/** Imagen de un corte «columna a columna»: por cada columna, origen (mm), normal y alto. */
function render(v: Volume, cols: { c: V3; n: V3 }[], up: V3, top: number, hPx: number, o: SpecialOptions): Uint8ClampedArray {
  const wPx = cols.length;
  const rgba = new Uint8ClampedArray(wPx * hPx * 4);
  const sample = voxelSampler(v);
  const o0 = applyM(v.fromPatient, [0, 0, 0]);
  const dv = (d: V3): V3 => {
    const q = applyM(v.fromPatient, d);
    return [q[0] - o0[0], q[1] - o0[1], q[2] - o0[2]];
  };
  const thick = clampThick(o.thickness);
  const ns = Math.max(1, Math.round(thick / Math.max(0.25, Math.min(v.sx, v.sy, v.sz))));
  const upV = dv(up);
  for (let x = 0; x < wPx; x++) {
    const { c, n } = cols[x];
    const nV = dv(n);
    const cu = dot(c, up);
    // punto del corte a la altura `top`
    const base = add(c, up, top - cu);
    const b = applyM(v.fromPatient, base);
    for (let y = 0; y < hPx; y++) {
      const dz = -y * o.mmPerPx;
      let sum = 0;
      for (let s = 0; s < ns; s++) {
        const t = ns === 1 ? 0 : -thick / 2 + (thick * (s + 0.5)) / ns;
        sum += sample(b[0] + upV[0] * dz + nV[0] * t, b[1] + upV[1] * dz + nV[1] * t, b[2] + upV[2] * dz + nV[2] * t);
      }
      const g = toGray(sum / ns, o.win);
      const q = (y * wPx + x) * 4;
      rgba[q] = rgba[q + 1] = rgba[q + 2] = g;
      rgba[q + 3] = 255;
    }
  }
  return rgba;
}

/** Panorámico: sigue la curva (puntos en mm del paciente, en un plano horizontal) y mira hacia adentro/afuera a lo largo de la normal. */
export function panoramic(v: Volume, curve: V3[], o: SpecialOptions): SpecialImage | null {
  if (curve.length < 2) return null;
  const up = upAxis(v);
  const pts = resampleCurve(curve, o.mmPerPx);
  if (pts.length < 2) return null;
  const cols = pts.map((c, i) => {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    let t: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    t = norm(add(t, up, -dot(t, up)));
    return { c, n: norm(cross(up, t)) };
  });
  const [lo, hi] = upRange(v);
  const hPx = Math.max(1, Math.round((hi - lo) / o.mmPerPx));
  return { w: cols.length, h: hPx, rgba: render(v, cols, up, hi, hPx, o), mmPerPx: o.mmPerPx, lengthMm: curveLength(curve) };
}

/** Dirección horizontal de `dir0` girada `deg` grados alrededor de «arriba». */
export function rotateAboutUp(dir0: V3, up: V3, deg: number): V3 {
  const d = norm(add(dir0, up, -dot(dir0, up)));
  const a = (deg * Math.PI) / 180;
  const w = cross(up, d);
  return norm([d[0] * Math.cos(a) + w[0] * Math.sin(a), d[1] * Math.cos(a) + w[1] * Math.sin(a), d[2] * Math.cos(a) + w[2] * Math.sin(a)]);
}

export const MAX_TILT = 45;

/**
 * Rotativo: el corte contiene un eje que pasa por `center` y se gira `angle` grados alrededor de él.
 * El eje es vertical (`tilt` = 0) o está inclinado `tilt` grados desde la vertical hacia `dir0` (p. ej. el eje de un diente
 * inclinado). A 0° el plano es el que contiene el eje y la dirección `dir0` (en el plano inclinado).
 */
export function rotational(v: Volume, center: V3, dir0: V3, angle: number, o: SpecialOptions, widthMm?: number, tilt = 0): SpecialImage {
  const up0 = upAxis(v);
  const t = (Math.max(-MAX_TILT, Math.min(MAX_TILT, Number.isFinite(tilt) ? tilt : 0)) * Math.PI) / 180;
  const h0 = norm(add(dir0, up0, -dot(dir0, up0)));
  const up = norm([up0[0] * Math.cos(t) + h0[0] * Math.sin(t), up0[1] * Math.cos(t) + h0[1] * Math.sin(t), up0[2] * Math.cos(t) + h0[2] * Math.sin(t)]);
  const ref = norm([h0[0] * Math.cos(t) - up0[0] * Math.sin(t), h0[1] * Math.cos(t) - up0[1] * Math.sin(t), h0[2] * Math.cos(t) - up0[2] * Math.sin(t)]);
  const d = rotateAboutUp(ref, up, angle);
  const n = norm(cross(up, d));
  const [lo, hi] = upRange(v, up);
  const ext = Math.hypot(v.max[0] - v.min[0], v.max[1] - v.min[1]);
  const width = widthMm ?? Math.min(ext, 120);
  const wPx = Math.max(1, Math.round(width / o.mmPerPx));
  const hPx = Math.max(1, Math.round((hi - lo) / o.mmPerPx));
  const cols: { c: V3; n: V3 }[] = [];
  for (let x = 0; x < wPx; x++) cols.push({ c: add(center, d, (x - wPx / 2) * o.mmPerPx), n });
  return { w: wPx, h: hPx, rgba: render(v, cols, up, hi, hPx, o), mmPerPx: o.mmPerPx };
}
