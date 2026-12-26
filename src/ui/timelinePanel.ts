// Sección «Línea de tiempo del caso» (arriba del panel Seguimiento): citas con fecha, estado y calendario de cambios.
// La lógica (orden, resumen, calendario, .ics) está en src/analysis/timeline.ts. Se guarda en el .dory (campo `timeline`).

import {
  KINDS, KIND_LABEL, applySuggested, cleanTimeline, formatDate, isoDate, newId, parseISO, relative, reportRows, scanLinks, sortVisits, suggestChanges, summarize, toIcs, visitFromScan,
  type ScanRef, type Visit, type VisitKind,
} from "../analysis/timeline";

export interface TimelineDeps {
  host: HTMLElement;
  status(msg: string): void;
  rerender(): void;
  /** Cantidad de etapas del setup (0 si no hay). */
  stages(): number;
  /** Escaneos de seguimiento cargados, con su fecha. */
  scans(): ScanRef[];
  caseName(): string;
  save(name: string, bytes: Uint8Array, description: string, ext: string, mime?: string): Promise<"saved" | "cancelled">;
}

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export class TimelineController {
  private visits: Visit[] = [];
  /** Cita que se está editando (id) o null si se agrega una nueva. */
  private editing: string | null = null;
  private every = 14;

  constructor(private d: TimelineDeps) {}

  reset(): void {
    this.visits = [];
    this.editing = null;
  }

  exportState(): Visit[] | undefined {
    return this.visits.length ? this.visits.map((v) => ({ ...v })) : undefined;
  }

  importState(s: unknown): void {
    this.visits = cleanTimeline(s);
    this.editing = null;
  }

  /** Para el informe PDF. */
  reportData(): { summary: string; rows: string[][] } | null {
    if (!this.visits.length) return null;
    const today = isoDate(new Date());
    const s = summarize(this.visits, today);
    const bits = [`${s.done} hecha${s.done === 1 ? "" : "s"}, ${s.pending} pendiente${s.pending === 1 ? "" : "s"}`];
    if (s.next) bits.push(`próxima: ${formatDate(s.next.date)} (${KIND_LABEL[s.next.kind].toLowerCase()})`);
    return { summary: bits.join("; "), rows: reportRows(this.visits) };
  }

  render(): void {
    const h = this.d.host;
    const today = isoDate(new Date());
    const s = summarize(this.visits, today);
    const ed = this.editing ? this.visits.find((v) => v.id === this.editing) : undefined;
    const nStages = this.d.stages();
    const head = s.next
      ? `Próxima cita: <b>${formatDate(s.next.date)}</b> (${relative(s.next.date, today)}) — ${esc(KIND_LABEL[s.next.kind])}${s.next.stage !== undefined ? `, etapa ${s.next.stage}` : ""}.`
      : this.visits.length
        ? "No hay citas pendientes por delante."
        : "Todavía no hay citas cargadas.";
    const over = s.overdue.length ? `<div class="sub tl-over">Atrasadas: ${s.overdue.length} (${s.overdue.map((v) => formatDate(v.date)).join(", ")}).</div>` : "";
    const links = scanLinks(this.visits, this.d.scans());
    const list = sortVisits(this.visits)
      .map((v) => {
        const cls = v.done ? "tl-done" : v.date < today ? "tl-late" : v.date === s.next?.date && v.id === s.next?.id ? "tl-next" : "";
        return `<div class="tl-item ${cls}" data-vid="${esc(v.id)}"><span class="tl-dot"></span>
          <div class="tl-body"><div><b>${formatDate(v.date)}</b> · ${esc(KIND_LABEL[v.kind])}${v.stage !== undefined ? ` · etapa ${v.stage}` : ""}${v.auto ? " · auto" : ""}</div>
          ${v.note ? `<div class="sub">${esc(v.note)}</div>` : ""}
          ${(links.linked.get(v.id) ?? []).filter((sc) => !v.note.includes(sc.name)).map((sc) => `<div class="sub">Escaneo de seguimiento (${esc(sc.arch)}): ${esc(sc.name)}</div>`).join("")}
          <div class="tl-acts"><label class="chk"><input type="checkbox" data-tl-done="${esc(v.id)}" ${v.done ? "checked" : ""}/> Hecha</label>
            <button class="btn small" data-tl-edit="${esc(v.id)}">Editar</button><button class="btn small" data-tl-del="${esc(v.id)}">Quitar</button></div></div></div>`;
      })
      .join("");
    h.innerHTML = `<h3>Línea de tiempo del caso</h3>
      <div class="sub" id="tl-head">${head}</div>${over}
      <div class="tl-list">${list || ""}</div>
      ${links.missing.map((sc, i) => `<div class="row"><button class="btn small" data-tl-scan="${i}">Agregar cita del escaneo del ${formatDate(sc.date)} (${esc(sc.arch)})</button></div>`).join("")}
      <div class="card tl-form"><div class="label">${ed ? "Editar cita" : "Nueva cita"}</div>
        <div class="row"><input type="date" id="tl-date" class="grow" value="${ed?.date ?? today}"/></div>
        <div class="row"><select id="tl-kind" class="grow">${KINDS.map((k) => `<option value="${k}" ${(ed?.kind ?? "control") === k ? "selected" : ""}>${esc(KIND_LABEL[k])}</option>`).join("")}</select>
          <input type="number" id="tl-stage" min="0" max="200" step="1" placeholder="etapa" value="${ed?.stage ?? ""}" style="width:78px"/></div>
        <div class="row"><input type="text" id="tl-note" class="grow" maxlength="300" placeholder="Nota (opcional)" value="${esc(ed?.note ?? "")}"/></div>
        <div class="row"><button class="btn small primary" id="tl-add">${ed ? "Guardar cambios" : "Agregar cita"}</button>${ed ? `<button class="btn small" id="tl-cancel">Cancelar</button>` : ""}</div>
      </div>
      <details class="tl-auto"><summary class="sub">Armar calendario de cambios de alineador</summary>
        <div class="sub">Crea la entrega (etapa 1) en la fecha de arriba y un cambio cada N días${nStages ? `; el setup tiene ${nStages} etapa${nStages === 1 ? "" : "s"}` : ""}.</div>
        <div class="row"><span class="grow sub">Cada (días)</span><input type="number" id="tl-every" min="1" max="60" step="1" value="${this.every}" style="width:70px"/></div>
        <div class="row"><span class="grow sub">Cantidad de etapas</span><input type="number" id="tl-n" min="1" max="200" step="1" value="${nStages || 10}" style="width:70px"/></div>
        <div class="row"><button class="btn small" id="tl-gen">Armar calendario</button></div>
      </details>
      <div class="row" style="flex-wrap:wrap"><button class="btn small" id="tl-ics" ${s.pending ? "" : "disabled"}>Guardar calendario (.ics)</button></div>
      <p class="note">Las citas se guardan en el caso (.dory) y van al informe. El archivo .ics se abre con el calendario del teléfono o de la PC. DoryCast no tiene respaldo médico.</p>`;
    this.bind();
  }

  private bind(): void {
    const h = this.d.host;
    const q = <T extends HTMLElement>(s: string): T | null => h.querySelector<T>(s);
    q("#tl-add")?.addEventListener("click", () => {
      const date = q<HTMLInputElement>("#tl-date")!.value;
      if (!parseISO(date)) {
        this.d.status("Poné una fecha válida para la cita.");
        return;
      }
      const stageTxt = q<HTMLInputElement>("#tl-stage")!.value.trim();
      const stage = stageTxt === "" ? undefined : Math.max(0, Math.min(200, Math.round(Number(stageTxt))));
      const data = { date, kind: q<HTMLSelectElement>("#tl-kind")!.value as VisitKind, note: q<HTMLInputElement>("#tl-note")!.value.trim(), stage: Number.isFinite(stage as number) ? stage : undefined };
      if (this.editing) {
        const v = this.visits.find((x) => x.id === this.editing);
        if (v) Object.assign(v, data, { auto: undefined });
        this.editing = null;
      } else this.visits.push({ id: newId(this.visits), done: false, ...data });
      this.visits = sortVisits(this.visits);
      this.d.status("Cita guardada.");
      this.render();
    });
    h.querySelectorAll<HTMLButtonElement>("[data-tl-scan]").forEach((b) =>
      b.addEventListener("click", () => {
        const sc = scanLinks(this.visits, this.d.scans()).missing[Number(b.dataset.tlScan)];
        if (!sc) return;
        this.visits = sortVisits([...this.visits, visitFromScan(this.visits, sc, isoDate(new Date()))]);
        this.d.status("Cita del escaneo agregada.");
        this.render();
      }),
    );
    q("#tl-cancel")?.addEventListener("click", () => {
      this.editing = null;
      this.render();
    });
    h.querySelectorAll<HTMLInputElement>("[data-tl-done]").forEach((c) =>
      c.addEventListener("change", () => {
        const v = this.visits.find((x) => x.id === c.dataset.tlDone);
        if (v) v.done = c.checked;
        this.render();
      }),
    );
    h.querySelectorAll<HTMLButtonElement>("[data-tl-edit]").forEach((b) =>
      b.addEventListener("click", () => {
        this.editing = b.dataset.tlEdit!;
        this.render();
      }),
    );
    h.querySelectorAll<HTMLButtonElement>("[data-tl-del]").forEach((b) =>
      b.addEventListener("click", () => {
        this.visits = this.visits.filter((x) => x.id !== b.dataset.tlDel);
        if (this.editing === b.dataset.tlDel) this.editing = null;
        this.render();
      }),
    );
    q("#tl-gen")?.addEventListener("click", () => {
      const date = q<HTMLInputElement>("#tl-date")!.value;
      this.every = Math.max(1, Math.min(60, Math.round(Number(q<HTMLInputElement>("#tl-every")!.value) || 14)));
      const n = Math.round(Number(q<HTMLInputElement>("#tl-n")!.value) || 0);
      const fresh = suggestChanges(date, n, this.every);
      if (!fresh.length) {
        this.d.status("Poné una fecha de entrega válida y la cantidad de etapas.");
        return;
      }
      this.visits = applySuggested(this.visits, fresh);
      this.d.status(`Calendario armado: ${fresh.length} cita${fresh.length === 1 ? "" : "s"}.`);
      this.render();
    });
    q("#tl-ics")?.addEventListener("click", async () => {
      const bytes = new TextEncoder().encode(toIcs(this.visits, this.d.caseName()));
      const r = await this.d.save("citas_dorycast.ics", bytes, "Calendario (.ics)", ".ics", "text/calendar");
      this.d.status(r === "cancelled" ? "Guardado cancelado." : "Calendario guardado.");
    });
  }
}
