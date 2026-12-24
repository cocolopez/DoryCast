# Etapa 14 — Exportación de alineadores (plan de 8, etapa 5)

## Qué se agregó
- **Pestaña «Alineadores» en el Setup** (entre «Ataches y rampas» y «Pónticos»; no se tocó el menú lateral). Opciones: etapas a exportar (la actual / inicial y final / todas), espesor (0,50 mm por defecto), holgura (0,05 mm), estilo del borde (festoneado que sigue la encía / recto por diente), incluir ataches y rampas, incluir pónticos.
- **Línea de recorte editable:** deslizador general «altura sobre el margen gingival» (0,5 mm por defecto, de −2 a +3) y ajuste por diente (−2 a +3 mm, botón «Restaurar»). Casilla «Ver línea de recorte en 3D»: puntos rojos que se mueven al ajustar.
- **Vista previa** de la etapa actual (cáscara celeste translúcida en 3D, con «Quitar vista») y **Exportar ZIP** con un STL por etapa (`<prefijo>_alineador_<superior|inferior>_etapa_NN.stl`; si es una sola etapa se guarda el STL suelto). Barra de progreso con porcentaje y botón **Cancelar** (no se guarda nada si se cancela).
- Se guardan en el `.dory` (`setup.aligners`: opciones por arcada, ajustes por diente, etapas, casillas) y van al PDF (sección «Alineadores — arcada» con parámetros, etapas exportadas y ajustes por diente). Paso nuevo en «Cómo se hace» del Setup.

## Cómo funciona
Campo con signo sobre una grilla (mismo método que las guías): cáscara entre `holgura` y `holgura + espesor` mm de la superficie de los dientes ya movidos a esa etapa (con ataches y pónticos), recortada por encima del margen gingival de cada diente + desplazamientos. El margen de cada punto se «aplana» (mínimo en 1 mm horizontal) para que los bordes verticales de contacto entre dientes no hundan el recorte. Se conservan todas las piezas separadas (p. ej. si falta un diente sin póntico, quedan dos tramos). Si la grilla pasa de 14 millones de vóxeles se agranda el vóxel solo.

## Archivos
- `src/export/aligner.ts` (pura): `buildAligner`, `marginPoints`, `trimHeight`, `outward`, `orientOpen`, `DEFAULT_ALIGNER`; `src/export/alignerSession.ts`: `alignerSolids`, `buildAlignerStage`.
- `src/ui/alignerTab.ts`: pestaña, línea 3D, vista previa, ZIP, estado y reporte; cableado en `src/ui/setupPanel.ts`, `src/main.ts`, `src/report/caseReport.ts`, `src/ui/guide.ts`.
- `src/idb/tray.ts`: `meshFromField`/`largestComponent` aceptan `keepFraction` (conservar piezas separadas; por defecto sigue quedando una sola).
- Pruebas: `tests/aligner.test.ts` (10), `tests/alignerTab.test.ts` (3). Total del proyecto: 339.

## Error corregido durante la etapa
La primera versión descartaba todo salvo la pieza más grande: con un diente ausente sin póntico el alineador perdía un lado entero. Se detectó en el visor (no en las pruebas unitarias) y se corrigió con `keepFraction`.

## Límites conocidos (van a `PENDIENTES.md`)
- Cáscara genérica: sin compensación de termoformado ni de contracción de la impresión; no está validado el calce real.
- Es lento con muchas etapas (≈20–40 s por etapa en la arcada sintética en el navegador); hay progreso y cancelación.
- Archivos grandes (≈10 MB por etapa) por la resolución de 0,22 mm.
- Probado solo con arcadas sintéticas, sin escaneos reales, sin teléfono real, sin imprimir.
