// Ubicación automática de ataches y bite ramps sobre un diente (lanza un rayo contra su malla).
import { BufferGeometry, DoubleSide, Ray, Vector3 } from "three";
import { MeshBVH } from "three-mesh-bvh";
import type { Vec3 } from "./vec";
import type { FeatureType } from "./features";

export interface Placement {
  point: Vec3;
  normal: Vec3;
}

/**
 * Busca el punto de la superficie del diente por donde entra un rayo.
 * @param origin    desde dónde sale el rayo (coordenadas originales)
 * @param direction hacia dónde va
 */
export function raycastTooth(_geometry: BufferGeometry, bvh: MeshBVH, origin: Vec3, direction: Vec3): Placement | null {
  const ray = new Ray(new Vector3(...origin), new Vector3(...direction).normalize());
  const hit = bvh.raycastFirst(ray, DoubleSide);
  if (!hit || !hit.face) return null;
  const n = hit.face.normal.clone().normalize();
  // la normal de la cara puede apuntar hacia adentro según el sentido de los triángulos: debe mirar hacia el rayo
  if (n.dot(ray.direction) > 0) n.negate();
  return { point: [hit.point.x, hit.point.y, hit.point.z], normal: [n.x, n.y, n.z] };
}

/**
 * Ubicación por defecto: atches sobre la cara vestibular, rampas sobre la cara lingual.
 * @param center   centro de la corona
 * @param buccal   vector vestibular del diente (unitario)
 * @param occlusal dirección oclusal
 */
export function autoPlace(
  geometry: BufferGeometry,
  bvh: MeshBVH,
  type: FeatureType,
  center: Vec3,
  buccal: Vec3,
  _occlusal: Vec3,
): Placement | null {
  const s = type === "rampa" ? -1 : 1; // rampas por lingual
  const origin: Vec3 = [center[0] + s * buccal[0] * 25, center[1] + s * buccal[1] * 25, center[2] + s * buccal[2] * 25];
  const dir: Vec3 = [-s * buccal[0], -s * buccal[1], -s * buccal[2]];
  return raycastTooth(geometry, bvh, origin, dir);
}
