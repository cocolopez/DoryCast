// Brackets paramétricos para el cementado indirecto (IDB).
//
// NO son la réplica de ningún bracket comercial: son piezas genéricas (base + cuerpo + ranura .022")
// con medidas típicas por tipo de diente, suficientes para planificar la posición y generar la guía.
// Las alturas y las prescripciones (torque/angulación) son valores de referencia habituales y se
// pueden cambiar; conviene verificarlos con la tabla del fabricante del bracket que se use.
//
// Sistema local de cada bracket: origen en el centro de la base (sobre el diente), x = dirección de la
// ranura (mesiodistal), y = dirección oclusal (eje largo del diente), z = hacia afuera (vestibular).

import { P2, signedVolume, triangulatePolygon } from "../export/geometry";

export interface BracketDims {
  /** Ancho mesiodistal (mm). */
  width: number;
  /** Alto oclusogingival de la base (mm). */
  height: number;
  /** Espesor de la base (mm). */
  padThickness: number;
  /** Alto de la ranura (mm): .022" = 0,56. */
  slotHeight: number;
  /** Profundidad de la ranura (mm). */
  slotDepth: number;
  /** Distancia de la base al borde de la ranura (mm). */
  total: number;
}

const BASE: Omit<BracketDims, "width" | "height"> = { padThickness: 0.35, slotHeight: 0.56, slotDepth: 0.64, total: 2.1 };

/** Medidas genéricas por tipo de diente (1 = central … 7 = segundo molar). */
const SIZE_BY_TYPE: Record<number, [number, number]> = {
  1: [3.6, 3.0],
  2: [3.2, 3.0],
  3: [3.4, 3.2],
  4: [3.4, 2.8],
  5: [3.4, 2.8],
  6: [4.4, 3.2],
  7: [4.4, 3.2],
  8: [4.2, 3.0],
};

export const toothType = (fdi: number): number => fdi % 10;

export function bracketDims(fdi: number): BracketDims {
  const [width, height] = SIZE_BY_TYPE[toothType(fdi)] ?? [3.4, 3.0];
  return { width, height, ...BASE };
}

// ---------- prescripciones y alturas ----------

export interface Prescription {
  id: string;
  label: string;
  /** Torque (°) por tipo de diente (1..7) en cada arcada. */
  torque: Record<"upper" | "lower", number[]>;
  /** Angulación / "tip" (°) por tipo de diente (1..7). Positivo = la corona se inclina hacia distal. */
  tip: Record<"upper" | "lower", number[]>;
}

// Índices 0..6 = tipos 1..7. Valores de referencia publicados (verificar con el fabricante).
export const PRESCRIPTIONS: Prescription[] = [
  {
    id: "mbt",
    label: "MBT .022 (referencia)",
    torque: { upper: [17, 10, -7, -7, -7, -14, -14], lower: [-6, -6, -6, -12, -17, -20, -10] },
    tip: { upper: [4, 8, 8, 0, 0, 0, 0], lower: [0, 0, 3, 2, 2, 0, 0] },
  },
  {
    id: "roth",
    label: "Roth .022 (referencia)",
    torque: { upper: [12, 8, -2, -7, -7, -14, -14], lower: [-1, -1, -11, -17, -22, -30, -30] },
    tip: { upper: [5, 9, 13, 0, 0, 0, 0], lower: [2, 2, 7, 0, 0, 0, 0] },
  },
  {
    id: "ninguna",
    label: "Sin prescripción (0°)",
    torque: { upper: [0, 0, 0, 0, 0, 0, 0], lower: [0, 0, 0, 0, 0, 0, 0] },
    tip: { upper: [0, 0, 0, 0, 0, 0, 0], lower: [0, 0, 0, 0, 0, 0, 0] },
  },
];

export const prescriptionById = (id: string): Prescription => PRESCRIPTIONS.find((p) => p.id === id) ?? PRESCRIPTIONS[0];

const archOf = (fdi: number): "upper" | "lower" => (Math.floor(fdi / 10) <= 2 ? "upper" : "lower");

export function prescribedTorque(p: Prescription, fdi: number): number {
  return p.torque[archOf(fdi)][Math.min(7, Math.max(1, toothType(fdi))) - 1] ?? 0;
}
export function prescribedTip(p: Prescription, fdi: number): number {
  return p.tip[archOf(fdi)][Math.min(7, Math.max(1, toothType(fdi))) - 1] ?? 0;
}

/** Altura (mm) del centro de la ranura medida desde el borde incisal o la punta de la cúspide; valores habituales. */
export const STANDARD_HEIGHTS: Record<"upper" | "lower", number[]> = {
  upper: [5.0, 4.5, 5.5, 5.0, 4.5, 4.0, 3.5],
  lower: [4.5, 4.5, 5.0, 4.5, 4.0, 3.5, 3.0],
};

export function standardHeight(fdi: number): number {
  return STANDARD_HEIGHTS[archOf(fdi)][Math.min(7, Math.max(1, toothType(fdi))) - 1] ?? 4.5;
}

// ---------- geometría ----------

export interface BracketMesh {
  positions: number[];
  index: number[];
}

/**
 * Perfil lateral (plano y–z) del bracket: base, cuerpo y ranura abierta hacia afuera. El torque inclina la
 * ranura dentro del cuerpo (la base sigue plana contra el diente).
 */
export function bracketProfile(d: BracketDims, torqueDeg = 0): P2[] {
  const t = (Math.max(-35, Math.min(35, torqueDeg)) * Math.PI) / 180;
  const hp = d.height / 2;
  const hb = hp * 0.85;
  const Z = d.total;
  const zf = Z - d.slotDepth;
  const s = d.slotHeight / 2;
  const rot = (y: number, z: number): P2 => {
    const dy = y, dz = z - zf;
    return [dy * Math.cos(t) - dz * Math.sin(t), zf + dy * Math.sin(t) + dz * Math.cos(t)];
  };
  const c1 = rot(-s, zf), c2 = rot(s, zf), c3 = rot(s, Z + 1), c4 = rot(-s, Z + 1);
  const cross = (a: P2, b: P2): P2 => {
    const k = (Z - a[1]) / (b[1] - a[1]);
    return [a[0] + k * (b[0] - a[0]), Z];
  };
  const r = cross(c2, c3), l = cross(c1, c4);
  return [
    [-hp, 0], [hp, 0], [hp, d.padThickness], [hb, d.padThickness], [hb, Z],
    r, c2, c1, l,
    [-hb, Z], [-hb, d.padThickness], [-hp, d.padThickness],
  ];
}

/** Malla cerrada del bracket en su sistema local (extrusión del perfil a lo largo de x). */
export function bracketGeometry(d: BracketDims, torqueDeg = 0): BracketMesh {
  const prof = bracketProfile(d, torqueDeg);
  const n = prof.length;
  const w = d.width / 2;
  const positions: number[] = [];
  for (const [y, z] of prof) positions.push(-w, y, z); // 0..n-1: cara x = −w
  for (const [y, z] of prof) positions.push(w, y, z); // n..2n-1: cara x = +w
  const index: number[] = [];
  const tri = triangulatePolygon(prof);
  for (let i = 0; i < tri.length; i += 3) {
    index.push(n + tri[i], n + tri[i + 1], n + tri[i + 2]); // tapa +x
    index.push(tri[i], tri[i + 2], tri[i + 1]); // tapa −x
  }
  for (let k = 0; k < n; k++) {
    const k1 = (k + 1) % n;
    index.push(k, n + k1, n + k, k, k1, n + k1);
  }
  if (signedVolume(positions, index) < 0) {
    for (let i = 0; i < index.length; i += 3) {
      const t = index[i + 1];
      index[i + 1] = index[i + 2];
      index[i + 2] = t;
    }
  }
  return { positions, index };
}
