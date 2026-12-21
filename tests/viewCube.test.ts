import { describe, expect, it } from "vitest";
import { CUBE_FACES, faceMatrix, faceRight, faceVisible, toCss, viewRotation, zoneDirection } from "../src/ui/viewCube";

// Cámara de la vista frontal: mira hacia +Y desde −Y, con Z hacia arriba (x cámara = X, y cámara = Z, z cámara = −Y)
const FRONT = [1, 0, 0, 0, 0, 1, 0, -1, 0];
const face = (v: string) => CUBE_FACES.find((f) => f.view === v)!;
const near = (a: ArrayLike<number>, b: number[]) => b.forEach((x, i) => expect(a[i]).toBeCloseTo(x, 6));

describe("cubo de vistas", () => {
  it("desde la vista frontal solo se ven la cara frontal (de frente); la superior y la inferior quedan de canto", () => {
    expect(faceVisible(FRONT, face("frontal"))).toBe(true);
    expect(faceVisible(FRONT, face("posterior"))).toBe(false);
    expect(faceVisible(FRONT, face("derecha"))).toBe(false);
    expect(faceVisible(FRONT, face("izquierda"))).toBe(false);
    expect(faceVisible(FRONT, face("oclusalSup"))).toBe(false);
    expect(faceVisible(FRONT, face("oclusalInf"))).toBe(false);
  });

  it("la cara frontal queda sin girar, con el texto derecho (derecha = +X, abajo = −Z) y adelantada half px", () => {
    const m = faceMatrix(FRONT, face("frontal"), 27);
    near(m, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 27, 1]);
  });

  it("la derecha de cada cara es arriba × normal (sin espejo): frontal → +X, izquierda → +Y, superior → +X", () => {
    near(faceRight(face("frontal")), [1, 0, 0]);
    near(faceRight(face("izquierda")), [0, 1, 0]);
    near(faceRight(face("oclusalSup")), [1, 0, 0]);
    near(faceRight(face("posterior")), [-1, 0, 0]);
  });

  it("al mirar desde arriba la cara superior pasa a verse de frente", () => {
    // cámara arriba mirando hacia −Z, con +Y como «arriba» de la pantalla: x cámara = X, y cámara = Y, z cámara = Z
    const TOP = [1, 0, 0, 0, 1, 0, 0, 0, 1];
    expect(faceVisible(TOP, face("oclusalSup"))).toBe(true);
    expect(faceVisible(TOP, face("oclusalInf"))).toBe(false);
    near(faceMatrix(TOP, face("oclusalSup"), 27), [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 27, 1]);
  });

  it("zonas: el centro es la normal; una arista suma una cara vecina y un vértice, las dos", () => {
    const f = face("frontal");
    near(zoneDirection(f, 0, 0), [0, -1, 0]);
    const s = Math.SQRT1_2;
    near(zoneDirection(f, 1, 0), [s, -s, 0]); // arista frontal/izquierda
    near(zoneDirection(f, 0, 1), [0, -s, s]); // arista frontal/superior
    const t = 1 / Math.sqrt(3);
    near(zoneDirection(f, 1, 1), [t, -t, t]); // vértice
  });

  it("viewRotation toma la parte de rotación de la matriz de vista (columna mayor) y toCss invierte el eje vertical", () => {
    // matriz de vista de la cámara frontal en columna mayor
    const e = [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1];
    near(viewRotation(e), FRONT);
    near(toCss(FRONT, [0, 0, 1]), [0, -1, 0]); // arriba en la escena = −y en CSS
    near(toCss(FRONT, [0, -1, 0]), [0, 0, 1]); // hacia la cámara = +z en CSS
  });
});
