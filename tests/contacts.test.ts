import { describe, expect, it } from "vitest";
import { BufferGeometry, BufferAttribute, Matrix4 } from "three";
import { BANDS, bandOf, closeToContact, contactColors, makeContactArch, minDistance, signedDistances, summarize } from "../src/analysis/contacts";
import { DEFAULT_ARTICULATOR as S, estimateFrame, mandiblePose } from "../src/analysis/articulator";
import { makeArch } from "./helpers/syntheticArch";

const widths = [10.5, 9.5, 7.2, 7, 5.8, 5.4, 5.4, 5.8, 7, 7.2, 9.5, 10.5];
const teeth = [46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36];
const lowerRaw = makeArch({ widths, teeth, curved: true, step: 0.4 });

function geo(positions: Float32Array, index: Uint32Array): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(positions, 3));
  g.setIndex(new BufferAttribute(index, 1));
  return g;
}

/** Superior = inferior reflejado; la distancia entre cúspides enfrentadas es `gap` (negativa = se superponen). */
function pair(gap: number) {
  const lp = Float32Array.from(lowerRaw.positions);
  const up = Float32Array.from(lowerRaw.positions);
  const T = 2 * 6 + gap;
  for (let i = 2; i < up.length; i += 3) up[i] = T - up[i];
  const ui = Uint32Array.from(lowerRaw.index);
  for (let t = 0; t < ui.length; t += 3) { const x = ui[t + 1]; ui[t + 1] = ui[t + 2]; ui[t + 2] = x; }
  return {
    lower: makeContactArch(geo(lp, Uint32Array.from(lowerRaw.index)), [0, 0, 1]),
    upper: makeContactArch(geo(up, ui), [0, 0, -1]),
    lowerPos: lp,
  };
}
const I = new Matrix4();

describe("mapa de contactos", () => {
  it("separados 0,3 mm: la menor distancia es ~0,3 y positiva en ambos sentidos", () => {
    const { upper, lower } = pair(0.3);
    expect(minDistance(upper, I, lower, I)).toBeGreaterThan(0.28);
    expect(minDistance(upper, I, lower, I)).toBeLessThan(0.4);
    expect(minDistance(lower, I, upper, I)).toBeGreaterThan(0.28);
    expect(minDistance(lower, I, upper, I)).toBeLessThan(0.4);
  });
  it("superpuestos 0,2 mm: distancia negativa de unos −0,2", () => {
    const { upper, lower } = pair(-0.2);
    const d = minDistance(upper, I, lower, I);
    expect(d).toBeLessThan(-0.15);
    expect(d).toBeGreaterThan(-0.3);
    expect(minDistance(lower, I, upper, I)).toBeLessThan(-0.15);
  });
  it("funciona igual con las mallas con el sentido de triángulos invertido", () => {
    const g = pair(0.3);
    const flipped = lowerRaw.index.slice();
    for (let t = 0; t < flipped.length; t += 3) { const x = flipped[t + 1]; flipped[t + 1] = flipped[t + 2]; flipped[t + 2] = x; }
    const lower2 = makeContactArch(geo(Float32Array.from(lowerRaw.positions), flipped), [0, 0, 1]);
    expect(lower2.inward).toBe(true);
    expect(minDistance(g.upper, I, lower2, I)).toBeGreaterThan(0.28);
  });
  it("lejos (> 2,5 mm) no hay medida y el color es el base", () => {
    const { upper, lower } = pair(5);
    const d = signedDistances(upper, I, lower, I);
    expect(d.every((v) => v === Infinity)).toBe(true);
    const c = contactColors(d);
    expect(c[0]).toBeCloseTo(0.86, 5);
  });
  it("las bandas clasifican bien", () => {
    expect(bandOf(-0.01)).toBe(0);
    expect(bandOf(0.05)).toBe(1);
    expect(bandOf(0.2)).toBe(2);
    expect(bandOf(0.5)).toBe(3);
    expect(bandOf(2.4)).toBe(BANDS.length - 1);
    expect(bandOf(Infinity)).toBe(-1);
  });
  it("el resumen por diente suma áreas de contacto e interferencia", () => {
    const { upper, lower, lowerPos } = pair(-0.2);
    const d = signedDistances(lower, I, upper, I);
    const s = summarize(lowerPos, lower.index, d, lowerRaw.truth);
    const total = s.filter((x) => x.fdi > 0);
    expect(total.length).toBeGreaterThan(6);
    expect(total.some((x) => x.overlapArea > 0.5 && x.maxOverlap > 0.1)).toBe(true);
    for (const x of s) expect(x.minDistance).toBeLessThan(CAPTEST);
  });
});

const CAPTEST = 2.6;

describe("cerrar hasta el primer contacto", () => {
  it("con interferencia en la posición de los modelos, abre justo lo necesario", () => {
    const { upper, lower } = pair(-0.5);
    const frame = estimateFrame(lowerRaw.positions, [0, 0, 1]);
    const poseAt = (deg: number) => mandiblePose(frame, S, { opening: deg, protrusion: 0, lateral: 0 });
    // sin interferencia a 5°; el contacto ocurre entre 0° y 5°
    expect(minDistance(lower, poseAt(5), upper, I)).toBeGreaterThan(0.5);
    const r = closeToContact(upper, lower, poseAt, 8);
    expect(r.reached).toBe(true);
    expect(r.opening).toBeGreaterThan(0);
    expect(r.opening).toBeLessThan(8);
    expect(Math.abs(r.distance)).toBeLessThan(0.08);
    expect(minDistance(lower, poseAt(r.opening + 1), upper, I)).toBeGreaterThan(0.05);
  });
  it("si ni cerrado del todo se tocan, devuelve 0 sin contacto", () => {
    const { upper, lower } = pair(1.0);
    const frame = estimateFrame(lowerRaw.positions, [0, 0, 1]);
    const r = closeToContact(upper, lower, (d) => mandiblePose(frame, S, { opening: d, protrusion: 0, lateral: 0 }), 8);
    expect(r.reached).toBe(false);
    expect(r.opening).toBe(0);
  });
});

describe("candidatos", () => {
  it("solo se miden los vértices de la zona oclusal (los muy bajos quedan afuera)", () => {
    const p = Float32Array.from([...lowerRaw.positions, 0, 0, -40, 1, 0, -40, 0, 1, -40]);
    const ix = Uint32Array.from([...lowerRaw.index, lowerRaw.positions.length / 3, lowerRaw.positions.length / 3 + 1, lowerRaw.positions.length / 3 + 2]);
    const arch = makeContactArch(geo(p, ix), [0, 0, 1]);
    expect(arch.candidates.length).toBe(lowerRaw.positions.length / 3);
    expect(arch.candidates.includes(lowerRaw.positions.length / 3)).toBe(false);
  });
});
