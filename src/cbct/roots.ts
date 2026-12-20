// Raíces ESTIMADAS a partir de las coronas segmentadas del escaneo (ya registrado con el CBCT).
//
// No se segmentan las raíces en el CBCT: cada diente se modela como una cápsula (segmento + radio) que sale de la corona hacia
// apical siguiendo el eje del diente, con largo y radio típicos por tipo de diente. Es una aproximación gruesa (las raíces se
// inclinan, se curvan y se separan en los molares), pensada para avisar de proximidad, no para medirla con precisión.

import type { V3 } from "./volume";

export interface RootInput {
  fdi: number;
  /** Centro de la corona, en el sistema de los modelos. */
  pivot: V3;
  /** Dirección hacia apical (unitaria), en el sistema de los modelos. */
  apical: V3;
  /** Ancho mesiodistal de la corona (mm). */
  width: number;
}

export interface ToothRoot {
  fdi: number;
  start: V3;
  end: V3;
  radius: number;
}

/** Largo típico de raíz (mm) y fracción del ancho de corona que se toma como radio, por tipo (1 = incisivo central … 8 = tercer molar). */
const ROOT_LENGTH = [0, 12.5, 12.5, 16.5, 13.5, 13.5, 12.5, 12, 11];
/** Distancia (mm) del centro de la corona al cuello, donde empieza la raíz. */
const NECK = 3.5;

export function estimateRoots(teeth: RootInput[]): ToothRoot[] {
  return teeth.map((t) => {
    const type = t.fdi % 10;
    const len = ROOT_LENGTH[type] ?? 12;
    const r = Math.max(1.2, 0.33 * t.width);
    const s: V3 = [t.pivot[0] + t.apical[0] * NECK, t.pivot[1] + t.apical[1] * NECK, t.pivot[2] + t.apical[2] * NECK];
    const e: V3 = [s[0] + t.apical[0] * len, s[1] + t.apical[1] * len, s[2] + t.apical[2] * len];
    return { fdi: t.fdi, start: s, end: e, radius: r };
  });
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Distancia mínima entre dos segmentos (p1–q1 y p2–q2). */
export function segmentDistance(p1: V3, q1: V3, p2: V3, q2: V3): number {
  const d1 = sub(q1, p1), d2 = sub(q2, p2), r = sub(p1, p2);
  const a = dot(d1, d1), e = dot(d2, d2), f = dot(d2, r);
  let s: number, t: number;
  const clamp = (x: number): number => Math.max(0, Math.min(1, x));
  if (a <= 1e-12 && e <= 1e-12) return Math.hypot(...r);
  if (a <= 1e-12) { s = 0; t = clamp(f / e); }
  else {
    const c = dot(d1, r);
    if (e <= 1e-12) { t = 0; s = clamp(-c / a); }
    else {
      const b = dot(d1, d2), den = a * e - b * b;
      s = den > 1e-12 ? clamp((b * f - c * e) / den) : 0;
      t = (b * s + f) / e;
      if (t < 0) { t = 0; s = clamp(-c / a); }
      else if (t > 1) { t = 1; s = clamp((b - c) / a); }
    }
  }
  const c1: V3 = [p1[0] + d1[0] * s, p1[1] + d1[1] * s, p1[2] + d1[2] * s];
  const c2: V3 = [p2[0] + d2[0] * t, p2[1] + d2[1] * t, p2[2] + d2[2] * t];
  return Math.hypot(...sub(c1, c2));
}

export interface RootProximity {
  fdi: number;
  /** Separación (mm) entre la superficie del tornillo y la de la raíz estimada (negativa = se cruzan). */
  mm: number;
}

/** Raíz estimada más cercana al tornillo (entrada → punta, ambos en el sistema de los modelos). */
export function nearestRoot(entry: V3, tip: V3, screwRadius: number, roots: ToothRoot[]): RootProximity | null {
  let best: RootProximity | null = null;
  for (const r of roots) {
    const mm = segmentDistance(entry, tip, r.start, r.end) - screwRadius - r.radius;
    if (!best || mm < best.mm) best = { fdi: r.fdi, mm };
  }
  return best;
}
