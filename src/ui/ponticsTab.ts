// Pestaña «Pónticos» del Setup: propone un póntico por cada diente ausente entre dos dientes presentes y permite ajustarlo.
// La geometría está en src/analysis/pontics.ts.

import { toBinaryStl } from "../export/stl";
import type { Arch } from "../loaders";
import type { AndrewsArch } from "../analysis/andrews";
import { buildPontic, proposePontics } from "../analysis/pontics";
import type { Gap, PonticSpec } from "../analysis/pontics";
import { toothName } from "./tools";

export interface PonticInput {
  arch: AndrewsArch;
  order: readonly number[];
  widths: Record<number, number>;
  /** Vértices de la arcada contraria (mismas coordenadas), para limitar la altura. */
  opposing?: ArrayLike<number> | null;
}

export interface PonticsDeps {
  input(arch: Arch): PonticInput | null;
  /** Pasa los pónticos actuales de la arcada a la sesión del Setup (3D y exportación). */
  apply(arch: Arch, list: { positions: number[]; index: number[] }[]): void;
  status(msg: string): void;
  rerender(): void;
  save(name: string, bytes: Uint8Array, description: string, ext: string, mime?: string): Promise<"saved" | "cancelled">;
}

export type PonticsSave = Partial<Record<Arch, PonticSpec[]>>;

const ARCH_NAME: Record<Arch, string> = { upper: "Superior", lower: "Inferior" };
const fmt = (v: number, d = 1): string => v.toFixed(d).replace(".", ",");
const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

interface Slider { key: "width" | "depth" | "height" | "shift" | "buccal" | "raise"; label: string; min: number; max: number; step: number }
const SLIDERS: Slider[] = [
  { key: "width", label: "Ancho", min: 2, max: 14, step: 0.1 },
  { key: "depth", label: "Profundidad", min: 3, max: 14, step: 0.1 },
  { key: "height", label: "Alto", min: 2, max: 16, step: 0.1 },
  { key: "shift", label: "Corrimiento mesiodistal", min: -4, max: 4, step: 0.1 },
  { key: "buccal", label: "Corrimiento vestibular", min: -3, max: 3, step: 0.1 },
  { key: "raise", label: "Altura de la base", min: -3, max: 3, step: 0.1 },
];

export class PonticsTab {
  private specs: Partial<Record<Arch, PonticSpec[]>> = {};
  private cache: Partial<Record<Arch, { specs: PonticSpec[]; small: Gap[] }>> = {};

  constructor(private d: PonticsDeps) {}

  reset(arch?: Arch): void {
    if (arch) {
      delete this.specs[arch];
      delete this.cache[arch];
    } else {
      this.specs = {};
      this.cache = {};
    }
  }

  exportState(): PonticsSave | undefined {
    const out: PonticsSave = {};
    for (const a of ["upper", "lower"] as Arch[]) if (this.specs[a]?.length) out[a] = this.specs[a]!.map((s) => ({ ...s }));
    return Object.keys(out).length ? out : undefined;
  }

  importState(s: PonticsSave | undefined): void {
    this.reset();
    for (const a of ["upper", "lower"] as Arch[]) {
      const l = s?.[a];
      if (Array.isArray(l)) this.specs[a] = l.filter((x) => x && Array.isArray(x.center) && Number.isFinite(x.width)).map((x) => ({ ...x }));
    }
  }

  /** Mallas de una arcada para el Setup. */
  meshes(arch: Arch): { positions: number[]; index: number[] }[] {
    return (this.specs[arch] ?? []).map((s) => buildPontic(s));
  }

  private proposals(arch: Arch): { specs: PonticSpec[]; small: Gap[] } | null {
    if (this.cache[arch]) return this.cache[arch]!;
    const inp = this.d.input(arch);
    if (!inp) return null;
    return (this.cache[arch] = proposePontics(inp.arch, inp.order, inp.widths, inp.opposing));
  }

  report(): { arch: string; rows: string[][] }[] {
    const out: { arch: string; rows: string[][] }[] = [];
    for (const a of ["upper", "lower"] as Arch[]) {
      const l = this.specs[a];
      if (l?.length) out.push({ arch: ARCH_NAME[a], rows: l.map((s) => [String(s.fdi), fmt(s.width), fmt(s.depth), fmt(s.height)]) });
    }
    return out;
  }

  private push(arch: Arch): void {
    this.d.apply(arch, this.meshes(arch));
  }

  // ---------- panel ----------

  html(arch: Arch): string {
    const pr = this.proposals(arch);
    const mine = this.specs[arch] ?? [];
    if (!pr) return `<div class="sub">Hace falta la arcada segmentada.</div>`;
    const cards = mine
      .slice()
      .sort((a, b) => a.fdi - b.fdi)
      .map(
        (s) => `<div class="card" data-pfdi="${s.fdi}"><div class="row"><div class="label grow">Póntico ${s.fdi} · ${esc(toothName(s.fdi))}</div><button class="btn small" data-prm="${s.fdi}">Quitar</button></div>
          ${SLIDERS.map((k) => `<div class="row"><span class="grow sub">${k.label} <span data-pv="${k.key}">${fmt(s[k.key])}</span> mm</span></div>
            <div class="row"><input type="range" class="grow" data-psl="${k.key}" min="${k.min}" max="${k.max}" step="${k.step}" value="${s[k.key]}"/></div>`).join("")}</div>`,
      )
      .join("");
    const free = pr.specs.filter((p) => !mine.some((m) => m.fdi === p.fdi));
    const adds = free
      .map((p) => `<div class="row"><span class="grow sub">${p.fdi} · ${esc(toothName(p.fdi))}: hueco de ${fmt(p.width + 0.2)} mm</span><button class="btn small" data-padd="${p.fdi}">Agregar póntico</button></div>`)
      .join("");
    const small = pr.small.length
      ? `<div class="sub">Sin póntico (hueco menor a 3 mm o sin datos de los vecinos): ${pr.small.map((g) => g.fdi).join(", ")}.</div>`
      : "";
    const none = !mine.length && !free.length ? `<div class="sub">No hay dientes ausentes entre dos dientes presentes en esta arcada.</div>` : "";
    return `<div class="card"><div class="label">Dientes ausentes</div>
        <p class="sub">Un póntico es un diente de relleno para el espacio de un diente que falta. Es genérico: ajustalo con los deslizadores.</p>${adds}${none}${small}</div>
      ${cards}
      <div class="row"><button class="btn small" id="pt-stl" ${mine.length ? "" : "disabled"}>Exportar póntico (STL)</button></div>
      <div class="sub" id="pt-out"></div>
      <p class="note">Los pónticos se ven en amarillo y entran en la exportación del Setup (se puede desmarcar). Orientativo. DoryCast no tiene respaldo médico.</p>`;
  }

  bind(host: ParentNode, arch: Arch): void {
    const pr = this.proposals(arch);
    host.querySelectorAll<HTMLButtonElement>("[data-padd]").forEach((b) =>
      b.addEventListener("click", () => {
        const sp = pr?.specs.find((p) => p.fdi === Number(b.dataset.padd));
        if (!sp) return;
        (this.specs[arch] ??= []).push({ ...sp });
        this.push(arch);
        this.d.rerender();
      }),
    );
    host.querySelectorAll<HTMLButtonElement>("[data-prm]").forEach((b) =>
      b.addEventListener("click", () => {
        this.specs[arch] = (this.specs[arch] ?? []).filter((s) => s.fdi !== Number(b.dataset.prm));
        this.push(arch);
        this.d.rerender();
      }),
    );
    host.querySelectorAll<HTMLInputElement>("[data-psl]").forEach((sl) =>
      sl.addEventListener("input", () => {
        const card = sl.closest<HTMLElement>("[data-pfdi]");
        const s = (this.specs[arch] ?? []).find((x) => x.fdi === Number(card?.dataset.pfdi));
        if (!s) return;
        const key = sl.dataset.psl as Slider["key"];
        s[key] = Number(sl.value);
        const lab = card!.querySelector(`[data-pv="${key}"]`);
        if (lab) lab.textContent = fmt(s[key]);
        this.push(arch);
      }),
    );
    host.querySelector("#pt-stl")?.addEventListener("click", async () => {
      const meshes = this.meshes(arch);
      if (!meshes.length) return;
      const res = await this.d.save(`pontices_${arch === "upper" ? "superior" : "inferior"}.stl`, toBinaryStl(meshes, "DoryCast pontices"), "Modelo STL", ".stl", "model/stl");
      const out = host.querySelector("#pt-out");
      if (out) out.textContent = res === "cancelled" ? "Guardado cancelado." : `${meshes.length} póntico(s) guardado(s) (coordenadas del modelo).`;
    });
  }
}
