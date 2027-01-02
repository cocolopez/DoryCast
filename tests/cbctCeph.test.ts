import { describe, expect, it } from "vitest";
import { lateralCeph, attenuation } from "../src/cbct/lateral";
import { segmentAirway } from "../src/cbct/airway";
import { invertAffine, type Volume } from "../src/cbct/volume";

function vol(nx: number, ny: number, nz: number, fill: number, edit: (i: number, j: number, k: number) => number | null): Volume {
  const toPatient = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const data = new Int16Array(nx * ny * nz).fill(fill);
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const e = edit(i, j, k); if (e !== null) data[i + nx * (j + ny * k)] = e; }
  return { nx, ny, nz, sx: 1, sy: 1, sz: 1, data, toPatient, fromPatient: invertAffine(toPatient), warnings: [], min: [0, 0, 0], max: [nx, ny, nz] };
}

describe("telerradiografía lateral desde el CBCT", () => {
  // esfera de hueso en y=10, z=40 (y chico = adelante en LPS)
  const v = vol(60, 50, 50, -1000, (i, j, k) => (Math.hypot(i - 30, j - 10, k - 40) < 6 ? 1500 : null));
  /** centro de masa de lo claro (la ventana satura y el máximo es una meseta) */
  const brightest = (img: { w: number; gray: Uint8ClampedArray }): [number, number] => {
    let sx = 0, sy = 0, n = 0;
    img.gray.forEach((g, i) => { if (g > 128) { sx += i % img.w; sy += Math.floor(i / img.w); n++; } });
    return [sx / n, sy / n];
  };
  it("queda calibrada (mm/px del vóxel) y el hueso cae donde corresponde", async () => {
    const img = await lateralCeph(v, { facing: "right" });
    expect(img.mmPerPx).toBeCloseTo(1, 3);
    expect(img.w).toBe(50);
    expect(img.h).toBe(50);
    const [x, y] = brightest(img);
    expect(Math.abs(x - 40)).toBeLessThanOrEqual(1.5); // mira a la derecha: la cara (y chico) a la derecha
    expect(Math.abs(y - 10)).toBeLessThanOrEqual(1.5); // arriba (z grande) en las filas chicas
  });
  it("mirando a la izquierda se espeja", async () => {
    const img = await lateralCeph(v, { facing: "left" });
    const [x] = brightest(img);
    expect(Math.abs(x - 10)).toBeLessThanOrEqual(1.5);
  });
  it("la atenuación: aire 0, agua 1, hueso > 2", () => {
    expect(attenuation(-1000)).toBe(0);
    expect(attenuation(0)).toBe(1);
    expect(attenuation(1500)).toBeGreaterThan(2);
  });
  it("con un volumen diminuto avisa", async () => {
    await expect(lateralCeph(vol(3, 3, 3, 0, () => null))).rejects.toThrow(/chico/);
  });
});

describe("vía aérea", () => {
  // tejido blando de 40 HU con un tubo de aire vertical de radio 4 mm que se angosta a 2 mm en z = 25
  const radio = (k: number): number => 2 + 2 * Math.min(1, Math.abs(k - 25) / 8);
  const v = vol(50, 50, 50, 40, (i, j, k) => (Math.hypot(i - 25, j - 25) < radio(k) ? -900 : null));
  it("mide el volumen y encuentra la estrechez", () => {
    const r = segmentAirway(v, [25, 25, 25], { bottomMm: 5, topMm: 45 });
    expect(r.leaked).toBe(false);
    expect(r.voxels).toBeGreaterThan(500);
    expect(r.minArea).not.toBeNull();
    expect(Math.abs(r.minArea!.levelMm - 25.5)).toBeLessThanOrEqual(1.5);
    expect(r.minArea!.areaMm2).toBeGreaterThan(8);
    expect(r.minArea!.areaMm2).toBeLessThan(18); // π·2² = 12,6
    const total = r.sections.reduce((s, x) => s + x.areaMm2, 0);
    expect(total).toBeCloseTo(r.volumeMm3, 0);
  });
  it("respeta los límites de altura", () => {
    const corto = segmentAirway(v, [25, 25, 25], { bottomMm: 20, topMm: 30 });
    const largo = segmentAirway(v, [25, 25, 25], { bottomMm: 5, topMm: 45 });
    expect(corto.volumeMm3).toBeLessThan(largo.volumeMm3 / 2);
    expect(corto.sections.length).toBeLessThanOrEqual(11);
  });
  it("sin límites el tubo llega al borde del estudio: avisa filtración", () => {
    const r = segmentAirway(v, [25, 25, 25]);
    expect(r.leaked).toBe(true);
    expect(r.leakReason).toMatch(/borde/);
  });
  it("rechaza una semilla en tejido o fuera del volumen", () => {
    expect(() => segmentAirway(v, [5, 5, 25])).toThrow(/aire/);
    expect(() => segmentAirway(v, [-3, 5, 25])).toThrow(/fuera/);
  });
  it("el tope de volumen corta una filtración grande", () => {
    const r = segmentAirway(v, [25, 25, 25], { maxMm3: 500 });
    expect(r.leaked).toBe(true);
    expect(r.leakReason).toMatch(/tope/);
  });
});
