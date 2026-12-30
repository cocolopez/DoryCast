import { describe, expect, it } from "vitest";
import { VR_PRESETS, prepareVr, renderVolume, vrBasis } from "../src/cbct/volumeRender";
import type { Volume } from "../src/cbct/volume";

/** Volumen sintético: aire (-1000) con una esfera densa (1500 HU) al centro y un cilindro vertical «raíz» (1200 HU) a un costado. */
function fake(n = 48): Volume {
  const data = new Int16Array(n * n * n).fill(-1000);
  const c = n / 2;
  for (let k = 0; k < n; k++) for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const inSphere = Math.hypot(i - c, j - c, k - c) < n * 0.18;
    const inRoot = Math.hypot(i - n * 0.75, j - c) < 2.5 && k > n * 0.25 && k < n * 0.75;
    if (inSphere) data[i + n * (j + n * k)] = 1500;
    else if (inRoot) data[i + n * (j + n * k)] = 1200;
  }
  return { nx: n, ny: n, nz: n, sx: 1, sy: 1, sz: 1, data, toPatient: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], fromPatient: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], min: -1000, max: 1500 } as unknown as Volume;
}
const px = (img: Uint8ClampedArray, n: number, x: number, y: number): number => img[(y * n + x) * 4];

describe("vista de volumen", () => {
  const v = prepareVr(fake(), 64);
  it("reduce el volumen y mantiene el tamaño en mm", () => {
    const small = prepareVr(fake(96), 48);
    expect(small.nx).toBe(48);
    expect(small.sx).toBe(2);
  });
  it("la base de la cámara es ortonormal", () => {
    const b = vrBasis({ yaw: 33, pitch: 20, zoom: 1 });
    const dot = (a: number[], c: number[]): number => a[0] * c[0] + a[1] * c[1] + a[2] * c[2];
    expect(dot(b.right, b.up)).toBeCloseTo(0, 6);
    expect(dot(b.right, b.dir)).toBeCloseTo(0, 6);
    expect(dot(b.up, b.dir)).toBeCloseTo(0, 6);
    expect(dot(b.dir, b.dir)).toBeCloseTo(1, 6);
  });
  for (const id of ["hueso", "rayosx", "mip"]) {
    it(`modo ${id}: la esfera se ve y el aire queda oscuro`, () => {
      const n = 64;
      const img = renderVolume(v, { preset: VR_PRESETS[id], view: { yaw: 0, pitch: 0, zoom: 1 }, size: n });
      expect(px(img, n, n / 2, n / 2)).toBeGreaterThan(px(img, n, 2, 2) + 60);
    });
  }
  it("rayos X: el cilindro (raíz) aparece a la derecha de la esfera de frente", () => {
    const n = 96;
    const img = renderVolume(v, { preset: VR_PRESETS.rayosx, view: { yaw: 0, pitch: 0, zoom: 1.3 }, size: n });
    let best = 0, bx = 0;
    for (let x = Math.floor(n * 0.62); x < n; x++) { const g = px(img, n, x, n / 2); if (g > best) { best = g; bx = x; } }
    expect(best).toBeGreaterThan(40);
    expect(bx).toBeGreaterThan(n / 2);
  });
  it("girar 90° mueve el cilindro hacia el centro de la imagen en profundidad (cambia la imagen)", () => {
    const n = 64;
    const a = renderVolume(v, { preset: VR_PRESETS.rayosx, view: { yaw: 0, pitch: 0, zoom: 1 }, size: n });
    const b = renderVolume(v, { preset: VR_PRESETS.rayosx, view: { yaw: 90, pitch: 0, zoom: 1 }, size: n });
    let diff = 0;
    for (let i = 0; i < a.length; i += 4) diff += Math.abs(a[i] - b[i]);
    expect(diff).toBeGreaterThan(1000);
  });
  it("subir el umbral por encima de la densidad deja la imagen vacía", () => {
    const n = 48;
    const img = renderVolume(v, { preset: VR_PRESETS.hueso, view: { yaw: 0, pitch: 0, zoom: 1 }, size: n, shift: 1500 });
    expect(px(img, n, n / 2, n / 2)).toBeLessThan(40);
  });
});
