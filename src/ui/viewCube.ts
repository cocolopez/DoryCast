// Cubo de vistas (como el de Fusion 360): un cubo 3D en una esquina del visor que gira junto con la cámara.
// Cada cara se puede tocar para mirar desde ese lado; las aristas y los vértices (las zonas de los bordes
// de cada cara) llevan a las vistas en diagonal. Se dibuja con CSS 3D (sin otro contexto WebGL).
//
// Las cuentas están separadas y probadas: posición/orientación de cada cara según la rotación de la cámara
// y dirección de cada zona. Convenciones: escena con Z hacia arriba; "Frontal" mira desde −Y (igual que `setView`).

import type { ViewName } from "../viewer";

export type V3 = [number, number, number];

export interface CubeFace {
  /** Vista que se activa al tocar el centro de la cara. */
  view: ViewName;
  label: string;
  /** Normal de la cara hacia afuera (escena). */
  n: V3;
  /** Hacia dónde queda «arriba» al leer el rótulo de la cara (escena). */
  up: V3;
}

export const CUBE_FACES: CubeFace[] = [
  { view: "frontal", label: "Frontal", n: [0, -1, 0], up: [0, 0, 1] },
  { view: "posterior", label: "Posterior", n: [0, 1, 0], up: [0, 0, 1] },
  { view: "derecha", label: "Derecha", n: [-1, 0, 0], up: [0, 0, 1] },
  { view: "izquierda", label: "Izquierda", n: [1, 0, 0], up: [0, 0, 1] },
  { view: "oclusalSup", label: "Superior", n: [0, 0, 1], up: [0, 1, 0] },
  { view: "oclusalInf", label: "Inferior", n: [0, 0, -1], up: [0, -1, 0] },
];

const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** Derecha de la cara vista desde afuera: arriba × normal. */
export function faceRight(f: CubeFace): V3 {
  return cross(f.up, f.n);
}

/**
 * Dirección de la cámara (desde el centro) para la zona (i, j) de una cara, con i, j ∈ {−1, 0, 1}
 * (i hacia la derecha de la cara, j hacia arriba). (0, 0) es la cara; con un índice distinto de cero es una arista
 * y con los dos es un vértice (vista en diagonal).
 */
export function zoneDirection(f: CubeFace, i: number, j: number): V3 {
  const r = faceRight(f);
  const v: V3 = [f.n[0] + i * r[0] + j * f.up[0], f.n[1] + i * r[1] + j * f.up[1], f.n[2] + i * r[2] + j * f.up[2]];
  const l = Math.hypot(...v);
  return [v[0] / l, v[1] / l, v[2] / l];
}

/** Rotación 3×3 (fila mayor) mundo → cámara a partir de la matriz de vista de three.js (columna mayor, 16). */
export function viewRotation(viewMatrix: ArrayLike<number>): number[] {
  const e = viewMatrix;
  return [e[0], e[4], e[8], e[1], e[5], e[9], e[2], e[6], e[10]];
}

/** Vector de la escena → vector CSS (x derecha, y abajo, z hacia quien mira) para esa cámara. */
export function toCss(rot: number[], v: V3): V3 {
  const x = rot[0] * v[0] + rot[1] * v[1] + rot[2] * v[2];
  const y = rot[3] * v[0] + rot[4] * v[1] + rot[5] * v[2];
  const z = rot[6] * v[0] + rot[7] * v[1] + rot[8] * v[2];
  return [x, -y, z];
}

/** `matrix3d` (CSS, columna mayor) de una cara del cubo de lado 2·half, centrada en el origen del cubo. */
export function faceMatrix(rot: number[], f: CubeFace, half: number): number[] {
  const tx = toCss(rot, faceRight(f));
  const ty = toCss(rot, [-f.up[0], -f.up[1], -f.up[2]]);
  const tn = toCss(rot, f.n);
  const p: V3 = [tn[0] * half, tn[1] * half, tn[2] * half];
  return [tx[0], tx[1], tx[2], 0, ty[0], ty[1], ty[2], 0, tn[0], tn[1], tn[2], 0, p[0], p[1], p[2], 1];
}

/** ¿La cara mira hacia quien ve el cubo? */
export function faceVisible(rot: number[], f: CubeFace): boolean {
  return toCss(rot, f.n)[2] > 0.001;
}

/** Superficie mínima del visor que necesita el cubo. */
export interface CubeViewer {
  camera: { matrixWorldInverse: { elements: ArrayLike<number> } };
  beforeRender: (() => void)[];
  setView(v: ViewName): void;
  setViewDirection(d: V3): void;
  orbitBy(azimuthDeg: number, elevationDeg: number): void;
}

const SIZE = 54; // lado del cubo en px

/** Crea el cubo dentro de `host` y lo mantiene sincronizado con la cámara. */
export function mountViewCube(host: HTMLElement, viewer: CubeViewer): HTMLElement {
  const root = document.createElement("div");
  root.className = "viewcube";
  root.innerHTML = `
    <div class="vc-scene"><div class="vc-cube">${CUBE_FACES.map(
      (f, k) => `<div class="vc-face" data-face="${k}"><span class="vc-label">${f.label}</span>${[1, 0, -1]
        .map((j) => [-1, 0, 1].map((i) => `<button class="vc-zone z${Math.abs(i) + Math.abs(j)}" data-zi="${i}" data-zj="${j}" ${i === 0 && j === 0 ? `data-view="${f.view}"` : ""} title="${f.label}${i || j ? " (diagonal)" : ""}" tabindex="-1"></button>`).join(""))
        .join("")}</div>`,
    ).join("")}</div></div>
    <button class="vc-arrow vc-up" data-orbit="0,45" title="Subir la cámara">▲</button>
    <button class="vc-arrow vc-down" data-orbit="0,-45" title="Bajar la cámara">▼</button>
    <button class="vc-arrow vc-left" data-orbit="45,0" title="Girar la cámara a la izquierda">◀</button>
    <button class="vc-arrow vc-right" data-orbit="-45,0" title="Girar la cámara a la derecha">▶</button>
    <button class="vc-home" title="Vista frontal (inicio)">⌂</button>`;
  host.appendChild(root);

  const faces = Array.from(root.querySelectorAll<HTMLElement>(".vc-face"));
  const half = SIZE / 2;
  let last = "";
  const update = (): void => {
    const rot = viewRotation(viewer.camera.matrixWorldInverse.elements);
    const key = rot.map((x) => x.toFixed(4)).join();
    if (key === last) return;
    last = key;
    faces.forEach((el, k) => {
      const f = CUBE_FACES[k];
      el.style.transform = `matrix3d(${faceMatrix(rot, f, half).map((x) => x.toFixed(5)).join(",")})`;
      el.classList.toggle("back", !faceVisible(rot, f));
    });
  };
  viewer.beforeRender.push(update);
  update();

  root.querySelectorAll<HTMLButtonElement>(".vc-zone").forEach((b) =>
    b.addEventListener("click", () => {
      const f = CUBE_FACES[Number((b.closest(".vc-face") as HTMLElement).dataset.face)];
      const i = Number(b.dataset.zi), j = Number(b.dataset.zj);
      if (i === 0 && j === 0) viewer.setView(f.view);
      else viewer.setViewDirection(zoneDirection(f, i, j));
    }),
  );
  root.querySelectorAll<HTMLButtonElement>("[data-orbit]").forEach((b) =>
    b.addEventListener("click", () => {
      const [az, el] = b.dataset.orbit!.split(",").map(Number);
      viewer.orbitBy(az, el);
    }),
  );
  root.querySelector(".vc-home")!.addEventListener("click", () => viewer.setView("frontal"));
  return root;
}
