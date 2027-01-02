import { describe, expect, it } from "vitest";
import { distanceToPath, pathLength, segmentToPathDistance, traceNerve } from "../src/cbct/nerve";
import { invertAffine, type V3, type Volume } from "../src/cbct/volume";

// Volumen sintético de 40×30×30 mm (vóxeles de 0,5 mm): hueso de 1200 HU con un tubo de 200 HU que serpentea en el plano horizontal.
function volumen(curve: (x: number) => V3): Volume {
  const n = [80, 60, 60], s = 0.5;
  const toPatient = [s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, 0, 0, 0, 1];
  const data = new Int16Array(n[0] * n[1] * n[2]).fill(1200);
  for (let k = 0; k < n[2]; k++) for (let j = 0; j < n[1]; j++) for (let i = 0; i < n[0]; i++) {
    const c = curve(i * s);
    if (Math.hypot(j * s - c[1], k * s - c[2]) < 1.2) data[(k * n[1] + j) * n[0] + i] = 200;
  }
  return { nx: n[0], ny: n[1], nz: n[2], sx: s, sy: s, sz: s, data, toPatient, fromPatient: invertAffine(toPatient), warnings: [], min: [0, 0, 0], max: [40, 30, 30] };
}

describe("trazado del conducto", () => {
  // curva exigente (pendiente hasta 0,5): el tubo tiene 1,2 mm de radio y el trazado tiene que quedar adentro
  const curva = (x: number): V3 => [x, 15 + 3 * Math.sin(x / 6), 15 + 1.5 * Math.sin(x / 9)];
  const vol = volumen(curva);
  it("sigue un tubo que serpentea entre dos puntos marcados", () => {
    const r = traceNerve(vol, [curva(5), curva(35)]);
    expect(r.points.length).toBeGreaterThan(10);
    let worst = 0;
    for (const p of r.points) worst = Math.max(worst, distanceToPath(p, Array.from({ length: 400 }, (_, i) => curva(i * 0.1))));
    expect(worst).toBeLessThan(1.2);
    expect(r.meanContrast).toBeGreaterThan(500);
    expect(r.weakSteps).toBe(0);
  });
  it("con una curva suave (como un conducto real) el centro queda a menos de 1 mm del real (dentro del tubo)", () => {
    const suave = (x: number): V3 => [x, 15 + 2.5 * Math.sin(x / 10), 15 + 1 * Math.sin(x / 13)];
    const r = traceNerve(volumen(suave), [suave(5), suave(35)]);
    let worst = 0;
    for (const p of r.points) worst = Math.max(worst, distanceToPath(p, Array.from({ length: 400 }, (_, i) => suave(i * 0.1))));
    expect(worst).toBeLessThan(1.0); // el disco central (r 0,8) y la grilla de 0,5 mm dejan una meseta de ±0,4 mm
  });
  it("con un punto intermedio también pasa por él", () => {
    const r = traceNerve(vol, [curva(5), curva(20), curva(35)]);
    const mid = r.points.find((p) => Math.abs(p[0] - 20) < 1e-6);
    expect(mid).toBeTruthy();
    expect(pathLength(r.points)).toBeGreaterThan(30);
  });
  it("sin contraste (hueso parejo) avisa que los cortes son débiles", () => {
    const plano = { ...vol, data: new Int16Array(vol.data.length).fill(1200) };
    const r = traceNerve(plano, [[5, 15, 15], [35, 15, 15]]);
    expect(r.weakSteps).toBe(r.points.length - 2);
  });
  it("rechaza pocos puntos o demasiado juntos", () => {
    expect(() => traceNerve(vol, [[5, 15, 15]])).toThrow();
    expect(() => traceNerve(vol, [[5, 15, 15], [8, 15, 15]])).toThrow();
  });
  it("distancias a la poligonal", () => {
    const l: V3[] = [[0, 0, 0], [10, 0, 0]];
    expect(distanceToPath([5, 3, 0], l)).toBeCloseTo(3, 9);
    expect(distanceToPath([-4, 3, 0], l)).toBeCloseTo(5, 9);
    expect(segmentToPathDistance([5, 2, 0], [5, 8, 0], l)).toBeCloseTo(2, 2);
    expect(pathLength(l)).toBeCloseTo(10, 9);
  });
});
