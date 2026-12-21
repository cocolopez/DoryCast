# DoryCast

Planificación de ortodoncia 3D para Windows, liviana y con una interfaz minimalista.
Trabaja con modelos **.STL / .PLY** (escáner intraoral o escaneo de yesos). Todo se procesa en la
computadora; los modelos del paciente no se envían a ningún lado.

_Creado por Andrés Londero._

## Estado (Etapas 1 a 9)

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
| Pantalla de configuración inicial (tema y tipo de barra), burbuja como disposición predeterminada | ✅ |
| Segmentación manual con pincel o **lazo** (varios puntos o a mano alzada; pinta lo de adentro) | ✅ |
| **Cubo de vistas** (como Fusion 360): caras, aristas y esquinas clicables, flechas de giro y casita | ✅ |

Detalle completo en [`docs/ROADMAP.md`](docs/ROADMAP.md).

## Interfaz

- **Configuración inicial:** la primera vez (después del aviso legal) se elige el **tema** (automático, claro u
  oscuro) y el **tipo de herramientas** (burbuja flotante, barra fija o cajón). Se ve el resultado en vivo y se
  puede repetir desde el menú de disposición → *Configuración inicial…*. La **burbuja** es la disposición
  predeterminada; quien ya había elegido otra la conserva.
- **Segmentación manual:** en *Retoque manual* se elige la herramienta **Pincel** o **Lazo**. Con el lazo se
  marcan puntos con clics (o se dibuja a mano alzada) y se cierra el contorno con *Enter*, doble clic o un clic
  sobre el primer punto; entonces se pinta con el diente elegido todo lo que queda adentro y es visible.
  *Backspace* quita el último punto, *Esc* descarta, *Ctrl+Z* deshace lo pintado.
- **Cubo de vistas:** arriba a la derecha del visor. Clic en el centro de una cara = vista frontal, posterior,
  derecha, izquierda, oclusal superior o inferior; en una arista o esquina = vista oblicua. Las flechas giran
  45° y la casita vuelve a la vista frontal. El cubo gira junto con la cámara.

## Compilar en GitHub (instalador para Windows)

1. Crear un repositorio y subir **`dc.zip`** a la raíz (rama `main`).
2. El workflow **Compilar DoryCast** descomprime el zip, sube los archivos al repo, borra `dc.zip`,
   corre las pruebas y compila.
3. Descargar el instalador `DoryCast_0.1.0_x64-setup.exe` desde **Actions → la ejecución → Artifacts →
   DoryCast-instalador**.

También se puede lanzar a mano desde Actions → *Compilar DoryCast* → *Run workflow*.

## Desarrollo local

Requisitos: Node 20+, Rust estable y WebView2 (ya viene en Windows 10/11).

```
npm install
npm test
npm run tauri dev      # app de escritorio
npm run tauri build    # instalador
```

Más información para continuar el desarrollo: [`CLAUDE.md`](CLAUDE.md) y [`docs/`](docs/).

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


## Android

La app también se compila como APK (artefacto `DoryCast-apk` en GitHub Actions). Ver `docs/ANDROID.md`.
