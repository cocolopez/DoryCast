// Guardado de archivos: en Android el puente nativo (carpeta Descargas), en el resto el selector del
// sistema si existe, o descarga común.

import { isAndroid } from "./chrome";

/** Puente que inyecta MainActivity.kt en Android (ver src-tauri/android/MainActivity.kt.tpl). */
export interface AndroidBridge {
  begin(name: string, mime: string): string;
  chunk(base64: string): string;
  end(): string;
  abort(): void;
}

const CHUNK_BYTES = 768 * 1024; // múltiplo de 3: cada parte es base64 sin relleno

function toBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

function check(r: string): string {
  if (r.startsWith("error:")) throw new Error(r.slice(6));
  return r;
}

/** Guarda en Descargas/DoryCast por partes para no armar una cadena gigante. */
export async function saveWithBridge(br: AndroidBridge, name: string, bytes: Uint8Array, mime: string): Promise<void> {
  check(br.begin(name, mime));
  try {
    for (let i = 0; i < bytes.length; i += CHUNK_BYTES) {
      check(br.chunk(toBase64(bytes.subarray(i, i + CHUNK_BYTES))));
      await new Promise((r) => setTimeout(r, 0)); // deja respirar a la interfaz
    }
    check(br.end());
  } catch (err) {
    br.abort();
    throw err;
  }
}

type Picker = (o: unknown) => Promise<{ createWritable(): Promise<{ write(b: BlobPart): Promise<void>; close(): Promise<void> }> }>;

export type SaveResult = "saved" | "cancelled";

/** Guarda `bytes`. `ext` incluye el punto (".stl"). Devuelve "cancelled" si la persona cierra el selector. */
export async function saveFile(name: string, bytes: Uint8Array, description: string, ext: string, mime = "application/octet-stream"): Promise<SaveResult> {
  const bridge = isAndroid() ? (window as unknown as { AndroidBridge?: AndroidBridge }).AndroidBridge : undefined;
  if (bridge) {
    await saveWithBridge(bridge, name, bytes, mime);
    return "saved";
  }
  const picker = (window as unknown as { showSaveFilePicker?: Picker }).showSaveFilePicker;
  if (picker) {
    try {
      const h = await picker({ suggestedName: name, types: [{ description, accept: { [mime]: [ext] } }] });
      const w = await h.createWritable();
      await w.write(bytes as BlobPart);
      await w.close();
      return "saved";
    } catch (err) {
      if ((err as Error).name === "AbortError") return "cancelled";
      // Si el selector falla por otro motivo, se baja como descarga común.
    }
  }
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return "saved";
}
