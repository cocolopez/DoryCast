# Etapa 8 — CBCT y microtornillos

**Estado:** primera versión. **Probada solo con un CBCT sintético** (cubo con «hueso», cortical, una «raíz» y una cavidad de aire,
escrito como DICOM) y con el modelo inferior de muestra, en Chrome headless. **No se probó con ningún CBCT real**, ni con
ningún tomógrafo, ni en Windows.

## Qué hace

Herramienta **CBCT** (ícono nuevo en el riel; desapareció el cartel «Pronto» porque ya no queda nada anunciado).

1. **Carga DICOM**: «Abrir carpeta DICOM…» o «Abrir archivos…». Un archivo por corte, **sin comprimir o RLE** (Little Endian explícito o
   implícito, o **RLE Lossless**; 16 bits, con pendiente/intersección a HU). Arma el volumen ordenando los cortes por su posición; usa la serie
   más numerosa y avisa si el espaciado no es uniforme. No soporta (se avisa con un mensaje claro): JPEG-LS, JPEG progresivo,
   Big Endian, color ni 8 bits (ver «Límites» abajo para los formatos que sí se leen).
2. **Cortes** sagital, coronal y axial con ventanas Hueso / Dientes / Tejido blando; clic mueve el cruce, rueda cambia de corte.
3. **Superficie 3D** del hueso (marching cubes con umbral en HU, muestreo automático ≈ 0,6 mm, descarta islas chicas, suavizado
   de Taubin, normales orientadas por el gradiente de HU). Opacidad y mostrar/ocultar.
4. **Registro con los modelos**: el CBCT empieza centrado sobre los modelos; se superpone marcando **3 o más pares de puntos**
   (clic en el modelo y después en el mismo punto de la superficie del CBCT) → ajuste rígido por mínimos cuadrados (Horn);
   **Afinar (ICP)** lo mejora contra la malla del escaneo (recorte del 50 %, distancia máx. 2,5 mm: solo sirve si ya está
   cerca); **ajuste fino** con seis deslizadores (mover ±40 mm, girar ±180° alrededor del centro del volumen).
5. **Microtornillos**: medidas 1,2×6 a 2,0×12 mm; «Colocar» + clic sobre la superficie 3D fija la entrada y la dirección (normal
   hacia adentro); dos inclinaciones (±45°), cambiar medida, reubicar, quitar. Se dibujan en 3D y sobre los cortes; hay dos
   cortes que siguen el eje del tornillo (A y B, perpendiculares) con su contorno y una regla de 5 mm.
6. **Análisis del recorrido**: espesor de cortical en la entrada (tramo continuo ≥ 700 HU), densidad media, mm dentro de hueso
   (≥ 300 HU), mm en aire o cavidad (≤ −200 HU) y distancia mínima a una «zona muy densa» (≥ 1500 HU) en 4 mm alrededor, con avisos.
7. **Exportar** posiciones (CSV: entrada, punta e inclinaciones ya en el sistema de los modelos, con el registro aplicado) y los
   tornillos (STL). El registro y los tornillos se guardan en el `.dory` (el CBCT, no: pesa cientos de MB; hay que volver a
   abrirlo y el registro guardado se conserva).

## Archivos

- `src/cbct/dicom.ts` — lector. `volume.ts` — volumen, matrices, muestreo trilineal, cortes y cortes oblicuos.
- `src/cbct/isosurface.ts` — superficie. `registration.ts` — Horn + ICP. `screws.ts` — geometría y análisis.
- `src/ui/cbctPanel.ts` — panel, escena (el CBCT cuelga del grupo de los modelos y se mueve con la matriz de registro) y exportación.
- Pruebas: `cbct.test.ts` (DICOM, volumen, cortes), `cbctTools.test.ts` (superficie, registro, tornillos); fantoma y escritor DICOM
  en `tests/helpers/cbctPhantom.ts`.

## Límites conocidos

- Sin CBCT real probado: rendimiento y memoria con volúmenes de cientos de millones de vóxeles (p. ej. 512×512×400) sin medir;
  el límite duro es 700 M de vóxeles. La superficie puede tardar y tener ruido/artefactos (metal, mesa del equipo).
- **Formatos DICOM que se leen:** sin comprimir (explícito/implícito, **Big Endian** incluido vía `dicomBE.ts`; 16 bits y 8 bits sin comprimir), RLE, **JPEG Lossless** (`jpegLossless.ts`), **JPEG con pérdida secuencial** de 8/12 bits, un componente (`jpegDct.ts`), **JPEG 2000** (`j2k.ts`, OpenJPEG en WebAssembly, `@cornerstonejs/codec-openjpeg`, MIT), **JPEG-LS** (`jls.ts`, CharLS en WebAssembly, `@cornerstonejs/codec-charls`, BSD-3) y **multiframe** (sin comprimir, o comprimido con un fragmento por frame; posiciones por frame de la secuencia 5200,9230 o, si faltan, por índice). Los dos WebAssembly se descargan solo al cargar un CBCT (~260 KB y ~145 KB). Validación: JPEG con pérdida contra PIL (8 bits) y un codificador propio (12 bits); JPEG Lossless, Big Endian y 12 bits con codificadores/escritores propios; JPEG 2000 y JPEG-LS con los codificadores de sus librerías. **Nada probado con archivos de un tomógrafo real.** No se leen: color, más de un componente, multiframe con RLE, JPEG progresivo/aritmético y las demás compresiones (MPEG, etc.). Los progresivos y aritméticos no son sintaxis de transferencia de DICOM, así que en la práctica no aparecen.
- Los HU de un CBCT **no están calibrados** (varían entre equipos y con el campo de visión). Los umbrales de hueso/cortical/aire/denso
  son valores típicos, **editables** en «Umbrales del análisis» (se guardan en el caso). **Las raíces no se segmentan del CBCT**: «zona muy densa» sigue siendo una heurística (incluye cortical gruesa, esmalte y metal). Se agregó una **raíz estimada** (`src/cbct/roots.ts`): una cápsula por diente desde la corona segmentada (largo típico por tipo de diente, radio ≈ 1/3 del ancho) y la distancia del tornillo a esa cápsula (aviso si < 1 mm; columna «Raíz estim.» en el informe). Con la casilla «Afinar con el CBCT (experimental)» (`refineRoots`) la dirección (hasta 30° del eje de la corona) y el largo (60–130 % del típico) se ajustan a los valores del CBCT: se busca la dirección que maximiza el contraste entre un tubo de tejido denso (≥ 600 HU de media) y su entorno (≥ 250 HU de diferencia); si no se cumple, queda la estimación típica. Las dos casillas se guardan en el caso. Con «Ver raíces en 3D» se dibujan (ámbar = típica, verde = afinada) para revisarlas. Probado con fantomas sintéticos (diente inclinado ±25°, ruido ±300 HU, contraste de 400 HU: error de dirección ≤ 3° y de largo ≤ 1 mm), **no con tomografías reales**; con metal, dientes apiñados, raíces curvas o HU no calibrados puede equivocarse. Sin afinar es un modelo promedio, no la raíz del paciente: necesita segmentar y registrar los modelos, y la dirección de la raíz se toma del eje de la corona.
- El ICP asume que hay superficie en común (coronas visibles en el CBCT); con CBCT sin dientes visibles o con mucho artefacto usá
  pares de puntos. El registro es rígido (sin escala).
- La superposición se ve con los modelos en su posición; no sigue el «explotado» de las arcadas ni el articulador.
- Los tornillos son cilindros con cabeza y punta cónica (sin rosca ni collar); el largo cuenta desde el hueso, sin espesor de encía.
- No hay guía quirúrgica ni segmentación de vía aérea, nervio dentario ni seno maxilar.
