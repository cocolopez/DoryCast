// Pestaña «Cefalometría» (dentro de Medidas): cargar una telerradiografía lateral, calibrarla con una regla, marcar los puntos
// y ver medidas, normas, biotipo y patrón esquelético. La matemática está en src/ceph/ (pura, con pruebas).

import { PUNTO_INDICE, PUNTOS_TRAZADO, GRUPOS_PUNTOS, type Pt } from "../ceph/points";
import { lineasTrazado, ESTUDIOS_TRAZADO } from "../ceph/trazado";
import { ESTUDIOS_CEFA, ValoresCefa, evaluarVert, fmtCefa, sugerirPatron, textoFirmeza, NOMBRE_PATRON, edadCefaTexto } from "../ceph/normas";
import { cephVacio, calibrar, leerEdad, medidasDe, puntosDelEstudio, resultadosDe, informeCefa, resumenTexto, type CephState } from "../ceph/session";
import { readFileBytes } from "./readFile";
import { buildCephReport } from "../report/cephReport";

export interface CephDeps {
  status(msg: string): void;
  esc(s: string): string;
  /** se llama cuando cambia algo que se guarda en el caso */
  changed(): void;
  /** guarda un archivo (diálogo o descarga) */
  save?(name: string, bytes: Uint8Array, description: string, ext: string, mime?: string): Promise<"saved" | "cancelled">;
  caseName?(): string;
}

/** Lo que se guarda en el .dory (la imagen va aparte como binario). */
export interface CephSaved { points: Record<string, Pt>; mmPorPx: number | null; edad: string; estudio: string; calibMm?: number; calibA?: Pt; calibB?: Pt; imgName?: string; imgMime?: string }

const mimeOf = (name: string): string => (/\.png$/i.test(name) ? "image/png" : "image/jpeg");

export class CephController {
  private st: CephState = cephVacio();
  private img: { bytes: Uint8Array; name: string; bitmap: ImageBitmap } | null = null;
  // editor
  private modal: HTMLElement | null = null;
  private canvas!: HTMLCanvasElement;
  private view = { s: 1, ox: 0, oy: 0 };
  private cur: string | null = null; // punto que se va a colocar
  private mode: "puntos" | "calibrar" | "regla" = "puntos";
  /** regla libre (no se guarda): dos puntos en la imagen */
  private rule: Pt[] = [];
  private calib: Pt[] = [];
  private sideTab: "puntos" | "resultados" = "puntos";

  constructor(private readonly host: HTMLElement, private readonly d: CephDeps) {}

  reset(): void {
    this.st = cephVacio();
    this.img?.bitmap.close();
    this.img = null;
    this.closeEditor();
    this.render();
  }

  hasData(): boolean { return this.img !== null || Object.keys(this.st.points).length > 0; }

  // ------------------------------------------------------------ guardar / abrir
  exportState(): { data: CephSaved; blobs: Record<string, Uint8Array> } | undefined {
    if (!this.hasData()) return undefined;
    const { points, mmPorPx, edad, estudio, calibMm, calibA, calibB } = this.st;
    return {
      data: { points, mmPorPx, edad, estudio, calibMm, calibA, calibB, imgName: this.img?.name, imgMime: this.img ? mimeOf(this.img.name) : undefined },
      blobs: this.img ? { "cefalometria.imagen": this.img.bytes } : {},
    };
  }

  async importState(data: CephSaved | undefined, bytes: Uint8Array | undefined): Promise<void> {
    this.reset();
    if (!data) return;
    this.st = { points: data.points ?? {}, mmPorPx: data.mmPorPx ?? null, edad: data.edad ?? "", estudio: data.estudio ?? "steiner", calibMm: data.calibMm, calibA: data.calibA, calibB: data.calibB };
    if (bytes && data.imgName) {
      try { await this.setImage(bytes, data.imgName); } catch { /* la imagen no se pudo leer: quedan los puntos */ }
    }
    this.render();
  }

  /** Carga una imagen generada (p. ej. la lateral del CBCT) con su escala exacta; reemplaza el trazado actual. */
  async loadGenerated(bytes: Uint8Array, name: string, mmPorPx: number): Promise<void> {
    this.reset();
    await this.setImage(bytes, name);
    this.st.mmPorPx = mmPorPx;
    this.d.changed();
    this.render();
  }

  private async setImage(bytes: Uint8Array, name: string): Promise<void> {
    const bitmap = await createImageBitmap(new Blob([bytes as BlobPart], { type: mimeOf(name) }));
    this.img?.bitmap.close();
    this.img = { bytes, name, bitmap };
  }

  // ------------------------------------------------------------ panel
  render(): void {
    const e = this.d.esc;
    const n = Object.keys(this.st.points).length;
    const edad = leerEdad(this.st.edad);
    this.host.innerHTML = `
      <h2>Cefalometría</h2>
      <p class="lead">Telerradiografía lateral: calibrá con una regla, marcá los puntos y mirá las medidas de Ricketts, Harvold, Jarabak, McNamara y Steiner.</p>
      <h3>Radiografía</h3>
      <div class="row"><span class="grow sub">${this.img ? e(this.img.name) : "Sin cargar"}</span><button class="btn" id="ce-open">${this.img ? "Cambiar" : "Abrir"}</button></div>
      <input type="file" id="ce-file" accept="image/png,image/jpeg" hidden />
      <div class="row"><span class="grow sub">Edad del paciente (años)</span><input type="text" inputmode="decimal" id="ce-age" value="${e(this.st.edad)}" style="width:70px" placeholder="14,5"/></div>
      <p class="sub">${edad !== null ? `Las normas se ajustan a ${edadCefaTexto(edad)}.` : "Sin edad no se comparan con las normas (igual se calculan las medidas)."}</p>
      <h3>Trazado</h3>
      <button class="btn primary" id="ce-edit" ${this.img ? "" : "disabled"}>Abrir el editor de trazado</button>
      <p class="sub">${this.st.mmPorPx ? `Escala: ${fmtCefa(this.st.mmPorPx, 4)} mm por píxel${this.st.calibMm ? ` (regla de ${fmtCefa(this.st.calibMm, 1)} mm)` : ""}.` : "Sin escala: solo salen los ángulos. Calibrá con una regla dentro del editor."} Puntos marcados: ${n}.</p>
      ${n ? `<h3>Resultados</h3><div id="ce-res">${this.resultsHtml()}</div>
        <div class="row" style="flex-wrap:wrap"><button class="btn small" id="ce-copy">Copiar resultados</button> <button class="btn small" id="ce-pdf">Informe (PDF)</button> <button class="btn small" id="ce-png">Imagen trazada (PNG)</button> <button class="btn small" id="ce-clear">Borrar el trazado</button></div>` : ""}
      <p class="note">Las medidas siguen las definiciones habituales y se comprobaron contra Nemoceph en un caso; las normas son orientativas. La marcación y el criterio son del profesional.</p>`;
    const q = <T extends HTMLElement>(s: string): T | null => this.host.querySelector<T>(s);
    q("#ce-open")!.addEventListener("click", () => q<HTMLInputElement>("#ce-file")!.click());
    q<HTMLInputElement>("#ce-file")!.addEventListener("change", async (ev) => {
      const f = (ev.target as HTMLInputElement).files?.[0];
      if (!f) return;
      try {
        await this.setImage(new Uint8Array(await readFileBytes(f)), f.name);
        this.d.status(`Radiografía: ${f.name}. Tocá «Abrir el editor de trazado».`);
        this.d.changed();
      } catch (err) { this.d.status(`No se pudo abrir la imagen: ${(err as Error).message}`); }
      this.render();
    });
    q<HTMLInputElement>("#ce-age")!.addEventListener("change", (ev) => { this.st.edad = (ev.target as HTMLInputElement).value; this.d.changed(); this.render(); });
    q("#ce-edit")?.addEventListener("click", () => this.openEditor());
    q("#ce-copy")?.addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(resumenTexto(this.st)); this.d.status("Resultados copiados."); } catch { this.d.status("No se pudo copiar."); }
    });
    q("#ce-pdf")?.addEventListener("click", () => void this.exportPdf());
    q("#ce-png")?.addEventListener("click", () => void this.exportPng());
    q("#ce-clear")?.addEventListener("click", () => { this.st.points = {}; this.d.changed(); this.render(); });
    q<HTMLSelectElement>("#ce-study")?.addEventListener("change", (ev) => { this.st.estudio = (ev.target as HTMLSelectElement).value; this.render(); });
  }

  /** Resultados en HTML: selector de estudio, tabla con normas, biotipo y patrón. */
  private resultsHtml(): string {
    const e = this.d.esc;
    const estudios = [...ESTUDIOS_CEFA];
    const sel = `<select id="ce-study">${estudios.map((x) => `<option value="${x.clave}" ${x.clave === this.st.estudio ? "selected" : ""}>${e(x.nombre)}</option>`).join("")}</select>`;
    const r = resultadosDe(this.st, this.st.estudio);
    const edad = leerEdad(this.st.edad);
    const tabla = !r || !r.grupos.length
      ? `<p class="sub">Con los puntos marcados todavía no sale ninguna medida de este estudio.${this.st.mmPorPx ? "" : " Las medidas en mm necesitan la escala."}</p>`
      : `<p class="sub">${e(r.estudio.nota)}</p>` + r.grupos.map((g) => `<h4 class="ce-h">${e(g.titulo)}</h4><table class="ce-tab">${g.filas.map((f) => `<tr><td>${e(f.nombre)}</td><td><b>${fmtCefa(f.valor!, 1)}${f.unidad}</b></td><td class="sub">${f.res ? `${fmtCefa(f.res.media, 1)} ± ${fmtCefa(f.res.desv, 1)}` : ""}</td><td class="ce-cl ${f.res && f.res.unidades !== 0 ? "off" : ""}">${f.res ? `${e(f.marcas)} ${e(f.res.clase)}` : ""}</td></tr>`).join("")}</table>`).join("");
    let extra = "";
    if (edad !== null) {
      const vals = new ValoresCefa(medidasDe(this.st));
      const vert = evaluarVert(edad, vals);
      if (vert) extra += `<h4 class="ce-h">Biotipo facial (VERT)</h4><p>${fmtCefa(vert.total, 2)} → <b>${e(vert.clase)}</b></p>`;
      const pat = sugerirPatron(medidasDe(this.st), edad);
      if (pat) extra += `<h4 class="ce-h">Patrón esquelético sugerido</h4><p><b>${NOMBRE_PATRON[pat.patron]}</b> <span class="sub">(${textoFirmeza(pat.firmeza)})</span></p>${pat.argumentos.map((a) => `<p class="sub">${e(a)}</p>`).join("")}<p class="sub">Es solo una sugerencia: la decisión es del profesional.</p>`;
    }
    return `<div class="row"><span class="grow sub">Estudio</span>${sel}</div>${tabla}${extra}`;
  }

  // ------------------------------------------------------------ editor
  private openEditor(): void {
    if (!this.img || this.modal) return;
    const e = this.d.esc;
    const m = document.createElement("div");
    m.className = "modal ce-modal";
    m.innerHTML = `<div class="ce-ed">
      <div class="ce-bar">
        <b>Trazado cefalométrico</b>
        <span class="grow"></span>
        <button class="btn small" id="ce-calib">Calibrar con una regla</button>
        <button class="btn small" id="ce-rule">Regla</button>
        <button class="btn small" id="ce-fit">Ajustar</button>
        <button class="btn primary small" id="ce-close">Listo</button>
      </div>
      <div class="ce-main">
        <div class="ce-cv"><canvas id="ce-canvas"></canvas><div class="ce-hint" id="ce-hint"></div></div>
        <div class="ce-side">
          <div class="mtabs"><button class="mtab sel" data-st="puntos"><span>Puntos</span></button><button class="mtab" data-st="resultados"><span>Resultados</span></button></div>
          <div id="ce-sidebody"></div>
        </div>
      </div></div>`;
    document.body.appendChild(m);
    this.modal = m;
    this.canvas = m.querySelector("#ce-canvas")!;
    this.mode = "puntos";
    this.calib = [];
    const first = puntosDelEstudio(this.st.estudio).find((c) => !this.st.points[c]) ?? PUNTOS_TRAZADO.find((p) => !this.st.points[p.clave])?.clave ?? null;
    this.cur = first;
    m.querySelector("#ce-close")!.addEventListener("click", () => this.closeEditor());
    m.querySelector("#ce-fit")!.addEventListener("click", () => { this.fit(); this.draw(); });
    m.querySelector("#ce-calib")!.addEventListener("click", () => { this.mode = "calibrar"; this.calib = []; this.refreshHint(); this.draw(); });
    m.querySelector("#ce-rule")!.addEventListener("click", () => {
      this.mode = this.mode === "regla" ? "puntos" : "regla";
      this.rule = [];
      m.querySelector("#ce-rule")!.classList.toggle("primary", this.mode === "regla");
      this.refreshHint(); this.draw();
    });
    m.querySelectorAll<HTMLButtonElement>("[data-st]").forEach((b) => b.addEventListener("click", () => {
      this.sideTab = b.dataset.st as "puntos" | "resultados";
      m.querySelectorAll(".mtab").forEach((x) => x.classList.toggle("sel", x === b));
      this.renderSide();
    }));
    this.bindCanvas();
    requestAnimationFrame(() => { this.resize(); this.fit(); this.renderSide(); this.refreshHint(); this.draw(); });
    window.addEventListener("resize", this.onResize);
    void e;
  }

  private readonly onResize = (): void => { this.resize(); this.draw(); };

  private closeEditor(): void {
    if (!this.modal) return;
    window.removeEventListener("resize", this.onResize);
    this.modal.remove();
    this.modal = null;
    this.d.changed();
    this.render();
  }

  private resize(): void {
    const cv = this.canvas.parentElement!;
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.max(1, Math.round(cv.clientWidth * dpr));
    this.canvas.height = Math.max(1, Math.round(cv.clientHeight * dpr));
    this.canvas.style.width = cv.clientWidth + "px";
    this.canvas.style.height = cv.clientHeight + "px";
  }

  private fit(): void {
    if (!this.img) return;
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    const s = Math.min(w / this.img.bitmap.width, h / this.img.bitmap.height);
    this.view = { s, ox: (w - this.img.bitmap.width * s) / 2, oy: (h - this.img.bitmap.height * s) / 2 };
  }

  private toImg(x: number, y: number): Pt { return { x: (x - this.view.ox) / this.view.s, y: (y - this.view.oy) / this.view.s }; }
  private toScr(p: Pt): Pt { return { x: p.x * this.view.s + this.view.ox, y: p.y * this.view.s + this.view.oy }; }

  private refreshHint(): void {
    const h = this.modal?.querySelector<HTMLElement>("#ce-hint");
    if (!h) return;
    if (this.mode === "regla") {
      const [a, b] = this.rule;
      h.textContent = !a ? "Regla: tocá el primer extremo de lo que querés medir." : !b ? "Regla: tocá el otro extremo." : `Distancia: ${this.ruleText()}. Tocá para medir otra o apretá «Regla» para volver a los puntos.`;
    } else if (this.mode === "calibrar") h.textContent = this.calib.length === 0 ? "Calibrar: tocá el primer extremo de la regla de la radiografía." : "Calibrar: tocá el otro extremo de la regla.";
    else if (this.cur) h.textContent = `Tocá: ${PUNTO_INDICE.get(this.cur)?.nombre ?? this.cur}. ${PUNTO_INDICE.get(this.cur)?.ayuda ?? ""}`;
    else h.textContent = "Elegí un punto de la lista para colocarlo o arrastrá uno para corregirlo.";
  }

  /** Radiografía con el trazado dibujado, a resolución de la imagen (máx. 2400 px de lado). */
  private renderTrazado(): HTMLCanvasElement | null {
    if (!this.img) return null;
    const bw = this.img.bitmap.width, bh = this.img.bitmap.height;
    const k = Math.min(1, 2400 / Math.max(bw, bh));
    const cv = document.createElement("canvas");
    cv.width = Math.round(bw * k); cv.height = Math.round(bh * k);
    const ctx = cv.getContext("2d")!;
    ctx.drawImage(this.img.bitmap, 0, 0, cv.width, cv.height);
    const fs = Math.max(11, Math.round(cv.width / 80)), r = Math.max(3, fs / 3.2);
    const { lineas, calculados } = lineasTrazado(this.st.points);
    const est = this.st.estudio;
    ctx.lineWidth = Math.max(1.5, fs / 8);
    ctx.strokeStyle = "rgba(254,198,5,.95)";
    for (const l of lineas) {
      if (est !== "todos" && !l.estudios.includes(est)) continue;
      ctx.beginPath(); ctx.moveTo(l.a.x * k, l.a.y * k); ctx.lineTo(l.b.x * k, l.b.y * k); ctx.stroke();
    }
    ctx.font = `${fs}px system-ui, sans-serif`;
    ctx.lineJoin = "round";
    const label = (t: string, x: number, y: number, col: string): void => {
      ctx.lineWidth = fs / 4; ctx.strokeStyle = "rgba(0,0,0,.75)"; ctx.strokeText(t, x, y); ctx.fillStyle = col; ctx.fillText(t, x, y);
    };
    for (const c of calculados) { ctx.strokeStyle = "#7fd0ff"; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(c.p.x * k, c.p.y * k, r, 0, 7); ctx.stroke(); label(c.nombre, c.p.x * k + r + 2, c.p.y * k - r, "#7fd0ff"); }
    for (const [c, q] of Object.entries(this.st.points)) {
      ctx.fillStyle = "#0561FD"; ctx.strokeStyle = "#fff"; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(q.x * k, q.y * k, r, 0, 7); ctx.fill(); ctx.stroke();
      label(c, q.x * k + r + 3, q.y * k - r - 1, "#fff");
    }
    return cv;
  }

  private async blobBytes(cv: HTMLCanvasElement, type: string, q?: number): Promise<Uint8Array> {
    const b: Blob = await new Promise((res, rej) => cv.toBlob((x) => (x ? res(x) : rej(new Error("no se pudo codificar la imagen"))), type, q));
    return new Uint8Array(await b.arrayBuffer());
  }

  private baseName(): string {
    const n = (this.d.caseName?.() || "").trim();
    return (n || "cefalometria").replace(/[^\p{L}\p{N} ._-]/gu, "");
  }

  private async exportPng(): Promise<void> {
    const cv = this.renderTrazado();
    if (!cv || !this.d.save) return;
    try {
      const r = await this.d.save(`${this.baseName()} trazado.png`, await this.blobBytes(cv, "image/png"), "Imagen PNG", ".png", "image/png");
      if (r === "saved") this.d.status("Imagen con el trazado exportada.");
    } catch (err) { this.d.status(`No se pudo exportar: ${(err as Error).message}`); }
  }

  private async exportPdf(): Promise<void> {
    const cv = this.renderTrazado();
    const info = informeCefa(this.st, this.st.estudio === "todos" ? ESTUDIOS_CEFA[0].clave : this.st.estudio);
    if (!cv || !info || !this.d.save) return;
    try {
      const jpeg = await this.blobBytes(cv, "image/jpeg", 0.9);
      const pdf = buildCephReport({
        title: this.baseName(),
        date: new Date().toLocaleDateString("es-AR"),
        info,
        image: { jpeg, w: cv.width, h: cv.height },
      });
      const r = await this.d.save(`${this.baseName()} cefalometria.pdf`, pdf, "Informe PDF", ".pdf", "application/pdf");
      if (r === "saved") this.d.status("Informe de cefalometría exportado.");
    } catch (err) { this.d.status(`No se pudo exportar: ${(err as Error).message}`); }
  }

  private ruleText(): string {
    const [a, b] = this.rule;
    if (!a || !b) return "";
    const px = Math.hypot(b.x - a.x, b.y - a.y);
    return this.st.mmPorPx ? `${fmtCefa(px * this.st.mmPorPx, 1)} mm` : `${fmtCefa(px, 0)} px (sin escala: calibrá para ver mm)`;
  }

  private nextToPlace(after: string | null): string | null {
    const lista = this.st.estudio === "todos" ? PUNTOS_TRAZADO.map((p) => p.clave) : puntosDelEstudio(this.st.estudio);
    const ord = lista.length ? lista : PUNTOS_TRAZADO.map((p) => p.clave);
    const i = after ? ord.indexOf(after) : -1;
    const rot = [...ord.slice(i + 1), ...ord.slice(0, i + 1)];
    return rot.find((c) => !this.st.points[c]) ?? null;
  }

  private bindCanvas(): void {
    const cv = this.canvas;
    const ptrs = new Map<number, { x: number; y: number }>();
    let drag: { kind: "pan" | "point"; key?: string; sx: number; sy: number; ox: number; oy: number; moved: boolean } | null = null;
    let pinch: { d: number; s: number } | null = null;
    const pos = (ev: PointerEvent): { x: number; y: number } => { const r = cv.getBoundingClientRect(); return { x: ev.clientX - r.left, y: ev.clientY - r.top }; };
    const hit = (x: number, y: number): string | null => {
      let best: string | null = null, bd = 14;
      for (const [c, p] of Object.entries(this.st.points)) { const q = this.toScr(p); const dd = Math.hypot(q.x - x, q.y - y); if (dd < bd) { bd = dd; best = c; } }
      return best;
    };
    cv.addEventListener("pointerdown", (ev) => {
      cv.setPointerCapture(ev.pointerId);
      const p = pos(ev);
      ptrs.set(ev.pointerId, p);
      if (ptrs.size === 2) {
        const [a, b] = [...ptrs.values()];
        pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), s: this.view.s };
        drag = null;
        return;
      }
      const h = this.mode === "puntos" ? hit(p.x, p.y) : null;
      drag = h ? { kind: "point", key: h, sx: p.x, sy: p.y, ox: 0, oy: 0, moved: false } : { kind: "pan", sx: p.x, sy: p.y, ox: this.view.ox, oy: this.view.oy, moved: false };
    });
    cv.addEventListener("pointermove", (ev) => {
      if (!ptrs.has(ev.pointerId)) return;
      const p = pos(ev);
      ptrs.set(ev.pointerId, p);
      if (pinch && ptrs.size === 2) {
        const [a, b] = [...ptrs.values()];
        const ns = Math.max(0.05, Math.min(20, pinch.s * (Math.hypot(a.x - b.x, a.y - b.y) / pinch.d)));
        this.zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, ns);
        this.draw();
        return;
      }
      if (!drag) return;
      if (Math.hypot(p.x - drag.sx, p.y - drag.sy) > 4) drag.moved = true;
      if (!drag.moved) return;
      if (drag.kind === "pan") { this.view.ox = drag.ox + p.x - drag.sx; this.view.oy = drag.oy + p.y - drag.sy; }
      else this.st.points[drag.key!] = this.toImg(p.x, p.y);
      this.draw();
    });
    const up = (ev: PointerEvent): void => {
      const p = pos(ev);
      ptrs.delete(ev.pointerId);
      if (ptrs.size < 2) pinch = null;
      const d = drag;
      drag = null;
      if (!d) return;
      if (d.moved) { if (d.kind === "point") { this.d.changed(); this.renderSide(); } return; }
      // toque sin arrastre: colocar punto / marcar calibración / elegir un punto existente
      if (d.kind === "point") { this.cur = d.key!; this.refreshHint(); this.renderSide(); this.draw(); return; }
      const ip = this.toImg(p.x, p.y);
      if (this.mode === "regla") {
        if (this.rule.length >= 2) this.rule = [];
        this.rule.push(ip);
        this.refreshHint(); this.draw();
      } else if (this.mode === "calibrar") {
        if (this.calib.length >= 2) return;
        this.calib.push(ip);
        if (this.calib.length === 2) { this.draw(); this.askCalib(); return; }
        this.refreshHint(); this.draw();
      } else if (this.cur) {
        this.st.points[this.cur] = ip;
        this.cur = this.nextToPlace(this.cur);
        this.d.changed();
        this.refreshHint(); this.renderSide(); this.draw();
      }
    };
    cv.addEventListener("pointerup", up);
    cv.addEventListener("pointercancel", (ev) => { ptrs.delete(ev.pointerId); drag = null; pinch = null; });
    cv.addEventListener("wheel", (ev) => {
      ev.preventDefault();
      const r = cv.getBoundingClientRect();
      this.zoomAt(ev.clientX - r.left, ev.clientY - r.top, Math.max(0.05, Math.min(20, this.view.s * Math.exp(-ev.deltaY * 0.0015))));
      this.draw();
    }, { passive: false });
  }

  private zoomAt(x: number, y: number, ns: number): void {
    const ip = this.toImg(x, y);
    this.view.s = ns;
    this.view.ox = x - ip.x * ns;
    this.view.oy = y - ip.y * ns;
  }

  /** Pide los milímetros en la barra de ayuda (sin window.prompt, que no existe en todos los visores). */
  private askCalib(): void {
    const [a, b] = this.calib;
    const h = this.modal?.querySelector<HTMLElement>("#ce-hint");
    if (!h) return;
    h.innerHTML = `Esa distancia mide <input type="text" inputmode="decimal" id="ce-mm" value="${this.st.calibMm ?? 10}" style="width:60px"/> mm <button class="btn small primary" id="ce-mm-ok">Calibrar</button> <button class="btn small" id="ce-mm-no">Cancelar</button>`;
    const fin = (ok: boolean): void => {
      if (ok) {
        const mm = Number(h.querySelector<HTMLInputElement>("#ce-mm")!.value.trim().replace(",", "."));
        if (Number.isFinite(mm) && calibrar(this.st, a, b, mm)) { this.d.status(`Escala: ${fmtCefa(this.st.mmPorPx!, 4)} mm por píxel.`); this.d.changed(); }
        else this.d.status("La calibración no sirve: los puntos están muy juntos o los milímetros no son válidos.");
      }
      this.mode = "puntos";
      this.calib = [];
      this.refreshHint(); this.renderSide(); this.draw();
    };
    h.querySelector("#ce-mm-ok")!.addEventListener("click", () => fin(true));
    h.querySelector("#ce-mm-no")!.addEventListener("click", () => fin(false));
    h.querySelector<HTMLInputElement>("#ce-mm")!.addEventListener("keydown", (ev) => { if (ev.key === "Enter") fin(true); });
    h.querySelector<HTMLInputElement>("#ce-mm")!.focus();
  }

  // ------------------------------------------------------------ barra lateral
  private renderSide(): void {
    const body = this.modal?.querySelector<HTMLElement>("#ce-sidebody");
    if (!body) return;
    const e = this.d.esc;
    if (this.sideTab === "resultados") {
      body.innerHTML = this.resultsHtml();
      body.querySelector<HTMLSelectElement>("#ce-study")?.addEventListener("change", (ev) => { this.st.estudio = (ev.target as HTMLSelectElement).value; this.renderSide(); this.draw(); });
      return;
    }
    const estudios = [["todos", "Todos los puntos"], ...ESTUDIOS_CEFA.map((x) => [x.clave, x.nombre] as const)];
    const lista = this.st.estudio === "todos" ? null : new Set(puntosDelEstudio(this.st.estudio));
    let h = `<div class="row"><span class="grow sub">Marcar los puntos de</span><select id="ce-st2">${estudios.map(([k, n]) => `<option value="${k}" ${k === this.st.estudio ? "selected" : ""}>${e(n)}</option>`).join("")}</select></div>
      <div class="row"><span class="grow sub">Edad (años)</span><input type="text" inputmode="decimal" id="ce-age2" value="${e(this.st.edad)}" style="width:70px"/></div>`;
    for (const g of GRUPOS_PUNTOS) {
      const ps = PUNTOS_TRAZADO.filter((p) => p.grupo === g && (!lista || lista.has(p.clave)));
      if (!ps.length) continue;
      h += `<h4 class="ce-h">${e(g)}</h4>` + ps.map((p) => `<div class="ce-pt ${p.clave === this.cur ? "cur" : ""} ${this.st.points[p.clave] ? "done" : ""}" data-pt="${p.clave}" title="${e(p.ayuda)}"><span class="grow">${e(p.nombre)}</span>${this.st.points[p.clave] ? `<button class="btn small" data-del="${p.clave}" title="Quitar este punto">✕</button>` : ""}</div>`).join("");
    }
    body.innerHTML = h;
    body.querySelector<HTMLSelectElement>("#ce-st2")!.addEventListener("change", (ev) => { this.st.estudio = (ev.target as HTMLSelectElement).value; this.cur = this.nextToPlace(null); this.refreshHint(); this.renderSide(); this.draw(); });
    body.querySelector<HTMLInputElement>("#ce-age2")!.addEventListener("change", (ev) => { this.st.edad = (ev.target as HTMLInputElement).value; this.d.changed(); });
    body.querySelectorAll<HTMLElement>("[data-pt]").forEach((x) => x.addEventListener("click", (ev) => {
      const del = (ev.target as HTMLElement).closest<HTMLElement>("[data-del]");
      if (del) { delete this.st.points[del.dataset.del!]; this.cur = del.dataset.del!; this.d.changed(); }
      else { this.cur = x.dataset.pt!; this.mode = "puntos"; }
      this.refreshHint(); this.renderSide(); this.draw();
    }));
  }

  // ------------------------------------------------------------ dibujo
  private draw(): void {
    if (!this.img || !this.modal) return;
    const cv = this.canvas, ctx = cv.getContext("2d")!;
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "#101418";
    ctx.fillRect(0, 0, cv.clientWidth, cv.clientHeight);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(this.img.bitmap, this.view.ox, this.view.oy, this.img.bitmap.width * this.view.s, this.img.bitmap.height * this.view.s);
    // líneas del trazado (solo las del estudio elegido; con «todos», todas)
    const { lineas, calculados } = lineasTrazado(this.st.points);
    const est = this.st.estudio;
    ctx.lineWidth = 1.5;
    for (const l of lineas) {
      if (est !== "todos" && !l.estudios.includes(est)) continue;
      const a = this.toScr(l.a), b = this.toScr(l.b);
      ctx.strokeStyle = "rgba(254,198,5,.9)";
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    }
    ctx.font = "11px system-ui, sans-serif";
    for (const c of calculados) {
      const q = this.toScr(c.p);
      ctx.strokeStyle = "#7fd0ff"; ctx.beginPath(); ctx.arc(q.x, q.y, 4, 0, 7); ctx.stroke();
      ctx.fillStyle = "#7fd0ff"; ctx.fillText(c.nombre, q.x + 6, q.y - 5);
    }
    for (const [c, p] of Object.entries(this.st.points)) {
      const q = this.toScr(p);
      ctx.fillStyle = c === this.cur ? "#ffffff" : "#0561FD";
      ctx.strokeStyle = "#fff"; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(q.x, q.y, 4, 0, 7); ctx.fill(); ctx.stroke();
      ctx.fillStyle = "#fff"; ctx.strokeStyle = "rgba(0,0,0,.7)"; ctx.lineWidth = 3;
      ctx.strokeText(c, q.x + 7, q.y - 6); ctx.fillText(c, q.x + 7, q.y - 6);
    }
    if (this.rule.length) {
      ctx.strokeStyle = "#35d07f"; ctx.fillStyle = "#35d07f"; ctx.lineWidth = 1.5;
      const qs = this.rule.map((q) => this.toScr(q));
      qs.forEach((q) => { ctx.beginPath(); ctx.arc(q.x, q.y, 3, 0, 7); ctx.fill(); });
      if (qs.length === 2) {
        ctx.beginPath(); ctx.moveTo(qs[0].x, qs[0].y); ctx.lineTo(qs[1].x, qs[1].y); ctx.stroke();
        ctx.font = "12px system-ui, sans-serif"; ctx.strokeStyle = "rgba(0,0,0,.7)"; ctx.lineWidth = 3;
        const mx = (qs[0].x + qs[1].x) / 2 + 6, my = (qs[0].y + qs[1].y) / 2 - 6;
        ctx.strokeText(this.ruleText(), mx, my); ctx.fillText(this.ruleText(), mx, my);
      }
    }
    const cal = this.mode === "calibrar" ? this.calib : this.st.calibA && this.st.calibB ? [this.st.calibA, this.st.calibB] : [];
    if (cal.length) {
      ctx.strokeStyle = "#ff5a5a"; ctx.fillStyle = "#ff5a5a"; ctx.lineWidth = 1.5;
      const qs = cal.map((p) => this.toScr(p));
      qs.forEach((q) => { ctx.beginPath(); ctx.arc(q.x, q.y, 3, 0, 7); ctx.fill(); });
      if (qs.length === 2) { ctx.beginPath(); ctx.moveTo(qs[0].x, qs[0].y); ctx.lineTo(qs[1].x, qs[1].y); ctx.stroke(); }
    }
  }
}

/** Para tests/otros: estudios disponibles. */
export const ESTUDIOS_DISPONIBLES = ESTUDIOS_TRAZADO;
