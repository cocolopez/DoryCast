// Visor de cortes del CBCT a pantalla completa, con zoom y mediciones (distancia de 2 o más puntos, ángulo y
// densidad). Funciona con mouse y con dedos. La matemática vive en `cbct/measure.ts` (con pruebas).
//
// Mouse: la rueda cambia de corte, Ctrl + rueda hace zoom, arrastrar mueve la imagen.
// Dedos: dos dedos hacen zoom y mueven la imagen; en las herramientas de medir, un dedo mueve una mira que
// queda ARRIBA del dedo (para verla) y el punto se marca al soltar.

import { Plane, V3, Volume, WINDOWS, mprImage, planeGeometry } from "../cbct/volume";
import { Measure, MeasureKind, MmScale, Pt, View, fitView, imageToScreen, measureLabel, pointsNeeded, screenToImage, zoomAt } from "../cbct/measure";
import { isAndroid } from "./chrome";

export interface SliceViewerOptions {
  vol: Volume;
  /** Ventana (clave de WINDOWS) con la que se abre. */
  win: string;
  /** Cruce actual en vóxeles; los cortes se abren ahí. */
  cursor: V3;
  /** Mediciones hechas (se completa y se conserva mientras no se cierre el caso). */
  measures: Measure[];
  /** Al cerrar: cruce y ventana finales. */
  onClose(cursor: V3, win: string): void;
}

type Tool = "move" | MeasureKind;

const PLANES: { id: Plane; label: string }[] = [
  { id: "axial", label: "Axial" },
  { id: "coronal", label: "Coronal" },
  { id: "sagittal", label: "Sagital" },
];
const TOOLS: { id: Tool; label: string; help: string }[] = [
  { id: "move", label: "Mover", help: "" },
  { id: "dist", label: "Distancia", help: "Marcá 2 o más puntos; «Terminar» cierra la medición." },
  { id: "angle", label: "Ángulo", help: "Marcá 3 puntos: el del medio es el vértice." },
  { id: "hu", label: "Densidad", help: "Tocá un punto para ver su valor en HU (sin calibrar)." },
];
const TOUCH_LIFT = 56;
const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] as string);

/** Cantidad de cortes del plano. */
function sliceCount(v: Volume, plane: Plane): number {
  return plane === "axial" ? v.nz : plane === "coronal" ? v.ny : v.nx;
}
function sliceOf(cursor: V3, plane: Plane): number {
  return plane === "axial" ? cursor[2] : plane === "coronal" ? cursor[1] : cursor[0];
}

export function openSliceViewer(o: SliceViewerOptions): { close(): void } {
  const v = o.vol;
  let plane: Plane = "axial";
  let tool: Tool = "move";
  let win = o.win in WINDOWS ? o.win : Object.keys(WINDOWS)[0];
  const cursor: V3 = [...o.cursor] as V3;
  let view: View | null = null;
  let current: Measure | null = null; // medición en curso
  let touched = false; // el usuario ya movió o hizo zoom: no se re-encuadra al cambiar el tamaño
  let hover: Pt | null = null; // punto (en px de imagen) bajo el cursor/mira, para la línea elástica
  const cache: { key: string; canvas: HTMLCanvasElement } = { key: "", canvas: document.createElement("canvas") };

  const root = document.createElement("div");
  root.className = "sv";
  root.innerHTML = `
    <div class="sv-top">
      <div class="sv-tabs">${PLANES.map((p) => `<button data-plane="${p.id}">${p.label}</button>`).join("")}</div>
      <select class="sv-win" title="Ventana">${Object.entries(WINDOWS).map(([k, w]) => `<option value="${k}">${esc(w.label)}</option>`).join("")}</select>
      <span class="sv-grow"></span>
      <button class="sv-close" title="Cerrar" aria-label="Cerrar">✕</button>
    </div>
    <div class="sv-tools">
      ${TOOLS.map((t) => `<button data-tool="${t.id}">${t.label}</button>`).join("")}
      <span class="sv-sep"></span>
      <button data-act="finish" hidden>Terminar</button>
      <button data-act="undo">Quitar punto</button>
      <button data-act="clear">Borrar de este corte</button>
      <button data-act="fit">Ajustar</button>
    </div>
    <div class="sv-stage"><canvas class="sv-cv"></canvas><div class="sv-info"></div></div>
    <div class="sv-bar"><button data-step="-1" aria-label="Corte anterior">◀</button><input type="range" class="sv-slider" min="0" step="1" /><button data-step="1" aria-label="Corte siguiente">▶</button></div>
    <div class="sv-hint"></div>`;
  document.body.append(root);
  const q = <T extends HTMLElement>(s: string): T => root.querySelector<T>(s)!;
  const cv = q<HTMLCanvasElement>(".sv-cv");
  const stage = q<HTMLElement>(".sv-stage");
  const slider = q<HTMLInputElement>(".sv-slider");
  const info = q<HTMLElement>(".sv-info");
  const hint = q<HTMLElement>(".sv-hint");
  const ctx = cv.getContext("2d")!;
  q<HTMLSelectElement>(".sv-win").value = win;

  const geo = (): ReturnType<typeof planeGeometry> => planeGeometry(v, plane);
  const sc = (): MmScale => {
    const g = geo();
    return { mmX: g.mmX, mmY: g.mmY };
  };
  const slice = (): number => sliceOf(cursor, plane);
  const setSlice = (n: number): void => {
    const m = sliceCount(v, plane) - 1;
    const k = Math.max(0, Math.min(m, Math.round(n)));
    if (plane === "axial") cursor[2] = k; else if (plane === "coronal") cursor[1] = k; else cursor[0] = k;
  };
  const huAt = (p: Pt): number | null => {
    const g = geo();
    if (p[0] < 0 || p[1] < 0 || p[0] >= g.w || p[1] >= g.h) return null;
    const at: V3 = [...cursor] as V3;
    const [i, j, k] = g.voxelAt(Math.floor(p[0]), Math.floor(p[1]), at);
    if (i < 0 || j < 0 || k < 0 || i >= v.nx || j >= v.ny || k >= v.nz) return null;
    return v.data[i + v.nx * (j + v.ny * k)];
  };

  function fit(): void {
    const g = geo();
    view = fitView(g.w, g.h, sc(), stage.clientWidth || 300, stage.clientHeight || 300);
  }

  function resize(): void {
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, stage.clientWidth), h = Math.max(1, stage.clientHeight);
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
    cv.style.width = `${w}px`;
    cv.style.height = `${h}px`;
    if (!view || !touched) fit();
    draw();
  }

  function image(): HTMLCanvasElement {
    const key = `${plane}|${slice()}|${win}`;
    if (cache.key !== key) {
      const img = mprImage(v, plane, slice(), WINDOWS[win]);
      cache.canvas.width = img.w;
      cache.canvas.height = img.h;
      cache.canvas.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(img.rgba), img.w, img.h), 0, 0);
      cache.key = key;
    }
    return cache.canvas;
  }

  function text(t: string, x: number, y: number, size = 14, align: CanvasTextAlign = "left"): void {
    ctx.font = `600 ${size}px system-ui, sans-serif`;
    ctx.textAlign = align;
    ctx.textBaseline = "middle";
    ctx.lineWidth = 4;
    ctx.strokeStyle = "rgba(0,0,0,.85)";
    ctx.strokeText(t, x, y);
    ctx.fillStyle = "#FEC605";
    ctx.fillText(t, x, y);
  }

  function drawMeasure(m: Measure, live: boolean): void {
    const s = sc();
    const P = m.pts.map((p) => imageToScreen(view!, p, s));
    const all = live && hover && m.pts.length < (pointsNeeded(m.kind) || 99) ? [...P, imageToScreen(view!, hover, s)] : P;
    if (m.kind !== "hu" && all.length > 1) {
      ctx.strokeStyle = "#FEC605";
      ctx.lineWidth = 2;
      ctx.setLineDash(live ? [6, 4] : []);
      ctx.beginPath();
      all.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
      ctx.stroke();
      ctx.setLineDash([]);
    }
    for (const p of P) {
      ctx.beginPath();
      ctx.arc(p[0], p[1], 4, 0, Math.PI * 2);
      ctx.fillStyle = "#FEC605";
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = "#03205E";
      ctx.stroke();
    }
    const labels = measureLabel(m, s, huAt);
    if (m.kind === "dist" && m.pts.length >= 2) {
      // un rótulo por tramo, en su punto medio, y el total junto al último punto
      const segs = labels.length > 1 ? labels.slice(0, -1) : labels;
      segs.forEach((t, i) => text(t, (P[i][0] + P[i + 1][0]) / 2, (P[i][1] + P[i + 1][1]) / 2 - 12, 13, "center"));
      if (labels.length > 1) text(labels[labels.length - 1], P[P.length - 1][0] + 10, P[P.length - 1][1] + 16, 14);
    } else if (m.kind === "angle" && labels[0]) text(labels[0], P[1][0] + 12, P[1][1] - 14, 15);
    else if (m.kind === "hu") labels.forEach((t, i) => text(t, P[i][0] + 10, P[i][1] - 12, 14));
  }

  function draw(): void {
    if (!view) return;
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cv.width, cv.height);
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, cv.width, cv.height);
    const g = geo();
    const s = sc();
    const a = imageToScreen(view, [0, 0], s), b = imageToScreen(view, [g.w, g.h], s);
    ctx.imageSmoothingEnabled = view.scale * Math.min(s.mmX, s.mmY) < 3;
    ctx.drawImage(image(), a[0], a[1], b[0] - a[0], b[1] - a[1]);
    // cruce del corte actual, tenue
    const [cx, cy] = imageToScreen(view, g.pxOf(cursor).map((n) => n + 0.5) as Pt, s);
    ctx.strokeStyle = "rgba(254,198,5,.35)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx, a[1]); ctx.lineTo(cx, b[1]); ctx.moveTo(a[0], cy); ctx.lineTo(b[0], cy);
    ctx.stroke();
    for (const m of o.measures) if (m.plane === plane && m.slice === slice()) drawMeasure(m, false);
    if (current && current.plane === plane && current.slice === slice()) drawMeasure(current, true);
    // mira (dedos) o cruz (mouse) en el punto a marcar
    if (reticle) {
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(reticle[0], reticle[1], 14, 0, Math.PI * 2);
      ctx.moveTo(reticle[0] - 22, reticle[1]); ctx.lineTo(reticle[0] + 22, reticle[1]);
      ctx.moveTo(reticle[0], reticle[1] - 22); ctx.lineTo(reticle[0], reticle[1] + 22);
      ctx.stroke();
    }
    // escala
    const mm = [1, 2, 5, 10, 20, 50].find((n) => n * view!.scale >= 60) ?? 50;
    const h = stage.clientHeight;
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(14, h - 16); ctx.lineTo(14 + mm * view.scale, h - 16);
    ctx.stroke();
    text(`${mm} mm`, 14, h - 30, 12);
    updateInfo();
  }

  function updateInfo(): void {
    const n = sliceCount(v, plane);
    info.textContent = `${PLANES.find((p) => p.id === plane)!.label} · corte ${slice() + 1} de ${n} · zoom ${view ? Math.round((view.scale / fitView(geo().w, geo().h, sc(), stage.clientWidth, stage.clientHeight).scale) * 100) : 100} %`;
    slider.max = String(n - 1);
    slider.value = String(slice());
    root.querySelectorAll<HTMLButtonElement>("[data-plane]").forEach((b) => b.classList.toggle("sel", b.dataset.plane === plane));
    root.querySelectorAll<HTMLButtonElement>("[data-tool]").forEach((b) => b.classList.toggle("sel", b.dataset.tool === tool));
    q<HTMLButtonElement>('[data-act="finish"]').hidden = !(current && current.kind === "dist" && current.pts.length >= 2);
    const t = TOOLS.find((x) => x.id === tool)!;
    const nav = isAndroid() ? "Dos dedos: zoom y mover. ◀ ▶ o la barra cambian de corte." : "Rueda: cambia de corte · Ctrl + rueda: zoom · arrastrar: mover la imagen.";
    hint.textContent = tool === "move" ? `${nav} Tocar o hacer clic mueve el cruce.` : `${t.help} ${isAndroid() ? "Un dedo mueve la mira (queda arriba del dedo); el punto se marca al soltar." : "Clic para marcar."}`;
  }

  // ---------- mediciones ----------

  function addPoint(p: Pt): void {
    const g = geo();
    if (p[0] < 0 || p[1] < 0 || p[0] > g.w || p[1] > g.h) return;
    if (tool === "move") return;
    if (!current || current.kind !== tool || current.plane !== plane || current.slice !== slice()) {
      current = { kind: tool, plane, slice: slice(), pts: [] };
    }
    current.pts.push(p);
    const need = pointsNeeded(tool);
    if (need && current.pts.length >= need) finish();
    draw();
  }
  function finish(): void {
    if (!current) return;
    const need = pointsNeeded(current.kind);
    if (current.pts.length >= Math.max(need, 1) && (current.kind !== "dist" || current.pts.length >= 2)) o.measures.push(current);
    current = null;
    draw();
  }
  function undoPoint(): void {
    if (current && current.pts.length) {
      current.pts.pop();
      if (!current.pts.length) current = null;
    } else {
      // sin medición en curso: se saca la última de este corte
      for (let i = o.measures.length - 1; i >= 0; i--) {
        if (o.measures[i].plane === plane && o.measures[i].slice === slice()) { o.measures.splice(i, 1); break; }
      }
    }
    draw();
  }
  function clearHere(): void {
    current = null;
    for (let i = o.measures.length - 1; i >= 0; i--) if (o.measures[i].plane === plane && o.measures[i].slice === slice()) o.measures.splice(i, 1);
    draw();
  }

  // ---------- gestos ----------

  const ptrs = new Map<number, { x: number; y: number }>();
  let reticle: [number, number] | null = null;
  let downAt: { x: number; y: number; t: number; moved: boolean } | null = null;
  let pinch: { d: number; mx: number; my: number } | null = null;

  const local = (e: PointerEvent): { x: number; y: number } => {
    const r = cv.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const mid = (): { d: number; mx: number; my: number } => {
    const [a, b] = [...ptrs.values()];
    return { d: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
  };
  const fitScale = (): number => fitView(geo().w, geo().h, sc(), stage.clientWidth, stage.clientHeight).scale;
  const toImage = (x: number, y: number): Pt => screenToImage(view!, [x, y], sc());

  cv.addEventListener("pointerdown", (e) => {
    cv.setPointerCapture(e.pointerId);
    const p = local(e);
    ptrs.set(e.pointerId, p);
    if (ptrs.size === 2) {
      pinch = mid();
      reticle = null;
      downAt = null;
      return;
    }
    downAt = { ...p, t: performance.now(), moved: false };
    if (tool !== "move" && e.pointerType === "touch") {
      reticle = [p.x, p.y - TOUCH_LIFT];
      hover = toImage(reticle[0], reticle[1]);
      draw();
    }
  });

  cv.addEventListener("pointermove", (e) => {
    const p = local(e);
    if (!ptrs.has(e.pointerId)) {
      // mouse sin apretar: cruz y línea elástica
      if (tool !== "move" && e.pointerType === "mouse") {
        reticle = [p.x, p.y];
        hover = toImage(p.x, p.y);
        draw();
      }
      return;
    }
    const prev = ptrs.get(e.pointerId)!;
    ptrs.set(e.pointerId, p);
    if (ptrs.size >= 2 && pinch && view) {
      const n = mid();
      touched = true;
      view = zoomAt(view, n.mx, n.my, n.d / Math.max(1, pinch.d), fitScale() * 0.4, fitScale() * 60);
      view = { ...view, ox: view.ox + (n.mx - pinch.mx), oy: view.oy + (n.my - pinch.my) };
      pinch = n;
      draw();
      return;
    }
    if (!downAt || !view) return;
    if (Math.hypot(p.x - downAt.x, p.y - downAt.y) > 6) downAt.moved = true;
    if (tool !== "move" && e.pointerType === "touch") {
      reticle = [p.x, p.y - TOUCH_LIFT];
      hover = toImage(reticle[0], reticle[1]);
      draw();
    } else if (downAt.moved) {
      // arrastrar con mouse (o con un dedo en «Mover»): mueve la imagen
      touched = true;
      view = { ...view, ox: view.ox + (p.x - prev.x), oy: view.oy + (p.y - prev.y) };
      if (e.pointerType === "mouse" && tool !== "move") reticle = [p.x, p.y];
      draw();
    }
  });

  const up = (e: PointerEvent): void => {
    const had = ptrs.delete(e.pointerId);
    if (ptrs.size < 2) pinch = null;
    if (!had || !downAt || !view) { downAt = null; return; }
    const d = downAt;
    downAt = null;
    if (e.type === "pointercancel") { reticle = null; draw(); return; }
    if (tool !== "move" && e.pointerType === "touch") {
      if (reticle) addPoint(toImage(reticle[0], reticle[1]));
      reticle = null;
      hover = null;
      draw();
    } else if (!d.moved) {
      const p = toImage(d.x, d.y);
      if (tool === "move") {
        const g = geo();
        if (p[0] >= 0 && p[1] >= 0 && p[0] < g.w && p[1] < g.h) {
          const c = g.voxelAt(Math.floor(p[0]), Math.floor(p[1]), cursor);
          cursor[0] = c[0]; cursor[1] = c[1]; cursor[2] = c[2];
        }
        draw();
      } else addPoint(p);
    }
  };
  cv.addEventListener("pointerup", up);
  cv.addEventListener("pointercancel", up);
  cv.addEventListener("pointerleave", (e) => {
    if (e.pointerType === "mouse" && !ptrs.size) { reticle = null; hover = null; draw(); }
  });
  cv.addEventListener("dblclick", () => { if (current?.kind === "dist") finish(); });

  cv.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      const p = { x: e.offsetX, y: e.offsetY };
      if ((e.ctrlKey || e.metaKey) && view) {
        touched = true;
        view = zoomAt(view, p.x, p.y, Math.exp(-e.deltaY * 0.0015), fitScale() * 0.4, fitScale() * 60);
      } else {
        setSlice(slice() + (e.deltaY > 0 ? 1 : -1) * (e.shiftKey ? 10 : 1));
      }
      draw();
    },
    { passive: false },
  );

  // ---------- controles ----------

  root.querySelectorAll<HTMLButtonElement>("[data-plane]").forEach((b) =>
    b.addEventListener("click", () => {
      finish();
      plane = b.dataset.plane as Plane;
      touched = false;
      fit();
      draw();
    }),
  );
  root.querySelectorAll<HTMLButtonElement>("[data-tool]").forEach((b) =>
    b.addEventListener("click", () => {
      finish();
      tool = b.dataset.tool as Tool;
      reticle = null;
      hover = null;
      draw();
    }),
  );
  root.querySelectorAll<HTMLButtonElement>("[data-step]").forEach((b) =>
    b.addEventListener("click", () => {
      setSlice(slice() + Number(b.dataset.step));
      draw();
    }),
  );
  slider.addEventListener("input", () => {
    setSlice(Number(slider.value));
    draw();
  });
  q<HTMLSelectElement>(".sv-win").addEventListener("change", (e) => {
    win = (e.target as HTMLSelectElement).value;
    draw();
  });
  q('[data-act="finish"]').addEventListener("click", finish);
  q('[data-act="undo"]').addEventListener("click", undoPoint);
  q('[data-act="clear"]').addEventListener("click", clearHere);
  q('[data-act="fit"]').addEventListener("click", () => { touched = false; fit(); draw(); });

  let closed = false;
  const close = (): void => {
    if (closed) return;
    closed = true;
    finish();
    document.removeEventListener("keydown", key, true);
    ro.disconnect();
    root.remove();
    o.onClose([...cursor] as V3, win);
  };
  q(".sv-close").addEventListener("click", close);

  function key(e: KeyboardEvent): void {
    if ((e.target as HTMLElement)?.tagName === "SELECT") return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (current) { current = null; draw(); } else close();
    } else if (e.key === "Enter") finish();
    else if (e.key === "Backspace" || e.key === "Delete") { e.preventDefault(); undoPoint(); }
    else if (e.key === "ArrowRight" || e.key === "ArrowUp" || e.key === "PageUp") { setSlice(slice() + (e.key === "PageUp" ? 10 : 1)); draw(); }
    else if (e.key === "ArrowLeft" || e.key === "ArrowDown" || e.key === "PageDown") { setSlice(slice() - (e.key === "PageDown" ? 10 : 1)); draw(); }
  }
  document.addEventListener("keydown", key, true);

  const ro = new ResizeObserver(() => resize());
  ro.observe(stage);
  resize();
  return { close };
}
