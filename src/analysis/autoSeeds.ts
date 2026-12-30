// Segmentación automática: coloca solas las semillas (un punto por diente + puntos de encía) que hoy se marcan
// a mano, y después se corre la misma segmentación de siempre (src/analysis/segmentation.ts).
//
// Método (todo en el plano oclusal, sin depender del DOM):
//  1. Capa de coronas: los vértices más altos hacia la oclusión (los últimos ~5 mm).
//  2. Línea de la arcada: esa capa se ordena por ángulo alrededor de su centroide (la arcada es una herradura, así
//     que el hueco angular más grande es la abertura) y se promedia por tramos → poligonal que pasa por las coronas.
//  3. Cada diente presente ocupa su tramo según anchos típicos (también los ausentes, para no correr a los vecinos);
//     la semilla es el vértice de la capa de coronas más cercano al centro del tramo.
//  4. Encía: vértices bajos a 4–14 mm de la línea, uno por cada lado (por fuera/por dentro, mitad derecha/izquierda).
// `rightHint` indica hacia dónde queda la derecha del paciente (en coordenadas del modelo): el primer diente de la
// lista (el más a la derecha del paciente) se ubica en ese extremo.

import { STD_WIDTH } from "./pontics";
import type { ToothMetric } from "./toothMetrics";
import type { Vec3 } from "./vec";

export interface AutoSeedInput {
  positions: Float32Array;
  /** Dirección que va de la arcada hacia la oclusión. */
  occlusal: Vec3;
  /** Hacia dónde queda la derecha del paciente (modelo). */
  rightHint: Vec3;
  /** Todos los dientes de la arcada en orden (derecha → izquierda del paciente), con los ausentes incluidos. */
  all: readonly number[];
  /** Dientes presentes (subconjunto de `all`, mismo orden). */
  present: readonly number[];
}

export interface AutoSeeds {
  /** Una semilla por diente presente, en el orden de `present`. */
  teeth: Vec3[];
  /** Por diente: la semilla central y dos más a ±¼ del ancho (para ocupar toda la corona). */
  teethMulti: Vec3[][];
  gum: Vec3[];
  /** Largo de la línea de la arcada (mm). */
  archLength: number;
}

const archOf = (fdi: number): "upper" | "lower" => (Math.floor(fdi / 10) <= 2 ? "upper" : "lower");
export const stdWidth = (fdi: number): number => STD_WIDTH[archOf(fdi)][fdi % 10] ?? 7;

const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a: Vec3): Vec3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

function percentile(sorted: number[], q: number): number {
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))))];
}

/** Punto de la poligonal (2D) a la distancia `s` desde el inicio; `poly` con largos acumulados `cum`. */
function at(poly: [number, number][], cum: number[], s: number): [number, number] {
  const t = Math.min(cum[cum.length - 1], Math.max(0, s));
  let lo = 0, hi = cum.length - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (cum[m] <= t) lo = m; else hi = m;
  }
  const seg = cum[hi] - cum[lo] || 1;
  const f = (t - cum[lo]) / seg;
  return [poly[lo][0] + (poly[hi][0] - poly[lo][0]) * f, poly[lo][1] + (poly[hi][1] - poly[lo][1]) * f];
}

export function autoSeeds(inp: AutoSeedInput): AutoSeeds {
  const up = norm(inp.occlusal);
  let e1 = norm([inp.rightHint[0] - up[0] * dot(inp.rightHint, up), inp.rightHint[1] - up[1] * dot(inp.rightHint, up), inp.rightHint[2] - up[2] * dot(inp.rightHint, up)]);
  if (!Number.isFinite(e1[0]) || Math.hypot(...e1) < 0.5) e1 = norm(cross(up, Math.abs(up[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]));
  const e2 = cross(up, e1);
  const nAll = inp.positions.length / 3;
  const stride = Math.max(1, Math.floor(nAll / 60000));
  const P: { a: number; b: number; h: number; i: number }[] = [];
  for (let i = 0; i < nAll; i += stride) {
    const p: Vec3 = [inp.positions[3 * i], inp.positions[3 * i + 1], inp.positions[3 * i + 2]];
    P.push({ a: dot(p, e1), b: dot(p, e2), h: dot(p, up), i });
  }
  if (P.length < 200) throw new Error("la malla tiene muy pocos puntos");
  const hs = P.map((p) => p.h).sort((x, y) => x - y);
  const hMax = percentile(hs, 0.995), hMin = percentile(hs, 0.005);
  const range = hMax - hMin;
  if (!(range > 2)) throw new Error("no se distingue la altura de las coronas");
  const crownBand = Math.min(5, 0.6 * range);
  const top = P.filter((p) => p.h >= hMax - crownBand);
  if (top.length < 50) throw new Error("no se encontraron coronas");

  // línea de la arcada
  let ca = 0, cb = 0;
  for (const p of top) { ca += p.a; cb += p.b; }
  ca /= top.length; cb /= top.length;
  const ang = top.map((p) => Math.atan2(p.b - cb, p.a - ca));
  const sortedA = [...ang].sort((x, y) => x - y);
  let gapAt = 0, gap = -1;
  for (let k = 0; k < sortedA.length; k++) {
    const next = k + 1 < sortedA.length ? sortedA[k + 1] : sortedA[0] + 2 * Math.PI;
    if (next - sortedA[k] > gap) { gap = next - sortedA[k]; gapAt = k; }
  }
  const startAng = gapAt + 1 < sortedA.length ? sortedA[gapAt + 1] : sortedA[0];
  const rel = ang.map((x) => { let d = x - startAng; while (d < 0) d += 2 * Math.PI; while (d >= 2 * Math.PI) d -= 2 * Math.PI; return d; });
  const angSpan = Math.max(...rel) || 1;
  const NB = 60;
  const sums = Array.from({ length: NB }, () => ({ a: 0, b: 0, n: 0 }));
  top.forEach((p, k) => {
    const bi = Math.min(NB - 1, Math.floor((rel[k] / angSpan) * NB));
    sums[bi].a += p.a; sums[bi].b += p.b; sums[bi].n++;
  });
  let poly: [number, number][] = sums.filter((s) => s.n >= 3).map((s) => [s.a / s.n, s.b / s.n]);
  if (poly.length < 5) throw new Error("no se pudo trazar la arcada");
  poly = poly.map((p, i) => {
    const q0 = poly[Math.max(0, i - 1)], q1 = poly[Math.min(poly.length - 1, i + 1)];
    return [(q0[0] + p[0] + q1[0]) / 3, (q0[1] + p[1] + q1[1]) / 3] as [number, number];
  });
  if (poly[0][0] < poly[poly.length - 1][0]) poly.reverse(); // el inicio = derecha del paciente
  // el promedio por tramos deja los extremos ~3 mm hacia adentro: se prolonga la línea en cada punta
  const ext = (a: [number, number], b: [number, number]): [number, number] => {
    const d = Math.hypot(a[0] - b[0], a[1] - b[1]) || 1;
    return [a[0] + ((a[0] - b[0]) / d) * 3, a[1] + ((a[1] - b[1]) / d) * 3];
  };
  poly = [ext(poly[0], poly[1]), ...poly, ext(poly[poly.length - 1], poly[poly.length - 2])];
  const cum = [0];
  for (let i = 1; i < poly.length; i++) cum.push(cum[i - 1] + Math.hypot(poly[i][0] - poly[i - 1][0], poly[i][1] - poly[i - 1][1]));
  const L = cum[cum.length - 1];

  // tramo de cada diente
  // se usa solo el tramo que va del primer al último diente presente (con los ausentes del medio incluidos)
  const iFirst = inp.all.indexOf(inp.present[0]), iLast = inp.all.indexOf(inp.present[inp.present.length - 1]);
  if (iFirst < 0 || iLast < iFirst) throw new Error("los dientes presentes no coinciden con la arcada");
  const span = inp.all.slice(iFirst, iLast + 1);
  const widths = span.map(stdWidth);
  const W = widths.reduce((s, w) => s + w, 0);
  // El largo de la línea (con las puntas prolongadas y la zona de las tuberosidades) sobrestima el ancho real de los dientes
  // y el error se acumula hacia atrás. Comparado con una segmentación manual de un maxilar real, la escala real fue ×1,04
  // (la del largo daba ×1,17: semillas hasta 10 mm corridas en los molares). Se usa ×1,06 como tope; si la arcada es
  // más chica que lo típico se achica.
  const sc = (globalThis as any).__SC ?? Math.min(1.06, Math.max(0.85, L / W));
  const start0 = (L - sc * W) / 2;
  // posición esperada de cada límite entre dientes y ajuste fino con los surcos (mínimos de altura de la capa de coronas)
  const expected: number[] = [start0];
  span.forEach((_, i) => expected.push(expected[i] + sc * widths[i]));
  const DS = 0.5;
  const ns = Math.floor(L / DS) + 1;
  const prof = new Float32Array(ns).fill(NaN);
  const samples: [number, number][] = [];
  for (let k = 0; k < ns; k++) samples.push(at(poly, cum, k * DS));
  const cell = 2.5;
  const grid = new Map<string, number[]>();
  top.forEach((p, i) => {
    const key = `${Math.floor(p.a / cell)},${Math.floor(p.b / cell)}`;
    (grid.get(key) ?? grid.set(key, []).get(key)!).push(i);
  });
  for (let k = 0; k < ns; k++) {
    const [qa, qb] = samples[k];
    let m = -Infinity;
    for (let da = -1; da <= 1; da++) for (let db = -1; db <= 1; db++) {
      for (const i of grid.get(`${Math.floor(qa / cell) + da},${Math.floor(qb / cell) + db}`) ?? []) {
        const p = top[i];
        if (Math.hypot(p.a - qa, p.b - qb) <= 2 && p.h > m) m = p.h;
      }
    }
    if (m > -Infinity) prof[k] = m;
  }
  const valid = Array.from(prof).filter((x) => Number.isFinite(x)).sort((x, y) => x - y);
  const hRef = valid.length ? valid[valid.length >> 1] : hMax;
  const bounds = expected.map((e, j) => {
    if (j === 0 || j === expected.length - 1) return e;
    const w = sc * Math.min(widths[j - 1], widths[j]);
    let best = e, bs = -Infinity;
    for (let d = -0.3 * w; d <= 0.3 * w + 1e-9; d += DS) {
      const k = Math.round((e + d) / DS);
      if (k < 0 || k >= ns || !Number.isFinite(prof[k])) continue;
      const score = hRef - prof[k] - 2 * (d / (0.25 * w)) ** 2;
      if (score > bs) { bs = score; best = e + d; }
    }
    return best;
  });
  for (let j = 1; j < bounds.length; j++) bounds[j] = Math.max(bounds[j], bounds[j - 1] + 3); // ancho mínimo 3 mm
  bounds[0] = Math.min(bounds[0], bounds[1] - sc * widths[0] * 0.8);
  bounds[bounds.length - 1] = Math.max(bounds[bounds.length - 1], bounds[bounds.length - 2] + sc * widths[widths.length - 1] * 0.8);
  const centers = new Map<number, number>();
  span.forEach((f, i) => centers.set(f, (bounds[i] + bounds[i + 1]) / 2));
  const seedNear = (q: [number, number], widthMm: number): Vec3 => {
    const rad = 0.35 * widthMm;
    let best = top[0], bd = Infinity, ma = 0, mb = 0, cnt = 0;
    for (const p of top) {
      const d = Math.hypot(p.a - q[0], p.b - q[1]);
      if (d <= rad) { ma += p.a; mb += p.b; cnt++; }
      if (d < bd) { bd = d; best = p; }
    }
    if (cnt > 0) {
      ma /= cnt; mb /= cnt;
      bd = Infinity;
      for (const p of top) {
        const d = Math.hypot(p.a - ma, p.b - mb);
        if (d <= rad && d < bd) { bd = d; best = p; }
      }
    }
    return [inp.positions[3 * best.i], inp.positions[3 * best.i + 1], inp.positions[3 * best.i + 2]] as Vec3;
  };
  const toothSeeds: Vec3[] = [];
  const toothMulti: Vec3[][] = [];
  for (const f of inp.present) {
    const s = centers.get(f);
    if (s === undefined) throw new Error(`el diente ${f} no está en la arcada`);
    const w = sc * stdWidth(f);
    const c = seedNear(at(poly, cum, s), w);
    toothSeeds.push(c);
    // semillas extra a ±¼ del ancho: el diente ocupa toda su corona antes de que la encía o el vecino la invadan
    const extra = [-0.25, 0.25].map((k) => seedNear(at(poly, cum, Math.min(L, Math.max(0, s + k * w))), 0.5 * w));
    // las muelas son grandes y su centro estimado es el menos fiable: con ellas una sola semilla
    toothMulti.push(f % 10 >= 6 ? [c] : [c, ...extra]);
  }

  // encía
  const lowCut = hMin + 0.4 * range;
  const cstep = Math.max(1, Math.floor(P.length / 20000));
  // por cada candidato: distancia a la línea y lado; se prueba primero lejos de los dientes (que la semilla no les robe
  // superficie) y se acerca solo si el modelo tiene poca encía
  const cand: { a: number; b: number; i: number; d: number; c: number }[] = [];
  for (let k = 0; k < P.length; k += cstep) {
    const p = P[k];
    if (p.h > lowCut) continue;
    let bd = Infinity, bi = 0;
    for (let j = 0; j < poly.length; j++) {
      const d = Math.hypot(p.a - poly[j][0], p.b - poly[j][1]);
      if (d < bd) { bd = d; bi = j; }
    }
    if (bd < 3.5 || bd > 20) continue;
    const rad: [number, number] = [poly[bi][0] - ca, poly[bi][1] - cb];
    const outside = (p.a - poly[bi][0]) * rad[0] + (p.b - poly[bi][1]) * rad[1] > 0;
    cand.push({ a: p.a, b: p.b, i: p.i, d: bd, c: (outside ? 0 : 2) + (bi < poly.length / 2 ? 0 : 1) });
  }
  let gum: Vec3[] = [];
  for (const [lo, hi] of [[8, 20], [6, 20], [3.5, 20]] as const) {
    gum = [];
    for (let c = 0; c < 4; c++) {
      const pts = cand.filter((x) => x.c === c && x.d >= lo && x.d <= hi);
      if (pts.length < 5) continue;
      const ma = pts.reduce((s, x) => s + x.a, 0) / pts.length, mb = pts.reduce((s, x) => s + x.b, 0) / pts.length;
      let best = pts[0], bd = Infinity;
      for (const q of pts) {
        const d = Math.hypot(q.a - ma, q.b - mb);
        if (d < bd) { bd = d; best = q; }
      }
      gum.push([inp.positions[3 * best.i], inp.positions[3 * best.i + 1], inp.positions[3 * best.i + 2]]);
    }
    if (gum.length >= 3) break;
  }
  if (gum.length < 2) throw new Error("no se encontró encía alrededor de los dientes");

  // Encía junto a las coronas: en escaneos reales la encía es una franja ancha y con pocas semillas lejanas los dientes
  // se desbordan sobre ella. Se agregan semillas cada ~3 mm a lo largo de la arcada, a cada lado (vestibular y lingual),
  // bien por debajo del margen gingival (un diente mide como mucho ~10 mm de corona).
  const dense = denseGum(P, poly, cum, hMax, inp.positions);
  return { teeth: toothSeeds, teethMulti: toothMulti, gum: [...gum, ...dense], archLength: L };
}

export interface Doubt {
  fdi: number;
  reason: string;
}

/** Dientes que conviene revisar a ojo: ancho fuera de lo normal o muy pocos puntos frente a los demás. */
export function doubtfulTeeth(metrics: readonly ToothMetric[]): Doubt[] {
  const out: Doubt[] = [];
  const counts = metrics.map((m) => m.vertexCount).sort((a, b) => a - b);
  const med = counts.length ? counts[counts.length >> 1] : 0;
  for (const m of metrics) {
    const std = stdWidth(m.fdi);
    const r = m.width / std;
    if (r < 0.6) out.push({ fdi: m.fdi, reason: "ancho muy chico" });
    else if (r > 1.5) out.push({ fdi: m.fdi, reason: "ancho muy grande" });
    else if (med > 0 && m.vertexCount < 0.25 * med) out.push({ fdi: m.fdi, reason: "muy pocos puntos" });
  }
  return out;
}

/** Semillas de encía a lo largo de la arcada, a ambos lados y por debajo del margen gingival. */
function denseGum(P: { a: number; b: number; h: number; i: number }[], poly: [number, number][], cum: number[], hMax: number, positions: ArrayLike<number>): Vec3[] {
  const L = cum[cum.length - 1];
  const out: Vec3[] = [];
  const STEP = 3;
  for (let s0 = 1; s0 < L - 1; s0 += STEP) {
    const [qa, qb] = at(poly, cum, s0);
    const [ra, rb] = at(poly, cum, Math.min(L, s0 + 1));
    const [la, lb] = at(poly, cum, Math.max(0, s0 - 1));
    let ta = ra - la, tb = rb - lb;
    const tn = Math.hypot(ta, tb) || 1;
    ta /= tn; tb /= tn;
    for (const side of [-1, 1]) {
      // normal lateral = tangente girada 90°
      const na = -tb * side, nb = ta * side;
      let best = -1, bs = Infinity;
      for (let k = 0; k < P.length; k++) {
        const p = P[k];
        if (p.h > hMax - 8) continue;
        const da = p.a - qa, db = p.b - qb;
        const along = da * ta + db * tb;
        if (along < -1.5 || along > 1.5) continue;
        const lat = da * na + db * nb;
        if (lat < 4 || lat > 10) continue;
        // preferimos lo más cercano a ~6 mm y a ~10 mm bajo el borde: encía segura sin irse al borde del modelo
        const score = Math.abs(lat - 6) + 0.3 * Math.abs(p.h - (hMax - 10));
        if (score < bs) { bs = score; best = k; }
      }
      if (best >= 0) {
        const i = P[best].i;
        out.push([positions[3 * i], positions[3 * i + 1], positions[3 * i + 2]]);
      }
    }
  }
  return out;
}

/**
 * Semillas de encía a lo largo de los dientes que la persona marcó a mano (en orden de la arcada).
 * Es la misma encía «densa» que usa la segmentación automática, pero siguiendo la línea que unen los clics.
 * Así «Marcar y segmentar» no depende de solo 4 puntos de encía.
 */
export function gumAlongPoints(positions: ArrayLike<number>, occlusal: Vec3, rightHint: Vec3, toothPoints: Vec3[]): Vec3[] {
  if (toothPoints.length < 3) return [];
  const up = norm(occlusal);
  let e1 = norm([rightHint[0] - up[0] * dot(rightHint, up), rightHint[1] - up[1] * dot(rightHint, up), rightHint[2] - up[2] * dot(rightHint, up)]);
  if (!Number.isFinite(e1[0]) || Math.hypot(...e1) < 0.5) e1 = norm(cross(up, Math.abs(up[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]));
  const e2 = cross(up, e1);
  const nAll = positions.length / 3;
  const stride = Math.max(1, Math.floor(nAll / 60000));
  const P: { a: number; b: number; h: number; i: number }[] = [];
  for (let i = 0; i < nAll; i += stride) {
    const q: Vec3 = [positions[3 * i], positions[3 * i + 1], positions[3 * i + 2]];
    P.push({ a: dot(q, e1), b: dot(q, e2), h: dot(q, up), i });
  }
  const hs = P.map((q) => q.h).sort((x, y) => x - y);
  const hMax = percentile(hs, 0.995);
  const poly: [number, number][] = toothPoints.map((q) => [dot(q, e1), dot(q, e2)]);
  const cum: number[] = [0];
  for (let k = 1; k < poly.length; k++) cum.push(cum[k - 1] + Math.hypot(poly[k][0] - poly[k - 1][0], poly[k][1] - poly[k - 1][1]));
  return denseGum(P, poly, cum, hMax, positions);
}
