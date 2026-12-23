// Guía quirúrgica para microtornillos: eje y diámetro del tubo, holgura con el modelo, opciones. Arcada sintética.
import { describe, expect, it } from "vitest";
import { LOWER_ORDER } from "../src/analysis/bolton";
import { measureTeeth } from "../src/analysis/toothMetrics";
import { normalize, add, scale, sub, dot } from "../src/analysis/vec";
import type { Vec3 } from "../src/analysis/vec";
import { signedVolume } from "../src/export/geometry";
import { makeIdbArch } from "../src/idb/placement";
import { DEFAULT_GUIDE, armRadius, boreOf, buildScrewGuide, cylinder, groupScrews, insertionDepth, measureTube, supportTeeth } from "../src/idb/screwGuide";
import type { GuideScrew } from "../src/idb/screwGuide";
import { makeArch } from "./helpers/syntheticArch";

const teeth = [46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36];
const widths = [10.5, 9.5, 7.2, 7, 5.8, 5.4, 5.4, 5.8, 7, 7.2, 9.5, 10.5];
const raw = makeArch({ widths, teeth, curved: true, step: 0.3 });
const up: Vec3 = [0, 0, 1];
const metrics = measureTeeth(raw.positions, raw.truth, LOWER_ORDER, up, 0.3);
const arch = makeIdbArch({ positions: raw.positions, index: raw.index, labels: raw.truth, metrics, order: LOWER_ORDER, occlusal: up });

/** Tornillo vestibular entre el 44 y el 45, inclinado hacia apical. */
function screwAt(a = 44, b2 = 45, name = "T1"): GuideScrew {
  const f44 = arch.frames.get(a)!, f45 = arch.frames.get(b2)!;
  const mid = scale(add(f44.pivot, f45.pivot), 0.5);
  const b = normalize(add(f44.b, f45.b));
  const entry = add(mid, add(scale(b, 5.5), scale(up, -1)));
  const dir = normalize(add(scale(b, -0.8), [0, 0, -0.6]));
  return { name, diameter: 1.6, length: 8, entry, dir };
}
const S = screwAt();
const opt = { ...DEFAULT_GUIDE, voxel: 0.35 };

describe("geometría auxiliar", () => {
  it("cilindro: positivo adentro, negativo afuera y en las tapas", () => {
    const a: Vec3 = [0, 0, 0], u: Vec3 = [0, 0, 1];
    expect(cylinder([0, 0, 2], a, u, 4, 1)).toBeCloseTo(1, 6);
    expect(cylinder([2, 0, 2], a, u, 4, 1)).toBeLessThan(0);
    expect(cylinder([0, 0, 5], a, u, 4, 1)).toBeLessThan(0);
    expect(cylinder([0, 0, -1], a, u, 4, 1)).toBeLessThan(0);
  });
  it("diámetro interno automático = tornillo + 0,2", () => {
    expect(boreOf({ diameter: 1.6 }, { bore: null })).toBeCloseTo(1.8, 6);
    expect(boreOf({ diameter: 1.6 }, { bore: 2 })).toBe(2);
  });
  it("dientes de apoyo: los más cercanos a la entrada", () => {
    const t = supportTeeth(arch, S.entry);
    expect(t).toContain(44);
    expect(t).toContain(45);
    expect(t.length).toBeLessThanOrEqual(4);
  });
});

describe("guía de un microtornillo", () => {
  it("el tubo queda sobre el eje del tornillo con el diámetro pedido, y el agujero está libre", async () => {
    const g = await buildScrewGuide(arch, S, opt);
    expect(g).not.toBeNull();
    const r = g!.result;
    expect(signedVolume(r.positions, r.index)).toBeGreaterThan(20);
    expect(r.stats.openEdges).toBeLessThanOrEqual(r.stats.triangles * 0.003);
    const boreR = boreOf(S, opt) / 2;
    const m = measureTube(r, S, opt);
    expect(m.samples).toBeGreaterThan(100);
    expect(Math.abs(m.inner - boreR)).toBeLessThan(0.2);
    // nada de material dentro del agujero (tolerancia por el tamaño del vóxel)
    const out = scale(normalize(S.dir), -1);
    const a0 = add(S.entry, scale(out, opt.gap));
    let bad = 0;
    for (let i = 0; i < r.positions.length; i += 3) {
      const q = sub([r.positions[i], r.positions[i + 1], r.positions[i + 2]] as Vec3, a0);
      const t = dot(q, out);
      if (t < 0.5 || t > opt.tubeLength - 0.5) continue;
      const rad = Math.hypot(q[0] - out[0] * t, q[1] - out[1] * t, q[2] - out[2] * t);
      if (rad < boreR - 0.2) bad++;
    }
    expect(bad).toBe(0);
    // el eje del agujero coincide con el del tornillo: hay pared a ambos lados
    expect(g!.bore).toBeCloseTo(1.8, 6);
  }, 120000);

  it("no invade el modelo: casi ningún vértice a menos de la holgura", async () => {
    const g = (await buildScrewGuide(arch, S, opt))!;
    const P = arch.positions;
    let near = 0, total = 0;
    for (let i = 0; i < g.result.positions.length; i += 3 * 9) {
      total++;
      let best = Infinity;
      const x = g.result.positions[i], y = g.result.positions[i + 1], z = g.result.positions[i + 2];
      for (let j = 0; j < P.length; j += 3) best = Math.min(best, Math.hypot(P[j] - x, P[j + 1] - y, P[j + 2] - z));
      if (best < opt.clearance - 0.25) near++;
    }
    expect(near / total).toBeLessThan(0.02);
  }, 120000);

  it("el collar agrega material; con otro diámetro interno el agujero cambia", async () => {
    const base = (await buildScrewGuide(arch, S, opt))!;
    const stop = (await buildScrewGuide(arch, S, { ...opt, stop: true }))!;
    expect(stop.result.stats.volume).toBeGreaterThan(base.result.stats.volume + 2);
    const wide = (await buildScrewGuide(arch, S, { ...opt, bore: 2.4 }))!;
    expect(Math.abs(measureTube(wide.result, S, { ...opt, bore: 2.4 }).inner - 1.2)).toBeLessThan(0.2);
  }, 240000);

  it("con apoyo palatino y con todas las caras también genera una pieza válida", async () => {
    for (const retention of ["completa", "palatino"] as const) {
      const g = await buildScrewGuide(arch, S, { ...opt, retention });
      expect(g, retention).not.toBeNull();
      expect(signedVolume(g!.result.positions, g!.result.index)).toBeGreaterThan(20);
      expect(measureTube(g!.result, S, opt).samples).toBeGreaterThan(50);
    }
  }, 240000);
});

describe("mejoras de la guía", () => {
  it("agrupa los tornillos cercanos en una sola pieza y separa los lejanos", () => {
    const g = groupScrews([{ entry: [0, 0, 0] as Vec3 }, { entry: [10, 0, 0] as Vec3 }, { entry: [100, 0, 0] as Vec3 }, { entry: [20, 0, 0] as Vec3 }]);
    expect(g.map((x) => x.length).sort()).toEqual([1, 3]);
  });
  it("profundidad de inserción y rigidez del brazo", () => {
    expect(insertionDepth({ length: 8 }, { gap: 1, tubeLength: 6 })).toBe(1);
    expect(insertionDepth({ length: 10 }, { gap: 1, tubeLength: 4 })).toBe(5);
    expect(armRadius(4, 1.9)).toBeCloseTo(1.8, 6);
    expect(armRadius(20, 1.9)).toBeGreaterThan(armRadius(8, 1.9));
    expect(armRadius(100, 1.9)).toBeLessThanOrEqual(2.6);
  });
  it("avisa cuando el tubo deja entrar menos de 3 mm y copia el aviso de raíces", async () => {
    const g = (await buildScrewGuide(arch, { ...S, warning: "la raíz del 44 (estimada) queda a 0,4 mm" }, opt))!;
    expect(g.depths[0]).toBe(1);
    expect(g.warnings.some((w) => /entra 1,0 mm|entra 1.0 mm/.test(w))).toBe(true);
    expect(g.warnings.some((w) => w.includes("raíz del 44"))).toBe(true);
    const ok = (await buildScrewGuide(arch, { ...S, length: 10 }, { ...opt, tubeLength: 4 }))!;
    expect(ok.warnings.some((w) => /entra/.test(w))).toBe(false);
  }, 120000);
  it("dos tornillos en una misma pieza: cada tubo sobre su eje", async () => {
    const S2 = screwAt(43, 42, "T2");
    const g = (await buildScrewGuide(arch, [S, S2], opt))!;
    expect(g.screw).toBe("T1 + T2");
    expect(g.bores).toHaveLength(2);
    for (const sc of [S, S2]) {
      const m = measureTube(g.result, sc, opt);
      expect(m.samples).toBeGreaterThan(80);
      expect(Math.abs(m.inner - boreOf(sc, opt) / 2)).toBeLessThan(0.2);
    }
    expect(signedVolume(g.result.positions, g.result.index)).toBeGreaterThan(40);
  }, 240000);
});
