// Geometría del menú circular de la burbuja flotante (lógica pura, con pruebas).
//
// Los botones se reparten en círculo alrededor de la burbuja. Si la burbuja está cerca de un
// borde de la pantalla, el círculo se recorta: los botones se reparten solo sobre el arco que
// queda dentro del visor (y el radio crece si hace falta para que no se pisen). En una esquina,
// donde el arco es muy corto, los botones pasan a dos anillos.

export interface RadialOptions {
  /** Diámetro de cada botón (px). */
  itemSize: number;
  /** Separación mínima entre botones vecinos (px). */
  gap: number;
  /** Distancia mínima entre un botón y el borde del visor (px). */
  margin: number;
  minRadius: number;
  maxRadius: number;
}

export const DEFAULT_RADIAL: RadialOptions = { itemSize: 46, gap: 6, margin: 8, minRadius: 84, maxRadius: 170 };

export interface RadialItem {
  /** Desplazamiento respecto del centro de la burbuja (px). */
  x: number;
  y: number;
  /** Ángulo del botón (rad, 0 = derecha, positivo = hacia abajo). */
  angle: number;
}

const DEG = Math.PI / 180;

/** Ángulos (rad) válidos para un radio dado, como el arco contiguo más largo dentro de los límites. */
function validArc(cx: number, cy: number, w: number, h: number, r: number, o: RadialOptions): { start: number; length: number; full: boolean } | null {
  const half = o.itemSize / 2 + o.margin;
  const ok: boolean[] = [];
  for (let d = 0; d < 360; d++) {
    const x = cx + r * Math.cos(d * DEG);
    const y = cy + r * Math.sin(d * DEG);
    ok.push(x >= half && x <= w - half && y >= half && y <= h - half);
  }
  if (ok.every(Boolean)) return { start: -90 * DEG, length: 2 * Math.PI, full: true };
  // Se arranca justo después de un ángulo inválido para recorrer el círculo sin cortes.
  const firstBad = ok.indexOf(false);
  let bestStart = -1;
  let bestLen = 0;
  let runStart = -1;
  let runLen = 0;
  for (let k = 1; k <= 360; k++) {
    const d = (firstBad + k) % 360;
    if (ok[d]) {
      if (runLen === 0) runStart = d;
      runLen++;
      if (runLen > bestLen) {
        bestLen = runLen;
        bestStart = runStart;
      }
    } else runLen = 0;
  }
  if (bestLen < 2) return null;
  return { start: bestStart * DEG, length: (bestLen - 1) * DEG, full: false };
}

/** Acomoda `n` botones en un anillo; devuelve null si no entran con el radio máximo. */
function fitRing(n: number, cx: number, cy: number, w: number, h: number, minR: number, o: RadialOptions): { radius: number; angles: number[] } | null {
  const need = o.itemSize + o.gap;
  for (let r = minR; r <= o.maxRadius; r += 4) {
    const arc = validArc(cx, cy, w, h, r, o);
    if (!arc) continue;
    if (n === 1) return { radius: r, angles: [arc.start + arc.length / 2] };
    const maxStep = (2 * Math.PI) / n;
    const step = arc.full ? maxStep : Math.min(arc.length / (n - 1), maxStep);
    if (2 * r * Math.sin(step / 2) < need) continue;
    const span = step * (n - 1);
    const first = arc.full ? arc.start : arc.start + (arc.length - span) / 2;
    return { radius: r, angles: Array.from({ length: n }, (_, i) => first + i * step) };
  }
  return null;
}

/**
 * Posiciones de `n` botones alrededor de la burbuja.
 * @param cx,cy  centro de la burbuja dentro del visor
 * @param w,h    tamaño del visor
 */
export function radialLayout(n: number, cx: number, cy: number, w: number, h: number, opts: Partial<RadialOptions> = {}): RadialItem[] {
  const o = { ...DEFAULT_RADIAL, ...opts };
  if (n <= 0) return [];
  const toItems = (radius: number, angles: number[]): RadialItem[] =>
    angles.map((angle) => ({ x: radius * Math.cos(angle), y: radius * Math.sin(angle), angle }));

  const single = fitRing(n, cx, cy, w, h, o.minRadius, o);
  if (single) return toItems(single.radius, single.angles);

  // Esquina o visor muy chico: dos anillos (primero el interior, después el exterior).
  const inner = Math.ceil(n / 2);
  const a = fitRing(inner, cx, cy, w, h, o.minRadius, o);
  if (a) {
    const b = fitRing(n - inner, cx, cy, w, h, a.radius + o.itemSize + o.gap, { ...o, maxRadius: o.maxRadius + 90 });
    if (b) return [...toItems(a.radius, a.angles), ...toItems(b.radius, b.angles)];
  }
  // Último recurso (visor diminuto): se reparten sobre el radio máximo aunque se toquen.
  const angles = Array.from({ length: n }, (_, i) => -90 * DEG + (i * 2 * Math.PI) / n);
  return toItems(o.maxRadius, angles);
}
