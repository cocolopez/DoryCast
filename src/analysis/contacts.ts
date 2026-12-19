// Mapa de contactos entre dos arcadas.
//
// Para cada vértice de una arcada se mide la distancia con signo a la superficie de la contraria
// (BVH, con tope de búsqueda): positiva = separados, negativa = la superficie entró en la otra
// (interferencia). El signo sale de la normal de la cara más cercana, con el sentido de los triángulos
// corregido por arcada (`windingIsInward`). Es una estimación sobre los vértices del escaneo: la precisión
// depende de su densidad (~0,1–0,2 mm en escaneos intraorales normales).

import { BufferGeometry, Matrix4, Vector3 } from "three";
import { MeshBVH } from "three-mesh-bvh";
import { windingIsInward } from "./splitTeeth";
import type { Vec3 } from "./vec";

/** Distancia máxima (mm) que se mide; más lejos se considera "sin contacto". */
export const CONTACT_CAP = 2.5;

/** Profundidad (mm) de la zona oclusal que se mide: corona completa más un poco de encía. */
export const OCCLUSAL_DEPTH = 14;

export interface ContactArch {
  geometry: BufferGeometry;
  bvh: MeshBVH;
  positions: ArrayLike<number>;
  index: ArrayLike<number>;
  /** Vértices que pueden tocar a la contraria: los de la zona oclusal (hasta `OCCLUSAL_DEPTH` mm bajo lo más alto). */
  candidates: Uint32Array;
  /** true si los triángulos tienen la normal hacia adentro (hay que invertirla). */
  inward: boolean;
}

/** `facing`: hacia dónde mira la superficie de masticación (hacia arriba en la inferior, hacia abajo en la superior). */
export function makeContactArch(geometry: BufferGeometry, facing: Vec3): ContactArch {
  const pos = geometry.getAttribute("position");
  const positions = pos.array as ArrayLike<number>;
  let index = geometry.getIndex()?.array as ArrayLike<number> | undefined;
  if (!index) {
    const flat = new Uint32Array(pos.count);
    for (let i = 0; i < flat.length; i++) flat[i] = i;
    index = flat;
  }
  const inward = windingIsInward(positions as Float32Array, index as Uint32Array, facing);
  // Candidatos: se usa el percentil 99,5 de la altura (hacia `facing`) como "lo más alto" para ignorar puntitos sueltos.
  const n = pos.count;
  const f = normalizeVec(facing);
  const h = new Float32Array(n);
  for (let i = 0; i < n; i++) h[i] = positions[3 * i] * f[0] + positions[3 * i + 1] * f[1] + positions[3 * i + 2] * f[2];
  const sorted = Float32Array.from(h).sort();
  const top = sorted[Math.min(n - 1, Math.floor(n * 0.995))];
  const cand: number[] = [];
  for (let i = 0; i < n; i++) if (h[i] > top - OCCLUSAL_DEPTH) cand.push(i);
  return { geometry, bvh: new MeshBVH(geometry), positions, index, inward, candidates: Uint32Array.from(cand) };
}

function normalizeVec(v: Vec3): Vec3 {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

const _p = new Vector3();
const _t = { point: new Vector3(), distance: 0, faceIndex: 0 };

/**
 * Distancia con signo de los vértices de `a` (movida por `ma`) a la superficie de `b` (movida por `mb`).
 * Devuelve Infinity donde no hay superficie a menos de `cap`. `stride` > 1 usa solo parte de los vértices
 * (más rápido, para búsquedas); los demás quedan en Infinity. Solo se miden los vértices candidatos (zona oclusal).
 */
export function signedDistances(a: ContactArch, ma: Matrix4, b: ContactArch, mb: Matrix4, cap = CONTACT_CAP, stride = 1): Float32Array {
  const n = a.positions.length / 3;
  const out = new Float32Array(n).fill(Infinity);
  const toB = new Matrix4().copy(mb).invert().multiply(ma);
  const bp = b.positions, bi = b.index;
  const cand = a.candidates;
  for (let k = 0; k < cand.length; k += stride) {
    const i = cand[k];
    _p.set(a.positions[3 * i], a.positions[3 * i + 1], a.positions[3 * i + 2]).applyMatrix4(toB);
    const hit = b.bvh.closestPointToPoint(_p, _t as never, 0, cap);
    if (!hit || hit.distance > cap) continue;
    const f = hit.faceIndex;
    const i0 = 3 * bi[3 * f], i1 = 3 * bi[3 * f + 1], i2 = 3 * bi[3 * f + 2];
    const ux = bp[i1] - bp[i0], uy = bp[i1 + 1] - bp[i0 + 1], uz = bp[i1 + 2] - bp[i0 + 2];
    const vx = bp[i2] - bp[i0], vy = bp[i2 + 1] - bp[i0 + 1], vz = bp[i2 + 2] - bp[i0 + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    if (b.inward) { nx = -nx; ny = -ny; nz = -nz; }
    const side = (_p.x - hit.point.x) * nx + (_p.y - hit.point.y) * ny + (_p.z - hit.point.z) * nz;
    out[i] = side < 0 ? -hit.distance : hit.distance;
  }
  return out;
}

/** Menor distancia con signo de la arcada `a` a la `b` (CONTACT_CAP si no hay nada cerca). */
export function minDistance(a: ContactArch, ma: Matrix4, b: ContactArch, mb: Matrix4, stride = 1): number {
  const d = signedDistances(a, ma, b, mb, CONTACT_CAP, stride);
  let m = CONTACT_CAP;
  for (let i = 0; i < d.length; i++) if (d[i] < m) m = d[i];
  return m;
}

/**
 * Cierra la mandíbula hasta el primer contacto: devuelve la menor apertura (grados, entre 0 y `opening`)
 * a la que el modelo inferior todavía no entra en el superior. `poseAt(apertura)` da la matriz del inferior.
 * Si ya hay interferencia en `opening`, devuelve `opening`; si ni cerrado del todo hay contacto, devuelve 0.
 */
export function closeToContact(
  upper: ContactArch,
  lower: ContactArch,
  poseAt: (openingDeg: number) => Matrix4,
  opening: number,
  tolerance = 0.02,
  iterations = 12,
): { opening: number; distance: number; reached: boolean } {
  const I = new Matrix4();
  const stride = Math.max(1, Math.floor(lower.candidates.length / 40000));
  const f = (deg: number): number => minDistance(lower, poseAt(deg), upper, I, stride);
  const fTop = f(opening);
  if (fTop <= tolerance) return { opening, distance: fTop, reached: true };
  const f0 = f(0);
  if (f0 > tolerance) return { opening: 0, distance: f0, reached: false };
  let lo = 0, hi = opening;
  for (let k = 0; k < iterations; k++) {
    const mid = (lo + hi) / 2;
    if (f(mid) > tolerance) hi = mid;
    else lo = mid;
  }
  return { opening: hi, distance: f(hi), reached: true };
}

// ---------- colores ----------

export interface Band {
  /** Hasta esta distancia (mm, exclusiva). */
  below: number;
  color: [number, number, number];
  label: string;
}

/** Escala del mapa: interferencia, contacto, cerca, … , lejos. */
export const BANDS: Band[] = [
  { below: 0, color: [0.55, 0.1, 0.75], label: "Interferencia (< 0)" },
  { below: 0.1, color: [0.9, 0.12, 0.12], label: "Contacto (0–0,1 mm)" },
  { below: 0.3, color: [0.98, 0.5, 0.1], label: "0,1–0,3 mm" },
  { below: 0.6, color: [0.99, 0.85, 0.15], label: "0,3–0,6 mm" },
  { below: 1.0, color: [0.4, 0.78, 0.3], label: "0,6–1 mm" },
  { below: 1.5, color: [0.2, 0.75, 0.8], label: "1–1,5 mm" },
  { below: CONTACT_CAP + 1e-6, color: [0.35, 0.5, 0.95], label: "1,5–2,5 mm" },
];

export function bandOf(d: number): number {
  for (let i = 0; i < BANDS.length; i++) if (d < BANDS[i].below) return i;
  return -1;
}

/** Colores por vértice (RGB lineal) del mapa; sin contraparte cercana queda `base`. */
export function contactColors(dist: Float32Array, base: [number, number, number] = [0.86, 0.86, 0.84]): Float32Array {
  const out = new Float32Array(dist.length * 3);
  for (let i = 0; i < dist.length; i++) {
    const b = bandOf(dist[i]);
    const c = b < 0 ? base : BANDS[b].color;
    out[3 * i] = c[0]; out[3 * i + 1] = c[1]; out[3 * i + 2] = c[2];
  }
  return out;
}

// ---------- resumen por diente ----------

export interface ContactSummary {
  /** FDI del diente (0 = sin segmentar / encía). */
  fdi: number;
  /** Área (mm²) con distancia menor a 0,1 mm (contacto) sin contar interferencia. */
  contactArea: number;
  /** Área (mm²) entre 0,1 y 0,3 mm. */
  nearArea: number;
  /** Área (mm²) en interferencia y su mayor profundidad (mm). */
  overlapArea: number;
  maxOverlap: number;
  /** Menor distancia con signo (mm). */
  minDistance: number;
}

/** Suma áreas de triángulos según la distancia media de sus vértices, agrupadas por etiqueta (diente) del primer vértice. */
export function summarize(positions: ArrayLike<number>, index: ArrayLike<number>, dist: Float32Array, labels: Int16Array | null): ContactSummary[] {
  const map = new Map<number, ContactSummary>();
  const get = (fdi: number): ContactSummary => {
    let s = map.get(fdi);
    if (!s) map.set(fdi, (s = { fdi, contactArea: 0, nearArea: 0, overlapArea: 0, maxOverlap: 0, minDistance: Infinity }));
    return s;
  };
  for (let t = 0; t < index.length; t += 3) {
    const a = index[t], b = index[t + 1], c = index[t + 2];
    const d = [dist[a], dist[b], dist[c]];
    const lab = labels ? labels[a] : 0;
    const m = Math.min(...d);
    if (!(m < 0.3)) {
      if (m < CONTACT_CAP) { const s = get(lab); s.minDistance = Math.min(s.minDistance, m); }
      continue;
    }
    const mean = d.every(Number.isFinite) ? (d[0] + d[1] + d[2]) / 3 : m;
    const ux = positions[3 * b] - positions[3 * a], uy = positions[3 * b + 1] - positions[3 * a + 1], uz = positions[3 * b + 2] - positions[3 * a + 2];
    const vx = positions[3 * c] - positions[3 * a], vy = positions[3 * c + 1] - positions[3 * a + 1], vz = positions[3 * c + 2] - positions[3 * a + 2];
    const area = 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
    const s = get(lab);
    s.minDistance = Math.min(s.minDistance, m);
    if (mean < 0) { s.overlapArea += area; s.maxOverlap = Math.max(s.maxOverlap, -m); }
    else if (mean < 0.1) s.contactArea += area;
    else s.nearArea += area;
  }
  return [...map.values()].sort((x, y) => x.fdi - y.fdi);
}
