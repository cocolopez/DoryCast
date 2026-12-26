// Simplificación de mallas por colapso de aristas con métrica de error cuádrico (Garland–Heckbert), simplificada:
// el vértice resultante es uno de los dos extremos o el punto medio (el de menor error), los bordes abiertos se conservan
// y se rechaza todo colapso que dé vuelta triángulos o rompa la topología (condición del enlace).

export interface DecimateOptions {
  /** Error máximo permitido (mm de distancia a los planos originales). */
  maxError: number;
  /** Mínimo de triángulos a conservar (fracción de los originales). */
  minRatio?: number;
}

export interface DecimateResult { positions: number[]; index: number[]; before: number; after: number }

type Q = Float64Array; // 10 coeficientes de la cuádrica simétrica

function planeQ(n: [number, number, number], d: number, w: number): Q {
  const [a, b, c] = n;
  return Float64Array.from([a * a, a * b, a * c, a * d, b * b, b * c, b * d, c * c, c * d, d * d].map((x) => x * w));
}
function evalQ(q: Q, x: number, y: number, z: number): number {
  return q[0] * x * x + 2 * q[1] * x * y + 2 * q[2] * x * z + 2 * q[3] * x + q[4] * y * y + 2 * q[5] * y * z + 2 * q[6] * y + q[7] * z * z + 2 * q[8] * z + q[9];
}

export function decimate(positions: ArrayLike<number>, index: ArrayLike<number>, opt: DecimateOptions): DecimateResult {
  const nv = positions.length / 3, nf = index.length / 3;
  const P = Float64Array.from(positions as ArrayLike<number>);
  const F = Int32Array.from(index as ArrayLike<number>);
  const alive = new Uint8Array(nf).fill(1);
  const vAlive = new Uint8Array(nv).fill(1);
  const ver = new Int32Array(nv);
  const Qv: Q[] = Array.from({ length: nv }, () => new Float64Array(10));
  const faces: Set<number>[] = Array.from({ length: nv }, () => new Set<number>());
  const normalOf = (f: number, pa = F[3 * f], pb = F[3 * f + 1], pc = F[3 * f + 2], ov = -1, ox = 0, oy = 0, oz = 0): [number, number, number] => {
    const g = (v: number, k: number): number => (v === ov ? [ox, oy, oz][k] : P[3 * v + k]);
    const ux = g(pb, 0) - g(pa, 0), uy = g(pb, 1) - g(pa, 1), uz = g(pb, 2) - g(pa, 2);
    const wx = g(pc, 0) - g(pa, 0), wy = g(pc, 1) - g(pa, 1), wz = g(pc, 2) - g(pa, 2);
    return [uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx];
  };
  const edgeCount = new Map<number, number>();
  const ek = (a: number, b: number): number => (a < b ? a * nv + b : b * nv + a);
  for (let f = 0; f < nf; f++) {
    const [a, b, c] = [F[3 * f], F[3 * f + 1], F[3 * f + 2]];
    for (const v of [a, b, c]) faces[v].add(f);
    for (const [x, y] of [[a, b], [b, c], [c, a]]) edgeCount.set(ek(x, y), (edgeCount.get(ek(x, y)) ?? 0) + 1);
    const n = normalOf(f);
    const len = Math.hypot(n[0], n[1], n[2]);
    if (len < 1e-18) continue;
    const u: [number, number, number] = [n[0] / len, n[1] / len, n[2] / len];
    const d = -(u[0] * P[3 * a] + u[1] * P[3 * a + 1] + u[2] * P[3 * a + 2]);
    const q = planeQ(u, d, len / 2);
    for (const v of [a, b, c]) for (let k = 0; k < 10; k++) Qv[v][k] += q[k];
  }
  const boundary = new Uint8Array(nv);
  for (const [k, c] of edgeCount) if (c === 1) { boundary[Math.floor(k / nv)] = 1; boundary[k % nv] = 1; }
  // bordes abiertos: plano perpendicular a la cara que pasa por la arista, con mucho peso, para que el borde no se «coma» hacia adentro
  for (let f = 0; f < nf; f++) {
    const n = normalOf(f), nl = Math.hypot(n[0], n[1], n[2]);
    if (nl < 1e-18) continue;
    const un: [number, number, number] = [n[0] / nl, n[1] / nl, n[2] / nl];
    for (let k = 0; k < 3; k++) {
      const a = F[3 * f + k], b = F[3 * f + (k + 1) % 3];
      if (edgeCount.get(ek(a, b)) !== 1) continue;
      const ex = P[3 * b] - P[3 * a], ey = P[3 * b + 1] - P[3 * a + 1], ez = P[3 * b + 2] - P[3 * a + 2];
      const el = Math.hypot(ex, ey, ez) || 1;
      const m: [number, number, number] = [un[1] * ez / el - un[2] * ey / el, un[2] * ex / el - un[0] * ez / el, un[0] * ey / el - un[1] * ex / el];
      const ml = Math.hypot(...m) || 1;
      const u2: [number, number, number] = [m[0] / ml, m[1] / ml, m[2] / ml];
      const q = planeQ(u2, -(u2[0] * P[3 * a] + u2[1] * P[3 * a + 1] + u2[2] * P[3 * a + 2]), 100 * el * el);
      for (const v of [a, b]) for (let i = 0; i < 10; i++) Qv[v][i] += q[i];
    }
  }

  const neighbors = (v: number): Set<number> => {
    const s = new Set<number>();
    for (const f of faces[v]) for (let k = 0; k < 3; k++) { const w = F[3 * f + k]; if (w !== v) s.add(w); }
    return s;
  };
  const sumQ = (a: number, b: number): Q => { const q = new Float64Array(10); for (let k = 0; k < 10; k++) q[k] = Qv[a][k] + Qv[b][k]; return q; };
  /** Mejor posición de colapso y su costo. */
  const cost = (a: number, b: number): { c: number; p: [number, number, number] } => {
    const q = sumQ(a, b);
    const cand: [number, number, number][] = [];
    const pa: [number, number, number] = [P[3 * a], P[3 * a + 1], P[3 * a + 2]], pb: [number, number, number] = [P[3 * b], P[3 * b + 1], P[3 * b + 2]];
    if (!boundary[a] || !boundary[b]) {
      if (!boundary[b]) cand.push(pa); // b se mueve a a
      if (!boundary[a]) cand.push(pb);
      if (!boundary[a] && !boundary[b]) cand.push([(pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2, (pa[2] + pb[2]) / 2]);
    } else cand.push(pa, pb);
    let best = Infinity, bp = pa;
    for (const p of cand) { const e = evalQ(q, p[0], p[1], p[2]); if (e < best) { best = e; bp = p; } }
    return { c: Math.max(0, best), p: bp };
  };

  // montículo mínimo
  type E = { c: number; a: number; b: number; va: number; vb: number };
  const heap: E[] = [];
  const push = (e: E): void => {
    heap.push(e);
    let i = heap.length - 1;
    while (i > 0) { const p = (i - 1) >> 1; if (heap[p].c <= heap[i].c) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; }
  };
  const pop = (): E => {
    const top = heap[0], last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < heap.length && heap[l].c < heap[m].c) m = l;
        if (r < heap.length && heap[r].c < heap[m].c) m = r;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i], heap[m]];
        i = m;
      }
    }
    return top;
  };
  const enqueue = (a: number, b: number): void => { const { c } = cost(a, b); push({ c, a, b, va: ver[a], vb: ver[b] }); };
  for (const k of edgeCount.keys()) enqueue(Math.floor(k / nv), k % nv);

  const maxC = opt.maxError * opt.maxError;
  let liveF = nf;
  const minF = Math.floor(nf * (opt.minRatio ?? 0.05));
  while (heap.length && liveF > Math.max(minF, 8)) {
    const e = pop();
    if (e.c > maxC) break;
    const { a, b } = e;
    if (!vAlive[a] || !vAlive[b] || ver[a] !== e.va || ver[b] !== e.vb) continue;
    const { p, c } = cost(a, b);
    if (c > maxC) continue;
    // condición del enlace: los vecinos comunes deben ser exactamente los opuestos a la arista
    const shared = [...faces[a]].filter((f) => faces[b].has(f));
    if (shared.length === 0) continue;
    const na = neighbors(a), nb = neighbors(b);
    let common = 0;
    for (const w of na) if (nb.has(w)) common++;
    if (common !== shared.length) continue;
    // sin dar vuelta triángulos ni dejarlos casi nulos
    let ok = true;
    for (const [from, to] of [[a, b], [b, a]] as const) {
      void to;
      for (const f of faces[from]) {
        if (shared.includes(f)) continue;
        const [x, y, z] = [F[3 * f], F[3 * f + 1], F[3 * f + 2]];
        const n0 = normalOf(f), n1 = normalOf(f, x, y, z, from, p[0], p[1], p[2]);
        const l0 = Math.hypot(...n0), l1 = Math.hypot(...n1);
        if (l1 < 1e-12 || (l0 > 0 && (n0[0] * n1[0] + n0[1] * n1[1] + n0[2] * n1[2]) / (l0 * l1) < 0.2)) { ok = false; break; }
      }
      if (!ok) break;
    }
    if (!ok) continue;
    // colapso: b y a pasan a ser a en la posición p
    // las caras de a que se mueven también cambian: se mueve a → p
    P[3 * a] = p[0]; P[3 * a + 1] = p[1]; P[3 * a + 2] = p[2];
    for (const f of shared) { alive[f] = 0; liveF--; for (let k = 0; k < 3; k++) faces[F[3 * f + k]].delete(f); }
    for (const f of [...faces[b]]) {
      for (let k = 0; k < 3; k++) if (F[3 * f + k] === b) F[3 * f + k] = a;
      faces[a].add(f);
    }
    faces[b].clear();
    vAlive[b] = 0;
    boundary[a] = boundary[a] || boundary[b] ? 1 : 0;
    Qv[a] = sumQ(a, b);
    ver[a]++;
    for (const w of neighbors(a)) enqueue(a, w);
  }
  const map = new Int32Array(nv).fill(-1);
  const outP: number[] = [], outI: number[] = [];
  for (let f = 0; f < nf; f++) {
    if (!alive[f]) continue;
    for (let k = 0; k < 3; k++) {
      const v = F[3 * f + k];
      if (map[v] < 0) { map[v] = outP.length / 3; outP.push(P[3 * v], P[3 * v + 1], P[3 * v + 2]); }
      outI.push(map[v]);
    }
  }
  return { positions: outP, index: outI, before: nf, after: outI.length / 3 };
}
