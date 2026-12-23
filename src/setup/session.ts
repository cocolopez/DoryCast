// Sesión de setup de una arcada: dientes separados, movimientos, etapas, IPR y ataches.
// Usa three.js pero NO toca el DOM ni el renderizador: se puede probar en Node.
//
// Todo está en coordenadas ORIGINALES del archivo. `group` se coloca (desde afuera) en el mismo lugar
// que la malla original de la arcada, y cada diente es un Mesh con `matrix` = su movimiento.

import type { PrintSource } from "../export/printModel";
import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  Float32BufferAttribute,
  DoubleSide,
  Group,
  Matrix4,
  Mesh,
  MeshPhongMaterial,
  Raycaster,
  Vector3,
} from "three";
import { MeshBVH } from "three-mesh-bvh";
import type { Arch } from "../loaders";
import type { Vec3 } from "../analysis/vec";
import type { ToothMetric } from "../analysis/toothMetrics";
import { flipWinding, splitTeeth, windingIsInward } from "../analysis/splitTeeth";
import type { MeshPiece } from "../analysis/splitTeeth";
import { makeCollider, overlapBetween } from "../analysis/collision";
import type { ToothCollider } from "../analysis/collision";
import {
  DEFAULT_IPR_MAX,
  DEFAULT_STAGE_LIMITS,
  History,
  OVERLAP_TOLERANCE,
  ZERO_MOVE,
  adjacentPairs,
  cloneMove,
  cloneMoveSet,
  computeFrames,
  firstOverlapStage,
  iprPlan,
  moveAtStage,
  moveTransform,
  stageCountFor,
  toMatrix4,
} from "../analysis/setup";
import type { IprContact, MoveKey, MoveSet, StageLimits, ToothFrame, ToothMove } from "../analysis/setup";
import { DEFAULT_RULES, DEFAULT_SIZE, featureGeometry, featureMatrix } from "../analysis/features";
import type { FeatureSpec, FeatureType, SuggestionRules } from "../analysis/features";
import { autoPlace } from "../analysis/placement";
import { Gizmo } from "./gizmo";

export const SETUP_COLORS = {
  upper: "#F4EBDA",
  lower: "#E8EEF6",
  gum: "#C9D3E6",
  attachment: "#FEC605",
  ramp: "#0561FD",
  selected: "#0561FD",
  ghost: "#0561FD",
};

export interface SessionInput {
  arch: Arch;
  positions: Float32Array;
  index: Uint32Array | null;
  labels: Int16Array;
  normals: Float32Array | null;
  /** Medidas de los dientes segmentados (centroides). */
  metrics: ToothMetric[];
  /** Orden completo de la arcada (UPPER_ORDER / LOWER_ORDER). */
  order: readonly number[];
  /** Dirección que va de la arcada hacia la contraria. */
  occlusal: Vec3;
}

interface Part {
  fdi: number;
  mesh: Mesh;
  ghost: Mesh;
  collider: ToothCollider;
  frame: ToothFrame;
  featureMeshes: Map<number, Mesh>;
}

/** Lo que se guarda de un setup en el archivo de caso. */
export interface SessionState {
  moves: MoveSet;
  stageOverride: number | null;
  features: FeatureSpec[];
  iprMax: number;
}

export interface Overlap {
  a: number;
  b: number;
  overlap: number;
}

/** Choque entre un diente de esta arcada y uno de la contraria. */
export interface AntagonistHit {
  fdi: number;
  other: number;
  overlap: number;
  /** true si ya se tocaban en la posición inicial (probable error de registro de la mordida, no del setup). */
  existed: boolean;
}

export interface SetupReport {
  contacts: IprContact[];
  overlaps: Overlap[];
}

function toGeometry(p: MeshPiece): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(p.positions, 3));
  if (p.normals) g.setAttribute("normal", new BufferAttribute(p.normals, 3));
  g.setIndex(new BufferAttribute(p.index, 1));
  if (!p.normals) g.computeVertexNormals();
  return g;
}

export class SetupSession {
  readonly arch: Arch;
  readonly group = new Group();
  /** Pónticos (mallas cerradas en las coordenadas del modelo); se ven en 3D y entran en la exportación. */
  pontics: { positions: number[]; index: number[] }[] = [];
  private ponticMeshes: Mesh[] = [];
  readonly occlusal: Vec3;
  readonly order: readonly number[];
  /** Límites por alineador y reglas de sugerencia (el controlador comparte los mismos objetos entre arcadas). */
  limits: StageLimits = { ...DEFAULT_STAGE_LIMITS };
  rules: SuggestionRules = { ...DEFAULT_RULES };

  /** Movimiento FINAL de cada diente. */
  moves: MoveSet = {};
  /** Cantidad de alineadores indicada a mano (null = automática). */
  stageOverride: number | null = null;
  stage = 0;
  features: FeatureSpec[] = [];
  iprMax = DEFAULT_IPR_MAX;
  selected: number | null = null;

  private readonly parts = new Map<number, Part>();
  private history: History<MoveSet>;
  private readonly gumMesh: Mesh | null;
  private readonly ghostGroup = new Group();
  private nextId = 1;
  /** Gizmo 3D del diente elegido (lo muestra el controlador cuando corresponde). */
  readonly gizmo = new Gizmo();
  private gizmoWanted = false;

  constructor(input: SessionInput) {
    this.arch = input.arch;
    this.occlusal = input.occlusal;
    this.order = input.order;
    const split = splitTeeth(input.positions, input.index, input.labels, input.normals);
    const present = input.order.filter((f) => split.teeth.has(f) && input.metrics.some((m) => m.fdi === f));
    const cent = present.map((f) => ({ fdi: f, centroid: input.metrics.find((m) => m.fdi === f)!.centroid }));
    const frames = computeFrames(cent, input.occlusal);

    const inward = windingIsInward(input.positions, input.index, input.occlusal);
    const toothColor = SETUP_COLORS[input.arch];
    for (const fdi of present) {
      const piece = split.teeth.get(fdi)!;
      if (inward) flipWinding(piece);
      const geo = toGeometry(piece);
      const collider = makeCollider(geo, input.occlusal);
      (geo as unknown as { boundsTree: MeshBVH }).boundsTree = collider.bvh;
      const mat = new MeshPhongMaterial({ color: toothColor, shininess: 35, specular: 0x333333 });
      const mesh = new Mesh(geo, mat);
      mesh.name = `diente-${fdi}`;
      mesh.userData.fdi = fdi;
      mesh.matrixAutoUpdate = false;
      const ghost = new Mesh(geo, new MeshPhongMaterial({ color: SETUP_COLORS.ghost, transparent: true, opacity: 0.22, depthWrite: false }));
      ghost.matrixAutoUpdate = false;
      this.group.add(mesh);
      this.ghostGroup.add(ghost);
      this.parts.set(fdi, { fdi, mesh, ghost, collider, frame: frames.get(fdi)!, featureMeshes: new Map() });
    }
    this.ghostGroup.visible = false;
    this.group.add(this.ghostGroup);
    this.group.add(this.gizmo.group);

    if (split.gum.index.length) {
      if (inward) flipWinding(split.gum);
      const gg = toGeometry(split.gum);
      this.gumMesh = new Mesh(gg, new MeshPhongMaterial({ color: SETUP_COLORS.gum, shininess: 20, specular: 0x222222, side: DoubleSide }));
      this.group.add(this.gumMesh);
    } else this.gumMesh = null;

    this.history = new History<MoveSet>({}, cloneMoveSet);
    this.pose();
  }

  // ---------- dientes ----------

  get teethPresent(): number[] {
    return this.order.filter((f) => this.parts.has(f));
  }
  has(fdi: number): boolean {
    return this.parts.has(fdi);
  }
  frameOf(fdi: number): ToothFrame | undefined {
    return this.parts.get(fdi)?.frame;
  }

  // ---------- movimientos ----------

  getMove(fdi: number): ToothMove {
    return this.moves[fdi] ? cloneMove(this.moves[fdi]) : cloneMove(ZERO_MOVE as ToothMove);
  }

  /** Cambio en vivo (arrastrando un control): no entra al historial hasta llamar a commit(). */
  setMove(fdi: number, key: MoveKey, value: number): void {
    if (!this.parts.has(fdi)) return;
    const m = this.getMove(fdi);
    m[key] = value;
    this.moves[fdi] = m;
    this.stage = this.total;
    this.pose();
  }

  commit(): void {
    this.history.commit(this.moves);
  }
  get canUndo(): boolean {
    return this.history.canUndo;
  }
  get canRedo(): boolean {
    return this.history.canRedo;
  }
  undo(): boolean {
    const s = this.history.undo();
    if (!s) return false;
    this.moves = s;
    this.stage = this.total;
    this.pose();
    return true;
  }
  redo(): boolean {
    const s = this.history.redo();
    if (!s) return false;
    this.moves = s;
    this.stage = this.total;
    this.pose();
    return true;
  }
  resetTooth(fdi: number): void {
    if (!this.moves[fdi]) return;
    delete this.moves[fdi];
    this.commit();
    this.stage = this.total;
    this.pose();
  }
  resetAll(): void {
    if (Object.keys(this.moves).length === 0) return;
    this.moves = {};
    this.commit();
    this.stage = this.total;
    this.pose();
  }
  get hasMoves(): boolean {
    return Object.keys(this.moves).length > 0;
  }

  // ---------- etapas ----------

  /** Cantidad de alineadores que pide el movimiento (según los límites por alineador). */
  get autoTotal(): number {
    return stageCountFor(this.moves, this.limits);
  }
  get total(): number {
    return this.stageOverride ?? this.autoTotal;
  }
  setStageOverride(n: number | null): void {
    this.stageOverride = n === null ? null : Math.max(1, Math.round(n));
    this.stage = Math.min(this.stage, this.total);
    this.pose();
  }
  setStage(s: number): void {
    this.stage = Math.max(0, Math.min(this.total, Math.round(s)));
    this.pose();
  }

  /** Datos para armar el modelo imprimible (dientes en su pose original, encía y ataches). */
  /** Reemplaza los pónticos que se muestran. */
  setPontics(list: { positions: number[]; index: number[] }[]): void {
    for (const m of this.ponticMeshes) {
      this.group.remove(m);
      m.geometry.dispose();
      (m.material as MeshPhongMaterial).dispose();
    }
    this.ponticMeshes = [];
    this.pontics = list;
    for (const p of list) {
      const g = new BufferGeometry();
      g.setAttribute("position", new Float32BufferAttribute(p.positions, 3));
      g.setIndex(p.index);
      g.computeVertexNormals();
      const m = new Mesh(g, new MeshPhongMaterial({ color: "#FEC605", transparent: true, opacity: 0.8, shininess: 20 }));
      m.name = "pontico";
      this.group.add(m);
      this.ponticMeshes.push(m);
    }
  }

  printSource(): PrintSource {
    const arr = (g: BufferGeometry) => ({
      positions: Array.from(g.getAttribute("position").array as ArrayLike<number>),
      index: Array.from((g.getIndex()?.array ?? []) as ArrayLike<number>),
    });
    const teeth = [...this.parts.values()].map((p) => ({ fdi: p.fdi, ...arr(p.mesh.geometry) }));
    const features: PrintSource["features"] = [];
    for (const f of this.features) {
      if (!this.parts.has(f.fdi)) continue;
      const pg = featureGeometry(f.type, f.size);
      features.push({ fdi: f.fdi, positions: Array.from(pg.positions), index: Array.from(pg.index), local: featureMatrix(f) });
    }
    const gum = this.gumMesh ? arr(this.gumMesh.geometry) : { positions: [], index: [] };
    return { occlusal: [...this.occlusal] as [number, number, number], gum, teeth, features, pontics: this.pontics.map((p) => ({ positions: p.positions.slice(), index: p.index.slice() })) };
  }

  matrixAt(fdi: number, stage: number): Matrix4 {
    const part = this.parts.get(fdi);
    const m = new Matrix4();
    if (!part || !this.moves[fdi]) return m;
    const tr = moveTransform(part.frame, moveAtStage(this.moves[fdi], stage, this.total));
    return m.fromArray(toMatrix4(tr));
  }

  private pose(): void {
    for (const part of this.parts.values()) {
      part.mesh.matrix.copy(this.matrixAt(part.fdi, this.stage));
      part.mesh.matrixWorldNeedsUpdate = true;
    }
    this.syncGizmo();
  }

  /** Lleva el gizmo al centro (ya movido) del diente elegido. */
  private syncGizmo(): void {
    const part = this.selected !== null ? this.parts.get(this.selected) : undefined;
    this.gizmo.setVisible(this.gizmoWanted && !!part);
    if (part) this.gizmo.setPosition(new Vector3(...part.frame.pivot).applyMatrix4(part.mesh.matrix));
  }

  /** Muestra u oculta el gizmo (solo se ve si hay un diente elegido). */
  showGizmo(on: boolean): void {
    this.gizmoWanted = on;
    this.syncGizmo();
  }

  // ---------- contactos e IPR ----------

  overlapsAt(stage: number): Overlap[] {
    const pairs = adjacentPairs(this.order, this.teethPresent);
    return pairs.map(([a, b]) => ({
      a,
      b,
      overlap: overlapBetween(this.parts.get(a)!.collider, this.matrixAt(a, stage), this.parts.get(b)!.collider, this.matrixAt(b, stage)),
    }));
  }

  report(): SetupReport {
    const total = this.total;
    const overlaps = this.overlapsAt(total);
    const withStage = overlaps.map((o) => ({
      ...o,
      firstStage:
        o.overlap > 0.05
          ? firstOverlapStage(
              (s) => overlapBetween(this.parts.get(o.a)!.collider, this.matrixAt(o.a, s), this.parts.get(o.b)!.collider, this.matrixAt(o.b, s)),
              Math.max(total, 1),
            )
          : -1,
    }));
    return { overlaps, contacts: iprPlan(withStage, this.iprMax) };
  }

  // ---------- guardar / restaurar ----------

  exportState(): SessionState {
    return {
      moves: cloneMoveSet(this.moves),
      stageOverride: this.stageOverride,
      features: this.features.map((f) => ({ ...f, point: [...f.point] as Vec3, normal: [...f.normal] as Vec3, occlusal: [...f.occlusal] as Vec3, size: { ...f.size } })),
      iprMax: this.iprMax,
    };
  }

  /** Restaura un setup guardado (descarta lo que hubiera). Ignora dientes que no existen en esta segmentación. */
  importState(st: SessionState): void {
    for (const f of [...this.features]) this.removeFeature(f.id);
    this.moves = {};
    for (const k of Object.keys(st.moves ?? {})) if (this.parts.has(Number(k))) this.moves[Number(k)] = { ...(ZERO_MOVE as ToothMove), ...st.moves[Number(k)] };
    this.stageOverride = st.stageOverride ?? null;
    this.iprMax = st.iprMax ?? DEFAULT_IPR_MAX;
    this.history = new History<MoveSet>(this.moves, cloneMoveSet);
    let max = 0;
    for (const f of st.features ?? []) {
      if (!this.parts.has(f.fdi)) continue;
      this.features.push({ ...f });
      max = Math.max(max, f.id);
      this.buildFeature(f);
    }
    this.nextId = Math.max(this.nextId, max + 1);
    this.stage = this.total;
    this.pose();
  }

  // ---------- arcada contraria ----------

  /**
   * Choques con los dientes de la arcada contraria. Ambas arcadas comparten el espacio del escáner,
   * así que se comparan directamente con las posiciones del setup de cada una.
   * @param stage       etapa de esta arcada (por defecto la que se ve)
   * @param otherStage  etapa de la otra (por defecto la que se ve)
   */
  collisionWith(other: SetupSession, stage = this.stage, otherStage = other.stage): AntagonistHit[] {
    const out: AntagonistHit[] = [];
    const box = (p: Part, m: Matrix4): Box3 => {
      const g = p.collider.geometry;
      if (!g.boundingBox) g.computeBoundingBox();
      return g.boundingBox!.clone().applyMatrix4(m).expandByScalar(1.6);
    };
    for (const a of this.parts.values()) {
      const ma = this.matrixAt(a.fdi, stage);
      const ba = box(a, ma);
      for (const b of other.parts.values()) {
        const mb = other.matrixAt(b.fdi, otherStage);
        if (!ba.intersectsBox(box(b, mb))) continue;
        const overlap = overlapBetween(a.collider, ma, b.collider, mb);
        if (overlap <= OVERLAP_TOLERANCE) continue;
        const I = new Matrix4();
        out.push({ fdi: a.fdi, other: b.fdi, overlap, existed: overlapBetween(a.collider, I, b.collider, I) > OVERLAP_TOLERANCE });
      }
    }
    return out.sort((x, y) => y.overlap - x.overlap);
  }

  // ---------- ataches y rampas ----------

  addFeature(type: FeatureType, fdi: number): FeatureSpec | null {
    const part = this.parts.get(fdi);
    if (!part) return null;
    const c = part.frame.pivot;
    const hit = autoPlace(part.mesh.geometry, part.collider.bvh, type, c, part.frame.b, this.occlusal);
    if (!hit) return null;
    const spec: FeatureSpec = {
      id: this.nextId++,
      type,
      fdi,
      point: hit.point,
      normal: hit.normal,
      occlusal: this.occlusal,
      angle: 0,
      size: { ...DEFAULT_SIZE[type] },
    };
    this.features.push(spec);
    this.buildFeature(spec);
    return spec;
  }

  updateFeature(id: number, patch: Partial<Pick<FeatureSpec, "type" | "angle" | "size" | "point" | "normal">>): void {
    const f = this.features.find((x) => x.id === id);
    if (!f) return;
    Object.assign(f, patch);
    this.buildFeature(f);
  }

  removeFeature(id: number): void {
    const f = this.features.find((x) => x.id === id);
    if (!f) return;
    this.features = this.features.filter((x) => x.id !== id);
    const part = this.parts.get(f.fdi);
    const m = part?.featureMeshes.get(id);
    if (part && m) {
      part.mesh.remove(m);
      m.geometry.dispose();
      (m.material as MeshPhongMaterial).dispose();
      part.featureMeshes.delete(id);
    }
  }

  private buildFeature(f: FeatureSpec): void {
    const part = this.parts.get(f.fdi);
    if (!part) return;
    const old = part.featureMeshes.get(f.id);
    if (old) {
      part.mesh.remove(old);
      old.geometry.dispose();
    }
    const pg = featureGeometry(f.type, f.size);
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(pg.positions, 3));
    g.setIndex(new BufferAttribute(pg.index, 1));
    g.computeVertexNormals();
    const color = f.type === "rampa" ? SETUP_COLORS.ramp : SETUP_COLORS.attachment;
    const mesh = old ?? new Mesh(g, new MeshPhongMaterial({ color, shininess: 40 }));
    if (old) {
      old.geometry = g;
      (old.material as MeshPhongMaterial).color.set(color);
    }
    mesh.matrixAutoUpdate = false;
    mesh.matrix.fromArray(featureMatrix(f));
    mesh.userData.featureId = f.id;
    part.mesh.add(mesh);
    part.featureMeshes.set(f.id, mesh);
  }

  // ---------- selección y aspecto ----------

  select(fdi: number | null): void {
    this.selected = fdi && this.parts.has(fdi) ? fdi : null;
    const sel = this.selected !== null ? this.parts.get(this.selected) : undefined;
    if (sel) this.gizmo.setFrame(sel.frame);
    this.syncGizmo();
    for (const p of this.parts.values()) {
      const mat = p.mesh.material as MeshPhongMaterial;
      mat.emissive.set(p.fdi === this.selected ? SETUP_COLORS.selected : "#000000");
      mat.emissiveIntensity = p.fdi === this.selected ? 0.35 : 1;
    }
  }

  setGhost(on: boolean): void {
    this.ghostGroup.visible = on;
  }

  /** Primer diente (o pieza) que toca el rayo; devuelve punto y normal en coordenadas locales del diente. */
  pickSurface(ray: Raycaster): { fdi: number; point: Vec3; normal: Vec3; distance: number } | null {
    const targets = [...this.parts.values()].map((p) => p.mesh);
    (ray as unknown as { firstHitOnly: boolean }).firstHitOnly = true;
    this.group.updateWorldMatrix(true, true);
    const hit = ray.intersectObjects(targets, false)[0];
    if (!hit) return null;
    const mesh = hit.object as Mesh;
    const local = mesh.worldToLocal(hit.point.clone());
    const n = hit.face ? hit.face.normal.clone() : new Vector3(0, 0, 1);
    const dirLocal = ray.ray.direction.clone().transformDirection(new Matrix4().copy(mesh.matrixWorld).invert());
    if (n.dot(dirLocal) > 0) n.negate();
    return { fdi: mesh.userData.fdi as number, point: [local.x, local.y, local.z], normal: [n.x, n.y, n.z], distance: hit.distance };
  }

  dispose(): void {
    this.gizmo.dispose();
    for (const p of this.parts.values()) {
      p.collider.geometry.dispose();
      (p.mesh.material as MeshPhongMaterial).dispose();
      (p.ghost.material as MeshPhongMaterial).dispose();
    }
    this.gumMesh?.geometry.dispose();
    this.parts.clear();
    this.group.removeFromParent();
  }
}
