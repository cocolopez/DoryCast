// Panel «Andrews»: plano oclusal, ejes y raíces estimadas, puntos FA y plano de Andrews por arcada.
// La lógica de cálculo está en src/analysis/andrews.ts; acá sólo hay interfaz, escena y guardado.

import { BufferAttribute, BufferGeometry, DoubleSide, Group, LineBasicMaterial, LineSegments, Mesh, MeshBasicMaterial, SphereGeometry } from "three";
import type { Arch } from "../loaders";
import type { Viewer } from "../viewer";
import { add, cross, dot, normalize, scale, sub } from "../analysis/vec";
import type { Vec3 } from "../analysis/vec";
import type { MoveSet } from "../analysis/setup";
import { ANDREWS_TOLERANCE, STATUS_LABEL, analyzeArch, andrewsRows, axisAngles, plannedArch, prepareArch, withTolerance } from "../analysis/andrews";
import type { AndrewsArch, AndrewsPrep, AndrewsResult, AxisEdit, Plane } from "../analysis/andrews";
import { estimateRoots } from "../cbct/roots";
import { bindGuide, guideHtml } from "./guide";
import { toothName } from "./tools";

export interface AndrewsInput {
  arch: AndrewsArch;
  /** Ancho mesiodistal de cada corona (para estimar las raíces). */
  widths: Record<number, number>;
}

export interface AndrewsDeps {
  host: HTMLElement;
  viewer: Viewer;
  status(msg: string): void;
  rerender(): void;
  input(arch: Arch): AndrewsInput | null;
  /** Movimientos finales del Setup de la arcada (null si no hay ninguno). */
  plan(arch: Arch): MoveSet | null;
  /** Carga extrusiones (mm) en el Setup sin pisar lo movido a mano. */
  applyToSetup(arch: Arch, ext: Map<number, number>): { applied: number[]; skipped: number[] };
  goSegmentar(): void;
  save(name: string, bytes: Uint8Array, description: string, ext: string, mime?: string): Promise<"saved" | "cancelled">;
}

export interface AndrewsSave {
  tolerance: number;
  edits: Partial<Record<Arch, Record<number, AxisEdit>>>;
  /** Arcadas que se analizaron (van al informe). */
  analyzed: Arch[];
}

export interface AndrewsReport {
  arch: string;
  occlusal: string;
  summary: string;
  head: string[];
  rows: string[][];
}

const ARCHES: Arch[] = ["upper", "lower"];
const archName = (a: Arch): string => (a === "upper" ? "Superior" : "Inferior");
const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const fmt = (x: number, d = 1): string => x.toFixed(d).replace(".", ",");
const sg = (x: number, d = 1): string => (x > -0.5 * 10 ** -d ? "+" : "−") + Math.abs(x).toFixed(d).replace(".", ",");
const STATUS_COLOR = { ok: 0x2fb67c, sobre: 0xe5484d, infra: 0x0561fd } as const;
export const ANDREWS_HEAD = ["FDI", "Dist. al plano (mm)", "Estado", "Extrusión sug. (mm)", "Angulación (°)", "Torque (°)"];

export class AndrewsController {
  arch: Arch = "upper";
  active = false;
  tolerance = ANDREWS_TOLERANCE;
  edits: Partial<Record<Arch, Record<number, AxisEdit>>> = {};
  private analyzed = new Set<Arch>();
  private prep: Partial<Record<Arch, AndrewsPrep>> = {};
  private base: Partial<Record<Arch, AndrewsResult>> = {};
  private selected: number | null = null;
  private showOcc = true;
  private showAxes = true;
  private showRoots = false;
  private showAndrews = true;
  private confirm = false;
  /** Analizar la posición planificada en el Setup en vez de la inicial. */
  usePlan: Partial<Record<Arch, boolean>> = {};
  private planKey: Partial<Record<Arch, string>> = {};
  private readonly groups: Partial<Record<Arch, Group>> = {};

  constructor(private d: AndrewsDeps) {
    d.viewer.beforeRender.push(() => {
      for (const a of ARCHES) this.groups[a]?.position.copy(d.viewer.archOffset(a));
    });
  }

  // ---------- ciclo de vida ----------

  enter(): void {
    this.active = true;
    const ok = ARCHES.filter((a) => this.inp(a));
    if (!ok.includes(this.arch) && ok.length) this.arch = ok[0];
    this.refreshScene();
  }

  leave(): void {
    this.active = false;
    this.confirm = false;
    this.clearScene();
  }

  /** Cambió la segmentación o el modelo de una arcada: el análisis ya no corresponde. */
  invalidate(arch: Arch): void {
    delete this.prep[arch];
    delete this.base[arch];
    delete this.edits[arch];
    this.analyzed.delete(arch);
    if (this.active) {
      this.refreshScene();
      this.d.rerender();
    }
  }

  reset(): void {
    this.prep = {};
    this.base = {};
    this.edits = {};
    this.analyzed.clear();
    this.tolerance = ANDREWS_TOLERANCE;
    this.selected = null;
    this.confirm = false;
    this.clearScene();
  }

  exportState(): AndrewsSave | undefined {
    const edits: AndrewsSave["edits"] = {};
    for (const a of ARCHES) {
      const e = this.edits[a];
      if (e && Object.values(e).some((x) => x.angulation !== 0 || x.torque !== 0)) edits[a] = e;
    }
    if (this.analyzed.size === 0 && Object.keys(edits).length === 0) return undefined;
    return { tolerance: this.tolerance, edits, analyzed: [...this.analyzed] };
  }

  importState(s: AndrewsSave | undefined): void {
    this.reset();
    if (!s) return;
    if (typeof s.tolerance === "number" && s.tolerance > 0 && s.tolerance <= 5) this.tolerance = s.tolerance;
    for (const a of ARCHES) if (s.edits?.[a]) this.edits[a] = s.edits[a];
    for (const a of s.analyzed ?? []) if (ARCHES.includes(a)) this.analyzed.add(a);
  }

  // ---------- cálculo ----------

  /** Entrada de la arcada: la posición inicial o, si se pidió, la planificada en el Setup. */
  private inp(a: Arch): AndrewsInput | null {
    const base = this.d.input(a);
    const moves = this.usePlan[a] ? this.d.plan(a) : null;
    const key = moves ? JSON.stringify(moves) : "";
    if ((this.planKey[a] ?? "") !== key) {
      // cambió el plan (o se activó/desactivó): los cálculos guardados ya no corresponden
      this.planKey[a] = key;
      delete this.prep[a];
      delete this.base[a];
    }
    return base && moves ? { ...base, arch: plannedArch(base.arch, moves) } : base;
  }

  /** ¿Se está analizando el plan del Setup de esta arcada? */
  planned(a: Arch): boolean {
    return !!this.usePlan[a] && !!this.d.plan(a);
  }

  private compute(a: Arch): AndrewsResult | null {
    const inp = this.inp(a);
    if (!inp) return null;
    let p = this.prep[a];
    if (!p) p = this.prep[a] = prepareArch(inp.arch);
    const r = analyzeArch(inp.arch, this.edits[a] ?? {}, this.tolerance, p);
    this.base[a] = r;
    return r;
  }

  private result(a: Arch): AndrewsResult | null {
    const r = this.base[a] ?? this.compute(a);
    return r ? withTolerance(r, this.tolerance) : null;
  }

  /** Informe: una entrada por arcada analizada que sigue segmentada. */
  reportAll(): AndrewsReport[] {
    const out: AndrewsReport[] = [];
    for (const a of ARCHES) {
      if (!this.analyzed.has(a)) continue;
      const r = this.compute(a);
      if (!r) continue;
      const rows = andrewsRows(withTolerance(r, this.tolerance)).map((x) => [String(x.fdi), x.distance, x.status, x.extrusion, x.angulation, x.torque]);
      const o = r.occlusal;
      out.push({
        arch: archName(a) + (this.planned(a) ? " (posición planificada en el Setup)" : ""),
        occlusal: o ? `Plano oclusal: inclinación ${fmt(o.inclination)}° respecto de la referencia (sagital ${sg(o.sagittal)}°, frontal ${sg(o.frontal)}°), ${o.count} dientes, desvío máximo ${fmt(o.maxDeviation)} mm.` : "Plano oclusal: datos insuficientes.",
        summary: r.andrews ? `Plano de Andrews ajustado con los puntos FA (desvío medio ${fmt(r.rms, 2)} mm, tolerancia ±${fmt(this.tolerance)} mm). Distancia con signo: + hacia oclusal (sobreerupcionado), − hacia apical.` : "Plano de Andrews: faltan dientes.",
        head: ANDREWS_HEAD,
        rows,
      });
    }
    return out;
  }

  // ---------- escena ----------

  private clearScene(): void {
    for (const a of ARCHES) {
      const g = this.groups[a];
      if (!g) continue;
      g.traverse((o) => {
        const m = o as Mesh;
        m.geometry?.dispose();
        (m.material as MeshBasicMaterial | undefined)?.dispose?.();
      });
      g.removeFromParent();
      delete this.groups[a];
    }
  }

  private planeMesh(pl: Plane, pts: Vec3[], color: number, opacity: number): Mesh {
    const ref: Vec3 = Math.abs(pl.normal[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
    const u = normalize(cross(pl.normal, ref)), w = cross(pl.normal, u);
    let ext = 6;
    const c = pl.point;
    for (const p of pts) ext = Math.max(ext, Math.abs(dot(sub(p, c), u)) + 2, Math.abs(dot(sub(p, c), w)) + 2);
    const q = (a: number, b: number): Vec3 => add(c, add(scale(u, a * ext), scale(w, b * ext)));
    const v = [q(-1, -1), q(1, -1), q(1, 1), q(-1, 1)].flat();
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(Float32Array.from(v), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const m = new Mesh(g, new MeshBasicMaterial({ color, transparent: true, opacity, side: DoubleSide, depthWrite: false }));
    m.renderOrder = 5;
    return m;
  }

  private lines(segs: Vec3[][], color: number): LineSegments {
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(Float32Array.from(segs.flat(2)), 3));
    const l = new LineSegments(g, new LineBasicMaterial({ color, depthTest: false, transparent: true }));
    l.renderOrder = 8;
    return l;
  }

  private refreshScene(): void {
    this.clearScene();
    if (!this.active) return;
    for (const a of ARCHES) {
      const inp = this.inp(a);
      const r = inp ? this.result(a) : null;
      if (!inp || !r || a !== this.arch) continue;
      const g = new Group();
      g.name = "andrews";
      const tips = r.teeth.map((t) => t.fa).filter((p): p is Vec3 => !!p);
      if (this.showOcc && r.occlusal) g.add(this.planeMesh(r.occlusal.plane, tips, 0x7aa7ff, 0.16));
      if (this.showAndrews && r.andrews) {
        g.add(this.planeMesh(r.andrews, tips, 0xfec605, 0.2));
        for (const t of r.teeth) {
          if (!t.fa || !t.status) continue;
          const s = new Mesh(new SphereGeometry(t.fdi === this.selected ? 0.7 : 0.45, 12, 8), new MeshBasicMaterial({ color: STATUS_COLOR[t.status], depthTest: false }));
          s.position.set(...t.fa);
          s.renderOrder = 9;
          g.add(s);
        }
      }
      if (this.showAxes) {
        const segs: Vec3[][] = [];
        const sel: Vec3[][] = [];
        for (const t of r.teeth) {
          const fr = inp.arch.frames.get(t.fdi);
          if (!fr) continue;
          const p = fr.pivot;
          const seg = [add(p, scale(t.axis, 5)), sub(p, scale(t.axis, 3))];
          (t.fdi === this.selected ? sel : segs).push(seg);
        }
        if (segs.length) g.add(this.lines(segs, 0x03205e));
        if (sel.length) g.add(this.lines(sel, 0xfec605));
      }
      if (this.showRoots) {
        const roots = estimateRoots(r.teeth.filter((t) => inp.arch.frames.get(t.fdi)).map((t) => ({ fdi: t.fdi, pivot: inp.arch.frames.get(t.fdi)!.pivot, apical: scale(t.axis, -1), width: inp.widths[t.fdi] ?? 7 })));
        g.add(this.lines(roots.map((x) => [x.start, x.end] as Vec3[]), 0xb0b0b0));
      }
      g.position.copy(this.d.viewer.archOffset(a));
      this.d.viewer.group.add(g);
      this.groups[a] = g;
    }
  }

  // ---------- panel ----------

  render(): void {
    const h = this.d.host;
    const intro = `<h3>Plano de Andrews y ejes dentarios</h3>
      <p class="lead">Planos y ejes estimados a partir de la corona de cada diente.</p>${guideHtml("andrews")}`;
    const avail = ARCHES.filter((a) => this.inp(a));
    if (avail.length === 0) {
      h.innerHTML = `${intro}<p class="note">Necesita la arcada segmentada, con cada diente numerado.</p><div class="row"><button class="btn small primary" id="an-seg">Ir a Segmentar</button></div>`;
      bindGuide(h, "andrews", this.d.rerender);
      h.querySelector("#an-seg")?.addEventListener("click", () => this.d.goSegmentar());
      return;
    }
    if (!avail.includes(this.arch)) this.arch = avail[0];
    const r = this.result(this.arch)!;
    this.analyzed.add(this.arch);
    if (this.selected !== null && !r.teeth.some((t) => t.fdi === this.selected)) this.selected = null;
    const chips = ARCHES.map((a) => `<button class="chip ${a === this.arch ? "sel" : ""}" data-aarch="${a}" ${avail.includes(a) ? "" : "disabled"}>${archName(a)}</button>`).join("");
    const o = r.occlusal;
    const occ = o
      ? `<div class="sub" id="an-occ">Inclinación respecto de la referencia: <b>${fmt(o.inclination)}°</b> (sagital ${sg(o.sagittal)}°, frontal ${sg(o.frontal)}°). Ajustado con ${o.count} dientes; la punta que más se aparta queda a ${fmt(o.maxDeviation)} mm.</div>`
      : `<div class="sub">Faltan dientes para ajustar el plano.</div>`;
    const chk = (id: string, label: string, on: boolean): string => `<label class="chk"><input type="checkbox" id="${id}" ${on ? "checked" : ""}/> ${label}</label>`;
    const opts = r.teeth
      .slice()
      .sort((a, b) => a.fdi - b.fdi)
      .map((t) => `<option value="${t.fdi}" ${t.fdi === this.selected ? "selected" : ""}>${t.fdi} · ${esc(toothName(t.fdi))}</option>`)
      .join("");
    h.innerHTML = `${intro}
      <h3>Arcada</h3><div class="chips" style="grid-template-columns:repeat(2,1fr)">${chips}</div>
      ${this.d.plan(this.arch) ? chk("an-plan", "Analizar la posición planificada en el Setup (con los movimientos cargados)", !!this.usePlan[this.arch]) : ""}
      <h3>1. Plano oclusal</h3>
      ${chk("an-occ-show", "Mostrar el plano oclusal (celeste)", this.showOcc)}${occ}
      <h3>2. Ejes y raíces</h3>
      ${chk("an-axes-show", "Mostrar los ejes", this.showAxes)}${chk("an-roots-show", "Mostrar raíces estimadas (gris; con el CBCT se afinan en la herramienta CBCT)", this.showRoots)}
      <div class="row"><select id="an-tooth" class="grow"><option value="">Elegí un diente para corregir su eje…</option>${opts}</select></div>
      <div id="an-sliders">${this.slidersHtml(r)}</div>
      <h3>3. Plano de Andrews</h3>
      ${chk("an-andrews-show", "Mostrar el plano (amarillo) y los puntos FA", this.showAndrews)}
      <div class="row"><span class="grow sub">Tolerancia (mm)</span><input type="number" id="an-tol" min="0.1" max="2" step="0.1" value="${this.tolerance}" style="width:64px"/></div>
      <div id="an-table">${this.tableHtml(r)}</div>
      ${this.actionsHtml(r)}
      <p class="note">Orientativo: son estimaciones geométricas de la corona. Verde: en el plano · rojo: sobreerupcionado · azul: infraerupcionado. DoryCast no tiene respaldo médico.</p>`;
    this.bind();
    this.refreshScene();
  }

  private slidersHtml(r: AndrewsResult): string {
    const t = r.teeth.find((x) => x.fdi === this.selected);
    if (!t) return `<div class="sub">Con un diente elegido (acá o tocando su fila de la tabla) podés corregir la angulación y el torque del eje.</div>`;
    const inp = this.inp(this.arch);
    const fr = inp?.arch.frames.get(t.fdi);
    const est = fr ? axisAngles(t.axisEstimated, fr) : { angulation: 0, torque: 0 };
    const e = this.edits[this.arch]?.[t.fdi] ?? { angulation: 0, torque: 0 };
    const row = (key: "angulation" | "torque", label: string, plus: string): string => `
      <div class="row"><span class="grow sub">${label} <span id="an-${key}-v">${sg(t[key])}°</span> <span class="sub">(estimada ${sg(est[key])}°)</span></span></div>
      <div class="row"><input type="range" class="grow" data-asl="${key}" min="-25" max="25" step="0.5" value="${e[key]}"/></div>
      <div class="sub">+ = ${plus}</div>`;
    return `<div class="sub"><b>${t.fdi}</b> · ${esc(toothName(t.fdi))}${t.capped ? " · inclinación recortada a 35°" : ""}</div>
      ${row("angulation", "Angulación", "corona a mesial")}${row("torque", "Torque", "corona a vestibular")}
      <div class="row"><button class="btn small" id="an-rst">Restaurar este diente</button><button class="btn small" id="an-rst-all">Restaurar todos</button></div>`;
  }

  private tableHtml(r: AndrewsResult): string {
    if (!r.andrews) return `<div class="sub">Se necesitan al menos 3 dientes para ajustar el plano.</div>`;
    const rows = andrewsRows(r);
    const st = r.teeth;
    const sobre = st.filter((t) => t.status === "sobre").length, infra = st.filter((t) => t.status === "infra").length;
    const body = rows
      .map((x) => {
        const t = st.find((y) => y.fdi === x.fdi)!;
        return `<tr class="an-${t.status ?? "na"} ${t.fdi === this.selected ? "an-sel" : ""}" data-arow="${x.fdi}"><td>${x.fdi}</td><td>${x.distance}</td><td>${esc(x.status)}</td><td>${x.extrusion}</td><td>${x.angulation}</td><td>${x.torque}</td></tr>`;
      })
      .join("");
    const beyond = st.some((t) => t.beyondLimit) ? `<div class="sub">* La corrección necesaria supera 3 mm: se propone el máximo.</div>` : "";
    return `<div class="sub">Desvío medio de los FA al plano: ${fmt(r.rms, 2)} mm · sobreerupcionados: ${sobre} · infraerupcionados: ${infra}.</div>
      <div class="fu-wrap"><table class="fu-tab an-tab"><thead><tr>${ANDREWS_HEAD.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead><tbody>${body}</tbody></table></div>${beyond}
      <div class="sub">Distancia + = FA hacia oclusal respecto del plano. Extrusión sugerida: lo que habría que mover el diente para llevar su FA al plano.</div>`;
  }

  private actionsHtml(r: AndrewsResult): string {
    if (!r.andrews) return "";
    const todo = r.teeth.filter((t) => t.status && t.status !== "ok" && t.suggestedExtrusion !== null);
    if (this.confirm) {
      return `<div class="note">Se cargarán extrusiones en el Setup de la arcada ${archName(this.arch).toLowerCase()} para ${todo.length} diente(s). No se toca ningún diente que ya tenga una extrusión cargada. ¿Seguimos?</div>
        <div class="row"><button class="btn small primary" id="an-go-yes">Sí, pasar al Setup</button><button class="btn small" id="an-go-no">Cancelar</button></div>`;
    }
    return `<div class="row" style="flex-wrap:wrap"><button class="btn small primary" id="an-go" ${todo.length ? "" : "disabled"}>Pasar al Setup (${todo.length})</button>
      <button class="btn small" id="an-csv">Exportar tabla (CSV)</button></div>`;
  }

  // ---------- eventos ----------

  private bind(): void {
    const h = this.d.host;
    const $ = <T extends HTMLElement>(s: string): T | null => h.querySelector<T>(s);
    bindGuide(h, "andrews", this.d.rerender);
    h.querySelectorAll<HTMLButtonElement>("[data-aarch]").forEach((b) =>
      b.addEventListener("click", () => {
        this.arch = b.dataset.aarch as Arch;
        this.selected = null;
        this.confirm = false;
        this.d.rerender();
      }),
    );
    $<HTMLInputElement>("#an-plan")?.addEventListener("change", (e) => {
      this.usePlan[this.arch] = (e.target as HTMLInputElement).checked;
      this.confirm = false;
      this.d.rerender();
    });
    const flag = (id: string, set: (v: boolean) => void): void => {
      $<HTMLInputElement>(id)?.addEventListener("change", (e) => {
        set((e.target as HTMLInputElement).checked);
        this.refreshScene();
      });
    };
    flag("#an-occ-show", (v) => (this.showOcc = v));
    flag("#an-axes-show", (v) => (this.showAxes = v));
    flag("#an-roots-show", (v) => (this.showRoots = v));
    flag("#an-andrews-show", (v) => (this.showAndrews = v));
    $<HTMLSelectElement>("#an-tooth")?.addEventListener("change", (e) => {
      const v = (e.target as HTMLSelectElement).value;
      this.selected = v ? Number(v) : null;
      this.d.rerender();
    });
    $<HTMLInputElement>("#an-tol")?.addEventListener("change", (e) => {
      const v = Number((e.target as HTMLInputElement).value);
      this.tolerance = Number.isFinite(v) ? Math.min(2, Math.max(0.1, v)) : ANDREWS_TOLERANCE;
      this.confirm = false;
      this.d.rerender();
    });
    h.querySelectorAll<HTMLTableRowElement>("[data-arow]").forEach((tr) =>
      tr.addEventListener("click", () => {
        this.selected = Number(tr.dataset.arow);
        this.d.rerender();
      }),
    );
    h.querySelectorAll<HTMLInputElement>("[data-asl]").forEach((sl) =>
      sl.addEventListener("input", () => this.onSlider(sl.dataset.asl as "angulation" | "torque", Number(sl.value))),
    );
    $("#an-rst")?.addEventListener("click", () => {
      if (this.selected !== null && this.edits[this.arch]) delete this.edits[this.arch]![this.selected];
      this.recompute();
      this.d.rerender();
    });
    $("#an-rst-all")?.addEventListener("click", () => {
      delete this.edits[this.arch];
      this.recompute();
      this.d.rerender();
    });
    $("#an-go")?.addEventListener("click", () => {
      this.confirm = true;
      this.d.rerender();
    });
    $("#an-go-no")?.addEventListener("click", () => {
      this.confirm = false;
      this.d.rerender();
    });
    $("#an-go-yes")?.addEventListener("click", () => this.sendToSetup());
    $("#an-csv")?.addEventListener("click", () => void this.exportCsv());
  }

  private recompute(): void {
    delete this.base[this.arch];
    this.confirm = false;
  }

  private onSlider(key: "angulation" | "torque", v: number): void {
    if (this.selected === null) return;
    const all = (this.edits[this.arch] ??= {});
    const e = (all[this.selected] ??= { angulation: 0, torque: 0 });
    e[key] = v;
    if (e.angulation === 0 && e.torque === 0) delete all[this.selected];
    this.recompute();
    const r = this.result(this.arch);
    if (!r) return;
    const t = r.teeth.find((x) => x.fdi === this.selected);
    const lab = this.d.host.querySelector(`#an-${key}-v`);
    if (t && lab) lab.textContent = `${sg(t[key])}°`;
    const tab = this.d.host.querySelector("#an-table");
    if (tab) tab.innerHTML = this.tableHtml(r);
    tab?.querySelectorAll<HTMLTableRowElement>("[data-arow]").forEach((tr) =>
      tr.addEventListener("click", () => {
        this.selected = Number(tr.dataset.arow);
        this.d.rerender();
      }),
    );
    this.refreshScene();
  }

  private sendToSetup(): void {
    const r = this.result(this.arch);
    this.confirm = false;
    if (!r) return;
    const ext = new Map<number, number>();
    for (const t of r.teeth) if (t.status && t.status !== "ok" && t.suggestedExtrusion !== null) ext.set(t.fdi, t.suggestedExtrusion);
    const out = this.d.applyToSetup(this.arch, ext);
    const sk = out.skipped.length ? ` Sin tocar (ya tenían extrusión): ${out.skipped.sort((a, b) => a - b).join(", ")}.` : "";
    this.d.status(out.applied.length ? `Se cargaron extrusiones en el Setup para ${out.applied.length} diente(s).${sk} Revisalas en la herramienta Setup.` : `No se cargó nada en el Setup.${sk}`);
    this.d.rerender();
  }

  private async exportCsv(): Promise<void> {
    const r = this.result(this.arch);
    if (!r) return;
    const rows = andrewsRows(r).map((x) => [x.fdi, x.distance, x.status, x.extrusion, x.angulation, x.torque].join(";"));
    const text = "\ufeff" + [ANDREWS_HEAD.join(";"), ...rows].join("\r\n") + "\r\n";
    const res = await this.d.save(`andrews-${this.arch === "upper" ? "superior" : "inferior"}.csv`, new TextEncoder().encode(text), "Tabla CSV", "csv", "text/csv");
    if (res === "saved") this.d.status("Tabla guardada.");
  }
}

export { STATUS_LABEL };
