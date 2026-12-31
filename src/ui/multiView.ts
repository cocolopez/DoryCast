// «Todos los cortes + volumen»: los tres cortes (axial, coronal, sagital) con el cruce compartido y, en el cuarto cuadro, la vista de
// volumen con densidad (rayos X, hueso y dientes, raíces…). La matemática vive en `cbct/volumeRender.ts` (con pruebas).
//
// Corte: clic o arrastrar mueve el cruce en los tres; la rueda cambia de corte. Volumen: arrastrar gira, rueda o dos dedos hacen zoom.

import { Plane, V3, Volume, WINDOWS, mprImage, planeGeometry } from "../cbct/volume";
import { VR_PRESETS, VrView, prepareVr, renderVolume } from "../cbct/volumeRender";

export interface MultiViewOptions {
  vol: Volume;
  win: string;
  cursor: V3;
  onClose(cursor: V3, win: string): void;
}

const PLANES: { id: Plane; label: string }[] = [
  { id: "axial", label: "Axial" },
  { id: "coronal", label: "Coronal" },
  { id: "sagittal", label: "Sagital" },
];
const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] as string);

export function openMultiView(o: MultiViewOptions): { close(): void } {
  const v = o.vol;
  let win = o.win in WINDOWS ? o.win : Object.keys(WINDOWS)[0];
  let presetId = "hueso";
  let shift = 0;
  const cursor: V3 = [...o.cursor] as V3;
  const view: VrView = { yaw: 0, pitch: 0, zoom: 1 };
  const vr = prepareVr(v, 224);

  const root = document.createElement("div");
  root.className = "sv mv";
  root.innerHTML = `
    <div class="sv-top">
      <strong>Todos los cortes y volumen</strong>
      <select class="sv-win" title="Ventana de los cortes">${Object.entries(WINDOWS).map(([k, w]) => `<option value="${k}">${esc(w.label)}</option>`).join("")}</select>
      <select class="mv-preset" title="Cómo se ve el volumen">${Object.entries(VR_PRESETS).map(([k, p]) => `<option value="${k}">${esc(p.label)}</option>`).join("")}</select>
      <label class="mv-lbl">Umbral <input type="range" class="mv-shift" min="-600" max="900" step="25" value="0" /></label>
      <button data-v="0,0">Frente</button><button data-v="90,0">Lado</button><button data-v="0,90">Arriba</button><button data-v="180,0">Atrás</button>
      <span class="sv-grow"></span>
      <button class="sv-close" title="Cerrar" aria-label="Cerrar">✕</button>
    </div>
    <div class="mv-grid">
      ${PLANES.map((p) => `<div class="mv-cell"><canvas data-plane="${p.id}"></canvas><div class="sv-info">${p.label}</div></div>`).join("")}
      <div class="mv-cell"><canvas class="mv-vr"></canvas><div class="sv-info">Volumen</div></div>
    </div>
    <div class="sv-hint">Cortes: clic o arrastrar mueve el cruce, rueda cambia de corte. Volumen: arrastrar gira, rueda hace zoom. El «Umbral» sube o baja desde qué densidad se ve.</div>`;
  document.body.append(root);
  const q = <T extends HTMLElement>(s: string): T => root.querySelector<T>(s)!;
  q<HTMLSelectElement>(".sv-win").value = win;

  const planeCv = new Map<Plane, HTMLCanvasElement>();
  root.querySelectorAll<HTMLCanvasElement>("canvas[data-plane]").forEach((c) => planeCv.set(c.dataset.plane as Plane, c));
  const vrCv = q<HTMLCanvasElement>(".mv-vr");
  const tmp = document.createElement("canvas");

  const clamp = (): void => {
    cursor[0] = Math.max(0, Math.min(v.nx - 1, Math.round(cursor[0])));
    cursor[1] = Math.max(0, Math.min(v.ny - 1, Math.round(cursor[1])));
    cursor[2] = Math.max(0, Math.min(v.nz - 1, Math.round(cursor[2])));
  };
  const sliceIdx = (p: Plane): number => (p === "axial" ? cursor[2] : p === "coronal" ? cursor[1] : cursor[0]);

  function size(cv: HTMLCanvasElement): void {
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, cv.parentElement!.clientWidth), h = Math.max(1, cv.parentElement!.clientHeight);
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    cv.style.width = `${w}px`; cv.style.height = `${h}px`;
  }
  /** Rectángulo donde se dibuja una imagen de proporción `mw × mh` mm dentro del canvas. */
  function fitRect(cv: HTMLCanvasElement, mw: number, mh: number): { x: number; y: number; w: number; h: number } {
    const s = Math.min(cv.width / mw, cv.height / mh);
    const w = mw * s, h = mh * s;
    return { x: (cv.width - w) / 2, y: (cv.height - h) / 2, w, h };
  }

  function drawPlane(p: Plane): void {
    const cv = planeCv.get(p)!;
    size(cv);
    const g = planeGeometry(v, p);
    const img = mprImage(v, p, sliceIdx(p), WINDOWS[win]);
    tmp.width = img.w; tmp.height = img.h;
    tmp.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(img.rgba), img.w, img.h), 0, 0);
    const c = cv.getContext("2d")!;
    c.fillStyle = "#000"; c.fillRect(0, 0, cv.width, cv.height);
    const r = fitRect(cv, g.w * g.mmX, g.h * g.mmY);
    c.imageSmoothingEnabled = true;
    c.drawImage(tmp, r.x, r.y, r.w, r.h);
    // cruce
    const [cx, cy] = g.pxOf(cursor);
    const X = r.x + ((cx + 0.5) / g.w) * r.w, Y = r.y + ((cy + 0.5) / g.h) * r.h;
    c.strokeStyle = "#FEC605"; c.lineWidth = Math.max(1, cv.width / 600);
    c.beginPath(); c.moveTo(X, r.y); c.lineTo(X, r.y + r.h); c.moveTo(r.x, Y); c.lineTo(r.x + r.w, Y); c.stroke();
  }

  let vrBusy = false, vrAgain = false, vrFast = false;
  function drawVr(): void {
    size(vrCv);
    const n = vrFast ? 144 : 400;
    const img = renderVolume(vr, { preset: VR_PRESETS[presetId], view, shift, size: n });
    tmp.width = n; tmp.height = n;
    tmp.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(img), n, n), 0, 0);
    const c = vrCv.getContext("2d")!;
    c.fillStyle = "#000"; c.fillRect(0, 0, vrCv.width, vrCv.height);
    const s = Math.min(vrCv.width, vrCv.height);
    c.imageSmoothingEnabled = true;
    c.drawImage(tmp, (vrCv.width - s) / 2, (vrCv.height - s) / 2, s, s);
  }
  /** El volumen es lo más lento: se pide con un respiro y, mientras se arrastra, en baja resolución. */
  function scheduleVr(fast: boolean): void {
    vrFast = fast;
    if (vrBusy) { vrAgain = true; return; }
    vrBusy = true;
    setTimeout(() => {
      drawVr();
      vrBusy = false;
      if (vrAgain) { vrAgain = false; scheduleVr(vrFast); }
      else if (vrFast) { vrFast = false; setTimeout(() => { if (!vrBusy && !dragging) drawVr(); }, 150); }
    }, 0);
  }
  const drawPlanes = (): void => { for (const p of PLANES) drawPlane(p.id); };
  const drawAll = (): void => { drawPlanes(); scheduleVr(false); };

  // ---- cortes ----
  for (const p of PLANES) {
    const cv = planeCv.get(p.id)!;
    const g = planeGeometry(v, p.id);
    const move = (e: PointerEvent): void => {
      const b = cv.getBoundingClientRect();
      const dpr = cv.width / b.width;
      const r = fitRect(cv, g.w * g.mmX, g.h * g.mmY);
      const px = Math.floor(((e.clientX - b.left) * dpr - r.x) / r.w * g.w), py = Math.floor(((e.clientY - b.top) * dpr - r.y) / r.h * g.h);
      const [i, j, k] = g.voxelAt(Math.max(0, Math.min(g.w - 1, px)), Math.max(0, Math.min(g.h - 1, py)), cursor);
      cursor[0] = i; cursor[1] = j; cursor[2] = k;
      clamp();
      drawPlanes();
    };
    let down = false;
    cv.addEventListener("pointerdown", (e) => { down = true; cv.setPointerCapture(e.pointerId); move(e); });
    cv.addEventListener("pointermove", (e) => { if (down) move(e); });
    cv.addEventListener("pointerup", () => { down = false; scheduleVr(false); });
    cv.addEventListener("wheel", (e) => {
      e.preventDefault();
      const d = e.deltaY > 0 ? 1 : -1;
      if (p.id === "axial") cursor[2] += d; else if (p.id === "coronal") cursor[1] += d; else cursor[0] += d;
      clamp();
      drawPlanes();
    }, { passive: false });
  }

  // ---- volumen ----
  let dragging = false;
  const pts = new Map<number, { x: number; y: number }>();
  let pinch = 0;
  vrCv.style.touchAction = "none";
  vrCv.addEventListener("pointerdown", (e) => {
    vrCv.setPointerCapture(e.pointerId);
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    dragging = true;
    pinch = 0;
  });
  vrCv.addEventListener("pointermove", (e) => {
    const prev = pts.get(e.pointerId);
    if (!prev) return;
    if (pts.size >= 2) {
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const [a, b] = [...pts.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch > 0) view.zoom = Math.max(0.4, Math.min(6, view.zoom * (d / pinch)));
      pinch = d;
    } else {
      view.yaw -= (e.clientX - prev.x) * 0.5;
      view.pitch = Math.max(-90, Math.min(90, view.pitch + (e.clientY - prev.y) * 0.5));
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }
    scheduleVr(true);
  });
  const up = (e: PointerEvent): void => { pts.delete(e.pointerId); if (!pts.size) { dragging = false; scheduleVr(false); } };
  vrCv.addEventListener("pointerup", up);
  vrCv.addEventListener("pointercancel", up);
  vrCv.addEventListener("wheel", (e) => {
    e.preventDefault();
    view.zoom = Math.max(0.4, Math.min(6, view.zoom * (e.deltaY > 0 ? 0.9 : 1.1)));
    scheduleVr(true);
  }, { passive: false });

  // ---- controles ----
  q<HTMLSelectElement>(".sv-win").addEventListener("change", (e) => { win = (e.target as HTMLSelectElement).value; drawPlanes(); });
  q<HTMLSelectElement>(".mv-preset").addEventListener("change", (e) => { presetId = (e.target as HTMLSelectElement).value; scheduleVr(false); });
  q<HTMLInputElement>(".mv-shift").addEventListener("input", (e) => { shift = Number((e.target as HTMLInputElement).value); scheduleVr(true); });
  root.querySelectorAll<HTMLButtonElement>("[data-v]").forEach((b) => b.addEventListener("click", () => {
    const [yw, pt] = b.dataset.v!.split(",").map(Number);
    view.yaw = yw; view.pitch = pt; view.zoom = 1;
    scheduleVr(false);
  }));

  let closed = false;
  const close = (): void => {
    if (closed) return;
    closed = true;
    document.removeEventListener("keydown", key, true);
    ro.disconnect();
    root.remove();
    o.onClose([...cursor] as V3, win);
  };
  q(".sv-close").addEventListener("click", close);
  function key(e: KeyboardEvent): void {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
  }
  document.addEventListener("keydown", key, true);
  const ro = new ResizeObserver(() => drawAll());
  ro.observe(q(".mv-grid"));
  drawAll();
  return { close };
}
