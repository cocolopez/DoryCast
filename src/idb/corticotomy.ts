// Guía de corticotomía: pieza impresa que apoya en las coronas (cara vestibular) y en la mucosa justo debajo del margen, con una
// ranura vertical sobre cada espacio interdental elegido. La ranura marca dónde hacer el corte vertical entre las raíces.
//
// Método: el mismo de la guía de microtornillos (campo con signo + marching cubes, `meshFromField`) con ranuras en lugar de tubos.
// Cálculo de seguridad: la distancia entre el plano del corte (de `depth` mm hacia adentro y `cutLength` mm hacia apical) y las
// dos raíces vecinas (estimadas); si queda menos de 1 mm se avisa.
// ORIENTATIVO: el corte se decide y se hace sobre el paciente; la guía no sabe dónde hay hueso ni raíz de verdad.

import { Vector3 } from "three";
import { windingIsInward } from "../analysis/splitTeeth";
import { add, dot, normalize, scale, sub } from "../analysis/vec";
import type { Vec3 } from "../analysis/vec";
import { prepareArch } from "../analysis/andrews";
import { segmentDistance } from "../cbct/roots";
import type { ToothRoot } from "../cbct/roots";
import type { IdbArch } from "./placement";
import { dilateAxis, meshFromField, signed } from "./tray";
import type { TrayResult } from "./tray";

export interface CortPair {
  a: number;
  b: number;
}

export interface CortOptions {
  /** Largo del corte hacia apical, desde el margen gingival (mm). */
  cutLength: number;
  /** Profundidad del corte en el hueso (mm). */
  depth: number;
  /** Ancho de la ranura (mm). */
  slot: number;
  /** Cuánto baja la guía sobre la mucosa debajo del margen (mm). */
  flange: number;
  thickness: number;
  clearance: number;
  voxel: number;
}

export const DEFAULT_CORT: CortOptions = { cutLength: 10, depth: 3, slot: 1.2, flange: 6, thickness: 1.2, clearance: 0.1, voxel: 0.35 };
/** Distancia mínima del corte a una raíz (mm) para no avisar. */
export const SAFE_ROOT_DISTANCE = 1;

export interface CutLine {
  pair: CortPair;
  /** Punto sobre la superficie vestibular, a la altura del margen gingival. */
  top: Vec3;
  /** Extremo apical de la línea sobre la superficie. */
  bottom: Vec3;
  t: Vec3;
  b: Vec3;
  v: Vec3;
  /** Distancia (mm) del plano de corte a la raíz más cercana; null si no hay raíces. */
  rootDistance: number | null;
  /** Espesor de cortical medido en el CBCT (mm), si se midió. */
  cortex?: { mean: number; min: number; found: number; total: number } | null;
  warnings: string[];
}

function pct(xs: number[], q: number): number {
  const s = xs.slice().sort((p, r) => p - r);
  return s[Math.min(s.length - 1, Math.max(0, Math.round(q * (s.length - 1))))];
}

export const pairName = (p: CortPair): string => `${p.a}-${p.b}`;

/** Pares de dientes vecinos presentes, en el orden de la arcada. */
export function adjacentPairs(order: readonly number[], present: Iterable<number>): CortPair[] {
  const has = new Set(present);
  const out: CortPair[] = [];
  for (let i = 0; i + 1 < order.length; i++) if (has.has(order[i]) && has.has(order[i + 1])) out.push({ a: order[i], b: order[i + 1] });
  return out;
}

/** Distancia mínima (mm) del plano de corte a las raíces dadas. El plano: desde `top`, `depth` hacia adentro (−b) y `len` hacia apical. */
export function planeToRootsDistance(top: Vec3, b: Vec3, v: Vec3, depth: number, len: number, roots: ToothRoot[]): number | null {
  if (roots.length === 0) return null;
  let best = Infinity;
  const nD = Math.max(1, Math.round(depth / 0.5)), nL = Math.max(1, Math.round(len / 0.5));
  for (let i = 0; i <= nD; i++) for (let j = 0; j <= nL; j++) {
    const p = add(add(top, scale(b, -(depth * i) / nD)), scale(v, -(len * j) / nL));
    for (const r of roots) best = Math.min(best, segmentDistance(p, p, r.start, r.end) - r.radius);
  }
  return best;
}

/** Líneas de corte de los pares elegidos. `roots`: raíces (estimadas o afinadas) para los avisos. */
export function cutLines(arch: IdbArch, pairs: CortPair[], roots: ToothRoot[], opt: CortOptions = DEFAULT_CORT): CutLine[] {
  const prep = prepareArch({ positions: arch.positions, index: arch.index, labels: arch.labels, frames: arch.frames, occlusal: arch.occlusal });
  const info = new Map(prep.infos.map((i) => [i.fdi, i]));
  const out: CutLine[] = [];
  for (const pr of pairs) {
    const fa = arch.frames.get(pr.a), fb = arch.frames.get(pr.b);
    const ia = info.get(pr.a), ib = info.get(pr.b);
    if (!fa || !fb || !ia || !ib) continue;
    const v = normalize(arch.occlusal);
    const tan = normalize(sub(fb.pivot, fa.pivot));
    const tflat = normalize(sub(tan, scale(v, dot(tan, v))));
    const bb = normalize(add(fa.b, fb.b));
    const bPerp = normalize(sub(bb, scale(tflat, dot(bb, tflat))));
    const mid = scale(add(fa.pivot, fb.pivot), 0.5);
    // distancia hasta la superficie vestibular: borde vestibular de las dos coronas (percentil 95)
    const ext: number[] = [];
    for (const f of [pr.a, pr.b]) {
      const vs = prep.verts.get(f) ?? [];
      const xs = vs.map((k) => dot(sub([arch.positions[3 * k], arch.positions[3 * k + 1], arch.positions[3 * k + 2]] as Vec3, mid), bPerp));
      if (xs.length) ext.push(pct(xs, 0.95));
    }
    const surf = ext.length ? ext.reduce((s, x) => s + x, 0) / ext.length : 4;
    const hMargin = (dot(ia.margin, v) + dot(ib.margin, v)) / 2;
    const flat = sub(mid, scale(v, dot(mid, v)));
    const top = add(add(flat, scale(v, hMargin)), scale(bPerp, surf));
    const bottom = add(top, scale(v, -opt.cutLength));
    const warnings: string[] = [];
    const near = roots.filter((r) => r.fdi === pr.a || r.fdi === pr.b);
    const dist = planeToRootsDistance(top, bPerp, v, opt.depth, opt.cutLength, near);
    if (dist !== null && dist < SAFE_ROOT_DISTANCE) warnings.push(`${pairName(pr)}: el corte queda a ${dist.toFixed(1).replace(".", ",")} mm de una raíz estimada${dist < 0 ? " (la cruza)" : ""}; el espacio entre raíces es poco. Acortá el largo o la profundidad, o verificá en el CBCT.`);
    out.push({ pair: pr, top, bottom, t: tflat, b: bPerp, v, rootDistance: dist, warnings });
  }
  return out;
}

export interface CortGuide {
  result: TrayResult;
  lines: CutLine[];
  teeth: number[];
  warnings: string[];
}

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

/** Distancia con signo (positiva adentro) a la ranura de una línea. */
export function slotField(p: Vec3, l: CutLine, opt: CortOptions, tipH: number): number {
  const q = sub(p, l.top);
  const x = dot(q, l.t), y = dot(q, l.b), z = dot(q, l.v);
  const zTop = tipH - dot(l.top, l.v) + 1.5; // hasta un poco por encima de las coronas
  const zBot = -(opt.flange + 0.5);
  return Math.min(opt.slot / 2 - Math.abs(x), 5 - Math.abs(y), z - zBot, zTop - z);
}

/** Guía de corticotomía para los pares dados (todos en la misma pieza). Devuelve null si no hay dientes o no sale malla. */
export async function buildCorticotomyGuide(arch: IdbArch, lines: CutLine[], opt: CortOptions = DEFAULT_CORT, onProgress?: (f: number, m: string) => void): Promise<CortGuide | null> {
  const t0 = performance.now();
  if (lines.length === 0) return null;
  const T = Math.max(0.6, opt.thickness), c = opt.clearance;
  const pos = arch.positions, idx = arch.index, labels = arch.labels;
  const inward = windingIsInward(pos as Float32Array, idx as Uint32Array, arch.occlusal as [number, number, number]);
  const v = normalize(arch.occlusal);
  const teeth = new Set<number>();
  for (const l of lines) { teeth.add(l.pair.a); teeth.add(l.pair.b); }
  const order = [...arch.frames.keys()];
  void order;
  // un diente más a cada lado del conjunto (si existe), para que la guía apoye bien
  const near = (f: number): number[] => [...arch.frames.entries()].filter(([g, fr]) => g !== f && Math.hypot(...sub(fr.pivot, arch.frames.get(f)!.pivot)) < 11).map(([g]) => g);
  for (const f of [...teeth]) for (const g of near(f)) teeth.add(g);
  const tipOf = new Map<number, number>();
  const prep = prepareArch({ positions: pos, index: idx, labels, frames: arch.frames, occlusal: arch.occlusal });
  for (const i of prep.infos) tipOf.set(i.fdi, dot(i.tip, v));
  const tipH = Math.max(...[...teeth].map((f) => tipOf.get(f) ?? -Infinity).filter(Number.isFinite), dot(lines[0].top, v));
  const marginH = Math.min(...lines.map((l) => dot(l.top, v)));

  const accept = (label: number, p: Vec3): boolean => {
    if (label > 0) {
      if (!teeth.has(label)) return false;
      const fr = arch.frames.get(label)!;
      return dot(sub(p, fr.pivot), fr.b) > -0.5 || dot(p, v) > (tipOf.get(label) ?? 0) - 2.5; // vestibular + borde oclusal
    }
    // mucosa vestibular debajo del margen, cerca de alguna línea
    return lines.some((l) => {
      const q = sub(p, l.top);
      const dz = dot(q, l.v);
      return dz <= 0.5 && dz >= -opt.flange - 0.5 && dot(q, l.b) > -2.5 && Math.abs(dot(q, l.t)) <= 11;
    });
  };

  const lo: Vec3 = [Infinity, Infinity, Infinity], hi: Vec3 = [-Infinity, -Infinity, -Infinity];
  const seeds: number[] = [];
  const nv = pos.length / 3;
  for (let i = 0; i < nv; i++) {
    const p: Vec3 = [pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]];
    if (accept(labels[i], p)) {
      seeds.push(i);
      for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[k]); hi[k] = Math.max(hi[k], p[k]); }
    }
  }
  if (seeds.length === 0) return null;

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
  const R = Math.ceil((T + c + 0.4) / h);
  dilateAxis(mask, nx, ny, nz, 0, R);
  dilateAxis(mask, nx, ny, nz, 1, R);
  dilateAxis(mask, nx, ny, nz, 2, R);

  const field = new Float32Array(nx * ny * nz).fill(-1);
  const cands: number[] = [];
  for (let q = 0; q < mask.length; q++) if (mask[q]) cands.push(q);
  const target = { point: new Vector3(), distance: 0, faceIndex: 0 };
  const p = new Vector3();
  const cap = T + c + h * 1.5;
  const CHUNK = 15000;
  for (let s = 0; s < cands.length; s += CHUNK) {
    const e = Math.min(cands.length, s + CHUNK);
    for (let n = s; n < e; n++) {
      const q = cands[n];
      const i = q % nx, j = Math.floor(q / nx) % ny, k = Math.floor(q / (nx * ny));
      p.set(org[0] + (i + 0.5) * h, org[1] + (j + 0.5) * h, org[2] + (k + 0.5) * h);
      let f = -1;
      const r = signed(arch.bvh, pos, idx, inward, p, cap, target);
      if (r) {
        const lab = labels[idx[3 * r.face]];
        const ok = accept(lab, [r.point.x, r.point.y, r.point.z]);
        f = ok ? Math.min(r.d - c, c + T - r.d) : -0.3;
      }
      const pp: Vec3 = [p.x, p.y, p.z];
      for (const l of lines) f = Math.min(f, -slotField(pp, l, opt, tipH));
      field[q] = f;
    }
    onProgress?.(0.05 + 0.8 * (e / cands.length), "Calculando la guía…");
    await tick();
  }
  onProgress?.(0.88, "Armando la malla…");
  await tick();
  const result = meshFromField(field, [nx, ny, nz], org, h, t0);
  if (!result) return null;
  const warnings = lines.flatMap((l) => l.warnings);
  if (result.stats.openEdges > result.stats.triangles * 0.002) warnings.push(`La malla tiene ${result.stats.openEdges} aristas abiertas: revisala antes de imprimir.`);
  if (marginH > tipH) warnings.push("Las alturas de las coronas no son coherentes: revisá la segmentación.");
  onProgress?.(1, "Listo");
  return { result, lines, teeth: [...teeth], warnings };
}
