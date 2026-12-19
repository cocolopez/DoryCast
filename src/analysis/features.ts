// Ataches y bite ramps: definición, geometría y sugerencias. Pura (sin three.js).
//
// Cada pieza se define en el sistema de coordenadas ORIGINAL del diente (sin mover). En la pantalla va
// como hija de la malla del diente, así que acompaña todos sus movimientos sin recalcular nada.
//
// Ejes locales de la pieza:   z = normal exterior de la superficie del diente
//                             y = "largo" de la pieza (0° = en dirección oclusal, 90° = horizontal)
//                             x = y × z
// Medidas: ancho (x) × alto (y) × espesor (z), en mm.

import { Vec3, cross, dot, normalize, projectOnPlane, scale, add, sub } from "./vec";
import type { ToothMove } from "./setup";

export type FeatureType = "rectangular" | "biselado" | "elipsoidal" | "rampa";

export const FEATURE_LABEL: Record<FeatureType, string> = {
  rectangular: "Rectangular",
  biselado: "Biselado",
  elipsoidal: "Elipsoidal",
  rampa: "Bite ramp",
};

export interface FeatureSize {
  width: number;
  height: number;
  depth: number;
}

export const DEFAULT_SIZE: Record<FeatureType, FeatureSize> = {
  rectangular: { width: 2, height: 3, depth: 1 },
  biselado: { width: 2, height: 3, depth: 1 },
  elipsoidal: { width: 2, height: 3, depth: 1 },
  rampa: { width: 5, height: 4, depth: 3 },
};

export interface FeatureSpec {
  id: number;
  type: FeatureType;
  fdi: number;
  /** Punto sobre la superficie del diente (coordenadas originales). */
  point: Vec3;
  /** Normal exterior en ese punto. */
  normal: Vec3;
  /** Dirección oclusal de la arcada a la que pertenece el diente (para orientar la pieza). */
  occlusal: Vec3;
  /** 0 = largo en dirección oclusal; 90 = horizontal. */
  angle: number;
  size: FeatureSize;
}

export const isRamp = (f: Pick<FeatureSpec, "type">): boolean => f.type === "rampa";

/** Matriz 4×4 (orden de columnas) que lleva la pieza de su sistema local al del diente. */
export function featureMatrix(f: Pick<FeatureSpec, "point" | "normal" | "occlusal" | "angle">): number[] {
  const z = normalize(f.normal);
  let y = projectOnPlane(f.occlusal, z);
  if (Math.hypot(...y) < 1e-6) y = projectOnPlane([1, 0, 0], z);
  if (Math.hypot(...y) < 1e-6) y = projectOnPlane([0, 1, 0], z);
  y = normalize(y);
  const x0 = normalize(cross(y, z));
  const th = (f.angle * Math.PI) / 180;
  // girar y alrededor de z un ángulo th (hacia −x0 para que 90° quede horizontal)
  y = normalize(add(scale(y, Math.cos(th)), scale(x0, -Math.sin(th))));
  const x = normalize(cross(y, z));
  const p = f.point;
  return [x[0], x[1], x[2], 0, y[0], y[1], y[2], 0, z[0], z[1], z[2], 0, p[0], p[1], p[2], 1];
}

export interface PieceGeometry {
  positions: Float32Array;
  index: Uint32Array;
}

/** Polígono (y, z) que se extruye a lo ancho (x). */
function profile(type: FeatureType, h: number, d: number): [number, number][] {
  const a = h / 2;
  switch (type) {
    case "rectangular":
      return [[-a, 0], [a, 0], [a, d], [-a, d]];
    case "biselado": // cara plana hacia gingival, rampa hacia oclusal
      return [[-a, 0], [a, 0], [-a, d]];
    case "rampa": // cara plana (plano de mordida) hacia oclusal
      return [[-a, 0], [a, 0], [a, d]];
    default:
      return [];
  }
}

function orientOutward(positions: number[], index: number[]): void {
  let cx = 0, cy = 0, cz = 0;
  const n = positions.length / 3;
  for (let i = 0; i < n; i++) {
    cx += positions[3 * i];
    cy += positions[3 * i + 1];
    cz += positions[3 * i + 2];
  }
  const c: Vec3 = [cx / n, cy / n, cz / n];
  for (let t = 0; t < index.length; t += 3) {
    const P = [0, 1, 2].map((k) => [positions[3 * index[t + k]], positions[3 * index[t + k] + 1], positions[3 * index[t + k] + 2]] as Vec3);
    const nrm = cross(sub(P[1], P[0]), sub(P[2], P[0]));
    const mid = scale(add(add(P[0], P[1]), P[2]), 1 / 3);
    if (dot(nrm, sub(mid, c)) < 0) [index[t + 1], index[t + 2]] = [index[t + 2], index[t + 1]];
  }
}

/** Malla cerrada de la pieza en su sistema local (base apoyada en z = 0). */
export function featureGeometry(type: FeatureType, size: FeatureSize): PieceGeometry {
  const { width: w, height: h, depth: d } = size;
  const pos: number[] = [];
  const idx: number[] = [];
  if (type === "elipsoidal") {
    const nu = 12, nv = 8; // longitud, latitud (media esfera, z ≥ 0)
    for (let j = 0; j <= nv; j++) {
      const lat = (j / nv) * (Math.PI / 2);
      for (let i = 0; i <= nu; i++) {
        const lon = (i / nu) * Math.PI * 2;
        pos.push((w / 2) * Math.cos(lat) * Math.cos(lon), (h / 2) * Math.cos(lat) * Math.sin(lon), d * Math.sin(lat));
      }
    }
    for (let j = 0; j < nv; j++)
      for (let i = 0; i < nu; i++) {
        const a = j * (nu + 1) + i, b = a + 1, c = a + nu + 1, e = c + 1;
        idx.push(a, b, c, b, e, c);
      }
    // tapa de la base: centro + anillo del ecuador
    const ctr = pos.length / 3;
    pos.push(0, 0, 0);
    for (let i = 0; i < nu; i++) idx.push(ctr, i, i + 1);
  } else {
    const poly = profile(type, h, d);
    for (const x of [-w / 2, w / 2]) for (const [y, z] of poly) pos.push(x, y, z);
    const m = poly.length;
    // tapas (abanico) y lados
    for (let k = 1; k < m - 1; k++) {
      idx.push(0, k, k + 1);
      idx.push(m, m + k, m + k + 1);
    }
    for (let k = 0; k < m; k++) {
      const k2 = (k + 1) % m;
      idx.push(k, k2, m + k, k2, m + k2, m + k);
    }
  }
  orientOutward(pos, idx);
  return { positions: Float32Array.from(pos), index: Uint32Array.from(idx) };
}

// ---------------------------------------------------------------------------
// Sugerencias (orientativas)
// ---------------------------------------------------------------------------

export interface Suggestion {
  fdi: number;
  type: FeatureType;
  angle: number;
  reason: string;
}

/** Umbrales de las sugerencias (editables en la pantalla). */
export interface SuggestionRules {
  /** Rotación (°) desde la que se sugiere atache. */
  rotation: number;
  /** Extrusión o intrusión (mm). */
  extrusion: number;
  /** Torque (°). */
  torque: number;
  /** Angulación (°). */
  angulation: number;
}

export const DEFAULT_RULES: Readonly<SuggestionRules> = Object.freeze({ rotation: 10, extrusion: 0.5, torque: 8, angulation: 8 });

/**
 * Sugiere ataches según el movimiento final de cada diente. Son reglas generales y ORIENTATIVAS
 * (la práctica varía mucho entre profesionales y casos): el usuario decide siempre.
 */
export function suggestAttachments(moves: Record<number, ToothMove>, rules: SuggestionRules = DEFAULT_RULES): Suggestion[] {
  const out: Suggestion[] = [];
  for (const k of Object.keys(moves)) {
    const fdi = Number(k);
    const m = moves[fdi];
    if (Math.abs(m.rotation) >= rules.rotation) out.push({ fdi, type: "rectangular", angle: 0, reason: `rotación de ${Math.abs(m.rotation).toFixed(0)}°` });
    else if (Math.abs(m.extrusion) >= rules.extrusion) out.push({ fdi, type: "rectangular", angle: 90, reason: m.extrusion > 0 ? "extrusión" : "intrusión" });
    else if (Math.abs(m.torque) >= rules.torque) out.push({ fdi, type: "biselado", angle: 90, reason: `torque de ${Math.abs(m.torque).toFixed(0)}°` });
    else if (Math.abs(m.angulation) >= rules.angulation) out.push({ fdi, type: "rectangular", angle: 45, reason: `angulación de ${Math.abs(m.angulation).toFixed(0)}°` });
  }
  return out.sort((a, b) => a.fdi - b.fdi);
}
