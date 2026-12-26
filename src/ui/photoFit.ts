// Alineación por puntos de la foto del paciente: se marcan N puntos en la foto y los mismos en el modelo; la cámara del visor se
// coloca (src/analysis/photoPose.ts) para que el modelo coincida con la foto.

import type { Viewer } from "../viewer";
import { solveCameraPose, type PoseResult } from "../analysis/photoPose";

/** Sugerencias para los primeros puntos; se puede marcar cualquier punto reconocible (el mismo en la foto y en el modelo). */
export const LANDMARKS = [
  "borde del incisivo central derecho",
  "borde del incisivo central izquierdo",
  "punta del canino derecho",
  "punta del canino izquierdo",
  "cúspide vestibular del premolar derecho",
  "cúspide vestibular del premolar izquierdo",
];
/** Con menos pares el cálculo es inestable; se puede calcular desde este mínimo. */
export const MIN_PAIRS = 4;
export const MAX_PAIRS = 12;
/** Nombre sugerido del punto n (0-based). */
export const pointName = (n: number): string => LANDMARKS[n] ?? `punto ${n + 1} (cualquier detalle reconocible)`;

type Phase = "idle" | "photo" | "model";

export class PhotoFit {
  phase: Phase = "idle";
  /** Puntos de la foto en px del visor. */
  photoPts: [number, number][] = [];
  /** Los mismos en el mundo. */
  modelPts: [number, number, number][] = [];
  lastError: { mean: number; max: number; roll: number; fov: number; worst: number; worstErr: number } | null = null;
  private svg: SVGSVGElement;
  private down: { x: number; y: number } | null = null;

  constructor(stage: HTMLElement, private viewer: Viewer, private photoEl: () => HTMLElement | null, private onChange: () => void, private onSolved: (r: PoseResult) => void = () => undefined) {
    this.svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    this.svg.id = "photo-marks";
    this.svg.setAttribute("style", "position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:5");
    stage.appendChild(this.svg);
    viewer.beforeRender.push(() => this.draw());
    // clics: en la fase «foto» sobre la imagen; en la «modelo» sobre el visor (sin arrastre, para no confundir con la órbita)
    stage.addEventListener("pointerdown", (e) => { this.down = this.phase !== "idle" && e.target === viewer.renderer.domElement ? { x: e.clientX, y: e.clientY } : null; }, true);
    stage.addEventListener("pointerup", (e) => this.up(e), true);
  }

  get active(): boolean { return this.phase !== "idle"; }
  /** Cuántos puntos faltan marcar en la fase actual (0 si ya están todos los de la lista). */
  get next(): number { return this.phase === "photo" ? this.photoPts.length : this.modelPts.length; }

  start(): void {
    this.photoPts = [];
    this.modelPts = [];
    this.lastError = null;
    this.phase = "photo";
    this.onChange();
  }

  cancel(): void {
    this.phase = "idle";
    this.photoPts = [];
    this.modelPts = [];
    this.draw();
    this.onChange();
  }

  /** Quita el último punto de la fase actual. */
  undo(): void {
    if (this.phase === "photo") this.photoPts.pop();
    else if (this.phase === "model") this.modelPts.pop();
    this.onChange();
  }

  /** Pasa de marcar en la foto a marcar en el modelo. */
  toModel(): void {
    if (this.phase !== "photo" || this.photoPts.length < MIN_PAIRS) return;
    this.phase = "model";
    this.onChange();
  }

  /** Calcula la cámara; devuelve true si pudo. */
  compute(): boolean {
    const n = Math.min(this.photoPts.length, this.modelPts.length);
    if (n < MIN_PAIRS) return false;
    const rect = this.viewer.renderer.domElement.getBoundingClientRect();
    const cam = this.viewer.camera;
    const r = solveCameraPose({
      world: this.modelPts.slice(0, n),
      screen: this.photoPts.slice(0, n),
      width: rect.width,
      height: rect.height,
      fov: cam.fov,
      position: [cam.position.x, cam.position.y, cam.position.z],
      target: [this.viewer.controls.target.x, this.viewer.controls.target.y, this.viewer.controls.target.z],
      fitRoll: true,
      fitFov: n >= 6,
    });
    if (!r) return false;
    this.viewer.setCameraPose(r.position, r.target);
    this.onSolved(r);
    this.lastError = { mean: r.errorPx, max: r.maxErrorPx, roll: r.rollDeg, fov: r.fov, worst: r.worst.index, worstErr: r.worst.errorPx };
    this.phase = "idle";
    this.onChange();
    return true;
  }

  private up(e: PointerEvent): void {
    const d = this.down;
    this.down = null;
    if (this.phase === "idle" || !d || e.button !== 0) return;
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6) return; // fue un arrastre
    const rect = this.viewer.renderer.domElement.getBoundingClientRect();
    if (this.phase === "photo") {
      if (this.photoPts.length >= MAX_PAIRS) return;
      const img = this.photoEl();
      if (img && !img.hidden) {
        const b = img.getBoundingClientRect();
        if (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom) return;
      }
      this.photoPts.push([e.clientX - rect.left, e.clientY - rect.top]);
      this.onChange();
    } else if (this.phase === "model") {
      if (this.modelPts.length >= this.photoPts.length) return;
      const w = this.viewer.worldPointAt(e.clientX, e.clientY);
      if (!w) return;
      this.modelPts.push(w);
      this.onChange();
    }
  }

  private draw(): void {
    const mk = (x: number, y: number, label: string, fill: string): string =>
      `<circle cx="${x}" cy="${y}" r="9" fill="${fill}" fill-opacity=".85" stroke="#fff" stroke-width="1.5"/><text x="${x}" y="${y + 4}" text-anchor="middle" font-size="11" font-weight="700" fill="#03205E">${label}</text>`;
    let html = "";
    if (this.phase !== "idle") {
      this.photoPts.forEach((p, i) => (html += mk(p[0], p[1], String(i + 1), "#FEC605")));
      this.modelPts.forEach((w, i) => {
        const q = this.viewer.projectWorld(w);
        if (q) html += mk(q[0], q[1], String(i + 1), "#0561FD");
      });
    }
    if (html !== this.svg.dataset.h) { this.svg.innerHTML = html; this.svg.dataset.h = html; }
  }
}
