// Segmentación semiautomática de dientes sobre la malla de una arcada.
//
// Método: "watershed" geodésico con semillas.
//  1. Se sueldan los vértices duplicados (los STL repiten vértices por triángulo).
//  2. Se calcula la concavidad en cada arista a partir de las normales de sus
//     extremos: los surcos entre dientes y el margen gingival son cóncavos.
//  3. Desde cada semilla (un punto por diente + varios en la encía) se expande un
//     frente con Dijkstra. Cruzar una zona cóncava cuesta mucho más que recorrer
//     una superficie lisa, así que los frentes se encuentran en los surcos.
//     El frente de la encía avanza más rápido (gumSpeed) para que cubra las zonas
//     lejanas de sus semillas.
//  4. Limpieza: filtro de mayoría y descarte de islas desconectadas de la semilla.
//
// No depende del DOM ni de three.js: corre igual en un Web Worker o en Node.

import type { Vec3 } from "./vec";
import { normalize } from "./vec";

/** label > 0: número FDI del diente; label 0: encía. */
export interface SegSeed {
  label: number;
  point: Vec3;
}

export interface SegOptions {
  /** Peso de la concavidad en el costo de una arista (mayor = surcos más difíciles de cruzar). */
  concavityWeight: number;
  /** Tope de concavidad por arista (1/mm), para que el ruido no domine. */
  maxConcavity: number;
  /** Multiplicador de costo del frente de la encía (menor = avanza más rápido). */
  gumSpeed: number;
  /** Un diente no puede extenderse más de esta distancia (mm) desde su semilla. */
  reachMm: number;
  /** Pasadas del filtro de mayoría sobre las etiquetas. */
  smoothIterations: number;
  /** Pasadas de suavizado de normales antes de medir la concavidad. */
  normalSmoothing: number;
  /** Recorta cada diente a una altura de corona razonable sobre su borde incisal/oclusal (el resto pasa a encía). */
  crownClip: boolean;
}

/** Superficie máxima (mm²) de un parche de encía rodeado por un solo diente para considerarlo un hueco. */
const MAX_HOLE_MM2 = 30;

export const DEFAULT_SEG_OPTIONS: SegOptions = {
  concavityWeight: 25,
  maxConcavity: 4,
  gumSpeed: 0.35,
  reachMm: 16,
  smoothIterations: 2,
  normalSmoothing: 1,
  crownClip: false,
};

/** Altura clínica máxima de la corona (mm) según el tipo de diente FDI, con un poco de margen. */
export function maxCrownHeight(fdi: number): number {
  const k = fdi % 10;
  return k <= 2 ? 10.5 : k === 3 ? 11 : k <= 5 ? 9 : 8.5;
}

export interface SegInput {
  /** xyz de cada vértice original. */
  positions: Float32Array;
  /** Triángulos (índices); null = tripletas consecutivas de vértices. */
  index: Uint32Array | null;
  seeds: SegSeed[];
  /** Dirección que va de la arcada hacia la oclusión (la cara oclusal "mira" hacia allá). */
  occlusal: Vec3;
  options?: Partial<SegOptions>;
}

export interface SegResult {
  /** Etiqueta por vértice original: FDI del diente o 0 (encía / sin asignar). */
  labels: Int16Array;
  weldedVertices: number;
  triangles: number;
  /** true si hubo que invertir las normales (malla con orientación contraria). */
  flippedNormals: boolean;
  /** Separación media entre vértices (mm): raíz del área por vértice. Sirve para corregir las medidas. */
  spacing: number;
}

// ---------------------------------------------------------------------------
// Soldado de vértices
// ---------------------------------------------------------------------------

const WELD_SCALE = 1000; // 0,001 mm

/** Une vértices con la misma posición (cuantizada a 0,001 mm). */
export function weldVertices(positions: Float32Array): { map: Int32Array; count: number; pos: Float32Array } {
  const n = positions.length / 3;
  let cap = 1;
  while (cap < n * 2) cap <<= 1;
  const mask = cap - 1;
  const slot = new Int32Array(cap).fill(-1);
  const q = new Int32Array(n * 3);
  const pos = new Float32Array(n * 3);
  const map = new Int32Array(n);
  let count = 0;
  for (let v = 0; v < n; v++) {
    const x = Math.round(positions[3 * v] * WELD_SCALE) | 0;
    const y = Math.round(positions[3 * v + 1] * WELD_SCALE) | 0;
    const z = Math.round(positions[3 * v + 2] * WELD_SCALE) | 0;
    let h = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) & mask;
    for (;;) {
      const id = slot[h];
      if (id < 0) {
        slot[h] = count;
        q[3 * count] = x;
        q[3 * count + 1] = y;
        q[3 * count + 2] = z;
        pos[3 * count] = positions[3 * v];
        pos[3 * count + 1] = positions[3 * v + 1];
        pos[3 * count + 2] = positions[3 * v + 2];
        map[v] = count++;
        break;
      }
      if (q[3 * id] === x && q[3 * id + 1] === y && q[3 * id + 2] === z) {
        map[v] = id;
        break;
      }
      h = (h + 1) & mask;
    }
  }
  return { map, count, pos: pos.slice(0, count * 3) };
}

// ---------------------------------------------------------------------------
// Grafo de la malla
// ---------------------------------------------------------------------------

interface Graph {
  n: number;
  pos: Float32Array;
  tris: Int32Array;
  adjStart: Int32Array;
  adj: Int32Array;
}

function buildGraph(positions: Float32Array, index: Uint32Array | null): { graph: Graph; map: Int32Array } {
  if (positions.length % 3 !== 0) throw new Error("Las posiciones deben ser tripletas xyz");
  const nOrig = positions.length / 3;
  const { map, count, pos } = weldVertices(positions);
  const nt = index ? Math.floor(index.length / 3) : Math.floor(nOrig / 3);
  const raw = new Int32Array(nt * 3);
  let valid = 0;
  for (let t = 0; t < nt; t++) {
    const i0 = index ? index[3 * t] : 3 * t;
    const i1 = index ? index[3 * t + 1] : 3 * t + 1;
    const i2 = index ? index[3 * t + 2] : 3 * t + 2;
    if (i0 >= nOrig || i1 >= nOrig || i2 >= nOrig) throw new Error("Índice de triángulo fuera de rango");
    const a = map[i0];
    const b = map[i1];
    const c = map[i2];
    if (a === b || b === c || a === c) continue; // triángulo degenerado
    raw[3 * valid] = a;
    raw[3 * valid + 1] = b;
    raw[3 * valid + 2] = c;
    valid++;
  }
  const tris = raw.slice(0, valid * 3);

  const adjStart = new Int32Array(count + 1);
  for (let t = 0; t < valid; t++) {
    adjStart[tris[3 * t] + 1] += 2;
    adjStart[tris[3 * t + 1] + 1] += 2;
    adjStart[tris[3 * t + 2] + 1] += 2;
  }
  for (let i = 0; i < count; i++) adjStart[i + 1] += adjStart[i];
  const cursor = adjStart.slice(0, count);
  const adj = new Int32Array(adjStart[count]);
  for (let t = 0; t < valid; t++) {
    const a = tris[3 * t];
    const b = tris[3 * t + 1];
    const c = tris[3 * t + 2];
    adj[cursor[a]++] = b;
    adj[cursor[a]++] = c;
    adj[cursor[b]++] = a;
    adj[cursor[b]++] = c;
    adj[cursor[c]++] = a;
    adj[cursor[c]++] = b;
  }
  return { graph: { n: count, pos, tris, adjStart, adj }, map };
}

/**
 * Normales por vértice (promedio ponderado por área). Si la mayor parte del
 * área mira en contra de la dirección oclusal, la malla está "al revés" y se
 * invierten todas: la concavidad depende del sentido de las normales.
 */
function computeNormals(g: Graph, occlusal: Vec3, smoothing: number): { normals: Float32Array; flipped: boolean; area: number } {
  const nrm = new Float32Array(g.n * 3);
  const { pos, tris } = g;
  let facing = 0;
  let area2 = 0;
  for (let t = 0; t < tris.length; t += 3) {
    const a = tris[t] * 3;
    const b = tris[t + 1] * 3;
    const c = tris[t + 2] * 3;
    const e1x = pos[b] - pos[a], e1y = pos[b + 1] - pos[a + 1], e1z = pos[b + 2] - pos[a + 2];
    const e2x = pos[c] - pos[a], e2y = pos[c + 1] - pos[a + 1], e2z = pos[c + 2] - pos[a + 2];
    const cx = e1y * e2z - e1z * e2y;
    const cy = e1z * e2x - e1x * e2z;
    const cz = e1x * e2y - e1y * e2x;
    facing += cx * occlusal[0] + cy * occlusal[1] + cz * occlusal[2];
    area2 += Math.sqrt(cx * cx + cy * cy + cz * cz);
    for (const v of [a, b, c]) {
      nrm[v] += cx;
      nrm[v + 1] += cy;
      nrm[v + 2] += cz;
    }
  }
  const flipped = facing < 0;
  const sign = flipped ? -1 : 1;
  const normalize = (arr: Float32Array, k: number): void => {
    for (let i = 0; i < g.n; i++) {
      const x = arr[3 * i] * k, y = arr[3 * i + 1] * k, z = arr[3 * i + 2] * k;
      const l = Math.sqrt(x * x + y * y + z * z) || 1;
      arr[3 * i] = x / l;
      arr[3 * i + 1] = y / l;
      arr[3 * i + 2] = z / l;
    }
  };
  normalize(nrm, sign);

  let cur = nrm;
  for (let it = 0; it < smoothing; it++) {
    const next = new Float32Array(g.n * 3);
    for (let v = 0; v < g.n; v++) {
      let x = cur[3 * v], y = cur[3 * v + 1], z = cur[3 * v + 2];
      for (let e = g.adjStart[v]; e < g.adjStart[v + 1]; e++) {
        const u = g.adj[e] * 3;
        x += cur[u];
        y += cur[u + 1];
        z += cur[u + 2];
      }
      next[3 * v] = x;
      next[3 * v + 1] = y;
      next[3 * v + 2] = z;
    }
    normalize(next, 1);
    cur = next;
  }
  return { normals: cur, flipped, area: area2 / 2 };
}

// ---------------------------------------------------------------------------
// Cola de prioridad (montículo binario)
// ---------------------------------------------------------------------------

class MinHeap {
  private k: number[] = [];
  private v: number[] = [];
  lastKey = 0;

  get size(): number {
    return this.k.length;
  }

  push(key: number, val: number): void {
    const k = this.k, v = this.v;
    let i = k.length;
    k.push(key);
    v.push(val);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[p] <= key) break;
      k[i] = k[p];
      v[i] = v[p];
      i = p;
    }
    k[i] = key;
    v[i] = val;
  }

  /** Devuelve el valor de menor clave; su clave queda en lastKey. */
  pop(): number {
    const k = this.k, v = this.v;
    const top = v[0];
    this.lastKey = k[0];
    const lk = k.pop()!;
    const lv = v.pop()!;
    const n = k.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && k[c + 1] < k[c]) c++;
        if (k[c] >= lk) break;
        k[i] = k[c];
        v[i] = v[c];
        i = c;
      }
      k[i] = lk;
      v[i] = lv;
    }
    return top;
  }
}

// ---------------------------------------------------------------------------
// Algoritmo principal
// ---------------------------------------------------------------------------

function nearestVertex(g: Graph, p: Vec3): number {
  let best = 0;
  let bd = Infinity;
  for (let v = 0; v < g.n; v++) {
    const dx = g.pos[3 * v] - p[0], dy = g.pos[3 * v + 1] - p[1], dz = g.pos[3 * v + 2] - p[2];
    const d = dx * dx + dy * dy + dz * dz;
    if (d < bd) {
      bd = d;
      best = v;
    }
  }
  return best;
}

function majorityFilter(lab: Int16Array, g: Graph, locked: Uint8Array, iterations: number): Int16Array {
  let cur = lab;
  const cl: number[] = [];
  const cc: number[] = [];
  for (let it = 0; it < iterations; it++) {
    const next = cur.slice();
    for (let v = 0; v < g.n; v++) {
      if (locked[v]) continue;
      const s = g.adjStart[v], e = g.adjStart[v + 1];
      if (e - s < 3) continue;
      cl.length = 0;
      cc.length = 0;
      for (let k = s; k < e; k++) {
        const l = cur[g.adj[k]];
        const at = cl.indexOf(l);
        if (at < 0) {
          cl.push(l);
          cc.push(1);
        } else cc[at]++;
      }
      let bi = 0;
      for (let i = 1; i < cl.length; i++) if (cc[i] > cc[bi]) bi = i;
      if (cl[bi] !== cur[v] && cc[bi] * 2 > e - s) next[v] = cl[bi];
    }
    cur = next;
  }
  return cur;
}

/** Reasigna al diente con más vecinos a los vértices de encía que tocan dos dientes distintos. */
function closeInterdentalGaps(lab: Int16Array, g: Graph): Int16Array {
  const next = lab.slice();
  const ids: number[] = [];
  const cnt: number[] = [];
  for (let v = 0; v < g.n; v++) {
    if (lab[v] !== 0) continue;
    ids.length = 0;
    cnt.length = 0;
    for (let e = g.adjStart[v]; e < g.adjStart[v + 1]; e++) {
      const l = lab[g.adj[e]];
      if (l <= 0) continue;
      const at = ids.indexOf(l);
      if (at < 0) {
        ids.push(l);
        cnt.push(1);
      } else cnt[at]++;
    }
    if (ids.length < 2) continue;
    let bi = 0;
    for (let i = 1; i < ids.length; i++) if (cnt[i] > cnt[bi]) bi = i;
    next[v] = ids[bi];
  }
  return next;
}

export function segmentTeeth(input: SegInput): SegResult {
  const opt: SegOptions = { ...DEFAULT_SEG_OPTIONS, ...(input.options ?? {}) };
  const teethSeeds = input.seeds.filter((s) => s.label > 0);
  if (teethSeeds.length === 0) throw new Error("Falta al menos una semilla de diente");
  // Un diente puede tener varias semillas (puntos de la misma corona); cada una debe quedar conectada a su región.
  if (!input.seeds.some((s) => s.label === 0)) throw new Error("Falta al menos una semilla de encía");

  const { graph: g, map } = buildGraph(input.positions, input.index);
  if (g.n === 0 || g.tris.length === 0) throw new Error("La malla no tiene triángulos válidos");
  const { normals, flipped, area } = computeNormals(g, input.occlusal, opt.normalSmoothing);

  // --- Dijkstra multifuente ---
  const best = new Float64Array(g.n).fill(Infinity);
  const geo = new Float32Array(g.n);
  const lab = new Int16Array(g.n).fill(-1);
  const heap = new MinHeap();
  const seedVertex: number[] = [];
  for (const s of input.seeds) {
    const v = nearestVertex(g, s.point);
    seedVertex.push(v);
    best[v] = 0;
    lab[v] = s.label;
    heap.push(0, v);
  }

  const { pos, adjStart, adj } = g;
  const w = opt.concavityWeight;
  while (heap.size > 0) {
    const v = heap.pop();
    const c = heap.lastKey;
    if (c > best[v]) continue;
    const L = lab[v];
    const speed = L === 0 ? opt.gumSpeed : 1;
    const px = pos[3 * v], py = pos[3 * v + 1], pz = pos[3 * v + 2];
    const nx = normals[3 * v], ny = normals[3 * v + 1], nz = normals[3 * v + 2];
    for (let e = adjStart[v]; e < adjStart[v + 1]; e++) {
      const u = adj[e];
      const dx = pos[3 * u] - px, dy = pos[3 * u + 1] - py, dz = pos[3 * u + 2] - pz;
      const len2 = dx * dx + dy * dy + dz * dz;
      if (len2 === 0) continue;
      const len = Math.sqrt(len2);
      // Positivo = cóncavo (las normales convergen), 0 si es llano o convexo.
      let conc = ((nx - normals[3 * u]) * dx + (ny - normals[3 * u + 1]) * dy + (nz - normals[3 * u + 2]) * dz) / len2;
      if (conc < 0) conc = 0;
      else if (conc > opt.maxConcavity) conc = opt.maxConcavity;
      const nc = c + len * (1 + w * conc) * speed;
      if (nc < best[u]) {
        best[u] = nc;
        lab[u] = L;
        geo[u] = geo[v] + len;
        heap.push(nc, u);
      }
    }
  }

  // Alcance máximo: un diente no se extiende indefinidamente.
  for (let v = 0; v < g.n; v++) if (lab[v] > 0 && geo[v] > opt.reachMm) lab[v] = 0;
  for (let v = 0; v < g.n; v++) if (lab[v] < 0) lab[v] = 0;

  // --- Limpieza ---
  const locked = new Uint8Array(g.n);
  for (const v of seedVertex) locked[v] = 1;
  let out = majorityFilter(lab, g, locked, opt.smoothIterations);

  // Cierra los huecos finos: un vértice de "encía" rodeado por dos dientes distintos
  // es el fondo de un surco interdental, no encía; pasa al diente con más vecinos.
  out = closeInterdentalGaps(out, g);

  // Huecos: un parche de «encía» chico rodeado por un solo diente (una mancha en medio de la corona) es parte del diente.
  if (opt.crownClip) {
    const maxVerts = Math.max(20, Math.round(MAX_HOLE_MM2 / (area / g.n)));
    const seen = new Uint8Array(g.n);
    const stack: number[] = [];
    for (let s0 = 0; s0 < g.n; s0++) {
      if (out[s0] !== 0 || seen[s0]) continue;
      const comp: number[] = [s0];
      seen[s0] = 1;
      stack.push(s0);
      let owner = -1, mixed = false;
      while (stack.length) {
        const v = stack.pop()!;
        for (let e = adjStart[v]; e < adjStart[v + 1]; e++) {
          const u = adj[e];
          if (out[u] === 0) {
            if (!seen[u]) {
              seen[u] = 1;
              comp.push(u);
              stack.push(u);
            }
          } else if (owner === -1) owner = out[u];
          else if (owner !== out[u]) mixed = true;
        }
      }
      if (comp.length > maxVerts) continue; // demasiado grande: es la encía de verdad
      if (!mixed && owner > 0) for (const v of comp) out[v] = owner;
    }
  }

  // Corona: en escaneos reales la encía vestibular sube mucho y el diente se desborda sobre ella aunque haya un surco.
  // Se mide la altura de cada diente sobre su borde incisal/oclusal (percentil 97, resistente a picos) y lo que quede
  // más abajo que la corona clínica máxima vuelve a ser encía.
  if (opt.crownClip) {
    const ou = normalize(input.occlusal);
    const byLabel = new Map<number, number[]>();
    for (let v = 0; v < g.n; v++) {
      const L = out[v];
      if (L <= 0) continue;
      let a = byLabel.get(L);
      if (!a) byLabel.set(L, (a = []));
      a.push(v);
    }
    const hOf = (v: number): number => pos[3 * v] * ou[0] + pos[3 * v + 1] * ou[1] + pos[3 * v + 2] * ou[2];
    for (const [L, ids] of byLabel) {
      const hs = ids.map(hOf).sort((a, b) => a - b);
      const top = hs[Math.min(hs.length - 1, Math.floor(hs.length * 0.97))];
      const cut = top - maxCrownHeight(L);
      for (const v of ids) if (hOf(v) < cut) out[v] = 0;
    }
  }

  // Cada diente conserva solo la parte conectada a su semilla.
  const queue = new Int32Array(g.n);
  const keep = new Uint8Array(g.n);
  input.seeds.forEach((s, i) => {
    if (s.label <= 0) return;
    const start = seedVertex[i];
    out[start] = s.label;
    let head = 0, tail = 0;
    queue[tail++] = start;
    keep[start] = 1;
    while (head < tail) {
      const v = queue[head++];
      for (let e = adjStart[v]; e < adjStart[v + 1]; e++) {
        const u = adj[e];
        if (!keep[u] && out[u] === s.label) {
          keep[u] = 1;
          queue[tail++] = u;
        }
      }
    }
  });
  for (let v = 0; v < g.n; v++) if (out[v] > 0 && !keep[v]) out[v] = 0;

  const labels = new Int16Array(input.positions.length / 3);
  for (let v = 0; v < labels.length; v++) labels[v] = out[map[v]];
  return { labels, weldedVertices: g.n, triangles: g.tris.length / 3, flippedNormals: flipped, spacing: Math.sqrt(area / g.n) };
}
