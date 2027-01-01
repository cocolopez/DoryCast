// Pruebas del análisis (Bolton, espacio, arcada, Spee, oclusión).
import { describe, expect, it } from "vitest";
import { Vec3, polylineLength, pointToLineDistance } from "../src/analysis/vec";
import {
  LOWER_TEETH,
  UPPER_TEETH,
  Widths,
  boltonRatio,
  computeBolton,
  spaceAnalysis,
  spaceAnalysisMixed,
  tanakaJohnston,
  BOLTON_NORMS,
} from "../src/analysis/bolton";
import { archForm, classifyArchForm, speeDepth } from "../src/analysis/arch";
import { overjetOverbite } from "../src/analysis/occlusion";

const fill = (teeth: readonly number[], each: number, into: Widths = {}): Widths => {
  for (const t of teeth) into[t] = each;
  return into;
};

describe("vec", () => {
  it("largo de poligonal", () => {
    expect(polylineLength([[0, 0, 0], [3, 4, 0], [3, 4, 12]])).toBeCloseTo(17);
  });
  it("distancia punto-recta", () => {
    expect(pointToLineDistance([0, 5, 0], [-10, 0, 0], [10, 0, 0])).toBeCloseTo(5);
  });
});

describe("Bolton", () => {
  it("anterior normal (≈77,2 %)", () => {
    const w: Widths = {};
    // superior anterior: 7,6 + 6,4 + 8,6 por lado = 45,2 ; inferior: 6,4 + 5,6 + 5,45 por lado = 34,9
    [[13, 23, 7.6], [12, 22, 6.4], [11, 21, 8.6], [43, 33, 6.4], [42, 32, 5.6], [41, 31, 5.45]].forEach(([a, b, v]) => {
      w[a] = v;
      w[b] = v;
    });
    const r = computeBolton(w).anterior!;
    expect(r.ratio).toBeCloseTo(77.2, 1);
    expect(r.status).toBe("normal");
    expect(r.excessMm).toBe(0);
  });

  it("exceso inferior en el análisis total", () => {
    const w = fill(LOWER_TEETH, 95 / 12, fill(UPPER_TEETH, 100 / 12));
    const r = computeBolton(w).overall!;
    expect(r.ratio).toBeCloseTo(95, 5);
    expect(r.status).toBe("excesoInferior");
    expect(r.excessMm).toBeCloseTo(95 - 100 * 0.913, 5);
  });

  it("exceso superior", () => {
    const w = fill(LOWER_TEETH, 85 / 12, fill(UPPER_TEETH, 100 / 12));
    const r = computeBolton(w).overall!;
    expect(r.status).toBe("excesoSuperior");
    expect(r.excessMm).toBeCloseTo(100 - 85 / 0.913, 5);
  });

  it("devuelve null si faltan anchos", () => {
    const w = fill(UPPER_TEETH, 8);
    expect(computeBolton(w).overall).toBeNull();
    expect(computeBolton(w).anterior).toBeNull();
  });

  it("rechaza sumas no positivas", () => {
    expect(() => boltonRatio(0, 10, BOLTON_NORMS.overall)).toThrow();
  });
});

describe("Espacio", () => {
  it("apiñamiento cuando falta lugar", () => {
    const w = fill(UPPER_TEETH, 8); // necesario 96
    const r = spaceAnalysis(90, w, UPPER_TEETH)!;
    expect(r.needed).toBe(96);
    expect(r.discrepancy).toBe(-6);
  });
  it("null sin anchos completos", () => {
    expect(spaceAnalysis(90, {}, UPPER_TEETH)).toBeNull();
  });
});

describe("Arcada y Spee", () => {
  const molarR: Vec3 = [-26, 0, 0];
  const molarL: Vec3 = [26, 0, 0];
  it("mide anchos, profundidad y forma", () => {
    const r = archForm({ canineR: [-17, 20, 0], canineL: [17, 20, 0], molarR, molarL, incisalMid: [0, 30, 0] });
    expect(r.intercanine).toBeCloseTo(34);
    expect(r.intermolar).toBeCloseTo(52);
    expect(r.depth).toBeCloseTo(30);
    expect(r.ratio).toBeCloseTo(34 / 52);
    expect(r.form).toBe("ovoide");
  });
  it("clasifica por umbrales", () => {
    expect(classifyArchForm(0.5)).toBe("triangular");
    expect(classifyArchForm(0.63)).toBe("ovoide");
    expect(classifyArchForm(0.75)).toBe("cuadrada");
  });
  it("profundidad de Spee", () => {
    // Recta de (0,0,0) a (30,0,0); el punto intermedio se hunde 2 mm.
    expect(speeDepth([[0, 0, 0], [15, 0, -2], [30, 0, 0]])).toBeCloseTo(2);
  });
  it("Spee exige 3 puntos", () => {
    expect(() => speeDepth([[0, 0, 0], [1, 0, 0]])).toThrow();
  });
});

describe("Oclusión", () => {
  // Plano oclusal horizontal (z=0), anterior hacia +Y, arriba = +Z.
  const base = {
    incisalMid: [0, 30, 0] as Vec3,
    molarR: [-26, 0, 0] as Vec3,
    molarL: [26, 0, 0] as Vec3,
    up: [0, 0, 1] as Vec3,
  };
  it("resalte y sobremordida positivos", () => {
    // superior 3 mm por delante y 2 mm por debajo del borde inferior
    const r = overjetOverbite({ ...base, upperEdge: [0, 33, -1], lowerEdge: [0, 30, 1] });
    expect(r.overjet).toBeCloseTo(3);
    expect(r.overbite).toBeCloseTo(2);
  });
  it("mordida abierta = sobremordida negativa", () => {
    const r = overjetOverbite({ ...base, upperEdge: [0, 32, 2], lowerEdge: [0, 30, 0] });
    expect(r.overbite).toBeCloseTo(-2);
  });
  it("no depende del sentido en que quedó la normal", () => {
    // Mismo caso con los molares intercambiados (normal inicial invertida)
    const r = overjetOverbite({
      ...base,
      molarR: base.molarL,
      molarL: base.molarR,
      upperEdge: [0, 33, -1],
      lowerEdge: [0, 30, 1],
    });
    expect(r.overjet).toBeCloseTo(3);
    expect(r.overbite).toBeCloseTo(2);
  });
});

describe("Tanaka-Johnston (dentición mixta)", () => {
  it("estima canino + premolares de cada lado: mitad de los 4 incisivos inferiores + 11,0 (superior) o 10,5 (inferior)", () => {
    expect(tanakaJohnston(23, true)).toBeCloseTo(22.5, 6);
    expect(tanakaJohnston(23, false)).toBeCloseTo(22.0, 6);
    expect(tanakaJohnston(21.6, false)).toBeCloseTo(21.3, 6);
  });

  it("discrepancia mixta: mide lo que salió (incisivos y 1.os molares) y estima el resto", () => {
    const w: Record<number, number> = { 42: 5.8, 41: 5.4, 31: 5.4, 32: 5.8, 16: 10.2, 12: 6.5, 11: 8.5, 21: 8.5, 22: 6.5, 26: 10.2 };
    const r = spaceAnalysisMixed(95, w, UPPER_TEETH, true)!;
    const inc = 5.8 + 5.4 + 5.4 + 5.8; // 22,4
    const perSide = inc / 2 + 11;
    expect(r.estimatedPerSide).toBeCloseTo(perSide, 6);
    expect(r.needed).toBeCloseTo(10.2 + 6.5 + 8.5 + 8.5 + 6.5 + 10.2 + 2 * perSide, 6);
    expect(r.discrepancy).toBeCloseTo(95 - r.needed, 6);
    // inferior: usa 10,5
    const wi = { ...w, 46: 11, 36: 11 } as Record<number, number>;
    const ri = spaceAnalysisMixed(80, wi, LOWER_TEETH, false)!;
    expect(ri.estimatedPerSide).toBeCloseTo(inc / 2 + 10.5, 6);
    expect(ri.needed).toBeCloseTo(11 + 5.8 + 5.4 + 5.4 + 5.8 + 11 + 2 * (inc / 2 + 10.5), 6);
  });

  it("sin los incisivos inferiores o sin algún diente medido no inventa números", () => {
    expect(spaceAnalysisMixed(90, { 16: 10, 12: 6, 11: 8, 21: 8, 22: 6, 26: 10 }, UPPER_TEETH, true)).toBeNull();
    expect(spaceAnalysisMixed(90, { 42: 5, 41: 5, 31: 5, 32: 5 }, UPPER_TEETH, true)).toBeNull();
  });
});

