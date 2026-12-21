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
  /** true si la dirección y el largo se afinaron con los valores del CBCT. */
  refined?: boolean;
  /** Contraste medido (HU) entre el interior y el entorno del tubo de la raíz afinada. */
  contrast?: number;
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
  /** La raíz se afinó con el CBCT. */
  refined?: boolean;
  /** Separación (mm) entre la superficie del tornillo y la de la raíz estimada (negativa = se cruzan). */
  mm: number;
}

/** Raíz estimada más cercana al tornillo (entrada → punta, ambos en el sistema de los modelos). */
export function nearestRoot(entry: V3, tip: V3, screwRadius: number, roots: ToothRoot[]): RootProximity | null {
  let best: RootProximity | null = null;
  for (const r of roots) {
    const mm = segmentDistance(entry, tip, r.start, r.end) - screwRadius - r.radius;
    if (!best || mm < best.mm) best = { fdi: r.fdi, mm, refined: r.refined };
  }
  return best;
}


const norm = (a: V3): V3 => { const n = Math.hypot(...a) || 1; return [a[0] / n, a[1] / n, a[2] / n]; };
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const add = (a: V3, b: V3, k = 1): V3 => [a[0] + k * b[0], a[1] + k * b[1], a[2] + k * b[2]];

export interface RefineOptions {
  /** Semiángulo máximo (°) de inclinación respecto del eje de la corona que se prueba. */
  maxTilt?: number;
  /** Contraste mínimo (HU) para aceptar el afinado; con menos se deja la estimación típica. */
  minContrast?: number;
  /** HU medio mínimo dentro del tubo para aceptar (dentina ≈ 1000+). */
  minInner?: number;
}

/**
 * Afina cada raíz estimada con los valores del CBCT (`sample` da el HU en un punto del sistema de los modelos).
 *
 * Idea: la raíz es un tubo de tejido más denso (dentina) rodeado de hueso menos denso. Para cada diente se prueban direcciones en un cono
 * alrededor del eje de la corona y se elige la que maximiza el contraste entre el interior del tubo (radio ≈ 0,6·r) y su entorno (≈ 1,7·r).
 * El largo se corta donde el interior deja de ser denso. Si el contraste es bajo (CBCT ruidoso, sin dientes en el campo, metal) se
 * conserva la estimación típica. Es heurístico y sin validar con tomografías reales.
 */
export function refineRoots(roots: ToothRoot[], sample: (p: V3) => number, opt: RefineOptions = {}): ToothRoot[] {
  const maxTilt = opt.maxTilt ?? 30, minContrast = opt.minContrast ?? 250, minInner = opt.minInner ?? 600;
  const clampHU = (v: number): number => Math.max(-200, Math.min(2000, v));
  return roots.map((r) => {
    const axis0 = norm(sub(r.end, r.start));
    const len0 = Math.hypot(...sub(r.end, r.start));
    const u = norm(Math.abs(axis0[2]) < 0.9 ? cross(axis0, [0, 0, 1]) : cross(axis0, [1, 0, 0]));
    const w = norm(cross(axis0, u));
    const ring = (c: V3, ax: V3, rad: number, n: number): number => {
      const a1 = norm(cross(ax, Math.abs(ax[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0])), a2 = cross(ax, a1);
      let s = 0;
      for (let k = 0; k < n; k++) {
        const t = (2 * Math.PI * k) / n;
        s += clampHU(sample(add(add(c, a1, rad * Math.cos(t)), a2, rad * Math.sin(t))));
      }
      return s / n;
    };
    const profile = (start: V3, ax: V3, length: number): { inner: number[]; outer: number[] } => {
      const inner: number[] = [], outer: number[] = [];
      for (let d = 0.5; d <= length; d += 0.75) {
        const c = add(start, ax, d);
        inner.push((clampHU(sample(c)) + ring(c, ax, 0.6 * r.radius, 6)) / 2);
        outer.push(ring(c, ax, 1.7 * r.radius, 8));
      }
      return { inner, outer };
    };
    const score = (ax: V3): number => {
      const { inner, outer } = profile(r.start, ax, 0.8 * len0);
      const m = (a: number[]): number => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length);
      return m(inner) - m(outer);
    };
    const cands: { ax: V3; sc: number }[] = [{ ax: axis0, sc: score(axis0) }];
    for (let tilt = 3; tilt <= maxTilt; tilt += 3) {
      const n = Math.max(8, Math.round(tilt * 0.8));
      for (let k = 0; k < n; k++) {
        const az = (2 * Math.PI * k) / n, t = (tilt * Math.PI) / 180;
        const ax = norm(add(add(axis0, u, Math.tan(t) * Math.cos(az)), w, Math.tan(t) * Math.sin(az)));
        cands.push({ ax, sc: score(ax) });
      }
    }
    let bestScore = Math.max(...cands.map((c) => c.sc));
    // meseta: el tubo cabe dentro del diente en varias direcciones; se toma el centro de las que rinden casi lo máximo
    // (y el eje de la corona si rinde igual, para no apartarse sin una mejora clara)
    const keep = cands.filter((c) => c.sc >= bestScore - Math.max(30, 0.06 * bestScore));
    let sum: V3 = [0, 0, 0];
    for (const c of keep) sum = add(sum, c.ax);
    let best = norm(sum);
    if (cands[0].sc >= bestScore - 15) best = axis0;
    bestScore = score(best);
    if (bestScore < minContrast) return r;
    {
      const pr = profile(r.start, best, 0.8 * len0).inner;
      if (pr.reduce((a, b) => a + b, 0) / Math.max(1, pr.length) < minInner) return r;
    }
    // largo: hasta donde el interior sigue siendo denso (mitad entre interior y entorno), entre 60 % y 130 % del largo típico
    const { inner, outer } = profile(r.start, best, 1.3 * len0);
    const hi = inner.slice(0, Math.max(3, Math.floor(inner.length * 0.3)));
    const lowRef = outer.reduce((a, b) => a + b, 0) / outer.length;
    const thr = (hi.reduce((a, b) => a + b, 0) / hi.length + lowRef) / 2;
    let last = 0;
    for (let i = 0; i < inner.length; i++) if (inner[i] >= thr) last = i; else if (i - last > 3) break;
    const length = Math.max(0.6 * len0, Math.min(1.3 * len0, 0.5 + last * 0.75));
    return { ...r, end: add(r.start, best, length), refined: true, contrast: bestScore };
  });
}
