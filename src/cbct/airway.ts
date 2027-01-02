// Vía aérea faríngea: región de aire conectada a un punto semilla, dentro de un tramo entre dos alturas.
// Da el volumen y el área de cada corte axial (la más chica = zona de mayor estrechez).
// Orientativo: los HU del CBCT no están calibrados y un umbral de aire puede filtrarse a la nariz o la boca (se avisa).

import { applyM, type V3, type Volume } from "./volume";
import { upAxis } from "./special";

export interface AirwayOptions {
  /** HU por debajo de los cuales un vóxel es aire (no calibrado en CBCT) */
  thresholdHU?: number;
  /** límites de altura (mm del paciente, sobre el eje «arriba»); sin límite si faltan */
  topMm?: number;
  bottomMm?: number;
  /** tope de volumen antes de cortar por sospecha de filtración (mm³) */
  maxMm3?: number;
}

export interface AirwaySection { levelMm: number; areaMm2: number }

export interface AirwayResult {
  /** máscara por vóxel (1 = vía aérea) */
  mask: Uint8Array;
  voxels: number;
  volumeMm3: number;
  sections: AirwaySection[];
  /** sección más estrecha (entre cortes completos) */
  minArea: AirwaySection | null;
  /** la región tocó el borde del volumen o superó el tope: casi seguro se filtró al exterior */
  leaked: boolean;
  /** por qué se sospecha la filtración */
  leakReason: string;
}

export const AIRWAY_THRESHOLD = -500;

export function segmentAirway(v: Volume, seed: V3, o: AirwayOptions = {}): AirwayResult {
  const thr = o.thresholdHU ?? AIRWAY_THRESHOLD;
  const { nx, ny, nz, data } = v;
  const si = Math.round(seed[0]), sj = Math.round(seed[1]), sk = Math.round(seed[2]);
  if (si < 0 || sj < 0 || sk < 0 || si >= nx || sj >= ny || sk >= nz) throw new Error("El punto está fuera del volumen.");
  if (data[si + nx * (sj + ny * sk)] > thr) throw new Error(`El punto no está en aire (${data[si + nx * (sj + ny * sk)]} HU): llevá el cruce a la luz de la faringe.`);
  const up = upAxis(v);
  // altura (mm sobre `up`) de un vóxel = h0 + ai·i + aj·j + ak·k
  const p0 = applyM(v.toPatient, [0, 0, 0]);
  const hOf = (p: V3): number => p[0] * up[0] + p[1] * up[1] + p[2] * up[2];
  const h0 = hOf(p0);
  const ai = hOf(applyM(v.toPatient, [1, 0, 0])) - h0, aj = hOf(applyM(v.toPatient, [0, 1, 0])) - h0, ak = hOf(applyM(v.toPatient, [0, 0, 1])) - h0;
  const height = (i: number, j: number, k: number): number => h0 + ai * i + aj * j + ak * k;
  const lo = o.bottomMm ?? -Infinity, hi = o.topMm ?? Infinity;
  const voxVol = v.sx * v.sy * v.sz;
  const maxVox = Math.floor((o.maxMm3 ?? 80000) / voxVol);
  const mask = new Uint8Array(nx * ny * nz);
  const stack = new Int32Array(Math.min(nx * ny * nz, 4_000_000));
  let sp = 0, count = 0, touches = false, over = false;
  const push = (i: number, j: number, k: number): void => {
    const idx = i + nx * (j + ny * k);
    if (mask[idx] || data[idx] > thr) return;
    const h = height(i, j, k);
    if (h < lo || h > hi) return;
    mask[idx] = 1;
    if (sp < stack.length) stack[sp++] = idx; else over = true;
    count++;
  };
  push(si, sj, sk);
  while (sp > 0 && count <= maxVox) {
    const idx = stack[--sp];
    const i = idx % nx, j = Math.floor(idx / nx) % ny, k = Math.floor(idx / (nx * ny));
    if (i === 0 || j === 0 || k === 0 || i === nx - 1 || j === ny - 1 || k === nz - 1) touches = true;
    if (i > 0) push(i - 1, j, k);
    if (i < nx - 1) push(i + 1, j, k);
    if (j > 0) push(i, j - 1, k);
    if (j < ny - 1) push(i, j + 1, k);
    if (k > 0) push(i, j, k - 1);
    if (k < nz - 1) push(i, j, k + 1);
  }
  const capped = count > maxVox || over;
  // áreas por corte de 1 mm de altura
  const bins = new Map<number, number>();
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    if (!mask[i + nx * (j + ny * k)]) continue;
    const b = Math.floor(height(i, j, k));
    bins.set(b, (bins.get(b) ?? 0) + 1);
  }
  const keys = [...bins.keys()].sort((a, b) => a - b);
  const sections: AirwaySection[] = keys.map((b) => ({ levelMm: b + 0.5, areaMm2: (bins.get(b)! * voxVol) / 1 }));
  // el primero y el último corte pueden estar cortados por los límites: no cuentan para la estrechez
  const inner = sections.length > 2 ? sections.slice(1, -1) : sections;
  let minArea: AirwaySection | null = null;
  for (const s of inner) if (!minArea || s.areaMm2 < minArea.areaMm2) minArea = s;
  const leaked = touches || capped;
  const leakReason = capped ? "el volumen superó el tope (se cortó)" : touches ? "la región llegó al borde del estudio" : "";
  return { mask, voxels: count, volumeMm3: count * voxVol, sections, minArea, leaked, leakReason };
}
