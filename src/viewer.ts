// Visor 3D de DoryCast (three.js).
//
// Convención de escena: eje Z hacia arriba. Los puntos medidos se guardan en
// coordenadas del MODELO (locales al grupo), no del mundo, de modo que rotar
// la orientación del caso no invalida las mediciones.

import {
  AmbientLight,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  DoubleSide,
  Box3,
  Color,
  DirectionalLight,
  Group,
  Matrix3,
  Matrix4,
  Plane,
  Object3D,
  Mesh,
  MeshPhongMaterial,
  PerspectiveCamera,
  Quaternion,
  Raycaster,
  Scene,
  SphereGeometry,
  MeshBasicMaterial,
  Vector2,
  Vector3,
  WebGLRenderer,
  Euler,
  MOUSE,
  TOUCH,
} from "three";
import { clickSlop } from "./ui/chrome";

/** Puntos del aro del pincel que sigue la superficie. */
const RING_N = 48;
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { computeBoundsTree, disposeBoundsTree, acceleratedRaycast } from "three-mesh-bvh";
import type { Arch } from "./loaders";
import { lassoCandidates, polygonArea, thinPolyline } from "./analysis/lasso";
import type { P2 } from "./analysis/lasso";
import type { Vec3 } from "./analysis/vec";

// Aceleración de raycast (BVH): clic instantáneo aun con millones de triángulos.
(BufferGeometry.prototype as any).computeBoundsTree = computeBoundsTree;
(BufferGeometry.prototype as any).disposeBoundsTree = disposeBoundsTree;
(Mesh.prototype as any).raycast = acceleratedRaycast;

/** Manejadores del pincel de segmentación manual. */
/** Distancia (px) entre el dedo y la mira de marcado: lo bastante grande para que el dedo no tape el punto. */
export const RETICLE_OFFSET = 70;

/** Altura de la mira para un dedo en `y`; si arriba no hay lugar (borde del visor) la mira baja. */
export function reticleY(y: number, canvasTop: number): number {
  return y - RETICLE_OFFSET < canvasTop + 8 ? y + RETICLE_OFFSET : y - RETICLE_OFFSET;
}

export interface BrushHandlers {
  /** Un toque del pincel: punto en coordenadas del modelo y normal de la superficie tocada. */
  onStroke(point: Vec3, normal: Vec3): void;
  /** Se soltó el botón: terminó la pincelada. */
  onEnd(): void;
  /** La pincelada se anuló (por ejemplo, se apoyó un segundo dedo para rotar): hay que deshacer lo pintado. */
  onCancel?(): void;
}

/** Manejadores del lazo de segmentación manual. */
export interface LassoHandlers {
  /** Se cerró el lazo: índices de los vértices visibles que quedaron adentro. */
  onSelect(vertices: number[]): void;
  /** Modo contorno: se cerró el recorrido; puntos de la superficie (en el sistema de coordenadas de la malla) por donde pasó. */
  onContour?(points: [number, number, number][]): void;
  /** Cambió la cantidad de puntos marcados (para habilitar o no los botones del panel). */
  onChange?(points: number): void;
}

export type ViewName = "frontal" | "posterior" | "derecha" | "izquierda" | "oclusalSup" | "oclusalInf";

export interface Orientation {
  upAxis: "Z" | "Y";
  flip: boolean;
}

const COLORS: Record<Arch, string> = { upper: "#F4EBDA", lower: "#E8EEF6" };

export class Viewer {
  readonly scene = new Scene();
  readonly camera: PerspectiveCamera;
  readonly renderer: WebGLRenderer;
  readonly controls: OrbitControls;
  /** Grupo con los modelos; su rotación es la "orientación del caso". */
  readonly group = new Group();
  private readonly meshes: Partial<Record<Arch, Mesh>> = {};
  /** Capa de superposición (marcadores y números de diente), alineada con los modelos. */
  private readonly overlay = new Group();
  private readonly markers = new Group();
  private readonly labels = new Group();
  private readonly raycaster = new Raycaster();
  private pickEnabled = false;
  private pickCallback: ((p: Vec3, source?: string) => void) | null = null;
  private orientation: Orientation = { upAxis: "Z", flip: false };
  private resizeObserver: ResizeObserver;
  private frame = 0;
  private brushArch: Arch | null = null;
  private brushHandlers: BrushHandlers | null = null;
  private brushing = false;
  /** Dedos apoyados sobre el visor (id de cada puntero táctil). */
  private readonly touchIds = new Set<number>();
  /** Marcado de puntos con el dedo: la mira aparece arriba del dedo y el punto se marca al soltar. */
  private precision: { id: number; x: number; y: number } | null = null;
  private reticle: HTMLDivElement | null = null;
  private readonly brushCursor: Mesh;
  private readonly brushRing: Mesh;
  private brushRadius = 1.2;
  private lassoOn = false;
  private lassoHandlers: LassoHandlers | null = null;
  private lassoPts: P2[] = [];
  /** Punto del modelo (coordenadas locales de la malla) al que está «pegado» cada punto del lazo; null si cayó fuera del modelo. */
  private lassoAnchors: (Vector3 | null)[] = [];
  /** Por punto del lazo: true si el modelo lo tapa desde la cámara actual (se dibuja gris y tenue). */
  private lassoHidden: boolean[] = [];
  private lassoContour = false;
  private lassoCamKey = "";
  /** Gesto de dos dedos propio (pellizco = zoom + mover, arrastre paralelo = rotar) cuando un dedo está ocupado en pintar o marcar. */
  private touchPos = new Map<number, { x: number; y: number }>();
  private gesture: { mode: "wait" | "zoom" | "rotate"; d0: number; mx0: number; my0: number; d: number; mx: number; my: number } | null = null;
  private lassoHover: P2 | null = null;
  private lassoPress: { x: number; y: number; drag: boolean; fresh: boolean } | null = null;
  private lassoSvg: SVGSVGElement | null = null;

  constructor(private container: HTMLElement) {
    this.scene.background = new Color("#EDF3FF");
    this.camera = new PerspectiveCamera(35, 1, 0.1, 5000);
    this.camera.up.set(0, 0, 1);
    this.camera.position.set(0, -200, 40);

    this.renderer = new WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    // Modelos pesados: mientras se gira o se hace zoom se baja la resolución de dibujo y al soltar se restaura (más fluidez en GPU modestas).
    this.controls.addEventListener("start", () => this.setInteracting(true));
    this.controls.addEventListener("end", () => this.setInteracting(false));

    this.scene.add(new AmbientLight(0xffffff, 0.75));
    const key = new DirectionalLight(0xffffff, 1.1);
    this.camera.add(key); // la luz acompaña a la cámara
    key.position.set(0.5, 1, 1);
    this.scene.add(this.camera);
    this.scene.add(this.group);
    this.group.add(this.overlay);
    this.overlay.add(this.markers);
    this.overlay.add(this.labels);

    this.renderer.domElement.addEventListener("pointerdown", this.onPointerDown);
    this.renderer.domElement.addEventListener("pointerup", this.onPointerUp);
    this.renderer.domElement.addEventListener("pointercancel", this.onPointerCancel);
    this.renderer.domElement.addEventListener("pointermove", this.onPointerMove);
    this.renderer.domElement.addEventListener("pointerleave", () => {
      this.brushCursor.visible = false; this.brushRing.visible = false;
      this.renderer.domElement.style.cursor = "";
      this.lassoHover = null;
      this.lassoDraw();
    });
    this.renderer.domElement.addEventListener("dblclick", () => {
      if (this.brushArch && this.lassoOn) this.lassoClose();
    });

    this.beforeRender.push(() => {
      if (!this.lassoOn || this.lassoPts.length === 0) return;
      const m = this.camera.matrixWorld.elements;
      const key = `${m[12].toFixed(3)},${m[13].toFixed(3)},${m[14].toFixed(3)},${m[0].toFixed(4)},${m[5].toFixed(4)},${m[10].toFixed(4)},${this.camera.zoom}`;
      if (key === this.lassoCamKey) return;
      this.lassoCamKey = key;
      this.lassoDraw();
    });

    this.brushCursor = new Mesh(
      new SphereGeometry(1, 20, 14),
      new MeshBasicMaterial({ color: "#FEC605", transparent: true, opacity: 0.32, depthTest: false }),
    );
    this.brushCursor.renderOrder = 12;
    this.brushCursor.visible = false;
    this.brushCursor.scale.setScalar(0.0001); // la esfera ya no se muestra: el cursor es el aro que sigue la superficie
    (this.brushCursor.material as MeshBasicMaterial).visible = false;
    this.overlay.add(this.brushCursor);
    const ringGeo = new BufferGeometry();
    ringGeo.setAttribute("position", new BufferAttribute(new Float32Array(RING_N * 2 * 3), 3));
    const idx: number[] = [];
    for (let i = 0; i < RING_N; i++) {
      const a = 2 * i, b = 2 * i + 1, c = 2 * ((i + 1) % RING_N), d = 2 * ((i + 1) % RING_N) + 1;
      idx.push(a, b, c, b, d, c);
    }
    ringGeo.setIndex(idx);
    this.brushRing = new Mesh(ringGeo, new MeshBasicMaterial({ color: "#FEC605", side: DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }));
    this.brushRing.renderOrder = 13;
    this.brushRing.frustumCulled = false;
    this.brushRing.visible = false;
    this.overlay.add(this.brushRing);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();
    this.loop();
  }

  setBackground(hex: string): void {
    this.scene.background = new Color(hex);
  }

  // ---------- modelos ----------

  /** Triángulos de todos los modelos cargados. */
  totalTriangles(): number {
    let n = 0;
    for (const m of Object.values(this.meshes)) if (m) n += (m.geometry.index ? m.geometry.index.count : m.geometry.getAttribute("position").count) / 3;
    return n;
  }

  /** Por encima de este número de triángulos se baja la resolución mientras se interactúa. */
  static readonly HEAVY_TRIANGLES = 600_000;
  private restoreTimer = 0;

  private setInteracting(on: boolean): void {
    const full = Math.min(window.devicePixelRatio, 2);
    window.clearTimeout(this.restoreTimer);
    if (on && full > 1 && this.totalTriangles() > Viewer.HEAVY_TRIANGLES) this.renderer.setPixelRatio(1);
    else if (!on) this.restoreTimer = window.setTimeout(() => this.renderer.setPixelRatio(full), 250);
  }

  setModel(arch: Arch, geometry: BufferGeometry, hasColors: boolean): void {
    this.removeModel(arch);
    (geometry as any).computeBoundsTree();
    const material = new MeshPhongMaterial({
      color: hasColors ? 0xffffff : COLORS[arch],
      vertexColors: hasColors,
      shininess: 35,
      specular: 0x333333,
    });
    const mesh = new Mesh(geometry, material);
    mesh.name = arch;
    this.meshes[arch] = mesh;
    this.group.add(mesh);
    this.centerCase();
    this.setView("frontal");
  }

  removeModel(arch: Arch): void {
    const mesh = this.meshes[arch];
    if (!mesh) return;
    this.group.remove(mesh);
    (mesh.geometry as any).disposeBoundsTree?.();
    mesh.geometry.dispose();
    (mesh.material as MeshPhongMaterial).dispose();
    delete this.meshes[arch];
    this.centerCase();
  }

  has(arch: Arch): boolean {
    return !!this.meshes[arch];
  }

  setVisible(arch: Arch, visible: boolean): void {
    const m = this.meshes[arch];
    if (m) m.visible = visible;
  }

  /** Posición de la malla de la arcada dentro del grupo (la que la centra en el origen). */
  archOffset(arch: Arch): Vector3 {
    return this.meshes[arch]?.position ?? new Vector3();
  }

  private readonly poses: Partial<Record<Arch, Matrix4>> = {};

  /** Mueve la arcada como cuerpo rígido (matriz en coordenadas del modelo); null la deja en su lugar. */
  setArchPose(arch: Arch, pose: Matrix4 | null): void {
    if (pose) this.poses[arch] = pose.clone();
    else delete this.poses[arch];
    const m = this.meshes[arch];
    if (m && !pose) {
      m.matrixAutoUpdate = true;
      m.updateMatrix();
    }
  }

  private applyPoses(): void {
    // Los números de diente acompañan a su arcada.
    for (const c of this.labels.children) {
      const base = c.userData.base as Vector3 | undefined;
      if (!base) continue;
      const pose = this.poses[c.userData.arch as Arch];
      c.position.copy(base);
      if (pose) c.position.applyMatrix4(pose);
    }
    for (const a of Object.keys(this.poses) as Arch[]) {
      const m = this.meshes[a];
      if (!m) continue;
      m.matrixAutoUpdate = false;
      m.matrix.makeTranslation(m.position.x, m.position.y, m.position.z).multiply(this.poses[a]!);
      m.matrixWorldNeedsUpdate = true;
    }
  }

  /** Funciones que se llaman antes de dibujar cada cuadro (el setup las usa para seguir el centrado del caso). */
  readonly beforeRender: (() => void)[] = [];

  isVisible(arch: Arch): boolean {
    return this.meshes[arch]?.visible ?? false;
  }

  getGeometry(arch: Arch): BufferGeometry | null {
    return this.meshes[arch]?.geometry ?? null;
  }

  /** Pinta la arcada con un color por vértice (RGB lineal); null restaura el aspecto original. */
  setVertexColors(arch: Arch, colors: Float32Array | null): void {
    const mesh = this.meshes[arch];
    if (!mesh) return;
    const geo = mesh.geometry;
    const mat = mesh.material as MeshPhongMaterial;
    // Colores de otro modelo (otra cantidad de vértices) se ignoran: pintarían basura y el resto quedaría negro.
    if (colors && colors.length !== geo.getAttribute("position").count * 3) colors = null;
    if (!mesh.userData.baseSaved) {
      mesh.userData.baseSaved = true;
      mesh.userData.baseColor = geo.getAttribute("color") ?? null;
      mesh.userData.baseVertexColors = mat.vertexColors;
      mesh.userData.baseHex = mat.color.getHex();
    }
    if (colors) {
      geo.setAttribute("color", new BufferAttribute(colors, 3));
      mat.vertexColors = true;
      mat.color.setHex(0xffffff);
    } else {
      const base = mesh.userData.baseColor as BufferAttribute | null;
      if (base) geo.setAttribute("color", base);
      else geo.deleteAttribute("color");
      mat.vertexColors = mesh.userData.baseVertexColors as boolean;
      mat.color.setHex(mesh.userData.baseHex as number);
    }
    mat.needsUpdate = true;
  }

  /** Avisa a la GPU que cambiaron colores por vértice ya cargados (pincel de segmentación). */
  refreshColors(arch: Arch): void {
    const attr = this.meshes[arch]?.geometry.getAttribute("color");
    if (attr) attr.needsUpdate = true;
  }

  // ---------- números de diente ----------

  setToothLabels(arch: Arch, items: { text: string; pos: Vec3 }[]): void {
    this.clearToothLabels(arch);
    for (const it of items) {
      const cv = document.createElement("canvas");
      cv.width = 128;
      cv.height = 64;
      const ctx = cv.getContext("2d")!;
      ctx.fillStyle = "#03205E";
      ctx.beginPath();
      ctx.roundRect(4, 6, 120, 52, 16);
      ctx.fill();
      ctx.fillStyle = "#FFFFFF";
      ctx.font = "bold 34px 'Segoe UI', system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(it.text, 64, 33);
      const tex = new CanvasTexture(cv);
      tex.colorSpace = SRGBColorSpace;
      const sp = new Sprite(new SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
      sp.scale.set(5, 2.5, 1);
      sp.position.set(it.pos[0], it.pos[1], it.pos[2]);
      sp.renderOrder = 20;
      sp.userData.arch = arch;
      sp.visible = this.labelArch[arch];
      sp.userData.base = new Vector3(it.pos[0], it.pos[1], it.pos[2]);
      this.labels.add(sp);
    }
  }

  private readonly labelArch: Record<Arch, boolean> = { upper: true, lower: true };

  /** Muestra u oculta los números de los dientes de UNA arcada (se ocultan junto con el modelo o desde la lista «Qué se ve»). */
  setLabelsVisibleFor(arch: Arch, on: boolean): void {
    this.labelArch[arch] = on;
    for (const c of this.labels.children) if (c.userData.arch === arch) c.visible = on;
  }

  /** Muestra u oculta los puntos marcados (mediciones, referencias). */
  setMarkersVisible(on: boolean): void {
    this.markers.visible = on;
  }

  /** Muestra u oculta los números de los dientes (p. ej. mientras se pinta, para ver el modelo limpio). */
  setLabelsVisible(on: boolean): void {
    this.labels.visible = on;
  }

  clearToothLabels(arch: Arch): void {
    for (const c of [...this.labels.children]) {
      if (c.userData.arch !== arch) continue;
      this.labels.remove(c);
      const sp = c as Sprite;
      sp.material.map?.dispose();
      sp.material.dispose();
    }
  }

  /** Centra el conjunto de modelos en el origen (ambos comparten espacio). */
  private centerCase(): void {
    const box = new Box3();
    for (const m of Object.values(this.meshes)) {
      m!.geometry.computeBoundingBox();
      box.union(m!.geometry.boundingBox!);
    }
    if (box.isEmpty()) return;
    const c = box.getCenter(new Vector3());
    for (const m of Object.values(this.meshes)) m!.position.copy(c).multiplyScalar(-1);
    this.overlay.position.copy(c).multiplyScalar(-1);
    this.syncFollow();
  }

  // ---------- escaneo posterior (seguimiento) ----------

  private followMeshes: Partial<Record<Arch, Mesh>> = {};
  private followPoses: Partial<Record<Arch, Matrix4>> = {};

  /** Muestra el escaneo posterior de una arcada (otra fecha) como superposición translúcida. La pose lleva sus puntos al espacio del escaneo inicial. */
  setFollowup(arch: Arch, geometry: BufferGeometry): void {
    this.removeFollowup(arch);
    (geometry as any).computeBoundsTree();
    const material = new MeshPhongMaterial({
      color: "#F59E0B", transparent: true, opacity: 0.62, depthWrite: false,
      shininess: 20, specular: 0x222222, side: DoubleSide,
    });
    const mesh = new Mesh(geometry, material);
    mesh.name = "followup";
    mesh.renderOrder = 3;
    mesh.matrixAutoUpdate = false;
    this.followMeshes[arch] = mesh;
    this.followPoses[arch] = new Matrix4();
    this.group.add(mesh);
    this.syncFollow();
  }

  removeFollowup(arch: Arch): void {
    const m = this.followMeshes[arch];
    if (!m) return;
    this.group.remove(m);
    (m.geometry as any).disposeBoundsTree?.();
    m.geometry.dispose();
    (m.material as MeshPhongMaterial).dispose();
    delete this.followMeshes[arch];
    delete this.followPoses[arch];
  }

  hasFollowup(arch: Arch): boolean {
    return !!this.followMeshes[arch];
  }

  getFollowupGeometry(arch: Arch): BufferGeometry | null {
    return this.followMeshes[arch]?.geometry ?? null;
  }

  /** Matriz (coordenadas del modelo inicial) que acomoda el escaneo posterior sobre el inicial. */
  setFollowupPose(arch: Arch, pose: Matrix4): void {
    this.followPoses[arch] = pose.clone();
    this.syncFollow();
  }

  setFollowupVisible(arch: Arch, v: boolean): void {
    const m = this.followMeshes[arch];
    if (m) m.visible = v;
  }

  /** Opacidad 0–1; con 1 se dibuja sólido. */
  setFollowupOpacity(arch: Arch, o: number): void {
    const m = this.followMeshes[arch]?.material as MeshPhongMaterial | undefined;
    if (!m) return;
    m.opacity = o;
    m.transparent = o < 1;
    m.depthWrite = o >= 1;
    m.needsUpdate = true;
  }

  private syncFollow(): void {
    const o = this.overlay.position;
    for (const a of ["upper", "lower"] as Arch[]) {
      const m = this.followMeshes[a];
      if (!m) continue;
      m.matrix.makeTranslation(o.x, o.y, o.z).multiply(this.followPoses[a] ?? new Matrix4());
      m.matrixWorldNeedsUpdate = true;
    }
  }

  // ---------- orientación y vistas ----------

  setOrientation(o: Orientation): void {
    this.orientation = o;
    const base = new Quaternion().setFromEuler(new Euler(o.upAxis === "Y" ? Math.PI / 2 : 0, 0, 0));
    const flip = new Quaternion().setFromEuler(new Euler(o.flip ? Math.PI : 0, 0, 0));
    this.group.quaternion.copy(flip.multiply(base));
    this.group.updateMatrixWorld(true);
  }

  getOrientation(): Orientation {
    return this.orientation;
  }

  /** Dirección "hacia arriba" (maxilar superior) expresada en coordenadas del modelo. */
  upInModelSpace(): Vec3 {
    const v = new Vector3(0, 0, 1).applyQuaternion(this.group.quaternion.clone().invert());
    return [v.x, v.y, v.z];
  }

  /** Dirección de la escena (Z arriba, el paciente mira hacia −Y) expresada en coordenadas del modelo. */
  dirInModelSpace(x: number, y: number, z: number): Vec3 {
    const v = new Vector3(x, y, z).applyQuaternion(this.group.quaternion.clone().invert());
    return [v.x, v.y, v.z];
  }

  setView(view: ViewName): void {
    const dirs: Record<ViewName, [number, number, number]> = {
      frontal: [0, -1, 0.12],
      posterior: [0, 1, 0.12],
      derecha: [-1, 0, 0.12],
      izquierda: [1, 0, 0.12],
      oclusalSup: [0, -0.001, 1],
      oclusalInf: [0, -0.001, -1],
    };
    this.setViewDirection(dirs[view]);
  }

  /** Mira al modelo desde la dirección dada (desde el centro hacia la cámara, en la escena con Z arriba). */
  setViewDirection(dirIn: [number, number, number]): void {
    const box = new Box3().setFromObject(this.group);
    const size = box.isEmpty() ? 80 : box.getSize(new Vector3()).length();
    const d = Math.max(size * 1.4, 60);
    const target = box.isEmpty() ? new Vector3() : box.getCenter(new Vector3());
    const dir = new Vector3(...dirIn).normalize();
    this.camera.up.set(0, 0, 1);
    this.camera.position.copy(target).addScaledVector(dir, d);
    this.controls.target.copy(target);
    this.controls.update();
  }

  /** Encuadra un objeto (p. ej. la superficie del CBCT) manteniendo la dirección de mirada actual. */
  frameObject(obj: Object3D): void {
    obj.updateWorldMatrix(true, true);
    const box = new Box3().setFromObject(obj);
    if (box.isEmpty()) return;
    const target = box.getCenter(new Vector3());
    const dir = this.camera.position.clone().sub(this.controls.target);
    if (dir.lengthSq() < 1e-9) dir.set(0, -1, 0.12);
    dir.normalize();
    const d = Math.max(box.getSize(new Vector3()).length() * 1.1, 40);
    this.camera.position.copy(target).addScaledVector(dir, d);
    this.controls.target.copy(target);
    this.controls.update();
  }

  /** Punto del mundo del modelo visible bajo (clientX, clientY), o null. */
  worldPointAt(clientX: number, clientY: number): [number, number, number] | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    (this.raycaster as any).firstHitOnly = true;
    const targets = Object.values(this.meshes).filter((m) => m!.visible) as Mesh[];
    const hit = this.raycaster.intersectObjects(targets, false)[0];
    return hit ? [hit.point.x, hit.point.y, hit.point.z] : null;
  }

  /** Posición en px del visor (respecto del lienzo) de un punto del mundo; null si queda detrás de la cámara. */
  projectWorld(p: [number, number, number]): [number, number] | null {
    const v = new Vector3(p[0], p[1], p[2]).project(this.camera);
    if (v.z > 1) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    return [((v.x + 1) / 2) * rect.width, ((1 - v.y) / 2) * rect.height];
  }

  /** Coloca la cámara (arriba = Z) en `pos` mirando a `target`. */
  setCameraPose(pos: [number, number, number], target: [number, number, number]): void {
    this.camera.up.set(0, 0, 1);
    this.camera.position.set(...pos);
    this.controls.target.set(...target);
    this.controls.update();
  }

  /** Gira la cámara alrededor del objetivo: `az` grados sobre el eje vertical y `el` hacia arriba/abajo. */
  orbitBy(az: number, el: number): void {
    const t = this.controls.target;
    const off = this.camera.position.clone().sub(t);
    if (az) off.applyAxisAngle(new Vector3(0, 0, 1), (-az * Math.PI) / 180);
    if (el) {
      const right = new Vector3().crossVectors(off, new Vector3(0, 0, 1)).normalize();
      if (right.lengthSq() < 1e-6) right.set(1, 0, 0);
      const next = off.clone().applyAxisAngle(right, (el * Math.PI) / 180);
      // sin pasar por encima del polo (la cámara se «daría vuelta»)
      if (Math.abs(next.clone().normalize().z) < 0.9995) off.copy(next);
    }
    this.camera.position.copy(t).add(off);
    this.controls.update();
  }

  // ---------- selección de puntos ----------

  /** Activa/desactiva el modo de selección; cada clic sobre el modelo llama a cb. */
  setPicking(enabled: boolean, cb: ((p: Vec3, source?: string) => void) | null = null): void {
    this.pickEnabled = enabled;
    this.pickCallback = cb;
    this.renderer.domElement.style.cursor = enabled ? "crosshair" : "grab";
    this.updateTouchMode();
    if (!enabled) {
      this.precision = null;
      this.hideReticle();
    }
  }

  private downPos = new Vector2();
  private onPointerDown = (e: PointerEvent): void => {
    this.downPos.set(e.clientX, e.clientY);
    if (e.pointerType === "touch") {
      this.touchIds.add(e.pointerId);
      this.touchPos.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.touchIds.size === 2) this.gestureStart();
      if (this.touchIds.size > 1) {
        // Segundo dedo: es un gesto de cámara (rotar/acercar), no una pincelada ni un punto.
        this.cancelTouchActions();
        return;
      }
    }
    if (this.brushArch && this.lassoOn && e.button === 0) {
      const p = this.lassoPoint(e);
      this.lassoPress = { x: p[0], y: p[1], drag: false, fresh: this.lassoPts.length === 0 };
      this.renderer.domElement.setPointerCapture(e.pointerId);
      return;
    }
    if (this.brushArch && e.button === 0) {
      const hit = this.brushHit(e);
      if (hit) {
        this.brushing = true;
        this.renderer.domElement.setPointerCapture(e.pointerId);
        this.brushHandlers?.onStroke(hit.point, hit.normal);
      }
      return;
    }
    if (e.pointerType === "touch" && this.pickEnabled && this.pickCallback) {
      this.precision = { id: e.pointerId, x: e.clientX, y: e.clientY };
      this.renderer.domElement.setPointerCapture(e.pointerId);
      this.showReticle(e.clientX, e.clientY);
    }
  };
  private onPointerUp = (e: PointerEvent): void => {
    if (e.pointerType === "touch") {
      this.touchIds.delete(e.pointerId);
      this.touchPos.delete(e.pointerId);
      this.gesture = null;
    }
    if (this.lassoPress) {
      const pr = this.lassoPress;
      this.lassoPress = null;
      if (pr.drag) {
        // Lazo a mano alzada: si era el primer trazo se cierra y pinta al soltar.
        if (pr.fresh) this.lassoClose();
      } else {
        const p = this.lassoPoint(e);
        const first = this.lassoPts[0];
        const last = this.lassoPts[this.lassoPts.length - 1];
        if (first && this.lassoPts.length >= 3 && Math.hypot(p[0] - first[0], p[1] - first[1]) <= 10) this.lassoClose();
        else if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) > 3) {
          this.lassoPush(p);
          this.lassoChanged();
        }
      }
      return;
    }
    if (this.brushing) {
      this.brushing = false;
      this.brushHandlers?.onEnd();
      return;
    }
    if (this.precision && this.precision.id === e.pointerId) {
      const [x, y] = this.reticlePos(e.clientX, e.clientY);
      this.hideReticle();
      this.precision = null;
      this.pickAt(x, y);
      return;
    }
    if (!this.pickEnabled || !this.pickCallback || e.button !== 0) return;
    // Si el puntero se movió, fue una rotación de cámara y no un clic.
    if (this.downPos.distanceTo(new Vector2(e.clientX, e.clientY)) > clickSlop(e)) return;
    this.pickAt(e.clientX, e.clientY);
  };
  private onPointerCancel = (e: PointerEvent): void => {
    this.touchIds.delete(e.pointerId);
    this.touchPos.delete(e.pointerId);
    this.gesture = null;
    this.cancelTouchActions();
  };

  private gestureStart(): void {
    const [a, b] = [...this.touchPos.values()];
    if (!a || !b) return;
    const d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    this.gesture = { mode: "wait", d0: d, mx0: mx, my0: my, d, mx, my };
  }

  /**
   * Dos dedos con el pincel, el lazo o el marcado activos: si la distancia entre los dedos cambia es un pellizco
   * (acerca/aleja y mueve la vista); si los dos dedos se desplazan juntos, rota la cámara alrededor del modelo.
   * Una vez elegido el gesto no se mezcla con el otro hasta soltar un dedo (evita que la vista «baile»).
   */
  private twoFingerMove(): void {
    const g = this.gesture;
    if (!g || this.touchPos.size !== 2) return;
    const [a, b] = [...this.touchPos.values()];
    const d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    if (g.mode === "wait") {
      const dd = Math.abs(d - g.d0), dm = Math.hypot(mx - g.mx0, my - g.my0);
      if (Math.max(dd, dm) < 10) return;
      g.mode = dd > dm * 0.8 ? "zoom" : "rotate";
      g.d = d; g.mx = mx; g.my = my; // se empieza a contar desde acá (sin salto)
      return;
    }
    const dx = mx - g.mx, dy = my - g.my;
    const h = this.renderer.domElement.clientHeight || 600;
    const t = this.controls.target;
    if (g.mode === "rotate") {
      this.orbitBy((360 * dx) / h, (360 * dy) / h);
    } else {
      const off = this.camera.position.clone().sub(t);
      const nd = Math.min(this.controls.maxDistance, Math.max(this.controls.minDistance, off.length() * (g.d / d)));
      off.setLength(nd);
      const wpp = (2 * nd * Math.tan((this.camera.fov * Math.PI) / 360)) / h;
      const right = new Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0);
      const up = new Vector3().setFromMatrixColumn(this.camera.matrixWorld, 1);
      const shift = right.multiplyScalar(-dx * wpp).add(up.multiplyScalar(dy * wpp));
      t.add(shift);
      this.camera.position.copy(t).add(off);
      this.controls.update();
    }
    g.d = d; g.mx = mx; g.my = my;
  }

  /** Anula una pincelada o un marcado en curso hecho con un dedo. */
  private cancelTouchActions(): void {
    if (this.brushing) {
      this.brushing = false;
      this.brushHandlers?.onCancel?.();
    }
    if (this.precision) {
      this.precision = null;
      this.hideReticle();
    }
    this.lassoPress = null; // el segundo dedo es cámara: el trazo del lazo en curso se abandona (los puntos ya puestos se conservan)
  }

  /** Marca el punto del modelo que está bajo (x, y) de la pantalla, si hay. */
  private pickAt(clientX: number, clientY: number): void {
    if (!this.pickCallback) return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    (this.raycaster as any).firstHitOnly = true;
    const targets = Object.values(this.meshes).filter((m) => m!.visible) as Mesh[];
    for (const m of Object.values(this.followMeshes)) if (m?.visible) targets.push(m);
    const hit = this.raycaster.intersectObjects(targets, false)[0];
    if (!hit) return;
    if (hit.object.name === "followup") {
      // Punto en las coordenadas propias del escaneo posterior.
      const lp = hit.object.worldToLocal(hit.point.clone());
      this.pickCallback([lp.x, lp.y, lp.z], "followup");
      return;
    }
    // Pasar del mundo a las coordenadas del modelo (locales al grupo + mesh offset).
    const local = this.group.worldToLocal(hit.point.clone());
    const mesh = hit.object as Mesh;
    const modelPoint = local.sub(mesh.position); // coordenadas originales del archivo
    this.pickCallback([modelPoint.x, modelPoint.y, modelPoint.z]);
  }

  // ---------- mira para marcar con el dedo ----------

  /** Dónde cae la mira respecto del dedo: unos píxeles más arriba (o más abajo si el dedo está pegado al borde de arriba). */
  private reticlePos(x: number, y: number): [number, number] {
    const top = this.renderer.domElement.getBoundingClientRect().top;
    return [x, reticleY(y, top)];
  }

  private showReticle(x: number, y: number): void {
    if (!this.reticle) {
      this.reticle = document.createElement("div");
      this.reticle.className = "reticle";
      document.body.appendChild(this.reticle);
    }
    const [rx, ry] = this.reticlePos(x, y);
    this.reticle.style.transform = `translate(${rx}px, ${ry}px)`;
    this.reticle.style.setProperty("--fx", `${x}px`);
    this.reticle.style.setProperty("--fy", `${y}px`);
    this.reticle.classList.add("on");
  }

  private hideReticle(): void {
    this.reticle?.classList.remove("on");
  }

  /** Con el dedo, mientras se marcan puntos un dedo maneja la mira y dos dedos mueven la cámara. */
  private updateTouchMode(): void {
    // Con un dedo ocupado en pintar/marcar, los dos dedos los maneja el gesto propio (ver twoFingerMove).
    this.controls.touches = this.brushArch || this.pickEnabled
      ? { ONE: -1 as unknown as TOUCH, TWO: -1 as unknown as TOUCH }
      : { ONE: TOUCH.ROTATE, TWO: TOUCH.DOLLY_PAN };
  }

  // ---------- pincel (segmentación manual) ----------

  /**
   * Activa el pincel sobre una arcada: el botón izquierdo pinta, el derecho rota la vista y el
   * central la mueve (la rueda sigue acercando). Con arch = null se vuelve al control normal.
   */
  setBrush(arch: Arch | null, handlers: BrushHandlers | null = null): void {
    this.brushArch = arch;
    this.brushHandlers = arch ? handlers : null;
    this.brushing = false;
    this.brushCursor.visible = false; this.brushRing.visible = false;
    this.renderer.domElement.style.cursor = arch ? "crosshair" : "";
    if (!arch) this.setLasso(false);
    this.controls.mouseButtons = arch
      ? { LEFT: -1 as unknown as MOUSE, MIDDLE: MOUSE.PAN, RIGHT: MOUSE.ROTATE }
      : { LEFT: MOUSE.ROTATE, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.PAN };
    this.updateTouchMode(); // con el dedo: un dedo pinta (no rota) y dos dedos rotan y acercan
    this.renderer.domElement.style.cursor = arch ? (this.lassoOn ? "crosshair" : "none") : "grab";
  }

  // ---------- lazo (segmentación manual) ----------

  /** Profundidad (mm) detrás de lo visible hasta donde el lazo también toma vértices tapados (0 = solo lo visible). */
  private lassoThrough = 0;
  setLassoThrough(mm: number): void {
    this.lassoThrough = Math.max(0, mm);
  }

  /** Pasa el retoque a modo lazo (true) o pincel (false). Hay que haber activado antes `setBrush`. */
  setLasso(on: boolean, handlers: LassoHandlers | null = null, contour = false): void {
    this.lassoContour = contour;
    this.lassoOn = on && !!this.brushArch;
    this.lassoHandlers = this.lassoOn ? handlers : null;
    this.lassoPts = [];
    this.lassoAnchors = [];
    this.lassoHidden = [];
    this.lassoPress = null;
    this.lassoHover = null;
    this.brushCursor.visible = false; this.brushRing.visible = false;
    this.renderer.domElement.style.cursor = !this.brushArch ? "grab" : "crosshair";
    this.lassoChanged();
  }

  lassoPointCount(): number {
    return this.lassoPts.length;
  }

  lassoCancel(): void {
    if (!this.lassoPts.length && !this.lassoPress) return;
    this.lassoPts = [];
    this.lassoAnchors = [];
    this.lassoHidden = [];
    this.lassoPress = null;
    this.lassoChanged();
  }

  lassoUndoPoint(): void {
    this.lassoPts.pop();
    this.lassoAnchors.pop();
    this.lassoChanged();
  }

  /** Cierra el lazo con los puntos marcados y avisa qué vértices visibles quedaron adentro. */
  lassoClose(): number {
    this.lassoReproject();
    if (this.lassoContour) {
      const pts = this.lassoAnchors.filter((a): a is Vector3 => !!a).map((a) => [a.x, a.y, a.z] as [number, number, number]);
      this.lassoPts = [];
      this.lassoAnchors = [];
    this.lassoHidden = [];
      this.lassoPress = null;
      this.lassoChanged();
      if (pts.length < 3) return 0;
      this.lassoHandlers?.onContour?.(pts);
      return pts.length;
    }
    const poly = thinPolyline(this.lassoPts, 2);
    this.lassoPts = [];
    this.lassoAnchors = [];
    this.lassoHidden = [];
    this.lassoPress = null;
    this.lassoChanged();
    if (!this.brushArch || poly.length < 3 || Math.abs(polygonArea(poly)) < 16) return 0;
    const sel = this.lassoSelect(this.brushArch, poly);
    this.lassoHandlers?.onSelect(sel);
    return sel.length;
  }

  /** Agrega un punto del lazo y lo «pega» al modelo: guarda el punto de la superficie que hay debajo (si hay). */
  private lassoPush(p: P2): void {
    this.lassoPts.push(p);
    this.lassoAnchors.push(this.lassoAnchorAt(p));
  }

  private lassoAnchorAt(p: P2): Vector3 | null {
    const mesh = this.brushArch ? this.meshes[this.brushArch] : undefined;
    if (!mesh || !mesh.visible) return null;
    const el = this.renderer.domElement;
    const ndc = new Vector2((p[0] / el.clientWidth) * 2 - 1, -(p[1] / el.clientHeight) * 2 + 1);
    this.camera.updateMatrixWorld(true);
    mesh.updateMatrixWorld(true);
    this.raycaster.setFromCamera(ndc, this.camera);
    (this.raycaster as any).firstHitOnly = true;
    const hit = this.raycaster.intersectObject(mesh, false)[0];
    if (hit) return mesh.worldToLocal(hit.point.clone());
    // Fuera del modelo: se ancla en el plano (perpendicular a la cámara) que pasa por el centro del modelo,
    // así el punto acompaña al modelo cuando se mueve la vista.
    const box = new Box3().setFromObject(mesh);
    if (box.isEmpty()) return null;
    const c = box.getCenter(new Vector3());
    const n = this.camera.getWorldDirection(new Vector3());
    const plane = new Plane(n, -n.dot(c));
    const q = this.raycaster.ray.intersectPlane(plane, new Vector3());
    if (!q) return null;
    const local = mesh.worldToLocal(q);
    // Si el plano cae cerca del modelo, el punto se pega a la superficie más cercana (hasta 6 mm).
    const tree = (mesh.geometry as { boundsTree?: { closestPointToPoint(p: Vector3): { point: Vector3; distance: number } | null } }).boundsTree;
    const near = tree?.closestPointToPoint(local);
    return near && near.distance <= 6 ? near.point.clone() : local;
  }

  /** Recalcula la posición en pantalla de los puntos pegados al modelo (la cámara pudo haberse movido). */
  private lassoReproject(): void {
    const mesh = this.brushArch ? this.meshes[this.brushArch] : undefined;
    if (!mesh) return;
    const el = this.renderer.domElement;
    this.camera.updateMatrixWorld(true);
    mesh.updateMatrixWorld(true);
    const v = new Vector3();
    this.lassoAnchors.forEach((a, i) => {
      if (!a || !this.lassoPts[i]) return;
      v.copy(a).applyMatrix4(mesh.matrixWorld).project(this.camera);
      this.lassoPts[i] = [(v.x * 0.5 + 0.5) * el.clientWidth, (1 - (v.y * 0.5 + 0.5)) * el.clientHeight];
    });
    // Oclusión: un punto está tapado si el modelo aparece entre la cámara y él.
    const cam = this.camera.getWorldPosition(new Vector3());
    const rc = new Raycaster();
    (rc as any).firstHitOnly = true;
    const dir = new Vector3();
    this.lassoHidden = this.lassoAnchors.map((a) => {
      if (!a) return false;
      v.copy(a).applyMatrix4(mesh.matrixWorld);
      dir.subVectors(v, cam);
      const dist = dir.length();
      dir.multiplyScalar(1 / dist);
      rc.set(cam, dir);
      rc.far = dist;
      const hit = rc.intersectObject(mesh, false)[0];
      return !!hit && hit.distance < dist - (0.35 + dist * 0.002);
    });
  }

  private lassoPoint(e: PointerEvent): P2 {
    const r = this.renderer.domElement.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  private lassoChanged(): void {
    this.lassoDraw();
    this.lassoHandlers?.onChange?.(this.lassoPts.length);
  }

  /** Dibuja el lazo (puntos, borde y relleno) sobre el visor. */
  private lassoDraw(): void {
    if (!this.lassoSvg) {
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("class", "lasso-svg");
      svg.style.cssText = "position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:6";
      this.container.appendChild(svg);
      this.lassoSvg = svg;
    }
    const svg = this.lassoSvg;
    this.lassoReproject();
    if (!this.lassoOn || this.lassoPts.length === 0) {
      svg.innerHTML = "";
      return;
    }
    const P = this.lassoPts;
    const hid = (i: number): boolean => !!this.lassoHidden[i];
    const pts = P.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" ");
    const last = P[P.length - 1];
    const rubber = this.lassoHover && !this.lassoPress?.drag ? `<line x1="${last[0]}" y1="${last[1]}" x2="${this.lassoHover[0]}" y2="${this.lassoHover[1]}" stroke="#FEC605" stroke-width="1.5" stroke-dasharray="5 4"/>` : "";
    // Lo que queda detrás del modelo se dibuja gris, fino y tenue; lo visible, amarillo.
    let segs = "";
    if (P.length >= 2) {
      const n = P.length;
      const count = n >= 3 ? n : n - 1;
      for (let i = 0; i < count; i++) {
        const j = (i + 1) % n;
        const a = P[i], b = P[j];
        const h = hid(i) || hid(j);
        segs += `<line x1="${a[0].toFixed(1)}" y1="${a[1].toFixed(1)}" x2="${b[0].toFixed(1)}" y2="${b[1].toFixed(1)}" ${h ? 'stroke="#8A94A6" stroke-opacity="0.55" stroke-width="1.2" stroke-dasharray="3 4"' : 'stroke="#FEC605" stroke-width="2"'} stroke-linecap="round"/>`;
      }
    }
    const dots = this.lassoPress?.drag
      ? ""
      : P.map((p, i) => {
          const h = hid(i);
          return `<circle cx="${p[0]}" cy="${p[1]}" r="${i === 0 ? 6 : 3.5}" fill="${h ? "#B8BFCC" : i === 0 ? "#FEC605" : "#fff"}" fill-opacity="${h ? 0.5 : 1}" stroke="${h ? "#6B7385" : "#03205E"}" stroke-opacity="${h ? 0.5 : 1}" stroke-width="1.5"/>`;
        }).join("");
    const fill = this.lassoContour || P.length < 3 ? "" : `<polygon points="${pts}" fill="rgba(254,198,5,0.16)" stroke="none"/>`;
    svg.innerHTML = `${fill}${segs}${rubber}${dots}`;
  }

  /** Vértices de la arcada que caen dentro del polígono (píxeles del visor), de frente a la cámara y sin nada adelante. */
  private lassoSelect(arch: Arch, poly: P2[]): number[] {
    const mesh = this.meshes[arch];
    if (!mesh) return [];
    const geo = mesh.geometry;
    const pos = geo.getAttribute("position");
    const nor = geo.getAttribute("normal");
    this.camera.updateMatrixWorld(true);
    mesh.updateMatrixWorld(true);
    const m = new Matrix4().multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse).multiply(mesh.matrixWorld);
    const el = this.renderer.domElement;
    const cand = lassoCandidates(pos.array as ArrayLike<number>, m.elements, el.clientWidth, el.clientHeight, poly);
    const cam = this.camera.getWorldPosition(new Vector3());
    const nm = new Matrix3().getNormalMatrix(mesh.matrixWorld);
    const p = new Vector3();
    const n = new Vector3();
    const dir = new Vector3();
    const out: number[] = [];
    const tapados: [number, number][] = [];
    let dmin = Infinity, dmax = -Infinity;
    const rc = new Raycaster();
    (rc as any).firstHitOnly = true;
    for (const v of cand) {
      p.fromBufferAttribute(pos, v).applyMatrix4(mesh.matrixWorld);
      dir.subVectors(p, cam);
      const dist = dir.length();
      dir.multiplyScalar(1 / dist);
      if (nor) {
        n.fromBufferAttribute(nor, v).applyMatrix3(nm).normalize();
        if (n.dot(dir) > 0.1) { tapados.push([v, dist]); continue; } // mira hacia el lado contrario a la cámara
      }
      rc.set(cam, dir);
      rc.far = dist;
      const hit = rc.intersectObject(mesh, false)[0];
      if (hit && hit.distance < dist - (0.25 + dist * 0.001)) { tapados.push([v, dist]); continue; } // algo lo tapa
      out.push(v);
      if (dist < dmin) dmin = dist;
      if (dist > dmax) dmax = dist;
    }
    // «Atravesar»: lo tapado que cae dentro del lazo y a poca profundidad detrás de lo visible (la cara de atrás del diente)
    if (this.lassoThrough > 0 && out.length > 0) {
      // Solo lo tapado que está pegado (por la malla) a lo visible: la cara de atrás del mismo diente, no encía ni dientes vecinos
      const idx = geo.getIndex();
      const prof = Math.min(this.lassoThrough, 6);
      if (idx) {
        const st = new Uint8Array(pos.count);
        for (const v of out) st[v] = 3;
        for (const [v, dist] of tapados) if (st[v] === 0 && dist >= dmin - 0.5 && dist <= dmax + prof) st[v] = 2;
        const ia = idx.array as ArrayLike<number>;
        const nuevos: number[] = [];
        for (let pass = 0; pass < 40; pass++) {
          let grew = false;
          for (let t = 0; t + 2 < ia.length; t += 3) {
            const a = ia[t], b = ia[t + 1], c = ia[t + 2];
            const any3 = st[a] === 3 || st[b] === 3 || st[c] === 3;
            if (!any3) continue;
            for (const w of [a, b, c]) if (st[w] === 2) { st[w] = 3; nuevos.push(w); grew = true; }
          }
          if (!grew) break;
        }
        for (const w of nuevos) out.push(w);
      }
    }
    return out;
  }

  /**
   * Aro del pincel pegado a la superficie: 48 direcciones alrededor del punto, cada una proyectada al modelo y corregida para que quede a
   * `radio` mm del centro (la misma esfera con que se pinta); se dibuja como una cinta fina apenas despegada del modelo.
   */
  private updateBrushRing(center: Vec3, normal: Vec3): void {
    const mesh = this.brushArch ? this.meshes[this.brushArch] : undefined;
    const tree = mesh ? (mesh.geometry as { boundsTree?: { closestPointToPoint(p: Vector3, t?: { point: Vector3; distance: number; faceIndex: number }): { point: Vector3; distance: number } | null } }).boundsTree : undefined;
    const attr = this.brushRing.geometry.getAttribute("position") as BufferAttribute;
    const c = new Vector3(center[0], center[1], center[2]);
    const n = new Vector3(normal[0], normal[1], normal[2]).normalize();
    const t1 = Math.abs(n.z) < 0.9 ? new Vector3(0, 0, 1).cross(n).normalize() : new Vector3(1, 0, 0).cross(n).normalize();
    const t2 = n.clone().cross(t1);
    const r = this.brushRadius;
    const w = Math.max(0.08, r * 0.07);
    const proj = (dir: Vector3, rad: number): Vector3 => {
      let q = c.clone().addScaledVector(dir, rad);
      if (!tree) return q.addScaledVector(n, 0.05);
      let k = rad;
      for (let it = 0; it < 3; it++) {
        const hit = tree.closestPointToPoint(q);
        if (!hit) break;
        q = hit.point.clone();
        const d = q.distanceTo(c);
        if (d < 1e-4) break;
        k *= rad / d;
        q = c.clone().addScaledVector(dir, k);
      }
      const hit = tree.closestPointToPoint(q);
      return (hit ? hit.point.clone() : q).addScaledVector(n, 0.05);
    };
    for (let i = 0; i < RING_N; i++) {
      const a = (2 * Math.PI * i) / RING_N;
      const dir = t1.clone().multiplyScalar(Math.cos(a)).addScaledVector(t2, Math.sin(a));
      const inner = proj(dir, r - w / 2), outer = proj(dir, r + w / 2);
      attr.setXYZ(2 * i, inner.x, inner.y, inner.z);
      attr.setXYZ(2 * i + 1, outer.x, outer.y, outer.z);
    }
    attr.needsUpdate = true;
  }

  setBrushRadius(mm: number): void {
    this.brushRadius = mm;
  }

  /** Primer impacto del rayo del puntero sobre la arcada del pincel, en coordenadas del modelo. */
  private brushHit(e: PointerEvent): { point: Vec3; normal: Vec3 } | null {
    const mesh = this.brushArch ? this.meshes[this.brushArch] : undefined;
    if (!mesh || !mesh.visible) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    (this.raycaster as any).firstHitOnly = true;
    const hit = this.raycaster.intersectObject(mesh, false)[0];
    if (!hit) return null;
    const local = this.group.worldToLocal(hit.point.clone()).sub(mesh.position);
    const n = hit.face?.normal ?? new Vector3(0, 0, 1);
    return { point: [local.x, local.y, local.z], normal: [n.x, n.y, n.z] };
  }

  private onPointerMove = (e: PointerEvent): void => {
    if (e.pointerType === "touch" && this.touchPos.has(e.pointerId)) {
      this.touchPos.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.touchPos.size >= 2) {
        this.twoFingerMove();
        return;
      }
    }
    if (this.precision && this.precision.id === e.pointerId) this.showReticle(e.clientX, e.clientY);
    if (this.brushArch && this.lassoOn) {
      const p = this.lassoPoint(e);
      this.lassoHover = p;
      const pr = this.lassoPress;
      if (pr) {
        if (!pr.drag && Math.hypot(p[0] - pr.x, p[1] - pr.y) > clickSlop(e)) {
          pr.drag = true;
          if (this.lassoPts.length === 0) this.lassoPush([pr.x, pr.y]);
        }
        if (pr.drag) {
          const last = this.lassoPts[this.lassoPts.length - 1];
          if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) >= 3) {
            this.lassoPush(p);
            this.lassoChanged();
          }
        }
      }
      this.lassoDraw();
      return;
    }
    if (!this.brushArch) return;
    const hit = this.brushHit(e);
    this.brushCursor.visible = false;
    this.brushRing.visible = !!hit;
    // el cursor del sistema solo se oculta cuando el aro está sobre el modelo; fuera del modelo se ve una cruz
    this.renderer.domElement.style.cursor = hit ? "none" : "crosshair";
    if (hit) {
      this.brushCursor.position.set(hit.point[0], hit.point[1], hit.point[2]);
      this.updateBrushRing(hit.point, hit.normal);
      if (this.brushing) this.brushHandlers?.onStroke(hit.point, hit.normal);
    }
  };

  // ---------- marcadores ----------

  private wireMesh: Mesh | null = null;

  /** Muestra (o quita, con null) la malla de un alambre sobre los modelos; va en el espacio del modelo. */
  setWire(mesh: { positions: Float32Array; index: Uint32Array } | null): void {
    if (this.wireMesh) {
      this.overlay.remove(this.wireMesh);
      this.wireMesh.geometry.dispose();
      (this.wireMesh.material as MeshPhongMaterial).dispose();
      this.wireMesh = null;
    }
    if (!mesh || mesh.index.length === 0) return;
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(mesh.positions, 3));
    g.setIndex(new BufferAttribute(mesh.index, 1));
    g.computeVertexNormals();
    const m = new Mesh(g, new MeshPhongMaterial({ color: 0xfec605, shininess: 80, depthTest: false }));
    m.renderOrder = 9;
    this.wireMesh = m;
    this.overlay.add(m);
  }

  addMarker(p: Vec3, color = "#FEC605"): void {
    const g = new SphereGeometry(0.45, 14, 14);
    const m = new Mesh(g, new MeshBasicMaterial({ color, depthTest: false }));
    m.renderOrder = 10;
    m.position.set(p[0], p[1], p[2]);
    this.markers.add(m);
  }

  /** Quita el último marcador puesto (para «volver atrás» al marcar puntos). */
  removeLastMarker(): void {
    const c = this.markers.children[this.markers.children.length - 1] as Mesh | undefined;
    if (!c) return;
    this.markers.remove(c);
    c.geometry.dispose();
    (c.material as MeshBasicMaterial).dispose();
  }

  clearMarkers(): void {
    for (const c of [...this.markers.children]) {
      this.markers.remove(c);
      (c as Mesh).geometry.dispose();
      ((c as Mesh).material as MeshBasicMaterial).dispose();
    }
  }

  // ---------- ciclo de vida ----------

  private resize(): void {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (w === 0 || h === 0) return;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  private loop = (): void => {
    this.frame = requestAnimationFrame(this.loop);
    this.controls.update();
    this.applyPoses();
    for (const f of this.beforeRender) f();
    this.renderer.render(this.scene, this.camera);
  };

  /** Varias capturas, una por vista; "actual" usa la cámara tal como está. Al terminar restaura la cámara. */
  captureViews(views: (ViewName | "actual")[], maxW = 800): { label: string; jpeg: Uint8Array; w: number; h: number }[] {
    const pos = this.camera.position.clone(), target = this.controls.target.clone(), up = this.camera.up.clone();
    const LABEL: Record<string, string> = { actual: "Vista actual", frontal: "Frontal", derecha: "Derecha", izquierda: "Izquierda", oclusalSup: "Oclusal superior", oclusalInf: "Oclusal inferior", posterior: "Posterior" };
    const out: { label: string; jpeg: Uint8Array; w: number; h: number }[] = [];
    try {
      for (const v of views) {
        if (v !== "actual") this.setView(v);
        const sh = this.snapshot(maxW);
        if (sh) out.push({ label: LABEL[v] ?? v, ...sh });
      }
    } finally {
      this.camera.position.copy(pos);
      this.camera.up.copy(up);
      this.controls.target.copy(target);
      this.controls.update();
    }
    return out;
  }

  /** Captura del visor como JPEG (para el informe). Se reduce a `maxW` px de ancho. */
  snapshot(maxW = 1000): { jpeg: Uint8Array; w: number; h: number } | null {
    this.controls.update();
    this.applyPoses();
    for (const f of this.beforeRender) f();
    this.renderer.render(this.scene, this.camera);
    const src = this.renderer.domElement;
    const k = Math.min(1, maxW / src.width);
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(src.width * k));
    c.height = Math.max(1, Math.round(src.height * k));
    const ctx = c.getContext("2d");
    if (!ctx) return null;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(src, 0, 0, c.width, c.height);
    const url = c.toDataURL("image/jpeg", 0.88);
    const bin = atob(url.slice(url.indexOf(",") + 1));
    return { jpeg: Uint8Array.from(bin, (ch) => ch.charCodeAt(0)), w: c.width, h: c.height };
  }

  dispose(): void {
    cancelAnimationFrame(this.frame);
    this.resizeObserver.disconnect();
    this.renderer.dispose();
  }
}
