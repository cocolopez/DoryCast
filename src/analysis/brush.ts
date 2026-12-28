// Retoque manual de la segmentación: pincel esférico sobre las etiquetas por vértice.
//
// Lógica pura (sin DOM ni three) para poder probarla. Cada vértice tiene una etiqueta:
// número FDI del diente, o 0 para la encía. El pincel reasigna los vértices que caen dentro de
// una esfera; si se pasan las normales, solo los que miran hacia el mismo lado que la superficie
// tocada, para no pintar la cara de enfrente (por ejemplo, el diente vecino del otro lado del contacto).

import type { Vec3 } from "./vec";

export interface PaintOptions {
  /** Normales por vértice (xyz), mismo largo que `positions`. */
  normals?: Float32Array;
  /** Normal de la superficie en el punto tocado. */
  normal?: Vec3;
  /** Producto escalar mínimo entre la normal del vértice y la tocada (por defecto 0,2). */
  minDot?: number;
}

/**
 * Asigna `label` a los vértices dentro de `radius` (mm) de `center`.
 * @returns índices de los vértices cuya etiqueta cambió
 */
export function paintSphere(
  positions: Float32Array,
  labels: Int16Array,
  center: Vec3,
  radius: number,
  label: number,
  opts: PaintOptions = {},
): number[] {
  const changed: number[] = [];
  const r2 = radius * radius;
  const { normals, normal } = opts;
  const useNormals = !!normals && !!normal && normals.length === positions.length;
  const minDot = opts.minDot ?? 0.2;
  const [cx, cy, cz] = center;
  const n = labels.length;
  // Con radios muy chicos puede no caer ningún vértice: se pinta el más cercano (hasta 0.35 mm).
  let near = -1;
  let nearD = Math.max(r2, 0.35 * 0.35);
  for (let v = 0; v < n; v++) {
    const dx = positions[3 * v] - cx;
    if (dx > 0.35 && dx > radius) continue;
    if (dx < -0.35 && dx < -radius) continue;
    const dy = positions[3 * v + 1] - cy;
    if (dy > 0.35 && dy > radius) continue;
    if (dy < -0.35 && dy < -radius) continue;
    const dz = positions[3 * v + 2] - cz;
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 > Math.max(r2, 0.1225)) continue;
    if (useNormals) {
      const d = normals![3 * v] * normal![0] + normals![3 * v + 1] * normal![1] + normals![3 * v + 2] * normal![2];
      if (d < minDot) continue;
    }
    if (d2 > r2) {
      if (d2 < nearD) {
        nearD = d2;
        near = v;
      }
      continue;
    }
    if (labels[v] !== label) {
      labels[v] = label;
      changed.push(v);
    }
  }
  if (near >= 0 && changed.length === 0 && labels[near] !== label) {
    labels[near] = label;
    changed.push(near);
  }
  return changed;
}

/** Historial de etiquetas para deshacer (guarda copias completas, con tope de cantidad). */
export class LabelHistory {
  private stack: Int16Array[] = [];
  constructor(private readonly max = 25) {}

  /** Guarda el estado actual antes de modificarlo. */
  push(labels: Int16Array): void {
    this.stack.push(labels.slice());
    if (this.stack.length > this.max) this.stack.shift();
  }

  /** Último estado guardado (lo quita del historial) o null si no hay nada que deshacer. */
  pop(): Int16Array | null {
    return this.stack.pop() ?? null;
  }

  get size(): number {
    return this.stack.length;
  }

  clear(): void {
    this.stack = [];
  }
}
