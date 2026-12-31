// Secciones plegables automáticas: en cada panel de herramienta, cada título <h3> pasa a ser una sección que se abre y se cierra.
// Regla: por defecto queda abierta solo la primera sección que tenga algo para tocar (botones, campos o casillas habilitados);
// así, si lo primero todavía no se puede usar (por ejemplo, falta segmentar), se abre la que sí se puede. Lo que el usuario
// abre o cierra a mano se recuerda (por herramienta y título) mientras el programa esté abierto.
//
// Se hace con un MutationObserver sobre el panel (y sus contenedores internos): cada vez que un panel se vuelve a dibujar, se envuelven sus secciones
// moviendo los nodos (no se reescribe el HTML), así que los eventos ya conectados siguen funcionando.

const userState = new Map<string, boolean>();

/** Notas y pies que quedan fuera de las secciones (siempre visibles al final). */
const OUTSIDE = ".note, .flow-foot";

const hasEnabled = (nodes: Element[]): boolean =>
  nodes.some((n) => n.matches("button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled)") || !!n.querySelector("button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled)"));

/** Envuelve en secciones los <h3> que son hijos directos de `host`. Devuelve true si cambió algo. */
export function foldSections(host: HTMLElement, key: string): boolean {
  const kids = [...host.children];
  // Un <h3> seguido de un texto «lead» es el título del panel, no una sección.
  const isTitle = (k: Element): boolean => k.tagName === "H3" && !!k.nextElementSibling?.matches("p.lead");
  const heads = kids.filter((k) => k.tagName === "H3" && !isTitle(k));
  if (heads.length < 2) return false;
  const groups: { head: Element; body: Element[] }[] = [];
  let cur: { head: Element; body: Element[] } | null = null;
  const tail: Element[] = [];
  for (const k of kids) {
    if (isTitle(k)) {
      cur = null;
    } else if (k.tagName === "H3") {
      cur = { head: k, body: [] };
      groups.push(cur);
    } else if (cur) {
      if (k.matches(OUTSIDE)) {
        tail.push(k);
        cur = null; // lo que siga a una nota ya no pertenece a la sección
      } else cur.body.push(k);
    }
  }
  const real = groups.filter((g) => g.body.length > 0);
  if (real.length < 2) return false;
  const firstUsable = real.findIndex((g) => hasEnabled(g.body));
  const defaultOpen = firstUsable >= 0 ? firstUsable : 0;
  real.forEach((g, i) => {
    const title = (g.head.textContent ?? "").trim();
    const id = `${key}|${title.replace(/^\d+\.\s*/, "")}`;
    const d = document.createElement("details");
    d.className = "fold auto";
    d.dataset.afold = id;
    d.open = userState.has(id) ? userState.get(id)! : i === defaultOpen;
    const s = document.createElement("summary");
    s.textContent = title;
    d.appendChild(s);
    g.head.replaceWith(d);
    for (const n of g.body) d.appendChild(n);
    d.addEventListener("toggle", () => userState.set(id, d.open));
  });
  return true;
}

/** Deja el panel plegado automáticamente cada vez que se redibuja (en cualquier contenedor interno que tenga varios títulos). */
export function autoFold(host: HTMLElement, key: string): void {
  let pending = false;
  const run = (): void => {
    pending = false;
    const parents = new Set<HTMLElement>();
    host.querySelectorAll("h3").forEach((h) => {
      const par = h.parentElement;
      if (par && !h.closest("summary")) parents.add(par);
    });
    for (const par of parents) if (par.isConnected) foldSections(par, key);
  };
  new MutationObserver(() => {
    if (pending) return;
    pending = true;
    queueMicrotask(run);
  }).observe(host, { childList: true, subtree: true });
  run();
}
