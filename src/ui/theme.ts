// Tema claro / oscuro. Se guarda la elección; la primera vez se sigue al sistema.
import { loadPref, savePref } from "./prefs";

export type Theme = "light" | "dark";

/** Colores de fondo del visor 3D en cada tema. */
export const VIEWER_BG: Record<Theme, string> = { light: "#EDF3FF", dark: "#0E1626" };

let current: Theme = "light";
const listeners: ((t: Theme) => void)[] = [];

export function initialTheme(): Theme {
  const saved = loadPref<Theme | null>("tema", null);
  if (saved === "light" || saved === "dark") return saved;
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

/** Vuelve a seguir el tema del sistema (se borra la elección guardada). */
export function useSystemTheme(): void {
  savePref("tema", null);
  setTheme(window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light", false);
}

/** ¿El usuario eligió un tema (true) o se sigue al sistema (false)? */
export function hasThemeChoice(): boolean {
  const saved = loadPref<Theme | null>("tema", null);
  return saved === "light" || saved === "dark";
}

export function getTheme(): Theme {
  return current;
}

export function setTheme(t: Theme, persist = true): void {
  current = t;
  document.documentElement.dataset.theme = t;
  if (persist) savePref("tema", t);
  for (const fn of listeners) fn(t);
}

export function toggleTheme(): void {
  setTheme(current === "dark" ? "light" : "dark");
}

/** Avisa cuando cambia el tema (el visor 3D y la ventana nativa lo necesitan). */
export function onThemeChange(fn: (t: Theme) => void): void {
  listeners.push(fn);
}
