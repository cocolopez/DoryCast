import { describe, expect, it } from "vitest";
import { DENSITY_STOPS, VR_PRESETS, densityColor } from "../src/cbct/volumeRender";

describe("color por densidad", () => {
  it("devuelve exactamente el color en cada parada", () => {
    for (const [hu, r, g, b] of DENSITY_STOPS) expect(densityColor(hu)).toEqual([r, g, b]);
  });
  it("interpola entre paradas y satura fuera de rango", () => {
    const mid = densityColor(225);
    expect(mid[0]).toBeGreaterThan(60);
    expect(mid[0]).toBeLessThan(70);
    expect(densityColor(-500)).toEqual(densityColor(0));
    expect(densityColor(9000)).toEqual(densityColor(3000));
  });
  it("el metal se distingue del esmalte", () => {
    expect(densityColor(3000)).not.toEqual(densityColor(2200));
  });
  it("existe el preajuste", () => { expect(VR_PRESETS.densidad.byDensity).toBe(true); });
});
