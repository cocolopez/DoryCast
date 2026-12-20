// Colocación de brackets sobre la cara vestibular de cada diente segmentado.
//
// Todo en coordenadas ORIGINALES del modelo. Por cada diente:
//  1. nivel de la punta (borde incisal o cúspide vestibular) = percentil 99,5 de la altura de sus vértices vestibulares;
//  2. punto de la ranura = nivel − altura, centrado en el ancho mesiodistal de la corona a esa altura (+ desplazamiento);
//  3. un rayo desde afuera encuentra la superficie; la normal se promedia con cuatro rayos vecinos;
//  4. el bracket se orienta con su eje largo paralelo al eje del diente y la ranura inclinada según la angulación.

import { signedVolume } from "../export/geometry";
import { BufferAttribute, BufferGeometry, DoubleSide, Ray } from "three";
import { MeshBVH } from "three-mesh-bvh";
import { computeFrames, ToothFrame } from "../analysis/setup";
import type { ToothMetric } from "../analysis/toothMetrics";
import { Vec3, add, cross, dot, normalize, scale, sub } from "../analysis/vec";
import { Prescription, bracketDims, prescribedTip, prescribedTorque } from "./brackets";

export interface IdbInput {
  positions: ArrayLike<number>;
  index: ArrayLike<number> | null;
  labels: ArrayLike<number>;
  metrics: ToothMetric[];
  order: readonly number[];
  /** Dirección que va de la arcada hacia la contraria. */
  occlusal: Vec3;
}

export interface IdbArch {
  positions: ArrayLike<number>;
  index: ArrayLike<number>;
  labels: ArrayLike<number>;
  bvh: MeshBVH;
  geometry: BufferGeometry;
  frames: Map<number, ToothFrame>;
  occlusal: Vec3;
}

/** `geometry`: la del visor (ya con su BVH) o null para armarla desde los arreglos (pruebas). */
export function makeIdbArch(input: IdbInput, geometry: BufferGeometry | null = null): IdbArch {
  let geo = geometry;
  if (!geo) {
    geo = new BufferGeometry();
    geo.setAttribute("position", new BufferAttribute(Float32Array.from(input.positions as ArrayLike<number>), 3));
    if (input.index) geo.setIndex(new BufferAttribute(Uint32Array.from(input.index as ArrayLike<number>), 1));
    else geo.setIndex(Array.from({ length: input.positions.length / 3 }, (_, i) => i));
  }
  const bvh = ((geo as unknown as { boundsTree?: MeshBVH }).boundsTree as MeshBVH | undefined) ?? new MeshBVH(geo);
  const present = input.order.filter((f) => input.metrics.some((m) => m.fdi === f));
  const cent = present.map((f) => ({ fdi: f, centroid: input.metrics.find((m) => m.fdi === f)!.centroid }));
  return {
    positions: geo.getAttribute("position").array as ArrayLike<number>,
    index: geo.getIndex()!.array as ArrayLike<number>,
    labels: input.labels,
    bvh,
    geometry: geo,
    frames: computeFrames(cent, input.occlusal),
    occlusal: input.occlusal,
  };
}

export interface BracketParams {
  /** Distancia (mm) del borde incisal/punta de cúspide al centro de la ranura. */
  height: number;
  /** Desplazamiento mesiodistal (mm, positivo = hacia mesial). */
  mesial: number;
  /** Angulación extra (°) sumada a la de la prescripción. */
  tip: number;
}

export interface PlacedBracket {
  fdi: number;
  params: BracketParams;
  /** Punto sobre la superficie del diente. */
  point: Vec3;
  x: Vec3;
  y: Vec3;
  z: Vec3;
  torque: number;
  tip: number;
  /** Mayor separación (mm) entre una esquina de la base plana y la superficie del diente. */
  padGap: number;
  /** Mayor penetración (mm) de la base en el diente (superficie por encima de la base). */
  padOverlap: number;
}

const _ray = new Ray();

interface Hit {
  point: Vec3;
  normal: Vec3;
  label: number;
  distance: number;
}

function cast(a: IdbArch, origin: Vec3, dir: Vec3): Hit | null {
  _ray.origin.set(origin[0], origin[1], origin[2]);
  _ray.direction.set(dir[0], dir[1], dir[2]).normalize();
  const hit = a.bvh.raycastFirst(_ray, DoubleSide);
  if (!hit || !hit.face) return null;
  const n = hit.face.normal.clone().normalize();
  if (n.dot(_ray.direction) > 0) n.negate();
  const f = hit.faceIndex!;
  return {
    point: [hit.point.x, hit.point.y, hit.point.z],
    normal: [n.x, n.y, n.z],
    label: a.labels[a.index[3 * f]],
    distance: hit.distance,
  };
}

/** Alturas y extremos mesiodistales de un diente respecto de su marco. */
export function toothTip(a: IdbArch, fdi: number): number | null {
  const fr = a.frames.get(fdi);
  if (!fr) return null;
  const hs: number[] = [];
  for (let i = 0; i < a.labels.length; i++) {
    if (a.labels[i] !== fdi) continue;
    const p: Vec3 = [a.positions[3 * i], a.positions[3 * i + 1], a.positions[3 * i + 2]];
    if (dot(sub(p, fr.pivot), fr.b) > 0) hs.push(dot(p, fr.v));
  }
  if (hs.length < 10) return null;
  hs.sort((p, q) => p - q);
  return hs[Math.min(hs.length - 1, Math.floor(hs.length * 0.995))];
}

export function placeBracket(a: IdbArch, fdi: number, params: BracketParams, presc: Prescription, dimsOverride?: { width: number; height: number }): PlacedBracket | null {
  const fr = a.frames.get(fdi);
  const tip0 = toothTip(a, fdi);
  if (!fr || tip0 === null) return null;
  const level = tip0 - params.height;
  // centro mesiodistal de la corona a la altura de la ranura
  let mn = Infinity, mx = -Infinity;
  for (let i = 0; i < a.labels.length; i++) {
    if (a.labels[i] !== fdi) continue;
    const p: Vec3 = [a.positions[3 * i], a.positions[3 * i + 1], a.positions[3 * i + 2]];
    if (dot(sub(p, fr.pivot), fr.b) <= 0 || Math.abs(dot(p, fr.v) - level) > 1.5) continue;
    const mc = dot(p, fr.m);
    mn = Math.min(mn, mc); mx = Math.max(mx, mc);
  }
  if (!Number.isFinite(mn)) return null;
  const mdCenter = (mn + mx) / 2 + params.mesial;
  const q: Vec3 = add(
    add(fr.pivot, scale(fr.m, mdCenter - dot(fr.pivot, fr.m))),
    scale(fr.v, level - dot(fr.pivot, fr.v)),
  );
  const shoot = (c: Vec3): Hit | null => cast(a, add(c, scale(fr.b, 30)), scale(fr.b, -1));
  const center = shoot(q);
  if (!center || center.label !== fdi) return null;
  // normal promediada con cuatro rayos vecinos de la misma pieza
  let nSum: Vec3 = center.normal;
  for (const [dm, dv] of [[1.2, 0], [-1.2, 0], [0, 1.2], [0, -1.2]] as const) {
    const h = shoot(add(add(q, scale(fr.m, dm)), scale(fr.v, dv)));
    if (h && h.label === fdi) nSum = add(nSum, h.normal);
  }
  const z = normalize(nSum);
  // ejes
  let y0 = sub(fr.v, scale(z, dot(fr.v, z)));
  y0 = normalize(y0);
  let x0 = cross(y0, z);
  const distal = scale(fr.m, -1);
  const s = dot(x0, distal) >= 0 ? 1 : -1;
  const tip = prescribedTip(presc, fdi) + params.tip;
  const phi = (-s * tip * Math.PI) / 180;
  const x = normalize(add(scale(x0, Math.cos(phi)), scale(y0, Math.sin(phi))));
  const y = cross(z, x);
  // base plana vs superficie
  const dims = dimsOverride ?? bracketDims(fdi);
  let gap = 0, overlap = 0;
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
    const c = add(add(center.point, scale(x, (sx * dims.width) / 2)), scale(y, (sy * dims.height) / 2));
    const h = cast(a, add(c, scale(z, 3)), scale(z, -1));
    const off = h ? 3 - h.distance : -1.5; // altura de la superficie sobre el plano de la base
    if (off > 0) overlap = Math.max(overlap, off);
    else gap = Math.max(gap, -off);
  }
  return {
    fdi, params: { ...params }, point: center.point, x, y, z,
    torque: prescribedTorque(presc, fdi), tip, padGap: gap, padOverlap: overlap,
  };
}

/** Matriz 4×4 (columnas) que lleva el bracket de su sistema local al modelo; `adhesive` = espesor de adhesivo (mm). */
export function bracketMatrix(p: Pick<PlacedBracket, "point" | "x" | "y" | "z">, adhesive = 0.1): number[] {
  const o = add(p.point, scale(p.z, adhesive));
  return [p.x[0], p.x[1], p.x[2], 0, p.y[0], p.y[1], p.y[2], 0, p.z[0], p.z[1], p.z[2], 0, o[0], o[1], o[2], 1];
}

/**
 * Base adhesiva: prisma que rellena el espacio entre la base plana del bracket y la corona (que es curva).
 * Se arma en el sistema local del bracket: arriba, la base plana (z = 0); abajo, la superficie del diente trazada con rayos en una
 * grilla `n × n`. Espesor mínimo 0,05 mm donde la corona toca o sobrepasa la base. Es una malla cerrada de volumen positivo.
 */
export function adhesivePad(a: IdbArch, pl: PlacedBracket, dims: { width: number; height: number }, adhesive: number, n = 7): { positions: number[]; index: number[] } {
  const positions: number[] = [];
  const idx = (i: number, j: number): number => j * n + i;
  const top: number[] = [], bot: number[] = [];
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const lx = (i / (n - 1) - 0.5) * dims.width, ly = (j / (n - 1) - 0.5) * dims.height;
      top.push(lx, ly, 0);
      // el origen local está `adhesive` por encima del punto de contacto
      const o = add(add(add(pl.point, scale(pl.x, lx)), scale(pl.y, ly)), scale(pl.z, adhesive));
      const h = cast(a, add(o, scale(pl.z, 3)), scale(pl.z, -1));
      const zs = h ? 3 - h.distance : -(adhesive + 0.5); // altura de la superficie sobre la base, en el sistema local
      bot.push(lx, ly, Math.min(zs, -0.05));
    }
  for (let k = 0; k < top.length; k++) positions.push(top[k]);
  for (let k = 0; k < bot.length; k++) positions.push(bot[k]);
  const N = n * n;
  const index: number[] = [];
  for (let j = 0; j + 1 < n; j++)
    for (let i = 0; i + 1 < n; i++) {
      const a0 = idx(i, j), a1 = idx(i + 1, j), a2 = idx(i + 1, j + 1), a3 = idx(i, j + 1);
      index.push(a0, a1, a2, a0, a2, a3); // cara superior (+z)
      index.push(N + a0, N + a2, N + a1, N + a0, N + a3, N + a2); // cara inferior
    }
  const wall = (p: number, q: number): void => { index.push(q, p, N + p, q, N + p, N + q); };
  for (let i = 0; i + 1 < n; i++) {
    wall(idx(i, 0), idx(i + 1, 0));
    wall(idx(i + 1, n - 1), idx(i, n - 1));
  }
  for (let j = 0; j + 1 < n; j++) {
    wall(idx(n - 1, j), idx(n - 1, j + 1));
    wall(idx(0, j + 1), idx(0, j));
  }
  if (signedVolume(positions, index) < 0) for (let t = 0; t < index.length; t += 3) { const x = index[t + 1]; index[t + 1] = index[t + 2]; index[t + 2] = x; }
  return { positions, index };
}
