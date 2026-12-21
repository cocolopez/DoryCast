// Decodificador de JPEG Lossless (ITU T.81 proceso 14, SOF3), el que usa DICOM en 1.2.840.10008.1.2.4.57 y .4.70.
// Un solo componente, precisión 8–16 bits, predictores 1–7, transformación de punto y reinicios (DRI).
// No decodifica JPEG con pérdida (DCT) ni JPEG2000.

export interface JpegLosslessImage { width: number; height: number; precision: number; data: Uint16Array }

interface Huff { maxcode: number[]; valptr: number[]; mincode: number[]; vals: number[] }

function buildHuff(counts: number[], vals: number[]): Huff {
  const maxcode = new Array(18).fill(-1), valptr = new Array(17).fill(0), mincode = new Array(17).fill(0);
  let code = 0, k = 0;
  for (let l = 1; l <= 16; l++) {
    valptr[l] = k;
    mincode[l] = code;
    code += counts[l - 1];
    k += counts[l - 1];
    maxcode[l] = counts[l - 1] ? code - 1 : -1;
    code <<= 1;
  }
  return { maxcode, valptr, mincode, vals };
}

export function decodeJpegLossless(d: Uint8Array): JpegLosslessImage {
  let p = 0;
  if (d[0] !== 0xff || d[1] !== 0xd8) throw new Error("JPEG sin marcador SOI.");
  p = 2;
  const tables: (Huff | undefined)[] = [];
  let width = 0, height = 0, precision = 0, restart = 0, comps = 0;
  let sel = 1, pt = 0, tid = 0;
  for (;;) {
    if (p + 4 > d.length) throw new Error("JPEG cortado.");
    if (d[p] !== 0xff) throw new Error("JPEG dañado (marcador esperado).");
    const m = d[p + 1];
    const len = (d[p + 2] << 8) | d[p + 3];
    const seg = p + 4;
    if (m === 0xc3) {
      precision = d[seg]; height = (d[seg + 1] << 8) | d[seg + 2]; width = (d[seg + 3] << 8) | d[seg + 4]; comps = d[seg + 5];
    } else if (m === 0xc0 || m === 0xc1 || m === 0xc2 || (m >= 0xc5 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc)) {
      throw new Error("JPEG con pérdida o JPEG2000 no soportado (solo JPEG Lossless).");
    } else if (m === 0xc4) {
      let q = seg;
      while (q < p + 2 + len) {
        const tc = d[q] >> 4, th = d[q] & 15;
        const counts = Array.from(d.subarray(q + 1, q + 17));
        const n = counts.reduce((a, b) => a + b, 0);
        if (tc === 0) tables[th] = buildHuff(counts, Array.from(d.subarray(q + 17, q + 17 + n)));
        q += 17 + n;
      }
    } else if (m === 0xdd) restart = (d[seg] << 8) | d[seg + 1];
    else if (m === 0xda) {
      if (d[seg] !== 1) throw new Error("JPEG Lossless de varios componentes no soportado.");
      tid = d[seg + 2] >> 4; sel = d[seg + 3]; pt = d[seg + 5] & 15;
      p += 2 + len;
      break;
    }
    p += 2 + len;
  }
  if (comps !== 1 || !width || !height || precision < 8 || precision > 16) throw new Error("JPEG Lossless con parámetros no soportados.");
  const ht = tables[tid];
  if (!ht) throw new Error("JPEG sin tabla de Huffman.");
  if (sel < 1 || sel > 7) throw new Error("predictor JPEG no soportado.");

  const out = new Uint16Array(width * height);
  let bitBuf = 0, bitCnt = 0;
  const readBit = (): number => {
    if (bitCnt === 0) {
      if (p >= d.length) throw new Error("JPEG cortado.");
      let b = d[p++];
      if (b === 0xff) {
        const n = d[p];
        if (n === 0) p++;
        else { p--; throw new Error("JPEG: marcador inesperado en los datos."); }
      }
      bitBuf = b; bitCnt = 8;
    }
    bitCnt--;
    return (bitBuf >> bitCnt) & 1;
  };
  const bits = (n: number): number => { let v = 0; for (let i = 0; i < n; i++) v = (v << 1) | readBit(); return v; };
  const decodeSym = (): number => {
    let code = 0;
    for (let l = 1; l <= 16; l++) {
      code = (code << 1) | readBit();
      if (ht.maxcode[l] >= 0 && code <= ht.maxcode[l] && code >= ht.mincode[l]) return ht.vals[ht.valptr[l] + code - ht.mincode[l]];
    }
    throw new Error("JPEG: código de Huffman inválido.");
  };
  const mask = 0xffff;
  const init = 1 << (precision - pt - 1);
  let since = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (restart && since === restart) {
        // alinear a byte y saltar el marcador RSTn
        bitCnt = 0;
        while (p + 1 < d.length && !(d[p] === 0xff && d[p + 1] >= 0xd0 && d[p + 1] <= 0xd7)) p++;
        p += 2;
        since = 0;
      }
      const first = since === 0;
      since++;
      const i = y * width + x;
      const s = decodeSym();
      let diff = 0;
      if (s === 16) diff = 32768;
      else if (s > 0) {
        diff = bits(s);
        if (diff < 1 << (s - 1)) diff -= (1 << s) - 1;
      }
      const ra = x > 0 ? out[i - 1] : 0, rb = y > 0 ? out[i - width] : 0, rc = x > 0 && y > 0 ? out[i - width - 1] : 0;
      let pred: number;
      if (i === 0 || (restart && first)) pred = init;
      else if (y === 0) pred = ra;
      else if (x === 0) pred = rb;
      else {
        switch (sel) {
          case 1: pred = ra; break;
          case 2: pred = rb; break;
          case 3: pred = rc; break;
          case 4: pred = ra + rb - rc; break;
          case 5: pred = ra + ((rb - rc) >> 1); break;
          case 6: pred = rb + ((ra - rc) >> 1); break;
          default: pred = (ra + rb) >> 1;
        }
      }
      out[i] = (pred + diff) & mask;
    }
  }
  if (pt) for (let i = 0; i < out.length; i++) out[i] = (out[i] << pt) & mask;
  return { width, height, precision, data: out };
}
