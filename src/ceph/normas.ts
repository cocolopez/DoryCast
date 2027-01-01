// Cefalometría: valores normales (por edad), evaluación con desvíos, biotipo facial (VERT) y patrón esquelético.
// Portado de ConsulManager (Cefalometria.kt y PatronEsqueletico.kt). Las referencias son de los autores; el criterio final es del profesional.

export interface RefCefa { media: number; desv: number }
export type LeerCefa = (clave: string) => number | null;

export interface MedidaCefa {
  clave: string; nombre: string; unidad: string;
  ref: (edad: number) => RefCefa;
  normal: string; alto: string; bajo: string;
  /** Si tiene cálculo, se completa sola con otras medidas cuando no se cargó. */
  calculo?: (leer: LeerCefa) => number | null;
}
export interface GrupoCefa { titulo: string; medidas: MedidaCefa[] }
export interface EstudioCefa { clave: string; nombre: string; nota: string; grupos: GrupoCefa[] }

const clamp = (x: number, a: number, b: number): number => Math.min(b, Math.max(a, x));
const cFija = (m: number, d: number) => (): RefCefa => ({ media: m, desv: d });
/** Norma de Ricketts: `base` a los 9 años y `pend` por año, con tope a los 21. */
const cRick = (base: number, pend: number, d: number) => (e: number): RefCefa => ({ media: base + pend * (clamp(e, 8.5, 21) - 9), desv: d });
/** Pasa de `m1` (unos 13 años y 8 meses) a `m2` (adulto, desde los 21) en forma lineal con la edad. */
const cAnc = (m1: number, m2: number, d: number) => (e: number): RefCefa => {
  const t = clamp((e - 13.67) / (21 - 13.67), 0, 1);
  return { media: m1 + (m2 - m1) * t, desv: d };
};
const cSuma = (...claves: string[]) => (v: LeerCefa): number | null => {
  const xs = claves.map((c) => v(c));
  return xs.some((x) => x === null) ? null : (xs as number[]).reduce((a, b) => a + b, 0);
};
const cResta = (a: string, b: string) => (v: LeerCefa): number | null => { const x = v(a), y = v(b); return x === null || y === null ? null : x - y; };
const cRazon = (a: string, b: string, mult: number) => (v: LeerCefa): number | null => { const x = v(a), y = v(b); return x === null || y === null || y === 0 ? null : (x / y) * mult; };

const M = (clave: string, nombre: string, unidad: string, ref: MedidaCefa["ref"], normal: string, alto: string, bajo: string, calculo?: MedidaCefa["calculo"]): MedidaCefa =>
  ({ clave, nombre, unidad, ref, normal, alto, bajo, calculo });

export const ESTUDIOS_CEFA: readonly EstudioCefa[] = [
  { clave: "ricketts", nombre: "Ricketts", nota: "Las referencias de Ricketts se ajustan solas a la edad del paciente (hasta los 21 años).", grupos: [
    { titulo: "Problema dentario", medidas: [
      M("r_molar", "Relación molar", "mm", cFija(-3, 3), "Clase I Dental", "Clase II Dental", "Clase III Dental"),
      M("r_canina", "Relación canina", "mm", cFija(-2, 3), "Clase I Dental", "Clase II Dental", "Clase III Dental"),
      M("r_overjet", "Overjet", "mm", cFija(2.5, 2.5), "Normal", "Positivo", "Negativo"),
      M("r_overbite", "Overbite", "mm", cFija(2.5, 2.5), "Normal", "Mordida Profunda", "Mordida Abierta"),
      M("r_extrusion", "Extrusión II", "mm", cFija(1.3, 2), "Normal", "Aumentada", "Disminuida"),
      M("r_interinc", "Ángulo interincisivo", "°", cFija(132, 6), "Normal", "Aumentado", "Disminuido"),
    ] },
    { titulo: "Problema esquelético", medidas: [
      M("r_convex", "Convexidad", "mm", cRick(2, -0.2, 2), "Clase I Osea", "Clase II Osea", "Clase III Osea"),
      M("r_afi", "Altura facial inferior", "°", cFija(47, 4), "MesoFacial", "DólicoFacial", "BraquiFacial"),
    ] },
    { titulo: "Problema dento-esqueletal", medidas: [
      M("r_molsup", "Posición molar superior", "mm", cRick(12, 1, 3), "Clase I", "Clase II", "Clase III"),
      M("r_protii", "Protrusión II", "mm", cFija(1, 2.3), "Normal", "Protrusión", "Retrusión"),
      M("r_protis", "Protrusión IS", "mm", cFija(3.5, 2.3), "Normal", "Protrusión", "Retrusión"),
      M("r_incii", "Inclinación II", "°", cFija(22, 4), "Normal", "Labial", "Lingual"),
      M("r_incis", "Inclinación IS", "°", cFija(28, 4), "Normal", "Labial", "Lingual"),
      M("r_planoalt", "Alteración plano oclusal", "mm", cRick(0, 0.5, 3), "Normal", "Alto", "Bajo"),
      M("r_planoinc", "Inclinación plano oclusal", "°", cAnc(24, 28, 4), "Normal", "Aumentada", "Disminuida"),
    ] },
    { titulo: "Problema estético", medidas: [
      M("r_protlab", "Protrusión labial", "mm", cRick(-2, -0.2, 2), "Normal", "Protrusión Labial", "Retrusión Labial"),
      M("r_longlab", "Longitud labio superior", "mm", cRick(24, 0.3, 2), "Normal", "Aumentado", "Disminuido"),
      M("r_comisura", "Comisura labial a plano oclusal", "mm", cRick(-3.5, 0.1, 2), "Normoposición", "Infraposición", "Supraposición"),
    ] },
    { titulo: "Problema determinante", medidas: [
      M("r_prof", "Profundidad facial", "°", cRick(87, 1 / 3, 3), "MesoFacial", "BraquiFacial", "DólicoFacial"),
      M("r_eje", "Eje facial", "°", cFija(90, 3), "MesoFacial", "BraquiFacial", "DólicoFacial"),
      M("r_cono", "Cono facial", "°", cFija(68, 3.5), "MesoFacial", "BraquiFacial", "DólicoFacial"),
      M("r_plano", "Ángulo plano mandibular", "°", cRick(26, -0.3, 4.5), "MesoFacial", "DólicoFacial", "BraquiFacial"),
      M("r_profmax", "Profundidad maxilar", "°", cFija(90, 3), "Normal", "Prognatia", "Retrognatia"),
      M("r_altmax", "Altura maxilar", "°", cRick(53, 0.5, 3), "Normal", "DólicoFacial", "BraquiFacial"),
      M("r_palatal", "Inclinación plano palatal", "°", cFija(1, 4), "Normal", "Aumentada", "Disminuida"),
    ] },
    { titulo: "Estructura interna", medidas: [
      M("r_deflex", "Deflexión craneal", "°", cRick(27, 0.2, 3), "Mesocefálico", "Braquicefálico", "Dolicocefálico"),
      M("r_longcran", "Longitud craneal anterior", "mm", cRick(55, 0.8, 2.5), "Clase I", "Clase II", "Clase III"),
      M("r_altfacpost", "Altura facial posterior", "mm", cRick(55, 0.8, 3.3), "Mesocefálico", "Braquicefálico", "Dolicocefálico"),
      M("r_rama", "Posición rama ascendente", "°", cFija(76, 3), "Normal", "Prognatia", "Retrognatia"),
      M("r_porion", "Localización del porion", "mm", cRick(-39, -0.4, 2.2), "Normal", "Prognatia", "Retrognatia"),
      M("r_arco", "Arco mandibular", "°", cRick(26, 0.5, 4), "Normal", "Prognatia", "Retrognatia"),
      M("r_cuerpo", "Longitud cuerpo mandibular", "mm", cRick(65, 1.6, 2.7), "Normal", "Aumentado", "Disminuido"),
    ] },
  ] },
  { clave: "harvold", nombre: "Harvold", nota: "Referencias de Harvold cargadas para pacientes de unos 13 años; para otras edades son orientativas.", grupos: [
    { titulo: "Triángulo de Harvold", medidas: [
      M("h_coena", "Posición anteroposterior maxila (Co-Ena)", "mm", cFija(93, 3.5), "Normal", "Hiperplasia", "Hipoplasia"),
      M("h_copg", "Posición anteroposterior mandíbula (Co-Pg)", "mm", cFija(116.3, 4), "Normal", "Hiperplasia", "Hipoplasia"),
      M("h_dif", "Diferencia maxilar-mandíbula", "mm", cFija(24.7, 3.5), "Clase I", "Clase III", "Clase II", cResta("h_copg", "h_coena")),
      M("h_afi", "Altura facial inferior (Ena-Gn)", "mm", cFija(63.7, 4), "Normal", "Aumentada", "Disminuida"),
    ] },
  ] },
  { clave: "jarabak", nombre: "Jarabak", nota: "Las longitudes se ajustan por edad entre unos 13 años y adulto. Las medidas calculadas se completan solas si dejás el campo vacío.", grupos: [
    { titulo: "Ángulos", medidas: [
      M("j_sil", "Ángulo de la silla", "°", cFija(122, 5), "Clase I Osea", "Clase II Osea", "Clase III Osea"),
      M("j_art", "Ángulo articular", "°", cFija(143, 6), "MesoFacial", "DólicoFacial", "BraquiFacial"),
      M("j_gonsup", "Ángulo goniaco superior", "°", cFija(53.5, 1.5), "MesoFacial", "BraquiFacial", "DólicoFacial"),
      M("j_goninf", "Ángulo goniaco inferior", "°", cFija(72.5, 2.5), "MesoFacial", "DólicoFacial", "BraquiFacial"),
      M("j_gon", "Ángulo goniaco", "°", cFija(130, 7), "MesoFacial", "DólicoFacial", "BraquiFacial", cSuma("j_gonsup", "j_goninf")),
      M("j_suma", "Suma total 1-2-3", "°", cFija(396, 6), "MesoFacial", "DólicoFacial", "BraquiFacial", cSuma("j_sil", "j_art", "j_gon")),
    ] },
    { titulo: "Longitudes", medidas: [
      M("j_bcp", "Base craneal posterior", "mm", cAnc(33.9, 38, 3), "MesoFacial", "Aumentada", "Disminuida"),
      M("j_rama", "Altura de la rama", "mm", cAnc(47.3, 56, 5), "MesoFacial", "BraquiFacial", "DólicoFacial"),
      M("j_bca", "Base craneal anterior", "mm", cAnc(74.3, 83, 3), "Mesoplasia", "Hiperplasia", "Hipoplasia"),
      M("j_cuerpo", "Cuerpo mandibular", "mm", cAnc(74.3, 84.2, 5), "MesoFacial", "Prognatismo Mandibular", "Retrognatismo Mandibular"),
      M("j_afp", "Altura facial posterior", "mm", cFija(77.5, 7.5), "MesoFacial", "BraquiFacial", "DólicoFacial"),
      M("j_afa", "Altura facial anterior", "mm", cFija(112.5, 7.5), "MesoFacial", "DólicoFacial", "BraquiFacial"),
    ] },
    { titulo: "Relaciones", medidas: [
      M("j_razon1", "A.Fac.Post / A.Fac.Ant (%)", "%", cFija(63.5, 1.5), "MesoFacial", "BraquiFacial", "DólicoFacial", cRazon("j_afp", "j_afa", 100)),
      M("j_razon2", "B.Cr.Post / Altura Rama", "", cFija(0.75, 0.25), "MesoFacial", "Aumentada", "Disminuida", cRazon("j_bcp", "j_rama", 1)),
    ] },
  ] },
  { clave: "mcnamara", nombre: "McNamara", nota: "Las longitudes se ajustan por edad entre unos 13 años y adulto. Las medidas calculadas se completan solas si dejás el campo vacío.", grupos: [
    { titulo: "Maxilar a base del cráneo", medidas: [
      M("m_aperp", "Dist. A a perpendicular Na-FR", "mm", cAnc(0.8, 1, 1), "Normal", "Aumentado", "Disminuido"),
      M("m_nasolab", "Ángulo nasolabial", "°", cFija(102, 8), "Normal", "Aumentado", "Disminuido"),
    ] },
    { titulo: "Maxilar a mandíbula", medidas: [
      M("m_longmax", "Longitud maxilar", "mm", cAnc(91.7, 105, 4), "Normal", "Aumentado", "Disminuido"),
      M("m_longmand", "Longitud mandibular", "mm", cAnc(116.3, 135, 4), "Normal", "Aumentado", "Disminuido"),
      M("m_dif", "Diferencia máx. - mand.", "mm", cAnc(24.7, 30, 4), "Normal", "Aumentado", "Disminuido", cResta("m_longmand", "m_longmax")),
      M("m_afai", "Altura facial anterior inferior", "mm", cAnc(63.7, 78, 4), "Normal", "Aumentado", "Disminuido"),
      M("m_plano", "Ángulo plano mandibular", "°", cAnc(25, 24, 4), "Normal", "Aumentado", "Disminuido"),
      M("m_eje", "Eje facial McNamara", "°", cFija(90, 3), "Normal", "Aumentado", "Disminuido"),
    ] },
    { titulo: "Mandíbula a base del cráneo", medidas: [
      M("m_pgperp", "Dist. Pg a perpendicular Na-FR", "mm", cAnc(-1.2, -2, 2), "Normal", "Aumentado", "Disminuido"),
    ] },
    { titulo: "Dentición", medidas: [
      M("m_isa", "Distancia IS - A", "mm", cFija(5, 1), "Normal", "Aumentado", "Disminuido"),
      M("m_iiapg", "Distancia II a plano A-Pg", "mm", cFija(2, 1), "Normal", "Aumentado", "Disminuido"),
    ] },
    { titulo: "Medidas aéreas", medidas: [
      M("m_farinf", "Longitud inferior de la faringe", "mm", cFija(12.5, 3), "Normal", "Aumentado", "Disminuido"),
      M("m_farsup", "Longitud superior de la faringe", "mm", cFija(17.5, 3), "Normal", "Aumentado", "Disminuido"),
    ] },
  ] },
  { clave: "steiner", nombre: "Steiner / Downs", nota: "Ficha general con valores de referencia (Steiner, Downs, Jarabak). El criterio final es del profesional.", grupos: [
    { titulo: "Medidas generales", medidas: [
      M("sna", "SNA", "°", cFija(82, 2), "Normal", "Aumentado", "Disminuido"),
      M("snb", "SNB", "°", cFija(80, 2), "Normal", "Aumentado", "Disminuido"),
      M("anb", "ANB", "°", cFija(2, 2), "Normal", "Clase II", "Clase III"),
      M("snmp", "SN-GoGn", "°", cFija(32, 5), "Normal", "Aumentado", "Disminuido"),
      M("fma", "FMA", "°", cFija(25, 5), "Normal", "Aumentado", "Disminuido"),
      M("impa", "IMPA", "°", cFija(90, 5), "Normal", "Aumentado", "Disminuido"),
      M("inter", "Interincisivo", "°", cFija(131, 6), "Normal", "Aumentado", "Disminuido"),
      M("wits", "Wits", "mm", cFija(0, 2), "Normal", "Aumentado", "Disminuido"),
      M("overjet", "Resalte (overjet)", "mm", cFija(2, 1), "Normal", "Aumentado", "Disminuido"),
      M("overbite", "Sobremordida (overbite)", "mm", cFija(2, 1), "Normal", "Aumentado", "Disminuido"),
      M("nasolabial", "Nasolabial", "°", cFija(102, 8), "Normal", "Aumentado", "Disminuido"),
    ] },
  ] },
];

export const CEFA_INDICE: ReadonlyMap<string, MedidaCefa> = new Map(ESTUDIOS_CEFA.flatMap((e) => e.grupos).flatMap((g) => g.medidas).map((x) => [x.clave, x]));

/** Valores cargados (o calculados del trazado). Si una medida falta y se puede calcular con otras, se calcula. */
export class ValoresCefa {
  constructor(private readonly dados: Record<string, number>) {}
  dado(clave: string): number | null { return this.dados[clave] ?? null; }
  leer(clave: string): number | null {
    return this.dado(clave) ?? CEFA_INDICE.get(clave)?.calculo?.((k) => this.leer(k)) ?? null;
  }
  todos(): Record<string, number> {
    const r: Record<string, number> = {};
    for (const k of CEFA_INDICE.keys()) { const v = this.leer(k); if (v !== null) r[k] = v; }
    return r;
  }
}

/** Resultado de una medida: `unidades` = desvíos de más (+) o de menos (-), hasta 5. */
export interface ResCefa { valor: number; media: number; desv: number; dif: number; unidades: number; clase: string }

export function evaluarCefa(m: MedidaCefa, edad: number, v: ValoresCefa): ResCefa | null {
  const valor = v.leer(m.clave);
  if (valor === null) return null;
  const r = m.ref(edad);
  const dif = valor - r.media;
  // hay "x" solo cuando la diferencia SUPERA el desvío; cada desvío más suma otra "x" (máximo 5)
  const n = Math.min(5, Math.max(0, Math.ceil(Math.abs(dif) / r.desv - 1e-9) - 1));
  const clase = n === 0 ? m.normal : dif > 0 ? m.alto : m.bajo;
  return { valor, media: r.media, desv: r.desv, dif, unidades: dif < 0 ? -n : n, clase };
}

/** "x", "xx", "-xxx"… como en los informes. */
export const marcasCefa = (u: number): string => (u < 0 ? "-" : "") + "x".repeat(Math.abs(u));

// ------------------------------------------------------------------ biotipo facial (VERT de Ricketts)
export interface VertMedida { clave: string; nombre: string; unidad: string; ref: (edad: number) => RefCefa; signo: 1 | -1 }
export const VERT_MEDIDAS: readonly VertMedida[] = [
  { clave: "r_eje", nombre: "Eje facial", unidad: "°", ref: cFija(90, 3), signo: 1 },
  { clave: "r_prof", nombre: "Profundidad facial", unidad: "°", ref: cRick(87, 0.3, 3), signo: 1 },
  { clave: "r_plano", nombre: "Ángulo plano mandibular", unidad: "°", ref: cRick(26, -0.3, 4.5), signo: -1 },
  { clave: "r_afi", nombre: "Altura facial inferior", unidad: "°", ref: cFija(47, 4), signo: -1 },
  { clave: "r_arco", nombre: "Arco mandibular", unidad: "°", ref: cRick(26, 0.5, 4), signo: 1 },
];
export interface VertFila { nombre: string; unidad: string; valor: number; media: number; desv: number; vert: number; tipo: string }
export interface VertResultado { filas: VertFila[]; total: number; clase: string }

/** VERT = promedio de las cinco medidas (necesita las cinco). */
export function evaluarVert(edad: number, v: ValoresCefa): VertResultado | null {
  const filas: VertFila[] = [];
  for (const m of VERT_MEDIDAS) {
    const valor = v.dado(m.clave);
    if (valor === null) return null;
    const r = m.ref(edad);
    const vert = (m.signo * (valor - r.media)) / r.desv;
    filas.push({ nombre: m.nombre, unidad: m.unidad, valor, media: r.media, desv: r.desv, vert, tipo: vert <= -1 ? "DÓLICO" : vert >= 1 ? "BRAQUI" : "MESO" });
  }
  const total = filas.reduce((a, f) => a + f.vert, 0) / filas.length;
  return { filas, total, clase: total < -0.5 ? "Dólico Facial" : total > 0.5 ? "Braqui Facial" : "Meso Facial" };
}

// ------------------------------------------------------------------ patrón esquelético (Clase I / II / III)
export type Patron = "clase1" | "clase2" | "clase3";
export const NOMBRE_PATRON: Record<Patron, string> = { clase1: "Clase I", clase2: "Clase II", clase3: "Clase III" };
export interface SugerenciaPatron { patron: Patron; argumentos: string[]; firmeza: "alta" | "media" | "baja" }
interface Voto { clase: Patron; peso: number; texto: string }

const fmt = (d: number, dec = 1): string => {
  let s = d.toFixed(dec);
  if (s.includes(".")) s = s.replace(/0+$/, "").replace(/\.$/, "");
  if (s === "-0" || s === "") s = "0";
  return s.replace(".", ",");
};
/** Número con coma y hasta `dec` decimales. */
export const fmtCefa = fmt;

/**
 * Cada medida que habla de la relación maxilar–mandíbula «vota» por una clase; el ANB pesa el doble.
 * Se miran: ANB, Wits, convexidad de Ricketts, diferencia maxilo-mandibular de Harvold y de McNamara. Es solo una sugerencia.
 */
export function sugerirPatron(valores: Record<string, number>, edad: number): SugerenciaPatron | null {
  const votos: Voto[] = [];
  const neutros: string[] = [];
  const anb = valores.anb;
  if (anb !== undefined) votos.push({ clase: anb < 0 ? "clase3" : anb <= 4 ? "clase1" : "clase2", peso: 2, texto: `ANB ${fmt(anb)}°` });
  const medidas: Array<[string, string, Patron, Patron]> = [
    ["wits", "Wits", "clase2", "clase3"],
    ["r_convex", "Convexidad", "clase2", "clase3"],
    ["h_dif", "Harvold", "clase3", "clase2"],
    ["m_dif", "McNamara", "clase3", "clase2"],
  ];
  for (const [clave, etiqueta, siMayor, siMenor] of medidas) {
    const v = valores[clave];
    if (v === undefined) continue;
    const r = CEFA_INDICE.get(clave)?.ref(edad);
    const delta = r ? v - r.media : 0;
    const c: Patron | null = !r ? null : delta > r.desv ? siMayor : delta < -r.desv ? siMenor : null;
    if (c) votos.push({ clase: c, peso: 1, texto: `${etiqueta} ${fmt(v)} mm` }); else neutros.push(etiqueta);
  }
  if (!votos.length) return null;

  const puntos = new Map<Patron, number>();
  for (const v of votos) puntos.set(v.clase, (puntos.get(v.clase) ?? 0) + v.peso);
  const max = Math.max(...puntos.values());
  const empatadas = [...puntos.entries()].filter(([, p]) => p === max).map(([c]) => c);
  const anbClase = votos.find((v) => v.texto.startsWith("ANB"))?.clase;
  const patron: Patron = empatadas.length === 1 ? empatadas[0] : anbClase && empatadas.includes(anbClase) ? anbClase : empatadas.includes("clase1") ? "clase1" : empatadas[0];

  const apoyan = votos.filter((v) => v.clase === patron);
  const contra = votos.filter((v) => v.clase !== patron);
  const argumentos: string[] = [];
  if (apoyan.length) argumentos.push("A favor: " + apoyan.map((v) => v.texto).join(", "));
  if (contra.length) argumentos.push("En contra: " + contra.map((v) => `${v.texto} (${NOMBRE_PATRON[v.clase]})`).join(", "));
  if (neutros.length) argumentos.push("Dentro de lo normal: " + neutros.join(", "));
  const causa = causaDelPatron(patron, valores, edad);
  if (causa) argumentos.push(causa);

  const medidasTotal = votos.length + neutros.length;
  const sumaPro = apoyan.reduce((a, v) => a + v.peso, 0), sumaContra = contra.reduce((a, v) => a + v.peso, 0);
  const firmeza: SugerenciaPatron["firmeza"] =
    !contra.length && medidasTotal >= 3 && apoyan.length >= 3 ? "alta"
      : !contra.length && apoyan.length >= 2 ? "media"
        : !contra.length ? "baja"
          : sumaPro - sumaContra >= 2 ? "media" : "baja";
  return { patron, argumentos, firmeza };
}

/** ¿El problema está en el maxilar o en la mandíbula? (SNA y SNB con sus desvíos normales). */
function causaDelPatron(patron: Patron, valores: Record<string, number>, edad: number): string | null {
  const desvio = (clave: string): [number, number] | null => {
    const v = valores[clave], r = CEFA_INDICE.get(clave)?.ref(edad);
    return v !== undefined && r ? [v - r.media, r.desv] : null;
  };
  const max = desvio("sna"), man = desvio("snb");
  if (!max || !man) return null;
  const [dMax, sMax] = max, [dMan, sMan] = man;
  if (patron === "clase2") {
    const a = dMax > sMax, b = dMan < -sMan;
    return a && b ? "Protrusión maxilar y retrognatismo mandibular (SNA alto, SNB bajo)." : a ? "Predomina la protrusión maxilar (SNA alto)." : b ? "Predomina el retrognatismo mandibular (SNB bajo)." : null;
  }
  if (patron === "clase3") {
    const a = dMax < -sMax, b = dMan > sMan;
    return a && b ? "Retrusión maxilar y prognatismo mandibular (SNA bajo, SNB alto)." : a ? "Predomina la retrusión maxilar (SNA bajo)." : b ? "Predomina el prognatismo mandibular (SNB alto)." : null;
  }
  return null;
}

export const textoFirmeza = (f: SugerenciaPatron["firmeza"]): string => (f === "alta" ? "firmeza alta" : f === "media" ? "firmeza media" : "firmeza baja");

/** 13,67 -> "13A 8M" */
export function edadCefaTexto(e: number): string {
  const m = Math.round(e * 12);
  return `${Math.floor(m / 12)}A ${m % 12}M`;
}
