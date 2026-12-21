import { describe, expect, it } from "vitest";
import { LOWER_ORDER } from "../src/analysis/bolton";
import { measureTeeth } from "../src/analysis/toothMetrics";
import { makeIdbArch } from "../src/idb/placement";
import { IdbSession } from "../src/idb/session";
import { buildTray, DEFAULT_TRAY, handleTooth, traySegments } from "../src/idb/tray";
import { openEdges, signedVolume } from "../src/export/geometry";
import { makeArch } from "./helpers/syntheticArch";

const teeth = [46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36];
const widths = [10.5, 9.5, 7.2, 7, 5.8, 5.4, 5.4, 5.8, 7, 7.2, 9.5, 10.5];
const raw = makeArch({ widths, teeth, curved: true, step: 0.3 });
const up: [number, number, number] = [0, 0, 1];
const metrics = measureTeeth(raw.positions, raw.truth, LOWER_ORDER, up, 0.3);
const arch = makeIdbArch({ positions: raw.positions, index: raw.index, labels: raw.truth, metrics, order: LOWER_ORDER, occlusal: up });
const session = new IdbSession("lower", arch);
const brs = session.worldMeshes();

describe("guía de transferencia", () => {
  it("genera una malla con volumen positivo, casi cerrada, de tamaño razonable", async () => {
    const r = await buildTray(arch, brs, { ...DEFAULT_TRAY, voxel: 0.4 });
    expect(r).not.toBeNull();
    const s = r!.stats;
    expect(s.triangles).toBeGreaterThan(2000);
    expect(s.volume).toBeGreaterThan(100);
    expect(signedVolume(r!.positions, r!.index)).toBeGreaterThan(0);
    // cerrada: tolerancia mínima por casos ambiguos del algoritmo
    expect(s.openEdges).toBeLessThanOrEqual(s.triangles * 0.002);
    expect(s.size[0]).toBeGreaterThan(30);
  }, 60000);

  it("no invade los dientes: todo vértice está a ≥ holgura − tolerancia de la corona, salvo en los bolsillos de brackets", async () => {
    const opt = { ...DEFAULT_TRAY, voxel: 0.4 };
    const r = (await buildTray(arch, brs, opt))!;
    let nearTeeth = 0, total = 0;
    const g = (await import("three")).BufferGeometry;
    void g;
    const P = arch.positions;
    for (let i = 0; i < r.positions.length; i += 3 * 7) {
      total++;
      let best = Infinity;
      // distancia a vértices del arco (aprox. por exceso, vértices cada ~0.3 mm)
      const x = r.positions[i], y = r.positions[i + 1], z = r.positions[i + 2];
      for (let j = 0; j < P.length; j += 3) {
        const d = Math.hypot(P[j] - x, P[j + 1] - y, P[j + 2] - z);
        if (d < best) best = d;
      }
      if (best < opt.clearance - 0.25) nearTeeth++;
    }
    expect(nearTeeth / total).toBeLessThan(0.02);
  }, 120000);

  it("deja libre el bolsillo de cada bracket y cubre su cara externa", async () => {
    const r = (await buildTray(arch, brs, { ...DEFAULT_TRAY, voxel: 0.4 }))!;
    // ningún vértice de la guía dentro del bracket (cerca de su centro)
    for (const w of brs) {
      const p = w.mesh.positions;
      let cx = 0, cy = 0, cz = 0;
      for (let i = 0; i < p.length; i += 3) { cx += p[i]; cy += p[i + 1]; cz += p[i + 2]; }
      const n = p.length / 3; cx /= n; cy /= n; cz /= n;
      let min = Infinity;
      for (let i = 0; i < r.positions.length; i += 3) min = Math.min(min, Math.hypot(r.positions[i] - cx, r.positions[i + 1] - cy, r.positions[i + 2] - cz));
      expect(min).toBeGreaterThan(0.3); // el centro del bracket queda dentro del bolsillo (el bracket es fino: ~0.5 mm a la pared)
      expect(min).toBeLessThan(3.5); // y la guía lo rodea
    }
  }, 120000);

  it("la guía es una sola pieza (sin islas flotantes)", async () => {
    const r = (await buildTray(arch, brs, { ...DEFAULT_TRAY, voxel: 0.4 }))!;
    const parent = new Map<number, number>();
    const find = (a: number): number => { while ((parent.get(a) ?? a) !== a) a = parent.get(a)!; return a; };
    for (let t = 0; t < r.index.length; t += 3) for (let k = 1; k < 3; k++) { const a = find(r.index[t]), b = find(r.index[t + k]); if (a !== b) parent.set(b, a); }
    const roots = new Set<number>();
    for (const v of r.index) roots.add(find(v));
    expect(roots.size).toBe(1);
  }, 60000);

  it("en tres segmentos da piezas independientes, cada una cerrada", async () => {
    expect(traySegments([46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36])).toEqual([[43, 42, 41, 31, 32, 33], [46, 45, 44], [34, 35, 36]]);
    const r = (await buildTray(arch, brs, { ...DEFAULT_TRAY, voxel: 0.4, segments: "tres" }))!;
    expect(r.stats.pieces).toBe(3);
    expect(signedVolume(r.positions, r.index)).toBeGreaterThan(0);
    expect(r.stats.openEdges).toBeLessThanOrEqual(r.stats.triangles * 0.002);
  }, 120000);

  it("cobertura completa agrega material; sin brackets igual funciona", async () => {
    const a = (await buildTray(arch, [], { ...DEFAULT_TRAY, voxel: 0.5 }))!;
    const b = (await buildTray(arch, [], { ...DEFAULT_TRAY, voxel: 0.5, coverage: "completa" }))!;
    expect(b.stats.volume).toBeGreaterThan(a.stats.volume);
    expect(openEdges(a.index, a.positions.length / 3)).toBeLessThanOrEqual(a.stats.triangles * 0.002);
  }, 120000);

  it("elige el diente del asa: incisivo central si hay anteriores, si no el del medio", () => {
    expect(handleTooth([46, 45, 44, 43, 42, 41, 31, 32])).toBe(31);
    expect(handleTooth([36, 35, 34])).toBe(35);
    expect(handleTooth([])).toBeNull();
  });

  it("asa y ventanas: el asa suma volumen y alcance sin romper la malla; las ventanas quitan material sobre los brackets", async () => {
    const base = (await buildTray(arch, brs, { ...DEFAULT_TRAY, voxel: 0.4 }))!;
    const con = (await buildTray(arch, brs, { ...DEFAULT_TRAY, voxel: 0.4, handles: true }))!;
    expect(con.stats.volume).toBeGreaterThan(base.stats.volume + 60); // ~π·2.2²·10 ≈ 150 mm³ de asa
    expect(con.stats.size[2]).toBeGreaterThan(base.stats.size[2] + 5); // el asa sube sobre el borde incisal
    expect(con.stats.openEdges).toBeLessThanOrEqual(con.stats.triangles * 0.002);
    expect(signedVolume(con.positions, con.index)).toBeGreaterThan(0);
    const grueso = (await buildTray(arch, brs, { ...DEFAULT_TRAY, voxel: 0.4, handles: true, handleRadius: 3.5, handleLength: 14 }))!;
    expect(grueso.stats.volume).toBeGreaterThan(con.stats.volume + 100); // más grueso y más largo
    const vent = (await buildTray(arch, brs, { ...DEFAULT_TRAY, voxel: 0.4, windows: true }))!;
    expect(vent.stats.volume).toBeLessThan(base.stats.volume - 5);
    const ancha = (await buildTray(arch, brs, { ...DEFAULT_TRAY, voxel: 0.4, windows: true, windowRadius: 2.2 }))!;
    expect(ancha.stats.volume).toBeLessThan(vent.stats.volume - 5); // ventanas más grandes quitan más
    expect(vent.stats.openEdges).toBeLessThanOrEqual(vent.stats.triangles * 0.002);
    // el asa sale hacia afuera del bolsillo del diente: queda más lejos del centro de la arcada que la guía base en algún punto
    const far = (r: typeof base): number => { let m = 0; for (let i = 0; i < r.positions.length; i += 3) m = Math.max(m, Math.hypot(r.positions[i + 1], r.positions[i + 2])); return m; };
    expect(far(con)).toBeGreaterThanOrEqual(far(base) - 0.01);
  }, 180000);
});
