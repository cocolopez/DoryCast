<p align="center">
  <img src="assets/logo-completo.png" alt="DoryCast — 3D Orthodontic Diagnostics" width="280">
</p>

<p align="center">
  Planificación de ortodoncia 3D para <b>Windows y Android</b>, liviana y con una interfaz minimalista.<br>
  Trabaja con modelos <b>.STL / .PLY</b> (escáner intraoral o escaneo de yesos) y con CBCT en <b>DICOM</b>.
</p>

<p align="center">
  <img alt="Plataforma" src="https://img.shields.io/badge/plataforma-Windows%2010%2F11%20%C2%B7%20Android-0561FD">
  <img alt="Tauri 2" src="https://img.shields.io/badge/Tauri-2-03205E">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-three.js-FEC605">
  <img alt="Versión" src="https://img.shields.io/badge/versi%C3%B3n-0.1.0-B0B0B0">
</p>

<p align="center">
  <img src="assets/capturas/pc-segmentacion.png" alt="Segmentación de dientes con colores y números FDI (Windows)" width="880">
</p>

> **Privacidad:** todo se procesa en tu equipo o teléfono. Los modelos del paciente no se envían a ningún lado.

_Creado por Andrés Londero._

---

## Qué hace

- **Carga de modelos** STL/PLY (arrastrar y soltar en Windows, selector de archivos en Android), con vistas estándar y corrección de la orientación del caso.
- **Segmentación de dientes** semiautomática: un clic por diente, colores y numeración FDI, con **retoque manual con pincel o lazo**.
- **Anchos mesiodistales automáticos** que alimentan el análisis de Bolton y el espacio disponible.
- **Análisis de Bolton**, **espacio** disponible / necesario, **resalte y sobremordida**, **forma de arcada** y **curva de Spee**.
- **Setup de alineadores**: 6 movimientos por diente con gizmo 3D, etapas, IPR, ataches, bite ramps y detección de choques con la arcada contraria.
- **Exportación para impresión** (base, ahuecado, etiquetado), **articulador virtual** con mapa de contactos y **cementado indirecto** (brackets y guía de transferencia).
- **CBCT (DICOM)** con microtornillos y raíces estimadas; informe en **PDF** con datos del paciente y capturas.
- **Visor de cortes a pantalla completa** (axial, coronal y sagital) con zoom y **mediciones**: distancia de 2 o más puntos, ángulo y densidad (HU).
- **Casos guardables** (`.dory`) para seguir el trabajo después.
- **Interfaz cómoda**: modo claro y oscuro, herramientas en burbuja flotante, barra fija o cajón, cubo de vistas y guías «Cómo se hace» que se pueden ocultar.

## Dos plataformas, un solo proyecto

DoryCast es **un único código** (Tauri 2 + TypeScript) que se compila como instalador de Windows y como APK de Android. Lo
específico del teléfono (hoja de herramientas, mira para marcar puntos con el dedo, gestos de dos dedos, botón Atrás,
guardado en *Descargas/DoryCast*) vive bajo `body.android` / `isAndroid()` y **no cambia el escritorio**. Detalle en
[`docs/ANDROID.md`](docs/ANDROID.md).

|  | Windows | Android |
|---|:---:|:---:|
| Instalador / paquete | `DoryCast_0.1.0_x64-setup.exe` | `DoryCast.apk` (firmado) |
| Cómo se maneja | mouse y teclado | dedos: un dedo marca o pinta, dos dedos mueven la cámara |
| Herramientas | burbuja, barra fija o cajón | burbuja (cuadrícula con nombres) y hoja inferior/lateral |
| Guardar archivos | diálogo de Windows | carpeta *Descargas/DoryCast* |

## Capturas

> Las capturas usan la arcada sintética de ejemplo (`samples/`), no un escaneo real.

### Windows

| Configuración inicial | Burbuja de herramientas |
|:---:|:---:|
| <img src="assets/capturas/pc-config-inicial.png" alt="Configuración inicial" width="440"> | <img src="assets/capturas/pc-burbuja.png" alt="Burbuja de herramientas" width="440"> |

| Segmentación y anchos | Modo oscuro |
|:---:|:---:|
| <img src="assets/capturas/pc-segmentacion-panel.png" alt="Segmentación" width="440"> | <img src="assets/capturas/pc-modo-oscuro.png" alt="Modo oscuro" width="440"> |

| Cubo de vistas |
|:---:|
| <img src="assets/capturas/pc-cubo.png" alt="Cubo de vistas" width="440"> |

### Android

| Configuración inicial | Menú de herramientas | Segmentar | Marcando puntos |
|:---:|:---:|:---:|:---:|
| <img src="assets/capturas/android-config-inicial.png" alt="Configuración inicial en Android" width="200"> | <img src="assets/capturas/android-burbuja.png" alt="Menú de herramientas en Android" width="200"> | <img src="assets/capturas/android-herramienta.png" alt="Hoja de la herramienta" width="200"> | <img src="assets/capturas/android-marcando.png" alt="Marcando puntos con la mira" width="200"> |

<p align="center">
  <img src="assets/capturas/android-horizontal.png" alt="Segmentación en Android, en horizontal" width="700"><br>
  <sub>Android en horizontal: la hoja de la herramienta queda a la derecha.</sub>
</p>

> Las capturas de Android son del programa corriendo en un navegador con pantalla y agente de Android emulados, no de un teléfono real.

## Interfaz

- **Configuración inicial:** la primera vez (después del aviso legal) se elige el **tema** (automático, claro u oscuro) y el
  **tipo de herramientas** (burbuja flotante, barra fija o cajón). Se ve el resultado en vivo y se puede repetir desde el
  menú de disposición → *Configuración inicial…*. La **burbuja** es la disposición predeterminada; quien ya había elegido
  otra la conserva.
- **Segmentación manual:** en *Retoque manual* se elige **Pincel** o **Lazo**. Con el lazo se marcan puntos (o se dibuja a
  mano alzada) y se cierra el contorno con *Enter*, doble clic o un clic sobre el primer punto; se pinta con el diente
  elegido todo lo que queda adentro y es visible. *Backspace* quita el último punto, *Esc* descarta, *Ctrl+Z* deshace. En
  Android los botones «Pintar lo marcado», «Quitar punto» y «Descartar» reemplazan a esas teclas.
- **Ocultar modelos sin quitarlos:** en el selector de arcadas, *Superior* e *Inferior* se prenden y apagan de a una (el modelo
  sigue cargado, solo no se ve); *Ambas* prende las dos. Con las dos apagadas queda solo el CBCT. El cartel «Abrí un modelo»
  ya no aparece si hay un CBCT cargado.
- **Cortes a pantalla completa:** en la herramienta CBCT, *Pantalla completa y medir*. Pestañas Axial / Coronal / Sagital, ventana
  (Hueso, etc.), barra de cortes. Herramientas: **Mover**, **Distancia** (marcá 2 o más puntos y *Terminar*; muestra cada tramo y el
  total), **Ángulo** (3 puntos, el del medio es el vértice) y **Densidad** (HU del punto). Mouse: rueda = cambiar de corte,
  Ctrl + rueda = zoom, arrastrar = mover. Dedos: pellizcar = zoom, un dedo mueve la mira (queda arriba del dedo) y el punto se marca
  al soltar. *Quitar punto* / Backspace, *Borrar de este corte*, Esc cierra. Las mediciones no se guardan en el caso.
- **Menú de herramientas en Android:** queda pegado a la burbuja (arriba o abajo de ella, con una colita que la señala), en vez de
  fijo en el centro; en Windows sigue siendo el círculo alrededor de la burbuja.
- **Cubo de vistas:** arriba a la derecha del visor. Clic en el centro de una cara = vista frontal, posterior, derecha,
  izquierda, oclusal superior o inferior; en una arista o esquina = vista oblicua. Las flechas giran 45° y la casita vuelve
  a la vista frontal. El cubo gira junto con la cámara.

## Estado

| Función | Estado |
|---|---|
| Carga de modelos STL/PLY (arrastrar y soltar), vistas, orientación del caso | ✅ |
| Medición de distancias sobre el modelo | ✅ |
| Análisis de Bolton (anterior y total) con anchos escritos o medidos | ✅ |
| Espacio disponible / necesario por arcada | ✅ |
| Resalte (overjet) y sobremordida (overbite) | ✅ |
| Forma de arcada (orientativa) y curva de Spee | ✅ |
| Segmentación de dientes (semiautomática, con colores y números FDI) y anchos mesiodistales automáticos → Bolton y Espacio | ✅ Etapa 2 (validada con arcadas sintéticas; falta probar con escaneos reales) |
| Retoque manual de la segmentación (pincel), modo oscuro, pantalla completa, cajón y burbuja flotante de herramientas, guías ocultables | ✅ Etapa 2b |
| Setup de alineadores: mover dientes (6 movimientos), etapas, IPR, ataches y bite ramps | ✅ Etapas 3–4 (primera versión; probado solo con arcadas sintéticas, ver `docs/ETAPA3.md`) |
| Guardar y abrir el caso (`.dory`), gizmo 3D para arrastrar dientes, choques con la arcada contraria | ✅ |
| Exportación para impresión (base, ahuecado, etiquetado) | ✅ Etapa 5 (primera versión; probada solo con arcada sintética, ver `docs/ETAPA5.md`) |
| Articulador virtual y mapa de contactos | ✅ Etapa 6 (primera versión; valores promedio, probada solo con arcadas sintéticas, ver `docs/ETAPA6.md`) |
| Cementado indirecto (brackets, guía de transferencia) | ✅ Etapa 7 (primera versión; brackets genéricos o tu propio STL, probada solo con arcadas sintéticas, ver `docs/ETAPA7.md`) |
| CBCT (DICOM) y microtornillos | ✅ Etapa 8 (primera versión; probada solo con un CBCT sintético, ver `docs/ETAPA8.md`) |
| Informe en PDF, atajos de teclado, resolución adaptativa con modelos pesados | ✅ Etapa 9 (primera versión, ver `docs/ETAPA9.md`) |
| Seguimiento: superposición de escaneos de dos fechas, mapa de distancia y movimiento por diente | ✅ Etapa 10 (primera versión, ver `docs/ETAPA10.md`) |
| Guía quirúrgica para microtornillos (tubo + retención sobre dientes o paladar) | ✅ Etapa 11 (primera versión, ver `docs/ETAPA11.md`) |
| Flujo guiado, plano oclusal, ejes dentarios y plano de Andrews (FA) | ✅ Etapa 12 (primera versión, ver `docs/ETAPA12.md`) |
| Pónticos y guía de corticotomía | ✅ Etapa 13 (primera versión, ver `docs/ETAPA13.md`) |
| Exportación de alineadores (recorte editable, ZIP por etapa) | ✅ Etapa 14 (primera versión, ver `docs/ETAPA14.md`) |
| Cortes panorámico y rotativo del CBCT | ✅ Etapa 15 (primera versión, ver `docs/ETAPA15.md`) |
| Segmentación automática de dientes | ✅ Etapa 16 (primera versión, ver `docs/ETAPA16.md`) |
| Línea de tiempo del caso (citas, calendario, .ics) | ✅ Etapa 17 (ver `docs/ETAPA17.md`) |
| Pantalla de configuración inicial (tema y tipo de barra), burbuja como disposición predeterminada | ✅ |
| Segmentación manual con pincel o **lazo** (varios puntos o a mano alzada; pinta lo de adentro) | ✅ |
| **Cubo de vistas** (como Fusion 360): caras, aristas y esquinas clicables, flechas de giro y casita | ✅ |

Detalle completo en [`docs/ROADMAP.md`](docs/ROADMAP.md).

## Tecnología

- **[Tauri 2](https://tauri.app/)** (Rust + WebView2 en Windows, WebView de Android en el teléfono): ejecutable chico, instalador NSIS en español.
- **TypeScript + [Vite](https://vitejs.dev/)** en el frontend.
- **[three.js](https://threejs.org/)** + **three-mesh-bvh** para el visor 3D.
- **[Vitest](https://vitest.dev/)** para las pruebas (415 pruebas).

## Compilar en GitHub (Windows y Android)

1. Crear un repositorio y subir **`dc.zip`** a la raíz (rama `main`).
2. El workflow **Compilar DoryCast** descomprime el zip, sube los archivos al repo y borra `dc.zip`; después los jobs
   **windows** y **android** corren las pruebas y compilan en paralelo.
3. Descargar desde **Actions → la ejecución → Artifacts**:
   - **DoryCast-instalador**: `DoryCast_0.1.0_x64-setup.exe` (Windows 10/11).
   - **DoryCast-apk**: `DoryCast.apk`, firmado (Android; hay que permitir instalar apps de orígenes desconocidos).

También se puede lanzar a mano desde Actions → *Compilar DoryCast* → *Run workflow*.

## Publicar versiones y actualizaciones
Para instalar en Windows se descarga `DoryCast_X.Y.Z_Instalador.exe` de la última publicación (instalador con asistente, sin permisos de administrador).

Las versiones se publican con una etiqueta `vX.Y.Z` (flujo `release.yml`): deja en la pestaña *Releases* el instalador de Windows, el APK y `latest.json`. El DoryCast de Windows consulta esa publicación y ofrece actualizarse (con firma verificada). Pasos y requisitos: [`docs/PUBLICAR.md`](docs/PUBLICAR.md).

**¿Por qué Windows dice «Windows protegió su PC»?** Porque el instalador no tiene una firma de código comercial (paga) y el programa es nuevo, sin reputación en SmartScreen. No es un virus: *Más información → Ejecutar de todas formas*. El instalador, además, muestra un aviso legal que hay que aceptar: DoryCast no es un producto sanitario aprobado ni sirve como única base de un diagnóstico; el uso es bajo exclusiva responsabilidad de quien lo usa.

## Desarrollo local

Requisitos: Node 20+, Rust estable y WebView2 (ya viene en Windows 10/11). Para Android, además, el SDK y el NDK (ver `docs/ANDROID.md`).

```bash
npm install
npm test
npm run tauri dev      # app de escritorio
npm run tauri build    # instalador de Windows
```

Para probar solo el frontend en el navegador: `npm run dev` (puerto 1420).

Más información para continuar el desarrollo: [`CLAUDE.md`](CLAUDE.md) y [`docs/`](docs/).

## Documentación

| Documento | Contenido |
|---|---|
| [`docs/ROADMAP.md`](docs/ROADMAP.md) | Etapas planificadas |
| [`docs/ARQUITECTURA.md`](docs/ARQUITECTURA.md) | Cómo está organizado el código |
| [`docs/ANDROID.md`](docs/ANDROID.md) | Versión Android: diferencias, uso táctil, guardado de archivos |
| [`docs/ETAPA1.md`](docs/ETAPA1.md) a [`docs/ETAPA17.md`](docs/ETAPA17.md) | Detalle de cada etapa |
| [`docs/PRUEBAS_REALES.md`](docs/PRUEBAS_REALES.md) | Lista para probar con casos reales |

## Licencia

DoryCast es **software libre y gratuito**, bajo la licencia [GNU GPL v3 o posterior](LICENSE): cualquiera puede usarlo, copiarlo y modificarlo sin costo; las versiones modificadas que se distribuyan deben seguir siendo libres. Se entrega sin garantía (ver «Aviso»). Las dependencias (three.js, three-mesh-bvh, Tauri, CharLS, OpenJPEG, etc.) usan licencias MIT, Apache-2.0 o BSD, compatibles con la GPL v3. Cómo pedir la firma de código gratuita para proyectos libres: [`docs/FIRMA.md`](docs/FIRMA.md).

## Aviso

**DoryCast es software gratuito y de uso libre, sin respaldo médico.** No es un producto médico ni
tiene aprobación o certificación de ninguna autoridad sanitaria. Los resultados pueden contener
errores y deben ser verificados siempre por un profesional. El uso es bajo responsabilidad de quien
lo utiliza; el autor no se responsabiliza por decisiones clínicas ni por daños derivados de su uso.
No se vende: el autor lo comparte para que lo use quien quiera.

El texto se muestra en el programa (aviso al primer inicio y en "Acerca de") y vive en `src/about.ts`.

## Componentes de terceros

- `@cornerstonejs/codec-charls` (CharLS en WebAssembly, BSD-3): lectura de DICOM con JPEG-LS. Se carga solo al abrir un CBCT.
- `@cornerstonejs/codec-openjpeg` (OpenJPEG compilado a WebAssembly, licencia MIT/BSD): lectura de DICOM con JPEG 2000. Se carga solo al abrir un CBCT.
