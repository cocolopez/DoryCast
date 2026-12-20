// Herramienta Cementado: brackets sobre cada diente (posición editable) y exportación.

import { Raycaster, Vector2 } from "three";
import type { Arch } from "../loaders";
import type { Viewer } from "../viewer";
import { PRESCRIPTIONS, bracketDims, prescriptionById } from "../idb/brackets";
import { IdbInput, makeIdbArch } from "../idb/placement";
import { IdbSession, IdbState } from "../idb/session";
import { toBinaryStl } from "../export/stl";
import { DEFAULT_TRAY, TrayOptions, TrayResult, buildTray } from "../idb/tray";
import { guideHtml, bindGuide } from "./guide";
import { toothName } from "./tools";

export interface IdbDeps {
  host: HTMLElement;
  viewer: Viewer;
  /** Datos de la arcada segmentada o null si no está lista. */
  input(arch: Arch): IdbInput | null;
  status(msg: string): void;
  rerender(): void;
  refreshVisibility(): void;
  goSegmentar(): void;
  save(name: string, bytes: Uint8Array, description: string, ext: string, mime?: string): Promise<"saved" | "cancelled">;
}

const ARCH_NAME: Record<Arch, string> = { upper: "Superior", lower: "Inferior" };
const fmt = (v: number, d = 1): string => v.toFixed(d).replace(".", ",");
const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export class IdbController {
  readonly sessions: Partial<Record<Arch, IdbSession>> = {};
  private pending: Partial<Record<Arch, IdbState>> = {};
  arch: Arch = "lower";
  active = false;
  /** Última guía generada por arcada, con la firma de los parámetros con que se generó (si cambian, queda desactualizada). */
  private trays: Partial<Record<Arch, { result: TrayResult; stamp: string; opt: TrayOptions }>> = {};
  private trayOpt: TrayOptions = { ...DEFAULT_TRAY };
  private busy = false;
  private downX = 0;
  private downY = 0;
  private readonly ray = new Raycaster();

  constructor(private d: IdbDeps) {
    d.viewer.beforeRender.push(() => {
      for (const a of ["upper", "lower"] as Arch[]) this.sessions[a]?.group.position.copy(d.viewer.archOffset(a));
    });
    const el = d.viewer.renderer.domElement;
    el.addEventListener("pointerdown", (e) => {
      this.downX = e.clientX;
      this.downY = e.clientY;
    });
    el.addEventListener("pointerup", (e) => this.onPointerUp(e));
  }

  // ---------- ciclo de vida ----------

  sync(arch: Arch, shown: boolean): void {
    const s = this.sessions[arch];
    if (s) s.group.visible = this.active && shown;
  }

  enter(): void {
    this.active = true;
    for (const a of ["upper", "lower"] as Arch[]) {
      const input = this.d.input(a);
      const geo = this.d.viewer.getGeometry(a);
      if (!input || !geo) continue;
      const idb = makeIdbArch(input, geo);
      let s = this.sessions[a];
      if (!s) {
        s = new IdbSession(a, idb);
        this.sessions[a] = s;
        this.d.viewer.group.add(s.group);
        const saved = this.pending[a];
        if (saved) {
          s.importState(saved);
          delete this.pending[a];
        }
      } else s.rebind(idb);
    }
    const have = this.have();
    if (have.length && !have.includes(this.arch)) this.arch = have[0];
    this.d.refreshVisibility();
  }

  leave(): void {
    this.active = false;
    this.d.refreshVisibility();
  }

  /** Se abrió otro modelo: se descartan los brackets (los datos de un caso vuelven por importState). */
  reset(): void {
    for (const a of ["upper", "lower"] as Arch[]) {
      const s = this.sessions[a];
      if (s) this.d.viewer.group.remove(s.group);
      delete this.sessions[a];
    }
    this.pending = {};
    this.trays = {};
  }

  private have(): Arch[] {
    return (["upper", "lower"] as Arch[]).filter((a) => this.sessions[a]);
  }

  exportState(): Partial<Record<Arch, IdbState>> {
    const out: Partial<Record<Arch, IdbState>> = {};
    for (const a of this.have()) out[a] = this.sessions[a]!.exportState();
    for (const a of ["upper", "lower"] as Arch[]) if (!out[a] && this.pending[a]) out[a] = this.pending[a];
    return out;
  }

  importState(data: Partial<Record<Arch, IdbState>> | undefined): void {
    this.reset();
    this.pending = { ...(data ?? {}) };
  }

  // ---------- selección con clic ----------

  private onPointerUp(e: PointerEvent): void {
    if (!this.active) return;
    if (Math.hypot(e.clientX - this.downX, e.clientY - this.downY) > 4) return;
    const s = this.sessions[this.arch];
    if (!s) return;
    const el = this.d.viewer.renderer.domElement;
    const r = el.getBoundingClientRect();
    this.ray.setFromCamera(new Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), this.d.viewer.camera);
    const hit = this.ray.intersectObjects(s.meshList, false)[0];
    if (hit) {
      s.select(hit.object.userData.fdi as number);
      this.d.rerender();
    }
  }

  // ---------- panel ----------

  render(): void {
    const host = this.d.host;
    const have = this.have();
    const intro = `<h2>Cementado indirecto</h2>
      <p class="lead">Ubica un bracket en cada diente y deja la posición lista para la guía de transferencia.</p>${guideHtml("cementado")}`;
    if (have.length === 0) {
      host.innerHTML = `${intro}<p class="note">Para ubicar brackets hace falta una arcada <b>segmentada</b>.</p>
        <div class="row"><button class="btn primary" id="id-goseg">Ir a Segmentar</button></div>`;
      bindGuide(host, "cementado", this.d.rerender);
      host.querySelector("#id-goseg")?.addEventListener("click", () => this.d.goSegmentar());
      return;
    }
    if (!this.sessions[this.arch]) this.arch = have[0];
    const s = this.sessions[this.arch]!;
    const sel = s.selected;
    host.innerHTML = `${intro}
      <div class="row"><span class="grow sub">Arcada</span>
        <select id="id-arch">${have.map((a) => `<option value="${a}" ${a === this.arch ? "selected" : ""}>${ARCH_NAME[a]}</option>`).join("")}</select></div>
      <div class="row"><span class="grow sub">Prescripción</span>
        <select id="id-presc">${PRESCRIPTIONS.map((p) => `<option value="${p.id}" ${p.id === s.prescription ? "selected" : ""}>${esc(p.label)}</option>`).join("")}</select></div>
      <div class="row"><span class="grow sub">Espesor de adhesivo (mm)</span>
        <input type="number" id="id-adh" min="0" max="1" step="0.05" value="${s.adhesive}" style="width:62px"/></div>
      <div class="chips" id="id-teeth">${s.teeth
        .map((f) => `<button class="chip ${f === sel ? "sel" : ""} ${s.placed.has(f) ? "moved" : ""}" data-fdi="${f}" title="${esc(toothName(f))}${s.placed.has(f) ? "" : " · sin bracket"}">${f}</button>`)
        .join("")}</div>
      <div id="id-body">${this.bodyHtml(s)}</div>
      <div class="row" style="flex-wrap:wrap;margin-top:8px">
        <button class="btn small" id="id-std" title="Vuelve todos los dientes a la altura estándar">Alturas estándar</button>
        <button class="btn small" id="id-csv">Exportar posiciones (CSV)</button>
        <button class="btn small" id="id-stl">Exportar brackets (STL)</button>
      </div>
      ${this.trayHtml(s)}
      <div class="sub" id="id-out" style="margin-top:6px"></div>
      <p class="note">Brackets genéricos (base, cuerpo y ranura .022″) para planificar: no son la réplica de ninguna marca. Alturas y prescripciones son valores de referencia habituales; verificalos con la tabla de tu fabricante. DoryCast no tiene respaldo médico.</p>`;
    bindGuide(host, "cementado", this.d.rerender);
    this.bind(s);
  }

  private stamp(s: IdbSession): string {
    return JSON.stringify(s.exportState());
  }

  private trayHtml(s: IdbSession): string {
    const o = this.trayOpt;
    const t = this.trays[this.arch];
    const fresh = !!t && t.stamp === this.stamp(s);
    const info = t
      ? `<p class="sub">${fresh ? "Guía lista" : '<span class="tag warn">Desactualizada: cambiaste brackets después de generarla</span>'} · ${t.result.stats.triangles.toLocaleString("es-AR")} triángulos · ${fmt(t.result.stats.volume / 1000, 2)} cm³ · ${fmt(t.result.stats.seconds, 1)} s${t.result.stats.openEdges ? ` · <span class="tag warn">${t.result.stats.openEdges} aristas abiertas</span>` : ""}</p>`
      : "";
    return `<h3>Guía de transferencia</h3>
      <div class="row"><span class="grow sub">Espesor (mm)</span><input type="number" id="tr-th" min="0.6" max="3" step="0.1" value="${o.thickness}" style="width:62px"/></div>
      <div class="row"><span class="grow sub">Holgura al diente (mm)</span><input type="number" id="tr-cl" min="0" max="0.5" step="0.05" value="${o.clearance}" style="width:62px"/></div>
      <div class="row"><span class="grow sub">Cobertura</span>
        <select id="tr-cov"><option value="vestibular" ${o.coverage === "vestibular" ? "selected" : ""}>Vestibular y oclusal</option><option value="completa" ${o.coverage === "completa" ? "selected" : ""}>Completa</option></select></div>
      <div class="row"><span class="grow sub">Calidad</span>
        <select id="tr-q"><option value="0.4" ${o.voxel === 0.4 ? "selected" : ""}>Rápida (0,4 mm)</option><option value="0.3" ${o.voxel === 0.3 ? "selected" : ""}>Normal (0,3 mm)</option><option value="0.25" ${o.voxel === 0.25 ? "selected" : ""}>Fina (0,25 mm)</option></select></div>
      <div class="row" style="flex-wrap:wrap">
        <button class="btn small primary" id="tr-go" ${this.busy ? "disabled" : ""}>Generar guía</button>
        <button class="btn small" id="tr-stl" ${t ? "" : "disabled"}>Exportar guía (STL)</button>
        <label class="chk"><input type="checkbox" id="tr-show" ${t ? "checked" : "disabled"}/> Ver guía</label>
      </div>${info}`;
  }

  private bodyHtml(s: IdbSession): string {
    const sel = s.selected;
    let card = `<p class="sub">Elegí un diente: hacé clic en su bracket en el visor o tocá su número arriba.</p>`;
    if (sel !== null) {
      const p = s.params.get(sel)!;
      const pl = s.placed.get(sel);
      const row = (k: "height" | "mesial" | "tip", label: string, hint: string, min: number, max: number, step: number, unit: string): string => `
        <div class="mv" data-k="${k}"><div class="mvhead"><span>${label}</span><span class="sub">${hint}</span></div>
          <div class="row"><input type="range" min="${min}" max="${max}" step="${step}" value="${p[k]}" class="grow"/>
          <input type="number" min="${min}" max="${max}" step="${step}" value="${p[k].toFixed(2)}" style="width:62px"/><span class="sub" style="width:18px">${unit}</span></div></div>`;
      const dims = bracketDims(sel);
      card = `<h3>${esc(toothName(sel))} (${sel})</h3>
        <label class="chk"><input type="checkbox" id="id-on" ${p.enabled ? "checked" : ""}/> Colocar bracket en este diente</label>
        ${row("height", "Altura de la ranura", "desde el borde o la cúspide", 1, 9, 0.25, "mm")}
        ${row("mesial", "Mesial / distal", "+ mesial · − distal", -2, 2, 0.25, "mm")}
        ${row("tip", "Angulación extra", "sumada a la prescripción", -10, 10, 0.5, "°")}
        ${
          pl
            ? `<p class="sub">Bracket ${fmt(dims.width)} × ${fmt(dims.height)} mm · torque ${fmt(pl.torque, 0)}° · angulación ${fmt(pl.tip, 1)}°<br>Base: separación máx. ${fmt(pl.padGap)} mm${pl.padOverlap > 0.05 ? ` · entra ${fmt(pl.padOverlap)} mm en el diente` : ""}${pl.padGap > 0.8 ? ' <span class="tag warn">superficie muy curva</span>' : ""}</p>`
            : `<p class="sub">${p.enabled ? '<span class="tag warn">No se pudo ubicar</span> en esta altura (revisá la segmentación o subí el bracket).' : "Sin bracket."}</p>`
        }
        <div class="row"><button class="btn small" id="id-reset">Restablecer este diente</button></div>`;
    }
    const rows = s.teeth
      .map((f) => {
        const pl = s.placed.get(f), p = s.params.get(f)!;
        return `<tr data-fdi="${f}"><td>${f}</td><td>${pl ? fmt(p.height, 2) : "–"}</td><td>${pl ? fmt(pl.torque, 0) + "°" : "–"}</td><td>${pl ? fmt(pl.tip, 1) + "°" : "–"}</td><td>${pl ? fmt(pl.padGap) : "–"}</td></tr>`;
      })
      .join("");
    return `${card}<table class="iprtable"><thead><tr><th>Diente</th><th>Altura</th><th>Torque</th><th>Angul.</th><th>Base</th></tr></thead><tbody>${rows}</tbody></table>`;
  }

  private bind(s: IdbSession): void {
    const h = this.d.host;
    h.querySelector<HTMLSelectElement>("#id-arch")!.addEventListener("change", (e) => {
      this.arch = (e.target as HTMLSelectElement).value as Arch;
      this.d.rerender();
    });
    h.querySelector<HTMLSelectElement>("#id-presc")!.addEventListener("change", (e) => {
      s.setPrescription((e.target as HTMLSelectElement).value);
      this.d.rerender();
    });
    h.querySelector<HTMLInputElement>("#id-adh")!.addEventListener("change", (e) => {
      s.setAdhesive(Number((e.target as HTMLInputElement).value));
      this.d.rerender();
    });
    h.querySelectorAll<HTMLButtonElement>("#id-teeth [data-fdi]").forEach((b) =>
      b.addEventListener("click", () => {
        s.select(Number(b.dataset.fdi));
        this.d.rerender();
      }),
    );
    h.querySelectorAll<HTMLElement>("#id-body tr[data-fdi]").forEach((r) =>
      r.addEventListener("click", () => {
        s.select(Number(r.dataset.fdi));
        this.d.rerender();
      }),
    );
    const sel = s.selected;
    if (sel !== null) {
      h.querySelector<HTMLInputElement>("#id-on")?.addEventListener("change", (e) => {
        s.setParam(sel, { enabled: (e.target as HTMLInputElement).checked });
        this.d.rerender();
      });
      h.querySelectorAll<HTMLElement>(".mv").forEach((mv) => {
        const k = mv.dataset.k as "height" | "mesial" | "tip";
        const range = mv.querySelector<HTMLInputElement>('input[type="range"]')!;
        const num = mv.querySelector<HTMLInputElement>('input[type="number"]')!;
        const apply = (v: number, rerender: boolean): void => {
          if (!Number.isFinite(v)) return;
          s.setParam(sel, { [k]: v });
          if (rerender) this.d.rerender();
        };
        range.addEventListener("input", () => {
          num.value = Number(range.value).toFixed(2);
          apply(Number(range.value), false);
        });
        range.addEventListener("change", () => this.d.rerender());
        num.addEventListener("change", () => apply(Number(num.value), true));
      });
      h.querySelector("#id-reset")?.addEventListener("click", () => {
        s.resetTooth(sel);
        this.d.rerender();
      });
    }
    h.querySelector("#id-std")!.addEventListener("click", () => {
      s.placeAll();
      this.d.rerender();
    });
    const num = (id: string): number => Number(h.querySelector<HTMLInputElement>(id)!.value);
    h.querySelector("#tr-th")!.addEventListener("change", () => (this.trayOpt.thickness = Math.min(3, Math.max(0.6, num("#tr-th") || 1.2))));
    h.querySelector("#tr-cl")!.addEventListener("change", () => (this.trayOpt.clearance = Math.min(0.5, Math.max(0, num("#tr-cl") || 0))));
    h.querySelector("#tr-cov")!.addEventListener("change", (e) => (this.trayOpt.coverage = (e.target as HTMLSelectElement).value as TrayOptions["coverage"]));
    h.querySelector("#tr-q")!.addEventListener("change", (e) => (this.trayOpt.voxel = Number((e.target as HTMLSelectElement).value)));
    h.querySelector("#tr-go")!.addEventListener("click", () => void this.generateTray(s));
    h.querySelector("#tr-stl")!.addEventListener("click", () => void this.exportTray(s));
    h.querySelector("#tr-show")!.addEventListener("change", (e) => s.setTrayVisible((e.target as HTMLInputElement).checked));
    h.querySelector("#id-csv")!.addEventListener("click", () => void this.exportCsv(s));
    h.querySelector("#id-stl")!.addEventListener("click", () => void this.exportBrackets());
  }

  // ---------- exportación ----------

  private out(msg: string): void {
    const el = this.d.host.querySelector<HTMLElement>("#id-out");
    if (el) el.textContent = msg;
    this.d.status(msg);
  }

  private async generateTray(s: IdbSession): Promise<void> {
    if (this.busy) return;
    const meshes = s.worldMeshes().map((w) => w.mesh);
    if (!meshes.length) return this.out("Primero ubicá al menos un bracket.");
    this.busy = true;
    const btn = this.d.host.querySelector<HTMLButtonElement>("#tr-go");
    if (btn) btn.disabled = true;
    const opt = { ...this.trayOpt };
    const arch = this.arch;
    try {
      const r = await buildTray(s.data, meshes, opt, (f, m) => this.out(`${m} ${Math.round(f * 100)} %`));
      if (!r) this.out("No se pudo generar la guía (revisá la segmentación).");
      else {
        this.trays[arch] = { result: r, stamp: this.stamp(s), opt };
        s.showTray(r);
        this.out("Guía generada.");
      }
    } catch (err) {
      this.out(`Error al generar la guía: ${(err as Error).message}`);
    } finally {
      this.busy = false;
      if (this.active && this.arch === arch) this.d.rerender();
    }
  }

  private async exportTray(s: IdbSession): Promise<void> {
    const t = this.trays[this.arch];
    if (!t) return;
    const bytes = toBinaryStl([{ positions: t.result.positions, index: t.result.index }], "DoryCast guia");
    const res = await this.d.save(`guia_${this.arch === "upper" ? "superior" : "inferior"}.stl`, bytes, "Modelo STL", ".stl", "model/stl");
    this.out(res === "cancelled" ? "Guardado cancelado." : this.stamp(s) === t.stamp ? "Guía guardada (en las coordenadas del modelo original)." : "Guía guardada, pero está desactualizada respecto de los brackets actuales.");
  }

  private async exportCsv(s: IdbSession): Promise<void> {
    const pres = prescriptionById(s.prescription);
    const lines = [`Prescripción;${pres.label}`, `Adhesivo (mm);${s.adhesive}`, "Diente;Altura (mm);Mesial (mm);Angulación extra (°);Torque (°);Angulación total (°);Separación de la base (mm)"];
    for (const f of s.teeth) {
      const pl = s.placed.get(f), p = s.params.get(f)!;
      lines.push([f, pl ? p.height : "", pl ? p.mesial : "", pl ? p.tip : "", pl ? pl.torque : "", pl ? pl.tip : "", pl ? pl.padGap.toFixed(2) : "sin bracket"].join(";").replace(/\./g, ","));
    }
    const bytes = new TextEncoder().encode("\uFEFF" + lines.join("\r\n") + "\r\n");
    const res = await this.d.save(`brackets_${this.arch === "upper" ? "superior" : "inferior"}.csv`, bytes, "Tabla CSV", ".csv", "text/csv");
    this.out(res === "cancelled" ? "Guardado cancelado." : "Posiciones guardadas.");
  }

  private async exportBrackets(): Promise<void> {
    const meshes = [];
    for (const a of this.have()) for (const m of this.sessions[a]!.worldMeshes()) meshes.push(m.mesh);
    if (!meshes.length) return this.out("No hay brackets para exportar.");
    const bytes = toBinaryStl(meshes, "DoryCast brackets");
    const res = await this.d.save("brackets.stl", bytes, "Modelo STL", ".stl", "model/stl");
    this.out(res === "cancelled" ? "Guardado cancelado." : `${meshes.length} brackets guardados (en las coordenadas del modelo original).`);
  }
}
