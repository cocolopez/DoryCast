import { describe, expect, it } from "vitest";
import { LOWER_ORDER } from "../src/analysis/bolton";
import { measureTeeth } from "../src/analysis/toothMetrics";
import { dot, sub } from "../src/analysis/vec";
import { adhesivePad, bracketMatrix, makeIdbArch, placeBracket, toothTip } from "../src/idb/placement";
import { bracketDims, prescriptionById, standardHeight } from "../src/idb/brackets";
import { openEdges, signedVolume } from "../src/export/geometry";
import { makeArch } from "./helpers/syntheticArch";

const teeth = [46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36];
const widths = [10.5, 9.5, 7.2, 7, 5.8, 5.4, 5.4, 5.8, 7, 7.2, 9.5, 10.5];
const raw = makeArch({ widths, teeth, curved: true, step: 0.3 });
const up: [number, number, number] = [0, 0, 1];
const metrics = measureTeeth(raw.positions, raw.truth, LOWER_ORDER, up, 0.3);
const arch = makeIdbArch({ positions: raw.positions, index: raw.index, labels: raw.truth, metrics, order: LOWER_ORDER, occlusal: up });
const none = prescriptionById("ninguna"), mbt = prescriptionById("mbt");
const P = (h = 3, mesial = 0, tip = 0) => ({ height: h, mesial, tip });

describe("colocación de brackets", () => {
  it("el nivel de la punta es la altura de las cúspides (6 mm en el modelo sintético)", () => {
    expect(toothTip(arch, 41)!).toBeGreaterThan(5.5);
    expect(toothTip(arch, 41)!).toBeLessThan(6.1);
  });
  it("cae sobre la cara vestibular, a la altura pedida y mirando hacia afuera", () => {
    for (const fdi of [41, 43, 44, 46, 31, 36]) {
      const pl = placeBracket(arch, fdi, P(3), none)!;
      expect(pl, `${fdi}`).not.toBeNull();
      const fr = arch.frames.get(fdi)!;
      expect(dot(sub(pl.point, fr.pivot), fr.b), `${fdi} vestibular`).toBeGreaterThan(2);
      expect(dot(pl.z, fr.b), `${fdi} normal`).toBeGreaterThan(0.6);
      expect(pl.point[2]).toBeCloseTo(toothTip(arch, fdi)! - 3, 0);
      // ejes ortonormales y mano derecha
      expect(Math.abs(dot(pl.x, pl.y))).toBeLessThan(1e-6);
      expect(Math.abs(dot(pl.y, pl.z))).toBeLessThan(1e-6);
    }
  });
  it("el desplazamiento mesial mueve el bracket a lo largo del eje mesial", () => {
    const a = placeBracket(arch, 44, P(3, 0), none)!, b = placeBracket(arch, 44, P(3, 1), none)!;
    const fr = arch.frames.get(44)!;
    expect(dot(sub(b.point, a.point), fr.m)).toBeGreaterThan(0.7);
  });
  it("la angulación positiva baja el extremo distal de la ranura", () => {
    const fr = arch.frames.get(43)!;
    const flat = placeBracket(arch, 43, P(3, 0, 0), none)!, tip = placeBracket(arch, 43, P(3, 0, 8), none)!;
    const distalSide = (p: typeof flat) => (dot(p.x, fr.m) < 0 ? 1 : -1); // signo para que x apunte a distal
    const lift = (p: typeof flat) => dot(p.x, fr.v) * distalSide(p);
    expect(Math.abs(lift(flat))).toBeLessThan(0.05);
    expect(lift(tip)).toBeLessThan(-0.1);
    expect(placeBracket(arch, 33, P(3, 0, 0), mbt)!.tip).toBe(3);
    expect(placeBracket(arch, 33, P(3, 0, 2), mbt)!.tip).toBe(5);
    expect(placeBracket(arch, 33, P(3), mbt)!.torque).toBe(-6);
  });
  it("si la altura está más abajo del diente (sobre la encía) no se coloca", () => {
    expect(placeBracket(arch, 41, P(30), none)).toBeNull();
    expect(placeBracket(arch, 17, P(3), none)).toBeNull(); // diente que no existe
  });
  it("informa separación e interferencia de la base plana con el diente", () => {
    const pl = placeBracket(arch, 45, P(3), none)!;
    expect(pl.padGap).toBeGreaterThanOrEqual(0);
    expect(pl.padGap).toBeLessThan(2);
    expect(pl.padOverlap).toBeGreaterThanOrEqual(0);
  });
  it("la matriz lleva el origen al punto más el adhesivo sobre la normal", () => {
    const pl = placeBracket(arch, 42, P(3), none)!;
    const m = bracketMatrix(pl, 0.2);
    expect(m[12]).toBeCloseTo(pl.point[0] + 0.2 * pl.z[0], 9);
    expect(m[8]).toBeCloseTo(pl.z[0], 9);
    expect(standardHeight(41)).toBe(4.5);
  });
});

describe("base adhesiva", () => {
  it("es una malla cerrada de volumen positivo que llega hasta la corona", () => {
    const pl = placeBracket(arch, 43, { height: 5, mesial: 0, tip: 0 }, prescriptionById("mbt"))!;
    const pad = adhesivePad(arch, pl, bracketDims(43), 0.1);
    expect(openEdges(pad.index, pad.positions.length / 3)).toBe(0);
    expect(signedVolume(pad.positions, pad.index)).toBeGreaterThan(0);
    const zs = pad.positions.filter((_, i) => i % 3 === 2);
    expect(Math.max(...zs)).toBeCloseTo(0, 9);
    expect(Math.min(...zs)).toBeLessThan(-0.04);
  });
});
