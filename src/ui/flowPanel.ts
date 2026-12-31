// Panel «Flujo guiado»: lista de pasos con su estado y un botón para ir al siguiente.

import { FLOW_DEFS, flowProgress, flowSteps, nextStep } from "./flow";
import type { FlowContext, FlowId } from "./flow";
import { bindGuide, guideHtml } from "./guide";
import type { MeasureTab, Tool } from "./tools";

export interface FlowDeps {
  host: HTMLElement;
  context(): FlowContext;
  go(tool: Tool, tab?: MeasureTab): void;
  rerender(): void;
}

export class FlowController {
  manual: Partial<Record<FlowId, boolean>> = {};

  constructor(private d: FlowDeps) {}

  reset(): void {
    this.manual = {};
  }

  exportState(): Partial<Record<FlowId, boolean>> | undefined {
    const on = Object.entries(this.manual).filter(([, v]) => v);
    return on.length ? (Object.fromEntries(on) as Partial<Record<FlowId, boolean>>) : undefined;
  }

  importState(s: Partial<Record<FlowId, boolean>> | undefined): void {
    this.manual = {};
    if (!s) return;
    for (const d of FLOW_DEFS) if (s[d.id]) this.manual[d.id] = true;
  }

  render(): void {
    const h = this.d.host;
    const steps = flowSteps(this.d.context(), this.manual);
    const p = flowProgress(steps);
    const nx = nextStep(steps);
    const rows = steps
      .map(
        (s, i) => `<div class="fl-step ${s.done ? "done" : ""} ${nx?.id === s.id ? "next" : ""}">
          <div class="fl-n">${s.done ? "✓" : i + 1}</div>
          <div class="grow"><div class="name"><b>${s.label}</b></div><div class="sub">${s.help}</div>
            ${s.auto === true ? `<div class="sub">Detectado automáticamente.</div>` : `<label class="chk"><input type="checkbox" data-fdone="${s.id}" ${s.manual ? "checked" : ""}/> Hecho</label>`}</div>
          <button class="btn small" data-fgo="${s.tool}" data-ftab="${s.tab ?? ""}">Ir</button>
        </div>`,
      )
      .join("");
    h.innerHTML = `<h3>Flujo guiado</h3>
      <p class="lead">Los pasos de un caso, en orden. ${p.done} de ${p.total} hechos.</p>${guideHtml("flujo")}
      <div class="row"><button class="btn small primary" id="fl-next" ${nx ? "" : "disabled"}>${nx ? `Siguiente paso: ${nx.label}` : "Todos los pasos hechos"}</button></div>
      <div class="fl-list">${rows}</div>
      <p class="note">Es una guía: podés usar las herramientas en cualquier orden. DoryCast no tiene respaldo médico.</p>`;
    bindGuide(h, "flujo", this.d.rerender);
    h.querySelector("#fl-next")?.addEventListener("click", () => nx && this.d.go(nx.tool, nx.tab));
    h.querySelectorAll<HTMLButtonElement>("[data-fgo]").forEach((b) => b.addEventListener("click", () => this.d.go(b.dataset.fgo as Tool, (b.dataset.ftab || undefined) as MeasureTab | undefined)));
    h.querySelectorAll<HTMLInputElement>("[data-fdone]").forEach((c) =>
      c.addEventListener("change", () => {
        this.manual[c.dataset.fdone as FlowId] = c.checked;
        this.d.rerender();
      }),
    );
  }
}
