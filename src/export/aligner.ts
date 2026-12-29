// Alineador de una etapa: cáscara de espesor fijo que copia los dientes (con ataches y pónticos) en la posición de esa etapa,
// recortada siguiendo la encía. Método: campo con signo sobre una grilla + marching cubes (el mismo de las guías, `meshFromField`).
//
//  - Un solo BVH con todas las piezas (dientes, ataches, pónticos) ya movidas; cada cara recuerda a qué diente pertenece.
//  - Cáscara: entre `clearance` y `clearance + thickness` mm de la superficie, hacia afuera.
//  - Recorte: se conserva lo que está por encima de la altura del margen gingival de ese diente (el punto más cercano del borde
//    del diente, ya movido) más el desplazamiento global y el propio del diente. Estilo «recto»: altura media del margen del diente.
// Todo en mm, en las coordenadas del modelo. ORIENTATIVO: sin compensación de termoformado ni de contracción de impresión.

import { Vector3 } from "three";
import { Vec3 } from "../analysis/vec";
import { boundaryLoops, openEdges, signedVolume } from "./geometry";
import { decimate } from "./decimate";
import { buildBvh, dilateAxis, meshFromField, signed } from "../idb/tray";
import type { TrayResult } from "../idb/tray";

export type TrimStyle = "festoneado" | "recto";

export interface AlignerOptions {
  /** Espesor de la cáscara (mm). */
  thickness: number;
  /** Holgura entre el diente y el alineador (mm). */
  clearance: number;
  voxel: number;
  /** Error máximo (mm) al simplificar la malla final; 0 = sin simplificar. */
  simplify?: number;
  /** Cuánto se sube el recorte sobre el margen gingival (mm; negativo = baja sobre la encía). */
  offset: number;
  style: TrimStyle;
  /** Ajuste propio de cada diente (mm), se suma al global. */
  toothOffset: Record<number, number>;
}

export const DEFAULT_ALIGNER: AlignerOptions = { thickness: 0.5, clearance: 0.05, voxel: 0.22, simplify: 0.02, offset: 0.5, style: "festoneado", toothOffset: {} };

export interface AlignerSolid {
  /** Diente al que pertenece (0 = póntico, sin margen propio). */
  fdi: number;
  /** Posiciones ya en la posición de la etapa; triángulos con las normales hacia afuera. */
  positions: ArrayLike<number>;
  index: ArrayLike<number>;
  /** ¿Es un diente (malla abierta con borde gingival)? Si no, es un atache o un póntico (cerrado). */
  tooth: boolean;
}

export interface AlignerResult extends TrayResult {
  /** Altura mínima de la malla sobre la dirección oclusal (mm), para controlar el recorte. */
  minHeight: number;
  warnings: string[];
}

export interface Progress {
  cancelled?: boolean;
}

/** Vértices del borde gingival de un diente: el lazo de borde más largo de su malla abierta. */
export function marginVertices(index: ArrayLike<number>, vertexCount: number): number[] {
  const loops = boundaryLoops(index, vertexCount);
  if (loops.length === 0) return [];
  return loops.reduce((a, b) => (b.length > a.length ? b : a));
}

/** Borde gingival de un diente: puntos y la altura de recorte de cada uno (a lo largo de la dirección oclusal). */
export interface Margin {
  pts: Float32Array;
  /** Altura de cada punto, ya «aplanada»: el mínimo entre los puntos a menos de HORIZ mm en horizontal. */
  h: Float32Array;
}

/** Radio horizontal (mm) del aplanado: colapsa los bordes verticales de contacto entre dientes sin perder el festoneado. */
export const HORIZ = 1.0;
/** Radio (mm) del promedio que suaviza la altura del borde gingival. */
export const SMOOTH_R = 1.5;

/** Puntos del margen (xyz, en la posición dada) de cada diente. */
export function marginPoints(solids: AlignerSolid[], v: Vec3 = [0, 0, 1]): Map<number, Margin> {
  const out = new Map<number, Margin>();
  for (const s of solids) {
    if (!s.tooth) continue;
    const ids = marginVertices(s.index, s.positions.length / 3);
    const n = ids.length;
    const pts = new Float32Array(n * 3);
    const hh = new Float32Array(n);
    ids.forEach((vi, k) => {
      pts[3 * k] = s.positions[3 * vi];
      pts[3 * k + 1] = s.positions[3 * vi + 1];
      pts[3 * k + 2] = s.positions[3 * vi + 2];
      hh[k] = pts[3 * k] * v[0] + pts[3 * k + 1] * v[1] + pts[3 * k + 2] * v[2];
    });
    const h = new Float32Array(n);
    const r2 = HORIZ * HORIZ;
    for (let i = 0; i < n; i++) {
      let m = hh[i];
      for (let j = 0; j < n; j++) {
        if (hh[j] >= m) continue;
        const dx = pts[3 * j] - pts[3 * i], dy = pts[3 * j + 1] - pts[3 * i + 1], dz = pts[3 * j + 2] - pts[3 * i + 2];
        const al = dx * v[0] + dy * v[1] + dz * v[2];
        if (dx * dx + dy * dy + dz * dz - al * al <= r2) m = hh[j];
      }
      h[i] = m;
    }
    // suavizado del festoneado: promedio de las alturas vecinas (≤ SMOOTH_R mm) para que un borde irregular no deje dientes o picos en el recorte
    const hs = new Float32Array(n);
    const s2 = SMOOTH_R * SMOOTH_R;
    for (let i = 0; i < n; i++) {
      let sum = 0, cnt = 0;
      for (let j = 0; j < n; j++) {
        const dx = pts[3 * j] - pts[3 * i], dy = pts[3 * j + 1] - pts[3 * i + 1], dz = pts[3 * j + 2] - pts[3 * i + 2];
        if (dx * dx + dy * dy + dz * dz <= s2) { sum += h[j]; cnt++; }
      }
      hs[i] = cnt ? sum / cnt : h[i];
    }
    out.set(s.fdi, { pts, h: hs });
  }
  return out;
}

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

/** Altura de recorte (a lo largo de `v`) para un punto cuyo diente más cercano es `owner`. */
export function trimHeight(p: Vec3, owner: number, margins: Map<number, Margin>, meanH: Map<number, number>, o: AlignerOptions, fallback: number, v: Vec3 = [0, 0, 1]): number {
  const off = o.offset + (o.toothOffset[owner] ?? 0);
  const m = margins.get(owner);
  if (!m || m.h.length === 0) return fallback + o.offset;
  if (o.style === "recto") return (meanH.get(owner) ?? fallback) + off;
  const pts = m.pts;
  let best = Infinity, bh = 0;
  // Se busca el punto del borde más cercano en HORIZONTAL (casi sin contar la altura). Con la distancia 3D, un punto
  // del centro de la cara vestibular quedaba más cerca de las líneas de contacto con los dientes vecinos (cuya altura
  // sube hacia las papilas) que del borde gingival de su propia cara, y el recorte quedaba a media corona
  // (visto en un maxilar real con segmentación manual: ~5 mm de 10 sin cubrir en los incisivos centrales).
  const dir = v;
  for (let i = 0, k = 0; i < pts.length; i += 3, k++) {
    const dx = pts[i] - p[0], dy = pts[i + 1] - p[1], dz = pts[i + 2] - p[2];
    const al = dx * dir[0] + dy * dir[1] + dz * dir[2];
    const d = dx * dx + dy * dy + dz * dz - al * al + 0.02 * al * al;
    if (d < best) { best = d; bh = m.h[k]; }
  }
  return bh + off;
}

/** Alineador de una etapa; null si no hay dientes o no sale malla (o se canceló). */
export async function buildAligner(solids: AlignerSolid[], occlusal: Vec3, opt: AlignerOptions = DEFAULT_ALIGNER, onProgress?: (f: number, m: string) => void, signal?: Progress): Promise<AlignerResult | null> {
  const t0 = performance.now();
  const T = Math.max(0.3, opt.thickness), c = Math.max(0, opt.clearance);
  const vlen = Math.hypot(...occlusal);
  const v: Vec3 = [occlusal[0] / vlen, occlusal[1] / vlen, occlusal[2] / vlen];
  if (!solids.some((s) => s.tooth)) return null;

  // malla única con el dueño de cada cara
  const pos: number[] = [];
  const idx: number[] = [];
  // dueño de cada VÉRTICE (cada pieza tiene los suyos): el BVH reordena los triángulos, así que el dueño de una cara se saca de sus vértices
  const vOwner: number[] = [];
  for (const s of solids) {
    const base = pos.length / 3;
    for (let i = 0; i < s.positions.length / 3; i++) vOwner.push(s.fdi);
    for (let i = 0; i < s.positions.length; i++) pos.push(s.positions[i]);
    for (let t = 0; t < s.index.length; t += 3) {
      idx.push(base + s.index[t], base + s.index[t + 1], base + s.index[t + 2]);
    }
  }
  const { bvh, pos: P, idx: I } = buildBvh(pos, idx);
  const margins = marginPoints(solids, v);
  const meanH = new Map<number, number>();
  const allH: number[] = [];
  for (const [f, m] of margins) {
    const mean = m.h.length ? m.h.reduce((a, b) => a + b, 0) / m.h.length : 0;
    meanH.set(f, mean);
    if (m.h.length) allH.push(mean);
  }
  const fallback = allH.length ? allH.reduce((a, b) => a + b, 0) / allH.length : 0;
  const warnings: string[] = [];
  const warnings0 = warnings;
  const noMargin = solids.filter((s) => s.tooth && (margins.get(s.fdi)?.h.length ?? 0) === 0).map((s) => s.fdi);
  if (noMargin.length) warnings.push(`Sin borde gingival detectado en ${noMargin.join(", ")}: se usó la altura media de los demás.`);

  // zona de trabajo
  const lo: Vec3 = [Infinity, Infinity, Infinity], hi: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P.length; i += 3) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], P[i + k]); hi[k] = Math.max(hi[k], P[i + k]); }
  let h = opt.voxel;
  const padMm = T + c + 1.5;
  const MAXV = 14_000_000;
  const dimsFor = (hh: number): [number, number, number] => [0, 1, 2].map((k) => Math.ceil((hi[k] - lo[k] + 2 * padMm) / hh) + 3) as [number, number, number];
  let [nx, ny, nz] = dimsFor(h);
  while (nx * ny * nz > MAXV) { h *= 1.1; [nx, ny, nz] = dimsFor(h); }
  const org: Vec3 = [lo[0] - padMm - h, lo[1] - padMm - h, lo[2] - padMm - h];
  const cell = (p: number, k: number): number => Math.floor((p - org[k]) / h);
  const at = (i: number, j: number, k: number): number => i + nx * (j + ny * k);

  onProgress?.(0.02, "Preparando la grilla…");
  await tick();
  const mask = new Uint8Array(nx * ny * nz);
  for (let i = 0; i < P.length; i += 3) mask[at(cell(P[i], 0), cell(P[i + 1], 1), cell(P[i + 2], 2))] = 1;
  // un poco de relleno entre vértices: la dilatación alcanza porque R ≥ la separación de la malla
  const R = Math.ceil((T + c + 0.4) / h);
  dilateAxis(mask, nx, ny, nz, 0, R);
  dilateAxis(mask, nx, ny, nz, 1, R);
  dilateAxis(mask, nx, ny, nz, 2, R);

  const field = new Float32Array(nx * ny * nz).fill(-1);
  const cands: number[] = [];
  for (let q = 0; q < mask.length; q++) if (mask[q]) cands.push(q);
  const target = { point: new Vector3(), distance: 0, faceIndex: 0 };
  const p = new Vector3();
  const cap = T + c + h * 1.5;
  const CHUNK = 12000;
  for (let s = 0; s < cands.length; s += CHUNK) {
    if (signal?.cancelled) return null;
    const e = Math.min(cands.length, s + CHUNK);
    for (let n = s; n < e; n++) {
      const q = cands[n];
      const i = q % nx, j = Math.floor(q / nx) % ny, k = Math.floor(q / (nx * ny));
      p.set(org[0] + (i + 0.5) * h, org[1] + (j + 0.5) * h, org[2] + (k + 0.5) * h);
      const r = signed(bvh, P, I, false, p, cap, target);
      if (!r) continue;
      const shell = Math.min(r.d - c, c + T - r.d);
      if (shell <= -h) { field[q] = shell; continue; }
      const own = vOwner[I[3 * r.face]];
      const th = trimHeight([p.x, p.y, p.z], own, margins, meanH, opt, fallback, v);
      const above = p.x * v[0] + p.y * v[1] + p.z * v[2] - th;
      field[q] = Math.min(shell, above);
    }
    onProgress?.(0.05 + 0.8 * (e / cands.length), "Calculando el alineador…");
    await tick();
  }
  onProgress?.(0.88, "Armando la malla…");
  await tick();
  const result = meshFromField(field, [nx, ny, nz], org, h, t0, 0.02);
  if (!result) return null;
  if ((opt.simplify ?? 0) > 0) {
    onProgress?.(0.94, "Simplificando la malla…");
    await tick();
    const before = result.stats.triangles;
    const d = decimate(result.positions, result.index, { maxError: opt.simplify!, minRatio: 0.1 });
    // se acepta solo si no abrió la malla
    const open = openEdges(d.index, d.positions.length / 3);
    if (open <= result.stats.openEdges) {
      result.positions = d.positions;
      result.index = d.index;
      result.stats.triangles = d.after;
      result.stats.openEdges = open;
      result.stats.volume = signedVolume(d.positions, d.index);
    } else warnings0.push(`No se simplificó la malla (${before} triángulos).`);
  }
  let minH = Infinity;
  for (let i = 0; i < result.positions.length; i += 3) minH = Math.min(minH, result.positions[i] * v[0] + result.positions[i + 1] * v[1] + result.positions[i + 2] * v[2]);
  if (result.stats.openEdges > result.stats.triangles * 0.002) warnings.push(`La malla tiene ${result.stats.openEdges} aristas abiertas: revisala antes de imprimir.`);
  onProgress?.(1, "Listo");
  return { ...result, minHeight: minH, warnings };
}

/** Da vuelta los triángulos de una pieza cerrada si su volumen sale negativo (normales hacia adentro). */
export function outward(positions: ArrayLike<number>, index: ArrayLike<number>): number[] {
  const ix = Array.from(index);
  if (signedVolume(positions, ix) < 0) for (let t = 0; t < ix.length; t += 3) [ix[t + 1], ix[t + 2]] = [ix[t + 2], ix[t + 1]];
  return ix;
}

/** Da vuelta los triángulos de una malla ABIERTA (diente) si en promedio miran hacia adentro.
 *  Mide si las normales apuntan lejos del centro de la pieza (teorema de la divergencia respecto del centroide). */
export function orientOpen(positions: ArrayLike<number>, index: ArrayLike<number>): number[] {
  const ix = Array.from(index);
  const n = positions.length / 3;
  if (n === 0) return ix;
  let cx = 0, cy = 0, cz = 0;
  for (let i = 0; i < positions.length; i += 3) { cx += positions[i]; cy += positions[i + 1]; cz += positions[i + 2]; }
  cx /= n; cy /= n; cz /= n;
  let vol = 0;
  for (let t = 0; t < ix.length; t += 3) {
    const a = ix[t] * 3, b = ix[t + 1] * 3, c = ix[t + 2] * 3;
    const ax = positions[a] - cx, ay = positions[a + 1] - cy, az = positions[a + 2] - cz;
    const bx = positions[b] - cx, by = positions[b + 1] - cy, bz = positions[b + 2] - cz;
    const qx = positions[c] - cx, qy = positions[c + 1] - cy, qz = positions[c + 2] - cz;
    vol += ax * (by * qz - bz * qy) + ay * (bz * qx - bx * qz) + az * (bx * qy - by * qx);
  }
  if (vol < 0) for (let t = 0; t < ix.length; t += 3) [ix[t + 1], ix[t + 2]] = [ix[t + 2], ix[t + 1]];
  return ix;
}
