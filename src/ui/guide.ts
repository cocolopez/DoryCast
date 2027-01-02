// Guías "Cómo se hace" de cada herramienta. Se pueden ocultar por herramienta ("Ya lo sé")
// o todas juntas; la elección se recuerda. Con la guía visible, la barra de selección de puntos
// también muestra una indicación más detallada de cada paso.

import { isAndroid } from "./chrome";
import { loadPref, savePref } from "./prefs";
import { toolLabel } from "./tools";
import type { MeasureTab, Tool } from "./tools";

/** Las guías existen por herramienta y por pestaña de «Medidas». */
export type GuideKey = Tool | MeasureTab;

export interface GuideInfo {
  steps: string[];
  tip?: string;
}

export const GUIDES: Record<GuideKey, GuideInfo> = {
  modelos: {
    steps: [
      "Tocá <b>Abrir</b> en la arcada superior y elegí el archivo .STL o .PLY del escaneo. También podés arrastrar el archivo y soltarlo sobre el visor.",
      "Repetí con la arcada inferior. Si el nombre del archivo dice «sup» o «inf», se asigna sola.",
      "Mirá la vista <b>Frontal</b>: la arcada superior tiene que quedar arriba. Si está dada vuelta, cambiá el eje vertical (Z/Y) o tildá «Invertir arriba/abajo».",
      "Con el selector <b>Arcadas</b> del visor podés ver las dos, solo la superior o solo la inferior, en cualquier herramienta.",
    ],
    tip: "Botón izquierdo del mouse: rotar · rueda: acercar · botón derecho: mover la vista.",
  },
  segmentar: {
    steps: [
      "Elegí la arcada y destildá los dientes que el paciente no tiene.",
      "Lo más rápido: tocá <b>Segmentar automáticamente</b>; DoryCast busca solo los dientes y marca los que conviene revisar. Si falla o querés hacerlo a mano, seguí con los pasos de abajo.",
      "Tocá <b>Marcar y segmentar</b>. La otra arcada se oculta y la cámara pasa a vista oclusal (desde arriba o desde abajo).",
      "Hacé un clic en el centro de cada diente, en el orden que indica la barra de arriba (de derecha a izquierda del paciente).",
      "Después hacé 4 clics sobre la encía que se ve desde arriba y bien lejos de los dientes: 1) detrás de los incisivos; 2) al lado de los premolares derechos; 3) al lado de los izquierdos; 4) detrás del último molar derecho.",
      "Esperá unos segundos: cada diente se pinta de un color con su número y los anchos pasan solos a Bolton.",
      "Si algún diente quedó mal, corregilo en <b>Retocar a mano</b>: elegí el diente y pintá encima de la zona que le corresponde.",
    ],
    tip: "La arcada tiene que estar bien orientada (la superior arriba en la vista frontal), si no la segmentación falla.",
  },
  medidas: {
    steps: [
      "Elegí la pestaña: <b>Distancia</b> (entre dos puntos), <b>Bolton</b>, <b>Espacio</b> (apiñamiento), <b>Oclusión</b> o <b>Arcada</b> (forma y curva de Spee).",
      "Cada pestaña tiene su propia guía «Cómo se hace» abajo del título.",
    ],
  },
  medir: {
    steps: [
      "Tocá <b>Nueva medida</b>.",
      "Hacé clic en el primer punto sobre el modelo: aparece una esfera amarilla.",
      "Hacé clic en el segundo punto: la distancia queda guardada en la lista.",
    ],
    tip: "Antes de hacer clic, rotá y acercá el modelo para ver bien el punto. Si te equivocás, Esc cancela y empezás de nuevo.",
  },
  bolton: {
    steps: [
      "Si ya segmentaste, los anchos de los 12 dientes aparecen cargados (podés corregirlos a mano).",
      "Para cargarlos vos, escribí el ancho en mm de cada diente, o tocá <b>⌖</b> y marcá en el modelo el punto más mesial y el más distal del diente.",
      "Con los 6 anteriores (3-3) completos aparece el Bolton anterior; con los 12, el total.",
      "El resultado dice si está dentro de la norma o cuántos mm sobran y en qué arcada.",
    ],
  },
  espacio: {
    steps: [
      "Cargá los anchos en <b>Bolton</b> (a mano o segmentando los dientes).",
      "En la arcada que quieras analizar tocá <b>Medir largo del arco</b>.",
      "Hacé clic a lo largo del arco: desde mesial del primer molar de un lado, pasando por los puntos de contacto y bordes incisales, hasta mesial del primer molar del otro lado (mínimo 3 puntos).",
      "Pulsá Enter o <b>Terminar</b>: se calcula la discrepancia (negativo = falta lugar).",
    ],
    tip: "Si la arcada está segmentada, «Calcular desde la segmentación» lo hace con un solo clic.",
  },
  oclusion: {
    steps: [
      "Cargá las dos arcadas, encajadas en oclusión, y dejá el selector <b>Arcadas</b> en «Ambas».",
      "Tocá <b>Medir</b>.",
      "Seguí la barra de arriba: borde incisal del central superior, borde incisal del central inferior, punto medio entre los centrales y una cúspide de cada primer molar.",
      "Se calculan el resalte (overjet) y la sobremordida (overbite) en mm.",
    ],
    tip: "Si una arcada está oculta no se puede hacer clic sobre ella.",
  },
  arcada: {
    steps: [
      "<b>Forma:</b> tocá «Medir forma» y marcá las 5 referencias que pide la barra de arriba (caninos, primeros molares y borde incisal medio).",
      "<b>Spee:</b> tocá «Medir Spee» y marcá, de adelante hacia atrás, el borde incisal y las cúspides vestibulares hasta el último molar (mínimo 3 puntos).",
      "En la curva de Spee, pulsá Enter o <b>Terminar</b> al llegar al último punto.",
    ],
  },
  retencion: {
    steps: [
      "Elegí la arcada. Si ya la segmentaste, dejá tildado «Solo los dientes segmentados».",
      "Tocá <b>Buscar la mejor dirección</b> para ver si inclinando la remoción queda menos zona tapada.",
      "Tocá <b>Calcular el mapa</b>: la arcada se pinta de gris (libre) a rojo (muy retentivo).",
    ],
    tip: "La profundidad es el espesor de cera de bloqueo que haría falta en esa zona.",
  },
  cefa: {
    steps: [
      "Tocá <b>Abrir</b> y elegí la telerradiografía lateral (JPG o PNG). Poné la edad del paciente.",
      "Tocá <b>Abrir el editor de trazado</b>. Primero <b>Calibrar con una regla</b>: marcá dos puntos de la regla de la radiografía e indicá cuántos mm hay entre ellos.",
      "Elegí el estudio (Steiner, Ricketts…) y marcá los puntos que pide la lista, uno por uno. Podés arrastrar un punto para corregirlo.",
      "Mirá la pestaña <b>Resultados</b>: cada medida con su norma, el biotipo facial y el patrón esquelético sugerido.",
    ],
    tip: "Sin calibrar salen solo los ángulos; las medidas en mm necesitan la escala.",
  },
  cementado: {
    steps: [
      "Segmentá la arcada (herramienta Segmentar) para que cada diente tenga su número.",
      "Elegí la prescripción: DoryCast ubica un bracket en cada diente a la altura habitual, centrado y paralelo al eje del diente.",
      "Tocá un diente (o su bracket en el visor) para subirlo, bajarlo, correrlo o sumarle angulación.",
      "Mirá la columna <b>Base</b>: si la separación es grande, la superficie es muy curva y conviene más adhesivo.",
      "Exportá las posiciones (CSV) o los brackets (STL).",
    ],
    tip: "Los brackets son genéricos; las alturas y prescripciones son valores de referencia que se pueden ajustar.",
  },
  flujo: {
    steps: [
      "Es una lista de los pasos de un caso, en el orden habitual: orientación, plano oclusal, contactos, segmentación, ejes, plano de Andrews, posición final y secuencia.",
      "Tocá <b>Siguiente paso</b> para abrir la herramienta que corresponde, o <b>Ir</b> en cualquier paso.",
      "Los pasos que el programa puede detectar (modelos cargados, dientes segmentados, setup con movimientos) se tildan solos; los demás los tildás vos con «Hecho».",
    ],
    tip: "Es sólo una guía: no obliga a seguir el orden y se guarda con el caso.",
  },
  andrews: {
    steps: [
      "Necesita la arcada <b>segmentada</b> (herramienta Segmentar). Elegí la arcada.",
      "<b>Plano oclusal</b>: se ajusta a las puntas de los dientes y se compara con el plano de referencia.",
      "<b>Ejes y raíces</b>: mostrá el eje estimado de cada diente (y las raíces) y corregí angulación y torque con los deslizadores.",
      "<b>Plano de Andrews</b>: el plano que mejor pasa por los puntos FA (centro de la cara vestibular de cada corona). La tabla dice cuánto se aparta cada diente.",
      "«Pasar al Setup» carga la extrusión sugerida en los dientes fuera de la tolerancia, sin pisar lo que ya moviste a mano.",
    ],
    tip: "Son estimaciones de la corona: los dientes muy desgastados o con la corona incompleta dan puntos FA poco confiables.",
  },
  seguimiento: {
    steps: [
      "Arriba está la <b>línea de tiempo del caso</b>: cargá las citas con fecha, marcá las hechas y, si querés, armá el calendario de cambios de alineador y guardalo como .ics para tu calendario.",
      "Elegí la arcada y abrí el <b>escaneo posterior</b> (de otra fecha, la misma arcada).",
      "<b>Alinealo</b> con el inicial: marcá 3 o más pares de puntos (primero en el inicial, después el mismo punto en el posterior) y tocá «Por puntos».",
      "Afinalo con <b>Paladar automático</b> o con un lazo sobre una zona que no se mueve (paladar, rugas) y tocá «Por zona estable». «Afinar (ICP)» usa toda la arcada.",
      "Mirá el resultado en <b>Ambos</b> o en el <b>Mapa de distancia</b> (podés cambiar la escala).",
      "Con la arcada segmentada, «Calcular movimientos» da cuánto se movió cada diente (mm y grados). Se guarda en el caso y va al informe.",
    ],
    tip: "Cuanto más estable sea la zona de alineación, más confiable es la medida. Los dientes marcados como «dudosa» conviene revisarlos a ojo.",
  },
  cbct: {
    steps: [
      "Tocá <b>Abrir carpeta DICOM…</b> y elegí la carpeta del CBCT (DICOM sin comprimir).",
      "En <b>Ver en 3D</b> activá el <b>volumen</b> (alta calidad, se gira como los modelos) o generá la <b>superficie</b> del hueso (podés cambiar el umbral), y recorré los cortes: clic mueve el cruce, la rueda cambia de corte.",
      "Para <b>superponer</b> el CBCT a los modelos, marcá 3 o más pares de puntos (primero en el modelo, después el mismo punto en el CBCT) y tocá «Calcular». Después podés afinar con ICP o con los deslizadores.",
      "Para un <b>microtornillo</b>, elegí la medida, tocá «Colocar» y hacé clic en la entrada sobre el hueso. Ajustá la inclinación y mirá el recorrido en los cortes del eje.",
      "«Analizar recorrido» mide la cortical, la densidad y avisa si hay aire o una zona muy densa (posible raíz) cerca.",
      "En <b>Cortes especiales</b> elegí panorámico o rotativo: marcá los puntos en el corte axial, regulá el espesor (y el giro en el rotativo) y usá «Pantalla completa y medir» o «Guardar PNG».",
      "En <b>Guía de corticotomía</b> elegí los espacios entre dientes donde irá el corte vertical: se muestran las líneas en rojo y se arma una guía con una ranura en cada uno (avisa si queda cerca de una raíz).",
    ],
    tip: "Es una ayuda para planificar: los HU del CBCT no están calibrados. Confirmá siempre en los cortes.",
  },
  articulador: {
    steps: [
      "Cargá las dos arcadas, ya en oclusión (como salen del escáner con el registro de mordida).",
      "Mové <b>Apertura</b>, <b>Protrusión</b> o <b>Lateralidad</b>: la arcada inferior se mueve como la mandíbula y los colores muestran la distancia entre arcadas.",
      "Rojo = contacto, violeta = interferencia (una arcada entra en la otra), verde/azul = separadas.",
      "<b>Cerrar hasta el contacto</b> busca la apertura a la que las arcadas se tocan por primera vez.",
      "Si el articulador puso el frente al revés, abrí <b>Ajustes</b> y tocá «Invertir adelante/atrás».",
    ],
    tip: "Los valores del articulador son promedios; se pueden cambiar en Ajustes.",
  },
  setup: {
    steps: [
      "Primero segmentá la arcada (herramienta <b>Segmentar</b>). El Setup trabaja sobre esos dientes.",
      "En <b>Mover</b>, hacé clic en un diente del visor (o en su número) y movelo arrastrando las flechas y aros que aparecen sobre él, o con los controles del panel: mesial/distal, vestibular/lingual, extrusión, rotación, angulación y torque.",
      "En <b>Etapas</b> mirá cuántos alineadores hacen falta y recorré el tratamiento con el deslizador o el botón de reproducir.",
      "En <b>IPR</b> se listan los contactos donde los dientes se solapan en la posición final y cuánto desgaste haría falta.",
      "En <b>Ataches y rampas</b> agregá ataches o bite ramps al diente elegido, o pedí sugerencias según los movimientos.",
      "En <b>Alineadores</b> elegí espesor y estilo del borde, mirá la línea de recorte (puntos rojos) y ajustala en general o por diente; después hacé una vista previa o exportá un ZIP con un STL por etapa.",
      "En <b>Pónticos</b> se detectan los dientes ausentes entre dos dientes presentes: agregá un póntico genérico y ajustá su tamaño y posición.",
    ],
    tip: "Con «Ver posición inicial» se dibuja en azul transparente la arcada original para comparar. Todo es orientativo: las decisiones clínicas son tuyas.",
  },
};

/** Herramientas cuya guía el usuario ocultó. */
let hidden = new Set<GuideKey>(loadPref<GuideKey[]>("guiasOcultas", []));

const persist = (): void => savePref("guiasOcultas", [...hidden]);

export const guideVisible = (tool: GuideKey): boolean => !hidden.has(tool);

export function setGuideHidden(tool: GuideKey, isHidden: boolean): void {
  if (isHidden) hidden.add(tool);
  else hidden.delete(tool);
  persist();
}

/** Muestra u oculta las guías de todas las herramientas a la vez. */
export function setAllGuides(visible: boolean): void {
  hidden = visible ? new Set() : new Set(Object.keys(GUIDES) as GuideKey[]);
  persist();
}

export const allGuidesHidden = (): boolean => Object.keys(GUIDES).every((t) => hidden.has(t as GuideKey));

/** Bloque HTML de la guía (o el enlace «Ver guía» si está oculta). */
/** Textos pensados para mouse y teclado, dichos para el dedo (solo en Android). */
const TOUCH_TEXT: [string, string][] = [
  ["Botón izquierdo del mouse: rotar · rueda: acercar · botón derecho: mover la vista.", "Un dedo: rotar · dos dedos: acercar y mover la vista."],
  [" También podés arrastrar el archivo y soltarlo sobre el visor.", ""],
  ["Si te equivocás, Esc cancela y empezás de nuevo.", "Si te equivocás, tocá Cancelar y empezás de nuevo."],
  ["Antes de hacer clic, rotá y acercá el modelo para ver bien el punto.", "Antes de marcar, rotá y acercá el modelo con dos dedos para ver bien el punto. Al marcar, la mira aparece arriba del dedo para que no lo tape."],
  ["clic mueve el cruce, la rueda cambia de corte", "tocar mueve el cruce, arrastrar hacia arriba o abajo cambia de corte"],
];
export const forDevice = (html: string): string => (isAndroid() ? TOUCH_TEXT.reduce((t, [a, b]) => t.split(a).join(b), html) : html);

export function guideHtml(tool: GuideKey): string {
  const g = GUIDES[tool];
  if (!guideVisible(tool)) {
    return `<button class="guide-show" data-guide-show="${tool}" title="Mostrar la guía de ${toolLabel(tool)}">? Ver guía</button>`;
  }
  return forDevice(`<section class="guide">
    <div class="guide-head"><b>Cómo se hace</b>
      <button class="guide-hide" data-guide-hide="${tool}" title="Ocultar esta guía (se puede volver a mostrar)">Ya lo sé · ocultar</button></div>
    <ol>${g.steps.map((s) => `<li>${s}</li>`).join("")}</ol>
    ${g.tip ? `<p class="guide-tip">${g.tip}</p>` : ""}
  </section>`);
}

/** Texto extra que solo aparece mientras la guía de la herramienta está visible. */
export const guideOnly = (tool: GuideKey, html: string): string => (guideVisible(tool) ? html : "");

/** Conecta los botones de ocultar/mostrar de un panel ya dibujado. */
export function bindGuide(root: ParentNode, tool: GuideKey, rerender: () => void): void {
  root.querySelector(`[data-guide-hide="${tool}"]`)?.addEventListener("click", () => {
    setGuideHidden(tool, true);
    rerender();
  });
  root.querySelector(`[data-guide-show="${tool}"]`)?.addEventListener("click", () => {
    setGuideHidden(tool, false);
    rerender();
  });
}
