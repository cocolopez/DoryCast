// Panel y controlador de la herramienta "Setup" (mover dientes, etapas, IPR, ataches y bite ramps).
// El estado de cada arcada vive en un SetupSession (src/setup/session.ts); acá solo hay interfaz.

import { Raycaster, Vector2 } from "three";
import type { Viewer } from "../viewer";
import type { Arch } from "../loaders";
import { SetupSession } from "../setup/session";
import type { SessionInput, SessionState } from "../setup/session";
import { loadPref, savePref } from "./prefs";
import { DEFAULT_STAGE_LIMITS, MOVE_INFO, MOVE_KEYS, isZeroMove, stagesFor } from "../analysis/setup";
import type { MoveKey, StageLimits } from "../analysis/setup";
import { DEFAULT_RULES, DEFAULT_SIZE, FEATURE_LABEL, suggestAttachments } from "../analysis/features";
import type { FeatureType, SuggestionRules } from "../analysis/features";
import { bindGuide, guideHtml } from "./guide";
import { toothName } from "./tools";
import { clickSlop } from "./chrome";

/** Desplazamientos (px) alrededor del toque donde se busca una manija del gizmo si justo en el punto no hay ninguna. */
const TOUCH_PROBES: [number, number][] = [[0, -14], [0, 14], [-14, 0], [14, 0], [-22, -22], [22, -22], [-22, 22], [22, 22]];
import { bindExport, exportHtml } from "./exportTab";
import { AlignerTab } from "./alignerTab";
import type { AlignerSave } from "./alignerTab";
import { PonticsTab } from "./ponticsTab";
import type { PonticInput, PonticsSave } from "./ponticsTab";
import type { ExportDeps } from "./exportTab";

type Tab = "mover" | "etapas" | "ipr" | "ataches" | "alineadores" | "pontics" | "exportar";
const TABS: { id: Tab; label: string }[] = [
  { id: "mover", label: "Mover" },
  { id: "etapas", label: "Etapas" },
  { id: "ipr", label: "IPR" },
  { id: "ataches", label: "Ataches y rampas" },
  { id: "alineadores", label: "Alineadores" },
  { id: "pontics", label: "Pónticos" },
  { id: "exportar", label: "Exportar" },
];

export interface SetupDeps {
  host: HTMLElement;
  viewer: Viewer;
  /** Datos de la arcada segmentada, o null si todavía no se segmentó. */
  input(arch: Arch): SessionInput | null;
  /** Datos de la arcada para detectar huecos y armar pónticos. */
  ponticInput(arch: Arch): PonticInput | null;
  status(msg: string): void;
  /** Vuelve a dibujar todo el panel. */
  rerender(): void;
  /** Recalcula qué se ve en el visor. */
  refreshVisibility(): void;
  /** Lleva al usuario a la herramienta Segmentar. */
  goSegmentar(): void;
  /** Guarda un archivo (selector del sistema o descarga). */
  save: ExportDeps["save"];
}

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const fmt = (v: number, d = 2): string => v.toFixed(d).replace(".", ",");
const ARCH_NAME: Record<Arch, string> = { upper: "Superior", lower: "Inferior" };

/** Lo que el archivo de caso guarda del Setup. */
export interface SetupSave {
  arches: Partial<Record<Arch, SessionState>>;
  limits: StageLimits;
  rules: SuggestionRules;
  pontics?: PonticsSave;
  aligners?: AlignerSave;
}

export class SetupController {
  readonly sessions: Partial<Record<Arch, SetupSession>> = {};
  /** Límites por alineador y reglas de ataches: se comparten entre arcadas y se recuerdan entre sesiones. */
  readonly limits: StageLimits = { ...DEFAULT_STAGE_LIMITS, ...loadPref<Partial<StageLimits>>("limitesAlineador", {}) };
  readonly rules: SuggestionRules = { ...DEFAULT_RULES, ...loadPref<Partial<SuggestionRules>>("reglasAtaches", {}) };
  /** Setups leídos de un caso, a la espera de que se cree la sesión de su arcada. */
  private pending: Partial<Record<Arch, SessionState>> = {};
  private readonly pont: PonticsTab;
  private readonly aln: AlignerTab;
  arch: Arch = "upper";
  tab: Tab = "mover";
  active = false;
  private ghost = false;
  /** Pieza (id) a la que se le está por indicar un nuevo lugar con un clic. */
  private placing: number | null = null;
  private player: number | null = null;
  private liveTimer: number | null = null;
  private downX = 0;
  private downY = 0;
  private readonly ray = new Raycaster();
  /** Arrastre del gizmo en curso. */
  private gizmoDrag: { s: SetupSession; fdi: number; key: MoveKey } | null = null;
  /** El clic que cierra un arrastre del gizmo no debe seleccionar otro diente. */
  private suppressClick = false;

  constructor(private d: SetupDeps) {
    this.aln = new AlignerTab({ sessions: this.sessions, status: d.status, save: d.save });
    this.pont = new PonticsTab({ input: (a) => d.ponticInput(a), apply: (a, l) => this.sessions[a]?.setPontics(l), status: d.status, rerender: d.rerender, save: d.save });
    // Que el grupo del setup siga el centrado del caso (el visor recentra al cargar o quitar modelos).
    d.viewer.beforeRender.push(() => {
      for (const a of ["upper", "lower"] as Arch[]) {
        const s = this.sessions[a];
        if (s) {
          s.group.position.copy(d.viewer.archOffset(a));
          if (s.gizmo.visible) s.gizmo.updateScale(d.viewer.camera);
        }
      }
    });
    const el = d.viewer.renderer.domElement;
    el.addEventListener("pointerdown", (e) => {
      this.downX = e.clientX;
      this.downY = e.clientY;
      this.suppressClick = false;
    });
    // En la fase de captura del contenedor: si el clic cae sobre el gizmo, no llega a los controles de la cámara.
    (el.parentElement ?? el).addEventListener("pointerdown", (e) => this.onGizmoDown(e as PointerEvent), { capture: true });
    el.addEventListener("pointerup", (e) => this.onPointerUp(e));
  }

  // ---------- ciclo de vida ----------

  /** ¿La malla original de esta arcada se reemplaza por la del setup? */
  covers(arch: Arch): boolean {
    return this.active && !!this.sessions[arch];
  }

  /** Muestra u oculta las piezas del setup de una arcada. */
  sync(arch: Arch, shown: boolean): void {
    const s = this.sessions[arch];
    if (s) s.group.visible = this.active && shown;
  }

  /** Crea (si hace falta) la sesión de una arcada segmentada. */
  private ensureSession(a: Arch): SetupSession | undefined {
    if (this.sessions[a]) return this.sessions[a];
    const input = this.d.input(a);
    if (!input) return undefined;
    const s = new SetupSession(input);
    s.limits = this.limits;
    s.rules = this.rules;
    const saved = this.pending[a];
    if (saved) {
      s.importState(saved);
      delete this.pending[a];
    }
    s.setGhost(this.ghost);
    s.setPontics(this.pont.meshes(a));
    this.sessions[a] = s;
    this.d.viewer.group.add(s.group);
    return s;
  }

  /**
   * Carga extrusiones sugeridas (mm) en el setup de una arcada sin pisar lo que ya se movió a mano:
   * un diente con extrusión distinta de cero queda como estaba. Devuelve los dientes aplicados y los salteados.
   */
  applyExtrusions(arch: Arch, ext: Map<number, number>): { applied: number[]; skipped: number[] } {
    const out = { applied: [] as number[], skipped: [] as number[] };
    const s = this.ensureSession(arch);
    if (!s) return out;
    for (const [fdi, mm] of ext) {
      if (!s.has(fdi)) continue;
      if (Math.abs(s.getMove(fdi).extrusion) > 1e-6) out.skipped.push(fdi);
      else {
        s.setMove(fdi, "extrusion", Math.round(mm * 10) / 10);
        out.applied.push(fdi);
      }
    }
    if (out.applied.length) s.commit();
    this.d.refreshVisibility();
    if (this.active) this.d.rerender();
    return out;
  }

  enter(): void {
    this.active = true;
    for (const a of ["upper", "lower"] as Arch[]) this.ensureSession(a);
    if (!this.sessions[this.arch]) this.arch = this.sessions.upper ? "upper" : "lower";
    this.d.refreshVisibility();
  }

  leave(): void {
    this.stopPlayer();
    this.placing = null;
    this.active = false;
    for (const x of Object.values(this.sessions)) x?.showGizmo(false);
    this.d.refreshVisibility();
  }

  /** La segmentación (o el modelo) cambió: el setup de esa arcada ya no corresponde. */
  invalidate(arch: Arch): void {
    delete this.pending[arch];
    this.pont.reset(arch);
    this.aln.clearScene();
    const s = this.sessions[arch];
    if (!s) return;
    if (s.hasMoves || s.features.length) this.d.status(`Se reinició el setup de la arcada ${ARCH_NAME[arch].toLowerCase()} porque cambió la segmentación.`);
    s.dispose();
    delete this.sessions[arch];
    if (this.active) {
      this.d.refreshVisibility();
      this.d.rerender();
    }
  }

  /** Pónticos agregados, para el informe. */
  ponticReport(): { arch: string; rows: string[][] }[] {
    return this.pont.report();
  }

  /** Cantidad de etapas del setup (la mayor de las dos arcadas). */
  maxStages(): number {
    return Math.max(0, ...(["upper", "lower"] as Arch[]).map((a) => this.sessions[a]?.total ?? 0));
  }

  /** Alineadores configurados y exportados, para el informe. */
  alignerReport(): { arch: string; opt: string; rows: string[][] }[] {
    return this.aln.report();
  }

  /** Estado para guardar en el caso (incluye setups que todavía no se abrieron). */
  exportState(): SetupSave {
    const arches: Partial<Record<Arch, SessionState>> = { ...this.pending };
    for (const a of ["upper", "lower"] as Arch[]) {
      const s = this.sessions[a];
      if (s) arches[a] = s.exportState();
    }
    return { arches, limits: { ...this.limits }, rules: { ...this.rules }, pontics: this.pont.exportState(), aligners: this.aln.exportState() };
  }

  /** Restaura un estado guardado. Se llama después de restaurar las segmentaciones. */
  importState(save: SetupSave | undefined): void {
    this.pont.importState(save?.pontics);
    this.aln.importState(save?.aligners);
    if (!save) return;
    Object.assign(this.limits, save.limits ?? {});
    Object.assign(this.rules, save.rules ?? {});
    for (const a of ["upper", "lower"] as Arch[]) {
      const st = save.arches?.[a];
      if (!st) continue;
      const s = this.sessions[a];
      if (s) s.importState(st);
      else this.pending[a] = st;
    }
    if (this.active) this.d.rerender();
  }

  private get cur(): SetupSession | undefined {
    return this.sessions[this.arch];
  }

  // ---------- clic sobre el visor ----------

  private setRay(e: PointerEvent, dx = 0, dy = 0): void {
    const v = this.d.viewer;
    const rect = v.renderer.domElement.getBoundingClientRect();
    this.ray.setFromCamera(new Vector2(((e.clientX + dx - rect.left) / rect.width) * 2 - 1, -((e.clientY + dy - rect.top) / rect.height) * 2 + 1), v.camera);
  }

  private onGizmoDown(e: PointerEvent): void {
    if (!this.active || this.tab !== "mover" || e.button !== 0 || e.target !== this.d.viewer.renderer.domElement) return;
    const s = this.cur;
    if (!s || s.selected === null || !s.gizmo.visible) return;
    this.setRay(e);
    let h = s.gizmo.pick(this.ray);
    // Con el dedo las flechas finas son difíciles de tocar: se prueba también un poco alrededor del toque.
    if (!h && e.pointerType === "touch") {
      for (const [dx, dy] of TOUCH_PROBES) {
        this.setRay(e, dx, dy);
        h = s.gizmo.pick(this.ray);
        if (h) break;
      }
      this.setRay(e); // el arrastre se calcula desde el punto exacto del toque
    }
    if (!h || !s.gizmo.begin(h, this.ray.ray, s.getMove(s.selected)[h.key])) return;
    e.stopPropagation();
    e.preventDefault();
    this.gizmoDrag = { s, fdi: s.selected, key: h.key };
    this.suppressClick = true;
    const move = (ev: PointerEvent): void => this.onGizmoMove(ev);
    const up = (): void => {
      window.removeEventListener("pointermove", move);
      this.onGizmoUp();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up, { once: true });
  }

  private onGizmoMove(e: PointerEvent): void {
    const g = this.gizmoDrag;
    if (!g) return;
    this.setRay(e);
    const r = g.s.gizmo.update(this.ray.ray);
    if (!r) return;
    const info = MOVE_INFO[r.key];
    const v = Math.min(info.max, Math.max(info.min, r.value));
    g.s.setMove(g.fdi, r.key, v);
    const row = this.d.host.querySelector<HTMLElement>(`.mv[data-k="${r.key}"]`);
    if (row) {
      row.querySelector<HTMLInputElement>('input[type="range"]')!.value = String(v);
      row.querySelector<HTMLInputElement>('input[type="number"]')!.value = v.toFixed(2);
    }
    this.scheduleLive();
  }

  private onGizmoUp(): void {
    const g = this.gizmoDrag;
    this.gizmoDrag = null;
    if (!g) return;
    g.s.gizmo.end();
    this.afterCommit(g.s);
  }

  private onPointerUp(e: PointerEvent): void {
    if (this.suppressClick) {
      this.suppressClick = false;
      return;
    }
    if (!this.active || e.button !== 0) return;
    if (Math.hypot(e.clientX - this.downX, e.clientY - this.downY) > clickSlop(e)) return;
    this.setRay(e);
    let best: { arch: Arch; fdi: number; point: [number, number, number]; normal: [number, number, number]; distance: number } | null = null;
    for (const a of ["upper", "lower"] as Arch[]) {
      const s = this.sessions[a];
      if (!s || !s.group.visible) continue;
      const h = s.pickSurface(this.ray);
      if (h && (!best || h.distance < best.distance)) best = { arch: a, ...h };
    }
    if (!best) return;
    if (this.placing !== null) {
      const s = this.sessions[best.arch]!;
      const f = s.features.find((x) => x.id === this.placing);
      if (f && f.fdi === best.fdi) {
        s.updateFeature(f.id, { point: best.point, normal: best.normal });
        this.placing = null;
        this.d.status("Pieza reubicada.");
        this.d.rerender();
      } else this.d.status(`Hacé clic sobre el diente ${f?.fdi ?? ""} para ubicar la pieza (Esc cancela).`);
      return;
    }
    this.arch = best.arch;
    this.select(best.fdi);
  }

  private select(fdi: number | null): void {
    for (const s of Object.values(this.sessions)) s?.select(null);
    this.cur?.select(fdi);
    this.updateGizmos();
    this.d.rerender();
  }

  /** El gizmo se ve solo en la pestaña Mover. */
  private updateGizmos(): void {
    for (const s of Object.values(this.sessions)) s?.showGizmo(this.active && this.tab === "mover");
  }

  // ---------- reproducción de etapas ----------

  private stopPlayer(): void {
    if (this.player !== null) window.clearInterval(this.player);
    this.player = null;
  }

  // ---------- panel ----------

  render(): void {
    const host = this.d.host;
    this.stopPlayer();
    const have = (["upper", "lower"] as Arch[]).filter((a) => this.sessions[a]);
    const intro = `<h2>Setup</h2><p class="lead">Mové los dientes a su posición final, mirá las etapas y qué IPR, ataches y rampas hacen falta.</p>${guideHtml("setup")}`;
    if (have.length === 0) {
      host.innerHTML = `${intro}<div class="card"><div class="label">Todavía no hay una arcada segmentada</div>
        <div class="sub" style="margin:6px 0 10px">El Setup trabaja sobre los dientes ya separados. Cargá un modelo y segmentalo primero.</div>
        <button class="btn primary" id="st-goseg">Ir a Segmentar</button></div>`;
      bindGuide(host, "setup", this.d.rerender);
      host.querySelector("#st-goseg")?.addEventListener("click", () => this.d.goSegmentar());
      return;
    }
    if (!this.sessions[this.arch]) this.arch = have[0];
    const s = this.cur!;
    if (this.tab !== "alineadores") this.aln.clearScene();
    if (this.tab === "mover") s.setStage(s.total);
    this.updateGizmos();
    const sel = s.selected;

    host.innerHTML = `${intro}
      <div class="row"><span class="grow sub">Arcada</span>
        <select id="st-arch">${have.map((a) => `<option value="${a}" ${a === this.arch ? "selected" : ""}>${ARCH_NAME[a]}</option>`).join("")}</select></div>
      <div class="subtabs" id="st-tabs">${TABS.map((t) => `<button data-tab="${t.id}" class="${t.id === this.tab ? "sel" : ""}">${t.label}</button>`).join("")}</div>
      <div class="chips" id="st-teeth">${s.teethPresent
        .map((f) => `<button class="chip ${f === sel ? "sel" : ""} ${s.moves[f] && !isZeroMove(s.moves[f]) ? "moved" : ""}" data-fdi="${f}" title="${esc(toothName(f))}">${f}</button>`)
        .join("")}</div>
      <div id="st-body">${this.bodyHtml(s)}</div>
      <p class="note">El setup es una herramienta de planificación orientativa: las cantidades por alineador, el IPR y los ataches sugeridos son valores generales, no una indicación clínica. DoryCast no tiene respaldo médico.</p>`;

    bindGuide(host, "setup", this.d.rerender);
    host.querySelector<HTMLSelectElement>("#st-arch")!.addEventListener("change", (e) => {
      this.arch = (e.target as HTMLSelectElement).value as Arch;
      this.d.rerender();
    });
    host.querySelectorAll<HTMLButtonElement>("[data-tab]").forEach((b) =>
      b.addEventListener("click", () => {
        this.tab = b.dataset.tab as Tab;
        this.placing = null;
        this.d.rerender();
      }),
    );
    host.querySelectorAll<HTMLButtonElement>("[data-fdi]").forEach((b) => b.addEventListener("click", () => this.select(Number(b.dataset.fdi))));
    this.bindBody(s);
    this.refreshLive();
  }

  private bodyHtml(s: SetupSession): string {
    switch (this.tab) {
      case "mover":
        return this.moverHtml(s);
      case "etapas":
        return this.etapasHtml(s);
      case "ipr":
        return `<div id="st-ipr"></div>`;
      case "ataches":
        return this.atachesHtml(s);
      case "alineadores":
        return this.aln.html(this.arch);
      case "pontics":
        return this.pont.html(this.arch);
      case "exportar":
        return exportHtml(this.exportDeps());
    }
  }

  private bindBody(s: SetupSession): void {
    switch (this.tab) {
      case "mover":
        return this.bindMover(s);
      case "etapas":
        return this.bindEtapas(s);
      case "ipr":
        return this.bindIpr(s);
      case "ataches":
        return this.bindAtaches(s);
      case "alineadores":
        return this.aln.bind(this.d.host, this.arch, this.d.rerender);
      case "pontics":
        return this.pont.bind(this.d.host, this.arch);
      case "exportar":
        return bindExport(this.d.host, this.exportDeps());
    }
  }

  private exportDeps(): ExportDeps {
    return { sessions: this.sessions, arch: this.arch, status: this.d.status, save: this.d.save };
  }

  // ---------- pestaña Mover ----------

  private moverHtml(s: SetupSession): string {
    const sel = s.selected;
    const rows = sel
      ? MOVE_KEYS.map((k) => {
          const i = MOVE_INFO[k];
          const v = s.getMove(sel)[k];
          return `<div class="mv" data-k="${k}">
            <div class="mvhead"><span>${i.label}</span><span class="sub">+ ${i.plus} · − ${i.minus}</span></div>
            <div class="row"><input type="range" min="${i.min}" max="${i.max}" step="${i.step}" value="${v}" class="grow"/>
              <input type="number" min="${i.min}" max="${i.max}" step="${i.step}" value="${v.toFixed(2)}" style="width:62px"/><span class="sub" style="width:18px">${i.unit}</span></div>
          </div>`;
        }).join("")
      : `<p class="sub">Elegí un diente: hacé clic en él en el visor o tocá su número arriba.</p>`;
    return `
      <h3>${sel ? esc(toothName(sel)) + " (" + sel + ")" : "Mover dientes"}</h3>
      ${rows}
      <div class="row" style="flex-wrap:wrap">
        <button class="btn small" id="st-undo" ${s.canUndo ? "" : "disabled"}>Deshacer</button>
        <button class="btn small" id="st-redo" ${s.canRedo ? "" : "disabled"}>Rehacer</button>
        <button class="btn small" id="st-reset1" ${sel && s.moves[sel] ? "" : "disabled"}>Restablecer diente</button>
        <button class="btn small danger" id="st-resetall" ${s.hasMoves ? "" : "disabled"}>Restablecer todo</button>
      </div>
      <p class="sub" style="margin-top:8px">También podés arrastrar en el visor: <b>flechas</b> para trasladar (azul mesial, amarilla vestibular, verde extrusión) y <b>aros</b> para girar (verde rotación, azul torque, amarillo angulación).</p>
      <label class="chk" style="margin-top:10px"><input type="checkbox" id="st-ghost" ${this.ghost ? "checked" : ""}/> Ver posición inicial (azul transparente)</label>
      <div id="st-live"></div>`;
  }

  private bindMover(s: SetupSession): void {
    const host = this.d.host;
    host.querySelectorAll<HTMLElement>(".mv").forEach((row) => {
      const k = row.dataset.k as MoveKey;
      const range = row.querySelector<HTMLInputElement>('input[type="range"]')!;
      const num = row.querySelector<HTMLInputElement>('input[type="number"]')!;
      const info = MOVE_INFO[k];
      const apply = (value: number): void => {
        const v = Math.min(info.max, Math.max(info.min, value));
        s.setMove(s.selected!, k, v);
        this.scheduleLive();
      };
      range.addEventListener("input", () => {
        num.value = Number(range.value).toFixed(2);
        apply(Number(range.value));
      });
      range.addEventListener("change", () => this.afterCommit(s));
      num.addEventListener("input", () => {
        if (num.value === "" || Number.isNaN(Number(num.value))) return;
        range.value = num.value;
        apply(Number(num.value));
      });
      num.addEventListener("change", () => this.afterCommit(s));
    });
    const on = (id: string, fn: () => void): void => host.querySelector(`#${id}`)?.addEventListener("click", fn);
    on("st-undo", () => {
      s.undo();
      this.d.rerender();
    });
    on("st-redo", () => {
      s.redo();
      this.d.rerender();
    });
    on("st-reset1", () => {
      if (s.selected) s.resetTooth(s.selected);
      this.d.rerender();
    });
    on("st-resetall", () => {
      s.resetAll();
      this.d.rerender();
    });
    host.querySelector<HTMLInputElement>("#st-ghost")?.addEventListener("change", (e) => this.setGhost((e.target as HTMLInputElement).checked));
  }

  private setGhost(on: boolean): void {
    this.ghost = on;
    for (const x of Object.values(this.sessions)) x?.setGhost(on);
  }

  /** Terminó un cambio (se soltó el control): entra al historial y se actualizan los botones. */
  private afterCommit(s: SetupSession): void {
    s.commit();
    const host = this.d.host;
    const set = (id: string, enabled: boolean): void => {
      const b = host.querySelector<HTMLButtonElement>(`#${id}`);
      if (b) b.disabled = !enabled;
    };
    set("st-undo", s.canUndo);
    set("st-redo", s.canRedo);
    set("st-reset1", !!(s.selected && s.moves[s.selected]));
    set("st-resetall", s.hasMoves);
    host.querySelector(`[data-fdi="${s.selected}"]`)?.classList.toggle("moved", !!(s.selected && s.moves[s.selected] && !isZeroMove(s.moves[s.selected])));
    this.refreshLive();
  }

  // ---------- datos "en vivo" (contactos / etapas) ----------

  private scheduleLive(): void {
    if (this.liveTimer !== null) window.clearTimeout(this.liveTimer);
    this.liveTimer = window.setTimeout(() => this.refreshLive(), 150);
  }

  private refreshLive(): void {
    this.liveTimer = null;
    const s = this.cur;
    const el = this.d.host.querySelector<HTMLElement>("#st-live");
    if (!s || !el) return;
    const r = s.report();
    const hits = r.overlaps.filter((o) => o.overlap > 0.05).sort((a, b) => b.overlap - a.overlap);
    el.innerHTML = `
      <h3>Resumen</h3>
      <div class="row"><span class="grow">Alineadores necesarios</span><b>${s.autoTotal}</b></div>
      <div class="row"><span class="grow">Contactos que se solapan</span><b>${hits.length}</b></div>
      ${hits.map((o) => `<div class="row sub"><span class="grow">${o.a} – ${o.b}</span><span class="${o.overlap > s.iprMax ? "tag warn" : "tag"}">${fmt(o.overlap)} mm${o.overlap >= 1.5 ? " o más" : ""}</span></div>`).join("")}
      ${this.antagonistHtml(s)}`;
  }

  private antagonistHtml(s: SetupSession): string {
    const other = this.sessions[s.arch === "upper" ? "lower" : "upper"];
    if (!other) return `<h3>Arcada contraria</h3><p class="sub">Segmentá también la otra arcada para revisar los choques con ella.</p>`;
    const hits = s.collisionWith(other).slice(0, 8);
    const fresh = hits.filter((h) => !h.existed);
    return `<h3>Arcada contraria</h3>
      <div class="row"><span class="grow">Choques nuevos con la contraria</span><b>${fresh.length}</b></div>
      ${hits.map((h) => `<div class="row sub"><span class="grow">${h.fdi} ↔ ${h.other}</span><span class="${h.existed ? "tag" : "tag warn"}">${fmt(h.overlap)} mm${h.existed ? " · ya existía" : ""}</span></div>`).join("")}
      ${hits.length === 0 ? `<p class="sub">Sin choques con la arcada contraria.</p>` : ""}
      ${hits.some((h) => h.existed) ? `<p class="sub">«Ya existía» = los modelos ya se solapaban sin mover nada: revisá que estén bien registrados en mordida.</p>` : ""}`;
  }

  // ---------- pestaña Etapas ----------

  private etapasHtml(s: SetupSession): string {
    const total = s.total;
    const per = s.teethPresent.filter((f) => s.moves[f] && !isZeroMove(s.moves[f]));
    const l = s.limits;
    return `
      <h3>Alineadores</h3>
      <div class="row"><span class="grow">Necesarios (automático)</span><b>${s.autoTotal}</b></div>
      <div class="row"><span class="grow">Cantidad a usar</span>
        <input type="number" id="st-total" min="1" step="1" value="${s.stageOverride ?? ""}" placeholder="auto" style="width:70px"/>
        <button class="btn small" id="st-auto" ${s.stageOverride === null ? "disabled" : ""}>Automático</button></div>
      ${s.stageOverride !== null && s.stageOverride < s.autoTotal ? `<p class="sub"><span class="tag warn">Atención</span> Con ${s.stageOverride} alineadores cada paso supera lo habitual (${fmt(l.mesial)} mm / ${l.rotation}° por alineador).</p>` : ""}
      <details class="limits"><summary>Límites por alineador</summary>
        <p class="sub">Cuánto se puede mover un diente en cada alineador. Con esto se calcula la cantidad de alineadores. Valores habituales orientativos: 0,25 mm y 2°; ajustalos a tu criterio.</p>
        ${(["mesial", "buccal", "extrusion", "rotation", "angulation", "torque"] as MoveKey[])
          .map((k) => `<div class="row"><span class="grow">${MOVE_INFO[k].label}</span><input type="number" data-limit="${k}" min="0.05" step="${MOVE_INFO[k].unit === "mm" ? 0.05 : 0.5}" value="${l[k]}" style="width:64px"/><span class="sub" style="width:18px">${MOVE_INFO[k].unit}</span></div>`)
          .join("")}
        <button class="btn small" id="st-limits-reset">Volver a los valores habituales</button>
      </details>
      <h3>Recorrer el tratamiento</h3>
      ${
        total > 0
          ? `<div class="row"><input type="range" id="st-stage" class="grow" min="0" max="${total}" step="1" value="${s.stage}"/></div>
             <div class="row"><button class="btn small" id="st-prev">◀</button><button class="btn small primary" id="st-play">Reproducir</button><button class="btn small" id="st-next">▶</button>
               <span class="grow" style="text-align:right" id="st-stagelabel"></span></div>`
          : `<p class="sub">Todavía no hay movimientos. Armalos en la pestaña Mover.</p>`
      }
      ${
        per.length
          ? `<h3>Por diente</h3>${per.map((f) => `<div class="row"><span class="grow">${f}</span><span class="sub">${esc(this.moveSummary(s, f))}</span><span class="tag">${stagesFor(s.moves[f], l)}</span></div>`).join("")}
             <p class="sub">Número de alineadores que pide cada diente con los límites por alineador: ${fmt(l.mesial)} mm (traslaciones, ${fmt(l.extrusion)} mm en extrusión) y ${l.rotation}° (giros).</p>`
          : ""
      }`;
  }

  private moveSummary(s: SetupSession, f: number): string {
    const m = s.moves[f];
    return MOVE_KEYS.filter((k) => Math.abs(m[k]) > 1e-6)
      .map((k) => `${MOVE_INFO[k].label.split(" /")[0].toLowerCase()} ${fmt(m[k], MOVE_INFO[k].unit === "mm" ? 2 : 1)}${MOVE_INFO[k].unit}`)
      .join(" · ");
  }

  private bindEtapas(s: SetupSession): void {
    const host = this.d.host;
    const label = (): void => {
      const el = host.querySelector("#st-stagelabel");
      if (el) el.textContent = s.stage === 0 ? "Inicial" : s.stage === s.total ? `Final (${s.total})` : `Alineador ${s.stage} de ${s.total}`;
    };
    const range = host.querySelector<HTMLInputElement>("#st-stage");
    const go = (n: number): void => {
      s.setStage(n);
      if (range) range.value = String(s.stage);
      label();
    };
    label();
    range?.addEventListener("input", () => go(Number(range.value)));
    host.querySelector("#st-prev")?.addEventListener("click", () => go(s.stage - 1));
    host.querySelector("#st-next")?.addEventListener("click", () => go(s.stage + 1));
    const play = host.querySelector<HTMLButtonElement>("#st-play");
    play?.addEventListener("click", () => {
      if (this.player !== null) {
        this.stopPlayer();
        play.textContent = "Reproducir";
        return;
      }
      if (s.stage >= s.total) go(0);
      play.textContent = "Pausar";
      this.player = window.setInterval(() => {
        if (s.stage >= s.total) {
          this.stopPlayer();
          play.textContent = "Reproducir";
          return;
        }
        go(s.stage + 1);
      }, 450);
    });
    host.querySelectorAll<HTMLInputElement>("[data-limit]").forEach((inp) =>
      inp.addEventListener("change", () => {
        const v = Number(inp.value);
        if (!(v > 0)) return;
        this.limits[inp.dataset.limit as MoveKey] = v;
        savePref("limitesAlineador", this.limits);
        s.setStage(s.total);
        this.d.rerender();
      }),
    );
    host.querySelector("#st-limits-reset")?.addEventListener("click", () => {
      Object.assign(this.limits, DEFAULT_STAGE_LIMITS);
      savePref("limitesAlineador", this.limits);
      s.setStage(s.total);
      this.d.rerender();
    });
    host.querySelector<HTMLInputElement>("#st-total")?.addEventListener("change", (e) => {
      const v = (e.target as HTMLInputElement).value;
      s.setStageOverride(v === "" ? null : Number(v));
      this.d.rerender();
    });
    host.querySelector("#st-auto")?.addEventListener("click", () => {
      s.setStageOverride(null);
      this.d.rerender();
    });
  }

  // ---------- pestaña IPR ----------

  private bindIpr(s: SetupSession): void {
    const el = this.d.host.querySelector<HTMLElement>("#st-ipr")!;
    const draw = (): void => {
      const r = s.report();
      const total = r.contacts.reduce((a, c) => a + c.total, 0);
      el.innerHTML = `
        <h3>Desgaste interproximal</h3>
        <div class="row"><span class="grow">Máximo por contacto (mm)</span><input type="number" id="st-iprmax" min="0.1" max="1" step="0.05" value="${s.iprMax}" style="width:70px"/></div>
        ${
          r.contacts.length === 0
            ? `<p class="sub">En la posición final ningún contacto se solapa: no hace falta IPR.</p>`
            : `<div class="iprtable"><div class="iprh"><span>Contacto</span><span>Solapa</span><span>IPR (por cara)</span><span>Antes del</span></div>
              ${r.contacts
                .map(
                  (c) => `<div class="${c.exceeds ? "iprrow warn" : "iprrow"}"><span>${c.a} – ${c.b}</span><span>${fmt(c.overlap)}${c.overlap >= 1.5 ? "+" : ""}</span>
                    <span>${fmt(c.total)} (${fmt(c.perSurface)})</span><span>${c.neededBy <= 0 ? "inicio" : "alin. " + c.neededBy}</span></div>`,
                )
                .join("")}</div>
              <p class="sub">IPR total sugerido: <b>${fmt(total)} mm</b> en ${r.contacts.length} contactos.</p>
              ${r.contacts.some((c) => c.exceeds) ? `<p class="sub"><span class="tag warn">Atención</span> En los contactos marcados el solapamiento supera lo que el desgaste permite: conviene replantear el movimiento o considerar otras opciones.</p>` : ""}`
        }
        <p class="note">El solapamiento se estima por muestreo de la superficie (precisión aproximada de 0,05 mm) y se mide hasta 1,5 mm. El IPR se reparte en partes iguales entre las dos caras. Es una orientación, no una indicación.</p>`;
      el.querySelector("#st-iprmax")?.addEventListener("change", (e) => {
        const v = Number((e.target as HTMLInputElement).value);
        if (v >= 0.1 && v <= 1) s.iprMax = v;
        draw();
      });
    };
    draw();
  }

  // ---------- pestaña Ataches y rampas ----------

  private atachesHtml(s: SetupSession): string {
    const sel = s.selected;
    const types: FeatureType[] = ["rectangular", "biselado", "elipsoidal", "rampa"];
    const list = s.features
      .map(
        (f) => `<div class="feat" data-id="${f.id}">
          <div class="row"><b class="grow">${FEATURE_LABEL[f.type]} · diente ${f.fdi}</b>
            <button class="btn small ${this.placing === f.id ? "on" : ""}" data-place="${f.id}">${this.placing === f.id ? "Hacé clic en el diente…" : "Ubicar con clic"}</button>
            <button class="btn small danger" data-del="${f.id}">Quitar</button></div>
          <div class="row sub"><span>Ángulo</span><input type="number" data-fa="angle" step="5" value="${f.angle}" style="width:56px"/>
            <span>°</span><span>Medidas</span>
            <input type="number" data-fa="width" step="0.5" min="0.5" value="${f.size.width}" style="width:48px"/>×
            <input type="number" data-fa="height" step="0.5" min="0.5" value="${f.size.height}" style="width:48px"/>×
            <input type="number" data-fa="depth" step="0.5" min="0.3" value="${f.size.depth}" style="width:48px"/><span>mm</span></div>
        </div>`,
      )
      .join("");
    const sug = suggestAttachments(s.moves, this.rules).filter((x) => s.has(x.fdi));
    const r = this.rules;
    return `
      <h3>${sel ? "Agregar al " + sel : "Agregar a un diente"}</h3>
      ${sel ? "" : `<p class="sub">Primero elegí un diente (clic en el visor o en su número).</p>`}
      <div class="row" style="flex-wrap:wrap">${types
        .map((t) => `<button class="btn small" data-add="${t}" ${sel ? "" : "disabled"}>${FEATURE_LABEL[t]}</button>`)
        .join("")}</div>
      <p class="sub">Ataches: ${DEFAULT_SIZE.rectangular.width}×${DEFAULT_SIZE.rectangular.height}×${DEFAULT_SIZE.rectangular.depth} mm por vestibular. Bite ramp: ${DEFAULT_SIZE.rampa.width}×${DEFAULT_SIZE.rampa.height}×${DEFAULT_SIZE.rampa.depth} mm por lingual (típica en incisivos superiores). Se pueden cambiar las medidas y el ángulo (0° = largo en vertical, 90° = horizontal).</p>
      <h3>Sugerencias</h3>
      ${
        sug.length
          ? `${sug.map((x) => `<div class="row sub"><span class="grow">${x.fdi}: ${FEATURE_LABEL[x.type].toLowerCase()} (${esc(x.reason)})</span></div>`).join("")}
             <button class="btn small" id="st-suggest">Agregar las sugeridas</button>
             <p class="sub">Reglas generales orientativas según el movimiento de cada diente; la decisión es tuya.</p>`
          : `<p class="sub">Con los movimientos actuales no hay sugerencias (por ejemplo, rotaciones de 10° o más, o extrusiones de 0,5 mm o más).</p>`
      }
      <details class="limits"><summary>Reglas de las sugerencias</summary>
        <p class="sub">Desde qué movimiento se sugiere un atache. Son reglas generales: cambialas a tu criterio.</p>
        <div class="row"><span class="grow">Rotación desde</span><input type="number" data-rule="rotation" min="1" step="1" value="${r.rotation}" style="width:64px"/><span class="sub" style="width:18px">°</span></div>
        <div class="row"><span class="grow">Extrusión / intrusión desde</span><input type="number" data-rule="extrusion" min="0.1" step="0.1" value="${r.extrusion}" style="width:64px"/><span class="sub" style="width:18px">mm</span></div>
        <div class="row"><span class="grow">Torque desde</span><input type="number" data-rule="torque" min="1" step="1" value="${r.torque}" style="width:64px"/><span class="sub" style="width:18px">°</span></div>
        <div class="row"><span class="grow">Angulación desde</span><input type="number" data-rule="angulation" min="1" step="1" value="${r.angulation}" style="width:64px"/><span class="sub" style="width:18px">°</span></div>
        <button class="btn small" id="st-rules-reset">Volver a los valores habituales</button>
      </details>
      <h3>Piezas agregadas (${s.features.length})</h3>
      ${list || `<p class="sub">Todavía no agregaste ninguna.</p>`}`;
  }

  private bindAtaches(s: SetupSession): void {
    const host = this.d.host;
    host.querySelectorAll<HTMLButtonElement>("[data-add]").forEach((b) =>
      b.addEventListener("click", () => {
        if (!s.selected) return;
        const f = s.addFeature(b.dataset.add as FeatureType, s.selected);
        if (!f) this.d.status("No se pudo ubicar la pieza automáticamente: probá agregarla y ubicarla con un clic.");
        this.d.rerender();
      }),
    );
    host.querySelectorAll<HTMLInputElement>("[data-rule]").forEach((inp) =>
      inp.addEventListener("change", () => {
        const v = Number(inp.value);
        if (!(v > 0)) return;
        this.rules[inp.dataset.rule as keyof SuggestionRules] = v;
        savePref("reglasAtaches", this.rules);
        this.d.rerender();
      }),
    );
    host.querySelector("#st-rules-reset")?.addEventListener("click", () => {
      Object.assign(this.rules, DEFAULT_RULES);
      savePref("reglasAtaches", this.rules);
      this.d.rerender();
    });
    host.querySelector("#st-suggest")?.addEventListener("click", () => {
      for (const x of suggestAttachments(s.moves, this.rules)) {
        if (!s.has(x.fdi) || s.features.some((f) => f.fdi === x.fdi && f.type !== "rampa")) continue;
        const f = s.addFeature(x.type, x.fdi);
        if (f) s.updateFeature(f.id, { angle: x.angle });
      }
      this.d.rerender();
    });
    host.querySelectorAll<HTMLButtonElement>("[data-del]").forEach((b) =>
      b.addEventListener("click", () => {
        s.removeFeature(Number(b.dataset.del));
        this.d.rerender();
      }),
    );
    host.querySelectorAll<HTMLButtonElement>("[data-place]").forEach((b) =>
      b.addEventListener("click", () => {
        const id = Number(b.dataset.place);
        this.placing = this.placing === id ? null : id;
        this.d.rerender();
      }),
    );
    host.querySelectorAll<HTMLInputElement>("[data-fa]").forEach((inp) =>
      inp.addEventListener("change", () => {
        const id = Number(inp.closest<HTMLElement>(".feat")!.dataset.id);
        const f = s.features.find((x) => x.id === id);
        if (!f) return;
        const k = inp.dataset.fa as "angle" | "width" | "height" | "depth";
        const v = Number(inp.value);
        if (Number.isNaN(v)) return;
        if (k === "angle") s.updateFeature(id, { angle: v });
        else s.updateFeature(id, { size: { ...f.size, [k]: Math.max(0.3, v) } });
      }),
    );
  }

  /** Esc: cancela la ubicación de una pieza. */
  cancel(): void {
    if (this.placing !== null) {
      this.placing = null;
      this.d.rerender();
    }
  }
}
