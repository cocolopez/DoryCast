// Escritor de PDF mínimo (sin dependencias): texto Helvetica, líneas, rectángulos e imágenes JPEG, en páginas A4.
//
// Alcanza para un informe: no hay fuentes embebidas (se usan las 14 estándar del PDF, codificación WinAnsi), así que los
// caracteres fuera de Windows-1252 se reemplazan por equivalentes (≥ → >=, → → ->, etc.).

export const A4: [number, number] = [595.28, 841.89];

/** Anchos de Helvetica (por 1000) de los caracteres ASCII 32–126. */
const W = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];

const REPLACE: Record<string, string> = {
  "≥": ">=", "≤": "<=", "→": "->", "←": "<-", "−": "-", "✓": "OK", "✗": "X", "⌖": "+", "′": "'", "″": '"', "…": "...", "\u00a0": " ",
  "–": "-", "—": "-", "‘": "'", "’": "'", "“": '"', "”": '"', "•": "-", "≈": "~", "°": "°",
};

/** Convierte a bytes WinAnsi (Latin-1 para lo que importa en español); lo desconocido pasa a «?». */
export function toWinAnsi(s: string): number[] {
  const out: number[] = [];
  for (const ch of s) {
    const r = REPLACE[ch] ?? ch;
    for (const c of r) {
      const code = c.codePointAt(0)!;
      if (code === 0x20ac) out.push(0x80);
      else if (code < 256 && (code >= 32 || code === 9)) out.push(code === 9 ? 32 : code);
      else out.push(63);
    }
  }
  return out;
}

export function textWidth(s: string, size: number, bold = false): number {
  let w = 0;
  for (const b of toWinAnsi(s)) w += b >= 32 && b <= 126 ? W[b - 32] : 556;
  return (w / 1000) * size * (bold ? 1.06 : 1);
}

/** Parte un texto en líneas que entren en `maxWidth`. */
export function wrapText(s: string, size: number, maxWidth: number, bold = false): string[] {
  const lines: string[] = [];
  for (const para of s.split("\n")) {
    let cur = "";
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const t = cur ? `${cur} ${word}` : word;
      if (textWidth(t, size, bold) <= maxWidth || !cur) cur = t;
      else { lines.push(cur); cur = word; }
    }
    lines.push(cur);
  }
  return lines;
}

export type RGB = [number, number, number];
const hex = (c: RGB): string => c.map((v) => (v / 255).toFixed(3)).join(" ");

interface ImageRes { name: string; jpeg: Uint8Array; w: number; h: number }

export class PdfPage {
  readonly ops: string[] = [];
  readonly images: ImageRes[] = [];
  constructor(readonly width: number, readonly height: number, private doc: PdfDoc) {}

  /** Coordenadas con origen arriba a la izquierda (más cómodo para maquetar). */
  private y(y: number): number { return this.height - y; }

  private esc(bytes: number[]): string {
    let s = "";
    for (const b of bytes) s += b === 40 || b === 41 || b === 92 ? `\\${String.fromCharCode(b)}` : b < 32 || b > 126 ? `\\${b.toString(8).padStart(3, "0")}` : String.fromCharCode(b);
    return s;
  }

  /** Texto con la base de la línea en (x, y). `align`: "left" | "right" | "center" respecto de x. */
  text(x: number, y: number, s: string, o: { size?: number; bold?: boolean; color?: RGB; align?: "left" | "right" | "center" } = {}): void {
    const size = o.size ?? 10;
    const w = textWidth(s, size, o.bold);
    const x0 = o.align === "right" ? x - w : o.align === "center" ? x - w / 2 : x;
    this.ops.push(`BT /${o.bold ? "F2" : "F1"} ${size} Tf ${hex(o.color ?? [20, 30, 50])} rg ${x0.toFixed(2)} ${this.y(y).toFixed(2)} Td (${this.esc(toWinAnsi(s))}) Tj ET`);
  }

  line(x1: number, y1: number, x2: number, y2: number, o: { width?: number; color?: RGB } = {}): void {
    this.ops.push(`${hex(o.color ?? [176, 176, 176])} RG ${o.width ?? 0.5} w ${x1.toFixed(2)} ${this.y(y1).toFixed(2)} m ${x2.toFixed(2)} ${this.y(y2).toFixed(2)} l S`);
  }

  rect(x: number, y: number, w: number, h: number, o: { fill?: RGB; stroke?: RGB } = {}): void {
    const p = `${x.toFixed(2)} ${this.y(y + h).toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re`;
    if (o.fill) this.ops.push(`${hex(o.fill)} rg ${p} f`);
    if (o.stroke) this.ops.push(`${hex(o.stroke)} RG 0.5 w ${p} S`);
  }

  image(jpeg: Uint8Array, wPx: number, hPx: number, x: number, y: number, w: number, h: number): void {
    const name = `Im${this.doc.nextImage++}`;
    this.images.push({ name, jpeg, w: wPx, h: hPx });
    this.ops.push(`q ${w.toFixed(2)} 0 0 ${h.toFixed(2)} ${x.toFixed(2)} ${this.y(y + h).toFixed(2)} cm /${name} Do Q`);
  }
}

export class PdfDoc {
  readonly pages: PdfPage[] = [];
  nextImage = 1;
  title = "";

  addPage(size: [number, number] = A4): PdfPage {
    const p = new PdfPage(size[0], size[1], this);
    this.pages.push(p);
    return p;
  }

  /** Genera el archivo. */
  build(): Uint8Array {
    const chunks: Uint8Array[] = [];
    const offsets: number[] = [];
    let pos = 0;
    const enc = new TextEncoder();
    const push = (b: Uint8Array): void => { chunks.push(b); pos += b.length; };
    const str = (s: string): void => push(Uint8Array.from(s, (c) => c.charCodeAt(0) & 255)); // estructura del PDF: bytes tal cual (Latin-1)
    // Los objetos se numeran: 1 catálogo, 2 páginas, 3 y 4 fuentes, luego (página, contenido, imágenes…)
    const objs: (() => void)[] = [];
    const ids = { cat: 1, pages: 2, f1: 3, f2: 4 };
    let nextId = 5;
    const pageIds: number[] = [];
    const defs: { id: number; write: () => void }[] = [];
    const add = (id: number, write: () => void): void => { defs.push({ id, write }); };
    for (const pg of this.pages) {
      const pid = nextId++, cid = nextId++;
      pageIds.push(pid);
      const imgIds = pg.images.map(() => nextId++);
      const xo = pg.images.map((im, i) => `/${im.name} ${imgIds[i]} 0 R`).join(" ");
      add(pid, () => str(`<< /Type /Page /Parent ${ids.pages} 0 R /MediaBox [0 0 ${pg.width.toFixed(2)} ${pg.height.toFixed(2)}] /Contents ${cid} 0 R /Resources << /Font << /F1 ${ids.f1} 0 R /F2 ${ids.f2} 0 R >> /XObject << ${xo} >> >> >>`));
      add(cid, () => {
        const body = enc.encode(pg.ops.join("\n"));
        str(`<< /Length ${body.length} >>\nstream\n`);
        push(body);
        str("\nendstream");
      });
      pg.images.forEach((im, i) =>
        add(imgIds[i], () => {
          str(`<< /Type /XObject /Subtype /Image /Width ${im.w} /Height ${im.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${im.jpeg.length} >>\nstream\n`);
          push(im.jpeg);
          str("\nendstream");
        }),
      );
    }
    add(ids.cat, () => str(`<< /Type /Catalog /Pages ${ids.pages} 0 R >>`));
    add(ids.pages, () => str(`<< /Type /Pages /Kids [${pageIds.map((i) => `${i} 0 R`).join(" ")}] /Count ${pageIds.length} >>`));
    add(ids.f1, () => str("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"));
    add(ids.f2, () => str("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>"));
    const infoId = nextId++;
    add(infoId, () => str(`<< /Title (${String.fromCharCode(...toWinAnsi(this.title)).replace(/[()\\]/g, "")}) /Producer (DoryCast) >>`));
    void objs;
    str("%PDF-1.4\n");
    push(Uint8Array.from([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
    defs.sort((a, b) => a.id - b.id);
    for (const d of defs) {
      offsets[d.id] = pos;
      str(`${d.id} 0 obj\n`);
      d.write();
      str("\nendobj\n");
    }
    const xref = pos;
    str(`xref\n0 ${nextId}\n0000000000 65535 f \n`);
    for (let i = 1; i < nextId; i++) str(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`);
    str(`trailer\n<< /Size ${nextId} /Root ${ids.cat} 0 R /Info ${infoId} 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
    const out = new Uint8Array(pos);
    let o = 0;
    for (const c of chunks) { out.set(c, o); o += c.length; }
    return out;
  }
}
