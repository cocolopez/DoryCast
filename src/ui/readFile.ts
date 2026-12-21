// Lectura robusta de archivos elegidos por el usuario.
//
// En Android el selector entrega archivos "content://" y, a veces, el WebView responde
// NotReadableError («The requested file could not be read, typically due to permission problems...»)
// aunque el archivo exista: pasa con archivos de Drive o WhatsApp, o cuando el permiso temporal del
// selector se pierde. Se prueban tres formas de leer y se reintenta antes de rendirse.

import { isAndroid } from "./chrome";

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function viaReader(f: Blob): Promise<ArrayBuffer> {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result as ArrayBuffer);
    r.onerror = () => rej(r.error ?? new Error("FileReader falló"));
    r.readAsArrayBuffer(f);
  });
}

const CHUNK = 16 * 1024 * 1024;

/** Archivos grandes (un CBCT multiframe de cientos de MB): se leen de a 16 MB; una sola lectura gigante suele fallar en el WebView. */
async function viaChunks(f: Blob): Promise<ArrayBuffer> {
  const out = new Uint8Array(f.size);
  for (let off = 0; off < f.size; off += CHUNK) {
    const part = await viaReader(f.slice(off, Math.min(f.size, off + CHUNK)));
    out.set(new Uint8Array(part), off);
  }
  return out.buffer as ArrayBuffer;
}

/** Lee todo el archivo; reintenta con otros métodos y devuelve un error en castellano si no hay caso. */
export async function readFileBytes(f: Blob & { name?: string }, retries = 3, wait = 250): Promise<ArrayBuffer> {
  const readers: Array<() => Promise<ArrayBuffer>> = f.size > CHUNK * 2
    ? [() => viaChunks(f), () => f.arrayBuffer(), () => new Response(f).arrayBuffer()]
    : [() => f.arrayBuffer(), () => viaReader(f), () => new Response(f).arrayBuffer()];
  for (let i = 0; i <= retries; i++) {
    for (const read of readers) {
      try {
        return await read();
      } catch {
        /* se prueba el siguiente método */
      }
    }
    if (i < retries) await sleep(wait * (i + 1));
  }
  const name = f.name ? `«${f.name}»` : "el archivo";
  throw new Error(
    `no se pudo leer ${name}.` +
      (isAndroid()
        ? " Android no dejó abrirlo: copiá los archivos a la carpeta Descargas del teléfono (no los elijas desde Drive, WhatsApp ni «Recientes») y volvé a elegirlos."
        : " Revisá que el archivo exista y no esté abierto en otro programa."),
  );
}
