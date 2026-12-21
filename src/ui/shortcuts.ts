// Atajos de teclado de DoryCast: tabla única (la usan el manejador y la ayuda en pantalla) y una función pura para resolverlos.

export type ShortcutAction =
  | { kind: "tool"; index: number }
  | { kind: "view"; view: "frontal" | "derecha" | "izquierda" | "oclusalSup" | "oclusalInf" }
  | { kind: "show" }
  | { kind: "theme" }
  | { kind: "report" }
  | { kind: "help" };

export interface KeyInfo {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  /** Etiqueta del elemento donde está el foco (INPUT, SELECT, TEXTAREA…), si hay. */
  target?: string;
  editable?: boolean;
}

/** Teclas de herramientas, en el orden del riel. */
export const TOOL_KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0", "-"];

const VIEW_KEYS: Record<string, "frontal" | "derecha" | "izquierda" | "oclusalSup" | "oclusalInf"> = {
  f: "frontal",
  d: "derecha",
  i: "izquierda",
  s: "oclusalSup",
  n: "oclusalInf",
};

/** Qué acción corresponde a una tecla (null = ninguna). No actúa si se está escribiendo en un campo. */
export function resolveShortcut(e: KeyInfo): ShortcutAction | null {
  if (e.editable || ["INPUT", "SELECT", "TEXTAREA"].includes(e.target ?? "")) return null;
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if ((e.ctrlKey || e.metaKey) && !e.altKey) return k === "p" ? { kind: "report" } : null;
  if (e.ctrlKey || e.metaKey || e.altKey) return null;
  if (k === "F1" || k === "?") return { kind: "help" };
  const t = TOOL_KEYS.indexOf(k);
  if (t >= 0) return { kind: "tool", index: t };
  if (k in VIEW_KEYS) return { kind: "view", view: VIEW_KEYS[k] };
  if (k === "v") return { kind: "show" };
  if (k === "m") return { kind: "theme" };
  return null;
}

/** Lista para mostrar en la ayuda: [teclas, descripción]. */
export const SHORTCUT_HELP: [string, string][] = [
  ["1 … 9, 0, -", "Herramientas del riel, en orden"],
  ["F · D · I · S · N", "Vistas: frontal, derecha, izquierda, superior, inferior"],
  ["V", "Alternar arcadas: ambas → superior → inferior"],
  ["M", "Modo oscuro / claro"],
  ["Ctrl + S · Ctrl + O", "Guardar / abrir caso"],
  ["Ctrl + P", "Informe en PDF"],
  ["Ctrl + Z", "Deshacer el último trazo del pincel"],
  ["Esc", "Cancelar lo que estés haciendo"],
  ["F11", "Pantalla completa"],
  ["? · F1", "Esta ayuda"],
];
