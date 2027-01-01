// Cefalometría lateral: catálogo de puntos. Portado de ConsulManager (Trazado.kt), verificado allí contra Nemoceph.

/** Un punto en píxeles de la imagen (x hacia la derecha, y hacia abajo). */
export interface Pt { x: number; y: number }

export interface PuntoDef { clave: string; nombre: string; ayuda: string; grupo: string }

export const GRUPOS_PUNTOS = ["Base del cráneo", "Maxilar", "Mandíbula", "Dientes", "Tejidos blandos", "Vía aérea"] as const;

const P = (clave: string, nombre: string, ayuda: string, grupo: string): PuntoDef => ({ clave, nombre, ayuda, grupo });

export const PUNTOS_TRAZADO: readonly PuntoDef[] = [
  P("S", "Silla (S)", "Centro de la silla turca.", "Base del cráneo"),
  P("N", "Nasion (N)", "Punto más anterior de la sutura frontonasal.", "Base del cráneo"),
  P("Po", "Porion (Po)", "Punto más alto del conducto auditivo externo (o el centro del aro del cefalostato).", "Base del cráneo"),
  P("Or", "Orbitario (Or)", "Punto más bajo del borde inferior de la órbita.", "Base del cráneo"),
  P("Ba", "Basion (Ba)", "Punto más inferior del borde anterior del agujero occipital.", "Base del cráneo"),
  P("Ar", "Articular (Ar)", "Cruce del borde posterior de la rama con el borde inferior de la base del cráneo.", "Base del cráneo"),
  P("Co", "Condileon (Co)", "Punto más posterosuperior de la cabeza del cóndilo.", "Base del cráneo"),
  P("DC", "Centro del cuello del cóndilo (DC)", "Centro del cuello del cóndilo, sobre la línea Ba-N.", "Base del cráneo"),
  P("Pt", "Pterigoideo (Pt)", "Punto más alto y posterior de la fisura pterigomaxilar.", "Base del cráneo"),

  P("ANS", "Espina nasal anterior (ENA)", "Punta de la espina nasal anterior.", "Maxilar"),
  P("PNS", "Espina nasal posterior (ENP)", "Punta de la espina nasal posterior, donde termina el paladar duro.", "Maxilar"),
  P("A", "Punto A (subespinal)", "Punto más profundo de la concavidad del maxilar, debajo de la ENA.", "Maxilar"),

  P("B", "Punto B (supramentoniano)", "Punto más profundo de la concavidad entre el incisivo inferior y el mentón.", "Mandíbula"),
  P("Pg", "Pogonion (Pg)", "Punto más anterior del mentón óseo.", "Mandíbula"),
  P("Gn", "Gnation (Gn)", "Punto del mentón óseo entre Pg y Me (en la bisectriz de ambos).", "Mandíbula"),
  P("Me", "Menton (Me)", "Punto más inferior del mentón óseo.", "Mandíbula"),
  P("Go", "Gonion (Go)", "Punto del ángulo mandibular (bisectriz entre el plano mandibular y el borde posterior de la rama).", "Mandíbula"),
  P("R1", "R1 (rama, borde anterior)", "Punto más profundo del borde anterior de la rama.", "Mandíbula"),
  P("R2", "R2 (rama, borde posterior)", "Punto del borde posterior de la rama enfrentado a R1 (en línea paralela al plano de Frankfurt).", "Mandíbula"),
  P("R3", "R3 (escotadura sigmoidea)", "Punto más profundo de la escotadura sigmoidea.", "Mandíbula"),
  P("R4", "R4 (borde inferior de la rama)", "Punto más bajo del borde inferior de la rama.", "Mandíbula"),
  P("Pm", "Pm (protuberancia mentoniana)", "Punto del borde anterior de la sínfisis donde la curva pasa de cóncava a convexa.", "Mandíbula"),

  P("IS", "Borde incisal del incisivo superior", "Punta del incisivo central superior.", "Dientes"),
  P("ISa", "Ápice del incisivo superior", "Punta de la raíz del incisivo central superior.", "Dientes"),
  P("II", "Borde incisal del incisivo inferior", "Punta del incisivo central inferior.", "Dientes"),
  P("IIa", "Ápice del incisivo inferior", "Punta de la raíz del incisivo central inferior.", "Dientes"),
  P("OcP", "Contacto de molares (plano oclusal)", "Punto donde se tocan las cúspides de los primeros molares superior e inferior.", "Dientes"),
  P("U6d", "Cara distal del 1.er molar superior", "Punto más posterior de la corona del primer molar superior.", "Dientes"),
  P("L6d", "Cara distal del 1.er molar inferior", "Punto más posterior de la corona del primer molar inferior.", "Dientes"),
  P("U3", "Cúspide del canino superior", "Punta de la cúspide del canino superior.", "Dientes"),
  P("L3", "Cúspide del canino inferior", "Punta de la cúspide del canino inferior.", "Dientes"),

  P("Prn", "Punta de la nariz (Pn)", "Punto más anterior de la punta de la nariz.", "Tejidos blandos"),
  P("Cm", "Columela (Cm)", "Punto más anterior de la columela.", "Tejidos blandos"),
  P("Sn", "Subnasal (Sn)", "Punto donde el tabique nasal se une al labio superior.", "Tejidos blandos"),
  P("Ls", "Labio superior (Ls)", "Punto más anterior del labio superior.", "Tejidos blandos"),
  P("Stms", "Estomion superior (Stms)", "Punto más bajo del borde del labio superior.", "Tejidos blandos"),
  P("Li", "Labio inferior (Li)", "Punto más anterior del labio inferior.", "Tejidos blandos"),
  P("Pgb", "Pogonion blando (Pg')", "Punto más anterior del mentón de tejido blando.", "Tejidos blandos"),
  P("Com", "Comisura labial", "Punto donde se unen el labio superior y el inferior (comisura).", "Tejidos blandos"),

  P("FSa", "Paladar blando (faringe superior)", "Punto del borde posterior del paladar blando más cercano a la pared de la faringe.", "Vía aérea"),
  P("FSb", "Pared faríngea (superior)", "Punto de la pared posterior de la faringe más cercano al paladar blando.", "Vía aérea"),
  P("FIa", "Lengua y mandíbula (faringe inferior)", "Cruce del borde posterior de la lengua con el borde inferior de la mandíbula.", "Vía aérea"),
  P("FIb", "Pared faríngea (inferior)", "Punto de la pared posterior de la faringe más cercano al punto anterior.", "Vía aérea"),
];

export const PUNTO_INDICE: ReadonlyMap<string, PuntoDef> = new Map(PUNTOS_TRAZADO.map((p) => [p.clave, p]));
