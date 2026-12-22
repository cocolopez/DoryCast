import { describe, expect, it } from "vitest";
import { diagnoseDicomHead } from "../src/cbct/dicomDiagnose";

const el = (g: number, e: number, vr: string, val: number[] | string): number[] => {
  const b = typeof val === "string" ? [...val].map((c) => c.charCodeAt(0)) : val;
  if (typeof val === "string" && b.length % 2) b.push(32);
  return [g & 255, g >> 8, e & 255, e >> 8, vr.charCodeAt(0), vr.charCodeAt(1), b.length & 255, b.length >> 8, ...b];
};

describe("diagnoseDicomHead", () => {
  it("informa lo técnico y no incluye el nombre del paciente", () => {
    const body = [
      ...el(2, 0x10, "UI", "1.2.840.10008.1.2.1"),
      ...el(0x10, 0x10, "PN", "PEREZ^JUAN"),
      ...el(0x28, 0x08, "IS", "300"),
      ...el(0x28, 0x10, "US", [0, 2]),
      ...el(0x7fe0, 0x10, "OW", "").slice(0, 8), 0, 0, 0, 0, 0, 0,
    ];
    const head = new Uint8Array(132 + body.length);
    head.set([68, 73, 67, 77], 128);
    head.set(body, 132);
    const r = diagnoseDicomHead(head, 500 * 1048576, "x.dcm");
    expect(r).toContain("Cantidad de frames (00280008): 300");
    expect(r).toContain("Filas (00280010): 512");
    expect(r).toContain("1.2.840.10008.1.2.1");
    expect(r).not.toContain("PEREZ");
    expect(r).toContain("500.0 MB");
  });
});
