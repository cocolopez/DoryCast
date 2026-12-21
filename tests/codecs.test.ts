import { beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import { createRequire } from "node:module";
import { parseDicom, parseDicomFrames } from "../src/cbct/dicom";
import { decodeJpegDct } from "../src/cbct/jpegDct";
import { initJ2k } from "../src/cbct/j2k";
import { initJls } from "../src/cbct/jls";
import { buildVolume } from "../src/cbct/volume";
import { bigEndianBytes, dicomBytes, jpegDctEncode, jpegLosslessEncode, multiframeBytes, phantomSlices } from "./helpers/cbctPhantom";

const ab = (u: Uint8Array): ArrayBuffer => u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer;
const req = createRequire(import.meta.url);
const dist = "node_modules/@cornerstonejs/codec-openjpeg/dist/";

/** Codifica con OpenJPEG (sin pérdida) usando el módulo completo (con codificador), solo para pruebas. */
async function j2kEncode(px: Int16Array | Uint16Array, w: number, h: number, signed: boolean, bits = 16): Promise<Uint8Array> {
  const mod = await req("@cornerstonejs/codec-openjpeg/wasmjs")({ wasmBinary: fs.readFileSync(dist + "openjpegwasm.wasm"), print() {}, printErr() {} });
  const enc = new mod.J2KEncoder();
  const buf = enc.getDecodedBuffer({ width: w, height: h, bitsPerSample: bits, componentCount: 1, isSigned: signed });
  buf.set(new Uint8Array(px.buffer, px.byteOffset, px.byteLength));
  enc.setDecompositions(2);
  enc.setQuality(true, 0);
  enc.encode();
  return Uint8Array.from(enc.getEncodedBuffer());
}

describe("JPEG con pérdida (DCT)", () => {
  it("coincide con el decodificador de referencia (PIL, 8 bits, calidad 95)", () => {
    const jpg = Uint8Array.from(Buffer.from(fs.readFileSync("tests/fixtures/gray8.jpg.b64", "utf8"), "base64"));
    const ref = Uint8Array.from(Buffer.from(fs.readFileSync("tests/fixtures/gray8.raw.b64", "utf8"), "base64"));
    const r = decodeJpegDct(jpg);
    expect([r.width, r.height, r.precision]).toEqual([40, 24, 8]);
    let maxDiff = 0;
    for (let i = 0; i < ref.length; i++) maxDiff = Math.max(maxDiff, Math.abs(r.data[i] - ref[i]));
    expect(maxDiff).toBeLessThanOrEqual(2); // IDCT entera vs. flotante
  });
  it("12 bits, tamaños no múltiplos de 8 y reinicios: reconstruye dentro de la cuantización", () => {
    const w = 37, h = 21;
    const px = Uint16Array.from({ length: w * h }, (_, i) => 1000 + ((i * 31) % 900) + Math.round(800 * Math.sin((i % w) / 4)));
    for (const restart of [0, 5]) {
      const r = decodeJpegDct(jpegDctEncode(px, w, h, 12, 1, restart));
      let maxDiff = 0;
      for (let i = 0; i < px.length; i++) maxDiff = Math.max(maxDiff, Math.abs(r.data[i] - px[i]));
      expect(r.precision).toBe(12);
      expect(maxDiff).toBeLessThanOrEqual(2);
    }
  });
  it("el DICOM con JPEG 8 bits (1.2.840.10008.1.2.4.50) se lee", () => {
    const jpg = Uint8Array.from(Buffer.from(fs.readFileSync("tests/fixtures/gray8.jpg.b64", "utf8"), "base64"));
    const t = { ...phantomSlices({ n: 16 })[0], rows: 24, cols: 40, pixels: new Uint16Array(24 * 40) };
    const r = parseDicom(ab(dicomBytes(t, { jpegRaw: { syntax: "1.2.840.10008.1.2.4.50", bytes: jpg } })), "d.dcm");
    expect(r.pixels.length).toBe(960);
    expect(r.pixels[0]).toBeGreaterThan(0);
  });
  it("rechaza lo progresivo con un mensaje claro", () => {
    const j = jpegDctEncode(new Uint16Array(64), 8, 8, 8);
    const prog = Uint8Array.from(j);
    const i = prog.findIndex((b, k) => b === 0xff && prog[k + 1] === 0xc0);
    prog[i + 1] = 0xc2;
    expect(() => decodeJpegDct(prog)).toThrow(/progresivo/);
  });
});

describe("JPEG 2000 (OpenJPEG en WebAssembly)", () => {
  beforeAll(async () => { await initJ2k(fs.readFileSync(dist + "openjpegwasm_decode.wasm")); });
  it("lee un corte sin pérdida, con y sin signo", async () => {
    const t = phantomSlices({ n: 16, cavity: true })[3];
    const bytes = await j2kEncode(t.pixels as Uint16Array, t.cols, t.rows, false);
    const r = parseDicom(ab(dicomBytes(t, { jpegRaw: { syntax: "1.2.840.10008.1.2.4.90", bytes } })), "j.dcm");
    expect(Array.from(r.pixels)).toEqual(Array.from(t.pixels));
    const neg = { ...t, signed: true, pixels: Int16Array.from(t.pixels, (_, i) => ((i * 37) % 3000) - 500) };
    const b2 = await j2kEncode(neg.pixels, t.cols, t.rows, true);
    const r2 = parseDicom(ab(dicomBytes(neg, { jpegRaw: { syntax: "1.2.840.10008.1.2.4.90", bytes: b2 } })), "j2.dcm");
    expect(Array.from(r2.pixels)).toEqual(Array.from(neg.pixels));
  });
  it("rechaza con mensaje claro datos inválidos", () => {
    const t = phantomSlices({ n: 16 })[0];
    expect(() => parseDicom(ab(dicomBytes(t, { jpegRaw: { syntax: "1.2.840.10008.1.2.4.90", bytes: new Uint8Array(50).fill(7) } })), "x.dcm")).toThrow();
  });
});

describe("multiframe comprimido", () => {
  it("JPEG Lossless: un frame por fragmento, mismo volumen que cortes sueltos", () => {
    const sl = phantomSlices({ n: 16, cavity: true });
    const frames = sl.map((s) => jpegLosslessEncode(Uint16Array.from(s.pixels, (v) => v & 0xffff), s.cols, s.rows, 4));
    const r = parseDicomFrames(ab(multiframeBytes(sl, { syntax: "1.2.840.10008.1.2.4.70", frames })), "m.dcm");
    expect(r.length).toBe(sl.length);
    expect(Array.from(r[7].pixels)).toEqual(Array.from(sl[7].pixels));
    expect(buildVolume(r).nz).toBe(sl.length);
  });
  it("JPEG 2000 multiframe", async () => {
    await initJ2k(fs.readFileSync(dist + "openjpegwasm_decode.wasm"));
    const sl = phantomSlices({ n: 16 }).slice(0, 4);
    const frames = [];
    for (const s of sl) frames.push(await j2kEncode(s.pixels as Uint16Array, s.cols, s.rows, false));
    const r = parseDicomFrames(ab(multiframeBytes(sl, { syntax: "1.2.840.10008.1.2.4.90", frames })), "m.dcm");
    expect(Array.from(r[2].pixels)).toEqual(Array.from(sl[2].pixels));
  });
  it("avisa si los fragmentos no se pueden asignar a los frames", () => {
    const sl = phantomSlices({ n: 16 }).slice(0, 3);
    const frames = sl.map((s) => jpegLosslessEncode(Uint16Array.from(s.pixels, (v) => v & 0xffff), s.cols, s.rows)).slice(0, 2);
    expect(() => parseDicomFrames(ab(multiframeBytes(sl, { syntax: "1.2.840.10008.1.2.4.70", frames })), "m.dcm")).toThrow(/frames comprimidos/);
  });
});

describe("JPEG-LS (CharLS en WebAssembly)", () => {
  beforeAll(async () => { await initJls(fs.readFileSync("node_modules/@cornerstonejs/codec-charls/dist/charlswasm_decode.wasm")); });
  it("lee un corte sin pérdida con y sin signo", async () => {
    const mod = await req("@cornerstonejs/codec-charls/wasmjs")({ wasmBinary: fs.readFileSync("node_modules/@cornerstonejs/codec-charls/dist/charlswasm.wasm"), print() {}, printErr() {} });
    const code = (px: Int16Array | Uint16Array, w: number, h: number, signed: boolean): Uint8Array => {
      const e = new mod.JpegLSEncoder();
      e.getDecodedBuffer({ width: w, height: h, bitsPerSample: 16, componentCount: 1, isSigned: signed }).set(new Uint8Array(px.buffer, px.byteOffset, px.byteLength));
      e.encode();
      return Uint8Array.from(e.getEncodedBuffer());
    };
    const t = phantomSlices({ n: 16, cavity: true })[3];
    const r = parseDicom(ab(dicomBytes(t, { jpegRaw: { syntax: "1.2.840.10008.1.2.4.80", bytes: code(t.pixels as Uint16Array, t.cols, t.rows, false) } })), "ls.dcm");
    expect(Array.from(r.pixels)).toEqual(Array.from(t.pixels));
    const neg = { ...t, signed: true, pixels: Int16Array.from(t.pixels, (_, i) => ((i * 37) % 3000) - 500) };
    const r2 = parseDicom(ab(dicomBytes(neg, { jpegRaw: { syntax: "1.2.840.10008.1.2.4.80", bytes: code(neg.pixels, t.cols, t.rows, true) } })), "ls2.dcm");
    expect(Array.from(r2.pixels)).toEqual(Array.from(neg.pixels));
  });
});

describe("Big Endian y 8 bits", () => {
  it("lee DICOM Explicit VR Big Endian (con secuencia y valores numéricos) igual que el Little Endian", () => {
    const t = phantomSlices({ n: 16, cavity: true })[4];
    const r = parseDicom(ab(bigEndianBytes(t)), "be.dcm");
    expect(Array.from(r.pixels)).toEqual(Array.from(t.pixels));
    expect([r.rows, r.cols]).toEqual([t.rows, t.cols]);
    expect(r.position![2]).toBeCloseTo(t.position![2], 6);
    expect(r.spacing[0]).toBeCloseTo(t.spacing[0], 6);
    expect(r.slope).toBe(t.slope);
  });
  it("lee imágenes de 8 bits sin comprimir (también como multiframe)", () => {
    const sl = phantomSlices({ n: 16 }).slice(0, 3).map((s) => ({ ...s, signed: false, pixels: Uint16Array.from(s.pixels, (v) => (v + 1024) & 255) }));
    const r = parseDicomFrames(ab(multiframeBytes(sl, { bits8: true })), "b8.dcm");
    expect(r.length).toBe(3);
    expect(Array.from(r[1].pixels)).toEqual(Array.from(sl[1].pixels));
  });
});
