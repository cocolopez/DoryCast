// Ventana de escritorio: barra de título propia (sin decoraciones nativas) y pantalla completa.
//
// En la app de escritorio (Tauri) se usa la API de ventana; en el navegador (npm run dev) los
// botones de minimizar/maximizar/cerrar no aparecen y la pantalla completa usa la API del navegador.

export const isTauri = (): boolean => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/** Android (la app empaquetada con Tauri móvil). Allí no hay ventana de escritorio que manejar. */
export const isAndroid = (): boolean => typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent);

/** Distancia (px) que puede moverse un toque/clic y seguir contando como "clic": el dedo tiembla más que el mouse. */
export const clickSlop = (e: { pointerType?: string }): number => (e.pointerType === "touch" ? 12 : 4);

type AppWindow = {
  minimize(): Promise<void>;
  toggleMaximize(): Promise<void>;
  close(): Promise<void>;
  isMaximized(): Promise<boolean>;
  isFullscreen(): Promise<boolean>;
  setFullscreen(v: boolean): Promise<void>;
  setTheme(t: "light" | "dark" | null): Promise<void>;
  onResized(cb: () => void): Promise<() => void>;
};

let cached: Promise<AppWindow | null> | null = null;

/** Ventana actual de Tauri (null en el navegador). La API se carga solo cuando hace falta. */
function appWindow(): Promise<AppWindow | null> {
  // En Android la app ocupa siempre toda la pantalla: no hay minimizar/maximizar ni tema de ventana.
  if (!isTauri() || isAndroid()) return Promise.resolve(null);
  cached ??= import("@tauri-apps/api/window").then((m) => m.getCurrentWindow() as unknown as AppWindow).catch(() => null);
  return cached;
}

export async function minimizeWindow(): Promise<void> {
  await (await appWindow())?.minimize();
}

export async function toggleMaximizeWindow(): Promise<void> {
  await (await appWindow())?.toggleMaximize();
}

export async function closeWindow(): Promise<void> {
  const w = await appWindow();
  if (w) await w.close();
}

export async function isMaximized(): Promise<boolean> {
  return (await (await appWindow())?.isMaximized()) ?? false;
}

/** Cuando cambia el tamaño de la ventana (sirve para actualizar el ícono de maximizar). */
export async function onWindowResized(cb: () => void): Promise<void> {
  await (await appWindow())?.onResized(cb);
}

/** Pone el tema nativo (menús del sistema, barras de desplazamiento) acorde al de la app. */
export async function setNativeTheme(t: "light" | "dark"): Promise<void> {
  try {
    await (await appWindow())?.setTheme(t);
  } catch {
    // Sin permiso o sin soporte: el tema de la app igual funciona.
  }
}

export async function isFullscreen(): Promise<boolean> {
  const w = await appWindow();
  if (w) return w.isFullscreen();
  return !!document.fullscreenElement;
}

/** Entra o sale de pantalla completa; devuelve el estado final. */
export async function setFullscreen(on: boolean): Promise<boolean> {
  const w = await appWindow();
  if (w) {
    await w.setFullscreen(on);
    return on;
  }
  try {
    if (on) await document.documentElement.requestFullscreen();
    else if (document.fullscreenElement) await document.exitFullscreen();
  } catch {
    // El navegador puede negarse si no hubo un gesto del usuario.
  }
  return !!document.fullscreenElement;
}
