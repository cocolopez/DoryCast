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
  Box3,
  Color,
  DirectionalLight,
  Group,
  Matrix4,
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
} from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { computeBoundsTree, disposeBoundsTree, acceleratedRaycast } from "three-mesh-bvh";
import type { Arch } from "./loaders";
import type { Vec3 } from "./analysis/vec";

// Aceleración de raycast (BVH): clic instantáneo aun con millones de triángulos.
(BufferGeometry.prototype as any).computeBoundsTree = computeBoundsTree;
(BufferGeometry.prototype as any).disposeBoundsTree = disposeBoundsTree;
(Mesh.prototype as any).raycast = acceleratedRaycast;

/** Manejadores del pincel de segmentación manual. */
export interface BrushHandlers {
  /** Un toque del pincel: punto en coordenadas del modelo y normal de la superficie tocada. */
  onStroke(point: Vec3, normal: Vec3): void;
  /** Se soltó el botón: terminó la pincelada. */
  onEnd(): void;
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
  private pickCallback: ((p: Vec3) => void) | null = null;
  private orientation: Orientation = { upAxis: "Z", flip: false };
  private resizeObserver: ResizeObserver;
  private frame = 0;
  private brushArch: Arch | null = null;
  private brushHandlers: BrushHandlers | null = null;
  private brushing = false;
  private readonly brushCursor: Mesh;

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
    this.renderer.domElement.addEventListener("pointermove", this.onPointerMove);
    this.renderer.domElement.addEventListener("pointerleave", () => (this.brushCursor.visible = false));

    this.brushCursor = new Mesh(
      new SphereGeometry(1, 20, 14),
      new MeshBasicMaterial({ color: "#FEC605", transparent: true, opacity: 0.32, depthTest: false }),
    );
    this.brushCursor.renderOrder = 12;
    this.brushCursor.visible = false;
    this.overlay.add(this.brushCursor);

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
      sp.userData.base = new Vector3(it.pos[0], it.pos[1], it.pos[2]);
      this.labels.add(sp);
    }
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

  setView(view: ViewName): void {
    const box = new Box3().setFromObject(this.group);
    const size = box.isEmpty() ? 80 : box.getSize(new Vector3()).length();
    const d = Math.max(size * 1.4, 60);
    const target = box.isEmpty() ? new Vector3() : box.getCenter(new Vector3());
    const dirs: Record<ViewName, [number, number, number]> = {
      frontal: [0, -1, 0.12],
      posterior: [0, 1, 0.12],
      derecha: [-1, 0, 0.12],
      izquierda: [1, 0, 0.12],
      oclusalSup: [0, -0.001, 1],
      oclusalInf: [0, -0.001, -1],
    };
    const dir = new Vector3(...dirs[view]).normalize();
    this.camera.position.copy(target).addScaledVector(dir, d);
    this.controls.target.copy(target);
    this.controls.update();
  }

  // ---------- selección de puntos ----------

  /** Activa/desactiva el modo de selección; cada clic sobre el modelo llama a cb. */
  setPicking(enabled: boolean, cb: ((p: Vec3) => void) | null = null): void {
    this.pickEnabled = enabled;
    this.pickCallback = cb;
    this.renderer.domElement.style.cursor = enabled ? "crosshair" : "grab";
  }

  private downPos = new Vector2();
  private onPointerDown = (e: PointerEvent): void => {
    this.downPos.set(e.clientX, e.clientY);
    if (this.brushArch && e.button === 0) {
      const hit = this.brushHit(e);
      if (hit) {
        this.brushing = true;
        this.renderer.domElement.setPointerCapture(e.pointerId);
        this.brushHandlers?.onStroke(hit.point, hit.normal);
      }
    }
  };
  private onPointerUp = (e: PointerEvent): void => {
    if (this.brushing) {
      this.brushing = false;
      this.brushHandlers?.onEnd();
      return;
    }
    if (!this.pickEnabled || !this.pickCallback || e.button !== 0) return;
    // Si el puntero se movió, fue una rotación de cámara y no un clic.
    if (this.downPos.distanceTo(new Vector2(e.clientX, e.clientY)) > 4) return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(ndc, this.camera);
    (this.raycaster as any).firstHitOnly = true;
    const targets = Object.values(this.meshes).filter((m) => m!.visible) as Mesh[];
    const hit = this.raycaster.intersectObjects(targets, false)[0];
    if (!hit) return;
    // Pasar del mundo a las coordenadas del modelo (locales al grupo + mesh offset).
    const local = this.group.worldToLocal(hit.point.clone());
    const mesh = hit.object as Mesh;
    const modelPoint = local.sub(mesh.position); // coordenadas originales del archivo
    this.pickCallback([modelPoint.x, modelPoint.y, modelPoint.z]);
  };

  // ---------- pincel (segmentación manual) ----------

  /**
   * Activa el pincel sobre una arcada: el botón izquierdo pinta, el derecho rota la vista y el
   * central la mueve (la rueda sigue acercando). Con arch = null se vuelve al control normal.
   */
  setBrush(arch: Arch | null, handlers: BrushHandlers | null = null): void {
    this.brushArch = arch;
    this.brushHandlers = arch ? handlers : null;
    this.brushing = false;
    this.brushCursor.visible = false;
    this.controls.mouseButtons = arch
      ? { LEFT: -1 as unknown as MOUSE, MIDDLE: MOUSE.PAN, RIGHT: MOUSE.ROTATE }
      : { LEFT: MOUSE.ROTATE, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.PAN };
    this.renderer.domElement.style.cursor = arch ? "none" : "grab";
  }

  setBrushRadius(mm: number): void {
    this.brushCursor.scale.setScalar(mm);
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
    if (!this.brushArch) return;
    const hit = this.brushHit(e);
    this.brushCursor.visible = !!hit;
    if (hit) {
      this.brushCursor.position.set(hit.point[0], hit.point[1], hit.point[2]);
      if (this.brushing) this.brushHandlers?.onStroke(hit.point, hit.normal);
    }
  };

  // ---------- marcadores ----------

  addMarker(p: Vec3, color = "#FEC605"): void {
    const g = new SphereGeometry(0.45, 14, 14);
    const m = new Mesh(g, new MeshBasicMaterial({ color, depthTest: false }));
    m.renderOrder = 10;
    m.position.set(p[0], p[1], p[2]);
    this.markers.add(m);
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
