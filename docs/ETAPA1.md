# Etapa 1 — Base y análisis manual

## Qué incluye

- **Modelos**: abrir superior/inferior (botones, o arrastrar el archivo), mostrar/ocultar, quitar,
  orientación del caso (eje vertical Z o Y, invertir).
- **Medir**: distancia entre dos puntos sobre el modelo.
- **Bolton**: 12 anchos por arcada (a mano, o con ⌖ marcando mesial y distal). Resultado anterior y
  total con exceso en mm.
- **Espacio**: largo del arco marcando puntos (Enter para terminar) frente a la suma de anchos.
- **Oclusión**: resalte y sobremordida con 5 puntos.
- **Arcada**: forma (intercanino, intermolar, profundidad, clasificación orientativa) y curva de Spee.
- Vistas rápidas (frontal, derecha, izquierda, oclusal superior/inferior), "Acerca de" con autor.
- Instalador NSIS en español con logo Dory; workflow de GitHub.

## Cómo probarlo a mano

1. Abrir un par de modelos (o `npm run dev`). La superior debe verse arriba en la vista frontal; si no,
   ajustar *Orientación del caso*.
2. **Medir → Nueva medida**: dos clics. Esc cancela.
3. **Bolton**: cargar los 24 anchos y comparar con una calculadora.
4. **Oclusión**: con ambas arcadas en oclusión, marcar los 5 puntos en el orden que indica la barra
   superior; comprobar signos (mordida abierta = sobremordida negativa).

## Pruebas automáticas (`npm test`)

21 pruebas: vectores, Bolton (normal, exceso inferior/superior, datos faltantes), espacio, arcada,
Spee, oclusión (incluye normal invertida) y carga de STL binario / PLY ASCII.

Verificación adicional hecha en el desarrollo: build del frontend sin errores, y prueba en Chrome
headless (carga de dos STL, medición por clic = 27,14 mm sobre un modelo de prueba, panel Bolton).

## Aviso legal

Se agregó un aviso (software gratuito, sin respaldo médico): modal al primer inicio (se recuerda en localStorage con la clave `DISCLAIMER_KEY`) y texto en "Acerca de". Texto en `src/about.ts`.

## Nota

La Etapa 1 se completó con la Etapa 2 (segmentación): ver `ETAPA2.md`. Las medidas de Bolton y Espacio pueden
ahora cargarse desde la segmentación.

## Limitaciones conocidas

- Las medidas de esta etapa son **manuales**; la Etapa 2 las automatiza con la segmentación.
- Sin unidades en STL/PLY: se asume mm.
- `tauri build` no se pudo ejecutar en el entorno de desarrollo (no es Windows). Si la primera
  compilación en GitHub falla, revisar el log de la acción y ajustar `src-tauri/`.
- Umbrales de forma de arcada orientativos (`ARCH_FORM_THRESHOLDS` en `src/analysis/arch.ts`).
- Sin guardar/abrir casos todavía (Etapa 9).

## Identidad visual (actualizada)

El logo e ícono son el diseño entregado por el autor (`assets/logo-original.png`). Se generaron a partir de
ahí: `assets/icono.png` (marca sobre baldosa blanca redondeada), `assets/logo-completo.png` (marca + nombre + leyenda), los
íconos de Tauri (`src-tauri/icons/`) y las imágenes del instalador (`src-tauri/installer/`).

Paleta de la interfaz (variables en `src/style.css`): azul `#0561FD` (acciones, selección), azul marino
`#03205E` (texto, "Dory", barra de selección), amarillo `#FEC605` (marcadores, acento del riel), gris
`#B0B0B0` (elementos neutros), fondo `#EDF3FF`. Cambios de aspecto: consultar antes con el autor.
