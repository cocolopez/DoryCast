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
export function dicomBytes(s: DicomSlice, opt: { implicit?: boolean; syntax?: string; withSequence?: boolean; rle?: boolean; jpeg?: { sel?: number; restart?: number } } = {}): Uint8Array {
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
  const syntax = opt.syntax ?? (opt.jpeg ? "1.2.840.10008.1.2.4.70" : opt.rle ? "1.2.840.10008.1.2.5" : opt.implicit ? "1.2.840.10008.1.2" : "1.2.840.10008.1.2.1");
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
  if (opt.jpeg) {
    const raw = Uint16Array.from(s.pixels, (v) => v & 0xffff);
    const frag = Array.from(jpegLosslessEncode(raw, s.cols, s.rows, opt.jpeg.sel ?? 1, opt.jpeg.restart ?? 0));
    if (frag.length % 2) frag.push(0);
    out.push(...u16(0x7fe0), ...u16(0x0010), ...enc("OB"), 0, 0, ...u32(0xffffffff));
    out.push(...u16(0xfffe), ...u16(0xe000), ...u32(0));
    out.push(...u16(0xfffe), ...u16(0xe000), ...u32(frag.length), ...frag);
    out.push(...u16(0xfffe), ...u16(0xe0dd), ...u32(0));
    return Uint8Array.from(out);
  }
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

/** DICOM multiframe sin comprimir (explícito LE): un archivo con todos los cortes; posiciones por frame en la secuencia 5200,9230. */
export function multiframeBytes(slices: DicomSlice[], opt: { perFrame?: boolean } = {}): Uint8Array {
  const out: number[] = [];
  const u16 = (v: number): number[] => [v & 255, (v >> 8) & 255];
  const u32 = (v: number): number[] => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255];
  const el = (g: number, e: number, vr: string, data: number[]): void => {
    out.push(...u16(g), ...u16(e), ...enc(vr));
    if (["OB", "OW", "SQ", "UN", "UT"].includes(vr)) out.push(0, 0, ...u32(data.length));
    else out.push(...u16(data.length));
    out.push(...data);
  };
  const s0 = slices[0];
  for (let i = 0; i < 128; i++) out.push(0);
  out.push(...enc("DICM"));
  el(0x0002, 0x0010, "UI", evenStr("1.2.840.10008.1.2.1", "\0"));
  el(0x0020, 0x000e, "UI", evenStr(s0.series, "\0"));
  el(0x0028, 0x0002, "US", u16(1));
  el(0x0028, 0x0008, "IS", evenStr(String(slices.length)));
  el(0x0028, 0x0010, "US", u16(s0.rows));
  el(0x0028, 0x0011, "US", u16(s0.cols));
  el(0x0028, 0x0100, "US", u16(16));
  el(0x0028, 0x0103, "US", u16(s0.signed ? 1 : 0));
  el(0x0028, 0x1052, "DS", evenStr(String(s0.intercept)));
  el(0x0028, 0x1053, "DS", evenStr(String(s0.slope)));
  // grupos funcionales compartidos: espaciado, orientación, espesor
  const item = (inner: () => void): void => {
    const tmp = out.length;
    out.push(...u16(0xfffe), ...u16(0xe000), ...u32(0xffffffff));
    inner();
    out.push(...u16(0xfffe), ...u16(0xe00d), ...u32(0));
    void tmp;
  };
  const seq = (g: number, e: number, body: () => void): void => {
    out.push(...u16(g), ...u16(e), ...enc("SQ"), 0, 0, ...u32(0xffffffff));
    body();
    out.push(...u16(0xfffe), ...u16(0xe0dd), ...u32(0));
  };
  seq(0x5200, 0x9229, () => item(() => {
    el(0x0020, 0x0037, "DS", evenStr((s0.orientation ?? [1, 0, 0, 0, 1, 0]).join("\\")));
    el(0x0028, 0x0030, "DS", evenStr(`${s0.spacing[0]}\\${s0.spacing[1]}`));
    el(0x0018, 0x0050, "DS", evenStr(String(s0.thickness ?? 1)));
  }));
  if (opt.perFrame !== false) {
    seq(0x5200, 0x9230, () => {
      for (const s of slices) item(() => el(0x0020, 0x0032, "DS", evenStr((s.position ?? [0, 0, 0]).join("\\"))));
    });
  }
  const px: number[] = [];
  for (const s of slices) for (const v of s.pixels) px.push(v & 255, (v >> 8) & 255);
  el(0x7fe0, 0x0010, "OW", px);
  return Uint8Array.from(out);
}

/** Codificador JPEG Lossless mínimo (1 componente, 16 bits) para pruebas: Huffman fijo de categorías 0..16 con códigos de 5 bits (+ 1 de 6). */
export function jpegLosslessEncode(px: ArrayLike<number>, w: number, h: number, sel = 1, restart = 0): Uint8Array {
  const out: number[] = [0xff, 0xd8];
  const seg = (m: number, body: number[]): void => { out.push(0xff, m, ...u16be(body.length + 2), ...body); };
  const u16be = (v: number): number[] => [(v >> 8) & 255, v & 255];
  seg(0xc3, [16, ...u16be(h), ...u16be(w), 1, 1, 0x11, 0]);
  // 17 símbolos (0..16): 15 con 4 bits no cabe; usamos 16 de 5 bits y 1 de 6 bits
  const counts = new Array(16).fill(0); counts[4] = 16; counts[5] = 1;
  const vals = Array.from({ length: 17 }, (_, i) => i);
  seg(0xc4, [0, ...counts, ...vals]);
  if (restart) seg(0xdd, u16be(restart));
  seg(0xda, [1, 1, 0, sel, 0, 0]);
  // códigos canónicos: 5 bits 00000..01111 para 0..15, y 6 bits 100000 (=0b100000) para 16
  const codeOf = (s: number): [number, number] => (s < 16 ? [s, 5] : [32, 6]);
  let acc = 0, n = 0;
  const put = (v: number, bits: number): void => {
    for (let i = bits - 1; i >= 0; i--) {
      acc = (acc << 1) | ((v >> i) & 1); n++;
      if (n === 8) { out.push(acc); if (acc === 0xff) out.push(0); acc = 0; n = 0; }
    }
  };
  const flush = (): void => { while (n !== 0) put(1, 1); };
  let since = 0, rst = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (restart && since === restart) { flush(); out.push(0xff, 0xd0 + (rst++ & 7)); since = 0; }
    const first = since === 0; since++;
    const i = y * w + x;
    const ra = x > 0 ? px[i - 1] : 0, rb = y > 0 ? px[i - w] : 0, rc = x > 0 && y > 0 ? px[i - w - 1] : 0;
    let pred: number;
    if (i === 0 || (restart && first)) pred = 1 << 15;
    else if (y === 0) pred = ra;
    else if (x === 0) pred = rb;
    else pred = [0, ra, rb, rc, ra + rb - rc, ra + ((rb - rc) >> 1), rb + ((ra - rc) >> 1), (ra + rb) >> 1][sel];
    let diff = ((px[i] - pred + 32768) & 0xffff) - 32768;
    if (diff === -32768) { const [c, l] = codeOf(16); put(c, l); continue; }
    const a = Math.abs(diff);
    const cat = a === 0 ? 0 : 32 - Math.clz32(a);
    const [c, l] = codeOf(cat); put(c, l);
    if (cat) put(diff < 0 ? diff + (1 << cat) - 1 : diff, cat);
  }
  flush();
  out.push(0xff, 0xd9);
  return Uint8Array.from(out);
}
