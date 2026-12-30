// Pruebas del pincel de retoque manual de la segmentación.
import { describe, expect, it } from "vitest";
import { LabelHistory, paintSphere } from "../src/analysis/brush";

// Cuatro vértices en línea sobre X: 0, 1, 2, 5 mm.
const positions = new Float32Array([0, 0, 0, 1, 0, 0, 2, 0, 0, 5, 0, 0]);

describe("pincel", () => {
  it("pinta solo los vértices dentro del radio y informa cuáles cambiaron", () => {
    const labels = new Int16Array(4);
    const changed = paintSphere(positions, labels, [0.5, 0, 0], 1.6, 11);
    expect(changed).toEqual([0, 1, 2]);
    expect(Array.from(labels)).toEqual([11, 11, 11, 0]);
  });

  it("no informa vértices que ya tenían esa etiqueta", () => {
    const labels = new Int16Array([11, 0, 0, 0]);
    expect(paintSphere(positions, labels, [0, 0, 0], 0.5, 11)).toEqual([]);
  });

  it("con etiqueta 0 borra (devuelve a la encía)", () => {
    const labels = new Int16Array([11, 11, 11, 11]);
    paintSphere(positions, labels, [5, 0, 0], 0.5, 0);
    expect(Array.from(labels)).toEqual([11, 11, 11, 0]);
  });

  it("ignora los vértices que miran para el otro lado", () => {
    // Los dos primeros miran hacia +Z; el tercero hacia -Z (la cara de enfrente).
    const normals = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, 1]);
    const labels = new Int16Array(4);
    paintSphere(positions, labels, [1, 0, 0], 2, 7, { normals, normal: [0, 0, 1] });
    expect(Array.from(labels)).toEqual([7, 7, 0, 0]);
  });
});

describe("historial", () => {
  it("deshace de a una pincelada y respeta el tope", () => {
    const h = new LabelHistory(2);
    const l = new Int16Array([1, 2, 3]);
    h.push(l);
    l[0] = 9;
    h.push(l);
    l[1] = 9;
    h.push(l);
    expect(h.size).toBe(2);
    expect(Array.from(h.pop()!)).toEqual([9, 9, 3]);
    expect(Array.from(h.pop()!)).toEqual([9, 2, 3]);
    expect(h.pop()).toBeNull();
  });
});

describe("pincel muy chico", () => {
  it("con radio 0.1 mm y ningún vértice adentro pinta el más cercano (hasta 0.35 mm)", () => {
    const pos = new Float32Array([0, 0, 0, 1, 0, 0, 2, 0, 0]);
    const labels = new Int16Array(3);
    const ch = paintSphere(pos, labels, [1.2, 0, 0], 0.1, 5);
    expect(ch).toEqual([1]);
    expect(labels[1]).toBe(5);
    expect(paintSphere(pos, labels, [5, 0, 0], 0.1, 5)).toEqual([]);
  });
});

describe("pincel que atraviesa", () => {
  it("sin normales toma también los vértices de la cara de atrás dentro del radio", () => {
    const pos = new Float32Array([0, 0, 0, 0, 0, -1.5]); // adelante y atrás del diente
    const nor = new Float32Array([0, 0, 1, 0, 0, -1]);
    const a = new Int16Array(2);
    expect(paintSphere(pos, a, [0, 0, 0], 2, 7, { normals: nor, normal: [0, 0, 1] })).toEqual([0]);
    const b = new Int16Array(2);
    expect(paintSphere(pos, b, [0, 0, 0], 2, 7).sort()).toEqual([0, 1]);
  });
});
