import { describe, expect, it } from "vitest";
import { chooseSteps, downsampleFrame, loadBigMultiframe } from "../src/cbct/bigDicom";
import { parseDicomFrames } from "../src/cbct/dicom";
import { buildVolume } from "../src/cbct/volume";

/** Elemento explícito little endian. */
function el(g: number, e: number, vr: string, val: number[] | Uint8Array): Uint8Array {
  const long = ["OB", "OW", "SQ", "UN", "UT"].includes(vr);
  const hdr = long ? 12 : 8;
  const out = new Uint8Array(hdr + val.length);
  const dv = new DataView(out.buffer);
  dv.setUint16(0, g, true); dv.setUint16(2, e, true);
  out[4] = vr.charCodeAt(0); out[5] = vr.charCodeAt(1);
  if (long) dv.setUint32(8, val.length, true); else dv.setUint16(6, val.length, true);
  out.set(val, hdr);
  return out;
}
const us = (n: number): number[] => [n & 255, n >> 8];
const str = (s: string): number[] => { const a = [...s].map((c) => c.charCodeAt(0)); if (a.length % 2) a.push(32); return a; };

/** Multiframe sin comprimir de 16 bits; el valor del vóxel es f*100 + (fila+col)%50. */
function multiframe(rows: number, cols: number, frames: number): Uint8Array {
  const parts: Uint8Array[] = [new Uint8Array(128), new Uint8Array([68, 73, 67, 77])];
  const syn = str("1.2.840.10008.1.2.1\0");
  parts.push(el(0x0002, 0x0010, "UI", syn));
  parts.push(el(0x0018, 0x0050, "DS", str("0.5")));
  parts.push(el(0x0028, 0x0002, "US", us(1)));
  parts.push(el(0x0028, 0x0008, "IS", str(String(frames))));
  parts.push(el(0x0028, 0x0010, "US", us(rows)));
  parts.push(el(0x0028, 0x0011, "US", us(cols)));
  parts.push(el(0x0028, 0x0030, "DS", str("0.5\\0.5")));
  parts.push(el(0x0028, 0x0100, "US", us(16)));
  parts.push(el(0x0028, 0x0101, "US", us(16)));
  parts.push(el(0x0028, 0x0102, "US", us(15)));
  parts.push(el(0x0028, 0x0103, "US", us(0)));
  parts.push(el(0x0028, 0x1052, "DS", str("-1000")));
  parts.push(el(0x0028, 0x1053, "DS", str("1")));
  const px = new Uint8Array(rows * cols * frames * 2);
  const dv = new DataView(px.buffer);
  for (let f = 0; f < frames; f++) for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) dv.setUint16(((f * rows + i) * cols + j) * 2, f * 100 + ((i + j) % 50), true);
  parts.push(el(0x7fe0, 0x0010, "OW", px));
  const total = parts.reduce((a, p) => a + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
const read = (b: Blob): Promise<ArrayBuffer> => b.arrayBuffer();

describe("bigDicom", () => {
  it("elige la reducción más suave que entra", () => {
    expect(chooseSteps(100, 100, 100, 2_000_000)).toEqual({ xy: 1, z: 1 });
    expect(chooseSteps(668, 668, 668)).toEqual({ xy: 2, z: 1 });
    expect(chooseSteps(668, 668, 668, 40_000_000)).toEqual({ xy: 2, z: 2 });
  });

  it("promedia bloques k×k", () => {
    const px = new Uint16Array([0, 2, 4, 6, 2, 4, 6, 8, 10, 10, 20, 20, 10, 10, 20, 20]);
    const out = downsampleFrame(px, 4, 4, 2);
    expect(Array.from(out)).toEqual([2, 6, 10, 20]);
  });

  it("sin reducción da el mismo volumen que la lectura completa", async () => {
    const bytes = multiframe(8, 10, 6);
    const full = buildVolume(parseDicomFrames(bytes.buffer as ArrayBuffer, "a.dcm"));
    const r = await loadBigMultiframe(new Blob([bytes as BlobPart]), read, undefined, 1_000_000);
    expect(r).not.toBeNull();
    expect(r!.notes).toEqual([]);
    const v = buildVolume(r!.slices);
    expect([v.nx, v.ny, v.nz]).toEqual([full.nx, full.ny, full.nz]);
    expect(v.data).toEqual(full.data);
  });

  it("con poca memoria reduce y avisa", async () => {
    const bytes = multiframe(16, 16, 8);
    const r = await loadBigMultiframe(new Blob([bytes as BlobPart]), read, undefined, 600);
    expect(r).not.toBeNull();
    expect(r!.notes[0]).toMatch(/redujo la resolución/);
    const v = buildVolume(r!.slices);
    expect(v.nx * v.ny * v.nz).toBeLessThanOrEqual(600);
    expect(v.sx).toBeCloseTo(1.0, 5); // 0,5 mm × 2
  });

  it("un archivo cortado da un error claro y uno que no es multiframe devuelve null", async () => {
    const bytes = multiframe(8, 8, 4);
    await expect(loadBigMultiframe(new Blob([bytes.slice(0, bytes.length - 100) as BlobPart]), read)).rejects.toThrow(/cortado/);
    expect(await loadBigMultiframe(new Blob([new Uint8Array(500) as BlobPart]), read)).toBeNull();
  });
});
