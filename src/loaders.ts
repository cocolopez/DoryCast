// Carga de modelos .STL / .PLY (escáner intraoral o escaneo de yesos).
//
// Se usan los lectores de three.js (binario y ASCII). Todo el procesamiento
// es local: los modelos del paciente nunca salen de la computadora.

import { BufferAttribute, BufferGeometry } from "three";
import { STLLoader } from "three/examples/jsm/loaders/STLLoader.js";
import { PLYLoader } from "three/examples/jsm/loaders/PLYLoader.js";
import { mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";

export type Arch = "upper" | "lower";

export interface LoadedModel {
  geometry: BufferGeometry;
  format: "stl" | "ply";
  triangles: number;
  hasColors: boolean;
}

/** Extensión en minúsculas sin el punto ("" si no tiene). */
export function extensionOf(fileName: string): string {
  const i = fileName.lastIndexOf(".");
  return i < 0 ? "" : fileName.slice(i + 1).toLowerCase();
}

/**
 * STL binario rápido: lee los triángulos y suelda vértices con una tabla hash abierta sobre coordenadas cuantizadas (1e-4 mm).
 * Es varias veces más rápido que `STLLoader` + `mergeVertices` con modelos de ~1 millón de triángulos. Devuelve null si el
 * archivo no es un STL binario válido (por ejemplo, uno ASCII), y entonces se usa el camino general.
 */
export function parseBinaryStlFast(buffer: ArrayBuffer): BufferGeometry | null {
  if (buffer.byteLength < 84) return null;
  const dv = new DataView(buffer);
  const n = dv.getUint32(80, true);
  if (n === 0 || 84 + n * 50 !== buffer.byteLength) return null;
  const cap = 1 << Math.ceil(Math.log2(n * 3 * 1.6 + 16)); // tabla de potencia de 2, carga < 0,63
  const table = new Int32Array(cap).fill(-1);
  let positions = new Float32Array(Math.min(n * 3, 1 << 20) * 3);
  let count = 0;
  const index = new Uint32Array(n * 3);
  const q = 1e4;
  for (let t = 0; t < n; t++) {
    const base = 84 + t * 50 + 12;
    for (let v = 0; v < 3; v++) {
      const o = base + v * 12;
      const x = dv.getFloat32(o, true), y = dv.getFloat32(o + 4, true), z = dv.getFloat32(o + 8, true);
      if (!Number.isFinite(x + y + z)) return null;
      const ix = Math.round(x * q) | 0, iy = Math.round(y * q) | 0, iz = Math.round(z * q) | 0;
      let h = (Math.imul(ix, 73856093) ^ Math.imul(iy, 19349663) ^ Math.imul(iz, 83492791)) & (cap - 1);
      let found = -1;
      while (true) {
        const e = table[h];
        if (e < 0) break;
        const p3 = e * 3;
        if (Math.round(positions[p3] * q) === ix && Math.round(positions[p3 + 1] * q) === iy && Math.round(positions[p3 + 2] * q) === iz) { found = e; break; }
        h = (h + 1) & (cap - 1);
      }
      if (found < 0) {
        if ((count + 1) * 3 > positions.length) {
          const grown = new Float32Array(Math.min(n * 9, positions.length * 2));
          grown.set(positions);
          positions = grown;
        }
        positions[count * 3] = x;
        positions[count * 3 + 1] = y;
        positions[count * 3 + 2] = z;
        table[h] = count;
        found = count++;
      }
      index[t * 3 + v] = found;
    }
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(positions.slice(0, count * 3), 3));
  g.setIndex(new BufferAttribute(index, 1));
  return g;
}

export function parseModel(buffer: ArrayBuffer, fileName: string): LoadedModel {
  const ext = extensionOf(fileName);
  let geometry: BufferGeometry;
  const fast = ext === "stl" ? parseBinaryStlFast(buffer) : null;
  if (fast) {
    geometry = fast;
    geometry.computeVertexNormals();
  } else if (ext === "stl") {
    geometry = new STLLoader().parse(buffer);
    // Los STL traen vértices repetidos por triángulo y a veces normales nulas:
    // se sueldan los vértices y se recalculan las normales (sombreado suave,
    // menos memoria y un BVH más rápido).
    geometry.deleteAttribute("normal");
    geometry = mergeVertices(geometry, 1e-4);
    geometry.computeVertexNormals();
  } else if (ext === "ply") geometry = new PLYLoader().parse(buffer);
  else throw new Error(`Formato no soportado: .${ext || "?"} (use .stl o .ply)`);

  if (!geometry.getAttribute("position") || geometry.getAttribute("position").count === 0) {
    throw new Error("El archivo no contiene geometría");
  }
  if (!geometry.getAttribute("normal")) geometry.computeVertexNormals();
  geometry.computeBoundingBox();

  const position = geometry.getAttribute("position");
  const triangles = geometry.index ? geometry.index.count / 3 : position.count / 3;
  return { geometry, format: ext as "stl" | "ply", triangles, hasColors: !!geometry.getAttribute("color") };
}

/**
 * Decide a qué arcada asignar un archivo recién abierto: primero por el nombre
 * (sup/upper/max → superior; inf/lower/mand → inferior); si no hay pista,
 * va a la primera arcada libre.
 */
export function guessArch(fileName: string, hasUpper: boolean, hasLower: boolean): Arch {
  const n = fileName.toLowerCase();
  if (/(lower|inferior|mandib|\binf\b|_inf|-inf|mand)/.test(n)) return "lower";
  if (/(upper|superior|maxil|\bsup\b|_sup|-sup|\bmax\b|_max|-max)/.test(n)) return "upper";
  if (!hasUpper) return "upper";
  if (!hasLower) return "lower";
  return "upper";
}
