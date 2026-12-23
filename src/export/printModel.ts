// Arma el modelo imprimible de una arcada en una etapa dada: dientes (con sus ataches) + encía +
// placa base (con ahuecado y desagües) + texto en relieve.
//
// Cómo queda cerrado el modelo (sin hacer operaciones booleanas):
//  · ENCÍA: la superficie de la encía (sin los dientes) se cierra con "tapones" planos en los huecos de
//    los dientes y con una pared vertical (faldón) + tapa plana en su borde exterior.
//  · DIENTES: cada diente se cierra con un "tallo" vertical que baja desde su borde gingival, con tapa.
//    El tallo queda metido en el cuerpo de la encía, así que el diente sigue unido aunque se haya movido.
//  · BASE: prisma del casco convexo de la arcada (más un margen). Es otra pieza cerrada.
//  Son cáscaras cerradas que se SUPERPONEN: los programas de laminado (slicers) las unen al imprimir.
//  Si se necesita una única malla unida, hay que pasarla por una herramienta de reparación/booleana.
//
// Todo en mm. La orientación de salida: dirección oclusal hacia arriba (+Z), base apoyada en Z=0,
// pared de atrás (la más larga del casco) mirando a +Y y con el texto.

import { axisAngle } from "../analysis/setup";
import { Shell, boundaryLoops, convexHull, offsetConvex, openEdges, signedArea, signedVolume, triangulatePolygon } from "./geometry";
import type { P2, P3 } from "./geometry";
import { GLYPH_H, textBitmap } from "./font";

export interface PrintSource {
  /** Dirección oclusal de la arcada (hacia la contraria), en coordenadas del archivo. */
  occlusal: P3;
  gum: { positions: ArrayLike<number>; index: ArrayLike<number> };
  /** Dientes en su posición ORIGINAL (sin mover). */
  teeth: { fdi: number; positions: ArrayLike<number>; index: ArrayLike<number> }[];
  /** Ataches y rampas: malla en su sistema local + matriz (col.) local → sistema del diente. */
  /** Pónticos: mallas cerradas ya en las coordenadas del archivo (no se mueven con los dientes). */
  pontics?: { positions: ArrayLike<number>; index: ArrayLike<number> }[];
  features: { fdi: number; positions: ArrayLike<number>; index: ArrayLike<number>; local: ArrayLike<number> }[];
}

export interface PrintOptions {
  base: boolean;
  /** Alto de la placa base (mm). */
  baseHeight: number;
  /** Cuánto sobresale la placa del contorno del modelo (mm). */
  margin: number;
  hollow: boolean;
  /** Espesor de pared de la base ahuecada (mm). */
  wall: number;
  /** Texto en relieve ("" = sin texto). */
  label: string;
  attachments: boolean;
  /** Incluir los pónticos (por defecto sí). */
  pontics?: boolean;
}

export const DEFAULT_PRINT: Readonly<PrintOptions> = Object.freeze({
  base: true,
  baseHeight: 6,
  margin: 3,
  hollow: true,
  wall: 1.5,
  label: "",
  attachments: true,
});

export interface PrintStats {
  triangles: number;
  /** Aristas que no cierran (0 = todas las cáscaras cerradas). */
  openEdges: number;
  /** Volumen de la base ahuecada que se ahorra (mm³). */
  savedMm3: number;
  /** Volumen aproximado (suma de cáscaras: las partes superpuestas cuentan dos veces) en mm³. */
  approxMm3: number;
  size: P3;
  notes: string[];
}

export interface PrintModel {
  /** Cáscaras (cada una cerrada). Posiciones ya en el sistema de salida. */
  shells: { positions: number[]; index: number[]; name: string }[];
  stats: PrintStats;
}

const TOOTH_GROW = 1.003;

type Mat4 = ArrayLike<number>; // columnas (como three.js)
const IDENT: Mat4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function mul4(a: Mat4, b: Mat4): number[] {
  const o = new Array<number>(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[4 * c + r] += a[4 * k + r] * b[4 * c + k];
  return o;
}

/** Rotación (filas) que lleva `o` a +Z. */
function rotateToZ(o: P3): number[] {
  const l = Math.hypot(...o);
  const u: P3 = [o[0] / l, o[1] / l, o[2] / l];
  const ax: P3 = [u[1], -u[0], 0]; // u × z
  const s = Math.hypot(ax[0], ax[1]);
  if (s < 1e-9) return u[2] > 0 ? [1, 0, 0, 0, 1, 0, 0, 0, 1] : [1, 0, 0, 0, -1, 0, 0, 0, -1];
  return axisAngle([ax[0] / s, ax[1] / s, 0], Math.atan2(s, u[2]));
}

interface Loop {
  v: number[];
  area: number;
}

function loopsOf(index: ArrayLike<number>, pos: Float64Array): Loop[] {
  const nv = pos.length / 3;
  return boundaryLoops(index, nv).map((v) => ({ v, area: signedArea(v.map((i) => [pos[3 * i], pos[3 * i + 1]] as P2)) }));
}

/** Cierra un lazo con una tapa plana. `up` = la normal de la tapa mira a +Z (si no, a −Z). */
function capLoop(shell: Shell, ids: number[], pos: (i: number) => P3, up: boolean): void {
  const pts: P2[] = ids.map((i) => [pos(i)[0], pos(i)[1]]);
  const ccwWanted = up;
  const area = signedArea(pts);
  // triangular en sentido antihorario y luego dar vuelta si la tapa mira hacia abajo
  const order = area >= 0 ? ids.map((_, k) => k) : ids.map((_, k) => ids.length - 1 - k);
  const tris = triangulatePolygon(order.map((k) => pts[k]));
  for (let t = 0; t < tris.length; t += 3) {
    const a = ids[order[tris[t]]], b = ids[order[tris[t + 1]]], c = ids[order[tris[t + 2]]];
    if (ccwWanted) shell.tri(a, b, c);
    else shell.tri(a, c, b);
  }
}

function addBox(shell: Shell, o: P3, ex: P3, ey: P3, ez: P3): void {
  const v: number[] = [];
  const cs: P3[] = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]];
  for (const [a, b, c] of cs) v.push(shell.vertex([o[0] + a * ex[0] + b * ey[0] + c * ez[0], o[1] + a * ex[1] + b * ey[1] + c * ez[1], o[2] + a * ex[2] + b * ey[2] + c * ez[2]]));
  const t = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 2, 3, 7, 2, 7, 6, 1, 2, 6, 1, 6, 5, 3, 0, 4, 3, 4, 7];
  for (let i = 0; i < t.length; i += 3) shell.tri(v[t[i]], v[t[i + 1]], v[t[i + 2]]);
}

export class PrintBuilder {
  private readonly R0: number[];
  private readonly gumPos: Float64Array;
  private readonly gumShell: Shell;
  private readonly toothLoops = new Map<number, Loop[]>();
  private readonly zTop: number;
  private readonly slab: P2[];
  private readonly notes: string[] = [];
  private readonly cosT: number;
  private readonly sinT: number;
  private readonly shift: P3;
  private readonly labelEdge: number;
  private readonly drainEdges: number[];

  constructor(
    private readonly src: PrintSource,
    private readonly opt: PrintOptions,
    /** Posiciones de los dientes de las etapas que determinan el tamaño de la base (para que sea igual en todas). */
    hullStages: Map<number, Mat4>[],
  ) {
    this.R0 = rotateToZ(src.occlusal);
    const R = this.R0;
    const rot = (x: number, y: number, z: number): P3 => [R[0] * x + R[1] * y + R[2] * z, R[3] * x + R[4] * y + R[5] * z, R[6] * x + R[7] * y + R[8] * z];
    // --- encía (fija) ---
    const gp = src.gum.positions;
    const nGum = gp.length / 3;
    this.gumPos = new Float64Array(gp.length);
    let zMin = Infinity;
    for (let i = 0; i < nGum; i++) {
      const p = rot(gp[3 * i], gp[3 * i + 1], gp[3 * i + 2]);
      this.gumPos.set(p, 3 * i);
      if (p[2] < zMin) zMin = p[2];
    }
    for (const t of src.teeth) for (let i = 0; i < t.positions.length / 3; i += 7) zMin = Math.min(zMin, rot(t.positions[3 * i], t.positions[3 * i + 1], t.positions[3 * i + 2])[2]);
    this.zTop = zMin - 0.01;

    // --- casco convexo del contorno (encía + dientes en las etapas pedidas) ---
    const pts: P2[] = [];
    const stride = Math.max(1, Math.floor(nGum / 6000));
    for (let i = 0; i < nGum; i += stride) pts.push([this.gumPos[3 * i], this.gumPos[3 * i + 1]]);
    for (const st of hullStages)
      for (const t of src.teeth) {
        const M = st.get(t.fdi) ?? IDENT;
        const ns = t.positions.length / 3;
        for (let i = 0; i < ns; i += Math.max(1, Math.floor(ns / 400))) {
          const x = t.positions[3 * i], y = t.positions[3 * i + 1], z = t.positions[3 * i + 2];
          const q = rot(M[0] * x + M[4] * y + M[8] * z + M[12], M[1] * x + M[5] * y + M[9] * z + M[13], M[2] * x + M[6] * y + M[10] * z + M[14]);
          pts.push([q[0], q[1]]);
        }
      }
    const hull = convexHull(pts);
    this.slab = offsetConvex(hull, Math.max(0.5, opt.margin)) ?? hull;

    // --- orientación de salida: la arista más larga de la base = pared de atrás (+Y) ---
    const n = this.slab.length;
    const len = (i: number): number => Math.hypot(this.slab[(i + 1) % n][0] - this.slab[i][0], this.slab[(i + 1) % n][1] - this.slab[i][1]);
    const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => len(b) - len(a));
    this.labelEdge = order[0];
    this.drainEdges = order.slice(1, 3);
    const e = this.labelEdge;
    const dx = this.slab[(e + 1) % n][0] - this.slab[e][0], dy = this.slab[(e + 1) % n][1] - this.slab[e][1];
    const outAngle = Math.atan2(-dx, dy); // normal exterior (dy, −dx) → ángulo
    const theta = Math.PI / 2 - outAngle;
    this.cosT = Math.cos(theta);
    this.sinT = Math.sin(theta);
    let minX = Infinity, minY = Infinity;
    for (const p of this.slab) {
      minX = Math.min(minX, this.cosT * p[0] - this.sinT * p[1]);
      minY = Math.min(minY, this.sinT * p[0] + this.cosT * p[1]);
    }
    const zBottom = opt.base ? this.zTop - opt.baseHeight : this.zTop;
    this.shift = [-minX, -minY, -zBottom];

    // --- cáscara de la encía ---
    this.gumShell = new Shell();
    for (let i = 0; i < nGum; i++) this.gumShell.vertex([this.gumPos[3 * i], this.gumPos[3 * i + 1], this.gumPos[3 * i + 2]]);
    for (let t = 0; t < src.gum.index.length; t++) this.gumShell.index.push(src.gum.index[t]);
    const gl = loopsOf(src.gum.index, this.gumPos);
    const zCap = opt.base ? this.zTop - 0.6 : this.zTop;
    let outerLoops = 0, holes = 0;
    for (const l of gl) {
      if (l.area < 0) {
        // hueco (diente quitado o falta de datos): tapón plano mirando hacia arriba
        capLoop(this.gumShell, l.v, (i) => [this.gumPos[3 * i], this.gumPos[3 * i + 1], this.gumPos[3 * i + 2]], true);
        holes++;
      } else {
        // borde exterior: faldón vertical hasta el plano y tapa abajo
        const ring = l.v.map((i) => this.gumShell.vertex([this.gumPos[3 * i], this.gumPos[3 * i + 1], zCap]));
        for (let k = 0; k < l.v.length; k++) {
          const a = l.v[k], b = l.v[(k + 1) % l.v.length], a2 = ring[k], b2 = ring[(k + 1) % l.v.length];
          this.gumShell.tri(b, a, a2);
          this.gumShell.tri(b, a2, b2);
        }
        capLoop(this.gumShell, ring, (i) => [this.gumShell.positions[3 * i], this.gumShell.positions[3 * i + 1], this.gumShell.positions[3 * i + 2]], false);
        outerLoops++;
      }
    }
    if (outerLoops === 0) this.notes.push("La encía no tiene un borde exterior reconocible.");
    void holes;

    // --- bordes gingivales de los dientes (en su posición original: los lazos no cambian al mover) ---
    for (const t of src.teeth) {
      const pos = new Float64Array(t.positions.length);
      for (let i = 0; i < pos.length; i += 3) pos.set(rot(t.positions[i], t.positions[i + 1], t.positions[i + 2]), i);
      this.toothLoops.set(t.fdi, loopsOf(t.index, pos));
    }
  }

  /** Arma el modelo con los dientes en las posiciones dadas (matriz 4×4 por diente; faltante = sin mover). */
  build(matrices: Map<number, Mat4>, label: string): PrintModel {
    const opt = this.opt;
    const R = this.R0;
    // La encía se copia: el paso final mueve las posiciones y el modelo base se reutiliza en cada etapa.
    const gum = new Shell();
    gum.positions.push(...this.gumShell.positions);
    gum.index.push(...this.gumShell.index);
    const shells: { shell: Shell; name: string }[] = [{ shell: gum, name: "encia" }];
    const toP0 = (M: Mat4, x: number, y: number, z: number): P3 => {
      const px = M[0] * x + M[4] * y + M[8] * z + M[12], py = M[1] * x + M[5] * y + M[9] * z + M[13], pz = M[2] * x + M[6] * y + M[10] * z + M[14];
      return [R[0] * px + R[1] * py + R[2] * pz, R[3] * px + R[4] * py + R[5] * pz, R[6] * px + R[7] * py + R[8] * pz];
    };
    // --- dientes ---
    for (const t of this.src.teeth) {
      const M = matrices.get(t.fdi) ?? IDENT;
      const sh = new Shell();
      const np = t.positions.length / 3;
      for (let i = 0; i < np; i++) sh.vertex(toP0(M, t.positions[3 * i], t.positions[3 * i + 1], t.positions[3 * i + 2]));
      // Agrandado apenas (0,3 %) alrededor de su centro: así sus vértices no coinciden con los de la encía
      // (comparten el borde de corte) y el laminador no ve aristas compartidas por cuatro caras.
      let cx = 0, cy = 0, cz = 0;
      for (let i = 0; i < np; i++) { cx += sh.positions[3 * i]; cy += sh.positions[3 * i + 1]; cz += sh.positions[3 * i + 2]; }
      cx /= np; cy /= np; cz /= np;
      for (let i = 0; i < np; i++) {
        sh.positions[3 * i] = cx + (sh.positions[3 * i] - cx) * TOOTH_GROW;
        sh.positions[3 * i + 1] = cy + (sh.positions[3 * i + 1] - cy) * TOOTH_GROW;
        sh.positions[3 * i + 2] = cz + (sh.positions[3 * i + 2] - cz) * TOOTH_GROW;
      }
      for (let k = 0; k < t.index.length; k++) sh.index.push(t.index[k]);
      const P = (i: number): P3 => [sh.positions[3 * i], sh.positions[3 * i + 1], sh.positions[3 * i + 2]];
      const loops = (this.toothLoops.get(t.fdi) ?? []).slice().sort((a, b) => b.v.length - a.v.length);
      loops.forEach((l, k) => {
        if (k === 0 && l.area > 0) {
          let zl = Infinity;
          for (const i of l.v) zl = Math.min(zl, P(i)[2]);
          const D = Math.min(4, Math.max(0.4, 0.7 * (zl - this.zTop)));
          const ring = l.v.map((i) => sh.vertex([P(i)[0], P(i)[1], P(i)[2] - D]));
          for (let j = 0; j < l.v.length; j++) {
            const a = l.v[j], b = l.v[(j + 1) % l.v.length], a2 = ring[j], b2 = ring[(j + 1) % l.v.length];
            sh.tri(b, a, a2);
            sh.tri(b, a2, b2);
          }
          capLoop(sh, ring, P, false);
        } else capLoop(sh, l.v, P, l.area < 0);
      });
      shells.push({ shell: sh, name: `diente-${t.fdi}` });
    }
    // --- ataches y rampas ---
    if (opt.attachments) {
      this.src.features.forEach((f, k) => {
        const M = mul4(matrices.get(f.fdi) ?? IDENT, f.local);
        const sh = new Shell();
        for (let i = 0; i < f.positions.length / 3; i += 1) sh.vertex(toP0(M, f.positions[3 * i], f.positions[3 * i + 1], f.positions[3 * i + 2]));
        for (let q = 0; q < f.index.length; q++) sh.index.push(f.index[q]);
        shells.push({ shell: sh, name: `atache-${f.fdi}-${k}` });
      });
    }
    // --- pónticos ---
    (this.src.pontics ?? []).forEach((pt, k) => {
      const sh = new Shell();
      for (let i = 0; i < pt.positions.length / 3; i++) sh.vertex(toP0(IDENT, pt.positions[3 * i], pt.positions[3 * i + 1], pt.positions[3 * i + 2]));
      for (let q = 0; q < pt.index.length; q++) sh.index.push(pt.index[q]);
      shells.push({ shell: sh, name: `pontico-${k + 1}` });
    });
    // --- base ---
    let saved = 0;
    if (opt.base) saved = this.buildSlab(shells, label);

    // --- salida en el sistema final ---
    const out: PrintModel["shells"] = [];
    const [sx, sy, sz] = this.shift;
    const c = this.cosT, s = this.sinT;
    let tris = 0, bad = 0, vol = 0;
    const lo: P3 = [Infinity, Infinity, Infinity], hi: P3 = [-Infinity, -Infinity, -Infinity];
    for (const { shell, name } of shells) {
      const p = shell.positions;
      for (let i = 0; i < p.length; i += 3) {
        const x = c * p[i] - s * p[i + 1] + sx, y = s * p[i] + c * p[i + 1] + sy, z = p[i + 2] + sz;
        p[i] = x; p[i + 1] = y; p[i + 2] = z;
        lo[0] = Math.min(lo[0], x); lo[1] = Math.min(lo[1], y); lo[2] = Math.min(lo[2], z);
        hi[0] = Math.max(hi[0], x); hi[1] = Math.max(hi[1], y); hi[2] = Math.max(hi[2], z);
      }
      tris += shell.triangles;
      bad += openEdges(shell.index, p.length / 3);
      vol += signedVolume(p, shell.index);
      out.push({ positions: p, index: shell.index, name });
    }
    return {
      shells: out,
      stats: { triangles: tris, openEdges: bad, savedMm3: saved, approxMm3: vol, size: [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]], notes: [...this.notes] },
    };
  }

  /** Placa base (con cavidad y desagües si corresponde) y texto. Devuelve el volumen ahorrado por el ahuecado. */
  private buildSlab(shells: { shell: Shell; name: string }[], label: string): number {
    const opt = this.opt;
    const S = this.slab, n = S.length;
    const zT = this.zTop, zB = this.zTop - opt.baseHeight;
    const sh = new Shell();
    const top = S.map((p) => sh.vertex([p[0], p[1], zT]));
    const bot = S.map((p) => sh.vertex([p[0], p[1], zB]));
    // cavidad
    const C = opt.hollow ? offsetConvex(S, -opt.wall) : null;
    const cz0 = zB + opt.wall, cz1 = zT - opt.wall;
    const hollow = !!C && cz1 - cz0 >= 1.5 && n >= 3;
    if (opt.hollow && !hollow) this.notes.push("La base es muy baja o angosta para ahuecarla con ese espesor de pared: se dejó maciza.");
    const normalOut = (i: number): P2 => {
      const a = S[i], b = S[(i + 1) % n];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      return [(b[1] - a[1]) / l, -(b[0] - a[0]) / l];
    };
    const HS = 1.3; // medio lado del desagüe (mm)
    const drains = new Set(hollow ? this.drainEdges : []);
    // tapas superior e inferior (polígono convexo: abanico)
    for (let i = 1; i < n - 1; i++) {
      sh.tri(top[0], top[i], top[i + 1]);
      sh.tri(bot[0], bot[i + 1], bot[i]);
    }
    const holeRing = (A: P3, e: P3, up: P3, cu: number, cv: number): P3[] => [
      // en el orden del panel: arriba-izq., abajo-izq., abajo-der., arriba-der.
      [A[0] + e[0] * (cu - HS) + up[0] * (cv + HS), A[1] + e[1] * (cu - HS) + up[1] * (cv + HS), A[2] + e[2] * (cu - HS) + up[2] * (cv + HS)],
      [A[0] + e[0] * (cu - HS) + up[0] * (cv - HS), A[1] + e[1] * (cu - HS) + up[1] * (cv - HS), A[2] + e[2] * (cu - HS) + up[2] * (cv - HS)],
      [A[0] + e[0] * (cu + HS) + up[0] * (cv - HS), A[1] + e[1] * (cu + HS) + up[1] * (cv - HS), A[2] + e[2] * (cu + HS) + up[2] * (cv - HS)],
      [A[0] + e[0] * (cu + HS) + up[0] * (cv + HS), A[1] + e[1] * (cu + HS) + up[1] * (cv + HS), A[2] + e[2] * (cu + HS) + up[2] * (cv + HS)],
    ];
    const holeOuter = new Map<number, number[]>(); // ids del anillo del agujero en la pared exterior
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      if (!drains.has(i)) {
        sh.quad(top[i], bot[i], bot[j], top[j]);
        continue;
      }
      // pared exterior con agujero cuadrado en el medio de la cavidad
      const a = S[i], b = S[j];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const e: P3 = [(b[0] - a[0]) / L, (b[1] - a[1]) / L, 0];
      const A: P3 = [a[0], a[1], zB];
      const up: P3 = [0, 0, 1];
      const ring = holeRing(A, e, up, L / 2, (cz0 + cz1) / 2 - zB).map((p) => sh.vertex(p));
      const corners = [top[i], bot[i], bot[j], top[j]];
      for (let k = 0; k < 4; k++) sh.quad(corners[k], corners[(k + 1) % 4], ring[(k + 1) % 4], ring[k]);
      holeOuter.set(i, ring);
    }
    // texto en relieve en la pared de atrás
    this.buildLabel(shells, label, S, this.labelEdge, zB, zT);
    let saved = 0;
    if (hollow && C) {
      const m = C.length;
      // la cavidad es un contorno desplazado (puede tener otra cantidad de vértices si se colapsó algún lado)
      if (m !== n) {
        this.notes.push("No se pudo ahuecar la base (contorno irregular): se dejó maciza.");
      } else {
        const ctop = C.map((p) => sh.vertex([p[0], p[1], cz1]));
        const cbot = C.map((p) => sh.vertex([p[0], p[1], cz0]));
        for (let i = 1; i < m - 1; i++) {
          sh.tri(cbot[0], cbot[i], cbot[i + 1]); // piso: normal +Z (hacia el vacío)
          sh.tri(ctop[0], ctop[i + 1], ctop[i]); // techo: normal −Z
        }
        for (let i = 0; i < m; i++) {
          const j = (i + 1) % m;
          if (!drains.has(i)) {
            sh.quad(ctop[j], cbot[j], cbot[i], ctop[i]);
            continue;
          }
          const a = C[i], b = C[j];
          const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
          const e: P3 = [(b[0] - a[0]) / L, (b[1] - a[1]) / L, 0];
          // el centro del desagüe de la pared exterior, llevado hacia adentro un espesor de pared
          const no = normalOut(i);
          const so = S[i], so2 = S[j];
          const cOut: P2 = [(so[0] + so2[0]) / 2, (so[1] + so2[1]) / 2];
          const cIn: P2 = [cOut[0] - no[0] * opt.wall, cOut[1] - no[1] * opt.wall];
          const cu = (cIn[0] - a[0]) * e[0] + (cIn[1] - a[1]) * e[1];
          const A: P3 = [a[0], a[1], cz0];
          const ring = holeRing(A, e, [0, 0, 1], cu, (cz0 + cz1) / 2 - cz0).map((p) => sh.vertex(p));
          const corners = [ctop[i], cbot[i], cbot[j], ctop[j]];
          // panel invertido (mira hacia el vacío)
          for (let k = 0; k < 4; k++) sh.quad(ring[k], ring[(k + 1) % 4], corners[(k + 1) % 4], corners[k]);
          // túnel entre el agujero exterior y el interior
          const out = holeOuter.get(i)!;
          for (let k = 0; k < 4; k++) sh.quad(out[k], out[(k + 1) % 4], ring[(k + 1) % 4], ring[k]);
        }
        saved = signedArea(C) * (cz1 - cz0);
      }
    }
    shells.push({ shell: sh, name: "base" });
    return saved;
  }

  private buildLabel(shells: { shell: Shell; name: string }[], text: string, S: P2[], edge: number, zB: number, zT: number): void {
    const bm = text.trim() ? textBitmap(text) : null;
    if (!bm || bm[0].length === 0) return;
    const n = S.length;
    const a = S[edge], b = S[(edge + 1) % n];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const nx = (b[1] - a[1]) / L, ny = -(b[0] - a[0]) / L;
    const right: P3 = [-ny, nx, 0], nrm: P3 = [nx, ny, 0];
    const cols = bm[0].length;
    const H = zT - zB;
    let c = Math.min(0.7, (H - 2) / GLYPH_H);
    c = Math.min(c, (L - 6) / cols);
    if (c < 0.3) {
      this.notes.push("El texto no entra en la pared de la base y se omitió (acortalo o aumentá la altura de la base).");
      return;
    }
    const relief = 0.6;
    const mid: P2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const zc = (zB + zT) / 2;
    const sh = new Shell();
    for (let r = 0; r < GLYPH_H; r++) {
      let col = 0;
      while (col < cols) {
        if (!bm[r][col]) {
          col++;
          continue;
        }
        let end = col;
        while (end < cols && bm[r][end]) end++;
        const u0 = (col - cols / 2) * c, u1 = (end - cols / 2) * c;
        const v0 = zc + (GLYPH_H / 2 - r - 1) * c;
        // Cada barra se agranda 0,03 mm por lado: las vecinas se superponen en vez de compartir caras y aristas.
        const g = 0.03;
        const o: P3 = [mid[0] + right[0] * (u0 - g) - nrm[0] * 0.15, mid[1] + right[1] * (u0 - g) - nrm[1] * 0.15, v0 - g];
        addBox(sh, o, [right[0] * (u1 - u0 + 2 * g), right[1] * (u1 - u0 + 2 * g), 0], [0, 0, c + 2 * g], [nrm[0] * (relief + 0.15), nrm[1] * (relief + 0.15), 0]);
        col = end;
      }
    }
    shells.push({ shell: sh, name: "texto" });
  }
}
