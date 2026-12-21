// Decodificador de JPEG con pérdida «secuencial» (DCT, Huffman): línea base (SOF0, 8 bits) y extendido (SOF1, 8 o 12 bits).
// Un solo componente (escala de grises), que es lo que usan las tomografías. No hace JPEG progresivo, aritmético ni color.

export interface JpegDctImage { width: number; height: number; precision: number; data: Uint16Array }

interface Huff { maxcode: number[]; mincode: number[]; valptr: number[]; vals: number[] }

function buildHuff(counts: number[], vals: number[]): Huff {
  const maxcode = new Array(17).fill(-1), valptr = new Array(17).fill(0), mincode = new Array(17).fill(0);
  let code = 0, k = 0;
  for (let l = 1; l <= 16; l++) {
    valptr[l] = k; mincode[l] = code;
    code += counts[l - 1]; k += counts[l - 1];
    maxcode[l] = counts[l - 1] ? code - 1 : -1;
    code <<= 1;
  }
  return { maxcode, mincode, valptr, vals };
}

const ZIGZAG = [
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28,
  35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63,
];

// COS[x][u] = C(u)/2 · cos((2x+1)uπ/16)
const COS: number[][] = [];
for (let x = 0; x < 8; x++) {
  COS.push([]);
  for (let u = 0; u < 8; u++) COS[x].push(((u === 0 ? Math.SQRT1_2 : 1) / 2) * Math.cos(((2 * x + 1) * u * Math.PI) / 16));
}

function idct8(f: Float64Array, out: Float64Array): void {
  const tmp = new Float64Array(64);
  for (let v = 0; v < 8; v++) // filas: sobre u
    for (let x = 0; x < 8; x++) {
      let s = 0;
      for (let u = 0; u < 8; u++) s += COS[x][u] * f[v * 8 + u];
      tmp[v * 8 + x] = s;
    }
  for (let x = 0; x < 8; x++) // columnas: sobre v
    for (let y = 0; y < 8; y++) {
      let s = 0;
      for (let v = 0; v < 8; v++) s += COS[y][v] * tmp[v * 8 + x];
      out[y * 8 + x] = s;
    }
}

export function decodeJpegDct(d: Uint8Array): JpegDctImage {
  if (d[0] !== 0xff || d[1] !== 0xd8) throw new Error("JPEG sin marcador SOI.");
  let p = 2;
  const qt: number[][] = [];
  const dc: (Huff | undefined)[] = [], ac: (Huff | undefined)[] = [];
  let width = 0, height = 0, precision = 0, restart = 0, comps = 0, tq = 0, td = 0, ta = 0;
  for (;;) {
    if (p + 4 > d.length) throw new Error("JPEG cortado.");
    if (d[p] !== 0xff) throw new Error("JPEG dañado (marcador esperado).");
    const m = d[p + 1];
    const len = (d[p + 2] << 8) | d[p + 3];
    const seg = p + 4, end = p + 2 + len;
    if (m === 0xc0 || m === 0xc1) {
      precision = d[seg]; height = (d[seg + 1] << 8) | d[seg + 2]; width = (d[seg + 3] << 8) | d[seg + 4]; comps = d[seg + 5];
      if (comps === 1) { if ((d[seg + 7] >> 4) !== 1 || (d[seg + 7] & 15) !== 1) throw new Error("JPEG con submuestreo no soportado."); tq = d[seg + 8]; }
    } else if (m === 0xc2 || m === 0xc9 || m === 0xca) {
      throw new Error("JPEG progresivo o aritmético no soportado.");
    } else if (m === 0xdb) {
      let q = seg;
      while (q < end) {
        const pq = d[q] >> 4, id = d[q] & 15;
        q++;
        const t = new Array(64);
        for (let i = 0; i < 64; i++) { t[ZIGZAG[i]] = pq ? (d[q] << 8) | d[q + 1] : d[q]; q += pq ? 2 : 1; }
        qt[id] = t;
      }
    } else if (m === 0xc4) {
      let q = seg;
      while (q < end) {
        const tc = d[q] >> 4, th = d[q] & 15;
        const counts = Array.from(d.subarray(q + 1, q + 17));
        const n = counts.reduce((a, b) => a + b, 0);
        const h = buildHuff(counts, Array.from(d.subarray(q + 17, q + 17 + n)));
        if (tc === 0) dc[th] = h; else ac[th] = h;
        q += 17 + n;
      }
    } else if (m === 0xdd) restart = (d[seg] << 8) | d[seg + 1];
    else if (m === 0xda) {
      if (d[seg] !== 1) throw new Error("JPEG de varios componentes no soportado.");
      td = d[seg + 2] >> 4; ta = d[seg + 2] & 15;
      p = end;
      break;
    }
    p = end;
  }
  if (comps !== 1 || !width || !height || (precision !== 8 && precision !== 12)) throw new Error("JPEG con parámetros no soportados (se esperan 8 o 12 bits, un componente).");
  const hd = dc[td], ha = ac[ta], q = qt[tq];
  if (!hd || !ha || !q) throw new Error("JPEG sin tablas.");

  let bitBuf = 0, bitCnt = 0;
  const readBit = (): number => {
    if (bitCnt === 0) {
      if (p >= d.length) throw new Error("JPEG cortado.");
      const b = d[p++];
      if (b === 0xff) {
        if (d[p] === 0) p++;
        else { p--; throw new Error("JPEG: marcador inesperado en los datos."); }
      }
      bitBuf = b; bitCnt = 8;
    }
    bitCnt--;
    return (bitBuf >> bitCnt) & 1;
  };
  const bits = (n: number): number => { let v = 0; for (let i = 0; i < n; i++) v = (v << 1) | readBit(); return v; };
  const sym = (h: Huff): number => {
    let code = 0;
    for (let l = 1; l <= 16; l++) {
      code = (code << 1) | readBit();
      if (h.maxcode[l] >= 0 && code <= h.maxcode[l] && code >= h.mincode[l]) return h.vals[h.valptr[l] + code - h.mincode[l]];
    }
    throw new Error("JPEG: código de Huffman inválido.");
  };
  const ext = (v: number, s: number): number => (s && v < 1 << (s - 1) ? v - (1 << s) + 1 : v);

  const bw = Math.ceil(width / 8), bh = Math.ceil(height / 8);
  const out = new Uint16Array(width * height);
  const maxV = (1 << precision) - 1, shift = 1 << (precision - 1);
  const coef = new Float64Array(64), px = new Float64Array(64);
  let pred = 0, since = 0;
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      if (restart && since === restart) {
        bitCnt = 0;
        while (p + 1 < d.length && !(d[p] === 0xff && d[p + 1] >= 0xd0 && d[p + 1] <= 0xd7)) p++;
        p += 2; since = 0; pred = 0;
      }
      since++;
      coef.fill(0);
      const s = sym(hd);
      pred += s ? ext(bits(s), s) : 0;
      coef[0] = pred * q[0];
      for (let k = 1; k < 64; ) {
        const rs = sym(ha);
        const r = rs >> 4, sz = rs & 15;
        if (sz === 0) { if (r === 15) { k += 16; continue; } break; }
        k += r;
        if (k > 63) throw new Error("JPEG dañado (coeficientes de más).");
        const z = ZIGZAG[k];
        coef[z] = ext(bits(sz), sz) * q[z];
        k++;
      }
      idct8(coef, px);
      for (let y = 0; y < 8 && by * 8 + y < height; y++)
        for (let x = 0; x < 8 && bx * 8 + x < width; x++) {
          const v = Math.round(px[y * 8 + x]) + shift;
          out[(by * 8 + y) * width + bx * 8 + x] = v < 0 ? 0 : v > maxV ? maxV : v;
        }
    }
  }
  return { width, height, precision, data: out };
}
