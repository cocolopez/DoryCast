// Mapa de zonas retentivas (socavados) de una arcada para una dirección de remoción (la de un retenedor removible,
// un alineador o una cubeta). Un vértice es retentivo si otra parte del modelo le tapa el camino hacia afuera: un
// rayo que sale de él en la dirección de remoción choca con la malla. Su profundidad es cuánto hay que correrse
// hacia afuera (en horizontal) para que el camino quede libre: el espesor de cera de bloqueo que haría falta.
//
// Es una estimación sobre los vértices del escaneo (la precisión depende de su densidad). No reemplaza al paralelizador.

import { BufferGeometry, DoubleSide, Ray, Vector3 } from "three";
import { MeshBVH } from "three-mesh-bvh";
import { windingIsInward } from "./splitTeeth";
import type { Vec3 } from "./vec";

/** Profundidad máxima (mm) que se busca; más que eso se informa como «≥ tope». */
export const UNDERCUT_CAP = 2.5;
/** Una zona retentiva de menos de esto no se considera (ruido del escaneo). */
export const UNDERCUT_MIN = 0.05;

export interface UndercutOptions {
  /** Solo se evalúan estos vértices (por ejemplo, los dientes segmentados); el resto queda en 0. */
  mask?: Uint8Array | null;
  /** Profundidad máxima que se busca. */
  cap?: number;
  /** Si se da, solo los vértices a menos de estos mm de lo más alto (hacia la remoción) se evalúan (corona + algo de encía). */
  zoneMm?: number;
  /** Cada cuántos vértices se cede el turno a la interfaz. */
  yieldEvery?: number;
  /** Avance de 0 a 1, cada vez que se cede el turno. */
  onProgress?: (frac: number) => void;
}

export interface UndercutResult {
  /** Profundidad por vértice (mm): 0 = libre. */
  depth: Float32Array;
  /** Vértices evaluados y cuántos son retentivos. */
  evaluated: number;
  retentive: number;
  /** Mayor profundidad y promedio entre los retentivos. */
  maxDepth: number;
  meanDepth: number;
  /** Dirección de remoción usada (unitaria). */
  dir: Vec3;
}

const norm = (v: Vec3): Vec3 => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };

export interface PreparedMesh { bvh: MeshBVH; positions: Float32Array; normals: Float32Array; count: number }

/** Normales por vértice hacia afuera (área ponderada, corregidas con el sentido de los triángulos). */
export function prepareMesh(geometry: BufferGeometry, facing: Vec3): PreparedMesh {
  const pos = geometry.getAttribute("position");
  const positions = pos.array as Float32Array;
  let index = geometry.getIndex()?.array as Uint32Array | undefined;
  if (!index) { index = new Uint32Array(pos.count); for (let i = 0; i < index.length; i++) index[i] = i; }
  const inward = windingIsInward(positions, index, facing);
  const nrm = new Float32Array(pos.count * 3);
  for (let t = 0; t < index.length; t += 3) {
    const a = index[t] * 3, b = index[t + 1] * 3, c = index[t + 2] * 3;
    const ux = positions[b] - positions[a], uy = positions[b + 1] - positions[a + 1], uz = positions[b + 2] - positions[a + 2];
    const vx = positions[c] - positions[a], vy = positions[c + 1] - positions[a + 1], vz = positions[c + 2] - positions[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const i of [a, b, c]) { nrm[i] += nx; nrm[i + 1] += ny; nrm[i + 2] += nz; }
  }
  const s = inward ? -1 : 1;
  for (let i = 0; i < pos.count; i++) {
    const l = Math.hypot(nrm[3 * i], nrm[3 * i + 1], nrm[3 * i + 2]) || 1;
    nrm[3 * i] = (s * nrm[3 * i]) / l; nrm[3 * i + 1] = (s * nrm[3 * i + 1]) / l; nrm[3 * i + 2] = (s * nrm[3 * i + 2]) / l;
  }
  return { bvh: new MeshBVH(geometry), positions, normals: nrm, count: pos.count };
}

const _ray = new Ray();
const _o = new Vector3();
const _d = new Vector3();

/** ¿Está tapado el camino desde `o` en la dirección `r`? */
function blocked(bvh: MeshBVH, ox: number, oy: number, oz: number, r: Vec3): boolean {
  _o.set(ox, oy, oz);
  _d.set(r[0], r[1], r[2]);
  _ray.origin.copy(_o);
  _ray.direction.copy(_d);
  return bvh.raycastFirst(_ray, DoubleSide) !== null;
}

/** Profundidad (mm) de la zona retentiva del vértice `i`, o 0 si el camino está libre. */
export function vertexDepth(m: PreparedMesh, i: number, r: Vec3, cap: number): number {
  const p = m.positions, n = m.normals;
  const px = p[3 * i], py = p[3 * i + 1], pz = p[3 * i + 2];
  const nx = n[3 * i], ny = n[3 * i + 1], nz = n[3 * i + 2];
  const E = 0.03;
  if (!blocked(m.bvh, px + nx * E + r[0] * E, py + ny * E + r[1] * E, pz + nz * E + r[2] * E, r)) return 0;
  // componente horizontal (perpendicular a r) de la normal: hacia allá se corre
  const nr = nx * r[0] + ny * r[1] + nz * r[2];
  let hx = nx - nr * r[0], hy = ny - nr * r[1], hz = nz - nr * r[2];
  const hl = Math.hypot(hx, hy, hz);
  if (hl < 1e-3) return cap; // la normal apunta justo contra la remoción: no hay hacia dónde correrse
  hx /= hl; hy /= hl; hz /= hl;
  const free = (s: number): boolean => !blocked(m.bvh, px + hx * s + r[0] * E, py + hy * s + r[1] * E, pz + hz * s + r[2] * E, r);
  if (!free(cap)) return cap;
  let lo = 0, hi = cap;
  for (let k = 0; k < 7; k++) { const mid = (lo + hi) / 2; if (free(mid)) hi = mid; else lo = mid; }
  return hi;
}

/** Mapa de profundidades para una dirección de remoción `dir` (unitaria o no). Cede el turno a la interfaz cada tanto. */
export async function undercutMap(m: PreparedMesh, dir: Vec3, opts: UndercutOptions = {}): Promise<UndercutResult> {
  const r = norm(dir);
  const cap = opts.cap ?? UNDERCUT_CAP;
  const depth = new Float32Array(m.count);
  let top = -Infinity;
  if (opts.zoneMm !== undefined) {
    const h = new Float32Array(m.count);
    for (let i = 0; i < m.count; i++) h[i] = m.positions[3 * i] * r[0] + m.positions[3 * i + 1] * r[1] + m.positions[3 * i + 2] * r[2];
    const sorted = Float32Array.from(h).sort();
    top = sorted[Math.min(m.count - 1, Math.floor(m.count * 0.995))];
    // se evalúan los de la zona alta
    const every = opts.yieldEvery ?? 20000;
    let done = 0, ev = 0, ret = 0, mx = 0, sum = 0;
    for (let i = 0; i < m.count; i++) {
      if (h[i] < top - opts.zoneMm) continue;
      if (opts.mask && !opts.mask[i]) continue;
      const d = vertexDepth(m, i, r, cap);
      ev++;
      if (d >= UNDERCUT_MIN) { depth[i] = d; ret++; sum += d; if (d > mx) mx = d; }
      if (++done % every === 0) { opts.onProgress?.(i / m.count); await new Promise((res) => setTimeout(res, 0)); }
    }
    return { depth, evaluated: ev, retentive: ret, maxDepth: mx, meanDepth: ret ? sum / ret : 0, dir: r };
  }
  const every = opts.yieldEvery ?? 20000;
  let done = 0, ev = 0, ret = 0, mx = 0, sum = 0;
  for (let i = 0; i < m.count; i++) {
    if (opts.mask && !opts.mask[i]) continue;
    const d = vertexDepth(m, i, r, cap);
    ev++;
    if (d >= UNDERCUT_MIN) { depth[i] = d; ret++; sum += d; if (d > mx) mx = d; }
    if (++done % every === 0) { opts.onProgress?.(i / m.count); await new Promise((res) => setTimeout(res, 0)); }
  }
  return { depth, evaluated: ev, retentive: ret, maxDepth: mx, meanDepth: ret ? sum / ret : 0, dir: r };
}

/** Color por vértice: gris = libre; amarillo→rojo según la profundidad (rojo a partir de `cap` mm). */
export function undercutColors(depth: Float32Array, cap = UNDERCUT_CAP, base: [number, number, number] = [0.78, 0.78, 0.8]): Float32Array {
  const out = new Float32Array(depth.length * 3);
  for (let i = 0; i < depth.length; i++) {
    const d = depth[i];
    let c: [number, number, number] = base;
    if (d >= UNDERCUT_MIN) {
      const t = Math.min(1, d / cap);
      c = t < 0.5 ? [1, 0.85 - 0.3 * t * 2 * 0.6 * 1, 0.1] : [1, 0.55 * (1 - (t - 0.5) * 2) + 0.05, 0.1];
    }
    out[3 * i] = c[0]; out[3 * i + 1] = c[1]; out[3 * i + 2] = c[2];
  }
  return out;
}

export interface InsertionCandidate { dir: Vec3; tiltDeg: number; blockedFraction: number }

/**
 * Busca la dirección de remoción con menos zonas retentivas en un cono alrededor de `dir` (eje oclusal por defecto).
 * Evalúa una muestra de vértices (rápido) con el criterio «tapado o no» (sin medir profundidad).
 */
export function bestInsertion(m: PreparedMesh, dir: Vec3, opts: { coneDeg?: number; stepDeg?: number; samples?: number; zoneMm?: number; mask?: Uint8Array | null } = {}): { best: InsertionCandidate; straight: InsertionCandidate; all: InsertionCandidate[] } {
  const axis = norm(dir);
  const cone = opts.coneDeg ?? 20, step = opts.stepDeg ?? 5;
  // base ortonormal (u, v) perpendicular al eje
  const helper: Vec3 = Math.abs(axis[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const u = norm([axis[1] * helper[2] - axis[2] * helper[1], axis[2] * helper[0] - axis[0] * helper[2], axis[0] * helper[1] - axis[1] * helper[0]]);
  const v: Vec3 = [axis[1] * u[2] - axis[2] * u[1], axis[2] * u[0] - axis[0] * u[2], axis[0] * u[1] - axis[1] * u[0]];
  // muestra de vértices de la zona alta
  const h = new Float32Array(m.count);
  for (let i = 0; i < m.count; i++) h[i] = m.positions[3 * i] * axis[0] + m.positions[3 * i + 1] * axis[1] + m.positions[3 * i + 2] * axis[2];
  const sorted = Float32Array.from(h).sort();
  const top = sorted[Math.min(m.count - 1, Math.floor(m.count * 0.995))];
  const zone = opts.zoneMm ?? 14;
  const cand: number[] = [];
  for (let i = 0; i < m.count; i++) if (h[i] >= top - zone && (!opts.mask || opts.mask[i])) cand.push(i);
  const want = Math.min(opts.samples ?? 2500, cand.length);
  const sample: number[] = [];
  for (let k = 0; k < want; k++) sample.push(cand[Math.floor((k * cand.length) / want)]);
  const all: InsertionCandidate[] = [];
  const E = 0.03;
  for (let a = -cone; a <= cone + 1e-9; a += step)
    for (let b = -cone; b <= cone + 1e-9; b += step) {
      const tilt = Math.hypot(a, b);
      if (tilt > cone + 1e-9) continue;
      const ta = Math.tan((a * Math.PI) / 180), tb = Math.tan((b * Math.PI) / 180);
      const d = norm([axis[0] + u[0] * ta + v[0] * tb, axis[1] + u[1] * ta + v[1] * tb, axis[2] + u[2] * ta + v[2] * tb]);
      let nb = 0;
      for (const i of sample) {
        const nx = m.normals[3 * i], ny = m.normals[3 * i + 1], nz = m.normals[3 * i + 2];
        if (blocked(m.bvh, m.positions[3 * i] + nx * E + d[0] * E, m.positions[3 * i + 1] + ny * E + d[1] * E, m.positions[3 * i + 2] + nz * E + d[2] * E, d)) nb++;
      }
      all.push({ dir: d, tiltDeg: tilt, blockedFraction: sample.length ? nb / sample.length : 0 });
    }
  const straight = all.find((c) => c.tiltDeg < 1e-9)!;
  // a igualdad (casi), gana la menos inclinada
  const best = all.reduce((b, c) => (c.blockedFraction < b.blockedFraction - 0.002 || (Math.abs(c.blockedFraction - b.blockedFraction) <= 0.002 && c.tiltDeg < b.tiltDeg) ? c : b), straight);
  return { best, straight, all };
}
