// Lógica del setup de alineadores (pura, sin DOM ni three): movimientos de cada diente,
// ejes propios del diente, historial para deshacer, etapas e IPR.
//
// Convención de los ejes de cada diente (los de la clínica, no los del escáner):
//   m  mesial   → hacia la línea media
//   b  vestibular (bucal) → hacia afuera de la arcada
//   v  oclusal  → hacia la arcada contraria (extrusión = mover en este sentido)
//
// Movimientos (positivo / negativo):
//   mesial      mm  mesial / distal
//   buccal      mm  vestibular / lingual
//   extrusion   mm  extrusión / intrusión
//   rotation    °   el lado mesial gira hacia vestibular / hacia lingual (eje largo)
//   angulation  °   la corona se inclina hacia mesial / hacia distal
//   torque      °   la corona se inclina hacia vestibular / hacia lingual
//
// Las rotaciones se hacen alrededor del centro de la corona (el centroide del diente).

import { Vec3, add, cross, dot, normalize, scale, sub } from "./vec";

export interface ToothMove {
  mesial: number;
  buccal: number;
  extrusion: number;
  rotation: number;
  angulation: number;
  torque: number;
}

export type MoveKey = keyof ToothMove;

export const MOVE_KEYS: readonly MoveKey[] = ["mesial", "buccal", "extrusion", "rotation", "angulation", "torque"];

export const ZERO_MOVE: Readonly<ToothMove> = Object.freeze({
  mesial: 0,
  buccal: 0,
  extrusion: 0,
  rotation: 0,
  angulation: 0,
  torque: 0,
});

/** Rango permitido y unidad de cada movimiento (para los controles de la interfaz). */
export const MOVE_INFO: Record<MoveKey, { label: string; plus: string; minus: string; unit: "mm" | "°"; min: number; max: number; step: number }> = {
  mesial: { label: "Mesial / distal", plus: "mesial", minus: "distal", unit: "mm", min: -6, max: 6, step: 0.05 },
  buccal: { label: "Vestibular / lingual", plus: "vestibular", minus: "lingual", unit: "mm", min: -6, max: 6, step: 0.05 },
  extrusion: { label: "Extrusión / intrusión", plus: "extrusión", minus: "intrusión", unit: "mm", min: -4, max: 4, step: 0.05 },
  rotation: { label: "Rotación", plus: "mesial a vestibular", minus: "mesial a lingual", unit: "°", min: -60, max: 60, step: 0.5 },
  angulation: { label: "Angulación", plus: "corona a mesial", minus: "corona a distal", unit: "°", min: -30, max: 30, step: 0.5 },
  torque: { label: "Torque", plus: "corona a vestibular", minus: "corona a lingual", unit: "°", min: -30, max: 30, step: 0.5 },
};

export const cloneMove = (m: ToothMove): ToothMove => ({ ...m });
export const isZeroMove = (m: ToothMove, eps = 1e-6): boolean => MOVE_KEYS.every((k) => Math.abs(m[k]) < eps);

export function lerpMove(a: ToothMove, b: ToothMove, f: number): ToothMove {
  const out = { ...ZERO_MOVE } as ToothMove;
  for (const k of MOVE_KEYS) out[k] = a[k] + (b[k] - a[k]) * f;
  return out;
}

// ---------------------------------------------------------------------------
// Ejes de cada diente
// ---------------------------------------------------------------------------

export interface ToothFrame {
  /** Centro de la corona: punto alrededor del cual rota el diente. */
  pivot: Vec3;
  m: Vec3;
  b: Vec3;
  v: Vec3;
}

/**
 * Ejes de cada diente a partir de la posición de los centroides.
 * @param teeth     dientes presentes, EN EL ORDEN en que recorren la arcada
 * @param occlusal  dirección que va de la arcada hacia la contraria
 */
export function computeFrames(teeth: { fdi: number; centroid: Vec3 }[], occlusal: Vec3): Map<number, ToothFrame> {
  const frames = new Map<number, ToothFrame>();
  if (teeth.length === 0) return frames;
  const v = normalize(occlusal);
  const flat = (p: Vec3): Vec3 => sub(p, scale(v, dot(p, v)));
  const center = scale(
    teeth.map((t) => flat(t.centroid)).reduce((a, b) => add(a, b), [0, 0, 0] as Vec3),
    1 / teeth.length,
  );
  teeth.forEach((t, i) => {
    const prev = teeth[Math.max(0, i - 1)].centroid;
    const next = teeth[Math.min(teeth.length - 1, i + 1)].centroid;
    let tan = flat(sub(next, prev));
    if (Math.hypot(...tan) < 1e-9) tan = flat(cross(v, [0, 0, 1])); // un solo diente: tangente arbitraria
    if (Math.hypot(...tan) < 1e-9) tan = [1, 0, 0];
    tan = normalize(tan);
    // Vestibular: perpendicular a la tangente, alejándose del centro de la arcada.
    let b = normalize(cross(v, tan));
    if (dot(b, sub(flat(t.centroid), center)) < 0) b = scale(b, -1);
    // Mesial: hacia la línea media. En los cuadrantes 1 y 4 (derecha del paciente) el orden de la
    // arcada avanza hacia la línea media; en los 2 y 3, se aleja de ella.
    const quadrant = Math.floor(t.fdi / 10);
    const m = quadrant === 1 || quadrant === 4 ? tan : scale(tan, -1);
    frames.set(t.fdi, { pivot: t.centroid, m, b, v });
  });
  return frames;
}

// ---------------------------------------------------------------------------
// Transformación rígida
// ---------------------------------------------------------------------------

/** p' = pivot + t + R · (p − pivot), con R en filas (3×3). */
export interface RigidTransform {
  r: number[];
  t: Vec3;
  pivot: Vec3;
}

const sign = (x: number): number => (x < 0 ? -1 : 1);

/** Matriz de rotación (filas) de un ángulo alrededor de un eje unitario (Rodrigues). */
export function axisAngle(axis: Vec3, rad: number): number[] {
  const [x, y, z] = axis;
  const c = Math.cos(rad), s = Math.sin(rad), k = 1 - c;
  return [
    c + x * x * k, x * y * k - z * s, x * z * k + y * s,
    y * x * k + z * s, c + y * y * k, y * z * k - x * s,
    z * x * k - y * s, z * y * k + x * s, c + z * z * k,
  ];
}

export function mulMat3(a: number[], b: number[]): number[] {
  const o = new Array<number>(9).fill(0);
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) o[3 * i + j] += a[3 * i + k] * b[3 * k + j];
  return o;
}

const mulVec3 = (r: number[], p: Vec3): Vec3 => [
  r[0] * p[0] + r[1] * p[1] + r[2] * p[2],
  r[3] * p[0] + r[4] * p[1] + r[5] * p[2],
  r[6] * p[0] + r[7] * p[1] + r[8] * p[2],
];

const RAD = Math.PI / 180;

/**
 * Signo de cada giro: el que hace que el movimiento tenga el sentido clínico descrito arriba
 * (positivo = el que dice la tabla). El ángulo que se aplica es `parámetro · signo` alrededor del eje.
 */
export function rotationSigns(frame: ToothFrame): { rotation: number; angulation: number; torque: number } {
  const { m, b, v } = frame;
  return {
    rotation: sign(dot(cross(v, m), b)), // mesial hacia vestibular
    angulation: sign(dot(cross(b, v), m)), // corona hacia mesial
    torque: sign(dot(cross(m, v), b)), // corona hacia vestibular
  };
}

export function moveTransform(frame: ToothFrame, mv: ToothMove): RigidTransform {
  const { m, b, v } = frame;
  const { rotation: sRot, angulation: sAng, torque: sTor } = rotationSigns(frame);
  const rTor = axisAngle(m, mv.torque * RAD * sTor);
  const rAng = axisAngle(b, mv.angulation * RAD * sAng);
  const rRot = axisAngle(v, mv.rotation * RAD * sRot);
  const r = mulMat3(rRot, mulMat3(rAng, rTor));
  const t = add(add(scale(m, mv.mesial), scale(b, mv.buccal)), scale(v, mv.extrusion));
  return { r, t, pivot: frame.pivot };
}

export function applyTransform(tr: RigidTransform, p: Vec3): Vec3 {
  return add(add(tr.pivot, tr.t), mulVec3(tr.r, sub(p, tr.pivot)));
}

/** Matriz 4×4 en orden de columnas (el que usa three.js): M = T(pivot + t) · R · T(−pivot). */
export function toMatrix4(tr: RigidTransform): number[] {
  const { r, t, pivot } = tr;
  const rp = mulVec3(r, pivot);
  const tx = pivot[0] + t[0] - rp[0], ty = pivot[1] + t[1] - rp[1], tz = pivot[2] + t[2] - rp[2];
  return [r[0], r[3], r[6], 0, r[1], r[4], r[7], 0, r[2], r[5], r[8], 0, tx, ty, tz, 1];
}

export const IDENTITY_MATRIX4: readonly number[] = Object.freeze([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

// ---------------------------------------------------------------------------
// Historial (deshacer / rehacer)
// ---------------------------------------------------------------------------

export class History<T> {
  private past: T[] = [];
  private future: T[] = [];

  constructor(
    private current: T,
    private readonly clone: (x: T) => T,
    private readonly limit = 200,
  ) {
    this.current = clone(current);
  }

  get canUndo(): boolean {
    return this.past.length > 0;
  }
  get canRedo(): boolean {
    return this.future.length > 0;
  }

  /** Registra un nuevo estado (borra lo que se podía rehacer). */
  commit(next: T): void {
    this.past.push(this.clone(this.current));
    if (this.past.length > this.limit) this.past.shift();
    this.current = this.clone(next);
    this.future = [];
  }

  undo(): T | null {
    const prev = this.past.pop();
    if (prev === undefined) return null;
    this.future.push(this.clone(this.current));
    this.current = prev;
    return this.clone(prev);
  }

  redo(): T | null {
    const next = this.future.pop();
    if (next === undefined) return null;
    this.past.push(this.clone(this.current));
    this.current = next;
    return this.clone(next);
  }
}

export type MoveSet = Record<number, ToothMove>;

export function cloneMoveSet(s: MoveSet): MoveSet {
  const out: MoveSet = {};
  for (const k of Object.keys(s)) out[Number(k)] = cloneMove(s[Number(k)]);
  return out;
}

// ---------------------------------------------------------------------------
// Etapas (alineadores)
// ---------------------------------------------------------------------------

/** Máximo que se mueve un diente por alineador (valores orientativos habituales). */
export interface StageLimits {
  mesial: number;
  buccal: number;
  extrusion: number;
  rotation: number;
  angulation: number;
  torque: number;
}

export const DEFAULT_STAGE_LIMITS: Readonly<StageLimits> = Object.freeze({
  mesial: 0.25,
  buccal: 0.25,
  extrusion: 0.2,
  rotation: 2,
  angulation: 2,
  torque: 2,
});

/** Cantidad de alineadores necesaria para un movimiento (0 si no hay movimiento). */
export function stagesFor(move: ToothMove, limits: StageLimits = DEFAULT_STAGE_LIMITS): number {
  let n = 0;
  for (const k of MOVE_KEYS) n = Math.max(n, Math.ceil(Math.abs(move[k]) / limits[k] - 1e-9));
  return n;
}

/** Cantidad de alineadores para todo el caso (mínimo 1 si hay algún movimiento). */
export function stageCountFor(moves: MoveSet, limits: StageLimits = DEFAULT_STAGE_LIMITS): number {
  let n = 0;
  for (const k of Object.keys(moves)) n = Math.max(n, stagesFor(moves[Number(k)], limits));
  return n;
}

/** Posición de un diente en la etapa `stage` de `total` (0 = inicial, total = final). Avance lineal. */
export function moveAtStage(final: ToothMove, stage: number, total: number): ToothMove {
  if (total <= 0) return cloneMove(final);
  return lerpMove(ZERO_MOVE as ToothMove, final, Math.min(1, Math.max(0, stage / total)));
}

// ---------------------------------------------------------------------------
// Contactos entre vecinos e IPR
// ---------------------------------------------------------------------------

/** Pares de dientes vecinos: consecutivos en el orden completo de la arcada y ambos presentes. */
export function adjacentPairs(fullOrder: readonly number[], present: readonly number[]): [number, number][] {
  const has = new Set(present);
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < fullOrder.length; i++) {
    if (has.has(fullOrder[i]) && has.has(fullOrder[i + 1])) out.push([fullOrder[i], fullOrder[i + 1]]);
  }
  return out;
}

/** Solapamiento menor que esto (mm) no se considera colisión ni requiere IPR. */
export const OVERLAP_TOLERANCE = 0.05;

/** Máximo de IPR total por contacto (mm), repartido en partes iguales entre los dos dientes. */
export const DEFAULT_IPR_MAX = 0.5;

export interface IprContact {
  a: number;
  b: number;
  /** Solapamiento de los dientes en la posición final (mm). */
  overlap: number;
  /** Desgaste total recomendado en el contacto (mm). */
  total: number;
  /** Desgaste por cada cara (mm). */
  perSurface: number;
  /** true si el solapamiento supera lo que el IPR permite. */
  exceeds: boolean;
  /** Primera etapa en que el solapamiento supera la tolerancia (el IPR hay que hacerlo antes). */
  neededBy: number;
}

export function iprPlan(
  overlaps: { a: number; b: number; overlap: number; firstStage: number }[],
  max = DEFAULT_IPR_MAX,
): IprContact[] {
  return overlaps
    .filter((o) => o.overlap > OVERLAP_TOLERANCE)
    .map((o) => {
      const total = Math.round(Math.min(o.overlap, max) * 20) / 20; // al múltiplo de 0,05 mm
      return {
        a: o.a,
        b: o.b,
        overlap: o.overlap,
        total,
        perSurface: total / 2,
        exceeds: o.overlap > max + 1e-9,
        neededBy: o.firstStage,
      };
    });
}

/**
 * Primera etapa (0..total) en que la función `overlapAt` supera la tolerancia, o -1 si nunca.
 * Se asume que el solapamiento crece con las etapas (el movimiento es lineal), así que se busca
 * por bisección y se evalúan pocas etapas.
 */
export function firstOverlapStage(overlapAt: (stage: number) => number, total: number, tol = OVERLAP_TOLERANCE): number {
  if (total <= 0 || overlapAt(total) <= tol) return -1;
  let lo = 0, hi = total;
  if (overlapAt(0) > tol) return 0;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (overlapAt(mid) > tol) hi = mid;
    else lo = mid;
  }
  return hi;
}
