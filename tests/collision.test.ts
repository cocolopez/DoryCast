import { describe, expect, it } from "vitest";
import { BufferAttribute, BufferGeometry, Matrix4 } from "three";
import { makeCollider, overlapBetween } from "../src/analysis/collision";
import { splitTeeth } from "../src/analysis/splitTeeth";
import { makeArch } from "./helpers/syntheticArch";

/** Cubo cerrado de lado `s` con triángulos hacia afuera, centrado en el origen y subdividido. */
function cube(s: number, div = 6): BufferGeometry {
  const pos: number[] = [];
  const idx: number[] = [];
  const faces: [number[], number[], number[]][] = [
    [[1, 0, 0], [0, 1, 0], [0, 0, 1]], [[-1, 0, 0], [0, 0, 1], [0, 1, 0]],
    [[0, 1, 0], [0, 0, 1], [1, 0, 0]], [[0, -1, 0], [1, 0, 0], [0, 0, 1]],
    [[0, 0, 1], [1, 0, 0], [0, 1, 0]], [[0, 0, -1], [0, 1, 0], [1, 0, 0]],
  ];
  for (const [n, u, v] of faces) {
    const base = pos.length / 3;
    for (let i = 0; i <= div; i++)
      for (let j = 0; j <= div; j++) {
        const a = (i / div - 0.5) * s, b = (j / div - 0.5) * s;
        pos.push(0.5 * s * n[0] + a * u[0] + b * v[0], 0.5 * s * n[1] + a * u[1] + b * v[1], 0.5 * s * n[2] + a * u[2] + b * v[2]);
      }
    for (let i = 0; i < div; i++)
      for (let j = 0; j < div; j++) {
        const p = base + i * (div + 1) + j, q = p + 1, r = p + div + 1, t = r + 1;
        idx.push(p, r, q, q, r, t);
      }
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(Float32Array.from(pos), 3));
  g.setIndex(idx);
  return g;
}
const tx = (x: number): Matrix4 => new Matrix4().makeTranslation(x, 0, 0);

describe("colisión entre dientes", () => {
  const a = makeCollider(cube(6));
  const b = makeCollider(cube(6));

  it("cubos separados o apenas tocándose: sin solapamiento", () => {
    expect(overlapBetween(a, tx(0), b, tx(8))).toBeLessThan(0.05);
    expect(overlapBetween(a, tx(0), b, tx(6))).toBeLessThan(0.05);
  });

  it("cubos que se meten 0,5 mm: mide ~0,5", () => {
    const o = overlapBetween(a, tx(0), b, tx(5.5));
    expect(o).toBeGreaterThan(0.4);
    expect(o).toBeLessThan(0.6);
  });

  it("crece con el solapamiento y es simétrico", () => {
    const o1 = overlapBetween(a, tx(0), b, tx(5.0));
    const o2 = overlapBetween(b, tx(5.0), a, tx(0));
    expect(o1).toBeGreaterThan(0.9); // 1,0 mm real
    expect(Math.abs(o1 - o2)).toBeLessThan(0.1);
  });
});

describe("separación de dientes", () => {
  const widths = [7, 6.5, 7, 6.5];
  const teeth = [14, 13, 12, 11];
  const arch = makeArch({ widths, teeth, curved: true, step: 0.4 });

  it("cada triángulo queda en una sola pieza y no se pierde ninguno", () => {
    const r = splitTeeth(arch.positions, arch.index, arch.truth);
    let tris = r.gum.index.length / 3;
    for (const p of r.teeth.values()) tris += p.index.length / 3;
    expect(tris).toBe(arch.index.length / 3);
    expect([...r.teeth.keys()]).toEqual([11, 12, 13, 14]);
  });

  it("los vértices de cada diente tienen esa etiqueta (salvo el borde)", () => {
    const r = splitTeeth(arch.positions, arch.index, arch.truth);
    // el centro de cada diente (semilla) debe estar dentro de la pieza correspondiente
    arch.toothSeeds.forEach((s, i) => {
      const p = r.teeth.get(teeth[i])!;
      let best = 1e9;
      for (let k = 0; k < p.positions.length; k += 3)
        best = Math.min(best, Math.hypot(p.positions[k] - s[0], p.positions[k + 1] - s[1], p.positions[k + 2] - s[2]));
      expect(best).toBeLessThan(0.5);
    });
  });

  it("sin índice (STL) da el mismo resultado", () => {
    const n = arch.index.length;
    const pos = new Float32Array(n * 3);
    const lab = new Int16Array(n);
    for (let i = 0; i < n; i++) {
      const v = arch.index[i];
      pos.set(arch.positions.subarray(3 * v, 3 * v + 3), 3 * i);
      lab[i] = arch.truth[v];
    }
    const r = splitTeeth(pos, null, lab);
    let tris = r.gum.index.length / 3;
    for (const p of r.teeth.values()) tris += p.index.length / 3;
    expect(tris).toBe(n / 3);
  });

  it("mover un diente de la arcada sintética contra el vecino produce solapamiento", () => {
    const r = splitTeeth(arch.positions, arch.index, arch.truth);
    const geo = (p: { positions: Float32Array; index: Uint32Array }): BufferGeometry => {
      const g = new BufferGeometry();
      g.setAttribute("position", new BufferAttribute(p.positions, 3));
      g.setIndex(new BufferAttribute(p.index, 1));
      return g;
    };
    const c12 = makeCollider(geo(r.teeth.get(12)!));
    const c11 = makeCollider(geo(r.teeth.get(11)!));
    const I = new Matrix4();
    const base = overlapBetween(c12, I, c11, I);
    expect(base).toBeLessThan(0.15); // vecinos en contacto, sin solaparse
    // el 12 está a la izquierda del 11 en x creciente (arco curvo): lo desplazamos hacia el 11
    const s11 = arch.toothSeeds[3], s12 = arch.toothSeeds[2];
    const dir = [s11[0] - s12[0], s11[1] - s12[1]];
    const L = Math.hypot(dir[0], dir[1]);
    const mv = new Matrix4().makeTranslation((dir[0] / L) * 1.0, (dir[1] / L) * 1.0, 0);
    expect(overlapBetween(c12, mv, c11, I)).toBeGreaterThan(0.4);
  });
});
