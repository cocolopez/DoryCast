// Alineador: espesor de la cáscara, recorte siguiendo la encía y ataches, con una arcada sintética.
import { describe, expect, it } from "vitest";
import { LOWER_ORDER } from "../src/analysis/bolton";
import { measureTeeth } from "../src/analysis/toothMetrics";
import { SetupSession } from "../src/setup/session";
import { DEFAULT_ALIGNER, marginPoints, marginVertices, outward, trimHeight } from "../src/export/aligner";
import { alignerSolids, buildAlignerStage } from "../src/export/alignerSession";
import { signedVolume } from "../src/export/geometry";
import { buildBvh } from "../src/idb/tray";
import { Vector3 } from "three";
import { makeArch } from "./helpers/syntheticArch";

const teeth = [46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36];
const widths = [10.5, 9.5, 7.2, 7, 5.8, 5.4, 5.4, 5.8, 7, 7.2, 9.5, 10.5];

function session(): SetupSession {
  const arch = makeArch({ widths, teeth, curved: true, step: 0.4 });
  const up: [number, number, number] = [0, 0, 1];
  const metrics = measureTeeth(arch.positions, arch.truth, LOWER_ORDER, up, 0.4);
  const s = new SetupSession({ arch: "lower", positions: arch.positions, index: arch.index, labels: arch.truth, normals: null, metrics, order: LOWER_ORDER, occlusal: up });
  s.setMove(43, "mesial", 0.8);
  s.commit();
  return s;
}

const inc = { attachments: true, pontics: true };
const opt = { ...DEFAULT_ALIGNER, voxel: 0.4, thickness: 0.8 };

describe("alineador", () => {
  const s = session();

  it("cada diente tiene un borde gingival y las piezas salen en la posición de la etapa", () => {
    const solids = alignerSolids(s, s.total, inc);
    const t43 = solids.find((x) => x.fdi === 43 && x.tooth)!;
    expect(marginVertices(t43.index, t43.positions.length / 3).length).toBeGreaterThan(10);
    const t0 = alignerSolids(s, 0, inc).find((x) => x.fdi === 43 && x.tooth)!;
    let moved = 0;
    for (let i = 0; i < t43.positions.length; i++) moved = Math.max(moved, Math.abs(Number(t43.positions[i]) - Number(t0.positions[i])));
    expect(moved).toBeGreaterThan(0.5);
  });

  it("genera una cáscara con volumen y de espesor cercano al pedido", async () => {
    const solids = alignerSolids(s, s.total, inc);
    const r = (await buildAlignerStage(s, s.total, opt, inc))!;
    expect(r).not.toBeNull();
    expect(signedVolume(r.positions, r.index)).toBeGreaterThan(50);
    expect(r.stats.openEdges).toBeLessThanOrEqual(r.stats.triangles * 0.003);
    // los vértices están a clearance..clearance+thickness de los dientes (± tamaño de vóxel)
    const all: number[] = [], idx: number[] = [];
    for (const x of solids.filter((y) => y.tooth)) {
      const b = all.length / 3;
      for (let i = 0; i < x.positions.length; i++) all.push(Number(x.positions[i]));
      for (let t = 0; t < x.index.length; t++) idx.push(b + Number(x.index[t]));
    }
    const { bvh } = buildBvh(all, idx);
    const tg = { point: new Vector3(), distance: 0, faceIndex: 0 };
    let n = 0, ok = 0;
    for (let i = 0; i < r.positions.length; i += 30) {
      const hit = bvh.closestPointToPoint(new Vector3(r.positions[i], r.positions[i + 1], r.positions[i + 2]), tg as never);
      if (!hit) continue;
      n++;
      if (hit.distance > 0.05 - 0.45 && hit.distance < opt.clearance + opt.thickness + 0.6) ok++;
    }
    expect(n).toBeGreaterThan(50);
    expect(ok / n).toBeGreaterThan(0.9);
  }, 60000);

  it("subir el desplazamiento del recorte sube el borde de la malla", async () => {
    const a = (await buildAlignerStage(s, s.total, { ...opt, offset: 0 }, inc))!;
    const b = (await buildAlignerStage(s, s.total, { ...opt, offset: 2 }, inc))!;
    expect(b.minHeight - a.minHeight).toBeGreaterThan(1.4);
    expect(b.minHeight - a.minHeight).toBeLessThan(2.6);
  }, 60000);

  it("el ajuste de un diente sólo mueve el recorte de ese diente", () => {
    const m = new Map([[43, { pts: Float32Array.from([0, 0, 1, 1, 0, 3]), h: Float32Array.from([1, 3]) }]]);
    const mean = new Map<number, number>([[43, 2]]);
    const base = { ...DEFAULT_ALIGNER, offset: 0.5 };
    expect(trimHeight([0, 0, 0], 43, m, mean, base, 0)).toBeCloseTo(1.5, 6); // festoneado: punto más cercano
    expect(trimHeight([0, 0, 0], 43, m, mean, { ...base, style: "recto" }, 0)).toBeCloseTo(2.5, 6); // recto: media
    expect(trimHeight([0, 0, 0], 43, m, mean, { ...base, toothOffset: { 43: 1 } }, 0)).toBeCloseTo(2.5, 6);
    expect(trimHeight([0, 0, 0], 42, m, mean, { ...base, toothOffset: { 43: 1 } }, 4)).toBeCloseTo(4.5, 6);
  });

  it("sin ataches la pieza es más chica que con ataches", () => {
    const a = alignerSolids(s, 0, { attachments: false, pontics: false });
    s.addFeature("rectangular", 44);
    const b = alignerSolids(s, 0, { attachments: true, pontics: false });
    expect(b.length).toBe(a.length + 1);
    const f = b[b.length - 1];
    expect(signedVolume(f.positions, f.index)).toBeGreaterThan(0);
  });

  it("los bordes verticales de contacto no suben el recorte", () => {
    const solids = alignerSolids(s, 0, { attachments: false, pontics: false });
    const mg = marginPoints(solids).get(44)!;
    let hi = -1e9, lo = 1e9, raw = -1e9;
    for (let i = 0; i < mg.h.length; i++) { hi = Math.max(hi, mg.h[i]); lo = Math.min(lo, mg.h[i]); raw = Math.max(raw, mg.pts[3 * i + 2]); }
    expect(raw).toBeGreaterThan(4);
    expect(hi - lo).toBeLessThan(1.0);
  });

  it("outward da vuelta una pieza cerrada con volumen negativo", () => {
    const pos = [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1];
    const idx = [0, 1, 2, 0, 3, 1, 1, 3, 2, 0, 2, 3]; // tetraedro con normales hacia adentro
    expect(signedVolume(pos, idx)).toBeLessThan(0);
    expect(signedVolume(pos, outward(pos, idx))).toBeGreaterThan(0);
  });

  it("sin dientes no hay alineador", async () => {
    const { buildAligner } = await import("../src/export/aligner");
    expect(await buildAligner([], [0, 0, 1], opt)).toBeNull();
  });
});

import { largestComponent } from "../src/idb/tray";
import { orientOpen } from "../src/export/aligner";

describe("piezas separadas y orientación", () => {
  const tri = (o: number): { p: number[]; i: number[] } => ({ p: [o, 0, 0, o + 1, 0, 0, o, 1, 0], i: [0, 1, 2] });
  it("largestComponent: por defecto una sola; con fracción conserva las separadas grandes", () => {
    const a = tri(0), b = tri(5);
    const pos = [...a.p, ...b.p];
    const idx = [0, 1, 2, 3, 4, 5, 3, 4, 5];
    expect(largestComponent(pos, idx).index.length / 3).toBe(2);
    expect(largestComponent(pos, [0, 1, 2, 3, 4, 5, 3, 5, 4], 0.3).index.length / 3).toBe(3);
  });
  it("orientOpen da vuelta una cúpula con las normales hacia adentro", () => {
    const pos = [1, 0, 0, 0, 1, 0, -1, 0, 0, 0, -1, 0, 0, 0, 1];
    const out = [0, 1, 4, 1, 2, 4, 2, 3, 4, 3, 0, 4]; // cúpula (sin base)
    const flipped = out.slice(); for (let t = 0; t < flipped.length; t += 3) [flipped[t + 1], flipped[t + 2]] = [flipped[t + 2], flipped[t + 1]];
    const o1 = orientOpen(pos, out), o2 = orientOpen(pos, flipped);
    expect(o1).toEqual(o2);
  });
});

import { buildAligner } from "../src/export/aligner";

/** Tubo abierto abajo (un «diente» en forma de dedal): borde gingival a la altura `zb`, tope en `zt`. */
function dedal(fdi: number, cx: number, zb: number, zt: number): { fdi: number; tooth: true; positions: number[]; index: number[] } {
  const N = 48, rings = 24, positions: number[] = [], index: number[] = [];
  for (let r = 0; r <= rings; r++) {
    const z = zb + ((zt - zb) * r) / rings;
    for (let k = 0; k < N; k++) positions.push(cx + 3 * Math.cos((2 * Math.PI * k) / N), 3 * Math.sin((2 * Math.PI * k) / N), z);
  }
  for (let r = 0; r < rings; r++)
    for (let k = 0; k < N; k++) {
      const a = r * N + k, b = r * N + ((k + 1) % N), c = (r + 1) * N + k, d = (r + 1) * N + ((k + 1) % N);
      index.push(a, c, b, b, c, d);
    }
  // tapa superior
  const top = positions.length / 3;
  positions.push(cx, 0, zt + 0.5);
  for (let k = 0; k < N; k++) index.push(rings * N + k, top, rings * N + ((k + 1) % N));
  return { fdi, tooth: true, positions, index: orientOpen(positions, index) };
}

describe("alineador: cada diente se recorta con su propio borde (regresión del BVH que reordena triángulos)", () => {
  it("dos dientes con bordes a distinta altura: la cáscara de cada uno llega hasta su borde, no al del otro", async () => {
    // varios dientes alternando bordes bajos y altos (más triángulos: el BVH reordena las caras)
    const teeth = [0, 1, 2, 3, 4].map((i) => dedal(11 + i, i * 7.5, i % 2 === 0 ? 0 : 4, 10));
    const r = await buildAligner(teeth, [0, 0, 1], { ...DEFAULT_ALIGNER, voxel: 0.3, simplify: 0 });
    expect(r).not.toBeNull();
    const P = r!.positions;
    const minAt = (cx: number): number => {
      let m = Infinity;
      for (let i = 0; i < P.length; i += 3) if (Math.abs(P[i] - cx) < 2 && P[i + 1] < -2) m = Math.min(m, P[i + 2]);
      return m;
    };
    for (let i = 0; i < 5; i++) {
      if (i % 2 === 0) expect(minAt(i * 7.5)).toBeLessThan(1.5); // borde bajo: se cubre hasta abajo
      else expect(minAt(i * 7.5)).toBeGreaterThan(3); // borde alto: no baja hasta el del vecino
    }
  });
});
