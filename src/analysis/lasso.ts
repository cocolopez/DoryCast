// Selección con lazo para el retoque manual de la segmentación (lógica pura, con pruebas).
//
// El usuario marca varios puntos (o dibuja a mano alzada) sobre la pantalla; todo lo que queda
// dentro del polígono se pinta con el diente elegido. Acá está la parte matemática: punto dentro de
// un polígono y proyección de los vértices a la pantalla. La visibilidad (caras de atrás, tapadas)
// la resuelve el visor con la cámara y el árbol de colisiones.

/** Punto en píxeles de pantalla (relativos al visor). */
export type P2 = [number, number];

/** Regla par-impar: ¿(x, y) está dentro del polígono? Sirve para polígonos cóncavos y a mano alzada. */
export function pointInPolygon(x: number, y: number, poly: readonly P2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Área con signo del polígono (px²); su valor absoluto sirve para descartar lazos casi vacíos. */
export function polygonArea(poly: readonly P2[]): number {
  let a = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) a += (poly[j][0] + poly[i][0]) * (poly[j][1] - poly[i][1]);
  return a / 2;
}

/** Quita puntos consecutivos que están a menos de `minDist` px (los dibujos a mano alzada traen muchos). */
export function thinPolyline(pts: readonly P2[], minDist: number): P2[] {
  const out: P2[] = [];
  for (const p of pts) {
    const last = out[out.length - 1];
    if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) >= minDist) out.push(p);
  }
  return out;
}

/**
 * Índices de los vértices cuya proyección cae dentro del polígono.
 * @param positions xyz por vértice, en el espacio del objeto
 * @param m matriz 4×4 (columna mayor, como en three.js) del objeto al espacio de recorte (proyección · vista · mundo)
 * @param width,height tamaño del visor en píxeles
 * Los vértices detrás de la cámara o fuera del volumen de visión se descartan.
 */
export function lassoCandidates(positions: ArrayLike<number>, m: ArrayLike<number>, width: number, height: number, poly: readonly P2[]): number[] {
  if (poly.length < 3) return [];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of poly) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const out: number[] = [];
  const n = Math.floor(positions.length / 3);
  for (let v = 0; v < n; v++) {
    const x = positions[3 * v], y = positions[3 * v + 1], z = positions[3 * v + 2];
    const w = m[3] * x + m[7] * y + m[11] * z + m[15];
    if (w <= 0) continue;
    const cx = (m[0] * x + m[4] * y + m[8] * z + m[12]) / w;
    const cy = (m[1] * x + m[5] * y + m[9] * z + m[13]) / w;
    const cz = (m[2] * x + m[6] * y + m[10] * z + m[14]) / w;
    if (cz < -1 || cz > 1) continue;
    const sx = (cx * 0.5 + 0.5) * width;
    const sy = (1 - (cy * 0.5 + 0.5)) * height;
    if (sx < minX || sx > maxX || sy < minY || sy > maxY) continue;
    if (pointInPolygon(sx, sy, poly)) out.push(v);
  }
  return out;
}

/** Reasigna `label` a los vértices elegidos; devuelve los que realmente cambiaron. */
export function paintVertices(labels: Int16Array, vertices: readonly number[], label: number): number[] {
  const changed: number[] = [];
  for (const v of vertices) {
    if (labels[v] !== label) {
      labels[v] = label;
      changed.push(v);
    }
  }
  return changed;
}
