# DoryCast — guía para continuar el desarrollo

Programa de **planificación de ortodoncia 3D** para Windows (alineadores, cementado indirecto,
microtornillos). Autor: **Andrés Londero** (el "Acerca de" dice "Creado por Andrés Londero").
Logo e ícono: el diseño que entregó el autor, versión sobre fondo blanco (D con diente y bracket,
flecha amarilla). La estética de la app sale de ese logo: azul vivo `#0561FD`, azul marino `#03205E`,
amarillo `#FEC605` y gris `#B0B0B0`.

## Reglas del proyecto (pedidas por el autor)

1. **Al terminar cada etapa**, dejar todo documentado dentro del zip: este archivo, `docs/`,
   `README.md`, pruebas (`tests/`) y comentarios en el código.
2. **No cambiar la interfaz** (aspecto, colores, textos de pantalla) sin avisar y consultarlo antes.
3. Entrega como **`dc.zip`** (archivos en la raíz, sin carpeta envolvente). El workflow de GitHub lo
   descomprime, sube los archivos al repo y borra el zip.
4. Trabajar **por etapas** (ver `docs/ROADMAP.md`). Programa **liviano**, UI **minimalista**.

5. **Aviso legal:** DoryCast no se vende, es de uso libre y **no tiene respaldo médico**. El texto
   (`DISCLAIMER_TEXT` en `src/about.ts`) se muestra al primer inicio y en "Acerca de". Mantenerlo en
   cualquier cambio futuro.

## Stack

- **Tauri 2** (Rust + WebView2) → ejecutable chico, instalador NSIS en español.
- **TypeScript + Vite** en el frontend; **three.js** + **three-mesh-bvh** para el visor 3D.
- **Vitest** para las pruebas (`npm test`).
- Sin dependencias de red en ejecución: todo se procesa localmente (datos de pacientes).

## Comandos

```
npm install        # dependencias
npm run dev        # solo frontend en el navegador (puerto 1420)
npm test           # pruebas unitarias
npm run build      # tsc + vite build (genera dist/)
npm run tauri dev  # app de escritorio en desarrollo (requiere Rust y WebView2)
npm run tauri build  # instalador en src-tauri/target/release/bundle/nsis/
```

## Estructura

```
src/main.ts            UI: barra de título, paneles de cada herramienta, selección de puntos, retoque manual
src/viewer.ts          Visor three.js: modelos, vistas, orientación, picking con BVH, marcadores, pincel
src/ui/                Interfaz: theme (claro/oscuro), chrome (ventana Tauri, pantalla completa), layout
                       (barra fija / cajón / burbuja flotante), radial (geometría del menú circular, pura),
                       guide (guías "Cómo se hace"), tools (íconos, herramientas, nombres FDI), prefs
src/caseFile.ts        Formato del archivo de caso .dory (guardar/abrir)
src/setup/gizmo.ts     Gizmo 3D (flechas y aros) del diente elegido
src/setup/session.ts   SetupSession: dientes separados, movimientos, etapas, IPR y ataches de una arcada (sin DOM)
src/ui/setupPanel.ts   Panel y controlador de la herramienta Setup (pestañas Mover · Etapas · IPR · Ataches)
src/analysis/brush.ts  Pincel esférico sobre etiquetas por vértice + historial para deshacer (puro)
src/loaders.ts         Lectura STL/PLY, asignación de arcada por nombre de archivo
src/analysis/          Lógica pura (sin DOM ni three): vec, bolton, arch, occlusion, segmentation
                       (+ worker y servicio), toothMetrics, setup, splitTeeth, collision, features, placement
src/analysis/articulator.ts, contacts.ts  Articulador virtual y mapa de contactos (ver docs/ETAPA6.md)
src/idb/                brackets, placement, session, tray, customBracket: cementado indirecto y guía (ver docs/ETAPA7.md)
src/report/             pdf, caseReport: informe en PDF (ver docs/ETAPA9.md)
src/cbct/               dicom, volume, isosurface, registration, screws: CBCT y microtornillos (ver docs/ETAPA8.md)
src/export/            Exportación para impresión: geometry, printModel, printSession, stl, zip, font (ver docs/ETAPA5.md)
src/about.ts           Datos de "Acerca de" (CONTACT_EMAIL vacío = no se muestra)
src/style.css          Paleta y estilos (variables CSS --blue, --yellow, --ink...)
src-tauri/             Capa nativa Rust, tauri.conf.json, íconos e imágenes del instalador
tests/                 Pruebas de análisis, carga de modelos y segmentación (helpers/syntheticArch.ts)
samples/               Arcada sintética de muestra (no es un escaneo real)
.github/workflows/     build.yml: descomprime dc.zip y compila en windows-latest
assets/                Logo original, logo completo e ícono (PNG); copias en public/ que usa la app
docs/                  ROADMAP, ARQUITECTURA, ETAPA1, ETAPA2, ETAPA3, ETAPA5, ETAPA6, ETAPA7, ETAPA8, ETAPA9, ETAPA10, ETAPA11, ETAPA12, ETAPA13, ETAPA14, ETAPA15, ETAPA16, ETAPA17, PENDIENTES
```

## Interfaz (cambios pedidos por el autor, diciembre 2026)

- **Modo oscuro** (variables CSS en `style.css`, `<html data-theme>`), se recuerda y al inicio sigue al sistema.
- **Barra de título propia**: `decorations: false` en `tauri.conf.json`; botones minimizar/maximizar/cerrar en
  `main.ts` y permisos en `src-tauri/capabilities/default.json`. En el navegador (`npm run dev`) esos botones no aparecen.
- **Pantalla completa** (F11 o botón): se oculta la barra de título y la de estado; la de título reaparece al
  acercar el mouse al borde de arriba.
- **Disposición de herramientas** (menú de la barra de título): barra fija · cajón colapsable · burbuja flotante.
  En la burbuja, el contenido de cada herramienta vive en su propio bloque (`hosts` en `main.ts`) que no se
  destruye, así la ventana flotante vuelve con todo cargado. Durante una selección de puntos las ventanas se esconden.
- **Selector «Arcadas»** (Ambas / Superior / Inferior) en el visor: vale para todas las herramientas (`state.show`).
- **Guías «Cómo se hacen las cosas»**: por herramienta (`src/ui/guide.ts`), se ocultan con «Ya lo sé» o todas juntas
  con el botón `?`. Con la guía visible, la barra de selección de puntos muestra una indicación por paso.
- **Retoque manual de la segmentación**: pincel (botón izquierdo pinta, derecho rota, rueda acerca, Ctrl+Z deshace).
  Reasigna etiquetas por vértice, recalcula anchos/Bolton y números FDI al soltar. Ver `docs/ETAPA2.md`.

## Android

**Windows y Android son un solo proyecto** (mismo código, mismo `dc.zip`): de ahora en más cada cambio se hace para las dos plataformas, y lo específico del teléfono va bajo `body.android` / `isAndroid()`. También se compila como APK (mismo código, job `android` del workflow). Ver `docs/ANDROID.md`. Todo ajuste
de interfaz para teléfono (hoja inferior, menú ☰, cuadrícula de herramientas, gestos de dedo) va bajo `body.android` en `style.css` para no tocar el escritorio. Todo guardado de archivos
pasa por `src/ui/saveFile.ts` (en Android usa el puente nativo `AndroidBridge` → Descargas/DoryCast).

## Convenciones

- La lógica de análisis va en `src/analysis/` como **funciones puras con pruebas**; la UI solo las llama.
- Los puntos medidos se guardan en **coordenadas del modelo** (no del mundo): rotar la orientación del
  caso no invalida las mediciones.
- Unidades: se asumen **mm** (STL/PLY no guardan unidades).
- Numeración dental **FDI**.
- Escena con **Z hacia arriba**; "Orientación del caso" permite corregir archivos con Y arriba o invertidos.
- Comentarios y textos de UI en **español (Argentina)**.

## Estado

- **Etapa 1 (hecha):** base, visor, medición manual, Bolton, espacio, resalte/sobremordida, forma de
  arcada, Spee, instalador con logo y colores Dory, CI en GitHub. Ver `docs/ETAPA1.md`.
- **Aviso legal:** agregado (primer inicio + Acerca de + README).
- **Etapa 2 (hecha, semiautomática):** segmentación de dientes con semillas (un clic por diente + 4 de
  encía), colores y números FDI en el visor, anchos mesiodistales → Bolton y largo de arco → Espacio.
  Ver `docs/ETAPA2.md`. **Validada solo con arcadas sintéticas; falta probarla con escaneos reales.**
- **Etapa 2b (hecha):** retoque manual de la segmentación con pincel, y mejoras de interfaz (ver arriba).
  **No se pudo probar en Windows/Tauri**: barra de título propia, pantalla completa nativa y redimensionado de la ventana
  sin bordes quedan por verificar en la primera compilación. Sí se probó el frontend en Chrome headless (claro/oscuro,
  cajón, burbuja, menú circular, guías, segmentación + pincel).
- **Etapas 3–4 (hechas, primera versión):** herramienta **Setup** (mover dientes con 6 movimientos, etapas, IPR,
  ataches y bite ramps). Ver `docs/ETAPA3.md`. **Probada solo con arcadas sintéticas**, sin escaneo real ni Windows.
  Al agregarla se sumó el ícono «Setup» al riel (último de la lista) y su guía. Después se sumaron (a pedido del autor)
  **Guardar caso / Abrir caso** en la barra de arriba, gizmo 3D, límites y reglas editables y choques con la arcada contraria.
- **Etapa 5 (hecha, primera versión):** pestaña **Exportar** dentro de Setup: STL por etapa o ZIP, base plana, ahuecado con
  desagües, texto en relieve y ataches. Ver `docs/ETAPA5.md`. **Probada solo con arcada sintética** (salida verificada con trimesh); no en Windows.
  Se agregó la 5.ª pestaña «Exportar» a Setup (las pestañas ahora pueden pasar a dos renglones).
- **Etapa 6 (hecha, primera versión):** herramienta **Articulador** (apertura, protrusión, lateralidad de valores promedio y mapa de
  contactos en colores con tabla por diente). Ver `docs/ETAPA6.md`. **Probada solo con arcadas sintéticas**, no en Windows. Se activó
  el ícono «Articulador» del riel (antes en «Pronto») y se agregó `Viewer.setArchPose`.
- **Etapa 7 (hecha, primera versión):** herramienta **Cementado** (brackets genéricos por diente, prescripción MBT/Roth, CSV/STL de
  posiciones y **guía de transferencia** por vóxeles + marching cubes). Ver `docs/ETAPA7.md`. **Probada solo con arcadas
  sintéticas**, no en Windows. Se activó el ícono «Cementado» del riel; código en `src/idb/`.
- **Mejoras a la Etapa 7:** bracket propio (STL del usuario, `src/idb/customBracket.ts`) y guía que se marca «desactualizada» también al
  cambiar la segmentación o el bracket.
- **Etapa 8 (hecha, primera versión):** herramienta **CBCT** (DICOM sin comprimir, cortes, superficie 3D, registro con los modelos por
  pares de puntos + ICP, microtornillos con análisis del recorrido). Ver `docs/ETAPA8.md`. **Probada solo con un CBCT sintético**, no en
  Windows. Se activó el ícono «CBCT» y se quitó el cartel «Pronto» del riel (ya no queda nada anunciado). Código en `src/cbct/`.
- **Mejoras a la Etapa 8:** umbrales del análisis editables (hueso/cortical/aire/denso, guardados en el caso) y DICOM RLE Lossless.
  El bracket propio de la Etapa 7 ahora se guarda en el `.dory` (`idbCustom`).
- **Etapa 9 (hecha, primera versión):** botón «Informe (PDF)» (`src/report/`, escritor de PDF propio), atajos de teclado
  (`src/ui/shortcuts.ts`, ayuda con `?`) y resolución adaptativa con modelos pesados. Ver `docs/ETAPA9.md`.
- **Mejoras posteriores a la Etapa 9:** raíces estimadas (`src/cbct/roots.ts`), DICOM multiframe (también comprimido), JPEG Lossless, JPEG con pérdida, JPEG 2000, JPEG-LS, Big Endian y 8 bits (`src/cbct/jpegLossless.ts`, `jpegDct.ts`, `j2k.ts`, `jls.ts`, `dicomBE.ts`), informe con datos del paciente y varias vistas, base adhesiva adaptada, guía en 3 piezas, carga rápida de STL, raíces afinadas con el CBCT (`refineRoots`, casillas en el panel CBCT), logo del consultorio en el informe, asas y ventanas en la guía (`handleTooth`, opciones `handles`/`windows` en `src/idb/tray.ts`). Ver los «Límites conocidos» de ETAPA7/8/9. 418 tests.
- **Pendiente:** afinar con escaneos/CBCT reales y probar `tauri build` en Windows; ideas: IA de segmentación, 
  decimación de modelos pesados, bracket/guía por segmentos. Siguen pendientes
  afinar la segmentación con un escaneo real.

## Notas de la Etapa 3 (Setup)

- El `SetupSession` de cada arcada se crea al abrir Setup y se descarta (`SetupController.invalidate`) cada vez
  que cambia la segmentación: `refreshMetrics`, nueva carga de modelo, quitar modelo y quitar segmentación.
- Mientras Setup está activo, `applyVisibility` oculta la malla original (`setup.covers`) y muestra el grupo del setup.
- Los movimientos viven en coordenadas originales del archivo; el grupo del setup sigue el centrado del caso
  con `Viewer.beforeRender`.
- Guardar/abrir caso: `saveCase`/`openCase` en `main.ts` + `src/caseFile.ts`. Si se agrega estado nuevo que deba
  persistir, sumarlo a `CaseData` (y subir `CASE_VERSION` si cambia el significado de algo ya guardado).
- El gizmo captura el `pointerdown` en la fase de captura del contenedor del visor para que no llegue a OrbitControls.
- Si se agrega una herramienta nueva: sumar su id a `Tool`, `TOOLS`, `GUIDES` y un `case` en `renderPanel`.

## Notas de la Etapa 2

- La segmentación asume la arcada bien orientada: la dirección oclusal sale de `upInModelSpace()` (la
  superior mira hacia abajo, la inferior hacia arriba). Si el usuario invierte mal la orientación, falla.
- Parámetros ajustables en `DEFAULT_SEG_OPTIONS` (`src/analysis/segmentation.ts`).
- Los clics se hacen con la otra arcada oculta; `PickOptions.onCancel` la vuelve a mostrar.

## Pendientes conocidos de la Etapa 1

- No se pudo probar `tauri build` en el entorno de desarrollo (sin Windows); la primera compilación en
  GitHub puede pedir ajustes menores. Se probó el frontend (build, pruebas y navegador headless).
- No hay `Cargo.lock` (se genera en la primera compilación; conviene subirlo al repo después).
- Los umbrales de forma de arcada (`ARCH_FORM_THRESHOLDS`) son orientativos.
- Mail de contacto pendiente en `src/about.ts`.
- **Interfaz (posterior):** disposición predeterminada = burbuja (`DEFAULT_LAYOUT` en `src/ui/layout.ts`); pantalla de configuración inicial `src/ui/welcome.ts` (pref `configInicial`, menú «Configuración inicial…»); lazo en el retoque manual (`src/analysis/lasso.ts` pura + lógica de proyección/oclusión en `viewer.ts`: `setLasso`, `lassoSelect`; solo pinta vértices visibles); cubo de vistas `src/ui/viewCube.ts` (CSS 3D) que reemplazó la barra inferior de vistas (`viewer.setViewDirection`, `orbitBy`). Límites: el cubo no se arrastra para orbitar; el lazo no pinta zonas ocultas. **Corrección (24/12):** los puntos del lazo se anclan a la superficie del modelo (`lassoAnchors`, raycast en coordenadas locales de la malla; si el toque cae fuera, plano perpendicular a la cámara por el centro de la malla) y se reproyectan en cada cuadro (`lassoReproject`), así el lazo acompaña a la cámara; en pincel/lazo/elegir el gesto de dos dedos es propio (`twoFingerMove`: pellizco = zoom + desplazar, dedos en paralelo = rotar, se decide una vez por gesto). **Lazo inteligente (24/12):** casilla «Ajustar al diente completo» (`state.brush.snap`, activa por defecto) en el lazo: `src/analysis/snapLasso.ts` (`snapSeeds`, `snapResult`, pura, `tests/snapLasso.test.ts`) arma semillas (diente = centro de lo marcado, otros dientes = su centro, encía = puntos lejanos), corre `segmentTeeth` por el worker y solo repinta encía/propio + lo encerrado (nunca le roba a otro diente); si falla, pinta solo lo encerrado. 418 tests. Probado solo con datos sintéticos. 383 tests.
- **CBCT enorme (un solo archivo >64 MB):** `src/cbct/bigDicom.ts` lo lee corte por corte y lo reduce a ≤80 M vóxeles (ver `docs/ANDROID.md`). Probado con la cabecera real de un Planmeca (668³, 569 MB) y un archivo virtual; sin probar en teléfono.
- **Visor de cortes con mediciones:** `src/ui/sliceViewer.ts` (UI, mouse y táctil) + `src/cbct/measure.ts` (matemática pura: distancias, poligonal, ángulo, vista/zoom; tests en `tests/measure.test.ts`). Mediciones por volumen en `CbctController.sliceMeasures` (no se guardan en el `.dory`). Botón Atrás de Android lo cierra (`.sv .sv-close`).
- **Ocultar arcadas:** `ShowMode` tiene `"none"`; Superior/Inferior son interruptores (`toggleShow` en `main.ts`); `refreshEmpty()` decide el cartel del logo (modelos o CBCT). 
- **Menú de la burbuja en Android:** `anchoredPanel` (`src/ui/radial.ts`, probado) + `Layout.anchorPanel`; la colita se dibuja con CSS (`.radial-items.anchored.above/below`).
- **Etapa 10 / plan de 8 etapas, etapa 1 (Seguimiento):** `src/analysis/followup.ts` (pura) + `src/ui/followupPanel.ts` + overlay `followup` en `viewer.ts`; guardado en `.dory` (`CaseData.followup`, blob `seguimiento.modelo`) y sección en el PDF. Ver `docs/ETAPA10.md`. Próximas (sólo cuando el usuario lo pida, una por vez, proponiendo antes los cambios de pantalla): 2 guía de microtornillos, 3 Andrews y ejes, 4 pónticos/corticotomía, 5 alineadores, 6 panorámico/rotativo, 7 segmentación automática, 8 línea de tiempo del caso.
- **Pendientes:** `docs/PENDIENTES.md` junta los límites sin resolver de cada etapa para revisarlos al final de las 8 etapas (agregar ahí los de cada etapa nueva).
- **Etapa 11 / plan de 8, etapa 2 (guía de microtornillos):** `src/idb/screwGuide.ts` (pura, reutiliza `meshFromField` extraído de `src/idb/tray.ts`) + `src/ui/screwGuidePanel.ts` dentro del panel CBCT; opciones en el `.dory` (`CbctState.guide`), sección en el PDF. Ver `docs/ETAPA11.md`. Siguiente (sólo si el usuario lo pide): etapa 3, Andrews y ejes dentarios.
- **Etapa 12 / plan de 8, etapa 3 (Flujo guiado + Andrews):** `src/analysis/andrews.ts` (pura), `src/ui/andrewsPanel.ts`, `src/ui/flow.ts` + `flowPanel.ts`, `SetupController.applyExtrusions`; herramientas nuevas `flujo` (primera) y `andrews` (después de `arcada`) en `tools.ts`/`guide.ts`; `.dory` campos `andrews` y `flow`; sección en el PDF. Ver `docs/ETAPA12.md`. Siguiente (sólo si el usuario lo pide): etapa 4, pónticos y guía de corticotomía (primero proponer cambios de interfaz y esperar OK).
- **Etapa 13 / plan de 8, etapa 4 (Pónticos + corticotomía):** `src/analysis/pontics.ts`, `src/ui/ponticsTab.ts` (pestaña del Setup, pónticos en `SetupSave.pontics` y en la exportación), `src/idb/corticotomy.ts`, `src/cbct/cortex.ts`, `src/ui/corticotomyPanel.ts` (sección del panel CBCT, estado `cort`). Ver `docs/ETAPA13.md`. Siguiente (sólo si el usuario lo pide): etapa 5, exportación de alineadores (primero proponer cambios de interfaz y esperar OK).
- **Etapa 14 / plan de 8, etapa 5 (Alineadores):** `src/export/aligner.ts` (pura) + `alignerSession.ts`, `src/ui/alignerTab.ts` (pestaña «Alineadores» del Setup, estado en `SetupSave.aligners`, sección en el PDF), `meshFromField(..., keepFraction)` en `src/idb/tray.ts`. Ver `docs/ETAPA14.md`. Siguiente (sólo si el usuario lo pide): etapa 6, cortes panorámico y rotativo del CBCT (primero proponer cambios de interfaz y esperar OK).
- **Etapa 15 / plan de 8, etapa 6 (Cortes panorámico y rotativo):** `src/cbct/special.ts` (pura), `src/ui/specialCuts.ts` (sección del panel CBCT con visor de regla; estado en `CbctState.special`; sección en el PDF). Ver `docs/ETAPA15.md`. Siguiente (sólo si el usuario lo pide): etapa 7, segmentación automática de dientes (primero proponer cambios de interfaz y esperar OK).
- **Etapas 16 y 17 / plan de 8, etapas 7 y 8 (segmentación automática; línea de tiempo):** `src/analysis/autoSeeds.ts` + botón «Segmentar automáticamente» (`autoSegmentation` en main.ts); `src/analysis/timeline.ts` + `src/ui/timelinePanel.ts` (sección arriba del panel Seguimiento, `CaseData.timeline`, PDF). Ver `docs/ETAPA16.md` y `docs/ETAPA17.md`. **El plan de 8 etapas terminó:** lo siguiente es revisar `docs/PENDIENTES.md` junto con el usuario.

- **Prueba con escaneos reales (25/12):** primeros STL reales (arcadas superior e inferior, ~400 mil triángulos, 14 dientes). La segmentación automática desbordaba los dientes sobre la encía (pocas semillas de encía lejanas, `gumSpeed` 0,35). Cambios: `denseGum` en `autoSeeds.ts` (semillas de encía cada ~3 mm a ambos lados, 4–10 mm de la arcada y ≥8 mm bajo el borde) y `gumSpeed: 1` en la segmentación automática y en el lazo inteligente. Resultado en la inferior real: anchos 6–11 mm (antes hasta 13,8); premolares 34/44 aún sobredimensionados (~11 mm). Sin dato real de referencia: se valoró mirando el resultado. Los STL reales no están en el repo (pesan 20 MB).
- **Semillas múltiples (25/12):** `autoSeeds` devuelve además `teethMulti` (centro + dos puntos a ±¼ del ancho; las muelas, 6 y 7, solo el centro, porque su centro estimado es el menos fiable). `segmentTeeth` ya acepta varias semillas por diente. En la inferior real los premolares 34/44 pasaron de ~11 a ~8,4 mm. 418 tests.
- **Lazo (25/12):** si el plano cae a ≤6 mm del modelo, el punto del lazo se pega a la superficie más cercana (`boundsTree.closestPointToPoint`); el lazo inteligente puede quitarle superficie a los dientes marcados como dudosos (`stealable` en `snapResult`, desde `state.segDoubt`). 418 tests.
- **Andrews sobre el plan (25/12):** `plannedArch(arch, moves)` en `andrews.ts` mueve vértices y marcos de cada diente con `moveTransform`; `AndrewsController.usePlan[arch]` + dep `plan(arch)` (movimientos finales del Setup); casilla `#an-plan` (solo aparece si el Setup tiene movimientos). Invalida `prep`/`base` al cambiar el plan (`planKey`). El PDF rotula la arcada «(posición planificada en el Setup)». 418 tests.
- **Póntico y arcada contraria (25/12):** `proposePontics(arch, order, widths, opposing?)` recibe los vértices de la arcada contraria (en las mismas coordenadas: `viewer.getGeometry(otra)`), limita la altura para dejar `OPPOSING_CLEARANCE` = 0,3 mm de luz y anota en `PonticSpec.note` (se muestra en `ponticSummary`). Si la contraria está a >40 mm o sin superficie sobre el hueco, no hace nada. 418 tests.
- **Alineadores en segundo plano (25/12):** `src/export/aligner.worker.ts` + `alignerService.ts` (`runAligner`: Worker con respaldo en el mismo hilo; la cancelación termina el worker; `mapPool`, `suggestedConcurrency`: hasta 3 etapas a la vez en PC y 2 en Android, siempre ≤ núcleos−1). `buildAlignerStage` y la exportación usan el servicio; la interfaz ya no se congela y el progreso es global («N de M listas»). Tamaño sin cambios (~4,5 MB por etapa comprimida). 418 tests.
- **Citas ↔ escaneos de seguimiento (25/12):** cada escaneo posterior tiene `date` (YYYY-MM-DD; por defecto `file.lastModified`, editable en `#fu-date`; se guarda en `FollowupState.date`; `FollowupController.scans()`). `scanLinks`/`visitFromScan` (`timeline.ts`): las citas del mismo día muestran el escaneo vinculado y, si no hay cita ese día, aparece el botón «Agregar cita del escaneo del …» (`data-tl-scan`). El informe de seguimiento muestra la fecha junto al nombre del escaneo. 418 tests.
- **Corte rotativo con eje inclinado (25/12):** `rotational(..., widthMm?, tilt)` inclina el eje de giro `tilt` grados (±`MAX_TILT` = 45) desde la vertical hacia el punto 0°; con `tilt` 0 el resultado es idéntico al anterior (probado). `upRange(v, up?)` acepta un eje. `SpecialState.tilt` (se guarda en el .dory, `cleanSpecial` lo recorta), slider `#sp-ti` «Inclinación del eje», el informe agrega «(eje inclinado N°)». 418 tests.

- **Revisión con capturas reales (26/12)**: la segmentación automática y el lazo inteligente usan `crownClip` (`segmentation.ts`: recorta cada corona a `maxCrownHeight(fdi)` —10,5 incisivos, 11 canino, 9 premolar, 8,5 molar— bajo el 97 % de la altura oclusal, y rellena huecos de encía < 30 mm² rodeados por un solo diente). El borde gingival del alineador se suaviza (`SMOOTH_R` 1,5 mm en `aligner.ts`). La superficie 3D del CBCT suaviza el campo de HU (caja 3×3×3), descarta islas < 8 % y se encuadra sola (`viewer.frameObject`). Verificado con STL reales solo fuera de la app (node + gráficos); los anchos siguen dependiendo de las semillas.
- **Tope regulable del microtornillo**: `ScrewState.stop?` (mm desde la entrada; vacío/0 = sin tope), `insertDepth(s)` en `screws.ts`. La malla dibuja un collar (radio +1,2 mm) a esa profundidad; `analyzeScrew` mide hueso/aire/estructuras densas solo hasta el tope y avisa si es menor al largo. Campo «Tope (mm)» en el panel de microtornillos; campo aditivo en `.dory`.
- **Simplificación de la malla del alineador**: `src/export/decimate.ts` (colapso de aristas con cuádricas, bordes abiertos protegidos, sin dar vuelta triángulos). `AlignerOptions.simplify` (mm, default 0,02; 0 = apagado); `buildAligner` la aplica al final y solo la acepta si no abre la malla. En el e2e: etapa 192.596 → 22.170 triángulos; zip de 7 etapas 31,5 MB → 4,2 MB.
- **Foto del paciente sobre el visor (nivel 1)**: `src/ui/photoOverlay.ts` (`PhotoOverlay`, `photoTransform`, `sanitizePhoto`) — imagen HTML sobre el visor con transparencia, tamaño, giro, espejo y arrastre/rueda; sección «Foto del paciente» en el panel Modelos (`panelModelos`). Solo en sesión: NO se guarda en `.dory` ni sale en informes. Los modelos se acomodan con la cámara. Pendiente (nivel 2): marcar puntos en foto y modelo para calcular la pose automáticamente. e2e: `/tmp/dc/tools/e2e_photo.mjs`.
- **Foto del paciente, nivel 2 (alinear por puntos)**: `src/analysis/photoPose.ts` (`solveCameraPose`, `project`: PnP de 5 parámetros —posición + azimut/elevación, arriba = Z— con Levenberg–Marquardt y varios arranques; el giro de la foto se corrige con su slider) y `src/ui/photoFit.ts` (`PhotoFit`: fase «foto» → 4–6 puntos sobre la imagen, fase «modelo» → los mismos con raycast, «Calcular» coloca la cámara vía `Viewer.setCameraPose`). `Viewer.worldPointAt/projectWorld/setCameraPose`. Panel Modelos → «Alinear por puntos». Puntos: incisivos centrales, caninos y premolares (derecho/izquierdo). Es una estimación con el FOV de la cámara del visor (35°), no la de la foto real.
- **Foto del paciente, mejoras**: puntos libres (4–12; `pointName` sugiere los primeros 6), `solveCameraPose` con `fitRoll` (la foto se gira −roll) y `fitFov` (≥ 6 pares, solo si el error baja ≥ 30 %; se aplica a `viewer.camera.fov` y se restaura a 35° al quitar la foto), `worst` (el par que peor coincide, se muestra si el error medio > 15 px), «Deshacer último». La foto se guarda reducida (JPEG ≤ 1600 px) en `.dory` (`CaseData.photo`, aditivo; `PhotoOverlay.exportState/importState`). Los clics de marcado solo cuentan si caen en el lienzo (no en los paneles). Verificado fuera de la app con el STL superior real + foto intraoral frontal (`/tmp/dc/tools/photo_real.ts`): 4 incisivos/laterales → 6 px de error medio; con puntos automáticos de caninos/premolares el error sube porque la segmentación de esos dientes es floja.
- **Modo «Contorno» de retoque (28/12)**: `src/analysis/contour.ts` (`fillContour`): los puntos marcados (anclados a la superficie, `Viewer.setLasso(..., contour=true)` → `onContour`) se pegan al vértice más cercano (≤ 2 mm), se unen con caminos mínimos sobre las aristas (costo con curvatura: favorece surcos, penaliza crestas) y el camino cerrado divide la malla; se pinta el lado más chico (el diente, vestibular y palatino). `paintContour`/`paintLasso(..., exact)` en main.ts; botón «Contorno» junto a Pincel y Lazo. Probado: esfera sintética (tests/contour.test.ts), STL superior real fuera de la app (≈ 200 ms en 235 mil vértices) y e2e (`/tmp/dc/tools/e2e_contour.mjs`).
- **Retoque: números, borrar con lazo y aro del pincel (28/12)**: casilla «Mostrar los números de los dientes» (`state.showLabels`, `Viewer.setLabelsVisible`); con «Encía (borrar)» elegida el botón del lazo/contorno pasa a «Borrar lo marcado (pasa a encía)» (ya funcionaba al pintar con etiqueta 0, ahora se ve y los mensajes lo dicen); el cursor del pincel ya no es una esfera sino un aro/cinta de 48 puntos pegado a la superficie (`Viewer.updateBrushRing`: cada punto se proyecta con el BVH y se corrige para quedar a `radio` mm del centro). e2e: `/tmp/dc/tools/e2e_ring.mjs`.
- **Ventanas flotantes que se enrollan (28/12)**: en la disposición «burbuja», la rueda del mouse sobre la barra de título enrolla (arriba) o desenrolla (abajo) la ventana con una animación de altura (`Layout.setRolled`, clases `.rolling`/`.rolled` en style.css); el estado es por herramienta y se recuerda (`ventanasEnrolladas`). Respeta la altura que la persona haya estirado. e2e: `/tmp/dc/tools/e2e_roll.mjs`.
- **CBCT real (28/12)**: primer DICOM real (Planmeca ProMax, multiframe sin comprimir, 668³ vóxeles de 0,15 mm, 570 MB): carga por partes (`bigDicom.ts`) a 334×334×668 (1/2 en el plano), cortes y superficie 3D (176 mil triángulos) correctos. La superficie ahora muestra el tiempo que tardó. e2e: `/tmp/dc/tools/e2e_real_cbct.mjs`.
- **Lote del 28/12 (burbuja, retoque, instalador, actualizaciones)**: (1) **Burbuja en una esquina**: `radialLayout` caía al «último recurso» (los 14 botones en un solo círculo, la mayoría fuera de la ventana) porque dos anillos de 7 no entran en un cuarto de círculo con el radio máximo; ahora arma anillos concéntricos tantos como hagan falta (cada uno con lo que entra en su arco visible). Prueba `tests/radial.test.ts` (esquinas de ventanas de 1365×652, 1280×600, 1100×520) y e2e `/tmp/dc/tools/e2e_radial2.mjs`. (2) **Quitar modelo = quitar segmentado**: el botón «Quitar» llama a `clearSegmentation(arch)` (colores, números, dudas, Setup y Andrews). (3) **Pincel** desde 0,1 mm (paso 0,05; `paintSphere` pinta el vértice más cercano hasta 0,35 mm si el radio es tan chico que no cae ninguno). (4) **Lazo/contorno detrás del modelo**: `Viewer.lassoReproject` calcula por punto si el modelo lo tapa (`lassoHidden`, raycast); lo tapado se dibuja gris, punteado y tenue, lo visible amarillo. (5) **Contorno = reemplazo exacto**: al pintar un diente con Contorno, lo que ya tenía esa etiqueta y quedó afuera vuelve a encía (un solo Ctrl+Z lo deshace). (6) **Instalador** (NSIS): imágenes nuevas (`src-tauri/installer/header.bmp`/`sidebar.bmp`, degradé azul/navy con el ícono y el amarillo), pantalla de licencia obligatoria `src-tauri/installer/licencia.rtf` (no es producto sanitario, uso bajo responsabilidad, datos, por qué SmartScreen desconfía, actualizaciones). (7) **Actualizaciones desde GitHub (solo Windows/escritorio)**: plugin `tauri-plugin-updater` (Cargo solo para escritorio, `#[cfg(desktop)]` en `lib.rs`, permiso `updater:default` en `capabilities/default.json`, `plugins.updater` en `tauri.conf.json` con la clave pública y `endpoints` = `…/OWNER/REPO/releases/latest/download/latest.json`; el flujo de publicación reemplaza OWNER/REPO), `src/ui/updates.ts` (consulta 8 s después de abrir y botón «Buscar actualizaciones» en «Acerca de»; nunca instala sin aceptar; sin internet no molesta). (8) **Publicar versiones**: `.github/workflows/release.yml` (etiqueta `vX.Y.Z` → pruebas, instalador firmado para actualizaciones + `latest.json` con `tauri-action`, APK firmado adjunto a la misma publicación); pone la versión de la etiqueta en tauri.conf/Cargo/about.ts. Requiere el secreto `TAURI_SIGNING_PRIVATE_KEY` (ver `docs/PUBLICAR.md`). NO se pudo compilar Rust, NSIS ni el flujo de GitHub aquí. 418 tests.

- **Arreglo de compilación (28/12)**: `licenseFile` va en `bundle`, no en `bundle.windows.nsis` (Tauri rechazaba `tauri.conf.json`). Se agregó `serde_json` a `Cargo.toml`: `generate_context!` la necesita cuando hay sección `plugins`. Verificado en Linux con `tauri build --no-bundle`; Windows (NSIS) y Android no se pudieron compilar en el entorno de desarrollo.
- **Licencia (29/12)**: DoryCast pasa a software libre bajo GPL-3.0-or-later (elegida por Andrés): `LICENSE` (texto completo), `license` en package.json/Cargo.toml/`bundle.license`, sección «Licencia» del README, punto 7 en el aviso del instalador (`licencia.rtf`), `docs/FIRMA.md` (cómo pedir la firma gratuita de SignPath Foundation; la solicitud la hace Andrés). Dependencias revisadas: MIT/Apache-2.0/BSD (compatibles). El aviso «sin respaldo médico» no cambia.
- **Comparación con segmentación manual real (29/12)**: Andrés mandó un `.dory` con el maxilar superior segmentado a mano (14 dientes, 235.829 vértices soldados; las etiquetas están en el bloque `etiquetas.upper`, Int16 por vértice soldado). Script de comparación (fuera del repo): `/tmp/dc/tools/cmp_manual.ts` (IoU por diente, matriz de confusión, anchos). Resultado: con el automático de entonces el IoU global era 0,31 y las semillas de molares quedaban hasta 10 mm corridas, porque `autoSeeds` escalaba los anchos típicos por `L/W` (×1,17) y el real era ×1,04. Cambio: `sc = min(1,04, max(0,85, L/W))`. IoU 0,31 → 0,51; en la arcada inferior real los anchos de caninos/premolares pasaron de ~9 mm a ~7 mm. Se probó buscar la escala por profundidad de surcos y no aportó (sin señal útil). Probados sin ganancia relevante (≤0,03): `gumSpeed` 0,7–3, `concavityWeight` 12–100, suavizados. Con semillas «oráculo» (centroides manuales) el IoU llega a solo 0,65: el límite que queda es la frontera entre dientes vecinos y las muelas (hasta ~35 % de los vértices de 17/26/27 quedan como encía). Ojo: el ajuste de ×1,04 sale de UN paciente.
- **Instalador con asistente (29/12)**: nueva carpeta `installer-app/` (Tauri aparte, ver su README): ventana sin marco con el diseño pedido por Andrés (estilo de la imagen que mandó, colores de DoryCast: azul/navy con resplandor amarillo, tarjeta de 4 pasos con porcentaje, interruptor «Acceso en el escritorio», casilla obligatoria de aviso legal con el texto completo). Lleva adentro el NSIS de la app y lo corre con `/S`. `release.yml` lo compila (`cargo build --release --features custom-protocol`) y lo adjunta como `DoryCast_X.Y.Z_Instalador.exe`; el release body lo indica como la descarga principal (los `-setup.exe`/`.sig`/`latest.json` quedan para las actualizaciones). Verificado: la pantalla en Chrome con un `__TAURI__` simulado (3 estados), `cargo check` en Linux (sin la parte `cfg(windows)`) y el esquema de `tauri.conf.json`. NO probado: ejecución real en Windows (extracción, `/S`, accesos, WebView2, ventana transparente) ni la compilación en GitHub.
- **Error grave del alineador corregido (29/12)**: con el caso real de Andrés (maxilar superior segmentado a mano, `.dory`) la cáscara cubría solo la mitad incisal de varias coronas (11 casi sin cubrir). Causa: en `buildAligner` el dueño de cada triángulo (`owner[r.face]`) se indexaba con el orden ORIGINAL de las caras, pero `MeshBVH` reordena el índice, así que cada punto de la cáscara tomaba la altura de recorte de OTRO diente. Ahora el dueño sale de los vértices (`vOwner[I[3*face]]`), que no cambian. Además `trimHeight` busca el punto del borde más cercano en horizontal (con muy poco peso a la altura) para que el centro de la cara vestibular no use la altura de las líneas de contacto/papilas vecinas. Prueba de regresión nueva (`tests/aligner.test.ts`, cinco dedales con bordes alternados; falla con el código viejo). Verificado en pantalla con el caso real: la cáscara llega al margen gingival en todos los dientes. Otras partes del programa que usen `buildBvh` + `faceIndex` con datos por cara conviene revisarlas con el mismo criterio.

- **Lote del 29/12 (pincel, lazo, ojo, DICOM)**: (1) **Pincel/lazo «Pintar también lo que no se ve»** (`state.brush.through`, activa por defecto, casilla `#brush-through`): el pincel sin filtro de normales (`paintSphere` sin `normals`) toma también la cara de atrás; el lazo usa `viewer.setLassoThrough(12)` y suma los vértices tapados/de espaldas con profundidad hasta 12 mm detrás de lo visible. (2) **Ocultar un modelo oculta sus números y los puntos** (`elems` + `applyElements()` en main.ts, `viewer.setLabelsVisibleFor`, `setMarkersVisible`). (3) **Botón del ojo «Qué se ve»** (`#elems-btn`, popover `#elems-pop` junto a Ambas/Superior/Inferior): por arcada modelo, colores del segmentado, números; general: puntos marcados y raíces estimadas (`cbct.rootsShown()/setRootsShown()`). (4) **DICOM – detalle de la superficie 3D**: `ISO_DETAIL` en `cbct/isosurface.ts` (liso / normal / fino; `blur:false` evita el promedio 3×3×3) y selector `#cb-detail` en el panel CBCT (por defecto «Normal», antes era siempre el más liso). (5) **DICOM – «Todos los cortes y volumen»** (`ui/multiView.ts`, botón `#cb-multi`): axial/coronal/sagital con cruce compartido + vista de volumen por trazado de rayos en CPU (`cbct/volumeRender.ts`: `prepareVr` reduce a ≤160³ bytes, `renderVolume` con modos rayos X, volumen con sombreado, MIP; presets `VR_PRESETS`: hueso y dientes, dientes y raíces, rayos X, máxima densidad, piel; deslizador «Umbral»; Frente/Lado/Arriba/Atrás; arrastrar gira, rueda/pellizco zoom; baja resolución mientras se arrastra). `tests/volumeRender.test.ts`. Límites: es CPU (~0,2-0,5 s por imagen en PC, más lento en celular), orto sin perspectiva, la densidad está sin calibrar (HU de CBCT), no es el visor de otro programa. Probado con fantoma sintético en Chrome (e2e `/tmp/dc/tools/e2e_multi.mjs`); no con el DICOM real ni en el celular. 418 tests.
- **Segundo caso real (29/12, Hilda, maxilar superior, segmentado manual)**: orientación del STL de Launca: oclusal `0,0,1`, rightHint `1,0,0` (la inversa del primer caso; el programa la toma del `.dory`: `orientation.flip`). IoU automático vs. manual con ×1,04: 0,61; el óptimo de este paciente era ×1,15 y el del primero ~×1,04-1,08, así que el tope de escala de `autoSeeds` pasó a **×1,06** (primer paciente 0,508→0,518; Hilda 0,609→0,673). Peor en 14, 24 (premolares) y 16/17/15 (semillas corridas 3-5 mm). Dos pacientes no alcanzan para ajustar más (ver PENDIENTES). Script de comparación: `/tmp/hilda/cmp_h.ts` (variante de `cmp_manual.ts`). 418 tests.
- **Corrección release.yml (29/12)**: el paso «Compilar el instalador con asistente» fallaba (`cp: cannot create regular file 'installer-app/src-tauri/payload/setup.exe'`) porque git no guarda la carpeta `payload/` vacía; ahora hace `mkdir -p` antes de copiar. Corrido solo en el GitHub de Andrés (no se puede probar aquí).
- **Lote del 29/12 (noche): interfaz, actualizaciones y celular**: (1) Las ventanas de herramientas (burbuja) se cierran con una **X** (antes un «–»; `layout.ts`, ícono `cerrar`). (2) **Notas de la actualización**: `CHANGELOG.md` (sección `## X.Y.Z` por versión, viñetas `- `, grupos `###`); `release.yml` tiene el paso «Notas de la versión» que extrae la sección de la etiqueta y la pone arriba de la descripción de la publicación (después una línea `---` y las instrucciones de descarga); `parseNotes`/`notesHtml` en `src/ui/updates.ts` (con `tests/updates.notes.test.ts`) muestran solo lo de arriba de `---`, agrupado y con viñetas, en «Hay una versión nueva». **Al publicar, escribir antes la sección de la versión en CHANGELOG.md.** (3) **Segmentar a mano**: cada punto de encía dice dónde va (`GUM_HINTS` en main.ts y texto de `guide.ts`): adelante lado labios / por fuera derecha / por fuera izquierda / paladar o lado de la lengua. (4) **Celular (burbuja)**: la hoja de herramientas es un cajón inferior; arrastrar la barra hacia abajo la enrolla (solo queda la barra y el visor recupera la pantalla), hacia arriba la despliega, tocarla alterna, la X la cierra (`setupWindowDrag` en `layout.ts`, rama `isAndroid()`; en el celular no se guarda el estado enrollado y siempre se abre completa; CSS `:not(.rolled)` en las reglas del visor). Agarradera dibujada con `.fwin-head::before`. Probado en Chrome con tamaño de celular (e2e `/tmp/dc/tools/e2e_sheet.mjs`), no en un teléfono real. (5) **Flujo guiado → «Volver al flujo guiado»**: `selectTool(tool, viaFlow)`; la barra `.flow-back` (primer hijo de `#panel-body`) solo se ve cuando se llegó con «Ir» o «Siguiente paso»; cualquier otro camino (riel, burbuja, atajo) la oculta. (6) El botón «?» (guías) ahora avisa en la barra de estado si las guías quedaron ocultas o mostradas. (7) `release.yml`: `mkdir -p` del payload del instalador. 418 tests.
- **Contorno hacia oclusal (30/12)**: el contorno ahora acepta también una **línea abierta** (por ejemplo solo el borde de la encía del lado vestibular). `fillContour(..., {occlusal, exclude})` decide: si el último punto queda lejos del primero (> max(2,5 mm; 1,8× el paso medio)), o si el cierre no separa dos zonas, usa `fillOpen`: une los puntos con caminos (barrera), inunda desde justo arriba de la línea y limita por (a) una altura mínima = punto más bajo de la línea − 0,4 mm, (b) una caja horizontal: a lo largo de la línea solo lo que ocupa (±0,8 mm, así no come a los vecinos) y hacia adentro de la arcada hasta max(7 mm; 1,15× el largo), (c) vértices cóncavos (surcos, umbral 0,6 /mm) que frenan y se suman una vuelta, y (d) `exclude` (vértices de otros dientes ya segmentados; lo arma `paintContour` en main.ts). Resultado `mode: "oclusal"`; en ese modo **no** se devuelven a encía los vértices que el diente ya tenía. Medido con la segmentación manual del primer paciente (puntos solo del lado vestibular, 8 puntos): IoU 0,60-0,76 contra el diente manual; con el contorno cerrado completo 0,93-0,97. Falla típica: toma de más encía del lado palatino. `tests/contour.test.ts` (+3). Script `/tmp/dc/tools/ct_exp.mts`. Textos de ayuda del contorno actualizados.
- **Botón «?» (guías)**: si el panel de herramientas está cerrado (cajón/burbuja, o sea siempre en el celular al inicio) el primer toque abre la herramienta actual con sus guías (`LayoutManager.panelVisible()`/`reveal()`); con el panel abierto alterna mostrar/ocultar y lo avisa en la barra de estado.
- **Segmentar a mano desde cero (30/12)**: botón `#seg-manual` «Segmentar a mano» en el panel Segmentar (`manualSegmentation(arch)` en main.ts): instala una segmentación con todas las etiquetas en 0 (espaciado = largo medio de arista), vacía `segDoubt`, elige el primer diente presente y activa el pincel, de modo que aparece «Retocar a mano» sin pasar por la automática ni por «Marcar y segmentar». Si ya había segmentación pide confirmación (`window.confirm`). Probado en Chrome con el STL real (e2e `/tmp/dc/tools/e2e_manual.mjs`); sin prueba unitaria propia porque no hay lógica pura nueva.
- **«Marcar y segmentar» (30/12)**: (1) botón **‹ Atrás** (`#pick-undo`, también Retroceso o Ctrl+Z mientras se marcan puntos) quita el último punto y su marcador (`undoPickPoint`, `viewer.removeLastMarker`) sin perder los anteriores. (2) La indicación de cada punto ahora se ve **siempre** (antes en el celular la reemplazaba el texto de cómo usar la mira, por eso los 4 puntos de encía decían lo mismo; ahora van juntas). (3) `gumHints(arch)` explica cada punto de encía con dientes de referencia (incisivos 11/21 o 41/31; 15-16 o 45-46 = lado derecho; 25-26 o 35-36 = izquierdo; paladar o lado de la lengua) y la distancia (~4 mm hacia la raíz del cuello). (4) En el celular la barra de indicaciones (`#pickbar`) va **abajo** y no tapa el cubo de cámara. Probado en Chrome (PC y tamaño de celular) con el STL real; e2e `/tmp/dc/tools/e2e_pick.mjs`. La mira táctil real no se probó en un teléfono.
