// Botón «Atrás» de Android: primero cierra lo que esté abierto (ventana, menú, selección de puntos...)
// y solo cuando no queda nada abierto pide tocarlo otra vez para salir, así no se pierde el trabajo por error.

/** Pasos a probar, del más "de arriba" al más "de abajo". Cada uno devuelve true si cerró algo. */
export type BackStep = () => boolean;

/** Ventana (ms) para tocar «Atrás» una segunda vez y salir. */
export const EXIT_WINDOW_MS = 2500;

/**
 * Crea el manejador de «Atrás». Devuelve true si la app lo atendió (cerró algo o avisó) y false si hay
 * que dejar salir a Android.
 */
export function createBackHandler(steps: BackStep[], hint: () => void, now: () => number = Date.now): () => boolean {
  let lastHint = -Infinity;
  return () => {
    for (const step of steps) if (step()) return true;
    const t = now();
    if (t - lastHint <= EXIT_WINDOW_MS) return false;
    lastHint = t;
    hint();
    return true;
  };
}
