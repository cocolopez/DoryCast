import { describe, expect, it } from "vitest";
import { errorColor, isMetal, resumenError, withoutMetal } from "../src/cbct/errorMap";
import type { V3 } from "../src/cbct/volume";

describe("mapa de error y zonas metálicas", () => {
  // volumen de 1000 HU con un bloque de metal (4000 HU) en x ∈ [10, 14]
  const sample = (p: V3): number => (p[0] >= 10 && p[0] <= 14 ? 4000 : 1000);

  it("detecta el metal y también su entorno cercano (artefacto), pero no lo lejano", () => {
    expect(isMetal([12, 0, 0], sample, 3000)).toBe(true);
    expect(isMetal([9.5, 0, 0], sample, 3000)).toBe(true); // a 0,5 mm del borde: el entorno de 1,2 mm lo alcanza
    expect(isMetal([5, 0, 0], sample, 3000)).toBe(false);
  });

  it("saca del ajuste solo los puntos con metal", () => {
    const pts: V3[] = [[0, 0, 0], [12, 0, 0], [20, 0, 0], [9.6, 1, 1]];
    expect(withoutMetal(pts, sample, 3000)).toEqual([[0, 0, 0], [20, 0, 0]]);
    expect(withoutMetal(pts, sample, Infinity)).toEqual(pts); // sin umbral válido no toca nada
  });

  it("colores: verde si calza, rojo si se aleja, y continuo entre medio", () => {
    expect(errorColor(0.1)).toEqual(errorColor(0.3));
    errorColor(2).forEach((c, i) => expect(c).toBeCloseTo(errorColor(1.5)[i], 9));
    const v = errorColor(0.05), r = errorColor(3);
    expect(v[1]).toBeGreaterThan(v[0]); // más verde que rojo
    expect(r[0]).toBeGreaterThan(r[1]); // más rojo que verde
    const mid = errorColor(0.65);
    expect(mid[0]).toBeGreaterThan(v[0]);
    expect(mid[0]).toBeLessThan(errorColor(1.25)[0]);
  });

  it("resume las distancias con media y percentil 95", () => {
    const r = resumenError(Array.from({ length: 100 }, (_, i) => i / 100));
    expect(r.n).toBe(100);
    expect(r.media).toBeCloseTo(0.495, 3);
    expect(r.p95).toBeCloseTo(0.95, 2);
    expect(resumenError([]).n).toBe(0);
  });
});
