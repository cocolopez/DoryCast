// Lector mínimo de DICOM para CBCT/TC: una imagen por archivo, sin comprimir (Little Endian implícito o explícito).
//
// No es un lector general de DICOM: lee solo las etiquetas necesarias para armar el volumen y rechaza con un mensaje claro lo que
// no soporta (Big Endian, multiframe, color, 8 bits). Sí lee RLE Lossless y JPEG Lossless (sin pérdida), que usan algunos equipos.

import { decodeJpegLossless } from "./jpegLossless";
import { decodeJpegDct } from "./jpegDct";
import { decodeJ2k } from "./j2k";
import { decodeJls } from "./jls";
import { bigEndianToLittle, isBigEndianDicom } from "./dicomBE";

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
  /** Solo con `parseDicomHeader`: posición en el archivo (bytes) de los píxeles de este corte. */
  pixelOffset?: number;
}

const EXPLICIT_LONG = new Set(["OB", "OD", "OF", "OL", "OV", "OW", "SQ", "UC", "UN", "UR", "UT", "SV", "UV"]);
const SYNTAX_IMPLICIT = "1.2.840.10008.1.2";
const SYNTAX_EXPLICIT = "1.2.840.10008.1.2.1";
const SYNTAX_RLE = "1.2.840.10008.1.2.5";
const JPEG_LOSSLESS = new Set(["1.2.840.10008.1.2.4.57", "1.2.840.10008.1.2.4.70"]);
const JPEG_DCT = new Set(["1.2.840.10008.1.2.4.50", "1.2.840.10008.1.2.4.51"]);
const JPEG2000 = new Set(["1.2.840.10008.1.2.4.90", "1.2.840.10008.1.2.4.91"]);
const JPEG_LS = new Set(["1.2.840.10008.1.2.4.80", "1.2.840.10008.1.2.4.81"]);
const ENCAPSULATED = new Set([...JPEG_LOSSLESS, ...JPEG_DCT, ...JPEG2000, ...JPEG_LS]);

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

/** Lista los fragmentos de los píxeles encapsulados (se salta la tabla de offsets, que es el primer ítem). */
function collectFragments(u: Uint8Array, dv: DataView, start: number): Uint8Array[] {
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
  return parts;
}

const joinParts = (parts: Uint8Array[]): Uint8Array => {
  if (parts.length === 1) return parts[0];
  const out = new Uint8Array(parts.reduce((a, b) => a + b.length, 0));
  let o = 0;
  for (const b of parts) { out.set(b, o); o += b.length; }
  return out;
};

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

/** Busca elementos DS (grupo/elemento) dentro de [a,b) de una secuencia y devuelve sus valores numéricos. */
function scanDs(u: Uint8Array, dv: DataView, a: number, b: number, g: number, e: number, explicit: boolean): number[][] {
  const out: number[][] = [];
  for (let p = a; p + 8 <= b; p++) {
    if (u[p] !== (g & 255) || u[p + 1] !== g >> 8 || u[p + 2] !== (e & 255) || u[p + 3] !== e >> 8) continue;
    let len: number;
    if (explicit) {
      if (u[p + 4] !== 0x44 || u[p + 5] !== 0x53) continue; // "DS"
      len = dv.getUint16(p + 6, true);
    } else len = dv.getUint32(p + 4, true);
    const st = p + 8;
    if (len < 1 || len > 200 || st + len > b) continue;
    const v = nums(readStr(u, st, len));
    if (v.length && v.every(Number.isFinite)) { out.push(v); p = st + len - 1; }
  }
  return out;
}

/**
 * DICOM «multiframe» sin comprimir: devuelve un corte por frame. Las posiciones por frame se leen de la
 * secuencia de grupos funcionales (5200,9230); si no están, se usa el índice de frame.
 */
export function parseDicomFrames(buf: ArrayBuffer, fileName = "archivo"): DicomSlice[] {
  return parseDicomInner(buf, fileName, true);
}

export function parseDicom(buf: ArrayBuffer, fileName = "archivo"): DicomSlice {
  return parseDicomInner(buf, fileName, false)[0];
}

/**
 * Solo la cabecera de un DICOM multiframe sin comprimir de 16 bits (little endian): devuelve un corte por frame
 * **sin píxeles** (`pixels` vacío) y con `pixelOffset`. Sirve para archivos de cientos de MB que se leen por partes.
 */
export function parseDicomHeader(head: ArrayBuffer, fileName = "archivo"): DicomSlice[] {
  return parseDicomInner(head, fileName, true, true);
}

function parseDicomInner(buf0: ArrayBuffer, fileName: string, allowMulti: boolean, headerOnly = false): DicomSlice[] {
  let buf = buf0;
  if (headerOnly && isBigEndianDicom(new Uint8Array(buf0))) throw new Error(`${fileName}: Big Endian no se lee por partes.`);
  if (isBigEndianDicom(new Uint8Array(buf0))) {
    try {
      const le = bigEndianToLittle(new Uint8Array(buf0));
      buf = le.buffer.slice(le.byteOffset, le.byteOffset + le.byteLength) as ArrayBuffer;
    } catch (e) {
      throw new Error(`${fileName}: ${(e as Error).message}`);
    }
  }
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
  let frags: Uint8Array[] | null = null;
  const shared: [number, number][] = [];
  const perFrame: [number, number][] = [];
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
      if (syntax && syntax !== SYNTAX_IMPLICIT && syntax !== SYNTAX_EXPLICIT && syntax !== SYNTAX_RLE && !ENCAPSULATED.has(syntax)) {
        fail(`el DICOM usa una compresión que DoryCast no lee (${syntax}); exportalo sin compresión, en RLE, JPEG Lossless, JPEG 2000 o JPEG-LS.`);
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
      if (len === 0xffffffff && syntax !== SYNTAX_RLE && !ENCAPSULATED.has(syntax)) fail("los píxeles están encapsulados (formato comprimido), no soportado todavía.");
      if (len === 0xffffffff) frags = collectFragments(u, dv, start);
      break;
    }
    if (g === 0x5200 && (e === 0x9229 || e === 0x9230)) {
      const end = len === 0xffffffff ? skipUndefined(start) : start + len;
      (e === 0x9229 ? shared : perFrame).push([start, Math.min(end, u.length)]);
      pos = Math.min(end, u.length);
      continue;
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
  if (frames > 1 && !allowMulti) fail("DICOM multiframe (varias imágenes en un archivo).");
  if (spp !== 1) fail("imagen en color, no soportada.");
  if (bits !== 16 && !(bits === 8 && !frags)) fail(`${bits} bits por píxel no soportado (se esperan 16, o 8 sin comprimir).`);
  if (!rows || !cols) fail("faltan las dimensiones de la imagen.");
  let raw: ArrayBuffer;
  let rawOff = 0;
  if (headerOnly) {
    if (frags || bits !== 16) fail("el modo por partes solo sirve para 16 bits sin comprimir.");
    raw = new ArrayBuffer(0);
  } else if (frags) {
    // un frame por «bloque» de fragmentos: con un solo frame se juntan todos; con varios, debe haber uno por frame
    const per: Uint8Array[] = frames === 1 ? [joinParts(frags)] : frags;
    if (per.length !== frames) fail(`no puedo separar los ${frames} frames comprimidos (hay ${per.length} fragmentos).`);
    const n0 = rows * cols;
    const all = new Uint16Array(n0 * frames);
    try {
      per.forEach((f, i) => all.set(decodeFrame(syntax, f, rows, cols), i * n0));
    } catch (e) {
      return fail((e as Error).message);
    }
    raw = all.buffer as ArrayBuffer;
  } else if (bits === 8) {
    const n8 = rows * cols * frames;
    if (pixelLen < n8 || pixelPos + n8 > u.length) fail("faltan píxeles (archivo cortado).");
    const all = new Uint16Array(n8);
    for (let i = 0; i < n8; i++) all[i] = pixRep === 1 ? ((u[pixelPos + i] << 24) >> 24) & 0xffff : u[pixelPos + i];
    raw = all.buffer as ArrayBuffer;
  } else {
    if (pixelLen < rows * cols * 2 * frames || pixelPos + rows * cols * 2 * frames > u.length) fail("faltan píxeles (archivo cortado).");
    // Sin copia intermedia: cada corte se copia directo del archivo (en un CBCT de cientos de MB evita duplicar la memoria).
    raw = buf;
    rawOff = pixelPos;
  }
  const signed = pixRep === 1;
  const ps = tags["00280030"] ? nums(tags["00280030"]) : [1, 1];
  const ipp = tags["00200032"] ? nums(tags["00200032"]) : null;
  const iop = tags["00200037"] ? nums(tags["00200037"]) : null;
  const ok = (a: number[] | null, n: number): boolean => !!a && a.length === n && a.every(Number.isFinite);
  const frameIpp: number[][] = [];
  for (const [a, b] of perFrame) frameIpp.push(...scanDs(u, dv, a, b, 0x0020, 0x0032, explicit));
  const sharedFind = (g: number, e: number): number[] | null => {
    for (const [a, b] of [...shared, ...perFrame]) {
      const r = scanDs(u, dv, a, b, g, e, explicit);
      if (r.length) return r[0];
    }
    return null;
  };
  const ps2 = tags["00280030"] ? ps : sharedFind(0x0028, 0x0030) ?? ps;
  const iop2 = iop ?? sharedFind(0x0020, 0x0037);
  const thick = tags["00180050"] ? Number(tags["00180050"]) : (sharedFind(0x0018, 0x0050)?.[0] ?? null);
  const base = {
    rows, cols, signed,
    slope: Number(tags["00281053"] ?? 1) || 1,
    intercept: Number(tags["00281052"] ?? 0) || 0,
    orientation: ok(iop2, 6) ? (iop2 as [number, number, number, number, number, number]) : null,
    spacing: ok(ps2, 2) && ps2[0] > 0 && ps2[1] > 0 ? ([ps2[0], ps2[1]] as [number, number]) : ([1, 1] as [number, number]),
    thickness: thick,
    series: tags["0020000e"] ?? "",
  };
  const out: DicomSlice[] = [];
  const n = rows * cols;
  for (let f = 0; f < frames; f++) {
    const part = headerOnly ? raw : frames === 1 && rawOff === 0 ? raw : raw.slice(rawOff + f * n * 2, rawOff + (f + 1) * n * 2);
    const pos = frames === 1 ? ipp : frameIpp.length === frames ? frameIpp[f] : null;
    out.push({
      ...base,
      pixels: headerOnly ? new Uint16Array(0) : signed ? new Int16Array(part) : new Uint16Array(part),
      ...(headerOnly ? { pixelOffset: pixelPos + f * n * 2 } : {}),
      position: ok(pos, 3) ? (pos as [number, number, number]) : null,
      instance: frames === 1 ? Number(tags["00200013"] ?? 0) || 0 : f + 1,
    });
  }
  return out;
}

/** Decodifica un frame comprimido y devuelve rows×cols valores de 16 bits (patrón de bits crudo, con o sin signo). */
function decodeFrame(syntax: string, f: Uint8Array, rows: number, cols: number): Uint16Array {
  const chk = (w: number, h: number): void => {
    if (w !== cols || h !== rows) throw new Error("la imagen comprimida no coincide con las dimensiones del DICOM.");
  };
  if (syntax === SYNTAX_RLE) return new Uint16Array(decodeRle16(f, rows * cols));
  if (JPEG_LOSSLESS.has(syntax)) { const j = decodeJpegLossless(f); chk(j.width, j.height); return j.data; }
  if (JPEG_DCT.has(syntax)) { const j = decodeJpegDct(f); chk(j.width, j.height); return j.data; }
  if (JPEG2000.has(syntax)) { const j = decodeJ2k(f); chk(j.width, j.height); return j.data; }
  if (JPEG_LS.has(syntax)) { const j = decodeJls(f); chk(j.width, j.height); return j.data; }
  throw new Error("formato comprimido no soportado.");
}
