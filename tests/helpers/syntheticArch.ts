// Arcada sintética para probar la segmentación con "verdad conocida".
//
// Es una tira (recta o en herradura) con un "diente" por tramo: cada diente es una
// loma redondeada y los surcos entre dientes y el margen gingival son esquinas
// cóncavas bien marcadas. No es anatómicamente real; sirve para comprobar que el
// algoritmo respeta surcos y bordes y que las medidas dan lo esperado.

import type { Vec3 } from "../../src/analysis/vec";

export interface SyntheticOptions {
  /** Ancho mesiodistal real (mm) de cada diente, en orden. */
  widths: number[];
  /** FDI de cada diente, en el mismo orden. */
  teeth: number[];
  curved?: boolean;
  /** Paso de la grilla (mm). */
  step?: number;
  /** Mitad del ancho vestíbulo-lingual de cada diente. */
  halfDepth?: number;
  height?: number;
  /** Exponente del perfil: menor = paredes más empinadas (el diente conserva su ancho casi hasta la base). */
  wall?: number;
  /** Desvío del ruido en z (mm). */
  noise?: number;
  /** Invierte el sentido de los triángulos (normales hacia adentro). */
  flip?: boolean;
}

export interface Synthetic {
  positions: Float32Array;
  index: Uint32Array;
  /** Etiqueta verdadera por vértice (FDI o 0 = encía). */
  truth: Int16Array;
  /** 1 = vértice a menos de 0,45 mm de un límite (no cuenta para la exactitud). */
  ambiguous: Uint8Array;
  /** Punto sobre la cima de cada diente. */
  toothSeeds: Vec3[];
  /** Puntos de encía lejos de los dientes. */
  gumSeeds: Vec3[];
  edges: number[];
}

function mulberry32(a: number): () => number {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Curve = (s: number) => { p: [number, number]; t: [number, number] };

function makeCurve(S: number, curved: boolean): Curve {
  if (!curved) return (s) => ({ p: [s - S / 2, 0], t: [1, 0] });
  const a0 = 1, b0 = 1.15, N = 4000;
  const cum = [0];
  for (let k = 1; k <= N; k++) {
    const th = (Math.PI * (k - 0.5)) / N;
    cum.push(cum[k - 1] + (Math.PI / N) * Math.hypot(a0 * Math.sin(th), b0 * Math.cos(th)));
  }
  const k = S / cum[N];
  return (s) => {
    const target = s / k;
    let lo = 0, hi = N;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] <= target) lo = mid;
      else hi = mid;
    }
    const f = (target - cum[lo]) / Math.max(1e-12, cum[hi] - cum[lo]);
    const th = (Math.PI * (lo + f)) / N;
    const tx = k * a0 * Math.sin(th), ty = k * b0 * Math.cos(th);
    const l = Math.hypot(tx, ty);
    return { p: [-k * a0 * Math.cos(th), k * b0 * Math.sin(th)], t: [tx / l, ty / l] };
  };
}

const smooth = (x: number): number => {
  const c = Math.min(1, Math.max(0, x));
  return c * c * (3 - 2 * c);
};

export function makeArch(o: SyntheticOptions): Synthetic {
  const H = o.height ?? 6, rt = o.halfDepth ?? 5, step = o.step ?? 0.3;
  const S = o.widths.reduce((a, b) => a + b, 0);
  const edges = [0];
  for (const w of o.widths) edges.push(edges[edges.length - 1] + w);
  const curve = makeCurve(S, !!o.curved);
  const rand = mulberry32(12345);
  const nS = Math.round(S / step);
  const rMax = rt + 5;
  const nR = Math.round((2 * rMax) / step);
  const nv = (nS + 1) * (nR + 1);
  const positions = new Float32Array(nv * 3);
  const truth = new Int16Array(nv);
  const ambiguous = new Uint8Array(nv);

  for (let i = 0; i <= nS; i++) {
    const s = (i * S) / nS;
    const { p, t } = curve(s);
    const nx = -t[1], ny = t[0];
    let k = o.widths.length - 1;
    for (let q = 0; q < o.widths.length; q++) if (s < edges[q + 1]) { k = q; break; }
    const u = (s - edges[k]) / o.widths[k];
    const f = Math.pow(Math.max(0, Math.sin(Math.PI * u)), o.wall ?? 0.25);
    const dEdge = Math.min(s - edges[k], edges[k + 1] - s);
    for (let j = 0; j <= nR; j++) {
      const r = -rMax + (j * 2 * rMax) / nR;
      const g = smooth((rt + 0.35 - Math.abs(r)) / 0.7);
      const v = i * (nR + 1) + j;
      positions[3 * v] = p[0] + nx * r;
      positions[3 * v + 1] = p[1] + ny * r;
      positions[3 * v + 2] = H * f * g + (o.noise ? (rand() - 0.5) * 2 * o.noise : 0);
      const inside = Math.abs(r) < rt;
      truth[v] = inside ? o.teeth[k] : 0;
      const nearMargin = Math.abs(Math.abs(r) - rt) < 0.45;
      const nearGroove = inside && dEdge < 0.45;
      ambiguous[v] = nearMargin || nearGroove ? 1 : 0;
    }
  }

  const index = new Uint32Array(nS * nR * 6);
  let q = 0;
  for (let i = 0; i < nS; i++) {
    for (let j = 0; j < nR; j++) {
      const a = i * (nR + 1) + j, b = (i + 1) * (nR + 1) + j, c = (i + 1) * (nR + 1) + j + 1, d = i * (nR + 1) + j + 1;
      if (o.flip) {
        index.set([a, c, b, a, d, c], q);
      } else {
        index.set([a, b, c, a, c, d], q);
      }
      q += 6;
    }
  }

  const at = (s: number, r: number, z: number): Vec3 => {
    const { p, t } = curve(s);
    return [p[0] - t[1] * r, p[1] + t[0] * r, z];
  };
  const toothSeeds = o.widths.map((w, i) => at(edges[i] + w / 2, 0, H));
  const gumSeeds = [at(S * 0.2, rt + 3.5, 0), at(S * 0.2, -(rt + 3.5), 0), at(S * 0.8, rt + 3.5, 0), at(S * 0.8, -(rt + 3.5), 0)];
  return { positions, index, truth, ambiguous, toothSeeds, gumSeeds, edges };
}

/** STL binario (para abrir la arcada sintética en el programa). */
export function toBinaryStl(positions: Float32Array, index: Uint32Array): ArrayBuffer {
  const nt = index.length / 3;
  const buf = new ArrayBuffer(84 + nt * 50);
  const dv = new DataView(buf);
  dv.setUint32(80, nt, true);
  for (let t = 0; t < nt; t++) {
    const base = 84 + t * 50;
    const a = index[3 * t] * 3, b = index[3 * t + 1] * 3, c = index[3 * t + 2] * 3;
    const e1 = [positions[b] - positions[a], positions[b + 1] - positions[a + 1], positions[b + 2] - positions[a + 2]];
    const e2 = [positions[c] - positions[a], positions[c + 1] - positions[a + 1], positions[c + 2] - positions[a + 2]];
    const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const l = Math.hypot(n[0], n[1], n[2]) || 1;
    [n[0] / l, n[1] / l, n[2] / l, positions[a], positions[a + 1], positions[a + 2], positions[b], positions[b + 1], positions[b + 2], positions[c], positions[c + 1], positions[c + 2]].forEach((v, i) =>
      dv.setFloat32(base + i * 4, v, true),
    );
  }
  return buf;
}
