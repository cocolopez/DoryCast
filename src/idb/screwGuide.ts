// Guía quirúrgica para microtornillos: una pieza impresa por tornillo con un tubo que marca la entrada y el eje
// exactos que se planificaron sobre el CBCT.
//
// Método (el mismo de la guía de transferencia de brackets, `tray.ts`: campo con signo sobre una grilla + marching cubes):
//  - Retención: cáscara de `thickness` mm alrededor de los dientes vecinos (vestibular + oclusal, o todas las caras), o bien una
//    placa sobre el paladar (más las caras de los dientes más cercanos).
//  - Tubo: cilindro hueco sobre el eje del tornillo, afuera del hueso, a `gap` mm de la mucosa. Diámetro interno = tornillo + holgura.
//  - Brazo: cilindro que une el tubo con la cáscara de retención.
//  - Collar (opcional): anillo en el extremo exterior del tubo, superficie de apoyo para el destornillador.
//  - El agujero del tubo atraviesa todo lo que se cruce (también la placa palatina).
// Coordenadas: las del modelo (la de los tornillos ya con el registro del CBCT aplicado).
//
// ORIENTATIVO: la guía no verifica por sí sola el calce ni choques con raíces; hay que controlarla en 3D antes de usarla.

import { Vector3 } from "three";
import { windingIsInward } from "../analysis/splitTeeth";
import { Vec3, add, dot, normalize, scale, sub } from "../analysis/vec";
import type { IdbArch } from "./placement";
import { toothTip } from "./placement";
import { Capsule, TrayResult, dilateAxis, distSeg, meshFromField, signed } from "./tray";

export interface GuideScrew {
  name: string;
  /** Diámetro del tornillo (mm). */
  diameter: number;
  length: number;
  /** Entrada sobre el hueso/mucosa (modelo). */
  entry: Vec3;
  /** Dirección unitaria hacia adentro del hueso. */
  dir: Vec3;
}

export type Retention = "vestibular" | "completa" | "palatino";

export interface ScrewGuideOptions {
  /** Diámetro interno del tubo (mm); null = diámetro del tornillo + 0,2. */
  bore: number | null;
  /** Espesor de la pared del tubo (mm). */
  wall: number;
  /** Largo del tubo (mm). */
  tubeLength: number;
  /** Espesor de la placa de retención (mm). */
  thickness: number;
  /** Holgura entre la guía y los dientes (mm). */
  clearance: number;
  /** Separación entre el extremo inferior del tubo y la mucosa (mm). */
  gap: number;
  retention: Retention;
  /** Collar de apoyo en el extremo exterior del tubo. */
  stop: boolean;
  /** Lado del vóxel (mm). */
  voxel: number;
}

export const DEFAULT_GUIDE: ScrewGuideOptions = { bore: null, wall: 1, tubeLength: 6, thickness: 1.2, clearance: 0.1, gap: 1, retention: "vestibular", stop: false, voxel: 0.3 };

/** Holgura por defecto del agujero respecto del tornillo (mm). */
export const BORE_EXTRA = 0.2;
/** Radio de la placa sobre el paladar (mm). */
export const PALATE_RADIUS = 9;

export interface GuidePiece {
  screw: string;
  result: TrayResult;
  /** Diámetro interno usado (mm). */
  bore: number;
  /** Dientes que sostienen la guía. */
  teeth: number[];
  /** Distancia del brazo (mm), 0 si no hizo falta. */
  armLength: number;
  warnings: string[];
}

export const boreOf = (s: Pick<GuideScrew, "diameter">, o: Pick<ScrewGuideOptions, "bore">): number => o.bore ?? s.diameter + BORE_EXTRA;

/** Cilindro de caras planas con valor positivo adentro: eje desde `a` en la dirección `u`, largo `len`, radio `r`. */
export function cylinder(p: Vec3, a: Vec3, u: Vec3, len: number, r: number): number {
  const q = sub(p, a);
  const t = dot(q, u);
  const rad = Math.hypot(q[0] - u[0] * t, q[1] - u[1] * t, q[2] - u[2] * t);
  return Math.min(r - rad, t, len - t);
}

/** Dientes que sostienen la guía de un tornillo: los más cercanos a la entrada. */
export function supportTeeth(arch: IdbArch, entry: Vec3, max = 4): number[] {
  const list = [...arch.frames.entries()].map(([fdi, fr]) => ({ fdi, d: Math.hypot(...sub(fr.pivot, entry)) })).sort((x, y) => x.d - y.d);
  const out = list.filter((t, i) => i < 2 || t.d <= 9).slice(0, max).map((t) => t.fdi);
  return out;
}

/** Vértice de los dientes elegidos más cercano a un punto (para colgar el brazo). */
function nearestToothPoint(arch: IdbArch, teeth: Set<number>, p: Vec3): { point: Vec3; dist: number } | null {
  let best: { point: Vec3; dist: number } | null = null;
  const pos = arch.positions, lab = arch.labels;
  for (let i = 0; i < lab.length; i++) {
    if (!teeth.has(lab[i])) continue;
    const q: Vec3 = [pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]];
    const d = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
    if (!best || d < best.dist) best = { point: q, dist: d };
  }
  return best;
}

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

/** Guía de un tornillo. Devuelve null si no hay dientes cerca para sostenerla. */
export async function buildScrewGuide(arch: IdbArch, screw: GuideScrew, opt: ScrewGuideOptions = DEFAULT_GUIDE, onProgress?: (f: number, m: string) => void): Promise<GuidePiece | null> {
  const t0 = performance.now();
  const T = Math.max(0.6, opt.thickness), c = opt.clearance;
  const warnings: string[] = [];
  const boreR = boreOf(screw, opt) / 2;
  const ro = boreR + Math.max(0.5, opt.wall);
  const u = normalize(screw.dir);
  const out = scale(u, -1); // hacia afuera del hueso
  const E = screw.entry;
  const pos = arch.positions, idx = arch.index, labels = arch.labels;
  const inward = windingIsInward(pos as Float32Array, idx as Uint32Array, arch.occlusal as [number, number, number]);

  const teethList = supportTeeth(arch, E);
  const teeth = new Set(teethList);
  if (teeth.size === 0) return null;
  const tips = new Map<number, number>();
  for (const f of teeth) tips.set(f, toothTip(arch, f) ?? -Infinity);
  const full = opt.retention !== "vestibular";
  const accept = (label: number, p: Vec3): boolean => {
    if (!teeth.has(label)) return false;
    if (full) return true;
    const fr = arch.frames.get(label)!;
    return dot(sub(p, fr.pivot), fr.b) > -0.5 || dot(p, fr.v) > (tips.get(label) ?? 0) - 2.5;
  };

  // ---- piezas macizas: tubo, collar y brazo ----
  const a0 = add(E, scale(out, opt.gap));
  const a1 = add(E, scale(out, opt.gap + opt.tubeLength));
  const mid = add(E, scale(out, opt.gap + opt.tubeLength * 0.6));
  const near = nearestToothPoint(arch, teeth, mid);
  if (!near) return null;
  const armDir = normalize(sub(mid, near.point));
  const armEnd = add(near.point, scale(armDir, c + T / 2));
  const armR = Math.max(1.4, Math.min(2.2, ro - 0.1));
  const arm: Capsule = { a: mid, b: armEnd, r: armR };
  const armLength = Math.hypot(...sub(mid, armEnd));
  if (armLength > 12) warnings.push(`El brazo mide ${armLength.toFixed(1)} mm: la guía puede quedar flexible; probá otra retención.`);

  // ---- zona de trabajo ----
  const lo: Vec3 = [Infinity, Infinity, Infinity], hi: Vec3 = [-Infinity, -Infinity, -Infinity];
  const grow = (p: Vec3, r = 0): void => { for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[k] - r); hi[k] = Math.max(hi[k], p[k] + r); } };
  const seeds: number[] = [];
  const palate = opt.retention === "palatino";
  const nv = pos.length / 3;
  for (let i = 0; i < nv; i++) {
    const lab = labels[i];
    const p: Vec3 = [pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]];
    if (lab > 0 ? accept(lab, p) : palate && Math.hypot(...sub(p, E)) <= PALATE_RADIUS + 1) {
      seeds.push(i);
      grow(p);
    }
  }
  if (seeds.length === 0) return null;
  for (const q of [a0, a1, E, mid, armEnd]) grow(q, ro + 1.5);

  let h = opt.voxel;
  const padMm = T + c + 1.5;
  const MAXV = 14_000_000;
  const dimsFor = (hh: number): [number, number, number] => [0, 1, 2].map((k) => Math.ceil((hi[k] - lo[k] + 2 * padMm) / hh) + 3) as [number, number, number];
  let [nx, ny, nz] = dimsFor(h);
  while (nx * ny * nz > MAXV) { h *= 1.15; [nx, ny, nz] = dimsFor(h); }
  const org: Vec3 = [lo[0] - padMm - h, lo[1] - padMm - h, lo[2] - padMm - h];
  const cell = (p: number, k: number): number => Math.floor((p - org[k]) / h);
  const at = (i: number, j: number, k: number): number => i + nx * (j + ny * k);

  onProgress?.(0.02, "Preparando la grilla…");
  await tick();
  const mask = new Uint8Array(nx * ny * nz);
  for (const i of seeds) mask[at(cell(pos[3 * i], 0), cell(pos[3 * i + 1], 1), cell(pos[3 * i + 2], 2))] = 1;
  const markSegment = (cap: Capsule): void => {
    const m0 = [0, 1, 2].map((k) => Math.max(0, cell(Math.min(cap.a[k], cap.b[k]) - cap.r - 2 * h, k)));
    const m1 = [0, 1, 2].map((k) => Math.min([nx, ny, nz][k] - 1, cell(Math.max(cap.a[k], cap.b[k]) + cap.r + 2 * h, k)));
    for (let kk = m0[2]; kk <= m1[2]; kk++) for (let jj = m0[1]; jj <= m1[1]; jj++) for (let ii = m0[0]; ii <= m1[0]; ii++) {
      if (distSeg([org[0] + (ii + 0.5) * h, org[1] + (jj + 0.5) * h, org[2] + (kk + 0.5) * h], cap) <= cap.r + 2 * h) mask[at(ii, jj, kk)] = 1;
    }
  };
  markSegment({ a: add(E, scale(u, 1.5)), b: add(a1, scale(out, 1)), r: ro + (opt.stop ? 1.2 : 0) });
  markSegment(arm);
  const R = Math.ceil((T + c + 0.4) / h);
  dilateAxis(mask, nx, ny, nz, 0, R);
  dilateAxis(mask, nx, ny, nz, 1, R);
  dilateAxis(mask, nx, ny, nz, 2, R);

  // ---- campo ----
  const field = new Float32Array(nx * ny * nz).fill(-1);
  const cands: number[] = [];
  for (let q = 0; q < mask.length; q++) if (mask[q]) cands.push(q);
  const target = { point: new Vector3(), distance: 0, faceIndex: 0 };
  const p = new Vector3();
  const cap = T + c + h * 1.5;
  const boreA = add(E, scale(u, 1.5));
  const boreLen = 1.5 + opt.gap + opt.tubeLength + 1;
  const collarA = add(a1, scale(out, -1.2));
  const CHUNK = 15000;
  for (let s = 0; s < cands.length; s += CHUNK) {
    const e = Math.min(cands.length, s + CHUNK);
    for (let n = s; n < e; n++) {
      const q = cands[n];
      const i = q % nx, j = Math.floor(q / nx) % ny, k = Math.floor(q / (nx * ny));
      p.set(org[0] + (i + 0.5) * h, org[1] + (j + 0.5) * h, org[2] + (k + 0.5) * h);
      const pp: Vec3 = [p.x, p.y, p.z];
      let f = -1, sdT = 1e3;
      const r = signed(arch.bvh, pos, idx, inward, p, cap, target);
      if (r) {
        sdT = r.d;
        const lab = labels[idx[3 * r.face]];
        const rp: Vec3 = [r.point.x, r.point.y, r.point.z];
        const ok = lab > 0 ? accept(lab, rp) : palate && Math.hypot(...sub(rp, E)) <= PALATE_RADIUS;
        f = ok ? Math.min(sdT - c, c + T - sdT) : -0.3;
      }
      // tubo, collar y brazo: macizos, sin entrar en el modelo
      let g = cylinder(pp, a0, out, opt.tubeLength, ro);
      if (opt.stop) g = Math.max(g, cylinder(pp, collarA, out, 1.2, ro + 1.2));
      g = Math.max(g, arm.r - distSeg(pp, arm));
      f = Math.max(f, Math.min(g, sdT - c));
      // agujero del tubo
      f = Math.min(f, -cylinder(pp, boreA, out, boreLen, boreR));
      field[q] = f;
    }
    onProgress?.(0.05 + 0.8 * (e / cands.length), "Calculando la guía…");
    await tick();
  }
  onProgress?.(0.88, "Armando la malla…");
  await tick();
  const result = meshFromField(field, [nx, ny, nz], org, h, t0);
  if (!result) return null;
  if (result.stats.openEdges > result.stats.triangles * 0.002) warnings.push(`La malla tiene ${result.stats.openEdges} aristas abiertas: revisala antes de imprimir.`);
  onProgress?.(1, "Listo");
  return { screw: screw.name, result, bore: boreR * 2, teeth: teethList, armLength, warnings };
}

/** Radio interno y externo medidos sobre la malla, en el tramo del tubo: sirve para verificar el eje y el diámetro (pruebas y control). */
export function measureTube(result: Pick<TrayResult, "positions">, screw: GuideScrew, opt: ScrewGuideOptions): { inner: number; outer: number; samples: number } {
  const u = normalize(screw.dir), out = scale(u, -1);
  const a0 = add(screw.entry, scale(out, opt.gap));
  const radii: number[] = [];
  const P = result.positions;
  for (let i = 0; i < P.length; i += 3) {
    const q = sub([P[i], P[i + 1], P[i + 2]] as Vec3, a0);
    const t = dot(q, out);
    if (t < opt.tubeLength * 0.2 || t > opt.tubeLength * 0.8) continue; // lejos de los extremos y del brazo (ver pruebas)
    radii.push(Math.hypot(q[0] - out[0] * t, q[1] - out[1] * t, q[2] - out[2] * t));
  }
  if (!radii.length) return { inner: 0, outer: 0, samples: 0 };
  radii.sort((x, y) => x - y);
  return { inner: radii[0], outer: radii[radii.length - 1], samples: radii.length };
}
