// Panel «CBCT»: carga de DICOM, cortes, superficie 3D, registro con los modelos y microtornillos.
// La lógica (lector, volumen, registro, tornillos) está en src/cbct/; acá solo hay interfaz y escena.

import { BufferAttribute, BufferGeometry, CapsuleGeometry, Group, Matrix4, Mesh, MeshBasicMaterial, MeshPhongMaterial, Quaternion, Raycaster, SphereGeometry, Vector2, Vector3 } from "three";
import type { MeshBVH } from "three-mesh-bvh";
import type { Arch } from "../loaders";
import type { Viewer } from "../viewer";
import { looksLikeDicom, parseDicomFrames, DicomSlice } from "../cbct/dicom";
import { initJ2k } from "../cbct/j2k";
import { initJls } from "../cbct/jls";
import { DEFAULT_ISO, ISO_DETAIL, buildIsosurface } from "../cbct/isosurface";
import { fitRigid, icp, rmsError } from "../cbct/registration";
import { errorColor, resumenError, withoutMetal } from "../cbct/errorMap";
import {
  DEFAULT_THRESHOLDS, SCREW_PRESETS, ScrewAnalysis, ScrewThresholds, ScrewState, analyzeScrew, perpendiculars, screwDirection, screwGeometry, screwTip,
} from "../cbct/screws";
import { upAxis } from "../cbct/special";
import { Plane, V3, Volume, WINDOWS, applyM, buildVolume, mprImage, obliqueImage, planeGeometry, sampleHU } from "../cbct/volume";
import { ScrewGuideSection } from "./screwGuidePanel";
import type { ScrewGuideReport, ScrewGuideState } from "./screwGuidePanel";
import type { IdbArch } from "../idb/placement";
import { RootInput, RootProximity, ToothRoot, estimateRoots, nearestRoot, refineRoots, rootSegments } from "../cbct/roots";
import { toBinaryStl } from "../export/stl";
import { rootMesh, shapeClearance, shapeRoot, type RootShape } from "../cbct/rootShape";
import { guideHtml, bindGuide } from "./guide";
import { SpecialCutsSection } from "./specialCuts";
import { NerveSection, type NerveState } from "./nerveSection";
import { CephCbctSection } from "./cephCbctSection";
import type { SpecialReport, SpecialState } from "./specialCuts";
import { CorticotomySection } from "./corticotomyPanel";
import type { CortReport, CortState } from "./corticotomyPanel";
import { clickSlop, isAndroid } from "./chrome";
import { GPU_MAX_DIM, GpuVolume } from "../cbct/gpuVolume";
import { VR_PRESETS } from "../cbct/volumeRender";
import { readFileBytes } from "./readFile";
import { openMultiView } from "./multiView";
import { openSliceViewer } from "./sliceViewer";
import type { Measure } from "../cbct/measure";
import { BIG_FILE, loadBigMultiframe } from "../cbct/bigDicom";

export interface CbctDeps {
  host: HTMLElement;
  viewer: Viewer;
  status(msg: string): void;
  rerender(): void;
  /** Cambió el volumen cargado (para el cartel de «abrí un modelo»). */
  volumeChanged?(): void;
  /** Dientes segmentados (para estimar las raíces); vacío si no hay segmentación. */
  roots(): RootInput[];
  /** Arcadas segmentadas listas para armar la guía quirúrgica (vacío si no hay segmentación). */
  guideArchs(): { arch: Arch; data: IdbArch }[];
  orderOf(arch: Arch): readonly number[];
  save(name: string, bytes: Uint8Array, description: string, ext: string, mime?: string): Promise<"saved" | "cancelled">;
  /** Entrega una telerradiografía generada (PNG) a la pestaña Cefalometría, con su escala. */
  sendToCeph?(png: Uint8Array, name: string, mmPerPx: number): Promise<void>;
}

interface Delta { tx: number; ty: number; tz: number; rx: number; ry: number; rz: number }
const ZERO: Delta = { tx: 0, ty: 0, tz: 0, rx: 0, ry: 0, rz: 0 };
type Mode = "idle" | "pairModel" | "pairCbct" | "screw" | "relocate";

export interface CbctState {
  base: number[];
  delta: Delta;
  screws: ScrewState[];
  nextId: number;
  volume?: string;
  thresholds?: ScrewThresholds;
  /** Raíces estimadas: ver en 3D y afinar con el CBCT. */
  roots?: { show: boolean; refine: boolean };
  guide?: ScrewGuideState;
  cort?: CortState;
  special?: SpecialState;
  /** Conducto mandibular y agujero mentoniano. */
  nerve?: NerveState;
}

const fmt = (v: number, d = 1): string => v.toFixed(d).replace(".", ",");
const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const PLANES: { id: Plane; label: string }[] = [
  { id: "sagittal", label: "Sagital" },
  { id: "coronal", label: "Coronal" },
  { id: "axial", label: "Axial" },
];
const CANVAS_PX = 156;

export class CbctController {
  active = false;
  vol: Volume | null = null;
  /** Mediciones del visor de cortes (de este volumen; no se guardan en el caso). */
  private sliceMeasures: Measure[] = [];
  volName = "";
  private anchor = new Group();
  private reg = new Group();
  private iso: Mesh | null = null;
  /** Volumen en la GPU (alta calidad) dentro de la escena 3D. */
  private gpu: GpuVolume | null = null;
  private gpuOn = false;
  private gpuPreset = "hueso";
  private gpuOpacity = 1;
  private gpuShift = 0;
  private gpuQuality = 1;
  private gpuInfo = "";
  private isoInfo = "";
  private isoThreshold = DEFAULT_ISO.threshold;
  private isoOpacity = 1;
  private isoDetail = "normal";
  private show3d = true;
  private busy = false;
  private lastMsg = "";
  private cursor: V3 = [0, 0, 0];
  private win = "hueso";
  private base = new Matrix4();
  private delta: Delta = { ...ZERO };
  private pairs: { model: V3; cbct: V3 }[] = [];
  private pendingModel: V3 | null = null;
  private regInfo = "";
  /** Registro: ignorar zonas metálicas (HU por encima del umbral) y mapa de error sobre la superficie. */
  private ignoreMetal = true;
  private metalHU = 3000;
  private errMapOn = false;
  private errInfo = "";
  private mode: Mode = "idle";
  private screws: ScrewState[] = [];
  private nextId = 1;
  private selected: number | null = null;
  private screwMeshes = new Map<number, Mesh>();
  private markers = new Group();
  private preset = "1.6x8";
  private analysis: ScrewAnalysis | null = null;
  private rootNear: RootProximity | null = null;
  /** Raíces: ver en 3D y afinar con el CBCT (no se guardan en el caso). */
  private rootShow = false;
  private rootRefine = false;
  private rootShapes: RootShape[] = [];
  private rootShapeInfo = "";
  private rootShapeKey = "";
  private regKey(): string { return JSON.stringify(this.regMatrix().elements.map((x) => Math.round(x * 1000))); }
  private rootCache: { key: string; roots: ToothRoot[] } | null = null;
  private readonly rootAnchor = new Group();
  private th: ScrewThresholds = { ...DEFAULT_THRESHOLDS };
  private downX = 0;
  private downY = 0;
  private readonly ray = new Raycaster();
  private readonly guide: ScrewGuideSection;
  private readonly cort: CorticotomySection;
  private readonly special: SpecialCutsSection;
  private readonly nerve: NerveSection;
  private readonly cephCbct: CephCbctSection;

  constructor(private d: CbctDeps) {
    this.guide = new ScrewGuideSection({
      viewer: d.viewer,
      status: d.status,
      rerender: d.rerender,
      screws: () =>
        this.screws.map((s) => {
          const e = this.toModel(s.entry), t = this.toModel(screwTip(s));
          const v: V3 = [t[0] - e[0], t[1] - e[1], t[2] - e[2]];
          const l = Math.hypot(...v) || 1;
          const rp = this.rootProximity(s);
          const warning = rp && rp.mm < 1 ? `la raíz del ${rp.fdi} (estimada) queda a ${rp.mm.toFixed(1).replace(".", ",")} mm del recorrido${rp.mm < 0 ? " (se cruzan)" : ""}; verificá en los cortes.` : undefined;
          return { id: s.id, name: s.name, diameter: s.diameter, length: s.length, entry: e, dir: [v[0] / l, v[1] / l, v[2] / l] as V3, warning };
        }),
      archs: () => d.guideArchs(),
      save: d.save,
    });
    this.cort = new CorticotomySection({
      viewer: d.viewer,
      status: d.status,
      rerender: d.rerender,
      archs: () => d.guideArchs(),
      orderOf: (a) => d.orderOf(a),
      roots: () => this.currentRoots(),
      cortex: () => {
        const vol = this.vol;
        if (!vol) return null;
        const inv = this.regMatrix().clone().invert();
        const v = new Vector3();
        return { sample: (p: V3) => { v.set(p[0], p[1], p[2]).applyMatrix4(inv); return sampleHU(vol, [v.x, v.y, v.z]); }, bone: this.th.bone, cortical: this.th.cortical };
      },
      save: d.save,
    });
    this.special = new SpecialCutsSection({
      vol: () => this.vol,
      win: () => this.win,
      status: d.status,
      rerender: d.rerender,
      archCurve: () => this.archCurve(),
      save: d.save,
    });
    this.cephCbct = new CephCbctSection({
      vol: () => this.vol,
      cursor: () => this.cursor,
      status: d.status,
      rerender: d.rerender,
      redraw: () => this.drawAll(),
      sendToCeph: d.sendToCeph ?? (async () => undefined),
    });
    this.nerve = new NerveSection({
      vol: () => this.vol,
      cursor: () => (this.vol ? applyM(this.vol.toPatient, this.cursor) : null),
      screws: () => this.screws.map((s) => ({ name: s.name, entry: s.entry, tip: screwTip(s), radius: s.diameter / 2 })),
      anchor: this.reg,
      status: d.status,
      rerender: d.rerender,
      save: d.save,
    });
    this.reg.matrixAutoUpdate = false;
    this.anchor.add(this.reg);
    this.reg.add(this.markers);
    d.viewer.group.add(this.anchor);
    d.viewer.group.add(this.rootAnchor);
    this.anchor.visible = false;
    d.viewer.beforeRender.push(() => {
      const a = (["upper", "lower"] as Arch[]).find((x) => d.viewer.has(x));
      if (a) { this.anchor.position.copy(d.viewer.archOffset(a)); this.rootAnchor.position.copy(d.viewer.archOffset(a)); }
    });
    const el = d.viewer.renderer.domElement;
    el.addEventListener("pointerdown", (e) => {
      this.downX = e.clientX;
      this.downY = e.clientY;
    });
    el.addEventListener("pointerup", (e) => this.onPointerUp(e));
  }

  // ---------- ciclo de vida ----------

  enter(): void {
    this.active = true;
    this.guide.setActive(true);
    this.cort.setActive(true);
    this.updateAnchor();
  }

  leave(): void {
    this.active = false;
    this.guide.setActive(false);
    this.cort.setActive(false);
    this.mode = "idle";
    this.d.viewer.renderer.domElement.style.cursor = "grab";
    // Fuera de la herramienta se sigue viendo lo ya colocado (tornillos y superficie) mientras esté activada la vista 3D.
    this.updateAnchor();
  }

  private disposeGpu(): void {
    if (!this.gpu) return;
    this.reg.remove(this.gpu.mesh);
    this.gpu.dispose();
    this.gpu = null;
  }

  /** Crea (si hace falta) o actualiza el volumen en la GPU según las opciones del panel. */
  private syncGpu(): void {
    if (!this.vol || !this.gpuOn) {
      this.updateAnchor();
      return;
    }
    let framed = false;
    try {
      if (!this.gpu) {
        const t0 = performance.now();
        this.gpu = new GpuVolume(this.vol, isAndroid() ? GPU_MAX_DIM.celular : GPU_MAX_DIM.escritorio);
        this.reg.add(this.gpu.mesh);
        const [x, y, z] = this.gpu.dims;
        this.gpuInfo = `Volumen en la GPU: ${x}×${y}×${z} (${((performance.now() - t0) / 1000).toFixed(1)} s).`;
        framed = true;
      }
      this.gpu.setPreset(this.gpuPreset, this.gpuShift);
      this.gpu.setOpacity(this.gpuOpacity);
      this.gpu.setQuality(this.gpuQuality);
      if (framed) this.d.viewer.frameObject(this.gpu.mesh);
    } catch (e) {
      this.gpuOn = false;
      this.disposeGpu();
      this.gpuInfo = `No se pudo mostrar el volumen en la GPU: ${(e as Error).message}`;
    }
    this.updateAnchor();
  }

  /**
   * Qué se ve de lo del CBCT en la escena 3D. Cada cosa tiene su propio interruptor y no depende de las otras:
   * la superficie (malla) con «Ver superficie», el volumen de alta calidad con «Ver volumen 3D», y los tornillos siempre.
   * Los marcadores del registro solo se ven mientras está abierta la herramienta.
   */
  private updateAnchor(): void {
    if (this.iso) this.iso.visible = this.show3d;
    if (this.gpu) this.gpu.mesh.visible = this.gpuOn;
    const capas = (this.iso !== null && this.show3d) || (this.gpu !== null && this.gpuOn) || this.screws.length > 0;
    this.anchor.visible = capas || (this.active && this.vol !== null);
  }

  /** Quita el volumen y todo lo que depende de él (para «Nuevo caso»). */
  clearVolume(): void {
    this.disposeGpu();
    this.gpuOn = false;
    this.gpuInfo = "";
    if (this.iso) { this.reg.remove(this.iso); this.iso.geometry.dispose(); this.iso = null; }
    this.isoInfo = "";
    this.vol = null;
    this.volName = "";
    this.base = new Matrix4();
    this.delta = { ...ZERO };
    this.applyReg();
    this.analysis = null;
    this.anchor.visible = false;
    this.d.volumeChanged?.();
    this.d.rerender();
  }

  /** Se abrió otro modelo: el volumen sigue (es del paciente), pero hay que volver a centrarlo si no había registro. */
  reset(): void {
    this.pairs = [];
    this.pendingModel = null;
    this.markers.clear();
    this.guide.reset();
    this.cort.reset();
    this.special.reset();
    this.nerve.reset();
    this.cephCbct.reset();
    this.rootShapes = []; this.rootShapeInfo = "";
  }

  // ---------- estado del caso ----------

  exportState(): CbctState | undefined {
    if (!this.vol && this.screws.length === 0 && !this.cort.exportState() && !this.special.exportState() && !this.nerve.exportState()) return undefined;
    return { base: this.base.toArray(), delta: { ...this.delta }, screws: this.screws.map((s) => ({ ...s })), nextId: this.nextId, volume: this.volName || undefined, thresholds: { ...this.th }, roots: { show: this.rootShow, refine: this.rootRefine }, guide: this.guide.exportState(), cort: this.cort.exportState(), special: this.special.exportState(), nerve: this.nerve.exportState() };
  }

  importState(s: CbctState | undefined): void {
    this.screws = [];
    this.selected = null;
    for (const m of this.screwMeshes.values()) this.dropMesh(m);
    this.screwMeshes.clear();
    this.analysis = null;
    this.guide.importState(undefined);
    this.cort.importState(undefined);
    this.special.importState(undefined);
    this.nerve.importState(undefined);
    if (!s) return;
    this.base.fromArray(s.base);
    this.delta = { ...ZERO, ...s.delta };
    this.screws = s.screws.map((x) => ({ ...x }));
    this.nextId = s.nextId ?? this.screws.length + 1;
    this.th = { ...DEFAULT_THRESHOLDS, ...(s.thresholds ?? {}) };
    this.rootShow = !!s.roots?.show;
    this.rootRefine = !!s.roots?.refine;
    this.guide.importState(s.guide);
    this.cort.importState(s.cort);
    this.special.importState(s.special);
    this.nerve.importState(s.nerve);
    this.applyReg();
    for (const sc of this.screws) this.addScrewMesh(sc);
    this.updateAnchor();
  }

  // ---------- carga del volumen ----------

  /** Abre los archivos DICOM de una carpeta (o un multiframe grande) como CBCT. */
  openDicomFiles(files: File[]): Promise<void> { return this.loadFiles(files); }

  private async loadFiles(files: File[]): Promise<void> {
    const nombre = files[0]?.webkitRelativePath?.split("/")[0] || files[0]?.name || "CBCT";
    if (this.busy) return;
    this.busy = true;
    try {
      const slices: DicomSlice[] = [];
      let skipped = 0, firstError = "";
      await Promise.all([initJ2k(), initJls()]).catch(() => { /* si falla, solo se pierden JPEG 2000 / JPEG-LS y el mensaje lo dirá */ });
      const bigNotes: string[] = [];
      if (files.length === 1 && files[0].size > BIG_FILE) {
        // Un solo archivo enorme (multiframe): se lee corte por corte y se reduce para que entre en memoria.
        const big = await loadBigMultiframe(files[0], (b) => readFileBytes(b), (d, t) => { this.msg(`Leyendo cortes… ${d} de ${t}`); return undefined; });
        if (big) { slices.push(...big.slices); bigNotes.push(...big.notes); files = []; }
      }
      for (let n = 0; n < files.length; n++) {
        const f = files[n];
        if (n % 5 === 0) {
          this.msg(`Leyendo cortes… ${n} de ${files.length}`);
          await new Promise((r) => setTimeout(r, 0));
        }
        try {
          const buf = await readFileBytes(f);
          if (!looksLikeDicom(buf)) { skipped++; continue; }
          slices.push(...parseDicomFrames(buf, f.name));
        } catch (e) {
          if (!firstError) firstError = (e as Error).message;
          skipped++;
        }
      }
      if (slices.length < 2) throw new Error(firstError || "no encontré cortes DICOM (se necesitan al menos 2).");
      this.msg("Armando el volumen…");
      await new Promise((r) => setTimeout(r, 0));
      const vol = buildVolume(slices);
      this.setVolume(vol, nombre);
      const notes = [...bigNotes, ...vol.warnings];
      if (skipped) notes.push(`${skipped} archivos no se pudieron leer${firstError ? ` (${firstError})` : ""}`);
      this.msg(`Volumen cargado: ${vol.nx}×${vol.ny}×${vol.nz} vóxeles.${notes.length ? " Avisos: " + notes.join(" · ") : ""}`);
    } catch (e) {
      this.msg(`No se pudo cargar el CBCT: ${(e as Error).message}`);
    } finally {
      this.busy = false;
      this.d.rerender();
    }
  }

  private setVolume(vol: Volume, name: string): void {
    this.vol = vol;
    this.sliceMeasures = [];
    this.volName = name;
    this.cursor = [Math.floor(vol.nx / 2), Math.floor(vol.ny / 2), Math.floor(vol.nz / 2)];
    if (this.iso) { this.reg.remove(this.iso); this.iso.geometry.dispose(); this.iso = null; }
    this.isoInfo = "";
    this.disposeGpu();
    this.gpuInfo = "";
    // Si no había un registro guardado (caso abierto), se centra el volumen sobre los modelos.
    if (this.base.equals(new Matrix4()) && this.screws.length === 0) this.centerOnModels();
    this.applyReg();
    this.analysis = null;
    this.d.volumeChanged?.();
  }

  private modelCenter(): Vector3 | null {
    const box = { min: new Vector3(Infinity, Infinity, Infinity), max: new Vector3(-Infinity, -Infinity, -Infinity) };
    let any = false;
    for (const a of ["upper", "lower"] as Arch[]) {
      const g = this.d.viewer.getGeometry(a);
      if (!g) continue;
      g.computeBoundingBox();
      box.min.min(g.boundingBox!.min);
      box.max.max(g.boundingBox!.max);
      any = true;
    }
    return any ? box.min.add(box.max).multiplyScalar(0.5) : null;
  }

  private volumeCenter(): Vector3 {
    const v = this.vol;
    return v ? new Vector3((v.min[0] + v.max[0]) / 2, (v.min[1] + v.max[1]) / 2, (v.min[2] + v.max[2]) / 2) : new Vector3();
  }

  /** Punto de partida del registro: el centro del volumen sobre el centro de los modelos (sin girar). */
  private centerOnModels(): void {
    const c = this.modelCenter();
    this.base = new Matrix4();
    if (c) {
      const v = this.volumeCenter();
      this.base.makeTranslation(c.x - v.x, c.y - v.y, c.z - v.z);
    }
    this.delta = { ...ZERO };
  }

  // ---------- registro ----------

  /** Matriz final paciente → modelo: ajuste fino (alrededor del centro del volumen) sobre la base. */
  regMatrix(): Matrix4 {
    const c = this.volumeCenter().applyMatrix4(this.base);
    const d = this.delta;
    const r = new Matrix4().makeRotationFromEuler({ x: (d.rx * Math.PI) / 180, y: (d.ry * Math.PI) / 180, z: (d.rz * Math.PI) / 180, order: "XYZ" } as never);
    const m = new Matrix4().makeTranslation(c.x + d.tx, c.y + d.ty, c.z + d.tz).multiply(r).multiply(new Matrix4().makeTranslation(-c.x, -c.y, -c.z));
    return m.multiply(this.base);
  }

  private applyReg(): void {
    this.reg.matrix.copy(this.regMatrix());
    this.reg.matrixWorldNeedsUpdate = true;
    if (this.rootShow) {
      // con las raíces visibles se rehacen al terminar de mover (el afinado recorre el volumen)
      if (this.rootTimer) clearTimeout(this.rootTimer);
      this.rootTimer = setTimeout(() => this.refreshRootMeshes(), 300);
    }
    if (this.errMapOn) {
      if (this.errTimer) clearTimeout(this.errTimer);
      this.errTimer = setTimeout(() => { this.updateErrorMap(); this.d.rerender(); }, 500);
    }
  }
  private errTimer: ReturnType<typeof setTimeout> | null = null;
  private rootTimer: ReturnType<typeof setTimeout> | null = null;

  /** Reparte la transformación calculada en base + ajuste fino en cero. */
  private setBase(M: Matrix4): void {
    this.base = M.clone();
    this.delta = { ...ZERO };
    this.applyReg();
  }

  private pairsPatient(): V3[] { return this.pairs.map((p) => p.cbct); }
  private pairsModel(): V3[] { return this.pairs.map((p) => p.model); }

  private computeFromPairs(): void {
    if (this.pairs.length < 3) return this.msg("Hacen falta al menos 3 pares de puntos.");
    try {
      const M = fitRigid(this.pairsPatient(), this.pairsModel());
      this.setBase(M);
      this.regInfo = `Registro por ${this.pairs.length} pares: error medio ${fmt(rmsError(M, this.pairsPatient(), this.pairsModel()), 2)} mm.`;
    } catch (e) {
      this.regInfo = (e as Error).message;
    }
    this.d.rerender();
  }

  private refineIcp(): void {
    if (!this.iso) return this.msg("Primero generá la superficie 3D (el ICP usa la superficie del CBCT).");
    const target = (["upper", "lower"] as Arch[]).map((a) => this.d.viewer.getGeometry(a)).filter((g): g is BufferGeometry => !!g);
    if (!target.length) return this.msg("Cargá al menos un modelo de escaneo.");
    const pos = this.iso.geometry.getAttribute("position").array as ArrayLike<number>;
    const pts: V3[] = [];
    const stride = Math.max(1, Math.floor(pos.length / 3 / 4000));
    for (let i = 0; i < pos.length / 3; i += stride) pts.push([pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]]);
    let usable = pts, dropped = 0;
    if (this.ignoreMetal && this.vol) {
      const vol = this.vol;
      usable = withoutMetal(pts, (p) => sampleHU(vol, p), this.metalHU);
      dropped = pts.length - usable.length;
      if (usable.length < 200) { usable = pts; dropped = 0; } // casi todo es «metal»: el umbral no sirve para este estudio
    }
    let best: { rms: number; m: Matrix4; used: number } | null = null;
    for (const g of target) {
      const bvh = (g as unknown as { boundsTree: MeshBVH }).boundsTree;
      if (!bvh) continue;
      const r = icp(usable, bvh, this.regMatrix(), { maxDist: 2.5, trim: 0.5, iterations: 40 });
      if (!best || r.rms < best.rms) best = { rms: r.rms, m: r.matrix, used: r.used };
    }
    if (!best || !isFinite(best.rms)) return this.msg("El ICP no encontró superficie en común: acercá primero el CBCT a los modelos (pares de puntos o ajuste fino).");
    this.setBase(best.m);
    this.regInfo = `ICP: error medio ${fmt(best.rms, 2)} mm con el ${fmt(best.used * 100, 0)} % de los puntos${dropped ? ` (se ignoraron ${fmt((dropped / pts.length) * 100, 0)} % por metal)` : ""}. Revisalo en 3D: solo mejora un registro que ya está cerca.`;
    this.d.rerender();
  }

  /** Pinta la superficie del CBCT según la distancia a los modelos (verde = calza, rojo = lejos); lo que está lejos de los modelos queda gris. */
  private updateErrorMap(): void {
    if (!this.iso) return;
    const geo = this.iso.geometry, mat = this.iso.material as MeshPhongMaterial;
    if (!this.errMapOn) {
      geo.deleteAttribute("color");
      mat.vertexColors = false;
      mat.needsUpdate = true;
      this.errInfo = "";
      return;
    }
    const bvhs = (["upper", "lower"] as Arch[]).map((a) => (this.d.viewer.getGeometry(a) as unknown as { boundsTree?: MeshBVH } | null)?.boundsTree).filter((b): b is MeshBVH => !!b);
    if (!bvhs.length) { this.errInfo = "Cargá un modelo para ver el mapa de error."; return; }
    const pos = geo.getAttribute("position");
    const col = new Float32Array(pos.count * 3);
    const M = this.regMatrix();
    const tgt = { point: new Vector3(), distance: 0, faceIndex: 0 };
    const p = new Vector3();
    const dists: number[] = [];
    for (let i = 0; i < pos.count; i++) {
      p.fromBufferAttribute(pos, i).applyMatrix4(M);
      let d = Infinity;
      for (const b of bvhs) { const h = b.closestPointToPoint(p, tgt as never, 0, 3); if (h && h.distance < d) d = h.distance; }
      if (d === Infinity) { col[3 * i] = col[3 * i + 1] = col[3 * i + 2] = 0.72; continue; }
      const c = errorColor(d);
      col[3 * i] = c[0]; col[3 * i + 1] = c[1]; col[3 * i + 2] = c[2];
      dists.push(d);
    }
    geo.setAttribute("color", new BufferAttribute(col, 3));
    mat.vertexColors = true;
    mat.needsUpdate = true;
    const r = resumenError(dists);
    this.errInfo = r.n ? `Distancia entre la superficie del CBCT y los modelos (zona en común, ${r.n} puntos): media ${fmt(r.media, 2)} mm, el 95 % por debajo de ${fmt(r.p95, 2)} mm. Verde ≤ 0,3 mm, rojo ≥ 1,5 mm, gris = fuera de los modelos.` : "La superficie no está a menos de 3 mm de los modelos: acercalos primero.";
  }

  private markerAt(parent: Group, p: V3, color: string): void {
    const m = new Mesh(new SphereGeometry(0.6, 12, 8), new MeshPhongMaterial({ color }));
    m.position.set(p[0], p[1], p[2]);
    m.renderOrder = 5;
    (m.material as MeshPhongMaterial).depthTest = false;
    parent.add(m);
  }

  private refreshMarkers(): void {
    for (const c of [...this.markers.children]) { this.markers.remove(c); (c as Mesh).geometry.dispose(); }
    for (const p of this.pairs) this.markerAt(this.markers, p.cbct, "#0561FD");
    if (this.pendingModel) { /* el punto del modelo pendiente se muestra en el ancla (coordenadas del modelo) */ }
  }
  private modelMarkers = new Group();
  private refreshModelMarkers(): void {
    if (!this.modelMarkers.parent) this.anchor.add(this.modelMarkers);
    for (const c of [...this.modelMarkers.children]) { this.modelMarkers.remove(c); (c as Mesh).geometry.dispose(); }
    for (const p of this.pairs) this.markerAt(this.modelMarkers, p.model, "#FEC605");
    if (this.pendingModel) this.markerAt(this.modelMarkers, this.pendingModel, "#FEC605");
  }

  // ---------- superficie 3D ----------

  private async buildSurface(): Promise<void> {
    if (!this.vol || this.busy) return;
    this.busy = true;
    const t0 = performance.now();
    try {
      const det = ISO_DETAIL[this.isoDetail] ?? ISO_DETAIL.normal;
      const vx = Math.min(this.vol.sx, this.vol.sy, this.vol.sz);
      const step = det.mm > 0 ? Math.max(1, Math.round(det.mm / vx)) : 1;
      const r = await buildIsosurface(this.vol, { ...DEFAULT_ISO, ...det.opt, step, threshold: this.isoThreshold }, (f) => this.msg(`Generando la superficie… ${Math.round(f * 100)} %`));
      if (this.iso) { this.reg.remove(this.iso); this.iso.geometry.dispose(); this.iso = null; }
      if (!r) {
        this.isoInfo = "Con ese umbral no hay superficie: probá con uno más bajo.";
      } else {
        const g = new BufferGeometry();
        g.setAttribute("position", new BufferAttribute(Float32Array.from(r.positions), 3));
        g.setIndex(r.index);
        g.computeVertexNormals();
        (g as unknown as { computeBoundsTree(): void }).computeBoundsTree();
        this.iso = new Mesh(g, new MeshPhongMaterial({ color: "#e9e2cf", shininess: 25, specular: 0x222222, transparent: this.isoOpacity < 1, opacity: this.isoOpacity }));
        this.reg.add(this.iso);
        if (this.errMapOn) this.updateErrorMap();
        this.isoInfo = `Superficie lista: ${r.triangles.toLocaleString("es-AR")} triángulos (1 de cada ${r.step} vóxeles) · ${((performance.now() - t0) / 1000).toFixed(1)} s.`;
        this.msg(this.isoInfo);
        this.show3d = true; // al generar una superficie nueva se muestra
        this.updateAnchor();
        this.d.viewer.frameObject(this.iso);
      }
    } catch (e) {
      this.isoInfo = `Error: ${(e as Error).message}`;
      this.msg(this.isoInfo);
    } finally {
      this.busy = false;
      this.d.rerender();
    }
  }

  // ---------- selección con clic en el visor ----------

  private ndc(e: PointerEvent): Vector2 {
    const r = this.d.viewer.renderer.domElement.getBoundingClientRect();
    return new Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  }

  private onPointerUp(e: PointerEvent): void {
    if (!this.active || this.mode === "idle" || e.button !== 0) return;
    if (Math.hypot(e.clientX - this.downX, e.clientY - this.downY) > clickSlop(e)) return;
    const v = this.d.viewer;
    this.ray.setFromCamera(this.ndc(e), v.camera);
    (this.ray as unknown as { firstHitOnly: boolean }).firstHitOnly = true;
    if (this.mode === "pairModel") {
      const meshes = v.group.children.filter((c): c is Mesh => c instanceof Mesh && (c.name === "upper" || c.name === "lower") && c.visible);
      const hit = this.ray.intersectObjects(meshes, false)[0];
      if (!hit) return this.msg("No toqué ningún modelo: hacé clic sobre el escaneo.");
      const p = v.group.worldToLocal(hit.point.clone()).sub(hit.object.position);
      this.pendingModel = [p.x, p.y, p.z];
      this.mode = "pairCbct";
      this.refreshModelMarkers();
      this.msg("Ahora hacé clic en el MISMO punto sobre la superficie del CBCT.");
      this.d.rerender();
      return;
    }
    if (!this.iso) return this.msg("Primero generá la superficie 3D del CBCT.");
    const hit = this.ray.intersectObject(this.iso, false)[0];
    if (!hit || !hit.face) return this.msg("No toqué la superficie del CBCT: hacé clic sobre el hueso.");
    const lp = this.reg.worldToLocal(hit.point.clone());
    const p: V3 = [lp.x, lp.y, lp.z];
    if (this.mode === "pairCbct") {
      this.pairs.push({ model: this.pendingModel!, cbct: p });
      this.pendingModel = null;
      this.mode = "idle";
      this.refreshMarkers();
      this.refreshModelMarkers();
      this.msg(`Par ${this.pairs.length} agregado. ${this.pairs.length >= 3 ? "Ya podés calcular el registro." : "Marcá al menos 3 pares, bien repartidos."}`);
    } else {
      const n = hit.face.normal;
      const dir: V3 = [-n.x, -n.y, -n.z];
      const pr = SCREW_PRESETS.find((x) => x.id === this.preset) ?? SCREW_PRESETS[2];
      if (this.mode === "relocate" && this.selected !== null) {
        const s = this.screws.find((x) => x.id === this.selected)!;
        s.entry = p;
        s.dir0 = dir;
        s.tiltA = 0;
        s.tiltB = 0;
        this.refreshScrew(s);
      } else {
        const s: ScrewState = { id: this.nextId++, name: `T${this.screws.length + 1}`, diameter: pr.diameter, length: pr.length, entry: p, dir0: dir, tiltA: 0, tiltB: 0 };
        this.screws.push(s);
        this.addScrewMesh(s);
        this.selected = s.id;
      }
      this.mode = "idle";
      this.d.viewer.renderer.domElement.style.cursor = "grab";
      this.moveCursorTo(this.screws.find((x) => x.id === this.selected)!.entry);
      this.analysis = null;
      this.msg("Tornillo colocado. Ajustá la inclinación y mirá el recorrido en los cortes.");
    }
    this.d.rerender();
  }

  private setMode(m: Mode, text: string): void {
    this.mode = m;
    this.d.viewer.renderer.domElement.style.cursor = m === "idle" ? "grab" : "crosshair";
    this.msg(text);
    this.d.rerender();
  }

  // ---------- tornillos ----------

  private addScrewMesh(s: ScrewState): void {
    const g = screwGeometry(s);
    const geo = new BufferGeometry();
    geo.setAttribute("position", new BufferAttribute(Float32Array.from(g.positions), 3));
    geo.setIndex(g.index);
    geo.computeVertexNormals();
    const m = new Mesh(geo, new MeshPhongMaterial({ color: s.id === this.selected ? "#FEC605" : "#0561FD", shininess: 80, specular: 0x666666 }));
    m.userData.id = s.id;
    m.renderOrder = 3;
    this.reg.add(m);
    this.screwMeshes.set(s.id, m);
  }

  private dropMesh(m: Mesh): void {
    this.reg.remove(m);
    m.geometry.dispose();
    (m.material as MeshPhongMaterial).dispose();
  }

  private refreshScrew(s: ScrewState): void {
    const old = this.screwMeshes.get(s.id);
    if (old) this.dropMesh(old);
    this.addScrewMesh(s);
  }

  private colorScrews(): void {
    for (const [id, m] of this.screwMeshes) (m.material as MeshPhongMaterial).color.set(id === this.selected ? "#FEC605" : "#0561FD");
  }

  private selectedScrew(): ScrewState | null {
    return this.screws.find((s) => s.id === this.selected) ?? null;
  }

  private moveCursorTo(p: V3): void {
    if (!this.vol) return;
    const q = applyM(this.vol.fromPatient, p);
    this.cursor = [Math.max(0, Math.min(this.vol.nx - 1, Math.round(q[0]))), Math.max(0, Math.min(this.vol.ny - 1, Math.round(q[1]))), Math.max(0, Math.min(this.vol.nz - 1, Math.round(q[2])))];
  }

  private runAnalysis(): void {
    const s = this.selectedScrew();
    if (!this.vol || !s) { this.analysis = null; this.rootNear = null; return; }
    this.analysis = analyzeScrew(this.vol, s, this.th);
    this.rootNear = this.rootProximity(s);
  }

  /** Raíz estimada (a partir de las coronas segmentadas y el registro) más cercana al tornillo. */
  /** Raíces actuales: típicas por diente o, si se pidió, afinadas con los valores del CBCT. */
  private currentRoots(): ToothRoot[] {
    const est = estimateRoots(this.d.roots());
    if (!est.length || !this.rootRefine || !this.vol) return est;
    const m = this.regMatrix();
    const key = JSON.stringify([m.elements.map((x) => Math.round(x * 1000)), est.map((r) => r.end.map((x) => Math.round(x * 100))), this.volName]);
    if (this.rootCache?.key === key) return this.rootCache.roots;
    const inv = m.clone().invert();
    const vol = this.vol;
    const v = new Vector3();
    const roots = refineRoots(est, (p) => { v.set(p[0], p[1], p[2]).applyMatrix4(inv); return sampleHU(vol, [v.x, v.y, v.z]); });
    this.rootCache = { key, roots };
    return roots;
  }

  /** Mide la forma real de cada raíz en el CBCT (prototipo) y la muestra en 3D. */
  private modelRootShapes(): void {
    const vol = this.vol;
    if (!vol) return;
    const roots = this.currentRoots();
    if (!roots.length) { this.rootShapeInfo = "No hay raíces estimadas: segmentá y registrá los modelos primero."; this.rootShapes = []; return; }
    const inv = this.regMatrix().clone().invert();
    const v = new Vector3();
    const sample = (p: V3): number => { v.set(p[0], p[1], p[2]).applyMatrix4(inv); return sampleHU(vol, [v.x, v.y, v.z]); };
    this.rootShapeKey = this.regKey();
    this.rootShapes = roots.map((r) => shapeRoot(r, sample)).filter((s): s is RootShape => !!s);
    const fail = roots.length - this.rootShapes.length;
    const lines = this.rootShapes.map((s) => `${s.fdi}: ${fmt(s.volumeMm3 / 1000, 2)} cm³, radio ${fmt(s.meanRadius)} mm${s.reliability < 0.6 ? " ⚠ borde dudoso" : ""}`);
    this.rootShapeInfo = this.rootShapes.length
      ? `${this.rootShapes.length} raíces modeladas${fail ? ` (${fail} sin contraste suficiente: se dejó la cápsula)` : ""}.<br/>${lines.join("<br/>")}`
      : "Ninguna raíz tiene contraste suficiente en este estudio (metal, ruido o dientes fuera del campo).";
    this.rootShow = true;
    this.refreshRootMeshes();
  }

  private async exportRootShapes(): Promise<void> {
    if (!this.rootShapes.length) return;
    const res = await this.d.save("raices_cbct.stl", toBinaryStl(this.rootShapes.map(rootMesh), "DoryCast raices CBCT"), "Modelo STL", ".stl", "model/stl");
    if (res === "saved") this.d.status("Raíces exportadas (mismo sistema de coordenadas que los modelos).");
  }

  /** Dibuja las raíces como cápsulas semitransparentes (ámbar = típica, verde = afinada con el CBCT). */
  /** ¿Se ven las raíces estimadas en 3D? (lista «Qué se ve» del visor) */
  rootsShown(): boolean { return this.rootShow; }
  setRootsShown(on: boolean): void { this.rootShow = on; this.refreshRootMeshes(); }

  private refreshRootMeshes(): void {
    for (const c of [...this.rootAnchor.children]) { this.rootAnchor.remove(c); const m = c as Mesh; m.geometry.dispose(); (m.material as MeshBasicMaterial).dispose(); }
    this.rootAnchor.visible = this.rootShow;
    if (!this.rootShow) return;
    for (const r of this.currentRoots()) {
      const shape = this.rootShapeKey === this.regKey() ? this.rootShapes.find((s) => s.fdi === r.fdi) : undefined;
      if (shape) {
        const mm = rootMesh(shape);
        const g = new BufferGeometry();
        g.setAttribute("position", new BufferAttribute(mm.positions, 3));
        g.setIndex(new BufferAttribute(mm.index, 1));
        g.computeVertexNormals();
        this.rootAnchor.add(new Mesh(g, new MeshBasicMaterial({ color: "#0561FD", transparent: true, opacity: 0.5, depthWrite: false })));
        continue;
      }
      const mat = new MeshBasicMaterial({ color: r.refined ? "#2fbf71" : "#d9a441", transparent: true, opacity: 0.45, depthWrite: false });
      for (const [p, q] of rootSegments(r)) {
        const a = new Vector3(...p), b = new Vector3(...q);
        const len = a.distanceTo(b);
        const m = new Mesh(new CapsuleGeometry(r.radius, Math.max(0.1, len), 4, 12), mat);
        m.position.copy(a.clone().add(b).multiplyScalar(0.5));
        m.quaternion.copy(new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), b.clone().sub(a).normalize()));
        this.rootAnchor.add(m);
      }
    }
  }

  private rootProximity(s: ScrewState): RootProximity | null {
    const all = this.currentRoots();
    if (!all.length) return null;
    const entry = this.toModel(s.entry), tip = this.toModel(screwTip(s)), rad = s.diameter / 2;
    // los dientes con forma medida en el CBCT usan su grosor real; el resto, la cápsula
    const shaped = this.rootShapeKey === this.regKey() ? this.rootShapes : [];
    const byShape = new Set(shaped.map((x) => x.fdi));
    let best = nearestRoot(entry, tip, rad, all.filter((r) => !byShape.has(r.fdi)));
    for (const sh of shaped) {
      const mm = shapeClearance(entry, tip, rad, sh);
      if (!best || mm < best.mm) best = { fdi: sh.fdi, mm, refined: true, measured: true };
    }
    return best;
  }

  /** ¿Hay superficie generada del CBCT? (la usa la oclusión sin bucales) */
  hasSurface(): boolean { return !!this.iso && !!(this.iso.geometry as unknown as { boundsTree?: unknown }).boundsTree; }

  /** Superficie del CBCT (en coordenadas del paciente) y registro actual modelo → paciente, para ajustar las arcadas a ella. */
  surfaceForFit(): { bvh: MeshBVH; modelToCbct: Matrix4 } | null {
    if (!this.iso || !this.hasSurface()) return null;
    return { bvh: (this.iso.geometry as unknown as { boundsTree: MeshBVH }).boundsTree, modelToCbct: this.regMatrix().clone().invert() };
  }

  /** Posición de un punto de CBCT en el modelo (para exportar). */
  private toModel(p: V3): V3 {
    const v = new Vector3(p[0], p[1], p[2]).applyMatrix4(this.regMatrix());
    return [v.x, v.y, v.z];
  }

  // ---------- dibujo de cortes ----------

  /** Cortes a pantalla completa con zoom y mediciones; al cerrar, el cruce y la ventana vuelven al panel. */
  openFull(): void {
    if (!this.vol) return;
    openSliceViewer({
      vol: this.vol,
      win: this.win,
      cursor: this.cursor,
      measures: this.sliceMeasures,
      onClose: (cursor, win) => {
        this.cursor = cursor;
        this.win = win;
        this.render();
      },
    });
  }

  /** «Todos los cortes y volumen»: los tres cortes juntos y la vista de volumen con densidad. */
  openMulti(): void {
    if (!this.vol) return;
    openMultiView({
      vol: this.vol,
      win: this.win,
      cursor: this.cursor,
      onClose: (cursor, win) => {
        this.cursor = cursor;
        this.win = win;
        this.render();
      },
    });
  }

  private drawAll(): void {
    if (!this.vol) return;
    const h = this.d.host;
    for (const p of PLANES) {
      const cv = h.querySelector<HTMLCanvasElement>(`#cb-${p.id}`);
      if (cv) this.drawPlane(cv, p.id);
    }
    const s = this.selectedScrew();
    if (s) {
      this.drawLong(h.querySelector<HTMLCanvasElement>("#cb-long0"), s, 0);
      this.drawLong(h.querySelector<HTMLCanvasElement>("#cb-long1"), s, 1);
    }
  }

  private drawPlane(cv: HTMLCanvasElement, plane: Plane): void {
    const v = this.vol!;
    const g = planeGeometry(v, plane);
    const idx = plane === "axial" ? this.cursor[2] : plane === "coronal" ? this.cursor[1] : this.cursor[0];
    const img = mprImage(v, plane, idx, WINDOWS[this.win]);
    const air = this.cephCbct.mask();
    if (air) {
      // vía aérea en azul translúcido
      const at: V3 = [0, 0, 0];
      if (plane === "axial") at[2] = idx; else if (plane === "coronal") at[1] = idx; else at[0] = idx;
      for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) {
        const [i, j, k] = g.voxelAt(x, y, at);
        if (!air[i + v.nx * (j + v.ny * k)]) continue;
        const o = (y * g.w + x) * 4;
        img.rgba[o] = img.rgba[o] * 0.4; img.rgba[o + 1] = img.rgba[o + 1] * 0.4 + 60; img.rgba[o + 2] = img.rgba[o + 2] * 0.4 + 150;
      }
    }
    const sc = CANVAS_PX / Math.max(g.w * g.mmX, g.h * g.mmY);
    const W = Math.max(1, Math.round(g.w * g.mmX * sc)), H = Math.max(1, Math.round(g.h * g.mmY * sc));
    cv.width = W;
    cv.height = H;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    const off = document.createElement("canvas");
    off.width = img.w;
    off.height = img.h;
    off.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(img.rgba), img.w, img.h), 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(off, 0, 0, W, H);
    const k: [number, number] = [W / g.w, H / g.h];
    const [cx, cy] = g.pxOf(this.cursor);
    ctx.strokeStyle = "rgba(254,198,5,.85)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx * k[0] + 0.5, 0);
    ctx.lineTo(cx * k[0] + 0.5, H);
    ctx.moveTo(0, cy * k[1] + 0.5);
    ctx.lineTo(W, cy * k[1] + 0.5);
    ctx.stroke();
    const s = this.selectedScrew();
    if (s) {
      const a = g.pxOf(applyM(v.fromPatient, s.entry)), b = g.pxOf(applyM(v.fromPatient, screwTip(s)));
      ctx.strokeStyle = "#0561FD";
      ctx.lineWidth = Math.max(2, (s.diameter / g.mmX) * k[0]);
      ctx.globalAlpha = 0.75;
      ctx.beginPath();
      ctx.moveTo(a[0] * k[0], a[1] * k[1]);
      ctx.lineTo(b[0] * k[0], b[1] * k[1]);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
  }

  private drawLong(cv: HTMLCanvasElement | null, s: ScrewState, which: 0 | 1): void {
    if (!cv || !this.vol) return;
    const dir = screwDirection(s);
    const [pa, pb] = perpendiculars(dir);
    const u = which === 0 ? pa : pb;
    const up: V3 = [-dir[0], -dir[1], -dir[2]];
    const px = CANVAS_PX;
    const mm = Math.max(0.08, (s.length + 8) / px);
    const center: V3 = [s.entry[0] + dir[0] * (s.length / 2), s.entry[1] + dir[1] * (s.length / 2), s.entry[2] + dir[2] * (s.length / 2)];
    cv.width = px;
    cv.height = px;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    const rgba = obliqueImage(this.vol, center, u, up, px, px, mm, WINDOWS[this.win]);
    ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba), px, px), 0, 0);
    // contorno del tornillo: entrada arriba, punta abajo
    const y0 = px / 2 - (-s.length / 2 / mm) * -1; // entrada: t=0 → posición a lo largo de `up` = −(t − L/2)
    void y0;
    const yEntry = px / 2 - (s.length / 2) / mm, yTip = px / 2 + (s.length / 2) / mm;
    const r = s.diameter / 2 / mm;
    ctx.strokeStyle = "#0561FD";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(px / 2 - r, yEntry);
    ctx.lineTo(px / 2 - r, yTip - 1.2 / mm);
    ctx.lineTo(px / 2, yTip);
    ctx.lineTo(px / 2 + r, yTip - 1.2 / mm);
    ctx.lineTo(px / 2 + r, yEntry);
    ctx.stroke();
    ctx.strokeStyle = "rgba(254,198,5,.9)";
    ctx.beginPath();
    ctx.moveTo(px / 2 - r - 4, yEntry);
    ctx.lineTo(px / 2 + r + 4, yEntry);
    ctx.stroke();
    // regla: 5 mm
    ctx.strokeStyle = "#fff";
    ctx.beginPath();
    ctx.moveTo(6, px - 8);
    ctx.lineTo(6 + 5 / mm, px - 8);
    ctx.stroke();
  }

  // ---------- panel ----------

  private msg(text: string): void {
    this.lastMsg = text;
    const el = this.d.host.querySelector<HTMLElement>("#cb-msg");
    if (el) el.textContent = text;
    this.d.status(text);
  }

  render(): void {
    const host = this.d.host;
    const intro = `<h2>CBCT y microtornillos</h2>
      <p class="lead">Cargá el CBCT (DICOM), superponelo a los modelos y planificá la posición de los microtornillos.</p>${guideHtml("cbct")}`;
    const load = `<div class="row" style="flex-wrap:wrap">
        <button class="btn small primary" id="cb-open">Abrir carpeta DICOM…</button>
        <button class="btn small" id="cb-files">Abrir archivos…</button>
        <input type="file" id="cb-dir" hidden multiple webkitdirectory />
        <input type="file" id="cb-fl" hidden multiple />
      </div>`;
    const msg = `<div class="sub" id="cb-msg" style="margin-top:6px">${esc(this.lastMsg)}</div>`;
    if (!this.vol) {
      host.innerHTML = `${intro}${load}${msg}
        <p class="note">Formatos: DICOM de una imagen por archivo, sin comprimir o RLE sin pérdida. Si tu tomógrafo exporta JPEG/JPEG2000 o multiframe, exportalo como «DICOM sin compresión».</p>
        ${this.screws.length ? `<p class="sub">El caso tiene ${this.screws.length} microtornillo(s) guardado(s); se ven en 3D. Cargá el CBCT para analizarlos.</p><div class="row"><button class="btn small" id="cb-csv">Exportar posiciones (CSV)</button></div>` : ""}`;
      host.insertAdjacentHTML("beforeend", `<div id="co-nov">${this.cort.html()}</div>`);
      this.cort.bind(host);
      this.bindLoad();
      bindGuide(host, "cbct", this.d.rerender);
      host.querySelector("#cb-csv")?.addEventListener("click", () => void this.exportCsv());
      return;
    }
    const v = this.vol;
    const sel = this.selectedScrew();
    host.innerHTML = `${intro}${load}${msg}
      <p class="sub">${esc(this.volName)} · ${v.nx}×${v.ny}×${v.nz} · vóxel ${fmt(v.sx, 2)}×${fmt(v.sy, 2)}×${fmt(v.sz, 2)} mm</p>
      ${this.registrationHtml()}
      <h3>Ver en 3D</h3>
      <p class="sub">Se giran y acercan igual que los modelos y quedan alineados con ellos por el registro.</p>
      <div class="row" style="flex-wrap:wrap">
        <label class="chk"><input type="checkbox" id="gv-on" ${this.gpuOn ? "checked" : ""}/> Volumen (alta calidad)</label>
        <label class="chk"><input type="checkbox" id="cb-show" ${this.show3d ? "checked" : ""}/> Superficie (malla)</label></div>
      ${this.fold("gv", "Opciones del volumen", `
      <div class="row"><span class="grow sub">Aspecto</span><select id="gv-preset">${Object.entries(VR_PRESETS).map(([k, p]) => `<option value="${k}" ${k === this.gpuPreset ? "selected" : ""}>${esc(p.label)}</option>`).join("")}</select></div>
      <div class="row"><span class="grow sub">Umbral (HU)</span><input type="range" id="gv-shift" min="-600" max="900" step="25" value="${this.gpuShift}" class="grow"/></div>
      <div class="row"><span class="grow sub">Opacidad</span><input type="range" id="gv-op" min="0.1" max="1" step="0.05" value="${this.gpuOpacity}" class="grow"/></div>
      <div class="row"><span class="grow sub">Calidad</span><select id="gv-q"><option value="1" ${this.gpuQuality === 1 ? "selected" : ""}>Alta</option><option value="2" ${this.gpuQuality === 2 ? "selected" : ""}>Rápida</option></select></div>
      <div class="sub">${esc(this.gpuInfo)}</div>
      <p class="sub">El volumen se dibuja sobre los modelos: para verlos juntos bajá la opacidad. «Rayos X» y «Máxima densidad» se ven sobre fondo negro.</p>`, this.gpuOn)}
      ${this.fold("surf", "Opciones de la superficie", `
      <div class="row"><span class="grow sub">Umbral de hueso (HU)</span><input type="number" id="cb-thr" min="-500" max="3000" step="50" value="${this.isoThreshold}" style="width:70px"/></div>
      <div class="row"><span class="grow sub">Detalle</span><select id="cb-detail">${Object.entries(ISO_DETAIL).map(([k, d]) => `<option value="${k}" ${k === this.isoDetail ? "selected" : ""}>${d.label}</option>`).join("")}</select></div>
      <div class="row"><span class="grow sub">Opacidad</span><input type="range" id="cb-op" min="0.2" max="1" step="0.05" value="${this.isoOpacity}"/></div>
      <div class="row" style="flex-wrap:wrap"><button class="btn small primary" id="cb-surf" ${this.busy ? "disabled" : ""}>Generar superficie</button></div>
      <div class="sub">${esc(this.isoInfo)}</div>`, this.iso !== null)}
      <h3>Cortes</h3>
      <div class="row" style="flex-wrap:wrap"><button class="btn small primary" id="cb-full">Pantalla completa y medir</button><button class="btn small primary" id="cb-multi">Todos los cortes y volumen</button></div>
      ${this.fold("cortes", "Cortes en pantalla", `
      <div class="row"><span class="grow sub">Ventana</span><select id="cb-win">${Object.entries(WINDOWS).map(([k, w]) => `<option value="${k}" ${k === this.win ? "selected" : ""}>${w.label}</option>`).join("")}</select></div>
      <div class="cbgrid">${PLANES.map((p) => `<div><div class="sub">${p.label}</div><canvas id="cb-${p.id}" class="cbcv" width="${CANVAS_PX}" height="${CANVAS_PX}"></canvas></div>`).join("")}
      </div>
      ${sel ? `<div class="cbgrid">${[0, 1].map((k) => `<div><div class="sub">Eje del tornillo (${k ? "B" : "A"})</div><canvas id="cb-long${k}" class="cbcv" width="${CANVAS_PX}" height="${CANVAS_PX}"></canvas></div>`).join("")}</div>` : ""}
      <p class="sub">${isAndroid() ? "Tocá un corte para mover el cruce; arrastrá hacia arriba o abajo para cambiar de corte." : "Clic en un corte mueve el cruce; la rueda cambia de corte."}</p>`, true)}
      <h3>Raíces estimadas</h3>
      <div class="row" style="flex-wrap:wrap">
        <label class="chk"><input type="checkbox" id="cb-rshow" ${this.rootShow ? "checked" : ""}/> Ver raíces en 3D</label>
        <label class="chk"><input type="checkbox" id="cb-rref" ${this.rootRefine ? "checked" : ""}/> Afinar con el CBCT (experimental)</label></div>
      <p class="sub">Ámbar: raíz típica según el diente. Verde: dirección y largo ajustados al CBCT. Azul: forma medida en el CBCT. Siempre confirmalo en los cortes.</p>
      <div class="row" style="flex-wrap:wrap"><button class="btn" id="cb-rshape" ${this.vol ? "" : "disabled"}>Modelar la forma de las raíces (prototipo)</button> ${this.rootShapes.length ? `<button class="btn" id="cb-rshape-stl">Exportar raíces (STL)</button> <button class="btn" id="cb-rshape-x">Quitar</button>` : ""}</div>
      ${this.rootShapeInfo ? `<div class="card"><div class="sub">${this.rootShapeInfo}</div></div>` : ""}
      ${this.screwsHtml(sel)}
      ${this.special.html()}
      ${this.nerve.html()}
      ${this.cephCbct.html()}
      ${this.guide.html()}
      ${this.cort.html()}
      <p class="note">Orientativo: los HU del CBCT no están calibrados y la herramienta no distingue con certeza una raíz del hueso. Verificá todo en los cortes. DoryCast no tiene respaldo médico.</p>`;
    this.bindLoad();
    bindGuide(host, "cbct", this.d.rerender);
    this.bindFolds();
    this.bindMain();
    this.special.bind(host);
    this.nerve.bind(host);
    this.cephCbct.bind(host);
    this.guide.bind(host);
    this.cort.bind(host);
    this.drawAll();
  }

  /** Secciones plegables del panel: recuerdan si estaban abiertas aunque el panel se redibuje. */
  private folds = new Set<string>();
  private fold(id: string, title: string, body: string, openByDefault: boolean): string {
    const open = this.folds.has(id) || (openByDefault && !this.folds.has("!" + id));
    return `<details class="fold" data-cbfold="${id}" ${open ? "open" : ""}><summary>${title}</summary>${body}</details>`;
  }

  private bindFolds(): void {
    this.d.host.querySelectorAll<HTMLDetailsElement>("details[data-cbfold]").forEach((d) =>
      d.addEventListener("toggle", () => {
        const id = d.dataset.cbfold!;
        if (d.open) { this.folds.add(id); this.folds.delete("!" + id); } else { this.folds.delete(id); this.folds.add("!" + id); }
      }),
    );
  }

  private registrationHtml(): string {
    const d = this.delta;
    const slider = (k: keyof Delta, label: string, min: number, max: number, step: number, unit: string): string =>
      `<div class="row"><span class="sub" style="width:84px">${label}</span><input type="range" data-d="${k}" min="${min}" max="${max}" step="${step}" value="${d[k]}" class="grow"/><span class="sub" style="width:56px;text-align:right" id="cbv-${k}">${fmt(d[k], 1)} ${unit}</span></div>`;
    return this.fold("reg", "Registro con los modelos", `<p class="sub">${this.mode === "pairModel" ? "<b>Hacé clic sobre el modelo.</b>" : this.mode === "pairCbct" ? "<b>Ahora el mismo punto sobre la superficie del CBCT.</b>" : "Marcá 3 o más puntos en común (cúspides, bordes incisales)."}</p>
      <div class="row" style="flex-wrap:wrap">
        <button class="btn small ${this.mode === "pairModel" || this.mode === "pairCbct" ? "primary" : ""}" id="cb-pair">Marcar par de puntos</button>
        <button class="btn small" id="cb-fit" ${this.pairs.length < 3 ? "disabled" : ""}>Calcular (${this.pairs.length})</button>
        <button class="btn small" id="cb-icp">Afinar (ICP)</button>
        <button class="btn small" id="cb-center">Centrar</button>
        <button class="btn small" id="cb-clearpairs" ${this.pairs.length ? "" : "disabled"}>Borrar pares</button>
      </div>
      <div class="sub">${esc(this.regInfo)}</div>
      <div class="row" style="flex-wrap:wrap">
        <label class="chk"><input type="checkbox" id="cb-nometal" ${this.ignoreMetal ? "checked" : ""}/> Ignorar zonas con metal en el ICP, desde</label>
        <input type="number" id="cb-metalhu" min="500" max="8000" step="100" value="${this.metalHU}" style="width:64px"/> <span class="sub">HU</span></div>
      <div class="row" style="flex-wrap:wrap"><label class="chk"><input type="checkbox" id="cb-errmap" ${this.errMapOn ? "checked" : ""} ${this.iso ? "" : "disabled"}/> Mapa de error sobre la superficie</label></div>
      ${this.errMapOn ? `<div class="sub">${esc(this.errInfo)}</div>` : ""}
      ${slider("tx", "Mover X", -40, 40, 0.1, "mm")}${slider("ty", "Mover Y", -40, 40, 0.1, "mm")}${slider("tz", "Mover Z", -40, 40, 0.1, "mm")}
      ${slider("rx", "Girar X", -180, 180, 0.5, "°")}${slider("ry", "Girar Y", -180, 180, 0.5, "°")}${slider("rz", "Girar Z", -180, 180, 0.5, "°")}`, true);
  }

  private screwsHtml(sel: ScrewState | null): string {
    const chips = this.screws.map((s) => `<button class="chip ${s.id === this.selected ? "sel" : ""}" data-sid="${s.id}">${esc(s.name)}</button>`).join("");
    let card = "";
    if (sel) {
      const a = this.analysis;
      const row = (k: "tiltA" | "tiltB", label: string): string => `<div class="row"><span class="sub" style="width:92px">${label}</span><input type="range" data-t="${k}" min="-45" max="45" step="0.5" value="${sel[k]}" class="grow"/><span class="sub" style="width:44px;text-align:right" id="cbt-${k}">${fmt(sel[k], 1)}°</span></div>`;
      card = `<h3>${esc(sel.name)} · ${fmt(sel.diameter, 1)} × ${fmt(sel.length, 0)} mm</h3>
        <div class="row"><span class="grow sub">Medida</span><select id="cb-size">${SCREW_PRESETS.map((p) => `<option value="${p.id}" ${p.diameter === sel.diameter && p.length === sel.length ? "selected" : ""}>${fmt(p.diameter, 1)} × ${p.length} mm</option>`).join("")}</select></div>
        ${row("tiltA", "Inclinación A")}${row("tiltB", "Inclinación B")}
        <div class="row"><span class="grow sub">Tope (mm, 0 = sin tope)</span><input type="number" id="cb-stop" min="0" max="${sel.length}" step="0.5" value="${sel.stop ?? 0}" style="width:70px"/></div>
        <div class="row" style="flex-wrap:wrap"><button class="btn small" id="cb-reloc">Reubicar entrada</button><button class="btn small" id="cb-del">Quitar</button></div>
        <div id="cb-an">${this.analysisHtml(a)}</div>
        <details class="sub"><summary>Umbrales del análisis (HU)</summary>
          ${([["bone", "Hueso desde"], ["cortical", "Cortical desde"], ["air", "Aire hasta"], ["dense", "Muy denso desde"]] as const).map(([k, l]) => `<div class="row"><span class="grow sub">${l}</span><input type="number" data-th="${k}" step="50" min="-1000" max="4000" value="${this.th[k]}" style="width:70px"/></div>`).join("")}
          <div class="row"><button class="btn small" id="cb-th-reset">Valores típicos</button></div>
          <p class="sub">Los HU de un CBCT varían entre equipos: ajustalos mirando un hueso conocido en los cortes.</p></details>`;
    }
    return `<h3>Microtornillos</h3>
      <div class="row"><span class="grow sub">Medida nueva</span><select id="cb-preset">${SCREW_PRESETS.map((p) => `<option value="${p.id}" ${p.id === this.preset ? "selected" : ""}>${fmt(p.diameter, 1)} × ${p.length} mm</option>`).join("")}</select>
        <button class="btn small ${this.mode === "screw" ? "primary" : ""}" id="cb-place">Colocar</button></div>
      <p class="sub">${this.mode === "screw" || this.mode === "relocate" ? "<b>Hacé clic sobre el hueso en el visor 3D.</b>" : "Colocar: clic en el punto de entrada sobre la superficie 3D."}</p>
      <div class="chips">${chips}</div>${card}
      <div class="row" style="flex-wrap:wrap;margin-top:8px"><button class="btn small" id="cb-csv" ${this.screws.length ? "" : "disabled"}>Exportar posiciones (CSV)</button>
        <button class="btn small" id="cb-stl" ${this.screws.length ? "" : "disabled"}>Exportar tornillos (STL)</button></div>`;
  }

  private analysisHtml(a: ScrewAnalysis | null): string {
    if (!a) return `<p class="sub"><button class="btn small" id="cb-an-go">Analizar recorrido</button></p>`;
    return `<p class="sub">Cortical en la entrada: <b>${fmt(a.corticalMm)} mm</b> · densidad media: <b>${fmt(a.meanHU, 0)} HU</b><br>
      Dentro de hueso: ${fmt(a.boneMm)} mm · en aire/cavidad: ${fmt(a.airMm)} mm<br>
      Zona muy densa más cercana: ${a.denseDistance === null ? "ninguna a menos de 4 mm" : fmt(a.denseDistance) + " mm"}<br>
      ${this.rootNear ? `Raíz estimada más cercana: diente <b>${this.rootNear.fdi}</b> a <b>${fmt(this.rootNear.mm)} mm</b> <span class="sub">(${this.rootNear.measured ? "con la forma medida en el CBCT, sin validar con casos reales" : this.rootNear.refined ? "afinada con los valores del CBCT, sin validar con casos reales" : "modelo aproximado: corona segmentada + raíz típica"})</span>` : "Raíces estimadas: segmentá y registrá los modelos para estimarlas."}</p>
      ${this.rootNear && this.rootNear.mm < 1 ? `<p class="sub"><span class="tag warn">Aviso</span> La raíz estimada del ${this.rootNear.fdi} queda a ${fmt(this.rootNear.mm)} mm: confirmalo en los cortes (se recomiendan ≥ 1 mm).</p>` : ""}
      ${a.warnings.map((w) => `<p class="sub"><span class="tag warn">Aviso</span> ${esc(w)}</p>`).join("")}
      <p class="sub"><button class="btn small" id="cb-an-go">Volver a analizar</button></p>`;
  }

  private bindLoad(): void {
    const h = this.d.host;
    const dir = h.querySelector<HTMLInputElement>("#cb-dir")!, fl = h.querySelector<HTMLInputElement>("#cb-fl")!;
    h.querySelector("#cb-open")!.addEventListener("click", () => dir.click());
    h.querySelector("#cb-files")!.addEventListener("click", () => fl.click());
    for (const inp of [dir, fl]) inp.addEventListener("change", () => { const f = [...(inp.files ?? [])]; if (f.length) void this.loadFiles(f); });
  }

  private bindMain(): void {
    const h = this.d.host;
    const q = <T extends HTMLElement>(s: string): T | null => h.querySelector<T>(s);
    q<HTMLSelectElement>("#cb-detail")!.addEventListener("change", (e) => (this.isoDetail = (e.target as HTMLSelectElement).value));
    q<HTMLInputElement>("#cb-thr")!.addEventListener("change", (e) => (this.isoThreshold = Number((e.target as HTMLInputElement).value) || 400));
    q<HTMLInputElement>("#cb-op")!.addEventListener("input", (e) => {
      this.isoOpacity = Number((e.target as HTMLInputElement).value);
      if (this.iso) {
        const m = this.iso.material as MeshPhongMaterial;
        m.opacity = this.isoOpacity;
        m.transparent = this.isoOpacity < 1;
        m.depthWrite = this.isoOpacity >= 1;
        m.needsUpdate = true;
      }
    });
    q<HTMLInputElement>("#cb-rshow")!.addEventListener("change", (e) => { this.rootShow = (e.target as HTMLInputElement).checked; this.refreshRootMeshes(); });
    q("#cb-rshape")?.addEventListener("click", () => { this.d.status("Midiendo las raíces…"); setTimeout(() => { this.modelRootShapes(); this.runAnalysis(); this.d.status("Raíces medidas."); this.d.rerender(); }, 30); });
    q("#cb-rshape-stl")?.addEventListener("click", () => void this.exportRootShapes());
    q("#cb-rshape-x")?.addEventListener("click", () => { this.rootShapes = []; this.rootShapeInfo = ""; this.refreshRootMeshes(); this.runAnalysis(); this.d.rerender(); });
    q<HTMLInputElement>("#cb-rref")!.addEventListener("change", (e) => { this.rootRefine = (e.target as HTMLInputElement).checked; this.refreshRootMeshes(); this.runAnalysis(); this.d.rerender(); });
    q("#cb-surf")!.addEventListener("click", () => void this.buildSurface());
    q<HTMLInputElement>("#cb-show")!.addEventListener("change", (e) => {
      this.show3d = (e.target as HTMLInputElement).checked;
      this.updateAnchor();
      this.d.rerender();
    });
    q<HTMLInputElement>("#gv-on")!.addEventListener("change", (e) => { this.gpuOn = (e.target as HTMLInputElement).checked; this.syncGpu(); this.d.rerender(); const f = this.d.host.querySelector<HTMLDetailsElement>("details[data-cbfold=gv]"); if (f && this.gpuOn) { f.open = true; } });
    q<HTMLSelectElement>("#gv-preset")!.addEventListener("change", (e) => { this.gpuPreset = (e.target as HTMLSelectElement).value; this.syncGpu(); });
    q<HTMLInputElement>("#gv-shift")!.addEventListener("input", (e) => { this.gpuShift = Number((e.target as HTMLInputElement).value); this.syncGpu(); });
    q<HTMLInputElement>("#gv-op")!.addEventListener("input", (e) => { this.gpuOpacity = Number((e.target as HTMLInputElement).value); this.syncGpu(); });
    q<HTMLSelectElement>("#gv-q")!.addEventListener("change", (e) => { this.gpuQuality = Number((e.target as HTMLSelectElement).value); this.syncGpu(); });
    q<HTMLSelectElement>("#cb-win")!.addEventListener("change", (e) => {
      this.win = (e.target as HTMLSelectElement).value;
      this.drawAll();
    });
    q<HTMLButtonElement>("#cb-full")?.addEventListener("click", () => this.openFull());
    q<HTMLButtonElement>("#cb-multi")?.addEventListener("click", () => this.openMulti());
    for (const p of PLANES) {
      const cv = q<HTMLCanvasElement>(`#cb-${p.id}`)!;
      cv.addEventListener("click", (e) => {
        if (!this.vol || swiped) return;
        const r = cv.getBoundingClientRect();
        const g = planeGeometry(this.vol, p.id);
        const [i, j, k] = g.voxelAt(Math.round(((e.clientX - r.left) / r.width) * g.w - 0.5), Math.round(((e.clientY - r.top) / r.height) * g.h - 0.5), this.cursor);
        this.cursor = [Math.max(0, Math.min(this.vol.nx - 1, i)), Math.max(0, Math.min(this.vol.ny - 1, j)), Math.max(0, Math.min(this.vol.nz - 1, k))];
        this.drawAll();
      });
      // Con el dedo no hay rueda: arrastrar hacia arriba/abajo sobre el corte cambia de corte.
      let swipe: { y: number; step: number } | null = null;
      let swiped = false;
      cv.addEventListener("pointerdown", (e) => {
        swiped = false;
        swipe = e.pointerType === "touch" ? { y: e.clientY, step: 0 } : null;
      });
      cv.addEventListener("pointermove", (e) => {
        if (!swipe || !this.vol) return;
        const steps = Math.trunc((e.clientY - swipe.y) / 10);
        if (!swiped && Math.abs(e.clientY - swipe.y) < 12) return;
        swiped = true;
        if (steps === swipe.step) return;
        const ax = p.id === "axial" ? 2 : p.id === "coronal" ? 1 : 0;
        const max = [this.vol.nx, this.vol.ny, this.vol.nz][ax] - 1;
        this.cursor[ax] = Math.max(0, Math.min(max, this.cursor[ax] + (steps - swipe.step)));
        swipe.step = steps;
        this.drawAll();
      });
      const endSwipe = (): void => {
        swipe = null;
        setTimeout(() => (swiped = false), 0);
      };
      cv.addEventListener("pointerup", endSwipe);
      cv.addEventListener("pointercancel", endSwipe);
      cv.addEventListener("wheel", (e) => {
        if (!this.vol) return;
        e.preventDefault();
        const ax = p.id === "axial" ? 2 : p.id === "coronal" ? 1 : 0;
        const max = [this.vol.nx, this.vol.ny, this.vol.nz][ax] - 1;
        this.cursor[ax] = Math.max(0, Math.min(max, this.cursor[ax] + (e.deltaY > 0 ? 1 : -1)));
        this.drawAll();
      }, { passive: false });
    }
    // registro
    q("#cb-pair")!.addEventListener("click", () => this.setMode(this.mode === "idle" ? "pairModel" : "idle", this.mode === "idle" ? "Hacé clic sobre el modelo de escaneo (un punto fácil de reconocer)." : "Marcado cancelado."));
    q("#cb-fit")!.addEventListener("click", () => this.computeFromPairs());
    q("#cb-icp")!.addEventListener("click", () => this.refineIcp());
    q<HTMLInputElement>("#cb-nometal")!.addEventListener("change", (e) => (this.ignoreMetal = (e.target as HTMLInputElement).checked));
    q<HTMLInputElement>("#cb-metalhu")!.addEventListener("change", (e) => { const v = Number((e.target as HTMLInputElement).value); if (isFinite(v) && v >= 500) this.metalHU = v; });
    q<HTMLInputElement>("#cb-errmap")!.addEventListener("change", (e) => { this.errMapOn = (e.target as HTMLInputElement).checked; this.updateErrorMap(); this.d.rerender(); });
    q("#cb-center")!.addEventListener("click", () => { this.centerOnModels(); this.applyReg(); this.regInfo = "CBCT centrado sobre los modelos (sin giro)."; this.d.rerender(); });
    q("#cb-clearpairs")!.addEventListener("click", () => { this.pairs = []; this.pendingModel = null; this.refreshMarkers(); this.refreshModelMarkers(); this.d.rerender(); });
    h.querySelectorAll<HTMLInputElement>("input[data-d]").forEach((inp) =>
      inp.addEventListener("input", () => {
        const k = inp.dataset.d as keyof Delta;
        this.delta[k] = Number(inp.value);
        const lab = h.querySelector<HTMLElement>(`#cbv-${k}`);
        if (lab) lab.textContent = `${fmt(this.delta[k], 1)} ${k[0] === "t" ? "mm" : "°"}`;
        this.applyReg();
      }),
    );
    // tornillos
    q<HTMLSelectElement>("#cb-preset")!.addEventListener("change", (e) => (this.preset = (e.target as HTMLSelectElement).value));
    q("#cb-place")!.addEventListener("click", () => {
      if (!this.iso) return this.msg("Primero generá la superficie 3D: ahí se hace clic para ubicar la entrada.");
      this.setMode(this.mode === "screw" ? "idle" : "screw", "Hacé clic sobre el hueso en el visor 3D (punto de entrada).");
    });
    h.querySelectorAll<HTMLButtonElement>("[data-sid]").forEach((b) =>
      b.addEventListener("click", () => {
        this.selected = Number(b.dataset.sid);
        this.colorScrews();
        const s = this.selectedScrew()!;
        this.moveCursorTo(s.entry);
        this.runAnalysis();
        this.d.rerender();
      }),
    );
    const s = this.selectedScrew();
    if (s) {
      h.querySelectorAll<HTMLInputElement>("input[data-t]").forEach((inp) => {
        inp.addEventListener("input", () => {
          const k = inp.dataset.t as "tiltA" | "tiltB";
          s[k] = Number(inp.value);
          const lab = h.querySelector<HTMLElement>(`#cbt-${k}`);
          if (lab) lab.textContent = `${fmt(s[k], 1)}°`;
          this.refreshScrew(s);
          this.colorScrews();
          this.drawAll();
        });
        inp.addEventListener("change", () => { this.runAnalysis(); this.updateAnalysis(); });
      });
      q<HTMLSelectElement>("#cb-size")!.addEventListener("change", (e) => {
        const p = SCREW_PRESETS.find((x) => x.id === (e.target as HTMLSelectElement).value);
        if (!p) return;
        s.diameter = p.diameter;
        s.length = p.length;
        this.refreshScrew(s);
        this.colorScrews();
        this.analysis = null;
        this.d.rerender();
      });
      q<HTMLInputElement>("#cb-stop")!.addEventListener("change", (e) => {
        const v = Number((e.target as HTMLInputElement).value) || 0;
        s.stop = v > 0 ? Math.min(s.length, v) : undefined;
        this.refreshScrew(s);
        this.colorScrews();
        this.runAnalysis();
        this.updateAnalysis();
        this.drawAll();
      });
      q("#cb-reloc")!.addEventListener("click", () => this.setMode("relocate", "Hacé clic en la nueva entrada sobre la superficie 3D."));
      q("#cb-del")!.addEventListener("click", () => {
        const m = this.screwMeshes.get(s.id);
        if (m) this.dropMesh(m);
        this.screwMeshes.delete(s.id);
        this.screws = this.screws.filter((x) => x.id !== s.id);
        this.selected = this.screws[0]?.id ?? null;
        this.colorScrews();
        this.analysis = null;
        this.d.rerender();
      });
      this.bindAnalysisButton();
      h.querySelectorAll<HTMLInputElement>("input[data-th]").forEach((inp) =>
        inp.addEventListener("change", () => {
          const v = Number(inp.value);
          if (Number.isFinite(v)) this.th[inp.dataset.th as keyof ScrewThresholds] = v;
          this.runAnalysis();
          this.updateAnalysis();
        }),
      );
      q("#cb-th-reset")!.addEventListener("click", () => { this.th = { ...DEFAULT_THRESHOLDS }; this.runAnalysis(); this.d.rerender(); });
    }
    q("#cb-csv")?.addEventListener("click", () => void this.exportCsv());
    q("#cb-stl")?.addEventListener("click", () => void this.exportStl());
  }

  private bindAnalysisButton(): void {
    this.d.host.querySelector("#cb-an-go")?.addEventListener("click", () => { this.runAnalysis(); this.updateAnalysis(); });
  }

  private updateAnalysis(): void {
    const el = this.d.host.querySelector<HTMLElement>("#cb-an");
    if (el) el.innerHTML = this.analysisHtml(this.analysis);
    this.bindAnalysisButton();
  }

  /** Tornillos con su análisis (si hay CBCT cargado) para el informe. */
  reportData(): { name: string; size: string; entry: V3; tiltA: number; tiltB: number; analysis?: ScrewAnalysis; rootNear?: RootProximity }[] {
    return this.screws.map((s) => ({
      name: s.name,
      size: `${fmt(s.diameter, 1)} × ${fmt(s.length, 0)} mm`,
      entry: this.toModel(s.entry),
      tiltA: s.tiltA,
      tiltB: s.tiltB,
      analysis: this.vol ? analyzeScrew(this.vol, s, this.th) : undefined,
      rootNear: this.rootProximity(s) ?? undefined,
    }));
  }

  /** Guías quirúrgicas generadas, para el informe. */
  specialReport(): SpecialReport[] {
    return this.special.reportData();
  }

  /** Curva de la arcada en mm del paciente (centros de los dientes de la arcada con más dientes), o null. */
  private archCurve(): V3[] | null {
    if (!this.vol) return null;
    const inv = this.regMatrix().clone().invert();
    let best: V3[] = [];
    for (const { arch, data } of this.d.guideArchs()) {
      const pts: V3[] = [];
      for (const fdi of this.d.orderOf(arch)) {
        const f = data.frames.get(fdi);
        if (!f) continue;
        const c = f.pivot;
        const v = new Vector3(c[0], c[1], c[2]).applyMatrix4(inv);
        pts.push([v.x, v.y, v.z]);
      }
      if (pts.length > best.length) best = pts;
    }
    if (best.length < 2) return null;
    // plano horizontal del volumen: todos los puntos a la altura media sobre «arriba»
    const up = upAxis(this.vol);
    const h = best.reduce((s, p) => s + p[0] * up[0] + p[1] * up[1] + p[2] * up[2], 0) / best.length;
    return best.map((p) => {
      const d = h - (p[0] * up[0] + p[1] * up[1] + p[2] * up[2]);
      return [p[0] + up[0] * d, p[1] + up[1] * d, p[2] + up[2] * d] as V3;
    });
  }

  corticotomyReport(): CortReport[] {
    return this.cort.reportData();
  }

  guideReport(): ScrewGuideReport[] {
    return this.guide.reportData();
  }

  // ---------- exportación ----------

  private async exportCsv(): Promise<void> {
    const lines = ["Nombre;Diámetro (mm);Largo (mm);Entrada X;Entrada Y;Entrada Z;Punta X;Punta Y;Punta Z;Inclinación A (°);Inclinación B (°)", "# Coordenadas en el sistema de los modelos (ya aplicado el registro con el CBCT)"];
    for (const s of this.screws) {
      const e = this.toModel(s.entry), t = this.toModel(screwTip(s));
      lines.push([s.name, s.diameter, s.length, ...e.map((x) => x.toFixed(2)), ...t.map((x) => x.toFixed(2)), s.tiltA, s.tiltB].join(";").replace(/\./g, ","));
    }
    const res = await this.d.save("microtornillos.csv", new TextEncoder().encode("\uFEFF" + lines.join("\r\n") + "\r\n"), "Tabla CSV", ".csv", "text/csv");
    this.msg(res === "cancelled" ? "Guardado cancelado." : "Posiciones guardadas.");
  }

  private async exportStl(): Promise<void> {
    const m = this.regMatrix();
    const meshes = this.screws.map((s) => {
      const g = screwGeometry(s);
      const v = new Vector3();
      const pos: number[] = [];
      for (let i = 0; i < g.positions.length; i += 3) { v.set(g.positions[i], g.positions[i + 1], g.positions[i + 2]).applyMatrix4(m); pos.push(v.x, v.y, v.z); }
      return { positions: pos, index: g.index };
    });
    const res = await this.d.save("microtornillos.stl", toBinaryStl(meshes, "DoryCast microtornillos"), "Modelo STL", ".stl", "model/stl");
    this.msg(res === "cancelled" ? "Guardado cancelado." : `${meshes.length} microtornillo(s) guardados (coordenadas de los modelos).`);
  }
}
