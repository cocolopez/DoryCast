import { describe, expect, it } from "vitest";
import { ErrorLog } from "../src/ui/errorLog";

describe("ErrorLog", () => {
  it("guarda errores, texto y objetos", () => {
    const l = new ErrorLog();
    l.add("error", new Error("boom"));
    l.add("promesa", "texto suelto");
    expect(l.count).toBe(2);
    expect(l.list()[0].message).toBe("boom");
    expect(l.list()[1].message).toBe("texto suelto");
  });
  it("no duplica el mismo error seguido", () => {
    const l = new ErrorLog();
    l.add("error", new Error("x"), 1);
    l.add("error", new Error("x"), 2);
    expect(l.count).toBe(1);
    expect(l.list()[0].time).toBe(2);
  });
  it("respeta el tope y avisa de los cambios", () => {
    const l = new ErrorLog(3);
    let n = 0;
    l.onChange(() => n++);
    for (let i = 0; i < 5; i++) l.add("e", new Error("m" + i));
    expect(l.count).toBe(3);
    expect(l.list()[0].message).toBe("m2");
    l.clear();
    expect(l.count).toBe(0);
    expect(n).toBe(6);
  });
  it("formatea para copiar", () => {
    const l = new ErrorLog();
    l.add("error", new Error("boom"), 0);
    const t = l.format("v0.2.2");
    expect(t).toContain("registro de errores (1)");
    expect(t).toContain("v0.2.2");
    expect(t).toContain("1970-01-01 00:00:00] error: boom");
  });
});
