// Pónticos: detecta los dientes ausentes entre dos dientes segmentados y arma un póntico genérico para cada hueco.
// Lógica pura (sin interfaz). Coordenadas: las del modelo (las de la segmentación). Z hacia oclusal solo por convención:
// la dirección oclusal real viene en `AndrewsArch.occlusal`.

import { add, cross, dot, normalize, scale, sub } from "./vec";
import type { Vec3 } from "./vec";
import { prepareArch } from "./andrews";
import type { AndrewsArch } from "./andrews";

/** Ancho mesiodistal típico (mm) por tipo de diente (1 = incisivo central … 8 = tercer molar), superior e inferior. */
export const STD_WIDTH: Record<"upper" | "lower", number[]> = {
  upper: [0, 8.6, 6.6, 7.6, 7.0, 6.6, 10.0, 9.2, 8.5],
  lower: [0, 5.4, 5.9, 6.9, 7.0, 7.1, 11.0, 10.4, 9.5],
};

export const MIN_GAP = 3; // mm: un hueco menor no se considera un diente ausente
export const EMBED = 0.6; // mm que el póntico se hunde en la encía (así se une al modelo al imprimir)

export interface Gap {
  /** FDI del diente ausente. */
  fdi: number;
  /** Dientes presentes a cada lado. */
  left: number;
  right: number;
  /** Ancho disponible para este diente (mm), ya repartido si faltan varios. */
  width: number;
  /** Ancho total del hueco (todos los ausentes seguidos). */
  total: number;
  /** Centro del hueco (a la altura del centro de las coronas vecinas). */
  center: Vec3;
  /** Tangente de la arcada (de `left` hacia `right`) y vestibular. */
  t: Vec3;
  b: Vec3;
}

export interface PonticSpec {
  fdi: number;
  /** Centro de la base (apoyada en la encía, ya con la parte hundida). */
  center: Vec3;
  t: Vec3;
  b: Vec3;
  v: Vec3;
  width: number;
  depth: number;
  height: number;
  /** Ajustes manuales (mm). */
  shift: number;
  buccal: number;
  raise: number;
  /** Notas para el informe. */
  note?: string;
}

const typeOf = (fdi: number): number => fdi % 10;
const archOf = (fdi: number): "upper" | "lower" => (Math.floor(fdi / 10) <= 2 ? "upper" : "lower");

/**
 * Huecos entre dientes presentes. `order` = FDI recorriendo la arcada. Sólo se consideran huecos con un diente presente
 * a cada lado (una ausencia en el extremo no se rellena sola). Devuelve también los huecos demasiado chicos (width < MIN_GAP).
 */
export function findGaps(order: readonly number[], teeth: { fdi: number; centroid: Vec3; width: number }[], occlusal: Vec3): Gap[] {
  const by = new Map(teeth.map((t) => [t.fdi, t]));
  const v = normalize(occlusal);
  const flat = (p: Vec3): Vec3 => sub(p, scale(v, dot(p, v)));
  const all = teeth.map((t) => flat(t.centroid));
  const archCenter = all.length ? scale(all.reduce((s, p) => add(s, p), [0, 0, 0] as Vec3), 1 / all.length) : ([0, 0, 0] as Vec3);
  const out: Gap[] = [];
  let i = 0;
  while (i < order.length) {
    const a = by.get(order[i]);
    if (!a) { i++; continue; }
    let j = i + 1;
    while (j < order.length && !by.has(order[j])) j++;
    if (j >= order.length || j === i + 1) { i = j; continue; }
    const b = by.get(order[j])!;
    const missing = order.slice(i + 1, j);
    const ca = flat(a.centroid), cb = flat(b.centroid);
    const d = sub(cb, ca);
    const dist = Math.hypot(...d);
    if (dist < 1e-6) { i = j; continue; }
    const tan = scale(d, 1 / dist);
    const total = dist - (a.width + b.width) / 2;
    // el centro se calcula sobre la línea entre los centroides; la arcada es curva, así que se acerca el punto a la
    // curva con la altura media de los vecinos y se lo deja en la línea (el usuario ajusta con los deslizadores)
    let bb = normalize(cross(v, tan));
    const mid = scale(add(ca, cb), 0.5);
    if (dot(bb, sub(mid, archCenter)) < 0) bb = scale(bb, -1);
    const std = missing.map((f) => STD_WIDTH[archOf(f)][typeOf(f)] ?? 7);
    const sum = std.reduce((s, x) => s + x, 0);
    let off = a.width / 2;
    missing.forEach((f, k) => {
      const w = Math.max(0, total) * (std[k] / sum);
      const c = add(ca, scale(tan, off + w / 2));
      const hMid = (dot(a.centroid, v) + dot(b.centroid, v)) / 2;
      out.push({ fdi: f, left: a.fdi, right: b.fdi, width: w, total, center: add(c, scale(v, hMid)), t: tan, b: bb });
      off += w;
    });
    i = j;
  }
  return out;
}

export const OPPOSING_CLEARANCE = 0.3; // mm de luz entre la punta del póntico y la arcada contraria

/**
 * Distancia (mm, a lo largo de la dirección oclusal) desde la base del póntico hasta la superficie de la arcada
 * contraria sobre el hueco. null si la contraria no tiene superficie encima (también si está desalineada).
 */
function opposingRoom(opp: ArrayLike<number>, g: Gap, v: Vec3, depth: number, base: number): number | null {
  const hs: number[] = [];
  const halfT = g.width / 2 + 0.5, halfB = depth / 2 + 1;
  for (let i = 0; i < opp.length; i += 3) {
    const p: Vec3 = [opp[i], opp[i + 1], opp[i + 2]];
    const d = sub(p, g.center);
    if (Math.abs(dot(d, g.t)) > halfT || Math.abs(dot(d, g.b)) > halfB) continue;
    const h = dot(p, v);
    if (h > base) hs.push(h);
  }
  if (hs.length < 30) return null;
  const room = pct(hs, 0.02) - base;
  return room > 40 ? null : room; // más de 4 cm: la arcada contraria no está en posición de mordida
}

/** Percentil `q` de una lista. */
function pct(xs: number[], q: number): number {
  const s = xs.slice().sort((p, r) => p - r);
  return s[Math.min(s.length - 1, Math.max(0, Math.round(q * (s.length - 1))))];
}

/**
 * Pónticos propuestos para todos los huecos de al menos MIN_GAP mm. Ancho = hueco − 0,2 mm; alto y profundidad
 * (vestíbulo-lingual) = promedio de los dos vecinos; la base apoya a la altura del margen gingival de los vecinos.
 * Con `opposing` (vértices de la arcada contraria, en las mismas coordenadas) la altura se limita para dejar
 * `OPPOSING_CLEARANCE` mm de luz y se anota el espacio libre.
 */
export function proposePontics(arch: AndrewsArch, order: readonly number[], widths: Record<number, number>, opposing?: ArrayLike<number> | null): { specs: PonticSpec[]; small: Gap[] } {
  const teeth = [...arch.frames.entries()].map(([fdi, fr]) => ({ fdi, centroid: fr.pivot, width: widths[fdi] ?? 7 }));
  const gaps = findGaps(order, teeth, arch.occlusal);
  const prep = gaps.length ? prepareArch(arch) : { verts: new Map<number, number[]>(), infos: [] };
  const info = new Map(prep.infos.map((i) => [i.fdi, i]));
  const v = normalize(arch.occlusal);
  const specs: PonticSpec[] = [];
  const small: Gap[] = [];
  for (const g of gaps) {
    if (g.width < MIN_GAP) { small.push(g); continue; }
    const hs: number[] = [], ds: number[] = [], bases: number[] = [], tips: number[] = [];
    for (const n of [g.left, g.right]) {
      const inf = info.get(n);
      const verts = prep.verts.get(n);
      if (!inf || !verts) continue;
      bases.push(dot(inf.margin, v));
      tips.push(dot(inf.tip, v));
      hs.push(inf.crownHeight);
      const bs = verts.map((k) => dot([arch.positions[3 * k], arch.positions[3 * k + 1], arch.positions[3 * k + 2]] as Vec3, g.b));
      ds.push(pct(bs, 0.95) - pct(bs, 0.05));
    }
    if (hs.length === 0) { small.push(g); continue; }
    const avg = (xs: number[]): number => xs.reduce((s, x) => s + x, 0) / xs.length;
    const base = avg(bases) - EMBED;
    let height = avg(tips) - base;
    const depthMm = Math.max(4, avg(ds));
    let note: string | undefined;
    if (opposing) {
      const room = opposingRoom(opposing, g, v, depthMm, base);
      if (room !== null) {
        if (room < 2) note = `la arcada contraria queda a ${room.toFixed(1).replace(".", ",")} mm de la base: revisar (¿mordida registrada?)`;
        else if (height > room - OPPOSING_CLEARANCE) {
          height = room - OPPOSING_CLEARANCE;
          note = `altura limitada por la arcada contraria (luz ${OPPOSING_CLEARANCE.toString().replace(".", ",")} mm)`;
        } else note = `espacio libre hasta la arcada contraria: ${(room - height).toFixed(1).replace(".", ",")} mm`;
      }
    }
    const depth = Math.max(4, avg(ds));
    const c = sub(g.center, scale(v, dot(g.center, v)));
    // el centro vestibulo-lingual se acerca al de los vecinos: promedio de los centros de las coronas en b
    const bShift = avg([g.left, g.right].map((n) => dot(sub(arch.frames.get(n)!.pivot, g.center), g.b)));
    specs.push({
      fdi: g.fdi,
      center: add(add(c, scale(v, base)), scale(g.b, bShift)),
      t: g.t, b: g.b, v,
      width: Math.max(2, g.width - 0.2),
      depth,
      height: Math.max(3, height),
      shift: 0, buccal: 0, raise: 0,
      note,
    });
  }
  return { specs, small };
}

/** Radio relativo de la sección a la altura relativa t ∈ [0,1] (abombado en el medio, redondeado arriba). */
export function profile(t: number): number {
  const belly = 0.82 + 0.18 * Math.pow(Math.sin(Math.PI * Math.min(1, t * 1.15)), 0.7);
  const cap = t > 0.8 ? Math.sqrt(Math.max(0, 1 - Math.pow((t - 0.8) / 0.2, 2))) : 1;
  return belly * cap;
}

export interface PonticMesh {
  positions: number[];
  index: number[];
}

export const RING = 28;
export const LEVELS = 14;

/** Malla cerrada (normales hacia afuera) del póntico: superelipse que se afina hacia arriba, con base plana. */
export function buildPontic(s: PonticSpec): PonticMesh {
  const c0 = add(add(add(s.center, scale(s.t, s.shift)), scale(s.b, s.buccal)), scale(s.v, s.raise));
  const pos: number[] = [];
  const idx: number[] = [];
  const e = 2.4; // exponente de la superelipse
  const sp = (x: number): number => Math.sign(x) * Math.pow(Math.abs(x), 2 / e);
  const pt = (x: number, y: number, z: number): number => {
    const p = add(add(add(c0, scale(s.t, x)), scale(s.b, y)), scale(s.v, z));
    pos.push(p[0], p[1], p[2]);
    return pos.length / 3 - 1;
  };
  const rings: number[][] = [];
  for (let l = 0; l < LEVELS; l++) {
    const t = l / LEVELS;
    const r = profile(t);
    const ring: number[] = [];
    for (let k = 0; k < RING; k++) {
      const a = (2 * Math.PI * k) / RING;
      ring.push(pt((s.width / 2) * r * sp(Math.cos(a)), (s.depth / 2) * r * sp(Math.sin(a)), s.height * t));
    }
    rings.push(ring);
  }
  const bottom = pt(0, 0, 0);
  const apex = pt(0, 0, s.height);
  // t, b, v forman una terna que puede ser directa o no: se corrige el sentido de los triángulos al final
  for (let l = 0; l + 1 < LEVELS; l++) {
    for (let k = 0; k < RING; k++) {
      const k2 = (k + 1) % RING;
      const a = rings[l][k], b2 = rings[l][k2], c = rings[l + 1][k2], d = rings[l + 1][k];
      idx.push(a, b2, c, a, c, d);
    }
  }
  for (let k = 0; k < RING; k++) {
    const k2 = (k + 1) % RING;
    idx.push(bottom, rings[0][k2], rings[0][k]);
    idx.push(rings[LEVELS - 1][k], rings[LEVELS - 1][k2], apex);
  }
  // sentido: si el volumen sale negativo, se invierte
  let vol = 0;
  for (let i = 0; i < idx.length; i += 3) {
    const A: Vec3 = [pos[3 * idx[i]], pos[3 * idx[i] + 1], pos[3 * idx[i] + 2]];
    const B: Vec3 = [pos[3 * idx[i + 1]], pos[3 * idx[i + 1] + 1], pos[3 * idx[i + 1] + 2]];
    const C: Vec3 = [pos[3 * idx[i + 2]], pos[3 * idx[i + 2] + 1], pos[3 * idx[i + 2] + 2]];
    vol += dot(A, cross(B, C)) / 6;
  }
  if (vol < 0) for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]];
  return { positions: pos, index: idx };
}

/** Texto corto para el informe y el panel. */
export function ponticSummary(s: PonticSpec): string {
  const f = (x: number): string => x.toFixed(1).replace(".", ",");
  return `${s.fdi}: ${f(s.width)} × ${f(s.depth)} × ${f(s.height)} mm (ancho × profundidad × alto)${s.note ? " · " + s.note : ""}`;
}
