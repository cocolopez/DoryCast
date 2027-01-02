# Novedades de DoryCast

Cada versión tiene su sección `## X.Y.Z`. Al publicar una versión nueva (etiqueta `vX.Y.Z`), el flujo de GitHub toma
**solo la sección de esa versión** y la pone como descripción de la publicación; es lo que muestra el programa en la
ventana «Hay una versión nueva». Escribí cada cambio en una línea que empiece con `- `, pensando en quien usa el programa
(no en el código). Los títulos con `###` agrupan (Nuevo, Mejorado, Corregido).

## 0.2.2

### Nuevo
- Retención: «Férula oclusal» — cubre la parte alta de los dientes con la cara de mordida plana y alivio de socavados; exporta STL (forma de partida, se ajusta en boca).
- CBCT: el aviso de cercanía de los microtornillos usa el grosor medido de las raíces cuando se modelaron.
- CBCT (prototipo): «Modelar la forma de las raíces» — mide el grosor real de cada raíz en el estudio, la muestra en azul en 3D, da su volumen y la exporta en STL.
- Cefalometría: informe en PDF (radiografía trazada, medidas con normas, biotipo y patrón), exportar la imagen con el trazado en PNG y una regla libre en el editor.
- CBCT: «Cefalometría desde el CBCT» — genera una telerradiografía lateral calibrada del estudio (se traza en la pestaña Cefalometría) y mide la vía aérea faríngea (volumen, zona más estrecha y área por nivel, teñida en los cortes).
- Retención: «Retenedor removible (placa)» — placa de acrílico lingual/palatina con alivio de zonas retentivas y arco vestibular de canino a canino; exporta placa y arco en STL (forma de partida, sin ganchos).
- CBCT: «Conducto mandibular» — marcá puntos sobre el conducto en los cortes y el programa traza el recorrido, marca el agujero mentoniano, muestra tubos en 3D, exporta STL y avisa si un microtornillo queda a menos de 2 mm (orientativo; confirmar en los cortes).
- Retenedor fijo 3-3 (pestaña Retención): recorrido del alambre lingual de canino a canino sobre los dientes segmentados, con el largo de alambre a cortar, vista 3D y exportación a STL.
- Pestaña «Retención» en Medidas: mapa de zonas retentivas (socavados) de la arcada, con la profundidad como espesor de bloqueo, y búsqueda de la mejor dirección de remoción.
- Cefalometría lateral (pestaña nueva en Medidas): abrí una telerradiografía, calibrá con una regla, marcá los puntos y mirá las medidas de Ricketts, Harvold, Jarabak, McNamara y Steiner con sus normas por edad, el biotipo facial y el patrón esquelético sugerido. Se guarda en el .dory.
- «Abrir carpeta del caso…» (menú Caso): carga modelos, bucales y CBCT de una carpeta de una vez.
- Dentición mixta (Tanaka-Johnston) en Medidas > Espacio, también en el informe.
- CBCT: el registro automático ignora las zonas con metal (ajustable) y hay un «Mapa de error sobre la superficie» (verde = ajusta bien).
- Volumen 3D: aspecto «Color por densidad».
- Registro de errores: si algo falla aparece «⚠ N errores» abajo; se puede copiar para enviarlo.
- Guía `docs/VALIDACION.md` para documentar pruebas de exactitud.
- Oclusión sin escaneos bucales: «Calcular oclusión desde el CBCT» (experimental, aproximada: ver el aviso en pantalla).
- Raíces desde el CBCT: «Afinar con el CBCT» ahora sigue la raíz con su curvatura (no solo una recta) y la usa para medir la cercanía a tornillos y cortes. Experimental.
- Todas las ventanas de herramientas tienen secciones que se pliegan: queda abierta la primera que se puede usar y el resto cerradas (se recuerda lo que abrís).
- Herramienta «Medidas»: Distancia, Bolton, Espacio, Oclusión y Arcada juntas, con pestañas (la rueda de herramientas pasa de 14 a 10 botones).
- Menú «Caso» en la barra superior (nuevo, abrir, guardar y abrir modelos) en lugar de cinco botones sueltos.
- Los paneles Modelos, Segmentar y CBCT tienen secciones plegables para que se vean menos opciones a la vez; en CBCT, «Ver en 3D» junta el volumen y la superficie.
- Botón «Nuevo caso»: descarta todo y empieza de cero sin cerrar el programa.
- Volumen 3D de alta calidad del CBCT (en la GPU): se gira y acerca como los modelos; aspectos «Hueso y dientes», «Dientes y raíces», «Rayos X», «Máxima densidad» y «Piel».
- Nombre del caso: al abrir un modelo o un DICOM se puede ponerle nombre (también en «Modelos»); el archivo .dory se guarda con ese nombre.
- Oclusión con escaneos bucales: cargá el bucal derecho y/o izquierdo y «Calcular oclusión» acomoda el inferior contra el superior (el articulador parte de esa posición).
- Segmentar a mano desde cero: botón «Segmentar a mano» (todo en encía; pintás cada diente con pincel, lazo o contorno).
- Botón del ojo junto a Ambas / Superior / Inferior: elegí qué se ve (modelo, colores, números, puntos y raíces).
- CBCT: «Todos los cortes y volumen» (axial, coronal y sagital juntos + vista de volumen con densidad: rayos X, hueso y dientes, raíces).
- CBCT: selector de detalle de la superficie 3D (liso, normal, fino).
- Pincel y lazo: casilla «Pintar también lo que no se ve» (toma la cara de atrás sin girar el modelo).
- Flujo guiado: al entrar a una herramienta con «Ir» aparece «Volver al flujo guiado».
- Celular: las herramientas se abren como un cajón inferior que se arrastra hacia abajo para enrollarlo.

### Mejorado
- Marcar y segmentar: botón «‹ Atrás» para quitar el último punto sin empezar de cero; cada punto de encía dice con más precisión dónde va; en el celular la barra de indicaciones va abajo y no tapa los controles de cámara.
- Contorno: si dejás la línea abierta (por ejemplo solo el borde de la encía por vestibular), pinta el diente desde esa línea hacia oclusal.
- El botón «?» abre la herramienta con sus guías cuando el panel está cerrado (sobre todo en el celular).
- Al ocultar un modelo también se ocultan sus números y los puntos.
- Segmentación: cada punto de encía dice en qué parte del modelo va.
- Segmentación automática más precisa en el maxilar superior.
- Las ventanas de herramientas se cierran con una X.
- La ventana de actualización muestra los cambios de la versión.

### Corregido
- En CBCT, «Ver superficie» y «Ver volumen 3D» son independientes: apagar uno ya no esconde el otro y el volumen de alta calidad se puede volver a ver.
- Al abrir otro modelo sobre una arcada ya segmentada se veía con colores raros; ya no.
- Las ventanas flotantes se enrollan y desenrollan también con un clic en la barra y recuerdan su alto por herramienta.
- El instalador con asistente se compila bien en GitHub.
- «Marcar y segmentar» se parece mucho más al segmentado manual y los puntos de encía quedan en lugares visibles.
- El lazo con «Pintar también lo que no se ve» ya no toma encía ni dientes vecinos.
- La lista del ojo se lee bien en modo oscuro y el cursor del pincel ya no desaparece fuera del modelo.

## 0.2.1

### Corregido
- Alineador: la cáscara ahora llega hasta el borde de la encía en todos los dientes.
- Burbuja de herramientas en una esquina: ya no se salen botones de la pantalla.

### Nuevo
- Instalador con asistente propio, actualizaciones desde GitHub y licencia GPL-3.0.

## 0.2.0

- Primera versión publicada con instalador para Windows y APK para Android.
