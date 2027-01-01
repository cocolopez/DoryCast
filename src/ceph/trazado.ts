// Cefalometría lateral: geometría y fórmulas de Ricketts, Harvold, Jarabak, McNamara y Steiner.
// Portado de ConsulManager (Trazado.kt, verificado allí contra informes reales de Nemoceph; `verificada` dice qué medidas
// coincidieron y cuáles siguen la definición habitual sin comparar). Todo en píxeles de la imagen; las medidas en mm usan la escala.
// Los ángulos no dependen de la escala. El paciente puede mirar a cualquier lado: se detecta solo.

import { PUNTOS_TRAZADO, type Pt } from "./points";

/** Falta un punto (o la geometría degenera): se corta el cálculo de esa medida. */
class FaltaPunto extends Error {}

const vec = (a: Pt, b: Pt): Pt => ({ x: b.x - a.x, y: b.y - a.y });
const mas = (a: Pt, b: Pt): Pt => ({ x: a.x + b.x, y: a.y + b.y });
const por = (a: Pt, k: number): Pt => ({ x: a.x * k, y: a.y * k });
const dot = (a: Pt, b: Pt): number => a.x * b.x + a.y * b.y;
const cruz = (a: Pt, b: Pt): number => a.x * b.y - a.y * b.x;
const largo = (a: Pt): number => Math.hypot(a.x, a.y);
const unit = (a: Pt): Pt => { const l = largo(a); return l === 0 ? { x: 1, y: 0 } : { x: a.x / l, y: a.y / l }; };
const dist = (a: Pt, b: Pt): number => Math.hypot(a.x - b.x, a.y - b.y);
const medio = (a: Pt, b: Pt): Pt => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const grados = (r: number): number => r * (180 / Math.PI);

/** Ángulo entre dos vectores, de 0 a 180 grados. */
function anguloEntre(u: Pt, v: Pt): number {
  const l = largo(u) * largo(v);
  if (l === 0) throw new FaltaPunto();
  return grados(Math.acos(Math.max(-1, Math.min(1, dot(u, v) / l))));
}
const anguloEn = (vertice: Pt, a: Pt, b: Pt): number => anguloEntre(vec(vertice, a), vec(vertice, b));

/** Cruce de las rectas a1-a2 y b1-b2 (null si son paralelas). */
function cruce(a1: Pt, a2: Pt, b1: Pt, b2: Pt): Pt | null {
  const d1 = vec(a1, a2), d2 = vec(b1, b2);
  const den = cruz(d1, d2);
  if (Math.abs(den) < 1e-9) return null;
  const t = cruz(vec(a1, b1), d2) / den;
  return mas(a1, por(d1, t));
}

/**
 * Datos geométricos del trazado: los puntos marcados (espejados para que el paciente mire siempre a la derecha) y los
 * construidos (Xi, CF, CC, Gn', plano oclusal). `k` = mm por píxel (0 si no hay escala).
 */
export class GeoTrazo {
  /** +1 si el paciente mira a la derecha de la imagen, -1 si mira a la izquierda. */
  readonly lado: number;
  private readonly pts: Map<string, Pt>;

  constructor(puntos: Record<string, Pt>, readonly k: number) {
    const n = puntos["N"];
    const atras = ["Po", "Ba", "S", "Ar", "Co"].map((c) => puntos[c]).find((p) => p !== undefined);
    this.lado = n && atras && n.x < atras.x ? -1 : 1;
    this.pts = new Map(Object.entries(puntos).map(([c, p]) => [c, { x: p.x * this.lado, y: p.y }]));
  }

  tiene(c: string): boolean { return this.pts.has(c); }
  p(c: string): Pt { const v = this.pts.get(c); if (!v) throw new FaltaPunto(); return v; }
  mm(d: number): number { if (this.k <= 0) throw new FaltaPunto(); return d * this.k; }
  mmEntre(a: string, b: string): number { return this.mm(dist(this.p(a), this.p(b))); }

  /** Frankfurt: u = hacia adelante, v = hacia abajo. */
  get fhU(): Pt { return unit(vec(this.p("Po"), this.p("Or"))); }
  get fhV(): Pt { const u = this.fhU; return { x: -u.y, y: u.x }; }
  /** Gn' de Ricketts: cruce del plano facial (N-Pg) con el plano mandibular (Go-Me). */
  get gnC(): Pt { return cruce(this.p("N"), this.p("Pg"), this.p("Go"), this.p("Me")) ?? (() => { throw new FaltaPunto(); })(); }
  /** CF: cruce de Frankfurt con la vertical pterigoidea (perpendicular a Frankfurt por Pt). */
  get cf(): Pt { const u = this.fhU; return mas(this.p("Po"), por(u, dot(vec(this.p("Po"), this.p("Pt")), u))); }
  /** CC: cruce de Ba-N con el eje facial (Pt-Gn'). */
  get cc(): Pt { return cruce(this.p("Ba"), this.p("N"), this.p("Pt"), this.gnC) ?? (() => { throw new FaltaPunto(); })(); }
  /** Xi: centro de la rama, en el medio del rectángulo R1-R2-R3-R4 alineado con Frankfurt. */
  get xi(): Pt {
    const u = this.fhU, v = this.fhV;
    const r1 = this.p("R1"), r2 = this.p("R2"), r3 = this.p("R3"), r4 = this.p("R4");
    const uu = (dot(r1, u) + dot(r2, u)) / 2;
    const vv = (dot(r3, v) + dot(r4, v)) / 2;
    return mas(por(u, uu), por(v, vv));
  }
  /** Plano oclusal: de OcP al medio de los bordes incisales. */
  get ocA(): Pt { return this.p("OcP"); }
  get ocB(): Pt { return medio(this.p("IS"), this.p("II")); }
  get ocU(): Pt { return unit(vec(this.ocA, this.ocB)); }
  get ocV(): Pt { const u = this.ocU; return { x: -u.y, y: u.x }; }

  /** Distancia de x a la recta arriba→abajo: positiva si x está adelante. */
  delante(x: Pt, arriba: Pt, abajo: Pt): number {
    const d = vec(arriba, abajo);
    const l = largo(d);
    if (l === 0) throw new FaltaPunto();
    return -cruz(d, vec(arriba, x)) / l;
  }
  /** Ángulo con signo de w respecto de u (u hacia adelante): positivo si w baja hacia adelante. */
  anguloFirmado(u: Pt, w: Pt): number {
    const v = { x: -u.y, y: u.x };
    return grados(Math.atan2(dot(w, v), dot(w, u)));
  }
  /** Devuelve un punto calculado a coordenadas de la imagen original (deshace el espejo). */
  afuera(x: Pt): Pt { return { x: x.x * this.lado, y: x.y }; }
  nPerp(x: Pt): number { return this.mm(dot(vec(this.p("N"), x), this.fhU)); }
  ang(vertice: string, a: string, b: string): number { return anguloEn(this.p(vertice), this.p(a), this.p(b)); }
}

// ------------------------------------------------------------------ medidas
export interface MedidaTrazo {
  clave: string;
  estudio: string;
  requiere: string[];
  /** necesita la escala */
  mm: boolean;
  /** coincidió con Nemoceph en el caso de comprobación */
  verificada: boolean;
  calc: (g: GeoTrazo) => number | null;
}

const m = (clave: string, estudio: string, req: string, mm: boolean, verificada: boolean, calc: (g: GeoTrazo) => number | null): MedidaTrazo =>
  ({ clave, estudio, requiere: req.split(" ").filter(Boolean), mm, verificada, calc });

export const MEDIDAS_TRAZADO: readonly MedidaTrazo[] = [
  // Steiner / Downs
  m("sna", "steiner", "S N A", false, false, (g) => g.ang("N", "S", "A")),
  m("snb", "steiner", "S N B", false, false, (g) => g.ang("N", "S", "B")),
  m("anb", "steiner", "S N A B", false, false, (g) => g.ang("N", "S", "A") - g.ang("N", "S", "B")),
  m("snmp", "steiner", "S N Go Gn", false, false, (g) => g.anguloFirmado(vec(g.p("S"), g.p("N")), vec(g.p("Go"), g.p("Gn")))),
  m("fma", "steiner", "Po Or Go Me", false, true, (g) => g.anguloFirmado(g.fhU, vec(g.p("Go"), g.p("Me")))),
  m("impa", "steiner", "Go Me II IIa", false, false, (g) => anguloEntre(vec(g.p("Me"), g.p("Go")), vec(g.p("IIa"), g.p("II")))),
  m("inter", "steiner", "IS ISa II IIa", false, true, (g) => anguloEntre(vec(g.p("IS"), g.p("ISa")), vec(g.p("II"), g.p("IIa")))),
  m("wits", "steiner", "A B OcP IS II", true, false, (g) => { const u = g.ocU; return g.k * (dot(vec(g.ocA, g.p("A")), u) - dot(vec(g.ocA, g.p("B")), u)); }),
  m("overjet", "steiner", "OcP IS II", true, true, (g) => g.k * dot(vec(g.p("II"), g.p("IS")), g.ocU)),
  m("overbite", "steiner", "OcP IS II", true, true, (g) => g.k * dot(vec(g.p("II"), g.p("IS")), g.ocV)),
  m("nasolabial", "steiner", "Cm Sn Ls", false, false, (g) => g.ang("Sn", "Cm", "Ls")),

  // Jarabak
  m("j_sil", "jarabak", "S N Ar", false, false, (g) => g.ang("S", "N", "Ar")),
  m("j_art", "jarabak", "S Ar Go", false, false, (g) => g.ang("Ar", "S", "Go")),
  m("j_gonsup", "jarabak", "Ar Go N", false, false, (g) => g.ang("Go", "Ar", "N")),
  m("j_goninf", "jarabak", "N Go Me", false, false, (g) => g.ang("Go", "N", "Me")),
  m("j_gon", "jarabak", "Ar Go N Me", false, false, (g) => g.ang("Go", "Ar", "N") + g.ang("Go", "N", "Me")),
  m("j_suma", "jarabak", "S N Ar Go Me", false, false, (g) => g.ang("S", "N", "Ar") + g.ang("Ar", "S", "Go") + g.ang("Go", "Ar", "N") + g.ang("Go", "N", "Me")),
  m("j_bcp", "jarabak", "S Ar", true, false, (g) => g.mmEntre("S", "Ar")),
  m("j_rama", "jarabak", "Ar Go", true, false, (g) => g.mmEntre("Ar", "Go")),
  m("j_bca", "jarabak", "S N", true, false, (g) => g.mmEntre("S", "N")),
  m("j_cuerpo", "jarabak", "Go Me", true, false, (g) => g.mmEntre("Go", "Me")),
  m("j_afp", "jarabak", "S Go", true, false, (g) => g.mmEntre("S", "Go")),
  m("j_afa", "jarabak", "N Me", true, false, (g) => g.mmEntre("N", "Me")),
  m("j_razon1", "jarabak", "S Go N Me", false, false, (g) => (g.mmEntre("S", "Go") / g.mmEntre("N", "Me")) * 100),
  m("j_razon2", "jarabak", "S Ar Go", false, false, (g) => g.mmEntre("S", "Ar") / g.mmEntre("Ar", "Go")),

  // Harvold
  m("h_coena", "harvold", "Co ANS", true, true, (g) => g.mmEntre("Co", "ANS")),
  m("h_copg", "harvold", "Co Pg", true, true, (g) => g.mmEntre("Co", "Pg")),
  m("h_afi", "harvold", "ANS Gn", true, true, (g) => g.mmEntre("ANS", "Gn")),

  // McNamara
  m("m_aperp", "mcnamara", "Po Or N A", true, true, (g) => g.nPerp(g.p("A"))),
  m("m_nasolab", "mcnamara", "Cm Sn Ls", false, false, (g) => g.ang("Sn", "Cm", "Ls")),
  m("m_longmax", "mcnamara", "Co A", true, true, (g) => g.mmEntre("Co", "A")),
  m("m_longmand", "mcnamara", "Co Gn", true, true, (g) => g.mmEntre("Co", "Gn")),
  m("m_afai", "mcnamara", "ANS Me", true, true, (g) => g.mmEntre("ANS", "Me")),
  m("m_plano", "mcnamara", "Po Or Go Me", false, true, (g) => g.anguloFirmado(g.fhU, vec(g.p("Go"), g.p("Me")))),
  m("m_eje", "mcnamara", "Ba N Pt Go Me Pg", false, true, (g) => { const cc = g.cc; return anguloEntre(vec(cc, g.p("N")), vec(cc, g.gnC)); }),
  m("m_pgperp", "mcnamara", "Po Or N Pg", true, true, (g) => g.nPerp(g.p("Pg"))),
  m("m_isa", "mcnamara", "Po Or A IS", true, false, (g) => g.k * dot(vec(g.p("A"), g.p("IS")), g.fhU)),
  m("m_iiapg", "mcnamara", "A Pg II", true, true, (g) => g.k * g.delante(g.p("II"), g.p("A"), g.p("Pg"))),
  m("m_farinf", "mcnamara", "FIa FIb", true, false, (g) => g.mmEntre("FIa", "FIb")),
  m("m_farsup", "mcnamara", "FSa FSb", true, false, (g) => g.mmEntre("FSa", "FSb")),

  // Ricketts
  m("r_molar", "ricketts", "OcP IS II U6d L6d", true, false, (g) => g.k * (dot(vec(g.ocA, g.p("U6d")), g.ocU) - dot(vec(g.ocA, g.p("L6d")), g.ocU))),
  m("r_canina", "ricketts", "OcP IS II U3 L3", true, false, (g) => g.k * (dot(vec(g.ocA, g.p("U3")), g.ocU) - dot(vec(g.ocA, g.p("L3")), g.ocU))),
  m("r_overjet", "ricketts", "OcP IS II", true, true, (g) => g.k * dot(vec(g.p("II"), g.p("IS")), g.ocU)),
  m("r_overbite", "ricketts", "OcP IS II", true, true, (g) => g.k * dot(vec(g.p("II"), g.p("IS")), g.ocV)),
  m("r_extrusion", "ricketts", "OcP IS II", true, true, (g) => -g.k * dot(vec(g.ocA, g.p("II")), g.ocV)),
  m("r_interinc", "ricketts", "IS ISa II IIa", false, true, (g) => anguloEntre(vec(g.p("IS"), g.p("ISa")), vec(g.p("II"), g.p("IIa")))),
  m("r_convex", "ricketts", "N A Pg", true, true, (g) => g.k * g.delante(g.p("A"), g.p("N"), g.p("Pg"))),
  m("r_afi", "ricketts", "R1 R2 R3 R4 Po Or ANS Pm", false, true, (g) => { const xi = g.xi; return anguloEntre(vec(xi, g.p("ANS")), vec(xi, g.p("Pm"))); }),
  m("r_molsup", "ricketts", "Po Or Pt OcP IS II U6d", true, false, (g) => {
    // distancia de la vertical pterigoidea a la cara distal del 1.er molar superior, paralela al plano oclusal
    const v = g.fhV, u = g.ocU, d = vec(g.p("Pt"), g.p("U6d"));
    const den = cruz(v, u);
    return Math.abs(den) < 1e-9 ? null : g.k * (cruz(v, d) / den);
  }),
  m("r_protii", "ricketts", "A Pg II", true, true, (g) => g.k * g.delante(g.p("II"), g.p("A"), g.p("Pg"))),
  m("r_protis", "ricketts", "A Pg IS", true, false, (g) => g.k * g.delante(g.p("IS"), g.p("A"), g.p("Pg"))),
  m("r_incii", "ricketts", "A Pg II IIa", false, true, (g) => anguloEntre(vec(g.p("Pg"), g.p("A")), vec(g.p("IIa"), g.p("II")))),
  m("r_incis", "ricketts", "A Pg IS ISa", false, true, (g) => anguloEntre(vec(g.p("Pg"), g.p("A")), vec(g.p("IS"), g.p("ISa")))),
  m("r_planoalt", "ricketts", "R1 R2 R3 R4 Po Or OcP IS II", true, true, (g) => g.k * dot(vec(g.ocA, g.xi), g.ocV)),
  m("r_planoinc", "ricketts", "R1 R2 R3 R4 Po Or Pm OcP IS II", false, true, (g) => anguloEntre(g.ocU, vec(g.xi, g.p("Pm")))),
  m("r_protlab", "ricketts", "Prn Pgb Li", true, false, (g) => g.k * g.delante(g.p("Li"), g.p("Prn"), g.p("Pgb"))),
  m("r_longlab", "ricketts", "Sn Stms", true, false, (g) => g.mmEntre("Sn", "Stms")),
  m("r_comisura", "ricketts", "OcP IS II Com", true, false, (g) => g.k * dot(vec(g.ocA, g.p("Com")), g.ocV)),
  m("r_prof", "ricketts", "Po Or N Pg", false, true, (g) => anguloEntre(vec(g.p("Or"), g.p("Po")), vec(g.p("N"), g.p("Pg")))),
  m("r_eje", "ricketts", "Ba N Pt Go Me Pg", false, true, (g) => { const cc = g.cc; return anguloEntre(vec(cc, g.p("Ba")), vec(cc, g.gnC)); }),
  m("r_cono", "ricketts", "N Pg Go Me", false, true, (g) => { const gn = g.gnC; return anguloEntre(vec(gn, g.p("N")), vec(gn, g.p("Go"))); }),
  m("r_plano", "ricketts", "Po Or Go Me", false, true, (g) => g.anguloFirmado(g.fhU, vec(g.p("Go"), g.p("Me")))),
  m("r_profmax", "ricketts", "Po Or N A", false, true, (g) => anguloEntre(vec(g.p("Or"), g.p("Po")), vec(g.p("N"), g.p("A")))),
  m("r_altmax", "ricketts", "Po Or Pt N A", false, true, (g) => { const cf = g.cf; return anguloEntre(vec(cf, g.p("N")), vec(cf, g.p("A"))); }),
  m("r_palatal", "ricketts", "Po Or ANS PNS", false, false, (g) => g.anguloFirmado(g.fhU, vec(g.p("PNS"), g.p("ANS")))),
  m("r_deflex", "ricketts", "Po Or Ba N", false, true, (g) => anguloEntre(g.fhU, vec(g.p("Ba"), g.p("N")))),
  m("r_longcran", "ricketts", "Ba N Pt Go Me N Pg", true, true, (g) => g.k * dist(g.p("N"), g.cc)),
  m("r_altfacpost", "ricketts", "Po Or Pt Go", true, true, (g) => g.k * dist(g.p("Go"), g.cf)),
  m("r_rama", "ricketts", "R1 R2 R3 R4 Po Or Pt", false, true, (g) => anguloEntre(g.fhU, vec(g.xi, g.cf))),
  m("r_porion", "ricketts", "Po Or Pt", true, true, (g) => g.k * dot(vec(g.p("Pt"), g.p("Po")), g.fhU)),
  m("r_arco", "ricketts", "R1 R2 R3 R4 Po Or DC Pm", false, true, (g) => { const xi = g.xi; return anguloEntre(vec(g.p("DC"), xi), vec(xi, g.p("Pm"))); }),
  m("r_cuerpo", "ricketts", "R1 R2 R3 R4 Po Or Pm", true, true, (g) => g.k * dist(g.xi, g.p("Pm"))),
];

/** Estudios del trazado (clave de la ficha). */
export const ESTUDIOS_TRAZADO = ["ricketts", "harvold", "jarabak", "mcnamara", "steiner"] as const;

/** Qué puntos faltan: los que la medida pide y no están marcados. */
export function puntosFaltantes(medida: MedidaTrazo, marcados: ReadonlySet<string>): string[] {
  return [...new Set(medida.requiere.filter((c) => !marcados.has(c)))];
}

/** Puntos de un estudio, en el orden del catálogo y sin repetir. */
export function puntosDeEstudio(estudio: string): string[] {
  const pedidos = new Set(MEDIDAS_TRAZADO.filter((x) => x.estudio === estudio).flatMap((x) => x.requiere));
  return PUNTOS_TRAZADO.map((p) => p.clave).filter((c) => pedidos.has(c));
}

/** Calcula todas las medidas posibles con los puntos marcados. Las medidas en mm solo salen si hay escala (`mmPorPx` > 0). */
export function calcularTrazado(puntos: Record<string, Pt>, mmPorPx?: number | null): Record<string, number> {
  const conEscala = mmPorPx != null && mmPorPx > 0;
  const g = new GeoTrazo(puntos, conEscala ? mmPorPx! : 0);
  const r: Record<string, number> = {};
  for (const md of MEDIDAS_TRAZADO) {
    if (md.mm && !conEscala) continue;
    if (!md.requiere.every((c) => c in puntos)) continue;
    let v: number | null = null;
    try { v = md.calc(g); } catch (e) { if (!(e instanceof FaltaPunto)) throw e; }
    // una clave puede estar en varios estudios (por ejemplo overjet): se queda con la primera
    if (v !== null && Number.isFinite(v) && !(md.clave in r)) r[md.clave] = v;
  }
  if ("r_overjet" in r && !("overjet" in r)) r.overjet = r.r_overjet;
  return r;
}

/** Medidas compartidas entre estudios: se completan en todos. */
export const CLAVES_IGUALES: readonly (readonly string[])[] = [
  ["fma", "r_plano", "m_plano"],
  ["inter", "r_interinc"],
  ["overjet", "r_overjet"],
  ["overbite", "r_overbite"],
  ["nasolabial", "m_nasolab"],
  ["r_protii", "m_iiapg"],
];

export function conClavesIguales(v: Record<string, number>): Record<string, number> {
  const r = { ...v };
  for (const grupo of CLAVES_IGUALES) {
    const x = grupo.map((c) => v[c]).find((y) => y !== undefined);
    if (x === undefined) continue;
    for (const c of grupo) if (!(c in r)) r[c] = x;
  }
  return r;
}

// ------------------------------------------------------------------ dibujo de líneas
export interface LineaTrazo { nombre: string; a: Pt; b: Pt; estudios: string[] }
export interface PuntoCalculado { nombre: string; p: Pt }

interface SegmentoFijo { nombre: string; a: string; b: string; estudios: string[]; alargar?: number }
const E = ESTUDIOS_TRAZADO as readonly string[];
const SEGMENTOS_FIJOS: readonly SegmentoFijo[] = [
  { nombre: "Frankfurt", a: "Po", b: "Or", estudios: [...E] },
  { nombre: "S-N", a: "S", b: "N", estudios: ["steiner", "jarabak"] },
  { nombre: "N-A", a: "N", b: "A", estudios: ["steiner", "ricketts"] },
  { nombre: "N-B", a: "N", b: "B", estudios: ["steiner"] },
  { nombre: "Plano mandibular (Go-Me)", a: "Go", b: "Me", estudios: ["steiner", "ricketts", "mcnamara", "jarabak"], alargar: 0.25 },
  { nombre: "Go-Gn", a: "Go", b: "Gn", estudios: ["steiner"] },
  { nombre: "Ba-N", a: "Ba", b: "N", estudios: ["ricketts", "mcnamara"] },
  { nombre: "Plano facial (N-Pg)", a: "N", b: "Pg", estudios: ["ricketts"], alargar: 0.15 },
  { nombre: "A-Pg", a: "A", b: "Pg", estudios: ["ricketts", "mcnamara"], alargar: 0.15 },
  { nombre: "ENA-ENP (plano palatino)", a: "ANS", b: "PNS", estudios: ["ricketts"] },
  { nombre: "Eje del incisivo superior", a: "ISa", b: "IS", estudios: ["steiner", "ricketts"] },
  { nombre: "Eje del incisivo inferior", a: "IIa", b: "II", estudios: ["steiner", "ricketts"] },
  { nombre: "Perfil blando (E)", a: "Prn", b: "Pgb", estudios: ["ricketts"] },
  { nombre: "Co-A", a: "Co", b: "A", estudios: ["mcnamara"] },
  { nombre: "Co-Gn", a: "Co", b: "Gn", estudios: ["mcnamara"] },
  { nombre: "ENA-Me", a: "ANS", b: "Me", estudios: ["mcnamara"] },
  { nombre: "Co-ENA", a: "Co", b: "ANS", estudios: ["harvold"] },
  { nombre: "Co-Pg", a: "Co", b: "Pg", estudios: ["harvold"] },
  { nombre: "ENA-Gn", a: "ANS", b: "Gn", estudios: ["harvold"] },
  { nombre: "S-Ar", a: "S", b: "Ar", estudios: ["jarabak"] },
  { nombre: "Ar-Go", a: "Ar", b: "Go", estudios: ["jarabak"] },
  { nombre: "S-Go", a: "S", b: "Go", estudios: ["jarabak"] },
  { nombre: "N-Me", a: "N", b: "Me", estudios: ["jarabak"] },
  { nombre: "N-Go", a: "N", b: "Go", estudios: ["jarabak"] },
];

const intentar = <T>(f: () => T): T | null => { try { return f(); } catch (e) { if (e instanceof FaltaPunto) return null; throw e; } };

/** Líneas que se pueden dibujar con los puntos marcados, y los puntos construidos. */
export function lineasTrazado(puntos: Record<string, Pt>): { lineas: LineaTrazo[]; calculados: PuntoCalculado[] } {
  const g = new GeoTrazo(puntos, 0);
  const lineas: LineaTrazo[] = [];
  const calculados: PuntoCalculado[] = [];
  const seg = (nombre: string, a: Pt | null, b: Pt | null, estudios: string[]): void => {
    if (a && b) lineas.push({ nombre, a: g.afuera(a), b: g.afuera(b), estudios });
  };
  const pp = (c: string): Pt | null => (g.tiene(c) ? g.p(c) : null);
  const alargado = (nombre: string, a: Pt | null, b: Pt | null, f: number, estudios: string[]): void => {
    if (!a || !b) return;
    const d = vec(a, b);
    seg(nombre, mas(a, por(d, -f)), mas(b, por(d, f)), estudios);
  };
  for (const sf of SEGMENTOS_FIJOS) {
    if (sf.alargar) alargado(sf.nombre, pp(sf.a), pp(sf.b), sf.alargar, sf.estudios);
    else seg(sf.nombre, pp(sf.a), pp(sf.b), sf.estudios);
  }
  intentar(() => {
    const v = g.fhV, n = g.p("N");
    seg("Perpendicular a Frankfurt por N", mas(n, por(v, -150)), mas(n, por(v, 650)), ["mcnamara"]);
    if (g.tiene("Pt")) {
      const pt = g.p("Pt");
      seg("Vertical pterigoidea (PTV)", mas(pt, por(v, -120)), mas(pt, por(v, 380)), ["ricketts"]);
      calculados.push({ nombre: "CF", p: g.afuera(g.cf) });
    }
  });
  intentar(() => {
    const gn = g.gnC;
    calculados.push({ nombre: "Gn'", p: g.afuera(gn) });
    seg("Eje facial (Pt-Gn')", pp("Pt"), gn, ["ricketts", "mcnamara"]);
  });
  intentar(() => { calculados.push({ nombre: "CC", p: g.afuera(g.cc) }); });
  intentar(() => {
    const xi = g.xi;
    calculados.push({ nombre: "Xi", p: g.afuera(xi) });
    seg("Eje del cuerpo (Xi-Pm)", xi, pp("Pm"), ["ricketts"]);
    seg("Eje condilar (DC-Xi)", pp("DC"), xi, ["ricketts"]);
    seg("ENA-Xi", pp("ANS"), xi, ["ricketts"]);
  });
  intentar(() => { alargado("Plano oclusal", g.ocA, g.ocB, 0.2, ["ricketts", "steiner"]); });
  return { lineas, calculados };
}

// ------------------------------------------------------------------ calibración
/** mm por píxel a partir de dos puntos sobre algo de medida conocida (regla). Null si no sirve. */
export function escalaDeCalibracion(a: Pt, b: Pt, milimetros: number): number | null {
  const d = dist(a, b);
  if (d < 2 || milimetros <= 0) return null;
  return milimetros / d;
}

export const distanciaPx = (a: Pt, b: Pt): number => dist(a, b);
