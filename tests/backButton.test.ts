import { describe, expect, it } from "vitest";
import { createBackHandler, EXIT_WINDOW_MS } from "../src/ui/backButton";
import { RETICLE_OFFSET, reticleY } from "../src/viewer";

describe("botón Atrás de Android", () => {
  it("cierra primero lo que esté abierto, en orden, y no pide salir", () => {
    const log: string[] = [];
    let sheet = true;
    let menu = true;
    const back = createBackHandler(
      [
        () => menu && (log.push("menu"), (menu = false), true),
        () => sheet && (log.push("hoja"), (sheet = false), true),
      ],
      () => log.push("aviso"),
      () => 0,
    );
    expect(back()).toBe(true);
    expect(back()).toBe(true);
    expect(log).toEqual(["menu", "hoja"]);
  });

  it("sin nada abierto avisa y deja salir al tocar de nuevo dentro de la ventana", () => {
    let t = 10_000;
    const log: string[] = [];
    const back = createBackHandler([() => false], () => log.push("aviso"), () => t);
    expect(back()).toBe(true); // primer Atrás: aviso
    t += EXIT_WINDOW_MS - 100;
    expect(back()).toBe(false); // segundo Atrás a tiempo: salir
    t += 60_000;
    expect(back()).toBe(true); // pasó mucho tiempo: vuelve a avisar
    expect(log).toEqual(["aviso", "aviso"]);
  });
});

describe("mira de marcado con el dedo", () => {
  it("queda arriba del dedo y baja si el dedo está pegado al borde de arriba", () => {
    expect(reticleY(400, 0)).toBe(400 - RETICLE_OFFSET);
    expect(reticleY(40, 0)).toBe(40 + RETICLE_OFFSET);
  });
});
