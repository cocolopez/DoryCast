// Fantoma CBCT sintético y escritor de DICOM mínimo para las pruebas.
import type { DicomSlice } from "../../src/cbct/dicom";

export interface PhantomOpts {
  n?: number;
  spacing?: number;
  /** Cavidad de aire (tipo seno) bajo la superficie. */
  cavity?: boolean;
}

/**
 * Cubo de n×n×n vóxeles, centrado en el origen del paciente. Arriba (z>0) aire; abajo, «hueso»:
 * cortical de 1 mm (1200 HU) sobre esponjoso (400 HU). Un cilindro vertical muy denso (1700 HU, radio 2 mm) en x = 8 mm
 * hace de raíz. Con `cavity`, una caja de aire entre z = −12 y −6 en |x|,|y| < 3 mm.
 */
export function phantomHU(x: number, y: number, z: number, o: PhantomOpts = {}): number {
  if (z > 0) return -1000;
  if (Math.hypot(x - 8, y) < 2) return 1700;
  if (z > -1) return 1200;
  if (o.cavity && Math.abs(x) < 3 && Math.abs(y) < 3 && z < -6 && z > -12) return -1000;
  return 400;
}

export function phantomSlices(o: PhantomOpts = {}): DicomSlice[] {
  const n = o.n ?? 60, sp = o.spacing ?? 0.5;
  const half = (n * sp) / 2;
  const out: DicomSlice[] = [];
  for (let k = 0; k < n; k++) {
    const px = new Int16Array(n * n);
    const z = -half + (k + 0.5) * sp;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) px[j * n + i] = phantomHU(-half + (i + 0.5) * sp, -half + (j + 0.5) * sp, z, o);
    out.push({
      rows: n, cols: n, pixels: px, signed: true, slope: 1, intercept: 0,
      position: [-half + 0.5 * sp, -half + 0.5 * sp, z], orientation: [1, 0, 0, 0, 1, 0], spacing: [sp, sp], instance: k + 1, thickness: sp, series: "1.2.3",
    });
  }
  return out;
}

const enc = (s: string): number[] => [...s].map((c) => c.charCodeAt(0));
const evenStr = (s: string, pad = " "): number[] => (s.length % 2 ? enc(s + pad) : enc(s));

/** Escribe un DICOM de un corte (Little Endian explícito o implícito). */
export function dicomBytes(s: DicomSlice, opt: { implicit?: boolean; syntax?: string; withSequence?: boolean; rle?: boolean } = {}): Uint8Array {
  const out: number[] = [];
  const u16 = (v: number): number[] => [v & 255, (v >> 8) & 255];
  const u32 = (v: number): number[] => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255];
  const el = (g: number, e: number, vr: string, data: number[], explicit: boolean): void => {
    out.push(...u16(g), ...u16(e));
    if (explicit) {
      out.push(...enc(vr));
      if (["OB", "OW", "SQ", "UN", "UT"].includes(vr)) out.push(0, 0, ...u32(data.length));
      else out.push(...u16(data.length));
    } else out.push(...u32(data.length));
    out.push(...data);
  };
  const syntax = opt.syntax ?? (opt.rle ? "1.2.840.10008.1.2.5" : opt.implicit ? "1.2.840.10008.1.2" : "1.2.840.10008.1.2.1");
  for (let i = 0; i < 128; i++) out.push(0);
  out.push(...enc("DICM"));
  el(0x0002, 0x0010, "UI", evenStr(syntax, "\0"), true);
  const ex = !opt.implicit;
  if (opt.withSequence) {
    // secuencia de longitud indefinida con un ítem de longitud indefinida
    out.push(...u16(0x0008), ...u16(0x1140));
    if (ex) out.push(...enc("SQ"), 0, 0);
    out.push(...u32(0xffffffff));
    out.push(...u16(0xfffe), ...u16(0xe000), ...u32(0xffffffff));
    el(0x0008, 0x1150, "UI", evenStr("1.2.3.4", "\0"), ex);
    out.push(...u16(0xfffe), ...u16(0xe00d), ...u32(0));
    out.push(...u16(0xfffe), ...u16(0xe0dd), ...u32(0));
  }
  el(0x0018, 0x0050, "DS", evenStr(String(s.thickness ?? 1)), ex);
  el(0x0020, 0x000e, "UI", evenStr(s.series, "\0"), ex);
  el(0x0020, 0x0013, "IS", evenStr(String(s.instance)), ex);
  if (s.position) el(0x0020, 0x0032, "DS", evenStr(s.position.join("\\")), ex);
  if (s.orientation) el(0x0020, 0x0037, "DS", evenStr(s.orientation.join("\\")), ex);
  el(0x0028, 0x0002, "US", u16(1), ex);
  el(0x0028, 0x0004, "CS", evenStr("MONOCHROME2"), ex);
  el(0x0028, 0x0010, "US", u16(s.rows), ex);
  el(0x0028, 0x0011, "US", u16(s.cols), ex);
  el(0x0028, 0x0030, "DS", evenStr(`${s.spacing[0]}\\${s.spacing[1]}`), ex);
  el(0x0028, 0x0100, "US", u16(16), ex);
  el(0x0028, 0x0101, "US", u16(16), ex);
  el(0x0028, 0x0103, "US", u16(s.signed ? 1 : 0), ex);
  el(0x0028, 0x1052, "DS", evenStr(String(s.intercept)), ex);
  el(0x0028, 0x1053, "DS", evenStr(String(s.slope)), ex);
  const px: number[] = [];
  for (const v of s.pixels) px.push(v & 255, (v >> 8) & 255);
  if (opt.rle) {
    const seg = (bytes: number[]): number[] => {
      const o: number[] = [];
      let i = 0;
      while (i < bytes.length) {
        let r = 1;
        while (i + r < bytes.length && bytes[i + r] === bytes[i] && r < 128) r++;
        if (r >= 3) { o.push(257 - r, bytes[i]); i += r; continue; }
        let l = 1;
        while (i + l < bytes.length && l < 128 && !(i + l + 2 < bytes.length && bytes[i + l] === bytes[i + l + 1] && bytes[i + l] === bytes[i + l + 2])) l++;
        o.push(l - 1, ...bytes.slice(i, i + l));
        i += l;
      }
      return o;
    };
    const hi = seg(px.filter((_, k) => k % 2 === 1)), lo = seg(px.filter((_, k) => k % 2 === 0));
    const head = [...u32(2), ...u32(64), ...u32(64 + hi.length), ...new Array(52).fill(0)];
    const frag = [...head, ...hi, ...lo];
    if (frag.length % 2) frag.push(0);
    out.push(...u16(0x7fe0), ...u16(0x0010), ...enc("OB"), 0, 0, ...u32(0xffffffff));
    out.push(...u16(0xfffe), ...u16(0xe000), ...u32(0));
    out.push(...u16(0xfffe), ...u16(0xe000), ...u32(frag.length), ...frag);
    out.push(...u16(0xfffe), ...u16(0xe0dd), ...u32(0));
    return Uint8Array.from(out);
  }
  el(0x7fe0, 0x0010, "OW", px, ex);
  return Uint8Array.from(out);
}
