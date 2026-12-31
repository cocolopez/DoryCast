// Flujo guiado: estado de los ocho pasos.
import { describe, expect, it } from "vitest";
import { FLOW_DEFS, flowProgress, flowSteps, nextStep } from "../src/ui/flow";
import { MEASURE_TABS, TOOLS } from "../src/ui/tools";
import { GUIDES } from "../src/ui/guide";

const none = { models: false, segmented: false, analyzed: false, setupMoves: false };

describe("flujo guiado", () => {
  it("tiene los ocho pasos en el orden de NemoCast", () => {
    expect(flowSteps(none, {}).map((s) => s.id)).toEqual(["orientacion", "oclusal", "contactos", "segmentacion", "ejes", "andrews", "final", "secuencia"]);
  });
  it("todos los pasos apuntan a una herramienta que existe", () => {
    const ids = TOOLS.map((t) => t.id);
    for (const d of FLOW_DEFS) expect(ids).toContain(d.tool);
  });
  it("«Flujo guiado» es la primera herramienta y «Andrews» sigue a «Medidas»; todas tienen guía (y cada pestaña de Medidas también)", () => {
    expect(TOOLS[0].id).toBe("flujo");
    for (const t of MEASURE_TABS) expect(GUIDES[t.id]).toBeDefined();
    const i = TOOLS.findIndex((t) => t.id === "medidas");
    expect(TOOLS[i + 1].id).toBe("andrews");
    for (const t of TOOLS) expect(GUIDES[t.id]).toBeDefined();
  });
  it("sin nada hecho, el siguiente es la orientación", () => {
    const s = flowSteps(none, {});
    expect(flowProgress(s)).toEqual({ done: 0, total: 8 });
    expect(nextStep(s)!.id).toBe("orientacion");
  });
  it("los pasos detectables se marcan solos", () => {
    const s = flowSteps({ models: true, segmented: true, analyzed: false, setupMoves: false }, {});
    expect(s.filter((x) => x.done).map((x) => x.id)).toEqual(["orientacion", "segmentacion"]);
    expect(nextStep(s)!.id).toBe("oclusal");
  });
  it("los pasos manuales se tildan a mano y el siguiente salta los hechos", () => {
    const s = flowSteps({ models: true, segmented: true, analyzed: false, setupMoves: false }, { oclusal: true, contactos: true });
    expect(nextStep(s)!.id).toBe("ejes");
  });
  it("con todo hecho no hay siguiente", () => {
    const m = Object.fromEntries(FLOW_DEFS.map((d) => [d.id, true]));
    expect(nextStep(flowSteps(none, m))).toBeNull();
  });
});
