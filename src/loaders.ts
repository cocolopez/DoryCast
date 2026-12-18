// Carga de modelos .STL / .PLY (escáner intraoral o escaneo de yesos).
//
// Se usan los lectores de three.js (binario y ASCII). Todo el procesamiento
// es local: los modelos del paciente nunca salen de la computadora.

import { BufferGeometry } from "three";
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

export function parseModel(buffer: ArrayBuffer, fileName: string): LoadedModel {
  const ext = extensionOf(fileName);
  let geometry: BufferGeometry;
  if (ext === "stl") {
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
