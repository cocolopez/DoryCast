// DICOM «Explicit VR Big Endian» (1.2.840.10008.1.2.2, retirado del estándar pero todavía presente en archivos viejos):
// se convierte el conjunto de datos a Little Endian antes de leerlo con el lector normal.

const LONG_VR = new Set(["OB", "OD", "OF", "OL", "OV", "OW", "SQ", "SV", "UC", "UN", "UR", "UT", "UV"]);
const SWAP2 = new Set(["US", "SS", "OW", "AT"]);
const SWAP4 = new Set(["UL", "SL", "FL", "OL", "OF"]);
const SWAP8 = new Set(["FD", "OD", "SV", "UV", "OV"]);
const BE_UID = "1.2.840.10008.1.2.2";

/** ¿El archivo declara la sintaxis Big Endian? (se busca en el encabezado «meta», que siempre es Little Endian). */
export function isBigEndianDicom(u: Uint8Array): boolean {
  const n = Math.min(u.length, 600);
  const pat = Array.from(BE_UID, (c) => c.charCodeAt(0));
  for (let i = 0; i + pat.length <= n; i++) {
    let ok = true;
    for (let k = 0; k < pat.length; k++) if (u[i + k] !== pat[k]) { ok = false; break; }
    if (ok && (u[i + pat.length] === 0 || u[i + pat.length] === 0x20 || i + pat.length >= u.length)) return true;
  }
  return false;
}

/** Devuelve una copia en Little Endian explícito (y con la sintaxis cambiada a 1.2.840.10008.1.2.1). */
export function bigEndianToLittle(src: Uint8Array): Uint8Array {
  const out = Uint8Array.from(src);
  const be16 = (p: number): number => (src[p] << 8) | src[p + 1];
  const be32 = (p: number): number => ((src[p] << 24) | (src[p + 1] << 16) | (src[p + 2] << 8) | src[p + 3]) >>> 0;
  const rev = (p: number, size: number, n: number): void => {
    for (let k = 0; k < n; k++) for (let b = 0; b < size; b++) out[p + k * size + b] = src[p + k * size + size - 1 - b];
  };
  const put16 = (p: number, v: number): void => { out[p] = v & 255; out[p + 1] = (v >> 8) & 255; };
  const put32 = (p: number, v: number): void => { out[p] = v & 255; out[p + 1] = (v >>> 8) & 255; out[p + 2] = (v >>> 16) & 255; out[p + 3] = (v >>> 24) & 255; };

  // 1) saltar el encabezado: preámbulo + «DICM» + grupo 0002 (Little Endian explícito)
  let pos = 0;
  if (src.length > 132 && src[128] === 0x44 && src[129] === 0x49 && src[130] === 0x43 && src[131] === 0x4d) pos = 132;
  while (pos + 8 <= src.length) {
    const g = src[pos] | (src[pos + 1] << 8);
    if (g !== 0x0002) break;
    const vr = String.fromCharCode(src[pos + 4], src[pos + 5]);
    let len: number, hdr: number;
    if (LONG_VR.has(vr)) { len = src[pos + 8] | (src[pos + 9] << 8) | (src[pos + 10] << 16) | (src[pos + 11] << 24); hdr = 12; } else { len = src[pos + 6] | (src[pos + 7] << 8); hdr = 8; }
    if (len >= 18 && src[pos + hdr + 18] !== undefined) {
      const s = String.fromCharCode(...src.subarray(pos + hdr, pos + hdr + 19));
      if (s === BE_UID) out[pos + hdr + 18] = 0x31; // ...1.2.2 → ...1.2.1
    }
    pos += hdr + len;
  }

  // 2) resto: Big Endian explícito → se invierte tag, longitud y valores numéricos según el VR
  const walk = (p0: number, end: number): number => {
    let p = p0;
    while (p + 8 <= end) {
      const g = be16(p), e = be16(p + 2);
      put16(p, g); put16(p + 2, e);
      if (g === 0xfffe) { // ítem o delimitador: tag + longitud de 4 bytes (sin VR)
        const len = be32(p + 4);
        put32(p + 4, len);
        if (e === 0xe000) {
          p += 8;
          if (len === 0xffffffff) p = walk(p, end); // termina en el delimitador de ítem, que consume `walk`
          else { walk(p, Math.min(end, p + len)); p += len; }
          continue;
        }
        p += 8;
        if (e === 0xe00d || e === 0xe0dd) return p; // fin de ítem / secuencia
        continue;
      }
      const vr = String.fromCharCode(src[p + 4], src[p + 5]);
      let len: number, hdr: number;
      if (LONG_VR.has(vr)) { len = be32(p + 8); put32(p + 8, len); hdr = 12; } else { len = be16(p + 6); put16(p + 6, len); hdr = 8; }
      const vs = p + hdr;
      if (vr === "SQ") {
        if (len === 0xffffffff) p = walk(vs, end);
        else { walk(vs, Math.min(end, vs + len)); p = vs + len; }
        continue;
      }
      if (len === 0xffffffff) throw new Error("DICOM Big Endian con píxeles encapsulados no soportado.");
      if (vs + len > end) throw new Error("archivo cortado o dañado.");
      if (SWAP2.has(vr)) rev(vs, 2, len >> 1);
      else if (SWAP4.has(vr)) rev(vs, 4, len >> 2);
      else if (SWAP8.has(vr)) rev(vs, 8, len >> 3);
      p = vs + len;
    }
    return p;
  };
  walk(pos, src.length);
  return out;
}
