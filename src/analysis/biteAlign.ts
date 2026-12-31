// Oclusión a partir de los escaneos bucales («mordida»): cada escaneo bucal muestra de un lado las caras vestibulares de los
// dientes superiores e inferiores en oclusión. Se registra cada arcada contra el bucal (ICP parcial, solo los puntos que
// caen sobre la zona escaneada) y la posición del inferior respecto del superior sale de combinar las dos.
//
// Supone que los escaneos bucales vienen en el mismo sistema de coordenadas que las arcadas (lo habitual cuando salen del mismo
// escáner intraoral). Si no es así, el ICP no encuentra zona común y se avisa en vez de inventar una oclusión.

import { Matrix4, Quaternion, Vector3 } from "three";
import type { MeshBVH } from "three-mesh-bvh";
import { icp } from "../cbct/registration";
import type { V3 } from "../cbct/volume";

export interface BiteFit {
  /** Pose del inferior (coordenadas del modelo) que lo lleva a la oclusión que muestra este bucal. */
  lower: Matrix4;
  /** Error RMS (mm) de cada arcada contra el bucal y fracción de puntos que cayeron en la zona escaneada. */
  rmsUpper: number;
  rmsLower: number;
  usedUpper: number;
  usedLower: number;
}

/** Registra superior e inferior contra un bucal. El superior queda como referencia fija. */
export function fitBite(upper: V3[], lower: V3[], bite: MeshBVH, init: Matrix4 = new Matrix4(), initLower: Matrix4 = init): BiteFit {
  // De grueso a fino (3 → 0,5 mm) y quedándose con el 70 % mejor: con el bucal real (Launca) fue lo único estable;
  // con un solo paso a 1,5 mm y 90 % las dos arcadas se enganchaban en caras equivocadas (errores de 1–4 mm).
  const fine = (pts: V3[], start: Matrix4) => {
    let r = icp(pts, bite, start, { maxDist: 3, trim: 0.7, iterations: 60 });
    for (const maxDist of [2, 1, 0.5]) r = icp(pts, bite, r.matrix, { maxDist, trim: 0.7, iterations: 60 });
    return r;
  };
  const tu = fine(upper, init);
  const tl = fine(lower, initLower);
  // Lleva el inferior al marco del bucal y de ahí, con la inversa del superior, al marco del superior.
  const pose = new Matrix4().copy(tu.matrix).invert().multiply(tl.matrix);
  return { lower: pose, rmsUpper: tu.rms, rmsLower: tl.rms, usedUpper: tu.used, usedLower: tl.used };
}

/** Promedio de varias poses rígidas (rotación por slerp, traslación por media). */
export function averagePoses(poses: Matrix4[]): Matrix4 {
  if (poses.length === 0) return new Matrix4();
  const p = new Vector3(), s = new Vector3();
  const q = new Quaternion();
  let qa = new Quaternion();
  const t = new Vector3();
  poses.forEach((m, i) => {
    m.decompose(p, q, s);
    t.add(p);
    qa = i === 0 ? q.clone() : qa.slerp(q, 1 / (i + 1));
  });
  t.multiplyScalar(1 / poses.length);
  return new Matrix4().compose(t, qa.normalize(), new Vector3(1, 1, 1));
}

/** Diferencia entre dos poses: traslación (mm) y giro (°). */
export function poseDelta(a: Matrix4, b: Matrix4): { mm: number; deg: number } {
  const d = new Matrix4().copy(a).invert().multiply(b);
  const p = new Vector3(), s = new Vector3(), q = new Quaternion();
  d.decompose(p, q, s);
  return { mm: p.length(), deg: (2 * Math.acos(Math.min(1, Math.abs(q.w))) * 180) / Math.PI };
}

export interface BiteResult {
  pose: Matrix4;
  fits: BiteFit[];
  /** Diferencia entre lo que dicen los dos lados (si hay dos). */
  disagreement?: { mm: number; deg: number };
  /** Frases para el usuario sobre la confianza del resultado. */
  warnings: string[];
}

/** Combina uno o dos bucales. Un bucal que casi no toca las arcadas se descarta con aviso. */
export function biteOcclusion(upper: V3[], lower: V3[], bites: { name: string; bvh: MeshBVH }[]): BiteResult {
  const warnings: string[] = [];
  const good: BiteFit[] = [];
  for (const b of bites) {
    const f = fitBite(upper, lower, b.bvh);
    const poor = f.usedUpper < 0.02 || f.usedLower < 0.02 || f.rmsUpper > 0.2 || f.rmsLower > 0.2;
    if (poor) warnings.push(`El bucal «${b.name}» no encaja bien con las arcadas (error ${Math.max(f.rmsUpper, f.rmsLower).toFixed(2)} mm): se descartó.`);
    else good.push(f);
  }
  if (good.length === 0) throw new Error("Ningún escaneo bucal encajó con las arcadas. Tienen que estar en el mismo sistema de coordenadas que los modelos.");
  const pose = averagePoses(good.map((g) => g.lower));
  const out: BiteResult = { pose, fits: good, warnings };
  if (good.length === 2) {
    out.disagreement = poseDelta(good[0].lower, good[1].lower);
    if (out.disagreement.mm > 0.5 || out.disagreement.deg > 1.5) warnings.push(`Los dos lados difieren ${out.disagreement.mm.toFixed(2)} mm / ${out.disagreement.deg.toFixed(1)}°: revisá el resultado.`);
  }
  return out;
}


export interface SurfaceOcclusion {
  pose: Matrix4;
  fit: BiteFit;
  warnings: string[];
}

/**
 * Oclusión a partir de la superficie del CBCT (sin escaneos bucales): cada arcada se ajusta por separado a la superficie de los
 * dientes que muestra la tomografía (que tiene que estar tomada con la boca cerrada en oclusión) y la posición del inferior respecto
 * del superior sale de combinar las dos. `modelToCbct` es el registro actual de los modelos con el CBCT y `lowerPose` la posición actual del inferior (puntos de partida del ajuste).
 * Es menos preciso que con bucales: el vóxel del CBCT es de 0,2–0,4 mm y el metal deja artefactos.
 */
export function occlusionFromSurface(upper: V3[], lower: V3[], surface: MeshBVH, modelToCbct: Matrix4, lowerPose: Matrix4 = new Matrix4()): SurfaceOcclusion {
  // El inferior parte de donde está hoy (su pose actual) y el ajuste lo lleva a la superficie del CBCT.
  const fit = fitBite(upper, lower, surface, modelToCbct, new Matrix4().copy(modelToCbct).multiply(lowerPose));
  const warnings: string[] = [];
  const worst = Math.max(fit.rmsUpper, fit.rmsLower);
  if (fit.usedUpper < 0.05 || fit.usedLower < 0.05 || worst > 0.7) {
    throw new Error(`las arcadas no encajan con la superficie del CBCT (error ${worst.toFixed(2)} mm, ${Math.round(Math.min(fit.usedUpper, fit.usedLower) * 100)} % de puntos en común). Revisá el registro de los modelos con el CBCT y que la superficie muestre los dientes`);
  }
  if (worst > 0.4) warnings.push(`El ajuste con el CBCT tiene error de ${worst.toFixed(2)} mm: tomalo como aproximado.`);
  return { pose: fit.lower, fit, warnings };
}
