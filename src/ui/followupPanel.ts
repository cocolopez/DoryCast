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
import { isoDate, parseISO } from "../analysis/timeline";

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
  /** Fecha del escaneo (YYYY-MM-DD); vacía si no se sabe. */
  date?: string;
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

/** Lo que se guarda en el caso: una entrada por arcada con escaneo posterior. */
export interface FollowupBundle {
  slots: FollowupState[];
  current?: Arch;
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

const ARCHES: Arch[] = ["upper", "lower"];

/** Estado de seguimiento de una arcada (la que no está en pantalla se guarda acá). */
interface Slot {
  name: string;
  date: string;
  raw: ArrayBuffer;
  bvh: MeshBVH | null;
  mif: Matrix4 | null;
  pairs: { a: Vec3; b: Vec3 }[];
  info: string;
  rows: ToothFollow[] | null;
  values: Float32Array | null;
  stats: DistanceStats | null;
  zone: number[] | null;
  zoneKind: "palatino" | "lazo" | null;
  view: View;
}

const fmt = (v: number, d = 2): string => v.toFixed(d).replace(".", ",");
const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const archName = (a: Arch): string => (a === "upper" ? "Superior" : "Inferior");

export class FollowupController {
  active = false;
  private arch: Arch = "upper";
  private name = "";
  /** Fecha del escaneo posterior (YYYY-MM-DD), por defecto la del archivo; editable. */
  private date = "";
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
  /** Lo hecho en la arcada que no está en pantalla. */
  private slots: Partial<Record<Arch, Slot>> = {};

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
    for (const a of ARCHES) {
      this.d.viewer.setFollowupVisible(a, false);
      this.d.restoreColors(a);
    }
    this.d.refreshVisibility();
  }

  /** Se abrió otro modelo o caso: los escaneos posteriores ya no corresponden. */
  reset(): void {
    this.stopZone();
    for (const a of ARCHES) {
      this.d.viewer.removeFollowup(a);
      this.d.restoreColors(a);
    }
    this.slots = {};
    this.clearFields();
  }

  private clearFields(): void {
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
    this.date = "";
    this.view = "both";
  }

  private capture(): Slot | undefined {
    if (!this.raw) return undefined;
    return { name: this.name, date: this.date, raw: this.raw, bvh: this.bvh, mif: this.mif, pairs: this.pairs, info: this.info, rows: this.rows, values: this.values, stats: this.stats, zone: this.zone, zoneKind: this.zoneKind, view: this.view };
  }

  private apply(sl: Slot | undefined): void {
    this.clearFields();
    if (!sl) return;
    Object.assign(this, { name: sl.name, date: sl.date, raw: sl.raw, bvh: sl.bvh, mif: sl.mif, pairs: sl.pairs, info: sl.info, rows: sl.rows, values: sl.values, stats: sl.stats, zone: sl.zone, zoneKind: sl.zoneKind, view: sl.view });
  }

  /** Pasa a trabajar con la otra arcada, conservando lo hecho en la actual. */
  private switchArch(a: Arch): void {
    if (a === this.arch) return;
    this.stopZone();
    this.d.viewer.clearMarkers();
    const cur = this.capture();
    if (cur) this.slots[this.arch] = cur;
    else delete this.slots[this.arch];
    this.d.restoreColors(this.arch);
    this.arch = a;
    this.apply(this.slots[a]);
    if (this.active) this.applyView();
    this.d.rerender();
  }

  // ---------- guardado en el caso ----------

  private stateOf(a: Arch, sl: Slot): FollowupState {
    return {
      arch: a, name: sl.name, date: sl.date || undefined, matrix: sl.mif ? sl.mif.toArray() : null, pairs: sl.pairs.map((p) => ({ a: [...p.a] as Vec3, b: [...p.b] as Vec3 })),
      info: sl.info, view: sl.view, scale: this.scale, signed: this.signed, rows: sl.rows, zoneKind: sl.zone ? sl.zoneKind : null,
    };
  }

  private allSlots(): [Arch, Slot][] {
    const cur = this.capture();
    const m: Partial<Record<Arch, Slot>> = { ...this.slots };
    if (cur) m[this.arch] = cur;
    else delete m[this.arch];
    return ARCHES.filter((a) => m[a]).map((a) => [a, m[a]!]);
  }

  /** Escaneos de seguimiento cargados con su fecha (para vincularlos con las citas). */
  scans(): { arch: Arch; name: string; date: string }[] {
    return this.allSlots().map(([a, sl]) => ({ arch: a, name: sl.name, date: sl.date }));
  }

  /** Estado de todas las arcadas con escaneo posterior (una entrada por arcada). */
  exportState(): FollowupBundle | undefined {
    const all = this.allSlots();
    return all.length ? { slots: all.map(([a, sl]) => this.stateOf(a, sl)), current: this.arch } : undefined;
  }

  /** Archivos grandes del seguimiento para guardar junto al caso (escaneos posteriores y zonas estables). */
  exportBlobs(): Record<string, Uint8Array> {
    const out: Record<string, Uint8Array> = {};
    for (const [a, sl] of this.allSlots()) {
      out[`seguimiento.modelo.${a}`] = new Uint8Array(sl.raw);
      if (sl.zone) {
        const z = Int32Array.from(sl.zone);
        out[`seguimiento.zona.${a}`] = new Uint8Array(z.buffer);
      }
    }
    return out;
  }

  /** `blob` devuelve un archivo guardado con el caso por su nombre. Acepta el formato de una sola arcada (versión anterior). */
  importState(s: FollowupBundle | FollowupState | undefined, blob: (key: string) => Uint8Array | undefined): void {
    this.reset();
    if (!s) return;
    const slots: { st: FollowupState; mk: string; zk: string }[] = "slots" in s
      ? s.slots.map((st) => ({ st, mk: `seguimiento.modelo.${st.arch}`, zk: `seguimiento.zona.${st.arch}` }))
      : [{ st: s, mk: "seguimiento.modelo", zk: "seguimiento.zona" }];
    const cur = "slots" in s && s.current ? s.current : slots[0]?.st.arch;
    for (const { st, mk, zk } of slots) {
      const rawBytes = blob(mk);
      if (!rawBytes) continue;
      try {
        this.arch = st.arch;
        this.clearFields();
        const raw = rawBytes.buffer.slice(rawBytes.byteOffset, rawBytes.byteOffset + rawBytes.byteLength) as ArrayBuffer;
        this.install(raw, st.name);
        this.date = parseISO(st.date ?? "") ? st.date! : "";
        this.mif = st.matrix ? new Matrix4().fromArray(st.matrix) : null;
        this.pairs = st.pairs ?? [];
        this.info = st.info ?? "";
        this.view = st.view ?? "both";
        this.scale = st.scale ?? 2;
        this.signed = !!st.signed;
        this.rows = st.rows ?? null;
        const zb = blob(zk);
        const zone = zb ? new Int32Array(zb.buffer.slice(zb.byteOffset, zb.byteOffset + zb.byteLength)) : null;
        const nv = this.d.viewer.getGeometry(this.arch)?.getAttribute("position").count ?? 0;
        if (zone && st.zoneKind && zone.length && zone.every((i) => i >= 0 && i < nv)) {
          this.zone = [...zone];
          this.zoneKind = st.zoneKind;
        }
        if (this.mif) this.d.viewer.setFollowupPose(this.arch, displayPose(this.mif));
        this.d.viewer.setFollowupVisible(this.arch, false);
        this.slots[st.arch] = this.capture()!;
      } catch (e) {
        this.d.status(`No se pudo abrir el escaneo posterior guardado (${archName(st.arch)}): ${(e as Error).message}`);
        this.d.viewer.removeFollowup(st.arch);
      }
    }
    this.clearFields();
    this.arch = cur ?? "upper";
    this.apply(this.slots[this.arch]);
    delete this.slots[this.arch];
  }

  // ---------- datos para el informe y el CSV ----------

  /** Datos de informe de todas las arcadas con seguimiento alineado. */
  reportAll(): FollowupReport[] {
    const start = this.arch;
    const out: FollowupReport[] = [];
    for (const [a] of this.allSlots()) {
      this.switchArch(a);
      const r = this.reportData();
      if (r) out.push(r);
    }
    this.switchArch(start);
    return out;
  }

  private reportData(): FollowupReport | null {
    if (!this.raw || !this.mif) return null;
    this.ensureMap();
    const rep: FollowupReport = {
      arch: archName(this.arch), scan: this.name + (this.date ? ` (${this.date.split("-").reverse().join("/")})` : ""), info: this.info, scale: this.scale, signed: this.signed, stats: this.stats,
      rows: this.rows ? movementRows(this.rows) : [],
    };
    if (this.values) {
      const v = this.d.viewer;
      const other: Arch = this.arch === "upper" ? "lower" : "upper";
      const wasOther = v.isVisible(other), wasThis = v.isVisible(this.arch);
      v.setVisible(other, false);
      v.setVisible(this.arch, true);
      v.setFollowupVisible(this.arch, false);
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
    this.d.viewer.setFollowup(this.arch, model.geometry);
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
      // la fecha del archivo es, casi siempre, la del escaneo (se puede corregir)
      this.date = file.lastModified ? isoDate(new Date(file.lastModified)) : "";
      this.view = "both";
      this.d.viewer.setFollowupPose(this.arch, new Matrix4());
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
    v.setFollowupPose(this.arch, this.mif ? displayPose(this.mif) : new Matrix4());
    if (this.view === "map" && !this.mif) this.view = "both";
    // Se ve sólo la arcada elegida (la otra tapa el escaneo posterior).
    const other: Arch = this.arch === "upper" ? "lower" : "upper";
    v.setVisible(other, false);
    v.setFollowupVisible(other, false);
    this.d.restoreColors(other);
    v.setVisible(this.arch, this.view !== "follow");
    v.setFollowupVisible(this.arch, this.raw !== null && (this.view === "follow" || this.view === "both"));
    v.setFollowupOpacity(this.arch, this.view === "follow" ? 1 : 0.6);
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
    v.setFollowupPose(this.arch, new Matrix4());
    v.setFollowupVisible(this.arch, false);
    v.setVisible(this.arch, true);
    this.d.pick({
      label: "Punto en el escaneo inicial",
      hint: "Elegí un punto fácil de reconocer (cúspide, borde incisal, rugas palatinas).",
      onCancel: restore,
      onDone: (a) => {
        v.setVisible(this.arch, false);
        v.setFollowupVisible(this.arch, true);
        v.setFollowupOpacity(this.arch, 1);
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
    v.setFollowupVisible(this.arch, false);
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
      .map((a) => `<button class="chip ${a === this.arch ? "sel" : ""}" data-farch="${a}" ${!this.d.viewer.has(a) || this.picking || this.busy ? "disabled" : ""}>${archName(a)}${a !== this.arch && this.slots[a] ? " •" : ""}</button>`)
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
      ${has ? `<div class="row"><span class="grow sub">Fecha del escaneo</span><input type="date" id="fu-date" value="${this.date}" style="width:150px"/></div>` : ""}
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
        this.switchArch(b.dataset.farch as Arch);
      }),
    );
    const file = q<HTMLInputElement>("#fu-file");
    on("#fu-open", () => file?.click());
    file?.addEventListener("change", () => {
      const f = file.files?.[0];
      file.value = "";
      if (f) void this.openScan(f);
    });
    q<HTMLInputElement>("#fu-date")?.addEventListener("change", (e) => {
      const v = (e.target as HTMLInputElement).value;
      this.date = parseISO(v) ? v : "";
      this.d.rerender();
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
