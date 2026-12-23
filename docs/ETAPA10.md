# Etapa 10 — Seguimiento: superposición de escaneos (plan de 8 etapas, etapa 1)

Cargar un escaneo de **otra fecha de la misma arcada**, alinearlo con el inicial y medir cuánto se movió cada diente.

## Qué hace

Herramienta nueva **«Seguimiento»** (después de «Cementado»), en barra lateral, cajón y menú de burbuja (PC y Android).

1. **Arcada** (Superior / Inferior).
2. **Escaneo posterior**: «Abrir escaneo posterior…» (STL/PLY). Se ve translúcido en ámbar sobre el inicial.
3. **Alinear**
   - *Por puntos*: «Marcar par de puntos» (primero el punto en el inicial, después el mismo en el posterior; barra de selección habitual). 3 o más pares → ajuste rígido (Horn).
   - *Por zona estable*: ICP usando sólo una zona que no se mueve: «Paladar automático» (arcada superior, necesita la segmentación) o «Marcar zona estable (lazo)» (el mismo lazo del retoque manual; Enter/Esc/Retroceso o botones).
   - *Afinar (ICP)*: ICP con toda la arcada.
   - Se informa el error en mm.
4. **Ver**: Inicial / Posterior / Ambos / **Mapa de distancia** (escala 0–3 mm, «Con signo», leyenda y estadísticas: media, máxima, % ≤0,25 y ≤0,5 mm).
5. **Movimiento por diente** (necesita la arcada segmentada): mesial, vestibular, extrusión, total 3D, rotación, angulación y torque en los **ejes de cada diente** (los mismos del Setup), más una calidad (buena/regular/dudosa). «Exportar tabla (CSV)» (`;` y coma decimal, abre bien en Excel).

Cada arcada (superior e inferior) puede tener su propio escaneo posterior: los botones «Superior»/«Inferior» del paso 1 cambian de arcada sin perder lo hecho en la otra (un • marca la que ya tiene escaneo). Se guarda en el `.dory` (escaneo posterior, alineación, pares, escala, tabla) y, si hay alineación, el informe PDF suma la sección «Seguimiento (superposición)» con el mapa de distancia y la tabla. Los casos viejos abren igual (campos aditivos).

## Cómo funciona

- `src/analysis/followup.ts` (lógica pura): `alignByPairs`, `refineAlignment` (ICP: puntos del inicial contra la malla del posterior), `autoPalate`, `toothMovements` (cada diente inicial se ajusta con ICP contra el posterior partiendo de la alineación global; el movimiento del diente es `Mif⁻¹·M_diente`), `decomposeMove` (rígido → `ToothMove`, inversa de `moveTransform`, probada de ida y vuelta), `distanceMap`, `distanceColors`, `movementsCsv`.
- No se segmenta el escaneo posterior: se usa la segmentación del inicial.
- Visor (`src/viewer.ts`): `setFollowup`, `setFollowupPose`, `setFollowupVisible`, `setFollowupOpacity`, `removeFollowup`; `setPicking` pasa a la callback el origen del clic (`"followup"` para el escaneo posterior, con coordenadas propias de ese escaneo).
- Panel: `src/ui/followupPanel.ts` (`FollowupController`). Estado en `.dory`: `CaseData.followup` + blobs `seguimiento.modelo.<arcada>` y `seguimiento.zona.<arcada>` (los casos de la versión anterior, con `seguimiento.modelo`, también abren).
- Pruebas: `tests/followup.test.ts` (11, con arcadas sintéticas y movimientos conocidos).
- `build.yml` no cambió.

## Cambios de interfaz (anunciados y aprobados)

Nueva herramienta «Seguimiento» con su ícono (dos arcos superpuestos) y su guía; botón en el informe/CSS mínimo (`.fu-*`); en la barra lateral la etiqueta usa letra 9,5 px para entrar.

## Qué se probó y qué no

- Pruebas automáticas con **arcadas sintéticas**: alineación por pares, ICP desde la identidad, movimiento de un diente conocido (±0,2 mm y ±2°), ida y vuelta de la descomposición, mapa de distancia (con y sin signo), CSV.
- Navegador automatizado (PC y Android emulado): abrir escaneo, ICP, mapa, segmentar, calcular movimientos, CSV, guardar/abrir `.dory`, PDF. Sin errores de consola.
- **No** se probó con escaneos reales de pacientes, ni con un teléfono real, ni `tauri build` en Windows, ni se compiló el APK. El marcado de pares con clics se probó sólo a mano en el flujo, no con puntos reales.

## Límites conocidos

- En un diente sintético liso el movimiento vestibular no se distingue (el ajuste da error ≈0 con cualquier valor): con dientes reales (anatomía) debería mejorar, pero sin probar. Por eso la calidad «dudosa» pide revisar a ojo.
- El ICP por diente hace dos pasadas (radio de 5 mm y después 2,5 mm): se probó con un diente sintético que subió 3 mm y giró 15°. Con movimientos mayores o con dientes muy apiñados (puede engancharse al vecino) puede fallar; la calidad lo marca.
- Los cambios de encía (recesión, inflamación) no son «estables»: conviene alinear con paladar o rugas.
- Las dos arcadas se pueden seguir a la vez (cada una con su escaneo posterior, alineación y tabla); el informe suma una sección por arcada.
- La zona estable (paladar o lazo) se guarda en el `.dory` (blob `seguimiento.zona.<arcada>`, índices de vértice; se descarta si no coincide con el modelo).

