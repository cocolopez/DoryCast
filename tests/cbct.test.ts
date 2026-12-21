import { describe, expect, it } from "vitest";
import { looksLikeDicom, parseDicom, parseDicomFrames } from "../src/cbct/dicom";
import { buildVolume, mprImage, obliqueImage, planeGeometry, sampleHU, WINDOWS } from "../src/cbct/volume";
import { dicomBytes, multiframeBytes, phantomSlices } from "./helpers/cbctPhantom";

const ab = (u: Uint8Array): ArrayBuffer => u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer;

describe("lector DICOM", () => {
  const s = phantomSlices({ n: 12 })[5];
  it("lee un corte explícito, con y sin secuencia indefinida, y uno implícito", () => {
    for (const opt of [{}, { withSequence: true }, { implicit: true }, { implicit: true, withSequence: true }]) {
      const bytes = dicomBytes(s, opt);
      expect(looksLikeDicom(ab(bytes))).toBe(true);
      const r = parseDicom(ab(bytes), "x.dcm");
      expect(r.rows).toBe(12);
      expect(r.cols).toBe(12);
      expect(r.spacing).toEqual([0.5, 0.5]);
      expect(r.position![2]).toBeCloseTo(s.position![2], 6);
      expect(r.signed).toBe(true);
      expect(Array.from(r.pixels)).toEqual(Array.from(s.pixels));
      expect(r.instance).toBe(6);
    }
  });
  it("lee RLE Lossless (16 bits) y da los mismos píxeles", () => {
    const t = phantomSlices({ n: 16, cavity: true })[3];
    const r = parseDicom(ab(dicomBytes(t, { rle: true })), "r.dcm");
    expect(Array.from(r.pixels)).toEqual(Array.from(t.pixels));
    const neg = { ...t, pixels: Int16Array.from(t.pixels, (_, i) => (i % 7) * 300 - 1000) };
    expect(Array.from(parseDicom(ab(dicomBytes(neg, { rle: true })), "r2.dcm").pixels)).toEqual(Array.from(neg.pixels));
  });
  it("lee JPEG Lossless (todos los predictores, con reinicios y con valores negativos)", () => {
    const t = phantomSlices({ n: 16, cavity: true })[3];
    for (const sel of [1, 2, 3, 4, 5, 6, 7]) {
      const r = parseDicom(ab(dicomBytes(t, { jpeg: { sel } })), "j.dcm");
      expect(Array.from(r.pixels)).toEqual(Array.from(t.pixels));
    }
    const rr = parseDicom(ab(dicomBytes(t, { jpeg: { sel: 4, restart: 37 } })), "jr.dcm");
    expect(Array.from(rr.pixels)).toEqual(Array.from(t.pixels));
    const neg = { ...t, signed: true, pixels: Int16Array.from(t.pixels, (_, i) => ((i * 7919) % 4000) - 1000 + (i % 2 ? 32000 : 0)) };
    expect(Array.from(parseDicom(ab(dicomBytes(neg, { jpeg: { sel: 7 } })), "j2.dcm").pixels)).toEqual(Array.from(neg.pixels));
  });
  it("lee multiframe sin comprimir: un corte por frame, con posiciones de la secuencia o por índice", () => {
    const sl = phantomSlices({ n: 16, cavity: true });
    const r = parseDicomFrames(ab(multiframeBytes(sl)), "m.dcm");
    expect(r.length).toBe(sl.length);
    expect(Array.from(r[5].pixels)).toEqual(Array.from(sl[5].pixels));
    expect(r[5].position![2]).toBeCloseTo(sl[5].position![2], 5);
    expect(r[0].spacing[0]).toBeCloseTo(sl[0].spacing[0], 6);
    const v = buildVolume(r);
    expect(v.nz).toBe(sl.length);
    expect(v.sz).toBeCloseTo(buildVolume(sl).sz, 5);
    const sinPos = parseDicomFrames(ab(multiframeBytes(sl, { perFrame: false })), "m2.dcm");
    expect(sinPos[3].position).toBeNull();
    expect(buildVolume(sinPos).nz).toBe(sl.length);
    expect(() => parseDicom(ab(multiframeBytes(sl)), "m.dcm")).toThrow(/multiframe/);
  });
  it("rechaza lo comprimido, lo cortado y lo que no es DICOM con mensajes claros", () => {
    expect(() => parseDicom(ab(dicomBytes(s, { syntax: "1.2.840.10008.1.2.4.100" })), "c.dcm")).toThrow(/compresión/);
    expect(() => parseDicom(ab(dicomBytes(s).slice(0, 400)), "t.dcm")).toThrow(/faltan|cortado/);
    expect(looksLikeDicom(new ArrayBuffer(200))).toBe(false);
  });
});

describe("volumen", () => {
  const slices = phantomSlices({ n: 40, spacing: 0.5 });
  it("ordena los cortes aunque lleguen desordenados y arma la matriz", () => {
    const shuffled = [...slices].reverse();
    const v = buildVolume(shuffled);
    expect([v.nx, v.ny, v.nz]).toEqual([40, 40, 40]);
    expect(v.sz).toBeCloseTo(0.5, 6);
    expect(v.warnings).toEqual([]);
    expect(v.min[2]).toBeCloseTo(slices[0].position![2], 5);
    expect(v.max[2]).toBeCloseTo(slices[39].position![2], 5);
    // aire arriba, hueso abajo
    expect(sampleHU(v, [0, 0, 5])).toBe(-1000);
    expect(sampleHU(v, [0, 0, -5])).toBe(400);
    expect(sampleHU(v, [0, 0, -0.5])).toBe(1200);
  });
  it("avisa del espaciado irregular y de cortes de otra serie, y falla con un solo corte", () => {
    const irregular = slices.map((s, i) => (i === 20 ? { ...s, position: [s.position![0], s.position![1], s.position![2] + 0.2] as [number, number, number] } : s));
    expect(buildVolume(irregular).warnings.join(" ")).toMatch(/uniforme/);
    const mixed = [...slices, { ...slices[0], series: "otra" }];
    expect(buildVolume(mixed).warnings.join(" ")).toMatch(/ignoraron 1/);
    expect(() => buildVolume([slices[0]])).toThrow();
  });
  it("aplica pendiente e intersección y respeta el espaciado de píxel distinto en x e y", () => {
    const sl = slices.map((s) => ({ ...s, slope: 2, intercept: -1000, pixels: Int16Array.from(s.pixels, () => 1500), spacing: [0.3, 0.4] as [number, number] }));
    const v = buildVolume(sl);
    expect(v.data[0]).toBe(2000);
    expect(v.sy).toBe(0.3);
    expect(v.sx).toBe(0.4);
  });
  it("cortes: axial, coronal y obliquo muestran el borde del hueso", () => {
    const v = buildVolume(slices);
    const cor = mprImage(v, "coronal", 20, WINDOWS.hueso);
    const g = planeGeometry(v, "coronal");
    expect(cor.w).toBe(40);
    // arriba (y = 0 de la imagen) aire = negro; abajo hueso = más claro
    expect(cor.rgba[0]).toBeLessThan(cor.rgba[(g.h - 1) * g.w * 4]);
    const [px, py] = g.pxOf([10, 20, 30]);
    expect(g.voxelAt(px, py, [0, 20, 0])).toEqual([10, 20, 30]);
    const ob = obliqueImage(v, [0, 0, 0], [1, 0, 0], [0, 0, 1], 20, 20, 0.5, WINDOWS.hueso);
    expect(ob[(2 * 20 + 10) * 4]).toBeLessThan(ob[(17 * 20 + 10) * 4]);
  });
});
