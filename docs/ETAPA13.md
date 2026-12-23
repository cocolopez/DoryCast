# Etapa 13 — Pónticos y guía de corticotomía (plan de 8, etapa 4)

## Qué se agregó
- **Pestaña «Pónticos» en el Setup.** Detecta los dientes ausentes entre dos dientes presentes (huecos de al menos 3 mm; si faltan varios seguidos se reparte el ancho según el tamaño típico de cada diente) y propone un póntico genérico: ancho = hueco − 0,2 mm; alto y profundidad = promedio de los dos vecinos; base a la altura del margen gingival de los vecinos, hundida 0,6 mm para que se una al modelo al imprimir. «Agregar póntico» lo incorpora; seis deslizadores (ancho, profundidad, alto, corrimiento mesiodistal, corrimiento vestibular, altura de la base) y «Quitar». Se ven en amarillo en 3D, se exportan solos en STL y entran en la exportación del Setup (casilla «Incluir pónticos», marcada por defecto). Se guardan en el `.dory` (dentro del estado del Setup) y van al PDF.
- **Sección «Guía de corticotomía» en el panel CBCT** (también disponible sin CBCT cargado, porque sólo necesita los modelos). Se eligen los espacios entre dientes (46-45, 45-44…). Por cada uno se dibuja en rojo la línea de corte (sobre la cara vestibular, desde el margen gingival hacia apical) y un trazo de profundidad. Opciones: largo, profundidad, ancho de ranura y mucosa que cubre la guía. La guía (cáscara sobre las coronas vestibulares + mucosa debajo del margen) lleva una ranura por espacio; se ve en 3D y se exporta en STL.
- **Avisos de seguridad:** distancia del plano de corte a las raíces vecinas (estimadas o afinadas con CBCT); menos de 1 mm → aviso. Con CBCT cargado se mide además la cortical vestibular a lo largo de la línea (media y mínima) usando el registro actual.
- Informe PDF: secciones «Pónticos — arcada» y «Guía de corticotomía — arcada» (si hay espacios elegidos pero la guía no se generó en la sesión, se informan igual las líneas planificadas).

## Archivos
- `src/analysis/pontics.ts` (pura): `findGaps`, `proposePontics`, `buildPontic`, `profile`, `STD_WIDTH`.
- `src/ui/ponticsTab.ts`: pestaña (propuestas, tarjetas con deslizadores, STL, estado y reporte); `src/setup/session.ts` (`setPontics`, `printSource.pontics`), `src/export/printModel.ts|printSession.ts` (cáscaras `pontico-N`, opción `pontics`), `src/ui/exportTab.ts` (casilla), `src/ui/setupPanel.ts` (pestaña y guardado).
- `src/idb/corticotomy.ts`: `adjacentPairs`, `cutLines`, `planeToRootsDistance`, `buildCorticotomyGuide`, `slotField`; `src/cbct/cortex.ts`: `corticalThickness`, `summarizeCortex`; `src/ui/corticotomyPanel.ts` (sección) y `src/ui/cbctPanel.ts` (cableado, estado `cort`).
- Pruebas: `tests/pontics.test.ts` (8), `tests/corticotomy.test.ts` (9). Total del proyecto: 326.

## Límites conocidos (van a `PENDIENTES.md`)
- El póntico es una forma genérica (superelipse), no un diente anatómico, y no controla el espacio contra la arcada contraria.
- La guía de corticotomía depende de las raíces estimadas y, para la cortical, del registro del CBCT. El corte lo decide y lo hace el profesional.
- Probado sólo con arcadas sintéticas (en la sintética, un diente quitado deja su corona como «encía», por eso en pantalla el póntico queda medio tapado); sin escaneos ni CBCT reales, sin teléfono real.
