// Forma de arcada y curva de Spee a partir de puntos marcados sobre el modelo.

import { Vec3, dist, pointToLineDistance, add, scale } from "./vec";

export interface ArchFormInput {
  canineR: Vec3;
  canineL: Vec3;
  molarR: Vec3;
  molarL: Vec3;
  /** Punto medio entre los incisivos centrales (borde incisal). */
  incisalMid: Vec3;
}

export type ArchForm = "triangular" | "ovoide" | "cuadrada";

export interface ArchFormResult {
  intercanine: number;
  intermolar: number;
  /** Distancia del punto incisal a la línea que une los molares. */
  depth: number;
  /** Ancho intercanino / ancho intermolar. */
  ratio: number;
  form: ArchForm;
}

/**
 * Umbrales orientativos para clasificar la forma por la relación
 * intercanino/intermolar. Son configurables y deben validarse clínicamente.
 */
export const ARCH_FORM_THRESHOLDS = { triangularMax: 0.58, cuadradaMin: 0.68 };

export function classifyArchForm(ratio: number): ArchForm {
  if (ratio < ARCH_FORM_THRESHOLDS.triangularMax) return "triangular";
  if (ratio > ARCH_FORM_THRESHOLDS.cuadradaMin) return "cuadrada";
  return "ovoide";
}

export function archForm(i: ArchFormInput): ArchFormResult {
  const intercanine = dist(i.canineR, i.canineL);
  const intermolar = dist(i.molarR, i.molarL);
  if (intermolar === 0) throw new Error("Los puntos de los molares coinciden");
  const depth = pointToLineDistance(i.incisalMid, i.molarR, i.molarL);
  const ratio = intercanine / intermolar;
  return { intercanine, intermolar, depth, ratio, form: classifyArchForm(ratio) };
}

/** Punto medio entre dos puntos (útil para el punto incisal central). */
export const midpoint = (a: Vec3, b: Vec3): Vec3 => scale(add(a, b), 0.5);

/**
 * Profundidad de la curva de Spee: máxima distancia de los puntos
 * intermedios (cúspides) a la recta que une el primero (borde incisal) con
 * el último (cúspide distal del último molar). Requiere al menos 3 puntos.
 */
export function speeDepth(points: Vec3[]): number {
  if (points.length < 3) throw new Error("Se necesitan al menos 3 puntos");
  const a = points[0];
  const b = points[points.length - 1];
  let max = 0;
  for (let i = 1; i < points.length - 1; i++) {
    max = Math.max(max, pointToLineDistance(points[i], a, b));
  }
  return max;
}
