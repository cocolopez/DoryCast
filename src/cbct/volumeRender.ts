// Vista de volumen del CBCT por trazado de rayos en CPU (sin WebGL, así funciona igual en Windows, Android y en las pruebas).
//
// El volumen se reduce a un cubo de bytes (HU llevados a 0-255 entre `lo` y `hi`) de hasta `maxDim` vóxeles por lado y se lo recorre
// con rayos paralelos desde cualquier dirección. Tres modos:
//  · «rayos X»: suma la densidad a lo largo del rayo (como una radiografía; se ven las raíces y el hueso por transparencia);
//  · «volumen»: composición de adelante hacia atrás con una rampa de opacidad por HU y sombreado por gradiente (hueso y dientes sólidos);
//  · «MIP»: la densidad máxima de cada rayo.
// Los ejes son los del volumen (i = derecha de la imagen, k = arriba): de frente se ve igual que el corte coronal.

import { Volume } from "./volume";

export interface VrVolume {
  nx: number; ny: number; nz: number;
  /** mm por vóxel reducido. */
  sx: number; sy: number; sz: number;
  data: Uint8Array;
  lo: number; hi: number;
}

export const VR_LO = -300;
export const VR_HI = 2700;

/** Reduce el volumen a bytes (promedio por cajas) para recorrerlo rápido. */
export function prepareVr(vol: Volume, maxDim = 160, lo = VR_LO, hi = VR_HI): VrVolume {
  const f = Math.max(1, Math.ceil(Math.max(vol.nx, vol.ny, vol.nz) / maxDim));
  const nx = Math.max(1, Math.floor(vol.nx / f)), ny = Math.max(1, Math.floor(vol.ny / f)), nz = Math.max(1, Math.floor(vol.nz / f));
  const out = new Uint8Array(nx * ny * nz);
  const k = 255 / (hi - lo);
  for (let z = 0; z < nz; z++)
    for (let y = 0; y < ny; y++)
      for (let x = 0; x < nx; x++) {
        let sum = 0, cnt = 0;
        for (let dz = 0; dz < f; dz++)
          for (let dy = 0; dy < f; dy++)
            for (let dx = 0; dx < f; dx++) {
              sum += vol.data[(x * f + dx) + vol.nx * ((y * f + dy) + vol.ny * (z * f + dz))];
              cnt++;
            }
        const v = ((sum / cnt) - lo) * k;
        out[x + nx * (y + ny * z)] = v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
      }
  return { nx, ny, nz, sx: vol.sx * f, sy: vol.sy * f, sz: vol.sz * f, data: out, lo, hi };
}

export type VrMode = "xray" | "volume" | "mip";

export interface VrPreset {
  label: string;
  mode: VrMode;
  /** HU donde empieza a verse (opacidad 0) y donde llega a opaco. */
  from: number;
  to: number;
  /** Opacidad máxima por muestra (solo «volumen»). */
  alpha: number;
  /** Color (RGB 0-255) del material. */
  color: [number, number, number];
  /** Pinta según la densidad (HU) en vez de un solo color: esponjoso azul/verde, cortical amarillo, esmalte naranja, metal magenta. */
  byDensity?: boolean;
}

/** Paradas de la escala de color por densidad (HU → RGB 0-255). Debe coincidir con `densityRamp` del sombreador de gpuVolume. */
export const DENSITY_STOPS: ReadonlyArray<readonly [number, number, number, number]> = [
  [0, 70, 100, 230], [450, 60, 200, 120], [850, 250, 220, 60], [1400, 255, 140, 50], [2200, 255, 250, 245], [3000, 235, 60, 205],
];

/** Color (RGB 0-255) de una densidad en HU, interpolado entre las paradas. */
export function densityColor(hu: number): [number, number, number] {
  const S = DENSITY_STOPS;
  if (hu <= S[0][0]) return [S[0][1], S[0][2], S[0][3]];
  for (let i = 1; i < S.length; i++) {
    if (hu <= S[i][0]) {
      const a = S[i - 1], b = S[i], t = (hu - a[0]) / (b[0] - a[0]);
      return [a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, a[3] + (b[3] - a[3]) * t];
    }
  }
  const e = S[S.length - 1];
  return [e[1], e[2], e[3]];
}

export const VR_PRESETS: Record<string, VrPreset> = {
  hueso: { label: "Hueso y dientes", mode: "volume", from: 350, to: 1300, alpha: 0.9, color: [236, 228, 205] },
  raices: { label: "Dientes y raíces", mode: "volume", from: 900, to: 1800, alpha: 0.95, color: [250, 244, 224] },
  rayosx: { label: "Rayos X (densidad)", mode: "xray", from: 150, to: 2000, alpha: 1, color: [255, 255, 255] },
  mip: { label: "Máxima densidad", mode: "mip", from: 150, to: 2300, alpha: 1, color: [255, 255, 255] },
  densidad: { label: "Color por densidad", mode: "volume", from: 250, to: 1100, alpha: 0.85, color: [236, 228, 205], byDensity: true },
  piel: { label: "Piel y tejido blando", mode: "volume", from: -150, to: 250, alpha: 0.35, color: [226, 180, 160] },
};

export interface VrView {
  /** Giro alrededor del eje vertical (grados) y cabeceo (grados). 0,0 = de frente. */
  yaw: number;
  pitch: number;
  /** 1 = el volumen entero entra en la imagen. */
  zoom: number;
}

export interface VrOptions {
  preset: VrPreset;
  view: VrView;
  /** Ajuste fino del umbral (HU) que se suma a `from` y `to`. */
  shift?: number;
  /** Tamaño de la imagen (cuadrada) en px. */
  size: number;
}

const rad = (d: number): number => (d * Math.PI) / 180;

/** Base de la cámara en mm del volumen: derecha, arriba y dirección de mirada. */
export function vrBasis(view: VrView): { right: [number, number, number]; up: [number, number, number]; dir: [number, number, number] } {
  const y = rad(view.yaw), p = rad(view.pitch);
  // De frente se mira hacia +j (la cara hacia la cámara está en j = 0); i a la derecha, k arriba.
  let right: [number, number, number] = [Math.cos(y), -Math.sin(y), 0];
  let dir: [number, number, number] = [Math.sin(y), Math.cos(y), 0];
  const up0: [number, number, number] = [0, 0, 1];
  // cabeceo: gira dir y up alrededor de `right`
  const dir2: [number, number, number] = [dir[0] * Math.cos(p) + up0[0] * Math.sin(p), dir[1] * Math.cos(p) + up0[1] * Math.sin(p), Math.sin(p) * 1];
  const up: [number, number, number] = [-dir[0] * Math.sin(p) + up0[0] * Math.cos(p), -dir[1] * Math.sin(p) + up0[1] * Math.cos(p), Math.cos(p)];
  dir = dir2;
  right = [right[0], right[1], right[2]];
  return { right, up, dir };
}

/** Dibuja el volumen. Devuelve la imagen RGBA `size × size`. */
export function renderVolume(v: VrVolume, o: VrOptions): Uint8ClampedArray {
  const n = o.size;
  const out = new Uint8ClampedArray(n * n * 4);
  const { right, up, dir } = vrBasis(o.view);
  const ex = v.nx * v.sx, ey = v.ny * v.sy, ez = v.nz * v.sz; // tamaño en mm
  const R = Math.hypot(ex, ey, ez) / 2;
  const cx = ex / 2, cy = ey / 2, cz = ez / 2;
  const half = R / Math.max(0.2, o.view.zoom);
  const stepMm = Math.min(v.sx, v.sy, v.sz) * 0.9;
  const steps = Math.ceil((2 * R) / stepMm);
  const sh = o.shift ?? 0;
  const k = 255 / (v.hi - v.lo);
  const t0 = Math.max(0, (o.preset.from + sh - v.lo) * k), t1 = Math.max(t0 + 1, (o.preset.to + sh - v.lo) * k);
  const mode = o.preset.mode;
  const [cr, cg, cb] = o.preset.color;
  const L: [number, number, number] = [-dir[0] * 0.5 + up[0] * 0.5 + right[0] * 0.3, -dir[1] * 0.5 + up[1] * 0.5 + right[1] * 0.3, -dir[2] * 0.5 + up[2] * 0.5 + right[2] * 0.3];
  const ll = Math.hypot(...L) || 1;
  const d = v.data, nx = v.nx, nxy = v.nx * v.ny;
  const at = (x: number, y: number, z: number): number => {
    const i = Math.floor(x / v.sx), j = Math.floor(y / v.sy), kk = Math.floor(z / v.sz);
    if (i < 0 || j < 0 || kk < 0 || i >= v.nx || j >= v.ny || kk >= v.nz) return 0;
    return d[i + nx * j + nxy * kk];
  };
  const raw = mode === "xray" ? new Float32Array(n * n) : null;
  let maxRaw = 0;
  for (let py = 0; py < n; py++)
    for (let px = 0; px < n; px++) {
      const a = ((px + 0.5) / n - 0.5) * 2 * half, b = (0.5 - (py + 0.5) / n) * 2 * half;
      let x = cx + right[0] * a + up[0] * b - dir[0] * R;
      let y = cy + right[1] * a + up[1] * b - dir[1] * R;
      let z = cz + right[2] * a + up[2] * b - dir[2] * R;
      const dx = dir[0] * stepMm, dy = dir[1] * stepMm, dz = dir[2] * stepMm;
      let acc = 0, r = 0, g = 0, bl = 0, trans = 1, mx = 0;
      for (let s = 0; s < steps; s++, x += dx, y += dy, z += dz) {
        if (x < 0 || y < 0 || z < 0 || x >= ex || y >= ey || z >= ez) continue;
        const val = at(x, y, z);
        if (val <= t0) continue;
        const w = Math.min(1, (val - t0) / (t1 - t0));
        if (mode === "xray") acc += w;
        else if (mode === "mip") { if (val > mx) mx = val; }
        else {
          const alpha = w * o.preset.alpha * Math.min(1, stepMm / 0.8 + 0.2);
          // gradiente (diferencias centrales) para el sombreado
          const gx = at(x + v.sx, y, z) - at(x - v.sx, y, z), gy = at(x, y + v.sy, z) - at(x, y - v.sy, z), gz = at(x, y, z + v.sz) - at(x, y, z - v.sz);
          const gl = Math.hypot(gx, gy, gz);
          let lam = 0.55;
          if (gl > 1e-6) lam = 0.35 + 0.65 * Math.max(0, (-(gx * L[0] + gy * L[1] + gz * L[2])) / (gl * ll));
          const c = alpha * trans;
          let sr = cr, sg = cg, sb = cb;
          if (o.preset.byDensity) [sr, sg, sb] = densityColor(v.lo + (val / 255) * (v.hi - v.lo));
          r += sr * lam * c; g += sg * lam * c; bl += sb * lam * c;
          trans *= 1 - alpha;
          if (trans < 0.03) break;
        }
      }
      const o4 = (py * n + px) * 4;
      if (mode === "xray") { raw![py * n + px] = acc; if (acc > maxRaw) maxRaw = acc; }
      else if (mode === "mip") { const gv = mx <= t0 ? 0 : Math.min(255, ((mx - t0) / (t1 - t0)) * 255); out[o4] = out[o4 + 1] = out[o4 + 2] = gv; out[o4 + 3] = 255; }
      else { out[o4] = r + 12 * trans; out[o4 + 1] = g + 16 * trans; out[o4 + 2] = bl + 28 * trans; out[o4 + 3] = 255; }
    }
  if (mode === "xray" && raw) {
    // contraste automático: la ruta más densa llega a blanco; curva suave para que se vean las zonas ralas (raíces)
    const sc = maxRaw > 0 ? 1 / maxRaw : 0;
    for (let i = 0; i < n * n; i++) {
      const g = Math.pow(raw[i] * sc, 0.75) * 255;
      out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = g; out[i * 4 + 3] = 255;
    }
  }
  return out;
}
