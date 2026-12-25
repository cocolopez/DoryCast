import { describe, expect, it } from "vitest";
import { snapResult, snapSeeds } from "../src/analysis/snapLasso";
import { segmentTeeth } from "../src/analysis/segmentation";
import { makeArch } from "./helpers/syntheticArch";

const teeth = [46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36];
const widths = [10.5, 9.5, 7.2, 7.0, 5.8, 5.4, 5.4, 5.8, 7.0, 7.2, 9.5, 10.5];
const UP: [number, number, number] = [0, 0, 1];

describe("lazo inteligente", () => {
  const syn = makeArch({ widths, teeth, curved: true });
  const n = syn.positions.length / 3;
  // Estado de partida: encía en todo, salvo el 44 que ya está bien y el 45 que no se segmentó.
  const labels = new Int16Array(n);
  for (let v = 0; v < n; v++) if (syn.truth[v] !== 45 && syn.truth[v] !== 0) labels[v] = syn.truth[v];
  const inTooth = (t: number) => Array.from({ length: n }, (_, v) => v).filter((v) => syn.truth[v] === t && !syn.ambiguous[v]);

  it("completa el diente entero a partir de un pedazo marcado", () => {
    const all45 = inTooth(45);
    // el usuario marca solo un tercio central
    const xs = all45.map((v) => syn.positions[3 * v]);
    const mid = (Math.min(...xs) + Math.max(...xs)) / 2;
    const sel = all45.filter((v) => Math.abs(syn.positions[3 * v] - mid) < 1 && true).slice(0, Math.floor(all45.length / 3));
    const seeds = snapSeeds(syn.positions, labels, sel, 45)!;
    expect(seeds).not.toBeNull();
    const res = segmentTeeth({ positions: syn.positions, index: syn.index, occlusal: UP, seeds });
    const paint = new Set(snapResult(res.labels, labels, sel, 45));
    let hit = 0;
    for (const v of all45) if (paint.has(v)) hit++;
    expect(hit / all45.length).toBeGreaterThan(0.85);
    // no invade otros dientes ni la encía lejana
    let wrong = 0;
    for (const v of paint) if (syn.truth[v] !== 45 && !syn.ambiguous[v]) wrong++;
    expect(wrong / paint.size).toBeLessThan(0.1);
  });

  it("no le roba vértices a otro diente ya segmentado", () => {
    const sel = inTooth(45).slice(0, 50);
    const seeds = snapSeeds(syn.positions, labels, sel, 45)!;
    const res = segmentTeeth({ positions: syn.positions, index: syn.index, occlusal: UP, seeds });
    for (const v of snapResult(res.labels, labels, sel, 45)) if (!sel.includes(v)) expect([0, 45]).toContain(labels[v]);
  });

  it("sin selección, con encía elegida o sin encía lejana no hay semillas", () => {
    expect(snapSeeds(syn.positions, labels, [], 45)).toBeNull();
    expect(snapSeeds(syn.positions, labels, inTooth(45), 0)).toBeNull();
    expect(snapSeeds(syn.positions, new Int16Array(n).fill(44), inTooth(45), 45)).toBeNull();
  });

  it("solo roba superficie de dientes marcados como robables", () => {
    const newL = Int16Array.from([45, 45, 45, 45]);
    const oldL = Int16Array.from([0, 44, 46, 45]);
    expect(snapResult(newL, oldL, [], 45).sort()).toEqual([0, 3]);
    expect(snapResult(newL, oldL, [], 45, new Set([44])).sort()).toEqual([0, 1, 3]);
  });
});
