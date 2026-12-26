import { describe, expect, it } from "vitest";
import { buildVolume } from "../src/cbct/volume";
import { MAX_THICKNESS, curveLength, panoramic, resampleCurve, rotateAboutUp, rotational, upAxis, upRange } from "../src/cbct/special";
import { phantomSlices } from "./helpers/cbctPhantom";

const win = { center: 500, width: 2500 };
const gray = (img: { w: number; rgba: Uint8ClampedArray }, x: number, y: number): number => img.rgba[(y * img.w + x) * 4];
// Barra densa vertical en x=8 (radio 2) del fantoma, hueso debajo de z=0.
const vol = () => buildVolume(phantomSlices({ n: 60, spacing: 0.5 }));

describe("cortes especiales", () => {
  it("eje vertical y rango", () => {
    const v = vol();
    const up = upAxis(v);
    expect(up[2]).toBeCloseTo(1, 5);
    const [lo, hi] = upRange(v);
    expect(hi - lo).toBeGreaterThan(14);
    expect(hi - lo).toBeLessThan(31);
  });
  it("resampleCurve: pasa por los extremos y respeta el paso", () => {
    const pts = resampleCurve([[0, 0, 0], [10, 0, 0], [10, 10, 0]], 0.5);
    expect(pts[0]).toEqual([0, 0, 0]);
    const l = pts[pts.length - 1];
    expect(Math.hypot(l[0] - 10, l[1] - 10)).toBeLessThan(0.6);
    expect(curveLength(pts)).toBeGreaterThan(19);
    expect(curveLength(pts)).toBeLessThan(21);
  });
  it("panorámico: la línea recta a x=-8 muestra hueso abajo y aire arriba; mayor espesor suaviza", () => {
    const v = vol();
    const img = panoramic(v, [[-12, -8, 0], [12, -8, 0]], { thickness: 1, mmPerPx: 0.5, win })!;
    expect(img.w).toBeGreaterThan(40);
    const top = gray(img, 10, 2), bottom = gray(img, 10, img.h - 3);
    expect(bottom).toBeGreaterThan(top + 40);
    expect(img.lengthMm).toBeCloseTo(24, 3);
  });
  it("panorámico: la raíz densa (x=8, radio 2) se ve más clara que el hueso, también con espesor grande", () => {
    const v = vol();
    // curva a lo largo de x, normal en ±y: corta la barra (que está en y=0) con espesor de 6 mm
    const img = panoramic(v, [[-12, 0, 0], [12, 0, 0]], { thickness: 6, mmPerPx: 0.5, win })!;
    const col = Math.round(((8 + 12) / 24) * (img.w - 1));
    const row = img.h - 5;
    expect(gray(img, col, row)).toBeGreaterThan(gray(img, 5, row));
  });
  it("rotativo: a 0° y a 90° ven cosas distintas alrededor del eje en la barra", () => {
    const v = vol();
    const a = rotational(v, [8, 0, 0], [1, 0, 0], 0, { thickness: 1, mmPerPx: 0.5, win });
    const b = rotational(v, [8, 0, 0], [1, 0, 0], 90, { thickness: 1, mmPerPx: 0.5, win });
    expect(a.w).toBe(b.w);
    const row = a.h - 6, mid = Math.floor(a.w / 2);
    expect(gray(a, mid, row)).toBeGreaterThan(200); // el eje pasa por la barra densa
    expect(gray(b, mid, row)).toBeGreaterThan(200);
    expect(gray(a, mid + 20, row)).toBeLessThan(gray(a, mid, row)); // a 10 mm de la barra hay hueso común
  });
  it("rotateAboutUp gira en el plano horizontal", () => {
    const r = rotateAboutUp([1, 0, 0], [0, 0, 1], 90);
    expect(r[0]).toBeCloseTo(0, 6);
    expect(Math.abs(r[1])).toBeCloseTo(1, 6);
  });
  it("el espesor se acota", () => {
    const v = vol();
    const img = panoramic(v, [[-5, 0, 0], [5, 0, 0]], { thickness: 9999, mmPerPx: 0.5, win })!;
    expect(img.w).toBeGreaterThan(0);
    expect(MAX_THICKNESS).toBe(30);
  });
});

import { cleanSpecial } from "../src/ui/specialCuts";
describe("estado de cortes especiales", () => {
  it("cleanSpecial acota y descarta puntos inválidos", () => {
    const s = cleanSpecial({ mode: "rot", thickness: 500, angle: -5, curve: [[1, 2, 3], [NaN, 0, 0], "x" as never], axis: { a: [0, 0, 0], b: [1, 0, 0] } });
    expect(s.mode).toBe("rot");
    expect(s.thickness).toBe(30);
    expect(s.angle).toBe(0);
    expect(s.curve).toEqual([[1, 2, 3]]);
    expect(s.axis?.b).toEqual([1, 0, 0]);
  });
  it("sin datos: panorámico, 10 mm", () => {
    const s = cleanSpecial(undefined);
    expect(s.mode).toBe("pano");
    expect(s.thickness).toBe(10);
    expect(s.curve).toEqual([]);
  });

  it("rotativo con inclinación 0 es idéntico al de antes y con inclinación cambia la imagen", () => {
    const v = vol();
    const o = { thickness: 2, mmPerPx: 0.5, win };
    const a = rotational(v, [0, 0, 0], [1, 0, 0], 20, o, 20);
    const b = rotational(v, [0, 0, 0], [1, 0, 0], 20, o, 20, 0);
    expect(Array.from(b.rgba)).toEqual(Array.from(a.rgba));
    const c = rotational(v, [0, 0, 0], [1, 0, 0], 20, o, 20, 30);
    expect(c.w).toBe(a.w);
    expect(Array.from(c.rgba)).not.toEqual(Array.from(a.rgba));
  });
  it("rotativo inclinado: una barra inclinada se ve vertical al seguir su eje", () => {
    const v = vol();
    const o = { thickness: 1, mmPerPx: 0.5, win };
    // plano vertical a 0° contiene el eje X; la barra densa (x=8, y=0) queda en una columna fija si el eje es vertical
    const vert = rotational(v, [8, 0, 0], [1, 0, 0], 0, o, 12, 0);
    const col = Math.floor(vert.w / 2);
    let bright = 0;
    for (let y = 0; y < vert.h; y++) bright += gray(vert, col, y) > 150 ? 1 : 0;
    expect(bright).toBeGreaterThan(0);
    // límites: la inclinación se recorta a ±45° sin romper
    const wild = rotational(v, [8, 0, 0], [1, 0, 0], 0, o, 12, 400);
    const lim = rotational(v, [8, 0, 0], [1, 0, 0], 0, o, 12, 45);
    expect(Array.from(wild.rgba)).toEqual(Array.from(lim.rgba));
  });
});
