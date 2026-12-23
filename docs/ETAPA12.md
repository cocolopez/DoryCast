# Etapa 12 — Flujo guiado, plano de Andrews y ejes dentarios (plan de 8, etapa 3)

## Qué se agregó
- **Herramienta «Flujo guiado»** (primera del menú): los 8 pasos de un caso en el orden de NemoCast (orientación, plano oclusal, puntos de contacto, segmentación, ejes y raíces, plano de Andrews, posición final, secuencia). Cada paso tiene su estado (✓/número), botón «Ir» y botón «Siguiente paso» (sólo dentro de este panel). Se tildan solos: orientación (hay modelo), segmentación (todas las arcadas cargadas segmentadas), ejes (se analizó en Andrews) y posición final (el Setup tiene movimientos). Los demás se tildan con «Hecho» y se guardan en el `.dory`.
- **Herramienta «Andrews»** (después de «Arcada»), con tres secciones:
  1. *Plano oclusal*: plano ajustado a las puntas de los dientes (ajuste recortado de valores atípicos); inclinación total, sagital y frontal respecto del plano de referencia de la arcada; desvío máximo.
  2. *Ejes y raíces*: eje estimado de cada diente (centro del margen gingival → centro de la parte más oclusal de la corona, inclinación recortada a 35°), raíces estimadas (las mismas del CBCT, orientadas con el eje) y dos deslizadores por diente (angulación y torque, ±25°) con «Restaurar».
  3. *Plano de Andrews*: punto FA de cada diente (centro de la cara vestibular a media altura, medido sobre el eje corregido), plano que mejor pasa por los FA (ajuste recortado), tabla con distancia con signo, estado (sobre/infra/en el plano, tolerancia editable 0,1–2 mm, 0,5 por defecto) y extrusión sugerida (recortada a ±3 mm). «Pasar al Setup» (con confirmación) carga esas extrusiones sin pisar un diente que ya tenga extrusión. Exporta la tabla a CSV.
- Todo se guarda en el `.dory` (`andrews`, `flow`) y va al informe PDF («Plano de Andrews y ejes — arcada»).

## Archivos
- `src/analysis/andrews.ts` (pura): `eigenSym3`, `fitPlane`, `fitPlaneTrimmed`, `toothAxisInfo`, `robustCenter`, `capTilt`, `axisAngles/axisFromAngles/editedAxis`, `occlusalPlane`, `facialAxisPoint`, `analyzeArch` (con `prepareArch` para no recalcular al mover deslizadores), `suggestExtrusion`, `withTolerance`, `andrewsRows`.
- `src/ui/andrewsPanel.ts` (`AndrewsController`: panel, escena 3D —planos, ejes, raíces, esferas FA—, guardado, informe), `src/ui/flow.ts` (pura) y `src/ui/flowPanel.ts`.
- `src/ui/setupPanel.ts`: `SetupController.applyExtrusions` (y `ensureSession` extraído de `enter`).
- Cableado: `tools.ts`, `guide.ts`, `main.ts` (`andrewsInput`, `andrews`, `flow`, invalidación al cambiar modelo/segmentación), `caseReport.ts`, `style.css`.
- Pruebas: `tests/andrews.test.ts` (18), `tests/flow.test.ts` (7). Total del proyecto: 309.

## Convenciones
- Distancia con signo: **+ = hacia oclusal** (diente sobreerupcionado); extrusión sugerida con signo opuesto.
- Angulación + = corona a mesial; torque + = corona a vestibular (igual que el Setup).
- Colores en 3D: plano oclusal celeste, plano de Andrews amarillo, FA verde (en el plano), rojo (sobre), azul (infra), ejes azul marino (amarillo el elegido), raíces gris.

## Límites conocidos (van a `PENDIENTES.md`)
- El eje y el FA se estiman sólo con la corona: con coronas desgastadas, restauradas o segmentadas con bordes irregulares el eje puede correrse unos grados y el FA ±1 mm (en la arcada sintética segmentada por la app, con plano verdadero, dio hasta ±0,9 mm y 17° de angulación).
- El plano de Andrews usa los FA actuales; no incluye los movimientos ya hechos en el Setup.
- Probado sólo con arcadas sintéticas (sin escaneos reales, sin teléfono real; `tauri build` y el APK no se compilaron acá).
