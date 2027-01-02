import { describe, expect, it } from "vitest";
import { cephVacio, informeCefa } from "../src/ceph/session";
import { buildCephReport } from "../src/report/cephReport";
import { ESTUDIOS_CEFA } from "../src/ceph/normas";

/** Estudio que incluye SNA (no todos lo traen). */
const CON_SNA = ESTUDIOS_CEFA.find((e) => e.grupos.some((g) => g.medidas.some((m) => m.clave === "sna")))!.clave;

const pt = (x: number, y: number) => ({ x, y });

function estado() {
  const st = cephVacio();
  st.points = { S: pt(0, 0), N: pt(100, 0), A: pt(100, 100), B: pt(90, 150) };
  st.edad = "14,5";
  st.mmPorPx = 0.1;
  return st;
}
const latin = (b: Uint8Array): string => Array.from(b, (c) => String.fromCharCode(c)).join("");

describe("informe de cefalometría", () => {
  it("los datos traen escala, edad y filas con norma", () => {
    const st = estado();
    const i = informeCefa(st, CON_SNA)!;
    expect(i.edad).toMatch(/14/);
    expect(i.escala).toContain("0,1");
    expect(i.puntos).toBe(4);
    const filas = i.grupos.flatMap((g) => g.filas);
    const sna = filas.find((f) => /SNA/.test(f.nombre));
    expect(sna).toBeDefined();
    expect(sna!.valor).toContain("90");
    expect(sna!.norma).toMatch(/±/);
  });
  it("sin edad no hay normas pero sí valores; estudio inexistente → null", () => {
    const st = estado();
    st.edad = "";
    const i = informeCefa(st, CON_SNA)!;
    expect(i.edad).toBeNull();
    expect(i.grupos.flatMap((g) => g.filas).every((f) => f.norma === "")).toBe(true);
    expect(informeCefa(st, "no-existe")).toBeNull();
  });
  it("el PDF es válido, lleva el aviso y las medidas; con imagen incluye el JPEG", () => {
    const st = estado();
    const info = informeCefa(st, CON_SNA)!;
    const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]);
    const pdf = buildCephReport({ title: "Caso de prueba", date: "02/01/2027", info, image: { jpeg, w: 100, h: 80 } });
    const s = latin(pdf);
    expect(s.startsWith("%PDF-")).toBe(true);
    expect(s).toContain("sin respaldo m");
    expect(s).toContain("SNA");
    expect(s).toContain("/DCTDecode");
    expect(s.trimEnd().endsWith("%%EOF")).toBe(true);
    const sin = latin(buildCephReport({ title: "x", date: "d", info }));
    expect(sin).not.toContain("/DCTDecode");
  });
});
