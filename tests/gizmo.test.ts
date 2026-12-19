import { describe, expect, it } from "vitest";
import { Ray, Vector3 } from "three";
import { angleOnPlane, axisParamFromRay, wrapAngle } from "../src/setup/gizmo";
import { measureTeeth } from "../src/analysis/toothMetrics";
import { LOWER_ORDER } from "../src/analysis/bolton";
import { SetupSession } from "../src/setup/session";
import { moveTransform, ZERO_MOVE, applyTransform } from "../src/analysis/setup";
import type { ToothMove } from "../src/analysis/setup";
import { makeArch } from "./helpers/syntheticArch";

describe("cuentas del gizmo", () => {
  it("posición sobre un eje a partir del rayo", () => {
    const axis = new Vector3(1, 0, 0);
    const p0 = new Vector3(2, 3, 4);
    // rayo que cruza el eje en x = 2 + 1,5
    const ray = new Ray(new Vector3(3.5, 3, 40), new Vector3(0, 0, -1));
    expect(axisParamFromRay(p0, axis, ray)).toBeCloseTo(1.5, 6);
    // rayo inclinado
    const d = new Vector3(0, 1, -1).normalize();
    const ray2 = new Ray(new Vector3(-1, 3, 4).addScaledVector(d, -20), d);
    expect(axisParamFromRay(p0, axis, ray2)).toBeCloseTo(-3, 6);
    // paralelo: sin respuesta
    expect(axisParamFromRay(p0, axis, new Ray(new Vector3(0, 9, 0), new Vector3(1, 0, 0)))).toBeNull();
  });

  it("ángulo alrededor de un eje", () => {
    const axis = new Vector3(0, 0, 1), ref = new Vector3(1, 0, 0), c = new Vector3(1, 1, 1);
    const at = (deg: number): Ray => {
      const t = (deg * Math.PI) / 180;
      return new Ray(new Vector3(1 + 5 * Math.cos(t), 1 + 5 * Math.sin(t), 40), new Vector3(0, 0, -1));
    };
    expect((angleOnPlane(c, axis, ref, at(0))! * 180) / Math.PI).toBeCloseTo(0, 6);
    expect((angleOnPlane(c, axis, ref, at(35))! * 180) / Math.PI).toBeCloseTo(35, 6);
    expect((angleOnPlane(c, axis, ref, at(-120))! * 180) / Math.PI).toBeCloseTo(-120, 6);
    expect(angleOnPlane(c, axis, ref, new Ray(new Vector3(0, 0, 5), new Vector3(1, 0, 0)))).toBeNull();
  });

  it("wrapAngle", () => {
    expect(wrapAngle(3 * Math.PI)).toBeCloseTo(Math.PI);
    expect(wrapAngle(-3.5 * Math.PI)).toBeCloseTo(0.5 * Math.PI);
    expect(wrapAngle(0.2)).toBeCloseTo(0.2);
  });
});

describe("gizmo sobre un diente", () => {
  const teeth = [46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36];
  const widths = [10.5, 9.5, 7.2, 7, 5.8, 5.4, 5.4, 5.8, 7, 7.2, 9.5, 10.5];
  const arch = makeArch({ widths, teeth, curved: true, step: 0.4 });
  const up: [number, number, number] = [0, 0, 1];
  const metrics = measureTeeth(arch.positions, arch.truth, LOWER_ORDER, up, 0.4);
  const mk = (): SetupSession => new SetupSession({ arch: "lower", positions: arch.positions, index: arch.index, labels: arch.truth, normals: null, metrics, order: LOWER_ORDER, occlusal: up });

  it("arrastrar la flecha mesial 2 mm mueve el diente 2 mm", () => {
    const s = mk();
    s.select(43);
    s.showGizmo(true);
    const g = s.gizmo;
    expect(g.visible).toBe(true);
    const f = s.frameOf(43)!;
    const axis = new Vector3(...f.m);
    const pos = g.group.position.clone();
    const perp = new Vector3(0, 0, 1).sub(axis.clone().multiplyScalar(axis.z)).normalize();
    const rayAt = (t: number): Ray => new Ray(pos.clone().addScaledVector(axis, t).addScaledVector(perp, -30), perp.clone());
    expect(g.begin({ key: "mesial", kind: "move", axis, sign: 1 }, rayAt(0), 0)).toBe(true);
    const r = g.update(rayAt(2))!;
    expect(r.key).toBe("mesial");
    expect(r.value).toBeCloseTo(2, 5);
    s.setMove(43, "mesial", r.value);
    // el gizmo siguió al diente
    const moved = pos.clone().addScaledVector(axis, 2);
    expect(g.group.position.distanceTo(moved)).toBeLessThan(1e-6);
    g.end();
  });

  it("arrastrar un aro da el valor del parámetro con el signo correcto", () => {
    const s = mk();
    s.select(43);
    s.showGizmo(true);
    const f = s.frameOf(43)!;
    for (const [key, axisV] of [["rotation", f.v], ["torque", f.m], ["angulation", f.b]] as const) {
      const g = s.gizmo;
      const axis = new Vector3(...axisV);
      const center = g.group.position.clone();
      const ref = Math.abs(axis.x) < 0.9 ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0);
      ref.sub(axis.clone().multiplyScalar(ref.dot(axis))).normalize();
      const e2 = axis.clone().cross(ref);
      const rayAt = (deg: number): Ray => {
        const t = (deg * Math.PI) / 180;
        const p = center.clone().addScaledVector(ref, 5 * Math.cos(t)).addScaledVector(e2, 5 * Math.sin(t));
        return new Ray(p.addScaledVector(axis, -30), axis.clone());
      };
      const handle = (g as unknown as { handles: { info: { key: string; axis: Vector3; sign: number; kind: "rotate" } }[] }).handles.find((h) => h.info.key === key)!.info as never;
      expect(g.begin(handle, rayAt(0), 0)).toBe(true);
      const r = g.update(rayAt(30))!;
      g.end();
      // Aplicar ese valor como movimiento debe girar 30° (en valor absoluto) alrededor del eje del aro.
      const tr = moveTransform(f, { ...(ZERO_MOVE as ToothMove), [key]: r.value });
      const p = new Vector3(...f.pivot).addScaledVector(ref, 5);
      const q = new Vector3(...applyTransform(tr, [p.x, p.y, p.z]));
      const c = new Vector3(...f.pivot);
      const before = p.clone().sub(c), after = q.clone().sub(c);
      const ang = Math.atan2(after.dot(e2), after.dot(ref)) - Math.atan2(before.dot(e2), before.dot(ref));
      expect((wrapAngle(ang) * 180) / Math.PI).toBeCloseTo(30, 4);
    }
  });
});
