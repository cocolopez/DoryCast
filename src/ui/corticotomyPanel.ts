// Sección «Guía de corticotomía» del panel CBCT. La geometría está en src/idb/corticotomy.ts.

import { BufferAttribute, BufferGeometry, Float32BufferAttribute, Group, LineBasicMaterial, LineSegments, Mesh, MeshPhongMaterial } from "three";
import { toBinaryStl } from "../export/stl";
import type { Arch } from "../loaders";
import type { Viewer } from "../viewer";
import type { IdbArch } from "../idb/placement";
import type { ToothRoot } from "../cbct/roots";
import { corticalThickness, summarizeCortex } from "../cbct/cortex";
import type { V3 } from "../cbct/volume";
import { DEFAULT_CORT, adjacentPairs, buildCorticotomyGuide, cutLines, pairName } from "../idb/corticotomy";
import type { CortGuide, CortOptions, CutLine } from "../idb/corticotomy";

export interface CortDeps {
  viewer: Viewer;
  status(msg: string): void;
  rerender(): void;
  archs(): { arch: Arch; data: IdbArch }[];
  /** FDI en el orden de la arcada. */
  orderOf(arch: Arch): readonly number[];
  roots(): ToothRoot[];
  /** Muestreador de HU en coordenadas del modelo (con el registro aplicado) y umbrales; null si no hay CBCT registrado. */
  cortex(): { sample(p: V3): number; bone: number; cortical: number } | null;
  save(name: string, bytes: Uint8Array, description: string, ext: string, mime?: string): Promise<"saved" | "cancelled">;
}

export interface CortState {
  opt: CortOptions;
  arch: Arch;
  /** Pares elegidos, como "44-43". */
  selected: string[];
}

export interface CortReport {
  arch: string;
  opt: string;
  head: string[];
  rows: string[][];
  warnings: string[];
  triangles: number | null;
}

const fmt = (v: number, d = 1): string => v.toFixed(d).replace(".", ",");
const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const archName = (a: Arch): string => (a === "upper" ? "Superior" : "Inferior");
export const CORT_HEAD = ["Espacio", "Largo (mm)", "Prof. (mm)", "A la raíz (mm)", "Cortical media / mín. (mm)"];

export class CorticotomySection {
  private opt: CortOptions = { ...DEFAULT_CORT };
  private arch: Arch = "upper";
  private selected = new Set<string>();
  private made: { arch: Arch; guide: CortGuide; opt: CortOptions } | null = null;
  private busy = false;
  private msg = "";
  private show = true;
  private active = false;
  private readonly anchor = new Group();

  constructor(private d: CortDeps) {
    d.viewer.group.add(this.anchor);
    d.viewer.beforeRender.push(() => {
      this.anchor.position.copy(d.viewer.archOffset(this.arch));
    });
    this.anchor.visible = false;
  }

  setActive(on: boolean): void {
    this.active = on;
    this.refreshScene();
  }

  reset(): void {
    this.made = null;
    this.msg = "";
    this.refreshScene();
  }

  exportState(): CortState | undefined {
    const same = JSON.stringify(this.opt) === JSON.stringify(DEFAULT_CORT);
    if (same && this.selected.size === 0) return undefined;
    return { opt: { ...this.opt }, arch: this.arch, selected: [...this.selected] };
  }

  importState(s: CortState | undefined): void {
    this.made = null;
    this.msg = "";
    this.opt = { ...DEFAULT_CORT, ...(s?.opt ?? {}) };
    if (s?.arch === "upper" || s?.arch === "lower") this.arch = s.arch;
    this.selected = new Set(s?.selected ?? []);
  }

  // ---------- cálculo ----------

  private current(): { data: IdbArch; pairs: { a: number; b: number }[] } | null {
    const archs = this.d.archs();
    if (archs.length === 0) return null;
    if (!archs.some((x) => x.arch === this.arch)) this.arch = archs[0].arch;
    const data = archs.find((x) => x.arch === this.arch)!.data;
    return { data, pairs: adjacentPairs(this.d.orderOf(this.arch), data.frames.keys()) };
  }

  private lines(): CutLine[] {
    const c = this.current();
    if (!c) return [];
    const sel = c.pairs.filter((p) => this.selected.has(pairName(p)));
    const lines = cutLines(c.data, sel, this.d.roots(), this.opt);
    const cx = this.d.cortex();
    if (cx) {
      for (const l of lines) {
        const rs = [];
        for (let k = 0; k <= 4; k++) {
          const start: V3 = [l.top[0] - l.v[0] * (k * this.opt.cutLength) / 4, l.top[1] - l.v[1] * (k * this.opt.cutLength) / 4, l.top[2] - l.v[2] * (k * this.opt.cutLength) / 4];
          const dir: V3 = [-l.b[0], -l.b[1], -l.b[2]];
          rs.push(corticalThickness(cx.sample, [start[0] + l.b[0] * 2, start[1] + l.b[1] * 2, start[2] + l.b[2] * 2], dir, cx, 8));
        }
        l.cortex = summarizeCortex(rs);
      }
    }
    return lines;
  }

  /** Datos para el informe (guía generada en esta sesión). */
  reportData(): CortReport[] {
    if (!this.made) {
      // Sin guía generada en esta sesión (por ejemplo, caso recién abierto): se informan las líneas elegidas.
      const lines = this.lines();
      if (lines.length === 0) return [];
      return [{
        arch: archName(this.arch),
        opt: `largo ${fmt(this.opt.cutLength)} mm, profundidad ${fmt(this.opt.depth)} mm, ranura ${fmt(this.opt.slot)} mm (líneas planificadas, guía sin generar)`,
        head: CORT_HEAD,
        rows: lines.map((l) => this.rowOf(l, this.opt)),
        warnings: lines.flatMap((l) => l.warnings),
        triangles: null,
      }];
    }
    const { guide, opt, arch } = this.made;
    return [{
      arch: archName(arch),
      opt: `largo ${fmt(opt.cutLength)} mm, profundidad ${fmt(opt.depth)} mm, ranura ${fmt(opt.slot)} mm, mucosa ${fmt(opt.flange)} mm bajo el margen`,
      head: CORT_HEAD,
      rows: guide.lines.map((l) => this.rowOf(l, opt)),
      warnings: guide.warnings,
      triangles: guide.result.stats.triangles,
    }];
  }

  private rowOf(l: CutLine, o: CortOptions): string[] {
    return [
      pairName(l.pair),
      fmt(o.cutLength),
      fmt(o.depth),
      l.rootDistance === null ? "—" : fmt(l.rootDistance),
      l.cortex ? `${fmt(l.cortex.mean)} / ${fmt(l.cortex.min)}` : "—",
    ];
  }

  // ---------- escena ----------

  private clearScene(): void {
    for (const c of [...this.anchor.children]) {
      this.anchor.remove(c);
      const m = c as Mesh | LineSegments;
      m.geometry.dispose();
      (m.material as MeshPhongMaterial | LineBasicMaterial).dispose();
    }
  }

  private refreshScene(): void {
    this.clearScene();
    this.anchor.visible = this.active && this.show;
    if (!this.active) return;
    if (this.made && this.made.arch === this.arch) {
      const g = new BufferGeometry();
      g.setAttribute("position", new Float32BufferAttribute(this.made.guide.result.positions, 3));
      g.setIndex(this.made.guide.result.index);
      g.computeVertexNormals();
      const mesh = new Mesh(g, new MeshPhongMaterial({ color: "#8fd3ff", transparent: true, opacity: 0.5, depthWrite: false }));
      mesh.renderOrder = 2;
      this.anchor.add(mesh);
    }
    const lines = this.d.archs().length ? this.lines() : [];
    if (lines.length) {
      const pos: number[] = [];
      for (const l of lines) {
        pos.push(...l.top, ...l.bottom);
        // trazo corto hacia adentro en el extremo de arriba: indica la profundidad
        pos.push(...l.top, l.top[0] - l.b[0] * this.opt.depth, l.top[1] - l.b[1] * this.opt.depth, l.top[2] - l.b[2] * this.opt.depth);
      }
      const g = new BufferGeometry();
      g.setAttribute("position", new BufferAttribute(Float32Array.from(pos), 3));
      const ls = new LineSegments(g, new LineBasicMaterial({ color: 0xe5484d, depthTest: false, transparent: true }));
      ls.renderOrder = 9;
      this.anchor.add(ls);
    }
  }

  // ---------- panel ----------

  html(): string {
    const header = `<h3>Guía de corticotomía</h3>
      <p class="sub">Marcá los espacios entre dientes donde irá el corte vertical: se arma una guía con una ranura en cada uno.</p>`;
    const c = this.current();
    if (!c) return `${header}<p class="sub">Para armar la guía hay que segmentar la arcada (herramienta «Segmentar»).</p>`;
    const archs = this.d.archs();
    const o = this.opt;
    const archSel = archs.length > 1 ? `<div class="chips" style="grid-template-columns:repeat(${archs.length},1fr)">${archs.map((a) => `<button class="chip ${a.arch === this.arch ? "sel" : ""}" data-ca="${a.arch}">${archName(a.arch)}</button>`).join("")}</div>` : "";
    const chips = c.pairs.map((p) => `<button class="chip ${this.selected.has(pairName(p)) ? "sel" : ""}" data-cp="${pairName(p)}">${pairName(p)}</button>`).join("");
    const num = (id: string, label: string, v: number, step: number, min: number, max: number): string =>
      `<div class="row"><span class="grow sub">${label}</span><input type="number" id="${id}" step="${step}" min="${min}" max="${max}" value="${v}" style="width:70px"/></div>`;
    const lines = this.lines();
    const cx = this.d.cortex();
    const table = lines.length
      ? `<div class="fu-wrap"><table class="fu-tab"><thead><tr>${CORT_HEAD.map((t) => `<th>${esc(t)}</th>`).join("")}</tr></thead><tbody>${lines
          .map((l) => `<tr class="${l.warnings.length ? "q-dudosa" : ""}">${this.rowOf(l, o).map((x) => `<td>${esc(x)}</td>`).join("")}</tr>`)
          .join("")}</tbody></table></div>
        ${lines.flatMap((l) => l.warnings).map((w) => `<div class="sub" style="color:#b45309">${esc(w)}</div>`).join("")}
        <div class="sub">${cx ? "Cortical medida en el CBCT con el registro actual (a lo largo de la línea, hacia adentro): sólo vale si el CBCT está bien registrado con los modelos." : "Sin CBCT cargado no se mide la cortical."}</div>`
      : "";
    return `${header}${archSel}
      <div class="sub" style="margin-top:6px">Espacios entre dientes</div>
      <div class="chips" id="co-pairs">${chips}</div>
      ${num("co-len", "Largo del corte hacia apical (mm)", o.cutLength, 0.5, 3, 20)}
      ${num("co-dep", "Profundidad del corte (mm)", o.depth, 0.5, 1, 8)}
      ${num("co-slot", "Ancho de la ranura (mm)", o.slot, 0.1, 0.6, 3)}
      ${num("co-fl", "Mucosa que cubre la guía (mm)", o.flange, 0.5, 2, 12)}
      ${table}
      <div class="row" style="flex-wrap:wrap;margin-top:6px">
        <button class="btn small primary" id="co-go" ${this.busy || this.selected.size === 0 ? "disabled" : ""}>Generar guía</button>
        <button class="btn small" id="co-stl" ${this.made ? "" : "disabled"}>Exportar guía (STL)</button>
        <label class="chk"><input type="checkbox" id="co-show" ${this.show ? "checked" : ""}/> Ver guía y líneas en 3D</label></div>
      <div class="sub" id="co-out">${esc(this.msg)}</div>
      <p class="note">Orientativo: las raíces son estimadas y el corte lo decide y lo hace el profesional sobre el paciente. DoryCast no tiene respaldo médico.</p>`;
  }

  bind(root: ParentNode): void {
    const q = <T extends HTMLElement>(s: string): T | null => root.querySelector<T>(s);
    root.querySelectorAll<HTMLButtonElement>("[data-ca]").forEach((b) =>
      b.addEventListener("click", () => {
        this.arch = b.dataset.ca as Arch;
        this.selected.clear();
        this.refreshScene();
        this.d.rerender();
      }),
    );
    root.querySelectorAll<HTMLButtonElement>("[data-cp]").forEach((b) =>
      b.addEventListener("click", () => {
        const k = b.dataset.cp!;
        if (this.selected.has(k)) this.selected.delete(k);
        else this.selected.add(k);
        this.refreshScene();
        this.d.rerender();
      }),
    );
    const num = (id: string, set: (v: number) => void, lo: number, hi: number): void =>
      q<HTMLInputElement>(id)?.addEventListener("change", (e) => {
        const v = Number((e.target as HTMLInputElement).value.replace(",", "."));
        if (Number.isFinite(v)) set(Math.min(hi, Math.max(lo, v)));
        this.refreshScene();
        this.d.rerender();
      });
    num("#co-len", (v) => (this.opt.cutLength = v), 3, 20);
    num("#co-dep", (v) => (this.opt.depth = v), 1, 8);
    num("#co-slot", (v) => (this.opt.slot = v), 0.6, 3);
    num("#co-fl", (v) => (this.opt.flange = v), 2, 12);
    q<HTMLInputElement>("#co-show")?.addEventListener("change", (e) => {
      this.show = (e.target as HTMLInputElement).checked;
      this.anchor.visible = this.active && this.show;
    });
    q("#co-go")?.addEventListener("click", () => void this.generate());
    q("#co-stl")?.addEventListener("click", () => void this.exportStl());
  }

  // ---------- generación ----------

  private out(msg: string): void {
    this.msg = msg;
    const el = document.querySelector<HTMLElement>("#co-out");
    if (el) el.textContent = msg;
    this.d.status(msg);
  }

  private async generate(): Promise<void> {
    if (this.busy) return;
    const c = this.current();
    if (!c) return this.out("Para armar la guía hay que segmentar la arcada (herramienta «Segmentar»).");
    const lines = this.lines();
    if (lines.length === 0) return;
    this.busy = true;
    this.out("Armando la guía…");
    const opt = { ...this.opt };
    try {
      const g = await buildCorticotomyGuide(c.data, lines, opt, (f, m) => this.out(`${m} ${Math.round(f * 100)} %`));
      if (g) {
        this.made = { arch: this.arch, guide: g, opt };
        this.out(`Guía generada: ${lines.length} ranura${lines.length === 1 ? "" : "s"}, ${g.result.stats.triangles.toLocaleString("es-AR")} triángulos.${g.warnings.length ? " Hay avisos: mirá la tabla." : ""}`);
      } else this.out("No se pudo generar la guía: no hay dientes segmentados en esa zona.");
    } catch (e) {
      this.out(`Error al generar la guía: ${(e as Error).message}`);
    } finally {
      this.busy = false;
      this.refreshScene();
      this.d.rerender();
    }
  }

  private async exportStl(): Promise<void> {
    if (!this.made) return;
    const r = this.made.guide.result;
    const bytes = toBinaryStl([{ positions: r.positions, index: r.index }], "DoryCast guia corticotomia");
    const res = await this.d.save(`guia_corticotomia_${this.made.arch === "upper" ? "superior" : "inferior"}.stl`, bytes, "Modelo STL", ".stl", "model/stl");
    this.out(res === "cancelled" ? "Guardado cancelado." : "Guía guardada (coordenadas de los modelos).");
  }
}
