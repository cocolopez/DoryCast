// Informe de cefalometría en PDF: radiografía con el trazado, tabla de medidas con normas, biotipo y patrón sugerido.
// Función pura (recibe datos ya calculados), así se prueba sin pantalla.

import type { InformeCefa } from "../ceph/session";
import { A4, PdfDoc, textWidth } from "./pdf";
import { BLUE, DISCLAIMER, Layout, M } from "./caseReport";

const NAVY: [number, number, number] = [3, 32, 94], GRAY: [number, number, number] = [110, 120, 135];

export interface CephReportData {
  title: string;
  date: string;
  patientName?: string;
  info: InformeCefa;
  /** radiografía con el trazado dibujado (JPEG) */
  image?: { jpeg: Uint8Array; w: number; h: number };
}

export function buildCephReport(d: CephReportData): Uint8Array {
  const doc = new PdfDoc();
  doc.title = `Cefalometría DoryCast - ${d.title}`;
  const L = new Layout(doc, d, "DoryCast · cefalometría");
  const p = L.page;
  p.text(M, L.y + 14, "Dory", { size: 24, bold: true, color: BLUE });
  p.text(M + textWidth("Dory", 24, true), L.y + 14, "Cast", { size: 24, bold: true, color: NAVY });
  p.text(A4[0] - M, L.y + 8, "Cefalometría lateral", { size: 12, bold: true, color: NAVY, align: "right" });
  p.text(A4[0] - M, L.y + 22, d.date, { size: 9, color: GRAY, align: "right" });
  L.y += 44;
  L.para(d.title, { size: 14, bold: true, color: NAVY });
  L.y += 2;
  if (d.patientName) L.para(`Paciente: ${d.patientName}`);
  L.para(`Estudio: ${d.info.estudio}. ${d.info.edad ? `Edad: ${d.info.edad}. ` : "Sin edad: no se comparan con normas. "}Escala: ${d.info.escala}. Puntos marcados: ${d.info.puntos}.`, { color: GRAY });
  if (d.image && d.image.w > 0 && d.image.h > 0) {
    const maxW = A4[0] - 2 * M, maxH = 330;
    const k = Math.min(maxW / d.image.w, maxH / d.image.h);
    const w = d.image.w * k, h = d.image.h * k;
    L.need(h + 10);
    L.page.image(d.image.jpeg, d.image.w, d.image.h, M + (maxW - w) / 2, L.y, w, h);
    L.y += h + 10;
  }
  for (const g of d.info.grupos) {
    L.heading(g.titulo);
    L.table(
      [{ t: "Medida", w: 5 }, { t: "Valor", w: 2, right: true }, { t: "Norma", w: 2.5, right: true }, { t: "Clasificación", w: 3 }],
      g.filas.map((f) => [f.nombre, f.valor, f.norma, f.clase]),
    );
  }
  if (d.info.vert) { L.heading("Biotipo facial (VERT)"); L.para(d.info.vert); }
  if (d.info.patron) {
    L.heading("Patrón esquelético sugerido");
    L.para(d.info.patron.titulo, { bold: true });
    for (const l of d.info.patron.lineas) L.para(`· ${l}`);
  }
  L.y += 8;
  L.para(DISCLAIMER, { size: 8.5, color: GRAY });
  return doc.build();
}
