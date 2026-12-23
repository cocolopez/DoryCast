// Sección «Guía quirúrgica para microtornillos» del panel CBCT. La geometría está en src/idb/screwGuide.ts.

import { BufferGeometry, Float32BufferAttribute, Group, Mesh, MeshPhongMaterial, Vector3 } from "three";
import { toBinaryStl } from "../export/stl";
import type { Arch } from "../loaders";
import type { Viewer } from "../viewer";
import type { IdbArch } from "../idb/placement";
import { DEFAULT_GUIDE, boreOf, buildScrewGuide, groupScrews } from "../idb/screwGuide";
import type { GuidePiece, GuideScrew, Retention, ScrewGuideOptions } from "../idb/screwGuide";

export interface GuideScrewInput extends GuideScrew {
  id: number;
}

export interface ScrewGuideDeps {
  viewer: Viewer;
  status(msg: string): void;
  rerender(): void;
  /** Tornillos del caso con entrada y dirección ya en coordenadas del modelo. */
  screws(): GuideScrewInput[];
  /** Arcadas segmentadas (con marcos de dientes) listas para armar la guía; vacío si no hay segmentación. */
  archs(): { arch: Arch; data: IdbArch }[];
  save(name: string, bytes: Uint8Array, description: string, ext: string, mime?: string): Promise<"saved" | "cancelled">;
}

export interface ScrewGuideState {
  opt: ScrewGuideOptions;
  selected: number[];
}

export interface ScrewGuideReport {
  name: string;
  arch: string;
  bore: number;
  /** Profundidad de inserción con la guía puesta (mm, texto). */
  depth: string;
  tube: string;
  retention: string;
  teeth: number[];
  triangles: number;
  warnings: string[];
}

const fmt = (v: number, d = 1): string => v.toFixed(d).replace(".", ",");
const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const RET: Record<Retention, string> = { vestibular: "Dientes vecinos (vestibular + oclusal)", completa: "Dientes vecinos (todas las caras)", palatino: "Apoyo palatino" };

interface Made {
  id: number;
  name: string;
  arch: Arch;
  piece: GuidePiece;
  opt: ScrewGuideOptions;
}

export class ScrewGuideSection {
  private opt: ScrewGuideOptions = { ...DEFAULT_GUIDE };
  private selected = new Set<number>();
  private made: Made[] = [];
  private busy = false;
  private msg = "";
  private show = true;
  private active = false;
  private readonly anchor = new Group();

  constructor(private d: ScrewGuideDeps) {
    d.viewer.group.add(this.anchor);
    d.viewer.beforeRender.push(() => {
      const a = (["upper", "lower"] as Arch[]).find((x) => d.viewer.has(x));
      if (a) this.anchor.position.copy(d.viewer.archOffset(a));
    });
    this.anchor.visible = false;
  }

  setActive(on: boolean): void {
    this.active = on;
    this.anchor.visible = on && this.show;
  }

  reset(): void {
    this.clearMeshes();
    this.made = [];
    this.msg = "";
  }

  exportState(): ScrewGuideState | undefined {
    const same = JSON.stringify(this.opt) === JSON.stringify(DEFAULT_GUIDE);
    if (same && this.selected.size === 0) return undefined;
    return { opt: { ...this.opt }, selected: [...this.selected] };
  }

  importState(s: ScrewGuideState | undefined): void {
    this.reset();
    this.opt = { ...DEFAULT_GUIDE, ...(s?.opt ?? {}) };
    this.selected = new Set(s?.selected ?? []);
  }

  /** Datos para el informe (guías generadas en esta sesión). */
  reportData(): ScrewGuideReport[] {
    return this.made.map((m) => ({
      name: m.name,
      arch: m.arch === "upper" ? "Superior" : "Inferior",
      bore: m.piece.bore,
      depth: m.piece.depths.map((d) => fmt(Math.max(0, d))).join(" / "),
      tube: `${fmt(m.opt.tubeLength)} mm, pared ${fmt(m.opt.wall)} mm`,
      retention: RET[m.opt.retention],
      teeth: m.piece.teeth,
      triangles: m.piece.result.stats.triangles,
      warnings: m.piece.warnings,
    }));
  }

  // ---------- panel ----------

  html(): string {
    const screws = this.d.screws();
    const o = this.opt;
    const header = `<h3>Guía quirúrgica para microtornillos</h3>
      <p class="sub">Armá una guía impresa con un tubo en la posición de cada microtornillo planificado.</p>`;
    if (screws.length === 0) return `${header}<p class="sub">Primero colocá al menos un microtornillo.</p>`;
    const list = screws
      .map((s) => `<label class="chk"><input type="checkbox" data-gs="${s.id}" ${this.selected.has(s.id) ? "checked" : ""}/> ${esc(s.name)} · ${fmt(s.diameter)} × ${fmt(s.length, 0)} mm</label>`)
      .join("");
    const num = (id: string, label: string, v: number | null, step: number, min: number, max: number, ph = ""): string =>
      `<div class="row"><span class="grow sub">${label}</span><input type="number" id="${id}" step="${step}" min="${min}" max="${max}" value="${v ?? ""}" placeholder="${ph}" style="width:70px"/></div>`;
    const stats = this.made.length
      ? `<div class="sub">${this.made
          .map((m) => `<b>${esc(m.name)}</b> (${m.arch === "upper" ? "sup." : "inf."}): tubo Ø${m.piece.bores.map((b) => fmt(b)).join(" / ")} mm · entra ${m.piece.depths.map((d) => fmt(Math.max(0, d))).join(" / ")} mm · dientes ${m.piece.teeth.join(", ")} · ${m.piece.result.stats.triangles.toLocaleString("es-AR")} triángulos · ${m.piece.result.stats.openEdges} aristas abiertas${m.piece.warnings.map((w) => `<br><span style="color:#b45309">${esc(w)}</span>`).join("")}`)
          .join("<br>")}</div>`
      : "";
    return `${header}
      <div style="display:flex;flex-direction:column;gap:2px;margin:6px 0">${list}</div>
      ${num("gs-bore", "Diámetro interno del tubo (mm)", o.bore, 0.1, 1, 4, "auto")}
      ${num("gs-wall", "Pared del tubo (mm)", o.wall, 0.1, 0.5, 3)}
      ${num("gs-len", "Largo del tubo (mm)", o.tubeLength, 0.5, 3, 15)}
      ${num("gs-th", "Espesor de la placa (mm)", o.thickness, 0.1, 0.6, 3)}
      <div class="sub" style="margin-top:6px">Retención</div><div class="row"><select id="gs-ret" style="width:100%;max-width:100%">${(Object.keys(RET) as Retention[]).map((k) => `<option value="${k}" ${k === o.retention ? "selected" : ""}>${RET[k]}</option>`).join("")}</select></div>
      <p class="sub">Diámetro interno «auto» = diámetro del tornillo + 0,2 mm.</p>
      <label class="chk"><input type="checkbox" id="gs-stop" ${o.stop ? "checked" : ""}/> Tope de profundidad (collar en el extremo del tubo)</label>
      <div class="row" style="flex-wrap:wrap;margin-top:6px">
        <button class="btn small primary" id="gs-go" ${this.busy || this.selected.size === 0 ? "disabled" : ""}>Generar guía</button>
        <button class="btn small" id="gs-stl" ${this.made.length ? "" : "disabled"}>Exportar guía (STL)</button>
        <label class="chk"><input type="checkbox" id="gs-show" ${this.show ? "checked" : ""}/> Ver guía en 3D</label></div>
      <div class="sub" id="gs-out">${esc(this.msg)}</div>${stats}
      <p class="note">Guía orientativa: verificá el calce y la dirección antes de usarla. Depende del registro del CBCT con los modelos y no controla choques con raíces. DoryCast no tiene respaldo médico.</p>`;
  }

  bind(root: ParentNode): void {
    const q = <T extends HTMLElement>(s: string): T | null => root.querySelector<T>(s);
    root.querySelectorAll<HTMLInputElement>("[data-gs]").forEach((c) =>
      c.addEventListener("change", () => {
        const id = Number(c.dataset.gs);
        if (c.checked) this.selected.add(id);
        else this.selected.delete(id);
        const go = q<HTMLButtonElement>("#gs-go");
        if (go) go.disabled = this.busy || this.selected.size === 0;
      }),
    );
    const num = (id: string, set: (v: number | null) => void): void =>
      q<HTMLInputElement>(id)?.addEventListener("change", (e) => {
        const raw = (e.target as HTMLInputElement).value.replace(",", ".").trim();
        const v = Number(raw);
        set(raw === "" || !Number.isFinite(v) ? null : v);
      });
    num("#gs-bore", (v) => (this.opt.bore = v !== null && v >= 1 && v <= 4 ? v : null));
    num("#gs-wall", (v) => (this.opt.wall = Math.min(3, Math.max(0.5, v ?? DEFAULT_GUIDE.wall))));
    num("#gs-len", (v) => (this.opt.tubeLength = Math.min(15, Math.max(3, v ?? DEFAULT_GUIDE.tubeLength))));
    num("#gs-th", (v) => (this.opt.thickness = Math.min(3, Math.max(0.6, v ?? DEFAULT_GUIDE.thickness))));
    q<HTMLSelectElement>("#gs-ret")?.addEventListener("change", (e) => (this.opt.retention = (e.target as HTMLSelectElement).value as Retention));
    q<HTMLInputElement>("#gs-stop")?.addEventListener("change", (e) => (this.opt.stop = (e.target as HTMLInputElement).checked));
    q<HTMLInputElement>("#gs-show")?.addEventListener("change", (e) => {
      this.show = (e.target as HTMLInputElement).checked;
      this.anchor.visible = this.active && this.show;
    });
    q("#gs-go")?.addEventListener("click", () => void this.generate());
    q("#gs-stl")?.addEventListener("click", () => void this.exportStl());
  }

  // ---------- generación ----------

  private out(msg: string): void {
    this.msg = msg;
    const el = document.querySelector<HTMLElement>("#gs-out");
    if (el) el.textContent = msg;
    this.d.status(msg);
  }

  /** Arcada más cercana a un punto del modelo. */
  private archFor(p: [number, number, number], archs: { arch: Arch; data: IdbArch }[]): { arch: Arch; data: IdbArch } | null {
    let best: { arch: Arch; data: IdbArch } | null = null;
    let bd = Infinity;
    const t = { point: new Vector3(), distance: 0, faceIndex: 0 };
    for (const a of archs) {
      const h = a.data.bvh.closestPointToPoint(new Vector3(...p), t as never);
      if (h && h.distance < bd) {
        bd = h.distance;
        best = a;
      }
    }
    return best;
  }

  private async generate(): Promise<void> {
    if (this.busy) return;
    const archs = this.d.archs();
    if (archs.length === 0) return this.out("Para armar la guía hay que segmentar la arcada (herramienta «Segmentar»).");
    const screws = this.d.screws().filter((s) => this.selected.has(s.id));
    if (screws.length === 0) return;
    this.busy = true;
    this.out("Armando la guía…");
    const opt = { ...this.opt };
    const made: Made[] = [];
    const fails: string[] = [];
    try {
      // cada tornillo va con la arcada más cercana; los de una misma arcada que están cerca comparten una sola pieza
      const byArch = new Map<Arch, { arch: { arch: Arch; data: IdbArch }; list: GuideScrewInput[] }>();
      for (const sc of screws) {
        const a = this.archFor(sc.entry, archs);
        if (!a) { fails.push(sc.name); continue; }
        if (!byArch.has(a.arch)) byArch.set(a.arch, { arch: a, list: [] });
        byArch.get(a.arch)!.list.push(sc);
      }
      const groups = [...byArch.values()].flatMap((g) => groupScrews(g.list).map((list) => ({ arch: g.arch, list })));
      for (let i = 0; i < groups.length; i++) {
        const gr = groups[i];
        const label = gr.list.map((x) => x.name).join(" + ");
        const piece = await buildScrewGuide(gr.arch.data, gr.list, opt, (f, m) => this.out(`${label}: ${m} ${Math.round(f * 100)} % (${i + 1} de ${groups.length})`));
        if (piece) made.push({ id: gr.list[0].id, name: label, arch: gr.arch.arch, piece, opt });
        else fails.push(label);
      }
      this.made = made;
      this.showMeshes();
      this.out(made.length ? `Guía generada (${made.length} pieza${made.length === 1 ? "" : "s"}${screws.length > made.length ? "; los tornillos cercanos comparten una sola pieza" : ""}).${fails.length ? ` No se pudo para: ${fails.join(", ")}.` : ""}` : "No se pudo generar la guía: no hay dientes segmentados cerca de la entrada.");
    } catch (e) {
      this.out(`Error al generar la guía: ${(e as Error).message}`);
    } finally {
      this.busy = false;
      this.d.rerender();
    }
  }

  private clearMeshes(): void {
    for (const c of [...this.anchor.children]) {
      this.anchor.remove(c);
      const m = c as Mesh;
      m.geometry.dispose();
      (m.material as MeshPhongMaterial).dispose();
    }
  }

  private showMeshes(): void {
    this.clearMeshes();
    for (const m of this.made) {
      const g = new BufferGeometry();
      g.setAttribute("position", new Float32BufferAttribute(m.piece.result.positions, 3));
      g.setIndex(m.piece.result.index);
      g.computeVertexNormals();
      const mesh = new Mesh(g, new MeshPhongMaterial({ color: "#8fd3ff", transparent: true, opacity: 0.55, depthWrite: false }));
      mesh.renderOrder = 2;
      this.anchor.add(mesh);
    }
    this.anchor.visible = this.active && this.show;
  }

  private async exportStl(): Promise<void> {
    if (!this.made.length) return;
    const bytes = toBinaryStl(this.made.map((m) => ({ positions: m.piece.result.positions, index: m.piece.result.index })), "DoryCast guia microtornillos");
    const res = await this.d.save("guia_microtornillos.stl", bytes, "Modelo STL", ".stl", "model/stl");
    this.out(res === "cancelled" ? "Guardado cancelado." : `${this.made.length} pieza(s) guardada(s) (coordenadas de los modelos; una pieza por tornillo).`);
  }
}

export { boreOf };
