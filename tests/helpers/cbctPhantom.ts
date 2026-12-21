// Fantoma CBCT sintético y escritor de DICOM mínimo para las pruebas.
import type { DicomSlice } from "../../src/cbct/dicom";

export interface PhantomOpts {
  n?: number;
  spacing?: number;
  /** Cavidad de aire (tipo seno) bajo la superficie. */
  cavity?: boolean;
  /** Si se da, reemplaza al fantoma estándar: HU en cada punto (mm del paciente). */
  fn?: (x: number, y: number, z: number) => number;
}

/**
 * Cubo de n×n×n vóxeles, centrado en el origen del paciente. Arriba (z>0) aire; abajo, «hueso»:
 * cortical de 1 mm (1200 HU) sobre esponjoso (400 HU). Un cilindro vertical muy denso (1700 HU, radio 2 mm) en x = 8 mm
 * hace de raíz. Con `cavity`, una caja de aire entre z = −12 y −6 en |x|,|y| < 3 mm.
 */
export function phantomHU(x: number, y: number, z: number, o: PhantomOpts = {}): number {
  if (o.fn) return o.fn(x, y, z);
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
export function dicomBytes(s: DicomSlice, opt: { implicit?: boolean; syntax?: string; withSequence?: boolean; rle?: boolean; jpeg?: { sel?: number; restart?: number }; jpegRaw?: { syntax: string; bytes: Uint8Array } } = {}): Uint8Array {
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
  const syntax = opt.syntax ?? (opt.jpegRaw ? opt.jpegRaw.syntax : opt.jpeg ? "1.2.840.10008.1.2.4.70" : opt.rle ? "1.2.840.10008.1.2.5" : opt.implicit ? "1.2.840.10008.1.2" : "1.2.840.10008.1.2.1");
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
  if (opt.jpeg || opt.jpegRaw) {
    const raw = Uint16Array.from(s.pixels, (v) => v & 0xffff);
    const frag = opt.jpegRaw ? Array.from(opt.jpegRaw.bytes) : Array.from(jpegLosslessEncode(raw, s.cols, s.rows, opt.jpeg!.sel ?? 1, opt.jpeg!.restart ?? 0));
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
export function multiframeBytes(slices: DicomSlice[], opt: { perFrame?: boolean; syntax?: string; frames?: Uint8Array[]; bits8?: boolean } = {}): Uint8Array {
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
  el(0x0002, 0x0010, "UI", evenStr(opt.syntax ?? "1.2.840.10008.1.2.1", "\0"));
  el(0x0020, 0x000e, "UI", evenStr(s0.series, "\0"));
  el(0x0028, 0x0002, "US", u16(1));
  el(0x0028, 0x0008, "IS", evenStr(String(slices.length)));
  el(0x0028, 0x0010, "US", u16(s0.rows));
  el(0x0028, 0x0011, "US", u16(s0.cols));
  el(0x0028, 0x0100, "US", u16(opt.bits8 ? 8 : 16));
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
  if (opt.frames) {
    out.push(...u16(0x7fe0), ...u16(0x0010), ...enc("OB"), 0, 0, ...u32(0xffffffff));
    out.push(...u16(0xfffe), ...u16(0xe000), ...u32(0)); // tabla de offsets vacía
    for (const f of opt.frames) {
      const b = Array.from(f);
      if (b.length % 2) b.push(0);
      out.push(...u16(0xfffe), ...u16(0xe000), ...u32(b.length), ...b);
    }
    out.push(...u16(0xfffe), ...u16(0xe0dd), ...u32(0));
    return Uint8Array.from(out);
  }
  const px: number[] = [];
  for (const s of slices) for (const v of s.pixels) { if (opt.bits8) px.push(v & 255); else px.push(v & 255, (v >> 8) & 255); }
  el(0x7fe0, 0x0010, opt.bits8 ? "OB" : "OW", px);
  return Uint8Array.from(out);
}

/** Codificador JPEG secuencial (DCT) mínimo, 1 componente, 8 o 12 bits, cuantización plana `q`. Huffman: DC 5 bits (cat. 0..15), AC 8 bits (símbolos 0..127) o 9 bits (128..255). */
export function jpegDctEncode(px: ArrayLike<number>, w: number, h: number, bitsP = 12, q = 1, restart = 0): Uint8Array {
  const zz = [0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63];
  const out: number[] = [0xff, 0xd8];
  const be = (v: number): number[] => [(v >> 8) & 255, v & 255];
  const seg = (m: number, body: number[]): void => { out.push(0xff, m, ...be(body.length + 2), ...body); };
  seg(0xdb, [0, ...zz.map(() => q)]);
  seg(bitsP === 8 ? 0xc0 : 0xc1, [bitsP, ...be(h), ...be(w), 1, 1, 0x11, 0]);
  const dcCounts = new Array(16).fill(0); dcCounts[4] = 16;
  seg(0xc4, [0x00, ...dcCounts, ...Array.from({ length: 16 }, (_, i) => i)]);
  const acCounts = new Array(16).fill(0); acCounts[7] = 128; acCounts[8] = 128;
  seg(0xc4, [0x10, ...acCounts, ...Array.from({ length: 256 }, (_, i) => i)]);
  if (restart) seg(0xdd, be(restart));
  seg(0xda, [1, 1, 0x00, 0, 63, 0]);
  let acc = 0, n = 0;
  const put = (v: number, bits: number): void => {
    for (let i = bits - 1; i >= 0; i--) {
      acc = (acc << 1) | ((v >> i) & 1); n++;
      if (n === 8) { out.push(acc); if (acc === 0xff) out.push(0); acc = 0; n = 0; }
    }
  };
  const flush = (): void => { while (n !== 0) put(1, 1); };
  const putAc = (sy: number): void => (sy < 128 ? put(sy, 8) : put(256 + sy - 128, 9));
  const cat = (v: number): number => (v === 0 ? 0 : 32 - Math.clz32(Math.abs(v)));
  const putVal = (v: number, c: number): void => { if (c) put(v < 0 ? v + (1 << c) - 1 : v, c); };
  const shift = 1 << (bitsP - 1);
  const bw = Math.ceil(w / 8), bh = Math.ceil(h / 8);
  let pred = 0, since = 0, rst = 0;
  for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
    if (restart && since === restart) { flush(); out.push(0xff, 0xd0 + (rst++ & 7)); since = 0; pred = 0; }
    since++;
    const blk: number[] = [];
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
      const xx = Math.min(bx * 8 + x, w - 1), yy = Math.min(by * 8 + y, h - 1);
      blk.push(px[yy * w + xx] - shift);
    }
    const F: number[] = new Array(64);
    for (let v = 0; v < 8; v++) for (let u = 0; u < 8; u++) {
      let sum = 0;
      for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) sum += blk[y * 8 + x] * Math.cos(((2 * x + 1) * u * Math.PI) / 16) * Math.cos(((2 * y + 1) * v * Math.PI) / 16);
      F[v * 8 + u] = Math.round((0.25 * (u ? 1 : Math.SQRT1_2) * (v ? 1 : Math.SQRT1_2) * sum) / q);
    }
    const dcd = F[0] - pred; pred = F[0];
    const c0 = cat(dcd); put(c0, 5); putVal(dcd, c0);
    let run = 0;
    for (let k = 1; k < 64; k++) {
      const v = F[zz[k]];
      if (v === 0) { run++; continue; }
      while (run > 15) { putAc(0xf0); run -= 16; }
      const c = cat(v);
      putAc((run << 4) | c); putVal(v, c);
      run = 0;
    }
    if (run) putAc(0x00);
  }
  flush();
  out.push(0xff, 0xd9);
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


/** DICOM Explicit VR Big Endian armado a mano (independiente del lector): un corte de 16 bits con una secuencia de ejemplo. */
export function bigEndianBytes(s: DicomSlice): Uint8Array {
  const out: number[] = [];
  const le16 = (v: number): number[] => [v & 255, (v >> 8) & 255];
  const be16 = (v: number): number[] => [(v >> 8) & 255, v & 255];
  const be32 = (v: number): number[] => [(v >>> 24) & 255, (v >> 16) & 255, (v >> 8) & 255, v & 255];
  const str = (t: string): number[] => Array.from(t, (c) => c.charCodeAt(0));
  for (let i = 0; i < 128; i++) out.push(0);
  out.push(...str("DICM"));
  const uid = str("1.2.840.10008.1.2.2\0");
  out.push(...le16(2), ...le16(0x10), ...str("UI"), ...le16(uid.length), ...uid);
  const ev = (g: number, e: number, vr: string, data: number[]): void => {
    out.push(...be16(g), ...be16(e), ...str(vr));
    if (["OB", "OW", "SQ", "UN", "UT"].includes(vr)) out.push(0, 0, ...be32(data.length)); else out.push(...be16(data.length));
    out.push(...data);
  };
  const pad = (t: string, c = " "): number[] => str(t.length % 2 ? t + c : t);
  ev(0x0008, 0x0016, "UI", pad("1.2.840.10008.5.1.4.1.1.2", "\0"));
  // secuencia con longitud indefinida y un ítem con un US (para probar la recursión)
  out.push(...be16(0x0008), ...be16(0x1140), ...str("SQ"), 0, 0, ...be32(0xffffffff));
  out.push(...be16(0xfffe), ...be16(0xe000), ...be32(0xffffffff));
  ev(0x0028, 0x0010, "US", be16(7));
  out.push(...be16(0xfffe), ...be16(0xe00d), ...be32(0), ...be16(0xfffe), ...be16(0xe0dd), ...be32(0));
  ev(0x0020, 0x000e, "UI", pad(s.series || "1.2.3", "\0"));
  ev(0x0020, 0x0013, "IS", pad(String(s.instance)));
  if (s.position) ev(0x0020, 0x0032, "DS", pad(s.position.join("\\")));
  ev(0x0020, 0x0037, "DS", pad((s.orientation ?? [1, 0, 0, 0, 1, 0]).join("\\")));
  ev(0x0028, 0x0002, "US", be16(1));
  ev(0x0028, 0x0010, "US", be16(s.rows));
  ev(0x0028, 0x0011, "US", be16(s.cols));
  ev(0x0028, 0x0030, "DS", pad(`${s.spacing[0]}\\${s.spacing[1]}`));
  ev(0x0028, 0x0100, "US", be16(16));
  ev(0x0028, 0x0103, "US", be16(s.signed ? 1 : 0));
  ev(0x0028, 0x1052, "DS", pad(String(s.intercept)));
  ev(0x0028, 0x1053, "DS", pad(String(s.slope)));
  const px: number[] = [];
  for (const v of s.pixels) px.push(...be16(v & 0xffff));
  ev(0x7fe0, 0x0010, "OW", px);
  return Uint8Array.from(out);
}
