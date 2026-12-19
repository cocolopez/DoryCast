// Separa la malla de una arcada segmentada en una pieza por diente más una pieza de encía.
// Pura (sin three.js): trabaja con arreglos tipados. Las posiciones quedan en coordenadas originales
// del archivo, así que cada pieza se puede mover con la transformación del setup sin recentrar nada.
//
// Un triángulo se asigna a un diente si al menos 2 de sus 3 vértices tienen esa etiqueta; si no, va a
// la encía. Así no quedan agujeros entre las piezas (cada triángulo está en una sola).

export interface MeshPiece {
  /** FDI del diente; 0 = encía. */
  fdi: number;
  positions: Float32Array;
  /** Normales por vértice copiadas de la malla original (sombreado continuo entre piezas); null si no había. */
  normals: Float32Array | null;
  index: Uint32Array;
}

export interface SplitResult {
  teeth: Map<number, MeshPiece>;
  gum: MeshPiece;
}

/**
 * @param positions xyz por vértice
 * @param index     triángulos, o null = tripletas consecutivas
 * @param labels    etiqueta por vértice (FDI o 0)
 * @param normals   normales por vértice (opcional)
 * @param minTriangles dientes con menos triángulos se mandan a la encía (restos del pincel)
 */
export function splitTeeth(
  positions: Float32Array,
  index: Uint32Array | null,
  labels: Int16Array,
  normals: Float32Array | null = null,
  minTriangles = 8,
): SplitResult {
  const nTri = index ? index.length / 3 : positions.length / 9;
  const vi = (t: number, k: number): number => (index ? index[3 * t + k] : 3 * t + k);

  // 1. Pieza de cada triángulo
  const owner = new Int16Array(nTri);
  const counts = new Map<number, number>();
  for (let t = 0; t < nTri; t++) {
    const a = labels[vi(t, 0)], b = labels[vi(t, 1)], c = labels[vi(t, 2)];
    let o = 0;
    if (a === b || a === c) o = a;
    else if (b === c) o = b;
    owner[t] = o;
    if (o) counts.set(o, (counts.get(o) ?? 0) + 1);
  }
  for (let t = 0; t < nTri; t++) {
    const o = owner[t];
    if (o && (counts.get(o) ?? 0) < minTriangles) owner[t] = 0;
  }

  // 2. Armar cada pieza con vértices compactados
  const remap = new Int32Array(positions.length / 3);
  const builders = new Map<number, { verts: number[]; tris: number[]; stamp: Int32Array }>();
  const getB = (o: number) => {
    let b = builders.get(o);
    if (!b) {
      b = { verts: [], tris: [], stamp: new Int32Array(0) };
      builders.set(o, b);
    }
    return b;
  };
  // remap por pieza: se usa un mapa por pieza para no mezclar índices
  const maps = new Map<number, Map<number, number>>();
  void remap;
  for (let t = 0; t < nTri; t++) {
    const o = owner[t];
    const b = getB(o);
    let m = maps.get(o);
    if (!m) {
      m = new Map();
      maps.set(o, m);
    }
    for (let k = 0; k < 3; k++) {
      const v = vi(t, k);
      let nv = m.get(v);
      if (nv === undefined) {
        nv = b.verts.length;
        b.verts.push(v);
        m.set(v, nv);
      }
      b.tris.push(nv);
    }
  }

  const build = (fdi: number): MeshPiece => {
    const b = builders.get(fdi);
    if (!b) return { fdi, positions: new Float32Array(0), normals: null, index: new Uint32Array(0) };
    const pos = new Float32Array(b.verts.length * 3);
    const nor = normals ? new Float32Array(b.verts.length * 3) : null;
    b.verts.forEach((v, i) => {
      pos[3 * i] = positions[3 * v];
      pos[3 * i + 1] = positions[3 * v + 1];
      pos[3 * i + 2] = positions[3 * v + 2];
      if (nor && normals) {
        nor[3 * i] = normals[3 * v];
        nor[3 * i + 1] = normals[3 * v + 1];
        nor[3 * i + 2] = normals[3 * v + 2];
      }
    });
    return { fdi, positions: pos, normals: nor, index: Uint32Array.from(b.tris) };
  };

  const teeth = new Map<number, MeshPiece>();
  for (const fdi of [...builders.keys()].filter((k) => k !== 0).sort((a, b) => a - b)) teeth.set(fdi, build(fdi));
  return { teeth, gum: build(0) };
}

/**
 * ¿Los triángulos de la malla miran hacia adentro? Se compara con la dirección oclusal: en una arcada
 * bien orientada, la superficie de masticación y la encía (casi toda el área) miran hacia la oclusión.
 * (Un chequeo por diente no sirve: las piezas son cáscaras abiertas.)
 */
export function windingIsInward(positions: Float32Array, index: Uint32Array | null, occlusal: [number, number, number]): boolean {
  const nTri = index ? index.length / 3 : positions.length / 9;
  let s = 0;
  for (let t = 0; t < nTri; t++) {
    const a = 3 * (index ? index[3 * t] : 3 * t), b = 3 * (index ? index[3 * t + 1] : 3 * t + 1), c = 3 * (index ? index[3 * t + 2] : 3 * t + 2);
    const ux = positions[b] - positions[a], uy = positions[b + 1] - positions[a + 1], uz = positions[b + 2] - positions[a + 2];
    const vx = positions[c] - positions[a], vy = positions[c + 1] - positions[a + 1], vz = positions[c + 2] - positions[a + 2];
    s += (uy * vz - uz * vy) * occlusal[0] + (uz * vx - ux * vz) * occlusal[1] + (ux * vy - uy * vx) * occlusal[2];
  }
  return s < 0;
}

/** Da vuelta el sentido de los triángulos de una pieza. */
export function flipWinding(piece: MeshPiece): void {
  const ix = piece.index;
  for (let t = 0; t < ix.length; t += 3) {
    const tmp = ix[t + 1];
    ix[t + 1] = ix[t + 2];
    ix[t + 2] = tmp;
  }
}
