# Etapa 16 — Segmentación automática de dientes (plan de 8, etapa 7)

## Qué se agregó
- Botón **«Segmentar automáticamente»** en el panel Segmentar (junto a «Marcar y segmentar», que sigue igual). Usa los dientes tildados como «presentes».
- Después de segmentar, una línea **«Revisá cada diente: 33 (ancho muy grande), …»** con los dudosos (ancho < 60 % o > 150 % del típico, o muy pocos puntos). El estado dice «Listo: 12 dientes; revisá los marcados (…)». Se retoca con el pincel/lazo de siempre.
- Nota fija: «La segmentación automática es orientativa: revisá cada diente y retocá con el pincel… DoryCast no tiene respaldo médico». Paso nuevo en «Cómo se hace» de Segmentar.

## Cómo funciona (`src/analysis/autoSeeds.ts`, pura)
1. Capa de coronas = vértices más altos hacia la oclusión (≈5 mm).
2. Línea de la arcada: esa capa se ordena por ángulo alrededor de su centroide (el hueco angular más grande es la abertura de la herradura), se promedia por tramos y se prolonga 3 mm en cada punta.
3. Cada diente ocupa un tramo según anchos típicos (`STD_WIDTH`), considerando también los ausentes del medio; los límites se ajustan al surco más cercano de la altura de la capa de coronas. La semilla es el vértice de la capa más cercano al centro del tramo.
4. Encía: vértices bajos, uno por lado (afuera/adentro, mitad derecha/izquierda), lejos de los dientes (primero ≥ 8 mm de la línea; si hay poca encía, se acerca).
5. Se corre la misma `segmentTeeth` de siempre. La derecha del paciente se toma de la escena (−X) con `viewer.dirInModelSpace`.

## Archivos y pruebas
`src/analysis/autoSeeds.ts`, `src/viewer.ts` (`dirInModelSpace`), `src/main.ts` (`autoSegmentation`, `state.segDoubt`), `src/ui/guide.ts`. `tests/autoSeeds.test.ts` (6): semillas dentro de su diente, precisión >93 % de vértices y anchos con <0,8 mm de error, diente ausente sin correr vecinos, arcada girada 53° con ruido, rechazo de mallas sin relieve, dudosos.

## Error corregido durante la etapa
Con semillas de encía a 4 mm de los dientes, la encía les «robaba» superficie (anchos de premolares 1–2 mm de menos). Se alejaron las semillas (≥ 8 mm) y se ajustaron los límites a los surcos.

## Límites (van a `PENDIENTES.md`)
- Necesita una arcada en herradura bien orientada (oclusal correcta) y los dientes tildados correctos; con apiñamiento severo, dientes rotados, ausencias no tildadas o coronas muy desgastadas puede equivocarse.
- Probado solo con arcadas sintéticas; no hay medida de calidad contra escaneos reales.
- Detecta anchos raros, pero no «dientes cambiados de lugar».
