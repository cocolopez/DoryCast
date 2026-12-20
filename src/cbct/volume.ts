// Volumen de TC/CBCT en unidades Hounsfield (HU) y utilidades para cortes y muestreo.
//
// Sistema de coordenadas: «voxel» = (i, j, k) con i = columna, j = fila, k = corte (en el orden del archivo); «paciente» = mm del
// DICOM (LPS). `toPatient` es la matriz 4×4 (por columnas) que lleva (i, j, k) a mm del paciente.

import type { DicomSlice } from "./dicom";

export type V3 = [number, number, number];

export interface Volume {
  nx: number;
  ny: number;
  nz: number;
  /** Tamaño del vóxel (mm) en i, j, k. */
  sx: number;
  sy: number;
  sz: number;
  data: Int16Array;
  toPatient: number[];
  fromPatient: number[];
  warnings: string[];
  /** Cajón del volumen en mm del paciente: mínimo y máximo. */
  min: V3;
  max: V3;
}

const MAX_VOXELS = 700_000_000;

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** Inversa de una matriz afín 4×4 por columnas (rotación·escala + traslación). */
export function invertAffine(m: number[]): number[] {
  const a = m[0], b = m[4], c = m[8], d = m[1], e = m[5], f = m[9], g = m[2], h = m[6], i = m[10];
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  const id = 1 / det;
  const r = [
    (e * i - f * h) * id, (c * h - b * i) * id, (b * f - c * e) * id,
    (f * g - d * i) * id, (a * i - c * g) * id, (c * d - a * f) * id,
    (d * h - e * g) * id, (b * g - a * h) * id, (a * e - b * d) * id,
  ];
  const tx = m[12], ty = m[13], tz = m[14];
  return [
    r[0], r[3], r[6], 0, r[1], r[4], r[7], 0, r[2], r[5], r[8], 0,
    -(r[0] * tx + r[1] * ty + r[2] * tz), -(r[3] * tx + r[4] * ty + r[5] * tz), -(r[6] * tx + r[7] * ty + r[8] * tz), 1,
  ];
}

export const applyM = (m: number[], p: V3): V3 => [
  m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
  m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
  m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14],
];

/** Arma el volumen con los cortes de la serie más numerosa, ordenados a lo largo de la normal. Lanza si no hay datos usables. */
export function buildVolume(all: DicomSlice[]): Volume {
  if (all.length < 2) throw new Error("hacen falta al menos 2 cortes para armar un volumen.");
  const warnings: string[] = [];
  // serie dominante y tamaño de imagen dominante
  const bySeries = new Map<string, DicomSlice[]>();
  for (const s of all) {
    const k = `${s.series}|${s.rows}x${s.cols}`;
    (bySeries.get(k) ?? bySeries.set(k, []).get(k)!).push(s);
  }
  let slices = [...bySeries.values()].sort((a, b) => b.length - a.length)[0];
  if (slices.length < all.length) warnings.push(`se ignoraron ${all.length - slices.length} cortes de otras series o tamaños.`);
  if (slices.length < 2) throw new Error("no se encontraron 2 cortes de la misma serie.");
  const first = slices[0];
  const iop = first.orientation ?? [1, 0, 0, 0, 1, 0];
  const R: V3 = [iop[0], iop[1], iop[2]];
  const C: V3 = [iop[3], iop[4], iop[5]];
  const N = cross(R, C);
  const hasPos = slices.every((s) => s.position);
  if (!hasPos) warnings.push("faltan posiciones de los cortes; se ordenaron por número de imagen y se supuso el espesor declarado.");
  const t = (s: DicomSlice, idx: number): number => (hasPos ? dot(s.position as V3, N) : s.instance || idx);
  slices = slices.map((s, i) => ({ s, t: t(s, i) })).sort((a, b) => a.t - b.t).map((x) => x.s);
  const ts = slices.map((s, i) => t(s, i));
  const nz = slices.length;
  let sz = (ts[nz - 1] - ts[0]) / (nz - 1);
  if (!hasPos) sz = first.thickness ?? 1;
  if (!(sz > 0)) throw new Error("los cortes tienen la misma posición (no forman un volumen).");
  let worst = 0;
  for (let k = 1; k < nz; k++) worst = Math.max(worst, Math.abs(ts[k] - ts[k - 1] - sz) / sz);
  if (hasPos && worst > 0.05) warnings.push(`el espaciado entre cortes no es uniforme (desvío hasta ${(worst * 100).toFixed(0)} %); se usó el promedio, las medidas pueden salir algo distorsionadas.`);
  const ny = first.rows, nx = first.cols;
  if (nx * ny * nz > MAX_VOXELS) throw new Error(`el volumen es demasiado grande (${nx}×${ny}×${nz}).`);
  const data = new Int16Array(nx * ny * nz);
  for (let k = 0; k < nz; k++) {
    const s = slices[k];
    const off = k * nx * ny;
    const px = s.pixels;
    for (let n = 0; n < nx * ny; n++) {
      const hu = px[n] * s.slope + s.intercept;
      data[off + n] = hu > 32767 ? 32767 : hu < -32768 ? -32768 : Math.round(hu);
    }
  }
  const sy = first.spacing[0]; // separación entre filas
  const sx = first.spacing[1]; // separación entre columnas
  const O: V3 = hasPos ? (slices[0].position as V3) : [0, 0, 0];
  const toPatient = [
    R[0] * sx, R[1] * sx, R[2] * sx, 0,
    C[0] * sy, C[1] * sy, C[2] * sy, 0,
    N[0] * sz, N[1] * sz, N[2] * sz, 0,
    O[0], O[1], O[2], 1,
  ];
  const lo: V3 = [Infinity, Infinity, Infinity], hi: V3 = [-Infinity, -Infinity, -Infinity];
  for (const c of [[0, 0, 0], [nx - 1, 0, 0], [0, ny - 1, 0], [0, 0, nz - 1], [nx - 1, ny - 1, 0], [nx - 1, 0, nz - 1], [0, ny - 1, nz - 1], [nx - 1, ny - 1, nz - 1]]) {
    const p = applyM(toPatient, c as V3);
    for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[k]); hi[k] = Math.max(hi[k], p[k]); }
  }
  void sub;
  return { nx, ny, nz, sx, sy, sz, data, toPatient, fromPatient: invertAffine(toPatient), warnings, min: lo, max: hi };
}

/** HU con interpolación trilineal en coordenadas de vóxel; fuera del volumen devuelve −1000 (aire). */
export function sampleVoxel(v: Volume, i: number, j: number, k: number): number {
  if (i < 0 || j < 0 || k < 0 || i > v.nx - 1 || j > v.ny - 1 || k > v.nz - 1) return -1000;
  const i0 = Math.min(v.nx - 2, Math.floor(i)), j0 = Math.min(v.ny - 2, Math.floor(j)), k0 = Math.min(v.nz - 2, Math.floor(k));
  const fx = i - i0, fy = j - j0, fz = k - k0;
  const d = v.data, nx = v.nx, nxy = v.nx * v.ny;
  const b = i0 + nx * j0 + nxy * k0;
  const c00 = d[b] * (1 - fx) + d[b + 1] * fx;
  const c10 = d[b + nx] * (1 - fx) + d[b + nx + 1] * fx;
  const c01 = d[b + nxy] * (1 - fx) + d[b + nxy + 1] * fx;
  const c11 = d[b + nxy + nx] * (1 - fx) + d[b + nxy + nx + 1] * fx;
  return (c00 * (1 - fy) + c10 * fy) * (1 - fz) + (c01 * (1 - fy) + c11 * fy) * fz;
}

export function sampleHU(v: Volume, p: V3): number {
  const q = applyM(v.fromPatient, p);
  return sampleVoxel(v, q[0], q[1], q[2]);
}

export interface Window {
  center: number;
  width: number;
}
export const WINDOWS: Record<string, Window & { label: string }> = {
  hueso: { label: "Hueso", center: 500, width: 2500 },
  dientes: { label: "Dientes", center: 1000, width: 3000 },
  blando: { label: "Tejido blando", center: 40, width: 400 },
};

export type Plane = "axial" | "coronal" | "sagittal";

/** Geometría de un corte alineado a los ejes del volumen: tamaño en px y conversiones entre vóxel y píxel. */
export interface PlaneGeometry {
  w: number;
  h: number;
  /** mm por píxel en horizontal y vertical (para dibujar con la proporción correcta). */
  mmX: number;
  mmY: number;
  pxOf(vox: V3): [number, number];
  /** Vóxel que corresponde a un píxel manteniendo la coordenada del corte que viene en `at`. */
  voxelAt(px: number, py: number, at: V3): V3;
}

export function planeGeometry(v: Volume, plane: Plane): PlaneGeometry {
  if (plane === "axial")
    return { w: v.nx, h: v.ny, mmX: v.sx, mmY: v.sy, pxOf: (p) => [p[0], p[1]], voxelAt: (x, y, at) => [x, y, at[2]] };
  if (plane === "coronal")
    return { w: v.nx, h: v.nz, mmX: v.sx, mmY: v.sz, pxOf: (p) => [p[0], v.nz - 1 - p[2]], voxelAt: (x, y, at) => [x, at[1], v.nz - 1 - y] };
  return { w: v.ny, h: v.nz, mmX: v.sy, mmY: v.sz, pxOf: (p) => [p[1], v.nz - 1 - p[2]], voxelAt: (x, y, at) => [at[0], x, v.nz - 1 - y] };
}

export function toGray(hu: number, w: Window): number {
  const g = ((hu - (w.center - w.width / 2)) / w.width) * 255;
  return g < 0 ? 0 : g > 255 ? 255 : g;
}

/** Imagen RGBA (en escala de grises) del corte `index` (en vóxeles) del plano indicado. */
export function mprImage(v: Volume, plane: Plane, index: number, win: Window): { w: number; h: number; rgba: Uint8ClampedArray } {
  const g = planeGeometry(v, plane);
  const rgba = new Uint8ClampedArray(g.w * g.h * 4);
  const at: V3 = [0, 0, 0];
  if (plane === "axial") at[2] = index; else if (plane === "coronal") at[1] = index; else at[0] = index;
  for (let y = 0; y < g.h; y++)
    for (let x = 0; x < g.w; x++) {
      const [i, j, k] = g.voxelAt(x, y, at);
      const hu = v.data[i + v.nx * (j + v.ny * k)];
      const o = (y * g.w + x) * 4;
      rgba[o] = rgba[o + 1] = rgba[o + 2] = toGray(hu, win);
      rgba[o + 3] = 255;
    }
  return { w: g.w, h: g.h, rgba };
}

/** Corte oblicuo: plano centrado en `center` (mm del paciente) con ejes u (horizontal) y w (vertical, hacia arriba en la imagen). */
export function obliqueImage(v: Volume, center: V3, u: V3, up: V3, wPx: number, hPx: number, mmPerPx: number, win: Window): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(wPx * hPx * 4);
  const base = applyM(v.fromPatient, center);
  // los ejes en espacio de vóxel
  const du = applyM(v.fromPatient, [center[0] + u[0] * mmPerPx, center[1] + u[1] * mmPerPx, center[2] + u[2] * mmPerPx]);
  const dv = applyM(v.fromPatient, [center[0] + up[0] * mmPerPx, center[1] + up[1] * mmPerPx, center[2] + up[2] * mmPerPx]);
  const ux = du[0] - base[0], uy = du[1] - base[1], uz = du[2] - base[2];
  const vx = dv[0] - base[0], vy = dv[1] - base[1], vz = dv[2] - base[2];
  for (let y = 0; y < hPx; y++)
    for (let x = 0; x < wPx; x++) {
      const a = x - wPx / 2, b = hPx / 2 - y;
      const hu = sampleVoxel(v, base[0] + a * ux + b * vx, base[1] + a * uy + b * vy, base[2] + a * uz + b * vz);
      const o = (y * wPx + x) * 4;
      rgba[o] = rgba[o + 1] = rgba[o + 2] = toGray(hu, win);
      rgba[o + 3] = 255;
    }
  return rgba;
}
