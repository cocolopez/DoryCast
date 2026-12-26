// Pestaña «Alineadores» del Setup: cáscara termoformada/impresa por etapa, recortada siguiendo la encía.
// La geometría está en src/export/aligner.ts; acá solo el panel, la línea de recorte en 3D y la exportación ZIP.

import { BufferGeometry, DoubleSide, Float32BufferAttribute, Mesh, MeshStandardMaterial, Points, PointsMaterial } from "three";
import type { Arch } from "../loaders";
import type { SetupSession } from "../setup/session";
import { DEFAULT_ALIGNER, marginPoints, type AlignerOptions, type TrimStyle } from "../export/aligner";
import { alignerSolids, buildAlignerStage } from "../export/alignerSession";
import { mapPool, suggestedConcurrency } from "../export/alignerService";
import * as chrome from "./chrome";
import { toBinaryStl } from "../export/stl";
import { makeZip, type ZipEntry } from "../export/zip";
import { loadPref, savePref } from "./prefs";
import { stagesFor } from "./exportTab";
import { toothName } from "./tools";

export interface AlignerDeps {
  sessions: Partial<Record<Arch, SetupSession>>;
  status(msg: string): void;
  save(name: string, bytes: Uint8Array, description: string, ext: string, mime?: string): Promise<"saved" | "cancelled">;
}

type Mode = "actual" | "extremos" | "todas";
export interface AlignerSave {
  options: Partial<Record<Arch, AlignerOptions>>;
  stages: Mode;
  attachments: boolean;
  pontics: boolean;
  /** Última exportación (para el informe). */
  last?: { arch: Arch; stages: number; files: number }[];
}

const ARCH_NAME: Record<Arch, string> = { upper: "Superior", lower: "Inferior" };
const ARCH_FILE: Record<Arch, string> = { upper: "superior", lower: "inferior" };
const fmt = (v: number, d = 2): string => v.toFixed(d).replace(".", ",");
const pad = (n: number): string => String(n).padStart(2, "0");
const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 20));

export const TOOTH_MIN = -2;
export const TOOTH_MAX = 3;

/** Opciones válidas (acota lo que venga de un archivo o de las preferencias). */
export function cleanOptions(o: Partial<AlignerOptions> | undefined): AlignerOptions {
  const num = (v: unknown, lo: number, hi: number, d: number): number => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
  const t: Record<number, number> = {};
  for (const [k, v] of Object.entries(o?.toothOffset ?? {})) if (Number.isFinite(Number(k)) && typeof v === "number" && Number.isFinite(v)) t[Number(k)] = Math.min(TOOTH_MAX, Math.max(TOOTH_MIN, v));
  return {
    thickness: num(o?.thickness, 0.3, 1.5, DEFAULT_ALIGNER.thickness),
    clearance: num(o?.clearance, 0, 0.3, DEFAULT_ALIGNER.clearance),
    voxel: DEFAULT_ALIGNER.voxel,
    simplify: DEFAULT_ALIGNER.simplify,
    offset: num(o?.offset, -2, 3, DEFAULT_ALIGNER.offset),
    style: o?.style === "recto" ? "recto" : "festoneado",
    toothOffset: t,
  };
}

export class AlignerTab {
  private opts: Partial<Record<Arch, AlignerOptions>> = {};
  private mode: Mode = loadPref<Mode>("alineadorEtapas", "extremos");
  private attachments = true;
  private pontics = true;
  private showLine = false;
  private last: NonNullable<AlignerSave["last"]> = [];
  private preview: { arch: Arch; mesh: Mesh }[] = [];
  private line: { arch: Arch; pts: Points }[] = [];
  private busy: { cancelled?: boolean } | null = null;

  constructor(private d: AlignerDeps) {}

  options(arch: Arch): AlignerOptions {
    return (this.opts[arch] ??= cleanOptions({ ...loadPref<Partial<AlignerOptions>>("alineador", {}), toothOffset: {} }));
  }

  exportState(): AlignerSave | undefined {
    if (!Object.keys(this.opts).length && !this.last.length) return undefined;
    const options: AlignerSave["options"] = {};
    for (const a of ["upper", "lower"] as Arch[]) if (this.opts[a]) options[a] = { ...this.opts[a]!, toothOffset: { ...this.opts[a]!.toothOffset } };
    return { options, stages: this.mode, attachments: this.attachments, pontics: this.pontics, last: this.last.map((l) => ({ ...l })) };
  }

  importState(s: AlignerSave | undefined): void {
    this.clearScene();
    this.opts = {};
    this.last = [];
    if (!s) return;
    for (const a of ["upper", "lower"] as Arch[]) if (s.options?.[a]) this.opts[a] = cleanOptions(s.options[a]);
    if (s.stages === "actual" || s.stages === "extremos" || s.stages === "todas") this.mode = s.stages;
    this.attachments = s.attachments !== false;
    this.pontics = s.pontics !== false;
    this.last = Array.isArray(s.last) ? s.last.filter((l) => l && (l.arch === "upper" || l.arch === "lower")).map((l) => ({ ...l })) : [];
  }

  /** Para el informe PDF: parámetros de cada arcada que se configuró o exportó. */
  report(): { arch: string; opt: string; rows: string[][] }[] {
    const out: { arch: string; opt: string; rows: string[][] }[] = [];
    for (const a of ["upper", "lower"] as Arch[]) {
      const o = this.opts[a];
      const l = this.last.find((x) => x.arch === a);
      if (!o || !l) continue;
      const own = Object.entries(o.toothOffset).filter(([, v]) => Math.abs(v) > 1e-6);
      out.push({
        arch: ARCH_NAME[a],
        opt: `espesor ${fmt(o.thickness)} mm, holgura ${fmt(o.clearance)} mm, borde ${o.style}, recorte ${fmt(o.offset)} mm sobre la encía; ${l.stages} etapa${l.stages === 1 ? "" : "s"} exportada${l.stages === 1 ? "" : "s"}`,
        rows: own.map(([f, v]) => [String(f), fmt(v)]),
      });
    }
    return out;
  }

  reset(): void {
    this.clearScene();
    this.opts = {};
    this.last = [];
  }

  // ---------- 3D ----------

  clearScene(): void {
    for (const p of this.preview) {
      p.mesh.removeFromParent();
      p.mesh.geometry.dispose();
      (p.mesh.material as MeshStandardMaterial).dispose();
    }
    for (const l of this.line) {
      l.pts.removeFromParent();
      l.pts.geometry.dispose();
      (l.pts.material as PointsMaterial).dispose();
    }
    this.preview = [];
    this.line = [];
  }

  private drawLine(arch: Arch): void {
    this.line = this.line.filter((l) => {
      if (l.arch !== arch) return true;
      l.pts.removeFromParent();
      l.pts.geometry.dispose();
      return false;
    });
    const s = this.d.sessions[arch];
    if (!s || !this.showLine) return;
    const o = this.options(arch);
    const v = s.occlusal;
    const solids = alignerSolids(s, s.stage, { attachments: false, pontics: false });
    const m = marginPoints(solids, v);
    const pos: number[] = [];
    for (const [fdi, mg] of m) {
      const off = o.offset + (o.toothOffset[fdi] ?? 0);
      let mean = 0;
      for (const h of mg.h) mean += h / Math.max(1, mg.h.length);
      for (let i = 0; i < mg.h.length; i++) {
        const x = mg.pts[i * 3], y = mg.pts[i * 3 + 1], z = mg.pts[i * 3 + 2];
        const target = (o.style === "recto" ? mean : mg.h[i]) + off;
        const dz = target - (x * v[0] + y * v[1] + z * v[2]);
        pos.push(x + v[0] * dz, y + v[1] * dz, z + v[2] * dz);
      }
    }
    const g = new BufferGeometry();
    g.setAttribute("position", new Float32BufferAttribute(pos, 3));
    const pts = new Points(g, new PointsMaterial({ color: 0xe53935, size: 3, sizeAttenuation: false, depthTest: false }));
    pts.renderOrder = 20;
    s.group.add(pts);
    this.line.push({ arch, pts });
  }

  private async makePreview(arch: Arch, out: HTMLElement): Promise<void> {
    const s = this.d.sessions[arch]!;
    const sig = { cancelled: false };
    this.busy = sig;
    out.textContent = "Armando la vista previa…";
    await tick();
    const res = await buildAlignerStage(s, s.stage, this.options(arch), { attachments: this.attachments, pontics: this.pontics }, (f, m) => (out.textContent = `${m} ${Math.round(f * 100)} %`), sig);
    this.busy = null;
    if (!res) {
      out.textContent = sig.cancelled ? "Cancelado." : "No hay dientes para armar el alineador.";
      return;
    }
    this.preview = this.preview.filter((p) => {
      if (p.arch !== arch) return true;
      p.mesh.removeFromParent();
      p.mesh.geometry.dispose();
      return false;
    });
    const g = new BufferGeometry();
    g.setAttribute("position", new Float32BufferAttribute(res.positions, 3));
    g.setIndex(res.index);
    g.computeVertexNormals();
    const mesh = new Mesh(g, new MeshStandardMaterial({ color: 0x4fc3f7, transparent: true, opacity: 0.55, side: DoubleSide, roughness: 0.4 }));
    s.group.add(mesh);
    this.preview.push({ arch, mesh });
    out.innerHTML = [`Vista previa de la etapa ${s.stage}: ${res.stats.triangles.toLocaleString("es-AR")} triángulos, borde a ${fmt(res.minHeight, 1)} mm de altura mínima.`, ...res.warnings].join("<br>");
  }

  // ---------- panel ----------

  html(arch: Arch): string {
    const s = this.d.sessions[arch];
    if (!s) return `<div class="sub">Hace falta la arcada segmentada.</div>`;
    const o = this.options(arch);
    const teeth = s.teethPresent;
    const sl = (id: string, label: string, min: number, max: number, step: number, v: number): string =>
      `<div class="row"><span class="grow sub">${label} <span data-al-v="${id}">${fmt(v)}</span> mm</span></div>
       <div class="row"><input type="range" class="grow" data-al="${id}" min="${min}" max="${max}" step="${step}" value="${v}"/></div>`;
    return `<div class="card al-card">
        <div class="row"><span class="grow sub">Etapas a exportar</span>
          <select id="al-stages">
            <option value="actual" ${this.mode === "actual" ? "selected" : ""}>La actual (${s.stage})</option>
            <option value="extremos" ${this.mode === "extremos" ? "selected" : ""}>Inicial y final</option>
            <option value="todas" ${this.mode === "todas" ? "selected" : ""}>Todas (${s.total + 1})</option>
          </select></div>
        ${sl("thickness", "Espesor", 0.3, 1.5, 0.05, o.thickness)}
        ${sl("clearance", "Holgura", 0, 0.3, 0.01, o.clearance)}
        <div class="row"><span class="grow sub">Borde</span>
          <select id="al-style"><option value="festoneado" ${o.style === "festoneado" ? "selected" : ""}>Festoneado (sigue la encía)</option><option value="recto" ${o.style === "recto" ? "selected" : ""}>Recto por diente</option></select></div>
        <label class="row"><input type="checkbox" id="al-att" ${this.attachments ? "checked" : ""}/> <span class="grow">Incluir ataches y rampas</span></label>
        <label class="row"><input type="checkbox" id="al-pon" ${this.pontics ? "checked" : ""}/> <span class="grow">Incluir pónticos</span></label>
      </div>
      <div class="card al-card"><div class="label">Línea de recorte</div>
        ${sl("offset", "Altura sobre el margen gingival (todos)", -2, 3, 0.05, o.offset)}
        <label class="row"><input type="checkbox" id="al-line" ${this.showLine ? "checked" : ""}/> <span class="grow">Ver línea de recorte en 3D (puntos rojos)</span></label>
        <details><summary class="sub">Ajuste por diente</summary>
          ${teeth
            .map((f) => {
              const v = o.toothOffset[f] ?? 0;
              return `<div class="row" data-alt="${f}"><span class="sub" style="width:92px" title="${toothName(f)}">${f}</span><input type="range" class="grow" data-altr="${f}" min="${TOOTH_MIN}" max="${TOOTH_MAX}" step="0.05" value="${v}"/><span class="sub" style="width:52px;text-align:right" data-altv="${f}">${fmt(v)}</span></div>`;
            })
            .join("")}
          <div class="row"><button class="btn small" id="al-restore">Restaurar</button></div>
        </details></div>
      <div class="row"><button class="btn" id="al-prev">Vista previa (etapa ${s.stage})</button><button class="btn small" id="al-clear">Quitar vista</button></div>
      <div class="row"><button class="btn primary" id="al-go">Exportar ZIP</button><button class="btn small" id="al-cancel" disabled>Cancelar</button></div>
      <div class="sub" id="al-out" role="status"></div>
      <p class="note">Cáscara genérica: no compensa el termoformado ni la contracción de la impresión. Orientativo; DoryCast no tiene respaldo médico.</p>`;
  }

  bind(host: HTMLElement, arch: Arch, rerender: () => void): void {
    const s = this.d.sessions[arch];
    if (!s) return;
    const o = this.options(arch);
    const out = host.querySelector<HTMLElement>("#al-out")!;
    const persist = (): void => savePref("alineador", { thickness: o.thickness, clearance: o.clearance, offset: o.offset, style: o.style });
    host.querySelectorAll<HTMLInputElement>("[data-al]").forEach((r) =>
      r.addEventListener("input", () => {
        const k = r.dataset.al as "thickness" | "clearance" | "offset";
        o[k] = Number(r.value);
        host.querySelector(`[data-al-v="${k}"]`)!.textContent = fmt(o[k]);
        persist();
        this.drawLine(arch);
      }),
    );
    host.querySelectorAll<HTMLInputElement>("[data-altr]").forEach((r) =>
      r.addEventListener("input", () => {
        const f = Number(r.dataset.altr);
        o.toothOffset[f] = Number(r.value);
        host.querySelector(`[data-altv="${f}"]`)!.textContent = fmt(o.toothOffset[f]);
        this.drawLine(arch);
      }),
    );
    host.querySelector("#al-restore")?.addEventListener("click", () => {
      o.toothOffset = {};
      rerender();
      this.drawLine(arch);
    });
    host.querySelector<HTMLSelectElement>("#al-stages")!.addEventListener("change", (e) => {
      this.mode = (e.target as HTMLSelectElement).value as Mode;
      savePref("alineadorEtapas", this.mode);
    });
    host.querySelector<HTMLSelectElement>("#al-style")!.addEventListener("change", (e) => {
      o.style = (e.target as HTMLSelectElement).value as TrimStyle;
      persist();
      this.drawLine(arch);
    });
    host.querySelector<HTMLInputElement>("#al-att")!.addEventListener("change", (e) => (this.attachments = (e.target as HTMLInputElement).checked));
    host.querySelector<HTMLInputElement>("#al-pon")!.addEventListener("change", (e) => (this.pontics = (e.target as HTMLInputElement).checked));
    host.querySelector<HTMLInputElement>("#al-line")!.addEventListener("change", (e) => {
      this.showLine = (e.target as HTMLInputElement).checked;
      this.drawLine(arch);
    });
    host.querySelector("#al-clear")?.addEventListener("click", () => {
      this.clearScene();
      this.drawLine(arch);
      out.textContent = "";
    });
    const go = host.querySelector<HTMLButtonElement>("#al-go")!;
    const prev = host.querySelector<HTMLButtonElement>("#al-prev")!;
    const cancel = host.querySelector<HTMLButtonElement>("#al-cancel")!;
    cancel.addEventListener("click", () => {
      if (this.busy) this.busy.cancelled = true;
    });
    const lock = (on: boolean): void => {
      go.disabled = on;
      prev.disabled = on;
      cancel.disabled = !on;
    };
    prev.addEventListener("click", async () => {
      lock(true);
      try {
        await this.makePreview(arch, out);
      } catch (e) {
        out.textContent = `No se pudo armar: ${(e as Error).message}`;
      } finally {
        lock(false);
      }
    });
    go.addEventListener("click", async () => {
      lock(true);
      const sig = { cancelled: false };
      this.busy = sig;
      try {
        const stages = stagesFor(this.mode, s);
        const prefix = (loadPref<{ prefix?: string }>("exportar", {}).prefix ?? "").trim().replace(/[^\p{L}\p{N}_-]+/gu, "_") || "dorycast";
        const entries: ZipEntry[] = [];
        const warns = new Set<string>();
        // varias etapas a la vez (cada una en su propio proceso); los resultados quedan en orden
        const frac = new Array<number>(stages.length).fill(0);
        let done = 0;
        const report = (): void => {
          const total = frac.reduce((x, y) => x + y, 0) / stages.length;
          out.textContent = `Armando ${stages.length} etapa${stages.length > 1 ? "s" : ""}: ${done} de ${stages.length} listas · ${Math.round(total * 100)} %`;
        };
        report();
        const results = await mapPool(stages, suggestedConcurrency(chrome.isAndroid()), async (st, i) => {
          const res = await buildAlignerStage(s, st, o, { attachments: this.attachments, pontics: this.pontics }, (f) => { frac[i] = f; report(); }, sig);
          frac[i] = 1;
          if (res) done++;
          report();
          return res;
        });
        if (results.some((r) => !r)) {
          out.textContent = sig.cancelled ? "Cancelado: no se guardó nada." : "No hay dientes para armar el alineador.";
          return;
        }
        results.forEach((res, i) => {
          res!.warnings.forEach((w) => warns.add(w));
          entries.push({ name: `${prefix}_alineador_${ARCH_FILE[arch]}_etapa_${pad(stages[i])}.stl`, data: toBinaryStl([{ positions: res!.positions, index: res!.index }], "DoryCast alineador") });
        });
        const name = `${prefix}_alineadores_${ARCH_FILE[arch]}.zip`;
        const bytes = entries.length === 1 ? entries[0].data : await makeZip(entries);
        const fname = entries.length === 1 ? entries[0].name : name;
        const r = await this.d.save(fname, bytes, entries.length === 1 ? "Alineador STL" : "Archivo ZIP", entries.length === 1 ? ".stl" : ".zip", entries.length === 1 ? "model/stl" : "application/zip");
        this.last = this.last.filter((l) => l.arch !== arch);
        if (r !== "cancelled") this.last.push({ arch, stages: entries.length, files: entries.length });
        const msg = r === "cancelled" ? "Guardado cancelado." : `Listo: ${fname} (${(bytes.length / 1048576).toFixed(1)} MB, ${entries.length} etapa${entries.length > 1 ? "s" : ""}).`;
        out.innerHTML = [msg, ...warns].join("<br>");
        this.d.status(msg);
      } catch (e) {
        out.textContent = `No se pudo exportar: ${(e as Error).message}`;
      } finally {
        this.busy = null;
        lock(false);
      }
    });
    this.drawLine(arch);
  }
}
