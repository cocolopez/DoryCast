import { describe, expect, it } from "vitest";
import { decodeCase, encodeCase } from "../src/caseFile";

describe("archivo de caso", () => {
  const data = { hola: "mundo", n: [1, 2, 3], acentos: "ñandú · añadir" };
  const labels = Int16Array.from([0, 46, 46, 45, 0, 31]);
  const content = {
    app: "DoryCast",
    appVersion: "1.0.0",
    data,
    blobs: { "modelo.upper": Uint8Array.from([1, 2, 3, 4, 5]), "labels.upper": new Uint8Array(labels.buffer), vacio: new Uint8Array(0) },
  };

  it("ida y vuelta conserva datos y binarios", async () => {
    const file = await encodeCase(content);
    const r = await decodeCase(file);
    expect(r.header.data).toEqual(data);
    expect(r.header.app).toBe("DoryCast");
    expect(Array.from(r.blobs["modelo.upper"])).toEqual([1, 2, 3, 4, 5]);
    expect(r.blobs.vacio.length).toBe(0);
    const back = new Int16Array(r.blobs["labels.upper"].buffer, 0, 6);
    expect(Array.from(back)).toEqual(Array.from(labels));
  });

  it("comprime lo repetitivo", async () => {
    const big = { ...content, blobs: { x: new Uint8Array(200_000) } };
    expect((await encodeCase(big)).length).toBeLessThan(20_000);
  });

  it("rechaza archivos que no son un caso o están cortados", async () => {
    await expect(decodeCase(new TextEncoder().encode("hola, esto no es un caso"))).rejects.toThrow(/no es un archivo de caso/i);
    const file = await encodeCase(content);
    await expect(decodeCase(file.subarray(0, 14))).rejects.toThrow();
  });
});
