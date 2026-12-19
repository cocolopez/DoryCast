// Pruebas de la lógica del setup: ejes, movimientos, historial, etapas e IPR.
import { describe, expect, it } from "vitest";
import {
  DEFAULT_STAGE_LIMITS,
  History,
  ZERO_MOVE,
  adjacentPairs,
  applyTransform,
  cloneMoveSet,
  computeFrames,
  firstOverlapStage,
  iprPlan,
  isZeroMove,
  lerpMove,
  moveAtStage,
  moveTransform,
  stageCountFor,
  stagesFor,
  toMatrix4,
} from "../src/analysis/setup";
import type { MoveSet, ToothMove } from "../src/analysis/setup";
import type { Vec3 } from "../src/analysis/vec";
import { cross, dot, length, sub } from "../src/analysis/vec";

const mv = (o: Partial<ToothMove>): ToothMove => ({ ...ZERO_MOVE, ...o });
const near = (a: Vec3, b: Vec3, eps = 1e-6): void => a.forEach((x, i) => expect(Math.abs(x - b[i])).toBeLessThan(eps));

// Arcada inferior recta a lo largo de +x (de 46 a 36), oclusal = +z, vestibular = -y (arco centrado en y = +20).
// Los centroides se ponen sobre una herradura simple para que "afuera" tenga sentido.
function horseshoe(order: number[]): { fdi: number; centroid: Vec3 }[] {
  const n = order.length;
  return order.map((fdi, i) => {
    const th = Math.PI * (i / (n - 1));
    return { fdi, centroid: [-25 * Math.cos(th), 30 * Math.sin(th), 0] as Vec3 };
  });
}
const LOWER = [46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36];
const UP: Vec3 = [0, 0, 1];

describe("ejes de cada diente", () => {
  const frames = computeFrames(horseshoe(LOWER), UP);

  it("son ortonormales y el eje oclusal es el pedido", () => {
    for (const f of frames.values()) {
      expect(length(f.m)).toBeCloseTo(1);
      expect(length(f.b)).toBeCloseTo(1);
      expect(Math.abs(dot(f.m, f.b))).toBeLessThan(1e-9);
      expect(Math.abs(dot(f.m, f.v))).toBeLessThan(1e-9);
      near(f.v, UP);
    }
  });

  it("vestibular apunta hacia afuera del arco", () => {
    // El 41 está en la parte de adelante (y ≈ +30): hacia afuera = +y.
    expect(frames.get(41)!.b[1]).toBeGreaterThan(0.8);
    // El 46 está a un costado (x ≈ −25): hacia afuera = −x.
    expect(frames.get(46)!.b[0]).toBeLessThan(-0.8);
    expect(frames.get(36)!.b[0]).toBeGreaterThan(0.8);
  });

  it("mesial apunta hacia la línea media en ambos lados", () => {
    // 46 (derecha del paciente, x<0) → hacia el centro: la componente tangente va de atrás hacia adelante.
    const m46 = frames.get(46)!.m;
    const c46 = horseshoe(LOWER)[0].centroid, c45 = horseshoe(LOWER)[1].centroid;
    expect(dot(m46, sub(c45, c46))).toBeGreaterThan(0); // hacia el 45, que está más cerca de la línea media
    const m36 = frames.get(36)!.m;
    const c36 = horseshoe(LOWER)[11].centroid, c35 = horseshoe(LOWER)[10].centroid;
    expect(dot(m36, sub(c35, c36))).toBeGreaterThan(0);
  });
});

describe("movimientos", () => {
  const frames = computeFrames(horseshoe(LOWER), UP);
  const f = frames.get(43)!;

  it("sin movimiento no se mueve nada", () => {
    const tr = moveTransform(f, ZERO_MOVE as ToothMove);
    near(applyTransform(tr, [3, 4, 5]), [3, 4, 5]);
    const m = toMatrix4(tr);
    near(m.slice(12, 15) as Vec3, [0, 0, 0]);
  });

  it("traslaciones en los ejes del diente", () => {
    const p: Vec3 = [1, 2, 3];
    near(applyTransform(moveTransform(f, mv({ mesial: 1 })), p), [p[0] + f.m[0], p[1] + f.m[1], p[2] + f.m[2]]);
    near(applyTransform(moveTransform(f, mv({ buccal: 2 })), p), [p[0] + 2 * f.b[0], p[1] + 2 * f.b[1], p[2] + 2 * f.b[2]]);
    near(applyTransform(moveTransform(f, mv({ extrusion: -0.5 })), p), [p[0], p[1], p[2] - 0.5]);
  });

  it("el pivote no se mueve al rotar", () => {
    for (const k of ["rotation", "angulation", "torque"] as const) {
      near(applyTransform(moveTransform(f, mv({ [k]: 20 })), f.pivot), f.pivot);
    }
  });

  it("rotación: el lado mesial gira hacia vestibular", () => {
    const p = [f.pivot[0] + f.m[0] * 4, f.pivot[1] + f.m[1] * 4, f.pivot[2] + f.m[2] * 4] as Vec3;
    const q = applyTransform(moveTransform(f, mv({ rotation: 20 })), p);
    expect(dot(sub(q, p), f.b)).toBeGreaterThan(0.5);
    expect(Math.abs(dot(sub(q, p), f.v))).toBeLessThan(1e-9); // gira alrededor del eje largo
  });

  it("angulación: la corona se inclina hacia mesial", () => {
    const p = [f.pivot[0] + f.v[0] * 5, f.pivot[1] + f.v[1] * 5, f.pivot[2] + f.v[2] * 5] as Vec3;
    const q = applyTransform(moveTransform(f, mv({ angulation: 15 })), p);
    expect(dot(sub(q, p), f.m)).toBeGreaterThan(0.5);
    expect(Math.abs(dot(sub(q, p), f.b))).toBeLessThan(1e-9);
  });

  it("torque: la corona se inclina hacia vestibular", () => {
    const p = [f.pivot[0] + f.v[0] * 5, f.pivot[1] + f.v[1] * 5, f.pivot[2] + f.v[2] * 5] as Vec3;
    const q = applyTransform(moveTransform(f, mv({ torque: 15 })), p);
    expect(dot(sub(q, p), f.b)).toBeGreaterThan(0.5);
    expect(Math.abs(dot(sub(q, p), f.m))).toBeLessThan(1e-9);
  });

  it("el signo sigue siendo correcto en el otro lado de la arcada (36)", () => {
    const g = frames.get(36)!;
    const p = [g.pivot[0] + g.v[0] * 5, g.pivot[1] + g.v[1] * 5, g.pivot[2] + g.v[2] * 5] as Vec3;
    expect(dot(sub(applyTransform(moveTransform(g, mv({ torque: 15 })), p), p), g.b)).toBeGreaterThan(0.5);
    expect(dot(sub(applyTransform(moveTransform(g, mv({ angulation: 15 })), p), p), g.m)).toBeGreaterThan(0.5);
  });

  it("la rotación conserva las distancias (movimiento rígido)", () => {
    const tr = moveTransform(f, mv({ rotation: 25, angulation: 10, torque: -12, mesial: 0.7 }));
    const a: Vec3 = [1, 2, 3], b: Vec3 = [-4, 5, 0.5];
    expect(length(sub(applyTransform(tr, a), applyTransform(tr, b)))).toBeCloseTo(length(sub(a, b)), 9);
  });

  it("la matriz 4x4 coincide con applyTransform", () => {
    const tr = moveTransform(f, mv({ rotation: 25, angulation: 10, torque: -12, mesial: 0.7, buccal: -1 }));
    const m = toMatrix4(tr);
    const p: Vec3 = [3, -2, 4];
    const q: Vec3 = [
      m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
      m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
      m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14],
    ];
    near(q, applyTransform(tr, p), 1e-9);
    // la parte rotacional es ortonormal
    expect(Math.abs(dot([m[0], m[1], m[2]], cross([m[4], m[5], m[6]], [m[8], m[9], m[10]])) - 1)).toBeLessThan(1e-9);
  });
});

describe("historial", () => {
  it("deshacer y rehacer", () => {
    const h = new History<MoveSet>({}, cloneMoveSet);
    expect(h.canUndo).toBe(false);
    h.commit({ 11: mv({ mesial: 1 }) });
    h.commit({ 11: mv({ mesial: 2 }) });
    expect(h.undo()![11].mesial).toBe(1);
    expect(h.undo()).toEqual({});
    expect(h.undo()).toBeNull();
    expect(h.redo()![11].mesial).toBe(1);
    expect(h.redo()![11].mesial).toBe(2);
    expect(h.redo()).toBeNull();
  });

  it("un cambio nuevo borra lo que se podía rehacer, y no comparte referencias", () => {
    const s: MoveSet = { 11: mv({ mesial: 1 }) };
    const h = new History<MoveSet>({}, cloneMoveSet);
    h.commit(s);
    s[11].mesial = 99; // modificar el original no debe alterar el historial
    expect(h.undo()).toEqual({});
    h.commit({ 12: mv({ buccal: 1 }) });
    expect(h.canRedo).toBe(false);
  });

  it("respeta el límite", () => {
    const h = new History<number>(0, (x) => x, 3);
    for (let i = 1; i <= 10; i++) h.commit(i);
    let steps = 0;
    while (h.undo() !== null) steps++;
    expect(steps).toBe(3);
  });
});

describe("etapas", () => {
  it("cantidad de alineadores = el movimiento que más etapas pide", () => {
    expect(stagesFor(ZERO_MOVE as ToothMove)).toBe(0);
    expect(stagesFor(mv({ mesial: 1 }))).toBe(4); // 1 mm / 0,25
    expect(stagesFor(mv({ rotation: 10 }))).toBe(5); // 10° / 2°
    expect(stagesFor(mv({ mesial: 0.5, extrusion: 1 }))).toBe(5); // el de 1 mm / 0,2
    expect(stagesFor(mv({ mesial: 0.26 }))).toBe(2);
    expect(stageCountFor({ 11: mv({ mesial: 1 }), 12: mv({ rotation: 20 }) })).toBe(10);
  });

  it("avance lineal y extremos exactos", () => {
    const fin = mv({ mesial: 1, rotation: 10 });
    expect(isZeroMove(moveAtStage(fin, 0, 5))).toBe(true);
    expect(moveAtStage(fin, 5, 5)).toEqual(fin);
    expect(moveAtStage(fin, 2, 5).mesial).toBeCloseTo(0.4);
    expect(moveAtStage(fin, 2, 5).rotation).toBeCloseTo(4);
    expect(moveAtStage(fin, 9, 5)).toEqual(fin); // no pasa de la etapa final
    expect(lerpMove(mv({}), fin, 0.5).mesial).toBe(0.5);
  });

  it("los límites por defecto son los documentados", () => {
    expect(DEFAULT_STAGE_LIMITS.mesial).toBe(0.25);
    expect(DEFAULT_STAGE_LIMITS.rotation).toBe(2);
  });
});

describe("vecinos e IPR", () => {
  it("pares vecinos: no se saltan dientes ausentes", () => {
    const full = [16, 15, 14, 13];
    expect(adjacentPairs(full, [16, 15, 14, 13])).toEqual([[16, 15], [15, 14], [14, 13]]);
    expect(adjacentPairs(full, [16, 15, 13])).toEqual([[16, 15]]); // falta el 14
  });

  it("el cruce de la línea media cuenta como vecinos (11–21)", () => {
    expect(adjacentPairs([12, 11, 21, 22], [12, 11, 21, 22])).toContainEqual([11, 21]);
  });

  it("plan de IPR: ignora lo mínimo, reparte en dos caras y avisa si excede", () => {
    const plan = iprPlan([
      { a: 13, b: 12, overlap: 0.02, firstStage: -1 },
      { a: 12, b: 11, overlap: 0.3, firstStage: 4 },
      { a: 11, b: 21, overlap: 0.9, firstStage: 2 },
    ]);
    expect(plan.length).toBe(2);
    const c = plan[0];
    expect(c.total).toBeCloseTo(0.3);
    expect(c.perSurface).toBeCloseTo(0.15);
    expect(c.exceeds).toBe(false);
    expect(c.neededBy).toBe(4);
    expect(plan[1].total).toBeCloseTo(0.5); // tope
    expect(plan[1].exceeds).toBe(true);
  });

  it("primera etapa con solapamiento (bisección)", () => {
    const ov = (s: number): number => s * 0.05; // crece 0,05 mm por etapa
    expect(firstOverlapStage(ov, 10)).toBe(2); // 0,10 > 0,05
    expect(firstOverlapStage(() => 0, 10)).toBe(-1);
    expect(firstOverlapStage(() => 1, 10)).toBe(0);
    expect(firstOverlapStage(ov, 0)).toBe(-1);
  });
});
