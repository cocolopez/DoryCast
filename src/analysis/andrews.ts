// Plano oclusal, ejes dentarios y plano de Andrews (puntos FA). Lógica pura, sin interfaz.
//
// Todo se calcula en el sistema de coordenadas de la segmentación (el de los vértices del modelo).
// Es una estimación geométrica a partir de la corona: no reemplaza el juicio clínico.

import { add, cross, dot, normalize, scale, sub } from "./vec";
import type { Vec3 } from "./vec";
import { applyTransform, moveTransform } from "./setup";
import type { MoveSet, ToothFrame } from "./setup";

// ---------- ajuste de planos ----------

export interface Plane {
  point: Vec3;
  /** Unitaria. */
  normal: Vec3;
}

/** Autovectores de una matriz simétrica 3×3 (Jacobi). Devuelve autovalores y columnas ordenadas de menor a mayor. */
export function eigenSym3(m: number[][]): { values: number[]; vectors: Vec3[] } {
  const a = m.map((r) => r.slice());
  const v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 50; sweep++) {
    let off = a[0][1] ** 2 + a[0][2] ** 2 + a[1][2] ** 2;
    if (off < 1e-24) break;
    for (const [p, q] of [[0, 1], [0, 2], [1, 2]] as const) {
      if (Math.abs(a[p][q]) < 1e-30) continue;
      const th = (a[q][q] - a[p][p]) / (2 * a[p][q]);
      const t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1));
      const c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let k = 0; k < 3; k++) {
        const akp = a[k][p], akq = a[k][q];
        a[k][p] = c * akp - s * akq;
        a[k][q] = s * akp + c * akq;
      }
      for (let k = 0; k < 3; k++) {
        const apk = a[p][k], aqk = a[q][k];
        a[p][k] = c * apk - s * aqk;
        a[q][k] = s * apk + c * aqk;
      }
      for (let k = 0; k < 3; k++) {
        const vkp = v[k][p], vkq = v[k][q];
        v[k][p] = c * vkp - s * vkq;
        v[k][q] = s * vkp + c * vkq;
      }
    }
    off = 0;
  }
  const idx = [0, 1, 2].sort((i, j) => a[i][i] - a[j][j]);
  return { values: idx.map((i) => a[i][i]), vectors: idx.map((i) => [v[0][i], v[1][i], v[2][i]] as Vec3) };
}

/** Plano de mínimos cuadrados ortogonales. `hint`: hacia dónde debe mirar la normal. Necesita ≥3 puntos. */
export function fitPlane(points: Vec3[], hint: Vec3): Plane | null {
  if (points.length < 3) return null;
  const c = scale(points.reduce((s, p) => add(s, p), [0, 0, 0] as Vec3), 1 / points.length);
  const cov = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const p of points) {
    const d = sub(p, c);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) cov[i][j] += d[i] * d[j];
  }
  const { vectors } = eigenSym3(cov);
  let n = normalize(vectors[0]);
  if (dot(n, hint) < 0) n = scale(n, -1);
  return { point: c, normal: n };
}

export const signedDistance = (pl: Plane, p: Vec3): number => dot(sub(p, pl.point), pl.normal);

/** Ajusta y descarta los puntos que se alejan más de `k` desvíos (si quedan ≥ `min`), luego reajusta. */
export function fitPlaneTrimmed(points: Vec3[], hint: Vec3, k = 2, min = 6): { plane: Plane; used: boolean[] } | null {
  let pl = fitPlane(points, hint);
  if (!pl) return null;
  let used = points.map(() => true);
  if (points.length >= min + 1) {
    const d = points.map((p) => Math.abs(signedDistance(pl!, p)));
    const sd = Math.sqrt(d.reduce((s, x) => s + x * x, 0) / d.length);
    if (sd > 1e-9) {
      const keep = d.map((x) => x <= k * sd);
      const n = keep.filter(Boolean).length;
      if (n >= min && n < points.length) {
        const re = fitPlane(points.filter((_, i) => keep[i]), hint);
        if (re) { pl = re; used = keep; }
      }
    }
  }
  return { plane: pl, used };
}

// ---------- entrada ----------

/** Lo que necesita el análisis de una arcada segmentada (compatible con `IdbArch`). */
export interface AndrewsArch {
  positions: ArrayLike<number>;
  /** Triángulos; puede faltar (entonces el margen se estima por altura). */
  index: ArrayLike<number> | null;
  labels: ArrayLike<number>;
  frames: Map<number, ToothFrame>;
  occlusal: Vec3;
}

export const AXIS_TILT_MAX = 35; // grados máximos que se aparta el eje estimado de la dirección oclusal
export const ANDREWS_TOLERANCE = 0.5; // mm
export const EXTRUSION_LIMIT = 3; // mm

// ---------- eje dentario ----------

export interface ToothAxisInfo {
  fdi: number;
  /** Centro del margen gingival. */
  margin: Vec3;
  /** Centro de la parte más oclusal de la corona. */
  top: Vec3;
  /** Punta (cúspide o borde incisal) promedio: sirve para el plano oclusal. */
  tip: Vec3;
  /** Eje estimado, unitario, de raíz a corona. */
  axis: Vec3;
  /** Altura de la corona clínica (mm, a lo largo de la dirección oclusal). */
  crownHeight: number;
  /** Se recortó la inclinación al máximo permitido. */
  capped: boolean;
}

const pt = (pos: ArrayLike<number>, i: number): Vec3 => [pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]];
const meanOf = (ps: Vec3[]): Vec3 => scale(ps.reduce((s, p) => add(s, p), [0, 0, 0] as Vec3), 1 / ps.length);

/**
 * Centro de una nube de puntos de una corona: en mesial–distal y vestíbulo-lingual, el punto medio entre los
 * percentiles 5 y 95 (no depende de cuántos vértices tenga cada lado); en altura, el promedio.
 */
export function robustCenter(pts: Vec3[], fr: ToothFrame): Vec3 {
  if (pts.length < 8) return meanOf(pts);
  const mid = (axis: Vec3): number => {
    const xs = pts.map((p) => dot(sub(p, fr.pivot), axis)).sort((a, b) => a - b);
    return (xs[Math.floor(0.05 * (xs.length - 1))] + xs[Math.ceil(0.95 * (xs.length - 1))]) / 2;
  };
  const h = pts.reduce((s, p) => s + dot(sub(p, fr.pivot), fr.v), 0) / pts.length;
  return add(fr.pivot, add(add(scale(fr.m, mid(fr.m)), scale(fr.b, mid(fr.b))), scale(fr.v, h)));
}

/** Índices de vértice de cada diente (una sola pasada por la malla). */
export function vertsByLabel(arch: AndrewsArch): Map<number, number[]> {
  const m = new Map<number, number[]>();
  for (let i = 0; i < arch.labels.length; i++) {
    const l = arch.labels[i];
    if (l === 0) continue;
    let a = m.get(l);
    if (!a) m.set(l, (a = []));
    a.push(i);
  }
  return m;
}

/** Quita de `d` lo necesario para que forme como máximo `maxDeg` con `ref` (ambos unitarios). */
export function capTilt(d: Vec3, ref: Vec3, maxDeg: number): { dir: Vec3; capped: boolean } {
  const c = Math.max(-1, Math.min(1, dot(d, ref)));
  const ang = (Math.acos(c) * 180) / Math.PI;
  if (ang <= maxDeg) return { dir: d, capped: false };
  const lat = normalize(sub(d, scale(ref, c)));
  const r = (maxDeg * Math.PI) / 180;
  return { dir: add(scale(ref, Math.cos(r)), scale(lat, Math.sin(r))), capped: true };
}

/** Margen gingival, punta y eje de un diente. Devuelve null si tiene muy pocos vértices. */
export function toothAxisInfo(arch: AndrewsArch, fdi: number, vertsOf?: Map<number, number[]>): ToothAxisInfo | null {
  const fr = arch.frames.get(fdi);
  if (!fr) return null;
  const v = fr.v;
  const verts = vertsOf ? vertsOf.get(fdi) ?? [] : vertsByLabel(arch).get(fdi) ?? [];
  if (verts.length < 12) return null;
  const hOf = (i: number): number => dot(pt(arch.positions, i), v);
  const sorted = verts.map(hOf).sort((a, b) => a - b);
  const q = (f: number): number => sorted[Math.min(sorted.length - 1, Math.floor(f * sorted.length))];

  // Margen: vértices del diente que comparten triángulo con encía.
  const margin = new Set<number>();
  if (arch.index) {
    const ix = arch.index;
    for (let t = 0; t + 2 < ix.length; t += 3) {
      const a = ix[t], b = ix[t + 1], c = ix[t + 2];
      const la = arch.labels[a], lb = arch.labels[b], lc = arch.labels[c];
      if (la !== fdi && lb !== fdi && lc !== fdi) continue;
      if (la === 0 || lb === 0 || lc === 0) {
        if (la === fdi) margin.add(a);
        if (lb === fdi) margin.add(b);
        if (lc === fdi) margin.add(c);
      }
    }
  }
  let marginPts: Vec3[];
  if (margin.size >= 6) marginPts = [...margin].map((i) => pt(arch.positions, i));
  else {
    const lo = q(0.04);
    marginPts = verts.filter((i) => hOf(i) <= lo).map((i) => pt(arch.positions, i));
  }
  const mg = robustCenter(marginPts, fr);
  const hMargin = dot(mg, v);
  const hTip = q(0.995);
  const span = Math.max(1e-6, hTip - hMargin);
  const topPts = verts.filter((i) => hOf(i) >= hTip - 0.1 * span).map((i) => pt(arch.positions, i));
  const tipPts = verts.filter((i) => hOf(i) >= q(0.97)).map((i) => pt(arch.positions, i));
  const top = topPts.length ? robustCenter(topPts, fr) : pt(arch.positions, verts[0]);
  const tip = meanOf(tipPts.length ? tipPts : [top]);
  let d = sub(top, mg);
  if (Math.hypot(...d) < 1e-6) d = v;
  const capped = capTilt(normalize(d), v, AXIS_TILT_MAX);
  return { fdi, margin: mg, top, tip, axis: normalize(capped.dir), crownHeight: span, capped: capped.capped };
}

// ---------- angulación y torque del eje ----------

export interface AxisAngles {
  /** Grados; positivo = la corona se inclina hacia mesial. */
  angulation: number;
  /** Grados; positivo = la corona se inclina hacia vestibular. */
  torque: number;
}

const DEG = Math.PI / 180;

export function axisAngles(axis: Vec3, fr: ToothFrame): AxisAngles {
  const a = normalize(axis);
  const av = dot(a, fr.v);
  return { angulation: Math.atan2(dot(a, fr.m), av) / DEG, torque: Math.atan2(dot(a, fr.b), av) / DEG };
}

export function axisFromAngles(ang: AxisAngles, fr: ToothFrame): Vec3 {
  const lim = 80 * DEG;
  const tm = Math.tan(Math.max(-lim, Math.min(lim, ang.angulation * DEG)));
  const tb = Math.tan(Math.max(-lim, Math.min(lim, ang.torque * DEG)));
  return normalize(add(add(scale(fr.m, tm), scale(fr.b, tb)), fr.v));
}

/** Eje con la corrección manual (grados a sumar a la angulación y al torque estimados). */
export function editedAxis(est: Vec3, fr: ToothFrame, edit: AxisEdit | undefined): Vec3 {
  if (!edit || (edit.angulation === 0 && edit.torque === 0)) return est;
  const a = axisAngles(est, fr);
  return axisFromAngles({ angulation: a.angulation + edit.angulation, torque: a.torque + edit.torque }, fr);
}

export interface AxisEdit {
  angulation: number;
  torque: number;
}

// ---------- plano oclusal ----------

export interface OcclusalPlaneInfo {
  plane: Plane;
  /** Ángulo total contra la referencia (dirección oclusal de la arcada), en grados. */
  inclination: number;
  /** Componente en el plano sagital (adelante–atrás). */
  sagittal: number;
  /** Componente en el plano frontal (derecha–izquierda). */
  frontal: number;
  /** Cuántos dientes se usaron. */
  count: number;
  /** Mayor desvío de una punta al plano (mm). */
  maxDeviation: number;
}

/** Eje antero-posterior de la arcada: de los dientes posteriores a los anteriores, aplanado. */
export function archForward(arch: AndrewsArch, fdis: number[]): Vec3 {
  const v = arch.occlusal;
  const flat = (p: Vec3): Vec3 => sub(p, scale(v, dot(p, v)));
  const post: Vec3[] = [], ant: Vec3[] = [];
  for (const f of fdis) {
    const fr = arch.frames.get(f);
    if (!fr) continue;
    const n = f % 10;
    (n >= 6 ? post : n <= 3 ? ant : []).push(flat(fr.pivot));
  }
  if (post.length && ant.length) {
    const d = sub(meanOf(ant), meanOf(post));
    if (Math.hypot(...d) > 1e-6) return normalize(d);
  }
  const all = fdis.map((f) => arch.frames.get(f)).filter((x): x is ToothFrame => !!x);
  const b = all.length ? meanOf(all.map((x) => x.b)) : ([0, 1, 0] as Vec3);
  return normalize(flat(b));
}

const angleIn = (n: Vec3, up: Vec3, axis: Vec3): number => {
  // Ángulo del plano formado por (axis, up) entre n y up, con signo hacia `axis`.
  const x = dot(n, axis), y = dot(n, up);
  return Math.atan2(x, y) / DEG;
};

export function occlusalPlane(arch: AndrewsArch, axes: ToothAxisInfo[]): OcclusalPlaneInfo | null {
  const pts = axes.map((a) => a.tip);
  const fit = fitPlaneTrimmed(pts, arch.occlusal, 2.5, 8);
  if (!fit) return null;
  const used = axes.filter((_, i) => fit.used[i]);
  const fwd = archForward(arch, axes.map((a) => a.fdi));
  const side = normalize(cross(arch.occlusal, fwd));
  const n = fit.plane.normal;
  const incl = (Math.acos(Math.max(-1, Math.min(1, dot(n, arch.occlusal)))) / Math.PI) * 180;
  return {
    plane: fit.plane,
    inclination: incl,
    sagittal: angleIn(n, arch.occlusal, fwd),
    frontal: angleIn(n, arch.occlusal, side),
    count: used.length,
    maxDeviation: Math.max(...pts.map((p) => Math.abs(signedDistance(fit.plane, p)))),
  };
}

// ---------- punto FA y plano de Andrews ----------

/**
 * Punto FA: centro de la cara vestibular de la corona clínica, a media altura entre el margen y la punta,
 * medida a lo largo del eje dentario.
 */
export function facialAxisPoint(arch: AndrewsArch, info: ToothAxisInfo, axis: Vec3, vertsOf?: Map<number, number[]>): Vec3 | null {
  const fr = arch.frames.get(info.fdi);
  if (!fr) return null;
  const mid = scale(add(info.margin, info.tip), 0.5);
  const hMid = dot(mid, axis);
  const hMargin = dot(info.margin, axis), hTip = dot(info.tip, axis);
  const half = Math.max(0.3, 0.12 * Math.abs(hTip - hMargin));
  const near: Vec3[] = [];
  const buccal: Vec3[] = [];
  for (const i of vertsOf ? vertsOf.get(info.fdi) ?? [] : vertsByLabel(arch).get(info.fdi) ?? []) {
    const p = pt(arch.positions, i);
    if (dot(sub(p, mid), fr.b) <= 0) continue; // sólo la mitad vestibular
    buccal.push(p);
    if (Math.abs(dot(p, axis) - hMid) <= half) near.push(p);
  }
  const use = near.length >= 3 ? near : buccal;
  if (use.length === 0) return null;
  return meanOf(use);
}

export type AndrewsStatus = "ok" | "sobre" | "infra";

export const STATUS_LABEL: Record<AndrewsStatus, string> = { ok: "En el plano", sobre: "Sobreerupcionado", infra: "Infraerupcionado" };

export interface ToothAndrews {
  fdi: number;
  axis: Vec3;
  /** Eje estimado antes de la corrección manual. */
  axisEstimated: Vec3;
  angulation: number;
  torque: number;
  fa: Vec3 | null;
  /** Distancia con signo del FA al plano (mm): positivo = hacia oclusal (más afuera de la encía). */
  distance: number | null;
  status: AndrewsStatus | null;
  /** Extrusión (mm, a lo largo de la dirección oclusal) que llevaría el FA al plano; recortada a ±3 mm. */
  suggestedExtrusion: number | null;
  /** El FA se apartó del plano más de lo que se puede corregir con la extrusión máxima. */
  beyondLimit: boolean;
  /** Se descartó del ajuste por estar muy lejos (valor atípico). */
  outlier: boolean;
  capped: boolean;
}

export interface AndrewsResult {
  teeth: ToothAndrews[];
  occlusal: OcclusalPlaneInfo | null;
  andrews: Plane | null;
  /** Desvío cuadrático medio de los FA usados respecto del plano (mm). */
  rms: number;
}

export const statusOf = (d: number, tol = ANDREWS_TOLERANCE): AndrewsStatus => (d > tol ? "sobre" : d < -tol ? "infra" : "ok");

export function suggestExtrusion(distance: number, normal: Vec3, v: Vec3): { value: number; beyond: boolean } {
  const k = dot(normal, v);
  if (Math.abs(k) < 0.2) return { value: 0, beyond: true };
  const raw = -distance / k;
  const value = Math.max(-EXTRUSION_LIMIT, Math.min(EXTRUSION_LIMIT, raw));
  return { value, beyond: Math.abs(raw) > EXTRUSION_LIMIT };
}

/** Lo que no cambia al mover los deslizadores: vértices por diente y ejes estimados. Se calcula una vez por arcada. */
export interface AndrewsPrep {
  verts: Map<number, number[]>;
  infos: ToothAxisInfo[];
}

export function prepareArch(arch: AndrewsArch): AndrewsPrep {
  const verts = vertsByLabel(arch);
  const infos: ToothAxisInfo[] = [];
  for (const fdi of arch.frames.keys()) {
    const i = toothAxisInfo(arch, fdi, verts);
    if (i) infos.push(i);
  }
  return { verts, infos };
}

/** Análisis completo de una arcada. `edits`: correcciones manuales del eje por diente. `tolerance` en mm. */
export function analyzeArch(arch: AndrewsArch, edits: Record<number, AxisEdit> = {}, tolerance = ANDREWS_TOLERANCE, prep: AndrewsPrep = prepareArch(arch)): AndrewsResult {
  const infos = prep.infos;
  const teeth: ToothAndrews[] = infos.map((i) => {
    const fr = arch.frames.get(i.fdi)!;
    const axis = editedAxis(i.axis, fr, edits[i.fdi]);
    const a = axisAngles(axis, fr);
    return { fdi: i.fdi, axis, axisEstimated: i.axis, angulation: a.angulation, torque: a.torque, fa: facialAxisPoint(arch, i, axis, prep.verts), distance: null, status: null, suggestedExtrusion: null, beyondLimit: false, outlier: false, capped: i.capped };
  });
  const occ = occlusalPlane(arch, infos);
  const withFa = teeth.filter((t) => t.fa);
  const fit = fitPlaneTrimmed(withFa.map((t) => t.fa!), arch.occlusal, 2, 6);
  if (!fit) return { teeth, occlusal: occ, andrews: null, rms: 0 };
  let sum = 0, n = 0;
  withFa.forEach((t, i) => {
    const d = signedDistance(fit.plane, t.fa!);
    t.distance = d;
    t.status = statusOf(d, tolerance);
    t.outlier = !fit.used[i];
    const s = suggestExtrusion(d, fit.plane.normal, arch.occlusal);
    t.suggestedExtrusion = s.value;
    t.beyondLimit = s.beyond;
    if (fit.used[i]) { sum += d * d; n++; }
  });
  return { teeth, occlusal: occ, andrews: fit.plane, rms: n ? Math.sqrt(sum / n) : 0 };
}

/** Recalcula el estado con otra tolerancia sin volver a analizar. */
export function withTolerance(r: AndrewsResult, tolerance: number): AndrewsResult {
  return { ...r, teeth: r.teeth.map((t) => (t.distance === null ? t : { ...t, status: statusOf(t.distance, tolerance) })) };
}

// ---------- tabla ----------

export interface AndrewsRow {
  fdi: number;
  distance: string;
  status: string;
  extrusion: string;
  angulation: string;
  torque: string;
}

const f1 = (x: number): string => x.toFixed(1).replace(".", ",");
const fs = (x: number): string => (x > -0.05 ? "+" : "−") + Math.abs(x).toFixed(1).replace(".", ",");

export function andrewsRows(r: AndrewsResult): AndrewsRow[] {
  return [...r.teeth]
    .sort((a, b) => a.fdi - b.fdi)
    .map((t) => ({
      fdi: t.fdi,
      distance: t.distance === null ? "—" : fs(t.distance),
      status: t.status === null ? "—" : STATUS_LABEL[t.status] + (t.outlier ? " (fuera del ajuste)" : ""),
      extrusion: t.suggestedExtrusion === null ? "—" : fs(t.suggestedExtrusion) + (t.beyondLimit ? "*" : ""),
      angulation: fs(t.angulation) + "°",
      torque: fs(t.torque) + "°",
    }));
}

export const fmtDeg = (x: number): string => f1(x) + "°";

/**
 * La misma arcada con cada diente en la posición que le da el Setup (movimientos finales): se mueven sus vértices y su
 * marco (pivote y ejes), así el análisis de Andrews, los ejes y el plano oclusal se calculan sobre el resultado planificado.
 * No modifica la arcada original. Sin movimientos devuelve la misma arcada.
 */
export function plannedArch(arch: AndrewsArch, moves: MoveSet): AndrewsArch {
  const fdis = Object.keys(moves).map(Number).filter((f) => arch.frames.has(f));
  if (fdis.length === 0) return arch;
  const pos = Float32Array.from(arch.positions as ArrayLike<number>);
  const frames = new Map(arch.frames);
  const trs = new Map<number, ReturnType<typeof moveTransform>>();
  for (const f of fdis) {
    const tr = moveTransform(arch.frames.get(f)!, moves[f]);
    trs.set(f, tr);
    const fr = arch.frames.get(f)!;
    const rot = (d: Vec3): Vec3 => [
      tr.r[0] * d[0] + tr.r[1] * d[1] + tr.r[2] * d[2],
      tr.r[3] * d[0] + tr.r[4] * d[1] + tr.r[5] * d[2],
      tr.r[6] * d[0] + tr.r[7] * d[1] + tr.r[8] * d[2],
    ];
    frames.set(f, { pivot: applyTransform(tr, fr.pivot), m: rot(fr.m), b: rot(fr.b), v: rot(fr.v) });
  }
  for (let i = 0; i < arch.labels.length; i++) {
    const tr = trs.get(arch.labels[i]);
    if (!tr) continue;
    const q = applyTransform(tr, [pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]]);
    pos[3 * i] = q[0]; pos[3 * i + 1] = q[1]; pos[3 * i + 2] = q[2];
  }
  return { ...arch, positions: pos, frames };
}
