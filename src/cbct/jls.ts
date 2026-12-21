// JPEG-LS (DICOM 1.2.840.10008.1.2.4.80 sin pérdida / .81 casi sin pérdida) con CharLS en WebAssembly
// (@cornerstonejs/codec-charls, licencia BSD-3). Se carga solo cuando hace falta.

interface JlsDecoder {
  getEncodedBuffer(n: number): Uint8Array;
  decode(): void;
  getFrameInfo(): { width: number; height: number; bitsPerSample: number; componentCount: number };
  getDecodedBuffer(): Uint8Array;
  delete?: () => void;
}
interface JlsModule { JpegLSDecoder: new () => JlsDecoder }

let mod: JlsModule | null = null;

export const jlsReady = (): boolean => mod !== null;

export async function initJls(wasm?: Uint8Array): Promise<void> {
  if (mod) return;
  const mj = (await import("@cornerstonejs/codec-charls/decodewasmjs")) as unknown as { default: (o: object) => Promise<JlsModule> };
  let wasmBinary = wasm;
  if (!wasmBinary) {
    const url = (await import("@cornerstonejs/codec-charls/decodewasm?url")).default as string;
    wasmBinary = new Uint8Array(await (await fetch(url)).arrayBuffer());
  }
  mod = await mj.default({ wasmBinary, print: () => {}, printErr: () => {} });
}

export interface JlsImage { width: number; height: number; data: Uint16Array }

export function decodeJls(bytes: Uint8Array): JlsImage {
  if (!mod) throw new Error("el decodificador JPEG-LS todavía no está cargado.");
  const dec = new mod.JpegLSDecoder();
  try {
    dec.getEncodedBuffer(bytes.length).set(bytes);
    dec.decode();
    const fi = dec.getFrameInfo();
    if (fi.componentCount !== 1) throw new Error("JPEG-LS de varios componentes no soportado.");
    const buf = dec.getDecodedBuffer();
    const n = fi.width * fi.height;
    const data = new Uint16Array(n);
    if (fi.bitsPerSample <= 8) for (let i = 0; i < n; i++) data[i] = buf[i];
    else {
      const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
      for (let i = 0; i < n; i++) data[i] = dv.getUint16(2 * i, true);
    }
    return { width: fi.width, height: fi.height, data };
  } catch (e) {
    throw new Error(typeof e === "number" ? "datos JPEG-LS inválidos." : (e as Error).message);
  } finally {
    dec.delete?.();
  }
}
