import { describe, expect, it } from "vitest";
import { BufferGeometry, BufferAttribute } from "three";
import { prepareMesh } from "../src/analysis/undercut";
import { buildPlate, plateMask, planLabialBow } from "../src/analysis/removable";
import type { ToothMetric } from "../src/analysis/toothMetrics";

/** Grilla plana en z=0 (normales +z), n×n vértices a `h` mm. */
function grid(n: number, h: number): BufferGeometry {
  const pos: number[] = [], idx: number[] = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) pos.push(i * h, j * h, 0);
  for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) {
    const a = j * n + i, b = a + 1, c = a + n, d = c + 1;
    idx.push(a, b, d, a, d, c);
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
  g.setIndex(idx);
  return g;
}

function edgeCounts(index: ArrayLike<number>): Map<string, number> {
  const m = new Map<string, number>();
  for (let t = 0; t < index.length; t += 3) for (const [x, y] of [[0, 1], [1, 2], [2, 0]]) {
    const a = index[t + x], b = index[t + y];
    const k = `${Math.min(a, b)}_${Math.max(a, b)}`;
    m.set(k, (m.get(k) ?? 0) + 1);
  }
  return m;
}

describe("placa removible", () => {
  it("sobre un plano: pieza cerrada del espesor pedido, sin alivio", () => {
    const g = grid(12, 1);
    const mesh = prepareMesh(g, [0, 0, 1]);
    const mask = new Uint8Array(mesh.count).fill(1);
    const r = buildPlate(mesh, g.getIndex()!.array, mask, [0, 0, 1], { thicknessMm: 1.5, reliefMm: 0.1 });
    expect(r.openEdges).toBe(0);
    for (const c of edgeCounts(r.index).values()) expect(c).toBe(2); // cerrada (watertight)
    expect(r.areaMm2).toBeCloseTo(121, 0);
    expect(r.relievedVertices).toBe(0);
    // cara interna a 0,1 y externa a 1,6 del plano
    const zs = new Set<string>();
    for (let i = 2; i < r.positions.length; i += 3) zs.add(r.positions[i].toFixed(2));
    expect([...zs].sort()).toEqual(["0.10", "1.60"]);
  });

  it("un saliente sobre el plano aliviado: el alivio sube bajo el voladizo y la pieza sigue cerrada", () => {
    // plano + una «visera» que tapa el camino hacia +z sobre parte del plano
    const g = grid(12, 1);
    const pos = Array.from(g.getAttribute("position").array as Float32Array);
    const idx = Array.from(g.getIndex()!.array);
    const base = pos.length / 3;
    pos.push(3, 3, 1.5, 8, 3, 1.5, 8, 8, 1.5, 3, 8, 1.5);
    idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
    const g2 = new BufferGeometry();
    g2.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
    g2.setIndex(idx);
    const mesh = prepareMesh(g2, [0, 0, 1]);
    const mask = new Uint8Array(mesh.count);
    for (let i = 0; i < 144; i++) mask[i] = 1; // solo el plano
    const con = buildPlate(mesh, idx, mask, [0, 0, 1], { blockout: true });
    const sin = buildPlate(mesh, idx, mask, [0, 0, 1], { blockout: false });
    expect(con.relievedVertices).toBeGreaterThan(0);
    expect(sin.relievedVertices).toBe(0);
    expect(con.maxReliefMm).toBeGreaterThan(0.5);
    expect(con.openEdges).toBe(0);
  });

  it("sin superficie en la máscara avisa", () => {
    const g = grid(5, 1);
    const mesh = prepareMesh(g, [0, 0, 1]);
    expect(() => buildPlate(mesh, g.getIndex()!.array, new Uint8Array(mesh.count), [0, 0, 1])).toThrow(/superficie/);
  });
});

/** Arcada superior sintética: 12 «dientes» en semicírculo de radio 25, corona hacia −z (upper) con crownDir = −z. */
function arch() {
  const positions: number[] = [], labels: number[] = [], metrics: ToothMetric[] = [];
  const fdis = [17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27];
  fdis.forEach((fdi, i) => {
    const a = Math.PI * (i + 0.5) / fdis.length;
    const cx = 25 * Math.cos(a), cy = 25 * Math.sin(a);
    const tx = -Math.sin(a), ty = Math.cos(a), rx = Math.cos(a), ry = Math.sin(a);
    let n = 0;
    for (let s = -3; s <= 3; s += 0.5) for (let r = -1; r <= 1; r += 0.5) for (let z = 0; z >= -7; z -= 1) {
      positions.push(cx + tx * s + rx * r, cy + ty * s + ry * r, z); labels.push(fdi); n++;
    }
    metrics.push({ fdi, vertexCount: n, centroid: [cx, cy, -4], width: 7 });
  });
  return { positions, labels, metrics };
}

describe("arco vestibular y máscara de la placa", () => {
  it("arco de canino a canino por fuera de la arcada, con dos colas", () => {
    const { positions, labels, metrics } = arch();
    const bow = planLabialBow(positions, labels, metrics, true, [0, 0, -1]);
    expect(bow).not.toBeNull();
    // el arco queda del lado vestibular (más lejos del centro que el centroide)
    const mid = bow!.path.points[Math.floor(bow!.path.points.length / 2)];
    expect(Math.hypot(mid[0], mid[1])).toBeGreaterThan(24);
    expect(bow!.points.length).toBe(bow!.path.points.length + 2);
    expect(bow!.lengthMm).toBeGreaterThan(bow!.path.lengthMm);
  });

  it("la máscara deja solo el lado lingual y respeta la extensión", () => {
    const { positions, labels, metrics } = arch();
    // vértices de encía sintéticos: uno adentro (lingual), uno afuera (vestibular), uno muy adentro
    const extra = [[0, 20, 0], [0, 30, 0], [0, 0, 0]];
    for (const e of extra) { positions.push(...e); labels.push(0); }
    const m = plateMask(positions, labels, metrics, [0, 0, -1], { extentMm: 20 });
    expect(m).not.toBeNull();
    const n = labels.length;
    expect(m![n - 3]).toBe(1);   // lingual, cerca
    expect(m![n - 2]).toBe(0);   // vestibular
    expect(m![n - 1]).toBe(0);   // a más de 20 mm de todos los dientes: fuera de la extensión
  });

  it("con pocos dientes no arma máscara", () => {
    expect(plateMask([], [], [], [0, 0, -1])).toBeNull();
  });
});

import { splintMask } from "../src/analysis/removable";
describe("férula oclusal", () => {
  it("la máscara cubre solo la parte alta de cada diente y pide al menos 4 dientes", () => {
    const { positions, labels } = arch();
    const m = splintMask(positions, labels, [0, 0, -1], 4)!;
    expect(m).not.toBeNull();
    // alturas sobre crownDir = -z: el punto más alto es z = -7; cubre z ≥ -7 + ... → h = -z ≥ 7 - 4 → z ≤ -3
    let cubiertos = 0, dentro = true;
    for (let v = 0; v < labels.length; v++) if (m[v]) { cubiertos++; if (positions[3 * v + 2] > -2.99) dentro = false; }
    expect(cubiertos).toBeGreaterThan(0);
    expect(dentro).toBe(true);
    expect(splintMask(positions.slice(0, 3 * 60), labels.slice(0, 60), [0, 0, -1])).toBeNull();
  });
  it("aplanar sube la cara externa de lo que mira a oclusal hasta un plano común, y la pieza sigue cerrada", () => {
    // terreno con dos alturas (escalón de 1 mm) mirando a +z
    const n = 10, pos: number[] = [], idx: number[] = [];
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) pos.push(i, j, i < 5 ? 0 : 1);
    for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) { const a = j * n + i; idx.push(a, a + 1, a + n + 1, a, a + n + 1, a + n); }
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
    g.setIndex(idx);
    const mesh = prepareMesh(g, [0, 0, 1]);
    const mask = new Uint8Array(mesh.count).fill(1);
    const r = buildPlate(mesh, idx, mask, [0, 0, 1], { blockout: false, thicknessMm: 2, flatten: { crownDir: [0, 0, 1] } });
    expect(r.openEdges).toBe(0);
    const nv = r.patchVertices;
    const zs = new Set<string>();
    for (let i = 0; i < nv; i++) zs.add(r.positions[3 * (nv + i) + 2].toFixed(1));
    // las caras «horizontales» quedaron a una sola altura (las del escalón vertical pueden variar)
    expect(zs.size).toBeLessThanOrEqual(3);
    const altos = Array.from({ length: nv }, (_, i) => r.positions[3 * (nv + i) + 2]);
    expect(Math.max(...altos)).toBeGreaterThan(2.9);
  });
});
