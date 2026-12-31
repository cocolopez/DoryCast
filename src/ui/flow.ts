// Flujo guiado: los ocho pasos de un caso, en el orden habitual de NemoCast. Lógica pura (sin interfaz).

import type { MeasureTab, Tool } from "./tools";

export type FlowId = "orientacion" | "oclusal" | "contactos" | "segmentacion" | "ejes" | "andrews" | "final" | "secuencia";

/** Lo que el programa sabe del caso para marcar los pasos que se detectan solos. */
export interface FlowContext {
  /** Hay al menos un modelo cargado. */
  models: boolean;
  /** Todas las arcadas cargadas tienen sus dientes segmentados. */
  segmented: boolean;
  /** Se analizó al menos una arcada en «Andrews». */
  analyzed: boolean;
  /** El Setup tiene algún movimiento. */
  setupMoves: boolean;
}

export interface FlowStep {
  id: FlowId;
  label: string;
  tool: Tool;
  /** Pestaña de «Medidas» a la que lleva el paso. */
  tab?: MeasureTab;
  help: string;
  /** Se marca sola cuando el programa lo detecta; si es null sólo se marca a mano. */
  auto: boolean | null;
  manual: boolean;
  done: boolean;
}

interface Def {
  id: FlowId;
  label: string;
  tool: Tool;
  tab?: MeasureTab;
  help: string;
  auto: (c: FlowContext) => boolean | null;
}

export const FLOW_DEFS: readonly Def[] = [
  { id: "orientacion", label: "Orientación", tool: "modelos", help: "Cargá los modelos y verificá que se vean derechos (eje Z/Y, invertir).", auto: (c) => c.models },
  { id: "oclusal", label: "Plano oclusal", tool: "medidas", tab: "oclusion", help: "Revisá el plano de referencia y la oclusión entre arcadas.", auto: () => null },
  { id: "contactos", label: "Puntos de contacto", tool: "medidas", tab: "espacio", help: "Mirá los contactos entre dientes y el espacio disponible.", auto: () => null },
  { id: "segmentacion", label: "Segmentación", tool: "segmentar", help: "Separá cada diente y numeralo (FDI).", auto: (c) => c.segmented },
  { id: "ejes", label: "Ejes y raíces", tool: "andrews", help: "Revisá el eje de cada diente y las raíces estimadas.", auto: (c) => c.analyzed },
  { id: "andrews", label: "Plano de Andrews", tool: "andrews", help: "Mirá qué dientes están fuera del plano (puntos FA).", auto: () => null },
  { id: "final", label: "Posición final", tool: "setup", help: "Mové los dientes a su posición final en el Setup.", auto: (c) => c.setupMoves },
  { id: "secuencia", label: "Secuencia", tool: "setup", help: "Revisá las etapas, el IPR y los ataches antes de exportar.", auto: () => null },
];

export function flowSteps(ctx: FlowContext, manual: Partial<Record<FlowId, boolean>>): FlowStep[] {
  return FLOW_DEFS.map((d) => {
    const auto = d.auto(ctx);
    const m = !!manual[d.id];
    return { id: d.id, label: d.label, tool: d.tool, tab: d.tab, help: d.help, auto, manual: m, done: auto === true || m };
  });
}

/** Primer paso sin terminar (null si están todos). */
export function nextStep(steps: FlowStep[]): FlowStep | null {
  return steps.find((s) => !s.done) ?? null;
}

export const flowProgress = (steps: FlowStep[]): { done: number; total: number } => ({ done: steps.filter((s) => s.done).length, total: steps.length });
