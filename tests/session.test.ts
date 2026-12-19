import { describe, expect, it } from "vitest";
import { measureTeeth } from "../src/analysis/toothMetrics";
import { LOWER_ORDER, UPPER_ORDER } from "../src/analysis/bolton";
import { SetupSession } from "../src/setup/session";
import { makeArch } from "./helpers/syntheticArch";

const teeth = [46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36];
const widths = [10.5, 9.5, 7.2, 7, 5.8, 5.4, 5.4, 5.8, 7, 7.2, 9.5, 10.5];

function build(): SetupSession {
  const arch = makeArch({ widths, teeth, curved: true, step: 0.4 });
  const up: [number, number, number] = [0, 0, 1];
  const metrics = measureTeeth(arch.positions, arch.truth, LOWER_ORDER, up, 0.4);
  return new SetupSession({ arch: "lower", positions: arch.positions, index: arch.index, labels: arch.truth, normals: null, metrics, order: LOWER_ORDER, occlusal: up });
}

describe("SetupSession (arcada sintética)", () => {
  const s = build();

  it("separa los 12 dientes", () => {
    expect(s.teethPresent).toEqual(teeth);
  });

  it("sin movimientos: 0 alineadores y casi sin solapamiento", () => {
    expect(s.total).toBe(0);
    expect(s.report().contacts.length).toBe(0);
  });

  it("el solapamiento medido se parece al movimiento real (±0,15 mm)", () => {
    const t = build();
    t.setMove(43, "mesial", 1); // hacia el 42
    const o = t.overlapsAt(t.total).find((x) => x.a === 43 && x.b === 42)!;
    expect(Math.abs(o.overlap - 1)).toBeLessThan(0.15);
    expect(t.overlapsAt(t.total).filter((x) => !(x.a === 43 && x.b === 42)).every((x) => x.overlap < 0.05)).toBe(true);
  });

  it("mover un diente: etapas, historial y matriz", () => {
    s.setMove(42, "mesial", 1);
    s.commit();
    expect(s.total).toBe(4);
    expect(s.stage).toBe(4);
    s.setStage(2);
    const m = s.matrixAt(42, 2).elements;
    const f = s.frameOf(42)!;
    // a mitad de camino se movió 0,5 mm en el eje mesial
    expect(m[12] * f.m[0] + m[13] * f.m[1] + m[14] * f.m[2]).toBeCloseTo(0.5, 3);
    s.undo();
    expect(s.total).toBe(0);
    s.redo();
    expect(s.total).toBe(4);
    expect(s.getMove(42).mesial).toBe(1);
  });

  it("al empujar un diente contra el vecino aparece IPR en ese contacto", () => {
    const r = s.report();
    const pair = r.overlaps.find((o) => (o.a === 42 && o.b === 41) || (o.a === 43 && o.b === 42));
    expect(pair).toBeTruthy();
    expect(r.overlaps.some((o) => o.overlap > 0.3)).toBe(true);
    expect(r.contacts.length).toBeGreaterThan(0);
    expect(r.contacts[0].total).toBeGreaterThan(0);
    expect(r.contacts[0].neededBy).toBeGreaterThanOrEqual(0);
  });

  it("indicar a mano la cantidad de alineadores y volver a automática", () => {
    s.setStageOverride(10);
    expect(s.total).toBe(10);
    s.setStageOverride(null);
    expect(s.total).toBe(4);
  });

  it("restablecer un diente", () => {
    s.resetTooth(42);
    expect(s.hasMoves).toBe(false);
    expect(s.total).toBe(0);
  });

  it("agrega y quita un atache sobre la superficie del diente", () => {
    const f = s.addFeature("rectangular", 44);
    expect(f).not.toBeNull();
    expect(s.features.length).toBe(1);
    s.updateFeature(f!.id, { angle: 90 });
    s.removeFeature(f!.id);
    expect(s.features.length).toBe(0);
    const r = s.addFeature("rampa", 41);
    expect(r).not.toBeNull();
  });
});

describe("arcada contraria", () => {
  const upperTeeth = [16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26];
  const lowerArch = makeArch({ widths, teeth, curved: true, step: 0.4 });
  const upperArch = makeArch({ widths, teeth: upperTeeth, curved: true, step: 0.4 });
  const mkPair = (gap: number): { lower: SetupSession; upper: SetupSession } => {
    // el superior es el inferior espejado en z; las cúspides se tocan cuando H = 12
    const pos = Float32Array.from(upperArch.positions);
    for (let i = 2; i < pos.length; i += 3) pos[i] = 12 + gap - pos[i];
    const lm = measureTeeth(lowerArch.positions, lowerArch.truth, LOWER_ORDER, [0, 0, 1], 0.4);
    const um = measureTeeth(pos, upperArch.truth, UPPER_ORDER, [0, 0, -1], 0.4);
    return {
      lower: new SetupSession({ arch: "lower", positions: lowerArch.positions, index: lowerArch.index, labels: lowerArch.truth, normals: null, metrics: lm, order: LOWER_ORDER, occlusal: [0, 0, 1] }),
      upper: new SetupSession({ arch: "upper", positions: pos, index: upperArch.index, labels: upperArch.truth, normals: null, metrics: um, order: UPPER_ORDER, occlusal: [0, 0, -1] }),
    };
  };

  it("cúspides apenas separadas: sin choques", () => {
    const { lower, upper } = mkPair(0.2);
    expect(lower.collisionWith(upper)).toEqual([]);
  });

  it("si el superior se mete 1 mm, chocan los dientes enfrentados y se marca que ya existía", () => {
    const { lower, upper } = mkPair(-1);
    const hits = lower.collisionWith(upper);
    expect(hits.length).toBeGreaterThan(5);
    const h = hits.find((x) => x.fdi === 43 && x.other === 13)!;
    expect(h).toBeTruthy();
    expect(h.overlap).toBeGreaterThan(0.4);
    expect(hits.every((x) => x.existed)).toBe(true);
  });

  it("un movimiento del setup que provoca un choque nuevo no figura como preexistente", () => {
    const { lower, upper } = mkPair(0.3);
    expect(lower.collisionWith(upper)).toEqual([]);
    lower.setMove(43, "extrusion", 1.2);
    const hits = lower.collisionWith(upper);
    const h = hits.find((x) => x.fdi === 43)!;
    expect(h).toBeTruthy();
    expect(h.existed).toBe(false);
    expect(h.overlap).toBeGreaterThan(0.3);
  });
});
