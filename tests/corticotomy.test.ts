// Guía de corticotomía y espesor de cortical con datos sintéticos.
import { describe, expect, it } from "vitest";
import { LOWER_ORDER } from "../src/analysis/bolton";
import { measureTeeth } from "../src/analysis/toothMetrics";
import { dot, sub } from "../src/analysis/vec";
import type { Vec3 } from "../src/analysis/vec";
import { signedVolume } from "../src/export/geometry";
import { makeIdbArch } from "../src/idb/placement";
import { estimateRoots } from "../src/cbct/roots";
import { corticalThickness, summarizeCortex } from "../src/cbct/cortex";
import { DEFAULT_CORT, SAFE_ROOT_DISTANCE, adjacentPairs, buildCorticotomyGuide, cutLines, pairName, planeToRootsDistance, slotField } from "../src/idb/corticotomy";
import { makeArch } from "./helpers/syntheticArch";

const teeth = [46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36];
const widths = [10.5, 9.5, 7.2, 7, 5.8, 5.4, 5.4, 5.8, 7, 7.2, 9.5, 10.5];
const raw = makeArch({ widths, teeth, curved: true, step: 0.3 });
const up: Vec3 = [0, 0, 1];
const metrics = measureTeeth(raw.positions, raw.truth, LOWER_ORDER, up, 0.3);
const arch = makeIdbArch({ positions: raw.positions, index: raw.index, labels: raw.truth, metrics, order: LOWER_ORDER, occlusal: up });
const roots = estimateRoots([...arch.frames.entries()].map(([fdi, fr]) => ({ fdi, pivot: fr.pivot, apical: [-fr.v[0], -fr.v[1], -fr.v[2]] as Vec3, width: metrics.find((m) => m.fdi === fdi)!.width })));
const opt = { ...DEFAULT_CORT, voxel: 0.4 };

describe("pares y líneas", () => {
  it("pares vecinos presentes, en el orden de la arcada", () => {
    const p = adjacentPairs(LOWER_ORDER, arch.frames.keys());
    expect(p).toHaveLength(11);
    expect(p[0]).toEqual({ a: 46, b: 45 });
    expect(pairName(p[5])).toBe("41-31");
  });
  it("la línea de corte cae entre los dos dientes, en la cara vestibular y baja el largo pedido", () => {
    const [l] = cutLines(arch, [{ a: 44, b: 43 }], roots, opt);
    const f44 = arch.frames.get(44)!, f43 = arch.frames.get(43)!;
    const mid = [(f44.pivot[0] + f43.pivot[0]) / 2, (f44.pivot[1] + f43.pivot[1]) / 2, (f44.pivot[2] + f43.pivot[2]) / 2] as Vec3;
    const q = sub(l.top, mid);
    expect(Math.abs(dot(q, l.t))).toBeLessThan(1.5);
    expect(dot(q, l.b)).toBeGreaterThan(1.5);
    expect(Math.hypot(...sub(l.top, l.bottom))).toBeCloseTo(opt.cutLength, 6);
    expect(dot(sub(l.top, l.bottom), up)).toBeCloseTo(opt.cutLength, 6);
  });
  it("distancia a las raíces: lejos si el corte es corto y cruza si se mete en la raíz", () => {
    const f = arch.frames.get(44)!;
    const r = roots.filter((x) => x.fdi === 44);
    // un punto pegado a la raíz del 44: el plano la atraviesa
    const d = planeToRootsDistance(f.pivot, [0, 1, 0], up, 3, 10, r);
    expect(d).toBeLessThan(0);
    expect(planeToRootsDistance(f.pivot, [0, 1, 0], up, 3, 10, [])).toBeNull();
  });
  it("avisa cuando el corte queda a menos de 1 mm de una raíz", () => {
    const fake = roots.map((r) => ({ ...r, radius: 8 })); // raíces muy gruesas: no queda espacio
    const [l] = cutLines(arch, [{ a: 44, b: 43 }], fake, opt);
    expect(l.rootDistance!).toBeLessThan(SAFE_ROOT_DISTANCE);
    expect(l.warnings.length).toBe(1);
    const [ok] = cutLines(arch, [{ a: 44, b: 43 }], roots.map((r) => ({ ...r, radius: 0.3 })), opt);
    expect(ok.warnings.length).toBe(0);
  });
});

describe("guía", () => {
  it("genera una malla con ranura sobre el espacio interdental y sin ranura no hay hueco", async () => {
    const lines = cutLines(arch, [{ a: 44, b: 43 }], roots, opt);
    const g = await buildCorticotomyGuide(arch, lines, opt);
    expect(g).not.toBeNull();
    const r = g!.result;
    expect(signedVolume(r.positions, r.index)).toBeGreaterThan(20);
    expect(r.stats.openEdges).toBeLessThanOrEqual(r.stats.triangles * 0.003);
    // ningún vértice dentro de la ranura (con un margen por el tamaño del vóxel)
    let inside = 0;
    for (let i = 0; i < r.positions.length; i += 3) {
      const p: Vec3 = [r.positions[i], r.positions[i + 1], r.positions[i + 2]];
      if (slotField(p, lines[0], opt, 1e3) > 0.45) inside++;
    }
    expect(inside).toBe(0);
    // una guía sin ranura de la misma zona tiene vértices donde antes iba la ranura
    const none = await buildCorticotomyGuide(arch, [{ ...lines[0] }], { ...opt, slot: 0.05 });
    let around = 0;
    for (let i = 0; i < none!.result.positions.length; i += 3) {
      const p: Vec3 = [none!.result.positions[i], none!.result.positions[i + 1], none!.result.positions[i + 2]];
      if (slotField(p, lines[0], { ...opt, slot: 1.2 }, 1e3) > 0.45) around++;
    }
    expect(around).toBeGreaterThan(0);
    expect(g!.teeth).toContain(44);
    expect(g!.teeth).toContain(43);
  }, 60000);
  it("sin líneas no hay guía", async () => {
    expect(await buildCorticotomyGuide(arch, [], opt)).toBeNull();
  });
});

describe("cortical", () => {
  // Hueso sintético: aire hasta 1,5 mm; cortical (1200 HU) de 1,5 a 2,7 mm; esponjosa (500 HU) después.
  const sample = (p: Vec3): number => (p[0] < 1.5 ? -500 : p[0] < 2.7 ? 1200 : 500);
  const th = { bone: 300, cortical: 700 };
  it("mide la superficie y el espesor", () => {
    const r = corticalThickness(sample, [0, 0, 0], [1, 0, 0], th, 8, 0.1);
    expect(r.surface!).toBeCloseTo(1.5, 1);
    expect(r.thickness!).toBeCloseTo(1.2, 1);
  });
  it("sin hueso devuelve null y sin cortical devuelve 0", () => {
    expect(corticalThickness(() => -800, [0, 0, 0], [1, 0, 0], th).surface).toBeNull();
    expect(corticalThickness(() => 500, [0, 0, 0], [1, 0, 0], th).thickness).toBe(0);
  });
  it("resume varias medidas", () => {
    const s = summarizeCortex([{ surface: 1, thickness: 1 }, { surface: 1, thickness: 2 }, { surface: null, thickness: null }])!;
    expect(s.mean).toBeCloseTo(1.5, 6);
    expect(s.min).toBe(1);
    expect(s.found).toBe(2);
    expect(summarizeCortex([{ surface: null, thickness: null }])).toBeNull();
  });
});
