// JPEG 2000 (DICOM 1.2.840.10008.1.2.4.90 / .91) con OpenJPEG compilado a WebAssembly (@cornerstonejs/codec-openjpeg, MIT).
// El módulo se carga solo cuando hace falta (carga diferida). La decodificación es síncrona una vez inicializado.

interface J2kDecoder {
  getEncodedBuffer(n: number): Uint8Array;
  decode(): void;
  getFrameInfo(): { width: number; height: number; bitsPerSample: number; componentCount: number; isSigned: boolean };
  getDecodedBuffer(): Uint8Array;
  delete?: () => void;
}
interface J2kModule { J2KDecoder: new () => J2kDecoder }

let mod: J2kModule | null = null;

export const j2kReady = (): boolean => mod !== null;

/** Carga el decodificador. `wasm` permite pasar los bytes del .wasm (pruebas); en la app se descarga del paquete. */
export async function initJ2k(wasm?: Uint8Array): Promise<void> {
  if (mod) return;
  const mj = (await import("@cornerstonejs/codec-openjpeg/decodewasmjs")) as unknown as { default: (o: object) => Promise<J2kModule> };
  let wasmBinary = wasm;
  if (!wasmBinary) {
    const url = (await import("@cornerstonejs/codec-openjpeg/decodewasm?url")).default as string;
    wasmBinary = new Uint8Array(await (await fetch(url)).arrayBuffer());
  }
  mod = await mj.default({ wasmBinary, print: () => {}, printErr: () => {} });
}

export interface J2kImage { width: number; height: number; bits: number; signed: boolean; data: Uint16Array }

export function decodeJ2k(bytes: Uint8Array): J2kImage {
  if (!mod) throw new Error("el decodificador JPEG 2000 todavía no está cargado.");
  const dec = new mod.J2KDecoder();
  try {
    dec.getEncodedBuffer(bytes.length).set(bytes);
    dec.decode();
    const fi = dec.getFrameInfo();
    if (fi.componentCount !== 1) throw new Error("JPEG 2000 de varios componentes no soportado.");
    const buf = dec.getDecodedBuffer();
    const n = fi.width * fi.height;
    const data = new Uint16Array(n);
    if (fi.bitsPerSample <= 8) {
      for (let i = 0; i < n; i++) data[i] = fi.isSigned ? (buf[i] << 24) >> 24 : buf[i];
    } else {
      const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
      for (let i = 0; i < n; i++) data[i] = dv.getUint16(2 * i, true);
    }
    return { width: fi.width, height: fi.height, bits: fi.bitsPerSample, signed: fi.isSigned, data };
  } catch (e) {
    throw new Error(typeof e === "number" ? "datos JPEG 2000 inválidos." : (e as Error).message);
  } finally {
    dec.delete?.();
  }
}
