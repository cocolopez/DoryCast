// Estado de un trazado cefalométrico y el armado de sus resultados (lógica pura, sin pantalla).

import { calcularTrazado, conClavesIguales, escalaDeCalibracion, puntosDeEstudio } from "./trazado";
import { ESTUDIOS_CEFA, ValoresCefa, edadCefaTexto, evaluarCefa, evaluarVert, fmtCefa, marcasCefa, sugerirPatron, textoFirmeza, NOMBRE_PATRON, type EstudioCefa, type ResCefa } from "./normas";
import type { Pt } from "./points";

export interface CephState {
  points: Record<string, Pt>;
  /** mm por píxel de la imagen; null si todavía no se calibró */
  mmPorPx: number | null;
  /** edad en años (texto, admite coma); vacía = sin normas */
  edad: string;
  estudio: string;
  /** milímetros de la regla de la última calibración (solo para mostrarla) */
  calibMm?: number;
  calibA?: Pt;
  calibB?: Pt;
}

export const cephVacio = (): CephState => ({ points: {}, mmPorPx: null, edad: "", estudio: "steiner" });

export const leerEdad = (s: string): number | null => {
  const n = Number(s.trim().replace(",", "."));
  return s.trim() !== "" && Number.isFinite(n) && n > 0 && n < 120 ? n : null;
};

/** Aplica una calibración (dos puntos sobre una regla de `mm` milímetros). Devuelve false si no sirve. */
export function calibrar(st: CephState, a: Pt, b: Pt, mm: number): boolean {
  const k = escalaDeCalibracion(a, b, mm);
  if (k === null) return false;
  st.mmPorPx = k; st.calibMm = mm; st.calibA = a; st.calibB = b;
  return true;
}

/** Puntos que tocan marcar para el estudio (todos si es «todos»). */
export const puntosDelEstudio = (estudio: string): string[] => (estudio === "todos" ? [] : puntosDeEstudio(estudio));

export interface FilaResultado { clave: string; nombre: string; unidad: string; res: ResCefa | null; valor: number | null; marcas: string }
export interface ResultadoEstudio { estudio: EstudioCefa; grupos: Array<{ titulo: string; filas: FilaResultado[] }> }

/** Medidas calculadas del trazado (con las claves iguales entre estudios completadas). */
export const medidasDe = (st: CephState): Record<string, number> => conClavesIguales(calcularTrazado(st.points, st.mmPorPx));

export function resultadosDe(st: CephState, estudio: string): ResultadoEstudio | null {
  const e = ESTUDIOS_CEFA.find((x) => x.clave === estudio);
  if (!e) return null;
  const vals = new ValoresCefa(medidasDe(st));
  const edad = leerEdad(st.edad);
  return {
    estudio: e,
    grupos: e.grupos.map((g) => ({
      titulo: g.titulo,
      filas: g.medidas.map((m) => {
        const valor = vals.leer(m.clave);
        const res = edad !== null ? evaluarCefa(m, edad, vals) : null;
        return { clave: m.clave, nombre: m.nombre, unidad: m.unidad, res, valor, marcas: res ? marcasCefa(res.unidades) : "" };
      }).filter((f) => f.valor !== null),
    })).filter((g) => g.filas.length),
  };
}

/** Texto plano con todo lo calculado (para copiar y pegar). */
export function resumenTexto(st: CephState): string {
  const edad = leerEdad(st.edad);
  const vals = new ValoresCefa(medidasDe(st));
  const out: string[] = ["Cefalometría (DoryCast)"];
  if (edad !== null) out.push(`Edad: ${edadCefaTexto(edad)}`);
  out.push(st.mmPorPx ? `Escala: ${fmtCefa(st.mmPorPx, 4)} mm/px` : "Sin escala: solo ángulos");
  for (const e of ESTUDIOS_CEFA) {
    const r = resultadosDe(st, e.clave);
    if (!r || !r.grupos.length) continue;
    out.push("", r.estudio.nombre);
    for (const g of r.grupos) for (const f of g.filas) {
      const v = `${fmtCefa(f.valor!, 1)}${f.unidad}`;
      out.push(f.res ? `- ${f.nombre}: ${v} (norma ${fmtCefa(f.res.media, 1)} ± ${fmtCefa(f.res.desv, 1)}) ${f.marcas} ${f.res.clase}`.replace(/ +/g, " ") : `- ${f.nombre}: ${v}`);
    }
  }
  if (edad !== null) {
    const vert = evaluarVert(edad, vals);
    if (vert) out.push("", `Biotipo facial (VERT): ${fmtCefa(vert.total, 2)} → ${vert.clase}`);
    const pat = sugerirPatron(medidasDe(st), edad);
    if (pat) out.push("", `Patrón esquelético sugerido: ${NOMBRE_PATRON[pat.patron]} (${textoFirmeza(pat.firmeza)})`, ...pat.argumentos.map((a) => "  " + a));
  }
  return out.join("\n");
}

export interface InformeCefa {
  estudio: string;
  edad: string | null;
  escala: string;
  grupos: Array<{ titulo: string; filas: Array<{ nombre: string; valor: string; norma: string; clase: string }> }>;
  vert: string | null;
  patron: { titulo: string; lineas: string[] } | null;
  /** puntos marcados */
  puntos: number;
}

/** Datos del informe de un estudio, ya formateados (para el PDF). */
export function informeCefa(st: CephState, estudio: string): InformeCefa | null {
  const r = resultadosDe(st, estudio);
  if (!r) return null;
  const edad = leerEdad(st.edad);
  const vals = new ValoresCefa(medidasDe(st));
  const vert = edad !== null ? evaluarVert(edad, vals) : null;
  const pat = edad !== null ? sugerirPatron(medidasDe(st), edad) : null;
  return {
    estudio: r.estudio.nombre,
    edad: edad !== null ? edadCefaTexto(edad) : null,
    escala: st.mmPorPx ? `${fmtCefa(st.mmPorPx, 4)} mm/px` : "sin escala (solo ángulos)",
    grupos: r.grupos.map((g) => ({
      titulo: g.titulo,
      filas: g.filas.map((f) => ({
        nombre: f.nombre,
        valor: `${fmtCefa(f.valor!, 1)}${f.unidad}`,
        norma: f.res ? `${fmtCefa(f.res.media, 1)} ± ${fmtCefa(f.res.desv, 1)}` : "",
        clase: f.res ? `${f.marcas} ${f.res.clase}`.trim() : "",
      })),
    })),
    vert: vert ? `${fmtCefa(vert.total, 2)} → ${vert.clase}` : null,
    patron: pat ? { titulo: `${NOMBRE_PATRON[pat.patron]} (${textoFirmeza(pat.firmeza)})`, lineas: pat.argumentos } : null,
    puntos: Object.keys(st.points).length,
  };
}
