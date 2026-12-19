# Etapa 5 — Exportación para impresión (base, ahuecado, etiquetado)

**Estado:** primera versión. **Probada solo con una arcada sintética** (no con escaneos reales) y sin compilar en Windows.
Se verificó la salida con una herramienta externa (`trimesh`): todas las piezas de los STL resultaron cerradas ("watertight")
y con volumen positivo.

## Qué hace

Pestaña **Exportar** dentro de Setup. Genera un STL por arcada y por etapa (o un ZIP con varias):

- **Arcadas:** superior, inferior o ambas.
- **Etapas:** la que se ve ahora, inicial y final, o todas (ZIP).
- **Base plana** debajo del modelo (alto configurable, 2–20 mm; por defecto 6 mm). Es el prisma del casco convexo de la
  arcada ensanchado 3 mm. La base mide lo mismo en todas las etapas (se calcula con las posiciones inicial, intermedia y final).
- **Ahuecado de la base** con pared configurable (1–5 mm; por defecto 1,5 mm) y **dos desagües** cuadrados de 2,6 mm en
  las paredes laterales, para que salga la resina. Si la base es muy baja o angosta se deja maciza y se avisa.
- **Texto en relieve** en la pared trasera (fuente de puntos 5×7, relieve de 0,6 mm): texto opcional + número de etapa
  (`LOPEZ 05`). El texto sale legible mirando la pared desde atrás. Si no entra, se omite y se avisa.
- **Ataches y rampas** incluidos (opcional), ubicados donde están en el setup en cada etapa.

Los archivos se llaman `<texto>_<superior|inferior>_etapa_NN.stl`. El modelo se orienta con la cara oclusal hacia +Z,
la base apoyada en z = 0 y el texto hacia +Y.

## Decisiones de diseño (y por qué)

- **Piezas cerradas que se superponen, no una malla única unida por booleanas.** Cada pieza (encía, cada diente, cada atache,
  base, texto) es una cáscara cerrada; los laminadores (slicers) unen las que se superponen al imprimir. Hacer una unión booleana
  robusta sobre mallas de escaneo (con ruido y bordes irregulares) es frágil; esto es más seguro.
- **Sin vértices ni aristas compartidos entre piezas.** Un laminador suelda vértices iguales y vería aristas con cuatro caras
  (no variedad). Por eso cada diente se agranda 0,3 % alrededor de su centro (el borde de corte con la encía coincidía exacto)
  y las barras del texto se agrandan 0,03 mm por lado. Hay una prueba que lo verifica.
- **Tallo en cada diente** (0,4–4 mm hacia abajo) y encía con "tapones" planos en los huecos de los dientes y falda vertical
  en el borde exterior: así cada pieza queda cerrada aunque el escaneo sea una cáscara abierta.
- **Solo se ahueca la base**, no los dientes ni la encía: es lo que más resina ahorra con menos riesgo.

## Código

- `src/export/geometry.ts` — lazos de borde, triangulación de polígonos (ear clipping), casco convexo, offset, volumen y
  detección de aristas abiertas.
- `src/export/printModel.ts` — `PrintBuilder` (arma las cáscaras de una etapa), `PrintOptions`, `PrintStats`.
- `src/export/printSession.ts` — `buildPrintModels(sesión, opciones, etapas, etiqueta)`.
- `src/export/stl.ts`, `zip.ts`, `font.ts` — STL binario, ZIP (deflate si hay `CompressionStream`), fuente de puntos.
- `src/ui/exportTab.ts` — la pestaña; `src/ui/saveFile.ts` — guardado (selector del sistema o descarga), también usado por Guardar caso.
- `SetupSession.printSource()` entrega los datos (dientes en su pose original, encía, ataches).
- Pruebas: `tests/exportGeometry.test.ts`, `tests/printModel.test.ts` (piezas cerradas, volúmenes positivos, base en z = 0,
  etapas independientes, sin aristas de cuatro caras, ahuecado ahorra volumen, sin base).

## Límites conocidos

- Con escaneos reales pueden quedar aristas abiertas (huecos en la malla original); la pestaña avisa con la cantidad de aristas abiertas.
  Conviene revisar el modelo en el laminador antes de imprimir.
- Los STL de arcadas reales son grandes (varios MB por etapa); un ZIP de muchas etapas puede tardar unos segundos.
- La base es plana y de contorno convexo (no hay zócalo anatómico ni base con forma de herradura).
- No hay perforaciones para pines/Dowel ni arcada seccionable.
