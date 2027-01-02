// Informe del caso en PDF: datos, análisis de modelos, setup, cementado indirecto y microtornillos.
// Es una función pura (recibe datos ya calculados y devuelve los bytes), así se puede probar sin pantalla.

import type { BoltonResult } from "../analysis/bolton";
import { A4, PdfDoc, PdfPage, RGB, textWidth, wrapText } from "./pdf";

export interface ReportData {
  /** Título (nombre del caso o archivo). */
  title: string;
  /** Fecha ya formateada. */
  date: string;
  models: { arch: string; name: string; triangles: number }[];
  /** Anchos mesiodistales por arcada (solo los medidos). */
  widths?: { arch: string; rows: { fdi: number; width: number }[] }[];
  bolton?: { anterior: BoltonResult | null; overall: BoltonResult | null };
  occlusion?: { overjet: number; overbite: number };
  spee?: number;
  arcLength?: { arch: string; mm: number }[];
  /** Espacio calculado en dentición mixta (Tanaka-Johnston). */
  mixedDentition?: boolean;
  setup?: { arch: string; stages: number; features: number; moves: { fdi: number; mesial: number; buccal: number; extrusion: number; rotation: number; angulation: number; torque: number }[] }[];
  brackets?: { arch: string; prescription: string; adhesive: number; custom?: string; rows: { fdi: number; height: number; torque: number; tip: number; gap: number }[] }[];
  screws?: {
    name: string;
    size: string;
    entry: [number, number, number];
    tiltA: number;
    tiltB: number;
    analysis?: { corticalMm: number; meanHU: number; boneMm: number; airMm: number; denseDistance: number | null; warnings: string[]; rootNear?: { fdi: number; mm: number } };
  }[];
  /** Guías quirúrgicas de microtornillos generadas. */
  screwGuides?: { name: string; arch: string; bore: number; depth: string; tube: string; retention: string; teeth: number[]; triangles: number; warnings: string[] }[];
  /** Seguimiento: superposición de dos escaneos de la misma arcada. */
  followups?: {
    arch: string;
    scan: string;
    info: string;
    scale: number;
    signed: boolean;
    stats: { mean: number; rms: number; max: number; within: { d01: number; d025: number; d05: number } } | null;
    head: string[];
    rows: string[][];
    image?: { label: string; jpeg: Uint8Array; w: number; h: number };
  }[];
  /** Guía de corticotomía generada. */
  corticotomy?: { arch: string; opt: string; head: string[]; rows: string[][]; warnings: string[]; triangles: number | null }[];
  /** Pónticos agregados en el Setup. */
  pontics?: { arch: string; rows: string[][] }[];
  aligners?: { arch: string; opt: string; rows: string[][] }[];
  timeline?: { summary: string; rows: string[][] };
  special?: { label: string; opt: string; image: { jpeg: Uint8Array; w: number; h: number } }[];
  /** Plano de Andrews y ejes dentarios, una entrada por arcada analizada. */
  andrews?: { arch: string; occlusal: string; summary: string; head: string[]; rows: string[][] }[];
  screenshot?: { jpeg: Uint8Array; w: number; h: number };
  /** Varias capturas (vistas) con su rótulo; si hay, se usan en lugar de `screenshot`. */
  screenshots?: { label: string; jpeg: Uint8Array; w: number; h: number }[];
  /** Datos que escribe el usuario al generar el informe (no se guardan en el caso). */
  patient?: { name?: string; id?: string; professional?: string; notes?: string };
  /** Logo del consultorio (JPEG), opcional: va en el encabezado de la primera página. */
  logo?: { jpeg: Uint8Array; w: number; h: number };
}

export const BLUE: RGB = [5, 97, 253], NAVY: RGB = [3, 32, 94], GRAY: RGB = [110, 120, 135], LIGHT: RGB = [236, 241, 250], YELLOW: RGB = [254, 198, 5];
export const M = 44; // margen
const f = (v: number, d = 1): string => v.toFixed(d).replace(".", ",");
const sgn = (v: number, d = 1): string => (v > 0 ? "+" : "") + f(v, d);

export const DISCLAIMER = "DoryCast es un software sin respaldo médico: las medidas y propuestas son orientativas y deben ser verificadas y decididas por el profesional.";

export class Layout {
  page!: PdfPage;
  y = 0;
  n = 0;
  constructor(readonly doc: PdfDoc, readonly data: { title: string }, readonly footer = "DoryCast · informe del caso") {
    this.newPage();
  }

  newPage(): void {
    this.page = this.doc.addPage();
    this.n++;
    this.y = M + 8;
    const p = this.page;
    p.rect(0, 0, A4[0], 6, { fill: BLUE });
    p.rect(0, 6, A4[0], 2, { fill: YELLOW });
    p.text(A4[0] - M, A4[1] - 22, `Página ${this.n}`, { size: 8, color: GRAY, align: "right" });
    p.text(M, A4[1] - 22, this.footer, { size: 8, color: GRAY });
    p.line(M, A4[1] - 34, A4[0] - M, A4[1] - 34);
    wrapText(DISCLAIMER, 7, A4[0] - 2 * M).forEach((l, i) => p.text(M, A4[1] - 44 + i * 9, l, { size: 7, color: GRAY }));
  }

  /** Reserva `h` puntos; si no entran, salta de página. */
  need(h: number): void {
    if (this.y + h > A4[1] - 70) this.newPage();
  }

  heading(s: string): void {
    this.need(40);
    this.y += 10;
    this.page.text(M, this.y, s, { size: 13, bold: true, color: NAVY });
    this.y += 5;
    this.page.line(M, this.y, A4[0] - M, this.y, { color: BLUE, width: 1 });
    this.y += 14;
  }

  para(s: string, o: { size?: number; color?: RGB; bold?: boolean } = {}): void {
    const size = o.size ?? 9.5;
    for (const l of wrapText(s, size, A4[0] - 2 * M, o.bold)) {
      this.need(size + 4);
      this.page.text(M, this.y, l, { size, color: o.color, bold: o.bold });
      this.y += size + 3.5;
    }
  }

  /** Tabla con encabezado repetido al cambiar de página. `cols`: título, ancho relativo y alineación. */
  table(cols: { t: string; w: number; right?: boolean }[], rows: string[][]): void {
    const total = A4[0] - 2 * M;
    const sum = cols.reduce((a, c) => a + c.w, 0);
    const xs: number[] = [];
    let acc = M;
    for (const c of cols) { xs.push(acc); acc += (c.w / sum) * total; }
    const widths = cols.map((c) => (c.w / sum) * total);
    const head = (): void => {
      this.page.rect(M, this.y - 10, total, 15, { fill: LIGHT });
      cols.forEach((c, i) => this.page.text(c.right ? xs[i] + widths[i] - 4 : xs[i] + 4, this.y, c.t, { size: 8.5, bold: true, color: NAVY, align: c.right ? "right" : "left" }));
      this.y += 15;
    };
    this.need(40);
    head();
    rows.forEach((r, ri) => {
      if (this.y + 14 > A4[1] - 70) { this.newPage(); head(); }
      if (ri % 2) this.page.rect(M, this.y - 10, total, 14, { fill: [248, 250, 253] });
      r.forEach((cell, i) => this.page.text(cols[i].right ? xs[i] + widths[i] - 4 : xs[i] + 4, this.y, cell, { size: 8.5, align: cols[i].right ? "right" : "left" }));
      this.y += 14;
    });
    this.y += 4;
  }
}

function boltonLine(name: string, r: BoltonResult | null): string[] {
  if (!r) return [name, "faltan anchos", "", "", ""];
  const estado = r.status === "normal" ? "Normal" : r.status === "excesoInferior" ? `Exceso inferior ${f(r.excessMm)} mm` : `Exceso superior ${f(r.excessMm)} mm`;
  return [name, `${f(r.upperSum)} mm`, `${f(r.lowerSum)} mm`, `${f(r.ratio)} % (ref. ${f(r.norm)} ± ${f(r.sd, 2)})`, estado];
}

export function buildCaseReport(d: ReportData): Uint8Array {
  const doc = new PdfDoc();
  doc.title = `Informe DoryCast - ${d.title}`;
  const L = new Layout(doc, d);
  const p = L.page;
  let hx = M;
  if (d.logo && d.logo.w > 0 && d.logo.h > 0) {
    const k = Math.min(38 / d.logo.h, 140 / d.logo.w);
    const lw = d.logo.w * k, lh = d.logo.h * k;
    p.image(d.logo.jpeg, d.logo.w, d.logo.h, M, L.y - 4, lw, lh);
    hx = M + lw + 16;
  }
  p.text(hx, L.y + 14, "Dory", { size: 24, bold: true, color: BLUE });
  p.text(hx + textWidth("Dory", 24, true), L.y + 14, "Cast", { size: 24, bold: true, color: NAVY });
  p.text(A4[0] - M, L.y + 8, "Informe del caso", { size: 12, bold: true, color: NAVY, align: "right" });
  p.text(A4[0] - M, L.y + 22, d.date, { size: 9, color: GRAY, align: "right" });
  L.y += 44;
  L.para(d.title, { size: 14, bold: true, color: NAVY });
  L.y += 4;
  const pt = d.patient;
  if (pt && (pt.name || pt.id || pt.professional || pt.notes)) {
    const kv = (k: string, v?: string): void => {
      if (!v) return;
      L.need(14);
      L.page.text(M, L.y, `${k}:`, { size: 9.5, bold: true, color: NAVY });
      const x = M + textWidth(`${k}:`, 9.5, true) + 6;
      const lines = wrapText(v, 9.5, A4[0] - M - x);
      lines.forEach((l, i) => { L.need(13); L.page.text(x, L.y, l, { size: 9.5 }); if (i < lines.length - 1) L.y += 12.5; });
      L.y += 13;
    };
    kv("Paciente", pt.name);
    kv("Documento / historia clínica", pt.id);
    kv("Profesional", pt.professional);
    kv("Observaciones", pt.notes);
    L.y += 2;
  }
  const shots = d.screenshots?.length ? d.screenshots : d.screenshot ? [{ label: "", ...d.screenshot }] : [];
  if (shots.length === 1) {
    const sh = shots[0];
    const w = A4[0] - 2 * M, h = Math.min(260, (w * sh.h) / sh.w), ww = (h * sh.w) / sh.h;
    L.need(h + 10);
    L.page.rect(M, L.y, w, h, { fill: [240, 244, 252] });
    L.page.image(sh.jpeg, sh.w, sh.h, M + (w - ww) / 2, L.y, ww, h);
    L.y += h + 12;
  } else if (shots.length > 1) {
    const gap = 10, w = (A4[0] - 2 * M - gap) / 2;
    for (let i = 0; i < shots.length; i += 2) {
      const row = shots.slice(i, i + 2);
      const h = Math.min(165, Math.max(...row.map((sh) => (w * sh.h) / sh.w)));
      L.need(h + 24);
      row.forEach((sh, j) => {
        const x = M + j * (w + gap), ww = Math.min(w, (h * sh.w) / sh.h), hh = (ww * sh.h) / sh.w;
        L.page.rect(x, L.y, w, h, { fill: [240, 244, 252] });
        L.page.image(sh.jpeg, sh.w, sh.h, x + (w - ww) / 2, L.y + (h - hh) / 2, ww, hh);
        if (sh.label) L.page.text(x + 4, L.y + h + 10, sh.label, { size: 8, color: GRAY });
      });
      L.y += h + 20;
    }
  }

  L.heading("Modelos");
  if (d.models.length) L.table([{ t: "Arcada", w: 1 }, { t: "Archivo", w: 4 }, { t: "Triángulos", w: 1.4, right: true }], d.models.map((m) => [m.arch, m.name, m.triangles.toLocaleString("es-AR")]));
  else L.para("No hay modelos cargados.", { color: GRAY });

  const hasAnalysis = d.widths?.some((w) => w.rows.length) || d.bolton || d.occlusion || d.spee !== undefined || d.arcLength?.length;
  if (hasAnalysis) {
    L.heading("Análisis de modelos");
    for (const w of d.widths ?? []) {
      if (!w.rows.length) continue;
      L.para(`Anchos mesiodistales — ${w.arch}`, { bold: true });
      L.table([{ t: "Diente (FDI)", w: 1 }, { t: "Ancho (mm)", w: 1, right: true }], w.rows.map((r) => [String(r.fdi), f(r.width, 2)]));
    }
    if (d.bolton && (d.bolton.anterior || d.bolton.overall))
      L.table([{ t: "Bolton", w: 1.3 }, { t: "Superior", w: 1 }, { t: "Inferior", w: 1 }, { t: "Relación", w: 2.2 }, { t: "Resultado", w: 2 }], [boltonLine("Anterior (3-3)", d.bolton.anterior), boltonLine("Total (6-6)", d.bolton.overall)]);
    const kv: string[][] = [];
    for (const a of d.arcLength ?? []) kv.push([`Largo de arcada — ${a.arch}`, `${f(a.mm)} mm`]);
    if (d.mixedDentition) kv.push(["Dentición", "Mixta (canino y premolares estimados con Tanaka-Johnston)"]);
    if (d.occlusion) kv.push(["Resalte (overjet)", `${f(d.occlusion.overjet)} mm`], ["Sobremordida (overbite)", `${f(d.occlusion.overbite)} mm`]);
    if (d.spee !== undefined) kv.push(["Curva de Spee", `${f(d.spee)} mm`]);
    if (kv.length) L.table([{ t: "Medida", w: 3 }, { t: "Valor", w: 1.5, right: true }], kv);
  }

  for (const s of d.setup ?? []) {
    L.heading(`Setup de alineadores — ${s.arch}`);
    L.para(`Etapas estimadas: ${s.stages}. Ataches y rampas: ${s.features}.`);
    if (s.moves.length)
      L.table(
        [{ t: "Diente", w: 1 }, { t: "Mesial (mm)", w: 1.2, right: true }, { t: "Vestib. (mm)", w: 1.2, right: true }, { t: "Extr. (mm)", w: 1.2, right: true }, { t: "Rot. (°)", w: 1, right: true }, { t: "Ang. (°)", w: 1, right: true }, { t: "Torque (°)", w: 1.1, right: true }],
        s.moves.map((m) => [String(m.fdi), sgn(m.mesial), sgn(m.buccal), sgn(m.extrusion), sgn(m.rotation), sgn(m.angulation), sgn(m.torque)]),
      );
    else L.para("Sin movimientos programados.", { color: GRAY });
  }

  for (const b of d.brackets ?? []) {
    L.heading(`Cementado indirecto — ${b.arch}`);
    L.para(`Prescripción: ${b.prescription}. Adhesivo: ${f(b.adhesive, 2)} mm. Bracket: ${b.custom ? `propio (${b.custom})` : "genérico paramétrico"}.`);
    L.table(
      [{ t: "Diente", w: 1 }, { t: "Altura (mm)", w: 1.3, right: true }, { t: "Torque (°)", w: 1.2, right: true }, { t: "Angul. (°)", w: 1.2, right: true }, { t: "Base (mm)", w: 1.2, right: true }],
      b.rows.map((r) => [String(r.fdi), f(r.height, 2), f(r.torque, 0), f(r.tip, 0), f(r.gap, 2)]),
    );
    L.para("Alturas y prescripción son valores de referencia: verificar con la tabla del fabricante. «Base» = separación máxima entre la base plana y la corona.", { size: 8, color: GRAY });
  }

  if (d.screws?.length) {
    L.heading("Microtornillos");
    L.table(
      [{ t: "Nombre", w: 1 }, { t: "Medida", w: 1.2 }, { t: "Incl. A/B (°)", w: 1.3, right: true }, { t: "Cortical (mm)", w: 1.2, right: true }, { t: "Dens. (HU)", w: 1.1, right: true }, { t: "En hueso (mm)", w: 1.3, right: true }, { t: "Zona densa (mm)", w: 1.4, right: true }, { t: "Raíz estim.", w: 1.5, right: true }],
      d.screws.map((s) => [s.name, s.size, `${f(s.tiltA, 0)} / ${f(s.tiltB, 0)}`, s.analysis ? f(s.analysis.corticalMm) : "-", s.analysis ? f(s.analysis.meanHU, 0) : "-", s.analysis ? f(s.analysis.boneMm) : "-", s.analysis ? (s.analysis.denseDistance === null ? ">4" : f(s.analysis.denseDistance)) : "-", s.analysis?.rootNear ? `${s.analysis.rootNear.fdi}: ${f(s.analysis.rootNear.mm)} mm` : "-"]),
    );
    for (const s of d.screws) {
      for (const w of s.analysis?.warnings ?? []) L.para(`${s.name}: ${w}`, { size: 8.5, color: [160, 60, 0] });
      const rn = s.analysis?.rootNear;
      if (rn && rn.mm < 1) L.para(`${s.name}: la raíz estimada del ${rn.fdi} queda a ${f(rn.mm)} mm (se recomiendan >= 1 mm).`, { size: 8.5, color: [160, 60, 0] });
    }
    L.para("Análisis orientativo sobre el CBCT: los HU no están calibrados y las raíces son una estimación a partir de las coronas (no se segmentaron en el CBCT). Confirmar en los cortes.", { size: 8, color: GRAY });
  }
  if (d.screwGuides?.length) {
    L.heading("Guía quirúrgica para microtornillos");
    L.table(
      [{ t: "Tornillo", w: 1 }, { t: "Arcada", w: 1 }, { t: "Ø interno (mm)", w: 1.3, right: true }, { t: "Entra (mm)", w: 1.1, right: true }, { t: "Tubo", w: 2.2 }, { t: "Retención", w: 2.6 }, { t: "Dientes", w: 1.3 }],
      d.screwGuides.map((g) => [g.name, g.arch, f(g.bore, 1), g.depth, g.tube, g.retention, g.teeth.join(", ")]),
    );
    for (const g of d.screwGuides) for (const w of g.warnings) L.para(`${g.name}: ${w}`, { size: 8.5, color: [160, 60, 0] });
    L.para("Guía generada sobre los modelos con el registro del CBCT; verificar el calce y la dirección antes de usarla. Orientativa.", { size: 8, color: GRAY });
  }
  for (const fu of d.followups ?? []) {
    L.heading(`Seguimiento (superposición) — ${fu.arch}`);
    L.para(`Escaneo posterior: ${fu.scan}`, { size: 9 });
    if (fu.info) L.para(`Alineación: ${fu.info}`, { size: 8.5, color: GRAY });
    if (fu.stats) L.para(`Distancia entre escaneos: media ${f(fu.stats.mean, 2)} mm · RMS ${f(fu.stats.rms, 2)} mm · máxima ${f(fu.stats.max, 2)} mm · hasta 0,25 mm: ${f(fu.stats.within.d025, 0)} % · hasta 0,5 mm: ${f(fu.stats.within.d05, 0)} %.`, { size: 8.5 });
    if (fu.image) {
      const w = A4[0] - 2 * M, h = Math.min(220, (w * fu.image.h) / fu.image.w), ww = (h * fu.image.w) / fu.image.h;
      L.need(h + 24);
      L.page.rect(M, L.y, w, h, { fill: [240, 244, 252] });
      L.page.image(fu.image.jpeg, fu.image.w, fu.image.h, M + (w - ww) / 2, L.y, ww, h);
      L.page.text(M + 4, L.y + h + 10, fu.image.label + (fu.signed ? " · con signo" : ""), { size: 8, color: GRAY });
      L.y += h + 20;
    }
    if (fu.rows.length) {
      L.table(fu.head.map((t, i) => ({ t, w: i === 0 ? 0.8 : i === fu.head.length - 1 ? 1.1 : 1.2, right: i > 0 && i < fu.head.length - 1 })), fu.rows);
      L.para("Movimientos medidos en los ejes de cada diente entre las dos fechas. Calidad «dudosa»: el diente apoya mal en el escaneo posterior. Orientativo.", { size: 8, color: GRAY });
    }
  }
  for (const p of d.pontics ?? []) {
    L.heading(`Pónticos — ${p.arch}`);
    L.table([{ t: "Diente ausente", w: 1.2 }, { t: "Ancho (mm)", w: 1, right: true }, { t: "Profundidad (mm)", w: 1.2, right: true }, { t: "Alto (mm)", w: 1, right: true }], p.rows);
    L.para("Pónticos genéricos, orientativos: se ajustan a mano en el Setup.", { size: 8, color: GRAY });
  }
  if (d.timeline) {
    L.heading("Línea de tiempo del caso");
    L.para(d.timeline.summary + ".", { size: 8.5 });
    L.table([{ t: "Fecha", w: 1.2 }, { t: "Tipo", w: 2.2 }, { t: "Etapa", w: 0.8, right: true }, { t: "Nota", w: 3 }, { t: "Estado", w: 1.2 }], d.timeline.rows);
  }
  for (const sp of d.special ?? []) {
    L.heading(`CBCT — ${sp.label}`);
    L.para(`Parámetros: ${sp.opt}.`, { size: 8.5 });
    const w = A4[0] - 2 * M, h = Math.min(200, (w * sp.image.h) / sp.image.w), ww = (h * sp.image.w) / sp.image.h;
    L.need(h + 12);
    L.page.image(sp.image.jpeg, sp.image.w, sp.image.h, M + (w - ww) / 2, L.y, ww, h);
    L.y += h + 4;
    L.para("Promedio del espesor indicado; orientativo, no es una panorámica calibrada.", { size: 8, color: GRAY });
  }
  for (const al of d.aligners ?? []) {
    L.heading(`Alineadores — ${al.arch}`);
    L.para(`Parámetros: ${al.opt}.`, { size: 8.5 });
    if (al.rows.length) L.table([{ t: "Diente", w: 1 }, { t: "Ajuste propio del recorte (mm)", w: 2, right: true }], al.rows);
    L.para("Cáscara genérica, sin compensación de termoformado ni de contracción de impresión. Orientativo.", { size: 8, color: GRAY });
  }
  for (const c of d.corticotomy ?? []) {
    L.heading(`Guía de corticotomía — ${c.arch}`);
    L.para(`Parámetros: ${c.opt}.`, { size: 8.5 });
    L.table(c.head.map((t, i) => ({ t, w: i === 0 ? 0.9 : 1.2, right: i !== 0 })), c.rows);
    for (const w of c.warnings) L.para(w, { size: 8, color: GRAY });
    L.para("Orientativo: las raíces son estimadas; el corte lo decide y lo hace el profesional.", { size: 8, color: GRAY });
  }
  for (const an of d.andrews ?? []) {
    L.heading(`Plano de Andrews y ejes — ${an.arch}`);
    L.para(an.occlusal, { size: 8.5 });
    L.para(an.summary, { size: 8.5, color: GRAY });
    if (an.rows.length) {
      L.table(an.head.map((t, i) => ({ t, w: i === 0 ? 0.7 : i === 2 ? 1.6 : 1.1, right: i !== 0 && i !== 2 })), an.rows);
      L.para("Estimación geométrica a partir de la corona (punto FA a media altura de la cara vestibular). Orientativo.", { size: 8, color: GRAY });
    }
  }
  return doc.build();
}
