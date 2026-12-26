// Pose de la cámara a partir de puntos marcados en una foto y los mismos puntos en el modelo (resolución tipo PnP).
//
// La cámara del visor mira siempre con «arriba = Z» (sin rodar), así que se resuelven 5 parámetros: posición (3), azimut y elevación.
// La rotación de la foto sobre su plano (cabeza inclinada) se corrige con el giro de la foto, no con la cámara.
// Mínimo 3 puntos (6 ecuaciones); con 4 o más el resultado es estable. Mínimos cuadrados de Levenberg–Marquardt con jacobiano numérico.

import { Vec3 } from "./vec";

export interface PoseInput {
  /** Puntos del modelo en el mundo (mm). */
  world: Vec3[];
  /** Los mismos puntos en la foto, en px del visor (origen arriba a la izquierda). */
  screen: [number, number][];
  width: number;
  height: number;
  /** Campo de visión vertical de la cámara (°). */
  fov: number;
  /** Posición y punto de mira actuales: inicio de la búsqueda. */
  position: Vec3;
  target: Vec3;
  /** Estima también el balanceo de la foto (cabeza inclinada). Con false se asume 0. */
  fitRoll?: boolean;
  /** Estima también el campo de visión (necesita ≥ 6 pares; si no mejora claramente el error se descarta). */
  fitFov?: boolean;
}

export interface PoseResult {
  position: Vec3;
  /** Punto de mira: sobre el eje de la cámara, a la distancia del centro de los puntos. */
  target: Vec3;
  /** Error medio de reproyección (px). */
  errorPx: number;
  /** Error máximo (px). */
  maxErrorPx: number;
  /** Balanceo de la foto respecto de la cámara (°, positivo = en sentido horario). La foto debe girarse −roll para coincidir. */
  rollDeg: number;
  /** Campo de visión vertical usado (°). */
  fov: number;
  /** Índice del par que peor coincide y su error (px). */
  worst: { index: number; errorPx: number };
}

const D2R = Math.PI / 180;

function basis(az: number, el: number): { f: Vec3; r: Vec3; u: Vec3 } {
  const f: Vec3 = [Math.cos(el) * Math.cos(az), Math.cos(el) * Math.sin(az), Math.sin(el)];
  // r = f × Z (normalizado), u = r × f
  let r: Vec3 = [f[1], -f[0], 0];
  const l = Math.hypot(r[0], r[1]) || 1;
  r = [r[0] / l, r[1] / l, 0];
  const u: Vec3 = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
  return { f, r, u };
}

/** Proyecta un punto del mundo a px del visor; null si queda detrás de la cámara. */
export function project(p: number[], world: Vec3, width: number, height: number, fov: number): [number, number] | null {
  const { f, r, u } = basis(p[3], p[4]);
  const d: Vec3 = [world[0] - p[0], world[1] - p[1], world[2] - p[2]];
  const zc = d[0] * f[0] + d[1] * f[1] + d[2] * f[2];
  if (zc <= 1e-6) return null;
  const xc = d[0] * r[0] + d[1] * r[1] + d[2] * r[2];
  const yc = d[0] * u[0] + d[1] * u[1] + d[2] * u[2];
  const th = Math.tan(((p.length > 6 ? p[6] : fov) * D2R) / 2);
  const nx = xc / zc / (th * (width / height)), ny = yc / zc / th;
  let px = ((nx + 1) / 2) * width, py = ((1 - ny) / 2) * height;
  if (p.length > 5 && p[5] !== 0) {
    const a = p[5] * D2R, dx = px - width / 2, dy = py - height / 2;
    px = width / 2 + dx * Math.cos(a) - dy * Math.sin(a);
    py = height / 2 + dx * Math.sin(a) + dy * Math.cos(a);
  }
  return [px, py];
}

function residuals(p: number[], inp: PoseInput): number[] {
  const out: number[] = [];
  for (let i = 0; i < inp.world.length; i++) {
    const q = project(p, inp.world[i], inp.width, inp.height, inp.fov);
    if (!q) out.push(1e4, 1e4);
    else out.push(q[0] - inp.screen[i][0], q[1] - inp.screen[i][1]);
  }
  return out;
}

const sse = (r: number[]): number => r.reduce((a, b) => a + b * b, 0);

/** Resuelve un sistema lineal pequeño (Gauss con pivoteo parcial). */
function solve(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    if (Math.abs(M[piv][c]) < 1e-14) return null;
    [M[c], M[piv]] = [M[piv], M[c]];
    for (let r = c + 1; r < n; r++) {
      const k = M[r][c] / M[c][c];
      for (let j = c; j <= n; j++) M[r][j] -= k * M[c][j];
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = M[r][n];
    for (let j = r + 1; j < n; j++) s -= M[r][j] * x[j];
    x[r] = s / M[r][r];
  }
  return x;
}

function lm(start: number[], inp: PoseInput): { p: number[]; cost: number } {
  const np_ = start.length;
  let p = start.slice();
  let r = residuals(p, inp);
  let cost = sse(r);
  let lambda = 1e-2;
  for (let it = 0; it < 80; it++) {
    const J: number[][] = r.map(() => new Array<number>(np_).fill(0));
    for (let k = 0; k < np_; k++) {
      const h = 1e-4 * (k < 3 ? Math.max(1, Math.abs(p[k])) : 1);
      const pp = p.slice(); pp[k] += h;
      const rr = residuals(pp, inp);
      for (let i = 0; i < r.length; i++) J[i][k] = (rr[i] - r[i]) / h;
    }
    const JtJ: number[][] = Array.from({ length: np_ }, () => new Array<number>(np_).fill(0));
    const Jtr = new Array<number>(np_).fill(0);
    for (let i = 0; i < r.length; i++)
      for (let a = 0; a < np_; a++) {
        Jtr[a] += J[i][a] * r[i];
        for (let b = 0; b < np_; b++) JtJ[a][b] += J[i][a] * J[i][b];
      }
    let improved = false;
    for (let tries = 0; tries < 10; tries++) {
      const A = JtJ.map((row, a) => row.map((v, b) => v + (a === b ? lambda * (v + 1e-6) : 0)));
      const dx = solve(A, Jtr.map((v) => -v));
      if (!dx) { lambda *= 10; continue; }
      const np = p.map((v, k) => v + dx[k]);
      if (np_ > 5) np[5] = Math.max(-45, Math.min(45, np[5]));
      if (np_ > 6) np[6] = Math.max(15, Math.min(60, np[6]));
      const nr = residuals(np, inp);
      const nc = sse(nr);
      if (nc < cost) {
        const small = cost - nc < 1e-9 * (1 + cost);
        p = np; r = nr; cost = nc; lambda = Math.max(1e-9, lambda / 5); improved = true;
        if (small) return { p, cost };
        break;
      }
      lambda *= 8;
    }
    if (!improved) break;
  }
  return { p, cost };
}

/** Busca la cámara que mejor reproyecta los puntos del modelo sobre los de la foto. null si hay menos de 3 pares. */
export function solveCameraPose(inp: PoseInput): PoseResult | null {
  const n = Math.min(inp.world.length, inp.screen.length);
  if (n < 3) return null;
  const input: PoseInput = { ...inp, world: inp.world.slice(0, n), screen: inp.screen.slice(0, n) };
  const dir: Vec3 = [inp.target[0] - inp.position[0], inp.target[1] - inp.position[1], inp.target[2] - inp.position[2]];
  const dist = Math.hypot(...dir) || 100;
  const az0 = Math.atan2(dir[1], dir[0]), el0 = Math.asin(Math.max(-1, Math.min(1, dir[2] / dist)));
  const cen: Vec3 = [0, 1, 2].map((k) => input.world.reduce((a, w) => a + w[k], 0) / n) as Vec3;
  let best: { p: number[]; cost: number } | null = null;
  // varios arranques: distancia y azimut distintos (el problema tiene mínimos locales si la vista inicial está muy lejos)
  for (const ds of [1, 0.6, 1.7])
    for (const da of [0, -30, 30]) {
      const az = az0 + da * D2R;
      const start = [cen[0] - Math.cos(el0) * Math.cos(az) * dist * ds, cen[1] - Math.cos(el0) * Math.sin(az) * dist * ds, cen[2] - Math.sin(el0) * dist * ds, az, el0];
      const res = lm(start, input);
      if (!best || res.cost < best.cost) best = res;
    }
  if (!best) return null;
  let p = best.p;
  // balanceo de la foto: se parte de la mejor cámara sin balanceo
  if (inp.fitRoll && n >= 4) {
    const r2 = lm([...p, 0], input);
    if (r2.cost < best.cost * 0.9) { p = r2.p; best = r2; }
  }
  // campo de visión: solo con ≥ 6 pares y si el error baja claramente (si no, queda el del visor)
  if (inp.fitFov && n >= 6) {
    const r3 = lm(p.length > 5 ? [...p, inp.fov] : [...p, 0, inp.fov], input);
    if (r3.cost < best.cost * 0.7) { p = r3.p; best = r3; }
  }
  const { f } = basis(p[3], p[4]);
  const t = (cen[0] - p[0]) * f[0] + (cen[1] - p[1]) * f[1] + (cen[2] - p[2]) * f[2];
  const rr = residuals(p, input);
  let sum = 0, mx = 0, wi = 0;
  for (let i = 0; i < n; i++) { const e = Math.hypot(rr[2 * i], rr[2 * i + 1]); sum += e; if (e > mx) { mx = e; wi = i; } }
  return { position: [p[0], p[1], p[2]], target: [p[0] + f[0] * t, p[1] + f[1] * t, p[2] + f[2] * t], errorPx: sum / n, maxErrorPx: mx, rollDeg: p.length > 5 ? p[5] : 0, fov: p.length > 6 ? p[6] : inp.fov, worst: { index: wi, errorPx: mx } };
}
