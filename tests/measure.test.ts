import { describe, expect, it } from "vitest";
import { angleDeg, dist, fitView, imageToScreen, measureLabel, pointsNeeded, polyline, screenToImage, zoomAt } from "../src/cbct/measure";

const sc = { mmX: 0.3, mmY: 0.3 };

describe("mediciones del CBCT", () => {
  it("distancia con píxeles no cuadrados", () => {
    expect(dist([0, 0], [10, 0], { mmX: 0.3, mmY: 0.15 })).toBeCloseTo(3, 6);
    expect(dist([0, 0], [0, 10], { mmX: 0.3, mmY: 0.15 })).toBeCloseTo(1.5, 6);
    expect(dist([0, 0], [3, 4], { mmX: 1, mmY: 1 })).toBeCloseTo(5, 6);
  });

  it("poligonal de varios puntos: tramos y total", () => {
    const r = polyline([[0, 0], [10, 0], [10, 10], [0, 10]], sc);
    expect(r.segments).toHaveLength(3);
    expect(r.total).toBeCloseTo(9, 6);
    expect(polyline([[1, 1]], sc)).toEqual({ segments: [], total: 0 });
  });

  it("ángulo en el vértice", () => {
    expect(angleDeg([10, 0], [0, 0], [0, 10], sc)).toBeCloseTo(90, 6);
    expect(angleDeg([10, 0], [0, 0], [-10, 0], sc)).toBeCloseTo(180, 6);
    expect(angleDeg([10, 0], [0, 0], [10, 10], sc)).toBeCloseTo(45, 6);
    expect(angleDeg([0, 0], [0, 0], [1, 1], sc)).toBeNull();
  });

  it("textos de las mediciones", () => {
    expect(measureLabel({ kind: "dist", plane: "axial", slice: 0, pts: [[0, 0], [100, 0]] }, sc)).toEqual(["30,0 mm"]);
    const l = measureLabel({ kind: "dist", plane: "axial", slice: 0, pts: [[0, 0], [100, 0], [100, 50]] }, sc);
    expect(l).toEqual(["30,0 mm", "15,0 mm", "Total 45,0 mm"]);
    expect(measureLabel({ kind: "angle", plane: "axial", slice: 0, pts: [[10, 0], [0, 0], [0, 10]] }, sc)).toEqual(["90,0°"]);
    expect(measureLabel({ kind: "hu", plane: "axial", slice: 0, pts: [[1, 1], [2, 2]] }, sc, (p) => (p[0] === 1 ? 812.4 : null))).toEqual(["812 HU", "—"]);
    expect(measureLabel({ kind: "dist", plane: "axial", slice: 0, pts: [[0, 0]] }, sc)).toEqual([]);
  });

  it("puntos que pide cada herramienta", () => {
    expect(pointsNeeded("dist")).toBe(0);
    expect(pointsNeeded("angle")).toBe(3);
    expect(pointsNeeded("hu")).toBe(1);
  });

  it("la vista encuadra y las conversiones son inversas", () => {
    const v = fitView(668, 668, sc, 1000, 500);
    const a = imageToScreen(v, [0, 0], sc), b = imageToScreen(v, [668, 668], sc);
    expect(b[1] - a[1]).toBeLessThanOrEqual(500);
    expect((a[0] + b[0]) / 2).toBeCloseTo(500, 3);
    const p = screenToImage(v, imageToScreen(v, [123.4, 56.7], sc), sc);
    expect(p[0]).toBeCloseTo(123.4, 6);
    expect(p[1]).toBeCloseTo(56.7, 6);
  });

  it("el zoom deja fijo el punto bajo el dedo y respeta los límites", () => {
    const v = fitView(100, 100, sc, 400, 400);
    const f: [number, number] = [150, 120];
    const before = screenToImage(v, f, sc);
    const z = zoomAt(v, f[0], f[1], 2, 0.1, 1000);
    const after = screenToImage(z, f, sc);
    expect(after[0]).toBeCloseTo(before[0], 6);
    expect(after[1]).toBeCloseTo(before[1], 6);
    expect(z.scale).toBeCloseTo(v.scale * 2, 6);
    expect(zoomAt(v, 0, 0, 1e9, 0.1, 50).scale).toBe(50);
  });
});
