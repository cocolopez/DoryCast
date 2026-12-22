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

import { anchoredPanel } from "../src/ui/radial";

describe("anchoredPanel (menú de la burbuja en el teléfono)", () => {
  it("burbuja abajo: el panel queda arriba, pegado a ella", () => {
    const a = anchoredPanel(200, 700, 30, 340, 300, 400, 800);
    expect(a.side).toBe("above");
    expect(a.top + 300).toBeLessThan(700 - 30);
    expect(a.top + 300).toBeGreaterThanOrEqual(700 - 30 - 10 - 1);
  });
  it("burbuja arriba: el panel queda abajo", () => {
    const a = anchoredPanel(60, 80, 30, 340, 300, 400, 800);
    expect(a.side).toBe("below");
    expect(a.top).toBeGreaterThan(80 + 30);
  });
  it("no se sale del visor y la colita apunta a la burbuja", () => {
    const a = anchoredPanel(380, 400, 30, 340, 200, 400, 800);
    expect(a.left + 340).toBeLessThanOrEqual(400 - 8);
    expect(a.left).toBeGreaterThanOrEqual(8);
    // la colita se limita a no pisar las esquinas redondeadas (18 px del borde)
    expect(a.left + a.tail).toBeGreaterThan(360);
    expect(a.left + a.tail).toBeLessThanOrEqual(380);
  });
  it("si no entra, recorta la altura y deja scroll sin tapar la burbuja", () => {
    const a = anchoredPanel(200, 300, 30, 340, 900, 400, 600);
    expect(a.maxHeight).toBeLessThan(900);
    expect(a.top >= 0 || a.side === "below").toBe(true);
  });
});
