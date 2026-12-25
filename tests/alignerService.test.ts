import { describe, expect, it } from "vitest";
import { mapPool, suggestedConcurrency } from "../src/export/alignerService";

describe("mapPool", () => {
  it("devuelve los resultados en orden aunque terminen desordenados", async () => {
    const r = await mapPool([30, 5, 20, 1], 3, async (ms, i) => {
      await new Promise((res) => setTimeout(res, ms));
      return i * 10;
    });
    expect(r).toEqual([0, 10, 20, 30]);
  });
  it("nunca corre más tareas a la vez que el límite", async () => {
    let now = 0, peak = 0;
    await mapPool(Array.from({ length: 9 }, (_, i) => i), 2, async () => {
      now++;
      peak = Math.max(peak, now);
      await new Promise((res) => setTimeout(res, 5));
      now--;
    });
    expect(peak).toBe(2);
  });
  it("corta al primer error y no lanza las demás", async () => {
    let started = 0;
    await expect(
      mapPool([1, 2, 3, 4, 5, 6], 1, async (x) => {
        started++;
        if (x === 2) throw new Error("falla");
        return x;
      }),
    ).rejects.toThrow("falla");
    expect(started).toBe(2);
  });
  it("lista vacía", async () => {
    expect(await mapPool([], 3, async () => 1)).toEqual([]);
  });
});

describe("concurrencia sugerida", () => {
  it("en Node (sin Worker) es 1", () => {
    expect(suggestedConcurrency(false, 8)).toBe(1);
  });
});
