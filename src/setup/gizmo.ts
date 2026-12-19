// Gizmo 3D para mover un diente arrastrando: tres flechas (traslaciones) y tres aros (giros) sobre
// los ejes propios del diente. Cada manija se corresponde con uno de los 6 movimientos del setup.
//
//   flecha azul   mesial / distal            aro verde      rotación (alrededor del eje oclusal)
//   flecha amarilla vestibular / lingual     aro azul       torque (alrededor del eje mesial)
//   flecha verde  extrusión / intrusión      aro amarillo   angulación (alrededor del eje vestibular)
//
// Las cuentas del arrastre están en funciones puras (`axisParamFromRay`, `angleOnPlane`) para probarlas.
// El gizmo vive en el mismo espacio que el grupo del setup (coordenadas del archivo).

import { CylinderGeometry, ConeGeometry, Group, Matrix4, Mesh, MeshBasicMaterial, Object3D, Raycaster, TorusGeometry, Vector3 } from "three";
import type { Camera, Ray } from "three";
import type { MoveKey, ToothFrame } from "../analysis/setup";
import { rotationSigns } from "../analysis/setup";

export interface GizmoHandle {
  key: MoveKey;
  kind: "move" | "rotate";
  /** Eje unitario (coordenadas del setup). */
  axis: Vector3;
  /** +1/−1: relación entre el giro alrededor del eje y el valor del parámetro. */
  sign: number;
}

const COLORS = { m: "#0561FD", b: "#FEC605", v: "#1FA67A" };

/** Posición (mm) sobre la recta `p0 + t·axis` del punto más cercano al rayo. null si el rayo es casi paralelo. */
export function axisParamFromRay(p0: Vector3, axis: Vector3, ray: Ray): number | null {
  const a = axis, d = ray.direction, w = p0.clone().sub(ray.origin);
  const b = a.dot(d);
  const den = 1 - b * b;
  if (den < 1e-4) return null;
  return (b * d.dot(w) - a.dot(w)) / den;
}

/** Ángulo (rad) del punto donde el rayo cruza el plano (centro, normal = eje), medido desde `ref`. null si es casi paralelo. */
export function angleOnPlane(center: Vector3, axis: Vector3, ref: Vector3, ray: Ray): number | null {
  const dn = ray.direction.dot(axis);
  if (Math.abs(dn) < 1e-3) return null;
  const u = center.clone().sub(ray.origin).dot(axis) / dn;
  const p = ray.origin.clone().addScaledVector(ray.direction, u).sub(center);
  const e2 = axis.clone().cross(ref);
  return Math.atan2(p.dot(e2), p.dot(ref));
}

/** Diferencia de ángulos llevada a (−π, π]. */
export function wrapAngle(a: number): number {
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a <= -Math.PI) a += 2 * Math.PI;
  return a;
}

function perpendicular(axis: Vector3): Vector3 {
  const t = Math.abs(axis.x) < 0.9 ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0);
  return t.sub(axis.clone().multiplyScalar(t.dot(axis))).normalize();
}

interface Drag {
  handle: GizmoHandle;
  center: Vector3;
  start: number;
  startValue: number;
  ref: Vector3;
}

export class Gizmo {
  readonly group = new Group();
  private readonly handles: { mesh: Object3D; info: GizmoHandle }[] = [];
  private drag: Drag | null = null;
  private readonly size = 1; // la escala real se aplica en `scaleFor`

  constructor() {
    this.group.visible = false;
    this.group.renderOrder = 999;
  }

  /** Arma las manijas para los ejes de un diente. */
  setFrame(frame: ToothFrame): void {
    for (const h of this.handles) {
      this.group.remove(h.mesh);
      (h.mesh as Mesh).geometry.dispose();
    }
    this.handles.length = 0;
    const m = new Vector3(...frame.m), b = new Vector3(...frame.b), v = new Vector3(...frame.v);
    const sg = rotationSigns(frame);
    this.addArrow(m, COLORS.m, { key: "mesial", kind: "move", axis: m, sign: 1 });
    this.addArrow(b, COLORS.b, { key: "buccal", kind: "move", axis: b, sign: 1 });
    this.addArrow(v, COLORS.v, { key: "extrusion", kind: "move", axis: v, sign: 1 });
    this.addRing(v, COLORS.v, { key: "rotation", kind: "rotate", axis: v, sign: sg.rotation });
    this.addRing(m, COLORS.m, { key: "torque", kind: "rotate", axis: m, sign: sg.torque });
    this.addRing(b, COLORS.b, { key: "angulation", kind: "rotate", axis: b, sign: sg.angulation });
  }

  private mat(color: string): MeshBasicMaterial {
    return new MeshBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.92 });
  }

  private addArrow(axis: Vector3, color: string, info: GizmoHandle): void {
    const g = new Group();
    const shaft = new Mesh(new CylinderGeometry(0.06, 0.06, 0.62, 10), this.mat(color));
    shaft.position.y = 0.31;
    const cone = new Mesh(new ConeGeometry(0.16, 0.34, 14), this.mat(color));
    cone.position.y = 0.79;
    // zona de agarre más gruesa (invisible)
    const grab = new Mesh(new CylinderGeometry(0.17, 0.17, 0.96, 8), new MeshBasicMaterial({ visible: false }));
    grab.position.y = 0.48;
    g.add(shaft, cone, grab);
    g.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), axis);
    g.renderOrder = 999;
    g.traverse((o) => (o.renderOrder = 999));
    this.group.add(g);
    this.handles.push({ mesh: g, info });
  }

  private addRing(axis: Vector3, color: string, info: GizmoHandle): void {
    const g = new Group();
    g.add(new Mesh(new TorusGeometry(0.62, 0.025, 8, 56), this.mat(color)));
    g.add(new Mesh(new TorusGeometry(0.62, 0.09, 6, 40), new MeshBasicMaterial({ visible: false }))); // zona de agarre
    g.quaternion.setFromUnitVectors(new Vector3(0, 0, 1), axis);
    g.traverse((o) => (o.renderOrder = 998));
    this.group.add(g);
    this.handles.push({ mesh: g, info });
  }

  setVisible(on: boolean): void {
    this.group.visible = on;
  }
  get visible(): boolean {
    return this.group.visible;
  }
  get dragging(): boolean {
    return this.drag !== null;
  }

  setPosition(p: Vector3): void {
    this.group.position.copy(p);
  }

  /** Mantiene un tamaño parecido en pantalla (en mm del modelo) según qué tan lejos está la cámara. */
  updateScale(camera: Camera, worldPos?: Vector3): void {
    const wp = worldPos ?? this.group.getWorldPosition(new Vector3());
    const dist = camera.position.distanceTo(wp);
    const s = Math.min(14, Math.max(6, dist * 0.09)) * this.size;
    this.group.scale.setScalar(s);
  }

  /** Manija bajo el rayo (rayo en el mismo espacio que el mundo; el grupo debe tener su matriz al día). */
  pick(ray: Raycaster): GizmoHandle | null {
    if (!this.group.visible) return null;
    this.group.updateWorldMatrix(true, true);
    const meshes: Object3D[] = [];
    for (const h of this.handles) h.mesh.traverse((o) => o instanceof Mesh && meshes.push(o));
    const hit = ray.intersectObjects(meshes, false)[0];
    if (!hit) return null;
    return this.handles.find((h) => {
      let o: Object3D | null = hit.object;
      while (o) {
        if (o === h.mesh) return true;
        o = o.parent;
      }
      return false;
    })?.info ?? null;
  }

  /** Rayo del mundo → espacio local del grupo del setup (el padre del gizmo). */
  private toLocal(ray: Ray): Ray {
    const parent = this.group.parent;
    if (!parent) return ray.clone();
    parent.updateWorldMatrix(true, false);
    return ray.clone().applyMatrix4(new Matrix4().copy(parent.matrixWorld).invert());
  }

  /** Empieza un arrastre. `value` = valor actual del parámetro del movimiento. */
  begin(handle: GizmoHandle, ray: Ray, value: number): boolean {
    const r = this.toLocal(ray);
    const center = this.group.position.clone();
    if (handle.kind === "move") {
      const t = axisParamFromRay(center, handle.axis, r);
      if (t === null) return false;
      this.drag = { handle, center, start: t, startValue: value, ref: new Vector3() };
    } else {
      const ref = perpendicular(handle.axis);
      const a = angleOnPlane(center, handle.axis, ref, r);
      if (a === null) return false;
      this.drag = { handle, center, start: a, startValue: value, ref };
    }
    return true;
  }

  /** Nuevo valor del parámetro (mm o °) para la posición actual del rayo; null si no se puede calcular. */
  update(ray: Ray): { key: MoveKey; value: number } | null {
    const d = this.drag;
    if (!d) return null;
    const r = this.toLocal(ray);
    if (d.handle.kind === "move") {
      const t = axisParamFromRay(d.center, d.handle.axis, r);
      return t === null ? null : { key: d.handle.key, value: d.startValue + (t - d.start) };
    }
    const a = angleOnPlane(d.center, d.handle.axis, d.ref, r);
    if (a === null) return null;
    const deg = (wrapAngle(a - d.start) * 180) / Math.PI;
    return { key: d.handle.key, value: d.startValue + deg / d.handle.sign };
  }

  end(): void {
    this.drag = null;
  }

  dispose(): void {
    this.group.removeFromParent();
    for (const h of this.handles) h.mesh.traverse((o) => o instanceof Mesh && o.geometry.dispose());
  }
}

