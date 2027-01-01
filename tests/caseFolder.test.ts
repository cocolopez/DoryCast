import { describe, expect, it } from "vitest";
import { describePlan, modelRole, planCaseFolder } from "../src/ui/caseFolder";

const e = (name: string, size = 1000, lastModified = 0) => ({ name, size, lastModified });

describe("carpeta del caso", () => {
  it("adivina el papel de cada modelo por el nombre", () => {
    expect(modelRole("Hilda/upperjaw.stl")).toBe("upper");
    expect(modelRole("lowerjaw.STL")).toBe("lower");
    expect(modelRole("arcada_inferior.ply")).toBe("lower");
    expect(modelRole("maxilar.stl")).toBe("upper");
    expect(modelRole("buccal1.stl")).toBe("bite");
    expect(modelRole("bucal_derecho.stl")).toBe("bite-right");
    expect(modelRole("bite_left.stl")).toBe("bite-left");
    expect(modelRole("paciente.stl")).toBe("model");
  });

  it("clasifica una carpeta real de caso: modelos, bucales, CBCT por cortes e imágenes", () => {
    const files = [
      e("caso/upperjaw.stl"), e("caso/lowerjaw.stl"), e("caso/buccal1.stl"), e("caso/buccal2.stl"),
      ...Array.from({ length: 5 }, (_, i) => e(`caso/DCM/IM${i}`)), e("caso/DCM/DICOMDIR"),
      e("caso/pano.jpg"), e("caso/notas.txt"), e("caso/.DS_Store"),
    ];
    const p = planCaseFolder(files);
    expect(p.models.map((m) => m.role)).toEqual(["upper", "lower", "bite", "bite"]);
    expect(p.dicom).toHaveLength(5); // los 5 cortes sin extensión, sin el DICOMDIR
    expect(p.images).toHaveLength(1);
    expect(p.ignored.map((i) => files[i].name)).toEqual(["caso/DICOMDIR".replace("caso/", "caso/DCM/"), "caso/notas.txt", "caso/.DS_Store"]);
    expect(describePlan(p)).toBe("2 modelos, 2 bucales, un CBCT (5 archivos), 1 imagen (sin abrir)");
  });

  it("un multiframe .dcm grande cuenta como CBCT y se elige el caso .dory más reciente", () => {
    const p = planCaseFolder([e("a/DUFAR.dcm", 291e6), e("a/viejo.dory", 1, 100), e("a/nuevo.dory", 1, 900)]);
    expect(p.dicom).toEqual([0]);
    expect(p.caseFile).toBe(2);
    expect(describePlan(p)).toContain("un caso guardado");
  });

  it("una carpeta sin nada útil lo dice", () => {
    expect(describePlan(planCaseFolder([e("x/leeme.txt")]))).toBe("nada que el programa pueda abrir");
  });
});
