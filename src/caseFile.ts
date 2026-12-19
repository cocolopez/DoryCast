// Formato del archivo de caso (.dory): guarda los modelos, la segmentación y el setup para poder
// seguir otro día. Es un contenedor simple, sin dependencias:
//
//   "DORYCASE" (8 bytes) · versión (1 byte) · gzip (1 byte: 1 = el resto va comprimido) · resto
//   resto = largo del encabezado (uint32) · encabezado JSON (UTF-8) · bloques binarios en el orden
//           que dice el encabezado (`blobs`: nombre y largo en bytes).
//
// Los modelos se guardan tal cual se abrieron (el .stl/.ply original), así que al abrir el caso
// se leen con el mismo código y los índices de vértices de la segmentación siguen valiendo.

const MAGIC = "DORYCASE";
export const CASE_VERSION = 1;
export const CASE_EXTENSION = ".dory";

export interface BlobInfo {
  name: string;
  length: number;
}

/** Lo que va en el encabezado: datos chicos; los binarios van aparte. */
export interface CaseHeader {
  app: string;
  appVersion: string;
  savedAt: string;
  /** Contenido libre (lo arma main.ts), debe ser JSON. */
  data: unknown;
  blobs: BlobInfo[];
}

export interface CaseContent {
  app: string;
  appVersion: string;
  data: unknown;
  blobs: Record<string, Uint8Array>;
}

const enc = new TextEncoder();
const dec = new TextDecoder();

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}

/** Arma el archivo. Comprime con gzip si el entorno lo permite. */
export async function encodeCase(c: CaseContent): Promise<Uint8Array> {
  const names = Object.keys(c.blobs);
  const header: CaseHeader = {
    app: c.app,
    appVersion: c.appVersion,
    savedAt: new Date().toISOString(),
    data: c.data,
    blobs: names.map((n) => ({ name: n, length: c.blobs[n].length })),
  };
  const head = enc.encode(JSON.stringify(header));
  let total = 4 + head.length;
  for (const n of names) total += c.blobs[n].length;
  const body = new Uint8Array(total);
  new DataView(body.buffer).setUint32(0, head.length, true);
  body.set(head, 4);
  let off = 4 + head.length;
  for (const n of names) {
    body.set(c.blobs[n], off);
    off += c.blobs[n].length;
  }
  let payload: Uint8Array = body;
  let gz = 0;
  if (typeof CompressionStream !== "undefined") {
    payload = await pipe(body, new CompressionStream("gzip"));
    gz = 1;
  }
  const out = new Uint8Array(10 + payload.length);
  out.set(enc.encode(MAGIC), 0);
  out[8] = CASE_VERSION;
  out[9] = gz;
  out.set(payload, 10);
  return out;
}

/** Lee el archivo. Lanza un Error con mensaje en español si no es un caso válido. */
export async function decodeCase(file: Uint8Array): Promise<{ header: CaseHeader; blobs: Record<string, Uint8Array> }> {
  if (file.length < 10 || dec.decode(file.subarray(0, 8)) !== MAGIC) throw new Error("No es un archivo de caso de DoryCast (.dory).");
  const version = file[8];
  if (version > CASE_VERSION) throw new Error("El caso fue guardado con una versión más nueva de DoryCast.");
  let body = file.subarray(10);
  if (file[9] === 1) {
    if (typeof DecompressionStream === "undefined") throw new Error("Este sistema no puede descomprimir el caso.");
    body = await pipe(body, new DecompressionStream("gzip"));
  }
  if (body.length < 4) throw new Error("El archivo de caso está incompleto.");
  const hl = new DataView(body.buffer, body.byteOffset, body.byteLength).getUint32(0, true);
  if (4 + hl > body.length) throw new Error("El archivo de caso está dañado.");
  let header: CaseHeader;
  try {
    header = JSON.parse(dec.decode(body.subarray(4, 4 + hl))) as CaseHeader;
  } catch {
    throw new Error("El archivo de caso está dañado.");
  }
  const blobs: Record<string, Uint8Array> = {};
  let off = 4 + hl;
  for (const b of header.blobs) {
    if (off + b.length > body.length) throw new Error("El archivo de caso está incompleto.");
    blobs[b.name] = body.slice(off, off + b.length); // copia: queda alineada para armar Int16Array
    off += b.length;
  }
  return { header, blobs };
}
