// Guía de transferencia (bandeja) para el cementado indirecto.
//
// Método: campo de distancia con signo sobre una grilla de vóxeles + marching cubes.
//  - La bandeja es la cáscara que rodea la superficie de los dientes: de `clearance` a `clearance + thickness` mm hacia afuera,
//    solo sobre las caras que cubre (vestibular + oclusal, o completa).
//  - Alrededor de cada bracket se suma una "capucha" de `thickness` mm, y se le resta el bracket más `pocket` mm de holgura:
//    queda un bolsillo donde el bracket calza y se transfiere al diente.
//  - El resultado es UNA malla cerrada (salvo casos ambiguos del algoritmo, que se informan como aristas abiertas).
// Solo se evalúa una banda angosta alrededor de los dientes y los brackets; el resto de la grilla se descarta.

import { BufferAttribute, BufferGeometry, Vector3 } from "three";
import { MeshBVH } from "three-mesh-bvh";
import { edgeTable as edgeTableRaw, triTable as triTableRaw } from "three/examples/jsm/objects/MarchingCubes.js";
import { windingIsInward } from "../analysis/splitTeeth";
import { Vec3, dot, sub } from "../analysis/vec";
import { openEdges, signedVolume } from "../export/geometry";
import type { BracketMesh } from "./brackets";
import { IdbArch, toothTip } from "./placement";

const edgeTable = edgeTableRaw as unknown as Int32Array;
const triTable = triTableRaw as unknown as Int32Array;

export interface TrayOptions {
  /** Espesor de la bandeja (mm). */
  thickness: number;
  /** Holgura entre el diente y la bandeja (mm). */
  clearance: number;
  /** Lado del vóxel (mm): más chico = más detalle, más lento y más pesado. */
  voxel: number;
  /** "vestibular": cara vestibular + oclusal; "completa": todas las caras de los dientes. */
  coverage: "vestibular" | "completa";
  /** Holgura del bolsillo de cada bracket (mm). */
  pocket: number;
  /** "unica": una sola bandeja; "tres": anterior (3-3) y posterior derecho e izquierdo por separado (piezas independientes). */
  segments: "unica" | "tres";
}

export const DEFAULT_TRAY: TrayOptions = { thickness: 1.2, clearance: 0.1, voxel: 0.3, coverage: "vestibular", pocket: 0.1, segments: "unica" };

export interface TrayStats {
  triangles: number;
  volume: number;
  size: Vec3;
  openEdges: number;
  voxel: number;
  seconds: number;
  /** Piezas independientes (1 si es una sola bandeja). */
  pieces?: number;
}

export interface TrayResult {
  positions: number[];
  index: number[];
  stats: TrayStats;
}

/** Máximo de vóxeles de la grilla; si hiciera falta más, se agranda el vóxel. */
const MAX_VOXELS = 14_000_000;
const BIG = 1e3;
const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

// Esquinas del cubo y aristas (convención de three.js / Bourke)
const CORNER: [number, number, number][] = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]];
const EDGE: [number, number][] = [[0, 1], [1, 2], [3, 2], [0, 3], [4, 5], [5, 6], [7, 6], [4, 7], [0, 4], [1, 5], [2, 6], [3, 7]];

function dilateAxis(m: Uint8Array, nx: number, ny: number, nz: number, axis: 0 | 1 | 2, R: number): void {
  const n = [nx, ny, nz];
  const stride = [1, nx, nx * ny];
  const len = n[axis], st = stride[axis];
  const a1 = (axis + 1) % 3, a2 = (axis + 2) % 3;
  for (let u = 0; u < n[a1]; u++)
    for (let v = 0; v < n[a2]; v++) {
      const base = u * stride[a1] + v * stride[a2];
      let last = -1e9;
      const tmp = new Int32Array(len);
      for (let i = 0; i < len; i++) {
        if (m[base + i * st] === 1) last = i;
        tmp[i] = i - last <= R ? 1 : 0;
      }
      last = 1e9;
      for (let i = len - 1; i >= 0; i--) {
        if (m[base + i * st] === 1) last = i;
        if (last - i <= R) tmp[i] = 1;
      }
      for (let i = 0; i < len; i++) m[base + i * st] = tmp[i] as 0 | 1;
    }
}

function buildBvh(positions: ArrayLike<number>, index: ArrayLike<number>): { bvh: MeshBVH; pos: Float32Array; idx: Uint32Array } {
  const g = new BufferGeometry();
  const pos = Float32Array.from(positions as ArrayLike<number>);
  g.setAttribute("position", new BufferAttribute(pos, 3));
  g.setIndex(new BufferAttribute(Uint32Array.from(index as ArrayLike<number>), 1));
  const bvh = new MeshBVH(g);
  return { bvh, pos, idx: g.getIndex()!.array as Uint32Array };
}

/** Distancia con signo (+ afuera) del punto a una superficie con BVH; null si está a más de `cap`. */
function signed(bvh: MeshBVH, pos: ArrayLike<number>, idx: ArrayLike<number>, inward: boolean, p: Vector3, cap: number, target: { point: Vector3; distance: number; faceIndex: number }): { d: number; face: number; point: Vector3 } | null {
  const hit = bvh.closestPointToPoint(p, target as never, 0, cap);
  if (!hit) return null;
  const f = hit.faceIndex;
  const i0 = 3 * idx[3 * f], i1 = 3 * idx[3 * f + 1], i2 = 3 * idx[3 * f + 2];
  const ux = pos[i1] - pos[i0], uy = pos[i1 + 1] - pos[i0 + 1], uz = pos[i1 + 2] - pos[i0 + 2];
  const vx = pos[i2] - pos[i0], vy = pos[i2 + 1] - pos[i0 + 1], vz = pos[i2 + 2] - pos[i0 + 2];
  let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  if (inward) { nx = -nx; ny = -ny; nz = -nz; }
  const side = (p.x - hit.point.x) * nx + (p.y - hit.point.y) * ny + (p.z - hit.point.z) * nz;
  return { d: side < 0 ? -hit.distance : hit.distance, face: f, point: hit.point };
}

/** Dientes de cada segmento: anterior (tipos 1–3) y posteriores derecho (cuadrantes 1 y 4) e izquierdo (2 y 3). */
export function traySegments(teeth: number[]): number[][] {
  const ant = teeth.filter((f) => f % 10 <= 3);
  const right = teeth.filter((f) => f % 10 > 3 && [1, 4].includes(Math.floor(f / 10)));
  const left = teeth.filter((f) => f % 10 > 3 && [2, 3].includes(Math.floor(f / 10)));
  return [ant, right, left].filter((g) => g.length > 0);
}

export async function buildTray(
  arch: IdbArch,
  brackets: { fdi: number; mesh: BracketMesh }[],
  opt: TrayOptions = DEFAULT_TRAY,
  onProgress?: (fraction: number, message: string) => void,
): Promise<TrayResult | null> {
  if (opt.segments !== "tres") return buildTrayCore(arch, brackets.map((b) => b.mesh), opt, onProgress);
  const t0 = performance.now();
  const groups = traySegments([...arch.frames.keys()]);
  const parts: TrayResult[] = [];
  for (let g = 0; g < groups.length; g++) {
    const set = new Set(groups[g]);
    const r = await buildTrayCore(arch, brackets.filter((b) => set.has(b.fdi)).map((b) => b.mesh), opt, (f, m) => onProgress?.((g + f) / groups.length, `${m} (segmento ${g + 1} de ${groups.length})`), set);
    if (r) parts.push(r);
  }
  if (!parts.length) return null;
  const positions: number[] = [], index: number[] = [];
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const r of parts) {
    const off = positions.length / 3;
    for (const v of r.positions) positions.push(v);
    for (const t of r.index) index.push(t + off);
  }
  for (let i = 0; i < positions.length; i += 3) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], positions[i + k]); hi[k] = Math.max(hi[k], positions[i + k]); }
  return {
    positions, index,
    stats: {
      triangles: index.length / 3,
      volume: parts.reduce((a, r) => a + r.stats.volume, 0),
      size: [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]],
      openEdges: parts.reduce((a, r) => a + r.stats.openEdges, 0),
      voxel: parts[0].stats.voxel,
      seconds: (performance.now() - t0) / 1000,
      pieces: parts.length,
    },
  };
}

async function buildTrayCore(
  arch: IdbArch,
  brackets: BracketMesh[],
  opt: TrayOptions,
  onProgress?: (fraction: number, message: string) => void,
  onlyTeeth?: Set<number>,
): Promise<TrayResult | null> {
  const t0 = performance.now();
  const T = opt.thickness, c = opt.clearance, pk = opt.pocket;
  const pos = arch.positions, idx = arch.index, labels = arch.labels;
  const inward = windingIsInward(pos as Float32Array, idx as Uint32Array, arch.occlusal as [number, number, number]);
  const tips = new Map<number, number>();
  for (const f of arch.frames.keys()) tips.set(f, toothTip(arch, f) ?? -Infinity);
  const accept = (label: number, p: Vec3): boolean => {
    const fr = arch.frames.get(label);
    if (!fr || (onlyTeeth && !onlyTeeth.has(label))) return false;
    if (opt.coverage === "completa") return true;
    return dot(sub(p, fr.pivot), fr.b) > -0.5 || dot(p, fr.v) > (tips.get(label) ?? 0) - 2.5;
  };

  // ---- zona de trabajo ----
  const lo: Vec3 = [Infinity, Infinity, Infinity], hi: Vec3 = [-Infinity, -Infinity, -Infinity];
  const seeds: number[] = []; // vértices aceptados (índices)
  const nv = pos.length / 3;
  for (let i = 0; i < nv; i++) {
    const lab = labels[i];
    if (lab <= 0) continue;
    const p: Vec3 = [pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]];
    if (!accept(lab, p)) continue;
    seeds.push(i);
    for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[k]); hi[k] = Math.max(hi[k], p[k]); }
  }
  if (seeds.length === 0) return null;
  for (const b of brackets) for (let i = 0; i < b.positions.length; i += 3) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], b.positions[i + k]); hi[k] = Math.max(hi[k], b.positions[i + k]); }

  let h = opt.voxel;
  const padMm = T + c + 1.5;
  const dimsFor = (hh: number): [number, number, number] => [0, 1, 2].map((k) => Math.ceil((hi[k] - lo[k] + 2 * padMm) / hh) + 3) as [number, number, number];
  let [nx, ny, nz] = dimsFor(h);
  while (nx * ny * nz > MAX_VOXELS) { h *= 1.15; [nx, ny, nz] = dimsFor(h); }
  const org: Vec3 = [lo[0] - padMm - h, lo[1] - padMm - h, lo[2] - padMm - h];
  const cell = (p: number, k: number): number => Math.floor((p - org[k]) / h);
  const at = (i: number, j: number, k: number): number => i + nx * (j + ny * k);

  // ---- candidatos ----
  onProgress?.(0.02, "Preparando la grilla…");
  await tick();
  const mask = new Uint8Array(nx * ny * nz);
  for (const i of seeds) mask[at(cell(pos[3 * i], 0), cell(pos[3 * i + 1], 1), cell(pos[3 * i + 2], 2))] = 1;
  for (const b of brackets) for (let i = 0; i < b.positions.length; i += 3) mask[at(cell(b.positions[i], 0), cell(b.positions[i + 1], 1), cell(b.positions[i + 2], 2))] = 1;
  const R = Math.ceil((T + c + pk + 0.4) / h);
  dilateAxis(mask, nx, ny, nz, 0, R);
  dilateAxis(mask, nx, ny, nz, 1, R);
  dilateAxis(mask, nx, ny, nz, 2, R);

  // ---- campo ----
  const field = new Float32Array(nx * ny * nz).fill(-1);
  const cands: number[] = [];
  for (let q = 0; q < mask.length; q++) if (mask[q]) cands.push(q);
  const bAll = { positions: [] as number[], index: [] as number[] };
  for (const b of brackets) {
    const base = bAll.positions.length / 3;
    for (const v of b.positions) bAll.positions.push(v);
    for (const t of b.index) bAll.index.push(base + t);
  }
  const bb = brackets.length ? buildBvh(bAll.positions, bAll.index) : null;
  const target = { point: new Vector3(), distance: 0, faceIndex: 0 };
  const p = new Vector3();
  const cap = T + c + h * 1.5;
  const capB = T + pk + h * 1.5;
  const CHUNK = 15000;
  for (let s = 0; s < cands.length; s += CHUNK) {
    const e = Math.min(cands.length, s + CHUNK);
    for (let n = s; n < e; n++) {
      const q = cands[n];
      const i = q % nx, j = Math.floor(q / nx) % ny, k = Math.floor(q / (nx * ny));
      p.set(org[0] + (i + 0.5) * h, org[1] + (j + 0.5) * h, org[2] + (k + 0.5) * h);
      let f1 = -1, sdT = BIG;
      const r = signed(arch.bvh, pos, idx, inward, p, cap, target);
      if (r) {
        sdT = r.d;
        const lab = labels[idx[3 * r.face]];
        const ok = lab > 0 && accept(lab, [r.point.x, r.point.y, r.point.z]);
        f1 = ok ? Math.min(sdT - c, c + T - sdT) : -0.3;
      }
      let f = f1;
      if (bb) {
        const rb = signed(bb.bvh, bb.pos, bb.idx, false, p, capB, target);
        if (rb) {
          const f2 = Math.min(T + pk - rb.d, sdT - c);
          f = Math.min(Math.max(f1, f2), rb.d - pk);
        }
      }
      field[q] = f;
    }
    onProgress?.(0.05 + 0.8 * (e / cands.length), "Calculando la guía…");
    await tick();
  }

  // ---- marching cubes ----
  onProgress?.(0.88, "Armando la malla…");
  await tick();
  const vertPos: number[] = [];
  const cache = new Map<number, number>();
  const idxOut: number[] = [];
  const vals = new Float32Array(8);
  const vertex = (i: number, j: number, k: number, e: number): number => {
    const [a, bq] = EDGE[e];
    const ca = CORNER[a], cb = CORNER[bq];
    const axis = ca[0] !== cb[0] ? 0 : ca[1] !== cb[1] ? 1 : 2;
    const li = i + Math.min(ca[0], cb[0]), lj = j + Math.min(ca[1], cb[1]), lk = k + Math.min(ca[2], cb[2]);
    const key = at(li, lj, lk) * 3 + axis;
    let id = cache.get(key);
    if (id !== undefined) return id;
    const va = vals[a], vb = vals[bq];
    const t = va === vb ? 0.5 : va / (va - vb);
    const x = org[0] + (i + ca[0] + t * (cb[0] - ca[0]) + 0.5) * h;
    const y = org[1] + (j + ca[1] + t * (cb[1] - ca[1]) + 0.5) * h;
    const z = org[2] + (k + ca[2] + t * (cb[2] - ca[2]) + 0.5) * h;
    id = vertPos.length / 3;
    vertPos.push(x, y, z);
    cache.set(key, id);
    return id;
  };
  for (let k = 0; k < nz - 1; k++)
    for (let j = 0; j < ny - 1; j++)
      for (let i = 0; i < nx - 1; i++) {
        let ci = 0;
        for (let m = 0; m < 8; m++) {
          const co = CORNER[m];
          const v = field[at(i + co[0], j + co[1], k + co[2])];
          vals[m] = v;
          if (v < 0) ci |= 1 << m;
        }
        if (edgeTable[ci] === 0) continue;
        const base = ci * 16;
        for (let t = 0; triTable[base + t] !== -1 && t < 16; t += 3) {
          idxOut.push(vertex(i, j, k, triTable[base + t]), vertex(i, j, k, triTable[base + t + 1]), vertex(i, j, k, triTable[base + t + 2]));
        }
      }
  if (idxOut.length === 0) return null;
  if (signedVolume(vertPos, idxOut) < 0) for (let t = 0; t < idxOut.length; t += 3) { const x = idxOut[t + 1]; idxOut[t + 1] = idxOut[t + 2]; idxOut[t + 2] = x; }

  const comp = largestComponent(vertPos, idxOut);
  vertPos.length = 0;
  idxOut.length = 0;
  for (const v of comp.positions) vertPos.push(v);
  for (const t of comp.index) idxOut.push(t);

  smooth(vertPos, idxOut, 3);

  const mn: Vec3 = [Infinity, Infinity, Infinity], mx: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < vertPos.length; i += 3) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], vertPos[i + k]); mx[k] = Math.max(mx[k], vertPos[i + k]); }
  onProgress?.(1, "Listo");
  return {
    positions: vertPos,
    index: idxOut,
    stats: {
      triangles: idxOut.length / 3,
      volume: signedVolume(vertPos, idxOut),
      size: [mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]],
      openEdges: openEdges(idxOut, vertPos.length / 3),
      voxel: h,
      seconds: (performance.now() - t0) / 1000,
    },
  };
}

/** Deja solo la componente conexa más grande (descarta islas flotantes y burbujas del campo) y compacta los vértices. */
export function largestComponent(pos: number[], index: number[]): { positions: number[]; index: number[] } {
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
  let best = -1, bestN = -1;
  for (const [r, c] of count) if (c > bestN) { best = r; bestN = c; }
  const map = new Int32Array(n).fill(-1);
  const outP: number[] = [], outI: number[] = [];
  for (let t = 0; t < index.length; t += 3) {
    if (find(index[t]) !== best) continue;
    for (let k = 0; k < 3; k++) {
      const v = index[t + k];
      if (map[v] < 0) { map[v] = outP.length / 3; outP.push(pos[3 * v], pos[3 * v + 1], pos[3 * v + 2]); }
      outI.push(map[v]);
    }
  }
  return { positions: outP, index: outI };
}

/** Suavizado de Taubin (no encoge): suaviza la escalera de los vóxeles sin perder volumen. */
export function smooth(pos: number[], index: number[], iterations: number, lambda = 0.5, mu = -0.53): void {
  const n = pos.length / 3;
  const nb: number[][] = Array.from({ length: n }, () => []);
  for (let t = 0; t < index.length; t += 3)
    for (let k = 0; k < 3; k++) {
      const a = index[t + k], b = index[t + ((k + 1) % 3)];
      nb[a].push(b);
      nb[b].push(a);
    }
  const tmp = new Float64Array(pos.length);
  const step = (w: number): void => {
    for (let i = 0; i < n; i++) {
      const l = nb[i];
      if (l.length === 0) { for (let k = 0; k < 3; k++) tmp[3 * i + k] = pos[3 * i + k]; continue; }
      for (let k = 0; k < 3; k++) {
        let s = 0;
        for (const j of l) s += pos[3 * j + k];
        tmp[3 * i + k] = pos[3 * i + k] + w * (s / l.length - pos[3 * i + k]);
      }
    }
    for (let i = 0; i < pos.length; i++) pos[i] = tmp[i];
  };
  for (let it = 0; it < iterations; it++) { step(lambda); step(mu); }
}
