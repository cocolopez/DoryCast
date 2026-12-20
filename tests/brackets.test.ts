import { describe, expect, it } from "vitest";
import { PRESCRIPTIONS, bracketDims, bracketGeometry, bracketProfile, prescribedTip, prescribedTorque, prescriptionById, standardHeight } from "../src/idb/brackets";
import { openEdges, signedVolume } from "../src/export/geometry";

describe("brackets", () => {
  it("la malla es cerrada y con volumen positivo para todos los tipos de diente y varios torques", () => {
    for (const fdi of [11, 12, 13, 14, 15, 16, 17, 31, 33, 36]) {
      for (const tq of [-30, -7, 0, 12, 17]) {
        const g = bracketGeometry(bracketDims(fdi), tq);
        expect(openEdges(g.index, g.positions.length / 3), `${fdi}/${tq}`).toBe(0);
        const v = signedVolume(g.positions, g.index);
        expect(v).toBeGreaterThan(3);
        expect(v).toBeLessThan(60);
      }
    }
  });
  it("la base queda en z=0 y el bracket no pasa de 2,1 mm de alto", () => {
    const g = bracketGeometry(bracketDims(11));
    let zmin = Infinity, zmax = -Infinity;
    for (let i = 2; i < g.positions.length; i += 3) { zmin = Math.min(zmin, g.positions[i]); zmax = Math.max(zmax, g.positions[i]); }
    expect(zmin).toBe(0);
    expect(zmax).toBeCloseTo(2.1, 6);
  });
  it("el perfil tiene la ranura .022 (0,56 mm) abierta hacia afuera", () => {
    const p = bracketProfile(bracketDims(14), 0);
    const ys = p.filter((q) => Math.abs(q[1] - (2.1 - 0.64)) < 1e-9).map((q) => q[0]);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(0.56, 6);
  });
  it("el torque inclina el piso de la ranura", () => {
    const flat = bracketProfile(bracketDims(11), 0), tq = bracketProfile(bracketDims(11), 17);
    const floor = (p: number[][]) => p.filter((q) => q[1] < 1.6 && q[1] > 1.0);
    expect(floor(flat)[0][1]).toBeCloseTo(floor(flat)[1][1], 9);
    expect(Math.abs(floor(tq)[0][1] - floor(tq)[1][1])).toBeGreaterThan(0.1);
  });
  it("prescripciones y alturas por diente", () => {
    const mbt = prescriptionById("mbt");
    expect(prescribedTorque(mbt, 11)).toBe(17);
    expect(prescribedTorque(mbt, 46)).toBe(-20);
    expect(prescribedTip(mbt, 23)).toBe(8);
    expect(prescribedTorque(prescriptionById("nada"), 11)).toBe(17); // id desconocido = la primera
    expect(PRESCRIPTIONS.length).toBe(3);
    expect(standardHeight(11)).toBe(5);
    expect(standardHeight(36)).toBe(3.5);
  });
});
