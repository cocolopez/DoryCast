// Pantalla de configuración inicial: tema de la aplicación y forma de las herramientas (barra o burbuja).
// Se muestra una sola vez (después del aviso legal) y se puede volver a abrir desde el menú de disposición.
// Cada elección se aplica en el momento para verla antes de confirmar.

import { loadPref, savePref } from "./prefs";
import type { LayoutManager, LayoutMode } from "./layout";
import { LAYOUT_LABELS } from "./layout";
import { getTheme, hasThemeChoice, setTheme, useSystemTheme } from "./theme";

export const WELCOME_KEY = "configInicial";

type ThemeChoice = "auto" | "light" | "dark";

/** Opciones de disposición que ofrece la pantalla, en orden (la burbuja es la predeterminada). */
export const WELCOME_LAYOUTS: LayoutMode[] = ["burbuja", "fijo", "cajon"];

export const THEME_CHOICES: { id: ThemeChoice; title: string; desc: string }[] = [
  { id: "auto", title: "Automático", desc: "Sigue al sistema" },
  { id: "light", title: "Claro", desc: "Fondo blanco azulado" },
  { id: "dark", title: "Oscuro", desc: "Fondo azul noche" },
];

export function welcomeDone(): boolean {
  return loadPref<boolean>(WELCOME_KEY, false);
}

const PREVIEW: Record<LayoutMode, string> = {
  burbuja: `<svg viewBox="0 0 90 56"><rect x="1" y="1" width="88" height="54" rx="6" class="pv-bg"/><circle cx="14" cy="28" r="7" class="pv-acc"/><circle cx="30" cy="16" r="3.2" class="pv-dot"/><circle cx="34" cy="28" r="3.2" class="pv-dot"/><circle cx="30" cy="40" r="3.2" class="pv-dot"/><rect x="48" y="12" width="34" height="32" rx="5" class="pv-win"/></svg>`,
  fijo: `<svg viewBox="0 0 90 56"><rect x="1" y="1" width="88" height="54" rx="6" class="pv-bg"/><rect x="1" y="1" width="12" height="54" rx="4" class="pv-acc"/><rect x="15" y="1" width="30" height="54" class="pv-win"/></svg>`,
  cajon: `<svg viewBox="0 0 90 56"><rect x="1" y="1" width="88" height="54" rx="6" class="pv-bg"/><rect x="1" y="1" width="12" height="54" rx="4" class="pv-acc"/><rect x="15" y="1" width="26" height="54" class="pv-win"/><rect x="41" y="22" width="5" height="12" rx="2" class="pv-dot"/></svg>`,
};

/** Muestra la pantalla de configuración inicial. `onClose` se llama al confirmar. */
export function showWelcome(layout: LayoutManager, onClose?: () => void): void {
  let themeChoice: ThemeChoice = hasThemeChoice() ? getTheme() : "auto";
  let layoutChoice: LayoutMode = layout.mode;

  const modal = document.createElement("div");
  modal.className = "modal welcome";
  const render = (): void => {
    modal.innerHTML = `<div class="box wide">
      <img src="./icono.png" alt=""/>
      <h1>Configuración inicial</h1>
      <p>Elegí cómo querés ver DoryCast. Lo podés cambiar cuando quieras desde el menú de disposición.</p>
      <h3>Tema</h3>
      <div class="opts">${THEME_CHOICES.map(
        (t) => `<button class="opt ${themeChoice === t.id ? "sel" : ""}" data-theme-opt="${t.id}"><b>${t.title}</b><span>${t.desc}</span></button>`,
      ).join("")}</div>
      <h3>Herramientas</h3>
      <div class="opts">${WELCOME_LAYOUTS.map(
        (m) => `<button class="opt ${layoutChoice === m ? "sel" : ""}" data-layout-opt="${m}">${PREVIEW[m]}<b>${LAYOUT_LABELS[m].title}</b><span>${LAYOUT_LABELS[m].desc}</span></button>`,
      ).join("")}</div>
      <button class="btn primary" id="welcome-ok">Empezar</button>
    </div>`;
    modal.querySelectorAll<HTMLButtonElement>("[data-theme-opt]").forEach((b) =>
      b.addEventListener("click", () => {
        themeChoice = b.dataset.themeOpt as ThemeChoice;
        if (themeChoice === "auto") useSystemTheme();
        else setTheme(themeChoice);
        render();
      }),
    );
    modal.querySelectorAll<HTMLButtonElement>("[data-layout-opt]").forEach((b) =>
      b.addEventListener("click", () => {
        layoutChoice = b.dataset.layoutOpt as LayoutMode;
        layout.setMode(layoutChoice);
        render();
      }),
    );
    modal.querySelector("#welcome-ok")!.addEventListener("click", () => {
      savePref(WELCOME_KEY, true);
      modal.remove();
      onClose?.();
    });
  };
  render();
  document.body.appendChild(modal);
}
