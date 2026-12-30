// Superficie 3D (marching cubes) de una isosuperficie de HU del volumen, en mm del paciente.
//
// Para que sea liviana se muestrea cada `step` vóxeles. Se descartan las islas chicas (ruido, mesa, artefactos) y se suaviza
// con Taubin.

import { edgeTable as edgeTableRaw, triTable as triTableRaw } from "three/examples/jsm/objects/MarchingCubes.js";
import { smooth } from "../idb/tray";
import { Volume, applyM, sampleHU, V3 } from "./volume";

const edgeTable = edgeTableRaw as unknown as Int32Array;
const triTable = triTableRaw as unknown as Int32Array;
const CORNER: V3[] = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]];
const EDGE: [number, number][] = [[0, 1], [1, 2], [3, 2], [0, 3], [4, 5], [5, 6], [7, 6], [4, 7], [0, 4], [1, 5], [2, 6], [3, 7]];

export interface IsoOptions {
  /** HU de la superficie. */
  threshold: number;
  /** Cada cuántos vóxeles se muestrea (≥ 1); 0 = automático (≈ 0,6 mm). */
  step: number;
  /** Se conservan las islas con al menos esta fracción de los triángulos de la mayor. */
  keepFraction: number;
  smoothing: number;
  /** Promedia cada punto con sus vecinos antes de triangular (menos ruido, pero más liso). Por defecto sí. */
  blur?: boolean;
}
export const DEFAULT_ISO: IsoOptions = { threshold: 400, step: 0, keepFraction: 0.08, smoothing: 8 };

/** Niveles de detalle de la superficie 3D (el «normal» es el de siempre). */
export const ISO_DETAIL: Record<string, { label: string; opt: Partial<IsoOptions>; mm: number }> = {
  liso: { label: "Liso (liviano)", opt: { smoothing: 8, blur: true }, mm: 0.6 },
  normal: { label: "Normal", opt: { smoothing: 3, blur: true }, mm: 0.4 },
  fino: { label: "Fino (más pesado)", opt: { smoothing: 1, blur: false, keepFraction: 0.03 }, mm: 0 },
};

export interface IsoResult {
  positions: number[];
  index: number[];
  step: number;
  triangles: number;
}

/** Conserva las componentes conexas con ≥ `frac` de los triángulos de la mayor y compacta los vértices. */
export function keepLargeComponents(pos: number[], index: number[], frac: number): { positions: number[]; index: number[] } {
  const n = pos.length / 3;
  const parent = new Int32Array(n).map((_, i) => i);
  const find = (a: number): number => {
    while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; }
    return a;
  };
  for (let t = 0; t < index.length; t += 3) {
    const a = find(index[t]);
    for (let k = 1; k < 3; k++) { const b = find(index[t + k]); if (a !== b) parent[b] = a; }
  }
  const count = new Map<number, number>();
  for (let t = 0; t < index.length; t += 3) { const r = find(index[t]); count.set(r, (count.get(r) ?? 0) + 1); }
  const biggest = Math.max(0, ...count.values());
  const map = new Int32Array(n).fill(-1);
  const outP: number[] = [], outI: number[] = [];
  for (let t = 0; t < index.length; t += 3) {
    if ((count.get(find(index[t])) ?? 0) < biggest * frac) continue;
    for (let k = 0; k < 3; k++) {
      const v = index[t + k];
      if (map[v] < 0) { map[v] = outP.length / 3; outP.push(pos[3 * v], pos[3 * v + 1], pos[3 * v + 2]); }
      outI.push(map[v]);
    }
  }
  return { positions: outP, index: outI };
}

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

export async function buildIsosurface(vol: Volume, opt: IsoOptions = DEFAULT_ISO, onProgress?: (f: number) => void): Promise<IsoResult | null> {
  const step = opt.step > 0 ? Math.round(opt.step) : Math.max(1, Math.round(0.6 / Math.min(vol.sx, vol.sy, vol.sz)));
  const gx = Math.floor((vol.nx - 1) / step), gy = Math.floor((vol.ny - 1) / step), gz = Math.floor((vol.nz - 1) / step);
  if (gx < 1 || gy < 1 || gz < 1) return null;
  const thr = opt.threshold;
  const d = vol.data, nx = vol.nx, nxy = vol.nx * vol.ny;
  // Campo suavizado: promedio de cada vóxel muestreado con sus vecinos (caja 3×3×3 a escala de `step`), para que el ruido del CBCT
  // no deje agujeros ni rugosidad en el hueso. Se precalcula una vez en la grilla de muestreo.
  const sx0 = gx + 1, sy0 = gy + 1, sz0 = gz + 1;
  const grid = new Float32Array(sx0 * sy0 * sz0);
  const r = opt.blur === false ? 0 : Math.max(1, Math.floor(step / 2));
  for (let k = 0; k < sz0; k++)
    for (let j = 0; j < sy0; j++)
      for (let i = 0; i < sx0; i++) {
        let sum = 0, cnt = 0;
        for (let dk = -r; dk <= r; dk += r || 1)
          for (let dj = -r; dj <= r; dj += r || 1)
            for (let di = -r; di <= r; di += r || 1) {
              const x = Math.min(vol.nx - 1, Math.max(0, i * step + di)), y = Math.min(vol.ny - 1, Math.max(0, j * step + dj)), z = Math.min(vol.nz - 1, Math.max(0, k * step + dk));
              sum += d[x + nx * y + nxy * z]; cnt++;
            }
        grid[i + sx0 * j + sx0 * sy0 * k] = sum / cnt;
      }
  const val = (i: number, j: number, k: number): number => grid[i + sx0 * j + sx0 * sy0 * k] - thr;
  const posOut: number[] = [];
  const idxOut: number[] = [];
  const cache = new Map<number, number>();
  const vals = new Float32Array(8);
  const sx = gx + 1, sxy = (gx + 1) * (gy + 1);
  const vertex = (i: number, j: number, k: number, e: number): number => {
    const [a, b] = EDGE[e];
    const ca = CORNER[a], cb = CORNER[b];
    const axis = ca[0] !== cb[0] ? 0 : ca[1] !== cb[1] ? 1 : 2;
    const key = ((i + Math.min(ca[0], cb[0])) + sx * (j + Math.min(ca[1], cb[1])) + sxy * (k + Math.min(ca[2], cb[2]))) * 3 + axis;
    let id = cache.get(key);
    if (id !== undefined) return id;
    const va = vals[a], vb = vals[b];
    const t = va === vb ? 0.5 : va / (va - vb);
    const p = applyM(vol.toPatient, [
      (i + ca[0] + t * (cb[0] - ca[0])) * step,
      (j + ca[1] + t * (cb[1] - ca[1])) * step,
      (k + ca[2] + t * (cb[2] - ca[2])) * step,
    ]);
    id = posOut.length / 3;
    posOut.push(p[0], p[1], p[2]);
    cache.set(key, id);
    return id;
  };
  for (let k = 0; k < gz; k++) {
    for (let j = 0; j < gy; j++)
      for (let i = 0; i < gx; i++) {
        let ci = 0;
        for (let m = 0; m < 8; m++) {
          const c = CORNER[m];
          const v = val(i + c[0], j + c[1], k + c[2]);
          vals[m] = v;
          if (v < 0) ci |= 1 << m;
        }
        if (edgeTable[ci] === 0) continue;
        const b = ci * 16;
        for (let t = 0; triTable[b + t] !== -1 && t < 16; t += 3)
          idxOut.push(vertex(i, j, k, triTable[b + t]), vertex(i, j, k, triTable[b + t + 1]), vertex(i, j, k, triTable[b + t + 2]));
      }
    if (k % 8 === 0) {
      onProgress?.(k / gz);
      await tick();
    }
  }
  if (idxOut.length === 0) return null;
  // La superficie suele estar abierta (el volumen está recortado en sus bordes), así que el volumen con signo no sirve para orientarla:
  // se compara la normal de unos cuantos triángulos con el gradiente de HU (las normales deben apuntar hacia donde baja el HU).
  let vote = 0;
  const nTri = idxOut.length / 3;
  for (let q = 0; q < 400; q++) {
    const t = Math.floor((q / 400) * nTri) * 3;
    const a = idxOut[t] * 3, b = idxOut[t + 1] * 3, c = idxOut[t + 2] * 3;
    const ux = posOut[b] - posOut[a], uy = posOut[b + 1] - posOut[a + 1], uz = posOut[b + 2] - posOut[a + 2];
    const wx = posOut[c] - posOut[a], wy = posOut[c + 1] - posOut[a + 1], wz = posOut[c + 2] - posOut[a + 2];
    const n: V3 = [uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx];
    const m: V3 = [(posOut[a] + posOut[b] + posOut[c]) / 3, (posOut[a + 1] + posOut[b + 1] + posOut[c + 1]) / 3, (posOut[a + 2] + posOut[b + 2] + posOut[c + 2]) / 3];
    const h = Math.min(vol.sx, vol.sy, vol.sz) * step;
    let dg = 0;
    for (let k = 0; k < 3; k++) {
      const p1: V3 = [m[0], m[1], m[2]], p0: V3 = [m[0], m[1], m[2]];
      p1[k] += h; p0[k] -= h;
      dg += -(sampleHU(vol, p1) - sampleHU(vol, p0)) * n[k]; // −∇HU · n
    }
    vote += Math.sign(dg);
  }
  if (vote < 0) for (let t = 0; t < idxOut.length; t += 3) { const x = idxOut[t + 1]; idxOut[t + 1] = idxOut[t + 2]; idxOut[t + 2] = x; }
  const kept = keepLargeComponents(posOut, idxOut, opt.keepFraction);
  if (kept.index.length === 0) return null;
  smooth(kept.positions, kept.index, opt.smoothing);
  onProgress?.(1);
  return { positions: kept.positions, index: kept.index, step, triangles: kept.index.length / 3 };
}
