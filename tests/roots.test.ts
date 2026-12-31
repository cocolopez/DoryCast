import { describe, expect, it } from "vitest";
import { estimateRoots, nearestRoot, refineRoots, segmentDistance } from "../src/cbct/roots";
import { buildVolume, sampleHU } from "../src/cbct/volume";
import { phantomSlices } from "./helpers/cbctPhantom";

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
  it("afina la raíz con el CBCT: encuentra una raíz inclinada y más larga que la típica", () => {
    // diente inclinado 15° hacia +x, de 15 mm, dentro de hueso esponjoso
    const t = (15 * Math.PI) / 180, L = 15, R = 2.6;
    const dir = [Math.sin(t), 0, -Math.cos(t)];
    const fn = (x: number, y: number, z: number): number => {
      const along = x * dir[0] + z * dir[2];
      const px = x - along * dir[0], pz = z - along * dir[2];
      const rad = Math.hypot(px, y, pz);
      if (along >= 0 && along <= L && rad < R) return 1600;
      if (along < 0 && rad < R && z > -1) return 1600; // corona (no se usa)
      return 500;
    };
    const vol = buildVolume(phantomSlices({ n: 100, spacing: 0.4, fn }));
    const est = estimateRoots([{ fdi: 11, pivot: [0, 0, 3.5], apical: [0, 0, -1], width: 7.9 }]);
    const ref = refineRoots(est, (p) => sampleHU(vol, p))[0];
    expect(ref.refined).toBe(true);
    const d = [ref.end[0] - ref.start[0], ref.end[1] - ref.start[1], ref.end[2] - ref.start[2]];
    const n = Math.hypot(...d);
    const angle = (Math.acos(-d[2] / n) * 180) / Math.PI;
    expect(angle).toBeGreaterThan(9);
    expect(angle).toBeLessThan(21);
    expect(d[0]).toBeGreaterThan(0);
    expect(n).toBeGreaterThan(13); // típico 12,5; real 15
    expect(n).toBeLessThan(17.5);
    expect(ref.contrast!).toBeGreaterThan(500);
  });
  it("sigue una raíz curva (dilaceración) y termina cerca del ápice real, mejor que la recta", () => {
    // raíz de 15 mm: 7 mm derecha hacia abajo y 8 mm doblada 22° hacia +x; hay una raíz vecina recta a 7 mm
    const R = 2.2, t = (22 * Math.PI) / 180;
    const knee: [number, number] = [0, -7];
    const tip: [number, number] = [knee[0] + 8 * Math.sin(t), knee[1] - 8 * Math.cos(t)];
    const distSeg = (px: number, pz: number, a: [number, number], b: [number, number]): number => {
      const dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz;
      const u = Math.max(0, Math.min(1, ((px - a[0]) * dx + (pz - a[1]) * dz) / l2));
      return Math.hypot(px - (a[0] + u * dx), pz - (a[1] + u * dz));
    };
    const fn = (x: number, y: number, z: number): number => {
      const d1 = Math.min(distSeg(x, z, [0, 0], knee), distSeg(x, z, knee, tip));
      const inRoot = Math.hypot(y, d1) < R;
      const neighbor = Math.hypot(y, distSeg(x, z, [-7, 0], [-7, -13])) < R;
      return inRoot || neighbor ? 1600 : 500;
    };
    const vol = buildVolume(phantomSlices({ n: 110, spacing: 0.4, fn }));
    const est = estimateRoots([{ fdi: 11, pivot: [0, 0, 3.5], apical: [0, 0, -1], width: 7.9 }]);
    const sample = (p: [number, number, number]): number => sampleHU(vol, p);
    const curved = refineRoots(est, sample)[0];
    const straight = refineRoots(est, sample, { curved: false })[0];
    expect(curved.path && curved.path.length > 5).toBe(true);
    const errCurved = Math.hypot(curved.end[0] - tip[0], curved.end[2] - tip[1]);
    const errStraight = Math.hypot(straight.end[0] - tip[0], straight.end[2] - tip[1]);
    expect(errCurved).toBeLessThan(2.5);
    expect(errCurved).toBeLessThan(errStraight);
    // no salta a la raíz vecina: todo el recorrido queda del lado de +x respecto de la vecina
    for (const q of curved.path!) expect(q[0]).toBeGreaterThan(-3.5);
    // la proximidad usa la curva: un punto junto al tramo doblado está cerca; junto al ápice recto estimado, no
    const near = nearestRoot([tip[0] + 3, 0, tip[1]], [tip[0] + 3, 0, tip[1] - 1], 0.5, [curved])!;
    expect(near.mm).toBeLessThan(2);
  });
  it("una raíz recta no se curva sin necesidad", () => {
    const R = 2.4;
    const fn = (x: number, y: number, z: number): number => (z < 0 && z > -14 && Math.hypot(x, y) < R ? 1600 : 500);
    const vol = buildVolume(phantomSlices({ n: 100, spacing: 0.4, fn }));
    const est = estimateRoots([{ fdi: 11, pivot: [0, 0, 3.5], apical: [0, 0, -1], width: 7.9 }]);
    const r = refineRoots(est, (p) => sampleHU(vol, p))[0];
    expect(r.refined).toBe(true);
    expect(r.path).toBeUndefined();
  });
  it("sin contraste (volumen uniforme o ruido) deja la estimación típica", () => {
    const flat = buildVolume(phantomSlices({ n: 60, spacing: 0.5, fn: () => 600 }));
    const est = estimateRoots([{ fdi: 11, pivot: [0, 0, 3.5], apical: [0, 0, -1], width: 8 }]);
    const ref = refineRoots(est, (p) => sampleHU(flat, p));
    expect(ref[0].refined).toBeUndefined();
    expect(ref[0].end).toEqual(est[0].end);
    let seed = 7;
    const noise = buildVolume(phantomSlices({ n: 60, spacing: 0.5, fn: () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return 400 + (seed % 200); } }));
    expect(refineRoots(est, (p) => sampleHU(noise, p))[0].refined).toBeUndefined();
  });
});
