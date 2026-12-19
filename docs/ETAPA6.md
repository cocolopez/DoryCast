# Etapa 6 — Articulador virtual y mapa de contactos

**Estado:** primera versión. **Probada solo con arcadas sintéticas** (la inferior de muestra y su reflejo como superior) en
Chrome headless; no con escaneos reales ni en Windows. Las pruebas automáticas cubren la cinemática y el mapa.

## Qué hace

Herramienta **Articulador** (ícono nuevo en el riel; ya estaba anunciada en «Pronto»). Necesita las dos arcadas cargadas **ya en
oclusión** (como salen del escáner con el registro de mordida). Mueve la arcada inferior como un cuerpo rígido guiado por los
cóndilos y pinta sobre ambas arcadas la distancia a la contraria:

- **Apertura** 0–30°: bisagra alrededor del eje que une los cóndilos hasta 12° (≈ 20 mm en los incisivos); de ahí en adelante los
  cóndilos también avanzan y bajan por su guía (0,5 mm por grado, aproximación). Se muestra la apertura incisal resultante en mm.
- **Protrusión** 0–10 mm (los dos cóndilos avanzan y bajan según la guía condílea).
- **Lateralidad** −8 a +8 mm (positivo = mandíbula hacia la derecha del paciente): el cóndilo de balance avanza, baja y va hacia
  adentro (Bennett); el de trabajo gira con un pequeño movimiento lateral inmediato.
- Atajos: *Posición de los modelos*, *Protrusiva 5 mm*, *Lateral der./izq. 4 mm* y **Cerrar hasta el contacto** (busca por
  bisección la menor apertura a la que no hay interferencia: el primer contacto al cerrar).
- **Mapa de contactos**: violeta = interferencia (una arcada entra en la otra), rojo = contacto (< 0,1 mm), naranja, amarillo,
  verde, celeste y azul hasta 2,5 mm; gris = más lejos. Con la segmentación hecha, la tabla da por diente el área en contacto,
  «cerca» (0,1–0,3 mm) y en interferencia (con su profundidad máxima); sin segmentar, un total por arcada.
- **Ajustes** (editables, se recuerdan): distancia entre cóndilos (100 mm), triángulo de Bonwill (100 mm), ángulo de Balkwill (22°),
  guía condílea sagital (35°), Bennett (15°) y movimiento lateral inmediato (0,5 mm). *Valores promedio* los restaura.
  *Invertir adelante/atrás* corrige la estimación si falla.

Al salir de la herramienta la arcada vuelve a su lugar y a sus colores. Los números FDI acompañan a la arcada inferior al moverse.

## Cómo funciona

- `src/analysis/articulator.ts` (puro): `estimateFrame` deduce el sistema del caso (arriba = orientación del caso; adelante = el eje
  del plano oclusal con la distribución más asimétrica, porque una herradura tiene la masa adelante y una cola de ramas hacia atrás;
  punto incisal = promedio de los vértices más altos de los 10 mm anteriores). `condyles` ubica los cóndilos con Bonwill/Balkwill.
  `mandiblePose` devuelve la matriz del inferior: bisagra → roll → yaw sobre el punto medio de los cóndilos → traslación media.
- `src/analysis/contacts.ts`: `signedDistances` (BVH con tope de 2,5 mm; el signo sale de la normal de la cara más cercana, con el
  sentido de los triángulos corregido por arcada), `closeToContact`, `BANDS`/`contactColors`, `summarize`.
- `src/ui/articulatorPanel.ts`: panel; mueve la malla con `Viewer.setArchPose` y recalcula el mapa 140 ms después del último
  movimiento del control.
- Pruebas: `tests/articulator.test.ts` (referencia del caso, bisagra, protrusión, lateralidad, movimiento rígido) y
  `tests/contacts.test.ts` (distancias con y sin interferencia, sentido de triángulos invertido, bandas, resumen, primer contacto).

## Límites conocidos

- Es un articulador de **valores promedio**, no individualizado: no usa arco facial, registros de protrusiva/lateralidad ni
  trayectorias grabadas. Sirve de referencia, no de diagnóstico.
- Pasados 12° el traslado condíleo es una aproximación lineal (0,5 mm/°), no una trayectoria medida.
- La referencia (adelante/atrás, punto incisal) sale de la **segmentación** de la inferior cuando existe (de los molares a los incisivos,
  centro de los incisivos centrales; `frameFromTeeth`) y, si no, se estima por la forma de la arcada (`estimateFrame`; puede fallar en
  arcadas recortadas). El panel dice cuál se usó. Si está al revés, *Invertir adelante/atrás*.
- El mapa se calcula en el hilo principal y solo sobre los vértices de la zona oclusal (hasta 14 mm bajo lo más alto de cada arcada).
  Con ~95 000 vértices por arcada tarda ~0,5 s en Node (ambas arcadas); escaneos más densos tardan más. Si pasa de 400 ms, mientras se
  arrastra un control la arcada se mueve pero los colores se actualizan al soltarlo. La precisión depende de la densidad de vértices
  (~0,1–0,2 mm). El signo usa normales: en bordes abiertos de la malla puede fallar, fuera de la zona oclusal.
- Usa los modelos originales del escaneo, no las posiciones del setup (idea para más adelante: contactos con las etapas).
