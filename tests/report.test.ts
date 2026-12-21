import { describe, expect, it } from "vitest";
import { buildCaseReport, ReportData } from "../src/report/caseReport";
import { PdfDoc, textWidth, toWinAnsi, wrapText } from "../src/report/pdf";

const JPEG = Uint8Array.from(atob("/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAoHBwgHBgoICAgLCgoLDhgQDg0NDh0VFhEYIx8lJCIfIiEmKzcvJik0KSEiMEExNDk7Pj4+JS5ESUM8SDc9Pjv/2wBDAQoLCw4NDhwQEBw7KCIoOzs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozv/wAARCAAoAEADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD0iiiivROUKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigD/2Q=="), (c) => c.charCodeAt(0));
const latin1 = (b: Uint8Array): string => Array.from(b, (x) => String.fromCharCode(x)).join("");

const base: ReportData = {
  title: "Caso de prueba (ñandú)",
  date: "20/12/2026",
  models: [{ arch: "Superior", name: "sup.stl", triangles: 120000 }],
  widths: [{ arch: "Inferior", rows: [{ fdi: 41, width: 5.4 }, { fdi: 42, width: 5.8 }] }],
  bolton: { anterior: { upperSum: 40, lowerSum: 31, ratio: 77.5, norm: 77.2, sd: 1.65, status: "normal", excessMm: 0 }, overall: null },
  occlusion: { overjet: 2.5, overbite: 3 },
  spee: 1.5,
  setup: [{ arch: "Inferior", stages: 7, features: 2, moves: [{ fdi: 41, mesial: 0.5, buccal: 0, extrusion: -0.3, rotation: 10, angulation: 0, torque: 2 }] }],
  brackets: [{ arch: "Inferior", prescription: "MBT .022 (referencia)", adhesive: 0.1, rows: [{ fdi: 41, height: 4.5, torque: -6, tip: 2, gap: 0.12 }] }],
  screws: [{ name: "T1", size: "1,6 × 8 mm", entry: [0, 0, 0], tiltA: 10, tiltB: 0, analysis: { corticalMm: 1, meanHU: 450, boneMm: 8, airMm: 0, denseDistance: null, warnings: ["Aviso de prueba ≥ 1 mm"] } }],
  screenshot: { jpeg: JPEG, w: 64, h: 40 },
};

/** Verifica la estructura: cada entrada de la xref apunta a «N 0 obj» y startxref apunta a la xref. */
function checkStructure(bytes: Uint8Array): number {
  const s = latin1(bytes);
  expect(s.startsWith("%PDF-1.4")).toBe(true);
  expect(s.trimEnd().endsWith("%%EOF")).toBe(true);
  const sx = Number(/startxref\n(\d+)/.exec(s)![1]);
  expect(s.slice(sx, sx + 4)).toBe("xref");
  const n = Number(/xref\n0 (\d+)/.exec(s.slice(sx))![1]);
  const lines = s.slice(sx).split("\n").slice(2, 2 + n);
  for (let i = 1; i < n; i++) {
    const off = Number(lines[i].slice(0, 10));
    expect(s.slice(off, off + 12)).toMatch(new RegExp(`^${i} 0 obj`));
  }
  return n;
}

describe("PDF", () => {
  it("convierte a WinAnsi y reemplaza lo que no existe", () => {
    expect(toWinAnsi("ñ°·×")).toEqual([0xf1, 0xb0, 0xb7, 0xd7]);
    expect(String.fromCharCode(...toWinAnsi("≥ → …"))).toBe(">= -> ...");
    expect(toWinAnsi("日")).toEqual([63]);
  });
  it("mide y parte texto", () => {
    expect(textWidth("HHHH", 10)).toBeCloseTo(28.88, 2);
    const l = wrapText("uno dos tres cuatro cinco seis siete ocho nueve diez", 10, 60);
    expect(l.length).toBeGreaterThan(2);
    for (const x of l) expect(textWidth(x, 10)).toBeLessThanOrEqual(60 + 1e-6);
  });
  it("arma un PDF válido con texto, líneas, rectángulos e imagen", () => {
    const d = new PdfDoc();
    const p = d.addPage();
    p.text(50, 50, "Hola (mundo) \\ ñ");
    p.line(0, 0, 10, 10);
    p.rect(1, 1, 5, 5, { fill: [1, 2, 3], stroke: [0, 0, 0] });
    p.image(JPEG, 64, 40, 10, 10, 64, 40);
    const b = d.build();
    checkStructure(b);
    expect(latin1(b)).toContain("/DCTDecode");
    expect(latin1(b)).toContain("(Hola \\(mundo\\) \\\\ \\361)");
  });
});

describe("informe del caso", () => {
  it("genera un PDF válido con todas las secciones", () => {
    const b = buildCaseReport(base);
    checkStructure(b);
    const s = latin1(b);
    for (const t of ["Informe del caso", "Modelos", "Bolton", "Setup de alineadores", "Cementado indirecto", "Microtornillos", "sin respaldo"]) expect(s).toContain(t);
    expect(s).toContain("/DCTDecode");
  });
  it("sin datos opcionales solo trae modelos y no falla", () => {
    const b = buildCaseReport({ title: "x", date: "d", models: [] });
    checkStructure(b);
    expect(latin1(b)).toContain("No hay modelos cargados");
    expect(latin1(b)).not.toContain("Microtornillos");
  });
  it("pasa a otra página cuando la tabla es larga y repite el encabezado", () => {
    const rows = Array.from({ length: 120 }, (_, i) => ({ fdi: 11 + (i % 40), width: 5 }));
    const b = buildCaseReport({ ...base, widths: [{ arch: "Superior", rows }] });
    const s = latin1(b);
    expect((s.match(/\/Type \/Page /g) ?? []).length).toBeGreaterThan(2);
    expect((s.match(/Ancho \\\(mm\\\)/g) ?? []).length).toBeGreaterThan(2);
    checkStructure(b);
  });
  it("con logo del consultorio: agrega la imagen en la primera página y el PDF sigue siendo válido", () => {
    const sin = buildCaseReport(base);
    const con = buildCaseReport({ ...base, logo: { jpeg: JPEG, w: 200, h: 80 } });
    expect(checkStructure(con)).toBeGreaterThan(checkStructure(sin));
    expect((latin1(con).match(/\/Subtype \/Image/g) ?? []).length).toBe((latin1(sin).match(/\/Subtype \/Image/g) ?? []).length + 1);
  });
});
