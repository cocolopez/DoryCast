// Microtornillos (mini-implantes de ortodoncia): posición, geometría y análisis del hueso a lo largo de su eje sobre el CBCT.
//
// Todo en mm del paciente (coordenadas del CBCT). El análisis es ORIENTATIVO: los HU de un CBCT no están calibrados y no se
// puede distinguir con seguridad una raíz del hueso cortical; sirve para ver el espesor cortical, la densidad y si hay aire
// (seno, fosa nasal) o una estructura muy densa cerca del recorrido.

import { Volume, sampleHU, applyM, V3 } from "./volume";

export interface ScrewPreset {
  id: string;
  /** Diámetro × largo (mm). */
  diameter: number;
  length: number;
}
export const SCREW_PRESETS: ScrewPreset[] = [
  { id: "1.2x6", diameter: 1.2, length: 6 },
  { id: "1.3x8", diameter: 1.3, length: 8 },
  { id: "1.4x8", diameter: 1.4, length: 8 },
  { id: "1.4x10", diameter: 1.4, length: 10 },
  { id: "1.6x8", diameter: 1.6, length: 8 },
  { id: "1.6x10", diameter: 1.6, length: 10 },
  { id: "2.0x10", diameter: 2.0, length: 10 },
  { id: "2.0x12", diameter: 2.0, length: 12 },
];

export interface ScrewState {
  id: number;
  name: string;
  diameter: number;
  length: number;
  /** Punto de entrada sobre la superficie ósea (mm del paciente). */
  entry: V3;
  /** Dirección inicial hacia adentro del hueso (unitaria). */
  dir0: V3;
  /** Inclinaciones sumadas a la dirección inicial (°) alrededor de dos ejes perpendiculares. */
  tiltA: number;
  tiltB: number;
  /** Tope regulable: profundidad (mm desde la entrada) a la que un collar frena el tornillo; ausente o 0 = sin tope. */
  stop?: number;
}

/** Profundidad máxima de inserción (mm): el tope si existe (entre 1 mm y el largo), si no el largo completo. */
export function insertDepth(s: Pick<ScrewState, "length" | "stop">): number {
  return s.stop && s.stop > 0 ? Math.min(s.length, Math.max(1, s.stop)) : s.length;
}

const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const rotate = (v: V3, axis: V3, deg: number): V3 => {
  const t = (deg * Math.PI) / 180, c = Math.cos(t), s = Math.sin(t);
  return add(add(mul(v, c), mul(cross(axis, v), s)), mul(axis, dot(axis, v) * (1 - c)));
};

/** Dos ejes perpendiculares a la dirección (estables: dependen solo de ella). */
export function perpendiculars(dir: V3): [V3, V3] {
  const helper: V3 = Math.abs(dir[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const a = norm(cross(dir, helper));
  return [a, norm(cross(dir, a))];
}

/** Dirección final (hacia adentro del hueso) con las inclinaciones aplicadas. */
export function screwDirection(s: Pick<ScrewState, "dir0" | "tiltA" | "tiltB">): V3 {
  const d0 = norm(s.dir0);
  const [a, b] = perpendiculars(d0);
  return norm(rotate(rotate(d0, a, s.tiltA), b, s.tiltB));
}

/** Punta del tornillo. */
export function screwTip(s: ScrewState): V3 {
  return add(s.entry, mul(screwDirection(s), s.length));
}

export interface ScrewMesh {
  positions: number[];
  index: number[];
}

/**
 * Malla cerrada del tornillo: cabeza (disco ancho) afuera del hueso, cuerpo cilíndrico y punta cónica.
 * El cuerpo ocupa [0, length] desde la entrada; la cabeza queda en [−1,0] (afuera).
 */
export function screwGeometry(s: ScrewState, segments = 20): ScrewMesh {
  const dir = screwDirection(s);
  const [u, v] = perpendiculars(dir);
  const r = s.diameter / 2, rh = r + 0.7;
  const tipLen = Math.min(1.2, s.length / 4);
  // perfil (radio, posición a lo largo del eje): de la parte superior de la cabeza a la punta
  const prof: [number, number][] = [[rh, -1.2], [rh, -0.4], [r, -0.4]];
  if (s.stop && s.stop > 0 && s.stop < s.length - 0.5) {
    // collar del tope: disco fino de radio r + 1,2 mm justo en la profundidad regulada
    const d = Math.max(1, s.stop);
    prof.push([r, d - 0.4], [r + 1.2, d - 0.4], [r + 1.2, d], [r, d]);
  }
  prof.push([r, s.length - tipLen], [Math.min(0.25, r / 2), s.length - 0.1]);
  const pos: number[] = [];
  const idx: number[] = [];
  const ring = (rad: number, t: number): number[] => {
    const out: number[] = [];
    for (let k = 0; k < segments; k++) {
      const a = (2 * Math.PI * k) / segments;
      const p = add(add(s.entry, mul(dir, t)), add(mul(u, rad * Math.cos(a)), mul(v, rad * Math.sin(a))));
      out.push(pos.length / 3);
      pos.push(p[0], p[1], p[2]);
    }
    return out;
  };
  const rings = prof.map(([rad, t]) => ring(rad, t));
  for (let i = 0; i + 1 < rings.length; i++)
    for (let k = 0; k < segments; k++) {
      const k1 = (k + 1) % segments;
      idx.push(rings[i][k], rings[i + 1][k1], rings[i + 1][k], rings[i][k], rings[i][k1], rings[i + 1][k1]);
    }
  // tapa de la cabeza (centro) y punta (el último anillo es muy fino: se cierra con un vértice)
  const c0 = pos.length / 3;
  const top = add(s.entry, mul(dir, -1.2));
  pos.push(top[0], top[1], top[2]);
  for (let k = 0; k < segments; k++) idx.push(c0, rings[0][(k + 1) % segments], rings[0][k]);
  const c1 = pos.length / 3;
  const tip = screwTip(s);
  pos.push(tip[0], tip[1], tip[2]);
  const last = rings[rings.length - 1];
  for (let k = 0; k < segments; k++) idx.push(c1, last[k], last[(k + 1) % segments]);
  return { positions: pos, index: idx };
}

export interface ScrewThresholds {
  /** HU a partir de los cuales hay hueso. */
  bone: number;
  /** HU de hueso cortical. */
  cortical: number;
  /** HU debajo de los cuales hay aire / cavidad. */
  air: number;
  /** HU a partir de los cuales una estructura se considera «muy densa» (raíz, esmalte, metal). */
  dense: number;
}
export const DEFAULT_THRESHOLDS: ScrewThresholds = { bone: 300, cortical: 700, air: -200, dense: 1500 };

export interface ScrewAnalysis {
  /** Muestras a lo largo del eje: t en mm desde la entrada (negativo = afuera) y HU. */
  profile: { t: number; hu: number }[];
  /** Espesor cortical en la entrada (mm): tramo continuo ≥ umbral cortical desde que se toca hueso. */
  corticalMm: number;
  /** HU promedio del tramo insertado. */
  meanHU: number;
  /** Largo (mm) del tramo insertado que está dentro de hueso. */
  boneMm: number;
  /** Largo (mm) del tramo insertado que atraviesa aire / cavidad. */
  airMm: number;
  /** Distancia mínima (mm) de la superficie del tornillo a una zona muy densa (null = ninguna a < `searchMm`). */
  denseDistance: number | null;
  warnings: string[];
}

/** Evalúa el hueso alrededor del tornillo sobre el volumen. `searchMm` = radio de búsqueda de estructuras densas. */
export function analyzeScrew(vol: Volume, s: ScrewState, th: ScrewThresholds = DEFAULT_THRESHOLDS, searchMm = 4): ScrewAnalysis {
  const dir = screwDirection(s);
  const step = 0.25;
  const profile: { t: number; hu: number }[] = [];
  const depth = insertDepth(s);
  for (let t = -2; t <= s.length + 1e-6; t += step) profile.push({ t, hu: sampleHU(vol, add(s.entry, mul(dir, t))) });
  let cort = 0, started = false;
  let sum = 0, nIn = 0, bone = 0, air = 0;
  for (const p of profile) {
    if (p.t < 0 || p.t > depth + 1e-6) continue;
    sum += p.hu; nIn++;
    if (p.hu >= th.bone) bone += step;
    if (p.hu <= th.air) air += step;
  }
  for (const p of profile) {
    if (p.t < -0.5) continue;
    if (!started) { if (p.hu >= th.bone) started = true; else continue; }
    if (p.hu >= th.cortical) cort += step; else break;
  }
  // zona muy densa cerca: voxeles ≥ dense dentro de un cajón alrededor del eje
  const tip = add(s.entry, mul(dir, depth));
  const r = s.diameter / 2;
  const pad = r + searchMm;
  const lo: V3 = [Math.min(s.entry[0], tip[0]) - pad, Math.min(s.entry[1], tip[1]) - pad, Math.min(s.entry[2], tip[2]) - pad];
  const hi: V3 = [Math.max(s.entry[0], tip[0]) + pad, Math.max(s.entry[1], tip[1]) + pad, Math.max(s.entry[2], tip[2]) + pad];
  let minV: V3 = [Infinity, Infinity, Infinity], maxV: V3 = [-Infinity, -Infinity, -Infinity];
  for (const x of [lo[0], hi[0]]) for (const y of [lo[1], hi[1]]) for (const z of [lo[2], hi[2]]) {
    const q = applyM(vol.fromPatient, [x, y, z]);
    for (let k = 0; k < 3; k++) { minV[k] = Math.min(minV[k], q[k]); maxV[k] = Math.max(maxV[k], q[k]); }
  }
  const i0 = Math.max(0, Math.floor(minV[0])), i1 = Math.min(vol.nx - 1, Math.ceil(maxV[0]));
  const j0 = Math.max(0, Math.floor(minV[1])), j1 = Math.min(vol.ny - 1, Math.ceil(maxV[1]));
  const k0 = Math.max(0, Math.floor(minV[2])), k1 = Math.min(vol.nz - 1, Math.ceil(maxV[2]));
  const axisLen = depth;
  let best = Infinity;
  const d = vol.data;
  for (let k = k0; k <= k1; k++)
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        if (d[i + vol.nx * (j + vol.ny * k)] < th.dense) continue;
        const p = applyM(vol.toPatient, [i, j, k]);
        const rel = sub(p, s.entry);
        const t = Math.max(0, Math.min(axisLen, dot(rel, dir)));
        const dist = Math.hypot(...sub(rel, mul(dir, t))) - r;
        if (dist < best) best = dist;
      }
  const denseDistance = best <= searchMm ? Math.max(0, best) : null;
  const warnings: string[] = [];
  if (air > 0.5) warnings.push(`El recorrido atraviesa ${air.toFixed(1)} mm de aire/cavidad (seno, fosa nasal o fuera del hueso): revisá el largo y la dirección.`);
  if (bone < depth * 0.5) warnings.push("Menos de la mitad del tornillo queda dentro de hueso en este recorrido.");
  if (depth < s.length) warnings.push(`Con el tope a ${depth.toFixed(1)} mm solo entran ${depth.toFixed(1)} de los ${s.length} mm del tornillo.`);
  if (denseDistance !== null && denseDistance < 1) warnings.push(`Hay una estructura muy densa (raíz, esmalte o cortical) a ${denseDistance.toFixed(1)} mm del tornillo: confirmalo en los cortes. Se recomiendan ≥ 1 mm de margen a las raíces.`);
  if (corticalLow(cort, started)) warnings.push("No se detecta cortical en la entrada: el anclaje inicial puede ser pobre.");
  return { profile, corticalMm: cort, meanHU: nIn ? sum / nIn : 0, boneMm: bone, airMm: air, denseDistance, warnings };
}
const corticalLow = (c: number, started: boolean): boolean => !started || c < 0.5;
