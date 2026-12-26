// Foto del paciente superpuesta al visor para alinear los modelos «a ojo» contra la cara o la sonrisa.
// La foto es una imagen HTML sobre el visor (no entra en el caso .dory ni en los informes): se mueve/escala/gira ella
// y los modelos se acomodan con la cámara (vista frontal + órbita/zoom).

export interface PhotoState {
  visible: boolean;
  /** 0–1 */
  opacity: number;
  /** Factor sobre el tamaño «ajustado al visor». */
  scale: number;
  /** Desplazamiento en px del visor. */
  x: number;
  y: number;
  /** Grados. */
  rot: number;
  flip: boolean;
}

export interface PhotoSave { name: string; dataUrl: string; state: PhotoState }

/** Reduce la foto (lado mayor ≤ 1600 px, JPEG 0,85) para que el caso no pese de más. */
async function shrink(file: Blob, max = 1600): Promise<string> {
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * k);
    c.height = Math.round(bmp.height * k);
    c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", 0.85);
  } catch {
    return "";
  }
}

export const DEFAULT_PHOTO: PhotoState = { visible: true, opacity: 0.45, scale: 1, x: 0, y: 0, rot: 0, flip: false };

export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** Ordena un estado cualquiera (p. ej. de un campo vacío) dentro de los límites de los controles. */
export function sanitizePhoto(p: Partial<PhotoState>): PhotoState {
  const n = (v: unknown, d: number): number => (typeof v === "number" && Number.isFinite(v) ? v : d);
  return {
    visible: p.visible !== false,
    opacity: clamp(n(p.opacity, DEFAULT_PHOTO.opacity), 0.05, 1),
    scale: clamp(n(p.scale, 1), 0.1, 5),
    x: clamp(n(p.x, 0), -4000, 4000),
    y: clamp(n(p.y, 0), -4000, 4000),
    rot: clamp(n(p.rot, 0), -180, 180),
    flip: p.flip === true,
  };
}

/** Transformación CSS de la foto (centrada en el visor). */
export function photoTransform(p: PhotoState): string {
  return `translate(-50%, -50%) translate(${p.x}px, ${p.y}px) rotate(${p.rot}deg) scale(${p.flip ? -p.scale : p.scale}, ${p.scale})`;
}

export class PhotoOverlay {
  state: PhotoState = { ...DEFAULT_PHOTO };
  hasPhoto = false;
  fileName = "";
  moving = false;
  private img: HTMLImageElement;
  private url = "";
  /** Copia reducida (JPEG) para guardar en el caso. */
  private dataUrl = "";
  private drag: { x: number; y: number } | null = null;

  get element(): HTMLImageElement { return this.img; }

  constructor(host: HTMLElement, private onChange: () => void) {
    this.img = document.createElement("img");
    this.img.id = "photo-overlay";
    this.img.alt = "";
    this.img.draggable = false;
    this.img.hidden = true;
    host.appendChild(this.img);
    this.img.addEventListener("pointerdown", (e) => {
      if (!this.moving) return;
      this.drag = { x: e.clientX, y: e.clientY };
      this.img.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    this.img.addEventListener("pointermove", (e) => {
      if (!this.drag) return;
      this.state.x += e.clientX - this.drag.x;
      this.state.y += e.clientY - this.drag.y;
      this.drag = { x: e.clientX, y: e.clientY };
      this.apply();
    });
    const end = (): void => { if (this.drag) { this.drag = null; this.onChange(); } };
    this.img.addEventListener("pointerup", end);
    this.img.addEventListener("pointercancel", end);
    this.img.addEventListener("wheel", (e) => {
      if (!this.moving) return;
      e.preventDefault();
      this.state.scale = clamp(this.state.scale * (e.deltaY < 0 ? 1.04 : 1 / 1.04), 0.1, 5);
      this.apply();
      this.onChange();
    }, { passive: false });
  }

  load(file: File): void {
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = URL.createObjectURL(file);
    this.fileName = file.name;
    this.hasPhoto = true;
    this.state = { ...DEFAULT_PHOTO };
    this.img.src = this.url;
    this.dataUrl = "";
    void shrink(file).then((d) => { if (this.url) this.dataUrl = d; });
    this.apply();
  }

  /** Para guardar en el caso: foto reducida + ajuste (undefined si no hay foto). */
  exportState(): PhotoSave | undefined {
    return this.hasPhoto && this.dataUrl ? { name: this.fileName, dataUrl: this.dataUrl, state: { ...this.state } } : undefined;
  }

  /** Restaura una foto guardada (ignora datos que no sean una imagen). */
  importState(d?: PhotoSave): void {
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = "";
    if (!d || typeof d.dataUrl !== "string" || !d.dataUrl.startsWith("data:image/")) { this.hasPhoto = false; this.dataUrl = ""; this.fileName = ""; this.apply(); return; }
    this.hasPhoto = true;
    this.fileName = String(d.name ?? "foto");
    this.dataUrl = d.dataUrl;
    this.img.src = d.dataUrl;
    this.state = sanitizePhoto(d.state ?? {});
    this.apply();
  }

  remove(): void {
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = "";
    this.dataUrl = "";
    this.hasPhoto = false;
    this.fileName = "";
    this.moving = false;
    this.img.removeAttribute("src");
    this.apply();
  }

  set(patch: Partial<PhotoState>): void {
    this.state = sanitizePhoto({ ...this.state, ...patch });
    this.apply();
  }

  reset(): void {
    this.state = { ...DEFAULT_PHOTO };
    this.apply();
  }

  setMoving(on: boolean): void {
    this.moving = on && this.hasPhoto;
    this.apply();
  }

  private apply(): void {
    const s = this.state;
    this.img.hidden = !this.hasPhoto || !s.visible;
    this.img.style.opacity = String(s.opacity);
    this.img.style.transform = photoTransform(s);
    this.img.style.pointerEvents = this.moving ? "auto" : "none";
    this.img.classList.toggle("moving", this.moving);
  }
}
