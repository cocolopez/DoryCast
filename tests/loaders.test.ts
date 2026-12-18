// Pruebas de carga de modelos y asignación de arcada.
import { describe, expect, it } from "vitest";
import { extensionOf, guessArch, parseModel } from "../src/loaders";

/** STL binario con un solo triángulo. */
function binaryStl(): ArrayBuffer {
  const buf = new ArrayBuffer(84 + 50);
  const v = new DataView(buf);
  v.setUint32(80, 1, true);
  const floats = [0, 0, 1, 0, 0, 0, 10, 0, 0, 0, 10, 0]; // normal + 3 vértices
  floats.forEach((f, i) => v.setFloat32(84 + i * 4, f, true));
  return buf;
}

const asciiPly = `ply
format ascii 1.0
element vertex 3
property float x
property float y
property float z
element face 1
property list uchar int vertex_indices
end_header
0 0 0
10 0 0
0 10 0
3 0 1 2
`;

describe("loaders", () => {
  it("extensión", () => {
    expect(extensionOf("Caso.Sup.STL")).toBe("stl");
    expect(extensionOf("sin_extension")).toBe("");
  });

  it("lee STL binario", () => {
    const m = parseModel(binaryStl(), "arcada.stl");
    expect(m.format).toBe("stl");
    expect(m.triangles).toBe(1);
    expect(m.geometry.getAttribute("normal")).toBeDefined();
  });

  it("lee PLY ASCII", () => {
    const m = parseModel(new TextEncoder().encode(asciiPly).buffer as ArrayBuffer, "arcada.ply");
    expect(m.format).toBe("ply");
    expect(m.triangles).toBe(1);
    expect(m.hasColors).toBe(false);
  });

  it("rechaza formatos desconocidos", () => {
    expect(() => parseModel(new ArrayBuffer(8), "modelo.obj")).toThrow(/Formato no soportado/);
  });

  it("asigna la arcada por nombre o por orden", () => {
    expect(guessArch("paciente_lower.stl", false, false)).toBe("lower");
    expect(guessArch("MaxilarSuperior.ply", true, false)).toBe("upper");
    expect(guessArch("scan1.stl", false, false)).toBe("upper");
    expect(guessArch("scan2.stl", true, false)).toBe("lower");
  });
});
