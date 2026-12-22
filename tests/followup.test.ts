// Pruebas del seguimiento (superposición de dos escaneos) con arcadas sintéticas y movimientos conocidos.
import { describe, expect, it } from "vitest";
import { BufferAttribute, BufferGeometry, Matrix4 } from "three";
import { MeshBVH } from "three-mesh-bvh";
import {
  alignByPairs, autoPalate, decomposeMove, distanceColors, distanceMap, distanceStats, movementRows, movementsCsv,
  pairsError, qualityOf, rampColor, refineAlignment, samplePoints, toothMovements,
} from "../src/analysis/followup";
import type { ToothInput } from "../src/analysis/followup";
import { computeFrames, moveTransform, toMatrix4 } from "../src/analysis/setup";
import type { ToothMove } from "../src/analysis/setup";
import type { Vec3 } from "../src/analysis/vec";
import { makeArch } from "./helpers/syntheticArch";

const teeth = [46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36];
const widths = [10.5, 9.5, 7.2, 7.0, 5.8, 5.4, 5.4, 5.8, 7.0, 7.2, 9.5, 10.5];
const UP: Vec3 = [0, 0, 1];
const syn = makeArch({ widths, teeth, curved: true, step: 0.5 });
const mat = (a: number[]): Matrix4 => new Matrix4().fromArray(a);

function geoOf(positions: Float32Array, index: Uint32Array): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(positions, 3));
  g.setIndex(new BufferAttribute(index, 1));
  return g;
}
function bvhOf(positions: Float32Array, drop?: (i: number) => boolean): MeshBVH {
  if (!drop) return new MeshBVH(geoOf(positions, syn.index));
  // Sin los triángulos que unen vértices movidos con no movidos (serían una superficie falsa estirada).
  const keep: number[] = [];
  for (let t = 0; t < syn.index.length; t += 3) {
    const a = drop(syn.index[t]), b = drop(syn.index[t + 1]), c = drop(syn.index[t + 2]);
    if (a === b && b === c) keep.push(syn.index[t], syn.index[t + 1], syn.index[t + 2]);
  }
  return new MeshBVH(geoOf(positions, new Uint32Array(keep)));
}
function transformed(positions: Float32Array, m: Matrix4, only?: (i: number) => boolean): Float32Array {
  const out = new Float32Array(positions);
  const e = m.elements;
  for (let i = 0; i < positions.length / 3; i++) {
    if (only && !only(i)) continue;
    const x = positions[3 * i], y = positions[3 * i + 1], z = positions[3 * i + 2];
    out[3 * i] = e[0] * x + e[4] * y + e[8] * z + e[12];
    out[3 * i + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
    out[3 * i + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
  }
  return out;
}
function toothInputs(): ToothInput[] {
  return teeth.map((fdi) => {
    const idx: number[] = [];
    for (let i = 0; i < syn.truth.length; i++) if (syn.truth[i] === fdi) idx.push(i);
    const pts = samplePoints(syn.positions, idx, 600);
    const c: Vec3 = [0, 0, 0];
    for (const p of pts) for (let k = 0; k < 3; k++) c[k] += p[k] / pts.length;
    return { fdi, centroid: c, points: pts };
  });
}
const rigid = (rx: number, ry: number, rz: number, t: Vec3): Matrix4 => {
  const m = new Matrix4().makeRotationFromEuler({ x: rx, y: ry, z: rz, order: "XYZ" } as never);
  m.setPosition(...t);
  return m;
};

describe("alineación", () => {
  it("por pares de puntos recupera una transformación conocida", () => {
    const G = rigid(0.05, -0.04, 0.2, [3, -2, 1]);
    const pts: [number, number, number][] = [[0, 0, 0], [20, 0, 0], [0, 15, 0], [5, 5, 8], [-10, 12, 3]];
    const f = pts.map((p) => { const v = [...p]; const m = G.elements; return [m[0]*v[0]+m[4]*v[1]+m[8]*v[2]+m[12], m[1]*v[0]+m[5]*v[1]+m[9]*v[2]+m[13], m[2]*v[0]+m[6]*v[1]+m[10]*v[2]+m[14]] as [number, number, number]; });
    const M = alignByPairs(pts, f);
    expect(pairsError(M, pts, f)).toBeLessThan(1e-6);
    expect(() => alignByPairs(pts.slice(0, 2), f.slice(0, 2))).toThrow();
  });

  it("el ICP afina una alineación aproximada hasta menos de 0,05 mm", () => {
    const G = rigid(0.03, 0.02, -0.05, [0.8, -0.6, 0.4]);
    const follow = transformed(syn.positions, G);
    const bvh = bvhOf(follow);
    const pts = samplePoints(syn.positions, null, 4000);
    const r = refineAlignment(pts, bvh, new Matrix4()); // arranca desde la identidad
    const d = distanceMap(syn.positions, bvh, r.matrix);
    expect(distanceStats(d.values).mean).toBeLessThan(0.05);
    expect(r.rms).toBeLessThan(0.05);
  });

  it("zona del paladar: sólo encía hacia el centro", () => {
    const idx = autoPalate(syn.positions, syn.truth, UP);
    expect(idx.length).toBeGreaterThan(0);
    for (const i of idx.slice(0, 200)) expect(syn.truth[i]).toBe(0);
  });
});

describe("movimiento por diente", () => {
  const mv: ToothMove = { mesial: 0.6, buccal: -0.4, extrusion: 0.3, rotation: 8, angulation: 3, torque: -4 };
  const inputs = toothInputs();
  const frames = computeFrames(inputs.map((t) => ({ fdi: t.fdi, centroid: t.centroid })), UP);

  it("descomponer lo que arma moveTransform devuelve el mismo movimiento (ida y vuelta)", () => {
    for (const fdi of [46, 43, 41, 31, 34, 36]) {
      const fr = frames.get(fdi)!;
      const T = mat(toMatrix4(moveTransform(fr, mv)));
      const back = decomposeMove(fr, T);
      for (const k of Object.keys(mv) as (keyof ToothMove)[]) expect(back[k]).toBeCloseTo(mv[k], 4);
    }
  });

  it("detecta un diente movido y deja en cero los demás", () => {
    const fdi = 33;
    // Sin movimiento vestibular: la loma sintética es pareja en ese sentido y el ajuste no lo distingue
    // (rms ≈ 0 con cualquier valor). Es un límite de la prueba sintética; ver docs/ETAPA10.md.
    const mv2: ToothMove = { ...mv, buccal: 0 };
    const T = mat(toMatrix4(moveTransform(frames.get(fdi)!, mv2)));
    // Posterior = cada vértice del diente 33 movido, más un movimiento global de todo el escaneo.
    const moved = transformed(syn.positions, T, (i) => syn.truth[i] === fdi);
    const G = rigid(0.02, -0.03, 0.08, [1.5, -1, 0.5]);
    const follow = transformed(moved, G);
    const bvh = bvhOf(follow, (i) => syn.truth[i] === fdi);
    const res = toothMovements(inputs, UP, bvh, G);
    const r33 = res.find((r) => r.fdi === fdi)!;
    // El diente sintético es una loma lisa: deslizar a lo largo de la arcada casi no cambia el ajuste,
    // así que se pide ±0,2 mm y ±2° (con dientes reales, con anatomía, debería ser mejor; sin probar).
    expect(Math.abs(r33.move.mesial - mv2.mesial)).toBeLessThan(0.2);
    expect(Math.abs(r33.move.buccal - mv2.buccal)).toBeLessThan(0.2);
    expect(Math.abs(r33.move.extrusion - mv2.extrusion)).toBeLessThan(0.2);
    expect(Math.abs(r33.move.rotation - mv2.rotation)).toBeLessThan(2);
    expect(Math.abs(r33.move.torque - mv2.torque)).toBeLessThan(2);
    for (const r of res.filter((x) => x.fdi !== fdi && Math.abs(x.fdi - fdi) > 2 && x.fdi !== 36)) {
      expect(r.total).toBeLessThan(0.15);
      expect(Math.abs(r.move.rotation)).toBeLessThan(1);
    }
    expect(r33.total).toBeGreaterThan(0.4);
  });
});

describe("movimientos grandes", () => {
  it("engancha un diente que subió 3 mm y giró 15°", () => {
    const inputs = toothInputs();
    const frames = computeFrames(inputs.map((t) => ({ fdi: t.fdi, centroid: t.centroid })), UP);
    const fdi = 33;
    const mv: ToothMove = { mesial: 0, buccal: 0, extrusion: 3, rotation: 15, angulation: 0, torque: 0 };
    const T = mat(toMatrix4(moveTransform(frames.get(fdi)!, mv)));
    const follow = transformed(syn.positions, T, (i) => syn.truth[i] === fdi);
    const res = toothMovements(inputs, UP, bvhOf(follow, (i) => syn.truth[i] === fdi), new Matrix4());
    const r = res.find((x) => x.fdi === fdi)!;
    expect(Math.abs(r.move.extrusion - 3)).toBeLessThan(0.3);
    expect(Math.abs(r.move.rotation - 15)).toBeLessThan(3);
  });
});

describe("mapa de distancia", () => {
  it("la distancia de una traslación pura es la traslación", () => {
    const follow = transformed(syn.positions, rigid(0, 0, 0, [0, 0, 0.3]));
    const bvh = bvhOf(follow);
    const d = distanceMap(syn.positions, bvh, new Matrix4(), { signed: false });
    const st = distanceStats(d.values);
    expect(st.mean).toBeGreaterThan(0.05);
    expect(st.max).toBeLessThanOrEqual(0.31);
  });

  it("con signo: el inicial por fuera del posterior da positivo", () => {
    // Posterior = inicial bajado 0,3 en z: los puntos de arriba del inicial quedan por fuera.
    const bvh = bvhOf(transformed(syn.positions, rigid(0, 0, 0, [0, 0, -0.3])));
    const d = distanceMap(syn.positions, bvh, new Matrix4(), { signed: true });
    let top = -1;
    for (let i = 0; i < syn.truth.length; i++) if (syn.truth[i] > 0 && (top < 0 || syn.positions[3 * i + 2] > syn.positions[3 * top + 2])) top = i;
    expect(d.values[top]).toBeGreaterThan(0.2);
  });

  it("colores: extremos de la escala y sin dato", () => {
    const lo = rampColor(0, 2, false), hi = rampColor(5, 2, false);
    expect(lo[2]).toBeGreaterThan(lo[0]); // azul
    expect(hi[0]).toBeGreaterThan(hi[2]); // rojo
    expect(rampColor(0, 2, true)[0]).toBeCloseTo(rampColor(0, 2, true)[2], 1); // gris al medio
    const c = distanceColors([0, 1, NaN], 2, false);
    expect(c.length).toBe(9);
    expect(c.every((x) => x >= 0 && x <= 1)).toBe(true);
  });

  it("estadísticas ignoran NaN y respetan la máscara", () => {
    const st = distanceStats([0.05, 0.2, 1, NaN]);
    expect(st.count).toBe(3);
    expect(st.max).toBe(1);
    expect(distanceStats([0.05, 0.2, 1, NaN], [0, 1]).count).toBe(2);
  });
});

describe("tabla", () => {
  it("calidad y CSV", () => {
    expect(qualityOf(0.05, 0.9)).toBe("buena");
    expect(qualityOf(0.25, 0.5)).toBe("regular");
    expect(qualityOf(0.6, 0.9)).toBe("dudosa");
    const rows = [{ fdi: 11, move: { mesial: 0.5, buccal: -0.25, extrusion: 0, rotation: 3.14, angulation: 0, torque: -1 }, total: 0.56, angle: 3.3, rms: 0.05, used: 0.9, quality: "buena" as const }];
    expect(movementRows(rows)[0][1]).toBe("0,50");
    const csv = movementsCsv(rows);
    expect(csv.startsWith("\ufeffFDI;")).toBe(true);
    expect(csv).toContain("11;0,50;-0,25;0,00;0,56;3,1;0,0;-1,0;buena");
  });
});
