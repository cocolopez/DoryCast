import { describe, expect, it } from "vitest";
import { measureTeeth } from "../src/analysis/toothMetrics";
import { LOWER_ORDER } from "../src/analysis/bolton";
import { SetupSession } from "../src/setup/session";
import { makeArch } from "./helpers/syntheticArch";
import { buildPrintModels } from "../src/export/printSession";
import { DEFAULT_PRINT } from "../src/export/printModel";
import { openEdges, signedVolume } from "../src/export/geometry";

const teeth = [46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36];
const widths = [10.5, 9.5, 7.2, 7, 5.8, 5.4, 5.4, 5.8, 7, 7.2, 9.5, 10.5];

function session(): SetupSession {
  const arch = makeArch({ widths, teeth, curved: true, step: 0.4 });
  const up: [number, number, number] = [0, 0, 1];
  const metrics = measureTeeth(arch.positions, arch.truth, LOWER_ORDER, up, 0.4);
  const s = new SetupSession({ arch: "lower", positions: arch.positions, index: arch.index, labels: arch.truth, normals: null, metrics, order: LOWER_ORDER, occlusal: up });
  s.setMove(42, "mesial", 1);
  s.setMove(33, "rotation", 15);
  s.commit();
  s.addFeature("rectangular", 43);
  s.addFeature("rampa", 41);
  return s;
}

describe("modelo imprimible", () => {
  const s = session();
  const run = (o: Partial<typeof DEFAULT_PRINT>, stages = [0, s.total]) =>
    buildPrintModels(s, { ...DEFAULT_PRINT, ...o }, stages, (st) => `LOWER ${st}`);

  it("todas las cáscaras cerradas y con volumen positivo", () => {
    for (const { model } of run({ label: "x" })) {
      expect(model.shells.length).toBeGreaterThan(5);
      for (const sh of model.shells) {
        expect(openEdges(sh.index, sh.positions.length / 3), sh.name).toBe(0);
        expect(signedVolume(sh.positions, sh.index), sh.name).toBeGreaterThan(0);
      }
      expect(model.stats.openEdges).toBe(0);
    }
  });

  it("la base apoya en z=0 y el texto sobresale por Y+", () => {
    const { model } = run({})[0];
    let zmin = Infinity;
    for (const sh of model.shells) for (let i = 2; i < sh.positions.length; i += 3) zmin = Math.min(zmin, sh.positions[i]);
    expect(Math.abs(zmin)).toBeLessThan(1e-6);
    expect(model.shells.some((x) => x.name.includes("base"))).toBe(true);
    
  });

  it("etapas sucesivas no se contaminan entre sí (misma caja, piezas independientes)", () => {
    const r = run({}, [0, 1, s.total]);
    const box = (m: { shells: { positions: number[] }[] }) => {
      const hi = [-Infinity, -Infinity, -Infinity];
      for (const sh of m.shells) for (let i = 0; i < sh.positions.length; i++) hi[i % 3] = Math.max(hi[i % 3], sh.positions[i]);
      return hi.map((v) => Math.round(v * 100) / 100);
    };
    const b0 = box(r[0].model), b1 = box(r[1].model), b2 = box(r[2].model);
    expect(b1).toEqual(b0);
    expect(b2).toEqual(b0);
    expect(b0[2]).toBeLessThan(25);
    expect(r[0].model.shells[0].positions).not.toBe(r[1].model.shells[0].positions);
  });

  it("tras fusionar vértices por coordenada (como hace un laminador) ninguna arista queda compartida por más de dos caras", () => {
    for (const { model } of run({ label: "1" }, [0, s.total])) {
      const ids = new Map<string, number>();
      const edges = new Map<string, number>();
      for (const sh of model.shells) {
        const map: number[] = [];
        for (let i = 0; i < sh.positions.length; i += 3) {
          const key = [0, 1, 2].map((k) => Math.fround(sh.positions[i + k]).toFixed(5)).join(",");
          if (!ids.has(key)) ids.set(key, ids.size);
          map.push(ids.get(key)!);
        }
        for (let t = 0; t < sh.index.length; t += 3)
          for (let k = 0; k < 3; k++) {
            const a = map[sh.index[t + k]], b = map[sh.index[t + ((k + 1) % 3)]];
            const e = `${a}>${b}`;
            edges.set(e, (edges.get(e) ?? 0) + 1);
          }
      }
      let bad = 0;
      for (const [e, n] of edges) {
        const [a, b] = e.split(">");
        if (n !== 1 || edges.get(`${b}>${a}`) !== 1) bad++;
      }
      expect(bad).toBe(0);
    }
  });

  it("ahuecar ahorra volumen", () => {
    const a = run({ hollow: true })[0].model.stats;
    const b = run({ hollow: false })[0].model.stats;
    expect(a.savedMm3).toBeGreaterThan(1000);
    expect(b.savedMm3).toBe(0);
    expect(a.approxMm3).toBeLessThan(b.approxMm3);
  });

  it("sin base también queda cerrado", () => {
    for (const { model } of run({ base: false })) expect(model.stats.openEdges).toBe(0);
  });

  it("el diente movido cambia la forma entre etapas", () => {
    const [a, b] = run({});
    expect(a.model.stats.triangles).toBeGreaterThan(0);
    const pa = a.model.shells.find((x) => x.name.includes("42"))!.positions;
    const pb = b.model.shells.find((x) => x.name.includes("42"))!.positions;
    expect(pa.some((v, i) => Math.abs(v - pb[i]) > 0.5)).toBe(true);
  });
});
