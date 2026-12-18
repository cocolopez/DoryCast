// Visor 3D de DoryCast (three.js).
//
// Convención de escena: eje Z hacia arriba. Los puntos medidos se guardan en
// coordenadas del MODELO (locales al grupo), no del mundo, de modo que rotar
// la orientación del caso no invalida las mediciones.

import {
  AmbientLight,
  BufferGeometry,
  Box3,
  Color,
  DirectionalLight,
  Group,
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
} from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { computeBoundsTree, disposeBoundsTree, acceleratedRaycast } from "three-mesh-bvh";
import type { Arch } from "./loaders";
import type { Vec3 } from "./analysis/vec";

// Aceleración de raycast (BVH): clic instantáneo aun con millones de triángulos.
(BufferGeometry.prototype as any).computeBoundsTree = computeBoundsTree;
(BufferGeometry.prototype as any).disposeBoundsTree = disposeBoundsTree;
(Mesh.prototype as any).raycast = acceleratedRaycast;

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
  private readonly markers = new Group();
  private readonly raycaster = new Raycaster();
  private pickEnabled = false;
  private pickCallback: ((p: Vec3) => void) | null = null;
  private orientation: Orientation = { upAxis: "Z", flip: false };
  private resizeObserver: ResizeObserver;
  private frame = 0;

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

    this.scene.add(new AmbientLight(0xffffff, 0.75));
    const key = new DirectionalLight(0xffffff, 1.1);
    this.camera.add(key); // la luz acompaña a la cámara
    key.position.set(0.5, 1, 1);
    this.scene.add(this.camera);
    this.scene.add(this.group);
    this.group.add(this.markers);

    this.renderer.domElement.addEventListener("pointerdown", this.onPointerDown);
    this.renderer.domElement.addEventListener("pointerup", this.onPointerUp);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();
    this.loop();
  }

  // ---------- modelos ----------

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
    this.markers.position.copy(c).multiplyScalar(-1);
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
  };
  private onPointerUp = (e: PointerEvent): void => {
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
    this.renderer.render(this.scene, this.camera);
  };

  dispose(): void {
    cancelAnimationFrame(this.frame);
    this.resizeObserver.disconnect();
    this.renderer.dispose();
  }
}
