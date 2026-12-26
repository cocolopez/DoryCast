import { describe, expect, it } from "vitest";
import { KIND_LABEL, addDays, applySuggested, cleanTimeline, daysBetween, formatDate, parseISO, relative, reportRows, scanLinks, sortVisits, suggestChanges, summarize, toIcs, visitFromScan, type ScanRef, type Visit } from "../src/analysis/timeline";

const v = (id: string, date: string, extra: Partial<Visit> = {}): Visit => ({ id, date, kind: "control", note: "", done: false, ...extra });

describe("línea de tiempo del caso", () => {
  it("fechas: validación, suma de días y diferencia (cruza meses, años bisiestos y cambios de horario)", () => {
    expect(parseISO("2026-02-31")).toBeNull();
    expect(parseISO("2028-02-29")).not.toBeNull();
    expect(parseISO("26-1-1")).toBeNull();
    expect(addDays("2026-12-24", 14)).toBe("2027-01-07");
    expect(addDays("2027-03-01", -1)).toBe("2027-02-28");
    expect(daysBetween("2026-12-24", "2027-01-07")).toBe(14);
    expect(daysBetween("2026-10-01", "2026-11-01")).toBe(31);
    expect(daysBetween("2026-03-01", "2026-04-01")).toBe(31);
    expect(formatDate("2026-12-24")).toBe("24/12/2026");
  });
  it("relative en español", () => {
    expect(relative("2026-12-24", "2026-12-24")).toBe("hoy");
    expect(relative("2026-12-25", "2026-12-24")).toBe("mañana");
    expect(relative("2026-12-23", "2026-12-24")).toBe("ayer");
    expect(relative("2026-12-30", "2026-12-24")).toBe("en 6 días");
    expect(relative("2026-12-14", "2026-12-24")).toBe("hace 10 días");
  });
  it("ordena por fecha y limpia datos inválidos", () => {
    const c = cleanTimeline([
      { id: "a", date: "2026-05-02", kind: "control", note: "x", done: true },
      { id: "b", date: "2026-05-01", kind: "inventado", stage: 999 },
      { id: "c", date: "no", kind: "control" },
      null,
      { date: "2026-04-01", note: 5 },
    ]);
    expect(c.map((x) => x.date)).toEqual(["2026-04-01", "2026-05-01", "2026-05-02"]);
    expect(c[1].kind).toBe("otro");
    expect(c[1].stage).toBeUndefined();
    expect(c[0].note).toBe("");
    expect(new Set(c.map((x) => x.id)).size).toBe(3);
    expect(cleanTimeline("basura")).toEqual([]);
  });
  it("summarize: próxima, última hecha y vencidas", () => {
    const s = summarize([v("1", "2026-01-10", { done: true }), v("2", "2026-02-01"), v("3", "2026-03-01"), v("4", "2025-12-01")], "2026-02-01");
    expect(s.next?.id).toBe("2");
    expect(s.last?.id).toBe("1");
    expect(s.overdue.map((x) => x.id)).toEqual(["4"]);
    expect(s.pending).toBe(3);
    expect(summarize([], "2026-01-01").next).toBeNull();
  });
  it("calendario de cambios: entrega + cambios cada N días, y se reemplaza sin tocar lo hecho ni lo manual", () => {
    const s = suggestChanges("2026-01-05", 4, 14);
    expect(s.map((x) => x.date)).toEqual(["2026-01-05", "2026-01-19", "2026-02-02", "2026-02-16"]);
    expect(s[0].kind).toBe("entrega");
    expect(s[3].stage).toBe(4);
    let cur = applySuggested([], s);
    cur = cur.map((x, i) => (i === 0 ? { ...x, done: true } : x));
    cur = applySuggested([...cur, v("m", "2026-01-20", { note: "manual" })], suggestChanges("2026-01-05", 3, 7));
    expect(cur.some((x) => x.note === "manual")).toBe(true);
    expect(cur.filter((x) => x.done)).toHaveLength(1);
    expect(cur.filter((x) => x.auto && !x.done)).toHaveLength(3 + 0); // 3 nuevas (la entrega original quedó hecha)
    expect(new Set(cur.map((x) => x.id)).size).toBe(cur.length);
    expect(suggestChanges("mal", 3, 14)).toEqual([]);
  });
  it(".ics: solo pendientes, fecha de todo el día, texto escapado", () => {
    const ics = toIcs([v("1", "2026-03-04", { note: "Traer, ficha; y radiografía", stage: 2, kind: "cambio" }), v("2", "2026-03-05", { done: true })], "Caso López", new Date(Date.UTC(2026, 0, 1, 10, 0, 0)));
    expect(ics).toContain("BEGIN:VCALENDAR");
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(1);
    expect(ics).toContain("DTSTART;VALUE=DATE:20260304");
    expect(ics).toContain("DTEND;VALUE=DATE:20260305");
    expect(ics).toContain("DESCRIPTION:Traer\\, ficha\\; y radiografía");
    expect(ics).toContain(`SUMMARY:Caso López — ${KIND_LABEL.cambio} (etapa 2)`);
    expect(ics.endsWith("\r\n")).toBe(true);
  });
  it("filas del informe", () => {
    const r = reportRows([v("2", "2026-02-01", { done: true, stage: 3, note: "ok" }), v("1", "2026-01-01")]);
    expect(r[0]).toEqual(["01/01/2026", "Control", "", "", "Pendiente"]);
    expect(r[1]).toEqual(["01/02/2026", "Control", "3", "ok", "Hecha"]);
    expect(sortVisits([v("b", "2026-02-01"), v("a", "2026-01-01")])[0].id).toBe("a");
  });
});

describe("vínculo con escaneos de seguimiento", () => {
  const v = (id: string, date: string, kind: Visit["kind"] = "control"): Visit => ({ id, date, kind, note: "", done: false });
  const sc = (date: string, arch = "Inferior"): ScanRef => ({ arch, name: "control.stl", date });
  it("vincula por fecha, prefiere la cita de estudio y deja sin vincular el resto", () => {
    const visits = [v("a", "2026-12-01"), v("b", "2026-12-01", "estudio"), v("c", "2026-12-20")];
    const r = scanLinks(visits, [sc("2026-12-01"), sc("2026-12-05"), sc("")]);
    expect(r.linked.get("b")).toHaveLength(1);
    expect(r.linked.has("a")).toBe(false);
    expect(r.missing.map((x) => x.date)).toEqual(["2026-12-05"]);
  });
  it("crea la cita del escaneo: hecha si ya pasó, pendiente si es futura", () => {
    expect(visitFromScan([], sc("2026-12-05"), "2026-12-25")).toMatchObject({ kind: "estudio", date: "2026-12-05", done: true });
    expect(visitFromScan([], sc("2027-01-05"), "2026-12-25").done).toBe(false);
    expect(visitFromScan([], sc("2026-12-05", "Superior"), "2026-12-25").note).toContain("Superior");
  });
});
