// Sección «Conducto mandibular» del panel CBCT: puntos marcados con el cruce de los cortes, trazado semiautomático
// (src/cbct/nerve.ts, con pruebas), agujero mentoniano y distancia a los tornillos. Todo es orientativo.

import { BufferAttribute, BufferGeometry, Group, Mesh, MeshPhongMaterial, SphereGeometry } from "three";
import { traceNerve, pathLength, distanceToPath, segmentToPathDistance, NERVE_RADIUS, type NerveResult } from "../cbct/nerve";
import type { V3, Volume } from "../cbct/volume";
import { wireTube } from "../export/wire";
import { toBinaryStl } from "../export/stl";

export type Side = "R" | "L";
export interface NerveSide {
  seeds: V3[];
  path?: V3[];
  contrast?: number;
  weak?: number;
  /** Agujero mentoniano (mm del paciente). */
  mental?: V3;
}
export interface NerveState { R: NerveSide; L: NerveSide; show: boolean }

export interface NerveDeps {
  vol(): Volume | null;
  /** Posición del cruce de los cortes, en mm del paciente. */
  cursor(): V3 | null;
  /** Tornillos actuales (entrada y punta en mm del paciente). */
  screws(): { name: string; entry: V3; tip: V3; radius: number }[];
  /** Grupo de la escena donde se dibuja (mm del paciente, con el registro del CBCT). */
  anchor: Group;
  status(msg: string): void;
  rerender(): void;
  save(name: string, bytes: Uint8Array, description: string, ext: string, mime?: string): Promise<"saved" | "cancelled">;
}

const fmt = (v: number, d = 1): string => v.toFixed(d).replace(".", ",");
const SIDE_NAME: Record<Side, string> = { R: "Derecho", L: "Izquierdo" };
const SIDE_COLOR: Record<Side, string> = { R: "#e8504a", L: "#3a8cf0" };

const emptySide = (): NerveSide => ({ seeds: [] });
export const emptyNerve = (): NerveState => ({ R: emptySide(), L: emptySide(), show: true });

const okPt = (p: unknown): V3 | null => (Array.isArray(p) && p.length === 3 && p.every((n) => typeof n === "number" && Number.isFinite(n)) ? ([p[0], p[1], p[2]] as V3) : null);
function cleanSide(s: Partial<NerveSide> | undefined): NerveSide {
  const pts = (a: unknown): V3[] => (Array.isArray(a) ? a.map(okPt).filter((p): p is V3 => !!p) : []);
  const path = pts(s?.path);
  return {
    seeds: pts(s?.seeds), path: path.length > 1 ? path : undefined,
    contrast: typeof s?.contrast === "number" ? s.contrast : undefined, weak: typeof s?.weak === "number" ? s.weak : undefined,
    mental: okPt(s?.mental) ?? undefined,
  };
}
export function cleanNerve(s: Partial<NerveState> | undefined): NerveState {
  return { R: cleanSide(s?.R), L: cleanSide(s?.L), show: s?.show !== false };
}

export class NerveSection {
  private st: NerveState = emptyNerve();
  private side: Side = "R";
  private readonly group = new Group();

  constructor(private d: NerveDeps) { d.anchor.add(this.group); }

  reset(): void { this.st = emptyNerve(); this.refresh3d(); }
  exportState(): NerveState | undefined {
    const any = (["R", "L"] as Side[]).some((k) => this.st[k].seeds.length || this.st[k].path || this.st[k].mental);
    return any ? JSON.parse(JSON.stringify(this.st)) : undefined;
  }
  importState(s: NerveState | undefined): void { this.st = cleanNerve(s); this.refresh3d(); }

  /** Dibuja los recorridos (tubo), los puntos marcados y el agujero mentoniano. */
  refresh3d(): void {
    for (const c of [...this.group.children]) { this.group.remove(c); const m = c as Mesh; m.geometry.dispose(); (m.material as MeshPhongMaterial).dispose(); }
    this.group.visible = this.st.show;
    for (const k of ["R", "L"] as Side[]) {
      const n = this.st[k], mat = (): MeshPhongMaterial => new MeshPhongMaterial({ color: SIDE_COLOR[k], transparent: true, opacity: 0.75, depthTest: false });
      if (n.path && n.path.length > 1) {
        const w = wireTube(n.path, NERVE_RADIUS, 12);
        const g = new BufferGeometry();
        g.setAttribute("position", new BufferAttribute(w.positions, 3));
        g.setIndex(new BufferAttribute(w.index, 1));
        g.computeVertexNormals();
        const m = new Mesh(g, mat()); m.renderOrder = 8; this.group.add(m);
      }
      for (const p of n.seeds) { const m = new Mesh(new SphereGeometry(0.6, 10, 10), mat()); m.position.set(p[0], p[1], p[2]); m.renderOrder = 9; this.group.add(m); }
      if (n.mental) { const m = new Mesh(new SphereGeometry(1.0, 12, 12), new MeshPhongMaterial({ color: "#ffd21f", depthTest: false })); m.position.set(...n.mental); m.renderOrder = 9; this.group.add(m); }
    }
  }

  /** Para el informe y el panel: distancia mínima (mm, borde del tornillo al borde del conducto) de cada tornillo a cada conducto. */
  screwDistances(): { screw: string; side: Side; mm: number }[] {
    const out: { screw: string; side: Side; mm: number }[] = [];
    for (const s of this.d.screws())
      for (const k of ["R", "L"] as Side[]) {
        const p = this.st[k].path;
        if (p && p.length > 1) out.push({ screw: s.name, side: k, mm: segmentToPathDistance(s.entry, s.tip, p) - s.radius - NERVE_RADIUS });
      }
    return out;
  }

  html(): string {
    const v = this.d.vol();
    if (!v) return "";
    const n = this.st[this.side];
    const len = n.path ? pathLength(n.path) : 0;
    const dist = this.screwDistances();
    return `<h3>Conducto mandibular</h3>
      <p class="sub">Movés el cruce de los cortes hasta el centro del conducto y tocás «Agregar punto». Marcá al menos 2 (los extremos del tramo); más puntos = más fiel.</p>
      <div class="row"><span class="grow sub">Lado</span><select id="nv-side">${(["R", "L"] as Side[]).map((k) => `<option value="${k}" ${k === this.side ? "selected" : ""}>${SIDE_NAME[k]} (${this.st[k].seeds.length} puntos)</option>`).join("")}</select></div>
      <div class="row" style="flex-wrap:wrap"><button class="btn" id="nv-add">Agregar punto en el cruce</button> <button class="btn" id="nv-undo" ${n.seeds.length ? "" : "disabled"}>Quitar el último</button></div>
      <div class="row" style="flex-wrap:wrap"><button class="btn primary" id="nv-trace" ${n.seeds.length >= 2 ? "" : "disabled"}>Trazar el conducto</button> <button class="btn" id="nv-clear" ${n.seeds.length || n.path ? "" : "disabled"}>Borrar este lado</button></div>
      ${n.path ? `<div class="card"><div class="sub">Largo del tramo: <b>${fmt(len, 1)} mm</b><br/>Contraste medio: ${fmt(n.contrast ?? 0, 0)} HU${(n.weak ?? 0) > 0 ? `<br/><b>${n.weak} corte${n.weak === 1 ? "" : "s"} con poco contraste:</b> ahí el trazado es una suposición; revisalo.` : ""}</div></div>` : ""}
      <div class="row" style="flex-wrap:wrap"><button class="btn" id="nv-mental">${n.mental ? "Mover" : "Marcar"} el agujero mentoniano en el cruce</button> ${n.mental ? `<button class="btn" id="nv-mental-x">Quitar</button>` : ""}</div>
      ${n.mental && n.path ? `<p class="sub">Agujero mentoniano a ${fmt(distanceToPath(n.mental, n.path), 1)} mm del recorrido trazado.</p>` : ""}
      ${dist.length ? `<div class="card"><div class="sub"><b>Tornillos y conducto</b> (del borde al borde):<br/>${dist.map((x) => `${x.screw} – ${SIDE_NAME[x.side]}: <b>${fmt(x.mm, 1)} mm</b>${x.mm < 2 ? " ⚠ muy cerca" : ""}`).join("<br/>")}</div></div>` : ""}
      <div class="row" style="flex-wrap:wrap"><label class="chk"><input type="checkbox" id="nv-show" ${this.st.show ? "checked" : ""}/> Ver en 3D</label> <button class="btn" id="nv-stl" ${n.path ? "" : "disabled"}>Exportar STL</button></div>
      <p class="sub">Rojo: derecho; azul: izquierdo; amarillo: agujero mentoniano. El tubo se dibuja con un radio típico de ${fmt(NERVE_RADIUS, 1)} mm, no el real.</p>
      <p class="note">Ayuda orientativa: el conducto siempre hay que confirmarlo en los cortes. No reemplaza la revisión del profesional.</p>`;
  }

  bind(host: HTMLElement): void {
    const q = <T extends HTMLElement>(s: string): T | null => host.querySelector<T>(s);
    const cur = (): V3 | null => this.d.cursor();
    q<HTMLSelectElement>("#nv-side")?.addEventListener("change", (e) => { this.side = (e.target as HTMLSelectElement).value as Side; this.d.rerender(); });
    q("#nv-add")?.addEventListener("click", () => {
      const c = cur();
      if (!c) return;
      this.st[this.side].seeds.push(c);
      this.st[this.side].path = undefined;
      this.refresh3d();
      this.d.rerender();
    });
    q("#nv-undo")?.addEventListener("click", () => { const n = this.st[this.side]; n.seeds.pop(); n.path = undefined; this.refresh3d(); this.d.rerender(); });
    q("#nv-clear")?.addEventListener("click", () => { this.st[this.side] = { ...emptySide(), mental: this.st[this.side].mental }; this.refresh3d(); this.d.rerender(); });
    q("#nv-trace")?.addEventListener("click", () => {
      const v = this.d.vol(), n = this.st[this.side];
      if (!v) return;
      let r: NerveResult;
      try { r = traceNerve(v, n.seeds); } catch (e) { this.d.status((e as Error).message); return; }
      n.path = r.points; n.contrast = r.meanContrast; n.weak = r.weakSteps;
      this.refresh3d();
      this.d.status(`Conducto trazado: ${fmt(pathLength(r.points), 1)} mm${r.weakSteps ? `, ${r.weakSteps} cortes con poco contraste` : ""}.`);
      this.d.rerender();
    });
    q("#nv-mental")?.addEventListener("click", () => { const c = cur(); if (!c) return; this.st[this.side].mental = c; this.refresh3d(); this.d.rerender(); });
    q("#nv-mental-x")?.addEventListener("click", () => { this.st[this.side].mental = undefined; this.refresh3d(); this.d.rerender(); });
    q<HTMLInputElement>("#nv-show")?.addEventListener("change", (e) => { this.st.show = (e.target as HTMLInputElement).checked; this.group.visible = this.st.show; });
    q("#nv-stl")?.addEventListener("click", async () => {
      const n = this.st[this.side];
      if (!n.path) return;
      const m = wireTube(n.path, NERVE_RADIUS, 12);
      const r = await this.d.save(`conducto_mandibular_${this.side === "R" ? "derecho" : "izquierdo"}.stl`, toBinaryStl([m], "DoryCast conducto"), "Modelo STL", ".stl", "model/stl");
      if (r === "saved") this.d.status("Conducto exportado.");
    });
  }
}
