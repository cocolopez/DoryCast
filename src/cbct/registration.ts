// Registro rígido CBCT → modelos de escaneo: por pares de puntos (Horn) y afinado ICP contra la malla del modelo.

import { Matrix4, Vector3 } from "three";
import type { MeshBVH } from "three-mesh-bvh";
import { V3 } from "./volume";

/** Autovector del mayor autovalor de una matriz simétrica 4×4 (Jacobi). */
function topEigenvector(a: number[][]): number[] {
  const n = 4;
  const m = a.map((r) => r.slice());
  const v = [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]];
  for (let sweep = 0; sweep < 60; sweep++) {
    let off = 0;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) off += m[p][q] * m[p][q];
    if (off < 1e-24) break;
    for (let p = 0; p < n; p++)
      for (let q = p + 1; q < n; q++) {
        if (Math.abs(m[p][q]) < 1e-30) continue;
        const th = (m[q][q] - m[p][p]) / (2 * m[p][q]);
        const t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1));
        const c = 1 / Math.sqrt(t * t + 1), s = t * c;
        for (let k = 0; k < n; k++) {
          const kp = m[k][p], kq = m[k][q];
          m[k][p] = c * kp - s * kq;
          m[k][q] = s * kp + c * kq;
        }
        for (let k = 0; k < n; k++) {
          const pk = m[p][k], qk = m[q][k];
          m[p][k] = c * pk - s * qk;
          m[q][k] = s * pk + c * qk;
        }
        for (let k = 0; k < n; k++) {
          const kp = v[k][p], kq = v[k][q];
          v[k][p] = c * kp - s * kq;
          v[k][q] = s * kp + c * kq;
        }
      }
  }
  let best = 0;
  for (let i = 1; i < n; i++) if (m[i][i] > m[best][best]) best = i;
  return [v[0][best], v[1][best], v[2][best], v[3][best]];
}

/** Transformación rígida (rotación + traslación, sin escala) que lleva `src` sobre `dst` con mínimos cuadrados (método de Horn). */
export function fitRigid(src: V3[], dst: V3[], weights?: number[]): Matrix4 {
  const n = src.length;
  if (n < 3 || dst.length !== n) throw new Error("hacen falta al menos 3 pares de puntos.");
  const w = weights ?? new Array(n).fill(1);
  const W = w.reduce((a, b) => a + b, 0);
  const cs = [0, 0, 0], cd = [0, 0, 0];
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) { cs[k] += (w[i] * src[i][k]) / W; cd[k] += (w[i] * dst[i][k]) / W; }
  const S = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let i = 0; i < n; i++)
    for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) S[a][b] += w[i] * (src[i][a] - cs[a]) * (dst[i][b] - cd[b]);
  const [Sxx, Sxy, Sxz] = S[0], [Syx, Syy, Syz] = S[1], [Szx, Szy, Szz] = S[2];
  const N = [
    [Sxx + Syy + Szz, Syz - Szy, Szx - Sxz, Sxy - Syx],
    [Syz - Szy, Sxx - Syy - Szz, Sxy + Syx, Szx + Sxz],
    [Szx - Sxz, Sxy + Syx, -Sxx + Syy - Szz, Syz + Szy],
    [Sxy - Syx, Szx + Sxz, Syz + Szy, -Sxx - Syy + Szz],
  ];
  const [qw, qx, qy, qz] = topEigenvector(N);
  const nq = Math.hypot(qw, qx, qy, qz) || 1;
  const [a, b, c, d] = [qw / nq, qx / nq, qy / nq, qz / nq];
  const R = [
    1 - 2 * (c * c + d * d), 2 * (b * c - a * d), 2 * (b * d + a * c),
    2 * (b * c + a * d), 1 - 2 * (b * b + d * d), 2 * (c * d - a * b),
    2 * (b * d - a * c), 2 * (c * d + a * b), 1 - 2 * (b * b + c * c),
  ];
  const t = [0, 1, 2].map((r) => cd[r] - (R[3 * r] * cs[0] + R[3 * r + 1] * cs[1] + R[3 * r + 2] * cs[2]));
  const m = new Matrix4();
  m.set(R[0], R[1], R[2], t[0], R[3], R[4], R[5], t[1], R[6], R[7], R[8], t[2], 0, 0, 0, 1);
  return m;
}

export function rmsError(m: Matrix4, src: V3[], dst: V3[]): number {
  let s = 0;
  const p = new Vector3();
  for (let i = 0; i < src.length; i++) {
    p.set(src[i][0], src[i][1], src[i][2]).applyMatrix4(m);
    s += (p.x - dst[i][0]) ** 2 + (p.y - dst[i][1]) ** 2 + (p.z - dst[i][2]) ** 2;
  }
  return Math.sqrt(s / src.length);
}

export interface IcpResult {
  /** Matriz acumulada (de `src` a coordenadas del modelo). */
  matrix: Matrix4;
  rms: number;
  iterations: number;
  /** Fracción de puntos que se usaron (los más cercanos). */
  used: number;
}

/**
 * ICP punto-a-superficie: transforma `points` con `init`, busca el punto más cercano del modelo (BVH), descarta los más lejanos
 * que `maxDist` y los peores (recorte `trim`), y ajusta una transformación rígida; repite hasta que converge.
 */
export function icp(points: V3[], bvh: MeshBVH, init: Matrix4, opt: { maxDist?: number; trim?: number; iterations?: number } = {}): IcpResult {
  const maxDist = opt.maxDist ?? 3, trim = opt.trim ?? 0.8, maxIt = opt.iterations ?? 30;
  let M = init.clone();
  const tgt = { point: new Vector3(), distance: 0, faceIndex: 0 };
  const p = new Vector3();
  let rms = Infinity, used = 0, it = 0;
  for (; it < maxIt; it++) {
    const src: V3[] = [], dst: V3[] = [], dist: number[] = [];
    for (const q of points) {
      p.set(q[0], q[1], q[2]).applyMatrix4(M);
      const h = bvh.closestPointToPoint(p, tgt as never, 0, maxDist);
      if (!h) continue;
      src.push(q);
      dst.push([h.point.x, h.point.y, h.point.z]);
      dist.push(h.distance);
    }
    if (src.length < 10) break;
    const order = dist.map((d, i) => [d, i]).sort((a, b) => a[0] - b[0]).slice(0, Math.max(10, Math.floor(src.length * trim))).map((x) => x[1]);
    const s2 = order.map((i) => src[i]), d2 = order.map((i) => dst[i]);
    const next = fitRigid(s2, d2);
    const r = rmsError(next, s2, d2);
    used = order.length / points.length;
    const improved = rms - r;
    M = next;
    rms = r;
    if (improved >= 0 && improved < 1e-5) { it++; break; }
  }
  return { matrix: M, rms, iterations: it, used };
}
