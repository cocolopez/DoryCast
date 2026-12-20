import { describe, expect, it } from "vitest";
import { estimateRoots, nearestRoot, segmentDistance } from "../src/cbct/roots";

describe("raíces estimadas", () => {
  it("distancia entre segmentos: paralelos, cruzados y extremos", () => {
    expect(segmentDistance([0, 0, 0], [10, 0, 0], [0, 3, 0], [10, 3, 0])).toBeCloseTo(3, 9);
    expect(segmentDistance([0, 0, 0], [10, 0, 0], [5, 2, -5], [5, 2, 5])).toBeCloseTo(2, 9);
    expect(segmentDistance([0, 0, 0], [1, 0, 0], [4, 0, 0], [6, 0, 0])).toBeCloseTo(3, 9);
    expect(segmentDistance([0, 0, 0], [0, 0, 0], [3, 4, 0], [3, 4, 0])).toBeCloseTo(5, 9);
  });
  it("cada diente da una cápsula hacia apical; el canino es más largo que el incisivo", () => {
    const r = estimateRoots([
      { fdi: 11, pivot: [0, 0, 0], apical: [0, 0, 1], width: 8.5 },
      { fdi: 13, pivot: [10, 0, 0], apical: [0, 0, 1], width: 7.5 },
    ]);
    expect(r[0].start[2]).toBeCloseTo(3.5, 6);
    expect(r[1].end[2] - r[1].start[2]).toBeGreaterThan(r[0].end[2] - r[0].start[2]);
    expect(r[0].radius).toBeGreaterThan(2);
  });
  it("detecta la raíz más cercana al tornillo", () => {
    const roots = estimateRoots([
      { fdi: 11, pivot: [0, 0, 0], apical: [0, 0, 1], width: 8 },
      { fdi: 21, pivot: [20, 0, 0], apical: [0, 0, 1], width: 8 },
    ]);
    const near = nearestRoot([6, 0, 5], [6, 0, 11], 0.8, roots)!;
    expect(near.fdi).toBe(11);
    expect(near.mm).toBeCloseTo(6 - 0.8 - roots[0].radius, 6);
    const cross = nearestRoot([0, 0, 8], [0, 0, 12], 0.8, roots)!;
    expect(cross.mm).toBeLessThan(0);
  });
});
