# DoryCast en Android

Misma app (Tauri 2 + TypeScript) compilada también como APK. El código es el mismo; las diferencias son:

- `src-tauri/src/lib.rs`: `#[cfg_attr(mobile, tauri::mobile_entry_point)]` (punto de entrada en Android).
- `src-tauri/capabilities/default.json` solo vale en escritorio (`platforms`); `mobile.json` es el de Android.
- `src/ui/chrome.ts`: `isAndroid()`. En Android no se usa la API de ventana (sin minimizar/maximizar/tema).
- `src/main.ts`: agrega `body.android`; el selector de archivos no filtra por `accept` (Android no conoce .stl/.ply).
- `src/ui/layout.ts`: en Android, si el usuario no eligió otra, la disposición inicial es **burbuja flotante**.
- `src/style.css` (final del archivo): reglas `body.android` (barra en varias filas, sin controles de ventana ni
  pantalla completa, botones más grandes, márgenes seguros). **El escritorio no cambia.**

## Uso táctil y pantalla chica (revisión)

Todo bajo `body.android` / `isAndroid()`; el escritorio no cambia.

- **Barra de arriba:** una sola fila; los botones de archivo (abrir, guardar, informe, acerca de) salen con **☰**.
- **Herramientas:** la ventana flotante pasa a ser una **hoja** (abajo en vertical, a la derecha en horizontal) y el visor se
  achica para no quedar tapado. El menú circular pasa a ser una **cuadrícula con nombres** (11 botones en círculo se pisan).
- **Pincel de segmentación:** un dedo pinta, dos dedos rotan y acercan (`controls.touches` en `viewer.setBrush`). Antes el
  mismo dedo pintaba y rotaba a la vez.
- **Clics:** el dedo puede moverse 12 px y seguir contando como toque (`clickSlop`, 4 px con mouse). Gizmo del Setup: si el toque
  no cae justo sobre una flecha o aro, se busca alrededor (`TOUCH_PROBES`).
- **CBCT:** sin rueda, arrastrar hacia arriba/abajo sobre un corte cambia de corte (tocar mueve el cruce).
- **Textos:** las guías y mensajes que hablan de mouse/teclado (rueda, botón derecho, Ctrl+Z, Esc) se dicen con dedos
  (`forDevice` en `guide.ts`).
- **Otros:** sin zoom de página con doble toque, sin menú de pulsación larga sobre el visor, blancos táctiles más grandes.
- **Marcar puntos con el dedo:** al apoyar el dedo aparece una **mira** 70 px más arriba (`Viewer.showReticle`, baja si el dedo
  está pegado al borde); se mueve con el dedo y el punto se marca **al soltar**. Mientras se marcan puntos o se usa el pincel,
  un dedo maneja la mira/pincel y **dos dedos** rotan y acercan (`Viewer.updateTouchMode`).
- **Lazo del retoque:** con el dedo se toca para poner puntos o se dibuja a mano alzada (tolerancia de 12 px antes de contar
  como trazo); «Pintar lo marcado», «Quitar punto» y «Descartar» reemplazan a Enter, Retroceso y Esc.
- **Cubo de vistas:** reemplazó a la barra de vistas; en Android es más grande y, en horizontal, se corre para no quedar bajo la hoja.
- **Configuración inicial:** en el teléfono las tres disposiciones van en una columna (en fila se cortaban). Android arranca con
  la burbuja, que es la predeterminada.
- **Segundo dedo = gesto de cámara:** si se apoya otro dedo, se cancela el punto en curso y se **deshace la pincelada**
  (`BrushHandlers.onCancel`), así rotar con dos dedos no deja manchas.
- **Botón Atrás:** `MainActivity.kt` le pregunta a la página (`window.__dcBack`, `src/ui/backButton.ts`). Cierra en orden:
  diálogo → menú ☰ → menú de disposición → menú de herramientas → selección de puntos → pincel → hoja de la herramienta.
  Sin nada abierto avisa «Tocá Atrás otra vez para salir» y sale al segundo toque (2,5 s).
- **Pendiente:** probar todo en un teléfono real (la mira y el Atrás se probaron solo con emulación y pruebas unitarias).

## Error «The requested file could not be read…» al abrir archivos

Es el `NotReadableError` del WebView: el selector de Android entrega el archivo como `content://` y a veces no deja leerlo
(archivos de Drive/WhatsApp/«Recientes», o permiso temporal perdido). `src/ui/readFile.ts` (`readFileBytes`) prueba
`arrayBuffer()`, `FileReader` y `Response`, reintenta y, si no hay caso, explica que hay que copiar los archivos a
**Descargas** y elegirlos desde ahí. Los archivos de más de 32 MB (un CBCT multiframe de cientos de MB) se leen **de a 16 MB** (`viaChunks`) porque una sola lectura gigante suele fallar en el WebView; además `parseDicomFrames` copia cada corte directo del archivo, sin duplicar toda la memoria. Un CBCT de ~500 MB en un teléfono sigue siendo pesado (el volumen ocupa memoria equivalente): **sin probar con un archivo real**. Lo usan modelos, casos `.dory`, CBCT y bracket propio. En el CBCT un archivo ilegible ya
no aborta todo: se cuenta como salteado y se muestra su error si no alcanzan los cortes.

## Guardar archivos en Android

El WebView no descarga archivos creados en memoria y el selector de archivos de Tauri escribe 0 bytes con `content://`.
Por eso `src-tauri/android/MainActivity.kt.tpl` (copiado por el workflow sobre el MainActivity generado) expone el objeto
JavaScript `AndroidBridge`; `saveFile()` (`src/ui/saveFile.ts`) le manda el archivo por partes y queda en
**Descargas/DoryCast** (Android 10+; en Android 9 o anterior, en la carpeta propia de la app). La misma clase ajusta la
pantalla a la barra de estado, la de navegación y el teclado.

## Compilación (GitHub Actions, `.github/workflows/build.yml`)

Jobs: `preparar` (descomprime dc.zip) → `windows` (instalador) y `android` (APK) en paralelo.
El job Android corre `npx tauri android init --ci` (el proyecto `src-tauri/gen/android` se genera cada vez, está
en .gitignore) y `tauri android build --apk --target aarch64 --target armv7`. Después alinea y firma el APK.

- Artefacto: **DoryCast-apk** → `DoryCast.apk`.
- Firma: `src-tauri/dorycast-release.jks` (clave fija, contraseña `dorycast2026`, alias `dorycast`). Es una clave de uso
  libre, no secreta: sirve para que las actualizaciones se instalen encima de la versión anterior.
- Íconos de Android: `src-tauri/icons/android/` (logo sobre fondo blanco, adaptativo). Como `src-tauri/gen/` se regenera en cada
  compilación, el workflow copia esos íconos al proyecto generado (paso «Poner el ícono de DoryCast»).

## Pendientes / sin probar

- No se pudo compilar el APK en el entorno de desarrollo (sin SDK/NDK): la primera corrida en GitHub puede pedir ajustes.
- Falta probar en un teléfono real: rendimiento con escaneos grandes, gestos táctiles (pincel, selección de puntos)
  y las disposiciones «barra fija» y «cajón» en pantallas angostas (están pensadas para la burbuja).
- CBCT en teléfono: los volúmenes DICOM son pesados y el WebView no tiene selector de carpetas (se eligen varios archivos
  a la vez); puede quedarse sin memoria con tomografías grandes. Sin probar.
- El guardado en Descargas y el `MainActivity` propio no se pudieron probar en un teléfono (el hook `onWebViewCreate`
  depende de la versión de Tauri: si el build de Android falla en `MainActivity.kt`, mirar ahí primero).
- Si el APK no instala por «aplicación no compatible», probar con otra ABI (x86_64 no se compila).

## CBCT enorme en un solo archivo (Planmeca y similares)

Caso real: Planmeca ProMax / Romexis, «Enhanced CT» multiframe sin comprimir, 668 frames de 668×668, 16 bits (12 usados),
0,15 mm, **569 MB en un archivo**. La cabecera se probó con el lector (668 cortes, posiciones y espesor bien leídos), pero
leer los 569 MB de golpe en el teléfono falla, y el volumen completo (298 M de vóxeles) + los cortes no entran en memoria.

`src/cbct/bigDicom.ts` (`loadBigMultiframe`): para un archivo suelto de más de 64 MB se lee la cabecera (8 MB), y después
**un corte por vez** (`file.slice`, ~0,9 MB, con reintentos de `readFileBytes`). Cada corte se reduce promediando bloques k×k
y, si hace falta, se saltean cortes, hasta quedar en **80 M de vóxeles** como máximo (`chooseSteps`; el caso de 668³ queda en
334×334×668 con 0,3×0,3×0,15 mm, unos 150 MB). Se avisa en pantalla que se redujo la resolución. Solo vale para 16 bits sin
comprimir y little endian; con otro formato devuelve `null` y se usa el camino normal. `parseDicomHeader` (en `dicom.ts`)
devuelve los cortes sin píxeles y con `pixelOffset`.
Pendiente: probarlo en un teléfono real con el archivo completo (se probó con la cabecera real y un archivo virtual del mismo tamaño).

## Menú de herramientas pegado a la burbuja

En el teléfono el menú es una cuadrícula con nombres (un círculo de 11 botones no entra), pero ahora aparece **pegado a la burbuja**:
arriba si la burbuja está en la mitad de abajo, abajo si está en la de arriba, alineado a ella sin salirse de la pantalla y con una
colita que la señala. Si no entra entero, hace scroll sin tapar la burbuja. En Windows sigue el círculo.
