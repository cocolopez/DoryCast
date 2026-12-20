// Bracket propio del usuario (STL de su marca) para usar en lugar del genérico.
//
// Convención del sistema local de un bracket (la misma que el genérico): origen en el centro de la base, +X = dirección de la
// ranura, +Y = hacia oclusal/incisal, +Z = hacia afuera del diente (la base queda en Z = 0). Como los STL de fabricantes vienen
// en cualquier orientación, `normalizeBracket` permite girarlo en pasos de 90° sobre cada eje y lo recentra; el panel muestra el
// resultado en el visor para confirmarlo. El torque ya viene "cocinado" en la pieza real, así que no se vuelve a aplicar.

import type { BracketMesh } from "./brackets";

/** Lee un STL binario o ASCII y suelda vértices idénticos. Devuelve null si no hay triángulos. */
export function parseStlMesh(buf: ArrayBuffer): BracketMesh | null {
  const dv = new DataView(buf);
  const raw: number[] = [];
  const n = buf.byteLength >= 84 ? dv.getUint32(80, true) : 0;
  if (buf.byteLength >= 84 && 84 + n * 50 === buf.byteLength) {
    for (let t = 0; t < n; t++) for (let v = 0; v < 3; v++) for (let k = 0; k < 3; k++) raw.push(dv.getFloat32(84 + t * 50 + 12 + v * 12 + k * 4, true));
  } else {
    const text = new TextDecoder().decode(buf);
    const re = /vertex\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) raw.push(Number(m[1]), Number(m[2]), Number(m[3]));
  }
  if (raw.length < 9 || raw.length % 9 !== 0 || raw.some((x) => !Number.isFinite(x))) return null;
  const map = new Map<string, number>();
  const positions: number[] = [];
  const index: number[] = [];
  for (let i = 0; i < raw.length; i += 3) {
    const key = `${raw[i].toFixed(4)},${raw[i + 1].toFixed(4)},${raw[i + 2].toFixed(4)}`;
    let id = map.get(key);
    if (id === undefined) {
      id = positions.length / 3;
      positions.push(raw[i], raw[i + 1], raw[i + 2]);
      map.set(key, id);
    }
    index.push(id);
  }
  // triángulos degenerados fuera
  const idx: number[] = [];
  for (let t = 0; t < index.length; t += 3) if (index[t] !== index[t + 1] && index[t + 1] !== index[t + 2] && index[t] !== index[t + 2]) idx.push(index[t], index[t + 1], index[t + 2]);
  return idx.length ? { positions, index: idx } : null;
}

export interface BracketOrientation {
  /** Giros en pasos de 90° (0–3) alrededor de X, Y y Z, aplicados en ese orden. */
  rx: number;
  ry: number;
  rz: number;
}

export interface CustomBracket {
  name: string;
  mesh: BracketMesh;
  /** Ancho (a lo largo de la ranura) y alto (oclusogingival) en mm. */
  width: number;
  height: number;
  thickness: number;
}

function rot90(p: number[], axis: 0 | 1 | 2, times: number): void {
  const a = (axis + 1) % 3, b = (axis + 2) % 3;
  for (let i = 0; i < p.length; i += 3)
    for (let t = 0; t < (((times % 4) + 4) % 4); t++) {
      const u = p[i + a], v = p[i + b];
      p[i + a] = -v;
      p[i + b] = u;
    }
}

/** Gira, apoya la base en Z = 0 y centra en X e Y. Si el giro invierte la orientación de las caras no hay problema: los pasos de 90° son propios. */
export function normalizeBracket(name: string, src: BracketMesh, o: BracketOrientation = { rx: 0, ry: 0, rz: 0 }): CustomBracket {
  const positions = src.positions.slice();
  rot90(positions, 0, o.rx);
  rot90(positions, 1, o.ry);
  rot90(positions, 2, o.rz);
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], positions[i + k]); hi[k] = Math.max(hi[k], positions[i + k]); }
  const cx = (lo[0] + hi[0]) / 2, cy = (lo[1] + hi[1]) / 2;
  for (let i = 0; i < positions.length; i += 3) { positions[i] -= cx; positions[i + 1] -= cy; positions[i + 2] -= lo[2]; }
  return { name, mesh: { positions, index: src.index.slice() }, width: hi[0] - lo[0], height: hi[1] - lo[1], thickness: hi[2] - lo[2] };
}

// ---------- guardado en el caso ----------

export interface CustomSave {
  name: string;
  o: BracketOrientation;
  /** Posiciones (Float32) e índices (Uint32) en base64: es el STL original, sin normalizar. */
  positions: string;
  index: string;
}

const toB64 = (b: Uint8Array): string => {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
};
const fromB64 = (s: string): Uint8Array => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export function encodeCustom(name: string, mesh: BracketMesh, o: BracketOrientation): CustomSave {
  const p = Float32Array.from(mesh.positions), i = Uint32Array.from(mesh.index);
  return { name, o: { ...o }, positions: toB64(new Uint8Array(p.buffer)), index: toB64(new Uint8Array(i.buffer)) };
}

export function decodeCustom(c: CustomSave): { name: string; mesh: BracketMesh; o: BracketOrientation } {
  const pb = fromB64(c.positions), ib = fromB64(c.index);
  return {
    name: c.name,
    o: { rx: c.o?.rx ?? 0, ry: c.o?.ry ?? 0, rz: c.o?.rz ?? 0 },
    mesh: { positions: Array.from(new Float32Array(pb.buffer, pb.byteOffset, pb.byteLength / 4)), index: Array.from(new Uint32Array(ib.buffer, ib.byteOffset, ib.byteLength / 4)) },
  };
}
