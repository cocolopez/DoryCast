// Articulador virtual simplificado ("de valores promedio").
//
// La arcada inferior se mueve como un cuerpo rígido guiado por los dos cóndilos:
//  - Apertura: giro alrededor del eje de bisagra (recta que une los cóndilos). Es la bisagra pura, válida
//    para los primeros ~15–20° (≈ 20 mm de apertura incisal); más allá el cóndilo también se traslada.
//  - Protrusión: los dos cóndilos avanzan y bajan siguiendo la inclinación condílea sagital.
//  - Lateralidad: el cóndilo de balance avanza, baja y va hacia adentro (ángulo de Bennett); el de trabajo
//    gira en su lugar con un pequeño desplazamiento lateral (movimiento lateral inmediato).
//
// Posición de los cóndilos: triángulo de Bonwill (equilátero, 100 mm de lado por defecto) cuyo plano
// forma el ángulo de Balkwill (22°) con el plano oclusal. Todos los valores se pueden editar.
//
// Sistema de referencia del caso (coordenadas del modelo): `up` hacia el maxilar superior,
// `anterior` hacia los incisivos y `right` = anterior × up (derecha del paciente).

import { Matrix4, Vector3 } from "three";
import { Vec3, add, cross, dot, normalize, scale, sub } from "./vec";

export interface ArticulatorSettings {
  /** Distancia entre cóndilos (mm). */
  intercondylar: number;
  /** Lado del triángulo de Bonwill: punto incisal–cóndilo (mm). */
  bonwill: number;
  /** Ángulo del plano de Bonwill con el plano oclusal (°). */
  balkwill: number;
  /** Inclinación de la guía condílea sagital (°). */
  sagittal: number;
  /** Ángulo de Bennett (°). */
  bennett: number;
  /** Movimiento lateral inmediato del cóndilo de trabajo (mm). */
  sideShift: number;
}

export const DEFAULT_ARTICULATOR: ArticulatorSettings = {
  intercondylar: 100,
  bonwill: 100,
  balkwill: 22,
  sagittal: 35,
  bennett: 15,
  sideShift: 0.5,
};

export interface ArchFrame {
  up: Vec3;
  anterior: Vec3;
  right: Vec3;
  /** Punto incisal medio de la arcada inferior (aprox.). */
  incisal: Vec3;
}

export interface Movement {
  /** Apertura en grados (0 = posición de los modelos). */
  opening: number;
  /** Protrusión en mm (cóndilos hacia adelante). */
  protrusion: number;
  /** Lateralidad en mm de trayectoria del cóndilo de balance; positivo = mandíbula hacia la derecha del paciente. */
  lateral: number;
}

/** Apertura (°) hasta la que la mandíbula gira solo en la bisagra; más allá los cóndilos también se trasladan. */
export const HINGE_LIMIT = 12;
/** Traslado condíleo (mm) por cada grado de apertura por encima de HINGE_LIMIT (aproximación). */
export const TRANSLATION_PER_DEG = 0.5;

export const NO_MOVEMENT: Movement = { opening: 0, protrusion: 0, lateral: 0 };

const rad = (d: number): number => (d * Math.PI) / 180;

/** Cóndilos derecho e izquierdo del paciente en la posición inicial. */
export function condyles(f: ArchFrame, s: ArticulatorSettings): { right: Vec3; left: Vec3 } {
  const half = s.intercondylar / 2;
  const leg = Math.sqrt(Math.max(0, s.bonwill * s.bonwill - half * half));
  const back = leg * Math.cos(rad(s.balkwill));
  const rise = leg * Math.sin(rad(s.balkwill));
  const mid = add(sub(f.incisal, scale(f.anterior, back)), scale(f.up, rise));
  return { right: add(mid, scale(f.right, half)), left: sub(mid, scale(f.right, half)) };
}

/**
 * Transformación (coordenadas del modelo) que lleva la arcada inferior de su posición original a la
 * posición pedida. Con el movimiento nulo es la identidad.
 */
export function mandiblePose(f: ArchFrame, s: ArticulatorSettings, m: Movement): Matrix4 {
  const c = condyles(f, s);
  const mid = scale(add(c.right, c.left), 0.5);
  const sag = Math.tan(rad(s.sagittal));
  const ben = Math.tan(rad(s.bennett));

  // Avance y descenso (mm) de cada cóndilo, más el desplazamiento lateral.
  let fwdR = m.protrusion, fwdL = m.protrusion;
  let downR = m.protrusion * sag, downL = m.protrusion * sag;
  let latR = 0, latL = 0; // positivo = hacia la derecha del paciente
  // Apertura grande: además de girar, los cóndilos avanzan y bajan por su guía.
  const slide = Math.max(0, m.opening - HINGE_LIMIT) * TRANSLATION_PER_DEG;
  fwdR += slide; fwdL += slide; downR += slide * sag; downL += slide * sag;
  const f0 = Math.abs(m.lateral);
  if (f0 > 0) {
    const ramp = Math.min(1, f0 / 2);
    if (m.lateral > 0) {
      // mandíbula a la derecha: trabaja el cóndilo derecho, balancea el izquierdo
      fwdL += f0; downL += f0 * sag; latL += f0 * ben; // el balanceo va hacia adentro (derecha)
      latR += s.sideShift * ramp;
    } else {
      fwdR += f0; downR += f0 * sag; latR -= f0 * ben;
      latL -= s.sideShift * ramp;
    }
  }
  const icd = Math.max(1, s.intercondylar);
  const yaw = -Math.atan2(fwdL - fwdR, icd); // + gira hacia la izquierda del paciente
  const roll = -Math.atan2(downL - downR, icd); // + sube el lado izquierdo
  const disp = add(
    add(scale(f.anterior, (fwdR + fwdL) / 2), scale(f.up, -(downR + downL) / 2)),
    scale(f.right, (latR + latL) / 2),
  );

  const V = (v: Vec3): Vector3 => new Vector3(v[0], v[1], v[2]);
  const rot = (axis: Vec3, ang: number): Matrix4 => new Matrix4().makeRotationAxis(V(normalize(axis)), ang);
  // Orden: bisagra, luego balanceo lateral (roll) y giro (yaw) sobre el punto medio, luego traslación.
  const R = rot(f.up, yaw).multiply(rot(f.anterior, roll)).multiply(rot(f.right, -rad(m.opening)));
  const T = new Matrix4()
    .makeTranslation(mid[0] + disp[0], mid[1] + disp[1], mid[2] + disp[2])
    .multiply(R)
    .multiply(new Matrix4().makeTranslation(-mid[0], -mid[1], -mid[2]));
  return T;
}

/** Apertura incisal en mm para un ángulo de apertura (distancia recorrida por el punto incisal, con la traslación condílea). */
export function incisalOpening(f: ArchFrame, s: ArticulatorSettings, openingDeg: number): number {
  const m = mandiblePose(f, s, { opening: openingDeg, protrusion: 0, lateral: 0 });
  return new Vector3(...f.incisal).applyMatrix4(m).distanceTo(new Vector3(...f.incisal));
}

/**
 * Estima el sistema de referencia a partir de los vértices de una arcada.
 *  - el eje antero-posterior es el eje principal (en el plano oclusal) con la distribución más asimétrica:
 *    una herradura tiene mucha masa adelante (arco de incisivos) y una cola hacia atrás (las ramas);
 *  - el punto incisal es el punto más anterior, en el centro lateral, a la altura oclusal.
 * `up` apunta hacia el maxilar superior. `flip` invierte adelante/atrás si la estimación fallara.
 */
export function estimateFrame(positions: ArrayLike<number>, up: Vec3, flip = false): ArchFrame {
  const u = normalize(up);
  // base ortonormal del plano oclusal
  const seed: Vec3 = Math.abs(u[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const e1 = normalize(sub(seed, scale(u, dot(seed, u))));
  const e2 = cross(u, e1);
  const n = positions.length / 3;
  let m1 = 0, m2 = 0;
  const p1 = new Float64Array(n), p2 = new Float64Array(n), pu = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const p: Vec3 = [positions[3 * i], positions[3 * i + 1], positions[3 * i + 2]];
    p1[i] = dot(p, e1); p2[i] = dot(p, e2); pu[i] = dot(p, u);
    m1 += p1[i]; m2 += p2[i];
  }
  m1 /= n; m2 /= n;
  let a = 0, b = 0, c = 0;
  for (let i = 0; i < n; i++) {
    const x = p1[i] - m1, y = p2[i] - m2;
    a += x * x; b += x * y; c += y * y;
  }
  const th = 0.5 * Math.atan2(2 * b, a - c);
  const axA: [number, number] = [Math.cos(th), Math.sin(th)];
  const axB: [number, number] = [-Math.sin(th), Math.cos(th)];
  const skew = (ax: [number, number]): number => {
    let s2 = 0, s3 = 0;
    for (let i = 0; i < n; i++) {
      const t = (p1[i] - m1) * ax[0] + (p2[i] - m2) * ax[1];
      s2 += t * t; s3 += t * t * t;
    }
    return s3 / n / Math.pow(s2 / n, 1.5);
  };
  const sA = skew(axA), sB = skew(axB);
  const useA = Math.abs(sA) >= Math.abs(sB);
  const ax = useA ? axA : axB;
  let sk = useA ? sA : sB;
  let dir = ax;
  if (sk > 0) dir = [-ax[0], -ax[1]]; // sentido en que la asimetría es negativa = hacia adelante
  if (flip) dir = [-dir[0], -dir[1]];
  const anterior = normalize(add(scale(e1, dir[0]), scale(e2, dir[1])));
  const right = cross(anterior, u);
  // punto incisal: máximo anterior, centrado lateralmente, a altura oclusal
  const aco = (i: number): number => (p1[i] * dir[0] + p2[i] * dir[1]);
  const lat = (i: number): number => {
    const q: Vec3 = [e1[0] * p1[i] + e2[0] * p2[i], e1[1] * p1[i] + e2[1] * p2[i], e1[2] * p1[i] + e2[2] * p2[i]];
    return dot(q, right);
  };
  let aMax = -Infinity, lMean = 0;
  for (let i = 0; i < n; i++) { aMax = Math.max(aMax, aco(i)); lMean += lat(i); }
  lMean /= n;
  // Los incisivos están dentro de ~10 mm del borde anterior (la encía/vestíbulo del escaneo puede sobresalir):
  // el punto incisal es el promedio de los vértices más altos de esa franja.
  const band: number[] = [];
  for (let i = 0; i < n; i++) if (aco(i) > aMax - 10 && Math.abs(lat(i) - lMean) < 4) band.push(i);
  band.sort((x, y) => pu[y] - pu[x]);
  const top = band.slice(0, Math.max(1, Math.ceil(band.length * 0.05)));
  let zTop = 0, aInc = aMax - 1.5;
  if (top.length) {
    zTop = pu[top[0]];
    aInc = top.reduce((acc, i) => acc + aco(i), 0) / top.length;
  }
  const incisal = add(add(scale(anterior, aInc), scale(right, lMean)), scale(u, zTop));
  return { up: u, anterior, right, incisal };
}

/**
 * Referencia del caso a partir de la segmentación (más fiable que la forma): adelante = de los molares a los incisivos,
 * centro lateral = el de los incisivos centrales y punto incisal = los vértices más altos de los incisivos.
 * `labels` es la etiqueta FDI por vértice. Devuelve null si faltan incisivos o molares.
 */
export function frameFromTeeth(positions: ArrayLike<number>, labels: ArrayLike<number>, up: Vec3, flip = false): ArchFrame | null {
  const u = normalize(up);
  const n = positions.length / 3;
  const sum = (pred: (d: number, l: number) => boolean): { c: Vec3; k: number } => {
    let x = 0, y = 0, z = 0, k = 0;
    for (let i = 0; i < n; i++) {
      const l = labels[i];
      if (l > 0 && pred(l % 10, l)) { x += positions[3 * i]; y += positions[3 * i + 1]; z += positions[3 * i + 2]; k++; }
    }
    return { c: k ? [x / k, y / k, z / k] : [0, 0, 0], k };
  };
  const cen = sum((d) => d === 1), mol = sum((d) => d >= 6);
  if (cen.k < 20 || mol.k < 20) return null;
  const dv = sub(cen.c, mol.c);
  const flat = sub(dv, scale(u, dot(dv, u)));
  if (dot(flat, flat) < 1e-6) return null;
  let anterior = normalize(flat);
  if (flip) anterior = scale(anterior, -1);
  const right = cross(anterior, u);
  const lat0 = dot(cen.c, right);
  const inc: number[] = [];
  for (let i = 0; i < n; i++) {
    const l = labels[i] % 10;
    if (labels[i] > 0 && (l === 1 || l === 2)) inc.push(i);
  }
  const hOf = (i: number): number => positions[3 * i] * u[0] + positions[3 * i + 1] * u[1] + positions[3 * i + 2] * u[2];
  const aOf = (i: number): number => positions[3 * i] * anterior[0] + positions[3 * i + 1] * anterior[1] + positions[3 * i + 2] * anterior[2];
  inc.sort((x, y) => hOf(y) - hOf(x));
  const top = inc.slice(0, Math.max(1, Math.ceil(inc.length * 0.05)));
  const aInc = top.reduce((acc, i) => acc + aOf(i), 0) / top.length;
  const incisal = add(add(scale(anterior, aInc), scale(right, lat0)), scale(u, hOf(top[0])));
  return { up: u, anterior, right, incisal };
}
