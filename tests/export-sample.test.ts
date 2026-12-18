// Genera samples/arcada-inferior-sintetica.stl para probar el programa sin un escaneo real.
// Solo corre con:  DORY_EXPORT_SAMPLE=1 npx vitest run tests/export-sample.test.ts
import { writeFileSync } from "node:fs";
import { describe, it } from "vitest";
import { makeArch, toBinaryStl } from "./helpers/syntheticArch";

describe.skipIf(!process.env.DORY_EXPORT_SAMPLE)("muestra", () => {
  it("escribe el STL sintético", () => {
    const teeth = [46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36];
    const widths = [10.5, 9.5, 7.2, 7.0, 5.8, 5.4, 5.4, 5.8, 7.0, 7.2, 9.5, 10.5];
    const syn = makeArch({ widths, teeth, curved: true, step: 0.4, noise: 0.02 });
    writeFileSync("samples/arcada-inferior-sintetica.stl", Buffer.from(toBinaryStl(syn.positions, syn.index)));
    // Datos auxiliares para la prueba en navegador (puntos de clic y centro del modelo).
    if (process.env.DORY_SEEDS_JSON) {
      const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < syn.positions.length; i += 3)
        for (let k = 0; k < 3; k++) {
          mn[k] = Math.min(mn[k], syn.positions[i + k]);
          mx[k] = Math.max(mx[k], syn.positions[i + k]);
        }
      writeFileSync(process.env.DORY_SEEDS_JSON, JSON.stringify({ teeth, widths, toothSeeds: syn.toothSeeds, gumSeeds: syn.gumSeeds, min: mn, max: mx }));
    }
  });
});
