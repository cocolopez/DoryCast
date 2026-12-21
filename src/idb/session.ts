// Sesión de cementado indirecto de una arcada: un bracket por diente, con su posición editable.
// Usa three.js pero no toca el DOM: se puede probar en Node.

import { BufferAttribute, BufferGeometry, Float32BufferAttribute, Group, Matrix4, Mesh, MeshPhongMaterial, Vector3 } from "three";
import type { Arch } from "../loaders";
import { BracketMesh, bracketDims, bracketGeometry, prescriptionById, standardHeight } from "./brackets";
import type { CustomBracket } from "./customBracket";
import type { TrayOptions } from "./tray";
import { adhesivePad, BracketParams, IdbArch, PlacedBracket, bracketMatrix, placeBracket } from "./placement";

export const IDB_COLORS = { bracket: "#0561FD", selected: "#FEC605" };

export interface BracketState extends BracketParams {
  enabled: boolean;
}

export interface IdbState {
  prescription: string;
  adhesive: number;
  /** Base adhesiva adaptada a la corona (por defecto sí). */
  pad?: boolean;
  /** Opciones de la guía de transferencia (espesor, piezas, asa, ventanas…). */
  tray?: TrayOptions;
  teeth: Record<number, BracketState>;
}

export const DEFAULT_ADHESIVE = 0.1;

export class IdbSession {
  readonly group = new Group();
  prescription = "mbt";
  adhesive = DEFAULT_ADHESIVE;
  selected: number | null = null;
  readonly params = new Map<number, BracketState>();
  readonly placed = new Map<number, PlacedBracket>();
  private readonly meshes = new Map<number, Mesh>();

  private trayMesh: Mesh | null = null;
  /** Base adhesiva que rellena el espacio entre la base plana del bracket y la corona. */
  adhesivePadOn = true;
  private pads = new Map<number, Mesh>();
  private padData = new Map<number, { positions: number[]; index: number[] }>();
  /** Bracket propio (STL del usuario); si es null se usa el genérico. */
  custom: CustomBracket | null = null;

  /** Cambia entre el bracket genérico y uno propio (o null) y vuelve a colocar todo. */
  setCustom(c: CustomBracket | null): void {
    this.custom = c;
    this.replaceAll();
  }

  private local(fdi: number, torque: number): BracketMesh {
    return this.custom ? this.custom.mesh : bracketGeometry(bracketDims(fdi), torque);
  }

  constructor(readonly arch: Arch, private idb: IdbArch) {
    this.placeAll();
  }

  /** Datos de la arcada (para generar la guía). */
  get data(): IdbArch {
    return this.idb;
  }

  /** Muestra (o quita, con null) la guía generada, translúcida, en coordenadas del modelo. */
  showTray(r: { positions: number[]; index: number[] } | null, visible = true): void {
    if (this.trayMesh) {
      this.group.remove(this.trayMesh);
      this.trayMesh.geometry.dispose();
      (this.trayMesh.material as MeshPhongMaterial).dispose();
      this.trayMesh = null;
    }
    if (!r) return;
    const g = new BufferGeometry();
    g.setAttribute("position", new Float32BufferAttribute(r.positions, 3));
    g.setIndex(r.index);
    g.computeVertexNormals();
    this.trayMesh = new Mesh(g, new MeshPhongMaterial({ color: "#8fd3ff", transparent: true, opacity: 0.45, depthWrite: false }));
    this.trayMesh.visible = visible;
    this.trayMesh.renderOrder = 2;
    this.group.add(this.trayMesh);
  }

  setTrayVisible(v: boolean): void {
    if (this.trayMesh) this.trayMesh.visible = v;
  }

  /** Nueva segmentación / geometría: se vuelven a colocar los brackets con los mismos parámetros. */
  rebind(idb: IdbArch): void {
    this.idb = idb;
    for (const f of [...this.params.keys()]) if (!idb.frames.has(f)) this.params.delete(f);
    for (const f of idb.frames.keys()) if (!this.params.has(f)) this.params.set(f, this.defaults(f));
    this.replaceAll();
  }

  private defaults(fdi: number): BracketState {
    return { enabled: true, height: standardHeight(fdi), mesial: 0, tip: 0 };
  }

  /** Dientes con marco (segmentados), en el orden de la arcada. */
  get teeth(): number[] {
    return [...this.idb.frames.keys()];
  }

  /** Alturas estándar y sin ajustes en todos los dientes. */
  placeAll(): void {
    this.params.clear();
    for (const f of this.idb.frames.keys()) this.params.set(f, this.defaults(f));
    this.replaceAll();
  }

  resetTooth(fdi: number): void {
    this.params.set(fdi, this.defaults(fdi));
    this.replace(fdi);
  }

  setParam(fdi: number, patch: Partial<BracketState>): void {
    const cur = this.params.get(fdi) ?? this.defaults(fdi);
    this.params.set(fdi, { ...cur, ...patch });
    this.replace(fdi);
  }

  setPrescription(id: string): void {
    this.prescription = prescriptionById(id).id;
    this.replaceAll();
  }

  setAdhesive(mm: number): void {
    this.adhesive = Math.max(0, Math.min(1, mm));
    this.replaceAll();
  }

  select(fdi: number | null): void {
    this.selected = fdi;
    for (const [f, m] of this.meshes) (m.material as MeshPhongMaterial).color.set(f === fdi ? IDB_COLORS.selected : IDB_COLORS.bracket);
  }

  private replaceAll(): void {
    for (const f of [...this.meshes.keys()]) this.drop(f);
    this.placed.clear();
    for (const f of this.params.keys()) this.replace(f);
  }

  private drop(fdi: number): void {
    const m = this.meshes.get(fdi);
    if (!m) return;
    this.group.remove(m);
    m.geometry.dispose();
    (m.material as MeshPhongMaterial).dispose();
    this.meshes.delete(fdi);
    const pm = this.pads.get(fdi);
    if (pm) {
      this.group.remove(pm);
      pm.geometry.dispose();
      (pm.material as MeshPhongMaterial).dispose();
      this.pads.delete(fdi);
    }
    this.padData.delete(fdi);
  }

  private replace(fdi: number): void {
    this.drop(fdi);
    this.placed.delete(fdi);
    const st = this.params.get(fdi);
    if (!st || !st.enabled) return;
    const pl = placeBracket(this.idb, fdi, st, prescriptionById(this.prescription), this.custom ?? undefined);
    if (!pl) return;
    this.placed.set(fdi, pl);
    const g = this.local(fdi, pl.torque);
    const geo = new BufferGeometry();
    geo.setAttribute("position", new BufferAttribute(Float32Array.from(g.positions), 3));
    geo.setIndex(g.index);
    geo.computeVertexNormals();
    const mesh = new Mesh(geo, new MeshPhongMaterial({ color: fdi === this.selected ? IDB_COLORS.selected : IDB_COLORS.bracket, shininess: 80, specular: 0x666666 }));
    mesh.matrixAutoUpdate = false;
    mesh.matrix.fromArray(bracketMatrix(pl, this.adhesive));
    mesh.userData.fdi = fdi;
    this.meshes.set(fdi, mesh);
    this.group.add(mesh);
    if (this.adhesivePadOn) {
      const dims = this.custom ?? bracketDims(fdi);
      const pad = adhesivePad(this.idb, pl, dims, this.adhesive);
      this.padData.set(fdi, pad);
      const pg = new BufferGeometry();
      pg.setAttribute("position", new BufferAttribute(Float32Array.from(pad.positions), 3));
      pg.setIndex(pad.index);
      pg.computeVertexNormals();
      const pmesh = new Mesh(pg, new MeshPhongMaterial({ color: "#d9a441", shininess: 20 }));
      pmesh.matrixAutoUpdate = false;
      pmesh.matrix.copy(mesh.matrix);
      this.pads.set(fdi, pmesh);
      this.group.add(pmesh);
    }
  }

  setAdhesivePad(on: boolean): void {
    this.adhesivePadOn = on;
    this.replaceAll();
  }

  /** Bases adhesivas en coordenadas del modelo (vacío si están desactivadas). */
  worldPads(): { fdi: number; mesh: BracketMesh }[] {
    const out: { fdi: number; mesh: BracketMesh }[] = [];
    const v = new Vector3();
    for (const [fdi, pl] of this.placed) {
      const g = this.padData.get(fdi);
      if (!g) continue;
      const m = new Matrix4().fromArray(bracketMatrix(pl, this.adhesive));
      const pos: number[] = [];
      for (let i = 0; i < g.positions.length; i += 3) {
        v.set(g.positions[i], g.positions[i + 1], g.positions[i + 2]).applyMatrix4(m);
        pos.push(v.x, v.y, v.z);
      }
      out.push({ fdi, mesh: { positions: pos, index: g.index.slice() } });
    }
    return out;
  }

  /** Mallas de los brackets en coordenadas del modelo (para exportar o generar la guía). */
  worldMeshes(): { fdi: number; mesh: BracketMesh }[] {
    const out: { fdi: number; mesh: BracketMesh }[] = [];
    const v = new Vector3();
    for (const [fdi, pl] of this.placed) {
      const g = this.local(fdi, pl.torque);
      const m = new Matrix4().fromArray(bracketMatrix(pl, this.adhesive));
      const pos: number[] = [];
      for (let i = 0; i < g.positions.length; i += 3) {
        v.set(g.positions[i], g.positions[i + 1], g.positions[i + 2]).applyMatrix4(m);
        pos.push(v.x, v.y, v.z);
      }
      out.push({ fdi, mesh: { positions: pos, index: g.index.slice() } });
    }
    return out;
  }

  get meshList(): Mesh[] {
    return [...this.meshes.values()];
  }

  exportState(): IdbState {
    const teeth: Record<number, BracketState> = {};
    for (const [f, s] of this.params) teeth[f] = { ...s };
    return { prescription: this.prescription, adhesive: this.adhesive, pad: this.adhesivePadOn, teeth };
  }

  importState(s: IdbState): void {
    this.prescription = prescriptionById(s.prescription).id;
    this.adhesive = typeof s.adhesive === "number" ? s.adhesive : DEFAULT_ADHESIVE;
    this.adhesivePadOn = s.pad !== false;
    for (const [f, st] of Object.entries(s.teeth ?? {})) {
      const fdi = Number(f);
      if (this.idb.frames.has(fdi)) this.params.set(fdi, { ...this.defaults(fdi), ...st });
    }
    this.replaceAll();
  }
}
