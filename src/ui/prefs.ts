// Preferencias de la interfaz guardadas en la computadora (localStorage).
// Si el almacenamiento no está disponible se usan los valores por defecto sin fallar.

const PREFIX = "dorycast.";

export function loadPref<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    if (raw === null) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function savePref(key: string, value: unknown): void {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    // Sin almacenamiento: la preferencia vale solo para esta sesión.
  }
}
