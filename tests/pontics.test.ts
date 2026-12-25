// Pónticos: huecos, medidas propuestas y malla cerrada. Arcada sintética con un diente quitado.
import { describe, expect, it } from "vitest";
import { LOWER_ORDER } from "../src/analysis/bolton";
import { measureTeeth } from "../src/analysis/toothMetrics";
import { computeFrames } from "../src/analysis/setup";
import { dot } from "../src/analysis/vec";
import type { Vec3 } from "../src/analysis/vec";
import type { AndrewsArch } from "../src/analysis/andrews";
import { LEVELS, MIN_GAP, RING, buildPontic, findGaps, profile, proposePontics } from "../src/analysis/pontics";
import { openEdges, signedVolume } from "../src/export/geometry";
import { makeArch } from "./helpers/syntheticArch";

const up: Vec3 = [0, 0, 1];
const allTeeth = [46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36];
const allWidths = [10.5, 9.5, 7.2, 7, 5.8, 5.4, 5.4, 5.8, 7, 7.2, 9.5, 10.5];

/** Arcada con los dientes `drop` ausentes: al faltar, los vecinos se separan por el ancho que ocupaba (se arma con un hueco). */
function archWithout(drop: number[]) {
  // Se arma la arcada completa y se quita la etiqueta de los ausentes, dejando su espacio vacío (encía) tal cual.
  const raw = makeArch({ widths: allWidths, teeth: allTeeth, curved: true, step: 0.3 });
  const labels = Int16Array.from(raw.truth);
  for (let i = 0; i < labels.length; i++) if (drop.includes(labels[i])) labels[i] = 0;
  const metrics = measureTeeth(raw.positions, labels, LOWER_ORDER, up, 0.3);
  const present = LOWER_ORDER.filter((f) => metrics.some((m) => m.fdi === f));
  const frames = computeFrames(present.map((f) => ({ fdi: f, centroid: metrics.find((m) => m.fdi === f)!.centroid })), up);
  const arch: AndrewsArch = { positions: raw.positions, index: raw.index, labels, frames, occlusal: up };
  const widths: Record<number, number> = {};
  for (const m of metrics) widths[m.fdi] = m.width;
  return { arch, widths, metrics };
}

describe("huecos", () => {
  it("una arcada completa no tiene huecos", () => {
    const { arch, widths } = archWithout([]);
    expect(proposePontics(arch, LOWER_ORDER, widths).specs).toHaveLength(0);
  });
  it("un diente ausente entre dos presentes da un hueco del ancho de ese diente", () => {
    const { widths, metrics } = archWithout([43]);
    const teeth = metrics.map((m) => ({ fdi: m.fdi, centroid: m.centroid, width: widths[m.fdi] }));
    const g = findGaps(LOWER_ORDER, teeth, up);
    expect(g).toHaveLength(1);
    expect(g[0].fdi).toBe(43);
    expect(g[0].left).toBe(44);
    expect(g[0].right).toBe(42);
    expect(g[0].width).toBeGreaterThan(5.5);
    expect(g[0].width).toBeLessThan(8.5);
  });
  it("dos ausentes seguidos reparten el ancho total", () => {
    const { widths, metrics } = archWithout([43, 42]);
    const teeth = metrics.map((m) => ({ fdi: m.fdi, centroid: m.centroid, width: widths[m.fdi] }));
    const g = findGaps(LOWER_ORDER, teeth, up);
    expect(g.map((x) => x.fdi).sort()).toEqual([42, 43]);
    expect(g[0].width + g[1].width).toBeCloseTo(g[0].total, 6);
    expect(g[0].total).toBeGreaterThan(11);
  });
  it("una ausencia en el extremo no genera hueco", () => {
    const { widths, metrics } = archWithout([36]);
    const teeth = metrics.map((m) => ({ fdi: m.fdi, centroid: m.centroid, width: widths[m.fdi] }));
    expect(findGaps(LOWER_ORDER, teeth, up)).toHaveLength(0);
  });
});

describe("póntico propuesto", () => {
  const { arch, widths } = archWithout([43]);
  const { specs } = proposePontics(arch, LOWER_ORDER, widths);
  it("mide como los vecinos y apoya en la encía", () => {
    expect(specs).toHaveLength(1);
    const s = specs[0];
    expect(s.width).toBeGreaterThan(5);
    expect(s.width).toBeLessThan(8.5);
    expect(s.height).toBeGreaterThan(1.5);
    expect(s.depth).toBeGreaterThan(4);
    const f44 = arch.frames.get(44)!;
    expect(Math.abs(dot(s.center, up) - (dot(f44.pivot, up) - 1.7 - 0.6))).toBeLessThan(2.5);
  });
  it("la malla es cerrada, con volumen positivo y las medidas pedidas", () => {
    const s = { ...specs[0], width: 7, depth: 6, height: 8 };
    const m = buildPontic(s);
    expect(m.positions.length / 3).toBe(RING * LEVELS + 2);
    expect(openEdges(m.index, m.positions.length / 3)).toBe(0);
    const vol = signedVolume(m.positions, m.index);
    expect(vol).toBeGreaterThan(0);
    expect(vol).toBeLessThan(7 * 6 * 8);
    expect(vol).toBeGreaterThan(0.35 * 7 * 6 * 8);
    let tMin = Infinity, tMax = -Infinity, zMax = -Infinity, zMin = Infinity;
    for (let i = 0; i < m.positions.length; i += 3) {
      const p: Vec3 = [m.positions[i], m.positions[i + 1], m.positions[i + 2]];
      const q: Vec3 = [p[0] - s.center[0], p[1] - s.center[1], p[2] - s.center[2]];
      tMin = Math.min(tMin, dot(q, s.t)); tMax = Math.max(tMax, dot(q, s.t));
      zMax = Math.max(zMax, dot(q, s.v)); zMin = Math.min(zMin, dot(q, s.v));
    }
    expect(tMax - tMin).toBeLessThanOrEqual(7.001);
    expect(tMax - tMin).toBeGreaterThan(6.2);
    expect(zMax).toBeCloseTo(8, 6);
    expect(zMin).toBeCloseTo(0, 6);
  });
  it("los ajustes mueven la malla sin deformarla", () => {
    const a = buildPontic(specs[0]);
    const b = buildPontic({ ...specs[0], shift: 1, raise: 0.5 });
    const d = [b.positions[0] - a.positions[0], b.positions[1] - a.positions[1], b.positions[2] - a.positions[2]];
    expect(Math.hypot(...d)).toBeCloseTo(Math.hypot(1, 0.5), 6);
  });
  it("el perfil cierra arriba y abomba en el medio", () => {
    expect(profile(1)).toBeCloseTo(0, 6);
    expect(profile(0.5)).toBeGreaterThan(profile(0));
    expect(MIN_GAP).toBe(3);
  });
});

describe("póntico y arcada contraria", () => {
  /** Placa de puntos horizontal a la altura `z` sobre toda la zona de la arcada. */
  const slab = (z: number): number[] => {
    const out: number[] = [];
    for (let x = -45; x <= 45; x += 0.5) for (let y = -45; y <= 45; y += 0.5) out.push(x, y, z);
    return out;
  };
  it("limita la altura cuando la contraria deja poco espacio y lo anota", () => {
    const { arch, widths } = archWithout([43]);
    const free = proposePontics(arch, LOWER_ORDER, widths).specs[0];
    const base = free.center[2];
    const lim = proposePontics(arch, LOWER_ORDER, widths, slab(base + 3.4)).specs[0];
    expect(lim.height).toBeCloseTo(3.1, 1);
    expect(lim.height).toBeLessThan(free.height);
    expect(lim.note).toMatch(/limitada/);
  });
  it("con mucho espacio no cambia la altura y anota el espacio libre", () => {
    const { arch, widths } = archWithout([43]);
    const free = proposePontics(arch, LOWER_ORDER, widths).specs[0];
    const r = proposePontics(arch, LOWER_ORDER, widths, slab(free.center[2] + free.height + 5)).specs[0];
    expect(r.height).toBeCloseTo(free.height, 5);
    expect(r.note).toMatch(/espacio libre/);
  });
  it("si la contraria está lejos o no está, no hace nada", () => {
    const { arch, widths } = archWithout([43]);
    const free = proposePontics(arch, LOWER_ORDER, widths).specs[0];
    expect(proposePontics(arch, LOWER_ORDER, widths, slab(free.center[2] + 80)).specs[0].note).toBeUndefined();
    expect(proposePontics(arch, LOWER_ORDER, widths, []).specs[0].note).toBeUndefined();
  });
});
