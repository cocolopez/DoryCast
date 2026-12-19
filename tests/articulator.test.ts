import { describe, expect, it } from "vitest";
import { Vector3 } from "three";
import { DEFAULT_ARTICULATOR as S, HINGE_LIMIT, TRANSLATION_PER_DEG, frameFromTeeth, NO_MOVEMENT, condyles, estimateFrame, incisalOpening, mandiblePose } from "../src/analysis/articulator";
import { makeArch } from "./helpers/syntheticArch";

const widths = [10.5, 9.5, 7.2, 7, 5.8, 5.4, 5.4, 5.8, 7, 7.2, 9.5, 10.5];
const teeth = [46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36];
const arch = makeArch({ widths, teeth, curved: true, step: 0.6 });
const frame = estimateFrame(arch.positions, [0, 0, 1]);
const V = (p: number[]) => new Vector3(...p);

describe("referencia del caso", () => {
  it("encuentra el frente de la herradura sintética (+Y) y la derecha del paciente (+X)", () => {
    expect(frame.anterior[1]).toBeGreaterThan(0.95);
    expect(frame.right[0]).toBeGreaterThan(0.95);
    const back = estimateFrame(arch.positions, [0, 0, 1], true);
    expect(back.anterior[1]).toBeLessThan(-0.95);
  });
  it("el punto incisal queda adelante, centrado y a la altura de las cúspides", () => {
    let ymax = -Infinity;
    for (let i = 1; i < arch.positions.length; i += 3) ymax = Math.max(ymax, arch.positions[i]);
    expect(frame.incisal[1]).toBeGreaterThan(ymax - 10);
    expect(Math.abs(frame.incisal[0])).toBeLessThan(2);
    expect(frame.incisal[2]).toBeGreaterThan(4);
  });
  it("también funciona con otra dirección de 'arriba'", () => {
    const p = Float32Array.from(arch.positions);
    for (let i = 0; i < p.length; i += 3) { const y = p[i + 1], z = p[i + 2]; p[i + 1] = -z; p[i + 2] = y; } // z→-y... rota 90° sobre X
    const f = estimateFrame(p, [0, -1, 0]);
    expect(f.anterior[2]).toBeGreaterThan(0.9);
  });
});

describe("referencia a partir de la segmentación", () => {
  it("coincide con la estimada por forma en la arcada sintética y respeta Invertir", () => {
    const f = frameFromTeeth(arch.positions, arch.truth, [0, 0, 1])!;
    expect(f).not.toBeNull();
    expect(f.anterior[1]).toBeGreaterThan(0.95);
    expect(f.right[0]).toBeGreaterThan(0.95);
    expect(Math.abs(f.incisal[0] - frame.incisal[0])).toBeLessThan(2);
    expect(Math.abs(f.incisal[1] - frame.incisal[1])).toBeLessThan(3);
    expect(f.incisal[2]).toBeGreaterThan(5);
    expect(frameFromTeeth(arch.positions, arch.truth, [0, 0, 1], true)!.anterior[1]).toBeLessThan(-0.95);
  });
  it("sin incisivos o sin molares devuelve null", () => {
    const only = Int16Array.from(arch.truth, (l) => (l % 10 === 1 ? l : 0));
    expect(frameFromTeeth(arch.positions, only, [0, 0, 1])).toBeNull();
  });
});

describe("cinemática", () => {
  it("pasado el límite de bisagra los cóndilos se trasladan (apertura mayor que la de bisagra pura)", () => {
    const m12 = mandiblePose(frame, S, { opening: HINGE_LIMIT, protrusion: 0, lateral: 0 });
    const m24 = mandiblePose(frame, S, { opening: 24, protrusion: 0, lateral: 0 });
    const c = condyles(frame, S).right;
    expect(V(c).applyMatrix4(m12).distanceTo(V(c))).toBeLessThan(1e-9);
    const moved = V(c).applyMatrix4(m24).distanceTo(V(c));
    expect(moved).toBeCloseTo((24 - HINGE_LIMIT) * TRANSLATION_PER_DEG * Math.hypot(1, Math.tan((35 * Math.PI) / 180)), 6);
    expect(incisalOpening(frame, S, 24)).toBeGreaterThan(incisalOpening(frame, S, 12) * 1.9);
  });
  it("sin movimiento es la identidad", () => {
    const p = V([5, 7, 3]).applyMatrix4(mandiblePose(frame, S, NO_MOVEMENT));
    expect(p.distanceTo(V([5, 7, 3]))).toBeLessThan(1e-9);
  });
  it("la apertura gira alrededor del eje de los cóndilos (ellos no se mueven, dentro del límite de bisagra) y baja el mentón", () => {
    const m = mandiblePose(frame, S, { opening: 10, protrusion: 0, lateral: 0 });
    const c = condyles(frame, S);
    expect(V(c.right).applyMatrix4(m).distanceTo(V(c.right))).toBeLessThan(1e-9);
    expect(V(c.left).applyMatrix4(m).distanceTo(V(c.left))).toBeLessThan(1e-9);
    const inc = V(frame.incisal).applyMatrix4(m);
    expect(inc.z).toBeLessThan(frame.incisal[2] - 5);
    expect(inc.distanceTo(V(frame.incisal))).toBeCloseTo(incisalOpening(frame, S, 10), 6);
    expect(incisalOpening(frame, S, 10)).toBeGreaterThan(12);
    expect(incisalOpening(frame, S, 10)).toBeLessThan(20);
  });
  it("la protrusión lleva todo hacia adelante y abajo según la inclinación condílea", () => {
    const m = mandiblePose(frame, S, { opening: 0, protrusion: 5, lateral: 0 });
    const d = V([0, 0, 0]).applyMatrix4(m);
    expect(d.y).toBeCloseTo(5, 6);
    expect(d.z).toBeCloseTo(-5 * Math.tan((35 * Math.PI) / 180), 6);
    expect(d.x).toBeCloseTo(0, 6);
  });
  it("lateralidad a la derecha: el mentón gira hacia la derecha del paciente (+X)", () => {
    const m = mandiblePose(frame, S, { opening: 0, protrusion: 0, lateral: 4 });
    const inc = V(frame.incisal), moved = inc.clone().applyMatrix4(m);
    expect(moved.x - inc.x).toBeGreaterThan(2);
    const m2 = mandiblePose(frame, S, { opening: 0, protrusion: 0, lateral: -4 });
    expect(inc.clone().applyMatrix4(m2).x - inc.x).toBeLessThan(-2);
  });
  it("es un movimiento rígido (conserva distancias)", () => {
    const m = mandiblePose(frame, S, { opening: 7, protrusion: 3, lateral: -3 });
    const a = V([10, 20, 5]), b = V([-12, 3, 9]);
    expect(a.clone().applyMatrix4(m).distanceTo(b.clone().applyMatrix4(m))).toBeCloseTo(a.distanceTo(b), 6);
  });
});
