// Carga por partes de un DICOM multiframe enorme (por ejemplo un CBCT de Planmeca: 1 archivo de ~570 MB).
//
// Leer todo el archivo de golpe en un teléfono falla (memoria / NotReadableError) y además el volumen completo
// no entra. Acá se lee primero la cabecera, y después **un corte por vez**, reduciendo cada uno (promedio de
// bloques k×k en el plano y, si hace falta, salteando cortes) hasta que el volumen quede en MAX_VOX vóxeles.
// Solo sirve para 16 bits sin comprimir y little endian; con otro formato devuelve null y se usa el camino normal.

import { DicomSlice, parseDicomHeader } from "./dicom";

/** Desde este tamaño se usa la lectura por partes. */
export const BIG_FILE = 64 * 1024 * 1024;
/** Vóxeles máximos del volumen resultante (Int16 → 2 bytes cada uno). */
export const MAX_VOX = 80_000_000;
const HEAD = 8 * 1024 * 1024;

export interface Steps {
  /** Reducción en el plano (cada k×k píxeles se promedian). */
  xy: number;
  /** Se toma un corte de cada `z`. */
  z: number;
}

/** Elige la reducción más suave que deja el volumen por debajo de `maxVox`. */
export function chooseSteps(rows: number, cols: number, frames: number, maxVox = MAX_VOX): Steps {
  const options: Steps[] = [{ xy: 1, z: 1 }, { xy: 2, z: 1 }, { xy: 2, z: 2 }, { xy: 3, z: 2 }, { xy: 3, z: 3 }, { xy: 4, z: 3 }, { xy: 4, z: 4 }, { xy: 6, z: 6 }, { xy: 8, z: 8 }];
  for (const o of options) {
    if (Math.floor(rows / o.xy) * Math.floor(cols / o.xy) * Math.ceil(frames / o.z) <= maxVox) return o;
  }
  return options[options.length - 1];
}

/** Promedia bloques k×k (descarta el resto de los bordes). */
export function downsampleFrame(px: Int16Array | Uint16Array, rows: number, cols: number, k: number): Int16Array | Uint16Array {
  if (k === 1) return px;
  const r = Math.floor(rows / k), c = Math.floor(cols / k);
  const out = px instanceof Int16Array ? new Int16Array(r * c) : new Uint16Array(r * c);
  const div = k * k;
  for (let i = 0; i < r; i++) {
    for (let j = 0; j < c; j++) {
      let sum = 0;
      for (let a = 0; a < k; a++) {
        const row = (i * k + a) * cols + j * k;
        for (let b = 0; b < k; b++) sum += px[row + b];
      }
      out[i * c + j] = Math.round(sum / div);
    }
  }
  return out;
}

export interface BigResult {
  slices: DicomSlice[];
  notes: string[];
}

/**
 * @param read lee un trozo del archivo (con reintentos); se inyecta para poder probarlo.
 * @returns null si el archivo no es un multiframe sin comprimir de 16 bits (se usa el camino normal).
 */
export async function loadBigMultiframe(
  file: Blob & { name?: string },
  read: (part: Blob) => Promise<ArrayBuffer>,
  onProgress?: (done: number, total: number) => void,
  maxVox = MAX_VOX,
): Promise<BigResult | null> {
  const name = file.name ?? "archivo";
  let head: DicomSlice[];
  try {
    head = parseDicomHeader(await read(file.slice(0, Math.min(file.size, HEAD))), name);
  } catch {
    return null;
  }
  if (head.length < 2 || head[0].pixelOffset === undefined) return null;
  const { rows, cols, signed } = head[0];
  const n = rows * cols;
  const last = head[head.length - 1].pixelOffset as number;
  if (last + n * 2 > file.size) throw new Error(`${name}: archivo cortado (faltan datos de píxeles).`);
  const st = chooseSteps(rows, cols, head.length, maxVox);
  const slices: DicomSlice[] = [];
  const total = Math.ceil(head.length / st.z);
  for (let f = 0, done = 0; f < head.length; f += st.z, done++) {
    onProgress?.(done, total);
    const h = head[f];
    const off = h.pixelOffset as number;
    const buf = await read(file.slice(off, off + n * 2));
    const raw = signed ? new Int16Array(buf) : new Uint16Array(buf);
    const px = downsampleFrame(raw, rows, cols, st.xy);
    slices.push({
      ...h,
      rows: Math.floor(rows / st.xy),
      cols: Math.floor(cols / st.xy),
      spacing: [h.spacing[0] * st.xy, h.spacing[1] * st.xy],
      pixels: px,
      pixelOffset: undefined,
    });
  }
  const notes: string[] = [];
  if (st.xy > 1 || st.z > 1) {
    notes.push(`el archivo es muy grande (${cols}×${rows}×${head.length}); para que entre en la memoria se redujo la resolución (1/${st.xy} en el plano${st.z > 1 ? `, 1 de cada ${st.z} cortes` : ""}).`);
  }
  return { slices, notes };
}
