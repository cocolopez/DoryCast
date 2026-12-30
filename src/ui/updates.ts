// Actualizaciones desde GitHub (solo escritorio).
//
// Usa el plugin oficial de Tauri: consulta `latest.json` en la última publicación (Release) del repositorio,
// y si hay una versión nueva con firma válida la descarga e instala. Todo es opcional: nunca se actualiza
// sin que el usuario lo acepte, y si no hay internet o no hay publicaciones, el programa sigue normal.
import { isAndroid, isTauri } from "./chrome";

/** Hay actualizaciones solo en la app de escritorio empaquetada (no en el navegador ni en Android). */
export const updatesSupported = (): boolean => isTauri() && !isAndroid();

export interface UpdateInfo {
  version: string;
  notes: string;
  install: (onProgress?: (pct: number | null) => void) => Promise<void>;
}

export type UpdateCheck = { kind: "none" } | { kind: "available"; info: UpdateInfo } | { kind: "error"; message: string };

/** Pregunta a GitHub si hay una versión nueva. Nunca lanza: devuelve el resultado. */
export async function checkForUpdate(): Promise<UpdateCheck> {
  if (!updatesSupported()) return { kind: "none" };
  try {
    const { check } = await import("@tauri-apps/plugin-updater");
    const up = await check();
    if (!up) return { kind: "none" };
    return {
      kind: "available",
      info: {
        version: up.version,
        notes: up.body ?? "",
        install: async (onProgress) => {
          let total = 0;
          let got = 0;
          await up.downloadAndInstall((ev) => {
            if (ev.event === "Started") total = ev.data.contentLength ?? 0;
            else if (ev.event === "Progress") {
              got += ev.data.chunkLength;
              onProgress?.(total > 0 ? Math.min(100, Math.round((got / total) * 100)) : null);
            } else if (ev.event === "Finished") onProgress?.(100);
          });
        },
      },
    };
  } catch (e) {
    return { kind: "error", message: e instanceof Error ? e.message : String(e) };
  }
}

/** Texto amable para un error de la consulta (sin internet, sin publicaciones todavía, etc.). */
export function updateErrorText(message: string): string {
  if (/network|connect|dns|timed? ?out|resolve|offline|request/i.test(message)) return "No se pudo conectar a GitHub. Revisá tu conexión a internet.";
  if (/404|not found|valid release json|status/i.test(message)) return "Todavía no hay versiones publicadas para comparar.";
  return "No se pudo buscar actualizaciones.";
}

/** Escapa texto para meterlo en HTML. */
const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export interface NotesGroup { title: string; items: string[] }

/**
 * Ordena la descripción de la publicación para mostrarla: corta en la línea `---` (lo de abajo son instrucciones de descarga,
 * no cambios), agrupa por los títulos `###` y toma como cambio cada línea que empieza con `- ` o `* `.
 */
export function parseNotes(body: string): NotesGroup[] {
  const text = body.split(/\r?\n---+\s*(?:\r?\n|$)/)[0];
  const groups: NotesGroup[] = [];
  let cur: NotesGroup = { title: "", items: [] };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const h = /^#{1,6}\s+(.*)$/.exec(line);
    if (h) {
      if (cur.items.length) groups.push(cur);
      cur = { title: h[1].trim(), items: [] };
    } else if (/^[-*]\s+/.test(line)) cur.items.push(line.replace(/^[-*]\s+/, ""));
    else if (line && cur.items.length) cur.items[cur.items.length - 1] += " " + line; // línea que sigue al cambio
    else if (line) cur.items.push(line);
  }
  if (cur.items.length) groups.push(cur);
  return groups;
}

/** HTML de la lista de cambios (vacío si no hay). */
export function notesHtml(body: string): string {
  const g = parseNotes(body);
  if (!g.length) return "";
  return `<div class="upd-notes">${g
    .map((x) => `${x.title ? `<h4>${esc(x.title)}</h4>` : ""}<ul>${x.items.map((i) => `<li>${esc(i)}</li>`).join("")}</ul>`)
    .join("")}</div>`;
}

/** Ventana «Hay una versión nueva» con los botones Actualizar ahora / Más tarde. */
export function showUpdateDialog(info: UpdateInfo, currentVersion: string): void {
  const modal = document.createElement("div");
  modal.className = "modal";
  modal.innerHTML = `<div class="box">
    <h1>Hay una versión nueva</h1>
    <p>DoryCast <b>${esc(info.version)}</b> está disponible (tenés la ${esc(currentVersion)}).</p>
    ${notesHtml(info.notes) ? `<p class="sub" style="margin:6px 0 0;text-align:left"><b>Qué cambia en esta versión:</b></p>${notesHtml(info.notes)}` : ""}
    <p class="sub" id="upd-msg" style="font-size:12px">Se descarga de GitHub, se verifica la firma y se instala. Guardá tu caso antes.</p>
    <div style="display:flex;gap:8px;justify-content:center"><button class="btn" id="upd-later">Más tarde</button><button class="btn primary" id="upd-go">Actualizar ahora</button></div></div>`;
  document.body.appendChild(modal);
  const msg = modal.querySelector<HTMLElement>("#upd-msg")!;
  modal.querySelector("#upd-later")!.addEventListener("click", () => modal.remove());
  const go = modal.querySelector<HTMLButtonElement>("#upd-go")!;
  go.addEventListener("click", async () => {
    go.disabled = true;
    msg.textContent = "Descargando…";
    try {
      await info.install((p) => (msg.textContent = p === null ? "Descargando…" : `Descargando… ${p} %`));
      msg.textContent = "Listo. El instalador va a reiniciar DoryCast.";
    } catch (e) {
      msg.textContent = `No se pudo instalar la actualización (${e instanceof Error ? e.message : String(e)}).`;
      go.disabled = false;
    }
  });
}
