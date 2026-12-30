// Segmentación por contorno: la persona recorre el borde del diente sobre el modelo (puntos de contacto y surco gingival, por vestibular
// y por palatino) y el programa une esos puntos con caminos sobre la superficie y rellena el diente entero.
//
// 1. Cada punto marcado se pega al vértice más cercano de la malla.
// 2. Puntos consecutivos (y el último con el primero) se unen con el camino más corto sobre las aristas; el costo favorece los surcos
//    (zonas cóncavas) y penaliza las crestas, para que el camino siga el surco y no corte por encima del diente.
// 3. El camino cerrado divide la superficie en dos lados: el diente es el lado más chico.

import { Vec3 } from "./vec";

export interface ContourResult {
  /** Vértices del diente (incluye el contorno). */
  vertices: number[];
  /** Vértices del camino cerrado. */
  loop: number[];
  /** `cerrado`: el contorno rodeaba el diente; `oclusal`: era una línea abierta y se llenó desde ella hacia oclusal. */
  mode?: "cerrado" | "oclusal";
}

export interface ContourError { error: string }

export interface ContourOptions {
  /** Distancia máxima (mm) entre un punto marcado y la malla; los más lejanos se descartan. */
  snapMm?: number;
  /** Peso de la curvatura en el costo del camino (0 = camino más corto puro). */
  curvatureWeight?: number;
  /** Dirección oclusal (hacia donde apuntan las puntas de los dientes). Con ella, un contorno abierto (solo el borde de la encía por un lado) se completa hacia oclusal. */
  occlusal?: Vec3;
  /** Vértices que no se pueden tomar (por ejemplo los de otros dientes ya segmentados). Solo se usa al completar hacia oclusal. */
  exclude?: ArrayLike<number>;
}

function vertexNormals(P: ArrayLike<number>, I: ArrayLike<number>): Float32Array {
  const n = new Float32Array(P.length);
  for (let f = 0; f < I.length; f += 3) {
    const a = I[f] * 3, b = I[f + 1] * 3, c = I[f + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const o of [a, b, c]) { n[o] += nx; n[o + 1] += ny; n[o + 2] += nz; }
  }
  for (let i = 0; i < n.length; i += 3) {
    const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1;
    n[i] /= l; n[i + 1] /= l; n[i + 2] /= l;
  }
  return n;
}

/** Adyacencia en formato compacto (CSR). */
function adjacency(nv: number, I: ArrayLike<number>): { start: Int32Array; to: Int32Array } {
  const deg = new Int32Array(nv + 1);
  for (let f = 0; f < I.length; f += 3) for (let k = 0; k < 3; k++) { deg[I[f + k] + 1] += 2; }
  for (let i = 0; i < nv; i++) deg[i + 1] += deg[i];
  const fill = deg.slice(0, nv);
  const to = new Int32Array(deg[nv]);
  for (let f = 0; f < I.length; f += 3)
    for (let k = 0; k < 3; k++) {
      const a = I[f + k], b = I[f + (k + 1) % 3];
      to[fill[a]++] = b;
      to[fill[b]++] = a;
    }
  return { start: deg, to };
}

class MinHeap {
  private k: number[] = [];
  private v: number[] = [];
  get size(): number { return this.k.length; }
  push(key: number, val: number): void {
    this.k.push(key); this.v.push(val);
    let i = this.k.length - 1;
    while (i > 0) { const p = (i - 1) >> 1; if (this.k[p] <= this.k[i]) break; this.sw(i, p); i = p; }
  }
  pop(): [number, number] {
    const top: [number, number] = [this.k[0], this.v[0]];
    const lk = this.k.pop()!, lv = this.v.pop()!;
    if (this.k.length) {
      this.k[0] = lk; this.v[0] = lv;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < this.k.length && this.k[l] < this.k[m]) m = l;
        if (r < this.k.length && this.k[r] < this.k[m]) m = r;
        if (m === i) break;
        this.sw(i, m); i = m;
      }
    }
    return top;
  }
  private sw(a: number, b: number): void { [this.k[a], this.k[b]] = [this.k[b], this.k[a]]; [this.v[a], this.v[b]] = [this.v[b], this.v[a]]; }
}

export function fillContour(positions: ArrayLike<number>, index: ArrayLike<number>, anchors: readonly Vec3[], opt: ContourOptions = {}): ContourResult | ContourError {
  const nv = positions.length / 3;
  const snapMm = opt.snapMm ?? 2;
  const W = opt.curvatureWeight ?? 3;
  // 1) pegar los puntos a vértices
  const picked: number[] = [];
  for (const a of anchors) {
    let best = -1, bd = Infinity;
    for (let v = 0; v < nv; v++) {
      const dx = positions[3 * v] - a[0], dy = positions[3 * v + 1] - a[1], dz = positions[3 * v + 2] - a[2];
      const d = dx * dx + dy * dy + dz * dz;
      if (d < bd) { bd = d; best = v; }
    }
    if (best >= 0 && Math.sqrt(bd) <= snapMm && picked[picked.length - 1] !== best) picked.push(best);
  }
  if (picked.length > 1 && picked[0] === picked[picked.length - 1]) picked.pop();
  if (picked.length < 3) return { error: "Marcá al menos 3 puntos sobre el modelo para cerrar el contorno." };

  const nrm = vertexNormals(positions, index);
  const { start, to } = adjacency(nv, index);
  const edgeCost = (a: number, b: number): number => {
    const ex = positions[3 * b] - positions[3 * a], ey = positions[3 * b + 1] - positions[3 * a + 1], ez = positions[3 * b + 2] - positions[3 * a + 2];
    const len = Math.hypot(ex, ey, ez) || 1e-9;
    // curvatura aproximada a lo largo de la arista: >0 convexo (cresta), <0 cóncavo (surco)
    const k = ((nrm[3 * b] - nrm[3 * a]) * ex + (nrm[3 * b + 1] - nrm[3 * a + 1]) * ey + (nrm[3 * b + 2] - nrm[3 * a + 2]) * ez) / (len * len);
    return len * Math.min(4, Math.max(0.3, 1 + W * k));
  };

  // 2) camino más corto entre puntos consecutivos
  const dist = new Float64Array(nv);
  const prev = new Int32Array(nv);
  const path = (src: number, dst: number): number[] | null => {
    dist.fill(Infinity); prev.fill(-1);
    dist[src] = 0;
    const h = new MinHeap();
    h.push(0, src);
    while (h.size) {
      const [d, u] = h.pop();
      if (d > dist[u]) continue;
      if (u === dst) break;
      for (let e = start[u]; e < start[u + 1]; e++) {
        const w = to[e], nd = d + edgeCost(u, w);
        if (nd < dist[w]) { dist[w] = nd; prev[w] = u; h.push(nd, w); }
      }
    }
    if (!isFinite(dist[dst])) return null;
    const out: number[] = [];
    for (let v = dst; v !== -1; v = prev[v]) out.push(v);
    return out.reverse();
  };
  const blocked = new Uint8Array(nv);
  const loop: number[] = [];
  // ¿Contorno cerrado o línea abierta? Cerrado si el último punto queda cerca del primero (como un paso más entre puntos).
  let open = false;
  if (opt.occlusal) {
    const dd = (a: number, b: number): number => Math.hypot(positions[3 * a] - positions[3 * b], positions[3 * a + 1] - positions[3 * b + 1], positions[3 * a + 2] - positions[3 * b + 2]);
    let tot = 0;
    for (let i = 0; i + 1 < picked.length; i++) tot += dd(picked[i], picked[i + 1]);
    const mean = tot / Math.max(1, picked.length - 1);
    open = dd(picked[0], picked[picked.length - 1]) > Math.max(2.5, 1.8 * mean);
  }
  if (open) return fillOpen(positions, nv, start, to, picked, path, opt, blocked, nrm);
  for (let i = 0; i < picked.length; i++) {
    const p = path(picked[i], picked[(i + 1) % picked.length]);
    if (!p) return { error: "Dos puntos del contorno no están conectados en la superficie." };
    for (const v of p) if (!blocked[v]) { blocked[v] = 1; loop.push(v); }
  }

  // 3) componentes de lo que queda fuera del camino
  const comp = new Int32Array(nv).fill(-1);
  const sizes: number[] = [];
  const stack: number[] = [];
  for (let s = 0; s < nv; s++) {
    if (blocked[s] || comp[s] >= 0) continue;
    const id = sizes.length;
    let n = 0;
    comp[s] = id; stack.push(s);
    while (stack.length) {
      const u = stack.pop()!;
      n++;
      for (let e = start[u]; e < start[u + 1]; e++) { const w = to[e]; if (!blocked[w] && comp[w] < 0) { comp[w] = id; stack.push(w); } }
    }
    sizes.push(n);
  }
  const minSize = Math.max(30, Math.floor(nv * 0.003));
  const real = sizes.map((n, id) => ({ n, id })).filter((c) => c.n >= minSize);
  if (real.length < 2 && opt.occlusal) return fillOpen(positions, nv, start, to, picked, path, opt, new Uint8Array(nv), nrm); // no cerró: se toma como línea abierta
  if (real.length < 2) return { error: "El contorno no quedó cerrado alrededor del diente: tiene que rodearlo por completo (vestibular y palatino)." };
  real.sort((a, b) => a.n - b.n);
  const inside = real[0].id;
  const vertices: number[] = [];
  for (let v = 0; v < nv; v++) if (blocked[v] || comp[v] === inside) vertices.push(v);
  return { vertices, loop, mode: "cerrado" };
}

/**
 * Línea abierta sobre el borde de la encía: el diente es todo lo que está del lado oclusal de la línea.
 * Se une la línea con caminos sobre la superficie (es la barrera) y se inunda desde justo arriba de ella, limitando por
 * · un cilindro alrededor del eje oclusal que pasa por el centro de la línea (radio = lo que se extiende la línea, más margen),
 * · una altura mínima (el punto más bajo de la línea, con un poco de tolerancia) y
 * · los vértices que no se pueden tomar (otros dientes).
 */
function fillOpen(
  P: ArrayLike<number>, nv: number, start: Int32Array, to: Int32Array, picked: number[],
  path: (a: number, b: number) => number[] | null, opt: ContourOptions, blocked: Uint8Array, nrm: Float32Array,
): ContourResult | ContourError {
  const u = opt.occlusal!;
  const ul = Math.hypot(u[0], u[1], u[2]) || 1;
  const ux = u[0] / ul, uy = u[1] / ul, uz = u[2] / ul;
  const hOf = (v: number): number => P[3 * v] * ux + P[3 * v + 1] * uy + P[3 * v + 2] * uz;
  const line: number[] = [];
  for (let i = 0; i + 1 < picked.length; i++) {
    const p = path(picked[i], picked[i + 1]);
    if (!p) return { error: "Dos puntos del contorno no están conectados en la superficie." };
    for (const v of p) if (!blocked[v]) { blocked[v] = 1; line.push(v); }
  }
  // centro de la línea
  let cx = 0, cy = 0, cz = 0;
  for (const v of line) { cx += P[3 * v]; cy += P[3 * v + 1]; cz += P[3 * v + 2]; }
  cx /= line.length; cy /= line.length; cz /= line.length;
  let hMin = Infinity;
  for (const v of line) hMin = Math.min(hMin, hOf(v));
  const hFloor = hMin - 0.4;
  // Caja horizontal: a lo largo de la línea (mesio-distal) solo lo que ocupa la línea, así no se come a los vecinos; hacia adentro
  // de la arcada, hasta una profundidad proporcional al largo de la línea (el diente es tan profundo como ancho, más o menos).
  const first = picked[0], last = picked[picked.length - 1];
  let mx = P[3 * last] - P[3 * first], my = P[3 * last + 1] - P[3 * first + 1], mz = P[3 * last + 2] - P[3 * first + 2];
  const ma = mx * ux + my * uy + mz * uz;
  mx -= ma * ux; my -= ma * uy; mz -= ma * uz;
  const ml = Math.hypot(mx, my, mz) || 1;
  mx /= ml; my /= ml; mz /= ml;
  // hacia adentro = perpendicular a la cuerda y al eje oclusal, del lado del centro de la malla
  let ix = my * uz - mz * uy, iy = mz * ux - mx * uz, iz = mx * uy - my * ux;
  let gx = 0, gy = 0, gz = 0;
  for (let v = 0; v < nv; v++) { gx += P[3 * v]; gy += P[3 * v + 1]; gz += P[3 * v + 2]; }
  gx = gx / nv - cx; gy = gy / nv - cy; gz = gz / nv - cz;
  if (gx * ix + gy * iy + gz * iz < 0) { ix = -ix; iy = -iy; iz = -iz; }
  let tMin = Infinity, tMax = -Infinity;
  for (const v of line) {
    const t = (P[3 * v] - cx) * mx + (P[3 * v + 1] - cy) * my + (P[3 * v + 2] - cz) * mz;
    tMin = Math.min(tMin, t); tMax = Math.max(tMax, t);
  }
  const span = tMax - tMin;
  tMin -= 0.8; tMax += 0.8;
  const depth = Math.max(7, 1.15 * span);
  const inBox = (v: number): boolean => {
    const dx = P[3 * v] - cx, dy = P[3 * v + 1] - cy, dz = P[3 * v + 2] - cz;
    const t = dx * mx + dy * my + dz * mz, d = dx * ix + dy * iy + dz * iz;
    return t >= tMin && t <= tMax && d >= -3 && d <= depth;
  };
  // Surcos: vértices claramente cóncavos (el surco de la encía del otro lado, los surcos entre dientes). Frenan la inundación.
  const T = (globalThis as { __CT?: number }).__CT ?? 0.6;
  const groove = new Uint8Array(nv);
  for (let v = 0; v < nv; v++) {
    let acc = 0, n = 0;
    for (let e = start[v]; e < start[v + 1]; e++) {
      const w = to[e];
      const ex = P[3 * w] - P[3 * v], ey = P[3 * w + 1] - P[3 * v + 1], ez = P[3 * w + 2] - P[3 * v + 2];
      const l2 = ex * ex + ey * ey + ez * ez || 1e-9;
      acc += ((nrm[3 * w] - nrm[3 * v]) * ex + (nrm[3 * w + 1] - nrm[3 * v + 1]) * ey + (nrm[3 * w + 2] - nrm[3 * v + 2]) * ez) / l2;
      n++;
    }
    if (n && acc / n < -T) groove[v] = 1;
  }
  const ok = (v: number): boolean => !blocked[v] && !groove[v] && hOf(v) >= hFloor && inBox(v) && !(opt.exclude && opt.exclude[v]);
  const seen = new Uint8Array(nv);
  const stack: number[] = [];
  for (const l of line)
    for (let e = start[l]; e < start[l + 1]; e++) {
      const w = to[e];
      if (!seen[w] && ok(w) && hOf(w) > hOf(l) + 0.02) { seen[w] = 1; stack.push(w); }
    }
  if (!stack.length) return { error: "No encontré diente hacia oclusal de la línea. Revisá que la línea siga el borde de la encía." };
  const out: number[] = [];
  while (stack.length) {
    const v = stack.pop()!;
    out.push(v);
    for (let e = start[v]; e < start[v + 1]; e++) {
      const w = to[e];
      if (!seen[w] && ok(w)) { seen[w] = 1; stack.push(w); }
    }
  }
  // el surco que frenó la inundación forma parte del borde del diente: se suma una vuelta de surco pegada a lo tomado
  const inSet = new Uint8Array(nv);
  for (const v of out) inSet[v] = 1;
  const rim: number[] = [];
  for (const v of out)
    for (let e = start[v]; e < start[v + 1]; e++) {
      const w = to[e];
      if (groove[w] && !inSet[w] && !blocked[w] && hOf(w) >= hFloor && inBox(w) && !(opt.exclude && opt.exclude[w])) { inSet[w] = 1; rim.push(w); }
    }
  const vertices = [...out, ...rim, ...line];
  if (vertices.length < 30) return { error: "La zona que quedó es muy chica. Marcá la línea sobre el borde de la encía, del lado de la corona." };
  return { vertices, loop: line, mode: "oclusal" };
}
