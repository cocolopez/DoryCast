import { describe, expect, it } from "vitest";
import { TOOL_KEYS, resolveShortcut } from "../src/ui/shortcuts";

const k = (key: string, o: object = {}) => resolveShortcut({ key, ctrlKey: false, metaKey: false, altKey: false, ...o });

describe("atajos", () => {
  it("herramientas por número, en orden", () => {
    expect(k("1")).toEqual({ kind: "tool", index: 0 });
    expect(k("0")).toEqual({ kind: "tool", index: 9 });
    expect(k("-")).toEqual({ kind: "tool", index: TOOL_KEYS.length - 1 });
  });
  it("vistas, arcadas, tema, ayuda e informe (sin importar mayúsculas)", () => {
    expect(k("F")).toEqual({ kind: "view", view: "frontal" });
    expect(k("s")).toEqual({ kind: "view", view: "oclusalSup" });
    expect(k("N")).toEqual({ kind: "view", view: "oclusalInf" });
    expect(k("v")).toEqual({ kind: "show" });
    expect(k("m")).toEqual({ kind: "theme" });
    expect(k("?")).toEqual({ kind: "help" });
    expect(k("F1")).toEqual({ kind: "help" });
    expect(k("p", { ctrlKey: true })).toEqual({ kind: "report" });
  });
  it("no actúa al escribir en un campo ni con otras combinaciones", () => {
    expect(k("1", { target: "INPUT" })).toBeNull();
    expect(k("f", { target: "SELECT" })).toBeNull();
    expect(k("f", { editable: true })).toBeNull();
    expect(k("f", { ctrlKey: true })).toBeNull();
    expect(k("f", { altKey: true })).toBeNull();
    expect(k("x")).toBeNull();
  });
});
