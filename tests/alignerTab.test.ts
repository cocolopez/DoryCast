import { describe, expect, it } from "vitest";
import { AlignerTab, cleanOptions, TOOTH_MAX, TOOTH_MIN } from "../src/ui/alignerTab";

describe("pestaña Alineadores: opciones y estado", () => {
  it("cleanOptions acota valores y descarta basura", () => {
    const o = cleanOptions({ thickness: 9, clearance: -1, offset: 99, style: "otro" as never, toothOffset: { 11: 50, 12: -50, 13: NaN, x: 1 } as never });
    expect(o.thickness).toBe(1.5);
    expect(o.clearance).toBe(0);
    expect(o.offset).toBe(3);
    expect(o.style).toBe("festoneado");
    expect(o.toothOffset[11]).toBe(TOOTH_MAX);
    expect(o.toothOffset[12]).toBe(TOOTH_MIN);
    expect(o.toothOffset[13]).toBeUndefined();
  });
  it("cleanOptions sin datos devuelve los valores por defecto", () => {
    const o = cleanOptions(undefined);
    expect(o.thickness).toBe(0.5);
    expect(o.offset).toBe(0.5);
  });
  it("sin configurar no hay estado ni informe; el estado se restaura", () => {
    const t = new AlignerTab({ sessions: {}, status: () => {}, save: async () => "saved" });
    expect(t.exportState()).toBeUndefined();
    expect(t.report()).toEqual([]);
    t.importState({ options: { upper: { ...cleanOptions({ thickness: 0.7, toothOffset: { 11: 1 } }) } }, stages: "todas", attachments: false, pontics: true, last: [{ arch: "upper", stages: 3, files: 3 }] });
    const r = t.report();
    expect(r).toHaveLength(1);
    expect(r[0].arch).toBe("Superior");
    expect(r[0].opt).toContain("0,70");
    expect(r[0].rows).toEqual([["11", "1,00"]]);
    expect(t.exportState()!.stages).toBe("todas");
    expect(t.exportState()!.attachments).toBe(false);
  });
});
