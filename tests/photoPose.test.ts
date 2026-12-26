import { describe, expect, it } from "vitest";
import { project, solveCameraPose } from "../src/analysis/photoPose";
import { Vec3 } from "../src/analysis/vec";

const pts: Vec3[] = [[-4, 0, 0], [4, 0, 0], [-18, 8, -1], [18, 8, -1], [-26, 20, -3], [26, 20, -3]];
const W = 1000, H = 700, FOV = 35;
const cam = (az: number, el: number, d: number, c: Vec3): number[] => [c[0] - Math.cos(el) * Math.cos(az) * d, c[1] - Math.cos(el) * Math.sin(az) * d, c[2] - Math.sin(el) * d, az, el];

describe("pose de la cámara desde una foto", () => {
  const truth = cam(Math.PI / 2 + 0.2, 0.15, 150, [0, 8, 0]);
  const screen = pts.map((p) => project(truth, p, W, H, FOV)!) as [number, number][];
  it("recupera la cámara con arranque cercano", () => {
    const start = cam(Math.PI / 2, 0.1, 120, [0, 8, 0]);
    const r = solveCameraPose({ world: pts, screen, width: W, height: H, fov: FOV, position: [start[0], start[1], start[2]], target: [0, 8, 0] })!;
    expect(r.errorPx).toBeLessThan(0.5);
    expect(Math.hypot(r.position[0] - truth[0], r.position[1] - truth[1], r.position[2] - truth[2])).toBeLessThan(2);
  });
  it("tolera ruido de ~3 px de marcado", () => {
    const noisy = screen.map(([x, y], i) => [x + Math.sin(i * 7) * 3, y + Math.cos(i * 5) * 3] as [number, number]);
    const start = cam(Math.PI / 2, 0, 100, [0, 8, 0]);
    const r = solveCameraPose({ world: pts, screen: noisy, width: W, height: H, fov: FOV, position: [start[0], start[1], start[2]], target: [0, 8, 0] })!;
    expect(r.errorPx).toBeLessThan(6);
  });
  it("pide al menos 3 pares", () => {
    expect(solveCameraPose({ world: pts.slice(0, 2), screen: screen.slice(0, 2), width: W, height: H, fov: FOV, position: [0, -100, 0], target: [0, 0, 0] })).toBeNull();
  });
  it("estima el balanceo de la foto", () => {
    const rolled = [...truth, 8];
    const sc = pts.map((q) => project(rolled, q, W, H, FOV)!) as [number, number][];
    const start = cam(Math.PI / 2, 0.1, 120, [0, 8, 0]);
    const r = solveCameraPose({ world: pts, screen: sc, width: W, height: H, fov: FOV, position: [start[0], start[1], start[2]], target: [0, 8, 0], fitRoll: true })!;
    expect(r.rollDeg).toBeGreaterThan(6.5);
    expect(r.rollDeg).toBeLessThan(9.5);
    expect(r.errorPx).toBeLessThan(1);
  });
  it("estima el campo de visión con 6 puntos si el del visor está equivocado", () => {
    const sc = pts.map((q) => project([...truth, 0, 50], q, W, H, FOV)!) as [number, number][];
    const start = cam(Math.PI / 2, 0.1, 120, [0, 8, 0]);
    const base = solveCameraPose({ world: pts, screen: sc, width: W, height: H, fov: FOV, position: [start[0], start[1], start[2]], target: [0, 8, 0] })!;
    const r = solveCameraPose({ world: pts, screen: sc, width: W, height: H, fov: FOV, position: [start[0], start[1], start[2]], target: [0, 8, 0], fitFov: true })!;
    expect(r.errorPx).toBeLessThanOrEqual(base.errorPx);
    expect(r.errorPx).toBeLessThan(1);
    expect(r.fov).toBeGreaterThan(42);
  });
  it("señala el punto que peor coincide", () => {
    const bad = screen.map((q, i) => (i === 3 ? ([q[0] + 90, q[1] - 60] as [number, number]) : q));
    const start = cam(Math.PI / 2, 0.1, 120, [0, 8, 0]);
    const r = solveCameraPose({ world: pts, screen: bad, width: W, height: H, fov: FOV, position: [start[0], start[1], start[2]], target: [0, 8, 0] })!;
    expect(r.worst.index).toBe(3);
  });
});
