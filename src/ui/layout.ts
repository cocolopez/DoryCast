// Disposición de las herramientas: barra fija, cajón colapsable o burbuja flotante.
//
//  - fijo:     riel + panel siempre visibles a la izquierda (como antes).
//  - cajon:    riel angosto de íconos; el panel es un cajón que se abre y se cierra.
//  - burbuja:  se oculta toda la barra; una burbuja movible despliega las herramientas en círculo
//              y cada herramienta abre una ventana flotante. Al cambiar de herramienta la ventana
//              anterior desaparece y, al volver, reaparece con todo lo cargado (el contenido de cada
//              herramienta vive en su propio bloque que nunca se destruye).

import { loadPref, savePref } from "./prefs";
import { anchoredPanel, radialLayout } from "./radial";
import { isAndroid } from "./chrome";
import { TOOLS, svg, toolLabel } from "./tools";
import type { Tool } from "./tools";

export type LayoutMode = "fijo" | "cajon" | "burbuja";

/** Disposición con la que arranca el programa la primera vez (después manda lo que elija el usuario). */
export const DEFAULT_LAYOUT: LayoutMode = "burbuja";

export const LAYOUT_LABELS: Record<LayoutMode, { title: string; desc: string }> = {
  fijo: { title: "Barra fija", desc: "Riel y panel siempre visibles" },
  cajon: { title: "Cajón colapsable", desc: "El panel se abre y se cierra" },
  burbuja: { title: "Burbuja flotante", desc: "Pantalla limpia, herramientas en círculo" },
};

interface Pos {
  x: number;
  y: number;
}

export interface LayoutRefs {
  body: HTMLElement;
  stage: HTMLElement;
  /** Contenedor con scroll del panel fijo/cajón. */
  panelAside: HTMLElement;
  /** Contenedor de los bloques de cada herramienta; se muda entre el panel y la ventana flotante. */
  panelBody: HTMLElement;
  drawerHandle: HTMLElement;
}

export interface LayoutHooks {
  currentTool(): Tool;
  /** Selecciona la herramienta (cancela selección de puntos, redibuja el panel). */
  selectTool(tool: Tool): void;
}

export class LayoutManager {
  mode: LayoutMode;
  private drawerOpen = false;
  private winOpen = false;
  private radialOpen = false;
  /** Centro de la burbuja como fracción del visor (0..1), para que sobreviva a cambios de tamaño. */
  private bubbleFrac: Pos = loadPref<Pos>("burbuja", { x: 0.05, y: 0.45 });
  private winPos: Record<string, Pos> = loadPref<Record<string, Pos>>("ventanasPos", {});
  /** Herramientas cuya ventana está enrollada sobre su barra de título. */
  private rolled: Record<string, boolean> = loadPref<Record<string, boolean>>("ventanasEnrolladas", {});
  private rollBusy = false;
  /** Alto que tenía cada ventana antes de enrollarse (por herramienta, para no mezclar las medidas). */
  private savedHeights: Record<string, string> = {};
  private readonly bubble: HTMLButtonElement;
  private readonly radial: HTMLElement;
  private readonly win: HTMLElement;
  private readonly winTitle: HTMLElement;
  private readonly winBody: HTMLElement;
  private listeners: ((m: LayoutMode) => void)[] = [];

  constructor(private refs: LayoutRefs, private hooks: LayoutHooks) {
    const saved = loadPref<LayoutMode>("disposicion", DEFAULT_LAYOUT);
    this.mode = saved in LAYOUT_LABELS ? saved : DEFAULT_LAYOUT;

    const { stage } = refs;
    this.radial = document.createElement("div");
    this.radial.className = "radial";
    this.radial.innerHTML = `<div class="radial-backdrop"></div><div class="radial-items"></div>`;
    this.bubble = document.createElement("button");
    this.bubble.className = "bubble";
    this.bubble.title = "Herramientas (arrastrá para mover)";
    this.bubble.innerHTML = `<img src="./icono.png" alt="" draggable="false"/>`;
    this.win = document.createElement("div");
    this.win.className = "fwin hidden";
    this.win.innerHTML = `<div class="fwin-head"><span class="fwin-title"></span>
      <button class="fwin-close" title="Cerrar ventana">${svg("cerrar")}</button></div><div class="fwin-body"></div>`;
    this.winTitle = this.win.querySelector(".fwin-title")!;
    this.winBody = this.win.querySelector(".fwin-body")!;
    stage.append(this.win, this.radial, this.bubble);

    this.radial.querySelector(".radial-backdrop")!.addEventListener("pointerdown", () => this.closeRadial());
    this.win.querySelector(".fwin-close")!.addEventListener("click", () => this.closeWindow());
    this.setupBubbleDrag();
    this.setupWindowDrag();
    this.setupWindowRoll();
    refs.drawerHandle.addEventListener("click", () => this.toggleDrawer());
    new ResizeObserver(() => {
      this.placeBubble();
      this.clampWindow();
    }).observe(stage);
    this.apply();
  }

  onModeChange(fn: (m: LayoutMode) => void): void {
    this.listeners.push(fn);
  }

  setMode(m: LayoutMode): void {
    if (m === this.mode) return;
    this.mode = m;
    savePref("disposicion", m);
    this.closeRadial();
    // Al pasar a cajón se muestra abierto; a burbuja, limpio (sin ventana) para ver el modelo.
    this.drawerOpen = m === "cajon";
    this.winOpen = false;
    this.apply();
    this.listeners.forEach((fn) => fn(m));
  }

  /** Clic sobre una herramienta (riel o menú circular). */
  toolClicked(tool: Tool): void {
    const same = tool === this.hooks.currentTool();
    if (this.mode === "fijo") {
      this.hooks.selectTool(tool);
    } else if (this.mode === "cajon") {
      if (same && this.drawerOpen) this.drawerOpen = false;
      else {
        this.hooks.selectTool(tool);
        this.drawerOpen = true;
      }
      this.apply();
    } else {
      this.closeRadial();
      if (same && this.winOpen) this.winOpen = false;
      else {
        this.hooks.selectTool(tool);
        this.winOpen = true;
        this.placeWindow(tool);
      }
      this.apply();
    }
  }

  /** La herramienta cambió por otro camino (por ejemplo el programa pasó a "Segmentar"). */
  toolChanged(tool: Tool): void {
    this.winTitle.textContent = toolLabel(tool);
    if (this.mode === "burbuja" && this.winOpen) this.placeWindow(tool);
  }

  /** ¿Se ve ahora el panel de herramientas? (siempre en la barra fija; en cajón o burbuja, si está abierto). */
  panelVisible(): boolean {
    return this.mode === "fijo" || (this.mode === "cajon" ? this.drawerOpen : this.winOpen);
  }

  /** Abre el panel/ventana de la herramienta actual si estaba cerrado. */
  reveal(): void {
    if (this.mode === "cajon") this.drawerOpen = true;
    if (this.mode === "burbuja" && !this.winOpen) {
      this.winOpen = true;
      this.placeWindow(this.hooks.currentTool());
    }
    this.apply();
  }

  toggleDrawer(): void {
    this.drawerOpen = !this.drawerOpen;
    this.apply();
  }

  closeWindow(): void {
    this.winOpen = false;
    this.apply();
  }

  // ---------- aplicar el estado al DOM ----------

  private apply(): void {
    const { body, panelAside, panelBody, drawerHandle } = this.refs;
    document.body.dataset.layout = this.mode;
    body.classList.toggle("drawer-open", this.mode === "cajon" && this.drawerOpen);
    drawerHandle.textContent = this.drawerOpen ? "‹" : "›";
    drawerHandle.title = this.drawerOpen ? "Cerrar el cajón" : "Abrir el cajón";
    const host = this.mode === "burbuja" ? this.winBody : panelAside;
    if (panelBody.parentElement !== host) host.appendChild(panelBody);
    this.win.classList.toggle("hidden", !(this.mode === "burbuja" && this.winOpen));
    this.winTitle.textContent = toolLabel(this.hooks.currentTool());
    this.bubble.classList.toggle("on", this.radialOpen);
    this.placeBubble();
  }

  // ---------- burbuja ----------

  private stageSize(): { w: number; h: number } {
    const r = this.refs.stage.getBoundingClientRect();
    return { w: r.width, h: r.height };
  }

  private bubbleCenter(): Pos {
    const { w, h } = this.stageSize();
    const r = 28;
    return {
      x: Math.min(Math.max(this.bubbleFrac.x * w, r + 4), Math.max(r + 4, w - r - 4)),
      y: Math.min(Math.max(this.bubbleFrac.y * h, r + 4), Math.max(r + 4, h - r - 4)),
    };
  }

  private placeBubble(): void {
    const c = this.bubbleCenter();
    this.bubble.style.left = `${c.x}px`;
    this.bubble.style.top = `${c.y}px`;
    if (this.radialOpen) this.openRadial();
  }

  private setupBubbleDrag(): void {
    let start: { px: number; py: number; moved: boolean } | null = null;
    this.bubble.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      start = { px: e.clientX, py: e.clientY, moved: false };
      this.bubble.setPointerCapture(e.pointerId);
    });
    this.bubble.addEventListener("pointermove", (e) => {
      if (!start) return;
      if (!start.moved && Math.hypot(e.clientX - start.px, e.clientY - start.py) < 5) return;
      if (!start.moved) {
        start.moved = true;
        this.closeRadial();
        this.bubble.classList.add("dragging");
      }
      const r = this.refs.stage.getBoundingClientRect();
      const { w, h } = this.stageSize();
      this.bubbleFrac = { x: (e.clientX - r.left) / w, y: (e.clientY - r.top) / h };
      this.placeBubble();
    });
    const end = (): void => {
      if (!start) return;
      const moved = start.moved;
      start = null;
      this.bubble.classList.remove("dragging");
      if (moved) {
        // Se guarda la posición ya limitada al visor.
        const c = this.bubbleCenter();
        const { w, h } = this.stageSize();
        this.bubbleFrac = { x: c.x / w, y: c.y / h };
        savePref("burbuja", this.bubbleFrac);
      } else if (this.radialOpen) this.closeRadial();
      else this.openRadial();
    };
    this.bubble.addEventListener("pointerup", end);
    this.bubble.addEventListener("pointercancel", () => {
      start = null;
      this.bubble.classList.remove("dragging");
    });
  }

  /**
   * Elige de qué lado de cada botón va su nombre (r, l, t, b) para que no tape a otro botón ni a otro nombre; si ningún lado
   * entra limpio, el nombre queda oculto (side «n») y se ve al pasar el mouse.
   */
  private labelSides(items: { x: number; y: number; angle: number }[]): string[] {
    const { w, h } = this.stageSize();
    const c = this.bubbleCenter();
    const R = 23;
    const rects: { x0: number; y0: number; x1: number; y1: number }[] = [];
    const circles = items.map((it) => ({ x: c.x + it.x, y: c.y + it.y }));
    circles.push({ x: c.x, y: c.y }); // la burbuja
    const hit = (a: { x0: number; y0: number; x1: number; y1: number }, b: { x0: number; y0: number; x1: number; y1: number }): boolean => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
    const out: string[] = [];
    items.forEach((it, i) => {
      const lw = TOOLS[i].label.length * 6.2 + 16, lh = 17;
      const cx = circles[i].x, cy = circles[i].y;
      const pref = Math.cos(it.angle) > 0.35 ? "r" : Math.cos(it.angle) < -0.35 ? "l" : Math.sin(it.angle) < 0 ? "t" : "b";
      const order = [pref, ...["r", "l", "t", "b"].filter((s) => s !== pref)];
      for (const s of order) {
        const r = s === "r" ? { x0: cx + R + 4, y0: cy - lh / 2, x1: cx + R + 4 + lw, y1: cy + lh / 2 }
          : s === "l" ? { x0: cx - R - 4 - lw, y0: cy - lh / 2, x1: cx - R - 4, y1: cy + lh / 2 }
          : s === "t" ? { x0: cx - lw / 2, y0: cy - R - 3 - lh, x1: cx + lw / 2, y1: cy - R - 3 }
          : { x0: cx - lw / 2, y0: cy + R + 3, x1: cx + lw / 2, y1: cy + R + 3 + lh };
        if (r.x0 < 2 || r.y0 < 2 || r.x1 > w - 2 || r.y1 > h - 2) continue;
        if (rects.some((o) => hit(r, o))) continue;
        if (circles.some((p, j) => hit(r, { x0: p.x - R, y0: p.y - R, x1: p.x + R, y1: p.y + R }) && j !== i)) continue;
        rects.push(r);
        out.push(s);
        return;
      }
      out.push("n");
    });
    return out;
  }

  openRadial(): void {
    if (this.mode !== "burbuja") return;
    this.radialOpen = true;
    const { w, h } = this.stageSize();
    const c = this.bubbleCenter();
    const items = radialLayout(TOOLS.length, c.x, c.y, w, h);
    const cur = this.hooks.currentTool();
    const holder = this.radial.querySelector<HTMLElement>(".radial-items")!;
    holder.style.left = `${c.x}px`;
    holder.style.top = `${c.y}px`;
    holder.classList.remove("anchored", "above", "below");
    holder.style.width = holder.style.maxHeight = "";
    const sides = this.labelSides(items);
    holder.innerHTML = TOOLS.map((t, i) => {
      const it = items[i];
      const ux = Math.cos(it.angle).toFixed(3);
      const uy = Math.sin(it.angle).toFixed(3);
      const side = sides[i];
      return `<button class="ritem side-${side} ${t.id === cur && this.winOpen ? "active" : ""}" data-rtool="${t.id}" title="${t.label}"
        style="--tx:${it.x.toFixed(1)}px;--ty:${it.y.toFixed(1)}px;--ux:${ux};--uy:${uy};--i:${i}">
        ${svg(t.icon)}<span class="rlabel">${t.label}</span></button>`;
    }).join("");
    holder.querySelectorAll<HTMLButtonElement>("[data-rtool]").forEach((b) =>
      b.addEventListener("click", () => this.toolClicked(b.dataset.rtool as Tool)),
    );
    this.radial.classList.add("open");
    this.bubble.classList.add("on");
    if (isAndroid()) this.anchorPanel(holder, c, w, h);
    // Un cuadro después, para que la animación de salida desde el centro se vea.
    requestAnimationFrame(() => holder.classList.add("spread"));
  }

  /** En el teléfono el menú es una cuadrícula pegada a la burbuja (no un círculo ni centrada en el visor). */
  private anchorPanel(holder: HTMLElement, c: { x: number; y: number }, w: number, h: number): void {
    const pw = Math.min(w - 16, 340);
    holder.classList.add("anchored");
    holder.style.width = `${pw}px`;
    holder.style.maxHeight = "none";
    const ph = holder.scrollHeight;
    const a = anchoredPanel(c.x, c.y, this.bubble.offsetWidth / 2 || 30, pw, ph, w, h);
    holder.style.left = `${a.left}px`;
    holder.style.top = `${a.top}px`;
    holder.style.maxHeight = `${a.maxHeight}px`;
    holder.style.setProperty("--tail", `${a.tail}px`);
    holder.classList.add(a.side);
  }

  closeRadial(): void {
    if (!this.radialOpen && !this.radial.classList.contains("open")) return;
    this.radialOpen = false;
    this.radial.classList.remove("open");
    this.radial.querySelector(".radial-items")?.classList.remove("spread");
    this.bubble.classList.remove("on");
  }

  isRadialOpen(): boolean {
    return this.radialOpen;
  }

  // ---------- ventana flotante ----------

  private defaultWindowPos(): Pos {
    const { w } = this.stageSize();
    const c = this.bubbleCenter();
    const winW = this.win.offsetWidth || 340;
    // A la derecha de la burbuja si entra; si no, a la izquierda.
    const x = c.x + 44 + winW + 12 <= w ? c.x + 44 : Math.max(8, c.x - 44 - winW);
    return { x, y: 12 };
  }

  private placeWindow(tool: Tool): void {
    const p = this.winPos[tool] ?? this.defaultWindowPos();
    this.win.style.left = `${p.x}px`;
    this.win.style.top = `${p.y}px`;
    this.winTitle.textContent = toolLabel(tool);
    this.applyRolledNow(tool);
    requestAnimationFrame(() => this.clampWindow());
  }

  // ---------- enrollar la ventana con la rueda del mouse ----------

  /** Estado enrollado de la herramienta actual, sin animación (al abrir o cambiar de herramienta). */
  private applyRolledNow(tool: Tool): void {
    if (isAndroid()) this.rolled[tool] = false; // en el celular la hoja siempre se abre completa
    const on = !!this.rolled[tool];
    this.win.classList.toggle("rolled", on);
    this.win.classList.remove("rolling");
    if (on) {
      if (this.win.style.height !== `${this.headHeight()}px`) this.savedHeights[tool] = this.win.style.height;
      this.win.style.height = `${this.headHeight()}px`;
    } else {
      // Ventana abierta (no enrollada): siempre vuelve a su alto propio, no al alto enrollado de otra herramienta.
      this.win.style.height = this.savedHeights[tool] ?? "";
    }
  }

  private headHeight(): number {
    return this.win.querySelector<HTMLElement>(".fwin-head")!.offsetHeight + 2; // + bordes de la ventana
  }

  /**
   * Enrolla (true) o desenrolla (false) la ventana de la herramienta actual con una animación de altura:
   * la barra de título queda y el contenido se recoge hacia ella.
   */
  private setRolled(on: boolean): void {
    const tool = this.hooks.currentTool();
    if (this.rollBusy || !!this.rolled[tool] === on || this.mode !== "burbuja" || !this.winOpen) return;
    this.rollBusy = true;
    const win = this.win;
    const head = this.headHeight();
    const done = (): void => {
      win.classList.remove("rolling");
      this.rollBusy = false;
    };
    this.rolled[tool] = on;
    if (!isAndroid()) savePref("ventanasEnrolladas", this.rolled);
    win.classList.add("rolling");
    if (on) {
      this.savedHeights[tool] = win.style.height;
      win.style.height = `${win.offsetHeight}px`;
      void win.offsetHeight; // fija la altura de partida antes de animar
      win.classList.add("rolled");
      win.style.height = `${head}px`;
    } else {
      // altura natural: la guardada si la persona había estirado la ventana, si no la que pide el contenido (tope: el alto de la ventana)
      // se mide con la ventana sin enrollar y altura automática (si no, un contenido oculto daría una medida chica)
      const wasRolled = win.classList.contains("rolled");
      win.classList.remove("rolled");
      win.style.height = "auto";
      const saved = parseFloat(this.savedHeights[tool] ?? "");
      const natural = Number.isFinite(saved) && saved > head + 20 ? saved : Math.max(win.offsetHeight, head + 120);
      if (wasRolled) win.classList.add("rolled");
      win.style.height = `${head}px`;
      void win.offsetHeight;
      win.classList.remove("rolled");
      win.style.height = `${natural}px`;
    }
    const end = (e?: TransitionEvent): void => {
      if (e && (e.target !== win || e.propertyName !== "height")) return;
      win.removeEventListener("transitionend", end);
      window.clearTimeout(timer);
      if (!on) win.style.height = this.savedHeights[tool] ?? ""; // vuelve a automático (o a lo que había estirado la persona)
      this.clampWindow();
      done();
    };
    const timer = window.setTimeout(() => end(), 450);
    win.addEventListener("transitionend", end);
  }

  private setupWindowRoll(): void {
    const head = this.win.querySelector<HTMLElement>(".fwin-head")!;
    head.title = "Clic en la barra (o rueda del mouse): enrolla / desenrolla. Arrastrar: mover";
    head.addEventListener(
      "wheel",
      (e) => {
        if (this.mode !== "burbuja" || e.deltaY === 0) return;
        e.preventDefault();
        this.setRolled(e.deltaY < 0);
      },
      { passive: false },
    );
  }

  private clampWindow(): void {
    if (this.mode !== "burbuja") return;
    const { w, h } = this.stageSize();
    const ww = this.win.offsetWidth;
    const wh = this.win.offsetHeight;
    const x = Math.min(Math.max(parseFloat(this.win.style.left) || 0, 4), Math.max(4, w - ww - 4));
    const y = Math.min(Math.max(parseFloat(this.win.style.top) || 0, 4), Math.max(4, h - Math.min(wh, 60) - 4));
    this.win.style.left = `${x}px`;
    this.win.style.top = `${y}px`;
  }

  private setupWindowDrag(): void {
    const head = this.win.querySelector<HTMLElement>(".fwin-head")!;
    let drag: { dx: number; dy: number } | null = null;
    let down: { x: number; y: number } | null = null;
    if (isAndroid()) {
      // Celular: la ventana es un cajón inferior. Arrastrar la barra hacia abajo la enrolla (queda solo la barra),
      // hacia arriba la despliega, y tocarla alterna. La X la cierra del todo.
      let y0: number | null = null;
      head.addEventListener("pointerdown", (e) => {
        if ((e.target as HTMLElement).closest("button")) return;
        y0 = e.clientY;
        head.setPointerCapture(e.pointerId);
      });
      head.addEventListener("pointerup", (e) => {
        if (y0 === null) return;
        const dy = e.clientY - y0;
        y0 = null;
        const tool = this.hooks.currentTool();
        if (dy > 28) this.setRolled(true);
        else if (dy < -28) this.setRolled(false);
        else if (Math.abs(dy) < 8) this.setRolled(!this.rolled[tool]);
      });
      head.addEventListener("pointercancel", () => (y0 = null));
      return;
    }
    head.addEventListener("pointerdown", (e) => {
      if ((e.target as HTMLElement).closest("button") || e.button !== 0) return;
      const r = this.win.getBoundingClientRect();
      drag = { dx: e.clientX - r.left, dy: e.clientY - r.top };
      down = { x: e.clientX, y: e.clientY };
      head.setPointerCapture(e.pointerId);
    });
    head.addEventListener("pointermove", (e) => {
      if (!drag) return;
      const s = this.refs.stage.getBoundingClientRect();
      this.win.style.left = `${e.clientX - s.left - drag.dx}px`;
      this.win.style.top = `${e.clientY - s.top - drag.dy}px`;
      this.clampWindow();
    });
    head.addEventListener("pointerup", (e) => {
      if (!drag) return;
      drag = null;
      // un clic sin arrastrar sobre la barra enrolla / desenrolla (además de la rueda)
      if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 4) {
        down = null;
        this.setRolled(!this.rolled[this.hooks.currentTool()]);
        return;
      }
      this.winPos[this.hooks.currentTool()] = { x: parseFloat(this.win.style.left), y: parseFloat(this.win.style.top) };
      savePref("ventanasPos", this.winPos);
    });
  }
}
