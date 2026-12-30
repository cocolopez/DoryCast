import { describe, expect, it } from "vitest";
import { autoSeeds, doubtfulTeeth, stdWidth } from "../src/analysis/autoSeeds";
import { segmentTeeth } from "../src/analysis/segmentation";
import { measureTeeth } from "../src/analysis/toothMetrics";
import { makeArch } from "./helpers/syntheticArch";

const teeth = [46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36];
const widths = [10.5, 9.5, 7.2, 7.0, 5.8, 5.4, 5.4, 5.8, 7.0, 7.2, 9.5, 10.5];
const all = [47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37];
const UP: [number, number, number] = [0, 0, 1];

function run(curved: boolean, present = teeth) {
  const syn = makeArch({ widths, teeth, curved });
  const right: [number, number, number] = [syn.toothSeeds[0][0] - syn.toothSeeds[11][0], syn.toothSeeds[0][1] - syn.toothSeeds[11][1], 0];
  const s = autoSeeds({ positions: syn.positions, occlusal: UP, rightHint: right, all, present });
  return { syn, s };
}

describe("segmentación automática: semillas", () => {
  it("las semillas extra: 3 por diente salvo muelas (1), y hay encía", () => {
    const { s } = run(true);
    expect(s.teethMulti).toHaveLength(s.teeth.length);
    s.teethMulti.forEach((m, i) => {
      expect([1, 3]).toContain(m.length);
      expect(m[0]).toEqual(s.teeth[i]);
    });
    expect(s.teethMulti.some((m) => m.length === 3)).toBe(true);
    expect(s.gum.length).toBeGreaterThanOrEqual(3);
  });

  for (const curved of [true]) {
    it(`cada semilla cae dentro de su diente (arcada en herradura)`, () => {
      const { syn, s } = run(curved);
      expect(s.teeth).toHaveLength(12);
      expect(s.gum.length).toBeGreaterThanOrEqual(2);
      const idx = (p: number[]): number => {
        let b = 0, bd = Infinity;
        for (let v = 0; v < syn.positions.length / 3; v++) {
          const d = Math.hypot(syn.positions[3 * v] - p[0], syn.positions[3 * v + 1] - p[1], syn.positions[3 * v + 2] - p[2]);
          if (d < bd) { bd = d; b = v; }
        }
        return b;
      };
      let ok = 0;
      s.teeth.forEach((p, i) => { if (syn.truth[idx(p)] === teeth[i]) ok++; });
      expect(ok).toBeGreaterThanOrEqual(11); // alguna de las muelas puede caer en el límite
      for (const g of s.gum) expect(syn.truth[idx(g)]).toBe(0);
    });
  }
  it("con las semillas automáticas la segmentación acierta casi todo", () => {
    const { syn, s } = run(true);
    const res = segmentTeeth({ positions: syn.positions, index: syn.index, occlusal: UP, options: { gumSpeed: 1 }, seeds: [...teeth.flatMap((t, i) => s.teethMulti[i].map((point) => ({ label: t, point }))), ...s.gum.map((p) => ({ label: 0, point: p }))] });
    let ok = 0, all2 = 0;
    for (let v = 0; v < res.labels.length; v++) {
      if (syn.ambiguous[v]) continue;
      all2++;
      if (res.labels[v] === syn.truth[v]) ok++;
    }
    expect(ok / all2).toBeGreaterThan(0.93);
    const m = measureTeeth(syn.positions, res.labels, teeth, UP, res.spacing);
    expect(m).toHaveLength(12);
    m.forEach((x, i) => expect(Math.abs(x.width - widths[i])).toBeLessThan(0.8));
  });
  it("un diente ausente no corre a los vecinos", () => {
    const present = teeth.filter((t) => t !== 43);
    const { syn, s } = run(true, present);
    expect(s.teeth).toHaveLength(11);
    // la semilla del 42 sigue en el 42 aunque falte el 43 en la lista
    const p = s.teeth[present.indexOf(42)];
    let b = 0, bd = Infinity;
    for (let v = 0; v < syn.positions.length / 3; v++) {
      const d = Math.hypot(syn.positions[3 * v] - p[0], syn.positions[3 * v + 1] - p[1], syn.positions[3 * v + 2] - p[2]);
      if (d < bd) { bd = d; b = v; }
    }
    expect(syn.truth[b]).toBe(42);
  });
  it("rechaza mallas sin relieve", () => {
    const pos = new Float32Array(3 * 500);
    for (let i = 0; i < 500; i++) { pos[3 * i] = i % 25; pos[3 * i + 1] = Math.floor(i / 25); }
    expect(() => autoSeeds({ positions: pos, occlusal: UP, rightHint: [1, 0, 0], all, present: teeth })).toThrow();
  });
  it("doubtfulTeeth marca anchos raros y pocos puntos", () => {
    const m = (fdi: number, width: number, vertexCount = 1000) => ({ fdi, width, vertexCount, centroid: [0, 0, 0] as [number, number, number] });
    const d = doubtfulTeeth([m(11, stdWidth(11)), m(12, 2), m(13, 15), m(14, stdWidth(14), 100), m(15, stdWidth(15))]);
    expect(d.map((x) => x.fdi)).toEqual([12, 13, 14]);
  });
});

describe("segmentación automática: robustez", () => {
  it("arcada girada y con ruido de superficie", () => {
    const syn = makeArch({ widths, teeth, curved: true, noise: 0.15 });
    const th = (53 * Math.PI) / 180, c = Math.cos(th), s = Math.sin(th);
    const pos = new Float32Array(syn.positions.length);
    for (let i = 0; i < pos.length; i += 3) {
      pos[i] = syn.positions[i] * c - syn.positions[i + 1] * s + 11;
      pos[i + 1] = syn.positions[i] * s + syn.positions[i + 1] * c - 4;
      pos[i + 2] = syn.positions[i + 2];
    }
    const dx = syn.toothSeeds[0][0] - syn.toothSeeds[11][0], dy = syn.toothSeeds[0][1] - syn.toothSeeds[11][1];
    const right: [number, number, number] = [dx * c - dy * s, dx * s + dy * c, 0];
    const r = autoSeeds({ positions: pos, occlusal: UP, rightHint: right, all, present: teeth });
    const res = segmentTeeth({ positions: pos, index: syn.index, occlusal: UP, seeds: [...teeth.map((t, i) => ({ label: t, point: r.teeth[i] })), ...r.gum.map((p) => ({ label: 0, point: p }))] });
    let ok = 0, n = 0;
    for (let v = 0; v < res.labels.length; v++) {
      if (syn.ambiguous[v]) continue;
      n++;
      if (res.labels[v] === syn.truth[v]) ok++;
    }
    expect(ok / n).toBeGreaterThan(0.9);
  });
});

describe("gumAlongPoints", () => {
  it("devuelve encía a lo largo de los dientes marcados y nada con menos de 3 puntos", async () => {
    const { gumAlongPoints } = await import("../src/analysis/autoSeeds");
    const a = makeArch({ widths, teeth: all.slice(1, 13), curved: true, height: 14 });
    expect(gumAlongPoints(a.positions, UP, [1, 0, 0], a.toothSeeds.slice(0, 2))).toEqual([]);
    const g = gumAlongPoints(a.positions, UP, [1, 0, 0], a.toothSeeds);
    expect(g.length).toBeGreaterThan(4);
    for (const p of g) expect(p[2]).toBeLessThan(7); // encía, no corona (las coronas llegan a 14 mm)
  });
});
