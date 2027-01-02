// Telerradiografía lateral generada desde el CBCT: suma de la atenuación a lo largo del eje izquierda-derecha del paciente.
//
// La escala sale del propio volumen (tamaño de vóxel), así que la imagen ya queda calibrada en mm y sin magnificación
// (una radiografía real tiene 5–10 % de aumento según la distancia; esta, ninguno). No reemplaza una telerradiografía
// calibrada de un equipo: es una proyección de rayos paralelos de lo que entró en el campo de visión del estudio.

import type { Volume } from "./volume";

export interface LateralOptions {
  /** hacia qué lado de la imagen mira el paciente (por defecto derecha, como en la mayoría de los trazados) */
  facing?: "right" | "left";
  /** lado mayor máximo de la imagen en píxeles */
  maxSide?: number;
  /** paso de integración mínimo (mm) */
  stepMm?: number;
  onProgress?: (fraction: number) => void;
}

export interface LateralImage {
  w: number;
  h: number;
  /** escala de grises, hueso claro */
  gray: Uint8ClampedArray;
  /** mm por píxel (calibración exacta) */
  mmPerPx: number;
  /** campo de visión que entró en la imagen (mm) */
  fovYmm: number;
  fovZmm: number;
}

/** Atenuación relativa de un vóxel: aire 0, agua 1, hueso 2 o más. */
export const attenuation = (hu: number): number => (hu <= -1000 ? 0 : (hu + 1000) / 1000);

export async function lateralCeph(v: Volume, o: LateralOptions = {}): Promise<LateralImage> {
  const maxSide = o.maxSide ?? 1024;
  const vox = Math.min(v.sx, v.sy, v.sz);
  const step = Math.max(o.stepMm ?? 0.5, vox);
  const ly = v.max[1] - v.min[1], lz = v.max[2] - v.min[2];
  if (!(ly > 5) || !(lz > 5)) throw new Error("El volumen es demasiado chico para generar la lateral.");
  const mm = Math.max(vox, Math.max(ly, lz) / maxSide);
  const w = Math.max(2, Math.ceil(ly / mm)), h = Math.max(2, Math.ceil(lz / mm));
  const lx = v.max[0] - v.min[0];
  const nSteps = Math.max(1, Math.ceil(lx / step));
  // derivadas en espacio de vóxel de un paso en x, y, z del paciente
  const f = v.fromPatient;
  const at = (px: number, py: number, pz: number): [number, number, number] => [
    f[0] * px + f[4] * py + f[8] * pz + f[12], f[1] * px + f[5] * py + f[9] * pz + f[13], f[2] * px + f[6] * py + f[10] * pz + f[14],
  ];
  const o0 = at(v.min[0], 0, 0), ox = at(v.min[0] + step, 0, 0);
  const dx: [number, number, number] = [ox[0] - o0[0], ox[1] - o0[1], ox[2] - o0[2]];
  const sum = new Float32Array(w * h);
  const { nx, ny, nz, data } = v;
  const facingRight = (o.facing ?? "right") === "right";
  for (let row = 0; row < h; row++) {
    const pz = v.max[2] - (row + 0.5) * mm;
    for (let col = 0; col < w; col++) {
      // en LPS el eje y crece hacia atrás: con el paciente mirando a la derecha, la cara (y chico) va a la derecha
      const t = (col + 0.5) * mm;
      const py = facingRight ? v.max[1] - t : v.min[1] + t;
      const b = at(v.min[0], py, pz);
      let s = 0;
      for (let k = 0; k < nSteps; k++) {
        const i = Math.round(b[0] + dx[0] * k), j = Math.round(b[1] + dx[1] * k), kk = Math.round(b[2] + dx[2] * k);
        if (i < 0 || j < 0 || kk < 0 || i >= nx || j >= ny || kk >= nz) continue;
        s += attenuation(data[i + nx * (j + ny * kk)]);
      }
      sum[row * w + col] = s * step;
    }
    if (row % 32 === 31) { o.onProgress?.((row + 1) / h); await new Promise((r) => setTimeout(r, 0)); }
  }
  // ventana: percentiles sobre los píxeles con algo de masa
  const vals = Array.from(sum).filter((x) => x > 0.5).sort((a, b) => a - b);
  const lo = vals.length ? vals[Math.floor(vals.length * 0.02)] : 0;
  const hi = vals.length ? vals[Math.min(vals.length - 1, Math.floor(vals.length * 0.995))] : 1;
  const gray = new Uint8ClampedArray(w * h);
  for (let i = 0; i < gray.length; i++) gray[i] = hi > lo ? ((sum[i] - lo) / (hi - lo)) * 255 : 0;
  o.onProgress?.(1);
  return { w, h, gray, mmPerPx: mm, fovYmm: ly, fovZmm: lz };
}
