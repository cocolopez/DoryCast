import { describe, expect, it } from "vitest";
import { fillContour } from "../src/analysis/contour";
import { Vec3 } from "../src/analysis/vec";

/** Esfera UV de radio r; devuelve también el índice de cada anillo. */
function sphere(r: number, nu: number, nv: number): { p: number[]; i: number[] } {
  const p: number[] = [0, 0, r], i: number[] = [];
  for (let v = 1; v < nv; v++) for (let u = 0; u < nu; u++) { const th = (Math.PI * v) / nv, ph = (2 * Math.PI * u) / nu; p.push(r * Math.sin(th) * Math.cos(ph), r * Math.sin(th) * Math.sin(ph), r * Math.cos(th)); }
  p.push(0, 0, -r);
  const ring = (v: number, u: number): number => 1 + (v - 1) * nu + (u % nu);
  for (let u = 0; u < nu; u++) i.push(0, ring(1, u), ring(1, u + 1));
  for (let v = 1; v < nv - 1; v++) for (let u = 0; u < nu; u++) i.push(ring(v, u), ring(v + 1, u), ring(v + 1, u + 1), ring(v, u), ring(v + 1, u + 1), ring(v, u + 1));
  const last = p.length / 3 - 1;
  for (let u = 0; u < nu; u++) i.push(last, ring(nv - 1, u + 1), ring(nv - 1, u));
  return { p, i };
}

describe("contorno", () => {
  const s = sphere(10, 48, 36);
  const at = (lat: number, lon: number): Vec3 => {
    const th = (lat * Math.PI) / 180, ph = (lon * Math.PI) / 180;
    return [10 * Math.sin(th) * Math.cos(ph), 10 * Math.sin(th) * Math.sin(ph), 10 * Math.cos(th)];
  };
  it("rellena el casquete encerrado (el lado más chico)", () => {
    const ring = [0, 60, 120, 180, 240, 300].map((lon) => at(50, lon));
    const r = fillContour(s.p, s.i, ring);
    expect("error" in r).toBe(false);
    if ("error" in r) return;
    // todo el casquete boreal (colatitud < 50°) está adentro y nada del hemisferio sur
    for (const v of r.vertices) expect(s.p[3 * v + 2]).toBeGreaterThan(10 * Math.cos((55 * Math.PI) / 180));
    const expected = s.p.length / 3;
    expect(r.vertices.length).toBeGreaterThan(expected * 0.1);
    expect(r.vertices.length).toBeLessThan(expected * 0.4);
    expect(r.vertices).toContain(0);
  });
  it("si el casquete es el lado grande, igual elige el más chico", () => {
    const ring = [0, 60, 120, 180, 240, 300].map((lon) => at(130, lon));
    const r = fillContour(s.p, s.i, ring);
    expect("error" in r).toBe(false);
    if ("error" in r) return;
    for (const v of r.vertices) expect(s.p[3 * v + 2]).toBeLessThan(10 * Math.cos((125 * Math.PI) / 180));
  });
  it("avisa si hay menos de 3 puntos sobre el modelo", () => {
    const r = fillContour(s.p, s.i, [at(50, 0), at(50, 90), [100, 100, 100]]);
    expect("error" in r).toBe(true);
  });
  it("avisa si el contorno no encierra nada (puntos en línea)", () => {
    const r = fillContour(s.p, s.i, [at(60, 0), at(70, 0), at(80, 0)]);
    expect("error" in r).toBe(true);
  });
});
