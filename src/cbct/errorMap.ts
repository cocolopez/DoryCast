// Ayudas del registro modelo ↔ CBCT: descartar zonas con metal y mapa de error (verde = calza, rojo = lejos).
// Idea tomada de Blewsky (ImplantPlan): el ajuste no debe dejarse arrastrar por los artefactos de restauraciones metálicas.

import type { V3 } from "./volume";

/** Desplazamientos en cruz para mirar alrededor de un punto. */
const CRUZ = (r: number): V3[] => [[r, 0, 0], [-r, 0, 0], [0, r, 0], [0, -r, 0], [0, 0, r], [0, 0, -r]];

/** Verdadero si el punto o su entorno (radio `r` mm) tiene valores de `sample` por encima de `metalHU` (restauraciones, brackets). */
export function isMetal(p: V3, sample: (p: V3) => number, metalHU: number, r = 1.2): boolean {
  if (sample(p) > metalHU) return true;
  for (const d of CRUZ(r)) if (sample([p[0] + d[0], p[1] + d[1], p[2] + d[2]]) > metalHU) return true;
  return false;
}

/** Puntos que quedan al sacar los cercanos a metal (no se tocan si `metalHU` no es un número válido). */
export function withoutMetal(points: V3[], sample: (p: V3) => number, metalHU: number, r = 1.2): V3[] {
  if (!isFinite(metalHU)) return points;
  return points.filter((p) => !isMetal(p, sample, metalHU, r));
}

/** Color del mapa de error: ≤ 0,3 mm verde, 0,3–1 mm verde→amarillo, 1–1,5 mm amarillo→rojo, ≥ 1,5 mm rojo. */
export function errorColor(mm: number): V3 {
  const lerp = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const verde: V3 = [0.18, 0.75, 0.32], amarillo: V3 = [0.98, 0.8, 0.12], rojo: V3 = [0.85, 0.15, 0.13];
  if (mm <= 0.3) return verde;
  if (mm <= 1) return lerp(verde, amarillo, (mm - 0.3) / 0.7);
  if (mm <= 1.5) return lerp(amarillo, rojo, (mm - 1) / 0.5);
  return rojo;
}

/** Resumen de las distancias (mm) de los puntos comparados: media, percentil 95 y cuántos hay. */
export function resumenError(dist: number[]): { media: number; p95: number; n: number } {
  if (!dist.length) return { media: NaN, p95: NaN, n: 0 };
  const s = [...dist].sort((a, b) => a - b);
  return { media: s.reduce((a, b) => a + b, 0) / s.length, p95: s[Math.min(s.length - 1, Math.floor(0.95 * s.length))], n: s.length };
}
