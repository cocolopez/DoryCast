// Panel «Seguimiento»: superpone un escaneo de otra fecha (misma arcada) al inicial y mide cuánto se movió cada diente.
// La lógica está en src/analysis/followup.ts; acá sólo hay interfaz, escena y guardado.

import { Matrix4 } from "three";
import type { BufferGeometry } from "three";
import { MeshBVH } from "three-mesh-bvh";
import type { Arch } from "../loaders";
import { parseModel } from "../loaders";
import type { Viewer } from "../viewer";
import type { Vec3 } from "../analysis/vec";
import {
  MIN_PAIRS, alignByPairs, autoPalate, displayPose, distanceColors, distanceMap, distanceStats, legendGradient, movementRows,
  movementsCsv, pairsError, refineAlignment, samplePoints, toothMovements, CSV_HEAD,
} from "../analysis/followup";
import type { DistanceStats, ToothFollow } from "../analysis/followup";
import type { V3 } from "../cbct/volume";
import { guideHtml, bindGuide } from "./guide";
import { isAndroid } from "./chrome";
import { readFileBytes } from "./readFile";

export interface FollowupInput {
  /** Etiqueta por vértice (FDI o 0 = encía). */
  labels: Int16Array;
  positions: Float32Array;
  /** Dientes presentes en el orden en que recorren la arcada. */
  teeth: { fdi: number; centroid: Vec3 }[];
  occlusal: Vec3;
}

export interface FollowupDeps {
  host: HTMLElement;
  viewer: Viewer;
  status(msg: string): void;
  rerender(): void;
  /** Datos de la segmentación de la arcada (null si no está segmentada). */
  input(arch: Arch): FollowupInput | null;
  /** Restaura los colores de la arcada (segmentación o ninguno). */
  restoreColors(arch: Arch): void;
  refreshVisibility(): void;
  /** Marca un punto sobre el visor con la barra de selección. */
  pick(o: { label: string; hint?: string; onDone(p: Vec3): void; onCancel?(): void }): void;
  save(name: string, bytes: Uint8Array, description: string, ext: string, mime?: string): Promise<"saved" | "cancelled">;
}

type View = "initial" | "follow" | "both" | "map";

export interface FollowupState {
  arch: Arch;
  name: string;
  /** Inicial → posterior (columnas). Null si todavía no se alineó. */
  matrix: number[] | null;
  pairs: { a: Vec3; b: Vec3 }[];
  info: string;
  view: View;
  scale: number;
  signed: boolean;
  rows: ToothFollow[] | null;
  /** Tipo de zona estable guardada (los vértices van aparte, como blob). */
  zoneKind?: "palatino" | "lazo" | null;
}

export interface FollowupReport {
  arch: string;
  scan: string;
  info: string;
  scale: number;
  signed: boolean;
  stats: DistanceStats | null;
  rows: string[][];
  image?: { label: string; jpeg: Uint8Array; w: number; h: number };
}

const fmt = (v: number, d = 2): string => v.toFixed(d).replace(".", ",");
const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const archName = (a: Arch): string => (a === "upper" ? "Superior" : "Inferior");

export class FollowupController {
  active = false;
  private arch: Arch = "upper";
  private name = "";
  private raw: ArrayBuffer | null = null;
  private bvh: MeshBVH | null = null;
  private mif: Matrix4 | null = null;
  private pairs: { a: Vec3; b: Vec3 }[] = [];
  private info = "";
  private view: View = "both";
  private scale = 2;
  private signed = false;
  private rows: ToothFollow[] | null = null;
  private values: Float32Array | null = null;
  private stats: DistanceStats | null = null;
  private zone: number[] | null = null;
  private zoneKind: "palatino" | "lazo" | null = null;
  private zoning = false;
  private picking = false;
  private busy = false;

  constructor(private d: FollowupDeps) {}

  /** Hay un escaneo posterior cargado. */
  get loaded(): boolean {
    return this.raw !== null;
  }

  // ---------- ciclo de vida ----------

  enter(): void {
    this.active = true;
    this.applyView();
  }

  leave(): void {
    this.active = false;
    this.stopZone();
    this.d.viewer.setFollowupVisible(false);
    this.d.restoreColors(this.arch);
    this.d.refreshVisibility();
  }

  /** Se abrió otro modelo o caso: el escaneo posterior ya no corresponde. */
  reset(): void {
    this.stopZone();
    this.d.viewer.removeFollowup();
    if (this.raw) this.d.restoreColors(this.arch);
    this.raw = null;
    this.bvh = null;
    this.mif = null;
    this.pairs = [];
    this.info = "";
    this.rows = null;
    this.values = null;
    this.stats = null;
    this.zone = null;
    this.zoneKind = null;
    this.name = "";
  }

  // ---------- guardado en el caso ----------

  exportState(): FollowupState | undefined {
    if (!this.raw) return undefined;
    return {
      arch: this.arch, name: this.name, matrix: this.mif ? this.mif.toArray() : null, pairs: this.pairs.map((p) => ({ a: [...p.a] as Vec3, b: [...p.b] as Vec3 })),
      info: this.info, view: this.view, scale: this.scale, signed: this.signed, rows: this.rows, zoneKind: this.zone ? this.zoneKind : null,
    };
  }

  exportRaw(): ArrayBuffer | null {
    return this.raw;
  }

  /** Vértices de la zona estable (para guardarlos en el caso). */
  exportZone(): Int32Array | null {
    return this.zone ? Int32Array.from(this.zone) : null;
  }

  importState(s: FollowupState | undefined, raw: ArrayBuffer | null, zone?: Int32Array | null): void {
    this.reset();
    if (!s || !raw) return;
    try {
      this.arch = s.arch;
      this.install(raw, s.name);
      this.mif = s.matrix ? new Matrix4().fromArray(s.matrix) : null;
      this.pairs = s.pairs ?? [];
      this.info = s.info ?? "";
      this.view = s.view ?? "both";
      this.scale = s.scale ?? 2;
      this.signed = !!s.signed;
      this.rows = s.rows ?? null;
      const nv = this.d.viewer.getGeometry(this.arch)?.getAttribute("position").count ?? 0;
      if (zone && s.zoneKind && zone.length && zone.every((i) => i >= 0 && i < nv)) {
        this.zone = [...zone];
        this.zoneKind = s.zoneKind;
      }
      if (this.mif) this.d.viewer.setFollowupPose(displayPose(this.mif));
      this.d.viewer.setFollowupVisible(false);
    } catch (e) {
      this.d.status(`No se pudo abrir el escaneo posterior guardado: ${(e as Error).message}`);
      this.reset();
    }
  }

  // ---------- datos para el informe y el CSV ----------

  reportData(): FollowupReport | null {
    if (!this.raw || !this.mif) return null;
    this.ensureMap();
    const rep: FollowupReport = {
      arch: archName(this.arch), scan: this.name, info: this.info, scale: this.scale, signed: this.signed, stats: this.stats,
      rows: this.rows ? movementRows(this.rows) : [],
    };
    if (this.values) {
      const v = this.d.viewer;
      const other: Arch = this.arch === "upper" ? "lower" : "upper";
      const wasOther = v.isVisible(other), wasThis = v.isVisible(this.arch);
      v.setVisible(other, false);
      v.setVisible(this.arch, true);
      v.setFollowupVisible(false);
      v.setVertexColors(this.arch, distanceColors(this.values, this.scale, this.signed));
      const shots = v.captureViews([this.arch === "upper" ? "oclusalSup" : "oclusalInf"], 800);
      if (shots[0]) rep.image = { ...shots[0], label: `Mapa de distancia (0–${fmt(this.scale, 1)} mm)` };
      v.setVisible(other, wasOther);
      v.setVisible(this.arch, wasThis);
      if (this.active) this.applyView();
      else {
        this.d.restoreColors(this.arch);
        this.d.refreshVisibility();
      }
    }
    return rep;
  }

  // ---------- carga ----------

  private install(raw: ArrayBuffer, name: string): void {
    const model = parseModel(raw.slice(0), name);
    this.d.viewer.setFollowup(model.geometry);
    this.bvh = (model.geometry as BufferGeometry & { boundsTree: MeshBVH }).boundsTree;
    this.raw = raw;
    this.name = name;
  }

  private async openScan(file: File): Promise<void> {
    try {
      this.d.status("Leyendo el escaneo posterior…");
      const raw = await readFileBytes(file);
      this.mif = null;
      this.pairs = [];
      this.rows = null;
      this.values = null;
      this.stats = null;
      this.info = "";
      this.install(raw, file.name);
      this.view = "both";
      this.d.viewer.setFollowupPose(new Matrix4());
      this.d.status(`Escaneo posterior: ${file.name}. Alinealo con el inicial (paso 3).`);
      this.applyView();
    } catch (e) {
      this.d.status(`No se pudo abrir el escaneo posterior: ${(e as Error).message}`);
    }
    this.d.rerender();
  }

  private remove(): void {
    this.reset();
    this.d.refreshVisibility();
    this.d.status("Se quitó el escaneo posterior.");
    this.d.rerender();
  }

  // ---------- vista ----------

  private applyView(): void {
    const v = this.d.viewer;
    if (!v.has(this.arch)) return;
    v.setFollowupPose(this.mif ? displayPose(this.mif) : new Matrix4());
    if (this.view === "map" && !this.mif) this.view = "both";
    // Se ve sólo la arcada elegida (la otra tapa el escaneo posterior).
    const other: Arch = this.arch === "upper" ? "lower" : "upper";
    v.setVisible(other, false);
    v.setVisible(this.arch, this.view !== "follow");
    v.setFollowupVisible(this.raw !== null && (this.view === "follow" || this.view === "both"));
    v.setFollowupOpacity(this.view === "follow" ? 1 : 0.6);
    if (this.view === "map") {
      this.ensureMap();
      if (this.values) v.setVertexColors(this.arch, distanceColors(this.values, this.scale, this.signed));
    } else this.d.restoreColors(this.arch);
  }

  private ensureMap(): void {
    if (this.values || !this.bvh || !this.mif) return;
    const geo = this.d.viewer.getGeometry(this.arch);
    if (!geo) return;
    const pos = geo.getAttribute("position").array as Float32Array;
    this.values = distanceMap(pos, this.bvh, this.mif, { signed: this.signed }).values;
    this.stats = distanceStats(this.values);
  }

  private invalidateMap(): void {
    this.values = null;
    this.stats = null;
    this.rows = null;
  }

  // ---------- alineación ----------

  private archPoints(max = 4000): V3[] {
    const g = this.d.viewer.getGeometry(this.arch);
    return g ? samplePoints(g.getAttribute("position").array as Float32Array, null, max) : [];
  }

  private pairFlow(): void {
    if (!this.raw || this.picking) return;
    const v = this.d.viewer;
    this.picking = true;
    const restore = (): void => {
      this.picking = false;
      v.clearMarkers();
      this.applyView();
      this.d.rerender();
    };
    // Primero el punto en el escaneo inicial (el posterior se esconde), después el mismo punto en el posterior.
    v.setFollowupPose(new Matrix4());
    v.setFollowupVisible(false);
    v.setVisible(this.arch, true);
    this.d.pick({
      label: "Punto en el escaneo inicial",
      hint: "Elegí un punto fácil de reconocer (cúspide, borde incisal, rugas palatinas).",
      onCancel: restore,
      onDone: (a) => {
        v.setVisible(this.arch, false);
        v.setFollowupVisible(true);
        v.setFollowupOpacity(1);
        this.d.pick({
          label: "El mismo punto en el posterior",
          hint: "Buscá el mismo lugar anatómico en el escaneo de la otra fecha.",
          onCancel: restore,
          onDone: (b) => {
            this.pairs.push({ a, b });
            this.d.status(`Par ${this.pairs.length} marcado.`);
            restore();
          },
        });
      },
    });
  }

  private alignPairs(): void {
    if (this.pairs.length < MIN_PAIRS) return;
    const A = this.pairs.map((p) => p.a as V3), B = this.pairs.map((p) => p.b as V3);
    this.mif = alignByPairs(A, B);
    const e = pairsError(this.mif, A, B);
    this.setAligned(`Por puntos (${this.pairs.length} pares): error de los pares ${fmt(e)} mm. Afinalo con ICP o con la zona estable.`);
  }

  private icpAlign(points: V3[], what: string): void {
    if (!this.bvh) return;
    this.work("Afinando la alineación…", () => {
      const r = refineAlignment(points, this.bvh!, this.mif ?? new Matrix4());
      this.mif = r.matrix;
      this.setAligned(`${what}: error ${fmt(r.rms)} mm (se usó el ${Math.round(r.used * 100)} % de los puntos).`);
    });
  }

  private setAligned(info: string): void {
    this.info = info;
    this.invalidateMap();
    if (this.view === "follow" || this.view === "initial") this.view = "both";
    this.applyView();
    this.d.status(info);
    this.d.rerender();
  }

  private work(msg: string, fn: () => void): void {
    if (this.busy) return;
    this.busy = true;
    this.d.status(msg);
    this.d.rerender();
    setTimeout(() => {
      try {
        fn();
      } catch (e) {
        this.d.status(`Error: ${(e as Error).message}`);
      }
      this.busy = false;
      this.d.rerender();
    }, 30);
  }

  // ---------- zona estable ----------

  private palate(): void {
    const inp = this.d.input(this.arch);
    if (!inp) return this.d.status("Para usar el paladar hay que segmentar la arcada superior primero.");
    const idx = autoPalate(inp.positions, inp.labels, inp.occlusal);
    if (idx.length < 200) return this.d.status("No se encontró paladar en la segmentación.");
    this.zone = idx;
    this.zoneKind = "palatino";
    this.d.status(`Zona estable: paladar (${idx.length.toLocaleString("es-AR")} puntos).`);
    this.d.rerender();
  }

  private zoneKeys = (e: KeyboardEvent): void => {
    if ((e.target as HTMLElement).closest?.("input,select,textarea")) return;
    if (e.key === "Enter") this.d.viewer.lassoClose();
    else if (e.key === "Escape") this.stopZone();
    else if (e.key === "Backspace") {
      e.preventDefault();
      this.d.viewer.lassoUndoPoint();
    }
  };

  private startZone(): void {
    if (this.zoning) return;
    this.zoning = true;
    const v = this.d.viewer;
    v.setFollowupVisible(false);
    v.setVisible(this.arch, true);
    v.setBrush(this.arch, { onStroke: () => undefined, onEnd: () => undefined });
    v.setLasso(true, {
      onSelect: (verts) => {
        if (verts.length === 0) return this.d.status("El lazo no encerró nada visible del modelo.");
        const set = new Set(this.zone ?? []);
        for (const i of verts) set.add(i);
        this.zone = [...set];
        this.zoneKind = "lazo";
        this.d.status(`Zona estable: ${this.zone.length.toLocaleString("es-AR")} puntos. Podés sumar otra zona o tocar «Listo».`);
      },
      onChange: (n) => {
        const go = this.d.host.querySelector<HTMLButtonElement>("#fu-zgo");
        if (go) go.disabled = n < 3;
      },
    });
    window.addEventListener("keydown", this.zoneKeys);
    this.d.status(
      isAndroid()
        ? "Marcá con el dedo (o tocando varios puntos) la zona que NO se movió, por ejemplo el paladar · «Cerrar y sumar» cierra el lazo."
        : "Marcá con clics la zona que NO se movió (paladar, rugas) · Enter o doble clic cierran el lazo · Esc termina.",
    );
    this.d.rerender();
  }

  private stopZone(): void {
    if (!this.zoning) return;
    this.zoning = false;
    window.removeEventListener("keydown", this.zoneKeys);
    this.d.viewer.setBrush(null);
    if (this.active) this.applyView();
    this.d.rerender();
  }

  private zonePoints(): V3[] {
    const g = this.d.viewer.getGeometry(this.arch);
    if (!g || !this.zone) return [];
    return samplePoints(g.getAttribute("position").array as Float32Array, this.zone, 3000);
  }

  // ---------- movimientos por diente ----------

  private computeRows(): void {
    const inp = this.d.input(this.arch);
    if (!inp) return this.d.status("Para medir cada diente hay que segmentar esta arcada primero.");
    if (!this.bvh || !this.mif) return this.d.status("Primero alineá los dos escaneos.");
    this.work("Calculando el movimiento de cada diente…", () => {
      const teeth = inp.teeth.map((t) => {
        const idx: number[] = [];
        for (let i = 0; i < inp.labels.length; i++) if (inp.labels[i] === t.fdi) idx.push(i);
        return { fdi: t.fdi, centroid: t.centroid, points: samplePoints(inp.positions, idx, 600) };
      });
      this.rows = toothMovements(teeth, inp.occlusal, this.bvh!, this.mif!);
      this.d.status(`Movimientos calculados para ${this.rows.length} dientes.`);
    });
  }

  private async exportCsv(): Promise<void> {
    if (!this.rows) return;
    const res = await this.d.save("seguimiento.csv", new TextEncoder().encode(movementsCsv(this.rows)), "Tabla CSV", ".csv", "text/csv");
    this.d.status(res === "cancelled" ? "Guardado cancelado." : "Tabla guardada.");
  }

  // ---------- panel ----------

  render(): void {
    const h = this.d.host;
    const both = (["upper", "lower"] as Arch[]).filter((a) => this.d.viewer.has(a));
    const intro = `<h3>Seguimiento: superponer escaneos</h3>
      <p class="lead">Cargá un escaneo de otra fecha de la misma arcada y alinealo con el inicial.</p>${guideHtml("seguimiento")}`;
    if (both.length === 0) {
      h.innerHTML = `${intro}<p class="note">Primero abrí el escaneo inicial en «Modelos».</p>`;
      bindGuide(h, "seguimiento", this.d.rerender);
      return;
    }
    if (!both.includes(this.arch)) this.arch = both[0];
    const has = this.raw !== null;
    const aligned = this.mif !== null;
    const archChips = (["upper", "lower"] as Arch[])
      .map((a) => `<button class="chip ${a === this.arch ? "sel" : ""}" data-farch="${a}" ${!this.d.viewer.has(a) || has ? "disabled" : ""}>${archName(a)}</button>`)
      .join("");
    const views: [View, string][] = [["initial", "Inicial"], ["follow", "Posterior"], ["both", "Ambos"], ["map", "Mapa de distancia"]];
    const viewBtns = views.map(([k, l]) => `<button class="chip ${this.view === k ? "sel" : ""}" data-fview="${k}" ${!has || (k === "map" && !aligned) ? "disabled" : ""}>${l}</button>`).join("");
    const seg = this.d.input(this.arch) !== null;
    const stats = this.stats;
    const zoneTxt = this.zone ? `${this.zoneKind === "palatino" ? "Paladar" : "Zona marcada"}: ${this.zone.length.toLocaleString("es-AR")} puntos.` : "Sin zona estable marcada (se puede alinear con toda la arcada).";
    h.innerHTML = `${intro}
      <h3>1. Arcada</h3>
      <div class="chips" style="grid-template-columns:repeat(2,1fr)">${archChips}</div>
      <h3>2. Escaneo posterior</h3>
      <div class="row" style="flex-wrap:wrap"><button class="btn small primary" id="fu-open">Abrir escaneo posterior…</button>
        <input type="file" id="fu-file" hidden /><button class="btn small" id="fu-del" ${has ? "" : "disabled"}>Quitar el escaneo posterior</button></div>
      <div class="sub">${has ? esc(this.name) : "Todavía no hay escaneo posterior."}</div>
      ${has ? this.alignHtml(aligned, seg, zoneTxt) : ""}
      ${has ? `<h3>4. Ver</h3><div class="chips" style="grid-template-columns:repeat(2,1fr)">${viewBtns}</div>
        ${this.view === "map" ? this.mapHtml(stats) : ""}` : ""}
      ${has && aligned ? this.rowsHtml(seg) : ""}
      <p class="note">Orientativo: la medida depende de la calidad de la alineación y de los escaneos. DoryCast no tiene respaldo médico.</p>`;
    this.bind();
  }

  private alignHtml(aligned: boolean, seg: boolean, zoneTxt: string): string {
    const n = this.pairs.length;
    return `<h3>3. Alinear</h3>
      <div class="row" style="flex-wrap:wrap">
        <button class="btn small" id="fu-pair" ${this.picking || this.zoning ? "disabled" : ""}>Marcar par de puntos</button>
        <button class="btn small" id="fu-bypairs" ${n < MIN_PAIRS ? "disabled" : ""}>Por puntos (${n})</button>
        <button class="btn small" id="fu-clear" ${n ? "" : "disabled"}>Borrar pares</button></div>
      <div class="sub">Marcá ${MIN_PAIRS} o más pares: el punto en el inicial y el mismo en el posterior.</div>
      <div class="row" style="flex-wrap:wrap">
        <button class="btn small" id="fu-palate" ${this.arch === "upper" && seg ? "" : "disabled"} title="Sólo arcada superior, necesita la segmentación">Paladar automático</button>
        ${this.zoning
          ? `<button class="btn small primary" id="fu-zgo" disabled>Cerrar y sumar</button><button class="btn small" id="fu-zback">Quitar punto</button><button class="btn small" id="fu-zdone">Listo</button>`
          : `<button class="btn small" id="fu-lasso">Marcar zona estable (lazo)</button>`}
        <button class="btn small" id="fu-zclear" ${this.zone ? "" : "disabled"}>Borrar zona</button></div>
      <div class="sub">${zoneTxt}</div>
      <div class="row" style="flex-wrap:wrap">
        <button class="btn small primary" id="fu-zone" ${this.zone ? "" : "disabled"}>Por zona estable</button>
        <button class="btn small primary" id="fu-icp" ${this.busy ? "disabled" : ""}>Afinar (ICP)</button></div>
      <div class="sub" id="fu-info">${aligned ? esc(this.info) : "Sin alinear: el escaneo posterior se ve donde quedó guardado."}</div>`;
  }

  private mapHtml(st: DistanceStats | null): string {
    return `<div class="row"><span class="grow sub">Escala máxima (mm)</span><input type="range" id="fu-scale" min="0.25" max="3" step="0.25" value="${this.scale}"/><span class="sub" id="fu-scale-v" style="width:44px;text-align:right">${fmt(this.scale, 2)}</span></div>
      <label class="chk"><input type="checkbox" id="fu-signed" ${this.signed ? "checked" : ""}/> Con signo (+ inicial por fuera del posterior)</label>
      <div class="fu-legend" style="background:${legendGradient(this.signed)}"></div>
      <div class="row sub"><span class="grow">${this.signed ? `−${fmt(this.scale, 2)}` : "0"}</span>${this.signed ? "<span>0</span>" : ""}<span class="grow" style="text-align:right">${this.signed ? "+" : ""}${fmt(this.scale, 2)} mm</span></div>
      ${st ? `<div class="sub">Distancia media ${fmt(st.mean)} mm · máxima ${fmt(st.max)} mm · ≤0,25 mm: ${fmt(st.within.d025, 0)} % · ≤0,5 mm: ${fmt(st.within.d05, 0)} %</div>` : ""}`;
  }

  private rowsHtml(seg: boolean): string {
    const body = this.rows
      ? `<div class="fu-wrap"><table class="fu-tab"><thead><tr>${CSV_HEAD.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead><tbody>${movementRows(this.rows)
          .map((r) => `<tr class="q-${r[8]}">${r.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`)
          .join("")}</tbody></table></div>
        <p class="sub">Los movimientos están medidos en los ejes de cada diente (mesial, vestibular, extrusión). «Dudosa»: el diente no apoya bien en el escaneo posterior; revisalo a ojo.</p>
        <div class="row"><button class="btn small" id="fu-csv">Exportar tabla (CSV)</button></div>`
      : "";
    return `<h3>5. Movimiento por diente</h3>
      <div class="row"><button class="btn small primary" id="fu-calc" ${seg && !this.busy ? "" : "disabled"}>Calcular movimientos</button></div>
      ${seg ? "" : '<div class="sub">Necesita la arcada segmentada (herramienta «Segmentar»).</div>'}${body}`;
  }

  private bind(): void {
    const h = this.d.host;
    bindGuide(h, "seguimiento", this.d.rerender);
    const q = <T extends HTMLElement>(s: string): T | null => h.querySelector<T>(s);
    const on = (s: string, fn: () => void): void => q(s)?.addEventListener("click", fn);
    h.querySelectorAll<HTMLButtonElement>("[data-farch]").forEach((b) =>
      b.addEventListener("click", () => {
        this.arch = b.dataset.farch as Arch;
        this.applyView();
        this.d.rerender();
      }),
    );
    const file = q<HTMLInputElement>("#fu-file");
    on("#fu-open", () => file?.click());
    file?.addEventListener("change", () => {
      const f = file.files?.[0];
      file.value = "";
      if (f) void this.openScan(f);
    });
    on("#fu-del", () => this.remove());
    on("#fu-pair", () => this.pairFlow());
    on("#fu-bypairs", () => this.alignPairs());
    on("#fu-clear", () => {
      this.pairs = [];
      this.d.rerender();
    });
    on("#fu-palate", () => this.palate());
    on("#fu-lasso", () => this.startZone());
    on("#fu-zgo", () => this.d.viewer.lassoClose());
    on("#fu-zback", () => this.d.viewer.lassoUndoPoint());
    on("#fu-zdone", () => this.stopZone());
    on("#fu-zclear", () => {
      this.zone = null;
      this.zoneKind = null;
      this.d.rerender();
    });
    on("#fu-zone", () => this.icpAlign(this.zonePoints(), "Por zona estable"));
    on("#fu-icp", () => this.icpAlign(this.archPoints(), "ICP sobre toda la arcada"));
    h.querySelectorAll<HTMLButtonElement>("[data-fview]").forEach((b) =>
      b.addEventListener("click", () => {
        this.view = b.dataset.fview as View;
        this.applyView();
        this.d.rerender();
      }),
    );
    q<HTMLInputElement>("#fu-scale")?.addEventListener("input", (e) => {
      this.scale = Number((e.target as HTMLInputElement).value);
      q("#fu-scale-v")!.textContent = fmt(this.scale, 2);
      if (this.values) this.d.viewer.setVertexColors(this.arch, distanceColors(this.values, this.scale, this.signed));
    });
    q<HTMLInputElement>("#fu-signed")?.addEventListener("change", (e) => {
      this.signed = (e.target as HTMLInputElement).checked;
      this.values = null;
      this.stats = null;
      this.applyView();
      this.d.rerender();
    });
    on("#fu-calc", () => this.computeRows());
    on("#fu-csv", () => void this.exportCsv());
  }
}
