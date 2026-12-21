import { describe, expect, it } from "vitest";
import { lassoCandidates, paintVertices, pointInPolygon, polygonArea, thinPolyline } from "../src/analysis/lasso";
import type { P2 } from "../src/analysis/lasso";

const square: P2[] = [[10, 10], [50, 10], [50, 50], [10, 50]];
// forma de «C» (cóncava): el hueco de la derecha queda afuera
const cShape: P2[] = [[0, 0], [60, 0], [60, 20], [20, 20], [20, 40], [60, 40], [60, 60], [0, 60]];

describe("lazo: punto dentro del polígono", () => {
  it("cuadrado: adentro, afuera y fuera de los límites", () => {
    expect(pointInPolygon(30, 30, square)).toBe(true);
    expect(pointInPolygon(5, 30, square)).toBe(false);
    expect(pointInPolygon(30, 55, square)).toBe(false);
  });
  it("polígono cóncavo: el hueco de la «C» queda afuera", () => {
    expect(pointInPolygon(10, 30, cShape)).toBe(true);
    expect(pointInPolygon(40, 30, cShape)).toBe(false);
    expect(pointInPolygon(40, 10, cShape)).toBe(true);
    expect(pointInPolygon(40, 50, cShape)).toBe(true);
  });
  it("área del cuadrado y recorte de puntos muy cercanos", () => {
    expect(Math.abs(polygonArea(square))).toBe(1600);
    const thin = thinPolyline([[0, 0], [1, 0], [2, 0], [10, 0], [11, 0], [30, 0]], 5);
    expect(thin).toEqual([[0, 0], [10, 0], [30, 0]]);
  });
});

describe("lazo: vértices proyectados", () => {
  // «cámara» ortográfica sobre el plano XY: x∈[-50,50]→pantalla horizontal, y∈[-50,50]→vertical (y hacia arriba)
  const k = 1 / 50;
  const ortho = [k, 0, 0, 0, 0, k, 0, 0, 0, 0, -0.01, 0, 0, 0, 0, 1];
  const grid: number[] = [];
  for (let y = -40; y <= 40; y += 10) for (let x = -40; x <= 40; x += 10) grid.push(x, y, 0);

  it("elige los vértices que caen dentro y respeta el eje vertical de la pantalla", () => {
    // pantalla de 100×100: x=0,y=0 → (50,50); y=+40 → fila de arriba (sy=10)
    const poly: P2[] = [[55, 5], [95, 5], [95, 25], [55, 25]]; // arriba a la derecha
    const idx = lassoCandidates(grid, ortho, 100, 100, poly);
    for (const v of idx) {
      expect(grid[3 * v]).toBeGreaterThanOrEqual(10); // derecha
      expect(grid[3 * v + 1]).toBeGreaterThanOrEqual(30); // arriba
    }
    expect(idx.length).toBe(8); // x∈{10,20,30,40} × y∈{30,40}
  });

  it("descarta lo que queda detrás de la cámara y los polígonos de menos de 3 puntos", () => {
    const behind = [k, 0, 0, 0, 0, k, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1]; // w = -1
    expect(lassoCandidates(grid, behind, 100, 100, square)).toEqual([]);
    expect(lassoCandidates(grid, ortho, 100, 100, [[0, 0], [10, 10]])).toEqual([]);
  });
});

describe("lazo: pintar", () => {
  it("cambia solo lo que tenía otra etiqueta y devuelve esos vértices", () => {
    const labels = Int16Array.from([0, 11, 11, 0, 12]);
    const changed = paintVertices(labels, [0, 1, 2, 4], 11);
    expect(changed).toEqual([0, 4]);
    expect(Array.from(labels)).toEqual([11, 11, 11, 0, 11]);
  });
});
