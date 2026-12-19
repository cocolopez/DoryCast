// Detección de choque entre dientes vecinos (profundidad de penetración).
//
// Método: se toman unos cientos de vértices de cada diente, se pasan al sistema local del vecino y
//  1. se busca el punto más cercano de su superficie (BVH): esa distancia es la profundidad posible;
//  2. se decide si el vértice está ADENTRO del vecino con un rayo en dirección oclusal: si el primer
//     triángulo que toca es una cara "de salida" (la normal exterior mira en el mismo sentido que el
//     rayo), el vértice está bajo la superficie del vecino.
// (La prueba de la normal del punto más cercano sola falla en los bordes abiertos de la malla.)
// El solapamiento de un contacto es la mayor profundidad en cualquiera de los dos sentidos.
//
// Es una estimación (muestreo), suficiente para decidir IPR con una precisión de ~0,05 mm en mallas
// normales. Requiere que el sentido de los triángulos apunte hacia afuera del diente.

import { BufferGeometry, DoubleSide, Matrix4, Ray, Vector3 } from "three";
import { MeshBVH } from "three-mesh-bvh";
import type { Vec3 } from "./vec";

export interface ToothCollider {
  /** Dirección oclusal en coordenadas locales del diente (las del archivo). */
  occlusal: Vector3;
  geometry: BufferGeometry;
  bvh: MeshBVH;
  /** Vértices de muestra (xyz en coordenadas locales del diente). */
  samples: Float32Array;
}

/** Máxima profundidad (mm) que se mide. Más allá es un choque grosero (el IPR máximo es ~0,5 mm) y, además, a distancias grandes el signo de la normal de una malla abierta deja de ser confiable. */
export const SEARCH_CAP = 1.5;

export function makeCollider(geometry: BufferGeometry, occlusal: Vec3 = [0, 0, 1], maxSamples = 600): ToothCollider {
  const pos = geometry.getAttribute("position");
  const n = pos.count;
  const stride = Math.max(1, Math.floor(n / maxSamples));
  const out: number[] = [];
  for (let i = 0; i < n; i += stride) out.push(pos.getX(i), pos.getY(i), pos.getZ(i));
  const bvh = new MeshBVH(geometry);
  return { geometry, bvh, samples: Float32Array.from(out), occlusal: new Vector3(...occlusal).normalize() };
}

const _p = new Vector3();
const _target = { point: new Vector3(), distance: 0, faceIndex: 0 };

/** Mayor profundidad (mm) a la que los vértices de `a` (con matriz `ma`) entran en `b` (con matriz `mb`). */
export function depthInto(a: ToothCollider, ma: Matrix4, b: ToothCollider, mb: Matrix4): number {
  const toB = new Matrix4().copy(mb).invert().multiply(ma); // local A → local B
  let best = 0;
  const s = a.samples;
  for (let i = 0; i < s.length; i += 3) {
    _p.set(s[i], s[i + 1], s[i + 2]).applyMatrix4(toB);
    const hit = b.bvh.closestPointToPoint(_p, _target as never, 0, SEARCH_CAP);
    if (!hit) continue;
    if (hit.distance <= best || hit.distance > SEARCH_CAP) continue; // la biblioteca puede devolver algo más lejos que el tope
    const up = b.occlusal;
    const out = b.bvh.raycastFirst(new Ray(_p.clone(), up), DoubleSide);
    if (out && out.face && out.face.normal.dot(up) > 0) best = hit.distance;
  }
  return best;
}

/** Solapamiento entre dos dientes en mm (mayor profundidad en cualquiera de los dos sentidos). */
export function overlapBetween(a: ToothCollider, ma: Matrix4, b: ToothCollider, mb: Matrix4): number {
  return Math.max(depthInto(a, ma, b, mb), depthInto(b, mb, a, ma));
}
