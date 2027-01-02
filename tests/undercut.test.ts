import { describe, expect, it } from "vitest";
import { BufferGeometry, CylinderGeometry, LatheGeometry, Vector2 } from "three";
import { bestInsertion, prepareMesh, undercutColors, undercutMap, UNDERCUT_CAP } from "../src/analysis/undercut";

// Hongo: tallo de radio 3 (y 0..5) y cabeza de radio 5 (y 5..8). Se retira hacia +y: la cara de abajo de la cabeza tapa al tallo.
function hongo(): BufferGeometry {
  const pts = [[0, 0], [3, 0], [3, 5], [5, 5], [5, 8], [0, 8]].map(([x, y]) => new Vector2(x, y));
  return new LatheGeometry(pts, 48);
}

describe("mapa de zonas retentivas", () => {
  it("un cilindro liso no tiene socavados", async () => {
    const g = new CylinderGeometry(4, 4, 8, 48, 1, false);
    const m = prepareMesh(g, [0, 1, 0]);
    // la base plana (mira contra la remoción) no cuenta: se evalúa solo la zona alta, como en el programa
    const r = await undercutMap(m, [0, 1, 0], { zoneMm: 6 });
    expect(r.evaluated).toBeGreaterThan(0);
    expect(r.retentive).toBe(0);
    expect(r.maxDepth).toBe(0);
  });
  it("el tallo bajo la cabeza del hongo es retentivo, con ~2 mm de profundidad", async () => {
    const g = hongo();
    const m = prepareMesh(g, [0, 1, 0]);
    const r = await undercutMap(m, [0, 1, 0]);
    expect(r.retentive).toBeGreaterThan(0);
    // lo más profundo: el tallo pegado a la cabeza (vuelo de 2 mm)
    expect(r.maxDepth).toBeGreaterThan(1.6);
    expect(r.maxDepth).toBeLessThanOrEqual(UNDERCUT_CAP);
    // la tapa de arriba está libre
    const pos = g.getAttribute("position");
    for (let i = 0; i < pos.count; i++) if (pos.getY(i) > 7.9) expect(r.depth[i]).toBe(0);
  });
  it("retirando hacia el otro lado (−y) el tallo queda libre y el retentivo es la cabeza", async () => {
    const g = hongo();
    const m = prepareMesh(g, [0, -1, 0]);
    const r = await undercutMap(m, [0, -1, 0]);
    const pos = g.getAttribute("position");
    let stemFree = true;
    for (let i = 0; i < pos.count; i++) if (pos.getY(i) < 4.9 && Math.hypot(pos.getX(i), pos.getZ(i)) < 3.1 && r.depth[i] > 0.05 && pos.getY(i) > 0.3) stemFree = false;
    expect(stemFree).toBe(true);
  });
  it("la máscara limita los vértices evaluados", async () => {
    const g = hongo();
    const m = prepareMesh(g, [0, 1, 0]);
    const mask = new Uint8Array(m.count); // todo en 0
    const r = await undercutMap(m, [0, 1, 0], { mask });
    expect(r.evaluated).toBe(0);
  });
  it("colores: gris libre, rojo cuando llega al tope", () => {
    const c = undercutColors(new Float32Array([0, UNDERCUT_CAP, 0.2]));
    expect([c[0], c[1], c[2]]).toEqual([expect.closeTo(0.78), expect.closeTo(0.78), expect.closeTo(0.8)]);
    expect(c[3]).toBe(1);
    expect(c[4]).toBeLessThan(0.3);
    expect(c[6]).toBe(1);
  });
  it("la mejor dirección de remoción no es peor que la recta", () => {
    // hongo inclinado: el eje recto tiene socavado; alguna dirección inclinada lo reduce o iguala
    const g = hongo();
    const m = prepareMesh(g, [0, 1, 0]);
    const r = bestInsertion(m, [0, 1, 0], { coneDeg: 10, stepDeg: 5, samples: 400, zoneMm: 20 });
    expect(r.best.blockedFraction).toBeLessThanOrEqual(r.straight.blockedFraction);
    expect(r.all.length).toBeGreaterThan(5);
  });
});
