import { describe, expect, it } from "vitest";
import { DEFAULT_PHOTO, photoTransform, sanitizePhoto } from "../src/ui/photoOverlay";

describe("foto superpuesta", () => {
  it("ordena valores fuera de rango o inválidos", () => {
    const s = sanitizePhoto({ opacity: 5, scale: -1, x: NaN, rot: 999, flip: true });
    expect(s.opacity).toBe(1);
    expect(s.scale).toBe(0.1);
    expect(s.x).toBe(0);
    expect(s.rot).toBe(180);
    expect(s.flip).toBe(true);
    expect(sanitizePhoto({})).toEqual(DEFAULT_PHOTO);
  });
  it("la transformación incluye desplazamiento, giro, escala y espejo", () => {
    expect(photoTransform({ ...DEFAULT_PHOTO, x: 10, y: -5, rot: 3, scale: 2 })).toBe("translate(-50%, -50%) translate(10px, -5px) rotate(3deg) scale(2, 2)");
    expect(photoTransform({ ...DEFAULT_PHOTO, flip: true })).toContain("scale(-1, 1)");
  });
});
