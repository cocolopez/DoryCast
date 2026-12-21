import { afterEach, describe, expect, it, vi } from "vitest";
import { clickSlop } from "../src/ui/chrome";

afterEach(() => vi.unstubAllGlobals());

describe("uso táctil", () => {
  it("el dedo tiene más tolerancia que el mouse para contar como clic", () => {
    expect(clickSlop({ pointerType: "mouse" })).toBe(4);
    expect(clickSlop({ pointerType: "touch" })).toBeGreaterThan(8);
  });

  it("las guías cambian los textos de mouse por textos de dedo solo en Android", async () => {
    const { forDevice } = await import("../src/ui/guide");
    const t = "Botón izquierdo del mouse: rotar · rueda: acercar · botón derecho: mover la vista.";
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Windows NT 10.0)" });
    expect(forDevice(t)).toBe(t);
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8)" });
    expect(forDevice(t)).toBe("Un dedo: rotar · dos dedos: acercar y mover la vista.");
  });
});
