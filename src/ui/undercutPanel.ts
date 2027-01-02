// Pestaña «Retención» (en Medidas): mapa de zonas retentivas de una arcada y búsqueda de la mejor dirección de remoción.
// La matemática está en src/analysis/undercut.ts (pura, con pruebas).

import type { Viewer } from "../viewer";
import { bestInsertion, prepareMesh, undercutColors, undercutMap, UNDERCUT_CAP, type PreparedMesh } from "../analysis/undercut";
import type { Vec3 } from "../analysis/vec";
import { planRetainer, alambreSugerido, type RetainerPath } from "../analysis/retainer";
import type { ToothMetric } from "../analysis/toothMetrics";
import { wireTube } from "../export/wire";
import { toBinaryStl } from "../export/stl";
import { buildPlate, planLabialBow, plateMask, splintMask, type LabialBow, type PlateResult } from "../analysis/removable";

type Arch = "upper" | "lower";

export interface UndercutDeps {
  host: HTMLElement;
  viewer: Viewer;
  status(msg: string): void;
  esc(s: string): string;
  has(arch: Arch): boolean;
  /** etiquetas de segmentación por vértice (>0 = diente) o null si no hay segmentación */
  labels(arch: Arch): Int16Array | null;
  /** vuelve al color normal de la arcada */
  restoreColors(arch: Arch): void;
  /** datos de los dientes segmentados de la arcada, o null */
  teeth(arch: Arch): { positions: ArrayLike<number>; labels: ArrayLike<number>; metrics: readonly ToothMetric[] } | null;
  save(name: string, bytes: Uint8Array, description: string, ext: string, mime?: string): Promise<"saved" | "cancelled">;
}

const fmt = (x: number, d = 1): string => x.toFixed(d).replace(".", ",");

export class UndercutController {
  private arch: Arch = "upper";
  private onlyTeeth = true;
  private dir: Partial<Record<Arch, { dir: Vec3; tilt: number }>> = {};
  private painted: Partial<Record<Arch, boolean>> = {};
  private info = "";
  private busy = false;
  private wire: { arch: Arch; path: RetainerPath; radius: number } | null = null;
  private wireShown = false;
  private drop = "3";
  private off = "0,35";
  private diam = "0,4";
  private plate: { arch: Arch; res: PlateResult; bow: LabialBow | null } | null = null;
  private plateShown = false;
  private splint: { arch: Arch; res: PlateResult } | null = null;
  private splintShown = false;
  private sp = { thick: "2", cover: "4", flat: true, block: true };
  private pl = { thick: "1,5", extent: "20", cover: "3", block: true, bowDrop: "5", bowDiam: "0,9" };
  private cache: { arch: Arch; geo: unknown; mesh: PreparedMesh } | null = null;

  constructor(private readonly d: UndercutDeps) {}

  reset(): void { this.clearAll(); this.wire = null; this.wireShown = false; this.plate = null; this.plateShown = false; this.splint = null; this.splintShown = false; this.d.viewer.setWire(null); this.dir = {}; this.info = ""; this.cache = null; this.render(); }

  /** Hacia dónde mira la superficie de masticación (= hacia donde se retira el aparato). */
  private facing(arch: Arch): Vec3 {
    const up = this.d.viewer.upInModelSpace();
    return arch === "upper" ? [-up[0], -up[1], -up[2]] : up;
  }

  private mesh(arch: Arch): PreparedMesh | null {
    const geo = this.d.viewer.getGeometry(arch);
    if (!geo) return null;
    if (this.cache && this.cache.arch === arch && this.cache.geo === geo) return this.cache.mesh;
    const mesh = prepareMesh(geo, this.facing(arch));
    this.cache = { arch, geo, mesh };
    return mesh;
  }

  private mask(arch: Arch, count: number): Uint8Array | null {
    if (!this.onlyTeeth) return null;
    const lab = this.d.labels(arch);
    if (!lab || lab.length !== count) return null;
    const m = new Uint8Array(count);
    for (let i = 0; i < count; i++) m[i] = lab[i] > 0 ? 1 : 0;
    return m;
  }

  private clearAll(): void {
    for (const a of ["upper", "lower"] as Arch[]) if (this.painted[a]) { this.d.restoreColors(a); this.painted[a] = false; }
  }

  render(): void {
    const e = this.d.esc;
    const loaded = (["upper", "lower"] as Arch[]).filter((a) => this.d.has(a));
    if (loaded.length && !loaded.includes(this.arch)) this.arch = loaded[0];
    const hasSeg = !!this.d.labels(this.arch);
    const dir = this.dir[this.arch];
    this.d.host.innerHTML = `
      <h2>Retención</h2>
      <p class="lead">Zonas retentivas (socavados) de la arcada para una dirección de remoción: sirve para retenedores removibles, alineadores y cubetas.</p>
      ${loaded.length ? `
      <div class="row"><span class="grow sub">Arcada</span>
        <select id="uc-arch">${loaded.map((a) => `<option value="${a}" ${a === this.arch ? "selected" : ""}>${a === "upper" ? "Superior" : "Inferior"}</option>`).join("")}</select></div>
      <label class="row"><input type="checkbox" id="uc-teeth" ${this.onlyTeeth && hasSeg ? "checked" : ""} ${hasSeg ? "" : "disabled"}/> <span class="grow">Solo los dientes segmentados</span></label>
      <p class="sub">Dirección de remoción: ${dir && dir.tilt > 0.01 ? `inclinada ${fmt(dir.tilt, 0)}° respecto del eje oclusal` : "eje oclusal (recta)"}.</p>
      <div class="row"><button class="btn" id="uc-best" ${this.busy ? "disabled" : ""}>Buscar la mejor dirección</button> <button class="btn" id="uc-axis" ${dir ? "" : "disabled"}>Volver al eje recto</button></div>
      <button class="btn primary" id="uc-go" ${this.busy ? "disabled" : ""}>Calcular el mapa de zonas retentivas</button>
      ${this.painted[this.arch] ? `<button class="btn" id="uc-clear">Quitar los colores</button>` : ""}
      ${this.info ? `<div class="card"><div class="sub">${e(this.info).replace(/\n/g, "<br/>")}</div></div>` : ""}
      <p class="sub">Colores: gris = camino libre; amarillo a rojo = zona retentiva, rojo desde ${fmt(UNDERCUT_CAP, 1)} mm. La profundidad es el espesor de bloqueo (cera) que haría falta.</p>`
        : `<p class="sub">Cargá un modelo para medir la retención.</p>`}
      ${this.retainerHtml()}
      ${this.plateHtml()}
      ${this.splintHtml()}
      <p class="note">Es una estimación sobre los vértices del escaneo. No reemplaza a un paralelizador ni a la revisión del profesional. Sin segmentar, se evalúa la zona alta de la arcada (corona y algo de encía). Usa la orientación arriba/abajo del modelo: si el mapa sale raro (mucho más retentivo de lo esperable), revisá «Invertir arriba/abajo» en Modelos.</p>`;
    const q = <T extends HTMLElement>(s: string): T | null => this.d.host.querySelector<T>(s);
    q<HTMLSelectElement>("#uc-arch")?.addEventListener("change", (ev) => { this.arch = (ev.target as HTMLSelectElement).value as Arch; this.info = ""; this.render(); });
    q<HTMLInputElement>("#uc-teeth")?.addEventListener("change", (ev) => { this.onlyTeeth = (ev.target as HTMLInputElement).checked; });
    q("#uc-best")?.addEventListener("click", () => void this.search());
    q("#uc-axis")?.addEventListener("click", () => { delete this.dir[this.arch]; this.info = ""; this.render(); });
    q("#uc-go")?.addEventListener("click", () => void this.compute());
    this.bindRetainer(q);
    this.bindPlate(q);
    this.bindSplint(q);
    q("#uc-clear")?.addEventListener("click", () => { this.d.restoreColors(this.arch); this.painted[this.arch] = false; this.render(); });
  }

  private num(s: string, def: number): number { const n = Number(s.trim().replace(",", ".")); return Number.isFinite(n) && n > 0 ? n : def; }

  private retainerHtml(): string {
    const e = this.d.esc;
    if (!this.d.has(this.arch)) return "";
    const has = !!this.d.teeth(this.arch);
    const w = this.wire && this.wire.arch === this.arch ? this.wire : null;
    return `<h3>Retenedor fijo 3-3</h3>
      <p class="sub">Recorrido de un alambre lingual de canino a canino sobre los dientes segmentados.${has ? "" : " Necesita la arcada segmentada."}</p>
      <div class="row"><span class="grow sub">Altura: mm bajo el borde incisal</span><input type="text" inputmode="decimal" id="rt-drop" value="${e(this.drop)}" style="width:60px"/></div>
      <div class="row"><span class="grow sub">Separación del diente (mm)</span><input type="text" inputmode="decimal" id="rt-off" value="${e(this.off)}" style="width:60px"/></div>
      <div class="row"><span class="grow sub">Diámetro del alambre (mm)</span><input type="text" inputmode="decimal" id="rt-diam" value="${e(this.diam)}" style="width:60px"/></div>
      <button class="btn primary" id="rt-go" ${has ? "" : "disabled"}>Calcular el recorrido</button>
      ${w ? `<div class="card"><div class="sub">Largo del recorrido: <b>${fmt(w.path.lengthMm, 1)} mm</b><br/>Alambre a cortar (con 5 mm de punta a cada lado): <b>${fmt(alambreSugerido(w.path.lengthMm), 0)} mm</b><br/>Dientes usados: ${w.path.perTooth.map((t) => t.fdi).join(", ")}${w.path.missing.length ? `<br/>Sin poder usar: ${w.path.missing.join(", ")}` : ""}</div></div>
        <div class="row"><button class="btn" id="rt-show">${this.wireShown ? "Ocultar en 3D" : "Ver en 3D"}</button> <button class="btn" id="rt-stl">Exportar STL</button></div>` : ""}`;
  }

  private bindRetainer(q: <T extends HTMLElement>(s: string) => T | null): void {
    q<HTMLInputElement>("#rt-drop")?.addEventListener("change", (ev) => { this.drop = (ev.target as HTMLInputElement).value; });
    q<HTMLInputElement>("#rt-off")?.addEventListener("change", (ev) => { this.off = (ev.target as HTMLInputElement).value; });
    q<HTMLInputElement>("#rt-diam")?.addEventListener("change", (ev) => { this.diam = (ev.target as HTMLInputElement).value; });
    q("#rt-go")?.addEventListener("click", () => {
      const t = this.d.teeth(this.arch);
      if (!t) return;
      const up = this.d.viewer.upInModelSpace();
      const crown: Vec3 = this.arch === "upper" ? [-up[0], -up[1], -up[2]] : up;
      const path = planRetainer(t.positions, t.labels, t.metrics, this.arch === "upper", crown, { dropMm: this.num(this.drop, 3), offsetMm: this.num(this.off, 0.35) });
      if (path.points.length < 2) { this.d.status("No se pudo armar el recorrido: faltan dientes segmentados de canino a canino."); return; }
      this.wire = { arch: this.arch, path, radius: this.num(this.diam, 0.4) / 2 };
      this.wireShown = true; this.plateShown = false; this.splintShown = false;
      this.d.viewer.setWire(wireTube(path.points, this.wire.radius));
      this.d.status(`Recorrido listo: ${fmt(path.lengthMm, 1)} mm.`);
      this.render();
    });
    q("#rt-show")?.addEventListener("click", () => {
      if (!this.wire) return;
      this.wireShown = !this.wireShown; this.plateShown = false; this.splintShown = false;
      this.d.viewer.setWire(this.wireShown ? wireTube(this.wire.path.points, this.wire.radius) : null);
      this.render();
    });
    q("#rt-stl")?.addEventListener("click", async () => {
      if (!this.wire) return;
      const m = wireTube(this.wire.path.points, this.wire.radius);
      const r = await this.d.save(`retenedor_3-3_${this.wire.arch === "upper" ? "superior" : "inferior"}.stl`, toBinaryStl([m], "DoryCast retenedor 3-3"), "Modelo STL", ".stl", "model/stl");
      if (r === "saved") this.d.status("Retenedor exportado.");
    });
  }

  private plateHtml(): string {
    const e = this.d.esc;
    if (!this.d.has(this.arch)) return "";
    const has = !!this.d.teeth(this.arch);
    const w = this.plate && this.plate.arch === this.arch ? this.plate : null;
    return `<h3>Retenedor removible (placa)</h3>
      <p class="sub">Placa de acrílico sobre el lado lingual/palatino más un arco vestibular de canino a canino.${has ? "" : " Necesita la arcada segmentada."} Usa la dirección de remoción de arriba (la recta o la mejor que hayas buscado).</p>
      <div class="row"><span class="grow sub">Espesor de la placa (mm)</span><input type="text" inputmode="decimal" id="pl-thick" value="${e(this.pl.thick)}" style="width:60px"/></div>
      <div class="row"><span class="grow sub">Hasta dónde llega desde los dientes (mm)</span><input type="text" inputmode="decimal" id="pl-extent" value="${e(this.pl.extent)}" style="width:60px"/></div>
      <div class="row"><span class="grow sub">Cubre de cada diente desde la encía (mm)</span><input type="text" inputmode="decimal" id="pl-cover" value="${e(this.pl.cover)}" style="width:60px"/></div>
      <label class="row"><input type="checkbox" id="pl-block" ${this.pl.block ? "checked" : ""}/> <span class="grow">Aliviar zonas retentivas (block-out)</span></label>
      <div class="row"><span class="grow sub">Arco: mm bajo el borde incisal</span><input type="text" inputmode="decimal" id="pl-bdrop" value="${e(this.pl.bowDrop)}" style="width:60px"/></div>
      <div class="row"><span class="grow sub">Diámetro del arco (mm)</span><input type="text" inputmode="decimal" id="pl-bdiam" value="${e(this.pl.bowDiam)}" style="width:60px"/></div>
      <button class="btn primary" id="pl-go" ${has && !this.busy ? "" : "disabled"}>Armar la placa y el arco</button>
      ${w ? `<div class="card"><div class="sub">Placa: <b>${fmt(w.res.areaMm2 / 100, 1)} cm²</b> de apoyo, ${w.res.relievedVertices.toLocaleString("es-AR")} puntos aliviados (máximo ${fmt(w.res.maxReliefMm, 1)} mm).${w.res.openEdges ? `<br/><b>Atención:</b> ${w.res.openEdges} bordes sin cerrar; revisala antes de imprimir.` : ""}<br/>${w.bow ? `Arco vestibular: <b>${fmt(w.bow.lengthMm, 0)} mm</b> de alambre (más las puntas que dobla el técnico).` : "No se pudo armar el arco vestibular (faltan dientes de canino a canino)."}</div></div>
        <div class="row"><button class="btn" id="pl-show">${this.plateShown ? "Ocultar en 3D" : "Ver en 3D"}</button> <button class="btn" id="pl-stl">Exportar placa (STL)</button>${w.bow ? ` <button class="btn" id="pl-bstl">Exportar arco (STL)</button>` : ""}</div>` : ""}
      <p class="sub">No incluye ganchos ni tornillo de expansión. El alivio es una estimación sobre el escaneo; revisá la placa contra el modelo antes de usarla.</p>`;
  }

  private plateMesh(w: { res: PlateResult; bow: LabialBow | null }, diam: number): { positions: Float32Array; index: Uint32Array } {
    const parts = [{ positions: w.res.positions, index: w.res.index }];
    if (w.bow) parts.push(wireTube(w.bow.points, diam / 2));
    let np = 0, ni = 0;
    for (const m of parts) { np += m.positions.length; ni += m.index.length; }
    const positions = new Float32Array(np), index = new Uint32Array(ni);
    let po = 0, io = 0;
    for (const m of parts) {
      const base = po / 3;
      positions.set(m.positions, po);
      for (let i = 0; i < m.index.length; i++) index[io + i] = m.index[i] + base;
      po += m.positions.length; io += m.index.length;
    }
    return { positions, index };
  }

  private bindPlate(q: <T extends HTMLElement>(s: string) => T | null): void {
    const bind = (id: string, key: "thick" | "extent" | "cover" | "bowDrop" | "bowDiam"): void => {
      q<HTMLInputElement>(id)?.addEventListener("change", (ev) => { this.pl[key] = (ev.target as HTMLInputElement).value; });
    };
    bind("#pl-thick", "thick"); bind("#pl-extent", "extent"); bind("#pl-cover", "cover"); bind("#pl-bdrop", "bowDrop"); bind("#pl-bdiam", "bowDiam");
    q<HTMLInputElement>("#pl-block")?.addEventListener("change", (ev) => { this.pl.block = (ev.target as HTMLInputElement).checked; });
    q("#pl-go")?.addEventListener("click", () => void this.buildPlateNow());
    q("#pl-show")?.addEventListener("click", () => {
      if (!this.plate) return;
      this.plateShown = !this.plateShown; this.splintShown = false;
      this.d.viewer.setWire(this.plateShown ? this.plateMesh(this.plate, this.num(this.pl.bowDiam, 0.9)) : null);
      this.wireShown = false;
      this.render();
    });
    q("#pl-stl")?.addEventListener("click", async () => {
      if (!this.plate) return;
      const r = await this.d.save(`placa_removible_${this.plate.arch === "upper" ? "superior" : "inferior"}.stl`, toBinaryStl([{ positions: this.plate.res.positions, index: this.plate.res.index }], "DoryCast placa removible"), "Modelo STL", ".stl", "model/stl");
      if (r === "saved") this.d.status("Placa exportada.");
    });
    q("#pl-bstl")?.addEventListener("click", async () => {
      if (!this.plate?.bow) return;
      const m = wireTube(this.plate.bow.points, this.num(this.pl.bowDiam, 0.9) / 2);
      const r = await this.d.save(`arco_vestibular_${this.plate.arch === "upper" ? "superior" : "inferior"}.stl`, toBinaryStl([m], "DoryCast arco vestibular"), "Modelo STL", ".stl", "model/stl");
      if (r === "saved") this.d.status("Arco exportado.");
    });
  }

  private async buildPlateNow(): Promise<void> {
    if (this.busy) return;
    const t = this.d.teeth(this.arch);
    const geo = this.d.viewer.getGeometry(this.arch);
    const m = this.mesh(this.arch);
    if (!t || !geo || !m) return;
    this.busy = true; this.render();
    this.d.status("Armando la placa…");
    await this.pause();
    try {
      const upper = this.arch === "upper";
      const up = this.d.viewer.upInModelSpace();
      const crown: Vec3 = upper ? [-up[0], -up[1], -up[2]] : up;
      const opts = { thicknessMm: this.num(this.pl.thick, 1.5), extentMm: this.num(this.pl.extent, 20), coverMm: this.num(this.pl.cover, 3), blockout: this.pl.block };
      const mask = plateMask(t.positions, t.labels, t.metrics, crown, opts);
      if (!mask) throw new Error("Faltan dientes segmentados para ubicar la placa.");
      const index = geo.getIndex()?.array ?? Uint32Array.from({ length: m.count }, (_, i) => i);
      const res = buildPlate(m, index, mask, this.dir[this.arch]?.dir ?? this.facing(this.arch), opts);
      const bow = planLabialBow(t.positions, t.labels, t.metrics, upper, crown, { dropMm: this.num(this.pl.bowDrop, 5) });
      this.plate = { arch: this.arch, res, bow };
      this.plateShown = true; this.wireShown = false; this.splintShown = false;
      this.d.viewer.setWire(this.plateMesh(this.plate, this.num(this.pl.bowDiam, 0.9)));
      this.d.status(`Placa lista: ${fmt(res.areaMm2 / 100, 1)} cm².`);
    } catch (err) { this.d.status(`No se pudo armar la placa: ${(err as Error).message}`); }
    finally { this.busy = false; this.render(); }
  }

  private splintHtml(): string {
    const e = this.d.esc;
    if (!this.d.has(this.arch)) return "";
    const has = !!this.d.teeth(this.arch);
    const w = this.splint && this.splint.arch === this.arch ? this.splint : null;
    return `<h3>Férula oclusal</h3>
      <p class="sub">Cubre la parte alta de los dientes segmentados de esta arcada, con la cara de mordida plana.${has ? "" : " Necesita la arcada segmentada."} Usa la dirección de remoción de arriba.</p>
      <div class="row"><span class="grow sub">Espesor sobre la cúspide más alta (mm)</span><input type="text" inputmode="decimal" id="sp-thick" value="${e(this.sp.thick)}" style="width:60px"/></div>
      <div class="row"><span class="grow sub">Cubre desde el borde de cada diente (mm)</span><input type="text" inputmode="decimal" id="sp-cover" value="${e(this.sp.cover)}" style="width:60px"/></div>
      <label class="row"><input type="checkbox" id="sp-flat" ${this.sp.flat ? "checked" : ""}/> <span class="grow">Cara de mordida plana</span></label>
      <label class="row"><input type="checkbox" id="sp-block" ${this.sp.block ? "checked" : ""}/> <span class="grow">Aliviar zonas retentivas (block-out)</span></label>
      <button class="btn primary" id="sp-go" ${has && !this.busy ? "" : "disabled"}>Armar la férula</button>
      ${w ? `<div class="card"><div class="sub">Férula: <b>${fmt(w.res.areaMm2 / 100, 1)} cm²</b> sobre los dientes, ${w.res.relievedVertices.toLocaleString("es-AR")} puntos aliviados (máximo ${fmt(w.res.maxReliefMm, 1)} mm).${w.res.openEdges ? `<br/><b>Atención:</b> ${w.res.openEdges} bordes sin cerrar; revisala antes de imprimir.` : ""}</div></div>
        <div class="row"><button class="btn" id="sp-show">${this.splintShown ? "Ocultar en 3D" : "Ver en 3D"}</button> <button class="btn" id="sp-stl">Exportar férula (STL)</button></div>` : ""}
      <p class="sub">Forma de partida: el plano es único (no sigue la curva de Spee) y no trae guía canina ni ajuste oclusal. Hay que ajustarla en boca.</p>`;
  }

  private bindSplint(q: <T extends HTMLElement>(s: string) => T | null): void {
    q<HTMLInputElement>("#sp-thick")?.addEventListener("change", (ev) => { this.sp.thick = (ev.target as HTMLInputElement).value; });
    q<HTMLInputElement>("#sp-cover")?.addEventListener("change", (ev) => { this.sp.cover = (ev.target as HTMLInputElement).value; });
    q<HTMLInputElement>("#sp-flat")?.addEventListener("change", (ev) => { this.sp.flat = (ev.target as HTMLInputElement).checked; });
    q<HTMLInputElement>("#sp-block")?.addEventListener("change", (ev) => { this.sp.block = (ev.target as HTMLInputElement).checked; });
    q("#sp-go")?.addEventListener("click", () => void this.buildSplintNow());
    q("#sp-show")?.addEventListener("click", () => {
      if (!this.splint) return;
      this.splintShown = !this.splintShown; this.plateShown = false; this.wireShown = false;
      this.d.viewer.setWire(this.splintShown ? { positions: this.splint.res.positions, index: this.splint.res.index } : null);
      this.render();
    });
    q("#sp-stl")?.addEventListener("click", async () => {
      if (!this.splint) return;
      const r = await this.d.save(`ferula_oclusal_${this.splint.arch === "upper" ? "superior" : "inferior"}.stl`, toBinaryStl([{ positions: this.splint.res.positions, index: this.splint.res.index }], "DoryCast ferula oclusal"), "Modelo STL", ".stl", "model/stl");
      if (r === "saved") this.d.status("Férula exportada.");
    });
  }

  private async buildSplintNow(): Promise<void> {
    if (this.busy) return;
    const t = this.d.teeth(this.arch);
    const geo = this.d.viewer.getGeometry(this.arch);
    const m = this.mesh(this.arch);
    if (!t || !geo || !m) return;
    this.busy = true; this.render();
    this.d.status("Armando la férula…");
    await this.pause();
    try {
      const upper = this.arch === "upper";
      const up = this.d.viewer.upInModelSpace();
      const crown: Vec3 = upper ? [-up[0], -up[1], -up[2]] : up;
      const mask = splintMask(t.positions, t.labels, crown, this.num(this.sp.cover, 4));
      if (!mask) throw new Error("Faltan dientes segmentados.");
      const index = geo.getIndex()?.array ?? Uint32Array.from({ length: m.count }, (_, i) => i);
      const res = buildPlate(m, index, mask, this.dir[this.arch]?.dir ?? this.facing(this.arch), {
        thicknessMm: this.num(this.sp.thick, 2), blockout: this.sp.block, allComponents: true, flatten: this.sp.flat ? { crownDir: crown } : undefined,
      });
      this.splint = { arch: this.arch, res };
      this.splintShown = true; this.plateShown = false; this.wireShown = false;
      this.d.viewer.setWire({ positions: res.positions, index: res.index });
      this.d.status(`Férula lista: ${fmt(res.areaMm2 / 100, 1)} cm².`);
    } catch (err) { this.d.status(`No se pudo armar la férula: ${(err as Error).message}`); }
    finally { this.busy = false; this.render(); }
  }

  private async pause(): Promise<void> { await new Promise((r) => setTimeout(r, 30)); }

  private async search(): Promise<void> {
    if (this.busy) return;
    this.busy = true; this.render();
    this.d.status("Probando direcciones de remoción…");
    await this.pause();
    try {
      const m = this.mesh(this.arch);
      if (!m) return;
      const r = bestInsertion(m, this.facing(this.arch), { mask: this.mask(this.arch, m.count), coneDeg: 20, stepDeg: 5, samples: 2000 });
      const pct = (x: number): string => fmt(x * 100, 0) + " %";
      if (r.best.tiltDeg < 0.01) {
        delete this.dir[this.arch];
        this.info = `Probé ${r.all.length} direcciones dentro de 20° del eje oclusal: la recta ya es la mejor (${pct(r.straight.blockedFraction)} de la zona evaluada queda tapada).`;
      } else {
        this.dir[this.arch] = { dir: r.best.dir, tilt: r.best.tiltDeg };
        this.info = `Probé ${r.all.length} direcciones dentro de 20° del eje oclusal.\nEje recto: ${pct(r.straight.blockedFraction)} de la zona tapada.\nMejor: inclinada ${fmt(r.best.tiltDeg, 0)}° → ${pct(r.best.blockedFraction)} tapada.\nCalculá el mapa para verlo con esa dirección.`;
      }
      this.d.status("Búsqueda terminada.");
    } catch (err) { this.d.status(`No se pudo buscar: ${(err as Error).message}`); }
    finally { this.busy = false; this.render(); }
  }

  private async compute(): Promise<void> {
    if (this.busy) return;
    this.busy = true; this.render();
    this.d.status("Calculando zonas retentivas…");
    await this.pause();
    try {
      const m = this.mesh(this.arch);
      if (!m) return;
      const dir = this.dir[this.arch]?.dir ?? this.facing(this.arch);
      const mask = this.mask(this.arch, m.count);
      const r = await undercutMap(m, dir, { mask, zoneMm: mask ? undefined : 12, onProgress: (f) => this.d.status(`Calculando zonas retentivas… ${Math.round(f * 100)} %`) });
      this.d.viewer.setVertexColors(this.arch, undercutColors(r.depth));
      this.painted[this.arch] = true;
      const share = r.evaluated ? r.retentive / r.evaluated : 0;
      this.info = `Evaluados ${r.evaluated.toLocaleString("es-AR")} vértices.\nRetentivos: ${fmt(share * 100, 1)} %.\nProfundidad máxima ${fmt(r.maxDepth, 2)} mm${r.maxDepth >= UNDERCUT_CAP - 0.01 ? " (o más: el tope de búsqueda es " + fmt(UNDERCUT_CAP, 1) + " mm)" : ""}; promedio ${fmt(r.meanDepth, 2)} mm.`;
      this.d.status("Mapa de zonas retentivas listo.");
    } catch (err) { this.d.status(`No se pudo calcular: ${(err as Error).message}`); }
    finally { this.busy = false; this.render(); }
  }
}
