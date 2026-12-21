# Etapa 7 — Cementado indirecto: brackets y guía de transferencia

**Estado:** primera versión. **Probada solo con arcadas sintéticas** (la inferior de muestra) en Chrome headless; no con
escaneos reales ni en Windows (`tauri build` nunca se corrió ahí). Las pruebas automáticas de la etapa cubren brackets, colocación, sesión, bracket propio y guía.

## Qué hace

Herramienta **Cementado** (ícono nuevo en el riel; estaba anunciada en «Pronto»). Requiere una arcada **segmentada**.

1. Coloca un **bracket genérico** (base, cuerpo y ranura .022″) en cada diente, a la **altura de ranura** estándar medida desde el
   borde incisal/cúspide. Se puede ajustar por diente: altura (1–9 mm), mesial/distal (±2 mm) y angulación extra (±10°);
   también desactivar el bracket de un diente. Se elige haciendo clic en el bracket o en el número del diente.
2. **Prescripción**: MBT, Roth o ninguna (torque y angulación por tipo de diente). Son valores de referencia, no de un fabricante.
3. **Espesor de adhesivo** (0–1 mm, por defecto 0,1).
4. Tabla por diente: altura, torque, angulación y «Base» (separación máxima entre la base plana y la corona; avisa si la
   superficie es muy curva).
5. **Exportar posiciones (CSV)** (separador `;`, decimales con coma, BOM para Excel) y **Exportar brackets (STL)** en las
   coordenadas del modelo original.
6. **Guía de transferencia**: espesor (1,2 mm), holgura al diente (0,1 mm), cobertura (vestibular y oclusal / completa) y calidad
   del vóxel (0,4 / 0,3 / 0,25 mm). *Generar guía* la muestra translúcida; *Exportar guía (STL)* la guarda. Si cambiás brackets,
   el bracket propio o la segmentación después de generarla, el panel avisa que está desactualizada.
7. **Bracket propio**: «Usar mi STL…» reemplaza el genérico en todos los dientes por el STL de tu marca (binario o ASCII). Se
   recentra solo (base en Z = 0); si vino girado, los selectores de giro (pasos de 90° en X, Y, Z) lo orientan: +X = ranura,
   +Y = oclusal, +Z = hacia afuera del diente. El torque ya viene en la pieza, no se vuelve a aplicar; las medidas (ancho y alto) se
   toman de la pieza. Se guarda dentro del `.dory` (como STL original + giro, en base64).
8. Todo lo demás se guarda en el archivo de caso `.dory` (campo `idb`).

## Archivos

- `src/idb/brackets.ts` — dimensiones por tipo de diente, prescripciones, alturas estándar y geometría del bracket (cerrada, volumen positivo).
- `src/idb/placement.ts` — marcos de cada diente, rayo hacia la cara vestibular, normal promediada con 4 rayos vecinos, torque y
  angulación, separación/solapamiento de la base, matriz 4×4.
- `src/idb/session.ts` — estado editable por arcada, mallas en el visor, vista previa de la guía, exportar/importar estado.
- `src/idb/tray.ts` — generador de la guía (abajo).
- `src/idb/customBracket.ts` — lector de STL y normalización del bracket propio.
- `src/ui/idbPanel.ts` — panel y exportaciones. Pruebas: `brackets`, `idbPlacement`, `idbSession`, `customBracket`, `tray`.

## Cómo se genera la guía

Campo de distancia con signo sobre una grilla de vóxeles + *marching cubes*, solo en una banda alrededor de dientes y brackets:

- Cáscara de `holgura` a `holgura + espesor` mm por fuera de la corona, solo donde el punto más cercano es diente y cae en la
  zona cubierta (vestibular + oclusal, o todas las caras).
- Alrededor de cada bracket se agrega una «capucha» de espesor y se le resta el bracket + 0,1 mm: queda un **bolsillo** donde
  el bracket calza.
- Vértices compartidos por clave de arista (malla estanca), orientación corregida por volumen con signo, se descartan islas
  flotantes (queda **una sola pieza**) y se aplica un suavizado de Taubin (no encoge) de 3 iteraciones.
- Si la grilla superara 14 millones de vóxeles se agranda el vóxel automáticamente.
- Verificado con trimesh sobre la muestra: la guía es estanca, de una sola pieza y volumen positivo (≈2,56 cm³, 82 mil
  triángulos, ~2 s en calidad rápida); los brackets exportados son 11 cáscaras estancas.

## Límites conocidos

- El bracket por defecto es **genérico paramétrico**, no réplica de una marca; alturas y prescripciones son valores de referencia:
  verificalos con la tabla de tu fabricante. Para tu marca, importá su STL (arriba). Con un STL propio la separación de la base se
  calcula con su ancho y alto (esquinas), no con su forma real.
- La base del bracket sigue siendo **plana**, pero ahora se modela el adhesivo: la «base adhesiva adaptada a la corona» (casilla `#id-pad`, activada por defecto, guardada en el caso) es un prisma cerrado entre la base plana y la superficie del diente (grilla de 7×7 rayos, espesor mínimo 0,05 mm). Se dibuja en ámbar y se exporta junto con los brackets en el STL. Es una aproximación por muestreo, no una simulación del adhesivo real.
- La guía no tiene retención fina ni compensa zonas retentivas/socavados; con escaneos reales conviene revisar que salga de la boca/modelo.
- La guía puede ser **única** o **en 3 piezas** (selector «Piezas»: anterior 1–3 y posteriores derecho/izquierdo; cada pieza es un componente propio). Opcionalmente (casillas «Asa de agarre» y «Ventanas sobre los brackets», apagadas por defecto): un **asa** cilíndrica de 2,2 mm de radio y largo editable (4–25 mm, 10 por defecto) por pieza (sobre el borde oclusal/incisal del incisivo central, o del diente del medio en las piezas posteriores; nunca invade el diente) y una **ventana** circular de 1,3 mm de radio sobre cada bracket. Se pueden cambiar el largo y el radio del asa (1–4 mm) y el radio de las ventanas (0,6–2,5 mm), pero no moverlas; no hay retención fina. Las opciones de la guía (espesor, holgura, piezas, asa, ventanas) se guardan en el caso `.dory`. Probado solo con la arcada sintética; en bocas reales conviene revisar que el asa no choque con la arcada antagonista.
- Sin escaneos reales: tiempos y calidad con ~90 mil vértices por arcada medidos solo en la muestra sintética.
- La guía no se guarda en el `.dory` (se regenera).
