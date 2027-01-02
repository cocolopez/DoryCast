# Pendientes de DoryCast

Lista viva de límites que siguen abiertos (actualizada el 26/12). Lo que ya se resolvió se quitó; el detalle de cada cambio está en `CLAUDE.md`.

## Falta probar con datos reales (lo más importante)
- [ ] **CBCT/DICOM real**: ya se probó la carga, los cortes y la superficie 3D con uno real (Planmeca, 570 MB). Falta probar con datos reales el registro CBCT–modelos, los cortes panorámico y rotativo, los microtornillos con tope y la corticotomía. La carga se redujo a 1/2 en el plano (334×334×668): vóxeles de 0,3×0,3×0,15 mm.
- [ ] **Celular real**: gestos de dos dedos, lazo, foto del paciente y paneles solo se probaron con emulación en Chrome de escritorio. El APK nunca se compiló fuera de GitHub y `tauri build` no se corrió en Windows.
- [ ] **Impresión**: validar el calce de alineadores, guías de microtornillos, corticotomía y pónticos impresos.
- [ ] **Foto del paciente**: probar con una foto de rostro real dentro de la app (solo se verificó el cálculo con un STL real + foto intraoral, fuera de la app).
- [ ] **Seguimiento (etapa 1)**: probar con escaneos reales de dos fechas; el movimiento vestibular casi no se distingue en dientes sintéticos lisos.

## Instalador, actualizaciones y publicaciones (28/12)
- [ ] **Sin probar**: el instalador NSIS nuevo (imágenes y pantalla de licencia RTF), `tauri-plugin-updater` (Rust no se compiló aquí), `release.yml` y la actualización real entre dos versiones. La primera publicación (`v0.1.1`, por ejemplo) y una segunda posterior son la prueba. Ver `docs/PUBLICAR.md`.
- [ ] **Instalador con asistente** (`installer-app/`): sin probar en Windows real (ventana transparente, `/S`, acceso del escritorio, abrir al terminar) ni en GitHub. El porcentaje es simulado por tiempo. Si falta WebView2 la ventana no abre.
- [ ] El instalador no tiene firma de código comercial: SmartScreen seguirá advirtiendo (explicado en la pantalla de aceptación y en el README).
- [ ] Android no se actualiza solo.

## Segmentación
- [ ] **Comparado con una segmentación manual real (29/12)**: IoU automático vs. manual del maxilar superior = 0,51 (era 0,31). Quedan mal sobre todo los límites entre dientes vecinos y las muelas (17, 26, 27 pierden ~⅓ hacia la encía). El factor de escala ×1,04 sale de un solo paciente: faltan más segmentaciones manuales (otros maxilares y la mandíbula) para validarlo. Ver CLAUDE.md.
- [ ] Automática en escaneos reales: los anchos de 14, 15, 21 y 26 (superior) no son confiables porque dependen de dónde caen las semillas; falta ubicarlas por cúspide/surco. Las coronas ya se recortan a una altura máxima (`crownClip`) y se rellenan los huecos chicos. Se retoca con el lazo.
- [ ] Necesita arcada en herradura bien orientada; con apiñamiento severo, rotaciones o ausencias no tildadas puede equivocarse. Detecta anchos raros, pero no dientes intercambiados.
- [ ] Lazo inteligente: solo completa hacia la encía o el propio diente (a un vecino solo le quita superficie si el programa lo marcó como dudoso).
- [ ] Puntos del lazo a más de 6 mm del modelo se anclan a un plano (acompañan la cámara pero no «pegan» a la superficie).

- [ ] **Contorno**: probado con malla sintética, STL real (fuera de la app) y un e2e con arcada sintética; falta usarlo con tu mano en un escaneo real (cuántos clics hacen falta, si el camino sigue bien el surco, comportamiento en el celular). Si el contorno no cierra por completo avisa; si hay huecos en la malla puede rellenar el lado equivocado.

## Funciones con límites de diseño
- [ ] **Alineadores**: cáscara genérica, sin compensación de termoformado ni de contracción de la impresión. La aceleración en paralelo no se pudo medir (el entorno de prueba tiene 2 núcleos).
- [ ] **Corte rotativo**: la inclinación es un número de grados; falta marcar el eje con dos puntos en 3D o tomarlo del diente segmentado. Panorámica: promedio de espesor sobre una curva, no una calibrada de un equipo.
- [ ] **Microtornillos**: el apoyo palatino no se adapta a rugas profundas ni socavados; el aviso de raíces usa raíces estimadas, no segmentadas.
- [ ] **Ejes dentarios/Andrews**: salen de la corona; con desgaste o segmentación irregular el punto FA puede variar ~±1 mm y la angulación unos grados.
- [ ] **Póntico y corticotomía**: el póntico solo conoce la arcada contraria si ambas están en el mismo sistema de coordenadas (mordida registrada).
- [ ] **Foto del paciente**: no sirven las fotos oclusales (la cámara mantiene «arriba = Z»).
- [ ] **Línea de tiempo**: solo registro, sin avisos ni hora; el vínculo cita↔escaneo es por fecha exacta; sin sincronización entre dispositivos.

## Conducto mandibular (2/1)
- [ ] **Sin probar con un CBCT real** ni guardando/reabriendo el .dory: solo un fantasma sintético (tubo de 200 HU en hueso de 1200 HU). En hueso real el contraste del conducto es bajo y el trazado puede irse al hueso vecino; por eso avisa los cortes débiles. Hay que marcar los puntos a mano (más puntos = más fiel); no hay detección automática. El tubo 3D usa un radio típico de 1,2 mm.

## Retenedor removible (2/1)
- [ ] Sin probar impresa ni sobre un modelo de yeso; sin ganchos (Adams) ni tornillo de expansión; el arco vestibular y sus colas son orientativos (el doblado final lo hace el técnico); la extensión y el alivio son heurísticos, no reemplazan el criterio clínico. Probado solo en la arcada superior de un caso.

## Cefalometría desde el CBCT (2/1)
- [ ] Sin probar con un CBCT real: la lateral es una proyección de rayos paralelos (sin magnificación ni distorsión de un cefalostato) y, si el campo de visión es chico, faltan estructuras (el programa avisa). La vía aérea depende del umbral y de los límites que ponga el profesional; puede filtrarse a la nariz o la boca (avisa). La máscara de la vía aérea no se guarda en el .dory.
- [ ] Falta la cefalometría 3D (puntos directamente en el volumen) y la superficie 3D de la vía aérea.

## Forma de las raíces (2/1)
- [ ] **Prototipo sin validar con un CBCT real**: comparar el modelo azul con los cortes en varios dientes. El borde raíz-hueso depende del contraste; con apiñamiento, metal o conductos anchos puede inflarse o achicarse (se marca «borde dudoso»). El aviso de proximidad de los microtornillos ya usa la forma medida. Falta la segmentación por diente (un molar con varias raíces se modela como un solo tubo).

## Férula oclusal (2/1)
- [ ] Sin probar impresa ni en boca. Plano oclusal único (no sigue la curva de Spee), sin guía canina ni ajuste de contactos con la arcada opuesta, borde irregular (máscara por vértice). Probada solo en la arcada superior de un caso.

## DICOM (29/12)
- [ ] **Vista de volumen**: sin probar con el DICOM real ni en el celular (el trazado de rayos es por CPU: con volúmenes grandes se reduce a ≤160 vóxeles por lado, así que las raíces finas pueden verse borrosas). Mejora posible: WebGL con textura 3D.
- [ ] Faltan funciones de otros visores: corte con espesor (MIP/promedio de varios cortes), anotaciones sobre el volumen y biblioteca de implantes.
- [ ] **Detalle de la superficie «Fino»**: más triángulos y más memoria; con volúmenes grandes en el celular puede tardar o fallar.
- [ ] **Escala de semillas (segundo caso, 29/12)**: el óptimo por paciente varió entre ×1,04 y ×1,15 (IoU 0,52 y 0,67 con ×1,06). Con más segmentaciones manuales se podría estimar la escala por paciente en vez de un tope fijo. Premolares 14/24 y molares 15-17 siguen siendo los peores.
- [ ] **Contorno abierto hacia oclusal**: con solo la línea vestibular, el lado palatino se estima (profundidad ≈ largo de la línea) y suele tomar de más encía; no probado con trazos reales a mano ni en el celular. Si le falta o le sobra, se corrige con el pincel o marcando el contorno completo.
- [ ] **Oclusión con bucales (30/12)**: probada con un solo caso real (Hilda, Launca) donde las arcadas ya venían casi en oclusión; no se probó con arcadas que arranquen lejos ni con bucales en otro sistema de coordenadas (en ese caso se avisa que no encaja). El bucal no se muestra en pantalla ni se guarda en el .dory (solo el resultado). El articulador compone su movimiento sobre esa posición.
- [ ] **Lazo «atravesar» (30/12)**: corregido para tomar solo lo tapado unido a lo visible (≤6 mm), pero no se midió contra una segmentación manual.
- [ ] **Segmentado por puntos en la inferior (30/12)**: sin segmentado manual de referencia (solo se comparó a ojo); la superior mejoró de IoU 0,40 a ~0,65 contra su manual.
- [ ] **Volumen 3D en la GPU (30/12)**: probado solo con GPU por software (SwiftShader) y un DICOM; sin probar en GPU real ni en Android (podría ir lento: hay «Calidad: Rápida»). No se mezcla por profundidad con los modelos (se dibuja encima). Textura de 8 bits (los HU se llevan a 0–255 entre −300 y 2700).
- [ ] **Menú de la burbuja**: Andrés prefiere dejarlo solo con íconos (rechazó las 5 ideas de rediseño del 31/12).
- [x] **Simplificar herramientas (31/12)**: hecho. Medir, Bolton, Espacio, Oclusión y Arcada son pestañas de «Medidas»; Seguimiento/Línea de tiempo y raíces CBCT/Andrews revisados (no eran redundantes).
- [ ] «Medidas»: probado en el navegador (escritorio y Android emulado), no en un celular real; los atajos numéricos 1…0 cambiaron de orden.
- [ ] **Raíces desde el CBCT (31/12)**: hecho el seguimiento curvo (probado solo con fantomas). Falta validarlo con un CBCT real: comparar la línea verde con los cortes en 3–4 dientes; en apiñamiento y molares (varias raíces) puede confundirse con la raíz vecina o quedar en la recta.
- [ ] **Oclusión desde el CBCT sin bucales (31/12)**: hecha como experimental. En Hilda difirió 1–2,5 mm y 2–7° de la oclusión con bucales (umbral 1400 falló). Para mejorarla hacen falta más casos con CBCT cerrado y bucales; probar un umbral/detalle propio para dientes y limitar el ajuste a coronas.
- [ ] **Instalador con asistente en la compilación común (31/12)**: agregado a `build.yml`; falta subir ese archivo a mano y ver la primera corrida (no se pudo probar aquí).
- [ ] Secciones plegables: sin prueba automática de interfaz; probadas en el navegador, no en celular real.
- [ ] **Lote del 1/1**: validar con un CBCT real el filtro de metal y el mapa de error; probar Tanaka-Johnston con un caso de dentición mixta; probar «Abrir carpeta» con una carpeta con DICOM y en Android (el selector de carpetas del celular puede no existir).
- [ ] **Cefalometría (1/1)**: hecha la base (puntos, medidas, normas, VERT, patrón, calibración, editor). Hecho después: informe PDF, imagen trazada en PNG, regla libre y cefalometría desde el CBCT (ver más abajo). Falta: probar con una radiografía real y en celular (la regla y los botones de exportación solo se probaron en escritorio con una imagen sintética).
- [ ] **Retención (1/1)**: hecho el mapa de zonas retentivas. Falta compararlo con un paralelizador real. Hecha la guía del retenedor fijo 3-3 (sin validar clínicamente; el alambre no sigue la pose de oclusión). Falta el retenedor removible a partir del mapa.
