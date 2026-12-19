// STL binario a partir de mallas indexadas (mm). Sin dependencias.

export interface MeshData {
  positions: ArrayLike<number>;
  index: ArrayLike<number>;
}

export function toBinaryStl(meshes: MeshData[], header = "DoryCast"): Uint8Array {
  let tris = 0;
  for (const m of meshes) tris += m.index.length / 3;
  const buf = new ArrayBuffer(84 + tris * 50);
  const dv = new DataView(buf);
  for (let i = 0; i < Math.min(80, header.length); i++) dv.setUint8(i, header.charCodeAt(i) & 0x7f);
  dv.setUint32(80, tris, true);
  let off = 84;
  for (const m of meshes) {
    const p = m.positions, ix = m.index;
    for (let t = 0; t < ix.length; t += 3) {
      const a = 3 * ix[t], b = 3 * ix[t + 1], c = 3 * ix[t + 2];
      const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
      const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz) || 1;
      nx /= l; ny /= l; nz /= l;
      dv.setFloat32(off, nx, true); dv.setFloat32(off + 4, ny, true); dv.setFloat32(off + 8, nz, true);
      off += 12;
      for (const v of [a, b, c]) {
        dv.setFloat32(off, p[v], true); dv.setFloat32(off + 4, p[v + 1], true); dv.setFloat32(off + 8, p[v + 2], true);
        off += 12;
      }
      dv.setUint16(off, 0, true);
      off += 2;
    }
  }
  return new Uint8Array(buf);
}
