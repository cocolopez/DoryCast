import { describe, expect, it } from "vitest";
import { decimate } from "../src/export/decimate";
import { openEdges, signedVolume } from "../src/export/geometry";

/** Esfera UV cerrada. */
function sphere(r: number, nu: number, nv: number): { p: number[]; i: number[] } {
  const p: number[] = [0, 0, r], i: number[] = [];
  for (let v = 1; v < nv; v++) for (let u = 0; u < nu; u++) { const th = (Math.PI * v) / nv, ph = (2 * Math.PI * u) / nu; p.push(r * Math.sin(th) * Math.cos(ph), r * Math.sin(th) * Math.sin(ph), r * Math.cos(th)); }
  p.push(0, 0, -r);
  const ring = (v: number, u: number): number => 1 + (v - 1) * nu + (u % nu);
  for (let u = 0; u < nu; u++) i.push(0, ring(1, u), ring(1, u + 1));
  for (let v = 1; v < nv - 1; v++) for (let u = 0; u < nu; u++) { i.push(ring(v, u), ring(v + 1, u), ring(v + 1, u + 1), ring(v, u), ring(v + 1, u + 1), ring(v, u + 1)); }
  const last = p.length / 3 - 1;
  for (let u = 0; u < nu; u++) i.push(last, ring(nv - 1, u + 1), ring(nv - 1, u));
  return { p, i };
}

describe("decimate", () => {
  it("reduce una esfera sin romperla y con poco error", () => {
    const s = sphere(10, 64, 48);
    const r = decimate(s.p, s.i, { maxError: 0.05 });
    expect(r.after).toBeLessThan(r.before * 0.6);
    expect(openEdges(r.index, r.positions.length / 3)).toBe(0);
    const v = signedVolume(r.positions, r.index), v0 = signedVolume(s.p, s.i);
    expect(Math.abs(v - v0) / v0).toBeLessThan(0.02);
    for (let k = 0; k < r.positions.length; k += 3) expect(Math.abs(Math.hypot(r.positions[k], r.positions[k + 1], r.positions[k + 2]) - 10)).toBeLessThan(0.2);
  });
  it("un plano grande se reduce muchísimo y conserva el borde", () => {
    const n = 20, p: number[] = [], i: number[] = [];
    for (let y = 0; y <= n; y++) for (let x = 0; x <= n; x++) p.push(x, y, 0);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const a = y * (n + 1) + x; i.push(a, a + 1, a + n + 2, a, a + n + 2, a + n + 1); }
    const r = decimate(p, i, { maxError: 0.01, minRatio: 0 });
    expect(r.after).toBeLessThan(r.before / 5);
    let mnx = 1e9, mxx = -1e9;
    for (let k = 0; k < r.positions.length; k += 3) { mnx = Math.min(mnx, r.positions[k]); mxx = Math.max(mxx, r.positions[k]); }
    expect([mnx, mxx]).toEqual([0, n]);
  });
});
