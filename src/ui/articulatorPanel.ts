// Herramienta Articulador: mueve la arcada inferior (apertura, protrusión, lateralidad) y pinta el mapa de contactos.

import { Matrix4 } from "three";
import type { Arch } from "../loaders";
import type { Viewer } from "../viewer";
import {
  ArchFrame,
  ArticulatorSettings,
  DEFAULT_ARTICULATOR,
  Movement,
  NO_MOVEMENT,
  estimateFrame,
  frameFromTeeth,
  HINGE_LIMIT,
  incisalOpening,
  mandiblePose,
} from "../analysis/articulator";
import {
  BANDS,
  CONTACT_CAP,
  ContactArch,
  ContactSummary,
  closeToContact,
  contactColors,
  makeContactArch,
  signedDistances,
  summarize,
} from "../analysis/contacts";
import { guideHtml, bindGuide } from "./guide";
import { loadPref, savePref } from "./prefs";

export interface ArticulatorDeps {
  host: HTMLElement;
  viewer: Viewer;
  status(msg: string): void;
  /** Etiquetas FDI por vértice de la arcada (si está segmentada). */
  labels(arch: Arch): Int16Array | null;
  /** Devuelve a la arcada sus colores de antes (segmentación o color liso). */
  restoreColors(arch: Arch): void;
  /** Muestra las dos arcadas. */
  showBoth(): void;
  /** Ajuste de oclusión hecho con los escaneos bucales (pose del inferior en reposo); null si no hay. */
  base?(): Matrix4 | null;
}

interface Prefs {
  settings: ArticulatorSettings;
  flip: boolean;
  map: boolean;
}

const I = new Matrix4();
/** Si el mapa tarda más que esto (ms), no se recalcula mientras se arrastra un control. */
const HEAVY_MS = 400;
const fmt = (v: number, d = 1): string => v.toFixed(d).replace(".", ",");

export class ArticulatorController {
  private prefs: Prefs;
  private move: Movement = { ...NO_MOVEMENT };
  private active = false;
  private arches: Partial<Record<Arch, { arch: ContactArch; uuid: string }>> = {};
  private frame: ArchFrame | null = null;
  private frameKey = "";
  private frameSource = "";
  private timer = 0;
  private summary: Partial<Record<Arch, ContactSummary[]>> = {};
  private lastMs = 0;

  constructor(private d: ArticulatorDeps) {
    const saved = loadPref<Partial<Prefs>>("articulador", {});
    this.prefs = {
      settings: { ...DEFAULT_ARTICULATOR, ...(saved.settings ?? {}) },
      flip: saved.flip ?? false,
      map: saved.map ?? true,
    };
  }

  enter(): void {
    this.active = true;
    this.frameKey = ""; // la segmentación pudo cambiar
    this.d.showBoth();
    this.apply(true);
  }

  leave(): void {
    this.active = false;
    window.clearTimeout(this.timer);
    this.d.viewer.setArchPose("lower", this.d.base?.() ?? null);
    for (const a of ["upper", "lower"] as Arch[]) if (this.d.viewer.has(a)) this.d.restoreColors(a);
    this.summary = {};
  }

  /** Para cuando se abre otro modelo o un caso: se descartan las mallas y los cálculos. */
  reset(): void {
    this.arches = {};
    this.frame = null;
    this.frameKey = "";
    this.summary = {};
    this.move = { ...NO_MOVEMENT };
    this.d.viewer.setArchPose("lower", this.d.base?.() ?? null);
  }

  private ready(): boolean {
    return this.d.viewer.has("upper") && this.d.viewer.has("lower");
  }

  private contactArch(a: Arch): ContactArch | null {
    const g = this.d.viewer.getGeometry(a);
    if (!g) return null;
    const cached = this.arches[a];
    if (cached && cached.uuid === g.uuid) return cached.arch;
    const up = this.d.viewer.upInModelSpace();
    const facing: [number, number, number] = a === "lower" ? up : [-up[0], -up[1], -up[2]];
    const arch = makeContactArch(g, facing);
    this.arches[a] = { arch, uuid: g.uuid };
    return arch;
  }

  private getFrame(): ArchFrame | null {
    const lower = this.contactArch("lower");
    if (!lower) return null;
    const up = this.d.viewer.upInModelSpace();
    const labels = this.d.labels("lower");
    const key = `${this.d.viewer.getGeometry("lower")!.uuid}|${up.join(",")}|${this.prefs.flip}|${labels ? "seg" : "forma"}`;
    if (key !== this.frameKey || !this.frame) {
      const fromTeeth = labels ? frameFromTeeth(lower.positions, labels, up, this.prefs.flip) : null;
      this.frame = fromTeeth ?? estimateFrame(lower.positions, up, this.prefs.flip);
      this.frameSource = fromTeeth ? "segmentación" : "forma de la arcada";
      this.frameKey = key;
    }
    return this.frame;
  }

  private pose(m: Movement = this.move): Matrix4 {
    const f = this.getFrame();
    const base = this.d.base?.() ?? null;
    if (!f) return base ? base.clone() : new Matrix4();
    const p = mandiblePose(f, this.prefs.settings, m);
    return base ? p.multiply(base) : p;
  }

  /** Mueve el modelo y, un instante después, recalcula el mapa. */
  private apply(immediate = false): void {
    if (!this.active || !this.ready()) return;
    this.d.viewer.setArchPose("lower", this.pose());
    window.clearTimeout(this.timer);
    if (!immediate && this.prefs.map && this.lastMs > HEAVY_MS) {
      // Modelo pesado: se mueve la arcada sin recalcular los colores hasta que se suelte el control.
      for (const a of ["upper", "lower"] as Arch[]) this.d.restoreColors(a);
      this.d.status("Modelo pesado: el mapa se actualiza al soltar el control.");
      return;
    }
    this.timer = window.setTimeout(() => this.computeMap(), immediate ? 0 : Math.max(140, this.lastMs * 1.5));
  }

  private computeMap(): void {
    if (!this.active || !this.ready()) return;
    if (!this.prefs.map) {
      for (const a of ["upper", "lower"] as Arch[]) this.d.restoreColors(a);
      this.summary = {};
      this.paintResults();
      return;
    }
    const upper = this.contactArch("upper"), lower = this.contactArch("lower");
    if (!upper || !lower) return;
    const t0 = performance.now();
    const pose = this.pose();
    const dU = signedDistances(upper, I, lower, pose);
    const dL = signedDistances(lower, pose, upper, I);
    this.d.viewer.setVertexColors("upper", contactColors(dU));
    this.d.viewer.setVertexColors("lower", contactColors(dL));
    this.summary = {
      upper: summarize(upper.positions, upper.index, dU, this.d.labels("upper")),
      lower: summarize(lower.positions, lower.index, dL, this.d.labels("lower")),
    };
    this.lastMs = performance.now() - t0;
    this.paintResults();
  }

  // ---------- panel ----------

  render(): void {
    const h = this.d.host;
    const s = this.prefs.settings;
    const ok = this.ready();
    const num = (k: keyof ArticulatorSettings, step: number) =>
      `<label class="mv-n"><span>${LABELS[k]}</span><input type="number" data-set="${k}" step="${step}" value="${s[k]}"/></label>`;
    h.innerHTML = `
      <h2>Articulador</h2>
      <p class="lead">Mueve la arcada inferior como lo haría la mandíbula y muestra en colores dónde se tocan las dos arcadas.</p>
      ${guideHtml("articulador")}
      ${
        ok
          ? ""
          : '<p class="note">Cargá las dos arcadas (superior e inferior), ya en oclusión, para usar el articulador.</p>'
      }
      <div class="card ${ok ? "" : "off"}"><div class="label">Movimiento</div>
        ${this.slider("opening", "Apertura", 0, 30, 0.5, "°")}
        <div class="sub" id="art-open-mm"></div>
        <div class="sub" id="art-frame"></div>
        ${this.slider("protrusion", "Protrusión", 0, 10, 0.25, " mm")}
        ${this.slider("lateral", "Lateralidad", -8, 8, 0.25, " mm")}
        <div class="sub" style="display:flex;justify-content:space-between"><span>← izquierda</span><span>derecha →</span></div>
        <div class="row" style="margin-top:8px;flex-wrap:wrap">
          <button class="btn" id="art-home" title="Volver a la posición de los modelos">Posición de los modelos</button>
          <button class="btn" id="art-close" title="Cierra la mandíbula hasta que las arcadas se tocan">Cerrar hasta el contacto</button>
        </div>
        <div class="row" style="margin-top:6px;flex-wrap:wrap">
          <button class="btn small" data-preset="pro">Protrusiva 5 mm</button>
          <button class="btn small" data-preset="der">Lateral der. 4 mm</button>
          <button class="btn small" data-preset="izq">Lateral izq. 4 mm</button>
        </div></div>
      <div class="card"><div class="label">Mapa de contactos</div>
        <label class="chk"><input type="checkbox" id="art-map" ${this.prefs.map ? "checked" : ""}/> Pintar la distancia entre arcadas</label>
        <div class="legend">${BANDS.map((b) => `<div><i style="background:rgb(${b.color.map((c) => Math.round(c * 255)).join(",")})"></i>${b.label}</div>`).join("")}<div><i style="background:#dbdbd6"></i>Más de ${fmt(CONTACT_CAP)} mm</div></div>
        <div id="art-result"></div></div>
      <details class="card"><summary class="label" style="cursor:pointer">Ajustes del articulador</summary>
        <div class="mv-grid">${(Object.keys(LABELS) as (keyof ArticulatorSettings)[]).map((k) => num(k, k === "intercondylar" || k === "bonwill" ? 1 : k === "sideShift" ? 0.1 : 1)).join("")}</div>
        <div class="row" style="margin-top:6px;flex-wrap:wrap">
          <button class="btn small" id="art-defaults">Valores promedio</button>
          <button class="btn small" id="art-flip" title="Si el articulador cree que el frente está atrás, invertilo">Invertir adelante/atrás${this.prefs.flip ? " ✓" : ""}</button>
        </div></details>
      <p class="note">Articulador de valores promedio (triángulo de Bonwill, Balkwill 22°, guía condílea 35°, Bennett 15°): sirve de referencia, no reemplaza una toma individual del paciente. Hasta ~12° (≈ 20 mm) la apertura es bisagra pura; más allá los cóndilos también avanzan y bajan (aproximación). El mapa usa los vértices del escaneo (precisión ~0,1–0,2 mm).</p>`;
    bindGuide(h, "articulador", () => this.render());
    this.bind();
    this.paintResults();
    this.paintOpenMm();
  }

  private slider(key: keyof Movement, label: string, min: number, max: number, step: number, unit: string): string {
    const v = this.move[key];
    return `<div class="range-row" style="margin:6px 0"><span>${label}</span><input type="range" data-mv="${key}" min="${min}" max="${max}" step="${step}" value="${v}"/><b data-mvv="${key}" data-unit="${unit}">${fmt(v)}${unit}</b></div>`;
  }

  private setMove(key: keyof Movement, v: number, syncUi = true): void {
    this.move[key] = v;
    if (syncUi) {
      const h = this.d.host;
      const r = h.querySelector<HTMLInputElement>(`[data-mv="${key}"]`);
      if (r) r.value = String(v);
      const b = h.querySelector<HTMLElement>(`[data-mvv="${key}"]`);
      if (b) b.textContent = `${fmt(v)}${b.dataset.unit}`;
    }
    this.paintOpenMm();
  }

  private paintOpenMm(): void {
    const el = this.d.host.querySelector<HTMLElement>("#art-open-mm");
    const f = this.ready() ? this.getFrame() : null;
    if (el) el.textContent = f ? `Apertura incisal ≈ ${fmt(incisalOpening(f, this.prefs.settings, this.move.opening))} mm${this.move.opening > HINGE_LIMIT ? " (los cóndilos también se trasladan)" : ""}` : "";
    const fr = this.d.host.querySelector<HTMLElement>("#art-frame");
    if (fr) fr.textContent = f ? `Frente y punto incisal estimados por: ${this.frameSource}.` : "";
  }

  private bind(): void {
    const h = this.d.host;
    h.querySelectorAll<HTMLInputElement>("[data-mv]").forEach((r) =>
      r.addEventListener("input", () => {
        this.setMove(r.dataset.mv as keyof Movement, Number(r.value), false);
        const b = h.querySelector<HTMLElement>(`[data-mvv="${r.dataset.mv}"]`)!;
        b.textContent = `${fmt(Number(r.value))}${b.dataset.unit}`;
        this.apply();
      }),
    );
    // Al soltar el control siempre se recalcula el mapa completo (en modelos pesados no se calcula mientras se arrastra).
    h.querySelectorAll<HTMLInputElement>("[data-mv]").forEach((r) => r.addEventListener("change", () => this.apply(true)));
    h.querySelector("#art-home")!.addEventListener("click", () => {
      for (const k of ["opening", "protrusion", "lateral"] as (keyof Movement)[]) this.setMove(k, 0);
      this.apply(true);
    });
    h.querySelectorAll<HTMLButtonElement>("[data-preset]").forEach((b) =>
      b.addEventListener("click", () => {
        const p = b.dataset.preset;
        this.setMove("opening", 0);
        this.setMove("protrusion", p === "pro" ? 5 : 0);
        this.setMove("lateral", p === "der" ? 4 : p === "izq" ? -4 : 0);
        this.apply(true);
      }),
    );
    h.querySelector("#art-close")!.addEventListener("click", () => this.closeToContact());
    h.querySelector<HTMLInputElement>("#art-map")!.addEventListener("change", (e) => {
      this.prefs.map = (e.target as HTMLInputElement).checked;
      savePref("articulador", this.prefs);
      this.apply(true);
    });
    h.querySelectorAll<HTMLInputElement>("[data-set]").forEach((i) =>
      i.addEventListener("change", () => {
        const v = Number(i.value);
        if (!Number.isFinite(v)) return;
        (this.prefs.settings as unknown as Record<string, number>)[i.dataset.set!] = v;
        savePref("articulador", this.prefs);
        this.paintOpenMm();
        this.apply(true);
      }),
    );
    h.querySelector("#art-defaults")!.addEventListener("click", () => {
      this.prefs.settings = { ...DEFAULT_ARTICULATOR };
      savePref("articulador", this.prefs);
      this.render();
      this.apply(true);
    });
    h.querySelector("#art-flip")!.addEventListener("click", () => {
      this.prefs.flip = !this.prefs.flip;
      savePref("articulador", this.prefs);
      this.render();
      this.apply(true);
    });
  }

  private closeToContact(): void {
    if (!this.ready()) return;
    const upper = this.contactArch("upper"), lower = this.contactArch("lower");
    const f = this.getFrame();
    if (!upper || !lower || !f) return;
    this.d.status("Buscando el primer contacto…");
    window.setTimeout(() => {
      const base = { ...this.move };
      const r = closeToContact(upper, lower, (deg) => mandiblePose(f, this.prefs.settings, { ...base, opening: deg }), Math.max(this.move.opening, 0.5));
      this.setMove("opening", Math.round(r.opening * 100) / 100);
      this.apply(true);
      this.d.status(
        r.reached
          ? `Primer contacto con ${fmt(r.opening, 2)}° de apertura.`
          : `Aun cerrada del todo la distancia mínima es ${fmt(r.distance, 2)} mm: no hay contacto.`,
      );
    }, 20);
  }

  private paintResults(): void {
    const el = this.d.host.querySelector<HTMLElement>("#art-result");
    if (!el) return;
    if (!this.prefs.map) {
      el.innerHTML = "";
      return;
    }
    if (!this.ready()) {
      el.innerHTML = "";
      return;
    }
    const rows: string[] = [];
    let contact = 0, overlap = 0, maxOv = 0, minD = CONTACT_CAP;
    for (const a of ["upper", "lower"] as Arch[]) {
      for (const s of this.summary[a] ?? []) {
        contact += s.contactArea; overlap += s.overlapArea; maxOv = Math.max(maxOv, s.maxOverlap); minD = Math.min(minD, s.minDistance);
      }
    }
    const per = (a: Arch): string => {
      const list = (this.summary[a] ?? []).filter((s) => s.contactArea + s.nearArea + s.overlapArea > 0.01);
      if (!list.length) return "";
      const segmented = list.some((s) => s.fdi > 0);
      return `<table class="iprtable"><thead><tr><th>${a === "upper" ? "Superior" : "Inferior"}</th><th>Contacto</th><th>Cerca</th><th>Interf.</th></tr></thead><tbody>${list
        .map(
          (s) =>
            `<tr><td>${segmented ? (s.fdi || "encía") : "total"}</td><td>${fmt(s.contactArea)}</td><td>${fmt(s.nearArea)}</td><td>${s.overlapArea > 0 ? `${fmt(s.overlapArea)} (${fmt(s.maxOverlap, 2)} mm)` : "–"}</td></tr>`,
        )
        .join("")}</tbody></table>`;
    };
    rows.push(
      `<p class="sub" style="margin:8px 0 4px">Áreas en mm² · ${this.lastMs ? `calculado en ${Math.round(this.lastMs)} ms` : ""}</p>`,
      `<div class="big" style="font-size:1.1em">${fmt(contact)} mm² en contacto</div>`,
      overlap > 0 ? `<span class="tag warn">Interferencia hasta ${fmt(maxOv, 2)} mm</span>` : '<span class="tag">Sin interferencias</span>',
      per("upper"),
      per("lower"),
    );
    el.innerHTML = rows.join("");
  }
}

const LABELS: Record<keyof ArticulatorSettings, string> = {
  intercondylar: "Distancia entre cóndilos (mm)",
  bonwill: "Triángulo de Bonwill (mm)",
  balkwill: "Ángulo de Balkwill (°)",
  sagittal: "Guía condílea sagital (°)",
  bennett: "Ángulo de Bennett (°)",
  sideShift: "Movim. lateral inmediato (mm)",
};
