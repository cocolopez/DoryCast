// Mediciones sobre un corte del CBCT (lógica pura, con pruebas). Los puntos se guardan en píxeles de la
// imagen del corte (coordenadas de vóxel dentro del plano) y se convierten a mm con el tamaño del vóxel.

export type Pt = [number, number];

/** mm por píxel de la imagen del corte, en horizontal y en vertical. */
export interface MmScale {
  mmX: number;
  mmY: number;
}

export function dist(a: Pt, b: Pt, sc: MmScale): number {
  return Math.hypot((b[0] - a[0]) * sc.mmX, (b[1] - a[1]) * sc.mmY);
}

/** Largo de cada tramo y total de una poligonal (2 puntos = una distancia; más puntos = camino). */
export function polyline(pts: Pt[], sc: MmScale): { segments: number[]; total: number } {
  const segments: number[] = [];
  for (let i = 1; i < pts.length; i++) segments.push(dist(pts[i - 1], pts[i], sc));
  return { segments, total: segments.reduce((a, b) => a + b, 0) };
}

/** Ángulo (0–180°) en el vértice `b` entre los rayos hacia `a` y hacia `c`; null si algún rayo es nulo. */
export function angleDeg(a: Pt, b: Pt, c: Pt, sc: MmScale): number | null {
  const ux = (a[0] - b[0]) * sc.mmX, uy = (a[1] - b[1]) * sc.mmY;
  const vx = (c[0] - b[0]) * sc.mmX, vy = (c[1] - b[1]) * sc.mmY;
  const nu = Math.hypot(ux, uy), nv = Math.hypot(vx, vy);
  if (nu < 1e-9 || nv < 1e-9) return null;
  const cos = Math.max(-1, Math.min(1, (ux * vx + uy * vy) / (nu * nv)));
  return (Math.acos(cos) * 180) / Math.PI;
}

export type MeasureKind = "dist" | "angle" | "hu";

export interface Measure {
  kind: MeasureKind;
  plane: string;
  /** Número de corte (índice) dentro del plano. */
  slice: number;
  pts: Pt[];
}

/** Cantidad de puntos que pide cada herramienta (0 = los que quieras, mínimo 2). */
export function pointsNeeded(kind: MeasureKind): number {
  return kind === "angle" ? 3 : kind === "hu" ? 1 : 0;
}

const f1 = (n: number): string => n.toFixed(1).replace(".", ",");

/** Texto de una medición; `hu` es el valor del vóxel para la herramienta de densidad. */
export function measureLabel(m: Measure, sc: MmScale, hu?: (p: Pt) => number | null): string[] {
  if (m.kind === "dist") {
    if (m.pts.length < 2) return [];
    const { segments, total } = polyline(m.pts, sc);
    return segments.length === 1 ? [`${f1(total)} mm`] : [...segments.map((s) => `${f1(s)} mm`), `Total ${f1(total)} mm`];
  }
  if (m.kind === "angle") {
    if (m.pts.length < 3) return [];
    const a = angleDeg(m.pts[0], m.pts[1], m.pts[2], sc);
    return a === null ? [] : [`${f1(a)}°`];
  }
  return m.pts.map((p) => {
    const v = hu?.(p);
    return v === null || v === undefined ? "—" : `${Math.round(v)} HU`;
  });
}

// ---------- vista (zoom y desplazamiento) ----------

/** pantalla = origen + (píxel · mm/píxel) · escala */
export interface View {
  /** píxeles de pantalla por mm */
  scale: number;
  ox: number;
  oy: number;
}

/** Vista que encuadra el corte entero, centrado, dentro de una pantalla de vw×vh. */
export function fitView(wPx: number, hPx: number, sc: MmScale, vw: number, vh: number, margin = 8): View {
  const wMm = wPx * sc.mmX, hMm = hPx * sc.mmY;
  const scale = Math.max(0.01, Math.min((vw - 2 * margin) / wMm, (vh - 2 * margin) / hMm));
  return { scale, ox: (vw - wMm * scale) / 2, oy: (vh - hMm * scale) / 2 };
}

export function imageToScreen(v: View, p: Pt, sc: MmScale): Pt {
  return [v.ox + p[0] * sc.mmX * v.scale, v.oy + p[1] * sc.mmY * v.scale];
}

export function screenToImage(v: View, s: Pt, sc: MmScale): Pt {
  return [(s[0] - v.ox) / (sc.mmX * v.scale), (s[1] - v.oy) / (sc.mmY * v.scale)];
}

/** Zoom multiplicando la escala por `factor` sin mover el punto de pantalla (sx, sy). */
export function zoomAt(v: View, sx: number, sy: number, factor: number, min: number, max: number): View {
  const scale = Math.max(min, Math.min(max, v.scale * factor));
  const k = scale / v.scale;
  return { scale, ox: sx - (sx - v.ox) * k, oy: sy - (sy - v.oy) * k };
}
