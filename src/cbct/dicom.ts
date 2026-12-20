// Lector mínimo de DICOM para CBCT/TC: una imagen por archivo, sin comprimir (Little Endian implícito o explícito).
//
// No es un lector general de DICOM: lee solo las etiquetas necesarias para armar el volumen y rechaza con un mensaje claro lo que
// no soporta (JPEG/JPEG2000, Big Endian, multiframe, color, 8 bits). Sí lee RLE Lossless (sin pérdida), que usan algunos equipos.

export interface DicomSlice {
  rows: number;
  cols: number;
  /** Valores crudos (16 bits) con signo o sin signo según `signed`. */
  pixels: Int16Array | Uint16Array;
  signed: boolean;
  slope: number;
  intercept: number;
  /** Posición del primer píxel en el paciente (mm) o null si falta. */
  position: [number, number, number] | null;
  /** Cosenos directores de las filas (hacia las columnas) y de las columnas (hacia las filas). */
  orientation: [number, number, number, number, number, number] | null;
  /** Separación entre filas y entre columnas (mm). */
  spacing: [number, number];
  instance: number;
  thickness: number | null;
  series: string;
}

const EXPLICIT_LONG = new Set(["OB", "OD", "OF", "OL", "OV", "OW", "SQ", "UC", "UN", "UR", "UT", "SV", "UV"]);
const SYNTAX_IMPLICIT = "1.2.840.10008.1.2";
const SYNTAX_EXPLICIT = "1.2.840.10008.1.2.1";
const SYNTAX_RLE = "1.2.840.10008.1.2.5";

const readStr = (buf: Uint8Array, pos: number, len: number): string => {
  let s = "";
  for (let i = 0; i < len; i++) s += String.fromCharCode(buf[pos + i]);
  return s.replace(/[\0 ]+$/g, "").trim();
};
const nums = (s: string): number[] => s.split("\\").map((x) => Number(x.trim()));

/** ¿Parece un archivo DICOM? (prefijo «DICM» o primer grupo 0008/0002 válido). */
export function looksLikeDicom(buf: ArrayBuffer): boolean {
  if (buf.byteLength < 140) return false;
  const u = new Uint8Array(buf);
  if (readStr(u, 128, 4) === "DICM") return true;
  const dv = new DataView(buf);
  const g = dv.getUint16(0, true);
  return (g === 0x0008 || g === 0x0002) && dv.getUint16(2, true) < 0x0100;
}

/** Junta los fragmentos de los píxeles encapsulados (se salta la tabla de offsets, que es el primer ítem). */
function collectFragments(u: Uint8Array, dv: DataView, start: number): Uint8Array {
  const parts: Uint8Array[] = [];
  let p = start, first = true;
  while (p + 8 <= u.length) {
    const g = dv.getUint16(p, true), e = dv.getUint16(p + 2, true), len = dv.getUint32(p + 4, true);
    if (g === 0xfffe && e === 0xe0dd) break;
    if (g !== 0xfffe || e !== 0xe000 || len === 0xffffffff || p + 8 + len > u.length) throw new Error("píxeles encapsulados dañados.");
    if (!first) parts.push(u.subarray(p + 8, p + 8 + len));
    first = false;
    p += 8 + len;
  }
  const out = new Uint8Array(parts.reduce((a, b) => a + b.length, 0));
  let o = 0;
  for (const b of parts) { out.set(b, o); o += b.length; }
  return out;
}

/** RLE Lossless (PackBits por segmento) de una imagen de 16 bits: segmento 0 = byte alto, segmento 1 = byte bajo. */
export function decodeRle16(d: Uint8Array, n: number): ArrayBuffer {
  if (d.length < 64) throw new Error("datos RLE incompletos.");
  const dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const nseg = dv.getUint32(0, true);
  if (nseg !== 2) throw new Error(`RLE con ${nseg} segmentos no soportado (se esperan 2 para 16 bits).`);
  const out = new Uint8Array(n * 2);
  for (let s = 0; s < 2; s++) {
    let p = dv.getUint32(4 + 4 * s, true);
    const end = s === 0 ? dv.getUint32(8, true) : d.length;
    let o = 0;
    const base = 1 - s; // el segmento 0 (alto) va en la posición 1 de cada par little-endian
    while (o < n && p < end) {
      const c = (d[p++] << 24) >> 24;
      if (c >= 0) {
        for (let k = 0; k <= c && o < n; k++) out[2 * o++ + base] = d[p++];
      } else if (c !== -128) {
        const v = d[p++];
        for (let k = 0; k < 1 - c && o < n; k++) out[2 * o++ + base] = v;
      }
    }
    if (o < n) throw new Error("datos RLE cortados.");
  }
  return out.buffer;
}

export function parseDicom(buf: ArrayBuffer, fileName = "archivo"): DicomSlice {
  const u = new Uint8Array(buf);
  const dv = new DataView(buf);
  const fail = (msg: string): never => {
    throw new Error(`${fileName}: ${msg}`);
  };
  let pos = readStr(u, 128, 4) === "DICM" ? 132 : 0;
  let syntax = "";
  let explicit = true;
  let metaEnd = -1;
  const tags: Record<string, string> = {};
  let rleData: Uint8Array | null = null;
  let rows = 0, cols = 0, bits = 0, pixRep = 0, spp = 1, frames = 1, pixelPos = -1, pixelLen = 0;

  /** Salta un elemento de longitud indefinida (secuencia/ítem) y devuelve la posición siguiente. */
  const skipUndefined = (p: number): number => {
    while (p + 8 <= u.length) {
      const g = dv.getUint16(p, true), e = dv.getUint16(p + 2, true);
      const len = dv.getUint32(p + 4, true);
      if (g === 0xfffe && e === 0xe0dd) return p + 8; // fin de secuencia
      if (g === 0xfffe && e === 0xe000) {
        if (len === 0xffffffff) p = skipItem(p + 8);
        else p += 8 + len;
      } else p += 8;
    }
    return u.length;
  };
  const skipItem = (p: number): number => {
    while (p + 8 <= u.length) {
      const g = dv.getUint16(p, true), e = dv.getUint16(p + 2, true);
      if (g === 0xfffe && e === 0xe00d) return p + 8; // fin de ítem
      // elemento interno (en secuencias suele ser del mismo tipo de VR que el resto)
      let vr = "";
      let len: number, hdr: number;
      if (explicit) {
        vr = String.fromCharCode(u[p + 4], u[p + 5]);
        if (EXPLICIT_LONG.has(vr)) { len = dv.getUint32(p + 8, true); hdr = 12; } else { len = dv.getUint16(p + 6, true); hdr = 8; }
      } else { len = dv.getUint32(p + 4, true); hdr = 8; }
      if (len === 0xffffffff) p = skipUndefined(p + hdr);
      else p += hdr + len;
    }
    return u.length;
  };

  while (pos + 8 <= u.length) {
    const g = dv.getUint16(pos, true), e = dv.getUint16(pos + 2, true);
    if (g === 0xfffe) break;
    // Terminó el encabezado «meta» (grupo 0002): desde acá manda la sintaxis de transferencia.
    if (g !== 0x0002 && metaEnd < 0) {
      metaEnd = pos;
      if (syntax && syntax !== SYNTAX_IMPLICIT && syntax !== SYNTAX_EXPLICIT && syntax !== SYNTAX_RLE) {
        if (syntax === "1.2.840.10008.1.2.2") fail("DICOM Big Endian no soportado.");
        fail("el DICOM está comprimido (JPEG/JPEG2000/RLE) y DoryCast aún no lo lee; exportalo sin compresión desde el software del tomógrafo.");
      }
      explicit = syntax !== SYNTAX_IMPLICIT;
    }
    const inMeta = g === 0x0002;
    const useExplicit = inMeta ? true : explicit;
    let vr = "";
    let len: number, hdr: number;
    if (useExplicit) {
      vr = String.fromCharCode(u[pos + 4], u[pos + 5]);
      if (EXPLICIT_LONG.has(vr)) { len = dv.getUint32(pos + 8, true); hdr = 12; } else { len = dv.getUint16(pos + 6, true); hdr = 8; }
    } else { len = dv.getUint32(pos + 4, true); hdr = 8; }
    const start = pos + hdr;
    if (g === 0x7fe0 && e === 0x0010) {
      pixelPos = start;
      pixelLen = len;
      if (len === 0xffffffff && syntax !== SYNTAX_RLE) fail("los píxeles están encapsulados (formato comprimido), no soportado todavía.");
      if (len === 0xffffffff) rleData = collectFragments(u, dv, start);
      break;
    }
    if (len === 0xffffffff) { pos = skipUndefined(start); continue; }
    if (start + len > u.length) fail("archivo cortado o dañado.");
    const key = g.toString(16).padStart(4, "0") + e.toString(16).padStart(4, "0");
    if (g === 0x0028 && (e === 0x0010 || e === 0x0011 || e === 0x0100 || e === 0x0103 || e === 0x0002) && len >= 2) {
      const v = dv.getUint16(start, true);
      if (e === 0x0010) rows = v; else if (e === 0x0011) cols = v; else if (e === 0x0100) bits = v; else if (e === 0x0103) pixRep = v; else spp = v;
    } else if (len < 256 && g !== 0x7fe0) tags[key] = readStr(u, start, len);
    if (key === "00020010") syntax = tags[key];
    pos = start + len;
  }
  if (pixelPos < 0) fail("no tiene píxeles (¿es una imagen DICOM?).");
  if (metaEnd < 0 && !syntax) explicit = false;
  frames = Number(tags["00280008"] ?? 1) || 1;
  if (frames > 1) fail("DICOM multiframe (varias imágenes en un archivo) no soportado todavía.");
  if (spp !== 1) fail("imagen en color, no soportada.");
  if (bits !== 16) fail(`${bits} bits por píxel no soportado (se esperan 16).`);
  if (!rows || !cols) fail("faltan las dimensiones de la imagen.");
  let raw: ArrayBuffer;
  if (rleData) {
    try {
      raw = decodeRle16(rleData, rows * cols);
    } catch (e) {
      return fail((e as Error).message);
    }
  } else {
    if (pixelLen < rows * cols * 2 || pixelPos + rows * cols * 2 > u.length) fail("faltan píxeles (archivo cortado).");
    raw = buf.slice(pixelPos, pixelPos + rows * cols * 2);
  }
  const signed = pixRep === 1;
  const ps = tags["00280030"] ? nums(tags["00280030"]) : [1, 1];
  const ipp = tags["00200032"] ? nums(tags["00200032"]) : null;
  const iop = tags["00200037"] ? nums(tags["00200037"]) : null;
  const ok = (a: number[] | null, n: number): boolean => !!a && a.length === n && a.every(Number.isFinite);
  return {
    rows, cols, signed,
    pixels: signed ? new Int16Array(raw) : new Uint16Array(raw),
    slope: Number(tags["00281053"] ?? 1) || 1,
    intercept: Number(tags["00281052"] ?? 0) || 0,
    position: ok(ipp, 3) ? (ipp as [number, number, number]) : null,
    orientation: ok(iop, 6) ? (iop as [number, number, number, number, number, number]) : null,
    spacing: ok(ps, 2) && ps[0] > 0 && ps[1] > 0 ? [ps[0], ps[1]] : [1, 1],
    instance: Number(tags["00200013"] ?? 0) || 0,
    thickness: tags["00180050"] ? Number(tags["00180050"]) : null,
    series: tags["0020000e"] ?? "",
  };
}
