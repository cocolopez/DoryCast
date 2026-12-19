// Geometría pura para armar modelos imprimibles: lazos de borde, triangulación de polígonos,
// casco convexo, desplazamiento de polígonos convexos y volumen/cierre de mallas.
// Sin three.js ni DOM, para probarlo en Node.

export type P2 = [number, number];
export type P3 = [number, number, number];

/** Malla en construcción: una "cáscara" = una superficie que debería quedar cerrada. */
export class Shell {
  readonly positions: number[] = [];
  readonly index: number[] = [];
  vertex(p: ArrayLike<number>): number {
    this.positions.push(p[0], p[1], p[2]);
    return this.positions.length / 3 - 1;
  }
  tri(a: number, b: number, c: number): void {
    this.index.push(a, b, c);
  }
  /** Cuadrilátero a-b-c-d (en ese orden alrededor) como dos triángulos. */
  quad(a: number, b: number, c: number, d: number): void {
    this.index.push(a, b, c, a, c, d);
  }
  get triangles(): number {
    return this.index.length / 3;
  }
}

/**
 * Lazos de borde (aristas usadas una sola vez) de una malla indexada, ordenados siguiendo el sentido
 * de los triángulos: la superficie queda a la izquierda de cada arista a→b.
 */
export function boundaryLoops(index: ArrayLike<number>, vertexCount: number): number[][] {
  const key = (a: number, b: number): number => a * vertexCount + b;
  const present = new Set<number>();
  for (let t = 0; t < index.length; t += 3) {
    for (let k = 0; k < 3; k++) present.add(key(index[t + k], index[t + ((k + 1) % 3)]));
  }
  const out = new Map<number, number[]>();
  for (let t = 0; t < index.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const a = index[t + k], b = index[t + ((k + 1) % 3)];
      if (a === b || present.has(key(b, a))) continue; // arista interior
      let l = out.get(a);
      if (!l) out.set(a, (l = []));
      l.push(b);
    }
  }
  const loops: number[][] = [];
  for (const [start, firsts] of out) {
    while (firsts.length) {
      const loop = [start];
      let cur = firsts.pop()!;
      let closed = false;
      for (let guard = 0; guard < 4_000_000; guard++) {
        if (cur === start) {
          closed = true;
          break;
        }
        loop.push(cur);
        const nxt = out.get(cur);
        if (!nxt || nxt.length === 0) break;
        cur = nxt.pop()!;
      }
      if (closed && loop.length >= 3) loops.push(loop);
    }
  }
  return loops;
}

/** Área con signo de un polígono (positiva si va en sentido antihorario). */
export function signedArea(pts: ArrayLike<P2>): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

/**
 * Triangula un polígono simple (sin agujeros) por recorte de orejas. Devuelve índices a `pts`.
 * Los triángulos salen en el sentido antihorario si el polígono es antihorario, y al revés si no.
 * Si el polígono es degenerado (autointersecciones), igual termina: recorta lo mejor que puede.
 */
export function triangulatePolygon(pts: P2[]): number[] {
  const n = pts.length;
  if (n < 3) return [];
  const ccw = signedArea(pts) >= 0;
  const order = Array.from({ length: n }, (_, i) => i);
  if (!ccw) order.reverse();
  const prev = new Int32Array(n), next = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    prev[i] = (i + n - 1) % n;
    next[i] = (i + 1) % n;
  }
  const P = (i: number): P2 => pts[order[i]];
  const cross = (a: P2, b: P2, c: P2): number => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const inTri = (p: P2, a: P2, b: P2, c: P2): boolean => cross(a, b, p) >= -1e-12 && cross(b, c, p) >= -1e-12 && cross(c, a, p) >= -1e-12;
  const tris: number[] = [];
  let remaining = n;
  let v = 0;
  let sinceClip = 0;
  while (remaining > 3) {
    const a = prev[v], b = v, c = next[v];
    const pa = P(a), pb = P(b), pc = P(c);
    let ear = cross(pa, pb, pc) > 1e-12;
    if (ear) {
      for (let w = next[c]; w !== a; w = next[w]) {
        const pw = P(w);
        if ((pw[0] === pa[0] && pw[1] === pa[1]) || (pw[0] === pb[0] && pw[1] === pb[1]) || (pw[0] === pc[0] && pw[1] === pc[1])) continue;
        if (inTri(pw, pa, pb, pc)) {
          ear = false;
          break;
        }
      }
    }
    if (ear || sinceClip > remaining * 2) {
      // (el segundo caso fuerza un recorte cuando no hay orejas "limpias": polígono degenerado)
      tris.push(order[a], order[b], order[c]);
      next[a] = c;
      prev[c] = a;
      remaining--;
      sinceClip = 0;
      v = c;
    } else {
      v = next[v];
      sinceClip++;
    }
  }
  const a = prev[v], c = next[v];
  tris.push(order[a], order[v], order[c]);
  if (!ccw) {
    // se triangularon al revés: devolver con el sentido del polígono original
    for (let i = 0; i < tris.length; i += 3) {
      const t = tris[i + 1];
      tris[i + 1] = tris[i + 2];
      tris[i + 2] = t;
    }
  }
  return tris;
}

/** Casco convexo (antihorario) por la cadena monótona. */
export function convexHull(points: P2[]): P2[] {
  const pts = points.slice().sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  if (pts.length < 3) return pts;
  const cross = (o: P2, a: P2, b: P2): number => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: P2[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: P2[] = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

/**
 * Desplaza hacia afuera (d > 0) o adentro (d < 0) todos los lados de un polígono convexo antihorario.
 * Devuelve null si al achicar se colapsa.
 */
export function offsetConvex(poly: P2[], d: number): P2[] | null {
  const n = poly.length;
  const lines: { p: P2; dir: P2 }[] = [];
  for (let i = 0; i < n; i++) {
    const a = poly[i], b = poly[(i + 1) % n];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const l = Math.hypot(dx, dy);
    if (l < 1e-9) continue;
    const ux = dx / l, uy = dy / l;
    // normal hacia afuera de un polígono antihorario = (uy, −ux)
    lines.push({ p: [a[0] + uy * d, a[1] - ux * d], dir: [ux, uy] });
  }
  const out: P2[] = [];
  for (let i = 0; i < lines.length; i++) {
    const L1 = lines[(i + lines.length - 1) % lines.length], L2 = lines[i];
    const den = L1.dir[0] * L2.dir[1] - L1.dir[1] * L2.dir[0];
    if (Math.abs(den) < 1e-9) {
      out.push(L2.p);
      continue;
    }
    const t = ((L2.p[0] - L1.p[0]) * L2.dir[1] - (L2.p[1] - L1.p[1]) * L2.dir[0]) / den;
    out.push([L1.p[0] + L1.dir[0] * t, L1.p[1] + L1.dir[1] * t]);
  }
  if (d < 0 && (signedArea(out) <= 0 || signedArea(out) > signedArea(poly))) return null;
  return out;
}

/** Volumen con signo (mm³ si la malla está en mm); positivo si los triángulos miran hacia afuera. */
export function signedVolume(positions: ArrayLike<number>, index: ArrayLike<number>): number {
  let v = 0;
  for (let t = 0; t < index.length; t += 3) {
    const a = 3 * index[t], b = 3 * index[t + 1], c = 3 * index[t + 2];
    v +=
      (positions[a] * (positions[b + 1] * positions[c + 2] - positions[b + 2] * positions[c + 1]) -
        positions[a + 1] * (positions[b] * positions[c + 2] - positions[b + 2] * positions[c]) +
        positions[a + 2] * (positions[b] * positions[c + 1] - positions[b + 1] * positions[c])) /
      6;
  }
  return v;
}

/** ¿Cada arista dirigida aparece una vez y su inversa otra vez? (superficie cerrada y orientable). Devuelve las aristas que fallan. */
export function openEdges(index: ArrayLike<number>, vertexCount: number): number {
  const count = new Map<number, number>();
  const key = (a: number, b: number): number => a * vertexCount + b;
  for (let t = 0; t < index.length; t += 3)
    for (let k = 0; k < 3; k++) {
      const a = index[t + k], b = index[t + ((k + 1) % 3)];
      count.set(key(a, b), (count.get(key(a, b)) ?? 0) + 1);
    }
  let bad = 0;
  for (const [k, c] of count) {
    const a = Math.floor(k / vertexCount), b = k % vertexCount;
    if (c !== 1 || count.get(key(b, a)) !== 1) bad++;
  }
  return bad;
}
