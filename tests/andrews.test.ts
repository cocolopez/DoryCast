// Plano oclusal, ejes y plano de Andrews con arcadas sintéticas y verdad conocida.
import { describe, expect, it } from "vitest";
import { LOWER_ORDER } from "../src/analysis/bolton";
import { measureTeeth } from "../src/analysis/toothMetrics";
import { normalize, dot, add, sub, scale } from "../src/analysis/vec";
import type { Vec3 } from "../src/analysis/vec";
import { ZERO_MOVE, computeFrames } from "../src/analysis/setup";
import type { ToothMove } from "../src/analysis/setup";
import { ANDREWS_TOLERANCE, EXTRUSION_LIMIT, analyzeArch, andrewsRows, axisAngles, axisFromAngles, capTilt, editedAxis, eigenSym3, fitPlane, fitPlaneTrimmed, signedDistance, statusOf, suggestExtrusion, robustCenter, toothAxisInfo, withTolerance, plannedArch } from "../src/analysis/andrews";
import type { AndrewsArch } from "../src/analysis/andrews";
import { makeArch } from "./helpers/syntheticArch";

const teeth = [46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36];
const widths = [10.5, 9.5, 7.2, 7, 5.8, 5.4, 5.4, 5.8, 7, 7.2, 9.5, 10.5];
const raw = makeArch({ widths, teeth, curved: true, step: 0.3 });
const up: Vec3 = [0, 0, 1];
const metrics = measureTeeth(raw.positions, raw.truth, LOWER_ORDER, up, 0.3);
const present = LOWER_ORDER.filter((f) => metrics.some((m) => m.fdi === f));
const frames = computeFrames(present.map((f) => ({ fdi: f, centroid: metrics.find((m) => m.fdi === f)!.centroid })), up);

/** Arcada con algunos dientes movidos en z (mm) para armar una verdad conocida. */
function archWith(dz: Record<number, number> = {}): AndrewsArch {
  const pos = Float32Array.from(raw.positions);
  for (let i = 0; i < raw.truth.length; i++) {
    const f = raw.truth[i];
    if (f !== 0 && dz[f]) pos[3 * i + 2] += dz[f];
  }
  return { positions: pos, index: raw.index, labels: raw.truth, frames, occlusal: up };
}

describe("autovalores y plano", () => {
  it("diagonaliza una matriz conocida", () => {
    const { values, vectors } = eigenSym3([[2, 0, 0], [0, 5, 0], [0, 0, 1]]);
    expect(values.map((x) => +x.toFixed(6))).toEqual([1, 2, 5]);
    expect(Math.abs(vectors[0][2])).toBeCloseTo(1, 6);
    const m = eigenSym3([[4, 1, 0], [1, 3, 0], [0, 0, 2]]);
    expect(m.values[0]).toBeCloseTo(2, 6);
    expect(m.values[1]).toBeCloseTo((7 - Math.sqrt(5)) / 2, 6);
  });
  it("ajusta un plano inclinado y orienta la normal con la pista", () => {
    const n = normalize([0.2, -0.1, 1]);
    const pts: Vec3[] = [];
    for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) {
      const x = i * 3, y = j * 2;
      pts.push([x, y, 5 - (n[0] * x + n[1] * y) / n[2]]);
    }
    const p = fitPlane(pts, [0, 0, 1])!;
    expect(dot(p.normal, n)).toBeCloseTo(1, 6);
    expect(fitPlane(pts, [0, 0, -1])!.normal[2]).toBeLessThan(0);
    for (const q of pts) expect(Math.abs(signedDistance(p, q))).toBeLessThan(1e-6);
    expect(fitPlane(pts.slice(0, 2), [0, 0, 1])).toBeNull();
  });
  it("el ajuste recortado ignora un punto muy alejado", () => {
    const pts: Vec3[] = [];
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) pts.push([i * 4, j * 4, 0]);
    pts.push([6, 6, 4]);
    const r = fitPlaneTrimmed(pts, [0, 0, 1], 2, 6)!;
    expect(r.used[16]).toBe(false);
    expect(Math.abs(signedDistance(r.plane, [6, 6, 4]) - 4)).toBeLessThan(1e-6);
  });
});

describe("eje dentario", () => {
  it("en una corona simétrica el eje es la dirección oclusal y el margen queda bajo la punta", () => {
    const a = archWith();
    const i = toothAxisInfo(a, 44)!;
    expect(i).not.toBeNull();
    expect(dot(i.axis, up)).toBeGreaterThan(0.97);
    expect(i.top[2]).toBeGreaterThan(i.margin[2]);
    expect(i.crownHeight).toBeGreaterThan(1);
    expect(i.capped).toBe(false);
    expect(toothAxisInfo(a, 18)).toBeNull();
  });
  it("recorta la inclinación a 35°", () => {
    const d = normalize([1, 0, 0.3]);
    const r = capTilt(d, up, 35);
    expect(r.capped).toBe(true);
    expect((Math.acos(dot(r.dir, up)) * 180) / Math.PI).toBeCloseTo(35, 4);
    expect(capTilt(normalize([0.1, 0, 1]), up, 35).capped).toBe(false);
  });
  it("angulación y torque: ida y vuelta y signo", () => {
    const fr = frames.get(44)!;
    const ax = axisFromAngles({ angulation: 7, torque: -12 }, fr);
    const a = axisAngles(ax, fr);
    expect(a.angulation).toBeCloseTo(7, 6);
    expect(a.torque).toBeCloseTo(-12, 6);
    expect(dot(axisFromAngles({ angulation: 10, torque: 0 }, fr), fr.m)).toBeGreaterThan(0);
    expect(dot(axisFromAngles({ angulation: 0, torque: 10 }, fr), fr.b)).toBeGreaterThan(0);
  });
  it("la corrección manual suma grados al eje estimado", () => {
    const fr = frames.get(44)!;
    const est = axisFromAngles({ angulation: 2, torque: 3 }, fr);
    const e = axisAngles(editedAxis(est, fr, { angulation: 5, torque: -4 }), fr);
    expect(e.angulation).toBeCloseTo(7, 5);
    expect(e.torque).toBeCloseTo(-1, 5);
    expect(editedAxis(est, fr, undefined)).toBe(est);
  });
});

describe("centro robusto", () => {
  it("no se corre aunque un lado tenga muchos más vértices", () => {
    const fr = frames.get(44)!;
    const pts: Vec3[] = [];
    for (let i = 0; i < 40; i++) pts.push(add(fr.pivot, scale(fr.m, -3 + 0.01 * i)));   // 40 puntos apiñados hacia distal
    for (let i = 0; i < 10; i++) pts.push(add(fr.pivot, scale(fr.m, 3 - 0.01 * i)));
    const c = robustCenter(pts, fr);
    expect(Math.abs(dot(sub(c, fr.pivot), fr.m))).toBeLessThan(0.2);
    const mean = pts.reduce((s, p) => add(s, p), [0, 0, 0] as Vec3);
    expect(Math.abs(dot(sub(scale(mean, 1 / pts.length), fr.pivot), fr.m))).toBeGreaterThan(1.5);
  });
});

describe("plano de Andrews", () => {
  it("una arcada pareja deja todos los FA en el plano", () => {
    const r = analyzeArch(archWith());
    expect(r.andrews).not.toBeNull();
    expect(r.teeth.length).toBe(12);
    expect(r.rms).toBeLessThan(0.35);
    for (const t of r.teeth) {
      expect(t.fa).not.toBeNull();
      expect(t.status).toBe("ok");
    }
    expect(dot(r.andrews!.normal, up)).toBeGreaterThan(0.99);
  });
  it("un diente elevado 3 mm sale sobreerupcionado y el sugerido lo baja", () => {
    const base = analyzeArch(archWith());
    const r = analyzeArch(archWith({ 43: 3 }));
    const t = r.teeth.find((x) => x.fdi === 43)!;
    const b = base.teeth.find((x) => x.fdi === 43)!;
    expect(t.distance! - b.distance!).toBeGreaterThan(2.6);
    expect(t.distance! - b.distance!).toBeLessThan(3.1);
    expect(t.status).toBe("sobre");
    expect(t.suggestedExtrusion!).toBeLessThan(-2.5);
    // los demás siguen en el plano (el plano no se arrastra hacia el diente fuera de lugar)
    for (const o of r.teeth.filter((x) => x.fdi !== 43)) expect(Math.abs(o.distance! - base.teeth.find((x) => x.fdi === o.fdi)!.distance!)).toBeLessThan(0.35);
  });
  it("un diente hundido sale infraerupcionado con extrusión positiva", () => {
    const r = analyzeArch(archWith({ 34: -2 }));
    const t = r.teeth.find((x) => x.fdi === 34)!;
    expect(t.status).toBe("infra");
    expect(t.suggestedExtrusion!).toBeGreaterThan(1.5);
  });
  it("aplicar la extrusión sugerida lleva el diente al plano", () => {
    const first = analyzeArch(archWith({ 33: 2 }));
    const e = first.teeth.find((x) => x.fdi === 33)!.suggestedExtrusion!;
    const second = analyzeArch(archWith({ 33: 2 + e }));
    expect(Math.abs(second.teeth.find((x) => x.fdi === 33)!.distance!)).toBeLessThan(0.45);
  });
  it("la tolerancia cambia el estado sin recalcular", () => {
    const r = analyzeArch(archWith({ 43: 1 }));
    const d = r.teeth.find((x) => x.fdi === 43)!.distance!;
    expect(statusOf(d, ANDREWS_TOLERANCE)).toBe(d > 0.5 ? "sobre" : "ok");
    const strict = withTolerance(r, 0.05);
    expect(strict.teeth.filter((t) => t.status !== "ok").length).toBeGreaterThanOrEqual(r.teeth.filter((t) => t.status !== "ok").length);
    const loose = withTolerance(r, 10);
    expect(loose.teeth.every((t) => t.status === "ok")).toBe(true);
  });
  it("la extrusión sugerida se recorta a ±3 mm y avisa", () => {
    const s = suggestExtrusion(5, [0, 0, 1], up);
    expect(s.value).toBe(-EXTRUSION_LIMIT);
    expect(s.beyond).toBe(true);
    expect(suggestExtrusion(1, [0, 0, 1], up)).toEqual({ value: -1, beyond: false });
    expect(suggestExtrusion(1, [1, 0, 0], up).value).toBe(0);
  });
  it("tabla: signos, coma decimal y asterisco", () => {
    const rows = andrewsRows(analyzeArch(archWith({ 43: 8 })));
    expect(rows[0].fdi).toBe(31);
    const r = rows.find((x) => x.fdi === 43)!;
    expect(r.distance.startsWith("+")).toBe(true);
    expect(r.distance).toContain(",");
    expect(r.extrusion).toMatch(/^−3,0\*$/);
  });
  it("la corrección de eje mueve el FA y el resultado lo refleja", () => {
    const a = archWith();
    const r0 = analyzeArch(a);
    const r1 = analyzeArch(a, { 44: { angulation: 0, torque: 25 } });
    const t0 = r0.teeth.find((x) => x.fdi === 44)!, t1 = r1.teeth.find((x) => x.fdi === 44)!;
    expect(t1.torque - t0.torque).toBeCloseTo(25, 3);
    expect(t1.angulation).toBeCloseTo(t0.angulation, 3);
    expect(t1.fa![0] !== t0.fa![0] || t1.fa![1] !== t0.fa![1] || t1.fa![2] !== t0.fa![2]).toBe(true);
  });
});

describe("plano oclusal", () => {
  it("arcada plana: inclinación casi nula", () => {
    const r = analyzeArch(archWith());
    expect(r.occlusal).not.toBeNull();
    expect(r.occlusal!.inclination).toBeLessThan(1);
    expect(r.occlusal!.count).toBeGreaterThanOrEqual(8);
  });
  it("arcada inclinada (rampa de adelante hacia atrás): mide el ángulo en el plano sagital", () => {
    const a = archWith();
    const pos = a.positions as Float32Array;
    const slope = Math.tan((8 * Math.PI) / 180);
    // Rampa a lo largo de y (eje antero-posterior de la herradura sintética)
    const ys: number[] = [];
    for (let i = 0; i < pos.length / 3; i++) ys.push(pos[3 * i + 1]);
    const y0 = ys.reduce((s, x) => s + x, 0) / ys.length;
    for (let i = 0; i < pos.length / 3; i++) pos[3 * i + 2] += slope * (pos[3 * i + 1] - y0);
    const r = analyzeArch(a);
    expect(Math.abs(r.occlusal!.inclination)).toBeGreaterThan(5);
    expect(Math.abs(r.occlusal!.inclination)).toBeLessThan(11);
    expect(Math.abs(r.occlusal!.sagittal) + Math.abs(r.occlusal!.frontal)).toBeGreaterThan(5);
  });
});

describe("Andrews sobre la posición planificada en el Setup", () => {
  it("sin movimientos devuelve la misma arcada", () => {
    const a = archWith();
    expect(plannedArch(a, {})).toBe(a);
  });

  it("extruir un diente 2 mm en el plan equivale a haberlo movido 2 mm en el modelo", () => {
    const moved = archWith({ 44: 2 });
    const planned = plannedArch(archWith(), { 44: { ...(ZERO_MOVE as ToothMove), extrusion: 2 } });
    const r1 = analyzeArch(moved), r2 = analyzeArch(planned);
    const d1 = r1.teeth.find((t) => t.fdi === 44)!.distance, d2 = r2.teeth.find((t) => t.fdi === 44)!.distance;
    expect(d2).toBeCloseTo(d1 as number, 1);
    expect(d2 as number).toBeGreaterThan(0.8);
  });

  it("intruir en el plan un diente sobreerupcionado lo deja en el plano", () => {
    const base = archWith({ 44: 2 });
    expect(analyzeArch(base).teeth.find((t) => t.fdi === 44)!.status).toBe("sobre");
    const fixed = plannedArch(base, { 44: { ...(ZERO_MOVE as ToothMove), extrusion: -2 } });
    expect(analyzeArch(fixed).teeth.find((t) => t.fdi === 44)!.status).toBe("ok");
  });

  it("no modifica la arcada original ni los marcos originales", () => {
    const a = archWith();
    const before = Array.from(a.positions as Float32Array).slice(0, 300);
    const f0 = [...frames.get(44)!.pivot];
    plannedArch(a, { 44: { ...(ZERO_MOVE as ToothMove), mesial: 1.5, torque: 10 } });
    expect(Array.from(a.positions as Float32Array).slice(0, 300)).toEqual(before);
    expect(frames.get(44)!.pivot).toEqual(f0);
  });
});
