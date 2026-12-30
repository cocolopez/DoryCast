import { describe, expect, it } from "vitest";
import { notesHtml, parseNotes } from "../src/ui/updates";

describe("notas de la actualización", () => {
  const body = "### Nuevo\n- Botón del ojo\n- Cortes juntos\n### Corregido\n* El alineador llega a la encía\n  y a todos los dientes\n\n---\nDoryCast v0.2.2.\n- Windows: descargá el instalador";
  it("agrupa por título y corta en la línea ---", () => {
    const g = parseNotes(body);
    expect(g.map((x) => x.title)).toEqual(["Nuevo", "Corregido"]);
    expect(g[0].items).toEqual(["Botón del ojo", "Cortes juntos"]);
    expect(g[1].items[0]).toBe("El alineador llega a la encía y a todos los dientes");
    expect(JSON.stringify(g)).not.toContain("descargá");
  });
  it("sin título ni viñetas muestra el texto", () => {
    expect(parseNotes("Mejoras y correcciones.")[0].items).toEqual(["Mejoras y correcciones."]);
  });
  it("escapa HTML y devuelve vacío sin notas", () => {
    expect(notesHtml("- <b>x</b>")).toContain("&lt;b&gt;");
    expect(notesHtml("")).toBe("");
  });
});
