// Sección «Cefalometría desde el CBCT» del panel CBCT: telerradiografía lateral generada del volumen (se envía a la pestaña
// Cefalometría ya calibrada) y vía aérea faríngea (volumen y zona más estrecha). Lógica en src/cbct/lateral.ts y airway.ts.

import { lateralCeph } from "../cbct/lateral";
import { segmentAirway, AIRWAY_THRESHOLD, type AirwayResult } from "../cbct/airway";
import { upAxis, upRange } from "../cbct/special";
import { applyM, type V3, type Volume } from "../cbct/volume";

export interface CephCbctDeps {
  vol(): Volume | null;
  /** cruce de los cortes en vóxeles */
  cursor(): V3;
  status(msg: string): void;
  rerender(): void;
  /** vuelve a dibujar los cortes (tiñen la vía aérea) */
  redraw(): void;
  /** entrega la imagen generada a la pestaña Cefalometría */
  sendToCeph(png: Uint8Array, name: string, mmPerPx: number): Promise<void>;
}

const fmt = (v: number, d = 1): string => v.toFixed(d).replace(".", ",");
const num = (s: string, def: number): number => { const n = Number(s.trim().replace(",", ".")); return Number.isFinite(n) ? n : def; };

export class CephCbctSection {
  private facing: "right" | "left" = "right";
  private busy = false;
  private thr = String(AIRWAY_THRESHOLD);
  private top: number | null = null;
  private bottom: number | null = null;
  private res: AirwayResult | null = null;
  private show = true;
  private info = "";

  constructor(private readonly d: CephCbctDeps) {}

  reset(): void { this.res = null; this.top = null; this.bottom = null; this.info = ""; this.busy = false; }

  /** Máscara de la vía aérea para teñir los cortes (o null). */
  mask(): Uint8Array | null { return this.show && this.res ? this.res.mask : null; }

  private heightOfCursor(): number | null {
    const v = this.d.vol();
    if (!v) return null;
    const p = applyM(v.toPatient, this.d.cursor());
    const up = upAxis(v);
    return p[0] * up[0] + p[1] * up[1] + p[2] * up[2];
  }

  private rel(h: number | null): string {
    const v = this.d.vol();
    if (h === null || !v) return "sin límite";
    return `${fmt(h - upRange(v)[0], 0)} mm desde la base del estudio`;
  }

  html(): string {
    const v = this.d.vol();
    if (!v) return "";
    const r = this.res;
    return `<details class="fold auto"><summary>Cefalometría desde el CBCT</summary>
      <p class="sub">Generá una telerradiografía lateral del estudio (ya calibrada en mm, sin magnificación) para trazarla en la pestaña Cefalometría.</p>
      <div class="row"><span class="grow sub">El paciente mira hacia</span><select id="cc-face"><option value="right" ${this.facing === "right" ? "selected" : ""}>la derecha</option><option value="left" ${this.facing === "left" ? "selected" : ""}>la izquierda</option></select></div>
      <button class="btn primary" id="cc-lat" ${this.busy ? "disabled" : ""}>Generar la telerradiografía lateral</button>
      <h3>Vía aérea</h3>
      <p class="sub">Llevá el cruce de los cortes a la luz de la faringe y tocá «Medir desde el cruce». Conviene acotar el tramo (de la coana a la epiglotis) para que el aire no se filtre a la nariz o la boca.</p>
      <div class="row"><span class="grow sub">Umbral de aire (HU)</span><input type="text" inputmode="decimal" id="cc-thr" value="${this.thr}" style="width:70px"/></div>
      <div class="row" style="flex-wrap:wrap"><button class="btn" id="cc-top">Límite superior = altura del cruce</button> <span class="sub">${this.rel(this.top)}</span></div>
      <div class="row" style="flex-wrap:wrap"><button class="btn" id="cc-bot">Límite inferior = altura del cruce</button> <span class="sub">${this.rel(this.bottom)}</span></div>
      <div class="row" style="flex-wrap:wrap"><button class="btn primary" id="cc-air" ${this.busy ? "disabled" : ""}>Medir desde el cruce</button> ${r ? `<button class="btn" id="cc-clear">Quitar</button>` : ""}</div>
      ${this.info ? `<div class="card"><div class="sub">${this.info}</div></div>` : ""}
      ${r ? `<label class="row"><input type="checkbox" id="cc-show" ${this.show ? "checked" : ""}/> <span class="grow">Teñir la vía aérea en los cortes</span></label>` : ""}
      <p class="note">Orientativo: los HU del CBCT no están calibrados y la zona más estrecha depende del umbral y de los límites. No reemplaza la revisión del profesional.</p>
    </details>`;
  }

  bind(host: HTMLElement): void {
    const q = <T extends HTMLElement>(s: string): T | null => host.querySelector<T>(s);
    q<HTMLSelectElement>("#cc-face")?.addEventListener("change", (e) => { this.facing = (e.target as HTMLSelectElement).value as "right" | "left"; });
    q<HTMLInputElement>("#cc-thr")?.addEventListener("change", (e) => { this.thr = (e.target as HTMLInputElement).value; });
    q("#cc-top")?.addEventListener("click", () => { this.top = this.heightOfCursor(); this.d.rerender(); });
    q("#cc-bot")?.addEventListener("click", () => { this.bottom = this.heightOfCursor(); this.d.rerender(); });
    q("#cc-clear")?.addEventListener("click", () => { this.res = null; this.info = ""; this.d.redraw(); this.d.rerender(); });
    q<HTMLInputElement>("#cc-show")?.addEventListener("change", (e) => { this.show = (e.target as HTMLInputElement).checked; this.d.redraw(); });
    q("#cc-lat")?.addEventListener("click", () => void this.lateral());
    q("#cc-air")?.addEventListener("click", () => void this.airway());
  }

  private async lateral(): Promise<void> {
    const v = this.d.vol();
    if (!v || this.busy) return;
    this.busy = true; this.d.rerender();
    this.d.status("Generando la telerradiografía lateral…");
    try {
      const img = await lateralCeph(v, { facing: this.facing, onProgress: (f) => this.d.status(`Generando la telerradiografía lateral… ${Math.round(f * 100)} %`) });
      const cv = document.createElement("canvas");
      cv.width = img.w; cv.height = img.h;
      const ctx = cv.getContext("2d")!;
      const id = ctx.createImageData(img.w, img.h);
      for (let i = 0; i < img.gray.length; i++) { id.data[4 * i] = id.data[4 * i + 1] = id.data[4 * i + 2] = img.gray[i]; id.data[4 * i + 3] = 255; }
      ctx.putImageData(id, 0, 0);
      const blob: Blob = await new Promise((res, rej) => cv.toBlob((b) => (b ? res(b) : rej(new Error("no se pudo codificar la imagen"))), "image/png"));
      await this.d.sendToCeph(new Uint8Array(await blob.arrayBuffer()), "lateral_cbct.png", img.mmPerPx);
      const small = img.fovYmm < 150 || img.fovZmm < 150;
      this.d.status(`Lateral lista (${fmt(img.fovYmm, 0)} × ${fmt(img.fovZmm, 0)} mm de campo).${small ? " El campo es chico: puede faltar parte del cráneo." : ""}`);
    } catch (err) { this.d.status(`No se pudo generar la lateral: ${(err as Error).message}`); }
    finally { this.busy = false; this.d.rerender(); }
  }

  private async airway(): Promise<void> {
    const v = this.d.vol();
    if (!v || this.busy) return;
    this.busy = true; this.d.rerender();
    this.d.status("Midiendo la vía aérea…");
    await new Promise((r) => setTimeout(r, 30));
    try {
      const r = segmentAirway(v, this.d.cursor(), { thresholdHU: num(this.thr, AIRWAY_THRESHOLD), topMm: this.top ?? undefined, bottomMm: this.bottom ?? undefined });
      this.res = r;
      const min = r.minArea;
      const base = upRange(v)[0];
      this.info = `Volumen: <b>${fmt(r.volumeMm3 / 1000, 1)} mL</b> (${fmt(r.sections.length, 0)} cortes de 1 mm).`
        + (min ? `<br/>Zona más estrecha: <b>${fmt(min.areaMm2, 0)} mm²</b> a ${fmt(min.levelMm - base, 0)} mm desde la base del estudio.` : "")
        + (r.leaked ? `<br/><b>⚠ Posible filtración:</b> ${r.leakReason}. Acotá el tramo con los límites superior e inferior o subí el umbral.` : "")
        + (r.sections.length ? `<br/>${profile(r)}` : "");
      this.d.status("Vía aérea medida.");
    } catch (err) { this.res = null; this.info = ""; this.d.status(`No se pudo medir: ${(err as Error).message}`); }
    finally { this.busy = false; this.d.redraw(); this.d.rerender(); }
  }
}

/** Perfil del área por nivel, como barras (de arriba hacia abajo). */
function profile(r: AirwayResult): string {
  const max = Math.max(...r.sections.map((s) => s.areaMm2), 1);
  const step = Math.max(1, Math.ceil(r.sections.length / 24));
  const bars = [...r.sections].reverse().filter((_, i) => i % step === 0)
    .map((s) => `<div style="height:5px;margin:1px 0;background:#0561FD;width:${Math.max(2, Math.round((s.areaMm2 / max) * 100))}%;opacity:${r.minArea && s.levelMm === r.minArea.levelMm ? 1 : 0.55}" title="${fmt(s.areaMm2, 0)} mm²"></div>`).join("");
  return `<span class="sub">Área por nivel (arriba → abajo):</span>${bars}`;
}
