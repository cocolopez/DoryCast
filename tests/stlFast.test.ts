import { describe, expect, it } from "vitest";
import { STLLoader } from "three/examples/jsm/loaders/STLLoader.js";
import { mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { parseBinaryStlFast, parseModel } from "../src/loaders";
import { toBinaryStl } from "../src/export/stl";
import { makeArch } from "./helpers/syntheticArch";

const raw = makeArch({ widths: [7, 6, 6, 7], teeth: [43, 42, 41, 31], curved: true, step: 0.4 });
const bytes = toBinaryStl([{ positions: Array.from(raw.positions), index: Array.from(raw.index!) }]);
const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;

describe("lector STL binario rápido", () => {
  it("suelda igual que STLLoader + mergeVertices", () => {
    const fast = parseBinaryStlFast(buf)!;
    const slow = mergeVertices((() => { const g = new STLLoader().parse(buf); g.deleteAttribute("normal"); return g; })(), 1e-4);
    expect(fast.getAttribute("position").count).toBe(slow.getAttribute("position").count);
    expect(fast.index!.count).toBe(slow.index!.count);
  });
  it("devuelve null con ASCII o archivos cortados y parseModel igual los lee", () => {
    const ascii = new TextEncoder().encode("solid x\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid x\n");
    expect(parseBinaryStlFast(ascii.buffer as ArrayBuffer)).toBeNull();
    expect(parseBinaryStlFast(buf.slice(0, buf.byteLength - 10))).toBeNull();
    expect(parseModel(ascii.buffer as ArrayBuffer, "a.stl").triangles).toBe(1);
  });
  it("parseModel usa el camino rápido y deja normales y caja", () => {
    const m = parseModel(buf, "x.stl");
    expect(m.triangles).toBeGreaterThan(100);
    expect(m.geometry.getAttribute("normal")).toBeTruthy();
    expect(m.geometry.boundingBox).toBeTruthy();
  });
});
