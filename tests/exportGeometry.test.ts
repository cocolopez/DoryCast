import { describe, expect, it } from "vitest";
import { inflateRawSync } from "node:zlib";
import { boundaryLoops, convexHull, offsetConvex, openEdges, signedArea, signedVolume, triangulatePolygon } from "../src/export/geometry";
import type { P2 } from "../src/export/geometry";
import { toBinaryStl } from "../src/export/stl";
import { crc32, makeZip } from "../src/export/zip";
import { cleanLabel, textBitmap } from "../src/export/font";

const triArea = (pts: P2[], t: number[]): number => {
  let a = 0;
  for (let i = 0; i < t.length; i += 3) a += signedArea([pts[t[i]], pts[t[i + 1]], pts[t[i + 2]]]);
  return a;
};

describe("lazos de borde", () => {
  // cuadrícula 4×4 de vértices (3×3 celdas), con la celda central quitada → borde exterior + agujero
  const idx = (i: number, j: number): number => j * 4 + i;
  const tris: number[] = [];
  for (let j = 0; j < 3; j++)
    for (let i = 0; i < 3; i++) {
      if (i === 1 && j === 1) continue;
      const a = idx(i, j), b = idx(i + 1, j), c = idx(i + 1, j + 1), d = idx(i, j + 1);
      tris.push(a, b, c, a, c, d);
    }
  const loops = boundaryLoops(tris, 16);

  it("encuentra el borde exterior y el del agujero", () => {
    expect(loops.length).toBe(2);
    expect(loops.map((l) => l.length).sort((a, b) => a - b)).toEqual([4, 12]);
  });

  it("el exterior va antihorario y el agujero horario (superficie a la izquierda)", () => {
    const xy = (v: number): P2 => [v % 4, Math.floor(v / 4)];
    const areas = loops.map((l) => signedArea(l.map(xy)));
    expect(areas.sort((a, b) => a - b)).toEqual([-1, 9]);
  });

  it("una malla cerrada no tiene bordes", () => {
    // tetraedro
    const t = [0, 2, 1, 0, 1, 3, 1, 2, 3, 2, 0, 3];
    expect(boundaryLoops(t, 4)).toEqual([]);
    expect(openEdges(t, 4)).toBe(0);
    expect(openEdges(t.slice(3), 4)).toBeGreaterThan(0);
  });
});

describe("triangulación de polígonos", () => {
  it("cuadrado, en ambos sentidos", () => {
    const sq: P2[] = [[0, 0], [2, 0], [2, 2], [0, 2]];
    expect(triArea(sq, triangulatePolygon(sq))).toBeCloseTo(4);
    const rev = sq.slice().reverse();
    expect(triArea(rev, triangulatePolygon(rev))).toBeCloseTo(-4);
  });

  it("herradura (cóncava): el área total coincide y no hay triángulos invertidos", () => {
    const pts: P2[] = [];
    const n = 60;
    for (let i = 0; i <= n; i++) {
      const t = (Math.PI * i) / n;
      pts.push([30 * Math.cos(t), 25 * Math.sin(t)]);
    }
    for (let i = n; i >= 0; i--) {
      const t = (Math.PI * i) / n;
      pts.push([18 * Math.cos(t), 13 * Math.sin(t)]);
    }
    const tr = triangulatePolygon(pts);
    expect(tr.length / 3).toBe(pts.length - 2);
    expect(triArea(pts, tr)).toBeCloseTo(signedArea(pts), 6);
    for (let i = 0; i < tr.length; i += 3) expect(signedArea([pts[tr[i]], pts[tr[i + 1]], pts[tr[i + 2]]])).toBeGreaterThan(0);
  });

  it("polígono dentado grande termina y cubre el área", () => {
    const pts: P2[] = [];
    const n = 3000;
    for (let i = 0; i < n; i++) {
      const t = (2 * Math.PI * i) / n;
      const r = 20 + (i % 2 ? 0.3 : -0.3) + 4 * Math.sin(5 * t);
      pts.push([r * Math.cos(t), r * Math.sin(t)]);
    }
    const tr = triangulatePolygon(pts);
    expect(tr.length / 3).toBe(n - 2);
    expect(Math.abs(triArea(pts, tr) - signedArea(pts))).toBeLessThan(1e-6 * Math.abs(signedArea(pts)));
  });
});

describe("casco y desplazamiento", () => {
  const pts: P2[] = [[0, 0], [10, 0], [10, 6], [0, 6], [5, 3], [2, 1]];
  it("casco convexo antihorario", () => {
    const h = convexHull(pts);
    expect(h.length).toBe(4);
    expect(signedArea(h)).toBeCloseTo(60);
  });
  it("offset: hacia afuera y hacia adentro", () => {
    const h = convexHull(pts);
    const out = offsetConvex(h, 1)!;
    expect(signedArea(out)).toBeCloseTo(12 * 8);
    const inn = offsetConvex(h, -1)!;
    expect(signedArea(inn)).toBeCloseTo(8 * 4);
    expect(offsetConvex(h, -4)).toBeNull();
  });
});

describe("volumen, STL, ZIP y letras", () => {
  const cube = {
    positions: [0, 0, 0, 2, 0, 0, 2, 2, 0, 0, 2, 0, 0, 0, 2, 2, 0, 2, 2, 2, 2, 0, 2, 2],
    index: [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 2, 3, 7, 2, 7, 6, 1, 2, 6, 1, 6, 5, 3, 0, 4, 3, 4, 7],
  };
  it("volumen de un cubo de 2", () => expect(signedVolume(cube.positions, cube.index)).toBeCloseTo(8));
  it("el cubo es cerrado", () => expect(openEdges(cube.index, 8)).toBe(0));

  it("STL binario: tamaño y cantidad de triángulos", () => {
    const stl = toBinaryStl([cube, cube]);
    expect(stl.length).toBe(84 + 24 * 50);
    expect(new DataView(stl.buffer).getUint32(80, true)).toBe(24);
  });

  it("ZIP: se puede leer de nuevo (CRC y contenido), comprimido o no", async () => {
    const a = new TextEncoder().encode("hola ".repeat(5000));
    const b = Uint8Array.from([1, 2, 3, 4, 5]);
    const z = await makeZip([{ name: "a.txt", data: a }, { name: "dir/b.bin", data: b }]);
    const dv = new DataView(z.buffer);
    // fin del directorio central
    const end = z.length - 22;
    expect(dv.getUint32(end, true)).toBe(0x06054b50);
    expect(dv.getUint16(end + 10, true)).toBe(2);
    let p = dv.getUint32(end + 16, true);
    const found: Record<string, Uint8Array> = {};
    for (let i = 0; i < 2; i++) {
      expect(dv.getUint32(p, true)).toBe(0x02014b50);
      const method = dv.getUint16(p + 10, true), crc = dv.getUint32(p + 16, true), csize = dv.getUint32(p + 20, true), usize = dv.getUint32(p + 24, true);
      const nl = dv.getUint16(p + 28, true), lo = dv.getUint32(p + 42, true);
      const name = new TextDecoder().decode(z.subarray(p + 46, p + 46 + nl));
      const ln = dv.getUint16(lo + 26, true);
      const raw = z.subarray(lo + 30 + ln, lo + 30 + ln + csize);
      const data = method === 8 ? new Uint8Array(inflateRawSync(raw)) : raw;
      expect(data.length).toBe(usize);
      expect(crc32(data)).toBe(crc);
      found[name] = data;
      p += 46 + nl;
    }
    expect(Array.from(found["dir/b.bin"])).toEqual([1, 2, 3, 4, 5]);
    expect(found["a.txt"].length).toBe(a.length);
    expect(z.length).toBeLessThan(a.length); // comprimió
  });

  it("CRC32 conocido", () => expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926));

  it("texto: limpia acentos y arma la matriz", () => {
    expect(cleanLabel("Sup ñandú 05/12")).toBe("SUP NANDU 05/12");
    const bm = textBitmap("A1");
    expect(bm.length).toBe(7);
    expect(bm[0].length).toBe(5 + 1 + 5);
    expect(bm[3].slice(0, 5)).toEqual([true, true, true, true, true]); // barra de la A
  });
});
