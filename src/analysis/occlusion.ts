// Resalte (overjet) y sobremordida (overbite).
//
// Se construye un sistema de referencia a partir del plano oclusal definido
// por tres puntos: el borde incisal medio y las cúspides de los dos molares.
//  - eje "n": normal al plano oclusal, orientada hacia el maxilar superior
//  - eje "y": dirección sagital, de los molares hacia los incisivos
//
//  resalte        = distancia sagital  (incisivo superior − incisivo inferior)
//  sobremordida   = solapamiento vertical del superior sobre el inferior

import { Vec3, sub, add, scale, cross, dot, normalize, projectOnPlane } from "./vec";

export interface OcclusionInput {
  /** Borde incisal de un incisivo central superior. */
  upperEdge: Vec3;
  /** Borde incisal del incisivo central inferior correspondiente. */
  lowerEdge: Vec3;
  /** Referencias del plano oclusal. */
  incisalMid: Vec3;
  molarR: Vec3;
  molarL: Vec3;
  /** Dirección aproximada hacia el maxilar superior (define el sentido de n). */
  up: Vec3;
}

export interface OcclusionResult {
  /** mm; positivo = incisivo superior por delante del inferior. */
  overjet: number;
  /** mm; positivo = el superior cubre al inferior; negativo = mordida abierta. */
  overbite: number;
}

export function overjetOverbite(i: OcclusionInput): OcclusionResult {
  let n = normalize(cross(sub(i.molarR, i.incisalMid), sub(i.molarL, i.incisalMid)));
  if (dot(n, i.up) < 0) n = scale(n, -1);
  const molarMid = scale(add(i.molarR, i.molarL), 0.5);
  const y = normalize(projectOnPlane(sub(i.incisalMid, molarMid), n));
  const d = sub(i.upperEdge, i.lowerEdge);
  return {
    overjet: dot(d, y),
    overbite: -dot(d, n),
  };
}
