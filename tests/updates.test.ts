// Pruebas de la lógica pura de actualizaciones (la descarga real solo se puede probar en la app instalada).
import { describe, expect, it } from "vitest";
import { updateErrorText, updatesSupported } from "../src/ui/updates";

describe("actualizaciones", () => {
  it("fuera de la app de escritorio no hay actualizaciones (navegador / pruebas)", () => {
    expect(updatesSupported()).toBe(false);
  });
  it("traduce los errores de red y de «no hay publicaciones» a texto claro", () => {
    expect(updateErrorText("error sending request: connection refused")).toMatch(/conectar a GitHub/);
    expect(updateErrorText("Could not fetch a valid release JSON from the remote")).toMatch(/Todavía no hay versiones/);
    expect(updateErrorText("algo raro")).toMatch(/No se pudo buscar/);
  });
});
