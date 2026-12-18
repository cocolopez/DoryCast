# Etapa 2 — Segmentación de dientes

Separa cada diente de la encía en el modelo 3D de una arcada y mide su ancho mesiodistal.
Los anchos alimentan **Bolton** y **Espacio** sin tener que medirlos a mano.

## Cómo se usa

1. Abrir la arcada (superior o inferior) y comprobar que esté bien orientada (la superior arriba en la
   vista frontal).
2. Herramienta **Segmentar** → elegir la arcada → tildar los dientes presentes (por defecto 6 a 6).
3. **Marcar y segmentar**: la otra arcada se oculta y la vista pasa a oclusal. La barra superior indica
   qué marcar y en qué orden: un clic sobre cada diente (de derecha a izquierda del paciente) y luego
   **4 clics en la encía**, lejos de los dientes (dos de cada lado, por ejemplo).
4. Resultado: cada diente se pinta de un color con su número FDI encima, los anchos aparecen en el panel
   y quedan cargados en **Bolton**. En **Espacio** aparece el botón *Calcular desde la segmentación*
   (largo del arco estimado). *Quitar segmentación* restaura el aspecto original.

Esc cancela el marcado. Si falta un diente, se destilda antes de marcar. Al abrir otro modelo en esa
arcada se pierde su segmentación.

## Cómo funciona (`src/analysis/segmentation.ts`)

Watershed geodésico con semillas, sobre la malla soldada (los STL traen vértices repetidos):

1. **Concavidad por arista** a partir de las normales de sus extremos: los surcos interdentales y el
   margen gingival son cóncavos; las superficies lisas y las convexas no cuestan nada extra.
2. **Dijkstra multifuente** desde las semillas. El costo de una arista es `largo × (1 + peso × concavidad)`,
   así que cruzar un surco "cuesta" mucho y los frentes de dientes vecinos se encuentran ahí. El frente de
   la encía avanza más rápido (`gumSpeed`) para cubrir las zonas lejos de sus semillas.
3. **Alcance máximo** por diente (`reachMm`), **filtro de mayoría**, cierre de huecos finos entre dos dientes y
   descarte de islas no conectadas a la semilla.
4. **Normales**: se detecta si la malla está "al revés" (la mayor parte del área mira contra la dirección
   oclusal) y se invierten; la concavidad depende de ese sentido.

Corre en un **Web Worker** (`segmentation.worker.ts`, `segService.ts`) para no congelar la ventana; sin Worker
(pruebas en Node) corre en el mismo hilo. Parámetros en `DEFAULT_SEG_OPTIONS`.

## Medidas (`src/analysis/toothMetrics.ts`)

- **Ancho mesiodistal**: distancia entre los bordes distal y mesial en la línea central del diente, sobre la
  tangente del arco (dirección entre los centroides de los vecinos). Se ajusta una recta a cada borde por
  franjas vestíbulo-linguales, para que en arcos curvos no se infle por medir en línea recta. Se le suma
  media separación de malla (los bordes caen entre vértices).
- **Largo de arco**: poligonal por los centroides + media anchura de los dientes extremos. En dientes
  alineados coincide con la suma de anchos; en dientes apiñados o rotados es solo una estimación.

## Precisión: qué se verificó y qué no

Verificado con **arcadas sintéticas** (`tests/helpers/syntheticArch.ts`, con verdad conocida; recta, en
herradura, con ruido y con normales invertidas):

- Más del 95 % de los vértices caen en el diente correcto (excluyendo ±0,45 mm alrededor de los límites).
- Anchos medidos a menos de 0,5 mm del real en la arcada recta y a menos del 6 % en la curva; en la muestra
  de la app los 12 anchos quedan a ±0,5 mm y el largo de arco de una arcada perfecta da +0,4 mm.
- Prueba en navegador (Chrome sin pantalla): 16 clics reales sobre la arcada de muestra → 12 dientes
  separados, Bolton y Espacio cargados, sin errores.

**No verificado:** escaneos reales (intraorales o de yesos). Las arcadas sintéticas tienen surcos limpios; en un
escaneo real los apiñamientos, las superficies oclusales con fisuras, los huecos y la encía irregular pueden
exigir ajustar `concavityWeight`, `gumSpeed` y `reachMm`. **Siguiente paso recomendado: probar con un escaneo
real** y afinar con él. Los anchos se pueden corregir a mano en Bolton.

## Arcada de muestra

`samples/arcada-inferior-sintetica.stl` es una arcada sintética (no es un escaneo real) para probar la función
sin un modelo de paciente. Se regenera con:

```
DORY_EXPORT_SAMPLE=1 npx vitest run tests/export-sample.test.ts
```

## Pruebas

`tests/segmentation.test.ts` (13 pruebas): soldado de vértices; segmentación recta, en herradura, con ruido,
con normales invertidas, sin índice, con diente ausente, errores de semillas y rendimiento; anchos y largo de
arco. En total, 34 pruebas con las de la Etapa 1.

## Limitaciones conocidas y mejoras previstas

- Las semillas son manuales (un clic por diente + 4 de encía). Etapa 2b: semillas automáticas y/o
  segmentación con IA (modelo descargable aparte), y herramientas de **retoque** (pincel para sumar/quitar
  superficie de un diente).
- Sin retoque manual del resultado todavía.
- El ancho mesiodistal no distingue puntos de contacto reales en dientes rotados o muy apiñados.
- Cada vez que se segmenta una arcada se recalcula desde cero.


## Retoque manual (Etapa 2b)

Después de segmentar, el panel **Segmentar** muestra «Retocar a mano»:

1. Elegir el diente a pintar (o **Encía** para borrar) y el tamaño del pincel (0,4–4 mm).
2. **Activar pincel** y pintar sobre el modelo: botón izquierdo pinta, derecho rota, central mueve, rueda acerca.
3. Al soltar, se recalculan los anchos mesiodistales (y Bolton) y los números sobre cada diente.
4. **Deshacer** o Ctrl+Z revierte pinceladas (hasta 25).

Detalles: el pincel es una esfera (`src/analysis/brush.ts`); solo toca vértices cuya normal mira hacia el mismo lado
que la superficie tocada, para no pintar la cara de enfrente. También sirve para «crear» un diente que no se encontró.
Pruebas en `tests/brush.test.ts`.
