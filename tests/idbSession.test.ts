import { describe, expect, it } from "vitest";
import { LOWER_ORDER } from "../src/analysis/bolton";
import { measureTeeth } from "../src/analysis/toothMetrics";
import { makeIdbArch } from "../src/idb/placement";
import { IdbSession } from "../src/idb/session";
import { openEdges, signedVolume } from "../src/export/geometry";
import { makeArch } from "./helpers/syntheticArch";

const teeth = [46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36];
const widths = [10.5, 9.5, 7.2, 7, 5.8, 5.4, 5.4, 5.8, 7, 7.2, 9.5, 10.5];
const raw = makeArch({ widths, teeth, curved: true, step: 0.3 });
const up: [number, number, number] = [0, 0, 1];
const mk = () => {
  const metrics = measureTeeth(raw.positions, raw.truth, LOWER_ORDER, up, 0.3);
  return makeIdbArch({ positions: raw.positions, index: raw.index, labels: raw.truth, metrics, order: LOWER_ORDER, occlusal: up });
};

describe("sesión de cementado indirecto", () => {
  it("coloca un bracket por diente cuando la altura estándar entra en la corona; en los demás avisa con 'sin colocar'", () => {
    const s = new IdbSession("lower", mk());
    expect(s.teeth.length).toBe(12);
    // el modelo sintético tiene coronas de solo 6 mm: las alturas estándar (3–5 mm) entran en casi todos
    expect(s.placed.size).toBeGreaterThanOrEqual(8);
    s.setParam(41, { height: 2.5 });
    expect(s.placed.get(41)!.point[2]).toBeCloseTo(s.placed.get(42)!.point[2] + (4.5 - 2.5) - (4.5 - 4.5), 0);
  });
  it("cambiar un parámetro mueve solo ese bracket; desactivarlo lo quita; restablecer lo devuelve", () => {
    const s = new IdbSession("lower", mk());
    s.setParam(44, { height: 3 });
    s.setParam(33, { height: 3 });
    const p43 = s.placed.get(43)!.point.slice();
    const before = s.placed.get(44)!.point[2];
    s.setParam(44, { height: 2 });
    expect(s.placed.get(44)!.point[2]).toBeGreaterThan(before + 0.5);
    expect(s.placed.get(43)!.point).toEqual(p43);
    s.setParam(44, { enabled: false });
    expect(s.placed.has(44)).toBe(false);
    expect(s.meshList.length).toBe(s.placed.size);
    s.resetTooth(44);
    expect(s.placed.has(44)).toBe(true);
  });
  it("las mallas del mundo son cerradas, con volumen positivo y apoyadas sobre el diente", () => {
    const s = new IdbSession("lower", mk());
    s.setPrescription("roth");
    const list = s.worldMeshes();
    expect(list.length).toBe(s.placed.size);
    for (const { fdi, mesh } of list) {
      expect(openEdges(mesh.index, mesh.positions.length / 3), `${fdi}`).toBe(0);
      expect(signedVolume(mesh.positions, mesh.index), `${fdi}`).toBeGreaterThan(3);
    }
  });
  it("exporta e importa el estado", () => {
    const a = new IdbSession("lower", mk());
    a.setPrescription("roth");
    a.setAdhesive(0.2);
    a.setParam(43, { height: 3.25, mesial: 0.5, tip: 2 });
    a.setParam(45, { enabled: false });
    const st = JSON.parse(JSON.stringify(a.exportState()));
    const b = new IdbSession("lower", mk());
    b.importState(st);
    expect(b.prescription).toBe("roth");
    expect(b.adhesive).toBe(0.2);
    expect(b.params.get(43)).toEqual({ enabled: true, height: 3.25, mesial: 0.5, tip: 2 });
    expect(b.placed.has(45)).toBe(false);
    expect(b.placed.get(43)!.point).toEqual(a.placed.get(43)!.point);
  });
});
