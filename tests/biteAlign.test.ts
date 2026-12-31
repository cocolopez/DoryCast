import { describe, expect, it } from "vitest";
import { BufferAttribute, BufferGeometry, Matrix4 } from "three";
import { MeshBVH } from "three-mesh-bvh";
import { averagePoses, biteOcclusion, occlusionFromSurface, poseDelta } from "../src/analysis/biteAlign";
import { samplePoints } from "../src/analysis/followup";
import { makeArch } from "./helpers/syntheticArch";

const W = [10, 8, 7, 7, 6, 6, 6, 6, 7, 7, 8, 10];
const T = [17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25];

function bvhOf(parts: { positions: Float32Array; index: Uint32Array }[]): MeshBVH {
  let nv = 0;
  const pos: number[] = [], idx: number[] = [];
  for (const p of parts) {
    pos.push(...p.positions);
    for (const i of p.index) idx.push(i + nv);
    nv += p.positions.length / 3;
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
  g.setIndex(idx);
  return new MeshBVH(g);
}

describe("oclusión desde bucales", () => {
  const up = makeArch({ widths: W, teeth: T, curved: true, noise: 0.05 });
  const lo0 = makeArch({ widths: W.map((w) => w * 0.95), teeth: T, curved: true, noise: 0.05 });
  const lowerPos = new Float32Array(lo0.positions);
  for (let i = 2; i < lowerPos.length; i += 3) lowerPos[i] = 20 - lowerPos[i]; // el inferior queda enfrentado, 20 mm más arriba
  const lo = { positions: lowerPos, index: lo0.index };
  const bite = bvhOf([up, lo]);

  it("recupera un desplazamiento conocido del inferior", () => {
    const D = new Matrix4().makeRotationZ((2 * Math.PI) / 180).setPosition(0.8, -0.6, 0.4);
    const moved = new Float32Array(lowerPos.length);
    for (let i = 0; i < lowerPos.length; i += 3) {
      const v = [lowerPos[i], lowerPos[i + 1], lowerPos[i + 2], 1];
      const e = D.elements;
      for (let k = 0; k < 3; k++) moved[i + k] = e[k] * v[0] + e[4 + k] * v[1] + e[8 + k] * v[2] + e[12 + k];
    }
    const r = biteOcclusion(samplePoints(up.positions, null, 4000), samplePoints(moved, null, 4000), [{ name: "d", bvh: bite }]);
    // La pose que sale lleva el inferior movido de vuelta a la oclusión: es la inversa de D.
    const d = poseDelta(r.pose, new Matrix4().copy(D).invert());
    expect(d.mm).toBeLessThan(0.5); // superficie sintética casi lisa: en el caso real (Launca) el error fue 0,2 mm
    expect(d.deg).toBeLessThan(1);
  });

  it("promedia poses y avisa si el bucal no toca las arcadas", () => {
    const a = new Matrix4().setPosition(1, 0, 0), b = new Matrix4().setPosition(0, 1, 0);
    const m = averagePoses([a, b]);
    expect(m.elements[12]).toBeCloseTo(0.5);
    expect(m.elements[13]).toBeCloseTo(0.5);
    const lejos = bvhOf([{ positions: new Float32Array(up.positions.map((v, i) => (i % 3 === 0 ? v + 500 : v))), index: up.index }]);
    expect(() => biteOcclusion(samplePoints(up.positions, null, 2000), samplePoints(lowerPos, null, 2000), [{ name: "x", bvh: lejos }])).toThrow(/Ningún escaneo bucal/);
  });

  it("oclusión desde la superficie del CBCT: parte del registro, recupera el desplazamiento y rechaza una superficie lejana", () => {
    const D = new Matrix4().makeRotationZ((1.5 * Math.PI) / 180).setPosition(0.7, -0.5, 0.4);
    const moved = new Float32Array(lowerPos.length);
    for (let i = 0; i < lowerPos.length; i += 3) {
      const v = [lowerPos[i], lowerPos[i + 1], lowerPos[i + 2]];
      const e = D.elements;
      for (let k = 0; k < 3; k++) moved[i + k] = e[k] * v[0] + e[4 + k] * v[1] + e[8 + k] * v[2] + e[12 + k];
    }
    // «CBCT» = las dos arcadas en oclusión, ya desplazadas 30 mm en x respecto de los modelos (el registro actual lo compensa)
    const reg = new Matrix4().makeTranslation(30, 0, 0);
    const shift = (pos: Float32Array): Float32Array => pos.map((v, i) => (i % 3 === 0 ? v + 30 : v));
    const surface = bvhOf([{ positions: shift(up.positions), index: up.index }, { positions: shift(lowerPos), index: lo.index }]);
    const r = occlusionFromSurface(samplePoints(up.positions, null, 4000), samplePoints(moved, null, 4000), surface, reg);
    expect(poseDelta(r.pose, new Matrix4().copy(D).invert()).mm).toBeLessThan(0.5);
    // con una superficie a 500 mm no hay zona en común y lo avisa en vez de inventar
    expect(() => occlusionFromSurface(samplePoints(up.positions, null, 2000), samplePoints(moved, null, 2000), surface, new Matrix4().makeTranslation(500, 0, 0))).toThrow(/no encajan/);
  });
});
