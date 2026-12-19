// Panel y controlador de la herramienta "Setup" (mover dientes, etapas, IPR, ataches y bite ramps).
// El estado de cada arcada vive en un SetupSession (src/setup/session.ts); acá solo hay interfaz.

import { Raycaster, Vector2 } from "three";
import type { Viewer } from "../viewer";
import type { Arch } from "../loaders";
import { SetupSession } from "../setup/session";
import type { SessionInput } from "../setup/session";
import { MOVE_INFO, MOVE_KEYS, isZeroMove, stagesFor } from "../analysis/setup";
import type { MoveKey } from "../analysis/setup";
import { DEFAULT_SIZE, FEATURE_LABEL, suggestAttachments } from "../analysis/features";
import type { FeatureType } from "../analysis/features";
import { bindGuide, guideHtml } from "./guide";
import { toothName } from "./tools";

type Tab = "mover" | "etapas" | "ipr" | "ataches";
const TABS: { id: Tab; label: string }[] = [
  { id: "mover", label: "Mover" },
  { id: "etapas", label: "Etapas" },
  { id: "ipr", label: "IPR" },
  { id: "ataches", label: "Ataches y rampas" },
];

export interface SetupDeps {
  host: HTMLElement;
  viewer: Viewer;
  /** Datos de la arcada segmentada, o null si todavía no se segmentó. */
  input(arch: Arch): SessionInput | null;
  status(msg: string): void;
  /** Vuelve a dibujar todo el panel. */
  rerender(): void;
  /** Recalcula qué se ve en el visor. */
  refreshVisibility(): void;
  /** Lleva al usuario a la herramienta Segmentar. */
  goSegmentar(): void;
}

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const fmt = (v: number, d = 2): string => v.toFixed(d).replace(".", ",");
const ARCH_NAME: Record<Arch, string> = { upper: "Superior", lower: "Inferior" };

export class SetupController {
  readonly sessions: Partial<Record<Arch, SetupSession>> = {};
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

  constructor(private d: SetupDeps) {
    // Que el grupo del setup siga el centrado del caso (el visor recentra al cargar o quitar modelos).
    d.viewer.beforeRender.push(() => {
      for (const a of ["upper", "lower"] as Arch[]) {
        const s = this.sessions[a];
        if (s) s.group.position.copy(d.viewer.archOffset(a));
      }
    });
    const el = d.viewer.renderer.domElement;
    el.addEventListener("pointerdown", (e) => {
      this.downX = e.clientX;
      this.downY = e.clientY;
    });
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

  enter(): void {
    this.active = true;
    for (const a of ["upper", "lower"] as Arch[]) {
      if (this.sessions[a]) continue;
      const input = this.d.input(a);
      if (!input) continue;
      const s = new SetupSession(input);
      s.setGhost(this.ghost);
      this.sessions[a] = s;
      this.d.viewer.group.add(s.group);
    }
    if (!this.sessions[this.arch]) this.arch = this.sessions.upper ? "upper" : "lower";
    this.d.refreshVisibility();
  }

  leave(): void {
    this.stopPlayer();
    this.placing = null;
    this.active = false;
    this.d.refreshVisibility();
  }

  /** La segmentación (o el modelo) cambió: el setup de esa arcada ya no corresponde. */
  invalidate(arch: Arch): void {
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

  private get cur(): SetupSession | undefined {
    return this.sessions[this.arch];
  }

  // ---------- clic sobre el visor ----------

  private onPointerUp(e: PointerEvent): void {
    if (!this.active || e.button !== 0) return;
    if (Math.hypot(e.clientX - this.downX, e.clientY - this.downY) > 4) return;
    const v = this.d.viewer;
    const rect = v.renderer.domElement.getBoundingClientRect();
    this.ray.setFromCamera(new Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1), v.camera);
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
    this.d.rerender();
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
    if (this.tab === "mover") s.setStage(s.total);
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
    }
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
      ${hits.map((o) => `<div class="row sub"><span class="grow">${o.a} – ${o.b}</span><span class="${o.overlap > s.iprMax ? "tag warn" : "tag"}">${fmt(o.overlap)} mm${o.overlap >= 1.5 ? " o más" : ""}</span></div>`).join("")}`;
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
    const sug = suggestAttachments(s.moves).filter((x) => s.has(x.fdi));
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
    host.querySelector("#st-suggest")?.addEventListener("click", () => {
      for (const x of suggestAttachments(s.moves)) {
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
