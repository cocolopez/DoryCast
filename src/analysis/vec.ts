// Operaciones mínimas con vectores 3D (tuplas simples).
// Se usan tuplas y no THREE.Vector3 para que el análisis sea puro, rápido de
// probar y totalmente independiente del visor.

export type Vec3 = [number, number, number];

export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const length = (a: Vec3): number => Math.sqrt(dot(a, a));
export const dist = (a: Vec3, b: Vec3): number => length(sub(a, b));

export function normalize(a: Vec3): Vec3 {
  const l = length(a);
  if (l === 0) throw new Error("No se puede normalizar un vector nulo");
  return scale(a, 1 / l);
}

/** Proyecta v sobre el plano de normal n (n unitaria). */
export const projectOnPlane = (v: Vec3, n: Vec3): Vec3 => sub(v, scale(n, dot(v, n)));

/** Distancia del punto p a la recta que pasa por a y b. */
export function pointToLineDistance(p: Vec3, a: Vec3, b: Vec3): number {
  const ab = sub(b, a);
  const l = length(ab);
  if (l === 0) return dist(p, a);
  return length(cross(sub(p, a), ab)) / l;
}

/** Largo de una poligonal (suma de los tramos entre puntos consecutivos). */
export function polylineLength(points: Vec3[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += dist(points[i - 1], points[i]);
  return total;
}
