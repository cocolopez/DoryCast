// Línea de tiempo del caso: citas (controles, entregas de alineadores, ataches, estudios…) con fecha.
// Lógica pura (sin DOM); el panel está en src/ui/timelinePanel.ts. Las fechas son «YYYY-MM-DD» (día local, sin hora).

export type VisitKind = "control" | "ataches" | "entrega" | "cambio" | "estudio" | "retiro" | "otro";

export const KIND_LABEL: Record<VisitKind, string> = {
  control: "Control",
  ataches: "Colocación de ataches",
  entrega: "Entrega de alineadores",
  cambio: "Cambio de alineador",
  estudio: "Estudio (escaneo, CBCT)",
  retiro: "Retiro / contención",
  otro: "Otra",
};
export const KINDS = Object.keys(KIND_LABEL) as VisitKind[];

export interface Visit {
  id: string;
  /** YYYY-MM-DD */
  date: string;
  kind: VisitKind;
  note: string;
  /** Etapa del setup que se entrega o se controla (opcional). */
  stage?: number;
  done: boolean;
  /** Generada por «Armar calendario de cambios» (se reemplaza al volver a armarlo). */
  auto?: boolean;
}

const pad = (n: number): string => String(n).padStart(2, "0");

/** «YYYY-MM-DD» de una fecha local. */
export const isoDate = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Fecha válida (rechaza el 31/02) o null. */
export function parseISO(s: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s ?? "");
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(y, mo - 1, d, 12);
  return dt.getFullYear() === y && dt.getMonth() === mo - 1 && dt.getDate() === d ? dt : null;
}

/** Días de a a b (b − a); ignora la hora y los cambios de horario. */
export function daysBetween(a: string, b: string): number {
  const da = parseISO(a), db = parseISO(b);
  if (!da || !db) return NaN;
  return Math.round((Date.UTC(db.getFullYear(), db.getMonth(), db.getDate()) - Date.UTC(da.getFullYear(), da.getMonth(), da.getDate())) / 86400000);
}

export const addDays = (s: string, n: number): string => {
  const d = parseISO(s)!;
  d.setDate(d.getDate() + n);
  return isoDate(d);
};

/** «24/12/2026» */
export const formatDate = (s: string): string => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : s;
};

/** «hoy», «mañana», «en 5 días», «ayer», «hace 3 días». */
export function relative(date: string, today: string): string {
  const n = daysBetween(today, date);
  if (!Number.isFinite(n)) return "";
  if (n === 0) return "hoy";
  if (n === 1) return "mañana";
  if (n === -1) return "ayer";
  return n > 0 ? `en ${n} días` : `hace ${-n} días`;
}

export function newId(existing: readonly Visit[]): string {
  let n = existing.length + 1;
  const ids = new Set(existing.map((v) => v.id));
  while (ids.has(`c${n}`)) n++;
  return `c${n}`;
}

/** Ordena por fecha (y por etapa, y por orden de carga si empatan). */
export function sortVisits(v: readonly Visit[]): Visit[] {
  return v
    .map((x, i) => ({ x, i }))
    .sort((p, q) => (p.x.date < q.x.date ? -1 : p.x.date > q.x.date ? 1 : (p.x.stage ?? 0) - (q.x.stage ?? 0) || p.i - q.i))
    .map((p) => p.x);
}

/** Limpia lo que venga de un archivo: descarta fechas inválidas, acota textos y etapas. */
export function cleanTimeline(raw: unknown): Visit[] {
  if (!Array.isArray(raw)) return [];
  const out: Visit[] = [];
  for (const r of raw.slice(0, 500)) {
    if (!r || typeof r !== "object") continue;
    const o = r as Partial<Visit>;
    if (typeof o.date !== "string" || !parseISO(o.date)) continue;
    const stage = typeof o.stage === "number" && Number.isFinite(o.stage) && o.stage >= 0 && o.stage <= 200 ? Math.round(o.stage) : undefined;
    out.push({
      id: typeof o.id === "string" && o.id ? o.id.slice(0, 20) : newId(out),
      date: o.date,
      kind: KINDS.includes(o.kind as VisitKind) ? (o.kind as VisitKind) : "otro",
      note: typeof o.note === "string" ? o.note.slice(0, 300) : "",
      stage,
      done: o.done === true,
      auto: o.auto === true ? true : undefined,
    });
  }
  const seen = new Set<string>();
  return sortVisits(out.map((v) => { if (seen.has(v.id)) v.id = newId([...out, ...Array.from(seen).map((id) => ({ id }) as Visit)]); seen.add(v.id); return v; }));
}

export interface TimelineSummary {
  next: Visit | null;
  last: Visit | null;
  pending: number;
  done: number;
  overdue: Visit[];
}

/** Próxima cita pendiente, última hecha y citas pendientes que ya pasaron. */
export function summarize(visits: readonly Visit[], today: string): TimelineSummary {
  const s = sortVisits(visits);
  const pending = s.filter((v) => !v.done);
  const done = s.filter((v) => v.done);
  return {
    next: pending.find((v) => v.date >= today) ?? null,
    last: done.length ? done[done.length - 1] : null,
    pending: pending.length,
    done: done.length,
    overdue: pending.filter((v) => v.date < today),
  };
}

/** Calendario de cambios de alineador: la etapa n se entrega `n × cadaDias` días después de `inicio` (etapa 0 = entrega). */
export function suggestChanges(inicio: string, etapas: number, cadaDias: number): Visit[] {
  if (!parseISO(inicio)) return [];
  const n = Math.max(0, Math.min(200, Math.round(etapas)));
  const every = Math.max(1, Math.min(60, Math.round(cadaDias)));
  const out: Visit[] = [{ id: "", date: inicio, kind: "entrega", note: "Entrega de la etapa 1", stage: 1, done: false, auto: true }];
  for (let k = 2; k <= n; k++) out.push({ id: "", date: addDays(inicio, (k - 1) * every), kind: "cambio", note: `Cambio a la etapa ${k}`, stage: k, done: false, auto: true });
  return out;
}

/** Reemplaza las citas automáticas pendientes por las nuevas (las hechas y las cargadas a mano se conservan). */
export function applySuggested(current: readonly Visit[], fresh: readonly Visit[]): Visit[] {
  const keep = current.filter((v) => !(v.auto && !v.done));
  const out = [...keep];
  for (const f of fresh) out.push({ ...f, id: newId(out) });
  return sortVisits(out);
}

const icsEsc = (s: string): string => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");

/** Archivo .ics (todo el día) para importar las citas en el calendario del teléfono o de la PC. */
export function toIcs(visits: readonly Visit[], caso: string, stamp = new Date()): string {
  const st = `${stamp.getUTCFullYear()}${pad(stamp.getUTCMonth() + 1)}${pad(stamp.getUTCDate())}T${pad(stamp.getUTCHours())}${pad(stamp.getUTCMinutes())}${pad(stamp.getUTCSeconds())}Z`;
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//DoryCast//Linea de tiempo//ES", "CALSCALE:GREGORIAN"];
  for (const v of sortVisits(visits)) {
    if (v.done) continue;
    const d = v.date.replace(/-/g, "");
    lines.push(
      "BEGIN:VEVENT",
      `UID:${v.id}-${d}@dorycast`,
      `DTSTAMP:${st}`,
      `DTSTART;VALUE=DATE:${d}`,
      `DTEND;VALUE=DATE:${addDays(v.date, 1).replace(/-/g, "")}`,
      `SUMMARY:${icsEsc(`${caso ? caso + " — " : ""}${KIND_LABEL[v.kind]}${v.stage !== undefined ? ` (etapa ${v.stage})` : ""}`)}`,
      ...(v.note ? [`DESCRIPTION:${icsEsc(v.note)}`] : []),
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return lines.join("\r\n") + "\r\n";
}

/** Filas para el informe PDF. */
export function reportRows(visits: readonly Visit[]): string[][] {
  return sortVisits(visits).map((v) => [formatDate(v.date), KIND_LABEL[v.kind], v.stage !== undefined ? String(v.stage) : "", v.note, v.done ? "Hecha" : "Pendiente"]);
}

export interface ScanRef {
  /** «Superior» / «Inferior» */
  arch: string;
  name: string;
  /** YYYY-MM-DD (puede venir vacía si no se sabe) */
  date: string;
}

/**
 * Vincula los escaneos de seguimiento con las citas por fecha: `linked` = escaneos que caen el mismo día de una cita
 * (por id de cita); `missing` = escaneos con fecha válida que no tienen cita ese día.
 */
export function scanLinks(visits: readonly Visit[], scans: readonly ScanRef[]): { linked: Map<string, ScanRef[]>; missing: ScanRef[] } {
  const linked = new Map<string, ScanRef[]>();
  const missing: ScanRef[] = [];
  for (const sc of scans) {
    if (!parseISO(sc.date)) continue;
    const hits = visits.filter((v) => v.date === sc.date);
    if (!hits.length) missing.push(sc);
    // si hay varias citas el mismo día, se vincula con una de estudio (o la primera)
    else {
      const v = hits.find((x) => x.kind === "estudio") ?? hits[0];
      linked.set(v.id, [...(linked.get(v.id) ?? []), sc]);
    }
  }
  return { linked, missing };
}

/** Cita «Estudio» creada a partir de un escaneo de seguimiento (hecha si la fecha ya pasó). */
export function visitFromScan(existing: readonly Visit[], sc: ScanRef, today: string): Visit {
  return { id: newId(existing), date: sc.date, kind: "estudio", note: `Escaneo de seguimiento (${sc.arch}): ${sc.name}`.slice(0, 300), done: sc.date <= today };
}
