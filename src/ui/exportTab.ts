// Pestaña "Exportar" del Setup: arma los modelos imprimibles (STL) de una o varias etapas.

import type { Arch } from "../loaders";
import type { SetupSession } from "../setup/session";
import { loadPref, savePref } from "./prefs";
import { DEFAULT_PRINT, type PrintOptions } from "../export/printModel";
import { buildPrintModels } from "../export/printSession";
import { toBinaryStl } from "../export/stl";
import { makeZip, type ZipEntry } from "../export/zip";
import { cleanLabel } from "../export/font";

type StageMode = "actual" | "extremos" | "todas";
interface ExportPrefs extends PrintOptions {
  prefix: string;
  stages: StageMode;
}
const DEFAULTS: ExportPrefs = { ...DEFAULT_PRINT, label: "1", prefix: "", stages: "extremos" };

export interface ExportDeps {
  sessions: Partial<Record<Arch, SetupSession>>;
  arch: Arch;
  status(msg: string): void;
  save(name: string, bytes: Uint8Array, description: string, ext: string, mime?: string): Promise<"saved" | "cancelled">;
}

const ARCH_FILE: Record<Arch, string> = { upper: "superior", lower: "inferior" };
const ARCH_TAG: Record<Arch, string> = { upper: "SUP", lower: "INF" };
const pad = (n: number): string => String(n).padStart(2, "0");
const fmt = (v: number, d = 1): string => v.toFixed(d).replace(".", ",");

function load(): ExportPrefs {
  return { ...DEFAULTS, ...loadPref<Partial<ExportPrefs>>("exportar", {}) };
}

export function stagesFor(mode: StageMode, s: SetupSession): number[] {
  if (mode === "actual") return [s.stage];
  if (mode === "extremos") return s.total > 0 ? [0, s.total] : [0];
  return Array.from({ length: s.total + 1 }, (_, i) => i);
}

export function exportHtml(d: ExportDeps): string {
  const p = load();
  const have = (["upper", "lower"] as Arch[]).filter((a) => d.sessions[a]);
  const checks = have
    .map((a) => `<label class="chk"><input type="checkbox" data-xa="${a}" ${a === d.arch || have.length === 1 ? "checked" : ""}/> ${a === "upper" ? "Superior" : "Inferior"}</label>`)
    .join("");
  const num = (k: string, v: number, step: number, min: number) => `<input type="number" data-xn="${k}" step="${step}" min="${min}" value="${v}" style="width:56px"/>`;
  return `<div class="card"><div class="label">Arcadas</div><div class="row">${checks}</div>
    <div class="label" style="margin-top:8px">Etapas</div>
    <select id="x-stages"><option value="actual" ${p.stages === "actual" ? "selected" : ""}>La que se ve ahora</option>
      <option value="extremos" ${p.stages === "extremos" ? "selected" : ""}>Inicial y final</option>
      <option value="todas" ${p.stages === "todas" ? "selected" : ""}>Todas (un ZIP)</option></select></div>
    <div class="card"><div class="label">Base y ahuecado</div>
      <label class="chk"><input type="checkbox" id="x-base" ${p.base ? "checked" : ""}/> Base plana debajo del modelo</label>
      <div class="row sub"><span class="grow">Alto de la base</span>${num("baseHeight", p.baseHeight, 0.5, 2)}<span>mm</span></div>
      <label class="chk"><input type="checkbox" id="x-hollow" ${p.hollow ? "checked" : ""}/> Ahuecar la base (con dos desagües)</label>
      <div class="row sub"><span class="grow">Pared</span>${num("wall", p.wall, 0.25, 1)}<span>mm</span></div></div>
    <div class="card"><div class="label">Otros</div>
      <label class="chk"><input type="checkbox" id="x-att" ${p.attachments ? "checked" : ""}/> Incluir ataches y rampas</label>
      <label class="chk"><input type="checkbox" id="x-pont" ${p.pontics !== false ? "checked" : ""}/> Incluir pónticos (si hay)</label>
      <label class="chk"><input type="checkbox" id="x-label" ${p.label !== "" ? "checked" : ""}/> Texto en relieve en la base</label>
      <div class="row sub"><span class="grow">Texto (opcional) + n.º de etapa</span><input type="text" id="x-prefix" maxlength="16" value="${p.prefix.replace(/"/g, "")}" placeholder="ej. LOPEZ" style="width:90px"/></div></div>
    <div class="row"><button class="btn primary grow" id="x-go">Exportar STL</button></div>
    <div class="sub" id="x-out" style="margin-top:6px"></div>
    <p class="note">Cada pieza (encía, dientes, ataches, base y texto) sale cerrada y se superpone con las demás: los programas de laminado (slicers) las unen al imprimir. Revisá el modelo en tu laminador antes de imprimir.</p>`;
}

export function bindExport(host: HTMLElement, d: ExportDeps): void {
  const q = <T extends HTMLElement>(sel: string): T => host.querySelector<T>(sel)!;
  const read = (): ExportPrefs => {
    const p = load();
    p.stages = q<HTMLSelectElement>("#x-stages").value as StageMode;
    p.base = q<HTMLInputElement>("#x-base").checked;
    p.hollow = q<HTMLInputElement>("#x-hollow").checked;
    p.attachments = q<HTMLInputElement>("#x-att").checked;
    p.pontics = q<HTMLInputElement>("#x-pont").checked;
    p.label = q<HTMLInputElement>("#x-label").checked ? "1" : "";
    p.prefix = q<HTMLInputElement>("#x-prefix").value;
    host.querySelectorAll<HTMLInputElement>("[data-xn]").forEach((i) => {
      const v = parseFloat(i.value);
      if (Number.isFinite(v)) (p as unknown as Record<string, number>)[i.dataset.xn!] = v;
    });
    p.baseHeight = Math.max(2, Math.min(20, p.baseHeight));
    p.wall = Math.max(1, Math.min(5, p.wall));
    return p;
  };
  host.querySelectorAll("[data-xa],[data-xn],#x-stages,#x-base,#x-hollow,#x-att,#x-pont,#x-label,#x-prefix").forEach((e) => e.addEventListener("change", () => savePref("exportar", read())));
  const out = q<HTMLElement>("#x-out");
  const go = q<HTMLButtonElement>("#x-go");
  go.addEventListener("click", async () => {
    const arches = [...host.querySelectorAll<HTMLInputElement>("[data-xa]")].filter((i) => i.checked).map((i) => i.dataset.xa as Arch);
    if (arches.length === 0) {
      out.textContent = "Elegí al menos una arcada.";
      return;
    }
    const p = read();
    savePref("exportar", p);
    go.disabled = true;
    try {
      const entries: ZipEntry[] = [];
      const lines: string[] = [];
      let open = 0;
      for (const a of arches) {
        const s = d.sessions[a]!;
        const stages = stagesFor(p.stages, s);
        const base = cleanLabel(p.prefix) || ARCH_TAG[a];
        const nameBase = (p.prefix.trim().replace(/[^\p{L}\p{N}_-]+/gu, "_") || "dorycast") + "_" + ARCH_FILE[a];
        out.textContent = `Armando ${a === "upper" ? "superior" : "inferior"}…`;
        await new Promise((r) => setTimeout(r, 20));
        const models = buildPrintModels(
          s,
          { ...p, label: p.label ? "1" : "" },
          stages,
          (st) => (p.label ? `${base} ${pad(st)}` : ""),
          (done, total) => {
            out.textContent = `${a === "upper" ? "Superior" : "Inferior"}: etapa ${done} de ${total}…`;
          },
        );
        for (const { stage, model } of models) {
          entries.push({ name: `${nameBase}_etapa_${pad(stage)}.stl`, data: toBinaryStl(model.shells, "DoryCast") });
          open += model.stats.openEdges;
          if (stage === models[0].stage) {
            const st = model.stats;
            lines.push(`${a === "upper" ? "Superior" : "Inferior"}: ${fmt(st.size[0])} × ${fmt(st.size[1])} × ${fmt(st.size[2])} mm, ${st.triangles.toLocaleString("es-AR")} triángulos${st.savedMm3 > 0 ? `, ahuecado ahorra ${fmt(st.savedMm3 / 1000)} cm³` : ""}.`);
            lines.push(...st.notes);
          }
        }
        await new Promise((r) => setTimeout(r, 0));
      }
      let name: string, bytes: Uint8Array, desc: string, ext: string, mime: string;
      if (entries.length === 1) {
        name = entries[0].name;
        bytes = entries[0].data;
        desc = "Modelo STL";
        ext = ".stl";
        mime = "model/stl";
      } else {
        name = `${entries[0].name.replace(/_(superior|inferior)_etapa_\d+\.stl$/, "")}_modelos.zip`;
        bytes = await makeZip(entries);
        desc = "Archivo ZIP";
        ext = ".zip";
        mime = "application/zip";
      }
      const res = await d.save(name, bytes, desc, ext, mime);
      const warn = open > 0 ? ` ⚠ ${open} aristas abiertas: revisá el modelo en el laminador.` : "";
      const msg = res === "cancelled" ? "Guardado cancelado." : `Listo: ${name} (${(bytes.length / 1048576).toFixed(1)} MB, ${entries.length} archivo${entries.length > 1 ? "s" : ""}).${warn}`;
      out.innerHTML = [msg, ...lines].map((l) => l.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!)).join("<br>");
      d.status(msg);
    } catch (err) {
      out.textContent = `No se pudo exportar: ${(err as Error).message}`;
      d.status(`No se pudo exportar: ${(err as Error).message}`);
    } finally {
      go.disabled = false;
    }
  });
}
