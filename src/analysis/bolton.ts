// Análisis de Bolton y de espacio (anchos mesiodistales por diente).
//
// Numeración FDI. Se usan los 12 dientes de primer molar a primer molar
// (análisis general) y los 6 anteriores de canino a canino (análisis anterior).

export const UPPER_TEETH = [16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26] as const;
export const LOWER_TEETH = [46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36] as const;
/** Todos los dientes (7 a 7) en el orden en que recorren cada arcada, de derecha a izquierda del paciente. */
export const UPPER_ORDER = [17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27] as const;
export const LOWER_ORDER = [47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37] as const;
export const UPPER_ANTERIOR = [13, 12, 11, 21, 22, 23] as const;
export const LOWER_ANTERIOR = [43, 42, 41, 31, 32, 33] as const;

/** Valores de referencia de Bolton (media y desvío estándar, en %). */
export const BOLTON_NORMS = {
  anterior: { mean: 77.2, sd: 1.65 },
  overall: { mean: 91.3, sd: 1.91 },
} as const;

/** Ancho mesiodistal en mm por número FDI (undefined = aún sin medir). */
export type Widths = Record<number, number | undefined>;

export interface BoltonResult {
  upperSum: number;
  lowerSum: number;
  /** Relación inferior/superior en %. */
  ratio: number;
  norm: number;
  sd: number;
  /** "normal" si cae dentro de ±1 desvío estándar de la media. */
  status: "normal" | "excesoInferior" | "excesoSuperior";
  /** Exceso en mm del arco que sobra (0 si es normal). */
  excessMm: number;
}

/** Suma los anchos de los dientes pedidos; null si falta alguno. */
export function sumWidths(widths: Widths, teeth: readonly number[]): number | null {
  let total = 0;
  for (const t of teeth) {
    const w = widths[t];
    if (w === undefined || !Number.isFinite(w) || w <= 0) return null;
    total += w;
  }
  return total;
}

export function boltonRatio(
  upperSum: number,
  lowerSum: number,
  norm: { mean: number; sd: number },
): BoltonResult {
  if (upperSum <= 0 || lowerSum <= 0) throw new Error("Las sumas deben ser positivas");
  const ratio = (lowerSum / upperSum) * 100;
  const k = norm.mean / 100;
  let status: BoltonResult["status"] = "normal";
  let excessMm = 0;
  if (Math.abs(ratio - norm.mean) > norm.sd) {
    if (ratio > norm.mean) {
      status = "excesoInferior";
      excessMm = lowerSum - upperSum * k; // sobra material en el arco inferior
    } else {
      status = "excesoSuperior";
      excessMm = upperSum - lowerSum / k; // sobra material en el arco superior
    }
  }
  return { upperSum, lowerSum, ratio, norm: norm.mean, sd: norm.sd, status, excessMm };
}

export interface BoltonAnalysis {
  anterior: BoltonResult | null;
  overall: BoltonResult | null;
}

/** Calcula ambos análisis con los anchos disponibles (null si faltan datos). */
export function computeBolton(widths: Widths): BoltonAnalysis {
  const build = (up: readonly number[], lo: readonly number[], norm: { mean: number; sd: number }) => {
    const u = sumWidths(widths, up);
    const l = sumWidths(widths, lo);
    return u === null || l === null ? null : boltonRatio(u, l, norm);
  };
  return {
    anterior: build(UPPER_ANTERIOR, LOWER_ANTERIOR, BOLTON_NORMS.anterior),
    overall: build(UPPER_TEETH, LOWER_TEETH, BOLTON_NORMS.overall),
  };
}

export interface SpaceResult {
  available: number;
  needed: number;
  /** Disponible − necesario: negativo = apiñamiento, positivo = espacio sobrante. */
  discrepancy: number;
}

/** Espacio disponible (largo del arco medido) frente al necesario (suma de anchos). */
export function spaceAnalysis(availableMm: number, widths: Widths, teeth: readonly number[]): SpaceResult | null {
  const needed = sumWidths(widths, teeth);
  if (needed === null) return null;
  return { available: availableMm, needed, discrepancy: availableMm - needed };
}

/** Caninos y premolares (los que en la dentición mixta todavía no salieron) de cada arcada. */
export const CANINES_PREMOLARS: Record<"upper" | "lower", readonly number[]> = { upper: [13, 14, 15, 23, 24, 25], lower: [43, 44, 45, 33, 34, 35] };
/** Los cuatro incisivos inferiores: base de la estimación de Tanaka-Johnston. */
export const LOWER_INCISORS = [42, 41, 31, 32] as const;

/** Tanaka-Johnston: ancho de canino + 2 premolares de UN lado = (suma de los 4 incisivos inferiores) / 2 + 11,0 mm (superior) o 10,5 mm (inferior). */
export function tanakaJohnston(lowerIncisorsSum: number, upper: boolean): number {
  return lowerIncisorsSum / 2 + (upper ? 11.0 : 10.5);
}

export interface MixedSpaceResult extends SpaceResult {
  /** Estimación de canino + premolares de cada lado (mm). */
  estimatedPerSide: number;
}

/**
 * Discrepancia de espacio en dentición mixta: los dientes que ya salieron se miden y el canino y los premolares de cada lado se
 * estiman con Tanaka-Johnston. Hacen falta los 4 incisivos inferiores y los demás dientes de la arcada (de 6 a 6, sin caninos ni
 * premolares). Devuelve null si falta algún ancho.
 */
export function spaceAnalysisMixed(availableMm: number, widths: Widths, teeth: readonly number[], upper: boolean): MixedSpaceResult | null {
  const inc = sumWidths(widths, LOWER_INCISORS);
  const skip = CANINES_PREMOLARS[upper ? "upper" : "lower"];
  const measured = sumWidths(widths, teeth.filter((t) => !skip.includes(t)));
  if (inc === null || measured === null) return null;
  const perSide = tanakaJohnston(inc, upper);
  const needed = measured + 2 * perSide;
  return { available: availableMm, needed, discrepancy: availableMm - needed, estimatedPerSide: perSide };
}
