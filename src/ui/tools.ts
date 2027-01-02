// Herramientas de DoryCast y los íconos de la interfaz (trazo simple, minimalista).

export type Tool = "flujo" | "modelos" | "segmentar" | "medidas" | "andrews" | "setup" | "articulador" | "cementado" | "seguimiento" | "cbct";

/** Pestañas de la herramienta «Medidas» (antes eran cinco herramientas sueltas). */
export type MeasureTab = "medir" | "bolton" | "espacio" | "oclusion" | "arcada" | "cefa" | "retencion";

export const ICONS: Record<string, string> = {
  flujo: "M5 6h4v4H5z M15 14h4v4h-4z M9 8h3a3 3 0 0 1 3 3v3",
  andrews: "M3 16 21 8 M6 20v-7 M12 20v-9 M18 20v-13 M6 13h.01 M12 11h.01 M18 7h.01",
  modelos: "M12 3 3 8v8l9 5 9-5V8z M3 8l9 5 9-5 M12 13v8",
  medir: "M3 17 17 3l4 4L7 21z M8 12l2 2 M11 9l2 2 M14 6l2 2",
  bolton: "M5 20V10 M12 20V4 M19 20v-7",
  espacio: "M4 20C4 7 20 7 20 20 M8 20v-3 M12 20v-4 M16 20v-3",
  oclusion: "M5 4h14v6H5z M5 14h14v6H5z M12 10v4",
  arcada: "M3 19C3 5 21 5 21 19",
  retencion: "M4 18h16 M7 18V9c0-3 2-5 5-5s5 2 5 5v9 M10 18v-4 M14 18v-4",
  cefa: "M5 20V9c0-4 3-6 7-6s7 2 7 6v3l2 2-2 1v3 M9 10h.01 M12 12l4 2",
  segmentar:
    "M7 4c-2 0-3 2-3 4 0 3 2 4 2 8 0 2 1 4 2 4s1-3 2-3 2 3 3 3 2-2 2-4c0-4 3-5 3-8 0-2-1-4-3-4-2 0-3 1-5 1S9 4 7 4z",
  setup: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z M12 2v3 M12 19v3 M2 12h3 M19 12h3",
  cementado: "M4 8h16v8H4z M9 8v8 M15 8v8",
  seguimiento: "M3 17C3 5 17 5 17 17 M7 20C7 8 21 8 21 20",
  cbct: "M4 7V4h3 M17 4h3v3 M20 17v3h-3 M7 20H4v-3 M12 8v8 M8 12h8",
  tornillo: "M12 3v14 M9 6h6 M9 9h6 M9 12h6 M12 17l-2 4h4z",
  articulador: "M4 9c4-4 12-4 16 0 M4 15c4 4 12 4 16 0",
  // Controles de la ventana y del visor
  sol: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z M12 2v2 M12 20v2 M2 12h2 M20 12h2 M4.9 4.9l1.4 1.4 M17.7 17.7l1.4 1.4 M4.9 19.1l1.4-1.4 M17.7 6.3l1.4-1.4",
  luna: "M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z",
  pantalla: "M4 9V4h5 M20 9V4h-5 M4 15v5h5 M20 15v5h-5",
  pantallaSalir: "M9 4v5H4 M15 4v5h5 M9 20v-5H4 M15 20v-5h5",
  disposicion: "M4 5h16v14H4z M9 5v14",
  ayuda: "M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 1-1 1.7 M12 17h.01 M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z",
  cerrar: "M6 6l12 12 M18 6 6 18",
  minimizar: "M6 12h12",
  pincel: "M18 3l3 3-9 9-3-3z M9 12c-3 0-4 2-4 4 0 2-1 3-2 4 3 1 7 0 7-4 0-1-.5-3-1-4z",
};

export const svg = (name: string, extra = ""): string =>
  `<svg viewBox="0 0 24 24" ${extra}><path d="${ICONS[name]}"/></svg>`;

export const TOOLS: { id: Tool; label: string; icon: string }[] = [
  { id: "flujo", label: "Flujo guiado", icon: "flujo" },
  { id: "modelos", label: "Modelos", icon: "modelos" },
  { id: "segmentar", label: "Segmentar", icon: "segmentar" },
  { id: "medidas", label: "Medidas", icon: "medir" },
  { id: "andrews", label: "Andrews", icon: "andrews" },
  { id: "setup", label: "Setup", icon: "setup" },
  { id: "articulador", label: "Articulador", icon: "articulador" },
  { id: "cementado", label: "Cementado", icon: "cementado" },
  { id: "seguimiento", label: "Seguimiento", icon: "seguimiento" },
  { id: "cbct", label: "CBCT", icon: "cbct" },
];

export const MEASURE_TABS: { id: MeasureTab; label: string; icon: string }[] = [
  { id: "medir", label: "Distancia", icon: "medir" },
  { id: "bolton", label: "Bolton", icon: "bolton" },
  { id: "espacio", label: "Espacio", icon: "espacio" },
  { id: "oclusion", label: "Oclusión", icon: "oclusion" },
  { id: "arcada", label: "Arcada", icon: "arcada" },
  { id: "cefa", label: "Cefalometría", icon: "cefa" },
  { id: "retencion", label: "Retención", icon: "retencion" },
];

/** Herramientas anunciadas que todavía no existen (hoy no queda ninguna). */
export const SOON: { label: string; icon: string }[] = [];

export const toolLabel = (t: Tool | MeasureTab): string => (TOOLS.find((x) => x.id === t) ?? MEASURE_TABS.find((x) => x.id === t))!.label;

// ---------- nombres de dientes (FDI) para las indicaciones ----------

const TOOTH_TYPE = ["", "incisivo central", "incisivo lateral", "canino", "primer premolar", "segundo premolar", "primer molar", "segundo molar", "tercer molar"];
const QUADRANT = ["", "superior derecho", "superior izquierdo", "inferior izquierdo", "inferior derecho"];

/** "primer molar superior derecho" para el 16, etc. (en el costado del paciente). */
export function toothName(fdi: number): string {
  const q = Math.floor(fdi / 10);
  const n = fdi % 10;
  if (q < 1 || q > 4 || n < 1 || n > 8) return `diente ${fdi}`;
  return `${TOOTH_TYPE[n]} ${QUADRANT[q]}`;
}
