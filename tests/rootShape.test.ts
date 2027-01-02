import { describe, expect, it } from "vitest";
import { rootMesh, shapeRoot } from "../src/cbct/rootShape";
import type { ToothRoot } from "../src/cbct/roots";
import type { V3 } from "../src/cbct/volume";

/** Diente sintético a lo largo de z: dentina 1500 HU dentro del radio `rad(z)`, hueso 600 HU afuera. */
const tooth = (rad: (z: number) => number, z1 = 14) => (p: V3): number => (p[2] >= -0.5 && p[2] <= z1 && Math.hypot(p[0], p[1]) < rad(p[2]) ? 1500 : 600);
const root = (r = 1.5, len = 13, path?: V3[]): ToothRoot => ({ fdi: 11, start: [0, 0, 0], end: [0, 0, len], radius: r, path });

describe("forma de la raíz", () => {
  it("mide el radio real aunque la estimación sea distinta", () => {
    const s = shapeRoot(root(1.5), tooth(() => 2.5))!;
    expect(s).not.toBeNull();
    expect(Math.abs(s.meanRadius - 2.5)).toBeLessThan(0.3);
    const esperado = Math.PI * 2.5 * 2.5 * 13;
    expect(Math.abs(s.volumeMm3 - esperado) / esperado).toBeLessThan(0.15);
    expect(s.reliability).toBeGreaterThan(0.9);
  });
  it("sigue el afinamiento hacia el ápice", () => {
    const s = shapeRoot(root(1.5), tooth((z) => 3 - (2 * z) / 13))!;
    const mean = (g: { radii: number[] }): number => g.radii.reduce((a, b) => a + b, 0) / g.radii.length;
    const primero = mean(s.rings[1]), ultimo = mean(s.rings[s.rings.length - 2]);
    expect(primero).toBeGreaterThan(ultimo + 0.8);
  });
  it("con poco contraste no inventa una forma", () => {
    const plano = (p: V3): number => (Math.hypot(p[0], p[1]) < 2.5 ? 700 : 600);
    expect(shapeRoot(root(), plano)).toBeNull();
  });
  it("una raíz curva con recorrido se mide a lo largo de la curva", () => {
    // diente doblado: el eje se corre en x a partir de z = 6
    const cx = (z: number): number => (z < 6 ? 0 : (z - 6) * 0.4);
    const f = (p: V3): number => (p[2] >= -0.5 && p[2] <= 14 && Math.hypot(p[0] - cx(p[2]), p[1]) < 2 ? 1500 : 600);
    const path: V3[] = []; for (let z = 0; z <= 13; z += 1) path.push([cx(z), 0, z]);
    const s = shapeRoot(root(1.5, 13, path), f)!;
    expect(s).not.toBeNull();
    expect(Math.abs(s.meanRadius - 2)).toBeLessThan(0.35);
  });
  it("la malla es cerrada y su volumen coincide con el medido", () => {
    const s = shapeRoot(root(1.5), tooth(() => 2.5))!;
    const m = rootMesh(s);
    const e = new Map<string, number>();
    let vol = 0;
    for (let t = 0; t < m.index.length; t += 3) {
      const [a, b, c] = [m.index[t], m.index[t + 1], m.index[t + 2]];
      for (const [x, y] of [[a, b], [b, c], [c, a]]) { const k = x < y ? `${x}_${y}` : `${y}_${x}`; e.set(k, (e.get(k) ?? 0) + 1); }
      const P = (i: number): V3 => [m.positions[3 * i], m.positions[3 * i + 1], m.positions[3 * i + 2]];
      const A = P(a), B = P(b), C = P(c);
      vol += (A[0] * (B[1] * C[2] - B[2] * C[1]) - A[1] * (B[0] * C[2] - B[2] * C[0]) + A[2] * (B[0] * C[1] - B[1] * C[0])) / 6;
    }
    for (const v of e.values()) expect(v).toBe(2);
    expect(vol).toBeGreaterThan(0); // normales hacia afuera
    expect(Math.abs(vol - s.volumeMm3) / s.volumeMm3).toBeLessThan(0.05);
  });
});

import { shapeClearance } from "../src/cbct/rootShape";
describe("separación con la forma medida", () => {
  it("es la distancia al eje menos el radio del tornillo y el de la raíz; negativa si se cruzan", () => {
    const s = shapeRoot(root(1.5), tooth(() => 2.5))!;
    // tornillo paralelo a 6 mm del eje, radio 0,8: 6 − 0,8 − ~2,5 ≈ 2,7
    const lejos = shapeClearance([6, 0, 2], [6, 0, 10], 0.8, s);
    expect(Math.abs(lejos - 2.7)).toBeLessThan(0.4);
    const cruza = shapeClearance([0, 0, 2], [0, 0, 10], 0.8, s);
    expect(cruza).toBeLessThan(0);
  });
});
