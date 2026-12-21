import { describe, expect, it } from "vitest";
import { LOWER_ORDER } from "../src/analysis/bolton";
import { measureTeeth } from "../src/analysis/toothMetrics";
import { bracketDims, bracketGeometry } from "../src/idb/brackets";
import { decodeCustom, encodeCustom, normalizeBracket, parseStlMesh } from "../src/idb/customBracket";
import { makeIdbArch } from "../src/idb/placement";
import { IdbSession } from "../src/idb/session";
import { toBinaryStl } from "../src/export/stl";
import { makeArch } from "./helpers/syntheticArch";

const g = bracketGeometry(bracketDims(41), 0);

describe("bracket propio", () => {
  it("lee un STL binario y lo vuelve a dar igual (vértices soldados)", () => {
    const bytes = toBinaryStl([g]);
    const m = parseStlMesh(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer)!;
    expect(m.index.length).toBe(g.index.length);
    expect(m.positions.length / 3).toBeLessThanOrEqual(g.positions.length / 3);
  });
  it("lee un STL ASCII y rechaza basura", () => {
    const txt = "solid x\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid";
    expect(parseStlMesh(new TextEncoder().encode(txt).buffer as ArrayBuffer)!.index.length).toBe(3);
    expect(parseStlMesh(new TextEncoder().encode("hola").buffer as ArrayBuffer)).toBeNull();
  });
  it("normaliza: base en Z=0, centrado, y un giro de 90° en Z intercambia ancho y alto", () => {
    const shifted = { positions: g.positions.map((v, i) => v + (i % 3 === 0 ? 10 : i % 3 === 1 ? -5 : 7)), index: g.index };
    const a = normalizeBracket("x", shifted);
    const zs = a.mesh.positions.filter((_, i) => i % 3 === 2);
    expect(Math.min(...zs)).toBeCloseTo(0, 5);
    const b = normalizeBracket("x", shifted, { rx: 0, ry: 0, rz: 1 });
    expect(b.width).toBeCloseTo(a.height, 4);
    expect(b.height).toBeCloseTo(a.width, 4);
  });
  it("se guarda y se recupera igual (base64)", () => {
    const c = encodeCustom("mio", g, { rx: 1, ry: 0, rz: 3 });
    const back = decodeCustom(JSON.parse(JSON.stringify(c)));
    expect(back.name).toBe("mio");
    expect(back.o).toEqual({ rx: 1, ry: 0, rz: 3 });
    expect(back.mesh.index).toEqual(g.index);
    expect(back.mesh.positions.length).toBe(g.positions.length);
    for (let i = 0; i < g.positions.length; i++) expect(back.mesh.positions[i]).toBeCloseTo(g.positions[i], 4);
  });
  it("la sesión coloca el bracket propio y vuelve al genérico", () => {
    const teeth = [46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36];
    const widths = [10.5, 9.5, 7.2, 7, 5.8, 5.4, 5.4, 5.8, 7, 7.2, 9.5, 10.5];
    const raw = makeArch({ widths, teeth, curved: true, step: 0.3 });
    const up: [number, number, number] = [0, 0, 1];
    const metrics = measureTeeth(raw.positions, raw.truth, LOWER_ORDER, up, 0.3);
    const s = new IdbSession("lower", makeIdbArch({ positions: raw.positions, index: raw.index, labels: raw.truth, metrics, order: LOWER_ORDER, occlusal: up }));
    const n = s.placed.size;
    s.setCustom(normalizeBracket("mio", g));
    expect(s.placed.size).toBe(n);
    expect(s.worldMeshes().length).toBe(n);
    s.setCustom(null);
    expect(s.custom).toBeNull();
  });
});
