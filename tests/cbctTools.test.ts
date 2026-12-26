import { describe, expect, it } from "vitest";
import { BufferAttribute, BufferGeometry, Matrix4, Vector3 } from "three";
import { MeshBVH } from "three-mesh-bvh";
import { buildIsosurface } from "../src/cbct/isosurface";
import { fitRigid, icp, rmsError } from "../src/cbct/registration";
import { DEFAULT_THRESHOLDS, ScrewState, analyzeScrew, insertDepth, screwDirection, screwGeometry, screwTip } from "../src/cbct/screws";
import { buildVolume, V3 } from "../src/cbct/volume";
import { openEdges, signedVolume } from "../src/export/geometry";
import { phantomSlices } from "./helpers/cbctPhantom";

const vol = buildVolume(phantomSlices({ n: 60, spacing: 0.5 }));
const volCav = buildVolume(phantomSlices({ n: 60, spacing: 0.5, cavity: true }));

describe("superficie del CBCT", () => {
  it("la superficie del hueso queda en z≈0 con las normales hacia afuera", async () => {
    const r = (await buildIsosurface(vol, { threshold: 300, step: 1, keepFraction: 0.02, smoothing: 0 }))!;
    expect(r.triangles).toBeGreaterThan(1000);
    // vértices de la cara superior: z ≈ 0 (el cubo se corta contra el borde del volumen, quedan aristas abiertas ahí)
    let top = 0, n = 0;
    for (let i = 0; i < r.positions.length; i += 3) if (Math.abs(r.positions[i]) < 5 && Math.abs(r.positions[i + 1]) < 5 && r.positions[i + 2] > -3) { top += r.positions[i + 2]; n++; }
    expect(n).toBeGreaterThan(50);
    expect(Math.abs(top / n)).toBeLessThan(0.3);
    // las normales apuntan hacia afuera del hueso (hacia arriba, al aire) en la cara superior
    let up = 0, tri = 0;
    for (let t = 0; t < r.index.length; t += 3) {
      const [a, b, c] = [r.index[t] * 3, r.index[t + 1] * 3, r.index[t + 2] * 3];
      if (r.positions[a + 2] < -0.3 || Math.abs(r.positions[a]) > 4 || Math.abs(r.positions[a + 1]) > 4) continue;
      const ux = r.positions[b] - r.positions[a], uy = r.positions[b + 1] - r.positions[a + 1], wx = r.positions[c] - r.positions[a], wy = r.positions[c + 1] - r.positions[a + 1];
      tri++;
      if (ux * wy - uy * wx > 0) up++;
    }
    expect(tri).toBeGreaterThan(20);
    expect(up / tri).toBeGreaterThan(0.95);
    expect(openEdges(r.index, r.positions.length / 3)).toBeGreaterThan(0); // borde del volumen
  });
  it("con paso automático usa vóxeles salteados y descarta las islas chicas", async () => {
    const r = (await buildIsosurface(vol, { threshold: 1600, step: 0, keepFraction: 0.5, smoothing: 1 }))!;
    expect(r.step).toBeGreaterThanOrEqual(1);
    expect(r.triangles).toBeGreaterThan(50); // el cilindro «raíz»
    expect(await buildIsosurface(vol, { threshold: 5000, step: 1, keepFraction: 0.1, smoothing: 0 })).toBeNull();
  });
});

describe("registro", () => {
  const pts: V3[] = [[0, 0, 0], [10, 0, 0], [0, 12, 0], [0, 0, 9], [4, 5, 6]];
  const T = new Matrix4().makeRotationFromEuler({ x: 0.3, y: -0.5, z: 1.1, order: "XYZ" } as never).setPosition(5, -7, 20);
  const dst: V3[] = pts.map((p) => { const v = new Vector3(...p).applyMatrix4(T); return [v.x, v.y, v.z]; });
  it("Horn recupera una transformación rígida exacta", () => {
    const M = fitRigid(pts, dst);
    expect(rmsError(M, pts, dst)).toBeLessThan(1e-6);
    expect(M.determinant()).toBeCloseTo(1, 6);
  });
  it("necesita 3 pares", () => {
    expect(() => fitRigid(pts.slice(0, 2), dst.slice(0, 2))).toThrow();
  });
  it("ICP corrige un desvío chico contra una superficie", () => {
    // superficie: esfera irregular (un plano ondulado grande) para que quede bien determinada
    const g = new BufferGeometry();
    const P: number[] = [], I: number[] = [];
    const N = 40;
    for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) { const x = (i - N / 2) * 1.5, y = (j - N / 2) * 1.5; P.push(x, y, 3 * Math.sin(x / 6) + 2 * Math.cos(y / 5) + 0.05 * x); }
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const a = j * (N + 1) + i; I.push(a, a + 1, a + N + 1, a + 1, a + N + 2, a + N + 1); }
    g.setAttribute("position", new BufferAttribute(Float32Array.from(P), 3));
    g.setIndex(I);
    const bvh = new MeshBVH(g);
    const surf: V3[] = [];
    for (let i = 0; i < P.length; i += 3 * 7) surf.push([P[i], P[i + 1], P[i + 2]]);
    const off = new Matrix4().makeRotationZ(0.04).setPosition(0.8, -0.6, 0.5);
    const moved: V3[] = surf.map((p) => { const v = new Vector3(...p).applyMatrix4(off.clone().invert()); return [v.x, v.y, v.z]; });
    const r = icp(moved, bvh, new Matrix4(), { maxDist: 4, trim: 0.9, iterations: 60 });
    expect(r.rms).toBeLessThan(0.15);
    const back = new Vector3(...moved[100]).applyMatrix4(r.matrix);
    expect(back.distanceTo(new Vector3(...surf[100]))).toBeLessThan(0.3);
  });
});

const screw = (over: Partial<ScrewState> = {}): ScrewState => ({ id: 1, name: "T1", diameter: 1.6, length: 8, entry: [0, 0, 0], dir0: [0, 0, -1], tiltA: 0, tiltB: 0, ...over });

describe("microtornillos", () => {
  it("la dirección con inclinación 0 es la inicial; la punta está a `length`", () => {
    const s = screw();
    expect(screwDirection(s)).toEqual([0, 0, -1]);
    expect(screwTip(s)[2]).toBeCloseTo(-8, 9);
    const t = screwDirection(screw({ tiltA: 30 }));
    expect(Math.acos(-t[2]) * (180 / Math.PI)).toBeCloseTo(30, 6);
  });
  it("la malla es cerrada y de volumen positivo", () => {
    const g = screwGeometry(screw());
    expect(openEdges(g.index, g.positions.length / 3)).toBe(0);
    expect(signedVolume(g.positions, g.index)).toBeGreaterThan(5);
  });
  it("mide cortical (≈1 mm), hueso (≈8 mm) y no ve aire ni raíz cercana en un recorrido limpio", () => {
    const a = analyzeScrew(vol, screw({ entry: [-6, 0, 0] }), DEFAULT_THRESHOLDS);
    expect(a.corticalMm).toBeGreaterThan(0.7);
    expect(a.corticalMm).toBeLessThan(1.5);
    expect(a.boneMm).toBeGreaterThan(7);
    expect(a.airMm).toBe(0);
    expect(a.meanHU).toBeGreaterThan(350);
    expect(a.denseDistance).toBeNull();
    expect(a.warnings.length).toBe(0);
  });
  it("el tope limita la inserción: malla cerrada con collar y análisis solo hasta el tope", () => {
    const g = screwGeometry(screw({ stop: 4 }));
    expect(openEdges(g.index, g.positions.length / 3)).toBe(0);
    expect(insertDepth(screw({ stop: 4 }))).toBe(4);
    expect(insertDepth(screw({ stop: 0 }))).toBe(8);
    expect(insertDepth(screw({ stop: 50 }))).toBe(8);
    const a = analyzeScrew(vol, screw({ entry: [-6, 0, 0], stop: 4 }), DEFAULT_THRESHOLDS);
    expect(a.boneMm).toBeLessThan(4.1);
    expect(a.warnings.join(" ")).toMatch(/tope/);
  });
  it("detecta la raíz cercana (cilindro en x=8) con la distancia correcta", () => {
    // eje en x=4,9: radio 0,8 → superficie a 5,7; raíz a 8−2 = 6 → distancia ≈ 0,3 mm
    const a = analyzeScrew(vol, screw({ entry: [4.9, 0, 0] }));
    expect(a.denseDistance).not.toBeNull();
    expect(a.denseDistance!).toBeGreaterThan(0);
    expect(a.denseDistance!).toBeLessThan(0.8);
    expect(a.warnings.join(" ")).toMatch(/muy densa/);
  });
  it("detecta la cavidad de aire en el recorrido", () => {
    const a = analyzeScrew(volCav, screw({ length: 12 }));
    expect(a.airMm).toBeGreaterThan(3);
    expect(a.warnings.join(" ")).toMatch(/aire/);
  });
  it("sin cortical y sin hueso avisa", () => {
    const a = analyzeScrew(vol, screw({ entry: [0, 0, 6], dir0: [0, 0, 1] }));
    expect(a.boneMm).toBe(0);
    expect(a.warnings.join(" ")).toMatch(/mitad|cortical/);
  });
});
