// Abrir la carpeta entera de un caso: se clasifican los archivos por nombre y extensión y se cargan juntos.
// Idea tomada de ProjectScanner de Blewsky (ImplantPlan). Lógica pura (sin pantalla) para poder probarla.

export type ModelRole = "upper" | "lower" | "bite-right" | "bite-left" | "bite" | "model";

export interface CaseFolderPlan {
  /** Caso guardado (.dory) más reciente de la carpeta, si hay. */
  caseFile?: number;
  /** Índices de los archivos DICOM (un CBCT de muchos cortes, o un multiframe grande). */
  dicom: number[];
  /** Modelos (STL/PLY/OBJ) con el papel que se les adivinó. */
  models: { index: number; role: ModelRole }[];
  /** Imágenes sueltas (fotos, radiografías 2D): por ahora solo se cuentan. */
  images: number[];
  /** Todo lo demás. */
  ignored: number[];
}

export interface FolderEntry { name: string; size: number; lastModified?: number }

const MODEL_EXT = /\.(stl|ply)$/i; // OBJ todavía no lo lee el programa
const IMAGE_EXT = /\.(jpe?g|png|bmp|tiff?|webp)$/i;
const DICOM_EXT = /\.(dcm|dicom|ima)$/i;

/** Nombre de archivo (sin carpetas). */
const base = (n: string): string => n.split(/[\\/]/).pop() ?? n;

/** Papel de un modelo por su nombre: bucales primero (pueden llamarse «buccal», «bucal», «bite», «mordida»). */
export function modelRole(fileName: string): ModelRole {
  const n = base(fileName).toLowerCase();
  if (/(bucal|buccal|bite|mordida|occlus|oclus)/.test(n)) {
    if (/(right|derech|\bder\b|_r\b|-r\b|\br\d?\b)/.test(n) && !/(left|izq)/.test(n)) return "bite-right";
    if (/(left|izq|\bizq\b|_l\b|-l\b)/.test(n)) return "bite-left";
    return "bite";
  }
  if (/(lower|inferior|mandib|\binf\b|_inf|-inf|mand)/.test(n)) return "lower";
  if (/(upper|superior|maxil|\bsup\b|_sup|-sup|\bmax\b|_max|-max)/.test(n)) return "upper";
  return "model";
}

/** Un archivo sin extensión dentro de una carpeta con muchos archivos es, casi seguro, un corte DICOM (DICOMDIR y similares no). */
function isDicomName(name: string, extensionless: boolean): boolean {
  const n = base(name);
  if (/^dicomdir$/i.test(n)) return false;
  return DICOM_EXT.test(n) || extensionless;
}

/** Decide qué es cada archivo de la carpeta. */
export function planCaseFolder(files: FolderEntry[]): CaseFolderPlan {
  const plan: CaseFolderPlan = { dicom: [], models: [], images: [], ignored: [] };
  let newest = -1;
  const ext = (n: string): string => (/\.[A-Za-z0-9]{1,5}$/.exec(base(n)) ? "x" : "");
  files.forEach((f, i) => {
    const n = base(f.name);
    if (n.startsWith(".")) { plan.ignored.push(i); return; }
    if (/\.dory$/i.test(n)) {
      if (newest < 0 || (f.lastModified ?? 0) > (files[newest].lastModified ?? 0)) newest = i;
      return;
    }
    if (MODEL_EXT.test(n)) plan.models.push({ index: i, role: modelRole(n) });
    else if (IMAGE_EXT.test(n)) plan.images.push(i);
    else if (isDicomName(n, ext(n) === "")) plan.dicom.push(i);
    else plan.ignored.push(i);
  });
  if (newest >= 0) plan.caseFile = newest;
  return plan;
}

/** Texto corto del contenido de la carpeta para el mensaje de estado. */
export function describePlan(p: CaseFolderPlan): string {
  const bits: string[] = [];
  if (p.caseFile !== undefined) bits.push("un caso guardado");
  const r = (k: ModelRole): number => p.models.filter((m) => m.role === k).length;
  const nm = r("upper") + r("lower") + r("model");
  if (nm) bits.push(`${nm} modelo${nm > 1 ? "s" : ""}`);
  const nb = r("bite") + r("bite-right") + r("bite-left");
  if (nb) bits.push(`${nb} bucal${nb > 1 ? "es" : ""}`);
  if (p.dicom.length) bits.push(p.dicom.length === 1 ? "un CBCT (1 archivo)" : `un CBCT (${p.dicom.length} archivos)`);
  if (p.images.length) bits.push(`${p.images.length} imagen${p.images.length > 1 ? "es" : ""} (sin abrir)`);
  return bits.length ? bits.join(", ") : "nada que el programa pueda abrir";
}
