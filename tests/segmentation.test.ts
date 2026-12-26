// Pruebas de la segmentación y de las medidas por diente, con arcadas sintéticas.
import { describe, expect, it } from "vitest";
import { segmentTeeth, weldVertices } from "../src/analysis/segmentation";
import type { SegInput } from "../src/analysis/segmentation";
import { archLength, measureTeeth } from "../src/analysis/toothMetrics";
import { makeArch } from "./helpers/syntheticArch";
import type { Synthetic } from "./helpers/syntheticArch";

const teeth = [46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36];
const widths = [10.5, 9.5, 7.2, 7.0, 5.8, 5.4, 5.4, 5.8, 7.0, 7.2, 9.5, 10.5];
const UP: [number, number, number] = [0, 0, 1];

function inputFor(syn: Synthetic, extra: Partial<SegInput> = {}): SegInput {
  return {
    positions: syn.positions,
    index: syn.index,
    occlusal: UP,
    seeds: [...teeth.map((t, i) => ({ label: t, point: syn.toothSeeds[i] })), ...syn.gumSeeds.map((p) => ({ label: 0, point: p }))],
    ...extra,
  };
}

/** Exactitud sobre los vértices que no están pegados a un límite. */
function accuracy(labels: Int16Array, syn: Synthetic): { tooth: number; gum: number } {
  let tOk = 0, tAll = 0, gOk = 0, gAll = 0;
  for (let v = 0; v < labels.length; v++) {
    if (syn.ambiguous[v]) continue;
    if (syn.truth[v] > 0) {
      tAll++;
      if (labels[v] === syn.truth[v]) tOk++;
    } else {
      gAll++;
      if (labels[v] === 0) gOk++;
    }
  }
  return { tooth: tOk / tAll, gum: gOk / gAll };
}

describe("soldado de vértices", () => {
  it("une posiciones repetidas", () => {
    const p = new Float32Array([0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 5, 5, 5]);
    const w = weldVertices(p);
    expect(w.count).toBe(3);
    expect(w.map[0]).toBe(w.map[2]);
    expect(w.map[1]).toBe(w.map[3]);
  });
});

describe("segmentación", () => {
  const straight = makeArch({ widths, teeth, curved: false });

  it("arcada recta: separa dientes y encía", () => {
    const r = segmentTeeth(inputFor(straight));
    const acc = accuracy(r.labels, straight);
    expect(acc.tooth).toBeGreaterThan(0.95);
    expect(acc.gum).toBeGreaterThan(0.95);
    expect(r.flippedNormals).toBe(false);
  });

  it("arcada en herradura", () => {
    const curved = makeArch({ widths, teeth, curved: true });
    const acc = accuracy(segmentTeeth(inputFor(curved)).labels, curved);
    expect(acc.tooth).toBeGreaterThan(0.95);
    expect(acc.gum).toBeGreaterThan(0.95);
  });

  it("tolera ruido en la superficie", () => {
    const noisy = makeArch({ widths, teeth, noise: 0.03 });
    const acc = accuracy(segmentTeeth(inputFor(noisy)).labels, noisy);
    expect(acc.tooth).toBeGreaterThan(0.9);
    expect(acc.gum).toBeGreaterThan(0.9);
  });

  it("detecta y corrige una malla con las normales invertidas", () => {
    const flipped = makeArch({ widths, teeth, flip: true });
    const r = segmentTeeth(inputFor(flipped));
    expect(r.flippedNormals).toBe(true);
    const acc = accuracy(r.labels, flipped);
    expect(acc.tooth).toBeGreaterThan(0.95);
  });

  it("da el mismo resultado con triángulos sin índice (vértices repetidos)", () => {
    const withIdx = segmentTeeth(inputFor(straight));
    const nt = straight.index.length / 3;
    const pos = new Float32Array(nt * 9);
    for (let i = 0; i < straight.index.length; i++) {
      const v = straight.index[i];
      pos.set(straight.positions.subarray(3 * v, 3 * v + 3), 3 * i);
    }
    const r = segmentTeeth({ ...inputFor(straight), positions: pos, index: null });
    expect(r.weldedVertices).toBe(straight.positions.length / 3);
    // Cada esquina del modelo sin índice debe tener la etiqueta de su vértice original.
    let same = 0;
    for (let i = 0; i < straight.index.length; i++) if (r.labels[i] === withIdx.labels[straight.index[i]]) same++;
    expect(same / straight.index.length).toBeGreaterThan(0.99);
  });

  it("falta de semillas = error claro", () => {
    expect(() => segmentTeeth({ ...inputFor(straight), seeds: [] })).toThrow(/semilla de diente/);
    expect(() =>
      segmentTeeth({ ...inputFor(straight), seeds: [{ label: 46, point: straight.toothSeeds[0] }] }),
    ).toThrow(/encía/);
  });

  it("un diente ausente (sin semilla) no rompe a los vecinos", () => {
    const keep = teeth.map((t, i) => ({ t, i })).filter((x) => x.t !== 43);
    const r = segmentTeeth({
      ...inputFor(straight),
      seeds: [...keep.map((x) => ({ label: x.t, point: straight.toothSeeds[x.i] })), ...straight.gumSeeds.map((p) => ({ label: 0, point: p }))],
    });
    const neighbor = r.labels.reduce((n, l) => n + (l === 44 ? 1 : 0), 0);
    expect(neighbor).toBeGreaterThan(0);
    expect(r.labels.includes(43)).toBe(false);
  });

  it("rinde: ~50 mil triángulos en pocos segundos", () => {
    const big = makeArch({ widths, teeth, step: 0.2 });
    const t0 = Date.now();
    segmentTeeth(inputFor(big));
    expect(Date.now() - t0).toBeLessThan(8000);
  });
});

describe("medidas por diente", () => {
  const straight = makeArch({ widths, teeth, curved: false });
  const seg = segmentTeeth(inputFor(straight));

  it("ancho mesiodistal cercano al real (arcada recta)", () => {
    const m = measureTeeth(straight.positions, seg.labels, teeth, UP, seg.spacing);
    expect(m.length).toBe(12);
    m.forEach((tm, i) => expect(Math.abs(tm.width - widths[i])).toBeLessThan(0.5));
  });

  it("el largo de arco de dientes alineados ≈ suma de anchos", () => {
    const m = measureTeeth(straight.positions, seg.labels, teeth, UP, seg.spacing);
    const sum = widths.reduce((a, b) => a + b, 0);
    expect(Math.abs(archLength(m, UP) - sum)).toBeLessThan(1.0);
  });

  it("arcada en herradura: anchos dentro del 6 %", () => {
    const curved = makeArch({ widths, teeth, curved: true });
    const r = segmentTeeth(inputFor(curved));
    const m = measureTeeth(curved.positions, r.labels, teeth, UP, r.spacing);
    expect(m.length).toBe(12);
    m.forEach((tm, i) => expect(Math.abs(tm.width - widths[i]) / widths[i]).toBeLessThan(0.06));
  });

  it("ignora dientes con muy pocos vértices", () => {
    const labels = new Int16Array(seg.labels.length);
    labels[0] = 46; // un solo vértice
    expect(measureTeeth(straight.positions, labels, teeth, UP)).toEqual([]);
  });
});

import { maxCrownHeight } from "../src/analysis/segmentation";
describe("corona máxima", () => {
  it("la altura máxima depende del tipo de diente", () => {
    expect(maxCrownHeight(11)).toBeGreaterThan(maxCrownHeight(16));
    expect(maxCrownHeight(13)).toBeGreaterThan(maxCrownHeight(14));
  });
});
