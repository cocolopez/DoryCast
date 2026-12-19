import { describe, expect, it } from "vitest";
import { saveWithBridge, type AndroidBridge } from "../src/ui/saveFile";

function fakeBridge(): AndroidBridge & { got: Uint8Array[]; log: string[] } {
  const got: Uint8Array[] = [];
  const log: string[] = [];
  return {
    got,
    log,
    begin: (n, m) => (log.push(`begin ${n} ${m}`), "ok"),
    chunk: (b) => (got.push(Uint8Array.from(Buffer.from(b, "base64"))), "ok"),
    end: () => (log.push("end"), "ok:Descargas/DoryCast"),
    abort: () => void log.push("abort"),
  };
}

describe("saveWithBridge (Android)", () => {
  it("manda todos los bytes por partes y en orden", async () => {
    const bytes = new Uint8Array(2_000_000).map((_, i) => i % 251);
    const br = fakeBridge();
    await saveWithBridge(br, "a.stl", bytes, "model/stl");
    const joined = Buffer.concat(br.got.map((c) => Buffer.from(c)));
    expect(br.got.length).toBe(3);
    expect(joined.equals(Buffer.from(bytes))).toBe(true);
    expect(br.log).toEqual(["begin a.stl model/stl", "end"]);
  });

  it("aborta y propaga el error si el puente falla", async () => {
    const br = fakeBridge();
    br.chunk = () => "error:sin espacio";
    await expect(saveWithBridge(br, "a.dory", new Uint8Array(10), "application/octet-stream")).rejects.toThrow("sin espacio");
    expect(br.log).toContain("abort");
  });
});
