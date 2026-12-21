import { describe, expect, it } from "vitest";
import { readFileBytes } from "../src/ui/readFile";

const bytes = new Uint8Array([1, 2, 3]).buffer;

describe("readFileBytes", () => {
  it("si arrayBuffer() falla (NotReadableError de Android) lee por otro camino", async () => {
    const f = new Blob([bytes]);
    f.arrayBuffer = async () => {
      throw new Error("NotReadableError");
    };
    const buf = await readFileBytes(f, 1, 1);
    expect(new Uint8Array(buf)).toEqual(new Uint8Array([1, 2, 3]));
  });

  it("si nada funciona, da un error en castellano con el nombre del archivo", async () => {
    const f = new Proxy({ name: "corte01.dcm" }, { get: (t, k) => (k === "name" ? t.name : () => { throw new Error("x"); }) }) as unknown as Blob;
    await expect(readFileBytes(f, 1, 1)).rejects.toThrow(/«corte01\.dcm»/);
  });
});
