// Guardado de archivos: selector del sistema si existe, o descarga común.

type Picker = (o: unknown) => Promise<{ createWritable(): Promise<{ write(b: BlobPart): Promise<void>; close(): Promise<void> }> }>;

export type SaveResult = "saved" | "cancelled";

/** Guarda `bytes`. `ext` incluye el punto (".stl"). Devuelve "cancelled" si la persona cierra el selector. */
export async function saveFile(name: string, bytes: Uint8Array, description: string, ext: string, mime = "application/octet-stream"): Promise<SaveResult> {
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
