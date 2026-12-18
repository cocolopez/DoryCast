// Pruebas del menú circular de la burbuja flotante.
import { describe, expect, it } from "vitest";
import { DEFAULT_RADIAL, radialLayout } from "../src/ui/radial";

const W = 1000;
const H = 640;
const N = 7;
const half = DEFAULT_RADIAL.itemSize / 2;

function check(cx: number, cy: number): void {
  const items = radialLayout(N, cx, cy, W, H);
  expect(items).toHaveLength(N);
  for (const it of items) {
    // Cada botón queda dentro del visor.
    expect(cx + it.x).toBeGreaterThanOrEqual(half);
    expect(cx + it.x).toBeLessThanOrEqual(W - half);
    expect(cy + it.y).toBeGreaterThanOrEqual(half);
    expect(cy + it.y).toBeLessThanOrEqual(H - half);
  }
  // Y no se pisan entre sí.
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      expect(Math.hypot(items[i].x - items[j].x, items[i].y - items[j].y)).toBeGreaterThanOrEqual(DEFAULT_RADIAL.itemSize - 0.5);
    }
  }
}

describe("menú circular", () => {
  it("en el centro reparte los botones en círculo completo", () => {
    check(500, 320);
    const items = radialLayout(N, 500, 320, W, H);
    const radii = items.map((i) => Math.hypot(i.x, i.y));
    expect(Math.max(...radii) - Math.min(...radii)).toBeLessThan(0.01);
    // El primero arranca arriba de la burbuja.
    expect(items[0].y).toBeLessThan(0);
    expect(Math.abs(items[0].x)).toBeLessThan(0.01);
  });

  it("junto a un borde usa solo el arco que queda dentro", () => {
    check(30, 320); // borde izquierdo
    check(970, 320); // borde derecho
    check(500, 30); // borde superior
    check(500, 610); // borde inferior
    const left = radialLayout(N, 30, 320, W, H);
    expect(left.every((i) => i.x > 0)).toBe(true);
  });

  it("en una esquina sigue entrando (dos anillos si hace falta)", () => {
    check(30, 30);
    check(970, 610);
  });

  it("devuelve lista vacía sin botones", () => {
    expect(radialLayout(0, 100, 100, W, H)).toEqual([]);
  });
});
