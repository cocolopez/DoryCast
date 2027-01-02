// Malla de un alambre (tubo de radio constante) a lo largo de una poligonal, para ver y exportar el retenedor.

import type { Vec3 } from "../analysis/vec";

export interface WireMesh { positions: Float32Array; index: Uint32Array }

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Vec3): Vec3 => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/** Tubo cerrado con tapas planas. Necesita al menos 2 puntos. */
export function wireTube(points: readonly Vec3[], radius = 0.3, sides = 10): WireMesh {
  const n = points.length;
  if (n < 2) return { positions: new Float32Array(0), index: new Uint32Array(0) };
  // tangente en cada punto (promedio de los segmentos vecinos) y marco que se arrastra sin torcerse
  const tang = points.map((_, i) => unit(sub(points[Math.min(n - 1, i + 1)], points[Math.max(0, i - 1)])));
  let ref: Vec3 = Math.abs(tang[0][2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  let nrm = unit(cross(tang[0], ref));
  const pos: number[] = [];
  for (let i = 0; i < n; i++) {
    if (i > 0) {
      // proyecta la normal anterior sobre el plano perpendicular a la nueva tangente
      const d = nrm[0] * tang[i][0] + nrm[1] * tang[i][1] + nrm[2] * tang[i][2];
      nrm = unit([nrm[0] - d * tang[i][0], nrm[1] - d * tang[i][1], nrm[2] - d * tang[i][2]]);
    }
    const bin = cross(tang[i], nrm);
    for (let k = 0; k < sides; k++) {
      const a = (2 * Math.PI * k) / sides, c = Math.cos(a) * radius, s = Math.sin(a) * radius;
      pos.push(points[i][0] + nrm[0] * c + bin[0] * s, points[i][1] + nrm[1] * c + bin[1] * s, points[i][2] + nrm[2] * c + bin[2] * s);
    }
  }
  ref = [0, 0, 0];
  const idx: number[] = [];
  for (let i = 0; i < n - 1; i++)
    for (let k = 0; k < sides; k++) {
      const a = i * sides + k, b = i * sides + ((k + 1) % sides), c = (i + 1) * sides + k, d = (i + 1) * sides + ((k + 1) % sides);
      idx.push(a, b, d, a, d, c);
    }
  // tapas
  for (const [i, flip] of [[0, true], [n - 1, false]] as const) {
    const ci = pos.length / 3;
    pos.push(points[i][0], points[i][1], points[i][2]);
    for (let k = 0; k < sides; k++) {
      const a = i * sides + k, b = i * sides + ((k + 1) % sides);
      if (flip) idx.push(ci, b, a); else idx.push(ci, a, b);
    }
  }
  return { positions: Float32Array.from(pos), index: Uint32Array.from(idx) };
}
