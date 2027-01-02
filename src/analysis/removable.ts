// Retenedor removible (placa tipo Hawley): placa de acrílico sobre el paladar / lingual de la arcada + arco vestibular.
//
// La placa se arma desde la propia malla de la arcada: se toma el parche del lado lingual/palatino (encía y paladar hasta
// `extentMm` de los dientes, más el tercio cervical lingual de cada diente), se separa de la superficie lo que haga falta
// para que salga por la dirección de remoción (alivio de zonas retentivas, el «block-out» de cera) y se le da espesor.
// Es una forma de partida para revisar, imprimir o llevar al laboratorio: no incluye ganchos ni tornillo de expansión y la
// decisión clínica (extensión, alivios, alambre) es del profesional.

import type { PreparedMesh } from "./undercut";
import { vertexDepth } from "./undercut";
import { MIN_TOOTH_VERTICES, type ToothMetric } from "./toothMetrics";
import { planRetainer, type RetainerPath } from "./retainer";
import type { Vec3 } from "./vec";

export interface PlateOptions {
  /** Espesor del acrílico (mm). */
  thicknessMm?: number;
  /** Separación mínima entre la placa y el modelo (mm): holgura para que asiente y salga. */
  reliefMm?: number;
  /** Hasta dónde llega la placa desde los dientes (mm, en el plano oclusal). */
  extentMm?: number;
  /** Cuánto de la cara lingual de cada diente cubre, medido desde el margen gingival (mm). */
  coverMm?: number;
  /** Aliviar las zonas retentivas (block-out). */
  blockout?: boolean;
  /** Máximo alivio por vértice (mm). */
  blockCapMm?: number;
  /** Aplana la cara externa de lo que mira hacia oclusal (férula de superficie plana). `crownDir` apunta de la encía hacia el borde de los dientes. */
  flatten?: { crownDir: Vec3 };
  /** Conservar todas las piezas conexas del parche (férula: un diente por pieza si el escaneo las separa). */
  allComponents?: boolean;
}

export interface PlateResult {
  positions: Float32Array;
  index: Uint32Array;
  /** Vértices del parche (sin contar el espesor). */
  patchVertices: number;
  /** Área de la cara que apoya (mm²). */
  areaMm2: number;
  /** Alivio máximo aplicado (mm). */
  maxReliefMm: number;
  /** Vértices del parche con alivio mayor a 0,05 mm. */
  relievedVertices: number;
  /** Bordes abiertos que quedaron sin cerrar (0 = pieza cerrada). */
  openEdges: number;
}

const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a: Vec3): Vec3 => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/** Vértices de la malla que entran en la placa (lado lingual/palatino de la arcada). */
export function plateMask(
  positions: ArrayLike<number>,
  labels: ArrayLike<number>,
  metrics: readonly ToothMetric[],
  crownDir: Vec3,
  opts: PlateOptions = {},
): Uint8Array | null {
  const extent = opts.extentMm ?? 20, cover = opts.coverMm ?? 3;
  const up = unit(crownDir);
  const teeth = metrics.filter((m) => m.vertexCount >= MIN_TOOTH_VERTICES);
  if (teeth.length < 4) return null;
  const n = labels.length;
  const flat = (p: Vec3): Vec3 => { const h = dot(p, up); return [p[0] - up[0] * h, p[1] - up[1] * h, p[2] - up[2] * h]; };
  const cf = teeth.map((t) => flat(t.centroid));
  const center = cf.reduce<Vec3>((a, c) => [a[0] + c[0] / cf.length, a[1] + c[1] / cf.length, a[2] + c[2] / cf.length], [0, 0, 0]);
  // margen gingival de cada diente: la altura más baja de sus vértices (la corona apunta hacia `up`)
  const margin = new Map<number, number>();
  for (let v = 0; v < n; v++) {
    const l = labels[v];
    if (l <= 0) continue;
    const h = positions[3 * v] * up[0] + positions[3 * v + 1] * up[1] + positions[3 * v + 2] * up[2];
    const cur = margin.get(l);
    if (cur === undefined || h < cur) margin.set(l, h);
  }
  const mask = new Uint8Array(n);
  for (let v = 0; v < n; v++) {
    const p: Vec3 = [positions[3 * v], positions[3 * v + 1], positions[3 * v + 2]];
    const fp = flat(p);
    // diente más cercano en el plano oclusal
    let bi = 0, bd = Infinity;
    for (let i = 0; i < cf.length; i++) {
      const d = Math.hypot(fp[0] - cf[i][0], fp[1] - cf[i][1], fp[2] - cf[i][2]);
      if (d < bd) { bd = d; bi = i; }
    }
    const out = unit([cf[bi][0] - center[0], cf[bi][1] - center[1], cf[bi][2] - center[2]]);
    const side = (fp[0] - cf[bi][0]) * out[0] + (fp[1] - cf[bi][1]) * out[1] + (fp[2] - cf[bi][2]) * out[2];
    if (side > 0) continue; // vestibular al centro del diente más cercano
    if (bd > extent) continue;
    const l = labels[v];
    if (l > 0) {
      const h = dot(p, up);
      if (h - (margin.get(l) ?? h) > cover) continue; // solo el tercio cervical de la cara lingual
    }
    mask[v] = 1;
  }
  return mask;
}

/**
 * Arma la placa. `mesh` es la arcada preparada (normales hacia afuera); `index` sus triángulos.
 * `removalDir` = hacia dónde sale la placa (hacia donde mira la superficie de masticación).
 */
export function buildPlate(
  mesh: PreparedMesh,
  index: ArrayLike<number>,
  mask: Uint8Array,
  removalDir: Vec3,
  opts: PlateOptions = {},
): PlateResult {
  const thick = opts.thicknessMm ?? 1.5, relief = opts.reliefMm ?? 0.1, cap = opts.blockCapMm ?? 2.5;
  const r = unit(removalDir);
  // triángulos con los tres vértices en la máscara → componente conexa más grande
  const tris: number[] = [];
  for (let t = 0; t < index.length; t += 3) if (mask[index[t]] && mask[index[t + 1]] && mask[index[t + 2]]) tris.push(index[t], index[t + 1], index[t + 2]);
  const keep = opts.allComponents ? tris : largestTriComponent(tris);
  if (keep.length < 3) throw new Error("No hay superficie suficiente para la placa: revisá la segmentación y la orientación arriba/abajo.");
  // vértices usados → compactar
  const remap = new Map<number, number>();
  const orig: number[] = [];
  for (const v of keep) if (!remap.has(v)) { remap.set(v, orig.length); orig.push(v); }
  const nv = orig.length;
  const P = mesh.positions, N = mesh.normals;
  const relief0 = new Float32Array(nv);
  let maxRelief = 0, relieved = 0;
  for (let i = 0; i < nv; i++) {
    let d = relief;
    if (opts.blockout !== false) d += vertexDepth(mesh, orig[i], r, cap);
    relief0[i] = d;
  }
  // suaviza el alivio entre vecinos (evita escalones por vértice)
  const nb: number[][] = Array.from({ length: nv }, () => []);
  for (let t = 0; t < keep.length; t += 3) {
    const a = remap.get(keep[t])!, b = remap.get(keep[t + 1])!, c = remap.get(keep[t + 2])!;
    nb[a].push(b, c); nb[b].push(a, c); nb[c].push(a, b);
  }
  // suaviza el alivio: nunca menos que el 60 % del de un vecino (evita escalones vértice a vértice)
  const relief1 = new Float32Array(nv);
  for (let i = 0; i < nv; i++) {
    let m = relief0[i];
    for (const j of nb[i]) m = Math.max(m, relief0[j] * 0.6);
    relief1[i] = m;
  }
  relief0.set(relief1);
  const pos = new Float32Array(nv * 6);
  for (let i = 0; i < nv; i++) {
    const v = orig[i], d = relief0[i];
    if (d - relief > maxRelief) maxRelief = d - relief;
    if (d - relief > 0.05) relieved++;
    for (let k = 0; k < 3; k++) {
      const base = P[3 * v + k], nn = N[3 * v + k];
      pos[3 * i + k] = base + nn * d;                 // cara interna (apoya sobre el modelo)
      pos[3 * (nv + i) + k] = base + nn * (d + thick); // cara externa
    }
  }
  if (opts.flatten) {
    // cara externa de lo que mira hacia oclusal: se sube hasta un plano común (el de la cúspide más alta más el espesor)
    const cd = unit(opts.flatten.crownDir);
    const occl: number[] = [];
    let plane = -Infinity;
    for (let i = 0; i < nv; i++) {
      const v = orig[i];
      if (N[3 * v] * cd[0] + N[3 * v + 1] * cd[1] + N[3 * v + 2] * cd[2] < 0.45) continue;
      occl.push(i);
      const o = nv + i;
      plane = Math.max(plane, pos[3 * o] * cd[0] + pos[3 * o + 1] * cd[1] + pos[3 * o + 2] * cd[2]);
    }
    for (const i of occl) {
      const o = nv + i;
      const h = pos[3 * o] * cd[0] + pos[3 * o + 1] * cd[1] + pos[3 * o + 2] * cd[2];
      for (let k = 0; k < 3; k++) pos[3 * o + k] += cd[k] * (plane - h);
    }
  }
  const idx: number[] = [];
  let area = 0;
  const edges = new Map<string, [number, number, number]>(); // arista → [a, b, cantidad]
  for (let t = 0; t < keep.length; t += 3) {
    const a = remap.get(keep[t])!, b = remap.get(keep[t + 1])!, c = remap.get(keep[t + 2])!;
    idx.push(nv + a, nv + b, nv + c); // externa, mismo sentido (hacia afuera)
    idx.push(a, c, b);                // interna, invertida
    const ux = P[3 * orig[b]] - P[3 * orig[a]], uy = P[3 * orig[b] + 1] - P[3 * orig[a] + 1], uz = P[3 * orig[b] + 2] - P[3 * orig[a] + 2];
    const vx = P[3 * orig[c]] - P[3 * orig[a]], vy = P[3 * orig[c] + 1] - P[3 * orig[a] + 1], vz = P[3 * orig[c] + 2] - P[3 * orig[a] + 2];
    area += 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
    for (const [x, y] of [[a, b], [b, c], [c, a]] as const) {
      const k = x < y ? `${x}_${y}` : `${y}_${x}`;
      const e = edges.get(k);
      if (e) e[2]++; else edges.set(k, [x, y, 1]);
    }
  }
  // pared lateral en las aristas de borde (las que tienen un solo triángulo)
  for (const [x, y, n] of edges.values()) {
    if (n !== 1) continue;
    idx.push(x, y, nv + y, x, nv + y, nv + x);
  }
  // aristas no manifold (más de 2 triángulos) cuentan como abiertas
  let open = 0;
  for (const [, , n] of edges.values()) if (n > 2) open++;
  return { positions: pos, index: Uint32Array.from(idx), patchVertices: nv, areaMm2: area, maxReliefMm: maxRelief, relievedVertices: relieved, openEdges: open };
}

/** Componente conexa (por vértices compartidos) con más triángulos. */
function largestTriComponent(tris: number[]): number[] {
  const nt = tris.length / 3;
  if (!nt) return [];
  const parent = new Map<number, number>();
  const find = (x: number): number => { let r = x; while (parent.get(r) !== r) r = parent.get(r)!; let c = x; while (c !== r) { const n = parent.get(c)!; parent.set(c, r); c = n; } return r; };
  for (const v of tris) if (!parent.has(v)) parent.set(v, v);
  for (let t = 0; t < tris.length; t += 3) {
    const a = find(tris[t]);
    for (const v of [tris[t + 1], tris[t + 2]]) { const b = find(v); if (a !== b) parent.set(b, a); }
  }
  const count = new Map<number, number>();
  for (let t = 0; t < tris.length; t += 3) { const r = find(tris[t]); count.set(r, (count.get(r) ?? 0) + 1); }
  let best = -1, bc = 0;
  for (const [r, c] of count) if (c > bc) { bc = c; best = r; }
  const out: number[] = [];
  for (let t = 0; t < tris.length; t += 3) if (find(tris[t]) === best) out.push(tris[t], tris[t + 1], tris[t + 2]);
  return out;
}

export interface LabialBow { path: RetainerPath; points: Vec3[]; lengthMm: number }

/** Arco vestibular de canino a canino con dos colas que bajan hacia la placa (orientativo: el doblado final es del técnico). */
export function planLabialBow(
  positions: ArrayLike<number>,
  labels: ArrayLike<number>,
  metrics: readonly ToothMetric[],
  upper: boolean,
  crownDir: Vec3,
  opts: { dropMm?: number; offsetMm?: number; tailMm?: number } = {},
): LabialBow | null {
  const path = planRetainer(positions, labels, metrics, upper, crownDir, { side: "labial", dropMm: opts.dropMm ?? 5, offsetMm: opts.offsetMm ?? 0.5 });
  if (path.points.length < 4) return null;
  const down = unit([-crownDir[0], -crownDir[1], -crownDir[2]]);
  const tail = opts.tailMm ?? 8;
  const a = path.points[0], b = path.points[path.points.length - 1];
  const t0: Vec3 = [a[0] + down[0] * tail, a[1] + down[1] * tail, a[2] + down[2] * tail];
  const t1: Vec3 = [b[0] + down[0] * tail, b[1] + down[1] * tail, b[2] + down[2] * tail];
  const points = [t0, ...path.points, t1];
  let lengthMm = 0;
  for (let i = 1; i < points.length; i++) lengthMm += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1], points[i][2] - points[i - 1][2]);
  return { path, points, lengthMm };
}

/**
 * Vértices que cubre una férula oclusal: la parte de cada diente segmentado que está a menos de `coverMm` de su punto más alto
 * (cara oclusal y un borde vestibular/lingual para que retenga). `crownDir` apunta de la encía hacia el borde de los dientes.
 */
export function splintMask(positions: ArrayLike<number>, labels: ArrayLike<number>, crownDir: Vec3, coverMm = 4): Uint8Array | null {
  const up = unit(crownDir);
  const n = labels.length;
  const top = new Map<number, number>();
  for (let v = 0; v < n; v++) {
    const l = labels[v];
    if (l <= 0) continue;
    const h = positions[3 * v] * up[0] + positions[3 * v + 1] * up[1] + positions[3 * v + 2] * up[2];
    const c = top.get(l);
    if (c === undefined || h > c) top.set(l, h);
  }
  if (top.size < 4) return null;
  const mask = new Uint8Array(n);
  for (let v = 0; v < n; v++) {
    const l = labels[v];
    if (l <= 0) continue;
    const h = positions[3 * v] * up[0] + positions[3 * v + 1] * up[1] + positions[3 * v + 2] * up[2];
    if (top.get(l)! - h <= coverMm) mask[v] = 1;
  }
  return mask;
}
