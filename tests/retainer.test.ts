import { describe, expect, it } from "vitest";
import { alambreSugerido, planRetainer, RETAINER_TEETH } from "../src/analysis/retainer";
import { wireTube } from "../src/export/wire";
import { measureTeeth } from "../src/analysis/toothMetrics";
import { LOWER_ORDER } from "../src/analysis/bolton";
import { signedVolume } from "../src/export/geometry";

// Arcada inferior sintética: 14 dientes como cilindros (radio 3,5, altura 8) sobre una herradura de radio 25. Los bordes incisales miran hacia +z.
function arcada() {
  const pos: number[] = [], lab: number[] = [];
  const n = LOWER_ORDER.length;
  LOWER_ORDER.forEach((fdi, i) => {
    const ang = Math.PI * (0.08 + (0.84 * i) / (n - 1)); // de 0,08π a 0,92π
    const cx = 25 * Math.cos(ang), cy = 25 * Math.sin(ang);
    for (let a = 0; a < 48; a++)
      for (let h = 0; h <= 8; h += 0.5) {
        const t = (a / 48) * Math.PI * 2;
        pos.push(cx + 3.5 * Math.cos(t), cy + 3.5 * Math.sin(t), h);
        lab.push(fdi);
      }
  });
  return { positions: Float32Array.from(pos), labels: Int16Array.from(lab) };
}

describe("retenedor fijo 3-3", () => {
  const { positions, labels } = arcada();
  const metrics = measureTeeth(positions, labels, LOWER_ORDER, [0, 0, 1], 0);
  it("3 puntos por diente, a la altura pedida y del lado lingual", () => {
    const r = planRetainer(positions, labels, metrics, false, [0, 0, 1], { dropMm: 3, offsetMm: 0.35 });
    expect(r.missing).toEqual([]);
    expect(r.perTooth.map((t) => t.fdi)).toEqual([...RETAINER_TEETH.lower]);
    expect(r.points.length).toBe(18);
    for (const p of r.points) expect(p[2]).toBeGreaterThan(8 - 3 - 0.8), expect(p[2]).toBeLessThan(8 - 3 + 0.8);
    // lingual = más cerca del centro del arco (0, ~20) que el centro del diente
    const cy = metrics.reduce((a, m) => a + m.centroid[1], 0) / metrics.length;
    for (const t of r.perTooth) {
      const m = metrics.find((x) => x.fdi === t.fdi)!;
      const dc = Math.hypot(m.centroid[0], m.centroid[1] - cy);
      for (const p of t.points) expect(Math.hypot(p[0], p[1] - cy)).toBeLessThan(dc + 0.2);
    }
  });
  it("el largo es razonable: cercano al del arco entre canino y canino", () => {
    const r = planRetainer(positions, labels, metrics, false, [0, 0, 1]);
    // 6 dientes sobre un arco de radio ~25: del centro del 43 al del 33 ≈ 5 pasos de 0,84π/13·25 ≈ 5,1 → ~26 mm
    expect(r.lengthMm).toBeGreaterThan(20);
    expect(r.lengthMm).toBeLessThan(45);
    expect(alambreSugerido(r.lengthMm)).toBeCloseTo(r.lengthMm + 10, 9);
  });
  it("un diente que falta se informa y el resto sigue", () => {
    const sin = Int16Array.from(labels, (l) => (l === 42 ? 0 : l));
    const mt = measureTeeth(positions, sin, LOWER_ORDER, [0, 0, 1], 0);
    const r = planRetainer(positions, sin, mt, false, [0, 0, 1]);
    expect(r.missing).toEqual([42]);
    expect(r.perTooth.length).toBe(5);
  });
  it("sin dientes no hay recorrido", () => {
    const r = planRetainer(positions, new Int16Array(labels.length), [], false, [0, 0, 1]);
    expect(r.points).toEqual([]);
    expect(r.lengthMm).toBe(0);
  });
});

describe("tubo del alambre", () => {
  it("cierra el volumen y da el volumen de un cilindro", () => {
    const m = wireTube([[0, 0, 0], [0, 0, 5], [0, 0, 10]], 0.5, 24);
    const v = Math.abs(signedVolume(m.positions, m.index));
    expect(v).toBeGreaterThan(Math.PI * 0.25 * 10 * 0.95);
    expect(v).toBeLessThan(Math.PI * 0.25 * 10 * 1.02);
  });
  it("con menos de 2 puntos no hay malla", () => { expect(wireTube([[0, 0, 0]]).index.length).toBe(0); });
});
