// Sección «Cortes especiales» del panel CBCT: panorámico y rotativo con espesor ajustable.
// La matemática está en src/cbct/special.ts (con pruebas). Todo es orientativo.

import { Volume, V3, WINDOWS, applyM, mprImage } from "../cbct/volume";
import { DEFAULT_SPECIAL, MAX_THICKNESS, MAX_TILT, MIN_THICKNESS, SpecialImage, panoramic, rotational } from "../cbct/special";

export interface SpecialDeps {
  vol(): Volume | null;
  win(): string;
  status(msg: string): void;
  rerender(): void;
  /** Puntos de la arcada (mm del paciente, en un plano horizontal), o null si no hay modelos/registro. */
  archCurve(): V3[] | null;
  save(name: string, bytes: Uint8Array, description: string, ext: string, mime?: string): Promise<"saved" | "cancelled">;
}

export type SpecialMode = "pano" | "rot";
export interface SpecialState {
  mode: SpecialMode;
  thickness: number;
  angle: number;
  /** Rotativo: inclinación del eje respecto de la vertical, hacia el punto 0° (°, −45…45). */
  tilt: number;
  /** Curva del panorámico (mm del paciente). */
  curve: V3[];
  /** Rotativo: centro del eje y punto que marca el 0°. */
  axis?: { a: V3; b: V3 };
}
export interface SpecialReport {
  label: string;
  opt: string;
  image: { jpeg: Uint8Array; w: number; h: number };
}

const AX_PX = 240;
const fmt = (v: number, d = 1): string => v.toFixed(d).replace(".", ",");

function dataUrlBytes(url: string): Uint8Array {
  const b = atob(url.slice(url.indexOf(",") + 1));
  const out = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
  return out;
}

export function cleanSpecial(s: Partial<SpecialState> | undefined): SpecialState {
  const pt = (p: unknown): V3 | null => (Array.isArray(p) && p.length === 3 && p.every((n) => typeof n === "number" && Number.isFinite(n)) ? ([p[0], p[1], p[2]] as V3) : null);
  const axis = s?.axis && pt(s.axis.a) && pt(s.axis.b) ? { a: pt(s.axis.a)!, b: pt(s.axis.b)! } : undefined;
  const th = typeof s?.thickness === "number" && Number.isFinite(s.thickness) ? Math.min(MAX_THICKNESS, Math.max(MIN_THICKNESS, s.thickness)) : DEFAULT_SPECIAL.thickness;
  const an = typeof s?.angle === "number" && Number.isFinite(s.angle) ? Math.min(180, Math.max(0, s.angle)) : 0;
  const tl = typeof s?.tilt === "number" && Number.isFinite(s.tilt) ? Math.min(MAX_TILT, Math.max(-MAX_TILT, s.tilt)) : 0;
  return { mode: s?.mode === "rot" ? "rot" : "pano", thickness: th, angle: an, tilt: tl, curve: (Array.isArray(s?.curve) ? s!.curve : []).map(pt).filter((p): p is V3 => !!p), axis };
}

export class SpecialCutsSection {
  private st: SpecialState = cleanSpecial(undefined);
  private slice = -1;
  private img: SpecialImage | null = null;
  private timer = 0;

  constructor(private d: SpecialDeps) {}

  reset(): void {
    this.st = cleanSpecial(undefined);
    this.slice = -1;
    this.img = null;
  }

  exportState(): SpecialState | undefined {
    const s = this.st;
    if (!s.curve.length && !s.axis) return undefined;
    return { mode: s.mode, thickness: s.thickness, angle: s.angle, tilt: s.tilt, curve: s.curve.map((p) => [...p] as V3), axis: s.axis ? { a: [...s.axis.a] as V3, b: [...s.axis.b] as V3 } : undefined };
  }

  importState(s: SpecialState | undefined): void {
    this.st = cleanSpecial(s);
    this.slice = -1;
    this.img = null;
  }

  private opts(v: Volume): { thickness: number; mmPerPx: number; win: (typeof WINDOWS)[string] } {
    return { thickness: this.st.thickness, mmPerPx: Math.max(0.2, Math.min(v.sx, v.sy, v.sz)), win: WINDOWS[this.d.win()] ?? WINDOWS.hueso };
  }

  /** Genera el corte actual (null si faltan puntos). */
  compute(): SpecialImage | null {
    const v = this.d.vol();
    if (!v) return null;
    const o = this.opts(v);
    if (this.st.mode === "pano") return panoramic(v, this.st.curve, o);
    const ax = this.st.axis;
    if (!ax) return null;
    const dir: V3 = [ax.b[0] - ax.a[0], ax.b[1] - ax.a[1], ax.b[2] - ax.a[2]];
    if (Math.hypot(...dir) < 1e-6) return null;
    return rotational(v, ax.a, dir, this.st.angle, o, undefined, this.st.tilt);
  }

  private toCanvas(img: SpecialImage): HTMLCanvasElement {
    const c = document.createElement("canvas");
    c.width = img.w;
    c.height = img.h;
    c.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(img.rgba), img.w, img.h), 0, 0);
    return c;
  }

  /** Para el informe: el corte de la sesión (se vuelve a calcular si se reabrió el caso). */
  reportData(): SpecialReport[] {
    if (!this.d.vol()) return [];
    const img = this.compute();
    if (!img) return [];
    const c = this.toCanvas(img);
    const jpeg = dataUrlBytes(c.toDataURL("image/jpeg", 0.9));
    const pano = this.st.mode === "pano";
    return [{
      label: pano ? "Corte panorámico" : `Corte rotativo a ${fmt(this.st.angle, 0)}°${this.st.tilt ? ` (eje inclinado ${fmt(this.st.tilt, 0)}°)` : ""}`,
      opt: `espesor ${fmt(this.st.thickness)} mm${pano ? `, curva de ${this.st.curve.length} puntos (${fmt(img.lengthMm ?? 0)} mm)` : ""}, ${fmt(img.mmPerPx, 2)} mm por píxel`,
      image: { jpeg, w: img.w, h: img.h },
    }];
  }

  html(): string {
    const v = this.d.vol();
    if (!v) return "";
    const s = this.st;
    const pano = s.mode === "pano";
    return `<h3>Cortes especiales</h3>
      <div class="row"><span class="grow sub">Tipo</span><select id="sp-mode"><option value="pano" ${pano ? "selected" : ""}>Panorámico</option><option value="rot" ${pano ? "" : "selected"}>Rotativo</option></select></div>
      <div class="sub">${pano ? "Marcá sobre el corte axial los puntos de la curva (de un lado al otro de la arcada)." : "Marcá 2 puntos en el corte axial: el 1.º es el eje (vertical) y el 2.º indica la dirección de 0°."}</div>
      <canvas id="sp-ax" class="cbcv" width="${AX_PX}" height="${AX_PX}" style="max-width:${AX_PX}px"></canvas>
      <div class="row"><span class="sub" style="width:70px">Corte axial</span><input type="range" id="sp-sl" class="grow" min="0" max="${v.nz - 1}" step="1" value="${this.sliceIdx(v)}"/></div>
      <div class="row" style="flex-wrap:wrap">
        <button class="btn small" id="sp-undo">Quitar punto</button><button class="btn small" id="sp-clear">Borrar</button>
        ${pano ? `<button class="btn small" id="sp-arch">Usar la arcada</button>` : ""}</div>
      <div class="row"><span class="grow sub">Espesor <span id="sp-thv">${fmt(s.thickness)}</span> mm</span></div>
      <div class="row"><input type="range" id="sp-th" class="grow" min="${MIN_THICKNESS}" max="${MAX_THICKNESS}" step="0.5" value="${s.thickness}"/></div>
      ${pano ? "" : `<div class="row"><span class="grow sub">Giro <span id="sp-anv">${fmt(s.angle, 0)}</span>°</span></div><div class="row"><input type="range" id="sp-an" class="grow" min="0" max="180" step="1" value="${s.angle}"/></div>
        <div class="row"><span class="grow sub">Inclinación del eje <span id="sp-tiv">${fmt(s.tilt, 0)}</span>° (0 = vertical)</span></div><div class="row"><input type="range" id="sp-ti" class="grow" min="${-MAX_TILT}" max="${MAX_TILT}" step="1" value="${s.tilt}"/></div>`}
      <canvas id="sp-out" class="cbcv" style="max-width:100%;cursor:default"></canvas>
      <div class="sub" id="sp-info"></div>
      <div class="row" style="flex-wrap:wrap"><button class="btn small" id="sp-full">Pantalla completa y medir</button><button class="btn small" id="sp-png">Guardar PNG</button></div>
      <p class="note">Orientativo: es un promedio del espesor elegido, no una radiografía panorámica calibrada. DoryCast no tiene respaldo médico.</p>`;
  }

  private sliceIdx(v: Volume): number {
    if (this.slice < 0 || this.slice > v.nz - 1) this.slice = Math.floor(v.nz / 2);
    return this.slice;
  }

  bind(host: HTMLElement): void {
    const v = this.d.vol();
    if (!v) return;
    const ax = host.querySelector<HTMLCanvasElement>("#sp-ax");
    if (!ax) return;
    const q = <T extends HTMLElement>(s: string): T | null => host.querySelector<T>(s);
    const w = Math.max(v.nx * v.sx, 1), h = Math.max(v.ny * v.sy, 1);
    const scale = AX_PX / Math.max(w, h);
    ax.width = Math.max(1, Math.round(w * scale));
    ax.height = Math.max(1, Math.round(h * scale));
    const toPx = (p: V3): [number, number] => {
      const q2 = applyM(v.fromPatient, p);
      return [((q2[0] + 0.5) * v.sx) * scale, ((q2[1] + 0.5) * v.sy) * scale];
    };
    const fromPx = (x: number, y: number): V3 => applyM(v.toPatient, [x / scale / v.sx - 0.5, y / scale / v.sy - 0.5, this.sliceIdx(v)]);
    let base: HTMLCanvasElement | null = null;
    let baseKey = -1;
    const drawAxial = (): void => {
      const k = this.sliceIdx(v);
      if (!base || baseKey !== k) {
        const img = mprImage(v, "axial", k, WINDOWS[this.d.win()] ?? WINDOWS.hueso);
        base = document.createElement("canvas");
        base.width = img.w;
        base.height = img.h;
        base.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(img.rgba), img.w, img.h), 0, 0);
        baseKey = k;
      }
      const c = ax.getContext("2d")!;
      c.drawImage(base, 0, 0, ax.width, ax.height);
      c.lineWidth = 2;
      c.strokeStyle = "#FEC605";
      c.fillStyle = "#FEC605";
      const pts = this.st.mode === "pano" ? this.st.curve : this.st.axis ? [this.st.axis.a, this.st.axis.b] : [];
      if (pts.length > 1) {
        c.beginPath();
        pts.forEach((p, i) => {
          const [x, y] = toPx(p);
          if (i) c.lineTo(x, y); else c.moveTo(x, y);
        });
        c.stroke();
      }
      pts.forEach((p, i) => {
        const [x, y] = toPx(p);
        c.beginPath();
        c.arc(x, y, i === 0 && this.st.mode === "rot" ? 5 : 3.5, 0, Math.PI * 2);
        c.fill();
      });
    };
    const out = q<HTMLCanvasElement>("#sp-out")!;
    const info = q<HTMLElement>("#sp-info")!;
    const refresh = (): void => {
      this.img = this.compute();
      const c = out.getContext("2d")!;
      if (!this.img) {
        out.width = 4;
        out.height = 4;
        c.clearRect(0, 0, 4, 4);
        info.textContent = this.st.mode === "pano" ? "Marcá al menos 2 puntos para ver el panorámico." : "Marcá el eje y la dirección para ver el corte.";
        return;
      }
      out.width = this.img.w;
      out.height = this.img.h;
      c.drawImage(this.toCanvas(this.img), 0, 0);
      info.textContent = `${this.img.w}×${this.img.h} px · ${fmt(this.img.mmPerPx, 2)} mm/px${this.img.lengthMm ? ` · curva de ${fmt(this.img.lengthMm)} mm` : ""}`;
    };
    const later = (): void => {
      window.clearTimeout(this.timer);
      this.timer = window.setTimeout(refresh, 120);
    };
    const redraw = (): void => {
      drawAxial();
      later();
    };
    ax.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      const r = ax.getBoundingClientRect();
      const p = fromPx(((e.clientX - r.left) / r.width) * ax.width, ((e.clientY - r.top) / r.height) * ax.height);
      if (this.st.mode === "pano") this.st.curve.push(p);
      else {
        const ax2 = this.st.axis;
        const single = !!ax2 && ax2.a[0] === ax2.b[0] && ax2.a[1] === ax2.b[1] && ax2.a[2] === ax2.b[2];
        this.st.axis = ax2 && single ? { a: ax2.a, b: p } : { a: p, b: p };
      }
      redraw();
    });
    q("#sp-mode")!.addEventListener("change", (e) => {
      this.st.mode = (e.target as HTMLSelectElement).value === "rot" ? "rot" : "pano";
      this.d.rerender();
    });
    q<HTMLInputElement>("#sp-sl")!.addEventListener("input", (e) => {
      this.slice = Number((e.target as HTMLInputElement).value);
      drawAxial();
    });
    q<HTMLInputElement>("#sp-th")!.addEventListener("input", (e) => {
      this.st.thickness = Math.min(MAX_THICKNESS, Math.max(MIN_THICKNESS, Number((e.target as HTMLInputElement).value)));
      q("#sp-thv")!.textContent = fmt(this.st.thickness);
      later();
    });
    q<HTMLInputElement>("#sp-an")?.addEventListener("input", (e) => {
      this.st.angle = Number((e.target as HTMLInputElement).value);
      q("#sp-anv")!.textContent = fmt(this.st.angle, 0);
      later();
    });
    q<HTMLInputElement>("#sp-ti")?.addEventListener("input", (e) => {
      this.st.tilt = Number((e.target as HTMLInputElement).value);
      q("#sp-tiv")!.textContent = fmt(this.st.tilt, 0);
      later();
    });
    q("#sp-undo")!.addEventListener("click", () => {
      if (this.st.mode === "pano") this.st.curve.pop();
      else this.st.axis = undefined;
      redraw();
    });
    q("#sp-clear")!.addEventListener("click", () => {
      this.st.curve = [];
      this.st.axis = undefined;
      redraw();
    });
    q("#sp-arch")?.addEventListener("click", () => {
      const c = this.d.archCurve();
      if (!c || c.length < 2) {
        info.textContent = "No hay arcada segmentada con el CBCT registrado: marcá la curva a mano.";
        return;
      }
      this.st.curve = c;
      redraw();
    });
    q("#sp-png")!.addEventListener("click", async () => {
      if (!this.img) return;
      const blob: Blob = await new Promise((res) => this.toCanvas(this.img!).toBlob((b) => res(b!), "image/png"));
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const r = await this.d.save(this.st.mode === "pano" ? "panoramico.png" : `rotativo_${Math.round(this.st.angle)}.png`, bytes, "Imagen PNG", ".png", "image/png");
      this.d.status(r === "cancelled" ? "Guardado cancelado." : "Imagen guardada.");
    });
    q("#sp-full")!.addEventListener("click", () => {
      if (this.img) openMeasure(this.toCanvas(this.img), this.img.mmPerPx);
    });
    drawAxial();
    refresh();
  }
}

/** Visor a pantalla completa de un corte especial con una regla de 2 puntos (mm). */
function openMeasure(src: HTMLCanvasElement, mmPerPx: number): void {
  const root = document.createElement("div");
  root.className = "sp-full";
  root.innerHTML = `<div class="sp-bar"><span class="grow sub" id="spf-t">Tocá 2 puntos para medir una distancia.</span><button class="btn small" id="spf-clr">Borrar</button><button class="btn small primary" id="spf-x">Cerrar</button></div><div class="sp-stage"><canvas></canvas></div>`;
  document.body.append(root);
  const stage = root.querySelector<HTMLElement>(".sp-stage")!;
  const cv = root.querySelector("canvas")!;
  const title = root.querySelector<HTMLElement>("#spf-t")!;
  let pts: [number, number][] = [];
  let sc = 1;
  const draw = (): void => {
    const W = stage.clientWidth || 300, H = stage.clientHeight || 300;
    sc = Math.min(W / src.width, H / src.height);
    cv.width = Math.round(src.width * sc);
    cv.height = Math.round(src.height * sc);
    const c = cv.getContext("2d")!;
    c.drawImage(src, 0, 0, cv.width, cv.height);
    c.strokeStyle = "#FEC605";
    c.fillStyle = "#FEC605";
    c.lineWidth = 2;
    if (pts.length === 2) {
      c.beginPath();
      c.moveTo(pts[0][0] * sc, pts[0][1] * sc);
      c.lineTo(pts[1][0] * sc, pts[1][1] * sc);
      c.stroke();
    }
    for (const p of pts) {
      c.beginPath();
      c.arc(p[0] * sc, p[1] * sc, 4, 0, Math.PI * 2);
      c.fill();
    }
    title.textContent = pts.length === 2 ? `Distancia: ${fmt(Math.hypot(pts[1][0] - pts[0][0], pts[1][1] - pts[0][1]) * mmPerPx, 2)} mm` : "Tocá 2 puntos para medir una distancia.";
  };
  cv.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    const r = cv.getBoundingClientRect();
    const p: [number, number] = [((e.clientX - r.left) / r.width) * src.width, ((e.clientY - r.top) / r.height) * src.height];
    pts = pts.length >= 2 ? [p] : [...pts, p];
    draw();
  });
  const close = (): void => {
    window.removeEventListener("resize", draw);
    root.remove();
  };
  root.querySelector("#spf-x")!.addEventListener("click", close);
  root.querySelector("#spf-clr")!.addEventListener("click", () => {
    pts = [];
    draw();
  });
  window.addEventListener("resize", draw);
  draw();
}

