# Arquitectura

```
┌─────────────── Ventana Tauri (WebView2) ───────────────┐
│  main.ts (UI)  ──►  viewer.ts (three.js + BVH)          │
│       │                  ▲                              │
│       ▼                  │ geometrías                   │
│  analysis/*  (funciones puras)      loaders.ts (STL/PLY)│
└──────────────────────────┬──────────────────────────────┘
                           │ (etapas futuras: comandos)
                     src-tauri (Rust)
```

## Por qué Tauri

WebView2 ya viene en Windows 10/11, así que el ejecutable es chico (unos pocos MB, contra los
100+ MB de Electron). El instalador es NSIS con idioma español, ícono, imagen lateral y cabecera con
el logo de Dory. Se instala por usuario (sin pedir permisos de administrador).

## Visor (`viewer.ts`)

- Escena con **Z arriba**. Ambas arcadas comparten el espacio del escáner y se centran juntas.
- **Picking con three-mesh-bvh**: el clic es inmediato aunque el modelo tenga cientos de miles de
  triángulos. Se distingue clic de arrastre (rotación) por un umbral de 4 px.
- Los puntos medidos se convierten a **coordenadas del modelo** (las originales del archivo), de modo
  que cambiar la orientación no los invalida.
- `upInModelSpace()` devuelve el "arriba" real del caso para orientar la normal oclusal.

## Análisis (`src/analysis/`)

Funciones puras con tuplas `[x,y,z]`; no dependen del DOM ni de three.js, por eso se prueban en Node.

- `bolton.ts`: relaciones 77,2 ± 1,65 % (anterior) y 91,3 ± 1,91 % (total); exceso en mm respecto de la
  media; espacio disponible − necesario.
- `occlusion.ts`: marco de referencia desde el plano oclusal (punto incisal medio + dos molares);
  resalte = diferencia sagital, sobremordida = solapamiento vertical.
- `arch.ts`: ancho intercanino/intermolar, profundidad, clasificación orientativa, profundidad de Spee
  (máxima distancia de las cúspides a la recta incisal–molar distal).

## Segmentación (`src/analysis/segmentation.ts`, `toothMetrics.ts`)

Watershed geodésico con semillas sobre la malla soldada, con costo por concavidad; corre en un Web Worker.
Detalle del método, parámetros y precisión en [`ETAPA2.md`](ETAPA2.md). El visor pinta los dientes con color por
vértice (`Viewer.setVertexColors`) y muestra el número FDI con sprites (`setToothLabels`).

## Setup (`src/setup/`, `src/ui/setupPanel.ts`)

La arcada segmentada se separa en piezas (un `Mesh` por diente + encía) y cada diente se mueve con su matriz.
Colisiones por muestreo + BVH, etapas lineales, IPR y ataches. Detalle en [`ETAPA3.md`](ETAPA3.md).

## Exportación (`src/export/`, `src/ui/exportTab.ts`)

Cada etapa se arma como un conjunto de cáscaras cerradas (encía, dientes con tallo, ataches, base ahuecada, texto) que se
escriben en un STL binario; varias etapas van en un ZIP. Detalle en [`ETAPA5.md`](ETAPA5.md).

## Articulador (`articulator.ts`, `contacts.ts`, `src/ui/articulatorPanel.ts`)

Cinemática de valores promedio (matriz del inferior) y distancia con signo entre arcadas con BVH; el visor mueve la malla con
`Viewer.setArchPose`. Detalle en [`ETAPA6.md`](ETAPA6.md).

## Carga de modelos (`loaders.ts`)

STL: se sueldan vértices y se recalculan normales (muchos STL traen normales nulas). PLY: se respetan
colores por vértice si existen. La arcada se asigna por nombre de archivo (sup/inf, upper/lower…) o por
orden de apertura.

## Compilación

`.github/workflows/build.yml` corre en `windows-latest`: descomprime `dc.zip` si existe, instala
dependencias, corre las pruebas, compila con `npm run tauri build` y publica el `.exe` como artefacto.

## Cementado indirecto (`src/idb/`, `src/ui/idbPanel.ts`)

`brackets.ts` (geometría y prescripciones), `placement.ts` (colocación sobre la corona con BVH), `session.ts` (estado y mallas en
el visor) y `tray.ts` (guía: campo de distancia en vóxeles + marching cubes, una sola pieza). Detalle en [`ETAPA7.md`](ETAPA7.md).

## CBCT y microtornillos (`src/cbct/`, `src/ui/cbctPanel.ts`)

`dicom.ts` (lector), `volume.ts` (volumen HU, matrices voxel↔paciente, cortes), `isosurface.ts` (marching cubes), `registration.ts`
(Horn + ICP) y `screws.ts` (geometría y análisis). En la escena, el CBCT y los tornillos cuelgan de un grupo con la matriz de
registro paciente→modelo, dentro del grupo de los modelos. Detalle en [`ETAPA8.md`](ETAPA8.md).

## Informe y atajos (`src/report/`, `src/ui/shortcuts.ts`)

`pdf.ts` es un escritor de PDF mínimo; `caseReport.ts` maqueta el informe a partir de un objeto `ReportData` (puro, con pruebas);
`collectReport()` en `main.ts` junta los datos de cada módulo y `viewer.snapshot()` aporta la captura. Los atajos se resuelven con
la función pura `resolveShortcut`. Detalle en [`ETAPA9.md`](ETAPA9.md).
