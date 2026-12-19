import { describe, expect, it } from "vitest";
import { BufferAttribute, BufferGeometry } from "three";
import { MeshBVH } from "three-mesh-bvh";
import { DEFAULT_SIZE, FEATURE_LABEL, featureGeometry, featureMatrix, suggestAttachments } from "../src/analysis/features";
import type { FeatureType } from "../src/analysis/features";
import { autoPlace, raycastTooth } from "../src/analysis/placement";
import { ZERO_MOVE } from "../src/analysis/setup";
import { cross, dot, sub } from "../src/analysis/vec";
import type { Vec3 } from "../src/analysis/vec";

/** Volumen firmado de una malla cerrada (positivo = triángulos hacia afuera). */
function volume(g: { positions: Float32Array; index: Uint32Array }): number {
  let v = 0;
  for (let t = 0; t < g.index.length; t += 3) {
    const p = [0, 1, 2].map((k) => Array.from(g.positions.subarray(3 * g.index[t + k], 3 * g.index[t + k] + 3)) as Vec3);
    v += dot(p[0], cross(p[1], p[2])) / 6;
  }
  return v;
}

describe("geometría de ataches y rampas", () => {
  const types: FeatureType[] = ["rectangular", "biselado", "elipsoidal", "rampa"];
  for (const t of types) {
    it(`${FEATURE_LABEL[t]}: malla cerrada, hacia afuera y apoyada en z=0`, () => {
      const s = DEFAULT_SIZE[t];
      const g = featureGeometry(t, s);
      expect(volume(g)).toBeGreaterThan(0.1);
      let zmin = 1e9, zmax = -1e9;
      for (let i = 2; i < g.positions.length; i += 3) {
        zmin = Math.min(zmin, g.positions[i]);
        zmax = Math.max(zmax, g.positions[i]);
      }
      expect(zmin).toBeCloseTo(0, 6);
      expect(zmax).toBeCloseTo(s.depth, 5);
    });
  }

  it("volúmenes razonables", () => {
    const { width: w, height: h, depth: d } = DEFAULT_SIZE.rectangular;
    expect(volume(featureGeometry("rectangular", DEFAULT_SIZE.rectangular))).toBeCloseTo(w * h * d, 4);
    expect(volume(featureGeometry("biselado", DEFAULT_SIZE.biselado))).toBeCloseTo((w * h * d) / 2, 4);
    const r = DEFAULT_SIZE.rampa;
    expect(volume(featureGeometry("rampa", r))).toBeCloseTo((r.width * r.height * r.depth) / 2, 4);
    const e = DEFAULT_SIZE.elipsoidal;
    const ell = ((2 / 3) * Math.PI * (e.width / 2) * (e.height / 2) * e.depth);
    expect(Math.abs(volume(featureGeometry("elipsoidal", e)) - ell) / ell).toBeLessThan(0.15); // malla gruesa
  });

  it("el plano de mordida de la rampa mira hacia oclusal", () => {
    const g = featureGeometry("rampa", { width: 4, height: 4, depth: 3 });
    // en el sistema local la cara plana está en y = +h/2 con normal +y
    let found = false;
    for (let t = 0; t < g.index.length; t += 3) {
      const p = [0, 1, 2].map((k) => Array.from(g.positions.subarray(3 * g.index[t + k], 3 * g.index[t + k] + 3)) as Vec3);
      const n = cross(sub(p[1], p[0]), sub(p[2], p[0]));
      if (p.every((q) => Math.abs(q[1] - 2) < 1e-6) && n[1] > 0) found = true;
    }
    expect(found).toBe(true);
  });
});

describe("orientación de la pieza", () => {
  it("0° = largo en dirección oclusal, 90° = horizontal; z = normal", () => {
    const base = { point: [1, 2, 3] as Vec3, normal: [0, 1, 0] as Vec3, occlusal: [0, 0, 1] as Vec3 };
    const m0 = featureMatrix({ ...base, angle: 0 });
    expect([m0[4], m0[5], m0[6]].map((x) => Math.round(x * 1e6) / 1e6)).toEqual([0, 0, 1]); // y
    expect([m0[8], m0[9], m0[10]]).toEqual([0, 1, 0]); // z
    expect(m0.slice(12, 15)).toEqual([1, 2, 3]);
    const m90 = featureMatrix({ ...base, angle: 90 });
    expect(Math.abs(m90[6])).toBeLessThan(1e-9); // y ya no apunta hacia oclusal
    expect(Math.abs(Math.hypot(m90[4], m90[5], m90[6]) - 1)).toBeLessThan(1e-9);
    // base ortonormal y de mano derecha
    const x = [m90[0], m90[1], m90[2]] as Vec3, y = [m90[4], m90[5], m90[6]] as Vec3, z = [m90[8], m90[9], m90[10]] as Vec3;
    expect(dot(cross(x, y), z)).toBeCloseTo(1);
  });

  it("si la normal coincide con la oclusal no se rompe", () => {
    const m = featureMatrix({ point: [0, 0, 0], normal: [0, 0, 1], occlusal: [0, 0, 1], angle: 30 });
    expect(m.every(Number.isFinite)).toBe(true);
  });
});

describe("ubicación automática", () => {
  // cubo de 6 mm centrado en el origen, caras hacia afuera
  const g = new BufferGeometry();
  const P = [[-3,-3,-3],[3,-3,-3],[3,3,-3],[-3,3,-3],[-3,-3,3],[3,-3,3],[3,3,3],[-3,3,3]];
  const T = [[0,2,1],[0,3,2],[4,5,6],[4,6,7],[0,1,5],[0,5,4],[2,3,7],[2,7,6],[1,2,6],[1,6,5],[3,0,4],[3,4,7]];
  g.setAttribute("position", new BufferAttribute(Float32Array.from(P.flat()), 3));
  g.setIndex(T.flat());
  const bvh = new MeshBVH(g);

  it("el rayo encuentra la cara y la normal mira hacia afuera", () => {
    const r = raycastTooth(g, bvh, [0, 25, 0], [0, -1, 0])!;
    expect(r.point[1]).toBeCloseTo(3);
    expect(r.normal[1]).toBeCloseTo(1);
  });

  it("atache por vestibular, rampa por lingual", () => {
    const a = autoPlace(g, bvh, "rectangular", [0, 0, 0], [0, 1, 0], [0, 0, 1])!;
    expect(a.point[1]).toBeCloseTo(3);
    const r = autoPlace(g, bvh, "rampa", [0, 0, 0], [0, 1, 0], [0, 0, 1])!;
    expect(r.point[1]).toBeCloseTo(-3);
    expect(r.normal[1]).toBeCloseTo(-1);
  });

  it("sin intersección devuelve null", () => {
    expect(raycastTooth(g, bvh, [50, 50, 50], [0, -1, 0])).toBeNull();
  });
});

describe("sugerencias de ataches", () => {
  it("según el movimiento", () => {
    const m = (o: object) => ({ ...ZERO_MOVE, ...o });
    const s = suggestAttachments({
      13: m({ rotation: 25 }),
      12: m({ extrusion: -1 }),
      11: m({ torque: 12 }),
      21: m({ angulation: 10 }),
      22: m({ mesial: 1 }),
    });
    expect(s.map((x) => x.fdi)).toEqual([11, 12, 13, 21]);
    expect(s.find((x) => x.fdi === 13)!.type).toBe("rectangular");
    expect(s.find((x) => x.fdi === 11)!.type).toBe("biselado");
  });
});
