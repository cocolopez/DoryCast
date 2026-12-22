// Seguimiento: superposición de dos escaneos de la misma arcada (fechas distintas) y movimiento por diente.
//
// Todo es geometría pura (sin DOM). Convenciones:
//  - "inicial" = escaneo del caso (el que está segmentado); "posterior" = escaneo de otra fecha.
//  - `Mif` lleva puntos del inicial al espacio del posterior (así el ICP usa los puntos del inicial como
//    origen y la malla del posterior como destino). La pose que se muestra en pantalla es su inversa.
//  - Distancias en mm, ángulos en grados.

import { Matrix4, Quaternion, Vector3 } from "three";
import type { MeshBVH } from "three-mesh-bvh";
import { fitRigid, icp, rmsError } from "../cbct/registration";
import type { IcpResult } from "../cbct/registration";
import type { V3 } from "../cbct/volume";
import { computeFrames, rotationSigns } from "./setup";
import type { ToothFrame, ToothMove } from "./setup";
import { add, dot, normalize, scale, sub } from "./vec";
import type { Vec3 } from "./vec";

const DEG = 180 / Math.PI;

// ---------------------------------------------------------------------------
// Alineación
// ---------------------------------------------------------------------------

/** Mínimo de pares para alinear por puntos. */
export const MIN_PAIRS = 3;

/**
 * Alineación por pares de puntos: devuelve Mif (inicial → posterior).
 * `initial[i]` y `follow[i]` son el mismo punto anatómico marcado en cada escaneo.
 */
export function alignByPairs(initial: V3[], follow: V3[]): Matrix4 {
  if (initial.length < MIN_PAIRS || initial.length !== follow.length) throw new Error(`Hacen falta al menos ${MIN_PAIRS} pares de puntos.`);
  return fitRigid(initial, follow);
}

/** Error (mm, RMS) de los pares con la alineación dada. */
export function pairsError(m: Matrix4, initial: V3[], follow: V3[]): number {
  return rmsError(m, initial, follow);
}

/** Toma como mucho `max` puntos repartidos parejo de una lista de vértices (índices) de `positions`. */
export function samplePoints(positions: ArrayLike<number>, indices: ArrayLike<number> | null, max: number): V3[] {
  const n = indices ? indices.length : Math.floor(positions.length / 3);
  const step = Math.max(1, Math.floor(n / max));
  const out: V3[] = [];
  for (let k = 0; k < n; k += step) {
    const i = indices ? indices[k] : k;
    out.push([positions[3 * i], positions[3 * i + 1], positions[3 * i + 2]]);
  }
  return out;
}

export interface AlignResult {
  /** Inicial → posterior. */
  matrix: Matrix4;
  /** Error RMS (mm) de los puntos usados contra la superficie. */
  rms: number;
  /** Fracción de puntos que entraron en el ajuste. */
  used: number;
}

/** Afinado ICP: puntos del inicial (toda la arcada o sólo la zona estable) contra la malla del posterior. */
export function refineAlignment(points: V3[], followBvh: MeshBVH, init: Matrix4, opt: { maxDist?: number; trim?: number; iterations?: number } = {}): AlignResult {
  const r: IcpResult = icp(points, followBvh, init, { maxDist: opt.maxDist ?? 4, trim: opt.trim ?? 0.95, iterations: opt.iterations ?? 60 });
  return { matrix: r.matrix, rms: r.rms, used: r.used };
}

/** Pose para mostrar el posterior encima del inicial: la inversa de Mif. */
export function displayPose(mif: Matrix4): Matrix4 {
  return mif.clone().invert();
}

/**
 * Zona de paladar para alinear sólo con lo que no se mueve (arcada superior): vértices de encía
 * que caen cerca del centro de la arcada, en el plano oclusal. Devuelve los índices de vértice.
 * El paladar queda dentro de la herradura; se descarta el borde (encía marginal), que sí cambia.
 */
export function autoPalate(positions: ArrayLike<number>, labels: ArrayLike<number>, occlusal: Vec3, fraction = 0.6): number[] {
  const up = normalize(occlusal);
  const flat = (x: number, y: number, z: number): Vec3 => {
    const d = x * up[0] + y * up[1] + z * up[2];
    return [x - up[0] * d, y - up[1] * d, z - up[2] * d];
  };
  const n = labels.length;
  let c: Vec3 = [0, 0, 0];
  let cnt = 0;
  for (let i = 0; i < n; i++) {
    if (labels[i] <= 0) continue; // sólo dientes para hallar el centro de la herradura
    c = add(c, flat(positions[3 * i], positions[3 * i + 1], positions[3 * i + 2]));
    cnt++;
  }
  if (cnt === 0) return [];
  c = scale(c, 1 / cnt);
  let rMax = 0;
  for (let i = 0; i < n; i++) {
    if (labels[i] <= 0) continue;
    const q = flat(positions[3 * i], positions[3 * i + 1], positions[3 * i + 2]);
    rMax = Math.max(rMax, Math.hypot(...sub(q, c)));
  }
  const lim = rMax * fraction;
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    if (labels[i] !== 0) continue;
    const q = flat(positions[3 * i], positions[3 * i + 1], positions[3 * i + 2]);
    if (Math.hypot(...sub(q, c)) <= lim) out.push(i);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Movimiento por diente
// ---------------------------------------------------------------------------

/** Pasa una transformación rígida T (en el espacio del inicial) a los 6 movimientos del setup, medidos en los ejes del diente. */
export function decomposeMove(frame: ToothFrame, T: Matrix4): ToothMove {
  const e = T.elements; // columnas
  const R = [e[0], e[4], e[8], e[1], e[5], e[9], e[2], e[6], e[10]]; // filas
  const F = [frame.m, frame.b, frame.v];
  // Rf = Fᵀ R F  (F tiene a m, b, v como columnas)
  const Rf = new Array<number>(9).fill(0);
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++) {
      let s = 0;
      for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) s += F[i][a] * R[3 * a + b] * F[j][b];
      Rf[3 * i + j] = s;
    }
  // Composición R = Rz(rotación) · Ry(angulación) · Rx(torque), en el sistema (m, b, v).
  const alpha = Math.atan2(Rf[3], Rf[0]);
  const beta = -Math.asin(Math.max(-1, Math.min(1, Rf[6])));
  const gamma = Math.atan2(Rf[7], Rf[8]);
  const det = dot(frame.m, [frame.b[1] * frame.v[2] - frame.b[2] * frame.v[1], frame.b[2] * frame.v[0] - frame.b[0] * frame.v[2], frame.b[0] * frame.v[1] - frame.b[1] * frame.v[0]]) < 0 ? -1 : 1;
  const s = rotationSigns(frame);
  const p = new Vector3(...frame.pivot).applyMatrix4(T);
  const d: Vec3 = [p.x - frame.pivot[0], p.y - frame.pivot[1], p.z - frame.pivot[2]];
  return {
    mesial: dot(d, frame.m),
    buccal: dot(d, frame.b),
    extrusion: dot(d, frame.v),
    rotation: (alpha * DEG) / (s.rotation * det),
    angulation: (beta * DEG) / (s.angulation * det),
    torque: (gamma * DEG) / (s.torque * det),
  };
}

export type Quality = "buena" | "regular" | "dudosa";

export interface ToothFollow {
  fdi: number;
  move: ToothMove;
  /** Desplazamiento 3D del centro de la corona (mm). */
  total: number;
  /** Giro total (°) del diente. */
  angle: number;
  rms: number;
  used: number;
  quality: Quality;
}

export interface ToothInput {
  fdi: number;
  centroid: Vec3;
  /** Puntos de la corona (en el espacio del inicial). */
  points: V3[];
}

/** Calidad según qué tan bien apoya el diente en el escaneo posterior. */
export function qualityOf(rms: number, used: number): Quality {
  if (rms <= 0.15 && used >= 0.6) return "buena";
  if (rms <= 0.3 && used >= 0.4) return "regular";
  return "dudosa";
}

/**
 * Movimiento de cada diente entre las dos fechas, sin segmentar el escaneo posterior: se ajusta cada diente inicial
 * contra la superficie del posterior partiendo de la alineación global, y se resta el movimiento global.
 * @param teeth   dientes presentes EN EL ORDEN en que recorren la arcada
 */
export function toothMovements(teeth: ToothInput[], occlusal: Vec3, followBvh: MeshBVH, mif: Matrix4): ToothFollow[] {
  const frames = computeFrames(teeth.map((t) => ({ fdi: t.fdi, centroid: t.centroid })), occlusal);
  const inv = mif.clone().invert();
  const out: ToothFollow[] = [];
  for (const t of teeth) {
    const frame = frames.get(t.fdi)!;
    if (t.points.length < 10) continue;
    // Dos pasadas: una con radio amplio (engancha movimientos de hasta ~4 mm) y otra con radio chico para afinar.
    const coarse = icp(t.points, followBvh, mif, { maxDist: 5, trim: 0.9, iterations: 30 });
    const r = icp(t.points, followBvh, coarse.matrix, { maxDist: 2.5, trim: 0.95, iterations: 60 });
    // Mover del diente en el espacio del inicial: (alineación global)⁻¹ · (ajuste del diente).
    const T = inv.clone().multiply(r.matrix);
    const move = decomposeMove(frame, T);
    const p = new Vector3(...t.centroid);
    const q = p.clone().applyMatrix4(T);
    const q2 = new Quaternion().setFromRotationMatrix(T);
    out.push({
      fdi: t.fdi,
      move,
      total: q.distanceTo(p),
      angle: 2 * Math.acos(Math.min(1, Math.abs(q2.w))) * DEG,
      rms: r.rms,
      used: r.used,
      quality: qualityOf(r.rms, r.used),
    });
  }
  return out;
}


// ---------------------------------------------------------------------------
// Mapa de distancia
// ---------------------------------------------------------------------------

export interface DistanceMap {
  /** Distancia por vértice del inicial al posterior (mm). Con signo: + si el inicial queda por fuera del posterior. */
  values: Float32Array;
  /** Cuántos vértices no tienen superficie del posterior a menos de `reach` (quedan en NaN). */
  outside: number;
}

/** Distancia de cada vértice del inicial a la superficie del posterior (ya alineado). */
export function distanceMap(positions: ArrayLike<number>, followBvh: MeshBVH, mif: Matrix4, opt: { signed?: boolean; reach?: number } = {}): DistanceMap {
  const n = Math.floor(positions.length / 3);
  const reach = opt.reach ?? 6;
  const values = new Float32Array(n);
  const geo = followBvh.geometry;
  const pos = geo.getAttribute("position");
  const idx = geo.index;
  const tgt = { point: new Vector3(), distance: 0, faceIndex: 0 };
  const p = new Vector3(), a = new Vector3(), b = new Vector3(), c = new Vector3(), nrm = new Vector3();
  let outside = 0;
  for (let i = 0; i < n; i++) {
    p.set(positions[3 * i], positions[3 * i + 1], positions[3 * i + 2]).applyMatrix4(mif);
    const h = followBvh.closestPointToPoint(p, tgt as never, 0, reach);
    if (!h) {
      values[i] = NaN;
      outside++;
      continue;
    }
    let d = h.distance;
    if (opt.signed) {
      const f = h.faceIndex;
      const vi = (k: number): number => (idx ? idx.getX(3 * f + k) : 3 * f + k);
      a.fromBufferAttribute(pos, vi(0));
      b.fromBufferAttribute(pos, vi(1));
      c.fromBufferAttribute(pos, vi(2));
      nrm.subVectors(c, b).cross(a.clone().sub(b)).normalize();
      if (p.clone().sub(h.point).dot(nrm) < 0) d = -d;
    }
    values[i] = d;
  }
  return { values, outside };
}

export interface DistanceStats {
  mean: number;
  rms: number;
  max: number;
  /** Porcentaje de vértices a menos de 0,1 mm / 0,25 mm / 0,5 mm. */
  within: { d01: number; d025: number; d05: number };
  count: number;
}

/** Estadísticas de los valores (se ignoran los NaN). Si se da `mask`, sólo cuentan esos vértices. */
export function distanceStats(values: ArrayLike<number>, mask?: ArrayLike<number>): DistanceStats {
  let n = 0, sum = 0, sq = 0, max = 0, c1 = 0, c2 = 0, c3 = 0;
  const len = mask ? mask.length : values.length;
  for (let k = 0; k < len; k++) {
    const v = values[mask ? mask[k] : k];
    if (!Number.isFinite(v)) continue;
    const a = Math.abs(v);
    n++;
    sum += a;
    sq += a * a;
    if (a > max) max = a;
    if (a <= 0.1) c1++;
    if (a <= 0.25) c2++;
    if (a <= 0.5) c3++;
  }
  if (n === 0) return { mean: 0, rms: 0, max: 0, within: { d01: 0, d025: 0, d05: 0 }, count: 0 };
  return { mean: sum / n, rms: Math.sqrt(sq / n), max, within: { d01: (100 * c1) / n, d025: (100 * c2) / n, d05: (100 * c3) / n }, count: n };
}

type RGB = [number, number, number];
const hex = (h: string): RGB => [parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255];
const lerp3 = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** Paleta absoluta: azul (0) → verde → amarillo → rojo (máximo). */
export const ABS_STOPS: readonly string[] = ["#0561FD", "#22C55E", "#FEC605", "#DC2626"];
/** Paleta con signo: azul (−máx) → gris (0) → rojo (+máx). */
export const SIGNED_STOPS: readonly string[] = ["#0561FD", "#D4D4D8", "#DC2626"];
export const NO_DATA_COLOR = "#8A8F98";

/** Color (sRGB 0–1) para un valor de distancia; `max` es el valor que corresponde al extremo de la escala. */
export function rampColor(v: number, max: number, signed: boolean): RGB {
  if (!Number.isFinite(v)) return hex(NO_DATA_COLOR);
  const stops = (signed ? SIGNED_STOPS : ABS_STOPS).map(hex);
  const t = signed ? (Math.max(-max, Math.min(max, v)) / max + 1) / 2 : Math.min(1, Math.abs(v) / max);
  const x = t * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(x));
  return lerp3(stops[i], stops[i + 1], x - i);
}

const toLinear = (c: number): number => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));

/** Colores por vértice (RGB lineal, como espera el visor) para un mapa de distancia. */
export function distanceColors(values: ArrayLike<number>, max: number, signed: boolean): Float32Array {
  const out = new Float32Array(values.length * 3);
  for (let i = 0; i < values.length; i++) {
    const [r, g, b] = rampColor(values[i], max, signed);
    out[3 * i] = toLinear(r);
    out[3 * i + 1] = toLinear(g);
    out[3 * i + 2] = toLinear(b);
  }
  return out;
}

/** CSS de la barra de colores de la leyenda. */
export function legendGradient(signed: boolean): string {
  return `linear-gradient(90deg, ${(signed ? SIGNED_STOPS : ABS_STOPS).join(", ")})`;
}

// ---------------------------------------------------------------------------
// Tabla
// ---------------------------------------------------------------------------

const num = (x: number, d = 2): string => (Math.abs(x) < 0.5 * 10 ** -d ? 0 : x).toFixed(d).replace(".", ",");

export const CSV_HEAD = ["FDI", "Mesial (mm)", "Vestibular (mm)", "Extrusión (mm)", "Total 3D (mm)", "Rotación (°)", "Angulación (°)", "Torque (°)", "Calidad"];

/** Filas de texto de la tabla de movimientos (las mismas para pantalla, CSV e informe). */
export function movementRows(rows: ToothFollow[]): string[][] {
  return rows.map((r) => [
    String(r.fdi), num(r.move.mesial), num(r.move.buccal), num(r.move.extrusion), num(r.total),
    num(r.move.rotation, 1), num(r.move.angulation, 1), num(r.move.torque, 1), r.quality,
  ]);
}

/** CSV con ; como separador y coma decimal (se abre bien en Excel en español). */
export function movementsCsv(rows: ToothFollow[]): string {
  return "\ufeff" + [CSV_HEAD, ...movementRows(rows)].map((r) => r.join(";")).join("\r\n") + "\r\n";
}
